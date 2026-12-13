/**
 * 三国策略游戏 · 时钟与日结算编排（Wave 0 从 prototype.js 抽出）
 * 依赖：game-config.js（时钟参数）、game-state.js（GS.getState / emit）
 * 职责：帧循环、dt 后台限幅、accumulator 累加、暂停/倍速、settleDay 固定顺序编排。
 * 原则：时钟层只做时间推进与结算顺序编排；具体经济/AI/行军逻辑由 hooks 注入，
 *       本模块不碰 DOM（对应 DEVELOPMENT-PLAN §3.2）。系统在 Wave 0 以 hook 形式挂入，
 *       Wave 1+ 逐步替换为 systems/* 纯函数。
 */
(function (global) {
  'use strict';

  var CFG = global.GameConfig;
  var GS = global.GameState;
  if (!CFG || !GS) throw new Error('game-config.js / game-state.js must load first');

  var DAY_MS = CFG.CLOCK.dayMs;                // 1× 下 1 游戏日毫秒（2× 减半、4× 再减半）
  var lastFrame = 0;
  var running = false;
  var hooks = {};                              // 由装配层注入：settleEconomy/aiTick/updateMarch/checkVictory/onFrame

  /**
   * 结算单个游戏日：顺序固定，保证可回放（DEVELOPMENT-PLAN §3.2）。
   * 各系统是可选 hook——Wave 0 只接产出/AI/行军；政令点/旬事件/胜负后续 Wave 接入。
   */
  function settleDay() {
    var s = GS.getState();
    s.clock.day++;                             // 1. 日 +1
    if (hooks.settleEconomy) hooks.settleEconomy(s);   // 2. 经济结算（产出）
    if (hooks.settleDecree) hooks.settleDecree(s);     // 3. 政令点恢复（Wave 1）
    if (hooks.rollEvent) hooks.rollEvent(s);           // 旬事件判定（Wave 5）
    if (hooks.aiTick) hooks.aiTick(s);                 // 4. AI 决策
    if (hooks.updateMarch) hooks.updateMarch(s);       // 5. 行军推进
    if (hooks.checkVictory) hooks.checkVictory(s);     // 6. 胜负检查（Wave 4）
    GS.emit('clock:tick', { day: s.clock.day });        // 7. emit（视图订阅重绘）
  }

  function frame(now) {
    if (!running) return;
    var dt = Math.min(CFG.CLOCK.frameDtCap, now - lastFrame);  // 后台限幅：防止切回来时间暴涨
    lastFrame = now;
    var s = GS.getState();
    if (!s.clock.paused) {
      s.clock.accumulator += dt * s.clock.speed;
      while (s.clock.accumulator >= DAY_MS) {
        s.clock.accumulator -= DAY_MS;
        settleDay();
      }
    }
    if (hooks.onFrame) hooks.onFrame(dt);              // 动画更新 + 地图重绘由视图层负责
    requestAnimationFrame(frame);
  }

  function start(opts) {
    hooks = opts || {};
    running = true;
    lastFrame = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    requestAnimationFrame(frame);
  }
  function stop() { running = false; }
  function setHook(name, fn) { hooks[name] = fn; }
  function resetAccumulator() { GS.getState().clock.accumulator = 0; }

  global.Clock = {
    DAY_MS: DAY_MS,
    start: start, stop: stop,
    settleDay: settleDay, setHook: setHook,
    resetAccumulator: resetAccumulator
  };
})(typeof window !== 'undefined' ? window : global);
