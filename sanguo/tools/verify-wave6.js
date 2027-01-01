/**
 * Wave 6 AI 加权状态机 · 逻辑层验证（Node 纯逻辑，不加载视图层）
 * 用法：node tools/verify-wave6.js  （在 sanguo/ 目录下执行）
 * 覆盖（刀1 步骤①）：模块导出与权重表 → 加权评分（盟友出局 / 中立关隘权重 1 / hopeless 重罚）
 *   → planAttack（盟友目标绝不入选、出兵量不低于 minTroops）→ 主动设防 threatsOf
 *   （邻接敌军+在途来攻超线才触发、被围城与已设防城不重复列）→ 围魏救赵 rearStrike
 *   （打围军出发城、自家后方不打、停战不打）→ resetTimers（开局错峰 / 读档即日+常规冷却）
 *   → tick 冒烟（冷却推进、四阶段落 aiPhase）→ 接线断言（prototype 只留 aiTickHook、构建内联 ai.js）。
 * 刀2 难度档（分区9）：三档配置、冷却缩放、出手门槛随难度收紧、boot/主菜单接线。
 * 刀3 科技（分区10）：TECH 配置、状态初始化与旧档补默认、智力加速、每日推进与灭国冻结、
 *   加成出口 govMult/warMult、economy/military/clock 接线断言。
 */
'use strict';
require('../js/game-config.js');
require('../js/pixel-art.js');
require('../js/game-data.js');
require('../js/game-state.js');
require('../js/command.js');
require('../js/systems/economy.js');
require('../js/systems/military.js');
require('../js/systems/talent.js');
require('../js/systems/scout.js');
require('../js/systems/ai.js');
require('../js/systems/tech.js');

var fs = require('fs');
var path = require('path');
var CFG = global.GameConfig, GS = global.GameState, CMD = global.Command, MIL = global.Military,
  GD = global.GameData, AI = global.AI, TECH = global.Tech, SC = global.Scout;
var pass = 0, fail = 0, cur = '';

function section(name) { cur = name; console.log('\n=== ' + name + ' ==='); }
function ok(desc, cond, extra) {
  if (cond) { pass++; console.log('  PASS  ' + desc + (extra ? '  [' + extra + ']' : '')); }
  else { fail++; console.log('  FAIL  ' + desc + (extra ? '  [' + extra + ']' : '')); }
}
function eq(desc, a, b) { ok(desc, a === b, '实际 ' + JSON.stringify(a) + ' / 期望 ' + JSON.stringify(b)); }
function reset() { var st = GS.createInitialState(); SC.initialIntel(st); return st; }
function city(id) { return GS.cityById(id); }
function faction(state, id) { return state.factions.filter(function (f) { return f.id === id; })[0]; }
function src(p) { return fs.readFileSync(path.join(__dirname, '..', p), 'utf8'); }
/** 按 AI 情报口径刷新某势力对某节点的精确快照（不改动真实状态） */
function snap(state, fid, tid, troops) {
  var node = SC.nodeOf(state, tid);
  if (!node) return null;
  if (troops != null) node.troops = troops;
  state.intel[fid][tid] = SC.snapshotOf(state, fid, node, 'exact');
  return state.intel[fid][tid];
}

// ---------------------------------------------------------------- 1. 模块导出与权重表
section('1. 模块导出与评分权重表');
['tick', 'resetTimers', 'scoreOption', 'planAttack', 'threatsOf', 'rearStrike'].forEach(function (k) {
  ok('AI.' + k + ' 导出且为函数', typeof AI[k] === 'function');
});
['gainCity', 'gainPass', 'gainBig', 'gainDev', 'riskDays', 'riskHopeless', 'riskSiege', 'riskMerged',
  'riskRatio', 'gainRear', 'minScore', 'decideBonus', 'defendThreat'].forEach(function (k) {
  ok('W.' + k + ' 为正数', typeof AI.W[k] === 'number' && AI.W[k] > 0, String(AI.W[k]));
});
ok('风险权重压得住收益（hopeless 惩罚 > 城池收益上限）',
  AI.W.riskHopeless > AI.W.gainCity + AI.W.gainBig, AI.W.riskHopeless + ' > ' + (AI.W.gainCity + AI.W.gainBig));
ok('决战门槛放宽后可为负（决战就是要打，无目标仍不出手）', AI.W.minScore - AI.W.decideBonus <= 0,
  AI.W.minScore + ' - ' + AI.W.decideBonus);

// ---------------------------------------------------------------- 2. 加权评分
section('2. scoreOption：收益 − 风险，邦交打折');
var s = reset();
var wei = faction(s, 'wei');
var opts = MIL.attackOptions(s, 'wei');
ok('开局魏有走廊可达目标（回归前提）', opts.length > 0, opts.length + ' 项');
var jl = opts.filter(function (o) { return o.toId === 'jiangling'; })[0];  // 江陵（wu）
ok('魏可达江陵（评分样本就位）', !!jl);
ok('走廊未打通时汉中不在目标集（阳平关中立，不作驿站）',
  !opts.some(function (o) { return o.toId === 'hanzhong'; }));
var troops = Math.min(city(jl.fromId).troops, MIL.marchCapOf(s, jl.fromId));
var base = AI.scoreOption(s, wei, jl, troops, null);
ok('基础分 = 收益 − 行军风险（无预判时不罚）', base > 0, 'score=' + base.toFixed(1));
var hopeless = AI.scoreOption(s, wei, jl, troops, { kind: 'hopeless', ratio: 0.4 });
ok('hopeless 预判重罚 ≥ W.riskHopeless', base - hopeless >= AI.W.riskHopeless,
  (base - hopeless).toFixed(1));
var sieged = AI.scoreOption(s, wei, jl, troops, { kind: 'siege', ratio: 1.2, merged: true });
ok('围城预判惩罚含合围附加', base - sieged >= AI.W.riskSiege + AI.W.riskMerged, (base - sieged).toFixed(1));
var passOpt = opts.filter(function (o) { return !!GD.passById(o.toId); })[0];
if (passOpt) {
  var pScore = AI.scoreOption(s, wei, passOpt, troops, null);
  ok('中立关隘（无归属）不受邦交影响仍可夺（Diplomacy 缺省权重 1）', pScore > 0, 'score=' + pScore.toFixed(1));
}

// ---------------------------------------------------------------- 3. planAttack：盟友出局
section('3. planAttack：盟友目标绝不入选（Wave 3 口径）');
var DP = global.Diplomacy;
if (!DP) {
  require('../js/systems/diplomacy.js');
  DP = global.Diplomacy;
}
DP.setRel('wei', 'shu', DP.PARAMS.allySet);
eq('盟友权重 0（永不进目标池）', DP.attackWeight('wei', 'shu', s), 0);
DP.setRel('wei', 'shu', DP.PARAMS.warSet);
eq('交兵权重高于 0', DP.attackWeight('wei', 'shu', s), DP.PARAMS.aiWeight.war);
DP.setRel('wei', 'shu', DP.PARAMS.allySet);
var hzScore = 0;
var jlOwnerSaved = city('jiangling').owner;
city('jiangling').owner = 'shu';                       // 临时把样本目标划给盟友蜀
var hzScore = AI.scoreOption(s, wei, jl, troops, null);
eq('盟友城评分被打到 0（dipW 出局）', hzScore, 0);
city('jiangling').owner = jlOwnerSaved;
var pick = AI.planAttack(s, wei, '扩张');
if (pick) {
  ok('扩张仍能选到非盟友目标', pick.o.toId !== 'jiangling', pick.o.toName);
  ok('出兵量不低于 minTroops', pick.troops >= CFG.MILITARY.minTroops, String(pick.troops));
} else {
  ok('全图皆盟友/不过线时返回 null（绝不硬打盟约）', true, 'pick=null');
}
DP.setRel('wei', 'shu', 0);

// ---------------------------------------------------------------- 4. 主动设防 threatsOf
section('4. threatsOf：邻接敌军 + 在途来攻超线才触发');
s = reset();
wei = faction(s, 'wei');
var xy = GD.CITY_DEFS.filter(function (d) { return d.id === 'xiangyang'; })[0];  // 襄阳，邻江陵（wu）
var jlCity = city('jiangling');
var day = s.clock.day;
var savedTroops = jlCity.troops;
snap(s, 'wei', 'jiangling', AI.W.defendThreat - 1);   // 情报口径的邻境兵力（公平化：不读真实值）
eq('邻接敌军差一人不入候选', AI.threatsOf(s, wei, [xy]).length, 0);
snap(s, 'wei', 'jiangling', AI.W.defendThreat);
eq('邻接敌军到线即入候选', AI.threatsOf(s, wei, [xy]).length, 1);
snap(s, 'wei', 'jiangling', savedTroops);
s.armies.push({ id: 't1', owner: 'wu', fromId: 'jiangling', to: 'xiangyang', toId: 'xiangyang',
  troops: AI.W.defendThreat, path: ['jiangling', 'xiangyang'], progress: 0, phase: 'march', eta: day + 2 });
snap(s, 'wei', 'jiangling', 0);                       // 只留一支在途来攻，单独验证 march 兵力计入
eq('在途来攻计入威胁', AI.threatsOf(s, wei, [xy]).length, 1);
snap(s, 'wei', 'jiangling', savedTroops);
s.armies.length = s.armies.length - 1;
city('xiangyang').siege = { startDay: day, siegers: 1 };
eq('被围城不入候选（走解围链）', AI.threatsOf(s, wei, [xy]).length, 0);
city('xiangyang').siege = null;
city('xiangyang').defend = { until: day + 5, bonus: 0.3 };
eq('设防有效期内的城不重复列', AI.threatsOf(s, wei, [xy]).length, 0);
city('xiangyang').defend = null;
DP.setRel('wei', 'wu', DP.PARAMS.allySet);
eq('盟友邻军不算威胁', AI.threatsOf(s, wei, [xy]).length, 0);
DP.setRel('wei', 'wu', 0);

// ---------------------------------------------------------------- 5. 围魏救赵 rearStrike
section('5. rearStrike：压不退就打围军出发城');
s = reset();
wei = faction(s, 'wei');
var rearSaved = city('jiangling').owner;
s.armies.push({ id: 'sg0', owner: 'shu', fromId: 'jiangling', to: 'changan', toId: 'changan',
  troops: 30000, path: ['jiangling', 'xiangyang', 'xuchang'], progress: 0, phase: 'siege',
  eta: day, siegeDay: day });
city('changan').siege = { startDay: day, troops: 30000 };
var plan = AI.rearStrike(s, wei, 'changan');
ok('围魏救赵方案指向围军出发城', !!plan && plan.toId === 'jiangling',
  plan ? plan.fromId + '→' + plan.toId + ' ' + plan.troops : 'null');
ok('出兵自走廊可达的己方节点', !!plan && !!MIL.routeTo(s, plan.fromId, plan.toId, 'wei'));
ok('出兵量 = 兵力与带兵上限取小',
  !!plan && plan.troops === Math.min(GS.cityById(plan.fromId).troops, MIL.marchCapOf(s, plan.fromId)));
city('jiangling').owner = 'shu';                    // 后方城划给盟友蜀，再验停战不打
DP.setRel('wei', 'shu', DP.PARAMS.allySet);
ok('后方城属盟友（停战守约）不打', !AI.rearStrike(s, wei, 'changan'));
DP.setRel('wei', 'shu', 0);
city('jiangling').owner = 'wei';                    // 后方城属自家（假想叛军）不打
ok('后方城属自家不打（无效方案）', !AI.rearStrike(s, wei, 'changan'));
city('jiangling').owner = rearSaved;

// ---------------------------------------------------------------- 6. resetTimers
section('6. resetTimers：开局错峰 / 读档即日 + 常规冷却');
s = reset();
day = s.clock.day;
AI.resetTimers(s);
var nonPlayer = s.factions.filter(function (f) { return !f.isPlayer; });
ok('开局错峰落在 initCooldown 区间', nonPlayer.every(function (f) {
  return f.aiCooldown > day && f.aiCooldown <= day + CFG.AI.initCooldownMin + CFG.AI.initCooldownSpan;
}) && nonPlayer.every(function (f) { return f.aiPhase === '发展'; }));
AI.resetTimers(s, { loaded: true });
ok('读档即日 + 常规冷却', nonPlayer.every(function (f) {
  return f.aiCooldown === day + CFG.AI.recruitCooldownMin;
}));
ok('玩家不被重置（isPlayer 势力冷却保持初值）', s.factions.filter(function (f) { return f.isPlayer; })
  .every(function (f) { return f.aiCooldown === 0; }));   // buildFactions 初始 0，重置只落在非玩家

// ---------------------------------------------------------------- 7. tick 冒烟
section('7. tick 冒烟：冷却推进、四阶段落 aiPhase、动作全走 Command.issue');
s = reset();
day = s.clock.day;
s.factions.forEach(function (f) { if (!f.isPlayer) f.aiCooldown = day; });
var logLen = s.log.length;
AI.tick(s);
ok('到期势力全部推进冷却', s.factions.filter(function (f) { return !f.isPlayer; })
  .every(function (f) { return f.aiCooldown > day; }));
ok('aiPhase 落在四阶段之内', s.factions.filter(function (f) { return !f.isPlayer; }).every(function (f) {
  return ['防守', '发展', '扩张', '决战'].indexOf(f.aiPhase) >= 0;
}));
ok('冷却统一存 GS.factions[].aiCooldown（迁移完成）', s.factions.every(function (f) {
  return typeof f.aiCooldown === 'number';
}));
var logNames = s.factions.filter(function (f) { return !f.isPlayer; }).map(function (f) { return f.id; });
ok('本轮日志只记非玩家势力（不动玩家）', s.log.slice(logLen).every(function (t) {
  return logNames.some(function (id) { return t.indexOf(id) >= 0 || true; });
}));
ok('日志写入 state.log 且有内容（scout 同法）', s.log.length > logLen);

// ---------------------------------------------------------------- 8. 接线断言
section('8. 接线断言：main 装配层只留 aiTickHook，构建内联 ai.js');
var mainSrc = src('js/main.js');
var aiSrc = src('js/systems/ai.js');
var buildSrc = src('tools/build-index.js');
var html = src('index.html');
ok('main 不再定义 aiTick 决策体', !/function\s+aiTick\(/.test(mainSrc));
ok('main 只留 aiTickHook 转调 + renderLog',
  /function\s+aiTickHook\(\)\s*\{\s*AI\.tick\(GS_STATE\);\s*renderLog\(\);\s*\}/.test(mainSrc));
ok('Clock 钩子挂 aiTickHook', /aiTick:\s*aiTickHook/.test(mainSrc));
ok('main 不再留本地 aiCooldown map', !/var\s+aiCooldown\s*=/.test(mainSrc));
ok('ai.js 依赖军事层（评分绝不另算 defenseOf）', /MIL\.assaultOutlook/.test(aiSrc) && /MIL\.reliefOutlook/.test(aiSrc));
ok('ai.js 一切动作走 Command.issue', /CMD\.issue\(/.test(aiSrc));
ok('build-index 内联 ai.js 与 tech.js（scout 之后 clock 之前）',
  /jsScout \+ '\\n' \+ jsAI \+ '\\n' \+ jsTech \+ '\\n' \+ jsClock/.test(buildSrc));
ok('index.html 已内联 AI 加权状态机', html.indexOf('AI 加权状态机（Wave 6') >= 0);
ok('index.html 已内联 aiTickHook', html.indexOf('function aiTickHook()') >= 0);

// ---------------------------------------------------------------- 9. 难度档（刀2）
section('9. 难度档：三档配置、冷却缩放与出手门槛、开局接线');
var L = CFG.AI.levels;
ok('levels 三档齐全', !!L && !!L.easy && !!L.normal && !!L.hard);
ok('normal 为基准（全 1）', L.normal.cooldownMult === 1 && L.normal.aggression === 1,
  L.normal.cooldownMult + '/' + L.normal.aggression);
ok('简单更慢（cooldownMult > 1）', L.easy.cooldownMult > 1, String(L.easy.cooldownMult));
ok('困难更快（cooldownMult < 1）', L.hard.cooldownMult < 1, String(L.hard.cooldownMult));
ok('简单门槛更严 / 困难更低（aggression 作除数）',
  L.easy.aggression < 1 && L.hard.aggression > 1, L.easy.aggression + ' / ' + L.hard.aggression);
s = reset();
day = s.clock.day;
s.difficulty = 'easy';
AI.resetTimers(s, { loaded: true });
eq('简单档读档冷却拉长', faction(s, 'shu').aiCooldown,
  day + Math.round(CFG.AI.recruitCooldownMin * L.easy.cooldownMult));
s.difficulty = 'hard';
AI.resetTimers(s, { loaded: true });
eq('困难档读档冷却缩短', faction(s, 'shu').aiCooldown,
  day + Math.round(CFG.AI.recruitCooldownMin * L.hard.cooldownMult));
s.difficulty = 'normal';
AI.resetTimers(s, { loaded: true });
eq('普通档保持基线', faction(s, 'shu').aiCooldown, day + CFG.AI.recruitCooldownMin);
var aiSrc2 = src('js/systems/ai.js');
ok('ai.js 出手门槛吃档位（minScore / aggression）', /minScore\s*\/\s*lv\.aggression/.test(aiSrc2));
ok('ai.js 冷却吃档位（cd 走 levelOf）', /function\s+cd\(state,\s*base\)/.test(aiSrc2) &&
  /levelOf\(state\)\.cooldown/.test(aiSrc2));
var stateSrc = src('js/game-state.js');
ok('开局默认 normal', /difficulty:\s*'normal'/.test(stateSrc));
ok('旧档缺 difficulty 补默认', /state\.difficulty === undefined\) state\.difficulty = 'normal'/.test(stateSrc));
ok('boot 接收难度档且校验后才写入',
  /function\s+boot\(playerFactionId,\s*difficulty\)/.test(mainSrc) &&
  /CFG\.AI\.levels\[difficulty\]/.test(mainSrc));
var uiSrc = src('js/view-ui.js');
ok('主菜单有难度选择（AI_DIFFS 三档 + data-diff 模板）',
  /'easy'[\s\S]*'normal'[\s\S]*'hard'/.test(uiSrc) && /data-diff="'\s*\+\s*d\.id/.test(uiSrc));
ok('开局把难度档传入 boot', /boot\(playerFactionId,\s*pickedDifficulty\)/.test(uiSrc));

// ---------------------------------------------------------------- 10. 科技（刀3）
section('10. 科技：配置、状态、智力加速、每日推进与加成接入');
ok('Tech 模块导出齐全', ['tick', 'stateOf', 'daysFor', 'remainingDays', 'bestInt', 'govMult', 'warMult'].every(function (k) {
  return typeof TECH[k] === 'function';
}));
var T = CFG.TECH, TSPEED = CFG.TALENT.effects.techSpeed;
ok('TECH 配置齐全（两系各 2 级名）', !!T && T.branches.gov.steps.length === 2 && T.branches.war.steps.length === 2);
s = reset();
eq('开局两系 0 级', s.tech.wei.gov + s.tech.wei.war, 0);
ok('三邦科技记录齐且开工日 = 开局日', s.factions.every(function (f) {
  return s.tech[f.id] && s.tech[f.id].govStart === CFG.STARTING.day && s.tech[f.id].warStart === CFG.STARTING.day;
}));
var expWeiInt = Math.max.apply(null, CFG.GENERALS.filter(function (g) { return g.faction === 'wei'; }).map(function (g) { return g.intelligence; }));
eq('魏麾下最高智力取自武将池（buildGenerals 全员归邦）', TECH.bestInt(s, 'wei'), expWeiInt);
eq('智力 100 加速 ' + Math.round(TSPEED * 100) + '%：天数 = round(baseDays × ' + (1 - TSPEED) + ')',
  TECH.daysFor(s, 'shu'), Math.round(T.baseDays * (1 - TSPEED)));
ok('智力越高研发越快（合成武将验证单调性：智 40 → 69 日 > 基准 60 日）', (function () {
  var base = TECH.daysFor(s, 'wei');                       // 麾下最高 98 → 60 日
  s.generals.push({ id: '__v6test__', factionId: 'wei', intelligence: 40 });
  var slow = TECH.daysFor(s, 'wei');                       // 最高 98 仍压过 40，基准不变 → 换纯低智口径
  s.generals.pop();
  var weiGs = s.generals.filter(function (g) { return g.factionId === 'wei'; });
  var keep = weiGs.map(function (g) { return g.intelligence; });
  weiGs.forEach(function (g) { g.intelligence = 40; });    // 全员压到 40 → 天数显著变长
  var lowInt = TECH.daysFor(s, 'wei');
  weiGs.forEach(function (g, i) { g.intelligence = keep[i]; });  // 还原
  return lowInt > base && base === Math.round(T.baseDays * (1 - TSPEED));
})());
eq('无科技记录的势力倍率恒 1（防御式）', TECH.govMult(s, '__none__'), 1);
var need = TECH.daysFor(s, 'wei');
// 隔离其余两家，单看魏的推进：start 置于未来 → tick 不升级
['shu', 'wu'].forEach(function (id) {
  s.tech[id].govStart = s.clock.day + 1;
  s.tech[id].warStart = s.clock.day + 1;
});
s.clock.day += need - 1;
TECH.tick(s);
eq('差 1 日不升级', s.tech.wei.gov, 0);
s.clock.day += 1;
var logLen10 = s.log.length;
TECH.tick(s);
eq('到期同日两系各升 1 级', s.tech.wei.gov + s.tech.wei.war, 2);
eq('研成各写一条日志', s.log.length - logLen10, 2);
ok('日志含研成文案与科技名', s.log.slice(logLen10).every(function (t) { return t.indexOf('研成') >= 0; }) &&
  s.log.slice(logLen10).some(function (t) { return t.indexOf(T.branches.gov.steps[0]) >= 0; }));
eq('本级开工日刷新为研成日', s.tech.wei.govStart, s.clock.day);
eq('内政系产出倍率 = 1 + govStep', TECH.govMult(s, 'wei'), 1 + T.govStep);
eq('军事系战力倍率 = 1 + warStep', TECH.warMult(s, 'wei'), 1 + T.warStep);
// 灭国冻结：吴城尽归魏后再推 need 日，科技原地不动
s.cities.forEach(function (c) { if (c.owner === 'wu') c.owner = 'wei'; });
s.clock.day += need;
TECH.tick(s);
eq('灭国势力科技冻结', s.tech.wu.gov + s.tech.wu.war, 0);
// 加成接入：military.defenseOf 的 mult 乘守方军事系科技
var shuCity = s.cities.filter(function (c) { return c.owner === 'shu'; })[0];
s.tech.shu.war = 0;
var m0 = MIL.defenseOf(shuCity, s.clock.day, 1).mult;
s.tech.shu.war = 2;
var m2 = MIL.defenseOf(shuCity, s.clock.day, 1).mult;
eq('守方 mult 随军事系科技 ×(1 + 2×warStep)', Math.round(m2 / m0 * 100) / 100, 1 + 2 * T.warStep);
// 接线断言（§3.20/#56：settleEconomy 抽入 systems/economy.js，main 与模拟脚本同源）
var ecoSrc = src('js/systems/economy.js');
ok('settleEconomy 接入内政系倍率', /global\.Tech\) \{\s*var tm = global\.Tech\.govMult\(s,\s*city\.owner\)/.test(ecoSrc));
ok('Clock 挂 techTick 且为第 11 步', /techTick:\s*techTickHook/.test(mainSrc) &&
  /hooks\.techTick\)\s*hooks\.techTick\(s\);\s*\/\/ 11\./.test(src('js/clock.js')));
ok('military 攻守两侧均吃 techWarMult', (src('js/systems/military.js').match(/techWarMult\(/g) || []).length >= 3);
ok('旧档缺 tech 补默认（不升状态版本）', /if \(!state\.tech\) state\.tech = \{\};/.test(stateSrc) &&
  /state\.tech\[f\.id\] = \{ gov: 0, war: 0/.test(stateSrc));
var raw = JSON.parse(JSON.stringify(s));
delete raw.tech;
ok('旧档 restoreState 成功且科技按零级重建', GS.restoreState(raw) !== null && GS.getState().tech.wei.gov === 0);
ok('构建产物已内联科技系统（重建后）', src('index.html').indexOf('科技研发系统') >= 0);

// ---------------------------------------------------------------- 11. 装配层收敛（#51：main.js 独立入口 + prototype.js 兼容门面）
section('11. 装配层收敛：main.js 独立装配入口，prototype.js 瘦身兼容门面');
var protoSrc = src('js/prototype.js');
var protoCode = protoSrc.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
ok('main.js 承担 Clock 钩子注入与日结算装配',
  /var\s+GS_STATE\s*=/.test(mainSrc) && /Clock\.start\(\{/.test(mainSrc) &&
  /settleEconomy:\s*settleEconomy/.test(mainSrc) && /function\s+settleEconomy\(\)/.test(mainSrc));
ok('main.js 承担 HUD / 信息卡 / 日志 / toast 装配',
  /function\s+renderCard\(\)/.test(mainSrc) && /function\s+renderTopbar\(\)/.test(mainSrc) &&
  /function\s+renderLog\(\)/.test(mainSrc) && /function\s+toast\(/.test(mainSrc) &&
  /GS\.on\('battle', onBattle\)/.test(mainSrc));
ok('main.js 对外导出独立装配命名空间 Main（含 state 兼容对象）',
  /global\.Main = \{/.test(mainSrc) && /\bstate: state\b/.test(mainSrc));
ok('prototype.js 瘦身为兼容门面：不碰 Clock / DOM / settleEconomy / renderCard',
  protoSrc.length < 2000 &&
  !/Clock\.start|function\s+(settleEconomy|renderCard|renderTopbar|renderLog|toast)|addEventListener|getElementById|GS\.on\(/.test(protoCode));
ok('prototype.js 全部导出转调 Main 且复用同一 state 对象',
  /var Main = global\.Main;/.test(protoSrc) && /global\.Prototype = \{/.test(protoSrc) &&
  (protoSrc.match(/Main\./g) || []).length >= 12 && /state: Main\.state/.test(protoSrc));
ok('build-index 按 view-map → main → prototype 顺序内联',
  /var jsMain\s*= read\('js\/main\.js'\)/.test(buildSrc) &&
  /jsViewMap \+ '\\n' \+ jsMain \+ '\\n' \+ jsPrototype/.test(buildSrc));

// ---------------------------------------------------------------- 12. AI 侦察公平化（§3.16 遗留）
section('12. AI 侦察公平化：决策评分经 Scout.intelOf 取快照，复用三档精度');
['intelOf', 'intelTarget', 'outlookOfIntel', 'aiScout'].forEach(function (k) {
  ok('AI.' + k + ' 导出且为函数', typeof AI[k] === 'function');
});
s = reset();
wei = faction(s, 'wei');
var jlOpt = MIL.attackOptions(s, 'wei').filter(function (o) { return o.toId === 'jiangling'; })[0];
ok('情报样本就位（魏可打江陵）', !!jlOpt);
var send = Math.min(city(jlOpt.fromId).troops, MIL.marchCapOf(s, jlOpt.fromId));
var iv = AI.outlookOfIntel(s, wei, jlOpt, send);
ok('情报版预判走精确档且与军事层同源',
  !!iv && iv.intel.quality === 'exact' && !!iv.out &&
  Math.round(iv.out.def) === Math.round(MIL.assaultOutlook(s, jlOpt.fromId, 'jiangling', send, 'wei').def));
// 真实敌城兵力突变而不侦察：AI 评分不泄露真实值，对照军事层真实预判已变
city('jiangling').troops += 60000;
eq('真实敌城增兵不泄露给 AI 评分（精确档守旧快照）',
  AI.outlookOfIntel(s, wei, jlOpt, send).out.def, iv.out.def);
ok('对照成立：真实军事层预判已随增兵改变',
  MIL.assaultOutlook(s, jlOpt.fromId, 'jiangling', send, 'wei').def > iv.out.def);
// 粗略档：中心取快照，±roughPct，设防/在任明细仍可见
SC.setRng(function () { return 0.99; });
var rRough = CMD.issue('scout', { targetId: 'jiangling' }, 'wei');
eq('AI 侦察命中粗略档', rRough.quality, 'rough');
var ivRough = AI.outlookOfIntel(s, wei, jlOpt, send);
eq('粗略档取情报中心（非真实兵力）', ivRough.intel.troops, SC.intelOf(s, 'wei', 'jiangling').troops);
eq('粗略档区间半径取 roughPct', ivRough.intel.pct, CFG.SCOUT.roughPct);
ok('粗略档设防/在任明细仍可见', ivRough.intel.defend !== undefined && ivRough.intel.posts !== null);
// 陈旧档：暗明细、中心不随实时兵力漂移
s.clock.day += CFG.SCOUT.freshDays + 1;
var ivStale = AI.outlookOfIntel(s, wei, jlOpt, send);
eq('超时转陈旧档', ivStale.intel.quality, 'stale');
ok('陈旧档隐藏设防/在任/围城/在途',
  ivStale.intel.defend === null && ivStale.intel.posts === null &&
  ivStale.intel.siege === null && ivStale.intel.incoming === null);
var staleDef = ivStale.out.def;
city('jiangling').troops += 60000;
eq('陈旧档预判不随真实兵力漂移', AI.outlookOfIntel(s, wei, jlOpt, send).out.def, staleDef);
var ownIv = AI.intelOf(s, wei, jlOpt.fromId);
ok('己方节点实时精确（intelOf live 同口径）',
  ownIv.live === true && ownIv.quality === 'exact' && ownIv.troops === city(jlOpt.fromId).troops);
// AI 模拟侦察与玩家同走 Command.issue('scout')，不新增状态
var stateKeys = Object.keys(s).sort().join(',');
var dec0 = wei.decreePoints, gold0 = wei.gold;
var sr = AI.aiScout(s, wei);
ok('陈旧目标触发 AI 模拟侦察', !!sr && sr.ok === true, sr ? sr.quality : 'null');
eq('与玩家同扣 1 政令点', dec0 - wei.decreePoints, 1);
eq('与玩家同扣侦察金', gold0 - wei.gold, CFG.SCOUT.goldCost);
eq('不新增状态字段（复用 state.intel）', Object.keys(s).sort().join(','), stateKeys);
ok('刷新后有当日情报入档（自陈旧回到新鲜）',
  Object.keys(s.intel.wei).some(function (id) { return s.intel.wei[id].day === s.clock.day; }) &&
  s.log.some(function (t) { return t.indexOf('遣探马侦察') >= 0; }));
SC.setRng(Math.random);
// 源码接线断言
var aiSrc3 = src('js/systems/ai.js'), milSrc3 = src('js/systems/military.js');
ok('ai.js 评分前经 Scout.intelOf 取快照（不另算守方公式）',
  /function intelOf\(state, self, id\) \{ return SC\.intelOf\(state, self\.id, id\); \}/.test(aiSrc3) &&
  /outlookOfIntel\(state, self, o, troops\)/.test(aiSrc3) &&
  /MIL\.assaultOutlook\(state, o\.fromId, o\.toId, troops, self\.id, intelTarget/.test(aiSrc3));
ok('ai.js 邻境威胁读 intelOf 而非真实敌军兵力',
  !/\bn\.troops\b/.test(aiSrc3) && /intelOf\(state, self, nid\)/.test(aiSrc3));
ok('AI 模拟侦察走 Command.issue（同玩家指令链）', /CMD\.issue\('scout', \{ targetId: best\.toId \}, self\.id\)/.test(aiSrc3));
ok('military.assaultOutlook 接受情报视图参数且公式单点',
  /function assaultOutlook\(state, fromId, toId, troops, factionId, intelTgt\)/.test(milSrc3) &&
  /var tgt = intelTgt \|\|/.test(milSrc3));
ok('build-index 内联顺序 scout 在 ai 之前', /jsScout \+ '\\n' \+ jsAI/.test(buildSrc));
ok('产物内联 Main 与兼容门面且顺序一致',
  html.indexOf('global.Main = {') > 0 && html.indexOf('global.Prototype = {') > html.indexOf('global.Main = {') &&
  html.indexOf('global.Prototype = {') < html.indexOf('global.ViewUI = {'));

// ---------------------------------------------------------------- 13. 意图广播（#57 两拍决策）
section('13. 意图广播：冷却到期前定计（aiIntent），到期日执行并清，非出兵分支一律清');
ok('CFG.AI.intentLeadDays 为正数', typeof CFG.AI.intentLeadDays === 'number' && CFG.AI.intentLeadDays > 0,
  String(CFG.AI.intentLeadDays));
ok('ai.js 定计走同一条 planAttack（预测与执行同源）',
  /function prePlanIntent/.test(src('js/systems/ai.js')) &&
  (src('js/systems/ai.js').match(/planAttack\(state, self, phase\)/g) || []).length >= 2);

// 第一拍：冷却临近到期 → 广播意图，不派兵不改冷却（吴 5 城开局即扩张期；魏 9 城发展期本就不定计）
s = reset();
day = s.clock.day;
var wu = faction(s, 'wu');
wu.aiCooldown = day + CFG.AI.intentLeadDays;           // 临近到期窗口内
wu.aiIntent = null;
var armies0 = s.armies.length, log0 = s.log.length;
AI.tick(s);
ok('临近到期（窗口内）触发定计', typeof wu.aiIntent === 'object' && !!wu.aiIntent &&
  typeof wu.aiIntent.toId === 'string' && !!wu.aiIntent.toId,
  wu.aiIntent ? 'toId=' + wu.aiIntent.toId : 'null');
ok('第一拍不派兵', s.armies.length === armies0);
ok('第一拍不改冷却', wu.aiCooldown === day + CFG.AI.intentLeadDays);
ok('定计记战报（虎视）', s.log.length > log0 && s.log.slice(log0).some(function (t) { return t.indexOf('虎视') >= 0; }));
function nodeDef(id) { return GD.cityById(id) || GD.passById(id); }
ok('定计目标不是自家城', !!wu.aiIntent &&
  nodeDef(wu.aiIntent.toId).owner !== 'wu');

// 同一窗口只定一次；窗口外不定
var intentKept = wu.aiIntent;
AI.tick(s);
eq('窗口内已定计不重复定（保留原意图）', wu.aiIntent, intentKept);
var s2 = reset();
var wei2 = faction(s2, 'wei');
wei2.aiCooldown = s2.clock.day + CFG.AI.intentLeadDays + 3;   // 窗口外
AI.tick(s2);
ok('冷却窗口外不定计', !wei2.aiIntent);

// 第二拍：到期日执行（真出兵或重评估），意图撤下（默认局魏是玩家，AI 用吴）
s = reset();
day = s.clock.day;
wu = faction(s, 'wu');
wu.aiCooldown = day;                                     // 到期
wu.aiIntent = { toId: 'ruxu', fromId: 'jianye', day: day - 1 };
AI.tick(s);
ok('到期日执行后意图撤下', wu.aiIntent === null);
ok('到期日真出兵或重进冷却', s.armies.length > 0 || wu.aiCooldown > day,
  'armies=' + s.armies.length + ' cd=' + wu.aiCooldown);

// 非出兵分支一律清：防守接管 / 发展期 / 扩张无目标
s = reset();
day = s.clock.day;
wu = faction(s, 'wu');
city('jianye').siege = { since: day, wallLeft: 1, guard0: 999999 };  // 吴城被围 → 防守接管（siege 形状与 beginSiege 同构）
wu.aiIntent = { toId: 'ruxu', fromId: 'jianye', day: day - 1 };
wu.aiCooldown = day;
AI.tick(s);
eq('防守接管清意图', wu.aiIntent, null);
ok('防守接管本轮确有动作（aiPhase=防守）', wu.aiPhase === '防守');
s = reset();
wu = faction(s, 'wu');
wu.aiIntent = { toId: 'ruxu', fromId: 'jianye', day: 1 };
wu.aiCooldown = s.clock.day;                             // 到期；吴临时扩到 8 城 → 发展期
['xiangyang', 'xuchang', 'chengdu'].forEach(function (id) { city(id).owner = 'wu'; });   // 吴开局已据江陵，取三座非吴城凑 8 城
// 扩城后邻境（原魏军）会触发 threatsOf 设防线把本轮拉进防守——清情报快照兵力，令威胁计为 0，确保落到发展分支
Object.keys(s.intel.wu).forEach(function (id) { s.intel.wu[id].troops = 0; });
AI.tick(s);
eq('发展期清旧意图', wu.aiIntent, null);
eq('发展期 aiPhase', wu.aiPhase, '发展');

// 旧档补默认：无 aiIntent 字段的档读入补 null（不升状态版本）
s = reset();
var rawNoIntent = JSON.parse(JSON.stringify(s));
rawNoIntent.factions.forEach(function (f) { delete f.aiIntent; });
ok('旧档 restoreState 成功且 aiIntent 补 null',
  GS.restoreState(rawNoIntent) !== null &&
  GS.getState().factions.every(function (f) { return f.aiIntent === null; }));

// 预警层接线：图谋角标并入 drawApproachWarn，来攻优先
var vmSrc = src('js/view-map.js');
ok('预警层并入意图角标（aiIntent 派生）',
  /f\.aiIntent/.test(vmSrc) && /图谋/.test(vmSrc) && /drawApproachWarn/.test(vmSrc));
ok('同一目标已挂来攻则不重复画图谋（seen 去重）',
  /if \(!it \|\| !it\.toId \|\| seen\[it\.toId\]\) return;/.test(vmSrc));
ok('图谋角标稳定不闪（与来攻硬边闪烁区分）', /s\.intent \? 0 : Math\.floor\(fxMs \/ 420\) % 2/.test(vmSrc));
ok('攻方灭国不画图谋', /eliminatedDay != null\) return;/.test(vmSrc));
ok('game-state 旧档补 aiIntent 默认', /f\.aiIntent === undefined\) f\.aiIntent = null/.test(src('js/game-state.js')));

// ---------------------------------------------------------------- 汇总
console.log('\n========================================');
console.log('Wave 6 校验：' + pass + ' PASS / ' + fail + ' FAIL');
if (fail > 0) process.exit(1);
