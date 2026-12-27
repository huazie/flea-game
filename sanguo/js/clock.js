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
  var hooks = {};                              // 由装配层注入：settleEconomy/settleDefend/settleDecree/rollEvent/aiTick/updateMarch/settleSiege/checkVictory/settleMilestone/techTick/onFrame

  /**
   * 结算单个游戏日：顺序固定，保证可回放（DEVELOPMENT-PLAN §3.2）。
   * 各系统均为可选 hook，由 prototype.js 的 wire() 注入；Wave 5 起补齐防御到期与旬事件，
   * Wave 5.2 起在行军推进之后插入围城相持结算（当日抵达的援军先并入驻军，再算战力比）。
   * 只在未暂停时被调用，因此事件、防御到期与里程碑天然随暂停一起停。
   */
  function settleDay() {
    var s = GS.getState();
    s.clock.day++;                             // 1. 日 +1
    if (hooks.settleEconomy) hooks.settleEconomy(s);   // 2. 经济结算（产出，含旬事件系数）
    if (hooks.settleDefend) hooks.settleDefend(s);     // 3. 防御姿态到期清理（Wave 5）
    if (hooks.settleDecree) hooks.settleDecree(s);     // 4. 政令点恢复（Wave 1）
    if (hooks.rollEvent) hooks.rollEvent(s);           // 5. 旬事件判定 + 挂起超时托管（Wave 5）
    if (hooks.aiTick) hooks.aiTick(s);                 // 6. AI 决策（含己方被围 → 调援解围）
    if (hooks.updateMarch) hooks.updateMarch(s);       // 7. 行军推进（含抵达三档判定）
    if (hooks.settleSiege) hooks.settleSiege(s);       // 8. 围城相持每日结算（Wave 5.2）
    if (hooks.checkVictory) hooks.checkVictory(s);     // 9. 胜负检查（Wave 4）
    if (hooks.settleMilestone) hooks.settleMilestone(s); // 10. 里程碑扫描（Wave 5，城数类条件）
    if (hooks.techTick) hooks.techTick(s);             // 11. 科技研发推进（Wave 6 步骤③）
    GS.emit('clock:tick', { day: s.clock.day });        // 12. emit（视图订阅重绘）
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
