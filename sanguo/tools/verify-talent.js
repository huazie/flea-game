/**
 * Wave 3 人才系统全验证（Node 纯逻辑，无 DOM）
 * 用法：node tools/verify-talent.js  （在 sanguo/ 目录下执行）
 * 子批① 覆盖：武将池数据（44 位/五维区间/立绘三级/特技目录/在野地点）→ 状态实例化与读档补默认（stateVersion 5）
 *      → 金费分档与成功率公式 → 登用成功/失败/冷却/敌对拒绝/政令点与金币守恒 → 军师加成同源 → 任命三职（顶替/迁任/解任/非法路径）
 * 子批② 覆盖：太守魅力→征兵上限（未任命保持 Wave 2 基线）→ 破城实链路离任 → 指挥武力/统御→出兵战力与带兵上限
 *      → 守将统御→守军战力与驰援预判同源 → 太守政治→产出与开发 → 军师智力→旬事件贤策采纳
 *      → 呈现层与算式同源（视图零裸系数）→ 归属改写的 unpost 引用清理与麾下名册可见性（v1.27）
 *      → 归属分层第二刀（诸侯按城归属拦登用、夺城降附、登用页四组名额、势力名单源单点）（v1.28）→ 构建产物接线
 */
'use strict';
require('../js/game-config.js');
require('../js/pixel-art.js');
require('../js/game-data.js');
require('../js/game-state.js');
require('../js/command.js');
require('../js/systems/economy.js');
require('../js/systems/military.js');
require('../js/storage.js');
require('../js/systems/victory.js');
require('../js/systems/events.js');
require('../js/systems/milestones.js');
require('../js/systems/talent.js');
require('../js/clock.js');

var CFG = global.GameConfig, GS = global.GameState, CMD = global.Command, PA = global.PixelArt;
var ECO = global.Economy, TL = global.Talent, MST = global.Milestones, Save = global.GameSave;
var MIL = global.Military, EV = global.Events;
var P = TL.PARAMS, R = P.recruit;
var pass = 0, fail = 0, cur = '';

function section(name) { cur = name; console.log('\n=== ' + name + ' ==='); }
function ok(desc, cond, extra) {
  if (cond) { pass++; console.log('  PASS  ' + desc + (extra ? '  [' + extra + ']' : '')); }
  else { fail++; console.log('  FAIL  ' + desc + (extra ? '  [' + extra + ']' : '')); }
}
function eq(desc, a, b) { ok(desc, a === b, '实际 ' + JSON.stringify(a) + ' / 期望 ' + JSON.stringify(b)); }

function fresh(playerId) { return GS.createInitialState(playerId || 'wei'); }
function readSrc(rel) {
  return require('fs').readFileSync(require('path').join(__dirname, '..', rel), 'utf8');
}
function row(id) {
  var list = GS.getState().milestones || [];
  for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
  return null;
}
function lastLog() { var l = GS.getState().log; return l[l.length - 1] || ''; }
function hasLog(kw) { return GS.getState().log.some(function (t) { return t.indexOf(kw) >= 0; }); }
/** 固定随机序列：每次调用返回给定值，用尽后回落 0（永不命中） */
function seqRng(vals) {
  var i = 0;
  return function () { return i < vals.length ? vals[i++] : 0; };
}
/** 让某家势力富得足以付任何档金费 */
function rich(f) { f.gold = 500000; return f; }

// ============ 1. 武将池（配置层） ============
section('1. 武将池数据（CFG.GENERALS）');
var G = CFG.GENERALS;
ok('池规模 ≥ 40', G.length >= 40, G.length + ' 位');
var ids = {}, names = {};
var dup = [];
G.forEach(function (g) {
  if (ids[g.id] || names[g.name]) dup.push(g.id + '/' + g.name);
  ids[g.id] = 1; names[g.name] = 1;
});
eq('id 与 name 全唯一', dup.join(','), '');
var byF = { wei: 0, shu: 0, wu: 0, other: 0 }, badFac = [];
G.forEach(function (g) {
  if (byF[g.faction] == null) badFac.push(g.id); else byF[g.faction]++;
});
eq('faction 全部合法', badFac.join(','), '');
ok('魏蜀吴各约 12、在野约 8', byF.wei === 12 && byF.shu === 12 && byF.wu === 12 && byF.other === 8,
  JSON.stringify(byF));
var dims = ['force', 'command', 'intelligence', 'politics', 'charm'], outRange = [];
G.forEach(function (g) {
  dims.forEach(function (d) {
    var v = g[d];
    if (typeof v !== 'number' || v < P.stats.min || v > P.stats.max) outRange.push(g.id + '.' + d + '=' + v);
  });
});
eq('五维全部落在 ' + P.stats.min + '–' + P.stats.max, outRange.join(','), '');
var noSkill = G.filter(function (g) { return !P.skills[g.skill]; }).map(function (g) { return g.id + ':' + g.skill; });
eq('特技全部在 TALENT.skills 目录内', noSkill.join(','), '');
var badStat = Object.keys(P.skills).filter(function (k) { return dims.indexOf(P.skills[k].stat) < 0; });
eq('特技目录的主维合法', badStat.join(','), '');
var kindBad = G.filter(function (g) { return ['lord', 'war', 'civil'].indexOf(g.kind) < 0; });
eq('kind 限于 lord/war/civil 三色类', kindBad.length, 0);
var dedicated = G.filter(function (g) { return g.spriteKey !== 'general'; });
eq('专属立绘 = 已定版 12 位', dedicated.length, 12);
eq('专属立绘均在 PixelArt.SPRITES 内', dedicated.filter(function (g) { return !PA.SPRITES[g.spriteKey]; }).length, 0);
eq('通用立绘 general 存在', !!PA.SPRITES.general, true);
var infoBad = Object.keys(PA.GENERAL_INFO).filter(function (k) {
  var g = ids[k] && G.filter(function (x) { return x.id === k; })[0];
  return !g || g.name !== PA.GENERAL_INFO[k].name || g.faction !== PA.GENERAL_INFO[k].faction;
});
eq('12 位定版武将的 name/faction 与 pixel-art 图鉴一致', infoBad.join(','), '');
var compatBad = G.filter(function (g) { return g.compat != null && !['wei', 'shu', 'wu'].includes(g.compat); });
eq('compat 限于三家势力或 null', compatBad.length, 0);
var inServiceHome = G.filter(function (g) { return g.faction !== 'other' && g.home; });
eq('在任将不设 home（home 仅在野专用）', inServiceHome.length, 0);
var wild = G.filter(function (g) { return g.faction === 'other'; });
var badHome = wild.filter(function (g) { return g.home && !CFG.CITY_DEFS.some(function (c) { return c.id === g.home; }); });
eq('在野将 home 为空或合法城池', badHome.map(function (g) { return g.id + ':' + g.home; }).join(','), '');
// home 留空 = 其根据地（凉州·金城）不在图上，只作无固定滞留地的在野将；
// 公孙度自 v1.31 起据中立襄平，不再是无滞留地者
var NO_HOME = ['hansui'];
var homeNull = wild.filter(function (g) { return !g.home; }).map(function (g) { return g.id; });
eq('无滞留地的在野将仅限图上无其根据地者', homeNull.slice().sort().join(','), NO_HOME.slice().sort().join(','));
eq('在野将多数有滞留地（本城寻访优先的前提）', wild.length - homeNull.length, 7);
// 主公口径（§3.7 归属分层第一刀）：每家阵营的 kind='lord' 唯一那位由池派生成 TALENT.lords
var campLord = G.filter(function (g) { return g.kind === 'lord' && g.faction !== 'other'; });
eq('阵营 lord 恰为三家之主（孙策按猛将列，不与孙权并立）',
  campLord.map(function (g) { return g.id; }).sort().join(','), 'caocao,liubei,sunquan');
eq('三家 lords 派生齐备（无一位缺失即无双主/无主）',
  ['wei', 'shu', 'wu'].filter(function (id) { return !P.lords[id]; }).join(','), '');
eq('lords 值与阵营 lord 一致', [P.lords.wei, P.lords.shu, P.lords.wu].join('/'), 'caocao/liubei/sunquan');
eq('在野诸侯（lord 而无阵营）不算任何邦之主（含据中立襄平的公孙度）',
  wild.filter(function (g) { return g.kind === 'lord'; }).map(function (g) { return g.id; }).sort().join(','),
  'gongsundu,liuzhang,zhanglu');
var loyalBad = wild.filter(function (g) { return g.loyalty > R.freeLoyalty + 5; });
eq('在野将忠诚 ≤ 投靠意愿基线（' + (R.freeLoyalty + 5) + '）', loyalBad.map(function (g) { return g.id; }).join(','), '');
var serveLoyal = G.filter(function (g) { return g.faction !== 'other' && g.loyalty < 50; });
eq('在任将忠诚普遍高于在野（挖角更难的前提）', serveLoyal.length, 0);
eq('配置分区数含 TALENT/DIPLOMACY/SCOUT/TECH 共 25', Object.keys(CFG).length, 25);
ok('TALENT 分区完整（stats/posts/recruit/goldTiers/skills）',
  !!P.stats && P.posts.length === 3 && !!R && Array.isArray(P.goldTiers) && Object.keys(P.skills).length === 15);
eq('三职与标签齐备', P.posts.map(function (k) { return P.postLabels[k]; }).join('/'), '太守/军师/指挥');
eq('三职角标齐备且互不相同', P.posts.map(function (k) { return P.postBadges[k]; }).filter(Boolean).length, 3);
ok('角标与标签不同字（单字压角不与两字职务混读）',
  P.posts.every(function (k) { return P.postBadges[k] !== P.postLabels[k]; }));
eq('政令点：talent 与 appoint 各 1', CMD.costOf('talent') + '/' + CMD.costOf('appoint'), '1/1');

// ============ 2. 状态实例化 ============
section('2. GameState 实例化与存档版本');
var s = fresh('wei');
eq('状态武将数与池一致', s.generals.length, G.length);
eq('stateVersion 升为 5（Wave 3 武将新字段）', s.version, 5);
eq('CFG.STARTING.stateVersion 同步', CFG.STARTING.stateVersion, 5);
ok('初始无人任职', s.generals.every(function (g) { return g.post === null && g.cityId === null; }));
ok('初始无登用冷却', s.generals.every(function (g) { return g.cooldownUntil === 0; }));
eq('在野将 factionId 归 null', s.generals.filter(function (g) { return !g.factionId; }).length, 8);
eq('魏将初始 12 位', TL.factionGenerals('wei', s).length, 12);
eq('五维真实值进入状态（曹操魅力 96）', TL.generalById('caocao', s).charm, 96);
var jc = GS.cityById('jinyang');
ok('城池含 governorId/advisorId/commanderId 且初值 null',
  jc.governorId === null && jc.advisorId === null && jc.commanderId === null);
eq('特技主维派生（司马懿→intelligence）', TL.skillStat(TL.generalById('simayi', s)), 'intelligence');
// 旧档补默认
var raw = JSON.parse(JSON.stringify(s));
raw.generals = raw.generals.map(function (g) {
  delete g.kind; delete g.role; delete g.weapon; delete g.compat; delete g.home;
  delete g.post; delete g.cityId; delete g.cooldownUntil; return g;
});
raw.cities.forEach(function (c) { delete c.advisorId; delete c.commanderId; });
var back = GS.restoreState(raw);
ok('读档补齐武将新字段', back && back.generals.every(function (g) {
  return g.post === null && g.cityId === null && g.cooldownUntil === 0 && 'kind' in g;
}));
ok('读档补齐城池军师/指挥字段', back.cities.every(function (c) { return c.advisorId === null && c.commanderId === null; }));
fresh('wei');
var store = {};
Save.setBackend({
  setItem: function (k, v) { store[k] = v; },
  getItem: function (k) { return store[k] == null ? null : store[k]; },
  removeItem: function (k) { delete store[k]; }
});
eq('v5 存档写入成功', Save.save().ok, true);
eq('v5 读档往返成功', Save.load().ok, true);
var blob = JSON.parse(store[CFG.STORAGE.key]);
blob.version = 4;
store[CFG.STORAGE.key] = JSON.stringify(blob);
var old = Save.load();
eq('v4 旧档被拒绝（不冒充进度）', old.ok, false);
ok('拒绝文案提示重新开始', String(old.msg).indexOf('不兼容') >= 0, old.msg);
eq('readMeta 标记 v4 不兼容', Save.readMeta().compatible, false);

// ============ 3. 金费分档与成功率公式 ============
section('3. 登用公式（同源复算）');
var low = { force: 30, command: 30, intelligence: 30, politics: 30, charm: 30 };
eq('最低五维取最低档金费', TL.goldCost(low), P.goldTiers[0].gold);
eq('五维总和 448 取最高档', TL.goldCost({ force: 88, command: 90, intelligence: 88, politics: 90, charm: 92 }),
  P.goldTiers[P.goldTiers.length - 1].gold);
var tiersAsc = P.goldTiers.every(function (t, i) { return i === 0 || (t.sum > P.goldTiers[i - 1].sum && t.gold > P.goldTiers[i - 1].gold); });
ok('分档表 sum 与 gold 同步升序', tiersAsc);
fresh('wei');
var pf = GS.playerFaction(); rich(pf);
var lubu = TL.generalById('lubu');
var odds = TL.recruitChance(GS.getState(), pf, lubu, GS.cityById('changan'));
var mine = TL.recruitCharm(GS.getState(), pf);
eq('登用魅力取势力最高魅力武将（曹操 96）', mine, 96);
var recompute = R.base + (mine - lubu.charm) * R.charmDiff + 0
  + (P.skills['桀骜'].recruit || 0) - lubu.loyalty / 100 * R.loyaltyK + 0;   // 末项为军师加成（未任命 = 0）
eq('成功率算式与逐项拆解同源', Math.round(recompute * 100) / 100, odds.p);
ok('魅力差为正提高成功率', odds.parts.charm > 0);
eq('无相性时相性项为 0', odds.parts.compat, 0);
ok('在野低忠诚的忠诚惩罚小', odds.parts.loyalty > -0.2);
var simahui = TL.generalById('simahui');
var weiOdds = TL.recruitChance(GS.getState(), pf, simahui, GS.cityById('changan'));
fresh('shu');
var sf = GS.playerFaction(); rich(sf);
var shuOdds = TL.recruitChance(GS.getState(), sf, simahui, GS.cityById('chengdu'));
ok('同相性登用显著更易（蜀 +' + R.compat + '）', shuOdds.p > weiOdds.p + 0.1, '蜀 ' + shuOdds.p + ' / 魏 ' + weiOdds.p);
eq('蜀方魅力取刘备 98', TL.recruitCharm(GS.getState(), sf), 98);
// clamp 边界
var weak = { id: 'weak', name: '某将', factionId: 'shu', charm: 100, loyalty: 100, skill: '忠烈', compat: 'wu', force: 100, command: 100, intelligence: 100, politics: 100 };
var hard = TL.recruitChance(GS.getState(), GS.playerFaction(), weak, GS.cityById('chengdu'));
ok('极低概率被夹到 pMin', hard.p >= R.pMin, 'p=' + hard.p);
var easy = { id: 'easy', name: '某士', factionId: null, charm: 30, loyalty: 30, skill: '识鉴', compat: 'shu', force: 30, command: 30, intelligence: 30, politics: 30 };
var soft = TL.recruitChance(GS.getState(), GS.playerFaction(), easy, GS.cityById('chengdu'));
ok('极高概率被夹到 pMax', soft.p <= R.pMax, 'p=' + soft.p);
ok('在任名将成功率低于同名条件（挖角更难）', hard.p < soft.p);

// ============ 4. 登用指令链路 ============
section('4. 登用（Command talent）');
fresh('wei');
var f = GS.playerFaction(); f.gold = 20000; f.decreePoints = 5;
var yan = TL.generalById('zhangyan');
var before = { gold: f.gold, dp: f.decreePoints };
var ch = TL.recruitChance(GS.getState(), f, yan, GS.cityById('jinyang'));
var yanch = ch.p;
TL.setRng(seqRng([Math.min(yanch, 0.99) - 0.001]));       // 必然命中
var r1 = CMD.issue('talent', { generalId: 'zhangyan', cityId: 'jinyang' });
ok('成功登用', r1.ok === true && r1.gained === true, r1.msg);
eq('政令点扣 1', f.decreePoints, before.dp - 1);
eq('金费按五维总和分档（张燕 326 → 1800）', r1.cost, 1800);
eq('归属写入 GS.generals', yan.factionId, 'wei');
eq('来投忠诚 = joinLoyalty（同相性 +10）', yan.loyalty, R.joinLoyalty + 10);
eq('冷却清零', yan.cooldownUntil, 0);
ok('里程碑「招揽第一名将」解锁', row('first_general').done === true);
var mg = (CFG.MILESTONES.filter(function (m) { return m.id === 'first_general'; })[0].reward.gold || 0);
eq('金币按分档扣减（含里程碑奖励 + 金）', f.gold, before.gold - r1.cost + mg);
ok('战报入日志（应召来投）', hasLog('应召来投'));
eq('魏将增至 13', TL.factionGenerals('wei').length, 13);
eq('在野减至 7', TL.freeGenerals().length, 7);
var r2 = CMD.issue('talent', { generalId: 'zhangyan', cityId: 'jinyang' });
eq('重复登用己方将被拒', r2.ok, false);
eq('被拒不扣政令点', f.decreePoints, before.dp - 1);
eq('被拒不扣金币', f.gold, before.gold - r1.cost + mg);
// 失败路径
var hu = TL.generalById('hansui');
var dp3 = f.decreePoints, g3 = f.gold;
TL.setRng(seqRng([0.999]));                                // 必然落空
var r3 = CMD.issue('talent', { generalId: 'hansui', cityId: 'changan' });
eq('婉拒仍算指令成功（已付寻访之资）', r3.ok, true);
eq('婉拒 gained=false', r3.gained, false);
eq('失败扣金', f.gold, g3 - r3.cost);
eq('失败扣政令点', f.decreePoints, dp3 - 1);
eq('进入 ' + R.cooldownDays + ' 日冷却', hu.cooldownUntil, GS.getState().clock.day + R.cooldownDays);
ok('冷却中再试被拒', CMD.issue('talent', { generalId: 'hansui', cityId: 'changan' }).ok === false);
ok('婉拒文案带冷却到期日', String(r3.msg).indexOf('冷却至第 ' + hu.cooldownUntil + ' 日') >= 0 && hasLog('婉拒登用'), r3.msg);
GS.getState().clock.day = hu.cooldownUntil;
TL.setRng(seqRng([0.999]));
var r4 = CMD.issue('talent', { generalId: 'hansui', cityId: 'changan' });
eq('冷却到期可再试', r4.ok, true, r4.msg);
// 非法路径
fresh('shu');
var sf2 = GS.playerFaction(); rich(sf2);
var badCity = CMD.issue('talent', { generalId: 'lubu', cityId: 'changan' });
eq('非己方城池不可出使', badCity.ok, false);
eq('非法路径不扣点', sf2.decreePoints, CFG.STARTING.decreePoints);
var noGold = GS.playerFaction(); noGold.gold = 100;
eq('金币不足被拒', CMD.issue('talent', { generalId: 'lubu', cityId: 'chengdu' }).ok, false);
// 敌对关系（外交值由子批③写入，此处按口径预验证）
fresh('wei');
var f2 = GS.playerFaction(); rich(f2);
f2.relations.shu = R.hostileBelow - 10;
var hostile = CMD.issue('talent', { generalId: 'guanyu', cityId: 'luoyang' });
eq('与所属势力交恶不可挖角在任将', hostile.ok, false);
ok('拒绝文案说明交恶', String(hostile.msg).indexOf('交恶') >= 0, hostile.msg);
f2.relations.shu = 0;
var neutral = TL.canRecruit(GS.getState(), f2, TL.generalById('guanyu'), GS.cityById('luoyang'));
eq('中立关系允许挖角（低成功率）', neutral.ok, true);
// 主公不可登用：关系中立、金币充足也照拒（挖走一国之君不成立）
var lordCheck = TL.canRecruit(GS.getState(), f2, TL.generalById('liubei'), GS.cityById('luoyang'));
eq('别邦之主即使中立也不可售买', lordCheck.ok, false);
ok('拒绝文案点明邦主身份', String(lordCheck.msg).indexOf('蜀之主，不可登用') >= 0, lordCheck.msg);
var lordGold = f2.gold, lordDp = f2.decreePoints;
eq('登用主公指令被拒', CMD.issue('talent', { generalId: 'liubei', cityId: 'luoyang' }).ok, false);
eq('被拒不扣金', f2.gold, lordGold);
eq('被拒不扣政令点', f2.decreePoints, lordDp);
eq('lordOf 取本邦之主', TL.lordOf('wei').id + '/' + TL.lordOf('wu').id + '/' + TL.lordOf('shu').id, 'caocao/sunquan/liubei');
// 军师加成同源
fresh('wei');
var f3 = GS.playerFaction(); rich(f3);
var city = GS.cityById('xuchang');
var p0 = TL.recruitChance(GS.getState(), f3, TL.generalById('simahui'), city).p;
CMD.issue('appoint', { cityId: 'xuchang', post: 'advisor', generalId: 'xunyu' });
var p1 = TL.recruitChance(GS.getState(), f3, TL.generalById('simahui'), city).p;
ok('任命军师后登用率提高（同源生效）', p1 > p0, p0 + ' → ' + p1);
eq('军师加成按智力折算', TL.recruitChance(GS.getState(), f3, TL.generalById('simahui'), city).parts.advisor,
  Math.round(TL.generalById('xunyu').intelligence / 100 * R.advisorBonus * 1000) / 1000);
eq('魅力口径不受军师影响', TL.recruitCharm(GS.getState(), f3), 96);
var topics = [];
GS.on('general:changed', function (pl) { topics.push(pl.op); });
TL.setRng(seqRng([0.999]));
CMD.issue('talent', { generalId: 'lubu', cityId: 'xuchang' });
ok('登用事件发布 general:changed', topics.indexOf('refused') >= 0, topics.join(','));

// ============ 5. 任命三职 ============
section('5. 任命（Command appoint）');
fresh('wei');
var fa = GS.playerFaction();
var dpA = fa.decreePoints;
var c1 = GS.cityById('luoyang');
var a1 = CMD.issue('appoint', { cityId: 'luoyang', post: 'governor', generalId: 'xunyu' });
eq('任命太守成功', a1.ok, true);
eq('城池槽位写入', c1.governorId, 'xunyu');
eq('武将职位与驻地写入', TL.generalById('xunyu').post + '/' + TL.generalById('xunyu').cityId, 'governor/luoyang');
eq('任命扣 1 政令点', fa.decreePoints, dpA - 1);
var a2 = CMD.issue('appoint', { cityId: 'luoyang', post: 'governor', generalId: 'xunyu' });
eq('重复任命同一职被拒', a2.ok, false);
eq('被拒不回扣也不追加扣点', fa.decreePoints, dpA - 1);
var a3 = CMD.issue('appoint', { cityId: 'luoyang', post: 'governor', generalId: 'xuchu' });
eq('同职顶替成功', a3.ok, true);
eq('卸任者清空职位', TL.generalById('xunyu').post, null);
eq('新任职写入', c1.governorId, 'xuchu');
var a4 = CMD.issue('appoint', { cityId: 'chengdu', post: 'advisor', generalId: 'guanyu' });
eq('非本势力武将不可任命', a4.ok, false);
var a5 = CMD.issue('appoint', { cityId: 'luoyang', post: 'prefect', generalId: 'zhangliao' });
eq('职位名非法被拒', a5.ok, false);
var dpB = fa.decreePoints;
var a6 = CMD.issue('appoint', { cityId: 'changan', post: 'commander', generalId: 'zhangliao' });
eq('任命指挥成功', a6.ok, true);
var a7 = CMD.issue('appoint', { cityId: 'luoyang', post: 'advisor', generalId: 'zhangliao' });
eq('异职迁任成功（一将一职）', a7.ok, true);
eq('原指挥槽清空', GS.cityById('changan').commanderId, null);
eq('新职与驻地更新', TL.generalById('zhangliao').post + '/' + TL.generalById('zhangliao').cityId, 'advisor/luoyang');
var dpC = fa.decreePoints;
var a8 = CMD.issue('appoint', { cityId: 'luoyang', post: 'advisor', generalId: '' });
eq('解任成功', a8.ok, true);
eq('解任清空槽位与职位', GS.cityById('luoyang').advisorId + '/' + TL.generalById('zhangliao').post, 'null/null');
eq('解任同样耗 1 政令点', fa.decreePoints, dpC - 1);
var a9 = CMD.issue('appoint', { cityId: 'luoyang', post: 'advisor', generalId: null });
eq('空槽解任被拒', a9.ok, false);
// 关隘不设职
var a10 = CMD.issue('appoint', { cityId: 'hulao', post: 'governor', generalId: 'zhangliao' });
eq('关隘不可任命', a10.ok, false);
// 主公不出任三职（§3.7 归属分层第一刀）
var dpL = fa.decreePoints;
var a11 = CMD.issue('appoint', { cityId: 'luoyang', post: 'governor', generalId: 'caocao' });
eq('本邦之主不出任太守', a11.ok, false);
ok('拒绝文案点明邦主与职务', String(a11.msg).indexOf('魏之主，不出任太守') >= 0, a11.msg);
eq('主公任命被拒不扣政令点', fa.decreePoints, dpL);
eq('在野诸侯来投后不算邦主（可任三职）',
  (function () { var z = TL.generalById('liuzhang'); z.factionId = 'wei'; return TL.isLord(z) === false && CMD.issue('appoint', { cityId: 'changan', post: 'governor', generalId: 'liuzhang' }).ok; })(), true);

// 引用清理单点 unpost（v1.27 · §3.7 归属改写）：迁任与挖角都不得在旧城留残引用
fa.decreePoints += 12;
var a12 = CMD.issue('appoint', { cityId: 'luoyang', post: 'commander', generalId: 'xuchu' });
var a13 = CMD.issue('appoint', { cityId: 'changan', post: 'commander', generalId: 'xuchu' });
ok('同职跨城迁任成功', a12.ok === true && a13.ok === true, a12.msg + ' / ' + a13.msg);
eq('同职跨城不双挂（原城同职槽清空）', GS.cityById('luoyang').commanderId, null);
eq('新城槽位与武将驻地互校', GS.cityById('changan').commanderId + '/' + TL.generalById('xuchu').cityId, 'xuchu/changan');
eq('unpost 返回离任职位并摘城池引用',
  TL.unpost(TL.generalById('xuchu')) + '/' + GS.cityById('changan').commanderId, 'commander/null');
eq('unpost 后武将自身字段清空', TL.generalById('xuchu').post + '/' + TL.generalById('xuchu').cityId, 'null/null');
eq('unpost 幂等（无职者与无将均返回空）',
  String(TL.unpost(TL.generalById('xuchu'))) + '/' + String(TL.unpost(null)), 'null/null');
var cdu = GS.cityById('chengdu');
CMD.issue('appoint', { cityId: 'chengdu', post: 'commander', generalId: 'guanyu' }, 'shu');
eq('敌将原城引用先建立', cdu.commanderId + '/' + TL.generalById('guanyu').post, 'guanyu/commander');
var goldA = fa.gold, dpA2 = fa.decreePoints;
TL.setRng(seqRng([0]));
var po = CMD.issue('talent', { cityId: 'luoyang', generalId: 'guanyu' });
ok('挖角在任将来投', po.ok === true && po.gained === true, po.msg);
eq('挖角后原城槽位清空（不再挂敌城在任名单）', cdu.commanderId, null);
eq('挖角后武将职务与驻地清空', TL.generalById('guanyu').post + '/' + TL.generalById('guanyu').cityId, 'null/null');
eq('挖角结果带离任职位（供播报与界面引用）', po.unposted, 'commander');
ok('登用播报注明卸任原职与去处', /同时卸任 成都指挥/.test(po.msg) && /「麾下」页/.test(po.msg), po.msg);
eq('归属只此一家（魏有蜀无）',
  TL.factionGenerals('wei').filter(function (g) { return g.id === 'guanyu'; }).length + '/' +
  TL.factionGenerals('shu').filter(function (g) { return g.id === 'guanyu'; }).length, '1/0');
eq('挖角照常扣金扣点（守恒不破）',
  (fa.gold < goldA) + '/' + (fa.decreePoints === dpA2 - 1), 'true/true');
eq('全图城池槽位与武将任职互校无残留', (function () {
  var bad = [];
  GS.getState().cities.forEach(function (c) {
    TL.PARAMS.posts.forEach(function (p) {
      var id = c[p + 'Id'];
      if (!id) return;
      var g = TL.generalById(id);
      if (!g || g.post !== p || g.cityId !== c.id || g.factionId !== c.owner) bad.push(c.id + '.' + p + '=' + id);
    });
  });
  return bad.join(',');
})(), '');
TL.setRng(Math.random);

// ============ 6. 五维接入既有链路 ============
section('6. 太守魅力→征兵（未任命保持 Wave 2 基线）');
fresh('wei');
var fb = GS.playerFaction();
var cc = GS.cityById('xiapi');
var maxBase = Math.round((ECO.PARAMS.recruit.baseMax + ECO.buildingLevel(cc, '兵舍') * ECO.PARAMS.recruit.barracksBonus)
  * (1 + Math.floor(0 / 10) * ECO.PARAMS.recruit.charmBonusPer10));
fb.gold = 500000;
var rb = CMD.issue('recruit', { cityId: 'xiapi', amount: maxBase });
ok('未任命太守时可征到基线上限 ' + maxBase, rb.ok === true, rb.msg);
var rb2 = CMD.issue('recruit', { cityId: 'xiapi', amount: maxBase + 1 });
eq('基线之上即被拒（与 Wave 2 口径一致）', rb2.ok, false);
CMD.issue('appoint', { cityId: 'xiapi', post: 'governor', generalId: 'liubei' });   // 先试非本势力
var liu = TL.generalById('liubei');
eq('非本势力任命不改变征兵上限', cc.governorId, null);
liu.factionId = 'wei';                                        // 模拟登用刘备后
CMD.issue('appoint', { cityId: 'xiapi', post: 'governor', generalId: 'liubei' });
var maxPost = Math.round((ECO.PARAMS.recruit.baseMax + ECO.buildingLevel(cc, '兵舍') * ECO.PARAMS.recruit.barracksBonus)
  * (1 + Math.floor(98 / 10) * ECO.PARAMS.recruit.charmBonusPer10));
ok('任命高魅力太守后上限提升', maxPost > maxBase, maxBase + ' → ' + maxPost);
fb.gold = 500000;
var rp = CMD.issue('recruit', { cityId: 'xiapi', amount: maxPost });
eq('新上限可一次征满', rp.ok, true);
var rp2 = CMD.issue('recruit', { cityId: 'xiapi', amount: maxPost + 1 });
eq('超新上限即被拒', rp2.ok, false);
ok('拒绝文案给出提升路径', String(rp2.msg).indexOf('任命高魅力太守') >= 0, rp2.msg);

// ============ 7. 城池易主离任 ============
section('7. 城池易主 → 任命解除');
fresh('wei');
var fc = GS.playerFaction();
GS.cityById('xiangyang').owner = 'wei';
CMD.issue('appoint', { cityId: 'xiangyang', post: 'governor', generalId: 'xunyu' });
CMD.issue('appoint', { cityId: 'xiangyang', post: 'commander', generalId: 'zhangliao' });
eq('任命已写入', GS.cityById('xiangyang').governorId + '/' + GS.cityById('xiangyang').commanderId, 'xunyu/zhangliao');
var rel = TL.releaseCity(GS.cityById('xiangyang'));
eq('releaseCity 解除三职', GS.cityById('xiangyang').governorId + '/' + GS.cityById('xiangyang').commanderId + '/' + GS.cityById('xiangyang').advisorId, 'null/null/null');
eq('离任名单含太守与指挥', rel.join(','), '荀彧·太守,张辽·指挥');
eq('离任后职位清空', TL.generalById('xunyu').post + '/' + TL.generalById('xunyu').cityId, 'null/null');
eq('离任不改变归属（失任不叛降）', TL.generalById('xunyu').factionId, 'wei');
var src = require('fs').readFileSync(require('path').join(__dirname, '../js/systems/military.js'), 'utf8');
ok('军事系统在 captureCity 里调用 releaseCity', src.indexOf('TL.releaseCity(tgt') >= 0);
ok('captureCity 清姿态与围城后再接离任', /siege = null;[\s\S]{0,220}releaseCity/.test(src));
// 真实执行破城链路（文本断言挡不住 captureCity 里的引用错误，必须跑一遍）
fresh('wei');
var wu7 = GS.factionById('wu');
var jl7 = GS.cityById('jiangling');
var xy7 = GS.cityById('xiangyang');
TL.appoint(GS.getState(), { cityId: 'jiangling', post: 'commander', generalId: 'lusu' }, wu7);
eq('敌城任命已写入（破城前）', jl7.commanderId, 'lusu');
xy7.troops = 90000;
var march7 = MIL.march(GS.getState(), { cityId: 'xiangyang', toId: 'jiangling', troops: 85000 }, GS.playerFaction());
ok('襄阳 → 江陵 出兵成行', march7.ok === true, march7.msg);
GS.getState().clock.day = march7.army.eta;
MIL.settleMarch(GS.getState());
eq('强攻得手即易主', jl7.owner, 'wei');
eq('破城解除旧主任命（captureCity 实链路无异常）', jl7.commanderId, null);
eq('失任不叛降：鲁肃仍属吴', TL.generalById('lusu').factionId, 'wu');
ok('战报进日志', hasLog('版图变更'));

// ============ 8. 出兵战力与带兵上限 ============
section('8. 指挥武力/统御 → 出兵战力与带兵上限');
fresh('wei');
var f8 = GS.playerFaction(); f8.gold = 500000; f8.decreePoints = 30;
var E = P.effects, MP = CFG.MILITARY;
var jy8 = GS.cityById('jinyang'); jy8.troops = 34000;
var zl8 = TL.generalById('zhangliao');
eq('未任指挥时出兵倍率即 1（Wave 2 基线）', MIL.atkMultOf(null), 1);
eq('未任指挥时战力 = 兵 × 系数', MIL.atkOf({ troops: 20000 }), 20000 * MP.atkPct);
CMD.issue('appoint', { cityId: 'jinyang', post: 'commander', generalId: 'zhangliao' });
var expAtkMult = 1 + zl8.force / 100 * E.atkForce * (1 + E.skillBoost) + zl8.command / 100 * E.atkCommand;
eq('委任指挥后出兵倍率 = 武力项（含武勇加成）+ 统御项', MIL.atkMultOf('zhangliao').toFixed(6), expAtkMult.toFixed(6));
eq('战力算式 = 兵 × 系数 × 倍率', MIL.atkOf({ troops: 20000, generalId: 'zhangliao' }).toFixed(4),
  (20000 * MP.atkPct * expAtkMult).toFixed(4));
var expCap = E.marchCapBase + zl8.command * E.marchCapCommand;
eq('带兵上限 = 基数 + 统御×系数', TL.marchCap(GS.getState(), jy8), expCap);
eq('面板上限与出兵校验同一数', MIL.marchCapOf(GS.getState(), 'jinyang'), Math.min(jy8.troops, expCap));
var over8 = CMD.issue('attack', { cityId: 'jinyang', toId: 'yecheng', troops: expCap + 2000 });
eq('超带兵上限出兵被拒', over8.ok, false);
ok('拒绝文案给出改任/解任/分路三条出路', /带兵上限/.test(over8.msg) && /改任高统御武将/.test(over8.msg), over8.msg);
eq('被拒不扣兵', GS.cityById('jinyang').troops, 34000);
var ok8 = CMD.issue('attack', { cityId: 'jinyang', toId: 'yecheng', troops: 20000 });
eq('上限内出兵成功', ok8.ok, true);
eq('部队自动随行出发城指挥', ok8.army.generalId, 'zhangliao');
CMD.issue('appoint', { cityId: 'jinyang', post: 'commander', generalId: '' });
GS.cityById('jinyang').troops = 34000;
var big8 = CMD.issue('attack', { cityId: 'jinyang', toId: 'yecheng', troops: 30000 });
eq('解任指挥后恢复不限兵力（Wave 2 口径）', big8.ok, true);
eq('解任后部队无领将', big8.army.generalId, null);
var ao8 = MIL.assaultOutlook(GS.getState(), 'jinyang', 'yecheng', 20000, 'wei');
eq('出兵面板倍率与结算同一式（未任命 = 1）', ao8.mult, 1);

// ============ 9. 守军战力与围城预判同源 ============
section('9. 指挥统御 → 守军战力与驰援预判同源');
fresh('wei');
var f9 = GS.playerFaction(); f9.gold = 500000; f9.decreePoints = 30;
var c9 = GS.cityById('jinyang'); c9.troops = 9000;
var d9a = MIL.defenseOf(c9, GS.getState().clock.day, 0.8);
eq('未任指挥守军倍率 1 且为 Wave 2 口径', d9a.mult + '/' + d9a.def, '1/' + 9000 * MP.defPct);
var zl9 = TL.generalById('zhangliao');
CMD.issue('appoint', { cityId: 'jinyang', post: 'commander', generalId: 'zhangliao' });
var d9b = MIL.defenseOf(c9, GS.getState().clock.day, 0.8);
eq('守将倍率 = 1 + 统御/100×系数（武勇非统御项不加成）', d9b.mult.toFixed(6),
  (1 + zl9.command / 100 * E.defCommand).toFixed(6));
eq('守军战力按倍率放大', d9b.def.toFixed(4), (9000 * MP.defPct * d9b.mult).toFixed(4));
eq('面板守将倍率同源', MIL.defMultOf(c9, GS.getState()).toFixed(6), d9b.mult.toFixed(6));
c9.siege = { since: GS.getState().clock.day, wallLeft: 0.8, guard0: 9000 };
GS.getState().armies.push({
  id: 's9', owner: 'shu', fromId: 'hanzhong', toId: 'jinyang', troops: 7000, generalId: null,
  progress: 1, path: ['hanzhong', 'jinyang'], phase: 'siege', from: 'hanzhong', to: 'jinyang', eta: 1
});
var lift9 = MIL.reliefOutlook(GS.getState(), 'jinyang', 'yecheng', null);
eq('围城驰援预判可行（含所需增兵）', lift9.lifts, true);
CMD.issue('appoint', { cityId: 'jinyang', post: 'commander', generalId: '' });
var lift9b = MIL.reliefOutlook(GS.getState(), 'jinyang', 'yecheng', null);
ok('同一围城任指挥后所需增兵更少', lift9.need < lift9b.need, lift9.need + ' < ' + lift9b.need);
ok('驰援推演副本携带指挥（否则预判与结算两套数）', /commanderId: c\.commanderId \|\| null/.test(src));
ok('驰援推演副本携带攻方领将', /generalId: a\.generalId \|\| null/.test(src));
ok('驰援斜率乘守将倍率', /defMultOf\(sim, st\)/.test(src));
ok('围城最坏战力按领将倍率折算', /PARAMS\.atkPct \* atkMultOf\(v\.generalId/.test(src));

// ============ 10. 太守政治 → 产出与开发 ============
section('10. 太守政治 → 产出与开发');
fresh('wei');
var f10 = GS.playerFaction(); f10.gold = 500000; f10.decreePoints = 30;
var DEV = CFG.ECONOMY.develop;
var c10 = GS.cityById('jinyang');
eq('未任太守产出倍率即 1（Wave 0~5 基线）', ECO.politicsMult(c10, 'gold') + '/' + ECO.politicsMult(c10, 'food'), '1/1');
var dv10 = CMD.issue('develop', { cityId: 'jinyang' });
eq('无太守开发增益 = 配置基础值', dv10.ok === true && c10.commerce, DEV.gain);
var xyg = TL.generalById('xunyu');
CMD.issue('appoint', { cityId: 'jinyang', post: 'governor', generalId: 'xunyu' });
var expGold = 1 + xyg.politics / 100 * E.politicsGold * (1 + E.skillBoost);
eq('太守政治 → 金币倍率（政通加成生效）', ECO.politicsMult(c10, 'gold').toFixed(5), expGold.toFixed(5));
eq('粮草同式', ECO.politicsMult(c10, 'food').toFixed(5),
  (1 + xyg.politics / 100 * E.politicsFood * (1 + E.skillBoost)).toFixed(5));
var devExp = Math.round(DEV.gain * (1 + xyg.politics / 100 * E.politicsDevelop * (1 + E.skillBoost)));
var dv10b = CMD.issue('develop', { cityId: 'jinyang' });
eq('开发增益随政治提升', c10.commerce - DEV.gain, devExp);
ok('开发文案明示实际增益', String(dv10b.msg).indexOf('各 +' + devExp) >= 0, dv10b.msg);
c10.commerce = DEV.cap - 1;
CMD.issue('develop', { cityId: 'jinyang' });
eq('开发仍受配置上限钳制', c10.commerce, DEV.cap);
var ecoSrc = readSrc('js/systems/economy.js');   // §3.20（#56）：settleEconomy 抽入 systems/economy.js，main 与模拟脚本同源
var aiSrc = readSrc('js/systems/ai.js');   // Wave 6：AI 决策抽入 systems/ai.js
ok('每日产出只在 settleEconomy 一处接入太守倍率', (ecoSrc.match(/politicsMult\(city, '/g) || []).length === 2,
  'gold + food 两处');
ok('产出接入有兜底（talent 缺席即退化为基线）', /return T \? T\.yieldMult\(GS\.getState\(\), city, kind\) : 1/.test(ecoSrc));

// ============ 11. 军师智力 → 旬事件贤策 ============
section('11. 军师贤策 → 旬事件采纳');
fresh('wei');
var f11 = GS.playerFaction();
function pendingEv(defId, cityId) {
  var def = CFG.EVENTS.defs.filter(function (d) { return d.id === defId; })[0];
  if (!def) return null;
  var ev = {
    id: 'ev_' + defId, defId: def.id, name: def.name, text: def.text, day: GS.getState().clock.day,
    factionId: 'wei', cityId: cityId, options: def.options.map(function (o) {
      return {
        text: o.text, default: !!o.default, goldCost: o.goldCost || 0, morale: o.morale || 0,
        log: o.log || '', mods: (o.mods || []).map(function (m) { return { kind: m.kind, factor: m.factor, days: m.days }; })
      };
    })
  };
  GS.getState().events.pending.push(ev);
  return ev;
}
function defaultIdx(ev) {
  for (var i = 0; i < ev.options.length; i++) if (ev.options[i].default) return i;
  return 0;
}
var caravan = pendingEv('caravan', 'jinyang');
ok('样本事件存在且最优项非默认', !!caravan && EV.bestIndex(caravan) !== defaultIdx(caravan),
  caravan ? 'best ' + EV.bestIndex(caravan) + ' / default ' + defaultIdx(caravan) : '缺 caravan');
eq('无军师时不给建议（恒按默认，Wave 5 基线）', EV.advice(caravan), null);
eq('无军师时托管取默认选项', EV.advisedIndex(caravan), null);
var sym11 = TL.generalById('simayi');
CMD.issue('appoint', { cityId: 'jinyang', post: 'advisor', generalId: 'simayi' });
var adv11 = EV.advice(caravan);
eq('军师建议指向分值最高项', adv11.idx, EV.bestIndex(caravan));
eq('建议署名与智力取自武将', adv11.advisor + '/' + adv11.intelligence, '司马懿/' + sym11.intelligence);
var expChance = Math.round(Math.min(1, E.adviceFloor + sym11.intelligence / 100 * E.eventAdvice * (1 + E.skillBoost)) * 100);
eq('采纳率 = 保底 + 智力项（神算加成）', adv11.chance, expChance);
EV.setRng(seqRng([0.01]));
eq('掷骰命中则采纳贤策', EV.advisedIndex(caravan), adv11.idx);
EV.setRng(seqRng([0.99]));
eq('掷骰未中仍按默认', EV.advisedIndex(caravan), null);
EV.setRng(seqRng([0.01]));
var morale11 = GS.cityById('jinyang').morale;
var skip11 = EV.skipAll(GS.getState());
eq('托管了结成功', skip11.count, 1);
eq('逾期待办按军师贤策处置（民心走贤策项 +4）', GS.cityById('jinyang').morale, morale11 + caravan.options[adv11.idx].morale);
eq('历史记录写入所选选项', GS.getState().events.history.slice(-1)[0].option, caravan.options[adv11.idx].text);
EV.setRng(Math.random);
var bandit = pendingEv('bandits', 'jinyang');
var bi = EV.bestIndex(bandit);
CMD.issue('appoint', { cityId: 'jinyang', post: 'advisor', generalId: '' });
EV.setRng(seqRng([0.01]));
var m11b = GS.cityById('jinyang').morale;
EV.resolve(GS.getState(), { id: bandit.id, option: bi });
eq('玩家手动处置不受军师有无影响（选哪项即哪项）', GS.cityById('jinyang').morale, m11b + bandit.options[bi].morale);
EV.setRng(Math.random);
var uiSrc = readSrc('js/view-ui.js');
ok('弹窗建议与页脚采纳率读同一函数 Events.advice', /global\.Events\.advice\(ev\)/.test(uiSrc));
ok('托管兜底与 AI 分支都走 advisedIndex', (readSrc('js/systems/events.js').match(/advisedIndex\(ev\)/g) || []).length >= 3);

// ============ 12. 面板与文案同源 ============
section('12. 呈现层与算式同源（界面不出现第二套公式）');
var cfgSrc = readSrc('js/game-config.js');
eq('五维字段序齐备', P.statKeys.join(','), 'force,command,intelligence,politics,charm');
ok('五维全称与简名一一对应且无缺项', P.statKeys.every(function (k) {
  return !!P.statLabels[k] && !!P.statShorts[k] && P.statShorts[k].length === 1;
}));
ok('三职主维均有定义', P.posts.every(function (post) { return P.statKeys.indexOf(CFG.TALENT.postStats[post]) >= 0; }));
var coefNames = ['atkForce', 'atkCommand', 'defCommand', 'marchCapBase', 'marchCapCommand',
  'politicsGold', 'politicsFood', 'politicsDevelop', 'eventAdvice', 'adviceFloor', 'skillBoost'];
ok('系数只写在配置里', coefNames.every(function (k) {
  return (cfgSrc.match(new RegExp('\\b' + k + ':', 'g')) || []).length === 1;
}));
ok('配置里出现的五维系数在算式层全部被引用', coefNames.every(function (k) {
  return new RegExp('E\\.' + k + '|PARAMS\\.effects\\.' + k).test(readSrc('js/systems/talent.js'));
}));
var coefKeys = 'charmDiff|loyaltyK|advisorBonus|pMin|pMax|atkForce|atkCommand|defCommand|politicsGold|politicsDevelop|marchCapBase|eventAdvice|adviceFloor|skillBoost';
eq('视图层系数一律带配置前缀（无裸系数自造一套）',
  (uiSrc.match(new RegExp('(^|[^\\w.])\\s?(' + coefKeys + ')\\b', 'g')) || []).length, 0);
eq('视图层不写战斗/兵力系数字面量',
  (uiSrc.match(/(^|[^\w.])\s?(atkPct|defPct|wallBonus|minTroops)\b/g) || []).length, 0);
ok('面板概率取 Talent.recruitChance 的算式结果', /\bT(L)?\.recruitChance\(st, f, g, city\)/.test(uiSrc));
ok('面板带兵上限取 Military.marchCapOf', /MIL\.marchCapOf\(/.test(uiSrc));
ok('面板五维串读配置字段序', /CFG\.TALENT\.statKeys/.test(uiSrc) && /CFG\.TALENT\.statShorts/.test(uiSrc));
ok('面板候选排序读各职主维', /CFG\.TALENT\.postStats\[post\]/.test(uiSrc));
// 主公口径（§3.7 归属分层第一刀）：判定单点在 talent，界面只做同一判定的过滤，不写第二套名单
var tlSrc = readSrc('js/systems/talent.js');
eq('逻辑层主公判定只此一处定义', (tlSrc.match(/function isLord\(/g) || []).length, 1);
eq('登用与任命各自引用 isLord', (tlSrc.match(/if \(isLord\(g\)\)/g) || []).length, 2);
ok('lords 名单只在配置派生（talent 与界面不各自硬编码三主）',
  !/caocao|liubei|sunquan/.test(tlSrc) && !/caocao|liubei|sunquan/.test(uiSrc));
eq('界面候选过滤调用 isLord（任命与登用两处）', (uiSrc.match(/!T\.isLord\(g\)/g) || []).length, 2);
ok('面板提示里的主公姓名取 lordOf 派生', /TL\.lordOf\(f\.id\)/.test(uiSrc) && /lordNames\(\)/.test(uiSrc));
// 两步交互（§3.7 呈现精简）：行内只留头像与姓名，五维与后果只在悬浮串/详情块出现一次
ok('武将行只排头像（内含角标）与姓名', /function genBtn[\s\S]{0,400}\+ faceTag\(g, postMark\(g, tone\)\) \+ g\.name \+ '<\/button>'/.test(uiSrc));
ok('五维串只出现在悬浮与详情的 tip 里（按钮正文不留第二份）',
  uiSrc.split('\n').filter(function (l) { return /statLine\(/.test(l); }).every(function (l) {
    return /function statLine/.test(l) || /[Tt]ip/.test(l);
  }));
ok('点行看详情、按确认才发令（指令仍走 Command 单点）',
  /data-gen="/.test(uiSrc) && /data-confirm="/.test(uiSrc) &&
  /genPlan\(conf, gcity\.id\)/.test(uiSrc) && /CMD\.issue\(plan\.act, plan\.params\)/.test(uiSrc));
ok('选中行是视图态、换面板与换城即清（不入 GameState）',
  /var genSel = '';/.test(uiSrc) && /tab\) \{ talentTab = tab; genSel = '';/.test(uiSrc) &&
  /attackSrc = null; scoutTarget = null; genSel = ''; renderOpsPanel\(\);/.test(uiSrc) && !/genSel/.test(readSrc('js/game-state.js')));
ok('一步直发的旧入参键已删净（无 data-general、data-post 残留）', !/data-(general|post)=/.test(uiSrc));
var cssSrc = readSrc('css/prototype.css');
ok('像素头像与在任徽标样式齐备', /\.gen-face/.test(cssSrc) && /\.st-post/.test(cssSrc) && /\.evt-adv/.test(cssSrc));
ok('角标单字一律取配置（面板与帮助层不各写一套）',
  /CFG\.TALENT\.postBadges\[g\.post\]/.test(uiSrc) && /CFG\.TALENT\.postBadges\[k\]/.test(uiSrc) &&
  /TA\.postBadges\[k\]/.test(readSrc('tools/build-index.js')));
ok('现任与迁任名牌分色（post 描金、away 灰底，三个调用点都带任职态）',
  /function genBtn\(key, g, tip, off, tone\)/.test(uiSrc) &&
  /tone === 'post' \? ' is-post' : ''/.test(uiSrc) && /tone === 'away' \? ' is-away' : ''/.test(uiSrc) &&
  /genBtn\(unKey, holder, unTip, false, 'post'\)/.test(uiSrc) &&
  /genBtn\(key, g, tip, false, 'away'\)/.test(uiSrc) &&
  /genBtn\(key, g, tip, !chk\.ok, 'away'\)/.test(uiSrc));
ok('角标压在头像角上不占排布并随横屏与小屏收紧',
  /\.gen-face \{\s*position: relative/.test(cssSrc) &&
  /\.gen-post \{[^}]*position: absolute[^}]*min-width: 13px/.test(cssSrc) &&
  /\.gen-post\.is-away \{ background: var\(--px-slate\)/.test(cssSrc) &&
  /\.od-btn\.gen-btn\.is-post \{ border-color: var\(--px-gold\)/.test(cssSrc) &&
  /force-landscape \.gen-post/.test(cssSrc) && /\n  \.gen-post \{ font-size: 8px/.test(cssSrc));
ok('头像按文/武/主分色（civil sky、lord gold）', /\.gen-face\.is-civil[\s\S]{0,60}--px-sky[\s\S]{0,120}\.gen-face\.is-lord/.test(cssSrc));
ok('详情块整行独占并随横屏收紧（手机点开看得清）', /\.gen-detail \{[\s\S]{0,240}width: 100%/.test(cssSrc) &&
  /\.gd-tip/.test(cssSrc) && /\.gd-acts/.test(cssSrc) && /force-landscape \.gen-detail/.test(cssSrc));
ok('武将名牌竖排（头像在上姓名在下、居中且不留右距）',
  /\.od-btn\.gen-btn \{[^}]*flex-direction: column[^}]*align-items: center[^}]*text-align: center/.test(cssSrc) &&
  !/\.gen-face \{[^}]*margin-right/.test(cssSrc));
var genPosFn = (/function positionGenDetail\(\)[\s\S]*?\n  \}/.exec(uiSrc) || [''])[0];
ok('详情块与兵数浮层同口径（量行前脱流、插到被点行末尾、左对齐）且页签行留气口',
  /targets\.removeChild\(det\)/.test(genPosFn) &&
  /BUTTON' && kids\[i\]\.offsetTop === rowTop/.test(genPosFn) &&
  /insertBefore\(det, lastInRow\.nextSibling\)/.test(genPosFn) &&
  /targets\.appendChild\(det\)/.test(genPosFn) &&
  /positionGenDetail\(\);\s*\n\s*positionPick\(\);/.test(uiSrc) &&
  /\.od-btns \+ \.od-targets \{ padding-top: 7px; \}/.test(cssSrc));
ok('招揽与外交操作栏均已开放（Wave 3 整波收口）', /type: 'talent',[\s\S]{0,60}enable: true/.test(cfgSrc) && /type: 'diplomacy',[\s\S]{0,60}enable: true/.test(cfgSrc));
var helpBuild = readSrc('tools/build-index.js');
ok('帮助栏招揽条目为已开放态', /<b>招揽<\/b> ✅/.test(helpBuild));
ok('帮助含人才章节且数值派生自配置', /人才 · 招揽/.test(helpBuild) && /TE\.atkForce/.test(helpBuild) && /GOLD_TIERS/.test(helpBuild));
ok('帮助层主公条同读 lords 派生（面板与帮助不各写一套）',
  /<b>主公<\/b>/.test(helpBuild) && /LORD_NAMES/.test(helpBuild) && /TA\.lords\[f\.id\]/.test(helpBuild));
ok('战斗公式两行接入武将倍率说明', /领将战力倍率/.test(helpBuild) && /守将倍率/.test(helpBuild));
ok('帮助声明未任命即基线', /未任命即基线/.test(helpBuild) && /不另算第二套数/.test(helpBuild));
ok('帮助层与面板同为两步交互口径', /点武将看详情/.test(helpBuild) && /按确认才下令/.test(helpBuild));
ok('面板 hint 与帮助层同口径说明角标含义', /角标即职务/.test(uiSrc) && /角标即职务/.test(helpBuild));
ok('build 无未使用派生变量', !/GOLD_MIN|GOLD_MAX/.test(helpBuild));

// 麾下名册页（v1.27 · §3.7）：任命页受名额限制，全名册必须可见且可就地任用
ok('招揽面板三页含名册入口并按页分派渲染', /'roster', '麾下 '/.test(uiSrc) && /talentTab === 'roster' \? rosterSection\(city, f\)/.test(uiSrc));
ok('名册名单一律取 factionGenerals（界面不写第二套归属判定）', /function rosterSection[\s\S]{0,220}T\.factionGenerals\(f\.id, st\)/.test(uiSrc));
ok('名册三组为 本城在任/他城在任/未任命', /'本城在任'/.test(uiSrc) && /'他城在任'/.test(uiSrc) && /'未任命'/.test(uiSrc));
ok('详情块动作区单点（genActs 复用同一 tip，genDetail 退化为单令）',
  /function genActs\(key, tip, acts\)/.test(uiSrc) && /return genActs\(key, tip, \[\[key, label, off\]\]\)/.test(uiSrc));
ok('名册解任按武将自身任职发令（可与当前选中城不同）', /p\[0\] === 'up'[\s\S]{0,200}cityId: g\.cityId, post: g\.post/.test(uiSrc));
ok('名册主公标记同读 isLord（登用与任命两处取反过滤计数不变）',
  /var lord = T\.isLord\(g\)/.test(uiSrc) && /一邦之主（不入三职）/.test(uiSrc) &&
  (uiSrc.match(/!T\.isLord\(g\)/g) || []).length === 2);
ok('候选与登用名额读配置（面板无裸数字）',
  /pool\.slice\(0, CFG\.TALENT\.appointTop\)/.test(uiSrc) && /slice\(0, Q\[tier\]\)/.test(uiSrc) &&
  /appointTop: 6/.test(cfgSrc) && /recruitGroups: \{ sage: 6, warlord: 6, noble: 3, serving: 8 \}/.test(cfgSrc));
ok('名额覆盖开局各层人数（#60 再平衡：贤才/群雄/诸侯全列，serving 只列前 N）',
  (function () {
    var cnt = { sage: 0, warlord: 0, noble: 0, serving: 0 };
    CFG.GENERALS.forEach(function (g) { cnt[TL.tierOf({ id: g.id, factionId: g.faction === 'other' ? null : g.faction, kind: g.kind })]++; });
    return ['sage', 'warlord', 'noble'].every(function (k) { return cnt[k] <= CFG.TALENT.recruitGroups[k]; }) &&
      cnt.serving > CFG.TALENT.recruitGroups.serving;
  })());
ok('各层排序主键读 tierSortBy 且 serving 按忠诚升序（#60：中坚将可见，终局将不再占满名额）',
  /tierSortBy: \{ sage: 'statSum', warlord: 'statSum', noble: 'statSum', serving: 'loyalty' \}/.test(cfgSrc) &&
  /CFG\.TALENT\.tierSortBy\[tier\]/.test(uiSrc) &&
  /key === 'loyalty' \? \(a\.loyalty \|\| 0\) - \(b\.loyalty \|\| 0\) : statSum\(b\) - statSum\(a\)/.test(uiSrc));
ok('tierSortBy 与 tiers 四表同键且取值合法', (function () {
  var SB = CFG.TALENT.tierSortBy;
  return CFG.TALENT.tiers.every(function (k) { return SB[k] === 'statSum' || SB[k] === 'loyalty'; }) &&
    Object.keys(SB).sort().join(',') === CFG.TALENT.tiers.slice().sort().join(',');
})());
ok('亡国之君转在野落群雄层（tierOf：非 civil 即 warlord，warNote 已注明）',
  TL.tierOf({ id: 'caocao', factionId: null, kind: 'lord' }) === 'warlord' &&
  /含亡国之君/.test(CFG.TALENT.tierNotes.warlord));
ok('面板 hint 与帮助层同口径讲名额与名册入口',
  /任命页每职只列主维前 ' \+ CFG\.TALENT\.appointTop/.test(uiSrc) && /<b>名册<\/b>/.test(helpBuild) &&
  /POST_CAND_TOP/.test(helpBuild) && /TA\.appointTop/.test(helpBuild));
ok('talent 层 post 置空只此一处（unpost 单点接 state 并导出）',
  (tlSrc.match(/\.post = null/g) || []).length === 1 && /function unpost\(g, state\)/.test(tlSrc) &&
  /unpost: unpost/.test(tlSrc) && /var city = cityIn\(g\.cityId, state\)/.test(tlSrc));
ok('挖角卸任文案由系统层给（unposted 字段与 msg 同源）', /unposted: wasPost \|\| null/.test(tlSrc) && /同时卸任/.test(tlSrc));

// ============ 13. 归属分层第二刀（§3.7） ============
section('13. 归属分层第二刀（诸侯按城归属拦登用 · 夺城降附）');

// —— 配置层：诸侯表派生与四组名额 ——
var NB = CFG.TALENT.nobles;
var CITY_NAME_MAP = {};
CFG.CITY_DEFS.forEach(function (c) { CITY_NAME_MAP[c.id] = c.name; });
eq('nobles 恰为在野 lord 派生（与池内 kind 一致）', Object.keys(NB).sort().join(','),
  G.filter(function (g) { return g.faction === 'other' && g.kind === 'lord'; }).map(function (g) { return g.id; }).sort().join(','));
ok('诸侯根据地都在城池表内（home 不落 null）',
  Object.keys(NB).every(function (k) { return !!NB[k] && !!CITY_NAME_MAP[NB[k]]; }),
  Object.keys(NB).map(function (k) { return k + '→' + NB[k]; }).join(','));
ok('诸侯表由 GENERALS 派生而非手写名单',
  /GENERALS\.forEach\(function \(g\) \{[\s\S]{0,160}NOBLES\[g\.id\] = g\.home \|\| null/.test(cfgSrc) && /nobles: NOBLES/.test(cfgSrc));
eq('一维总名额 recruitTop 已退役', CFG.TALENT.recruitTop, undefined);
eq('tiers / 组名 / 释义 / 名额四表同键集',
  CFG.TALENT.tiers.slice().sort().join(','),
  Object.keys(CFG.TALENT.recruitGroups).sort().join(','));
ok('组名与释义覆盖全部组序',
  CFG.TALENT.tiers.every(function (k) { return !!CFG.TALENT.tierLabels[k] && !!CFG.TALENT.tierNotes[k] && CFG.TALENT.recruitGroups[k] > 0; }));
ok('诸侯与主公互斥（lords 表内无诸侯，诸侯不占三家之主位）',
  CFG.TALENT.tiers.indexOf('noble') >= 0 &&
  Object.keys(NB).every(function (k) { return CFG.FACTIONS.every(function (f) { return CFG.TALENT.lords[f.id] !== k; }); }));
ok('来投忠诚三口径齐备（挖角高于降附、相性再补）',
  typeof R.joinLoyalty === 'number' && typeof R.surrenderLoyalty === 'number' && R.surrenderLoyalty < R.joinLoyalty && R.compatLoyalty > 0);

// —— 人才层：tierOf 四层判定 ——
fresh('wei');
var st13 = GS.getState(), f13 = GS.playerFaction();
eq('tierOf 诸侯（张鲁据汉中）', TL.tierOf(TL.generalById('zhanglu')), 'noble');
eq('tierOf 诸侯（刘璋据成都）', TL.tierOf(TL.generalById('liuzhang')), 'noble');
eq('tierOf 诸侯（公孙度据中立襄平）', TL.tierOf(TL.generalById('gongsundu')), 'noble');
eq('tierOf 贤才（在野文士）', TL.tierOf(TL.generalById('simahui')), 'sage');
eq('tierOf 贤才（在野谋臣）', TL.tierOf(TL.generalById('xushu')), 'sage');
eq('tierOf 群雄（在野武人）', TL.tierOf(TL.generalById('lubu')), 'warlord');
eq('tierOf 别部在任（他邦之将）', TL.tierOf(TL.generalById('guanyu')), 'serving');
eq('tierOf 本邦之将同属 serving', TL.tierOf(TL.generalById('zhangliao')), 'serving');
eq('tierOf 空值退化', TL.tierOf(null), '');
eq('nobleSeat 取根据地名', TL.nobleSeat(TL.generalById('zhanglu')), 'hanzhong');
ok('主公不判诸侯、诸侯不判主公',
  TL.isLord(TL.generalById('liubei')) && !TL.isNoble(TL.generalById('liubei')) &&
  TL.isNoble(TL.generalById('zhanglu')) && !TL.isLord(TL.generalById('zhanglu')));

// —— 诸侯不可登用（logic 与指令层同口径，被拒不扣费） ——
rich(f13); f13.decreePoints = 30;
var chk13 = TL.canRecruit(st13, f13, TL.generalById('liuzhang'), GS.cityById('changan'));
eq('出使诸侯被拒', chk13.ok, false);
ok('拒绝原因写明降附入口与根据地', /据 成都 为诸侯/.test(chk13.msg) && /破其城则举城降附/.test(chk13.msg), chk13.msg);
var gold13 = f13.gold, decree13 = f13.decreePoints;
eq('指令层同样拒绝诸侯', CMD.issue('talent', { generalId: 'liuzhang', cityId: 'changan' }).ok, false);
eq('被拒不扣金', f13.gold, gold13);
eq('被拒不扣政令点', f13.decreePoints, decree13);
eq('被拒不改归属', TL.generalById('liuzhang').factionId, null);
ok('AI 寻访候选仍走 canRecruit（诸侯自然不挖，Wave 6 起断言指向 systems/ai.js）',
  /TL\.freeGenerals\(state\)/.test(aiSrc) && /!TL\.canRecruit\(state, self, g, cands\[i\]\)\.ok/.test(aiSrc));
eq('freeGenerals 含诸侯（拦截点在 canRecruit 而非候选筛选）',
  TL.freeGenerals(st13).filter(function (g) { return TL.isNoble(g); }).length, Object.keys(NB).length);

// —— 夺城降附（直接调用，验证忠诚口径与幂等） ——
GS.cityById('chengdu').owner = 'wei';
var jz13 = GS.cityById('chengdu');
eq('降附名单即该城诸侯', TL.surrenderNobles(jz13, st13).join(','), '刘璋');
eq('降附改归属为夺方', TL.generalById('liuzhang').factionId, 'wei');
eq('失国来投按降附基线（相性不合不加）', TL.generalById('liuzhang').loyalty, R.surrenderLoyalty);
eq('降附解除冷却', TL.generalById('liuzhang').cooldownUntil, 0);
eq('降附后转 serving 层', TL.tierOf(TL.generalById('liuzhang')), 'serving');
eq('重复夺同一城不再降附（幂等）', TL.surrenderNobles(jz13, st13).join(','), '');
eq('已在麾下降附被跳过', TL.canRecruit(st13, f13, TL.generalById('liuzhang'), GS.cityById('changan')).msg.indexOf('已在我方麾下') >= 0, true);
CMD.issue('appoint', { cityId: 'chengdu', post: 'governor', generalId: 'liuzhang' });
eq('降附后可任本城三职', GS.cityById('chengdu').governorId, 'liuzhang');
GS.cityById('hanzhong').owner = 'wei';
TL.surrenderNobles(GS.cityById('hanzhong'), st13);
eq('相性与夺方契合者降附再 +compatLoyalty', TL.generalById('zhanglu').loyalty, R.surrenderLoyalty + R.compatLoyalty);
GS.cityById('hanzhong').owner = 'wu';
eq('根据地再易主则随城改附新主', TL.surrenderNobles(GS.cityById('hanzhong'), st13).join(','), '张鲁');
eq('改附后归属随城', TL.generalById('zhanglu').factionId, 'wu');
eq('无主之城不降附', TL.surrenderNobles({ id: 'nowhere', owner: '' }, st13).length, 0);

// —— 破城实链路（真跑 captureCity，文本断言挡不住引用错误） ——
fresh('shu');
var st13b = GS.getState();
rich(GS.factionById('shu'));
var cd13b = GS.cityById('chengdu');
cd13b.owner = 'wu'; cd13b.troops = 2000;
var jz13b = GS.cityById('jiangzhou'); jz13b.troops = 90000;
var m13b = MIL.march(st13b, { cityId: 'jiangzhou', toId: 'chengdu', troops: 85000 }, GS.factionById('shu'));
ok('江州 → 成都 出兵成行', m13b.ok === true, m13b.msg);
st13b.clock.day = m13b.army.eta;
MIL.settleMarch(st13b);
eq('城破易主', GS.cityById('chengdu').owner, 'shu');
eq('夺城链路自动降附刘璋归蜀', TL.generalById('liuzhang').factionId, 'shu');
eq('降附忠诚取失国基线加相性（刘璋compat蜀）', TL.generalById('liuzhang').loyalty, R.surrenderLoyalty + R.compatLoyalty);
ok('战报把降附并入破城同一条播报（不另占行）', /攻下 成都[\s\S]{0,40}举城降附 蜀/.test(lastLog()), lastLog());
ok('降附句插在「版图变更」之前（战报句末不叠标点）',
  /nobleNote \+ '，版图变更！'/.test(readSrc('js/systems/military.js')));
ok('captureCity 先清旧主任命再接降附', /releaseCity\(tgt[\s\S]{0,160}surrenderNobles\(tgt/.test(readSrc('js/systems/military.js')));
ok('降附不经指令层（破城即成，无须政令点）',
  readSrc('js/command.js').indexOf('surrenderNobles') < 0 && /nobleNote/.test(readSrc('js/systems/military.js')));

// —— 诸侯放行例外（根据地已归我邦即退回普通登用，消除蜀视角死锁） ——
fresh('shu');
var st13s = GS.getState(), f13s = GS.factionById('shu');
rich(f13s); f13s.decreePoints = 30;
var zlu13 = TL.generalById('zhanglu');
eq('蜀视角 seatHeldBy 命中张鲁根据地', TL.seatHeldBy(zlu13, 'shu', st13s), true);
eq('魏视角 seatHeldBy 不命中（城仍属蜀）', TL.seatHeldBy(zlu13, 'wei', st13s), false);
eq('seatHeldBy 对非诸侯恒 false', TL.seatHeldBy(TL.generalById('xushu'), 'shu', st13s), false);
eq('seatHeldBy 不传 state 时取实时状态', TL.seatHeldBy(zlu13, 'shu'), true);
var chk13s = TL.canRecruit(st13s, f13s, zlu13, GS.cityById('hanzhong'));
eq('蜀出使本邦城即可登用张鲁', chk13s.ok, true);
eq('放行不改身份分层（仍归诸侯组）', TL.tierOf(zlu13), 'noble');
TL.setRng(function () { return 0; });
var r13s = CMD.issue('talent', { generalId: 'zhanglu', cityId: 'hanzhong' });
ok('蜀登用张鲁成行', r13s.ok === true, r13s.msg);
TL.setRng(null);
var zlAfter = TL.generalById('zhanglu');
eq('放行来投按 joinLoyalty（非降附基线）', zlAfter.loyalty,
  R.joinLoyalty + (zlAfter.compat === 'shu' ? R.compatLoyalty : 0));
eq('登用后转 serving 层', TL.tierOf(zlAfter), 'serving');
eq('登用后不再算诸侯', TL.isNoble(zlAfter), false);

// —— 死锁消除：每邦可及的在野数 = 在野总数 − 其根据地不在本邦之手的诸侯数 ——
// v1.31 起公孙度据中立襄平（谁都没占），三家视角都不可登用：蜀 8→7，魏/吴 6→5
[['shu', 7], ['wei', 5], ['wu', 5]].forEach(function (pair) {
  fresh(pair[0]);
  var fst = GS.getState(), ff = GS.factionById(pair[0]);
  rich(ff);
  var own = fst.cities.filter(function (c) { return c.owner === pair[0]; })[0];
  var reach = TL.freeGenerals(fst).filter(function (g) {
    return TL.canRecruit(fst, ff, g, own).ok;
  }).length;
  eq(pair[0] + ' 视角可登用的在野数（蜀据两诸侯城故全可及）', reach, pair[1]);
});

// —— unpost(g, state) 只动传入的那份状态 ——
fresh('wei');
CMD.issue('appoint', { cityId: 'luoyang', post: 'governor', generalId: 'xunyu' });
var capCopy = { cities: GS.getState().cities.map(function (c) { return { id: c.id, governorId: c.governorId, commanderId: c.commanderId, advisorId: c.advisorId }; }) };
var xy13 = TL.generalById('xunyu');
eq('副本摘职返回原职', TL.unpost(xy13, capCopy), 'governor');
eq('摘职清空副本城槽', capCopy.cities.filter(function (c) { return c.id === 'luoyang'; })[0].governorId, null);
eq('实时城槽不受副本影响', GS.cityById('luoyang').governorId, 'xunyu');
eq('武将身上的任职一律摘除', xy13.post + '/' + xy13.cityId, 'null/null');
eq('无武将时 unpost 退化', TL.unpost(null), null);
ok('所有摘职调用都显式传 state（不靠隐式实时状态）',
  /function unpost\(g, state\)/.test(tlSrc) &&
  tlSrc.split('\n').filter(function (l) {
    return /unpost\(/.test(l) && !/^\s*\*/.test(l) && !/function unpost/.test(l);
  }).every(function (l) { return /unpost\((g|out|prev), state\)/.test(l); }));

// —— 呈现层与帮助层同源 ——
ok('登用页按 tiers 分组各取 recruitGroups 名额',
  /CFG\.TALENT\.tiers\.forEach/.test(uiSrc) && /list\.slice\(0, Q\[tier\]\)/.test(uiSrc) &&
  /Q = CFG\.TALENT\.recruitGroups/.test(uiSrc) && !/recruitTop/.test(uiSrc) && !/recruitTop/.test(cfgSrc));
ok('组标题取 tierLabels 并给组内列数与总数',
  /LAB = CFG\.TALENT\.tierLabels/.test(uiSrc) && /'<div class="od-group">' \+ LAB\[tier\]/.test(uiSrc) &&
  /（列 ' \+ shown\.length \+ ' \/ 共 ' \+ list\.length \+ '）/.test(uiSrc));
ok('分层归属只读 Talent.tierOf（界面不写第二套判据）',
  (uiSrc.match(/(T|TL)\.tierOf\(g\)/g) || []).length >= 2 && /function tierOf\(g\)/.test(tlSrc) && /tierOf: tierOf/.test(tlSrc));
ok('诸侯行置灰且原因取 canRecruit 文案',
  /chk = T\.canRecruit\(st, f, g, city\)/.test(uiSrc) && /genBtn\(key, g, tip, !chk\.ok, 'away'\)/.test(uiSrc) &&
  /genDetail\(key, tip, chk\.ok \?[\s\S]{0,80}: tail, !chk\.ok\)/.test(uiSrc));
ok('诸侯滞留地取 nobleSeat（呈现复用 logic 的表）',
  /tier === 'noble' \? MIL\.nodeName\(T\.nobleSeat\(g\)\)/.test(uiSrc) && /nobleSeat: nobleSeat/.test(tlSrc));
ok('登用页底部名额说明由 tiers/labels/groups/notes 派生',
  /CFG\.TALENT\.tiers\.map\(function \(k\) \{\s*\n?\s*return LAB\[k\] \+ ' ' \+ Q\[k\]/.test(uiSrc) &&
  /CFG\.TALENT\.tierNotes\[k\]/.test(uiSrc));
ok('势力名单源 CFG.FACTIONS（像素表不再作第二份名单）',
  /var f = CFG\.FACTIONS\.filter\(function \(x\) \{ return x\.id === id; \}\)\[0\]/.test(tlSrc) &&
  /FAC_NAMES = CFG\.FACTIONS\.reduce/.test(uiSrc) &&
  /return FAC_NAMES\[id\] \|\| '群雄'/.test(uiSrc) &&
  (tlSrc.indexOf('PA.FACTIONS') < 0 || /只管配色/.test(tlSrc)));
ok('帮助层含归属分层条且无裸数字',
  /<b>归属分层<\/b>/.test(helpBuild) && /TA\.recruitGroups\[k\]/.test(helpBuild) &&
  /TR\.surrenderLoyalty/.test(helpBuild) && /TR\.compatLoyalty/.test(helpBuild) &&
  /同相性再 \+' \+ TR\.compatLoyalty/.test(helpBuild) && !/同相性再 \+10/.test(helpBuild) &&
  !/recruitTop/.test(helpBuild));
ok('帮助层诸侯姓名与据城取自派生表', /NOBLE_NAMES[\s\S]{0,80}TA\.nobles/.test(helpBuild) && /CITY_NAMES\[TA\.nobles\[id\]\]/.test(helpBuild));
ok('在野池分层计数读同一份 nobles 表（帮助层不写死名单）',
  /TIER_COUNTS\[k\]/.test(helpBuild) && /TA\.nobles\[g\.id\] \? 'noble'/.test(helpBuild) && /WILD_SPLIT/.test(helpBuild));

ok('诸侯拦截按根据地归属放行（不再无条件拦死）',
  /function seatHeldBy\(g, factionId, state\)/.test(tlSrc) &&
  /if \(isNoble\(g\) && !seatHeldBy\(g, faction\.id, state\)\)/.test(tlSrc) && /seatHeldBy: seatHeldBy/.test(tlSrc));
ok('界面诸侯标签同读 seatHeldBy（视图不自行比 owner）',
  /T\.seatHeldBy\(g, f\.id, st\)/.test(uiSrc) && /已归本邦/.test(uiSrc) &&
  !/seat \? '诸侯·据 ' \+ seat :/.test(uiSrc));
ok('tierNotes 诸侯条含放行例外', /城已归我邦则随土待登用/.test(CFG.TALENT.tierNotes.noble));
ok('帮助层四组释义直接抄 tierNotes（不复述诸侯规则）',
  /TIER_NOTES = TA\.tiers\.map/.test(helpBuild) && /TIER_NOTES \+/.test(helpBuild) &&
  !/诸侯为据城之主/.test(helpBuild));

// ============ 13b. 势力灭国清算（Wave 4 遗留：君主被俘/灭国的势力后果） ============
section('13b. 灭国清算 onFactionFall：存续判定 / 任命链 / 残部溃散 / 亡国之君可登用');
var sf = fresh('wei');
sf.clock.day = 42;
var shuF = sf.factions.filter(function (f) { return f.id === 'shu'; })[0];
var shuGenerals = sf.generals.filter(function (g) { return g.factionId === 'shu'; });
ok('测试前提：shu 有麾下武将', shuGenerals.length > 0, shuGenerals.length + ' 人');
var shuLord = sf.generals.filter(function (g) { return g.id === P.lords.shu; })[0];
ok('测试前提：shu 主公在池且 isLord', !!shuLord && TL.isLord(shuLord), shuLord && shuLord.name);
/* 布置：主公挂军师职 + 一支在途军团 */
var shuCity = sf.cities.filter(function (c) { return c.owner === 'shu'; })[0];
TL.appoint({ generalId: shuLord.id, post: 'advisor', cityId: shuCity.id }, shuF);
sf.armies.push({ owner: 'shu', troops: 700, from: shuCity.id, to: 'wei1', eta: sf.clock.day + 3, phase: 'march' });
var fellPayload = null;
GS.on('faction:fell', function (e) { fellPayload = e; });
var logLen = sf.log.length;
var fallen = TL.onFactionFall(sf, 'shu');
ok('清算返回流落名单（含主公）', fallen.length === shuGenerals.length && fallen.indexOf(shuLord.name) >= 0,
  fallen.length + ' 人');
eq('faction.eliminatedDay 记入覆灭日', shuF.eliminatedDay, 42);
ok('麾下全员转在野（factionId=null）', sf.generals.every(function (g) { return g.factionId !== 'shu'; }));
ok('任命链摘除：post/cityId/城槽三清',
  shuLord.post === null && shuLord.cityId === null && shuCity.advisorId === null);
eq('在途残部全数溃散', sf.armies.filter(function (a) { return a.owner === 'shu'; }).length, 0);
ok('战报一条：覆灭/溃散/亡国之君齐备',
  sf.log.length === logLen + 1 && /势力覆灭/.test(sf.log[sf.log.length - 1]) &&
  /700 人溃散/.test(sf.log[sf.log.length - 1]) && /亡国之君/.test(sf.log[sf.log.length - 1]),
  sf.log[sf.log.length - 1]);
ok('faction:fell 事件载荷齐备', fellPayload && fellPayload.factionId === 'shu' &&
  fellPayload.day === 42 && fellPayload.generals === shuGenerals.length && fellPayload.troops === 700);
ok('主公失去邦主身份（isLord 自动解除）', !TL.isLord(shuLord));
var weiF = sf.factions.filter(function (f) { return f.id === 'wei'; })[0];
var weiCity = sf.cities.filter(function (c) { return c.owner === 'wei'; })[0];
var chk = TL.canRecruit(sf, weiF, shuLord, weiCity);
ok('亡国之君可被普通登用（拦截解除）', chk.ok, chk.ok ? 'cost=' + chk.cost : chk.msg);
ok('清算幂等：重复调用返回 []', TL.onFactionFall(sf, 'shu').length === 0 && shuF.eliminatedDay === 42);
/* 存档补默认：旧档无 eliminatedDay 字段 → restoreState 补 null */
var rawOld = JSON.parse(JSON.stringify(sf));
rawOld.factions.forEach(function (f) { delete f.eliminatedDay; });
var back = GS.restoreState(rawOld);
ok('旧档 restoreState 补 eliminatedDay=null（存续）',
  back && back.factions.every(function (f) { return f.eliminatedDay === null; }));
/* military 接线源码断言：末城易主即触发清算 */
var milSrc = readSrc('js/systems/military.js');
ok('captureCity 末城归零触发 onFactionFall',
  /onFactionFall/.test(milSrc) && /leftCities/.test(milSrc) && /TLZ\.onFactionFall\(stNow, defOwner\)/.test(milSrc));

// ============ 14. 构建产物接线 ============
section('14. 构建产物接线');
var build = require('fs').readFileSync(require('path').join(__dirname, 'build-index.js'), 'utf8');
ok('build-index 读取 talent.js', /read\('js\/systems\/talent\.js'\)/.test(build));
ok('talent 在 milestones 之后、clock 之前内联', /jsMilestones[\s\S]{0,80}jsTalent[\s\S]{0,80}jsClock/.test(build));
var html = '';
try { html = require('fs').readFileSync(require('path').join(__dirname, '../index.html'), 'utf8'); } catch (e) { html = ''; }
ok('产物已重建并内联 Talent 模块', html.indexOf('global.Talent = {') >= 0);
ok('产物内联 44 位武将池', (html.match(/spriteKey: 'general'/g) || []).length === 32);
ok('产物含 stateVersion: 5', html.indexOf('stateVersion: 5') >= 0);
ok('产物内联五维接入系数与字段名', html.indexOf('marchCapBase:') >= 0 && html.indexOf("statShorts: { force: '武'") >= 0);
ok('产物内联带兵上限与守将倍率算式', html.indexOf('marchCapOf: marchCapOf') >= 0 && html.indexOf('defMultOf: defMultOf') >= 0);
ok('产物内联贤策入口', html.indexOf('advice: advice, bestIndex: bestIndex') >= 0);
ok('产物面板含招揽两页与头像挂载', html.indexOf('data-tab=') >= 0 && html.indexOf('mountFaces(detail)') >= 0);
ok('产物帮助栏招揽与外交均已开放', /<b>招揽<\/b> ✅/.test(html) && /<b>外交<\/b> ✅/.test(html));
ok('产物内联 lords 派生与主公拦截', html.indexOf('lords: LORDS') >= 0 && html.indexOf('if (isLord(g))') >= 0);
ok('产物帮助栏含主公条', /<b>主公<\/b>/.test(html));
ok('产物内联 unpost 单点与名册页', html.indexOf('function unpost(g, state)') >= 0 && html.indexOf('function rosterSection(') >= 0 && html.indexOf("'roster', '麾下 '") >= 0);
ok('产物内联名册名额与帮助条', html.indexOf('appointTop: 6') >= 0 && /<b>名册<\/b>/.test(html) && /主维前 6 人/.test(html));
ok('产物内联诸侯派生与分层参数', html.indexOf('nobles: NOBLES') >= 0 && html.indexOf('recruitGroups: { sage: 6, warlord: 6, noble: 3, serving: 8 }') >= 0 && html.indexOf("tierSortBy: { sage: 'statSum', warlord: 'statSum', noble: 'statSum', serving: 'loyalty' }") >= 0 && html.indexOf('surrenderLoyalty: 45') >= 0);
ok('产物内联 tierOf 判定与降附单点', html.indexOf('function tierOf(g)') >= 0 && html.indexOf('surrenderNobles: surrenderNobles') >= 0 && html.indexOf('TL.surrenderNobles(tgt, GS.getState())') >= 0);
ok('产物登用页按组取名额并置灰诸侯', html.indexOf('Q = CFG.TALENT.recruitGroups') >= 0 && html.indexOf("tier === 'noble' ? MIL.nodeName(T.nobleSeat(g))") >= 0);
ok('产物内联诸侯放行判定与界面同源',
  html.indexOf('function seatHeldBy(g, factionId, state)') >= 0 &&
  html.indexOf('if (isNoble(g) && !seatHeldBy(g, faction.id, state))') >= 0 &&
  html.indexOf('T.seatHeldBy(g, f.id, st)') >= 0);
ok('产物帮助栏含诸侯放行例外与派生释义',
  html.indexOf('城已归我邦则随土待登用') >= 0 && html.indexOf('贤才＝在野文臣谋士') >= 0 &&
  html.indexOf('仅当该城已归我邦时才退回普通登用') >= 0);

ok('产物内联势力名单源与渲染后的分层说明', html.indexOf('FAC_NAMES = CFG.FACTIONS.reduce') >= 0 &&
  /<b>归属分层<\/b>/.test(html) &&
  html.indexOf(CFG.TALENT.tiers.map(function (k) { return CFG.TALENT.tierLabels[k] + ' ' + CFG.TALENT.recruitGroups[k]; }).join(' / ')) >= 0 &&
  /张鲁（据 汉中） \/ 刘璋（据 成都）/.test(html) && html.indexOf('同相性再 +' + R.compatLoyalty) >= 0);

console.log('\n========================================');
console.log('  ' + (fail === 0 ? 'ALL PASS' : 'HAS FAILURES') + '  pass=' + pass + '  fail=' + fail);
console.log('========================================');
process.exit(fail === 0 ? 0 : 1);
