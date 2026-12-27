/**
 * 侦察指令回归（Node 纯逻辑 + 源码同源断言，无 DOM）
 * 用法：node tools/verify-scout.js  （在 sanguo 目录下执行）
 * 覆盖：SCOUT 配置 → 初始情报基线 → 情报三档（精确/粗略/陈旧）→ 军师智力与精确率
 *      → Command.issue('scout') 的代价、拒绝、快照与在途揭示 → 易主/势力隔离
 *      → 存档往返与旧档补默认 → 构建产物内联顺序
 */
'use strict';
var fs = require('fs'), path = require('path');
require('../js/game-config.js');
require('../js/pixel-art.js');
require('../js/game-data.js');
require('../js/game-state.js');
require('../js/storage.js');
require('../js/command.js');
require('../js/systems/economy.js');
require('../js/systems/military.js');
require('../js/systems/victory.js');
require('../js/systems/events.js');
require('../js/systems/milestones.js');
require('../js/systems/talent.js');
require('../js/systems/diplomacy.js');
require('../js/systems/scout.js');
require('../js/clock.js');

var CFG = global.GameConfig, GS = global.GameState, CMD = global.Command, SC = global.Scout, TL = global.Talent;
var D = CFG.SCOUT;
var pass = 0, fail = 0, cur = '';

function section(name) { cur = name; console.log('\n=== ' + name + ' ==='); }
function ok(desc, cond, extra) {
  if (cond) { pass++; console.log('  PASS  ' + desc + (extra ? '  [' + extra + ']' : '')); }
  else { fail++; console.log('  FAIL  ' + desc + (extra ? '  [' + extra + ']' : '')); }
}
function eq(desc, a, b) { ok(desc, a === b, '实际 ' + JSON.stringify(a) + ' / 期望 ' + JSON.stringify(b)); }
function readSrc(rel) { return fs.readFileSync(path.join(__dirname, '..', rel), 'utf8'); }
function fresh(id) {
  var s = GS.createInitialState(id || 'wei');
  SC.initialIntel(s);
  return s;
}
function city(s, id) { return s.cities.filter(function (c) { return c.id === id; })[0]; }
function faction(s, id) { return s.factions.filter(function (f) { return f.id === id; })[0]; }

// ---------------------------------------------------------------- 1. 配置层
section('1. SCOUT 配置与操作栏');
['goldCost', 'freshDays', 'roughPct', 'stalePct', 'baseExact', 'intBonus', 'exactMin', 'exactMax', 'exactInt'].forEach(function (k) {
  ok('SCOUT.' + k + ' 已配置', typeof D[k] === 'number' && D[k] > 0, String(D[k]));
});
eq('侦察政令点消耗已预留为 1', CFG.DECREE.costs.scout, 1);
var opScout = CFG.OPS.filter(function (o) { return o.type === 'scout'; })[0];
ok('OPS.scout 已开放', !!opScout && opScout.enable === true && !opScout.hint);
ok('9 个图标全部开放（无 WAVE_TEXT 文案）', CFG.OPS.every(function (o) { return o.enable === true; }) && Object.keys(CFG.WAVE_TEXT).length === 0);
ok('SCOUT 与 OPS 元数据已进调参台', /SCOUT:\s*\{/.test(readSrc('js/config-editor.js')) && /D\('SCOUT\.goldCost'/.test(readSrc('js/config-editor.js')));

// ---------------------------------------------------------------- 2. 初始情报基线
section('2. 初始情报基线');
var s = fresh('wei');
ok('每势力均生成情报表', ['wei', 'shu', 'wu'].every(function (id) { return s.intel[id] && typeof s.intel[id] === 'object'; }));
var weiIntel = s.intel.wei;
var ownCities = s.cities.filter(function (c) { return c.owner === 'wei'; }).map(function (c) { return c.id; });
ok('己方城不写入情报表', ownCities.every(function (id) { return !weiIntel[id]; }), ownCities.length + ' 座');
ok('全部非己方城与关隘均有当日精确快照', s.cities.concat(s.passes).filter(function (d) { return d.owner !== 'wei'; })
  .every(function (d) { return weiIntel[d.id] && weiIntel[d.id].quality === 'exact' && weiIntel[d.id].day === s.clock.day; }));
eq('初始情报不含己方实时城', Object.keys(weiIntel).length, s.cities.concat(s.passes).filter(function (d) { return d.owner !== 'wei'; }).length);
var snapTroops = weiIntel.chengdu.troops;
city(s, 'chengdu').troops += 99999;
eq('快照与实时状态隔离（深拷贝）', weiIntel.chengdu.troops, snapTroops);
var it0 = SC.intelOf(s, 'wei', 'chengdu');
eq('新鲜快照按精确档展示', it0.quality, 'exact');
eq('精确档区间半径为 0', it0.pct, 0);
eq('精确档 troops 取快照而非实时值', it0.troops, snapTroops);
var itOwn = SC.intelOf(s, 'wei', 'luoyang');
ok('己方节点实时精确', itOwn.live === true && itOwn.quality === 'exact' && itOwn.troops === city(s, 'luoyang').troops);
eq('己方节点情报年龄为 0', itOwn.age, 0);

// ---------------------------------------------------------------- 3. 三档时效派生
section('3. 情报时效与三档派生');
var s3 = fresh('wei');
SC.setRng(function () { return 0.99; });   // 强制粗略
var r3 = CMD.issue('scout', { targetId: 'chengdu' });
eq('掷点未命中得粗略回报', r3.quality, 'rough');
var itRough = SC.intelOf(s3, 'wei', 'chengdu');
eq('粗略档 quality', itRough.quality, 'rough');
eq('粗略档区间半径取 roughPct', itRough.pct, D.roughPct);
eq('粗略档低值', itRough.low, Math.max(0, Math.round(itRough.troops * (1 - D.roughPct))));
eq('粗略档高值', itRough.high, Math.round(itRough.troops * (1 + D.roughPct)));
ok('粗略档仍可见设防/在任明细', itRough.defend !== undefined && itRough.posts !== null);
s3.clock.day += D.freshDays;
var itFreshEdge = SC.intelOf(s3, 'wei', 'chengdu');
eq('恰好 freshDays 日仍新鲜', itFreshEdge.quality, 'rough');
s3.clock.day += 1;
var itStale = SC.intelOf(s3, 'wei', 'chengdu');
eq('超过 freshDays 日转陈旧', itStale.quality, 'stale');
eq('陈旧档区间半径取 stalePct', itStale.pct, D.stalePct);
eq('陈旧档 age 为实际天数', itStale.age, D.freshDays + 1);
ok('陈旧档隐藏 food/gold/defend/morale/posts/siege/incoming',
  itStale.food === null && itStale.gold === null && itStale.defend === null &&
  itStale.morale === null && itStale.posts === null && itStale.siege === null && itStale.incoming === null);
var staleCenter = itStale.troops;
city(s3, 'chengdu').troops += 50000;
eq('陈旧区间中心不随实时兵力泄露', SC.intelOf(s3, 'wei', 'chengdu').troops, staleCenter);
var s3b = fresh('wei'); s3b.intel = null;
var itNoSnap = SC.intelOf(s3b, 'wei', 'chengdu');
eq('无情报基线时按陈旧处理', itNoSnap.quality, 'stale');
eq('无快照时中心取静态初始兵力', itNoSnap.troops, CFG.CITY_DEFS.filter(function (c) { return c.id === 'chengdu'; })[0].troops);
ok('目标不存在返回 null', SC.intelOf(s3, 'wei', 'nope') === null);

// ---------------------------------------------------------------- 4. 军师智力与精确率
section('4. 军师智力与精确率');
var s4 = fresh('wei');
ok('无任命时军师情报为 null', SC.advisorIntel(s4, 'wei') === null);
var p0 = SC.exactChance(s4, 'wei');
eq('无智力时精确率取基础值夹取下限', p0, Math.max(D.exactMin, D.baseExact));
var gMax = s4.generals.slice().sort(function (a, b) { return b.intelligence - a.intelligence; })[0];
city(s4, 'luoyang').advisorId = gMax.id;
var ai4 = SC.advisorIntel(s4, 'wei');
eq('军师情报取最高智力', ai4.intelligence, gMax.intelligence);
eq('军师情报标注职位', ai4.post, CFG.TALENT.postLabels.advisor);
ok('智力达 exactInt 时精确率必为 1', gMax.intelligence >= D.exactInt ? SC.exactChance(s4, 'wei') === 1 : true, '智力 ' + gMax.intelligence);
var gMid = s4.generals.filter(function (g) { return g.intelligence > 40 && g.intelligence < D.exactInt; })[0];
city(s4, 'luoyang').advisorId = gMid.id;
var expected = Math.max(D.exactMin, Math.min(D.exactMax, D.baseExact + gMid.intelligence / 100 * D.intBonus));
eq('中等智力精确率按公式夹取', SC.exactChance(s4, 'wei'), expected);
city(s4, 'luoyang').advisorId = null;
city(s4, 'luoyang').commanderId = gMid.id;
eq('无军师时退回在任指挥智力', SC.advisorIntel(s4, 'wei').id, gMid.id);

// ---------------------------------------------------------------- 5. 侦察指令
section('5. Command.issue(\'scout\')');
var s5 = fresh('wei');
var pf = faction(s5, 'wei');
var gold0 = pf.gold, dec0 = pf.decreePoints;
var events = [];
GS.on('intel:changed', function (p) { events.push(p); });
SC.setRng(function () { return 0; });   // 强制精确
var r5 = CMD.issue('scout', { targetId: 'chengdu' });
ok('侦察成功', r5.ok === true, r5.msg);
eq('精确回报', r5.quality, 'exact');
eq('扣金 300', gold0 - pf.gold, D.goldCost);
eq('扣政令点 1', dec0 - pf.decreePoints, 1);
eq('发出 intel:changed 事件', events.length, 1);
eq('事件带势力与目标', events[0].factionId + '/' + events[0].targetId, 'wei/chengdu');
ok('战报含侦察回报', s5.log.some(function (l) { return l.indexOf('遣探马侦察 成都') >= 0; }));
var it5 = SC.intelOf(s5, 'wei', 'chengdu');
eq('刷新后为精确档', it5.quality, 'exact');
eq('情报截至当日', it5.day, s5.clock.day);
eq('精确档兵力为真实值', it5.troops, city(s5, 'chengdu').troops);
var dec1 = pf.decreePoints, gold1 = pf.gold;
var badA = CMD.issue('scout', { targetId: 'nope' });
ok('目标不存在被拒', badA.ok === false, badA.msg);
var badB = CMD.issue('scout', { targetId: 'luoyang' });
ok('己方目标被拒（实时可见）', badB.ok === false, badB.msg);
eq('拒绝不扣政令点', pf.decreePoints, dec1);
eq('拒绝不扣金', pf.gold, gold1);
pf.gold = D.goldCost - 1;
var badC = CMD.issue('scout', { targetId: 'chengdu' });
ok('金币不足被拒', badC.ok === false, badC.msg);
eq('金币不足不扣政令点', pf.decreePoints, dec1);
pf.gold = gold1;
pf.decreePoints = 0;
var badD = CMD.issue('scout', { targetId: 'chengdu' });
ok('政令点不足被拒', badD.ok === false, badD.msg);
eq('政令点不足不扣金', pf.gold, gold1);
pf.decreePoints = dec1;
// 陈旧 → 侦察刷新
s5.clock.day += D.freshDays + 1;
eq('先转陈旧', SC.intelOf(s5, 'wei', 'chengdu').quality, 'stale');
SC.setRng(function () { return 0.99; });
var r5b = CMD.issue('scout', { targetId: 'chengdu' });
ok('再次侦察成功', r5b.ok === true);
eq('粗略回报', r5b.quality, 'rough');
eq('刷新后回到新鲜粗略档', SC.intelOf(s5, 'wei', 'chengdu').quality, 'rough');
// 关隘亦可侦察
var r5p = CMD.issue('scout', { targetId: 'hulao' });
ok('关隘可侦察', r5p.ok === true, r5p.msg);
ok('目标清单仅含非己方节点', SC.targetsOf(s5, 'wei').every(function (t) { return !t.live; }));
eq('目标清单数量 = 非己方节点数', SC.targetsOf(s5, 'wei').length,
  CFG.CITY_DEFS.filter(function (c) { return c.owner !== 'wei'; }).length + CFG.PASS_DEFS.length);
SC.setRng(Math.random);

// ---------------------------------------------------------------- 6. 在途行军与势力隔离
section('6. 在途行军、易主与势力隔离');
var s6 = fresh('wei');
s6.armies.push({ id: 'x1', owner: 'wei', fromId: 'luoyang', to: 'chengdu', troops: 12000, phase: 'march', eta: s6.clock.day + 2 });
s6.armies.push({ id: 'x2', owner: 'shu', fromId: 'hanzhong', to: 'chengdu', troops: 8000, phase: 'siege', eta: s6.clock.day });
var inc = SC.incomingOf(s6, 'chengdu');
eq('在途只算 march 不算 siege', inc.length, 1);
eq('在途兵力', inc[0].troops, 12000);
eq('在途天数', inc[0].days, 2);
SC.setRng(function () { return 0; });
CMD.issue('scout', { targetId: 'chengdu' });
eq('快照记录在途来攻', SC.intelOf(s6, 'wei', 'chengdu').incoming.length, 1);
eq('情报仅写发起势力，不串给他人', s6.intel.wu.chengdu.incoming.length, 0);
eq('他方对成都情报按自身基线（当日精确）', SC.intelOf(s6, 'wu', 'chengdu').quality, 'exact');
// 城池易主：旧属方变实时，原侦查方按归属仍是非己方
var oldOwner = city(s6, 'chengdu').owner;
city(s6, 'chengdu').owner = 'wei';
ok('易主后新属方实时可见', SC.intelOf(s6, 'wei', 'chengdu').live === true);
ok('易主后旧属方仍按快照/陈旧处理', SC.intelOf(s6, oldOwner, 'chengdu').live === false);

// ---------------------------------------------------------------- 7. 存档与构建
section('7. 存档兼容与构建接线');
var s7 = fresh('wei');
var saved = JSON.parse(JSON.stringify(s7));
GS.createInitialState('shu');
var restored = GS.restoreState(saved);
ok('存档往返可用', !!restored && restored.intel !== null);
eq('状态版本仍为 v5', GS.STATE_VERSION, 5);
eq('读档后情报精确档保留', SC.intelOf(restored, 'wei', 'chengdu').quality, 'exact');
var legacy = JSON.parse(JSON.stringify(saved));
delete legacy.intel;
var back = GS.restoreState(legacy);
eq('旧档补 intel 默认 null', back.intel, null);
eq('旧档未初始化时按陈旧展示', SC.intelOf(back, 'wei', 'chengdu').quality, 'stale');
SC.initialIntel(back);
eq('旧档首次接管补当日基线', SC.intelOf(back, 'wei', 'chengdu').quality, 'exact');
var again = back.clock.day + D.freshDays + 10;
SC.initialIntel(back);
eq('再次调用不重复刷新情报', SC.intelOf(back, 'wei', 'chengdu').day < again, true);
var build = readSrc('index.html');
ok('产物内联 scout.js 且顺序在 command 后、view-ui 前',
  build.indexOf('global.Scout =') > build.indexOf('global.Command =') &&
  build.indexOf('global.Scout =') < build.indexOf('global.ViewUI ='));
var wire = readSrc('tools/build-index.js');
ok('build-index 登记 jsScout 并内联', /var jsScout\s*= read\('js\/systems\/scout\.js'\)/.test(wire) && wire.indexOf('+ jsScout +') > 0);
ok('prototype 开局与读档调用 initialIntel', (readSrc('js/prototype.js').match(/Scout\.initialIntel/g) || []).length >= 2);
var settleBody = readSrc('js/clock.js').split('function settleDay()')[1].split('function frame(')[0];
ok('情报过期不新增每日结算步骤（Wave 6 仅新增 techTick：结算链 12 步 / 10 钩）', (settleBody.match(/if \(hooks\./g) || []).length === 10 && /if \(hooks\.techTick\) hooks\.techTick\(s\)/.test(settleBody));

// ---------------------------------------------------------------- 8. 界面与帮助层同源
section('8. 界面、信息卡与帮助层接线');
var uiSrc = readSrc('js/view-ui.js'), protoSrc = readSrc('js/prototype.js'), cssSrc = readSrc('css/prototype.css');
ok('操作栏侦察为势力级入口', /op\.type === 'diplomacy' \|\| op\.type === 'scout'\) isPlayer = true/.test(uiSrc));
ok('侦察目标按当前选中节点收敛（敌城单列 / 己方城全表）',
  /var focus = sel && sel\.owner !== playerId\(\) \? SC\.intelOf\(s, f\.id, sel\.id\) : null;/.test(uiSrc) &&
  /var list = focus \? \[focus\] : SC\.targetsOf\(s, f\.id\);/.test(uiSrc));
ok('选中敌城时默认锁定该城并直接展开确认条', /if \(focus\) scoutTarget = focus\.id;/.test(uiSrc));
ok('锁定目标点击不切换，换城与回主菜单清侦察视图态',
  /scSel\.owner !== playerId\(\) && scSel\.id === sc\) return;/.test(uiSrc) &&
  /attackSrc = null; scoutTarget = null; genSel = ''/.test(uiSrc) &&
  /attackSrc = null; scoutTarget = null;\n    closeMenu\(\)/.test(uiSrc));
ok('侦察面板两步交互（选中后确认才发令）', /data-scout-confirm/.test(uiSrc) && /CMD\.issue\('scout'/.test(uiSrc));
ok('侦察面板与出兵目标行、预判条同走 Scout.intelOf', (uiSrc.match(/SC\.intelOf\(/g) || []).length >= 3);
ok('信息卡兵力/粮金/标签走 Scout.intelOf', /Scout\.intelOf\(GS_STATE, pid, dyn\.id\)/.test(protoSrc) && /st-intel q-/.test(protoSrc));
ok('信息卡订阅 intel:changed 刷新', /GS\.on\('intel:changed', renderCard\)/.test(protoSrc));
ok('情报标签样式全部使用 CSS 变量', /\.ic-tag\.st-intel \{ background: var\(--px-sky\)/.test(cssSrc) &&
  /\.ic-tag\.st-intel\.q-stale \{ background: var\(--px-slate\)/.test(cssSrc));
ok('调参台把侦察归入军事类', /\{ title: '军事', keys: \['MILITARY', 'SIEGE', 'SCOUT'\] \}/.test(readSrc('js/config-editor.js')));
ok('帮助栏侦察为已开放态', /<b>侦察<\/b> ✅/.test(build));
ok('科技已开放（Wave 6 步骤③，无待开放残留）',
  /<b>科技<\/b>/.test(build) && !/科技将在后续版本开放/.test(build));
ok('帮助层与产物同步敌城锁定口径', /点敌城只列该城/.test(build) && /点己方城列全部敌城/.test(build));
ok('产物含侦察面板与情报标签样式', build.indexOf('data-scout-confirm') > 0 && build.indexOf('st-intel q-') > 0);

SC.setRng(Math.random);
console.log('\n侦察系统回归：' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail === 0 ? 0 : 1);
