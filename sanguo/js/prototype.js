/**
 * 三国策略游戏 · Wave 0 兼容门面（装配已收敛至 main.js）
 * 依赖：main.js（独立装配入口）
 * 职责：仅保留 window.Prototype 历史门面与 state 兼容对象，全部转调 Main；
 *       不再持有 Clock 钩子、DOM 装配、settleEconomy、renderCard 或播报队列。
 * 动态状态一律经 GameState；时钟经 Clock；绘制经 ViewMap。
 */
(function (global) {
  'use strict';

  var Main = global.Main;
  if (!Main) throw new Error('main.js must load first');

  global.Prototype = {
    init: Main.boot,
    boot: Main.boot,
    applyLoadedState: Main.applyLoadedState,
    ensureWired: Main.ensureWired,
    state: Main.state,
    fitView: Main.fitView,
    zoomBy: Main.zoomBy,
    renderTopbar: Main.renderTopbar,
    // 舞台旋转/翻转/视口收放后重算画布尺寸
    relayout: Main.relayout,
    placeCard: Main.placeCard,
    // 供 UI 层在离开对局（返回主菜单）时按同一口径落盘
    saveNow: Main.saveNow,
    getGS: Main.getGS,
    isOver: Main.isOver,
    // 只读快照：播报队列长度与被折叠条数
    toastStat: Main.toastStat,
    setSelectHook: Main.setSelectHook
  };
})(typeof window !== 'undefined' ? window : global);
