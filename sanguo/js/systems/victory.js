/**
 * 三国策略游戏 · 胜负判定系统（Wave 4 · victory）
 * 依赖：game-config.js（VICTORY 参数）、game-state.js（getState）
 * 职责：纯函数评估本局结果——写回 GS.status 并返回结论，不碰 DOM、不写日志（表现交装配层）。
 * 判定顺序（DEVELOPMENT-PLAN §4 Wave 4 步骤 2）：
 *   1) 玩家占据全部城池 → victory（一统）
 *   2) 玩家领地尽失     → defeat（覆灭）
 *   3) 到 VICTORY.dayLimit 日仍未分 → 按城池数定胜，最多者若为玩家则 victory，否则 defeat
 *      并列居首时依次比 VICTORY.tiebreak 次级指标（默认 兵力→金→粮），仍全并列判玩家落败（Wave 4 遗留③，2026-12-31）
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

  /** 次级指标取值（CFG.VICTORY.tiebreak 的键）：兵力=据城驻军+布防+在途军团，gold/food 直读势力账面 */
  function metricOf(s, f, key) {
    if (key === 'troops') {
      var t = 0;
      s.cities.forEach(function (c) {
        if (c.owner === f.id) t += (c.troops || 0) + (c.sentries || 0);
      });
      (s.armies || []).forEach(function (a) {
        if (a.owner === f.id) t += a.troops || 0;
      });
      return t;
    }
    return f[key] || 0;
  }

  /**
   * 并列居首者的次级指标裁决（纯函数，Wave 4 遗留③）：
   * 依 PARAMS.tiebreak 顺序收窄并列集，全并列返回 { winner: null }。
   * 返回 { winner: faction|null, level: '兵力'|null }，level 为定胜负的指标中文名。
   */
  function judgeTiebreak(s, tied) {
    var chain = PARAMS.tiebreak || ['troops', 'gold', 'food'];
    var names = PARAMS.tiebreakNames || {};
    var pool = tied.slice();
    for (var i = 0; i < chain.length; i++) {
      var key = chain[i];
      var best = -1;
      pool.forEach(function (f) {
        var v = metricOf(s, f, key);
        if (v > best) best = v;
      });
      pool = pool.filter(function (f) { return metricOf(s, f, key) === best; });
      if (pool.length === 1) return { winner: pool[0], level: names[key] || key };
    }
    return { winner: null, level: null };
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
      var topN = -1;
      s.factions.forEach(function (f) {
        var n = counts[f.id] || 0;
        if (n > topN) topN = n;
      });
      var tied = s.factions.filter(function (f) { return (counts[f.id] || 0) === topN; });
      var judge = judgeTiebreak(s, tied);
      if (tied.length === 1) {
        var lead = tied[0].name;
        if (tied[0].id === player.id) {
          return verdict('victory', 'daylimit', '第 ' + day + ' 日 · 期限已至，' + lead + ' 以 ' + topN + ' 城居首');
        }
        return verdict('defeat', 'daylimit', '第 ' + day + ' 日 · 期限已至，' + lead + ' 以 ' + topN + ' 城居首');
      }
      var names = tied.map(function (f) { return f.name; }).join('、');
      if (!judge.winner) {   // 次级指标仍全并列：判玩家落败（保守口径，见帮助层）
        return verdict('defeat', 'daylimit', '第 ' + day + ' 日 · 期限已至，' + names + ' 以 ' + topN + ' 城并列且各项不分，判 ' + pname + ' 落败');
      }
      var via = '按' + judge.level + '分胜负';
      if (judge.winner.id === player.id) {
        return verdict('victory', 'daylimit', '第 ' + day + ' 日 · 期限已至，' + names + ' 以 ' + topN + ' 城并列，' + via + '，' + judge.winner.name + ' 胜出');
      }
      return verdict('defeat', 'daylimit', '第 ' + day + ' 日 · 期限已至，' + names + ' 以 ' + topN + ' 城并列，' + via + '，' + judge.winner.name + ' 胜出');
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
    judgeTiebreak: judgeTiebreak,
    metricOf: metricOf,
    isEliminated: isEliminated
  };
})(typeof window !== 'undefined' ? window : global);
