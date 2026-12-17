/**
 * 三国策略游戏 · 政令点指令层（Wave 1）
 * 依赖：game-config.js（政令点参数）、game-state.js（GS.getState / emit / playerFaction / factionById）
 * 职责：所有指令（玩家与 AI）的统一入口 issue()——校验政令点、扣点、调度 system、emit；
 *       政令点按游戏日恢复（每 3 日 +1，上限 10，暂停不恢复）。
 * 原则（DEVELOPMENT-PLAN §3.3）：任何系统不得绕过本层直接改状态；AI 走同一入口。
 * 本文件无 DOM 依赖，可在 Node 中 require 做逻辑校验。
 */
(function (global) {
  'use strict';

  var CFG = global.GameConfig;
  var GS = global.GameState;
  if (!CFG || !GS) throw new Error('game-config.js / game-state.js must load first');

  // ---------- 可调参数（来自统一配置中心，便于调参） ----------
  var DECREE_MAX = CFG.DECREE.max;              // 政令点上限
  var RECOVER_EVERY_DAYS = CFG.DECREE.recoverEveryDays;  // 每 N 游戏日 +1
  var COSTS = CFG.DECREE.costs;                 // 各指令消耗；未登记的默认 1

  var systems = {};             // type -> function(state, params, faction) -> {ok, msg}

  /** 注册一个系统处理器（由 systems/*.js 调用） */
  function register(type, handler) {
    systems[type] = handler;
  }

  function costOf(type) {
    return COSTS[type] == null ? 1 : COSTS[type];
  }

  /**
   * 统一指令入口。factionId 省略时为玩家势力（AI 传入自身 id 走同一校验）。
   * 返回 { ok, msg, ...systemResult }；失败不扣点。
   */
  function issue(type, params, factionId) {
    var s = GS.getState();
    var f = factionId ? GS.factionById(factionId) : GS.playerFaction();
    params = params || {};
    if (!f) return { ok: false, msg: '势力不存在' };
    var handler = systems[type];
    if (!handler) return { ok: false, msg: '指令未开放：' + type };
    var cost = costOf(type);
    if (f.decreePoints < cost) {
      return { ok: false, msg: '政令点不足（需 ' + cost + '，现 ' + f.decreePoints + '）' };
    }
    // 先让 system 校验并结算；只有成功才扣点，避免非法指令白扣
    var result;
    try {
      result = handler(s, params, f) || {};
    } catch (e) {
      return { ok: false, msg: '指令执行异常：' + (e && e.message ? e.message : e) };
    }
    if (result.ok === false) return result;      // system 拒绝 → 不扣点
    f.decreePoints -= cost;
    GS.emit('faction:changed', { id: f.id, type: type });
    return result;
  }

  /**
   * 政令点恢复：挂到 Clock.settleDay 的 settleDecree 钩子。
   * settleDay 仅在未暂停时被调用，故 pause 不恢复的约束天然满足。
   */
  function settleDecree(s) {
    s = s || GS.getState();
    var changed = false;
    s.factions.forEach(function (f) {
      if (f.decreePoints >= DECREE_MAX) return;
      if (s.clock.day - f.lastDecreeDay >= RECOVER_EVERY_DAYS) {
        f.decreePoints = Math.min(DECREE_MAX, f.decreePoints + 1);
        f.lastDecreeDay = s.clock.day;
        changed = true;
      }
    });
    if (changed) GS.emit('faction:changed', { decree: true });
    return changed;
  }

  /** 距离下次恢复还剩几日（HUD 进度显示用） */
  function daysToRecover(f) {
    if (!f) return RECOVER_EVERY_DAYS;
    if (f.decreePoints >= DECREE_MAX) return 0;
    var elapsed = GS.getState().clock.day - f.lastDecreeDay;
    return Math.max(0, RECOVER_EVERY_DAYS - elapsed);
  }

  global.Command = {
    DECREE_MAX: DECREE_MAX,
    RECOVER_EVERY_DAYS: RECOVER_EVERY_DAYS,
    COSTS: COSTS,
    register: register,
    costOf: costOf,
    issue: issue,
    settleDecree: settleDecree,
    daysToRecover: daysToRecover
  };
})(typeof window !== 'undefined' ? window : global);
