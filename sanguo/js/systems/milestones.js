/**
 * 三国策略游戏 · 霸业里程碑（Wave 5 · milestones，DEVELOPMENT-PLAN 立项第十章③）
 * 依赖：game-config.js（MILESTONES 链与奖励）、game-state.js
 * 职责：达成判定 + 达成奖励。两类判定入口：
 *      notify(kind, payload)  事件驱动（夺关 / 招将 / 设防击退），由 military.js 等系统在战果处调用；
 *      evaluate(state)        每日扫描（控制 N 城这类计数条件），由 Clock.settleMilestone 钩子调用。
 *      里程碑链只记玩家势力进度（state.milestones 为单链），AI 的同类战果不解锁玩家条目；
 *      解锁即按配置发小额奖励（金币入势力账本、政令点受上限夹取）、写日志并 emit('milestone:done')。
 * 对计划文件清单的有意偏离：§Wave 5「文件」只列 systems/events.js，本判定层单独成文件，
 *      避免 events.js 同时承担随机事件与进度链两套职责（详见计划 Wave 5 实施记录）。
 */
(function (global) {
  'use strict';

  var CFG = global.GameConfig;
  var GS = global.GameState;
  var GD = global.GameData;
  var PA = global.PixelArt;
  if (!CFG || !GS) throw new Error('game-config.js / game-state.js must load first');

  var DEFS = CFG.MILESTONES;

  function fmt(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
  function factionName(id) {
    return (PA && PA.FACTIONS[id] && PA.FACTIONS[id].name) || '中立';
  }
  function nodeName(id) {
    var c = GD.cityById(id), p = GD.passById(id);
    return (c && c.name) || (p && p.name) || id;
  }
  function pushLog(text) {
    var s = GS.getState();
    s.log.push(text);
    if (s.log.length > 12) s.log.shift();
  }

  function rowOf(s, id) {
    var list = s.milestones || [];
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }

  /** 解锁并发奖励；已达成或配置缺失返回 null */
  function unlock(def, note) {
    var s = GS.getState();
    if (!s || s.status !== 'playing') return null;
    var player = GS.playerFaction();
    if (!player) return null;
    var row = rowOf(s, def.id);
    if (!row || row.done) return null;
    row.done = true;
    var rew = def.reward || {};
    var parts = [];
    if (rew.gold) { player.gold += rew.gold; parts.push('+' + fmt(rew.gold) + ' 金'); }
    if (rew.decree) {
      var before = player.decreePoints || 0;
      player.decreePoints = Math.min(CFG.DECREE.max, before + rew.decree);
      if (player.decreePoints > before) parts.push('+' + (player.decreePoints - before) + ' 政令点');
    }
    var text = '霸业里程碑达成：' + def.text + (parts.length ? '（' + parts.join(' · ') + '）' : '');
    if (note) text += ' — ' + note;
    pushLog('第 ' + s.clock.day + ' 日 · ' + text);
    var payload = { id: def.id, text: def.text, reward: parts.join(' · '), note: note || '' };
    GS.emit('milestone:done', payload);
    if (rew.gold || rew.decree) GS.emit('faction:changed', { id: player.id, op: 'milestone' });
    return payload;
  }

  /**
   * 事件驱动判定：kind 与配置 MILESTONES[].kind 对齐。
   *   pass       → payload.passId 命中 target（如虎牢关）
   *   defendHold → 设防期间击退来攻（payload.cityId 为守方城）
   *   general    → Wave 3 招揽系统落地后 notify（当前链上该条自然保持未解锁）
   * 只认玩家势力的战果：payload.factionId 非玩家即忽略。
   */
  function notify(kind, payload) {
    var p = payload || {};
    var player = GS.playerFaction();
    if (!player) return [];
    if (p.factionId && p.factionId !== player.id) return [];
    var out = [];
    DEFS.forEach(function (def) {
      if (def.kind !== kind) return;
      if (kind === 'pass' && def.target && p.passId !== def.target) return;
      var note = kind === 'pass' ? nodeName(p.passId) + ' 已易主'
        : kind === 'defendHold' ? nodeName(p.cityId) + ' 设防退敌'
        : '';
      var r = unlock(def, note);
      if (r) out.push(r);
    });
    return out;
  }

  /** 每日扫描判定：计数类条件（控制 N 座城池）——挂 Clock.settleMilestone */
  function evaluate(state) {
    var s = state || GS.getState();
    var player = GS.playerFaction();
    if (!s || !player) return [];
    var owned = (s.cities || []).filter(function (c) { return c.owner === player.id; }).length;
    var out = [];
    DEFS.forEach(function (def) {
      if (def.kind !== 'cityCount') return;
      if (owned < (def.target || 0)) return;
      var r = unlock(def, '已据 ' + owned + ' 城');
      if (r) out.push(r);
    });
    return out;
  }

  /** 视图用：链表面板数据（含奖励文案与进度） */
  function list() {
    var s = GS.getState();
    return DEFS.map(function (def) {
      var row = rowOf(s, def.id) || { done: false };
      var rew = def.reward || {};
      var parts = [];
      if (rew.gold) parts.push(fmt(rew.gold) + ' 金');
      if (rew.decree) parts.push(rew.decree + ' 政令点');
      return { id: def.id, text: def.text, done: !!row.done, reward: parts.join(' + ') };
    });
  }

  function progress() {
    var arr = list();
    return { done: arr.filter(function (m) { return m.done; }).length, total: arr.length };
  }

  global.Milestones = {
    DEFS: DEFS,
    notify: notify,
    evaluate: evaluate,
    unlock: unlock,
    list: list,
    progress: progress
  };
})(typeof window !== 'undefined' ? window : global);
