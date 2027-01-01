/**
 * 出兵模块全验证（Node 纯逻辑，无 DOM）
 * 用法：node tools/verify-military.js  （在 sanguo/ 目录下执行）
 * 覆盖：数据/路网 → routeTo 寻路与关隘门控 → routeBlockers 灰显推演 → march 校验
 *      → settleMarch 全分支 → Command 统一入口 → 多段行军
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
eq('城池 19 座（18 属三家 + 中立襄平）', GD.CITY_DEFS.length, 19);
eq('关隘 4 座（阳平关/濡须口/西陵=国境咽喉，虎牢关=中原要冲）', GD.PASS_DEFS.length, 4);
GD.PASS_DEFS.forEach(function (p) {
  ok('关隘 ' + p.name + ' 有 link 连通城池', Array.isArray(p.link) && p.link.length >= 2, JSON.stringify(p.link));
  p.link.forEach(function (id) { ok('  link ' + id + ' 指向真实城池', !!GD.cityById(id)); });
});
var initPasses = GS.getState().passes;
eq('初始 passes 4 条', initPasses.length, 4);
ok('初始关隘均中立且驻军 6000', initPasses.every(function (p) { return p.owner === null && p.troops === 6000; }));
// 按史实分布：魏 9 城（北方中原）/ 蜀 4 城（益州）/ 吴 5 城（荆扬江东）
var byOwner = {};
GD.CITY_DEFS.forEach(function (c) { byOwner[c.owner] = (byOwner[c.owner] || 0) + 1; });
eq('势力城数 魏9/蜀4/吴5', byOwner.wei + '/' + byOwner.shu + '/' + byOwner.wu, '9/4/5');
eq('中立城 1 座（襄平开局无主）', byOwner.null || 0, 1);
ok('中立襄平沿济南陆路可达（双向邻接 + 驻军/资源齐备）',
  GD.cityById('liaodong').neighbors.join(',') === 'jinan' &&
  GD.cityById('jinan').neighbors.indexOf('liaodong') >= 0 &&
  GD.cityById('liaodong').troops > 0 && GD.cityById('liaodong').food > 0,
  JSON.stringify(GD.cityById('liaodong').neighbors));
ok('中立襄平进入魏的可出兵目标集（attackOptions 不排除无主节点）',
  MIL.attackOptions(GS.getState(), 'wei').some(function (o) { return o.toId === 'liaodong'; }));
ok('蜀全境在秦岭·三峡以西（汉中/成都/江州/永安）', ['hanzhong', 'chengdu', 'jiangzhou', 'yongan'].every(function (id) {
  return GD.cityById(id).owner === 'shu';
}));
ok('吴据长江中下游以南（江陵/江夏/柴桑/建业/会稽）', ['jiangling', 'jiangxia', 'chaisang', 'jianye', 'kuaiji'].every(function (id) {
  return GD.cityById(id).owner === 'wu';
}));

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
// 秦岭封蜀道：阳平关中立时 长安→汉中 完全不通（魏蜀之间再无第二条陆路）
var p2 = MIL.routeTo(s, 'changan', 'hanzhong', 'wei');
ok('长安→汉中 被未占阳平关阻断', p2 === null, JSON.stringify(p2));
// 己方城→中立关隘：洛阳→虎牢关（相邻，1 跳）
var p3 = MIL.routeTo(s, 'luoyang', 'hulao', 'wei');
ok('洛阳→虎牢关（中立关）可达 1 跳', p3 && p3.length === 2, JSON.stringify(p3));
// 未占关隘作为「攻打目标」仍可达（只有当驿站才要求己方归属）
var p4 = MIL.routeTo(s, 'changan', 'yangping', 'wei');
ok('长安→阳平关（中立关）可达 1 跳', p4 && p4.length === 2, JSON.stringify(p4));
// 己方关隘作出发节点：占阳平关后，阳平关→汉中
setPass('yangping', 'wei', 5000);
var p5 = MIL.routeTo(s, 'yangping', 'hanzhong', 'wei');
ok('己方阳平关→汉中 可达（关隘作出发节点）', !!p5 && p5.length === 2, JSON.stringify(p5));
// 逐座门控：占下阳平关也不等于全图通行，汉中未降则蜀道仍断
var p6 = MIL.routeTo(s, 'yangping', 'chengdu', 'wei');
ok('阳平关已占但汉中未下：阳平关→成都 仍不可达', p6 === null, JSON.stringify(p6));
// 目标为敌占关隘：可打
setPass('yangping', 'shu', 6000);
var p7 = MIL.routeTo(s, 'changan', 'yangping', 'wei');
ok('长安→阳平关（敌占关）可达 1 跳', p7 && p7.length === 2, JSON.stringify(p7));
// 阳平关归魏 + 汉中易主 → 关中—蜀道走廊贯通
setPass('yangping', 'wei', 6000); city(s, 'hanzhong').owner = 'wei';
var p6b = MIL.routeTo(s, 'changan', 'chengdu', 'wei');
eq('贯通后走廊 长安→成都 路径', p6b.join('>'), 'changan>yangping>hanzhong>chengdu');
eq('长安→成都 逐段道路格数', MIL.routeLegs(p6b).join(','), '1,1,3');
eq('长安→成都 5 日', MIL.routeDays(p6b), 5);
// 不可达：远端点全部非己方且无己方走廊 —— 空图场景
var s2 = reset();
// 只留洛阳为 wei，其余改为其他势力 → 洛阳→襄阳不可达
s2.cities.forEach(function (c) { c.owner = (c.id === 'luoyang' ? 'wei' : 'shu'); });
s2.passes.forEach(function (p) { p.owner = 'shu'; });
var p8 = MIL.routeTo(s2, 'luoyang', 'xiangyang', 'wei');
ok('无己方走廊时 洛阳→襄阳 不可达', p8 === null, JSON.stringify(p8));
// 咽喉回归：仅洛阳+陈留为魏、两城之间只有虎牢关 → 不占关就打不通（原直连边已拆）
var s3 = reset();
s3.cities.forEach(function (c) { c.owner = (c.id === 'luoyang' || c.id === 'chenliu') ? 'wei' : 'shu'; });
var p9 = MIL.routeTo(s3, 'luoyang', 'chenliu', 'wei');
ok('虎牢关中立时 洛阳→陈留 不通（无绕行直连）', p9 === null, JSON.stringify(p9));
setPass('hulao', 'wei', 5000);
var p9b = MIL.routeTo(s3, 'luoyang', 'chenliu', 'wei');
ok('占领虎牢关后 洛阳→陈留 走廊贯通', p9b && p9b.length === 3, JSON.stringify(p9b));
eq('贯通后行程 = 经关 3 日', MIL.routeDays(p9b), 3);

// 加权寻路（代价 = 道路格数，与 ETA 同源）：中原菱形 洛阳↔陈留 有「经虎牢关」与「绕许昌」两条同跳数走廊
var s4 = reset();
var pv0 = MIL.routeTo(s4, 'luoyang', 'chenliu', 'wei');
eq('虎牢关中立时 洛阳→陈留 绕许昌（同跳数）', pv0.join('>'), 'luoyang>xuchang>chenliu');
eq('绕行许昌 4 日', MIL.routeDays(pv0), 4);
eq('绕行逐段道路格数', MIL.routeLegs(pv0).join(','), '2,2');
setPass('hulao', 'wei', 6000);
var pv1 = MIL.routeTo(s4, 'luoyang', 'chenliu', 'wei');
eq('占虎牢关后同跳数改走道路更短的关道', pv1.join('>'), 'luoyang>hulao>chenliu');
eq('经虎牢关逐段 1,2 共 3 日', MIL.routeLegs(pv1).join(',') + '/' + MIL.routeDays(pv1), '1,2/3');
eq('1 格近邻按道路格数计', MIL.routeDays(MIL.routeTo(s4, 'luoyang', 'hulao', 'wei')), 1);
// 出兵 ETA 与面板天数同源（面板读 routeDays，march 也读 routeDays）
var s5 = reset();
var rM = CMD.issue('attack', { cityId: 'yongan', toId: 'xiling', troops: 5000 }, 'shu');
ok('蜀 永安出兵西陵成功', rM.ok === true, rM.msg);
eq('ETA = 出发日 + routeDays(path)', s5.armies[0].eta, s5.clock.day + MIL.routeDays(s5.armies[0].path));

// routeBlockers：出兵面板「灰显 + 原因」与 march 拒绝语的数据源（只读推演，不改归属）
var s6 = reset();
eq('现在就能到 → blockers 空', MIL.routeBlockers(s6, 'yongan', 'xiling', 'shu').join(','), '');
eq('长安→汉中：打通阳平关即可贯通蜀道', MIL.routeBlockers(s6, 'changan', 'hanzhong', 'wei').join('>'), 'yangping');
eq('洛阳→建业：东线咽喉是濡须口', MIL.routeBlockers(s6, 'luoyang', 'jianye', 'wei').join('>'), 'ruxu');
eq('推演过程中阳平关归属不变（只读）', GS.passById('yangping').owner, null);
var passSnap = JSON.stringify(GS.getState().passes);
eq('本就不相连（蜀不邻虎牢关）→ null', MIL.routeBlockers(s6, 'chengdu', 'hulao', 'shu'), null);
eq('推演后状态原样', JSON.stringify(GS.getState().passes), passSnap);

// ---------------------------------------------------------------- 4. march 校验
section('4. march 出兵校验（Command.issue 统一入口）');
reset(); s = GS.getState();
var wei = GS.factionById('wei'), luoyang0 = city(s, 'luoyang');
var d0 = wei.decreePoints, t0 = luoyang0.troops;
// 非己方出发
var r1 = CMD.issue('attack', { cityId: 'jiangling', toId: 'xiangyang', troops: 5000 }, 'wei');
ok('拒绝从敌城出兵', r1.ok === false, r1.msg);
// 目标不存在
var r2 = CMD.issue('attack', { cityId: 'luoyang', toId: 'no_such_city', troops: 5000 }, 'wei');
ok('拒绝目标不存在', r2.ok === false, r2.msg);
// 同节点
var r3 = CMD.issue('attack', { cityId: 'luoyang', toId: 'luoyang', troops: 5000 }, 'wei');
ok('拒绝目标与出发地相同', r3.ok === false, r3.msg);
// 兵力不足
var r4 = CMD.issue('attack', { cityId: 'luoyang', toId: 'hulao', troops: 999999 }, 'wei');
ok('拒绝兵力不足', r4.ok === false, r4.msg);
// 低于下限
var r5 = CMD.issue('attack', { cityId: 'luoyang', toId: 'hulao', troops: 500 }, 'wei');
ok('拒绝低于 1000 下限', r5.ok === false, r5.msg);
// 政令点不足（失败不扣点）
wei.decreePoints = 0;
var r6 = CMD.issue('attack', { cityId: 'luoyang', toId: 'hulao', troops: 5000 }, 'wei');
ok('拒绝政令点不足', r6.ok === false, r6.msg);
eq('失败不扣兵', city(s, 'luoyang').troops, t0);
// 走廊被未占关隘阻断 → 拒绝并点名要占哪一关（政令点已恢复，确保拒绝原因来自路网而非点数）
wei.decreePoints = d0;
var r6b = CMD.issue('attack', { cityId: 'changan', toId: 'hanzhong', troops: 5000 }, 'wei');
ok('拒绝被关隘阻断的路线', r6b.ok === false, r6b.msg);
ok('提示须先占领 阳平关（魏蜀之间只此一条蜀道）', r6b.msg.indexOf('阳平关') >= 0, r6b.msg);
// 成功出兵：政令点扣 1、扣兵、army 入列
var r7 = CMD.issue('attack', { cityId: 'luoyang', toId: 'hulao', troops: 5000 }, 'wei');
ok('合法出兵成功', r7.ok === true, r7.msg);
eq('政令点 10→9', wei.decreePoints, d0 - 1);
eq('洛阳扣兵 5000', city(s, 'luoyang').troops, t0 - 5000);
eq('army 入列 1 支', s.armies.length, 1);
eq('army from/to', s.armies[0].fromId + '>' + s.armies[0].toId, 'luoyang>hulao');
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
// 5a 攻城失败：守军 75%、残部 50% 退回（荆州战线 襄阳↔江陵 是三方唯一无关隘陆上接壤）
reset(); s = GS.getState(); s.clock.day = 4;
var sourceB = city(s, 'xiangyang').troops, targetB = city(s, 'jiangling').troops; // jiangling wu 34000 有城墙
var a1 = marchArmy(s, 'xiangyang', 'jiangling', 20000, 4);   // 战力 9000 < 34000×0.5+8000=25000
MIL.settleMarch(s);
eq('攻城败：目标守军×0.75', city(s, 'jiangling').troops, Math.round(targetB * 0.75));
eq('攻城败：残部 50% 退回出发城', city(s, 'xiangyang').troops, sourceB + Math.round(20000 * 0.5));
eq('攻城败：army 出列', s.armies.length, 0);
ok('攻城败：战报含受挫', s.log.some(function (l) { return l.indexOf('受挫') >= 0; }));
// 5b 攻城成功：目标易主、留驻 40%战力、幸存 60%退回
reset(); s = GS.getState(); s.clock.day = 4;
sourceB = city(s, 'xiangyang').troops;
var a2 = marchArmy(s, 'xiangyang', 'jiangling', 90000, 4);  // 90k×0.45=40500 > 25000
MIL.settleMarch(s);
eq('攻城胜：目标易主 wei', owner(s, 'jiangling'), 'wei');
eq('攻城胜：留驻 = 战力×40%', city(s, 'jiangling').troops, Math.round(90000 * 0.45 * 0.4));
eq('攻城胜：幸存 60% 退回', city(s, 'xiangyang').troops, sourceB + Math.round(90000 * 0.6));
ok('攻城胜：战报含攻下', s.log.some(function (l) { return l.indexOf('攻下') >= 0; }));
// 5c 城墙加成：江陵有墙 +8000、江夏无墙，同样 45000 兵一不克一速克
//     （Wave 5.2 口径：含墙 R=0.81 落在围城带，当日不陷落、归属不变；无墙 R=1.27 ≥ swiftRatio 当日得手）
reset(); s = GS.getState(); s.clock.day = 4;
var a3 = marchArmy(s, 'xiangyang', 'jiangling', 45000, 4); // 战力 20250 < 25000（含墙）
MIL.settleMarch(s);
eq('城墙加成生效：45000 兵攻有墙江陵失败', owner(s, 'jiangling'), 'wu');
reset(); s = GS.getState(); s.clock.day = 4;
marchArmy(s, 'xiangyang', 'jiangxia', 45000, 4);           // 江夏无墙 def=32000×0.5=16000 < 20250
MIL.settleMarch(s);
eq('同兵力攻无墙江夏得手', owner(s, 'jiangxia'), 'wei');
// 5d 中途易主 → 进驻（结算前目标已我方）
reset(); s = GS.getState(); s.clock.day = 4;
city(s, 'jiangling').owner = 'wei'; var targetB2 = city(s, 'jiangling').troops;
var a4 = marchArmy(s, 'xiangyang', 'jiangling', 10000, 4);
MIL.settleMarch(s);
eq('中途易主：改为进驻加兵', city(s, 'jiangling').troops, targetB2 + 10000);
// 5e 攻关隘失败：驻军 75%、残部 50%
reset(); s = GS.getState(); s.clock.day = 4;
setPass('hulao', null, 6000); // def=6000×0.5+8000=11000
var passSrcB = city(s, 'luoyang').troops;
var a5 = marchArmy(s, 'luoyang', 'hulao', 20000, 4); // 9000 < 11000 败
MIL.settleMarch(s);
eq('攻关败：关隘中立不变', GS.passById('hulao').owner, null);
eq('攻关败：驻军×0.75', GS.passById('hulao').troops, 4500);
eq('攻关败：残部 50% 退回', city(s, 'luoyang').troops, passSrcB + 10000);
ok('攻关败：战报含天险受挫', s.log.some(function (l) { return l.indexOf('天险') >= 0; }));
// 5f 攻关隘成功：占领、留驻 40%战力、emit pass:changed
reset(); s = GS.getState(); s.clock.day = 4;
setPass('hulao', null, 6000);
var passEvent = null;
GS.on('pass:changed', function (e) { passEvent = e; });
var passSrcB = city(s, 'luoyang').troops;
var a6 = marchArmy(s, 'luoyang', 'hulao', 40000, 4); // 18000 > 11000 胜
MIL.settleMarch(s);
eq('攻关胜：关隘归属 wei', GS.passById('hulao').owner, 'wei');
eq('攻关胜：留驻 = 战力×40%', GS.passById('hulao').troops, Math.round(40000 * 0.45 * 0.4));
eq('攻关胜：幸存 60% 退回', city(s, 'luoyang').troops, passSrcB + Math.round(40000 * 0.6));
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
setPass('yangping', 'wei', 20000);
var a8 = marchArmy(s, 'yangping', 'hanzhong', 10000, 4); // 攻蜀占汉中 4500<26000 败
MIL.settleMarch(s);
eq('关隘出击败：残部退回关隘', GS.passById('yangping').troops, 25000);
// 5h2 完整链路（march 扣兵 → settleMarch 退回）净效果：20000-10000+5000=15000
reset(); s = GS.getState(); s.clock.day = 1;
setPass('yangping', 'wei', 20000);
var rH = CMD.issue('attack', { cityId: 'yangping', toId: 'hanzhong', troops: 10000 }, 'wei');
ok('关隘→相邻敌城 出兵成功', rH.ok === true, rH.msg);
s.clock.day = 7; MIL.settleMarch(s);   // 阳平关→汉中 1 日，eta=2，第 7 日早已抵达
eq('关隘出击败完整链路净兵力', GS.passById('yangping').troops, 15000);
// 5i 敌占关隘被己方攻下（原属势力写入战报）
reset(); s = GS.getState(); s.clock.day = 4;
setPass('yangping', 'shu', 6000);
var a9 = marchArmy(s, 'changan', 'yangping', 40000, 4);
MIL.settleMarch(s);
eq('敌占关隘被攻下：归属 wei', GS.passById('yangping').owner, 'wei');
ok('战报含原属势力', s.log.some(function (l) { return l.indexOf('原属 蜀') >= 0; }), s.log[s.log.length - 1]);

// ---------------------------------------------------------------- 6. 多段行军
section('6. 多段行军：进度插值与抵达');
reset(); s = GS.getState();
// 长安→成都 经阳平关·汉中：逐段道路格数 1/1/3 → 全程 5 日（不再是 3 跳×固定 3 日）
// 该路径是「占阳平关并取下汉中才贯通」的关中—蜀道走廊，故行军进度按段加权而非按跳数均分
var path6 = ['changan', 'yangping', 'hanzhong', 'chengdu'];
var span6 = MIL.routeDays(path6);
eq('逐段天数 = 道路格数', MIL.routeLegs(path6).join(','), '1,1,3');
eq('全程 5 日', span6, 5);
var army = { id: 'multi', owner: 'wei', fromId: 'changan', toId: 'chengdu', to: 'chengdu',
  troops: 10000, path: path6, progress: 0, eta: 1 + span6 };
s.armies.push(army);
s.clock.day = 4; MIL.settleMarch(s);
ok('第4日 progress=(5-2)/5=0.60', Math.abs(army.progress - 3 / 5) < 0.01, 'progress=' + army.progress.toFixed(3));
eq('未到 eta 不出列', s.armies.length, 1);
s.clock.day = 5; MIL.settleMarch(s);
ok('第5日 progress=(5-1)/5=0.80', Math.abs(army.progress - 4 / 5) < 0.01, 'progress=' + army.progress.toFixed(3));
s.clock.day = 7; MIL.settleMarch(s);
eq('第7日抵达出列', s.armies.length, 0);

console.log('\n========================================');
console.log('结果：' + pass + ' PASS / ' + fail + ' FAIL');
console.log('========================================');
process.exit(fail ? 1 : 0);
