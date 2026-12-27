/**
 * Wave 5.2 围城相持 · 逻辑层验证（Node 纯逻辑，不加载视图层）
 * 用法：node tools/verify-siege.js  （在 sanguo/ 目录下执行）
 * 覆盖：CFG.SIEGE 分区完整性与「规则 vs 特效」口径分离 → 抵达三档判定（速克 / 围城 / 难支）
 *      → 围城逐日消耗（守军、城墙、民心、攻方）与终局四态（破城 / 援至退兵 / 力竭 / 期满不克）
 *      → 单日击退与围城退兵的折损口径分离 → 并军合围 → 关隘不参与围城
 *      → 面板预判 assaultOutlook 与抵达结算同源 → siege 载荷零渲染参数
 *      → 结算链扩步、AI 解围、视图接线（源码文本断言）
 * 视图层（合围环、营寨、进度牌、信息卡标签、预判条）在页面内断言，见 spec/OPERATIONS.md。
 */
'use strict';
require('../js/game-config.js');
require('../js/pixel-art.js');
require('../js/game-data.js');
require('../js/game-state.js');
require('../js/command.js');
require('../js/systems/economy.js');
require('../js/systems/talent.js');
require('../js/systems/military.js');

var fs = require('fs');
var path = require('path');
var CFG = global.GameConfig, GS = global.GameState, MIL = global.Military, GD = global.GameData;
var P = CFG.MILITARY, SP = CFG.SIEGE, FX = CFG.FX;
var pass = 0, fail = 0, cur = '';

function section(name) { cur = name; console.log('\n=== ' + name + ' ==='); }
function ok(desc, cond, extra) {
  if (cond) { pass++; console.log('  PASS  ' + desc + (extra ? '  [' + extra + ']' : '')); }
  else { fail++; console.log('  FAIL  ' + desc + (extra ? '  [' + extra + ']' : '')); }
}
function eq(desc, a, b) { ok(desc, a === b, '实际 ' + JSON.stringify(a) + ' / 期望 ' + JSON.stringify(b)); }
function reset() { GS.createInitialState(); return GS.getState(); }
function city(id) { return GS.cityById(id); }
function src(pathName) { return fs.readFileSync(path.join(__dirname, '..', pathName), 'utf8'); }

// battle 事件录制（on 不去重，只在模块作用域注册一次）
var rec = [];
GS.on('battle', function (p) { rec.push(p); });
GS.on('city:changed', function (p) { rec.push({ __city: true, op: p.op, id: p.id }); });
function startRec() { rec.length = 0; }
function battles() { return rec.filter(function (p) { return !p.__city; }); }
function lastBattle() { var b = battles(); return b[b.length - 1]; }
// 围城变数（疫病/夜袭）默认压住（rng 恒 1 不命中）：旧区段保持确定性基线，新区段各自注入确定序列
MIL.setRng(function () { return 1; });

// 手工派一支已抵达的部队：只测抵达/围城结算分支，绕开 Command 的政令点校验
function arrive(s, fromId, toId, owner, troops, day) {
  var path = MIL.routeTo(s, fromId, toId, owner) || [fromId, toId];
  s.armies.push({ id: 'sg' + s.armies.length, owner: owner, fromId: fromId, toId: toId, to: toId,
    troops: troops, path: path, progress: 0, phase: 'march', eta: day });
  return s.armies[s.armies.length - 1];
}

// ---------------------------------------------------------------- 1. 配置分区
section('1. CFG.SIEGE 分区（围城规则全部配置化，与 FX 特效时长分家）');
['swiftRatio', 'withdrawRatio', 'maxDays', 'atkDailyLossPct', 'defDailyLossPct', 'wallWearPct', 'moraleDailyDrop',
  'riotMorale', 'riotGuardLossPct', 'riotWallLossPct', 'surrenderMorale', 'rivalLossPct']
  .forEach(function (k) { ok('SIEGE.' + k + ' 为数值', typeof SP[k] === 'number' && isFinite(SP[k]), String(SP[k])); });
ok('速克阈值高于退回阈值（三档才有中间带）', SP.swiftRatio > SP.withdrawRatio, SP.swiftRatio + ' / ' + SP.withdrawRatio);
ok('最长围城日数 ≥ 2（多日才有意义）', SP.maxDays >= 2, String(SP.maxDays));
[['atkDailyLossPct', SP.atkDailyLossPct], ['defDailyLossPct', SP.defDailyLossPct], ['wallWearPct', SP.wallWearPct]]
  .forEach(function (kv) { ok(kv[0] + ' 在 0..1 之间', kv[1] > 0 && kv[1] < 1, String(kv[1])); });
ok('民心日降为正整数', SP.moraleDailyDrop > 0 && SP.moraleDailyDrop === Math.round(SP.moraleDailyDrop), String(SP.moraleDailyDrop));
[['riotGuardLossPct', SP.riotGuardLossPct], ['riotWallLossPct', SP.riotWallLossPct], ['rivalLossPct', SP.rivalLossPct]]
  .forEach(function (kv) { ok(kv[0] + ' 在 0..1 之间', kv[1] > 0 && kv[1] < 1, String(kv[1])); });
ok('民变线高于开降线（先乱后降，不是一步到降）', SP.riotMorale > SP.surrenderMorale, SP.riotMorale + ' > ' + SP.surrenderMorale);
ok('民变线低于开局民心（重税疫病之后才会早早生变）', SP.riotMorale < CFG.STARTING.morale, SP.riotMorale + ' < ' + CFG.STARTING.morale);
ok('满 maxDays 的围城必生一次民变（久围必生变）',
  CFG.STARTING.morale - SP.moraleDailyDrop * SP.maxDays <= SP.riotMorale,
  '满围民心 ' + (CFG.STARTING.morale - SP.moraleDailyDrop * SP.maxDays) + ' ≤ ' + SP.riotMorale);
ok('开降不靠围城自然达成（须民心先受创，久围只是压最后一段）',
  CFG.STARTING.morale - SP.moraleDailyDrop * SP.maxDays > SP.surrenderMorale,
  '满围民心 ' + (CFG.STARTING.morale - SP.moraleDailyDrop * SP.maxDays) + ' > ' + SP.surrenderMorale);
ok('时间站在攻方一边：守军日损 > 攻方日损', SP.defDailyLossPct > SP.atkDailyLossPct);
ok('FX.siegeMs 是特效时长（短于一日），与 SIEGE 规则不同层', FX.siegeMs < CFG.CLOCK.dayMs, FX.siegeMs + 'ms < ' + CFG.CLOCK.dayMs + 'ms');
eq('stateVersion 随 siege 字段升到 4 后由 Wave 3 升 5', CFG.STARTING.stateVersion, 5);
var s0 = reset();
ok('新局每城 siege 初始为 null', s0.cities.every(function (c) { return c.siege === null; }));
ok('新局无围军（armies 空）', s0.armies.length === 0);
ok('Military 导出 settleSiege', typeof MIL.settleSiege === 'function');
ok('Military 导出 assaultOutlook', typeof MIL.assaultOutlook === 'function');
ok('Military 导出 defenseOf（面板与结算同源的唯一入口）', typeof MIL.defenseOf === 'function');
eq('SIEGE 分区经 Military.SIEGE 暴露', MIL.SIEGE, SP);

// ---------------------------------------------------------------- 2. 抵达三档
section('2. 抵达三档判定（速克 / 围城相持 / 难支退回）');
// 基准：江陵（吴，34000 兵、有城墙）→ def = 34000×0.5 + 8000 = 25000
var s = reset(); s.clock.day = 4;
var jl = city('jiangling');
eq('基准城守军与墙加成', MIL.defenseOf(jl, 4, 1).def, Math.round(jl.troops * P.defPct + P.wallBonus));
// 2a 速克：90000 → 40500 ≥ 25000 → 当日易主
startRec();
arrive(s, 'xiangyang', 'jiangling', 'wei', 90000, 4);
MIL.settleMarch(s);
eq('速克：当日易主', jl.owner, 'wei');
eq('速克：围军不留驻（armies 清空）', s.armies.length, 0);
eq('速克：siege 标记未挂起', jl.siege, null);
eq('速克：末条 battle 为 capture', lastBattle().kind, 'capture');
ok('速克：战报不含相持日数', !s.log.some(function (l) { return l.indexOf('相持') >= 0; }));
// 2b 围城：45000 → 20250 / 25000 = 0.81 落在中间带
s = reset(); s.clock.day = 4; jl = city('jiangling');
startRec();
var u1 = arrive(s, 'xiangyang', 'jiangling', 'wei', 45000, 4);
var srcB = city('xiangyang').troops, guardB = jl.troops;
MIL.settleMarch(s);
eq('围城：归属当日未变', jl.owner, 'wu');
eq('围城：部队留驻为 siege 相位', u1.phase, 'siege');
eq('围城：armies 保留该围军', s.armies.length, 1);
eq('围城：siege.since = 抵达日', jl.siege.since, 4);
eq('围城：城墙剩余比从 1 起算', jl.siege.wallLeft, 1);
eq('围城：guard0 = 相持起始守军', jl.siege.guard0, guardB);
eq('围城：末条 battle 为 siege', lastBattle().kind, 'siege');
ok('围城：战报写明转入围城相持', s.log.some(function (l) { return l.indexOf('转入围城相持') >= 0; }));
eq('围城：当日守军不追加单日折损', jl.troops, guardB);
eq('围城：出发城兵力未被回补（兵在城下）', city('xiangyang').troops, srcB);
eq('围城：eta 收在抵达日（视图不再算在途）', u1.eta, 4);
eq('围城：行军进度置满', u1.progress, 1);
// 2c 难支：20000 → 9000 / 25000 = 0.36 < withdrawRatio → 当日退回
s = reset(); s.clock.day = 4; jl = city('jiangling');
startRec();
arrive(s, 'xiangyang', 'jiangling', 'wei', 20000, 4);
srcB = city('xiangyang').troops; guardB = jl.troops;
MIL.settleMarch(s);
eq('难支：当日击退（归属未变）', jl.owner, 'wu');
eq('难支：不转围城', s.armies.length, 0);
eq('难支：siege 未挂起', jl.siege, null);
eq('难支：守军按 loseDefenderPct 折损', jl.troops, Math.round(guardB * P.loseDefenderPct));
eq('难支：残部按 loseSurvivorPct 归建', city('xiangyang').troops, srcB + Math.round(20000 * P.loseSurvivorPct));
eq('难支：末条 battle 为 repel', lastBattle().kind, 'repel');

// ---------------------------------------------------------------- 3. 围城逐日消耗
section('3. 围城每日结算（消耗曲线与牌面日数）');
s = reset(); s.clock.day = 4; jl = city('jiangling');
arrive(s, 'xiangyang', 'jiangling', 'wei', 45000, 4);
MIL.settleMarch(s);
var u = s.armies[0], moraleB = jl.morale, guards = [], atks = [];
s.clock.day = 5;
MIL.settleSiege(s);
eq('相持第 1 日：围军按 atkDailyLossPct 折损', u.troops, Math.round(45000 * (1 - SP.atkDailyLossPct)));
eq('相持第 1 日：守军按 defDailyLossPct 折损', jl.troops, Math.round(guardB * (1 - SP.defDailyLossPct)));
eq('相持第 1 日：城墙按 wallWearPct 磨损', jl.siege.wallLeft, Math.round((1 - SP.wallWearPct) * 100) / 100);
eq('相持第 1 日：民心按 moraleDailyDrop 下降', jl.morale, moraleB - SP.moraleDailyDrop);
eq('相持第 1 日：仍在围（未终局）', s.armies.length, 1);
eq('相持第 1 日：归属未变', jl.owner, 'wu');
guards.push(jl.troops); atks.push(u.troops);
var ended = [], guardPrev = jl.troops, atkPrev = u.troops, finalDay = 0;
for (var d = 6; d <= 4 + SP.maxDays + 2 && s.armies.length; d++) {
  s.clock.day = d;
  var before = s.armies.length;
  MIL.settleSiege(s);
  if (s.armies.length) {
    guards.push(jl.troops); atks.push(u.troops);
    ok('第 ' + d + ' 日守军继续下降', jl.troops < guardPrev, jl.troops + ' < ' + guardPrev);
    ok('第 ' + d + ' 日围军继续下降', u.troops < atkPrev, u.troops + ' < ' + atkPrev);
    guardPrev = jl.troops; atkPrev = u.troops;
  } else if (before === 1) { finalDay = d; ended.push(jl.id); }
}
ok('守军消耗曲线单调递减', guards.every(function (v, i) { return i === 0 || v < guards[i - 1]; }), guards.join(' > '));
ok('围军消耗曲线单调递减', atks.every(function (v, i) { return i === 0 || v < atks[i - 1]; }), atks.join(' > '));
ok('45000 兵攻有墙江陵经相持后破城', jl.owner === 'wei', '第 ' + finalDay + ' 日城破');
ok('破城日数不超过 maxDays', finalDay - 4 <= SP.maxDays, (finalDay - 4) + ' ≤ ' + SP.maxDays);
eq('城破后 siege 标记清零', jl.siege, null);
ok('破城战报带相持日数', s.log.some(function (l) { return l.indexOf('日城破') >= 0; }));
eq('破城 battle 事件为 capture', lastBattle().kind, 'capture');
ok('民心被围城压到低于初始（≥1 日降幅）', jl.morale < moraleB, jl.morale + ' < ' + moraleB);

// ---------------------------------------------------------------- 4. 终局四态
section('4. 围城终局四态（破城 / 援至退兵 / 攻方力竭 / 期满不克）');
// 4a 援军入场 → R 压回 withdrawRatio 以下 → 守军援至退兵，且残部全数归建（不二次折损）
s = reset(); s.clock.day = 4; jl = city('jiangling');
arrive(s, 'xiangyang', 'jiangling', 'wei', 45000, 4);
MIL.settleMarch(s);
var besieged = s.armies[0], srcXY = city('xiangyang'), xyBefore = srcXY.troops;
jl.troops += 40000;                       // 邻城驰援进驻（真实链路是 settleMarch 的进驻分支）
var guardNow = jl.troops, troopsBefore = besieged.troops;
s.clock.day = 5;
MIL.settleSiege(s);
eq('援至：围军出列', s.armies.length, 0);
eq('援至：siege 标记清零', jl.siege, null);
ok('援至：残部全数归建（不二次扣兵）', srcXY.troops - xyBefore === Math.round(troopsBefore * (1 - SP.atkDailyLossPct)),
  '围军余 ' + Math.round(troopsBefore * (1 - SP.atkDailyLossPct)) + ' / 出发城净增 ' + (srcXY.troops - xyBefore));
eq('援至：守军不再追加 loseDefenderPct 折损', jl.troops, Math.round(guardNow * (1 - SP.defDailyLossPct)));
eq('援至：battle 为 repel', lastBattle().kind, 'repel');
ok('援至：战报写明守军援至', s.log.some(function (l) { return l.indexOf('守军援至') >= 0; }));
ok('援至：载荷带回撤事实（视图可铺回撤）', !!(lastBattle().fromId && lastBattle().path && lastBattle().survivors));
// 4b 攻方力竭：围军跌破 minTroops
s = reset(); s.clock.day = 4;
var jx = city('jiangxia'); jx.troops = 1200; jx.defend = { until: 0, bonus: 0, sentries: 0 };   // 无墙 def=600
arrive(s, 'xiangyang', 'jiangxia', 'wei', 1010, 4);                                              // atk=454 → R=0.757 落围城带
MIL.settleMarch(s);
eq('力竭场景：先转入围城', s.armies.length, 1);
s.clock.day = 5;
MIL.settleSiege(s);
eq('力竭：围军跌破 minTroops 后退兵', s.armies.length, 0);
ok('力竭：战报写明攻方力竭', s.log.some(function (l) { return l.indexOf('攻方力竭') >= 0; }));
// 4c 期满不克：每天补守军，把战力比钉在中间带直到 maxDays
s = reset(); s.clock.day = 4; jl = city('jiangling');
arrive(s, 'xiangyang', 'jiangling', 'wei', 45000, 4);
MIL.settleMarch(s);
var since = jl.siege.since, lastDays = 0;
for (var d2 = 5; d2 <= 4 + SP.maxDays; d2++) {
  s.clock.day = d2;
  jl.troops = 40000;                       // 援军源源不断（模拟坚守）
  MIL.settleSiege(s);
  if (s.armies.length) lastDays = d2 - since;
}
eq('期满前一直相持（日数递增）', lastDays, SP.maxDays - 1);
s.clock.day = 4 + SP.maxDays;
jl.troops = 40000;
MIL.settleSiege(s);
eq('期满：不克自动退兵', s.armies.length, 0);
eq('期满：归属未变', jl.owner, 'wu');
ok('期满：战报带「相持 N 日不克」', s.log.some(function (l) { return l.indexOf('相持 ' + SP.maxDays + ' 日不克') >= 0; }));
eq('期满：battle 为 repel', lastBattle().kind, 'repel');
// 4d 目标中途易主为我方（友军先破城）→ 撤围进驻
s = reset(); s.clock.day = 4; jl = city('jiangling');
arrive(s, 'xiangyang', 'jiangling', 'wei', 45000, 4);
MIL.settleMarch(s);
jl.owner = 'wei';                          // 别的路先破了城（归属转为我方）
var inCity = jl.troops, encircled = s.armies[0].troops;
s.clock.day = 5;
MIL.settleSiege(s);
eq('友军破城：围军并入守军', jl.troops, inCity + encircled);
eq('撤围进驻：围军出列', s.armies.length, 0);
eq('撤围进驻：siege 标记清理', jl.siege, null);
eq('撤围进驻：battle 为 reinforce', lastBattle().kind, 'reinforce');
ok('撤围进驻：战报写明随易主撤围', s.log.some(function (l) { return l.indexOf('撤围进驻') >= 0; }));

// ---------------------------------------------------------------- 5. 并军与相位隔离
section('5. 并军合围与围军相位隔离');
// 5a 同势力第二路抵达同一被围城 → 并军（一城一势力一围军）
s = reset(); s.clock.day = 4; jl = city('jiangling');
arrive(s, 'xiangyang', 'jiangling', 'wei', 45000, 4);
MIL.settleMarch(s);
var first = s.armies[0];
eq('并军前：一路围军', s.armies.length, 1);
ok('并军前：兵力为首路', first.troops === 45000, String(first.troops));
startRec();
arrive(s, 'xiangyang', 'jiangling', 'wei', 5000, 4);   // 单独只有 R=0.09，本应当日退回
MIL.settleMarch(s);
eq('并军后：仍只留一路围军', s.armies.length, 1);
eq('并军后：兵力并入主力围军', first.troops, 50000);
eq('并军后：since 不变（不重开相持）', jl.siege.since, 4);
eq('并军后：guard0 不变', jl.siege.guard0, 34000);
eq('并军后：再播一次 siege 事件', battles().filter(function (b) { return b.kind === 'siege'; }).length, 1);
ok('并军战报写明合围与合计兵力', s.log.some(function (l) { return l.indexOf('合围') >= 0 && l.indexOf('50,000') >= 0; }));
ok('并军后：第二路部队对象不再留在 armies（兵已并入库中主力）',
  s.armies.every(function (a) { return a === first; }));
// 5b 两家同时围同一城：各自成一路，逐日各自结算（围得越紧崩得越快）
s = reset(); s.clock.day = 4; jl = city('jiangling');
GS.passById('xiling').owner = 'wu';                   // 保粮道通：本区段只验基础日耗公式（断粮在 §15 单独验）
city('jiangxia').owner = 'shu';                       // 借座邻城给蜀当出发地
arrive(s, 'xiangyang', 'jiangling', 'wei', 36000, 4);
arrive(s, 'jiangxia', 'jiangling', 'shu', 36000, 4);
MIL.settleMarch(s);
eq('两家各自围城：armies 留两路', s.armies.length, 2);
eq('两家各自围城：均为 siege 相位', s.armies.filter(function (a) { return a.phase === 'siege'; }).length, 2);
eq('两家各自围城：共用自己的 siege 标记', jl.siege.since, 4);
var defBefore = jl.troops, wallBefore = jl.siege.wallLeft;
s.clock.day = 5;
MIL.settleSiege(s);
eq('两路围军同日各压一次：守军 ×(1-日损)²', jl.troops, Math.round(Math.round(defBefore * (1 - SP.defDailyLossPct)) * (1 - SP.defDailyLossPct)));
ok('两路围军同日各压一次：城墙磨损叠加', jl.siege.wallLeft <= wallBefore * (1 - SP.wallWearPct) * (1 - SP.wallWearPct) + 1e-9, jl.siege.wallLeft.toFixed(4));
ok('两路围军各自逐日折损', s.armies.every(function (a) { return a.troops < 36000; }), s.armies.map(function (a) { return a.troops; }).join('/'));
jl.owner = 'shu';                                     // 蜀先破城 → 蜀军撤围进驻，魏军照旧相持
var shuArmy = s.armies.filter(function (a) { return a.owner === 'shu'; })[0];
var weiArmy = s.armies.filter(function (a) { return a.owner === 'wei'; })[0];
var defPre = jl.troops;
s.clock.day = 6;
MIL.settleSiege(s);
eq('他方破城：本方围军仍继续相持（不替他方结算）', s.armies.length, 1);
eq('蜀军撤围并入守军（同日魏军仍压了一次守军）', jl.troops, Math.round(defPre * (1 - SP.defDailyLossPct)) + shuArmy.troops);
eq('剩余那路仍是魏军围城', s.armies[0].owner, 'wei');
eq('魏军相位不变', weiArmy.phase, 'siege');
// settleMarch 不再二次结算围军
startRec();
s.clock.day = 5;
MIL.settleMarch(s);
eq('围军再过 settleMarch 不出列', s.armies.length, 1);
eq('围军不产生重复 battle 事件', battles().filter(function (b) { return b.kind !== '__'; }).length, 0);
eq('围军相位保持 siege', s.armies[0].phase, 'siege');

// ---------------------------------------------------------------- 6. 关隘不参与围城
section('6. 关隘仍当日结算（无民心粮草可耗）');
s = reset(); s.clock.day = 4;
var hp = GS.passById('hulao'); hp.owner = null; hp.troops = 6000;      // def = 6000×0.5+8000=11000
arrive(s, 'luoyang', 'hulao', 'wei', 15000, 4);                        // atk=6750 < 11000，R=0.61 落在城池的围城带
MIL.settleMarch(s);
eq('攻关不克：当日击退（不出围军）', s.armies.length, 0);
eq('攻关不克：关隘归属不变', GS.passById('hulao').owner, null);
eq('攻关不克：驻军按 passGarrisonFactor 折损', GS.passById('hulao').troops, Math.round(6000 * P.passGarrisonFactor));
eq('攻关不克：无 siege 字段', GS.passById('hulao').siege, undefined);
eq('攻关不克：battle 为 repel', lastBattle().kind, 'repel');
s = reset(); s.clock.day = 4;
hp = GS.passById('hulao'); hp.owner = null; hp.troops = 6000;
arrive(s, 'luoyang', 'hulao', 'wei', 60000, 4);
MIL.settleMarch(s);
eq('攻关力强：当日占领（不拖成相持）', GS.passById('hulao').owner, 'wei');
eq('攻关速克：无围军留驻', s.armies.length, 0);

// ---------------------------------------------------------------- 7. 面板预判同源
section('7. assaultOutlook 与抵达结算同源（面板不再是猜谜）');
function outcomeOf(troops) {
  var st = reset(); st.clock.day = 4;
  var o = MIL.assaultOutlook(st, 'xiangyang', 'jiangling', troops, 'wei');
  arrive(st, 'xiangyang', 'jiangling', 'wei', troops, 4);
  MIL.settleMarch(st);
  var siegeNow = st.armies.length === 1 && st.armies[0].phase === 'siege';
  var cap = city('jiangling').owner === 'wei';
  return { kind: siegeNow ? 'siege' : cap ? 'swift' : 'hopeless', o: o };
}
var t90 = outcomeOf(90000), t45 = outcomeOf(45000), t20 = outcomeOf(20000);
eq('预判速克 ↔ 当日破城', t90.o.kind, t90.kind);
eq('预判围城 ↔ 转入围城', t45.o.kind, t45.kind);
eq('预判难支 ↔ 当日退回', t20.o.kind, t20.kind);
eq('三档依次覆盖 swift / siege / hopeless', [t90.o.kind, t45.o.kind, t20.o.kind].join('>'), 'swift>siege>hopeless');
ok('预判给出守备战力与守军数（与 defenseOf 同一份数）',
  t45.o.guard === GD.cityById('jiangling').troops &&
  t45.o.def === Math.round(t45.o.guard * P.defPct + P.wallBonus), JSON.stringify(t45.o));
eq('围城预判带 maxDays（面板说明最长相持日数）', t45.o.maxDays, SP.maxDays);
eq('非围城档 maxDays 为 0', t90.o.maxDays, 0);
ok('战力比随兵数单调上升', t20.o.ratio < t45.o.ratio && t45.o.ratio < t90.o.ratio,
  t20.o.ratio.toFixed(2) + ' < ' + t45.o.ratio.toFixed(2) + ' < ' + t90.o.ratio.toFixed(2));
// 关隘只给两档（不参与围城）
s = reset(); s.clock.day = 4;
var oPass = MIL.assaultOutlook(s, 'luoyang', 'hulao', 15000, 'wei');
ok('关隘预判不出现 siege 档', oPass.kind !== 'siege' && oPass.isPass, oPass.kind);
// 已在围 → merged，且墙磨损后预判沿用 wallLeft
s = reset(); s.clock.day = 4; jl = city('jiangling');
arrive(s, 'xiangyang', 'jiangling', 'wei', 45000, 4);
MIL.settleMarch(s);
var oFull = MIL.assaultOutlook(s, 'xiangyang', 'jiangling', 45000, 'wei');
eq('城下已有己方围军 → merged 标记', oFull.merged, true);
eq('他方围军不算本方并军', MIL.assaultOutlook(s, 'xiangyang', 'jiangling', 45000, 'shu').merged, false);
s.clock.day = 5;
MIL.settleSiege(s);
var oWorn = MIL.assaultOutlook(s, 'xiangyang', 'jiangling', 45000, 'wei');
ok('相持一日后预判沿用磨损墙（守备战力下降）', oWorn.def < oFull.def, oWorn.def.toFixed(0) + ' < ' + oFull.def.toFixed(0));
ok('磨损后战力比上升（时间站在攻方一边）', oWorn.ratio > oFull.ratio, oWorn.ratio.toFixed(2) + ' > ' + oFull.ratio.toFixed(2));

// ---------------------------------------------------------------- 8. 载荷与状态纯净
section('8. siege 载荷与状态字段纯净');
var ALLOW = ['nodeId', 'nodeKind', 'atk', 'def', 'kind', 'atkTroops', 'defTroops', 'day', 'fromId', 'survivors', 'path', 'defLoss'];
s = reset(); s.clock.day = 4; jl = city('jiangling');
arrive(s, 'xiangyang', 'jiangling', 'wei', 45000, 4);
startRec();
MIL.settleMarch(s);
var sb = lastBattle();
ok('siege 载荷字段全在白名单内（零渲染参数）', Object.keys(sb).every(function (k) { return ALLOW.indexOf(k) >= 0; }), Object.keys(sb).join(','));
eq('siege 载荷 kind', sb.kind, 'siege');
eq('siege 载荷 nodeKind', sb.nodeKind, 'city');
eq('siege 载荷 defTroops = 相持起始守军', sb.defTroops, jl.siege.guard0);
ok('siege 载荷不含回撤事实（还没退兵）', !sb.fromId && !sb.survivors && !sb.path);
var cityKeys = Object.keys(jl.siege).sort().join(',');
eq('city.siege 只存 since / wallLeft / guard0（攻方一律从 armies 派生）', cityKeys, 'guard0,since,wallLeft');
ok('siege 载荷无 atkTroops 之外的兵力冗余', typeof sb.atkTroops === 'number');
// 相持中的 city:changed op
var ops = rec.filter(function (p) { return p.__city; }).map(function (p) { return p.op; });
ok('相持中广播 city:changed op=siege', ops.indexOf('siege') >= 0, ops.join(','));

// ---------------------------------------------------------------- 9. 接线断言
section('9. 结算链扩步、AI 解围与视图接线（源码文本）');
var clockSrc = src('js/clock.js'), protoSrc = src('js/prototype.js');
var aiSrc = src('js/systems/ai.js');
var mapSrc = src('js/view-map.js'), uiSrc = src('js/view-ui.js'), cssSrc = src('css/prototype.css');
ok('clock 结算链含 settleSiege 注入点', /hooks\.settleSiege/.test(clockSrc));
ok('clock 顺序：围城结算在行军之后、胜负之前',
  clockSrc.indexOf('hooks.updateMarch') < clockSrc.indexOf('hooks.settleSiege') &&
  clockSrc.indexOf('hooks.settleSiege') < clockSrc.indexOf('hooks.checkVictory'));
ok('prototype 把 settleSiege 挂上 Clock.start', /settleSiege:\s*settleSiegeHook/.test(protoSrc));
ok('prototype 的围城 hook 调 Military.settleSiege 后刷日志',
  /function settleSiegeHook[\s\S]*?Military\.settleSiege\(\);[\s\S]*?renderLog\(\);/.test(protoSrc));
ok('AI 有解围优先分支（被围城 → 邻城驰援，Wave 6 起断言指向 systems/ai.js）',
  /underSiege/.test(aiSrc) && /reliefCooldown/.test(aiSrc));
ok('AI 解围冷却来自配置', typeof CFG.AI.reliefCooldown === 'number' && CFG.AI.reliefCooldown > 0 &&
  CFG.AI.reliefCooldown <= CFG.AI.attackCooldownMin, CFG.AI.reliefCooldown + ' ≤ ' + CFG.AI.attackCooldownMin);
ok('围城开始接入战况播报（被围方另有提示）', /p\.kind === 'siege'/.test(protoSrc));
ok('围城层从状态派生（groupSieges 读 army.phase，绘制读 city.siege）',
  /function groupSieges[\s\S]*?u\.phase !== 'siege'/.test(mapSrc) &&
  /function drawSiegeLayer[\s\S]*?GS_API\.cityById\(g\.id\)/.test(mapSrc));
ok('视图围城层不入特效队列（drawSiegeLayer 内不碰 fxList）',
  !/fxList/.test(mapSrc.slice(mapSrc.indexOf('function drawSiegeLayer'), mapSrc.indexOf('function drawBattleFx'))));
ok('围城层复用现成 barracks sprite（未新增像素资产）', /PA\.draw\(ctx, 'barracks'/.test(mapSrc));
ok('进度牌日数上限取配置（无写死 N）', /SIEGEP\.maxDays/.test(mapSrc) && !/围.*\/6['"]/.test(mapSrc));
ok('行军部队绘制跳过围军（改由围城层表现）', /if \(u\.phase !== 'siege'\) drawMarchUnit/.test(mapSrc));
ok('来攻预警排除已在围的部队', /if \(u\.phase === 'siege'\) return;/.test(mapSrc));
ok('KIND_RANK 收录 siege（同节点合围可覆盖轻结果）', /KIND_RANK = \{[^}]*siege/.test(mapSrc));
ok('siegeView 只读快照对外暴露', /siegeView:\s*siegeView/.test(mapSrc));
ok('出兵面板调 assaultOutlook 做预判', /MIL\.assaultOutlook/.test(uiSrc));
ok('兵数变化即时刷新预判（点击快捷档 + input 委托）',
  /refreshOutlook\(\)/.test(uiSrc) && /addEventListener\('input'/.test(uiSrc));
ok('信息卡挂被围标签', /st-siege/.test(protoSrc) && /\.ic-tag\.st-siege/.test(cssSrc));
ok('预判条样式三档齐备', /\.od-out\.swift/.test(cssSrc) && /\.od-out\.siege/.test(cssSrc) && /\.od-out\.hopeless/.test(cssSrc));
var html = src('index.html');
ok('构建产物含围城层与预判条', html.indexOf('drawSiegeLayer') >= 0 && html.indexOf('od-out') >= 0);
ok('构建产物含结算链围城步骤', html.indexOf('hooks.settleSiege') >= 0);
ok('帮助文案由配置派生围城规则', html.indexOf('围城相持') >= 0 && html.indexOf('最长 ' + SP.maxDays + ' 日') >= 0);
ok('帮助文案不含写死的日损百分比', html.indexOf('守军日损 10%') >= 0 === (Math.round(SP.defDailyLossPct * 100) === 10));

// ---------------------------------------------------------------- 10. 久围民疲
section('10. 久围民疲：民变与内应开降（民心从税收指标变成守城时间线）');
function near(desc, a, b) { ok(desc, Math.abs(a - b) < 1e-6, a + ' ≈ ' + b); }
// 10a 民变当日：日损之上再逃散与再损墙，并广播 riot；每轮围城只生一次
s = reset(); s.clock.day = 4; jl = city('jiangling');
jl.morale = SP.riotMorale + SP.moraleDailyDrop;      // 次日一降正好压线
arrive(s, 'xiangyang', 'jiangling', 'wei', 36000, 4);
MIL.settleMarch(s);
ok('民变前提：已转入围城相持', s.armies.length === 1 && s.armies[0].phase === 'siege');
var u10 = s.armies[0], w10 = jl.siege.wallLeft, g10 = jl.troops;
s.clock.day = 5;
var gAfterDaily = Math.round(g10 * (1 - SP.defDailyLossPct));
startRec();
MIL.settleSiege(s);
eq('民变当日：siege.riot 记发生日', jl.siege && jl.siege.riot, 5);
eq('民变当日：守军在日损之上再逃散', jl.troops, Math.round(gAfterDaily * (1 - SP.riotGuardLossPct)));
near('民变当日：城墙在日磨之上再损', jl.siege.wallLeft, w10 * (1 - SP.wallWearPct) * (1 - SP.riotWallLossPct));
ok('民变当日广播 riot 且带城内残兵', battles().some(function (b) {
  return b.kind === 'riot' && b.defTroops === jl.troops && b.nodeId === 'jiangling';
}));
ok('民变战报写明民心崩坏与守军逃散', s.log.some(function (l) {
  return l.indexOf('民心崩坏') >= 0 && l.indexOf('守军逃散') >= 0;
}));
eq('民变当日仍在围（生变不等于破城）', s.armies.length, 1);
// 10b 只生一次：民心继续往下掉，riot 不再重复触发（否则围军天天磨兵力）
var riotDays = [];
for (var d10 = 6; d10 <= 4 + SP.maxDays && s.armies.length; d10++) {
  s.clock.day = d10;
  startRec();
  MIL.settleSiege(s);
  riotDays = riotDays.concat(battles().filter(function (b) { return b.kind === 'riot'; }).map(function (b) { return d10; }));
  if (jl.siege) eq('第 ' + d10 + ' 日 riot 仍停在生变当日', jl.siege.riot, 5);
}
eq('后续各日不再重复生变', riotDays.join(','), '');
// 10c 开降：民心跌破 surrenderMorale 且围军仍压得住 → 走 captureCity 并带 via=surrender
s = reset(); s.clock.day = 4; jl = city('jiangling');
arrive(s, 'xiangyang', 'jiangling', 'wei', 45000, 4);
MIL.settleMarch(s);
jl.morale = SP.surrenderMorale - 1;                  // 模拟久围 + 疫病重税之后的民心
startRec();
s.clock.day = 5;
MIL.settleSiege(s);
eq('开降：城池易主', jl.owner, 'wei');
eq('开降：siege 标记清零', jl.siege, null);
eq('开降：仍走 capture 链路（易主/里程碑/存档同源）', lastBattle().kind, 'capture');
eq('开降：载荷带 via 说明原因', lastBattle().via, 'surrender');
ok('开降战报写明不战而得与相持日数', s.log.some(function (l) {
  return l.indexOf('开降') >= 0 && l.indexOf('不战而得') >= 0;
}));
// 10d 援军把战力比压回退兵线以下时，即便民心已尽也不开降——城是守住了，不是投降
s = reset(); s.clock.day = 4; jl = city('jiangling');
arrive(s, 'xiangyang', 'jiangling', 'wei', 45000, 4);
MIL.settleMarch(s);
jl.troops += 40000;                                  // 邻城驰援进驻（同 §4a 口径）
jl.morale = SP.surrenderMorale - 1;                  // 民心已崩到开降线以下
startRec();
s.clock.day = 5;
MIL.settleSiege(s);
eq('压不住不开降：归属仍是原主', jl.owner, 'wu');
eq('压不住不开降：围军按退兵出列', s.armies.length, 0);
eq('压不住不开降：终局为 repel 而非 capture', lastBattle().kind, 'repel');
ok('压不住不开降：战报写援至', s.log.some(function (l) { return l.indexOf('守军援至') >= 0; }));

// ---------------------------------------------------------------- 11. 多家争城
section('11. 多家争城：同处一城下的异势力围军互相消耗');
s = reset(); s.clock.day = 4; jl = city('jiangling');
jl.owner = 'shu'; jl.troops = 30000;                 // 第三方守城，魏吴各围一路
GS.cityById('jiangxia').owner = 'shu';               // 保粮道通：断粮叠加效应在 §15/§17 单独验
arrive(s, 'xiangyang', 'jiangling', 'wei', 34000, 4);
MIL.settleMarch(s);
ok('魏军一路先围上', s.armies.length === 1 && s.armies[0].phase === 'siege',
  s.armies.map(function (a) { return a.owner + ':' + a.phase; }).join(','));
arrive(s, 'jiangxia', 'jiangling', 'wu', 34000, 4);   // 吴军另一路抵达同一城
MIL.settleMarch(s);
eq('异势力不并军，各自成一路围军', s.armies.length, 2);
var w11 = s.armies[0], w12 = s.armies[1], b11 = w11.troops, b12 = w12.troops;
s.clock.day = 5;
MIL.settleSiege(s);
eq('争城：魏军按攻方日损 + 一路对手互耗', w11.troops, Math.round(b11 * (1 - SP.atkDailyLossPct - SP.rivalLossPct)));
eq('争城：吴军同样互耗（对称）', w12.troops, Math.round(b12 * (1 - SP.atkDailyLossPct - SP.rivalLossPct)));
ok('争城损耗严格大于单独围城', w11.troops < Math.round(b11 * (1 - SP.atkDailyLossPct)),
  w11.troops + ' < ' + Math.round(b11 * (1 - SP.atkDailyLossPct)));
eq('守军仍按路数叠加承压（两路各磨一次）', jl.troops, Math.round(30000 * (1 - SP.defDailyLossPct) * (1 - SP.defDailyLossPct)));
// 单独围城不受影响（无对手 → rivals=0，只按 atkDailyLossPct）
s = reset(); s.clock.day = 4;
arrive(s, 'xiangyang', 'jiangling', 'wei', 45000, 4);
MIL.settleMarch(s);
var solo = s.armies[0], soloB = solo.troops;
s.clock.day = 5;
MIL.settleSiege(s);
eq('单路围城无互耗', solo.troops, Math.round(soloB * (1 - SP.atkDailyLossPct)));

// ---------------------------------------------------------------- 12. 驰援预判同源
section('12. reliefOutlook 与 settleSiege 同源（AI 解围不再猜谜）');
ok('Military 导出 reliefOutlook', typeof MIL.reliefOutlook === 'function');
s = reset(); s.clock.day = 4; jl = city('jiangling');
arrive(s, 'xiangyang', 'jiangling', 'wei', 45000, 4);
MIL.settleMarch(s);
var donor = (GD.cityById('jiangling').neighbors || []).filter(function (id) {
  var c = GD.cityById(id); return c && city(id).owner === jl.owner;
})[0];
var ro = MIL.reliefOutlook(s, 'jiangling', donor, null);
ok('从己方邻城测算驰援', !!ro, donor);
eq('驰援目标当前只有一路围军', ro.siegers, 1);
ok('need 为正数（压退所需最小增兵）', ro.need > 0, String(ro.need));
eq('按 need 驰援可压退', ro.lifts, true);
eq('预计抵达日数为数值', typeof ro.arrive, 'number');
ok('剩余相持日数不为负', ro.daysLeft >= 0, String(ro.daysLeft));
var roLess = MIL.reliefOutlook(s, 'jiangling', donor, ro.need - 1);
eq('少给一份兵就不算压退（阈值同源，不留含糊带）', roLess.lifts, false);
// 真把兵并进城内 → settleSiege 当日判退兵，证明预判与结算同一套数
jl.troops += ro.need;
startRec();
s.clock.day += 1;
MIL.settleSiege(s);
eq('按预判兵力驰援后：围军出列', s.armies.length, 0);
eq('按预判兵力驰援后：判为守军援至退兵', lastBattle().kind, 'repel');
ok('按预判兵力驰援后：归属仍是原主', jl.owner === 'wu', jl.owner);
// 无围军的城 / 不可达的邻城都不给结论
s = reset();
eq('城未被围 → null', MIL.reliefOutlook(s, 'jiangling', 'xiangyang', 5000), null);
s = reset(); s.clock.day = 4;
arrive(s, 'xiangyang', 'jiangling', 'wei', 45000, 4);
MIL.settleMarch(s);
eq('出发城非己方走廊不可达 → null', MIL.reliefOutlook(s, 'jiangling', 'chengdu', 5000), null);
// 出发节点为己方**关隘**、途中还要过己方城池：归属一律问 nodeOwner，不再因 cityById 落空判不可达
s = reset(); s.clock.day = 4;
GS.passById('yangping').owner = 'shu';
var cd = city('chengdu');
s.armies.push({ id: 'sgp', owner: 'wei', fromId: 'changan', toId: 'chengdu', to: 'chengdu',
  troops: 26000, path: ['changan', 'yangping', 'hanzhong', 'chengdu'], progress: 1, phase: 'siege', eta: 9 });
cd.siege = { since: 4, wallLeft: 1, riot: false };
var donors = MIL.sourcesTo(s, 'chengdu', 'shu');
ok('驰援出发节点含己方已占关隘（走廊另一侧的城也算得上）',
  donors.some(function (d) { return d.id === 'yangping' && d.isPass; }),
  donors.map(function (d) { return d.name + ' ' + d.days + '日'; }).join(' / '));
var roPass = MIL.reliefOutlook(s, 'chengdu', 'yangping', null);
ok('从关隘跨两跳驰援有结论（出发节点归属走 nodeOwner，不再恒 null）',
  !!roPass && roPass.arrive >= 2, roPass ? 'arrive ' + roPass.arrive + ' 日' : 'null');

// ---------------------------------------------------------------- 13. 补丁接线
section('13. 民变/开降/争城与 AI 解围的接线（源码文本）');
var protoSrc2 = src('js/prototype.js'), vmSrc2 = src('js/view-map.js'), biSrc2 = src('tools/build-index.js');
var aiSrc2 = src('js/systems/ai.js');
ok('AI 解围改走 reliefOutlook 预判（Wave 6 起断言指向 systems/ai.js）',
  /MIL\.reliefOutlook/.test(aiSrc2) && /ro\.lifts/.test(aiSrc2));
ok('AI 解围赶在围城结束之前才派兵', /ro\.arrive\s*>\s*ro\.daysLeft/.test(aiSrc2));
ok('AI 解围出发节点走军事层 sourcesTo（城池与已占关隘都算）',
  /MIL\.sourcesTo\(state, def\.id, self\.id\)/.test(aiSrc2));
ok('AI 压不退时改就地设防（不白送兵力）', /CMD\.issue\('defend'/.test(aiSrc2) && /无力压退/.test(aiSrc2));
ok('民变在地图上是自发牌（不画攻守对峙）', /f\.kind !== 'riot'/.test(vmSrc2) && /'riot'\s*\?\s*'民变'/.test(vmSrc2));
ok('开降复用 capture 表现并改写战果条', /f\.via === 'surrender' \? '开降'/.test(vmSrc2) && /KIND_RANK[^}]*riot/.test(vmSrc2));
ok('sparkBattle 透传 via（否则开降显示成易主）', /via:\s*info\.via/.test(vmSrc2));
ok('装配层播报民变与开降两条独立文案', /kind === 'riot'/.test(protoSrc2) && /守将开降/.test(protoSrc2) && /城内生变/.test(protoSrc2));
ok('信息卡挂民心标签与多家争城标签', /st-morale/.test(protoSrc2) && /st-rival/.test(protoSrc2) &&
  /\.ic-tag\.st-morale/.test(src('css/prototype.css')) && /\.ic-tag\.st-rival/.test(src('css/prototype.css')));
var html2 = src('index.html');
ok('构建产物含民变与开降表现', html2.indexOf('民变') >= 0 && html2.indexOf('开降') >= 0);
ok('构建产物含争城互耗与驰援预判', html2.indexOf('rivalLossPct') >= 0 && html2.indexOf('reliefOutlook') >= 0);
ok('帮助文案含久围民疲一条并全部由配置派生',
  html2.indexOf('久围民疲') >= 0 && html2.indexOf('民心降到 ' + SP.riotMorale) >= 0 &&
  html2.indexOf('互耗 ' + Math.round(SP.rivalLossPct * 100) + '%/家') >= 0);

// ---------------------------------------------------------------- 14. 围城变数·配置
section('14. 围城变数配置分区（supply / plague / night / commander）');
ok('SIEGE.supply 两项为数值',
  typeof SP.supply.defDailyLossAdd === 'number' && typeof SP.supply.moraleDailyAdd === 'number' &&
  SP.supply.defDailyLossAdd > 0 && SP.supply.moraleDailyAdd > 0,
  SP.supply.defDailyLossAdd + ' / ' + SP.supply.moraleDailyAdd);
ok('SIEGE.plague 四项齐且概率在 0..1',
  typeof SP.plague.fromDay === 'number' && typeof SP.plague.moraleDrop === 'number' &&
  SP.plague.chance > 0 && SP.plague.chance < 1 && SP.plague.lossPct > 0 && SP.plague.lossPct < 1,
  'fromDay ' + SP.plague.fromDay + ' / chance ' + SP.plague.chance);
ok('SIEGE.night 五项齐且概率与折损在 0..1',
  typeof SP.night.minGuard === 'number' && SP.night.minGuard > 0 &&
  SP.night.chance > 0 && SP.night.chance < 1 && SP.night.atkLossPct > 0 && SP.night.atkLossPct < 1 &&
  SP.night.defLossPct > 0 && SP.night.defLossPct < 1,
  'minGuard ' + SP.night.minGuard);
[SP.commander.defLossRelief, SP.commander.wallWearRelief, SP.commander.atkLossRelief, SP.commander.eventChanceRelief]
  .forEach(function (v, i) { ok('特技减免[' + i + '] 在 0..1', v > 0 && v < 1, String(v)); });
ok('疫病/夜袭起始日 ≥ 2（抵达当日不掷）', SP.plague.fromDay >= 2 && SP.night.fromDay >= 2,
  SP.plague.fromDay + ' / ' + SP.night.fromDay);
var SK = CFG.TALENT.skills;
ok('三个特技名都在 TALENT.skills 目录中（复用五维特技，不另立名单）',
  !!SK[SP.commander.defSkill] && !!SK[SP.commander.atkSkill] && !!SK[SP.commander.foresightSkill],
  SP.commander.defSkill + ' / ' + SP.commander.atkSkill + ' / ' + SP.commander.foresightSkill);
ok('夜袭得手收益大于夜袭者折损（守军才有动机出城）', SP.night.atkLossPct > SP.night.defLossPct,
  SP.night.atkLossPct + ' > ' + SP.night.defLossPct);

// 邻节点辅助：城 neighbors + 关 link，与 military.js graph() 同一份数据源
function nbsOf(id) {
  var out = [];
  GD.CITY_DEFS.forEach(function (c) { if ((c.neighbors || []).indexOf(id) >= 0 && out.indexOf(c.id) < 0) out.push(c.id); });
  GD.PASS_DEFS.forEach(function (p) { if ((p.link || []).indexOf(id) >= 0 && out.indexOf(p.id) < 0) out.push(p.id); });
  return out;
}
function setNbs(id, owner) { nbsOf(id).forEach(function (n) { var node = GS.cityById(n) || GS.passById(n); if (node) node.owner = owner; }); }
function nodeOf(id) { return GS.cityById(id) || GS.passById(id); }

// ---------------------------------------------------------------- 15. 粮道断绝
section('15. 粮道断绝（supplyCutOf：守方邻节点尽失才断，中立城不判断粮）');
s = reset();
var jl = city('jiangling'); jl.owner = 'shu';
var jlNbs = nbsOf('jiangling');
ok('江陵在图上有邻节点（测试前提）', jlNbs.length > 0, jlNbs.join(','));
setNbs('jiangling', 'wei');
eq('邻境尽失 → 断粮', MIL.supplyCutOf(s, jl), true);
nodeOf(jlNbs[0]).owner = 'shu';
eq('守方收复任一邻节点 → 粮道复通', MIL.supplyCutOf(s, jl), false);
jl.owner = null;
eq('中立城被围不判断粮（无粮道概念）', MIL.supplyCutOf(s, jl), false);
jl.owner = 'shu';

// 断粮数值：siegeDailyCost 逐项断言（env 显式传入，与 settleSiege/reliefOutlook 同一函数）
var tEnv = MIL.siegeEnv(s, jl, null);
eq('粮道已复通 → env.cut=false', tEnv.cut, false);
setNbs('jiangling', 'wei');
tEnv = MIL.siegeEnv(s, jl, null);
eq('孤城 → env.cut=true', tEnv.cut, true);
var uC = { troops: 10000 }, tC = { troops: 20000, morale: 80, siege: { wallLeft: 1 }, defend: null };
MIL.siegeDailyCost(uC, tC, 6, 0, tEnv);
eq('断粮守军日损 =defDailyLossPct+defDailyLossAdd', tC.troops, Math.round(20000 * (1 - SP.defDailyLossPct - SP.supply.defDailyLossAdd)));
eq('断粮民心日降 =moraleDailyDrop+moraleDailyAdd', tC.morale, 80 - SP.moraleDailyDrop - SP.supply.moraleDailyAdd);
eq('断粮不改城墙磨损（断粮不助破墙）', Math.round(tC.siege.wallLeft * 1000), Math.round((1 - SP.wallWearPct) * 1000));
eq('断粮不涉攻方日损', uC.troops, Math.round(10000 * (1 - SP.atkDailyLossPct)));

// 断粮战报只记一次（siege.cut 记发生日），消耗加码走同一 siegeDailyCost
s = reset(); s.clock.day = 5;
jl = city('jiangling'); jl.owner = 'shu'; jl.troops = 26000; jl.morale = 80; jl.buildings = [];
setNbs('jiangling', 'wei');
var uJl = arrive(s, 'xiangyang', 'jiangling', 'wei', 20000, 5);
MIL.settleMarch(s);
ok('抵达转入围城（战力比 0.69 ∈ 相持带）', !!jl.siege, jl.siege ? 'since ' + jl.siege.since : '无');
MIL.setRng(function () { return 0.99; });   // 先压住概率事件，只看断粮
s.clock.day = 6; MIL.settleSiege(s);
eq('断粮当日记 siege.cut', jl.siege && jl.siege.cut, 6);
ok('战报含粮道断绝', s.log.some(function (l) { return l.indexOf('粮道断绝') >= 0; }));
eq('断粮次日守军日损 15%', jl.troops, Math.round(26000 * (1 - SP.defDailyLossPct - SP.supply.defDailyLossAdd)));
s.clock.day = 7; MIL.settleSiege(s);
eq('次日战报不再重复断粮', s.log.filter(function (l) { return l.indexOf('粮道断绝') >= 0; }).length, 1);
eq('siege.cut 保持首日记日', jl.siege ? jl.siege.cut : null, 6);
ok('概率事件被 rng 压住（断粮单变量）', !jl.siege || jl.siege.plague == null);

// ---------------------------------------------------------------- 16. 疫病与夜袭
section('16. 疫病与夜袭（MIL.setRng 确定性复现）');
function setupSiege(day0, atkTroops, defTroops, sinceDay) {
  var st = reset(); st.clock.day = day0;
  var c = city('jiangling'); c.owner = 'shu'; c.troops = defTroops; c.morale = 80; c.commanderId = null; c.buildings = [];
  var a = arrive(st, 'xiangyang', 'jiangling', 'wei', atkTroops, sinceDay);
  a.phase = 'siege';
  c.siege = { since: sinceDay, wallLeft: 1, guard0: defTroops };
  setNbs('jiangling', 'shu');   // 粮道通：单变量隔离，只看疫病与夜袭
  return { st: st, u: a, c: c };
}
MIL.setRng(function () { return 0.01; });   // 必中
var fx = setupSiege(6, 20000, 26000, 4);    // since=4 → day6 相持第 2 日 ≥ fromDay
startRec();
fx.st.clock.day = 6; MIL.settleSiege(fx.st);
eq('疫病记发生日', fx.c.siege && fx.c.siege.plague, 6);
eq('攻方日损 =日常+疫病+夜袭',
  fx.u.troops, Math.round(Math.round(Math.round(20000 * (1 - SP.atkDailyLossPct)) * (1 - SP.plague.lossPct)) * (1 - SP.night.atkLossPct)));
eq('守军日损 =日常+疫病+夜袭',
  fx.c.troops, Math.round(Math.round(Math.round(26000 * (1 - SP.defDailyLossPct)) * (1 - SP.plague.lossPct)) * (1 - SP.night.defLossPct)));
eq('民心 =日常受压+疫病额外', fx.c.morale, 80 - SP.moraleDailyDrop - SP.plague.moraleDrop);
ok('战报含疫病与劫营', fx.st.log.some(function (l) { return /疫病流行/.test(l); }) &&
  fx.st.log.some(function (l) { return /劫营/.test(l); }));
var nightB = battles().filter(function (p) { return p.kind === 'night'; });
eq('夜袭战果 kind=night 且恰一条', nightB.length, 1);
eq('夜袭 atk=守方（夜袭者是守军）', nightB[0] && nightB[0].atk, 'shu');
fx.st.clock.day = 7; startRec(); MIL.settleSiege(fx.st);
eq('疫病每轮只一次（次日不再触发）', fx.c.siege && fx.c.siege.plague, 6);
ok('夜袭无次数上限（次日可再发）', battles().some(function (p) { return p.kind === 'night'; }));
eq('次日民心只受日常受压', fx.c.morale, 80 - SP.moraleDailyDrop - SP.plague.moraleDrop - SP.moraleDailyDrop);

var early = setupSiege(6, 20000, 26000, 5);   // since=5 → day6 相持第 1 日 < fromDay
startRec();
MIL.settleSiege(early.st);
ok('相持未满起始日：疫病夜袭都不掷（必中 rng 也不触发）',
  !early.c.siege.plague && !battles().some(function (p) { return p.kind === 'night'; }));

var weak = setupSiege(6, 2000, 2500, 4);      // 守军 2500 < minGuard 3000
startRec();
MIL.settleSiege(weak.st);
ok('守军低于夜袭下限：疫病照发、夜袭不出', !!weak.c.siege.plague &&
  !battles().some(function (p) { return p.kind === 'night'; }));

// ---------------------------------------------------------------- 17. 统将技能
section('17. 统将技能（守御/统略/神算复用 TALENT.skills 目录）');
s = reset();
s.generals.push({ id: 'g_cr', name: '曹仁', factionId: 'shu', skill: '守御', force: 88, command: 92, charm: 60, wits: 70, politics: 55 });
s.generals.push({ id: 'g_tl', name: '张郃', factionId: 'wei', skill: '统略', force: 91, command: 89, charm: 65, wits: 74, politics: 60 });
s.generals.push({ id: 'g_ss', name: '司马懿', factionId: 'wei', skill: '神算', force: 60, command: 0, charm: 60, wits: 98, politics: 87 });
var jl2 = city('jiangling'); jl2.owner = 'shu';
setNbs('jiangling', 'shu');   // 粮道通：特技单变量隔离（断粮叠加在末尾单独验）
var envDef = MIL.siegeEnv(s, jl2, null);
eq('守将未任命 → defSkill 关', envDef.defSkill, false);
eq('攻方无领将 → atkRelief/foresight 关', envDef.atkRelief || envDef.foresight, false);
jl2.commanderId = 'g_cr';
envDef = MIL.siegeEnv(s, jl2, null);
eq('守御守将 → defSkill 命中', envDef.defSkill, true);
var tD = { troops: 20000, morale: 80, siege: { wallLeft: 1 }, defend: null, commanderId: 'g_cr' };
MIL.siegeDailyCost({ troops: 10000 }, tD, 6, 0, envDef);
eq('守御守军日损 ×(1-defLossRelief)', tD.troops, Math.round(20000 * (1 - SP.defDailyLossPct * (1 - SP.commander.defLossRelief))));
eq('守御墙磨 ×(1-wallWearRelief)', Math.round(tD.siege.wallLeft * 1000), Math.round((1 - SP.wallWearPct * (1 - SP.commander.wallWearRelief)) * 1000));
eq('守御不动民心', tD.morale, 80 - SP.moraleDailyDrop);
var envAtk = MIL.siegeEnv(s, jl2, 'g_tl');
eq('统略攻将 → atkRelief 命中', envAtk.atkRelief, true);
eq('统略不误伤 foresight', envAtk.foresight, false);
var uA = { troops: 10000 };
MIL.siegeDailyCost(uA, { troops: 20000, morale: 80, siege: { wallLeft: 1 }, defend: null, commanderId: 'g_cr' }, 6, 0, envAtk);
eq('统略攻方日损 ×(1-atkLossRelief)', uA.troops, Math.round(10000 * (1 - SP.atkDailyLossPct * (1 - SP.commander.atkLossRelief))));
var envMix = MIL.siegeEnv(s, jl2, 'g_ss');
eq('神算攻将 → foresight 命中', envMix.foresight, true);
eq('神算不给攻损减免（各司其职）', envMix.atkRelief, false);
envMix = MIL.siegeEnv(s, jl2, 'g_tl');
setNbs('jiangling', 'wei');
eq('断粮与特技可叠加（孤城+守御）', MIL.siegeEnv(s, jl2, 'g_tl').cut, true);

// 神算压概率：rng 恒 0.10 —— 无神算 0.10<0.15 生疫，有神算 0.10≥0.09 被压住
MIL.setRng(function () { return 0.10; });
function runPlague(generalId) {
  var fx2 = setupSiege(6, 20000, 26000, 4);
  fx2.st.generals.push({ id: 'g_ss', name: '司马懿', factionId: 'wei', skill: '神算', force: 60, command: 0, charm: 60, wits: 98, politics: 87 });
  fx2.u.generalId = generalId || null;
  fx2.st.clock.day = 6; MIL.settleSiege(fx2.st);
  return fx2.c.siege && fx2.c.siege.plague;
}
eq('无神算：rng 0.10 < 0.15 → 疫病爆发', runPlague(null), 6);
eq('有神算：0.15×(1-0.40)=0.09 ≤ 0.10 → 被压住', runPlague('g_ss') || null, null);

// reliefOutlook 与围城变数同源：断粮让守军消耗更快 → 前景更差（need 不低/提前告破）；守御让所需增兵更少
s = reset(); s.clock.day = 4;
s.generals.push({ id: 'g_cr', name: '曹仁', factionId: 'shu', skill: '守御', force: 88, command: 92, charm: 60, wits: 70, politics: 55 });
GS.passById('yangping').owner = 'shu';
setNbs('chengdu', 'shu');   // 粮道通：成都握有全部邻节点
s.armies.push({ id: 'sgq', owner: 'wei', fromId: 'changan', toId: 'chengdu', to: 'chengdu',
  troops: 26000, path: ['changan', 'yangping', 'hanzhong', 'chengdu'], progress: 1, phase: 'siege', eta: 9 });
var cdCity = city('chengdu'); cdCity.siege = { since: 4, wallLeft: 1, riot: false };
cdCity.troops = 20000;                                // 守军居中：粮道通时城能撑到援军抵达，变数才有方向性可验
var roPlain = MIL.reliefOutlook(s, 'chengdu', 'yangping', null);
ok('粮道通时有预判结论（城未提前告破）', !!roPlain && roPlain.need >= 1 && roPlain.blocked !== 'fallen',
  roPlain ? 'need ' + roPlain.need + (roPlain.blocked ? ' ' + roPlain.blocked : '') : 'null');
nbsOf('chengdu').forEach(function (n) {              // 成都邻境尽失 → 断粮；汉中留蜀：驰援走廊不被切断
  if (n !== 'hanzhong') { var node = nodeOf(n); if (node) node.owner = 'wei'; }
});
var roCut = MIL.reliefOutlook(s, 'chengdu', 'yangping', null);
ok('断粮推演仍有结论（env 逐路传入不崩）', !!roCut, roCut ? 'need ' + roCut.need + (roCut.blocked ? ' ' + roCut.blocked : '') : 'null');
ok('断粮使守城前景不优（援军抵达前即告破，或所需增兵不低于粮道通）',
  roCut.blocked === 'fallen' || roCut.need >= roPlain.need,
  (roCut.blocked ? roCut.blocked : 'need ' + roCut.need) + ' vs need ' + roPlain.need);
cdCity.commanderId = 'g_cr';
setNbs('chengdu', 'shu');   // 粮道复通 + 守御守将
var roDef = MIL.reliefOutlook(s, 'chengdu', 'yangping', null);
ok('守御（统御倍率+减损）使同样局面所需增兵更低', roDef.blocked !== 'fallen' && roDef.need < roPlain.need,
  (roDef.blocked ? roDef.blocked : 'need ' + roDef.need) + ' < need ' + roPlain.need);
cdCity.commanderId = null;

// ---------------------------------------------------------------- 18. 变数接线（源码文本）
section('18. 围城变数接线（源码文本）');
var protoSrc3 = src('js/prototype.js'), vmSrc3 = src('js/view-map.js'), biSrc3 = src('tools/build-index.js');
var ceSrc3 = src('js/config-editor.js'), scoutSrc3 = src('js/systems/scout.js');
ok('settleSiege 掷疫病与夜袭（rng 注入）', /tgt\.siege\.plague = day/.test(src('js/systems/military.js')) &&
  /kind: 'night'/.test(src('js/systems/military.js')));
ok('siegeDailyCost 吃 env（断粮/特技并入系数）', /function siegeDailyCost\(u, tgt, day, rivals, env\)/.test(src('js/systems/military.js')));
ok('reliefOutlook 逐路生成 env 并同步斜率口径', /siegeDailyCost\(v, probe, d, 0, siegeEnv\(st, tgt, v\.generalId\)\)/.test(src('js/systems/military.js')));
ok('view-map 收录 night 战果（KIND_RANK + 战果条）', /KIND_RANK = \{[^}]*night/.test(vmSrc3) && /'night'\s*\?\s*'夜袭'/.test(vmSrc3));
ok('信息卡被围标签挂断粮/疫', /断粮/.test(protoSrc3) && /· 疫/.test(protoSrc3));
ok('侦察快照带 cut/plague 标记', /cut: !!c\.siege\.cut/.test(scoutSrc3) && /plague: !!node\.siege\.plague/.test(scoutSrc3));
ok('config-editor 为全部新叶补中文名（对照表导出防报错）',
  ['SIEGE.supply.defDailyLossAdd', 'SIEGE.plague.chance', 'SIEGE.night.minGuard',
   'SIEGE.commander.foresightSkill'].every(function (k) { return ceSrc3.indexOf("D('" + k + "'") >= 0; }));
ok('帮助层新增「围城变数」一条且全部由配置派生',
  biSrc3.indexOf('围城变数') >= 0 && biSrc3.indexOf('SP.supply.defDailyLossAdd') >= 0 &&
  biSrc3.indexOf('SP.commander.eventChanceRelief') >= 0);

console.log('\n----------------------------------------');
console.log('Wave 5.2 围城校验：' + pass + ' PASS / ' + fail + ' FAIL');
console.log('----------------------------------------');
process.exit(fail ? 1 : 0);
