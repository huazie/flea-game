/**
 * 三国策略游戏 · 外交系统（Wave 3 子批③ · §3.7）
 * 依赖：game-config.js（DIPLOMACY 分区 / DECREE 消耗）、game-state.js、command.js
 * 职责：势力关系矩阵（−100~100，写回 GS.factions[].relations）+ 四类对外动作（宣战 / 停战 / 赠礼 / 结盟）
 *      + 请求盟友出兵（'diplomacy' 单指令多动作，政令点 1）+ 三个被动钩子（占领城池 onCapture、
 *        挖角在任将 onPoach、AI 攻打权重 attackWeight）。
 * 口径：
 *   - 交兵 / 停战 / 同盟一律由关系阈值与 truces 到期日派生，不另存标志位，也不新增每日结算步骤；
 *   - 关系上升只有「赠礼」一条通道（宣战、占领、挖角只会让关系下降），否则同盟永远不可达；
 *   - 背盟不是一条指令，而是「攻打盟友的城」这个动作本身——onCapture 把关系一步打到 betraySet；
 *   - 一切改状态仍经 Command.issue 进入（本模块不扣政令点），金币在动作内部即时付。
 * 本文件无 DOM 依赖，可在 Node 中 require 做逻辑校验。
 */
(function (global) {
  'use strict';

  var CFG = global.GameConfig;
  var GS = global.GameState;
  var CMD = global.Command;
  if (!CFG || !GS || !CMD) throw new Error('game-config.js / game-state.js / command.js must load first');

  var D = CFG.DIPLOMACY;

  function fmt(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
  function pushLog(text) {
    var s = GS.getState();
    s.log.push(text);
    if (s.log.length > 12) s.log.shift();
  }
  function factionName(id) {
    var PA = global.PixelArt;
    return (id && PA && PA.FACTIONS[id] && PA.FACTIONS[id].name) || (id || '未知');
  }
  function findFaction(id, state) {
    var list = (state || GS.getState()).factions || [];
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }
  function clamp(v) { return Math.max(D.min, Math.min(D.max, v)); }

  // ---------- 关系读写（对称矩阵：一次写入两个方向，视图与 AI 读哪侧都同值） ----------
  function rel(a, b, state) {
    if (!a || !b || a === b) return 0;
    var f = findFaction(a, state);
    var v = f && f.relations ? f.relations[b] : null;
    return v == null ? 0 : v;
  }
  function setRel(a, b, v, state) {
    if (!a || !b || a === b) return;
    var fa = findFaction(a, state), fb = findFaction(b, state);
    if (!fa || !fb) return;
    var x = clamp(v);
    if (!fa.relations) fa.relations = {};
    if (!fb.relations) fb.relations = {};
    fa.relations[b] = x;
    fb.relations[a] = x;
  }
  function adjust(a, b, delta, state) { setRel(a, b, rel(a, b, state) + delta, state); }

  // ---------- 停战（到期日双向写入，读取时与当日比较，无需每日结算清理） ----------
  function truceLeft(a, b, state) {
    var s = state || GS.getState();
    var f = findFaction(a, s), o = findFaction(b, s);
    var mine = (f && f.truces && f.truces[b]) || 0;
    var theirs = (o && o.truces && o.truces[a]) || 0;
    var until = Math.min(mine, theirs);
    return until > s.clock.day ? until - s.clock.day : 0;
  }
  function setTruce(a, b, until, state) {
    var fa = findFaction(a, state), fb = findFaction(b, state);
    if (fa && !fa.truces) fa.truces = {};
    if (fb && !fb.truces) fb.truces = {};
    if (fa) fa.truces[b] = until;
    if (fb) fb.truces[a] = until;
  }
  function clearTruce(a, b, state) {
    var fa = findFaction(a, state), fb = findFaction(b, state);
    if (fa && fa.truces) delete fa.truces[b];
    if (fb && fb.truces) delete fb.truces[a];
  }

  /** 状态键：none（自身/无效）/ ally / war / truce / neutral —— 面板、AI 权重、帮助文案同源
   *  同盟态取 allySet（结盟礼成值）：allyMin 只是「可请盟」的门槛，光靠赠礼堆到 allySet 以上同样算同盟 */
  var STATUS_LABEL = { none: '—', war: '交兵', truce: '停战', ally: '同盟', neutral: '中立' };
  function statusOf(a, b, state) {
    if (!a || !b || a === b) return 'none';
    var r = rel(a, b, state);
    if (r >= D.allySet) return 'ally';
    if (r <= D.warBelow) return 'war';
    if (truceLeft(a, b, state) > 0) return 'truce';
    return 'neutral';
  }
  function statusLabel(a, b, state) { return STATUS_LABEL[statusOf(a, b, state)]; }
  function isAtWar(a, b, state) { return statusOf(a, b, state) === 'war'; }
  function isAlly(a, b, state) { return statusOf(a, b, state) === 'ally'; }
  function isTruce(a, b, state) { return statusOf(a, b, state) === 'truce'; }

  /** AI 攻打权重：同盟 = 0（永不进目标池）、停战 打折、交兵 加权 */
  function attackWeight(a, b, state) {
    var st = statusOf(a, b, state);
    if (st === 'none') return 0;
    return D.aiWeight[st] != null ? D.aiWeight[st] : D.aiWeight.neutral;
  }

  function broadcast(ids, op, state) {
    (ids || []).forEach(function (id) {
      GS.emit('faction:changed', { id: id, diplomacy: true, op: op });
    });
    GS.emit('diplomacy:changed', { op: op, a: (ids || [])[0], b: (ids || [])[1], day: (state || GS.getState()).clock.day });
  }
  function pair(a, b) { return [a, b]; }

  // ---------- 对外动作（Command 'diplomacy'）----------
  function targetCheck(self, params) {
    var t = params.target;
    if (!t) return { ok: false, msg: '未指定外交对象' };
    if (t === self.id) return { ok: false, msg: '不能对自己外交' };
    if (!findFaction(t)) return { ok: false, msg: '势力不存在：' + t };
    return { ok: true, target: t };
  }

  /** 宣战：从和平进入交兵（同盟之上即背盟，关系一步打到 betraySet） */
  function declareWar(state, params, self) {
    var chk = targetCheck(self, params);
    if (!chk.ok) return chk;
    var t = chk.target, st = statusOf(self.id, t, state);
    if (st === 'war') return { ok: false, msg: '已与 ' + factionName(t) + ' 交兵' };
    var betray = st === 'ally';
    setRel(self.id, t, betray ? D.betraySet : D.warSet, state);
    clearTruce(self.id, t, state);
    var day = state.clock.day;
    pushLog('第 ' + day + ' 日 · ' + factionName(self.id) + ' 对 ' + factionName(t) + ' ' +
      (betray ? '撕盟宣战（关系 ' + rel(self.id, t, state) + '，盟约作废）' : '宣战（关系 ' + rel(self.id, t, state) + '）'));
    broadcast(pair(self.id, t), 'war', state);
    return { ok: true, action: 'war', rel: rel(self.id, t, state), betrayed: betray,
      msg: (betray ? '背盟宣战 ' : '已对 ' + factionName(t) + ' 宣战，关系跌至 ') + rel(self.id, t, state) };
  }

  /** 停战：向交兵对象求和，花钱买关系回中立并约定 truceDays 日不犯 */
  function makeTruce(state, params, self) {
    var chk = targetCheck(self, params);
    if (!chk.ok) return chk;
    var t = chk.target;
    if (statusOf(self.id, t, state) !== 'war') return { ok: false, msg: '与 ' + factionName(t) + ' 并未交兵，无需停战' };
    var cost = D.cost.truceGold;
    if (self.gold < cost) return { ok: false, msg: '金币不足（议和需 ' + fmt(cost) + '，现有 ' + fmt(self.gold) + '）' };
    self.gold -= cost;
    var until = state.clock.day + D.truceDays;
    setTruce(self.id, t, until, state);
    setRel(self.id, t, D.truceSet, state);
    pushLog('第 ' + state.clock.day + ' 日 · ' + factionName(self.id) + ' 与 ' + factionName(t) +
      ' 议和（−' + fmt(cost) + ' 金，关系回 ' + D.truceSet + '，停战至第 ' + until + ' 日）');
    broadcast(pair(self.id, t), 'truce', state);
    return { ok: true, action: 'truce', cost: cost, until: until, rel: D.truceSet,
      msg: '与 ' + factionName(t) + ' 停战至第 ' + until + ' 日（−' + fmt(cost) + ' 金）' };
  }

  /** 赠礼修好：关系唯一的上行通道，累到 allyMin 才可结盟 */
  function sendGift(state, params, self) {
    var chk = targetCheck(self, params);
    if (!chk.ok) return chk;
    var t = chk.target;
    if (statusOf(self.id, t, state) === 'ally') return { ok: false, msg: '已与 ' + factionName(t) + ' 同盟' };
    var cost = D.cost.giftGold;
    if (self.gold < cost) return { ok: false, msg: '金币不足（赠礼需 ' + fmt(cost) + '，现有 ' + fmt(self.gold) + '）' };
    self.gold -= cost;
    var before = rel(self.id, t, state);
    adjust(self.id, t, D.gain.gift, state);
    var after = rel(self.id, t, state);
    pushLog('第 ' + state.clock.day + ' 日 · ' + factionName(self.id) + ' 赠 ' + factionName(t) +
      ' 金帛（−' + fmt(cost) + '，关系 ' + before + ' → ' + after + '）');
    broadcast(pair(self.id, t), 'gift', state);
    return { ok: true, action: 'gift', cost: cost, rel: after, reachAlly: after >= D.allyMin,
      msg: '与 ' + factionName(t) + ' 关系 ' + before + ' → ' + after + '（−' + fmt(cost) + ' 金）' +
        (after >= D.allyMin ? '，已可结盟' : '') };
  }

  /** 结盟：关系达阈值方可，成盟后双方 AI 互不攻击 */
  function makeAlliance(state, params, self) {
    var chk = targetCheck(self, params);
    if (!chk.ok) return chk;
    var t = chk.target, st = statusOf(self.id, t, state);
    if (st === 'ally') return { ok: false, msg: '已与 ' + factionName(t) + ' 同盟' };
    var r = rel(self.id, t, state);
    if (r < D.allyMin) {
      return { ok: false, msg: '与 ' + factionName(t) + ' 关系 ' + r + '，未达结盟线 ' + D.allyMin + '（可先赠礼修好）' };
    }
    setRel(self.id, t, D.allySet, state);
    clearTruce(self.id, t, state);
    pushLog('第 ' + state.clock.day + ' 日 · ' + factionName(self.id) + ' 与 ' + factionName(t) +
      ' 结盟（关系 ' + D.allySet + '，互不攻击、可请兵）');
    broadcast(pair(self.id, t), 'alliance', state);
    return { ok: true, action: 'alliance', rel: D.allySet,
      msg: '与 ' + factionName(t) + ' 结盟（关系 ' + D.allySet + '）' };
  }

  /** 请求盟友出兵：给盟友挂 aiFocus，扩张期优先打这个目标（复用 Wave 2 出兵入口） */
  function requestAttack(state, params, self) {
    var chk = targetCheck(self, params);
    if (!chk.ok) return chk;
    var t = chk.target;
    if (statusOf(self.id, t, state) !== 'ally') return { ok: false, msg: '未与 ' + factionName(t) + ' 同盟，不可请兵' };
    var foe = params.foe;
    if (!foe) {
      var wars = (state.factions || []).filter(function (o) {
        return o.id !== self.id && o.id !== t && isAtWar(self.id, o.id, state);
      });
      foe = wars.length === 1 ? wars[0].id : null;
      if (!foe) return { ok: false, msg: wars.length ? '请先在面板选定请攻目标' : '当前无交兵对象，无兵可请' };
    }
    if (foe === t) return { ok: false, msg: '不能请盟友攻打自己' };
    if (!findFaction(foe, state)) return { ok: false, msg: '势力不存在：' + foe };
    if (isAlly(t, foe, state) || isTruce(t, foe, state)) {
      return { ok: false, msg: factionName(t) + ' 与 ' + factionName(foe) + ' 并无战事，请兵不成' };
    }
    var cost = D.cost.requestGold;
    if (self.gold < cost) return { ok: false, msg: '金币不足（请兵需 ' + fmt(cost) + '，现有 ' + fmt(self.gold) + '）' };
    self.gold -= cost;
    var ally = findFaction(t, state);
    ally.aiFocus = { factionId: foe, until: state.clock.day + D.focusDays };
    adjust(self.id, t, D.gain.request, state);
    pushLog('第 ' + state.clock.day + ' 日 · ' + factionName(self.id) + ' 致书 ' + factionName(t) +
      ' 请攻 ' + factionName(foe) + '（−' + fmt(cost) + '，盟约 ' + rel(self.id, t, state) + '，第 ' + ally.aiFocus.until + ' 日前有效）');
    broadcast(pair(self.id, t), 'request', state);
    return { ok: true, action: 'request', cost: cost, foe: foe, until: ally.aiFocus.until,
      msg: factionName(t) + ' 允诺出兵 ' + factionName(foe) + '（第 ' + ally.aiFocus.until + ' 日前）' };
  }

  var ACTIONS = {
    war: declareWar, truce: makeTruce, gift: sendGift, alliance: makeAlliance, request: requestAttack
  };
  var ACTION_LABEL = { war: '宣战', truce: '停战', gift: '赠礼', alliance: '结盟', request: '请兵' };

  /** AI 可用的动作清单（按当前态势决定该不该发指令，与面板按钮同源） */
  function availableActions(a, b, state) {
    var st = statusOf(a, b, state);
    if (st === 'none') return [];
    if (st === 'war') return ['truce'];
    if (st === 'ally') return ['request'];
    return ['gift', 'war', 'alliance'];
  }

  CMD.register('diplomacy', function (state, params, faction) {
    var h = ACTIONS[params && params.action];
    if (!h) return { ok: false, msg: '外交指令无效（宣战 / 停战 / 赠礼 / 结盟 / 请兵）' };
    return h(state, params, faction);
  });

  // ---------- 被动钩子 ----------
  /** 城池/关隘易主：夺盟邦之城即背盟，夺他邦之城关系下滑，停战一律作废 */
  function onCapture(state, captorId, ownerId) {
    if (!state || !captorId || !ownerId || captorId === ownerId) return null;
    var st = statusOf(captorId, ownerId, state);
    var before = rel(captorId, ownerId, state);
    if (st === 'ally') setRel(captorId, ownerId, D.betraySet, state);
    else setRel(captorId, ownerId, before + D.captureDrop, state);
    if (st === 'truce') clearTruce(captorId, ownerId, state);
    var broke = st === 'ally' || st === 'truce';
    pushLog('第 ' + state.clock.day + ' 日 · ' + factionName(captorId) + ' 夺 ' + factionName(ownerId) + ' 之城，' +
      (broke ? '盟约/停战作废' : '邦交恶化') + '（关系 ' + before + ' → ' + rel(captorId, ownerId, state) + '）');
    broadcast(pair(captorId, ownerId), 'capture', state);
    return { betrayed: st === 'ally', rel: rel(captorId, ownerId, state) };
  }

  /** 挖角他邦在任将：来人虽喜，邻邦恨你撬墙脚 */
  function onPoach(state, recruiterId, ownerId) {
    if (!state || !recruiterId || !ownerId || recruiterId === ownerId) return null;
    var before = rel(recruiterId, ownerId, state);
    adjust(recruiterId, ownerId, D.poachDrop, state);
    pushLog('第 ' + state.clock.day + ' 日 · ' + factionName(recruiterId) + ' 挖走 ' + factionName(ownerId) +
      ' 在任之将，邦交生隙（关系 ' + before + ' → ' + rel(recruiterId, ownerId, state) + '）');
    broadcast(pair(recruiterId, ownerId), 'poach', state);
    return { rel: rel(recruiterId, ownerId, state) };
  }

  /** AI 请兵焦点（过期即视为无焦点，无需结算清理） */
  function focusOf(factionId, state) {
    var s = state || GS.getState();
    var f = findFaction(factionId, s);
    if (!f || !f.aiFocus) return null;
    if (f.aiFocus.until <= s.clock.day) { f.aiFocus = null; return null; }
    if (statusOf(factionId, f.aiFocus.factionId, s) === 'ally') return null;
    return f.aiFocus;
  }

  global.Diplomacy = {
    PARAMS: D,
    STATUS_LABEL: STATUS_LABEL,
    ACTION_LABEL: ACTION_LABEL,
    rel: rel,
    setRel: setRel,
    statusOf: statusOf,
    statusLabel: statusLabel,
    isAtWar: isAtWar,
    isAlly: isAlly,
    isTruce: isTruce,
    truceLeft: truceLeft,
    attackWeight: attackWeight,
    availableActions: availableActions,
    focusOf: focusOf,
    onCapture: onCapture,
    onPoach: onPoach
  };
})(typeof window !== 'undefined' ? window : global);
