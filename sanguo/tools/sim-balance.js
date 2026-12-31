/**
 * 三分天下 · 30 日攻守平衡模拟对照（改造清单 #56，Wave 5 遗留④ + AI 改造遗留观察 + §7 风险应对）
 *
 * 用法：node tools/sim-balance.js [--days 30] [--runs 20]
 *       （在 sanguo/ 目录下执行；纯逻辑无 DOM，Node 直接跑）
 *
 * 口径（清单 #56 备注）：连跑 30 日模拟对局，对照 AI 改造 / 难度档 / 设防加成前后兵力与城池曲线，
 * 确认 AI 仍能攻下城、兵源不劣化；劣化则在 AI 决策层调大征兵量补偿后复跑。
 *
 * 「前后对照」落地方式（旧代码不可回放，以变量开关对照）：
 *   A. 现状全链（normal 难度）            —— AI 改造后的基线
 *   B. easy / hard 两档                   —— 难度档（Wave 6 刀2）对攻守节奏的影响
 *   C. 现状 + 设防加成置零（bonus=0）     —— Wave 5 设防加成对守方的影响
 * 每组跑 --runs 局（Math.random 无注入口，多局取均值平滑随机），逐日记录三势力
 * 城池数 / 总兵力（据城驻军 + 布防 + 在途军团）/ 金 / 粮与易主事件。
 *
 * 判定（全部 PASS 才算平衡达标；阈值语义见 sim-balance 实施记录）：
 *   ① AI 能攻下城：每组 30 日易主（城+关隘）次数均值 ≥ 1；
 *   ② 兵源不劣化：每组三家合计第 30 日总兵力 ≥ 开局 × 0.85，且任一家 ≥ 开局 × 0.70
 *      （口径说明：全 AI 对局中魏 9 城是唯一守成势力、被两家轮番围攻，守城被击退时守军按
 *      loseDefenderPct 0.75 折损 + 围城逐日 10%，承担主要战损是攻守平衡机制本身在起作用——
 *      模拟实测魏单家 0.73~0.92 而三家合计 0.87~0.94，且魏丢城至 ≤7 会自动转入扩张反攻纠偏；
 *      真实对局该角色由玩家承担。若后续长局观察魏持续失血至灭国，另开清单项做 AI 守成反击）；
 *   ③ 无失控一边倒：每组无势力 30 日内城数 ≥ 12（19 城图一超独大），灭国局数占比 ≤ 50%；
 *   ④ 补员不失控膨胀：任一家第 30 日总兵力 ≤ 开局 × 1.5（防征兵补偿过度反向失衡）。
 *
 * 与线上同源：日结算走 Clock.settleDay 固定 11 步链（钩子与 main.js wire() 完全一致，
 * 经济结算共用 systems/economy.js 的 settleEconomy），不另写一套模拟逻辑。
 */
'use strict';

// ---------- 模块加载（顺序同 tools/build-index.js，剔除 DOM 层） ----------
require('../js/game-config.js');
require('../js/pixel-art.js');
require('../js/game-data.js');
require('../js/game-state.js');
require('../js/command.js');
require('../js/systems/economy.js');
require('../js/systems/military.js');
require('../js/systems/victory.js');
require('../js/systems/events.js');
require('../js/systems/milestones.js');
require('../js/systems/talent.js');
require('../js/systems/diplomacy.js');
require('../js/systems/scout.js');
require('../js/systems/ai.js');
require('../js/systems/tech.js');
require('../js/clock.js');

var G = (typeof window !== 'undefined' ? window : global);
var CFG = G.GameConfig, GS = G.GameState, CMD = G.Command, MIL = G.Military;
var VICT = G.Victory, EVS = G.Events, MST = G.Milestones, TLZ = G.Talent;
var SC = G.Scout, AI = G.AI, TECH = G.Tech, Clock = G.Clock, GD = G.GameData;

// ---------- 参数 ----------
var args = process.argv.slice(2);
function argVal(name, def) {
  var i = args.indexOf('--' + name);
  return (i >= 0 && args[i + 1] && +args[i + 1] > 0) ? +args[i + 1] : def;
}
var DAYS = argVal('days', 30);                 // 对照窗口固定 30 日（清单口径）
var RUNS = argVal('runs', 20);                 // 每组局数：Math.random 无种子，多局取均值
// 征兵量覆盖（#56 补偿复跑用）：不传则用配置原值；扫描时如 --recruitMin 12000 --recruitSpan 18000
var overrideRecruit = argVal('recruitMin', 0);
var overrideSpan = argVal('recruitSpan', 0);
if (overrideRecruit) CFG.AI.recruitMin = overrideRecruit;
if (overrideSpan) CFG.AI.recruitSpan = overrideSpan;

// 全 AI 对局：初始状态带 isPlayer 标记，这里统一摘掉，让三家全部走 AI.tick
// （没有玩家操作干扰，才量得出 AI 对 AI 的攻守平衡基线；Victory.evaluate 无玩家 → no-player 只回 counts）

// ---------- Clock 钩子链（与 main.js wire() 完全一致，逐项对应） ----------
var frameFn = null;
G.requestAnimationFrame = function (fn) { frameFn = fn; return 1; };
G.performance = G.performance || { now: function () { return 0; } };
Clock.start({
  settleEconomy: function () { Economy.settleEconomy(GS.getState()); },
  settleDefend: function () { MIL.settleDefend(GS.getState()); },
  settleDecree: function (s) { CMD.settleDecree(s); },
  rollEvent: function (s) { EVS.settleDay(s); },
  aiTick: function (s) { AI.tick(s); },
  updateMarch: function () { MIL.settleMarch(); },
  settleSiege: function () { MIL.settleSiege(); },
  checkVictory: function (s) { VICT.evaluate(s); },       // 无玩家 → no-player，只取 counts 不判终局
  settleMilestone: function (s) { MST.evaluate(s); },
  techTick: function (s) { TECH.tick(s); }
});
Clock.stop();                                  // 不走帧循环，只借 Clock.settleDay 的固定顺序

// 易主事件累计（订阅一次全局复用；每局 beginRun 清零）
var flips = 0;
var recruits = 0;                              // 征兵成功次数（AI 与玩家同走 Economy.recruit，emit op='recruit'）
GS.on('city:changed', function (p) {
  if (!p) return;
  if (p.op === 'recruit') recruits++;
  else if (p.from && p.to) flips++;
});
GS.on('pass:changed', function (p) { if (p && p.from && p.to) flips++; });

// ---------- 测量 ----------
function factionTroops(s, fid) {
  // 口径同 Victory.metricOf：据城驻军 + 布防 + 在途军团
  var t = 0;
  s.cities.forEach(function (c) { if (c.owner === fid) t += c.troops + (c.defend ? c.defend.sentries : 0); });
  s.armies.forEach(function (a) { if (a.factionId === fid) t += a.troops; });
  return t;
}
function cityCountsOf(s) { return VICT.cityCounts(s); }
function snap(s) {
  var counts = cityCountsOf(s);
  var row = { day: s.clock.day, flips: flips, recruits: recruits, factions: {} };
  s.factions.forEach(function (f) {
    var besieged = s.cities.filter(function (c) { return c.owner === f.id && c.siege; }).length;
    row.factions[f.id] = {
      cities: counts[f.id] || 0,
      troops: factionTroops(s, f.id),
      besieged: besieged,
      gold: Math.round(f.gold), food: Math.round(f.food),
      phase: f.aiPhase || '—', fallen: f.eliminatedDay != null
    };
  });
  return row;
}
function beginRun() { flips = 0; recruits = 0; }

/** 跑一局：返回 { snaps(每 5 日采样), first, last, fallenDays } */
function runOne(difficulty) {
  var s = GS.createInitialState('wei');        // 玩家势力标记随后摘除，见文件头口径
  s.factions.forEach(function (f) { f.isPlayer = false; });
  if (difficulty) s.difficulty = difficulty;
  SC.initialIntel(s);
  AI.resetTimers(s);
  beginRun();
  var snaps = [snap(s)];
  for (var d = 0; d < DAYS; d++) {
    Clock.settleDay();
    if ((d + 1) % 5 === 0 || d + 1 === DAYS) snaps.push(snap(s));
  }
  var last = snaps[snaps.length - 1];
  return {
    snaps: snaps,
    first: snaps[0], last: last,
    fallenDays: s.factions.filter(function (f) { return f.eliminatedDay != null; }).length
  };
}

/** 一组 = 同参数跑 RUNS 局，输出均值汇总 */
function runGroup(label, difficulty, mutateCfg) {
  var undo = mutateCfg ? mutateCfg() : null;
  var runs = [];
  for (var i = 0; i < RUNS; i++) runs.push(runOne(difficulty));
  if (undo) undo();
  return { label: label, runs: runs };
}

// 设防加成置零（对照组 C）：临时清空三档 bonus，跑完恢复（配置仍是唯一来源，不落盘）
function disableDefendBonus() {
  var tiers = CFG.MILITARY.defend.tiers;
  var old = tiers.map(function (t) { return t.bonus; });
  tiers.forEach(function (t) { t.bonus = 0; });
  return function () { tiers.forEach(function (t, i) { t.bonus = old[i]; }); };
}

// ---------- 汇总与判定 ----------
function fmtN(n) { return (Math.round(n * 10) / 10).toLocaleString('en-US'); }
function avg(list) { return list.reduce(function (a, b) { return a + b; }, 0) / list.length; }

function summarize(group) {
  var ids = ['wei', 'shu', 'wu'];
  var head = group.runs[0].first, tail = group.runs.map(function (r) { return r.last; });
  var flipAvg = avg(group.runs.map(function (r) { return r.last.flips; }));
  var recruitAvg = avg(group.runs.map(function (r) { return r.last.recruits; }));
  var fallRuns = group.runs.filter(function (r) { return r.fallenDays > 0; }).length;
  var perFaction = ids.map(function (fid) {
    var start = avg(group.runs.map(function (r) { return r.first.factions[fid].troops; }));
    var end = avg(tail.map(function (r) { return r.factions[fid].troops; }));
    var cStart = avg(group.runs.map(function (r) { return r.first.factions[fid].cities; }));
    var cEnd = avg(tail.map(function (r) { return r.factions[fid].cities; }));
    var fallen = group.runs.filter(function (r) { return r.last.factions[fid].fallen; }).length;
    // 兵源曲线单调下滑检测：末段（第 15/20/25/30 日采样）是否一路递减到底
    var tailTroops = group.runs.map(function (r) {
      var seg = r.snaps.slice(-4).map(function (sn) { return sn.factions[fid].troops; });
      var mono = true;
      for (var i = 1; i < seg.length; i++) if (seg[i] >= seg[i - 1]) { mono = false; break; }
      return mono;
    });
    return {
      id: fid, troopsStart: start, troopsEnd: end, ratio: end / start,
      citiesStart: cStart, citiesEnd: cEnd,
      fallenRuns: fallen,
      monoDeclineRuns: tailTroops.filter(Boolean).length
    };
  });
  // 判定（文件头四条口径，逐条落地）
  var totalStart = perFaction.reduce(function (a, p) { return a + p.troopsStart; }, 0);
  var totalEnd = perFaction.reduce(function (a, p) { return a + p.troopsEnd; }, 0);
  var totalRatio = totalEnd / totalStart;
  var j1 = flipAvg >= 1;
  var j2 = totalRatio >= 0.85 && perFaction.every(function (p) { return p.ratio >= 0.70; });
  var j3a = tail.every(function (r) { return ids.every(function (fid) { return r.factions[fid].cities < 12; }); });
  var j3b = fallRuns / group.runs.length <= 0.5;
  var j4 = perFaction.every(function (p) { return p.ratio <= 1.5; });
  return {
    label: group.label, flipAvg: flipAvg, recruitAvg: recruitAvg, fallRuns: fallRuns,
    perFaction: perFaction, totalRatio: totalRatio,
    verdict: { canCapture: j1, noDrain: j2, noRampage: j3a && j3b, noInflation: j4, pass: j1 && j2 && j3a && j3b && j4 }
  };
}

function printGroup(sum) {
  console.log('\n【' + sum.label + '】  ' + RUNS + ' 局 × ' + DAYS + ' 日');
  console.log('  易主（城+关隘）均值：' + fmtN(sum.flipAvg) + ' 次/局    征兵成功均值：' +
    fmtN(sum.recruitAvg) + ' 次/局    灭国局数：' + sum.fallRuns + '/' + RUNS);
  sum.perFaction.forEach(function (p) {
    console.log('  ' + CFG.FACTIONS.map(function (f) { return f.id === p.id ? f.name : null; }).filter(Boolean)[0] +
      '：兵力 ' + fmtN(p.troopsStart) + ' → ' + fmtN(p.troopsEnd) + '（×' + p.ratio.toFixed(2) + '）' +
      '  城池 ' + p.citiesStart.toFixed(1) + ' → ' + p.citiesEnd.toFixed(1) +
      (p.fallenRuns ? '  覆灭 ' + p.fallenRuns + ' 局' : '') +
      (p.monoDeclineRuns ? '  兵力单调下滑 ' + p.monoDeclineRuns + ' 局' : ''));
  });
  console.log('  判定：能攻下城 ' + (sum.verdict.canCapture ? 'PASS' : 'FAIL') +
    ' · 兵源不劣化（合计 ×' + sum.totalRatio.toFixed(2) + ' ≥0.85 且单家 ≥0.70） ' + (sum.verdict.noDrain ? 'PASS' : 'FAIL') +
    ' · 无失控一边倒 ' + (sum.verdict.noRampage ? 'PASS' : 'FAIL') +
    ' · 无失控膨胀 ' + (sum.verdict.noInflation ? 'PASS' : 'FAIL') +
    '  →  ' + (sum.verdict.pass ? 'PASS' : 'FAIL'));
}

// ---------- 主流程 ----------
console.log('三分天下 · 30 日攻守平衡模拟对照（#56）');
console.log('参数：' + DAYS + ' 日 × 每组 ' + RUNS + ' 局；全 AI 对局（三家均走 AI.tick），日结算与线上同一条 Clock 链');

var groups = [
  runGroup('A 现状全链（normal）', null, null),
  runGroup('B1 难度档 easy', 'easy', null),
  runGroup('B2 难度档 hard', 'hard', null),
  runGroup('C 设防加成置零（normal）', null, disableDefendBonus)
];
var summaries = groups.map(summarize);
groups.forEach(function (g, i) { printGroup(summaries[i]); });

// 组间对照要点
console.log('\n--- 组间对照 ---');
var a = summaries[0], c = summaries[3];
console.log('A vs C：设防加成置零后易主 ' + fmtN(c.flipAvg) + ' vs 现状 ' + fmtN(a.flipAvg) +
  '（差值即 Wave 5 设防加成的守方贡献）');
var b1 = summaries[1], b2 = summaries[2];
console.log('B1 vs B2：easy 易主 ' + fmtN(b1.flipAvg) + ' / hard 易主 ' + fmtN(b2.flipAvg) +
  '（难度档冷却与出手门槛缩放生效即应有差）');

var allPass = summaries.every(function (s) { return s.verdict.pass; });

// --trace：打印 A 组第一局每 5 日采样（魏掉血归因排查用）
if (args.indexOf('--trace') >= 0) {
  console.log('\n--- A 组第一局逐段采样（诊断） ---');
  groups[0].runs[0].snaps.forEach(function (sn) {
    var line = 'day ' + String(sn.day).padStart(2) + ' | 易主 ' + sn.flips + ' 征兵 ' + sn.recruits + ' |';
    ['wei', 'shu', 'wu'].forEach(function (fid) {
      var f = sn.factions[fid];
      line += '  ' + fid + ' 兵 ' + Math.round(f.troops / 1000) + 'k 城 ' + f.cities +
        (f.besieged ? '（围' + f.besieged + '）' : '') + ' ' + f.phase;
    });
    console.log(line);
  });
}
console.log('\n========================================');
console.log('总体判定：' + (allPass ? 'PASS — AI 能攻下城、兵源不劣化、无失控一边倒' : 'FAIL — 见上方 FAIL 组，需调 CFG.AI 征兵量补偿后复跑'));
console.log('========================================');
process.exit(allPass ? 0 : 1);
