/**
 * Wave 3 子批③ 外交系统全验证（Node 纯逻辑，无 DOM）
 * 用法：node tools/verify-diplomacy.js  （在 sanguo 目录下执行）
 * 覆盖：DIPLOMACY 配置与开局矩阵 → 五种动作（宣战/停战/赠礼/结盟/请兵）的门槛、代价与状态迁移
 *      → 被动钩子（夺城/挖角扣关系、背盟直落 betraySet）→ 挖角与外交的端到端联动
 *      → AI 攻打加权与请兵焦点 → 存档不升版 + 旧档补默认 + 关系往返 → 视图与构建接线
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
require('../js/systems/diplomacy.js');
require('../js/clock.js');

var CFG = global.GameConfig, GS = global.GameState, CMD = global.Command, DP = global.Diplomacy, TL = global.Talent;
var D = CFG.DIPLOMACY, R = CFG.TALENT.recruit;
var pass = 0, fail = 0, cur = '';

function section(name) { cur = name; console.log('\n=== ' + name + ' ==='); }
function ok(desc, cond, extra) {
  if (cond) { pass++; console.log('  PASS  ' + desc + (extra ? '  [' + extra + ']' : '')); }
  else { fail++; console.log('  FAIL  ' + desc + (extra ? '  [' + extra + ']' : '')); }
}
function eq(desc, a, b) { ok(desc, a === b, '实际 ' + JSON.stringify(a) + ' / 期望 ' + JSON.stringify(b)); }
function readSrc(rel) { return require('fs').readFileSync(require('path').join(__dirname, '..', rel), 'utf8'); }
function fresh(id) { return GS.createInitialState(id || 'wei'); }
function f(id) { return GS.factionById(id); }
function lastLog() { var l = GS.getState().log; return l[l.length - 1] || ''; }
function rich(x) { if (x) x.gold = 500000; return x; }
function decree() { return f('wei').decreePoints; }
function hasLog(kw) { return GS.getState().log.some(function (t) { return t.indexOf(kw) >= 0; }); }

// ---------------------------------------------------------------- 1. 配置层
section('1. DIPLOMACY 分区（CFG.DIPLOMACY）');
['min', 'max', 'init', 'warBelow', 'allyMin', 'warSet', 'allySet', 'betraySet', 'truceSet',
  'truceDays', 'focusDays', 'captureDrop', 'poachDrop', 'cost', 'gain', 'aiWeight', 'focusBoost'].forEach(function (k) {
    ok('  含键 ' + k, D[k] !== undefined);
  });
eq('配置分区数含 DIPLOMACY/SCOUT/TECH 共 25', Object.keys(CFG).length, 25);
eq('开局态势覆盖全部势力对', Object.keys(D.init).length, CFG.FACTIONS.length * (CFG.FACTIONS.length - 1) / 2);
ok('三对初始值全在阈值区间内', Object.keys(D.init).every(function (k) { return D.init[k] > D.min && D.init[k] < D.max; }));
ok('初始值全部高于挖角敌对线（子批①② 基线零漂移）',
  Object.keys(D.init).every(function (k) { return D.init[k] > R.hostileBelow; }),
  Object.keys(D.init).map(function (k) { return k + '=' + D.init[k]; }).join(' '));
eq('敌对线与人才口径同值', D.warBelow, R.hostileBelow);
ok('阈值序：betraySet < warSet ≤ warBelow < truceSet < allyMin < allySet ≤ max',
  D.betraySet < D.warSet && D.warSet <= D.warBelow && D.warBelow < D.truceSet &&
  D.truceSet < D.allyMin && D.allyMin < D.allySet && D.allySet <= D.max);
ok('占领与挖角只降关系、赠礼只升关系', D.captureDrop < 0 && D.poachDrop < 0 && D.gain.gift > 0);
eq('外交政令点消耗取 DECREE.costs', CMD.costOf('diplomacy'), CFG.DECREE.costs.diplomacy);
ok('OPS.diplomacy 已开放（不再有 wave 占位）',
  CFG.OPS.filter(function (o) { return o.type === 'diplomacy'; })[0].enable === true &&
  !CFG.OPS.filter(function (o) { return o.type === 'diplomacy'; })[0].wave);
ok('WAVE_TEXT 已无待开放波次文案（仅剩侦察走 hint）', Object.keys(CFG.WAVE_TEXT).length === 0 &&
  CFG.OPS.filter(function (o) { return !o.enable; }).every(function (o) { return !!o.hint; }));

// ---------------------------------------------------------------- 2. 开局矩阵
section('2. 开局关系矩阵（对称、双向同值）');
fresh('wei');
eq('魏→蜀 = 配置基线', DP.rel('wei', 'shu'), D.init.wei_shu);
eq('蜀→魏 同值（对称写入）', DP.rel('shu', 'wei'), D.init.wei_shu);
eq('魏→吴 = 配置基线', DP.rel('wei', 'wu'), D.init.wei_wu);
eq('蜀→吴 = 配置基线', DP.rel('shu', 'wu'), D.init.shu_wu);
eq('自身关系恒 0', DP.rel('wei', 'wei'), 0);
eq('不存在的势力按中立 0', DP.rel('wei', 'nanman'), 0);
ok('开局三对均为中立（未越阈值）', ['wei_shu', 'wei_wu', 'shu_wu'].every(function (k) {
  var ab = k.split('_');
  return DP.statusOf(ab[0], ab[1]) === 'neutral';
}), DP.statusLabel('wei', 'shu') + '/' + DP.statusLabel('shu', 'wu'));
ok('每势力只记其余两家', Object.keys(f('wei').relations).length === 2 && f('wei').truces !== undefined);
eq('中立时 AI 攻打权重 = neutral', DP.attackWeight('wei', 'shu'), D.aiWeight.neutral);
eq('同一势力对自身权重 0', DP.attackWeight('wei', 'wei'), 0);
eq('状态标签取 STATUS_LABEL', DP.statusLabel('wei', 'shu'), DP.STATUS_LABEL.neutral);

// ---------------------------------------------------------------- 3. 指令入口与非法路径
section('3. Command 注册与非法入参');
fresh('wei'); rich(f('wei'));
var d0 = decree();
var rBad = CMD.issue('diplomacy', { target: 'shu' });
ok('缺 action → 拒绝且说明动作清单', !rBad.ok && /宣战/.test(rBad.msg), rBad.msg);
eq('  失败不扣政令点', decree(), d0);
ok('target 省略 → 拒绝', !CMD.issue('diplomacy', { action: 'war' }).ok);
ok('target = 自身 → 拒绝', !CMD.issue('diplomacy', { action: 'war', target: 'wei' }).ok);
ok('target 不存在 → 拒绝', !CMD.issue('diplomacy', { action: 'war', target: 'nanman' }).ok);
eq('  仍不扣点', decree(), d0);
f('wei').decreePoints = 0;
var rPoor = CMD.issue('diplomacy', { action: 'war', target: 'shu' });
ok('政令点不足 → 拒绝且不落关系', !rPoor.ok && DP.rel('wei', 'shu') === D.init.wei_shu, rPoor.msg);
f('wei').decreePoints = 10;

// ---------------------------------------------------------------- 4. 宣战
section('4. 宣战（war）');
fresh('wei'); rich(f('wei'));
d0 = decree();
var rw = CMD.issue('diplomacy', { action: 'war', target: 'shu' });
ok('中立即可宣战', rw.ok && rw.action === 'war', rw.msg);
eq('  关系定为 warSet', DP.rel('wei', 'shu'), D.warSet);
eq('  双向同值', DP.rel('shu', 'wei'), D.warSet);
eq('  状态 = 交兵', DP.statusOf('wei', 'shu'), 'war');
eq('  扣 1 政令点', decree(), d0 - 1);
ok('  日志带日数与双方势力名', /宣战/.test(lastLog()) && lastLog().indexOf('第 1 日') === 0, lastLog());
var rw2 = CMD.issue('diplomacy', { action: 'war', target: 'shu' });
ok('已交兵再宣战 → 拒绝', !rw2.ok && /已/.test(rw2.msg), rw2.msg);
eq('  拒绝不退政令点', decree(), d0 - 1);
ok('  拒绝不改关系', DP.rel('wei', 'shu') === D.warSet);

// ---------------------------------------------------------------- 5. 停战
section('5. 停战（truce）');
fresh('wei'); rich(f('wei'));
ok('未交兵不可停战', !CMD.issue('diplomacy', { action: 'truce', target: 'shu' }).ok);
CMD.issue('diplomacy', { action: 'war', target: 'shu' });
var g0 = f('wei').gold;
var rt = CMD.issue('diplomacy', { action: 'truce', target: 'shu' });
ok('交兵中可议和', rt.ok, rt.msg);
eq('  关系回到 truceSet', DP.rel('wei', 'shu'), D.truceSet);
eq('  状态 = 停战', DP.statusOf('wei', 'shu'), 'truce');
eq('  停战到期日 = 当日 + truceDays', f('wei').truces.shu, GS.getState().clock.day + D.truceDays);
eq('  双向写入到期日', f('shu').truces.wei, f('wei').truces.shu);
eq('  扣 truceGold', g0 - f('wei').gold, D.cost.truceGold);
eq('  剩余日数', DP.truceLeft('wei', 'shu'), D.truceDays);
var rt2 = CMD.issue('diplomacy', { action: 'truce', target: 'shu' });
ok('停战期内无需再停战 → 拒绝', !rt2.ok, rt2.msg);
fresh('wei'); rich(f('wei'));
CMD.issue('diplomacy', { action: 'war', target: 'shu' });
GS.getState().clock.day = 1 + D.truceDays;      // 直接跳到期日，验证「读取时判定」无需每日结算
f('wei').truces.shu = 1 + D.truceDays; f('shu').truces.wei = 1 + D.truceDays;
ok('停战到期当日即失效（无需结算清理）', DP.truceLeft('wei', 'shu') === 0 && DP.statusOf('wei', 'shu') !== 'truce',
  'left=' + DP.truceLeft('wei', 'shu') + ' status=' + DP.statusOf('wei', 'shu'));

// ---------------------------------------------------------------- 6. 赠礼
section('6. 赠礼修好（gift）');
fresh('wei'); rich(f('wei'));
var r1 = CMD.issue('diplomacy', { action: 'gift', target: 'shu' });
ok('中立即可赠礼', r1.ok, r1.msg);
eq('  关系 +' + D.gain.gift, DP.rel('wei', 'shu'), D.init.wei_shu + D.gain.gift);
eq('  扣 giftGold', 500000 - f('wei').gold, D.cost.giftGold);
f('wei').gold = D.cost.giftGold - 1;
ok('金币不足 → 拒绝', !CMD.issue('diplomacy', { action: 'gift', target: 'shu' }).ok);
eq('  拒绝不扣关系', DP.rel('wei', 'shu'), D.init.wei_shu + D.gain.gift);
rich(f('wei'));
var n = 0, lastRel = DP.rel('wei', 'shu');
while (DP.rel('wei', 'shu') < D.allyMin && n < 20) {
  var rg = CMD.issue('diplomacy', { action: 'gift', target: 'shu' });
  if (!rg.ok) break;
  n++;
}
ok('连续赠礼可达结盟线', DP.rel('wei', 'shu') >= D.allyMin, n + ' 次：' + lastRel + ' → ' + DP.rel('wei', 'shu'));
eq('  到 allyMin 仍是中立（同盟线取 allySet）', DP.statusOf('wei', 'shu'), 'neutral');
var n2 = 0;
while (DP.rel('wei', 'shu') < D.allySet && n2 < 10) { if (!CMD.issue('diplomacy', { action: 'gift', target: 'shu' }).ok) break; n2++; }
ok('纯赠礼堆过同盟线同样算同盟（共 ' + (n + n2) + ' 次）', DP.statusOf('wei', 'shu') === 'ally', DP.rel('wei', 'shu') + '');
DP.setRel('wei', 'shu', D.max);
eq('关系封顶不越 max', DP.rel('wei', 'shu'), D.max);
DP.setRel('wei', 'shu', D.min - 50);
eq('关系下界不越 min', DP.rel('wei', 'shu'), D.min);

// ---------------------------------------------------------------- 7. 结盟
section('7. 结盟（alliance）');
fresh('wei'); rich(f('wei'));
var ra = CMD.issue('diplomacy', { action: 'alliance', target: 'shu' });
ok('未达阈值不可结盟', !ra.ok && /未达结盟线/.test(ra.msg), ra.msg);
eq('  关系未被改写', DP.rel('wei', 'shu'), D.init.wei_shu);
DP.setRel('wei', 'shu', D.allyMin - 1);
ok('差 1 点仍拒绝（阈值严格 ≥）', !CMD.issue('diplomacy', { action: 'alliance', target: 'shu' }).ok);
DP.setRel('wei', 'shu', D.allyMin);
var ra2 = CMD.issue('diplomacy', { action: 'alliance', target: 'shu' });
ok('达阈值即成盟', ra2.ok, ra2.msg);
eq('  关系定为 allySet', DP.rel('wei', 'shu'), D.allySet);
eq('  状态 = 同盟', DP.statusOf('wei', 'shu'), 'ally');
ok('  同盟后 AI 攻打权重 = 0', DP.attackWeight('wei', 'shu') === 0 && DP.attackWeight('shu', 'wei') === 0);
ok('  可用动作只剩请兵', DP.availableActions('wei', 'shu').join('') === 'request', DP.availableActions('wei', 'shu').join('/'));
ok('已同盟再结盟 → 拒绝', !CMD.issue('diplomacy', { action: 'alliance', target: 'shu' }).ok);
ok('同盟无需赠礼/停战（动作清单不再提供）', DP.availableActions('wei', 'shu').indexOf('gift') < 0);

// ---------------------------------------------------------------- 8. 请兵
section('8. 请求出兵（request）');
fresh('wei'); rich(f('wei'));
ok('非盟友不可请兵', !CMD.issue('diplomacy', { action: 'request', target: 'shu', foe: 'wu' }).ok);
DP.setRel('wei', 'shu', D.allySet);
ok('自身无交兵对象 → 无兵可请', !CMD.issue('diplomacy', { action: 'request', target: 'shu' }).ok);
DP.setRel('wei', 'wu', D.warSet);
var rq = CMD.issue('diplomacy', { action: 'request', target: 'shu' });
ok('自动推导唯一交兵对象为请攻目标', rq.ok && rq.foe === 'wu', rq.msg);
eq('  盟友拿到出兵焦点', f('shu').aiFocus.factionId, 'wu');
eq('  焦点到期日 = 当日 + focusDays', f('shu').aiFocus.until, GS.getState().clock.day + D.focusDays);
eq('  扣 requestGold', 500000 - f('wei').gold, D.cost.requestGold);
eq('  盟约 +' + D.gain.request, DP.rel('wei', 'shu'), D.allySet + D.gain.request);
eq('  焦点查询命中', DP.focusOf('shu').factionId, 'wu');
GS.getState().clock.day = f('shu').aiFocus.until;
ok('焦点过期即视为无（无需结算清理）', DP.focusOf('shu') === null);
f('shu').aiFocus = { factionId: 'wu', until: GS.getState().clock.day + 9 };
DP.setRel('shu', 'wu', D.allySet);
ok('盟友与目标本已同盟 → 请兵不成', !CMD.issue('diplomacy', { action: 'request', target: 'shu', foe: 'wu' }).ok);
DP.setRel('shu', 'wu', D.truceSet); f('shu').truces.wu = GS.getState().clock.day + 5; f('wu').truces.shu = GS.getState().clock.day + 5;
ok('盟友与目标停战中 → 请兵不成', !CMD.issue('diplomacy', { action: 'request', target: 'shu', foe: 'wu' }).ok);
f('wei').gold = D.cost.requestGold - 1;
ok('金币不足 → 拒绝请兵', !CMD.issue('diplomacy', { action: 'request', target: 'shu', foe: 'wu' }).ok);

// ---------------------------------------------------------------- 9. 背盟宣战
section('9. 背盟宣战（盟友之上宣战）');
fresh('wei'); rich(f('wei'));
DP.setRel('wei', 'shu', D.allySet);
var rb = CMD.issue('diplomacy', { action: 'war', target: 'shu' });
ok('可对盟友宣战（背盟）', rb.ok && rb.betrayed === true, rb.msg);
eq('  关系跌到 betraySet（比常规宣战更恶）', DP.rel('wei', 'shu'), D.betraySet);
ok('  低于 warBelow 即交兵', DP.statusOf('wei', 'shu') === 'war');
ok('  日志写明盟约作废', /盟约作废/.test(lastLog()), lastLog());
fresh('wei'); rich(f('wei'));
CMD.issue('diplomacy', { action: 'war', target: 'shu' });
CMD.issue('diplomacy', { action: 'truce', target: 'shu' });
eq('停战后关系为中立线', DP.statusOf('wei', 'shu'), 'truce');
CMD.issue('diplomacy', { action: 'war', target: 'shu' });
ok('撕约再宣战清空停战约定', !f('wei').truces.shu && DP.statusOf('wei', 'shu') === 'war', JSON.stringify(f('wei').truces));

// ---------------------------------------------------------------- 10. 夺城钩子
section('10. 夺城/夺关钩子（onCapture）');
fresh('wei'); rich(f('wei'));
var before = DP.rel('wei', 'shu');
var oc = DP.onCapture(GS.getState(), 'wei', 'shu');
eq('  夺他邦之城 → captureDrop', DP.rel('wei', 'shu'), before + D.captureDrop);
eq('  返回当前关系', oc.rel, before + D.captureDrop);
ok('  非盟友不算背盟', oc.betrayed === false);
ok('  日志写明邦交恶化', /邦交恶化/.test(lastLog()), lastLog());
eq('中立关隘（owner null）不涉邦交', DP.onCapture(GS.getState(), 'wei', null), null);
eq('自取己城不涉邦交', DP.onCapture(GS.getState(), 'wei', 'wei'), null);
fresh('wei'); rich(f('wei'));
DP.setRel('wei', 'shu', D.allySet);
var ocA = DP.onCapture(GS.getState(), 'wei', 'shu');
eq('夺盟邦之城即背盟 → betraySet', DP.rel('wei', 'shu'), D.betraySet);
ok('  标记 betrayed', ocA.betrayed === true);
eq('  背盟后 AI 权重按交兵计', DP.attackWeight('wei', 'shu'), D.aiWeight.war);
fresh('wei'); rich(f('wei'));
CMD.issue('diplomacy', { action: 'war', target: 'shu' });
CMD.issue('diplomacy', { action: 'truce', target: 'shu' });
DP.onCapture(GS.getState(), 'wei', 'shu');
ok('停战期内夺城 → 停战作废', !f('wei').truces.shu && !f('shu').truces.wei, JSON.stringify(f('wei').truces));
var mSrc = readSrc('js/systems/military.js');
ok('captureCity 在离任之后接外交钩子', /releaseCity\(tgt,[\s\S]{0,200}Diplomacy[\s\S]{0,120}onCapture\(GS\.getState\(\), u\.owner, defOwner\)/.test(mSrc));
ok('夺关走城原主归属判定（中立关不触发）', /if \(defPOwner && DPD && DPD\.onCapture\)/.test(mSrc));
ok('军事层不自行写关系（单点收口在 diplomacy）', !/relations\[[^\]]*\] =/.test(mSrc));

// ---------------------------------------------------------------- 11. 挖角钩子与联动
section('11. 挖角钩子（onPoach）与人才联动');
fresh('wei'); rich(f('wei'));
var pBefore = DP.rel('wei', 'shu');
DP.onPoach(GS.getState(), 'wei', 'shu');
eq('  挖角 → poachDrop', DP.rel('wei', 'shu'), pBefore + D.poachDrop);
ok('  日志写明邦交生隙', /邦交生隙/.test(lastLog()), lastLog());
eq('  自取己将无法触发', DP.onPoach(GS.getState(), 'wei', 'wei'), null);
// 端到端：宣战 → 跌破 hostileBelow → 招揽面板拒绝挖角
fresh('wei'); rich(f('wei'));
TL.setRng(function () { return 0; });
var alien = (GS.getState().generals || []).filter(function (g) { return g.factionId === 'shu'; })[0];
var srcCity = GS.getState().cities.filter(function (c) { return c.owner === 'wei'; })[0];
ok('测试前提：未交兵时允许挖角', TL.canRecruit(GS.getState(), f('wei'), alien, srcCity).ok,
  TL.canRecruit(GS.getState(), f('wei'), alien, srcCity).msg);
CMD.issue('diplomacy', { action: 'war', target: 'shu' });
var chkWar = TL.canRecruit(GS.getState(), f('wei'), alien, srcCity);
ok('宣战后（关系 ' + DP.rel('wei', 'shu') + ' < ' + R.hostileBelow + '）拒绝挖角', !chkWar.ok && /交恶/.test(chkWar.msg), chkWar.msg);
CMD.issue('diplomacy', { action: 'truce', target: 'shu' });
ok('停战把关系拉回可往来区间，挖角恢复', TL.canRecruit(GS.getState(), f('wei'), alien, srcCity).ok);
var pr = CMD.issue('talent', { cityId: srcCity.id, generalId: alien.id });
ok('登用他邦在任将成功', pr.ok && pr.gained === true, pr.msg);
eq('  成功即扣原主关系', DP.rel('wei', 'shu'), D.truceSet + D.poachDrop);
ok('  钩子在源文件里紧随里程碑通知', /Milestones[\s\S]{0,320}onPoach\(state, faction\.id, poachedFrom\)/.test(readSrc('js/systems/talent.js')));
ok('  仅在挖在任将时扣关系（在野将不涉邦交）', /if \(poachedFrom && DP/.test(readSrc('js/systems/talent.js')));
TL.setRng(Math.random);

// ---------------------------------------------------------------- 12. AI 决策接入
section('12. AI 攻打加权与用人');
fresh('wei'); rich(f('wei'));
DP.setRel('wei', 'shu', D.allySet);
eq('盟友权重 0（永不进目标池）', DP.attackWeight('wei', 'shu'), 0);
CMD.issue('diplomacy', { action: 'war', target: 'wu' });
CMD.issue('diplomacy', { action: 'truce', target: 'wu' });
eq('停战按 truce 权重打折', DP.attackWeight('wei', 'wu'), D.aiWeight.truce);
CMD.issue('diplomacy', { action: 'war', target: 'wu' });
eq('交兵权重高于中立', DP.attackWeight('wei', 'wu') > D.aiWeight.neutral, true);
eq('  且取 aiWeight.war', DP.attackWeight('wei', 'wu'), D.aiWeight.war);
ok('AI 权重表不含硬编码势力名', !/wei|shu|wu/.test(JSON.stringify(D.aiWeight)));
// Wave 6：AI 决策抽入 systems/ai.js，加权挑选改为评分制（收益−风险×邦交权重），断言改指 ai.js
var aiSrc = readSrc('js/systems/ai.js');
ok('扩张目标改走加权评分（不再随机取一）', /scoreOption\(state, self, o, troops, out\)/.test(aiSrc) &&
  !/targets\[Math\.floor/.test(aiSrc));
ok('盟友权重 0 直接出局（dipW 打折后不过线不出手）', /function dipW\(state, self, ownerId\)/.test(aiSrc) &&
  /x\.score < threshold/.test(aiSrc));
ok('中立关隘（无归属）仍可夺，权重 1', /if \(!DP \|\| !ownerId\) return 1;/.test(aiSrc));
ok('请兵焦点按 focusBoost 加权', /DP\.focusOf\(self\.id, state\)/.test(aiSrc) &&
  /DP\.PARAMS\.focusBoost \|\| 1\)/.test(aiSrc));
ok('Diplomacy 缺失时按中立权重处理（模块可摘）', /if \(!DP \|\| !ownerId\) return 1;/.test(aiSrc));
ok('发展期 AI 登用在野将（走同一 Command 入口）', /aiUseTalent\(state, self, mine, day, fn, TL\)/.test(aiSrc) && /issue\('talent', \{ cityId: pickCity\.id, generalId: pick\.id \}/.test(aiSrc));
ok('AI 任命受主维门槛约束（读 CFG.AI）', /postStats\[post\]\]\s*\|\|\s*0\) < \(ai\.talentStatMin/.test(aiSrc) && CFG.AI.talentStatMin > 0);
ok('AI 不绕过 Talent 判定（复用 canRecruit）', /TL\.canRecruit\(state, self, g, cands\[i\]\)/.test(aiSrc));
var cfgSrc = readSrc('js/game-config.js');
ok('focusDays 与 talentStatMin 由配置派生', /focusDays: \d+/.test(cfgSrc) && /talentStatMin: \d+/.test(cfgSrc));

// ---------------------------------------------------------------- 13. 存档兼容
section('13. 存档：不升版本 + 旧档补默认 + 关系往返');
eq('STATE_VERSION 仍为 5（补默认即可，无需拒绝旧档）', GS.STATE_VERSION, 5);
eq('STARTING.stateVersion 同步保持 5', CFG.STARTING.stateVersion, 5);
var old = {
  version: GS.STATE_VERSION,
  clock: { day: 30, speed: 1, paused: false, accumulator: 0 },
  factions: [
    { id: 'wei', name: '魏', isPlayer: true, gold: 1000, decreePoints: 5 },
    { id: 'shu', name: '蜀', isPlayer: false, gold: 1000, decreePoints: 5 },
    { id: 'wu', name: '吴', isPlayer: false, gold: 1000, decreePoints: 5 }
  ],
  cities: [{ id: 'luoyang', owner: 'wei', troops: 1000 }],
  armies: [], log: [], status: 'playing'
};
var back = GS.restoreState(old);
ok('旧档（无 relations/truces）可读', !!back);
eq('  按开局基线补关系矩阵', back.factions[0].relations.shu, D.init.wei_shu);
eq('  双向补齐', back.factions[1].relations.wei, D.init.wei_shu);
ok('  补空停战表', !!back.factions[0].truces);
eq('  已存关系不被覆盖', (function () {
  back.factions[0].relations.shu = -95;
  GS.restoreState(JSON.parse(JSON.stringify(back)));
  return f('wei').relations.shu;
})(), -95);
var memMap = {};
var ls = {
  getItem: function (k) { return Object.prototype.hasOwnProperty.call(memMap, k) ? memMap[k] : null; },
  setItem: function (k, v) { memMap[k] = String(v); },
  removeItem: function (k) { delete memMap[k]; }
};
global.GameSave.setBackend(ls);
fresh('wei'); rich(f('wei'));
CMD.issue('diplomacy', { action: 'war', target: 'shu' });
CMD.issue('diplomacy', { action: 'gift', target: 'wu' });
var keepRel = DP.rel('wei', 'shu'), keepGift = DP.rel('wei', 'wu');
ok('存档写入成功', global.GameSave.save(GS.getState()).ok);
fresh('wu');
var ld = global.GameSave.load();
ok('读档成功', ld.ok, ld.msg);
eq('  关系矩阵随档恢复', DP.rel('wei', 'shu'), keepRel);
eq('  赠礼结果随档恢复', DP.rel('wei', 'wu'), keepGift);
eq('  宣战标记为交兵态', DP.statusOf('wei', 'shu'), 'war');

// ---------------------------------------------------------------- 14. 无每日漂移（不动 11 步结算链）
section('14. 关系只在事件里变动（不新增每日结算步骤）');
var clockSrc = readSrc('js/clock.js');
ok('clock.js 不引用外交系统（未插结算步骤）', !/Diplomacy/.test(clockSrc));
fresh('wei'); rich(f('wei'));
var snap = JSON.stringify(GS.getState().factions.map(function (x) { return x.relations; }));
for (var day = 0; day < 60; day++) {
  GS.getState().clock.day++;
  CMD.settleDecree();
  global.Events.settleDay(GS.getState());
  global.Milestones.evaluate(GS.getState());
  global.Victory.evaluate(GS.getState());
}
eq('连续 60 日结算后关系矩阵逐位不变', JSON.stringify(GS.getState().factions.map(function (x) { return x.relations; })), snap);

// ---------------------------------------------------------------- 15. 面板与构建接线
section('15. 外交面板 / 构建与帮助接线');
var uiSrc = readSrc('js/view-ui.js');
ok('面板加载 diplomacy/scout 模块并纳入依赖守卫', /global\.Diplomacy/.test(uiSrc) && /!DP\b/.test(uiSrc) && /!SC\b/.test(uiSrc));
ok('外交与侦察按钮为势力级（不依赖选中城池）', /if \(op\.type === 'diplomacy' \|\| op\.type === 'scout'\) isPlayer = true/.test(uiSrc));
ok('面板渲染门放行外交', /activeOp === 'diplomacy' \|\|/.test(uiSrc));
ok('面板分支接 dipSection', /if \(op === 'diplomacy'\) return dipSection\(f\)/.test(uiSrc));
ok('面板动作用 data-dip 与 data-dip-target', /data-dip="' \+ a \+ '" data-dip-target="/.test(uiSrc));
ok('动作清单取 Diplomacy.availableActions（呈现与逻辑同源）', /DP\.availableActions\(pid, o\.id, s\)/.test(uiSrc));
ok('阈值/价目/权重全读配置，面板零裸数值', /DP\.PARAMS/.test(uiSrc) && /D\.cost\.(truceGold|giftGold|requestGold)/.test(uiSrc));
ok('请兵按钮带第三家目标 data-dip-foe', /data-dip-foe="' \+ foe \+ '"/.test(uiSrc));
ok('指令走 CMD.issue 并刷 HUD', /CMD\.issue\('diplomacy', \{/.test(uiSrc) && /global\.Prototype\.renderTopbar\(\); renderOpsPanel\(\)/.test(uiSrc));
ok('面板势力旗与地图同源（mountSprites 挂动画首帧）', /mountSprites\(detail, 2\)/.test(uiSrc));
var cssSrc = readSrc('css/prototype.css');
ok('外交面板样式齐备且旗帜硬边', /\.dip-row[\s\S]{0,400}\.dip-flag canvas\s*\{[^}]*image-rendering:\s*pixelated/.test(cssSrc));
ok('三态标签分色（交兵红/同盟林/停战金）', /\.dip-tag\.is-war[\s\S]{0,140}\.dip-tag\.is-ally[\s\S]{0,140}\.dip-tag\.is-truce/.test(cssSrc));
var buildSrc = readSrc('tools/build-index.js');
ok('build-index 登记并内联 diplomacy/scout/ai/tech 模块', /read\('js\/systems\/diplomacy\.js'\)/.test(buildSrc) && /jsDiplomacy \+ '\\n' \+ jsScout \+ '\\n' \+ jsAI \+ '\\n' \+ jsTech \+ '\\n' \+ jsClock/.test(buildSrc));
ok('内联顺序注释含 talent 与 diplomacy', /systems\/talent[\s\S]{0,80}systems\/diplomacy/.test(buildSrc));
ok('帮助含外交章节且数值派生自配置', /外交 · 邦交态势/.test(buildSrc) && /DIP\.warBelow/.test(buildSrc) && /DIP\.aiWeight/.test(buildSrc));
ok('操作栏帮助把外交列为已开放', /<b>外交<\/b> ✅/.test(buildSrc));
ok('科技已开放（Wave 6 步骤③，无待开放残留）', !/科技将在后续版本开放/.test(buildSrc) && /GameConfig\.TECH/.test(buildSrc) && !/侦察 \/ 科技/.test(buildSrc) && !/外交 \/ 科技/.test(buildSrc));
var html = '';
try { html = readSrc('index.html'); } catch (e) { html = ''; }
ok('产物已重建并内联 Diplomacy 模块', html.indexOf('global.Diplomacy = {') >= 0);
ok('产物内联 DIPLOMACY 分区与钩子', html.indexOf('focusBoost:') >= 0 && html.indexOf('onCapture: onCapture') >= 0);
ok('产物含外交面板与动作委托', html.indexOf('dip-row') >= 0 && html.indexOf('data-dip-target') >= 0);
ok('产物含 AI 加权与用人两条链路（Wave 6 起在 systems/ai.js）', html.indexOf('function planAttack(state, self, phase)') >= 0 && html.indexOf('aiUseTalent(state, self, mine, day, fn, TL)') >= 0);
ok('产物帮助栏外交为已开放态', /<b>外交<\/b> ✅/.test(html));
ok('产物不再引用已删的 WAVE_TEXT 3 文案', html.indexOf("var WAVE_TEXT = { 3: '势力关系") < 0);
var dipHelp = html.slice(html.indexOf('外交 · 邦交态势'), html.indexOf('主菜单 · 存档与胜负'));
ok('外交帮助口径为生效才扣款（不与登用的即付口径混写）',
  dipHelp.indexOf('指令生效才扣') >= 0 && dipHelp.indexOf('无论成败即付') < 0);

console.log('\n----------------------------------------');
console.log('  Wave 3 子批③ 外交校验：' + (fail === 0 ? 'ALL PASS' : 'HAS FAILURES') + '  pass=' + pass + '  fail=' + fail);
console.log('----------------------------------------');
process.exit(fail === 0 ? 0 : 1);
