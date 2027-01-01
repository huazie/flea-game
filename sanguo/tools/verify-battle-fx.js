/**
 * Wave 5.1 激战可视化 · 逻辑层验证（Node 纯逻辑，不加载视图层）
 * 用法：node tools/verify-battle-fx.js  （在 sanguo/ 目录下执行）
 * 覆盖：CFG.FX 配置完整性与时长关系 → 'battle' 事件在 settleMarch 六条分支的载荷正确性
 *      → 击退额外带回撤事实（fromId / survivors / path，与归建兵力增量同源）
 *      → 广播时序（先改状态/发 city|pass:changed，再发 battle）→ 一场抵达恰一条
 *      → 未到 ETA 不广播 → 载荷零渲染参数（状态与表现分离）→ 构建产物已含特效层接线
 * 视图层（激战场队列、来攻预警、易主脉冲、残部回撤、播报折叠）在页面内断言，见 spec/OPERATIONS.md。
 */
'use strict';
require('../js/game-config.js');
require('../js/pixel-art.js');
require('../js/game-data.js');
require('../js/game-state.js');
require('../js/command.js');
require('../js/systems/economy.js');
require('../js/systems/military.js');

var CFG = global.GameConfig, GS = global.GameState, MIL = global.Military, GD = global.GameData;
var P = CFG.MILITARY;
var pass = 0, fail = 0, cur = '';

function section(name) { cur = name; console.log('\n=== ' + name + ' ==='); }
function ok(desc, cond, extra) {
  if (cond) { pass++; console.log('  PASS  ' + desc + (extra ? '  [' + extra + ']' : '')); }
  else { fail++; console.log('  FAIL  ' + desc + (extra ? '  [' + extra + ']' : '')); }
}
function eq(desc, a, b) { ok(desc, a === b, '实际 ' + JSON.stringify(a) + ' / 期望 ' + JSON.stringify(b)); }
function reset() { GS.createInitialState(); return GS.getState(); }
function city(id) { return GS.cityById(id); }
function passById(id) { return GS.passById(id); }
function setOwnerPass(id, owner, troops) {
  var p = passById(id); p.owner = owner; p.troops = troops;
}

// 事件录制：把 battle 与易主事件按到达顺序编号，便于断言时序。
// GameState.on 不去重（重复订阅会让一条事件计多次），故只注册一次、清理由 startRec 负责。
var rec = [];
GS.on('battle', function (p) { rec.push({ type: 'battle', p: p }); });
GS.on('city:changed', function (p) { rec.push({ type: 'city:changed', p: p }); });
GS.on('pass:changed', function (p) { rec.push({ type: 'pass:changed', p: p }); });
function startRec() { rec.length = 0; }
function battles() { return rec.filter(function (e) { return e.type === 'battle'; }).map(function (e) { return e.p; }); }
function lastBattle() { var b = battles(); return b[b.length - 1]; }
function orderOf(type) {
  for (var i = 0; i < rec.length; i++) if (rec[i].type === type) return i;
  return -1;
}
// 手工派一支已在途的部队（绕开 Command 校验，只测抵达结算分支）
function march(s, from, to, owner, troops, eta) {
  var path = MIL.routeTo(s, from, to, owner) || [from, to];
  s.armies.push({ id: 'fx', owner: owner, fromId: from, toId: to, to: to,
    troops: troops, path: path, progress: 0, eta: eta });
  return s.armies[s.armies.length - 1];
}
var allBattle = [];

// ---------------------------------------------------------------- 1. FX 配置
section('1. CFG.FX 配置分区（时长与上限全部配置化）');
var FX = CFG.FX;
ok('FX 分区存在', !!FX && typeof FX === 'object');
var FX_KEYS = ['siegeMs', 'flashMs', 'floatMs', 'retreatMs', 'retreatCellMs', 'retreatMinMs', 'warnLeadDays', 'maxConcurrent', 'toastQueueCap'];
FX_KEYS.forEach(function (k) {
  ok('FX.' + k + ' 为正数', typeof FX[k] === 'number' && FX[k] > 0, String(FX[k]));
});
ok('FX 全为整数（视图计时不用小数毫秒）', FX_KEYS.every(function (k) { return FX[k] === Math.round(FX[k]); }));
ok('易主脉冲短于激战场（脉冲先收、战场后散）', FX.flashMs < FX.siegeMs, FX.flashMs + ' < ' + FX.siegeMs);
ok('战损飘字不长于激战场（飘字不拖进下一场）', FX.floatMs <= FX.siegeMs, FX.floatMs + ' <= ' + FX.siegeMs);
ok('残部回撤长于激战场（交锋先收尾，退兵走完再散）', FX.retreatMs > FX.siegeMs, FX.retreatMs + ' > ' + FX.siegeMs);
ok('回撤最短时长不早于激战场收尾且短于上限（#58 恒速夹取语义）',
  FX.retreatMinMs >= FX.siegeMs && FX.retreatMinMs < FX.retreatMs, FX.retreatMinMs + ' ∈ (' + FX.siegeMs + ',' + FX.retreatMs + ')');
ok('回撤恒速逐格毫秒使典型相邻短撤落在下限（一格 < retreatMinMs）',
  FX.retreatCellMs * 2 <= FX.retreatMinMs, FX.retreatCellMs + '×2 ≤ ' + FX.retreatMinMs);
ok('来攻预警提前量 ≥ 1 日（快马可见）', FX.warnLeadDays >= 1, String(FX.warnLeadDays));
ok('同屏激战场上限 1~8（防全线开战糊屏）', FX.maxConcurrent >= 1 && FX.maxConcurrent <= 8, String(FX.maxConcurrent));
ok('播报队列上限 ≥ 1', FX.toastQueueCap >= 1, String(FX.toastQueueCap));
ok('GameConfig 导出含 FX 键', Object.keys(CFG).indexOf('FX') >= 0);
ok('FX 不含任何写死城数/关数（纯时长与上限）', Object.keys(FX).every(function (k) { return FX_KEYS.indexOf(k) >= 0; }));

// ---------------------------------------------------------------- 2. 城池三分支
section('2. 城池抵达结算 · capture / repel / reinforce 载荷');
startRec();
var s = reset();
s.clock.day = 5;
city('jiangling').owner = 'wu'; city('jiangling').troops = 1200;
march(s, 'xiangyang', 'jiangling', 'wei', 30000, 5);
MIL.settleMarch(s);
eq('城破广播一条 battle', battles().length, 1);
var bCap = lastBattle(); allBattle.push(bCap);
eq('kind = capture', bCap.kind, 'capture');
eq('nodeKind = city', bCap.nodeKind, 'city');
eq('nodeId = 目标城', bCap.nodeId, 'jiangling');
eq('atk = 攻方', bCap.atk, 'wei');
eq('def = 城破前原主（非改属后的新主）', bCap.def, 'wu');
eq('atkTroops = 出征兵力', bCap.atkTroops, 30000);
eq('defTroops = 开战前守军（非战后驻军）', bCap.defTroops, 1200);
eq('day = 结算日', bCap.day, 5);
ok('battle 在 city:changed 之后广播', orderOf('city:changed') >= 0 && orderOf('city:changed') < orderOf('battle'));

startRec(); s = reset(); s.clock.day = 6;
city('luoyang').owner = 'wei'; city('luoyang').troops = 90000;
var guardBefore = city('luoyang').troops;
var srcBefore = city('changan').troops;
var armyRep = march(s, 'changan', 'luoyang', 'shu', 3000, 6);
MIL.settleMarch(s);
eq('攻城受挫广播一条 battle', battles().length, 1);
var bRep = lastBattle(); allBattle.push(bRep);
eq('kind = repel', bRep.kind, 'repel');
eq('repel 的 def = 守方（归属未变）', bRep.def, 'wei');
eq('repel 的 defTroops = 结算前守军', bRep.defTroops, guardBefore);
eq('repel 带 defLoss = 守军折损数', bRep.defLoss, guardBefore - Math.round(guardBefore * P.loseDefenderPct));
eq('受挫不发 city:changed（版图未变）', orderOf('city:changed'), -1);
// 回撤事实（Wave 5.1 补充）：视图据此把残部沿原路退回出发节点，逻辑层自身不做任何表现
eq('repel 带 fromId = 归建节点', bRep.fromId, 'changan');
eq('repel 带 survivors = 残部兵力', bRep.survivors, Math.round(3000 * P.loseSurvivorPct));
eq('残部确实归入出发城（survivors 与状态增量同源）', city('changan').troops - srcBefore, bRep.survivors);
eq('repel 带 path 且首末为出发/交战节点', (bRep.path || []).length > 1
  ? bRep.path[0] + '→' + bRep.path[bRep.path.length - 1] : '', 'changan→luoyang');
ok('path 是快照副本（不随在途部队对象复用）', Array.isArray(bRep.path) && bRep.path !== armyRep.path);

startRec(); s = reset(); s.clock.day = 7;
city('xuchang').owner = 'wei';
var keep = city('xuchang').troops;
march(s, 'xiangyang', 'xuchang', 'wei', 8000, 7);
MIL.settleMarch(s);
eq('己方进驻广播一条 battle', battles().length, 1);
var bRein = lastBattle(); allBattle.push(bRein);
eq('kind = reinforce', bRein.kind, 'reinforce');
eq('进驻的 atk 与 def 同属己方', bRein.atk + '/' + bRein.def, 'wei/wei');
eq('进驻的 defTroops = 合兵后驻军', bRein.defTroops, keep + 8000);
ok('进驻仍发 city:changed garrison（存档钩子不破）',
  rec.some(function (e) { return e.type === 'city:changed' && e.p.op === 'garrison'; }));

// ---------------------------------------------------------------- 3. 关隘三分支
section('3. 关隘抵达结算 · 夺关 / 受挫 / 进驻 载荷');
startRec(); s = reset(); s.clock.day = 4;
setOwnerPass('yangping', 'shu', 6000);
march(s, 'hanzhong', 'yangping', 'wei', 30000, 4);
MIL.settleMarch(s);
eq('夺关广播一条 battle', battles().length, 1);
var bPCap = lastBattle(); allBattle.push(bPCap);
eq('kind = capture', bPCap.kind, 'capture');
eq('nodeKind = pass', bPCap.nodeKind, 'pass');
eq('nodeId = 关隘', bPCap.nodeId, 'yangping');
eq('夺关的 def = 原主', bPCap.def, 'shu');
eq('夺关的 defTroops = 开战前驻军', bPCap.defTroops, 6000);
ok('battle 在 pass:changed 之后广播', orderOf('pass:changed') >= 0 && orderOf('pass:changed') < orderOf('battle'));

startRec(); s = reset(); s.clock.day = 4;
setOwnerPass('hulao', null, 6000);                       // 中立关隘：def 记 null，由视图渲染成「中立」
march(s, 'luoyang', 'hulao', 'wei', 30000, 4);
MIL.settleMarch(s);
var bNeutral = lastBattle(); allBattle.push(bNeutral);
eq('中立关隘易主 kind = capture', bNeutral.kind, 'capture');
eq('中立关隘易主 def = null', bNeutral.def, null);
eq('中立关隘 defTroops = 中立驻军', bNeutral.defTroops, 6000);

startRec(); s = reset(); s.clock.day = 4;
setOwnerPass('ruxu', 'wu', 80000);
var srcBefore2 = city('jianye').troops;
march(s, 'jianye', 'ruxu', 'wei', 2000, 4);
MIL.settleMarch(s);
eq('攻关受挫广播一条 battle', battles().length, 1);
var bPRep = lastBattle(); allBattle.push(bPRep);
eq('关隘受挫 kind = repel', bPRep.kind, 'repel');
eq('关隘受挫 def = 关隘当前主', bPRep.def, 'wu');
eq('关隘受挫无 defLoss（关隘不计城池战损字段）', bPRep.defLoss, undefined);
eq('关隘受挫同样带回撤事实 fromId', bPRep.fromId, 'jianye');
eq('关隘受挫 survivors 与归建增量一致', city('jianye').troops - srcBefore2, bPRep.survivors);

startRec(); s = reset(); s.clock.day = 4;
setOwnerPass('xiling', 'wei', 5000);
march(s, 'jiangxia', 'xiling', 'wei', 7000, 4);
MIL.settleMarch(s);
var bPRein = lastBattle(); allBattle.push(bPRein);
eq('己方关隘 kind = reinforce', bPRein.kind, 'reinforce');
eq('己方关隘 nodeKind = pass', bPRein.nodeKind, 'pass');
eq('己方关隘 defTroops = 增援后驻军', bPRein.defTroops, 12000);

// ---------------------------------------------------------------- 4. 时序与数量
section('4. 广播数量（一场抵达恰一条）');
startRec(); s = reset(); s.clock.day = 5;
march(s, 'xiangyang', 'jiangling', 'wei', 9000, 8);      // eta 未到
MIL.settleMarch(s);
eq('未到 ETA 不广播 battle', battles().length, 0);
eq('未到 ETA 部队仍在途', s.armies.length, 1);
s.clock.day = 8;
city('jiangling').owner = 'wu'; city('jiangling').troops = 1000;
MIL.settleMarch(s);
eq('抵达当日广播一条', battles().length, 1);
eq('抵达后部队出列', s.armies.length, 0);

startRec(); s = reset(); s.clock.day = 6;
city('jiangling').owner = 'wu'; city('jiangling').troops = 1000;
city('jiangxia').owner = 'wu'; city('jiangxia').troops = 1000;
march(s, 'xiangyang', 'jiangling', 'wei', 20000, 6);
march(s, 'xiangyang', 'jiangxia', 'wei', 20000, 6);
MIL.settleMarch(s);
eq('两处同时抵达 → 两条 battle', battles().length, 2);
eq('两条分别落在各自目标节点', battles().map(function (b) { return b.nodeId; }).sort().join(','), 'jiangling,jiangxia');

// ---------------------------------------------------------------- 5. 零渲染参数
section('5. 载荷零渲染参数（状态与表现分离）');
var ALLOW = ['nodeId', 'nodeKind', 'kind', 'via', 'atk', 'def', 'atkTroops', 'defTroops', 'defLoss', 'day',
  'fromId', 'survivors', 'path'];   // via = 破城方式（surrender=开降），同样是事实而非渲染参数
var extraKeys = {};
allBattle.forEach(function (b) {
  Object.keys(b || {}).forEach(function (k) { if (ALLOW.indexOf(k) < 0) extraKeys[k] = 1; });
});
eq('无 ms/color/sprite 等渲染字段', Object.keys(extraKeys).join(','), '');
ok('kind 取值限于三态', allBattle.every(function (b) { return ['capture', 'repel', 'reinforce'].indexOf(b.kind) >= 0; }));
ok('nodeKind 取值限于城/关', allBattle.every(function (b) { return ['city', 'pass'].indexOf(b.nodeKind) >= 0; }));
ok('每条 battle 的 nodeId 都是真实节点', allBattle.every(function (b) {
  return !!(GS.cityById(b.nodeId) || passById(b.nodeId));
}));
ok('回撤事实只挂在 repel 上（夺关/进驻无退回一说）', allBattle.every(function (b) {
  return b.kind === 'repel' ? !!b.fromId : b.fromId === undefined;
}));
ok('path 只由节点 id 组成（视图按同一条路网折线铺回撤）', (bRep.path || []).every(function (id) {
  return !!(GD.cityById(id) || GD.passById(id));
}));

// ---------------------------------------------------------------- 6. 构建产物
section('6. 构建产物已含特效层接线');
var fs = require('fs');
var path = require('path');
var html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
ok('产物含 FX 分区', html.indexOf('toastQueueCap') >= 0);
ok('产物含 battle 广播', html.indexOf("GS.emit('battle'") >= 0);
ok('产物含特效入队与只读快照', html.indexOf('sparkBattle') >= 0 && html.indexOf('battleFx') >= 0);
ok('产物含来攻预警绘制', html.indexOf('drawApproachWarn') >= 0);
ok('产物含激战场绘制', html.indexOf('drawBattleFx') >= 0);
ok('产物含订阅 battle 的装配层', html.indexOf("GS.on('battle', onBattle)") >= 0);
ok('产物含旗帜换色同步调用', html.indexOf('ViewMap.syncFlagFaction') >= 0);
ok('产物含播报队列', html.indexOf('pushToast') >= 0 && html.indexOf('drainToast') >= 0);
ok('产物含残部回撤绘制', html.indexOf('drawRetreat') >= 0 && html.indexOf('FXC.retreatMs') >= 0);
ok('产物含恒速回撤时长单点（格数夹取，#58）', html.indexOf('function retreatLife') >= 0 &&
  /Math\.max\(FXC\.retreatMinMs, Math\.min\(FXC\.retreatMs,/.test(html) &&
  html.indexOf('retLife') >= 0);
ok('产物含多段行军过境脉冲（途经中间节点，#58）', /多段行军重放/.test(html) &&
  /nodeTile\(ids\[m\]\)/.test(html) && /glow/.test(html));
ok('产物中行军部队与残部共用同一枚兵牌画法', html.indexOf('drawArmyMarker') >= 0);

console.log('\n' + (fail ? 'FAILED' : 'ALL PASS') + '  ' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
