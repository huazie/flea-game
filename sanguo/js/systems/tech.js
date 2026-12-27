/**
 * 三国策略游戏 · 科技研发系统（Wave 6 步骤③，DEVELOPMENT-PLAN §4 Wave 6）
 * 依赖：game-config.js（TECH 分区 + TALENT.effects.techSpeed 速度系数）
 * 职责：内政系/军事系各 2 级的自动研发推进与数值加成出口。
 * 口径：
 *   - 科技按势力独立：GS.state.tech[factionId] = { gov, war, govStart, warStart }（等级 0..2 + 本级开工日）；
 *   - 研发全自动（tick 每日推进）：本级耗时 = TECH.baseDays ×（1 − 该邦最高智力/100 × TALENT.effects.techSpeed），
 *     诸葛亮（智 100）较无谋士之邦快 20%；灭国势力不再研发（科技冻结在停摆那刻）；
 *   - 加成出口只有两个：govMult（金/粮产出 ×（1 + gov × govStep））、warMult（攻方战力与守方战力
 *     ×（1 + war × warStep）），由 prototype.settleEconomy 与 systems/military.js 的 atkOf/defenseOf 接入；
 *   - 本模块不写死任何数值，不碰 DOM；日志走 pushLog（scout 同法，上限 12 条）。
 */
(function (global) {
  'use strict';

  var CFG = global.GameConfig;

  // ---------- 日志（scout 同法：写 state.log，封顶 12 条） ----------
  function pushLog(state, text) {
    if (!state.log) return;
    state.log.push(text);
    if (state.log.length > 12) state.log.shift();
  }

  function factionName(state, fid) {
    for (var i = 0; i < (state.factions || []).length; i++) {
      if (state.factions[i].id === fid) return state.factions[i].name;
    }
    return fid;
  }

  // ---------- 状态存取 ----------
  function stateOf(state, fid) {
    return (state.tech && state.tech[fid]) || null;
  }
  /** 该邦是否仍在场上（至少据有一城）；无城即灭国，科技冻结 */
  function alive(state, fid) {
    var cs = state.cities || [];
    for (var i = 0; i < cs.length; i++) if (cs[i].owner === fid) return true;
    return false;
  }

  // ---------- 研发进度 ----------
  /** 该邦麾下最高智力（五维取 GENERALS.intelligence，麾下口径与 talent 同源：generals[].factionId） */
  function bestInt(state, fid) {
    var best = 0, gs = state.generals || [];
    for (var i = 0; i < gs.length; i++) {
      var g = gs[i];
      if (g.factionId === fid && (g.intelligence || 0) > best) best = g.intelligence;
    }
    return best;
  }
  /** 本级研发天数：基准天数 ×（1 − 最高智力/100 × techSpeed），智 100 → ×0.8；保底 1 日 */
  function daysFor(state, fid) {
    var speed = (CFG.TALENT && CFG.TALENT.effects && CFG.TALENT.effects.techSpeed) || 0;
    var mult = 1 - (bestInt(state, fid) / 100) * speed;
    if (mult < 0.1) mult = 0.1;
    return Math.max(1, Math.round(CFG.TECH.baseDays * mult));
  }
  /** 两系剩余天数（HUD/调试用）：本级还差多少天完成 */
  function remainingDays(state, fid) {
    var t = stateOf(state, fid), day = state.clock.day;
    if (!t) return null;
    var need = daysFor(state, fid);
    return {
      gov: Math.max(0, t.gov >= 2 ? -1 : need - (day - t.govStart)),
      war: Math.max(0, t.war >= 2 ? -1 : need - (day - t.warStart))
    };
  }

  /** 每日推进（Clock 第 11 步）：到日升级、写日志；返回是否有等级变化（供视图刷新） */
  function tick(state) {
    var day = state.clock.day, changed = false;
    for (var i = 0; i < CFG.FACTIONS.length; i++) {
      var f = CFG.FACTIONS[i], t = stateOf(state, f.id);
      if (!t || !alive(state, f.id)) continue;
      var need = daysFor(state, f.id);
      ['gov', 'war'].forEach(function (br) {
        if (t[br] >= 2) return;                                   // 已满级
        if (day - t[br + 'Start'] < need) return;                 // 未到日
        t[br]++;
        t[br + 'Start'] = day;                                    // 下一级从今日重新计时
        var name = CFG.TECH.branches[br].steps[t[br] - 1];
        var eff = br === 'gov'
          ? '金粮产出 +' + Math.round(CFG.TECH.govStep * 100) + '%'
          : '攻守战力 +' + Math.round(CFG.TECH.warStep * 100) + '%';
        pushLog(state, '第 ' + day + ' 日 · ' + factionName(state, f.id) + ' 研成「' + name + '」（' + eff + '）');
        changed = true;
      });
    }
    return changed;
  }

  // ---------- 数值加成出口（economy / military 唯二接入点） ----------
  /** 内政系产出倍率：×（1 + gov × govStep），无科技记录/旧档缺字段 → 1 基线 */
  function govMult(state, fid) {
    var t = stateOf(state, fid);
    return 1 + (t ? t.gov : 0) * CFG.TECH.govStep;
  }
  /** 军事系战力倍率：×（1 + war × warStep），攻（atkOf）守（defenseOf）两侧各取自己邦的等级 */
  function warMult(state, fid) {
    var t = stateOf(state, fid);
    return 1 + (t ? t.war : 0) * CFG.TECH.warStep;
  }

  global.Tech = {
    tick: tick,                // Clock.techTick 钩子
    stateOf: stateOf,          // verify 断言用
    daysFor: daysFor,          // 智力加速断言用
    remainingDays: remainingDays,
    bestInt: bestInt,          // 断言用
    govMult: govMult,          // economy 接入断言用
    warMult: warMult           // military 接入断言用
  };
})(typeof window !== 'undefined' ? window : global);
