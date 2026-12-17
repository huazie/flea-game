/**
 * 三国策略游戏 · 胜负判定系统（Wave 4 · victory）
 * 依赖：game-config.js（VICTORY 参数）、game-state.js（getState）
 * 职责：纯函数评估本局结果——写回 GS.status 并返回结论，不碰 DOM、不写日志（表现交装配层）。
 * 判定顺序（DEVELOPMENT-PLAN §4 Wave 4 步骤 2）：
 *   1) 玩家占据全部城池 → victory（一统）
 *   2) 玩家领地尽失     → defeat（覆灭）
 *   3) 到 VICTORY.dayLimit 日仍未分 → 按城池数定胜，最多者若为玩家则 victory，否则 defeat
 *      （并列时判 defeat，留待后续波次引入更细的次级指标）
 */
(function (global) {
  'use strict';

  var CFG = global.GameConfig;
  var GS = global.GameState;
  if (!CFG || !GS) throw new Error('game-config.js / game-state.js must load first');

  var PARAMS = CFG.VICTORY;

  /** 各势力城池数（含 null = 中立/无主） */
  function cityCounts(s) {
    var counts = {};
    s.cities.forEach(function (c) { counts[c.owner] = (counts[c.owner] || 0) + 1; });
    return counts;
  }

  /**
   * 评估并写回 state.status。已终局则原样返回，避免重复结算。
   * 返回 { status, reason, text, counts }；status='playing' 表示本局继续。
   */
  function evaluate(state) {
    var s = state || GS.getState();
    var counts = cityCounts(s);
    if (s.status !== 'playing') {
      return { status: s.status, reason: 'ended', text: '', counts: counts };
    }
    var player = null;
    for (var i = 0; i < s.factions.length; i++) if (s.factions[i].isPlayer) { player = s.factions[i]; break; }
    var day = s.clock.day;
    var own = player ? (counts[player.id] || 0) : 0;
    var pname = player ? player.name : '玩家';

    function verdict(status, reason, text) {
      s.status = status;
      return { status: status, reason: reason, text: text, counts: counts };
    }

    if (!player) return { status: 'playing', reason: 'no-player', text: '', counts: counts };
    if (own >= PARAMS.totalCities) {
      return verdict('victory', 'unify', '第 ' + day + ' 日 · ' + pname + ' 尽夺天下城池，一统中原！');
    }
    if (own === 0) {
      return verdict('defeat', 'eliminated', '第 ' + day + ' 日 · ' + pname + ' 领地尽失，玩家势力覆灭');
    }
    if (PARAMS.dayLimit && day >= PARAMS.dayLimit) {
      var best = null, bestN = -1;
      s.factions.forEach(function (f) {
        var n = counts[f.id] || 0;
        if (n > bestN) { bestN = n; best = f; }
      });
      var lead = best ? best.name : '—';
      if (best && best.id === player.id) {
        return verdict('victory', 'daylimit', '第 ' + day + ' 日 · 期限已至，' + lead + ' 以 ' + bestN + ' 城居首');
      }
      return verdict('defeat', 'daylimit', '第 ' + day + ' 日 · 期限已至，' + lead + ' 以 ' + bestN + ' 城居首');
    }
    return { status: 'playing', reason: '', text: '', counts: counts };
  }

  /** 势力是否已无城池（供覆灭播报） */
  function isEliminated(counts, factionId) {
    return (counts[factionId] || 0) === 0;
  }

  global.Victory = {
    PARAMS: PARAMS,
    evaluate: evaluate,
    cityCounts: cityCounts,
    isEliminated: isEliminated
  };
})(typeof window !== 'undefined' ? window : global);
