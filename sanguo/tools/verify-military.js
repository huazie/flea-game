/**
 * 出兵模块全验证（Node 纯逻辑，无 DOM）
 * 用法：node tools/verify-military.js  （在 sanguo/ 目录下执行）
 * 覆盖：数据/路网 → routeTo 寻路 → march 校验 → settleMarch 全分支 → Command 统一入口 → 多段行军
 */
'use strict';
require('../js/game-config.js');
require('../js/pixel-art.js');
require('../js/game-data.js');
require('../js/game-state.js');
require('../js/command.js');
require('../js/systems/economy.js');
require('../js/systems/military.js');

var GS = global.GameState, GD = global.GameData, CMD = global.Command, MIL = global.Military;
var pass = 0, fail = 0, cur = '';

function section(name) { cur = name; console.log('\n=== ' + name + ' ==='); }
function ok(desc, cond, extra) {
  if (cond) { pass++; console.log('  PASS  ' + desc + (extra ? '  [' + extra + ']' : '')); }
  else { fail++; console.log('  FAIL  ' + desc + (extra ? '  [' + extra + ']' : '')); }
}
function eq(desc, a, b) { ok(desc, a === b, '实际 ' + JSON.stringify(a) + ' / 期望 ' + JSON.stringify(b)); }
function reset() { GS.createInitialState(); return GS.getState(); }
function city(s, id) { return GS.cityById(id); }
function owner(s, id) {
  var c = GS.cityById(id); if (c) return c.owner;
  var p = GS.passById(id); return p ? p.owner : undefined;
}
function setPass(id, ownerId, troops) {
  var p = GS.passById(id); p.owner = ownerId; p.troops = troops;
}

// ---------------------------------------------------------------- 1. 数据/路网
section('1. 数据层：城池/关隘定义与初始状态');
reset();
eq('城池 16 座', GD.CITY_DEFS.length, 16);
eq('关隘 2 座（虎牢关/官渡）', GD.PASS_DEFS.length, 2);
GD.PASS_DEFS.forEach(function (p) {
  ok('关隘 ' + p.name + ' 有 link 连通城池', Array.isArray(p.link) && p.link.length >= 2, JSON.stringify(p.link));
  p.link.forEach(function (id) { ok('  link ' + id + ' 指向真实城池', !!GD.cityById(id)); });
});
var initPasses = GS.getState().passes;
eq('初始 passes 2 条', initPasses.length, 2);
ok('初始关隘均中立且驻军 6000', initPasses.every(function (p) { return p.owner === null && p.troops === 6000; }));

// 无向图规范化：每条城 neighbor 边双向可达（关隘未占，仅测城池网）
section('2. 路网无向规范化（曾修 4 条单向边）');
reset();
var s = GS.getState();
// 全部城池临时设为己方，检验任意相邻关系两向都能 routeTo
s.cities.forEach(function (c) { c.owner = 'wei'; });
var asym = [];
GD.CITY_DEFS.forEach(function (c) {
  (c.neighbors || []).forEach(function (n) {
    if (!GD.cityById(n)) return;
    if (!MIL.routeTo(s, c.id, n, 'wei') || !MIL.routeTo(s, n, c.id, 'wei')) asym.push(c.id + '↔' + n);
  });
});
ok('所有城池邻接边双向可达', asym.length === 0, asym.length ? asym.join(',') : '0 条单向');

// ---------------------------------------------------------------- 3. routeTo
section('3. routeTo 寻路（己方城/关隘出发，目标任意）');
reset(); s = GS.getState();
// 己方城→相邻己方城：洛阳→长安（1 跳）
var p1 = MIL.routeTo(s, 'luoyang', 'changan', 'wei');
ok('洛阳→长安 可达 1 跳', p1 && p1.length === 2, JSON.stringify(p1));
// 己方城→敌城（经己方走廊）：洛阳→许昌（shu）
var p2 = MIL.routeTo(s, 'luoyang', 'xuchang', 'wei');
ok('洛阳→许昌（敌城）可达', !!p2, JSON.stringify(p2));
// 己方城→中立关隘：洛阳→虎牢关（相邻，1 跳）
var p3 = MIL.routeTo(s, 'luoyang', 'hulao', 'wei');
ok('洛阳→虎牢关（中立关）可达 1 跳', p3 && p3.length === 2, JSON.stringify(p3));
// 被未占关隘阻断：上党→官渡 对 wei 不可达（官渡连许昌/邺城/陈留，均非 wei 的相邻走廊？先测邺城→官渡）
var p4 = MIL.routeTo(s, 'yecheng', 'guandu', 'wei');
ok('邺城→官渡（中立关）可达 1 跳', p4 && p4.length === 2, JSON.stringify(p4));
// 己方关隘作出发节点：占虎牢关后，虎牢关→陈留
setPass('hulao', 'wei', 5000);
var p5 = MIL.routeTo(s, 'hulao', 'chenliu', 'wei');
ok('己方虎牢关→陈留 可达（关隘作出发节点）', !!p5 && p5.length === 2, JSON.stringify(p5));
var p6 = MIL.routeTo(s, 'hulao', 'xuchang', 'wei');
ok('己方虎牢关→许昌（经陈留/濮阳）可达', !!p6, JSON.stringify(p6));
// 目标为敌占关隘
setPass('guandu', 'shu', 6000);
var p7 = MIL.routeTo(s, 'chenliu', 'guandu', 'wei');
ok('陈留→官渡（敌占关）可达 1 跳', p7 && p7.length === 2, JSON.stringify(p7));
// 不可达：远端点全部非己方且无己方走廊 —— 空图场景
var s2 = reset();
// 只留洛阳为 wei，其余改为其他势力 → 洛阳→襄阳不可达
s2.cities.forEach(function (c) { c.owner = (c.id === 'luoyang' ? 'wei' : 'shu'); });
s2.passes.forEach(function (p) { p.owner = 'shu'; });
var p8 = MIL.routeTo(s2, 'luoyang', 'xiangyang', 'wei');
ok('无己方走廊时 洛阳→襄阳 不可达', p8 === null, JSON.stringify(p8));
// 占关打通捷径：仅洛阳+陈留为 wei，虎牢关中立时两城经关隘本就相邻（城池直接相邻），改测"绕行"天数
var s3 = reset();
s3.cities.forEach(function (c) { c.owner = (c.id === 'luoyang' || c.id === 'chenliu') ? 'wei' : 'shu'; });
var p9 = MIL.routeTo(s3, 'luoyang', 'chenliu', 'wei');
ok('洛阳→陈留 城池直连 1 跳', p9 && p9.length === 2, JSON.stringify(p9));

// ---------------------------------------------------------------- 4. march 校验
section('4. march 出兵校验（Command.issue 统一入口）');
reset(); s = GS.getState();
var wei = GS.factionById('wei'), luoyang0 = city(s, 'luoyang');
var d0 = wei.decreePoints, t0 = luoyang0.troops;
// 非己方出发
var r1 = CMD.issue('attack', { cityId: 'xuchang', toId: 'runan', troops: 5000 }, 'wei');
ok('拒绝从敌城出兵', r1.ok === false, r1.msg);
// 目标不存在
var r2 = CMD.issue('attack', { cityId: 'luoyang', toId: 'no_such_city', troops: 5000 }, 'wei');
ok('拒绝目标不存在', r2.ok === false, r2.msg);
// 同节点
var r3 = CMD.issue('attack', { cityId: 'luoyang', toId: 'luoyang', troops: 5000 }, 'wei');
ok('拒绝目标与出发地相同', r3.ok === false, r3.msg);
// 兵力不足
var r4 = CMD.issue('attack', { cityId: 'luoyang', toId: 'chenliu', troops: 999999 }, 'wei');
ok('拒绝兵力不足', r4.ok === false, r4.msg);
// 低于下限
var r5 = CMD.issue('attack', { cityId: 'luoyang', toId: 'chenliu', troops: 500 }, 'wei');
ok('拒绝低于 1000 下限', r5.ok === false, r5.msg);
// 政令点不足（失败不扣点）
wei.decreePoints = 0;
var r6 = CMD.issue('attack', { cityId: 'luoyang', toId: 'chenliu', troops: 5000 }, 'wei');
ok('拒绝政令点不足', r6.ok === false, r6.msg);
eq('失败不扣兵', city(s, 'luoyang').troops, t0);
// 成功出兵：政令点扣 1、扣兵、army 入列
wei.decreePoints = d0;
var r7 = CMD.issue('attack', { cityId: 'luoyang', toId: 'chenliu', troops: 5000 }, 'wei');
ok('合法出兵成功', r7.ok === true, r7.msg);
eq('政令点 10→9', wei.decreePoints, d0 - 1);
eq('洛阳扣兵 5000', city(s, 'luoyang').troops, t0 - 5000);
eq('army 入列 1 支', s.armies.length, 1);
eq('army from/to', s.armies[0].fromId + '>' + s.armies[0].toId, 'luoyang>chenliu');
ok('战报写入日志', s.log.some(function (l) { return l.indexOf('出兵') >= 0 || l.indexOf('调兵') >= 0; }), s.log[s.log.length - 1]);
// 己方关隘作出发节点出兵
reset(); s = GS.getState(); setPass('hulao', 'wei', 6000);
var r8 = CMD.issue('attack', { cityId: 'hulao', toId: 'chenliu', troops: 2000 }, 'wei');
ok('己方关隘出兵成功', r8.ok === true, r8.msg);
eq('关隘扣兵 6000→4000', GS.passById('hulao').troops, 4000);
eq('关隘出击 army from=hulao', s.armies[0].fromId, 'hulao');
// 敌关作目标（反向出兵的 params 由 UI 拼，这里直接验证底层通道）
reset(); s = GS.getState();
var r9 = CMD.issue('attack', { cityId: 'luoyang', toId: 'hulao', troops: 30000 }, 'wei');
ok('攻关隘（中立）出兵成功', r9.ok === true, r9.msg);

// ---------------------------------------------------------------- 5. settleMarch
section('5. settleMarch 全分支');
function marchArmy(s, from, to, troops, eta) {
  var path = MIL.routeTo(s, from, to, 'wei') || [from, to];
  s.armies.push({ id: 'test', owner: 'wei', fromId: from, toId: to, to: to,
    troops: troops, path: path, progress: 0, eta: eta });
  return s.armies[s.armies.length - 1];
}
// 5a 攻城失败：守军 75%、残部 50% 退回
reset(); s = GS.getState(); s.clock.day = 4;
var luoyangB = city(s, 'luoyang').troops, runanB = city(s, 'runan').troops; // runan shu 31000 无墙
var a1 = marchArmy(s, 'luoyang', 'runan', 20000, 4);
MIL.settleMarch(s);
eq('攻城败：目标守军×0.75', city(s, 'runan').troops, Math.round(runanB * 0.75));
eq('攻城败：残部 50% 退回出发城', city(s, 'luoyang').troops, luoyangB + Math.round(20000 * 0.5));
eq('攻城败：army 出列', s.armies.length, 0);
ok('攻城败：战报含受挫', s.log.some(function (l) { return l.indexOf('受挫') >= 0; }));
// 5b 攻城成功：目标易主、留驻 40%战力、幸存 60%退回
reset(); s = GS.getState(); s.clock.day = 4;
luoyangB = city(s, 'luoyang').troops;
var a2 = marchArmy(s, 'luoyang', 'runan', 90000, 4);  // 90k×0.45=40500 > 31k×0.5=15500
MIL.settleMarch(s);
eq('攻城胜：目标易主 wei', owner(s, 'runan'), 'wei');
eq('攻城胜：留驻 = 战力×40%', city(s, 'runan').troops, Math.round(90000 * 0.45 * 0.4));
eq('攻城胜：幸存 60% 退回', city(s, 'luoyang').troops, luoyangB + Math.round(90000 * 0.6));
ok('攻城胜：战报含攻下', s.log.some(function (l) { return l.indexOf('攻下') >= 0; }));
// 5c 城墙加成：许昌有墙 +8000，验证 def 更高（同样兵力结果不同）
reset(); s = GS.getState(); s.clock.day = 4;
// 许昌 42000 有墙：def=21000+8000=29000；需用 >64445 兵才能胜（64500×0.45=29025）
var a3 = marchArmy(s, 'luoyang', 'xuchang', 60000, 4); // 27000 < 29000 → 败
MIL.settleMarch(s);
eq('城墙加成生效：60000 兵攻许昌失败', owner(s, 'xuchang'), 'shu');
// 5d 中途易主 → 进驻（结算前目标已我方）
reset(); s = GS.getState(); s.clock.day = 4;
city(s, 'runan').owner = 'wei'; var runanB2 = city(s, 'runan').troops;
var a4 = marchArmy(s, 'luoyang', 'runan', 10000, 4);
MIL.settleMarch(s);
eq('中途易主：改为进驻加兵', city(s, 'runan').troops, runanB2 + 10000);
// 5e 攻关隘失败：驻军 75%、残部 50%
reset(); s = GS.getState(); s.clock.day = 4;
setPass('hulao', null, 6000); // def=6000×0.5+8000=11000
luoyangB = city(s, 'luoyang').troops;
var a5 = marchArmy(s, 'luoyang', 'hulao', 20000, 4); // 9000 < 11000 败
MIL.settleMarch(s);
eq('攻关败：关隘中立不变', GS.passById('hulao').owner, null);
eq('攻关败：驻军×0.75', GS.passById('hulao').troops, 4500);
eq('攻关败：残部 50% 退回', city(s, 'luoyang').troops, luoyangB + 10000);
ok('攻关败：战报含天险受挫', s.log.some(function (l) { return l.indexOf('天险') >= 0; }));
// 5f 攻关隘成功：占领、留驻 40%战力、emit pass:changed
reset(); s = GS.getState(); s.clock.day = 4;
setPass('hulao', null, 6000);
var passEvent = null;
GS.on('pass:changed', function (e) { passEvent = e; });
luoyangB = city(s, 'luoyang').troops;
var a6 = marchArmy(s, 'luoyang', 'hulao', 40000, 4); // 18000 > 11000 胜
MIL.settleMarch(s);
eq('攻关胜：关隘归属 wei', GS.passById('hulao').owner, 'wei');
eq('攻关胜：留驻 = 战力×40%', GS.passById('hulao').troops, Math.round(40000 * 0.45 * 0.4));
eq('攻关胜：幸存 60% 退回', city(s, 'luoyang').troops, luoyangB + Math.round(40000 * 0.6));
ok('攻关胜：emit pass:changed', passEvent && passEvent.to === 'wei', JSON.stringify(passEvent));
ok('攻关胜：战报含攻占+走廊打通', s.log.some(function (l) { return l.indexOf('攻占') >= 0 && l.indexOf('走廊打通') >= 0; }));
// 5g 己方关隘进驻：驻军累加
reset(); s = GS.getState(); s.clock.day = 4;
setPass('hulao', 'wei', 5000);
var a7 = marchArmy(s, 'luoyang', 'hulao', 8000, 4);
MIL.settleMarch(s);
eq('己方关隘进驻：驻军累加', GS.passById('hulao').troops, 13000);
ok('己方关隘进驻：战报含进驻', s.log.some(function (l) { return l.indexOf('进驻') >= 0; }));
// 5h 从己方关隘出发失败：残部退回关隘（不是城）
// 注：marchArmy 只构造 army 不模拟 march 扣兵（与其他分支同口径），故基数是 20000+残部
reset(); s = GS.getState(); s.clock.day = 4;
setPass('hulao', 'wei', 20000);
var a8 = marchArmy(s, 'hulao', 'guandu', 10000, 4); // 攻中立官渡 9000<11000 败
MIL.settleMarch(s);
eq('关隘出击败：残部退回关隘', GS.passById('hulao').troops, 25000);
// 5h2 完整链路（march 扣兵 → settleMarch 退回）净效果：20000-10000+5000=15000
reset(); s = GS.getState(); s.clock.day = 1;
setPass('hulao', 'wei', 20000);
var rH = CMD.issue('attack', { cityId: 'hulao', toId: 'guandu', troops: 10000 }, 'wei');
ok('关隘→敌关 2 跳可达出兵', rH.ok === true, rH.msg);
s.clock.day = 7; MIL.settleMarch(s);   // 2 跳×3 日，eta=7
eq('关隘出击败完整链路净兵力', GS.passById('hulao').troops, 15000);
// 5i 敌占关隘被己方攻下（原属势力写入战报）
reset(); s = GS.getState(); s.clock.day = 4;
setPass('guandu', 'shu', 6000);
var a9 = marchArmy(s, 'chenliu', 'guandu', 40000, 4);
MIL.settleMarch(s);
eq('敌占关隘被攻下：归属 wei', GS.passById('guandu').owner, 'wei');
ok('战报含原属势力', s.log.some(function (l) { return l.indexOf('原属 蜀') >= 0; }), s.log[s.log.length - 1]);

// ---------------------------------------------------------------- 6. 多段行军
section('6. 多段行军：进度插值与抵达');
reset(); s = GS.getState();
// 洛阳→许昌 经陈留/濮阳（3 跳 = 9 日），构造手动 path
var army = { id: 'multi', owner: 'wei', fromId: 'luoyang', toId: 'xuchang', to: 'xuchang',
  troops: 10000, path: ['luoyang', 'chenliu', 'puyang', 'xuchang'], progress: 0, eta: 10 };
s.armies.push(army);
s.clock.day = 4; MIL.settleMarch(s);
ok('第4日 progress≈(9-6)/9=0.333', Math.abs(army.progress - 3 / 9) < 0.01, 'progress=' + army.progress.toFixed(3));
eq('未到 eta 不出列', s.armies.length, 1);
s.clock.day = 7; MIL.settleMarch(s);
ok('第7日 progress≈(9-3)/9=0.667', Math.abs(army.progress - 6 / 9) < 0.01, 'progress=' + army.progress.toFixed(3));
s.clock.day = 10; MIL.settleMarch(s);
eq('第10日抵达出列', s.armies.length, 0);

console.log('\n========================================');
console.log('结果：' + pass + ' PASS / ' + fail + ' FAIL');
console.log('========================================');
process.exit(fail ? 1 : 0);
