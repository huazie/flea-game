/**
 * 三国策略游戏 · 单一状态源 GameState
 * 依赖：game-config.js（全部基础数据）、game-data.js（CITY_DEFS 静态定义/查询）
 * 职责：GameState 结构定义、createInitialState()（含旧数据迁移）、emit/on 发布订阅。
 * 原则（对应 DEVELOPMENT-PLAN.md §1/§2）：
 *   - 静态定义（GameConfig）只读，动态归属/资源一律放本模块；
 *   - 任何系统只改 GameState，再 emit 主题；视图只 on(...) 订阅，绝不直接改状态；
 *   - 本文件无 DOM 依赖，可在 Node 中 require 做数据校验。
 */
(function (global) {
  'use strict';

  var CFG = global.GameConfig;
  var GD = global.GameData;
  if (!CFG || !GD) throw new Error('game-config.js / game-data.js must load first');

  var STATE_VERSION = CFG.STARTING.stateVersion;

  // ---------- 发布订阅 ----------
  // 主题约定（DEVELOPMENT-PLAN §3.1）：clock:tick / city:changed / faction:changed /
  // army:spawn / event:pending / game:over
  var listeners = {};
  function on(topic, fn) {
    (listeners[topic] || (listeners[topic] = [])).push(fn);
  }
  function off(topic, fn) {
    var arr = listeners[topic];
    if (!arr) return;
    var i = arr.indexOf(fn);
    if (i >= 0) arr.splice(i, 1);
  }
  function emit(topic, payload) {
    var arr = listeners[topic] || [];
    for (var i = 0; i < arr.length; i++) arr[i](payload, state);
  }

  // ---------- 数据迁移辅助 ----------
  // 建筑名 → { type, level }（对应 §2.2：字符串数组转对象，支持 3 级升级）
  function migrateBuildings(names) {
    return (names || []).map(function (n) { return { type: n, level: 1 }; });
  }

  // 城市初始资源：gold 归势力账本，food/troops 留城市（§2.2）；势力元数据来自配置
  function buildFactions() {
    return CFG.FACTIONS.map(function (meta) {
      return {
        id: meta.id,
        name: meta.name,
        color: meta.color,                    // 色板 key，如 'b'/'a'/'7'
        isPlayer: !!meta.isPlayer,
        gold: 0,                              // 下面按初始城池累加（迁移旧 CITY_DEFS[].gold）
        food: 0,
        decreePoints: CFG.STARTING.decreePoints,
        lastDecreeDay: CFG.STARTING.lastDecreeDay,
        tech: { politics: 0, military: 0 },
        relations: {},                        // { [factionId]: -100..100 }
        aiCooldown: 0,                        // 玩家忽略；AI 势力由 aiTick 设置
        aiPhase: '发展'
      };
    });
  }

  function buildCities(factions) {
    var byId = {};
    factions.forEach(function (f) { byId[f.id] = f; });
    return GD.CITY_DEFS.map(function (c) {
      // 旧 CITY_DEFS[].gold 汇总到所属势力账本
      if (byId[c.owner]) byId[c.owner].gold += c.gold;
      return {
        id: c.id,
        owner: c.owner,                       // 迁移自 CITY_DEFS[].owner
        population: 0,                        // 后续系统填充
        commerce: 0,
        agriculture: 0,
        morale: CFG.STARTING.morale,
        troops: c.troops,
        food: c.food,
        defense: (c.buildings || []).indexOf('城墙') >= 0 ? 1 : 0,
        buildings: migrateBuildings(c.buildings),
        governorId: null
      };
    });
  }

  // 初始武将：从统一配置的 GENERALS 实例化（Wave 3 扩到 40+），保证结构真实非空、可校验。
  function buildGenerals() {
    return CFG.GENERALS.map(function (g) {
      return {
        id: g.id,
        name: g.name,
        spriteKey: g.spriteKey || g.id,
        factionId: g.faction === 'other' ? null : g.faction,
        force: g.force || 0, command: g.command || 0, intelligence: g.intelligence || 0,
        politics: g.politics || 0, charm: g.charm || 0,
        skill: g.skill || g.role || '',
        loyalty: g.loyalty == null ? 80 : g.loyalty,
        age: g.age || 0
      };
    });
  }

  // 里程碑链来自统一配置（立项第十章③）：Wave 5 启用判定
  var MILESTONE_DEFS = CFG.MILESTONES;

  var state = null;

  function createInitialState() {
    var factions = buildFactions();
    var cities = buildCities(factions);
    state = {
      version: STATE_VERSION,
      clock: { day: CFG.STARTING.day, speed: CFG.STARTING.speed, paused: CFG.STARTING.paused, accumulator: 0 },
      factions: factions,
      cities: cities,
      // 关隘动态状态：初始中立（owner null）+ 驻军；被占领后归属势力、打通行军走廊
      passes: CFG.PASS_DEFS.map(function (p) {
        return { id: p.id, owner: null, troops: CFG.STARTING.passGarrison };
      }),
      generals: buildGenerals(),
      armies: [],                             // 迁移自 state.marchUnits（增加 path/generalId）
      events: { pending: [], history: [] },
      fog: { enabled: false, visible: {} },
      milestones: MILESTONE_DEFS.map(function (m) { return { id: m.id, text: m.text, done: false }; }),
      log: [],
      status: 'playing'
    };
    listeners = {};                            // 新局清空订阅绑定
    return state;
  }

  // ---------- 查询辅助（视图/系统共用，只读） ----------
  function cityById(id) {
    for (var i = 0; i < state.cities.length; i++) if (state.cities[i].id === id) return state.cities[i];
    return null;
  }
  function factionById(id) {
    for (var i = 0; i < state.factions.length; i++) if (state.factions[i].id === id) return state.factions[i];
    return null;
  }
  function passById(id) {
    if (!state.passes) return null;
    for (var i = 0; i < state.passes.length; i++) if (state.passes[i].id === id) return state.passes[i];
    return null;
  }
  function playerFaction() {
    for (var i = 0; i < state.factions.length; i++) if (state.factions[i].isPlayer) return state.factions[i];
    return null;
  }

  global.GameState = {
    STATE_VERSION: STATE_VERSION,
    createInitialState: createInitialState,
    getState: function () { return state; },
    on: on, off: off, emit: emit,
    cityById: cityById, factionById: factionById, passById: passById, playerFaction: playerFaction
  };
})(typeof window !== 'undefined' ? window : global);
