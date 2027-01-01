/**
 * Wave 4 全验证（Node 纯逻辑，无 DOM）
 * 用法：node tools/verify-wave4.js  （在 sanguo/ 目录下执行）
 * 覆盖：开局选势力 → 存档层（GameSave 注入内存后端）→ 版本/结构校验 → 读档补默认 → 胜负判定三分支 → 开局节奏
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

var CFG = global.GameConfig, GS = global.GameState, Save = global.GameSave, Victory = global.Victory;
var pass = 0, fail = 0, cur = '';

function section(name) { cur = name; console.log('\n=== ' + name + ' ==='); }
function ok(desc, cond, extra) {
  if (cond) { pass++; console.log('  PASS  ' + desc + (extra ? '  [' + extra + ']' : '')); }
  else { fail++; console.log('  FAIL  ' + desc + (extra ? '  [' + extra + ']' : '')); }
}
function eq(desc, a, b) { ok(desc, a === b, '实际 ' + JSON.stringify(a) + ' / 期望 ' + JSON.stringify(b)); }

// 内存版 localStorage：验证存档层无需真实浏览器环境
function memBackend() {
  var map = {};
  return {
    getItem: function (k) { return Object.prototype.hasOwnProperty.call(map, k) ? map[k] : null; },
    setItem: function (k, v) { map[k] = String(v); },
    removeItem: function (k) { delete map[k]; },
    _dump: function () { return map; }
  };
}
function ownerCounts(s) {
  var c = {};
  s.cities.forEach(function (x) { c[x.owner] = (c[x.owner] || 0) + 1; });
  return c;
}
function claimCity(s, id, factionId) {
  s.cities.forEach(function (c) { if (c.id === id) c.owner = factionId; });
}

// ---------------------------------------------------------------- 1. 开局选势力
section('1. 主菜单开局：createInitialState(playerFactionId)');
var cfgCounts = {};
CFG.CITY_DEFS.forEach(function (c) { cfgCounts[c.owner] = (cfgCounts[c.owner] || 0) + 1; });
CFG.FACTIONS.forEach(function (f) {
  GS.createInitialState(f.id);
  var s = GS.getState();
  var pf = GS.playerFaction();
  ok('选 ' + f.name + ' 开局 → 玩家势力标记唯一', pf && pf.id === f.id, pf ? pf.id : 'null');
  var others = s.factions.filter(function (x) { return x.isPlayer && x.id !== f.id; });
  eq('  其余势力全部转为 AI', others.length, 0);
  eq('  金币按开局城汇总到势力账本', s.factions.filter(function (x) { return x.id === f.id; })[0].gold > 0, true);
  eq('  城池归属与配置一致', ownerCounts(s)[f.id], cfgCounts[f.id] || 0);
});
GS.createInitialState();
ok('省略参数沿用配置默认玩家势力', GS.playerFaction().id === CFG.FACTIONS.filter(function (f) { return f.isPlayer; })[0].id);
eq('跨局重开不污染状态：日数复位', GS.getState().clock.day, CFG.STARTING.day);
eq('跨局重开：status 复位', GS.getState().status, 'playing');

// ---------------------------------------------------------------- 2. 存档层往返
section('2. GameSave：存 → 读 往返');
var ls = memBackend();
Save.setBackend(ls);
var s = GS.createInitialState('shu');
s.clock.day = 45;
GS.playerFaction().gold = 12345;
claimCity(s, 'luoyang', 'shu');
for (var i = 0; i < 30; i++) s.log.push('日志' + i);
var r1 = Save.save(s);
ok('save 成功并带日数文案', r1.ok && /45/.test(r1.msg), r1.msg);
eq('落盘 key 来自配置', Object.keys(ls._dump())[0], CFG.STORAGE.key);
ok('exists() 为真', Save.exists());
var meta = Save.readMeta();
eq('readMeta.day', meta.day, 45);
eq('readMeta 玩家势力名', meta.playerFactionName, '蜀');
eq('readMeta.status', meta.status, 'playing');
eq('存档日志截断到 saveLogCap', JSON.parse(ls._dump()[CFG.STORAGE.key]).state.log.length, CFG.STORAGE.saveLogCap);

// 清掉运行态后读回，验证状态真的来自存档
var before = GS.getState();
before.clock.day = 999;
var r2 = Save.load();
ok('load 成功', r2.ok, r2.msg);
var s2 = GS.getState();
eq('读回日数 = 存档日数', s2.clock.day, 45);
eq('读回玩家势力 = 存档势力', GS.playerFaction().id, 'shu');
eq('读回金币 = 存档金币', GS.playerFaction().gold, 12345);
eq('读回城池易主（洛阳归蜀）', GS.cityById('luoyang').owner, 'shu');
eq('读回日志条数 = 截断后条数', s2.log.length, CFG.STORAGE.saveLogCap);
ok('读回对象是新实例（非常量引用）', s2 !== before);

// ---------------------------------------------------------------- 3. 版本与结构校验
section('3. 存档校验：版本不符 / 结构缺失 / 无存档');
var cur2 = GS.getState();
var raw = JSON.parse(ls._dump()[CFG.STORAGE.key]);
raw.version = GS.STATE_VERSION + 99;
ls.setItem(CFG.STORAGE.key, JSON.stringify(raw));
var r3 = Save.load();
ok('版本不符 → 拒绝', !r3.ok && r3.reason === 'incompatible', r3.msg);
eq('拒绝读取后运行状态未被替换', GS.getState(), cur2);

ls.setItem(CFG.STORAGE.key, JSON.stringify({ version: GS.STATE_VERSION, state: { clock: { day: 3 } } }));
var r4 = Save.load();
ok('结构缺失（无 factions/cities）→ 拒绝', !r4.ok && r4.reason === 'incompatible', r4.msg);
eq('  运行状态依旧未变', GS.getState(), cur2);

// readMeta 带兼容标记：主菜单不能拿读不出来的旧档冒充当前进度
raw.version = GS.STATE_VERSION;
ls.setItem(CFG.STORAGE.key, JSON.stringify(raw));
eq('版本相符 → readMeta().compatible 为真', Save.readMeta().compatible, true);
raw.version = GS.STATE_VERSION - 1;
ls.setItem(CFG.STORAGE.key, JSON.stringify(raw));
var metaOld = Save.readMeta();
ok('版本不符 → readMeta().compatible 为假（主菜单据此置灰「继续作战」）',
  metaOld.compatible === false && metaOld.day === 45, JSON.stringify(metaOld));
raw.version = GS.STATE_VERSION;
ls.setItem(CFG.STORAGE.key, JSON.stringify(raw));

// 落盘失败只返回结果不抛异常，由调用方如实提示（否则界面仍在报「已保存」）
var brokenLs = memBackend();
brokenLs.setItem = function () { throw new Error('QuotaExceeded'); };
Save.setBackend(brokenLs);
var rBad = Save.save(GS.getState());
ok('setItem 抛错 → save 返回 ok:false 并带原因', !rBad.ok && /QuotaExceeded/.test(rBad.msg), rBad.msg);
Save.setBackend(ls);

ls.setItem(CFG.STORAGE.key, '{not json');
ok('JSON 损坏 → readMeta 返回 null', Save.readMeta() === null);
var r5 = Save.load();
ok('JSON 损坏 → 拒绝读取', !r5.ok, r5.msg);

Save.clear();
ok('clear 后 exists() 为假', !Save.exists());
eq('无存档时 readMeta()', Save.readMeta(), null);
var r6 = Save.load();
ok('无存档时 load 报 missing', !r6.ok && r6.reason === 'missing', r6.msg);

// ---------------------------------------------------------------- 4. 读档补默认字段
section('4. restoreState：缺字段补默认（兼容更早存档结构）');
GS.createInitialState('wei');
var slim = {
  version: GS.STATE_VERSION,
  clock: { day: 12, speed: 2, paused: false },
  factions: [{ id: 'wei', name: '魏', isPlayer: true, gold: 100 }],
  cities: [{ id: 'luoyang', owner: 'wei', troops: 1000 }],
  armies: [], log: ['x'], status: 'playing'
};
var back = GS.restoreState(slim);
ok('restoreState 接受最小合法结构', !!back);
ok('补 passes', Array.isArray(back.passes));
ok('补 generals', Array.isArray(back.generals));
ok('补 milestones', Array.isArray(back.milestones) && back.milestones.length === CFG.MILESTONES.length);
ok('补 events', !!back.events && Array.isArray(back.events.pending));
ok('补 fog', !!back.fog && back.fog.enabled === false);
eq('补 clock.accumulator', typeof back.clock.accumulator, 'number');
ok('非法入参返回 null', GS.restoreState(null) === null && GS.restoreState({ clock: 1 }) === null);

// 4b 旧档缺城回填（v1.31 中立襄平入图）：18 城旧档读入补建第 19 城（中立初始态，不入任何账本）
var sold = JSON.parse(JSON.stringify(GS.createInitialState('wei')));
sold.cities = sold.cities.filter(function (c) { return c.id !== 'liaodong'; });
eq('测试前提：旧档 18 城', sold.cities.length, 18);
var sback = GS.restoreState(sold);
eq('读入后补齐为 19 城', sback.cities.length, CFG.CITY_DEFS.length);
var sdb = sback.cities.filter(function (c) { return c.id === 'liaodong'; })[0];
ok('补建城为中立初始态（owner=null / 驻军/粮 / 未围 / 无任职）',
  sdb && sdb.owner === null && sdb.troops > 0 && sdb.food > 0 && sdb.siege === null &&
  sdb.governorId === null && sdb.advisorId === null && sdb.commanderId === null);
eq('补建城不入任何势力账本（三家金币不受影响）',
  sback.factions.map(function (f) { return f.id + ':' + f.gold; }).join(','), sold.factions.map(function (f) { return f.id + ':' + f.gold; }).join(','));

// ---------------------------------------------------------------- 5. 胜负判定
section('5. Victory.evaluate：一统 / 覆灭 / 365 日限期');
var V = CFG.VICTORY;
ok('配置含 dayLimit 与 totalCities', V.dayLimit > 0 && V.totalCities === CFG.CITY_DEFS.length,
  'dayLimit=' + V.dayLimit + ' totalCities=' + V.totalCities);

// 5a 一统
var sv = GS.createInitialState('wei');
sv.cities.forEach(function (c) { c.owner = 'wei'; });
var rv = Victory.evaluate(sv);
eq('玩家占全部城池 → victory', rv.status, 'victory');
eq('  reason=unify', rv.reason, 'unify');
eq('  写回 state.status', sv.status, 'victory');
ok('  文案含日数与势力名', /1\s*日|第/.test(rv.text) && rv.text.indexOf('魏') >= 0, rv.text);

// 5b 覆灭
var sd = GS.createInitialState('wei');
sd.cities.forEach(function (c) { c.owner = c.owner === 'wei' ? 'shu' : c.owner; });
eq('测试前提：wei 已无城', ownerCounts(sd).wei, undefined);
var rd = Victory.evaluate(sd);
eq('玩家领地尽失 → defeat', rd.status, 'defeat');
eq('  reason=eliminated', rd.reason, 'eliminated');
ok('  isEliminated 判定', Victory.isEliminated(rd.counts, 'wei') && !Victory.isEliminated(rd.counts, 'shu'));

// 5c 期限已到，玩家城多（按城池数显式分配，不依赖总城数取模）
var sl = GS.createInitialState('wei');
sl.clock.day = V.dayLimit;
sl.cities.forEach(function (c, i) { c.owner = i < 9 ? 'wei' : (i < 12 ? 'shu' : 'wu'); });
var rl = Victory.evaluate(sl);
eq('到期且玩家居首 → victory', rl.status, 'victory');
eq('  reason=daylimit', rl.reason, 'daylimit');
ok('  文案含居首势力', rl.text.indexOf('魏') >= 0, rl.text);

// 5d 期限已到，AI 城多
var sa = GS.createInitialState('wei');
sa.clock.day = V.dayLimit;
sa.cities.forEach(function (c, i) { c.owner = i < 4 ? 'wei' : (i < 12 ? 'shu' : 'wu'); });
var ra = Victory.evaluate(sa);
eq('到期且 AI 居首 → defeat', ra.status, 'defeat');
eq('  reason=daylimit', ra.reason, 'daylimit');

// 5e 未到期且双方有城 → 继续
var sp = GS.createInitialState('wei');
sp.clock.day = V.dayLimit - 1;
var rp = Victory.evaluate(sp);
eq('未到期 → playing', rp.status, 'playing');
eq('  reason 空', rp.reason, '');
eq('  status 未被写坏', sp.status, 'playing');

// 5f 已终局不重复结算
var se = GS.createInitialState('wei');
se.status = 'defeat';
se.cities.forEach(function (c) { c.owner = 'wei'; });   // 即便满足一统条件也不改判
var re = Victory.evaluate(se);
eq('已终局原样返回', re.status, 'defeat');
eq('  reason=ended', re.reason, 'ended');
eq('  状态保持', se.status, 'defeat');

// 5g dayLimit=0 关闭限期判定
var oldLimit = V.dayLimit;
V.dayLimit = 0;
var sz = GS.createInitialState('wei');
sz.clock.day = 9999;
eq('dayLimit=0 → 不做限期判定', Victory.evaluate(sz).status, 'playing');
V.dayLimit = oldLimit;

// 5h 并列居首 → 次级指标链（Wave 4 遗留③：兵力→金→粮，2026-12-31）
section('5h. 限期并列居首：CFG.VICTORY.tiebreak 次级指标链');
eq('指标链默认 兵力→金→粮', V.tiebreak.join(','), 'troops,gold,food');
ok('指标中文名齐备', V.tiebreak.every(function (k) { return V.tiebreakNames[k]; }), JSON.stringify(V.tiebreakNames));
function seg(st, owner, from, to) {
  st.cities.forEach(function (c, i) { if (i >= from && i < to) c.owner = owner; });
}
function fac(st, id) {
  var arr = st.factions.filter(function (f) { return f.id === id; });
  return arr[0];
}
/* 5h-1 兵力定胜负：wei/shu 各 9 城并列，shu 驻军更厚 → 玩家落败 */
var st1 = GS.createInitialState('wei');
st1.clock.day = V.dayLimit;
seg(st1, 'wei', 0, 9); seg(st1, 'shu', 9, 18);
st1.cities.forEach(function (c) { c.troops = c.owner === 'shu' ? 200 : 100; });
var r1 = Victory.evaluate(st1);
eq('并列且 AI 兵力更厚 → defeat', r1.status, 'defeat');
eq('  reason=daylimit', r1.reason, 'daylimit');
ok('  文案写明按兵力分胜负与胜者', /并列/.test(r1.text) && /按兵力分胜负/.test(r1.text) && /蜀 胜出/.test(r1.text), r1.text);
/* 5h-2 玩家兵力更厚 → 胜 */
var st2 = GS.createInitialState('wei');
st2.clock.day = V.dayLimit;
seg(st2, 'wei', 0, 9); seg(st2, 'shu', 9, 18);
st2.cities.forEach(function (c) { c.troops = c.owner === 'wei' ? 300 : 100; });
var r2 = Victory.evaluate(st2);
eq('并列且玩家兵力更厚 → victory', r2.status, 'victory');
ok('  文案写明玩家胜出', /按兵力分胜负/.test(r2.text) && /魏 胜出/.test(r2.text), r2.text);
/* 5h-3 兵力也并列 → 金 定胜负 */
var st3 = GS.createInitialState('wei');
st3.clock.day = V.dayLimit;
seg(st3, 'wei', 0, 9); seg(st3, 'shu', 9, 18);
st3.cities.forEach(function (c) { c.troops = 150; });
fac(st3, 'wei').gold = 100; fac(st3, 'shu').gold = 5000;
var jt3 = Victory.judgeTiebreak(st3, [fac(st3, 'wei'), fac(st3, 'shu')]);
eq('兵力并列时落到金', jt3.level, '金');
eq('  金多者胜出', jt3.winner.id, 'shu');
var r3 = Victory.evaluate(st3);
eq('  全链判定 → defeat', r3.status, 'defeat');
ok('  文案写明按金分胜负', /按金分胜负/.test(r3.text) && /蜀 胜出/.test(r3.text), r3.text);
/* 5h-4 三项全并列 → 判玩家落败（保守口径） */
var st4 = GS.createInitialState('wei');
st4.clock.day = V.dayLimit;
seg(st4, 'wei', 0, 9); seg(st4, 'shu', 9, 18);
st4.cities.forEach(function (c) { c.troops = 150; });
fac(st4, 'wei').gold = fac(st4, 'shu').gold = 2000;
fac(st4, 'wei').food = fac(st4, 'shu').food = 3000;
var jt4 = Victory.judgeTiebreak(st4, [fac(st4, 'wei'), fac(st4, 'shu')]);
eq('全并列无胜者', jt4.winner, null);
var r4 = Victory.evaluate(st4);
eq('全并列 → defeat', r4.status, 'defeat');
ok('  文案写明各项不分', /各项不分/.test(r4.text), r4.text);
/* 5h-5 metricOf 口径：驻军+布防+在途军团同计 */
var st5 = GS.createInitialState('wei');
st5.cities.forEach(function (c) { c.troops = 0; c.sentries = 0; });
st5.armies.length = 0;
seg(st5, 'wei', 0, 2); st5.cities[0].troops = 100; st5.cities[0].sentries = 40;
st5.cities[1].troops = 60;
st5.armies.push({ owner: 'wei', troops: 55, from: 'a', to: 'b', eta: 1, phase: 'march' });
eq('metricOf.troops=驻军+布防+在途', Victory.metricOf(st5, fac(st5, 'wei'), 'troops'), 255);
/* 5h-6 帮助层与 Victory 同源（源码断言 + 产物内联） */
var fio = require('fs'), pth = require('path');
var biSrc = fio.readFileSync(pth.join(__dirname, 'build-index.js'), 'utf8');
ok('build-index 帮助文案派生 VICTORY.tiebreak', /VICTORY\.tiebreak\.map/.test(biSrc) && /VICT_TIEBREAK/.test(biSrc));
var prodSrc = fio.readFileSync(pth.join(__dirname, '..', 'index.html'), 'utf8');
ok('产物帮助行含次级指标链文案', prodSrc.indexOf('并列居首依次比兵力→金→粮') >= 0);

// ---------------------------------------------------------------- 6. 开局节奏（防回退）
section('6. 开局即流动 / AI 行动面（2026-12-14 体感修订）');
var fs = require('fs');
var mainSrc = fs.readFileSync(require('path').join(__dirname, '..', 'js', 'main.js'), 'utf8');
var aiSrc = fs.readFileSync(require('path').join(__dirname, '..', 'js', 'systems', 'ai.js'), 'utf8');
eq('开局不暂停：STARTING.paused', CFG.STARTING.paused, false);
eq('开局速度 1×', CFG.STARTING.speed, 1);
ok('AI 首次行动落在第 1~4 日', CFG.AI.initCooldownMin >= 1 &&
  CFG.AI.initCooldownMin + CFG.AI.initCooldownSpan <= 4,
  'cooldown=' + CFG.AI.initCooldownMin + '+rand(' + CFG.AI.initCooldownSpan + ')');
ok('帧 dt 限幅 ≥ 250ms（低帧率不拖慢时间）', CFG.CLOCK.frameDtCap >= 250, 'frameDtCap=' + CFG.CLOCK.frameDtCap);
ok('AI 无硬编码势力名单（选谁玩家其余两家自动行动）', CFG.AI.factions === undefined);
ok('AI.tick 遍历 state.factions（Wave 6 起 aiTick 抽入 systems/ai.js）',
  /function\s+tick\(state\)[\s\S]{0,400}state\.factions\.forEach/.test(aiSrc));
ok('AI.tick 按 isPlayer 跳过玩家', /function\s+tick\(state\)[\s\S]{0,400}if\s*\(\s*self\.isPlayer\s*\)\s*return/.test(aiSrc));
ok('main 只留 aiTickHook 转调（AI 决策不再住装配层）',
  /function\s+aiTickHook\(\)\s*\{\s*AI\.tick\(GS_STATE\)/.test(mainSrc));
eq('main.js 不再引用 ai.factions', /ai\.factions/.test(mainSrc), false);

// ---------------------------------------------------------------- 7. 势力旗与图例挂载（防空白方框回退）
section('7. 结算旗帜 / 帮助图例挂载（像素帧同源）');
require('../js/pixel-anim.js');
var PA = global.PixelArt, PAnim = global.PixelAnim;
var uiSrc = fs.readFileSync(require('path').join(__dirname, '..', 'js', 'view-ui.js'), 'utf8');
var helpSrc = fs.readFileSync(require('path').join(__dirname, '..', 'tools', 'build-index.js'), 'utf8');
eq('S 帧表确无 flag 键（旗帜只存在于动画帧）', PA.SPRITES.flag, undefined);
ok('ANIMS.flag 存在且按势力主色 P 上色', !!(PAnim.ANIMS.flag && PAnim.ANIMS.flag.frames.length),
  'frames=' + (PAnim.ANIMS.flag || {}).frames.length);
eq('不再用 makeCanvas 画不存在的 flag 帧', /makeCanvas\(\s*'flag'/.test(uiSrc), false);
ok('旗帜统一走 PixelAnim 首帧（主菜单/结算/HUD 同源）', /new\s+PAnim\.Animator\('flag'/.test(uiSrc));
ok('占位元素统一由 mountSprites 挂帧', /function\s+mountSprites[\s\S]{0,320}querySelectorAll\('\[data-sprite\]'\)/.test(uiSrc));
ok('结算层重建后先挂旗再开层', /res\.innerHTML[\s\S]{0,900}mountSprites\(res,\s*2\)[\s\S]{0,80}res\.classList\.add\('open'\)/.test(uiSrc));
ok('帮助层开局挂载图例', /getElementById\('helpMask'\)[\s\S]{0,120}mountSprites\(helpEl/.test(uiSrc));
// 帮助层每个 data-sprite 都必须有帧可画，否则就是一个空白方框
var spriteKeys = (helpSrc.match(/data-sprite="([a-z_]+)"/g) || []).map(function (m) { return m.slice(13, -1); });
var missing = spriteKeys.filter(function (k) { return k !== 'flag' && !PA.SPRITES[k]; });
ok('帮助图例 sprite 键全部有帧（flag 走动画分支）', missing.length === 0, '缺失 ' + missing.join(',') + ' / 共 ' + spriteKeys.length + ' 处');
var cssSrc = fs.readFileSync(require('path').join(__dirname, '..', 'css', 'prototype.css'), 'utf8');
ok('.rs-flag 有确定盒尺寸且像素硬边', /\.rs-flag canvas\s*\{[^}]*width:\s*32px[^}]*image-rendering:\s*pixelated/.test(cssSrc));

// ---------------------------------------------------------------- 8. 信息卡点空白关闭（2026-12-27 #45）
section('8. 信息卡点空白处默认关闭（点空白轻点收卡）');
ok('空白轻点清选区并回占位提示', /else if \(view\.selected\) \{[^\n]*\n\s*view\.selected = null;\s*renderCard\(\);/.test(mainSrc));
ok('清选区联动 selectHooks 收起派生面板', /selectHooks\.forEach\(function \(fn\) \{ fn\(null\); \}\)/.test(mainSrc));
ok('仅在非拖动轻点时触发（drag.moved 守卫在前）', /if \(drag && !drag\.moved\) \{[\s\S]{0,900}fn\(null\);/.test(mainSrc));
ok('无选区时空点不做多余渲染', /else if \(view\.selected\)/.test(mainSrc));
ok('命中节点仍走开卡分支（node 分支在前）', /if \(node\) \{\s*view\.selected = node; renderCard\(\);/.test(mainSrc));
ok('空白轻点收起整个悬浮面板（与右上角 × 同口径）', /fn\(null\);[\s\S]{0,200}cardWrap\.classList\.remove\('open'\)/.test(mainSrc));
ok('initFloat 开卡只响应非空选区（null 不再把面板钉住）', /setSelectHook\(function\(n\)\{if\(n\)open\(\);\}\)/.test(helpSrc));

// ---------------------------------------------------------------- 汇总
console.log('\n----------------------------------------');
console.log('Wave 4 校验：' + pass + ' PASS / ' + fail + ' FAIL');
process.exit(fail ? 1 : 0);
