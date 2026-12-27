/**
 * Wave 5 全验证（Node 纯逻辑，无 DOM）
 * 用法：node tools/verify-wave5.js  （在 sanguo/ 目录下执行）
 * 覆盖：配置与状态骨架 → 防守指令（扣兵扣金/政令点/拒绝不扣点/留兵下限不变量/多退少补）
 *      → 结算读加成（含设防击退与城破清姿态）→ 到期清理
 *      → 旬事件（每旬 roll、pending、处置效果、产出系数、逾期与超上限托管、全部忽略）
 *      → 里程碑（notify / evaluate / 奖励与上限 / 去重）→ 存档往返 → 时钟顺序与随暂停停
 */
'use strict';
require('../js/game-config.js');
require('../js/pixel-art.js');
require('../js/game-data.js');
require('../js/game-state.js');
require('../js/command.js');
require('../js/systems/economy.js');
require('../js/systems/military.js');
// 围城变数（疫病/夜袭）压住（rng 恒 1 不命中）：本套只验 Wave 5 基线行为，变数在 verify-siege §16 单独验
var MILW5 = (typeof window !== 'undefined' ? window : global).Military;
MILW5.setRng(function () { return 1; });
require('../js/storage.js');
require('../js/systems/victory.js');
require('../js/systems/events.js');
require('../js/systems/milestones.js');
require('../js/clock.js');

var CFG = global.GameConfig, GS = global.GameState, CMD = global.Command, MIL = global.Military;
var EVS = global.Events, MST = global.Milestones, Save = global.GameSave, Clock = global.Clock;
var D = CFG.MILITARY.defend, EC = CFG.EVENTS;
var pass = 0, fail = 0, cur = '';

function section(name) { cur = name; console.log('\n=== ' + name + ' ==='); }
function ok(desc, cond, extra) {
  if (cond) { pass++; console.log('  PASS  ' + desc + (extra ? '  [' + extra + ']' : '')); }
  else { fail++; console.log('  FAIL  ' + desc + (extra ? '  [' + extra + ']' : '')); }
}
function eq(desc, a, b) { ok(desc, a === b, '实际 ' + JSON.stringify(a) + ' / 期望 ' + JSON.stringify(b)); }
function equal(desc, a, b) { eq(desc, a, b); }

function fresh(playerId) { return GS.createInitialState(playerId || 'wei'); }
function city(id) { return GS.cityById(id); }
function player() { return GS.playerFaction(); }
function row(id) {
  var list = GS.getState().milestones || [];
  for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
  return null;
}
function lastLog() { var l = GS.getState().log; return l[l.length - 1] || ''; }
function hasLog(kw) { return GS.getState().log.some(function (t) { return t.indexOf(kw) >= 0; }); }
// 固定事件序列：rng 只取给定值，循环末尾恒返回 0（旬判定与最低权重项之外不再随机）
function seqRng(list) {
  var i = 0;
  EVS.setRng(function () { return i < list.length ? list[i++] : 0; });
}

// ---------------------------------------------------------------- 1. 配置与状态骨架
section('1. 配置层与状态骨架（配置化原则）');
equal('防守三档', D.tiers.length, 3);
equal('三档 labels', D.tiers.map(function (t) { return t.label; }).join('/'), '警戒/固守/死守');
equal('加成上限 0.30（防过强）', D.tiers[2].bonus, 0.30);
equal('持续 10 日', D.durationDays, 10);
equal('defend 政令点 = 1', CMD.COSTS.defend, 1);
ok('OPS.defend 已启用', CFG.OPS.some(function (o) { return o.type === 'defend' && o.enable === true; }));
ok('OPS.defend 无「后续开放」hint', !CFG.OPS.filter(function (o) { return o.type === 'defend'; })[0].hint);
equal('旬长度', EC.xunDays, 10);
equal('事件类型 6 类', EC.defs.length, 6);
ok('每类事件都有 default 选项', EC.defs.every(function (d) { return d.options.some(function (o) { return o.default; }); }));
ok('事件效果只含 mods/morale/goldCost（不改粮兵底数）', EC.defs.every(function (d) {
  return d.options.every(function (o) {
    return Object.keys(o).every(function (k) { return ['text', 'default', 'mods', 'morale', 'goldCost', 'log'].indexOf(k) >= 0; });
  });
}));
ok('里程碑链带 kind 与 reward', CFG.MILESTONES.every(function (m) { return !!m.kind && !!m.reward; }));
equal('stateVersion 现为 5（v4 起 siege，v5 起武将三职与任命字段）', CFG.STARTING.stateVersion, 5);
equal('GS.STATE_VERSION', GS.STATE_VERSION, 5);

fresh();
ok('新建局每城有 defend 空姿态', GS.getState().cities.every(function (c) { return c.defend && c.defend.until === 0 && c.defend.bonus === 0; }));
ok('新建局每城 mods 为空数组', GS.getState().cities.every(function (c) { return Array.isArray(c.mods) && !c.mods.length; }));
ok('events.pending / history 就绪', !!GS.getState().events.pending && !!GS.getState().events.history);
equal('里程碑链初始未达成', GS.getState().milestones.filter(function (m) { return m.done; }).length, 0);

// ---------------------------------------------------------------- 2. 防守指令
section('2. 防守指令：三档投入与拒绝路径');
var s = fresh();
var pf = player();
pf.gold = 100000; pf.decreePoints = 10;
var c = city('luoyang');
var t0 = c.troops, g0 = pf.gold, d0 = pf.decreePoints;
var r = CMD.issue('defend', { cityId: 'luoyang', level: 1 });
ok('警戒设防成功', r.ok, r.msg);
equal('扣兵 = 城内 10%', c.troops, t0 - Math.floor(t0 * D.tiers[0].troopsPct));
equal('扣金 = 档位 200', pf.gold, g0 - 200);
equal('扣政令点 1', pf.decreePoints, d0 - 1);
equal('姿态 bonus', c.defend.bonus, 0.10);
equal('姿态 level', c.defend.level, 1);
equal('姿态 until', c.defend.until, s.clock.day + 10);
equal('姿态 sentries', c.defend.sentries, Math.floor(t0 * 0.10));
ok('日志含设防', hasLog('警戒设防'), lastLog());
ok('日志含到期日', hasLog('至第 ' + c.defend.until + ' 日'), lastLog());

// 拒绝路径
var other = GS.getState().cities.filter(function (x) { return x.owner !== pf.id; })[0];
var rBad = CMD.issue('defend', { cityId: other.id, level: 2 });
ok('非己方城拒绝', !rBad.ok, rBad.msg);
var rPass = CMD.issue('defend', { cityId: 'hulao', level: 2 });
ok('关隘拒绝设防', !rPass.ok, rPass.msg);
var badT0 = other.troops, badG = pf.gold, badD = pf.decreePoints;
CMD.issue('defend', { cityId: other.id, level: 2 });
equal('拒绝后敌城兵力不变', other.troops, badT0);
equal('拒绝后金币不变', pf.gold, badG);
equal('拒绝后政令点不变', pf.decreePoints, badD);
pf.decreePoints = 0;
var rNoDecree = CMD.issue('defend', { cityId: 'changan', level: 3 });
ok('政令点不足拒绝', !rNoDecree.ok, rNoDecree.msg);
equal('政令点不足不扣点', pf.decreePoints, 0);
equal('政令点不足不改兵', city('changan').troops, 50000);
var c2 = city('changan');
ok('未知档位拒绝', !CMD.issue('defend', { cityId: 'changan', level: 9 }).ok);
ok('level 非数字拒绝', !CMD.issue('defend', { cityId: 'changan', level: 'x' }).ok);

// 金币不足
fresh();
pf = player(); pf.gold = 100; pf.decreePoints = 10;
var c3 = city('luoyang'); var t3 = c3.troops;
var rPoor = CMD.issue('defend', { cityId: 'luoyang', level: 3 });
ok('金币不足拒绝', !rPoor.ok, rPoor.msg);
equal('金币不足不扣兵', c3.troops, t3);
equal('金币不足不扣金', pf.gold, 100);
equal('金币不足姿态未置', c3.defend.sentries, 0);

// 多退少补 + 留兵下限不变量
section('3. 重复下令：档位刷新与投兵差额多退少补');
s = fresh(); pf = player(); pf.gold = 1e6; pf.decreePoints = 50;
var cc = city('yecheng');
CMD.issue('defend', { cityId: 'yecheng', level: 2 });           // 固守：20%
var held2 = cc.defend.sentries, tp2 = cc.troops;
equal('固守投兵 = 20%', held2, Math.floor(48000 * 0.2));
CMD.issue('defend', { cityId: 'yecheng', level: 3 });           // 升死守：池子不变 → 30%
var pool = tp2 + held2;
equal('升档投兵 = 池子 30%', cc.defend.sentries, Math.floor(pool * 0.3));
equal('升档从城内补投差额', cc.troops, tp2 - (cc.defend.sentries - held2));
equal('升档刷新到期日', cc.defend.until, s.clock.day + 10);
var held3 = cc.defend.sentries, tp3 = cc.troops;
CMD.issue('defend', { cityId: 'yecheng', level: 1 });           // 降警戒：10% → 退回差额
equal('降档投兵 = 池子 10%', cc.defend.sentries, Math.floor((tp3 + held3) * 0.1));
ok('降档退回兵力（城内变多）', cc.troops > tp3, tp3 + ' → ' + cc.troops);
equal('降档后 sentries + troops = 池子', cc.troops + cc.defend.sentries, tp3 + held3);

// 留兵下限：配置里最高档只投 30%，该下限在任何兵力下都不被击穿（不变量校验）
var keep = true, probe = [1, 2, 3, 10, 101, 1000, 5000, 24000];
probe.forEach(function (n) {
  [1, 2, 3].forEach(function (lv) {
    fresh(); var f2 = player(); f2.gold = 1e6; f2.decreePoints = 50;
    var x = city('luoyang'); x.troops = n;
    var rr = CMD.issue('defend', { cityId: 'luoyang', level: lv });
    if (!rr.ok && n > 3) keep = false;
    if (x.troops < D.minKeep) keep = false;
  });
});
ok('投兵后城内恒 ≥ minKeep（' + D.minKeep + '）', keep);
// 空城（0 兵）：留兵下限直接把令拒了，且一分不扣
fresh(); pf = player(); pf.gold = 1e6; pf.decreePoints = 50;
var tiny = city('luoyang'); tiny.troops = 0;
var g0 = pf.gold, d0 = pf.decreePoints;
var rEmpty = CMD.issue('defend', { cityId: 'luoyang', level: 3 });
ok('空城不可设防（留兵下限生效）', !rEmpty.ok, rEmpty.msg);
ok('拒绝原因写明留兵下限', rEmpty.msg.indexOf('留 ' + D.minKeep + ' 兵') >= 0, rEmpty.msg);
equal('空城拒绝不扣金', pf.gold, g0);
equal('空城拒绝不扣政令点', pf.decreePoints, d0);
equal('空城拒绝姿态未置', city('luoyang').defend.sentries, 0);
equal('空城拒绝城池兵力不变', city('luoyang').troops, 0);

// ---------------------------------------------------------------- 4. 结算读加成
section('4. settleMarch 读防御加成（含里程碑与城破）');
var AI_ID = fresh().factions.filter(function (f) { return !f.isPlayer; })[0].id;
/**
 * 造一场「抵达即结算」的攻城：tierLv=0 → 玩家攻无设防的 AI 城（基线）；
 * tierLv>0 → 该城归玩家并已设防，AI 军来攻（结算需读防御加成，击退才解锁里程碑）。
 */
function setupAttack(atkTroops, tgtTroops, tierLv) {
  var st = fresh();
  var f2 = player(); f2.gold = 1e6; f2.decreePoints = 50;
  var tgt = city('jinan');                       // 无城墙城，排除城墙变量
  tgt.buildings = [];
  tgt.troops = tgtTroops;
  var fromId, armyOwner;
  if (tierLv) {
    tgt.owner = f2.id;
    CMD.issue('defend', { cityId: 'jinan', level: tierLv });
    fromId = 'chengdu'; armyOwner = AI_ID;
    city('chengdu').owner = AI_ID;
  } else {
    tgt.owner = AI_ID;
    fromId = 'luoyang'; armyOwner = f2.id;
  }
  city(fromId).troops = 200000;
  st.armies.push({
    id: 'w5army', owner: armyOwner, fromId: fromId, toId: 'jinan',
    troops: atkTroops, progress: 1, path: [fromId, 'jinan'], from: fromId, to: 'jinan', eta: st.clock.day
  });
  return st;
}
// 无设防：20000 × 50% = 10000 守力 < 攻方 26000 × 45% = 11700 → 城破
var st = setupAttack(26000, 20000, 0);
var tgt = city('jinan');
MIL.settleMarch(st);
equal('无设防时城被攻下', tgt.owner, player().id);
ok('基线破城日志无「设防」字样', !hasLog('设防，守军战力'), lastLog());
// 同一支军队、同一座城：死守后守军 =（14000 + 6000）× 80% = 16000 > 攻方战力 11700 → 当日不克
// Wave 5.2：战力比 0.73 落在 [withdrawRatio, swiftRatio) 的围城带，不再当日判负，转入围城相持
st = setupAttack(26000, 20000, 3);
tgt = city('jinan');
var held = tgt.defend.sentries, inner = tgt.troops;
var sinceDay = st.clock.day;
equal('布防兵力从城内划出', held, Math.floor(20000 * 0.3));
equal('设防前后守军合计守恒', inner + held, 20000);
MIL.settleMarch(st);
equal('死守（守军 × 80%）使当日不陷落', tgt.owner, player().id);
equal('抵达不克 → 围军留驻且转围城态', st.armies.length + ':' + st.armies[0].phase, '1:siege');
ok('战报写明转入围城相持', hasLog('转入围城相持'), lastLog());
equal('城上被围标记随抵达挂起', tgt.siege && tgt.siege.since, sinceDay);
equal('转围城当日不追加单日败退折损', tgt.troops, inner);
ok('相持未终局不解锁「守住一次进攻」', !row('hold_attack').done);
// 相持推进：守军（含布防兵）逐日折损、民心逐日受压，战力比被磨平后破城
var fallDay = 0, guardSeen = [];
for (var i = 0; i <= CFG.SIEGE.maxDays; i++) {
  st.clock.day = sinceDay + 1 + i;
  MIL.settleSiege(st);
  guardSeen.push(city('jinan').troops + city('jinan').defend.sentries);
  if (!st.armies.length) { fallDay = st.clock.day; break; }
}
equal('死守把当日丢城撑成 4 日相持后破城', fallDay - sinceDay, 4);
equal('破城归属攻方 AI', city('jinan').owner, AI_ID);
ok('守军逐日折损（相持期单调下降）', guardSeen.every(function (v, i) {
  return i === 0 || v < guardSeen[i - 1];
}), guardSeen.join('>'));
// 悬殊兵力（战力比 < withdrawRatio）仍是当日击退：Wave 5 的单日折损与里程碑口径只在悬殊局保留
st = setupAttack(12000, 20000, 3);
tgt = city('jinan');
held = tgt.defend.sentries; inner = tgt.troops;
MIL.settleMarch(st);
equal('悬殊兵力当日击退（归属未变）', tgt.owner, player().id);
equal('击退后城内兵力折至 75%', tgt.troops, Math.round(inner * CFG.MILITARY.loseDefenderPct));
equal('击退后布防兵同样折损', tgt.defend.sentries, Math.round(held * CFG.MILITARY.loseDefenderPct));
ok('战报写明设防加成', hasLog('设防，守军战力 +30%'), lastLog());
ok('设防击退解锁「守住一次进攻」', row('hold_attack').done);
equal('击退后残部退回出发城', city('chengdu').troops, 200000 + Math.round(12000 * CFG.MILITARY.loseSurvivorPct));
equal('结算后行军队列清空', st.armies.length, 0);
// 最低档同样改变结局：无姿态当日破城，警戒则转入相持（加成来自姿态本身）
st = setupAttack(26000, 20000, 1);
tgt = city('jinan');
MIL.settleMarch(st);
equal('警戒（守军 × 60% = 12000）使当日不克', tgt.owner, player().id);
equal('警戒档同样转入围城相持', st.armies[0].phase, 'siege');
// 城破则布防瓦解（攻方压倒性兵力）
st = setupAttack(80000, 20000, 3);
tgt = city('jinan');
MIL.settleMarch(st);
equal('兵力压倒仍可破设防城', tgt.owner, AI_ID);
equal('城破后 sentries 清零', tgt.defend.sentries, 0);
equal('城破后 bonus 清零', tgt.defend.bonus, 0);
equal('城破后 until 清零', tgt.defend.until, 0);
ok('破城日志无「设防」字样', !hasLog('设防，守军战力'));

// ---------------------------------------------------------------- 5. 到期清理
section('5. 防御姿态到期清理');
s = fresh(); pf = player(); pf.gold = 1e6; pf.decreePoints = 50;
CMD.issue('defend', { cityId: 'luoyang', level: 2 });
var due = city('luoyang').defend.until;
s.clock.day = due;
var changed = MIL.settleDefend(s);
equal('到期当日（day == until）仍有效', changed.length, 0);
equal('到期当日 bonus 保留', city('luoyang').defend.bonus, 0.20);
s.clock.day = due + 1;
changed = MIL.settleDefend(s);
equal('次日清零并回报变更城', changed.join(','), 'luoyang');
equal('清零后 until', city('luoyang').defend.until, 0);
equal('清零后 bonus', city('luoyang').defend.bonus, 0);
ok('到期写日志', hasLog('防御姿态到期'), lastLog());
var tAfter = city('luoyang').troops;
MIL.settleDefend(s);
equal('再次结算无变更（幂等）', MIL.settleDefend(s).length, 0);
ok('到期不退还投入兵力（城池兵力不变）', city('luoyang').troops === tAfter);

// ---------------------------------------------------------------- 6. 旬事件
section('6. 旬事件 roll / 处置 / 产出系数');
EVS.setRng(null);
s = fresh();
ok('第 1 日是旬首日（开局即有事件判定）', ((1 - 1) % EC.xunDays) === 0);
ok('第 11 日是旬首日', ((11 - 1) % EC.xunDays) === 0);
ok('第 12 日非旬首日', ((12 - 1) % EC.xunDays) !== 0);

// 玩家事件入 pending：rng 取 0.5（通过 chance）+ 权重落在第一项
seqRng([0.5, 0]);
s.clock.day = 11;
var rolled = EVS.settleDay(s);
equal('旬日命中 1 件事件（同旬最多 1 件）', rolled.length, 1);
equal('pending 收到 1 件', s.events.pending.length, 1);
var ev = s.events.pending[0];
equal('事件归属玩家势力', ev.factionId, player().id);
equal('事件目标为己方城', city(ev.cityId).owner, player().id);
equal('事件带 2 个选项', ev.options.length, 2);
ok('事件快照含效果字段', ev.options.every(function (o) { return 'mods' in o && 'goldCost' in o; }));
equal('玩家事件只挂起不自动了结', s.events.history.filter(function (h) { return h.factionId === player().id; }).length, 0);
ok('AI 两家事件即时了结并入 history', s.events.history.length >= 1, '历史 ' + s.events.history.length + ' 条');
// 同一天再结算一次不重复（非旬日）
s.clock.day = 12;
seqRng([0.5, 0]);
equal('次日（非旬日）不再 roll', EVS.settleDay(s).length, 0);
equal('pending 仍为 1 件', s.events.pending.length, 1);

// 处置：mods 与民心、金币消耗
var optWithMod = null, optIdx = -1;
ev.options.forEach(function (o, i) { if (o.mods && o.mods.length && optIdx < 0) { optWithMod = o; optIdx = i; } });
var cityBefore = city(ev.cityId);
var moraleBefore = cityBefore.morale, goldBefore = player().gold;
var histPlayerBefore = s.events.history.filter(function (h) { return h.factionId === player().id; }).length;
var res = EVS.resolve(s, { id: ev.id, option: optIdx });
ok('处置成功', res.ok, res.msg);
equal('处置后 pending 清空', s.events.pending.length, 0);
equal('处置写入 history', s.events.history.filter(function (h) { return h.factionId === player().id; }).length, histPlayerBefore + 1);
equal('history 记录所选选项', s.events.history[0].option, optWithMod.text);
if (optWithMod.mods.length) {
  var mod = cityBefore.mods[0];
  equal('mods.kind', mod.kind, optWithMod.mods[0].kind);
  equal('mods.factor', mod.factor, optWithMod.mods[0].factor);
  equal('mods.until = day + days', mod.until, s.clock.day + optWithMod.mods[0].days);
}
if (optWithMod.morale) ok('民心按选项变动', cityBefore.morale !== moraleBefore, moraleBefore + ' → ' + cityBefore.morale);
if (optWithMod.goldCost) equal('金币按选项扣除', player().gold, goldBefore - optWithMod.goldCost);
var kind = optWithMod.mods[0].kind;
equal('factor 生效值', EVS.factor(cityBefore, kind, s.clock.day), optWithMod.mods[0].factor);
equal('factor 过期回落 1.0', EVS.factor(cityBefore, kind, optWithMod.mods[0].until + 1), 1);
equal('另一类产出系数不受影响', EVS.factor(cityBefore, kind === 'gold' ? 'food' : 'gold', s.clock.day), 1);
ok('效果日志已入战报', hasLog('：'), lastLog());
equal('无效 id 处置被拒', EVS.resolve(s, { id: 'nope', option: 0 }).ok, false);
equal('越界选项被拒', EVS.resolve(s, { id: ev.id, option: 99 }).ok, false);

// 逾期托管
seqRng([0.5, 0]);
s.clock.day = 21;
EVS.settleDay(s);
equal('第 21 旬又入 1 件', s.events.pending.length, 1);
var ev2 = s.events.pending[0];
var defOpt = ev2.options.filter(function (o) { return o.default; })[0];
var histBefore = s.events.history.length;
s.clock.day = 21 + EC.autoAfterDays + 1;
EVS.settleDay(s);
equal('逾期自动按默认选项了结', s.events.pending.length, 0);
equal('逾期了结写入 history', s.events.history.length, histBefore + 1);
equal('逾期了结用的是默认选项', s.events.history[s.events.history.length - 1].option, defOpt.text);
ok('逾期托管写日志（逾期待办）', hasLog('逾期待办'), lastLog());

// 超上限托管：同一旬日反复结算（模拟玩家长期不处置导致队列堆积）→ 不得突破 pendingCap
seqRng([0.5, 0]);
var capS = fresh();
capS.clock.day = 31;
for (var k = 0; k < EC.pendingCap + 2; k++) EVS.settleDay(capS);
ok('pending 不超过 pendingCap（' + EC.pendingCap + '）', capS.events.pending.length <= EC.pendingCap, '现 ' + capS.events.pending.length);
ok('挤掉的旧事件按默认了结并留痕', capS.events.history.some(function (h) { return h.factionId === player().id; }));
ok('待办已满有日志标注', capS.log.some(function (t) { return t.indexOf('待办已满') >= 0; }), capS.log[capS.log.length - 1]);
s = capS;
var skip = EVS.skipAll(s);
ok('全部忽略返回处理条数', skip.ok && skip.count >= 1, skip.msg);
equal('全部忽略后清空 pending', s.events.pending.length, 0);
equal('空队列再忽略不报错', EVS.skipAll(s).count, 0);

// AI 势力事件不弹窗、直接生效
seqRng([0.5, 0]);
s = fresh();
s.clock.day = 11;
var ai = s.factions.filter(function (f) { return !f.isPlayer; })[0];
var before = s.events.history.length;
EVS.settleDay(s);
var aiHist = s.events.history.filter(function (h) { return h.factionId !== player().id; });
ok('AI 事件即时了结（不入 pending）', aiHist.length >= 1 && s.events.pending.every(function (p) { return p.factionId === player().id; }), 'AI 历史 ' + aiHist.length + ' / 总历史 ' + (s.events.history.length - before));
equal('玩家 pending ≤ 1 件', s.events.pending.length, 1);
EVS.setRng(null);

// ---------------------------------------------------------------- 7. 里程碑
section('7. 霸业里程碑链');
s = fresh(); pf = player();
var g0b = pf.gold, dp0 = pf.decreePoints;
var mHulao = CFG.MILESTONES.filter(function (m) { return m.kind === 'pass'; })[0];
var got = MST.notify(mHulao.kind, { passId: mHulao.target, factionId: pf.id });
equal('夺指定关隘解锁 1 条', got.length, 1);
equal('条目 id', got[0].id, mHulao.id);
equal('奖励金币入账', pf.gold, g0b + mHulao.reward.gold);
equal('奖励政令点入账', pf.decreePoints, Math.min(CFG.DECREE.max, dp0 + (mHulao.reward.decree || 0)));
ok('里程碑达成入日志', hasLog('霸业里程碑达成'), lastLog());
equal('重复达成不再发奖', MST.notify(mHulao.kind, { passId: mHulao.target, factionId: pf.id }).length, 0);
equal('金币不重复发放', pf.gold, g0b + mHulao.reward.gold);
var otherFac = s.factions.filter(function (f) { return f.id !== pf.id; })[0];
var gOther = pf.gold;
equal('AI 夺同一关不算玩家进度', MST.notify(mHulao.kind, { passId: mHulao.target, factionId: otherFac.id }).length, 0);
equal('玩家金币未被 AI 战果改动', pf.gold, gOther);
equal('非目标关隘不解锁', MST.notify('pass', { passId: 'ruxu', factionId: pf.id }).length, 0);
// cityCount 类靠每日扫描
var mFive = CFG.MILESTONES.filter(function (m) { return m.kind === 'cityCount'; })[0];
s = fresh(); pf = player();
var foe = s.factions.filter(function (f) { return f.id !== pf.id; })[0].id;
s.cities.forEach(function (x) { x.owner = foe; });            // 先把玩家城清零，再精确凑数
equal('无城时不解锁', MST.evaluate(s).length, 0);
var n = 0;
s.cities.forEach(function (x) { if (n < mFive.target - 1) { x.owner = pf.id; n++; } });
equal('差 1 城不解锁', MST.evaluate(s).length, 0);
s.cities.forEach(function (x) { if (n < mFive.target && x.owner !== pf.id) { x.owner = pf.id; n++; } });
equal('实际玩家城数 = 目标', s.cities.filter(function (x) { return x.owner === pf.id; }).length, mFive.target);
var un = MST.evaluate(s);
equal('凑够 ' + mFive.target + ' 城解锁', un.length, 1);
equal('解锁条目为控制五城', un[0].id, mFive.id);
equal('evaluate 幂等（不重复发奖）', MST.evaluate(s).length, 0);
// defendHold 由 settleMarch 触发（第 4 节已验证 done），此处验玩家限定
s = fresh();
equal('设防击退只对玩家生效', MST.notify('defendHold', { cityId: 'luoyang', factionId: otherFac.id }).length, 0);
ok('未实现系统对应的里程碑保持锁定', !row('first_general').done);
var list = MST.list();
equal('list 条数 = 配置条数', list.length, CFG.MILESTONES.length);
ok('list 带奖励文案', list.every(function (m) { return /金|政令点/.test(m.reward); }), list[0].reward);
var prog = MST.progress();
equal('progress 总数', prog.total, CFG.MILESTONES.length);
equal('progress.done 计数一致', prog.done, GS.getState().milestones.filter(function (m) { return m.done; }).length);

// ---------------------------------------------------------------- 8. 存档往返
section('8. 存档承载防御姿态与事件队列');
function memBackend() {
  var map = {};
  return {
    getItem: function (k) { return Object.prototype.hasOwnProperty.call(map, k) ? map[k] : null; },
    setItem: function (k, v) { map[k] = String(v); },
    removeItem: function (k) { delete map[k]; }
  };
}
Save.setBackend(memBackend());
s = fresh(); pf = player(); pf.gold = 1e6; pf.decreePoints = 50;
CMD.issue('defend', { cityId: 'luoyang', level: 3 });
seqRng([0.5, 0]);
s.clock.day = 11;
EVS.settleDay(s);
MST.notify('pass', { passId: 'hulao', factionId: pf.id });
var sentrySnap = city('luoyang').defend.sentries, untilSnap = city('luoyang').defend.until;
var pendingSnap = s.events.pending.length, histSnap = s.events.history.length;
var sv = Save.save(s);
ok('存档写入', sv.ok, sv.msg);
fresh();                                        // 覆盖运行状态，模拟刷新
var ld = Save.load();
ok('读档通过（版本 v3）', ld.ok, ld.msg);
var back = GS.restoreState(ld.state);
ok('restoreState 接受', !!back);
equal('防御姿态 sentries 保留', city('luoyang').defend.sentries, sentrySnap);
equal('防御到期日保留', city('luoyang').defend.until, untilSnap);
equal('事件 pending 队列保留', back.events.pending.length, pendingSnap);
equal('事件 history 保留', back.events.history.length, histSnap);
ok('pending 事件仍可独立处置（选项快照自足）', EVS.resolve(back, { id: back.events.pending[0].id, option: 0 }).ok);
equal('里程碑进度保留', back.milestones.filter(function (m) { return m.done; }).length, 1);
// 旧档（无 defend/mods）读入补默认
var legacy = JSON.parse(JSON.stringify(ld.state));
legacy.version = GS.STATE_VERSION;
legacy.cities.forEach(function (x) { delete x.defend; delete x.mods; });
delete legacy.events;
var legacyBack = GS.restoreState(legacy);
ok('旧结构补默认 defend', legacyBack.cities.every(function (x) { return x.defend && x.defend.until === 0; }));
ok('旧结构补默认 mods', legacyBack.cities.every(function (x) { return Array.isArray(x.mods); }));
ok('旧结构补默认 events', !!legacyBack.events.pending && !!legacyBack.events.history);

// ---------------------------------------------------------------- 9. 时钟顺序与随暂停停
section('9. Clock 结算顺序（含 Wave 5 三钩子）与随暂停停');
var calls = [];
var frameFn = null;
global.requestAnimationFrame = function (fn) { frameFn = fn; return 1; };
global.performance = global.performance || { now: function () { return 0; } };
s = fresh();
s.clock.paused = true;
Clock.start({
  settleEconomy: function () { calls.push('economy'); },
  settleDefend: function () { calls.push('defend'); },
  settleDecree: function () { calls.push('decree'); },
  rollEvent: function () { calls.push('event'); },
  aiTick: function () { calls.push('ai'); },
  updateMarch: function () { calls.push('march'); },
  settleSiege: function () { calls.push('siege'); },   // Wave 5.2：围城相持逐日结算（行军之后）
  checkVictory: function () { calls.push('victory'); },
  settleMilestone: function () { calls.push('milestone'); },
  onFrame: function () {}
});
s.clock.accumulator = CFG.CLOCK.dayMs;         // 刚好一日：恢复后只结算一次
frameFn(1000);
equal('暂停时不推进任何结算', calls.length, 0);
equal('暂停时 accumulator 不扣减（不丢时间）', s.clock.accumulator, CFG.CLOCK.dayMs);
s.clock.paused = false;
frameFn(1001);
equal('恢复后按固定顺序结算', calls.join('>'), 'economy>defend>decree>event>ai>march>siege>victory>milestone');
ok('日期已推进', s.clock.day > 1, 'day=' + s.clock.day);
Clock.stop();
console.log('\n----------------------------------------');
console.log('Wave 5 校验：' + pass + ' PASS / ' + fail + ' FAIL');
console.log('----------------------------------------');
process.exit(fail ? 1 : 0);
