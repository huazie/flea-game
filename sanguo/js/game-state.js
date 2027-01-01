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

  // 初始关系：DIPLOMACY.init 的「a_b」键展开为双向对称矩阵（每势力只记其余两家）。
  // 值全部高于 TALENT.recruit.hostileBelow，接入外交前后子批①② 的挖角与出兵基线一致。
  function initRelation(factionId, otherId) {
    var v = CFG.DIPLOMACY.init[factionId + '_' + otherId];
    return v === undefined ? CFG.DIPLOMACY.init[otherId + '_' + factionId] : v;
  }
  function initRelations(factionId) {
    var rel = {};
    CFG.FACTIONS.forEach(function (o) {
      if (o.id !== factionId) rel[o.id] = initRelation(factionId, o.id);
    });
    return rel;
  }

  // 城市初始资源：gold 归势力账本，food/troops 留城市（§2.2）；势力元数据来自配置
  // playerFactionId 指定时覆盖配置默认 isPlayer（Wave 4 主菜单选势力）
  function buildFactions(playerFactionId) {
    return CFG.FACTIONS.map(function (meta) {
      return {
        id: meta.id,
        name: meta.name,
        color: meta.color,                    // 色板 key，如 'b'/'a'/'7'
        isPlayer: playerFactionId ? meta.id === playerFactionId : !!meta.isPlayer,
        gold: 0,                              // 下面按初始城池累加（迁移旧 CITY_DEFS[].gold）
        food: 0,
        decreePoints: CFG.STARTING.decreePoints,
        lastDecreeDay: CFG.STARTING.lastDecreeDay,
        tech: { politics: 0, military: 0 },
        relations: initRelations(meta.id),    // { [factionId]: -100..100 }，交兵/同盟由关系阈值派生
        truces: {},                           // { [factionId]: 停战到期游戏日 }，读取时与 clock.day 比较（过期即自然失效）
        aiCooldown: 0,                        // 玩家忽略；AI 势力由 aiTick 设置
        aiPhase: '发展'
      };
    });
  }

  function cityFromDef(c) {
    return {
      id: c.id,
      owner: c.owner,                       // 迁移自 CITY_DEFS[].owner（中立城为 null）
      population: 0,                        // 后续系统填充
      commerce: 0,
      agriculture: 0,
      morale: CFG.STARTING.morale,
      troops: c.troops,
      food: c.food,
      defense: (c.buildings || []).indexOf('城墙') >= 0 ? 1 : 0,
      buildings: migrateBuildings(c.buildings),
      governorId: null,
      // Wave 3 人才三职：太守 governorId 沿用（魅力→征兵、政治→产出），军师/指挥为新增两职（未任命即 null，数值与 Wave 2 基线一致）
      advisorId: null, commanderId: null,
      // Wave 5 防守指令：until=姿态到期游戏日（0=未设防）、bonus=守军战力加成、sentries=已投入布防兵力
      defend: { until: 0, bonus: 0, sentries: 0 },
      // Wave 5 旬事件效果：产出系数临时修正 [{ kind, factor, until, label }]，随每日结算过期清理
      mods: [],
      // Wave 5.2 围城相持：null = 未被围；被围时 { since: 起始游戏日, wallLeft: 城墙加成剩余比 }
      // （攻方兵力与归属一律从 state.armies 里 phase='siege' 的部队派生，不在此冗余记录）
      siege: null
    };
  }

  function buildCities(factions) {
    var byId = {};
    factions.forEach(function (f) { byId[f.id] = f; });
    return GD.CITY_DEFS.map(function (c) {
      // 旧 CITY_DEFS[].gold 汇总到所属势力账本（中立城无主，不计入任何账本）
      if (byId[c.owner]) byId[c.owner].gold += c.gold;
      return cityFromDef(c);
    });
  }

  // 初始武将：从统一配置的 GENERALS 实例化（Wave 3 起 44 位，含五维真实值）。
  // post/cityId 为空即"未任命"——所有五维加成系数按 0 生效，数值与 Wave 2 基线一致；
  // cooldownUntil 为登用冷却到期日（在野或他势力将通用，0=可即刻尝试）。
  function buildGenerals() {
    return CFG.GENERALS.map(function (g) {
      return {
        id: g.id,
        name: g.name,
        spriteKey: g.spriteKey || 'general',
        factionId: g.faction === 'other' ? null : g.faction,
        role: g.role || '', kind: g.kind || 'war', weapon: g.weapon || '',
        force: g.force || 0, command: g.command || 0, intelligence: g.intelligence || 0,
        politics: g.politics || 0, charm: g.charm || 0,
        skill: g.skill || '',
        loyalty: g.loyalty == null ? CFG.TALENT.recruit.freeLoyalty : g.loyalty,
        age: g.age || 0,
        compat: g.compat == null ? null : g.compat,
        home: g.home || null,
        post: null, cityId: null, cooldownUntil: 0
      };
    });
  }

  // 里程碑链来自统一配置（立项第十章③）：Wave 5 启用判定
  var MILESTONE_DEFS = CFG.MILESTONES;

  // Wave 6 步骤③ 科技初始态：两系 0 级、本级开工日 = 开局日（systems/tech.js 每日推进）
  function buildTech() {
    var t = {};
    CFG.FACTIONS.forEach(function (f) {
      t[f.id] = { gov: 0, war: 0, govStart: CFG.STARTING.day, warStart: CFG.STARTING.day };
    });
    return t;
  }

  var state = null;

  // 开局势力：Wave 4 主菜单可选魏/蜀/吴；省略时沿用配置里的默认 isPlayer 标记
  function createInitialState(playerFactionId) {
    var factions = buildFactions(playerFactionId);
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
      // §3.16 侦察情报：null 表示尚未初始化，由 Scout.initialIntel 在新局/旧档首次接管时写入当日基线
      intel: null,
      // Wave 6 刀2 难度档：主菜单三选一（easy/normal/hard），ai.js 按 CFG.AI.levels 缩放冷却与门槛
      difficulty: 'normal',
      // Wave 6 步骤③ 科技：按势力独立推进 { gov, war, govStart, warStart }（systems/tech.js）
      tech: buildTech(),
      milestones: MILESTONE_DEFS.map(function (m) { return { id: m.id, text: m.text, done: false }; }),
      log: [],
      status: 'playing'
    };
    // 订阅表跨局保留：视图层（信息卡/HUD/操作面板）只在启动时 on(...) 一次，
    // 重开一局或读档换状态实例时不应重复注册。
    return state;
  }

  /**
   * 读档恢复（Wave 4）：把存档对象灌回单一状态源，保留既有视图订阅。
   * 只做结构合法性校验与缺字段补默认，不做数值改写；结构缺失返回 null 由调用方提示不兼容。
   */
  function restoreState(raw) {
    if (!raw || !raw.clock || !raw.factions || !raw.cities) return null;
    var required = ['version', 'clock', 'factions', 'cities', 'armies', 'log', 'status'];
    for (var i = 0; i < required.length; i++) {
      if (raw[required[i]] == null) return null;
    }
    if (!Array.isArray(raw.cities) || !Array.isArray(raw.factions)) return null;
    state = raw;
    if (!state.passes) state.passes = [];
    if (!state.generals) state.generals = [];
    if (!state.milestones) state.milestones = MILESTONE_DEFS.map(function (m) { return { id: m.id, text: m.text, done: false }; });
    if (!state.events) state.events = { pending: [], history: [] };
    if (!Array.isArray(state.events.pending)) state.events.pending = [];
    if (!Array.isArray(state.events.history)) state.events.history = [];
    // Wave 5 新增字段补默认：旧存档（v2）无 defend/mods，读入后按"未设防、无事件修正"运行
    state.cities.forEach(function (c) {
      if (!c.defend) c.defend = { until: 0, bonus: 0, sentries: 0 };
      if (!Array.isArray(c.mods)) c.mods = [];
      if (c.advisorId === undefined) c.advisorId = null;
      if (c.commanderId === undefined) c.commanderId = null;
    });
    // Wave 3 新增字段补默认：旧档武将无五维元数据与任命/冷却字段，读入后按"未任命、可即刻登用"运行
    state.generals.forEach(function (g) {
      if (g.kind === undefined) g.kind = 'war';
      if (g.role === undefined) g.role = '';
      if (g.weapon === undefined) g.weapon = '';
      if (g.compat === undefined) g.compat = null;
      if (g.home === undefined) g.home = null;
      if (g.post === undefined) g.post = null;
      if (g.cityId === undefined) g.cityId = null;
      if (!g.cooldownUntil) g.cooldownUntil = 0;
    });
    if (!state.fog) state.fog = { enabled: false, visible: {} };
    if (state.intel === undefined) state.intel = null;
    // Wave 6 刀2 新增字段补默认：旧档无难度档，按普通档运行（ai.js 缺档同样回 normal，双保险）
    if (state.difficulty === undefined) state.difficulty = 'normal';
    // Wave 6 步骤③ 新增字段补默认：旧档无科技记录，全体从零起步、本级从读档当日重新计时
    // （不升状态版本，tech 缺失不影响其余字段的结构合法性）
    if (!state.tech) state.tech = {};
    CFG.FACTIONS.forEach(function (f) {
      if (!state.tech[f.id]) state.tech[f.id] = { gov: 0, war: 0, govStart: state.clock.day, warStart: state.clock.day };
    });
    // Wave 3 子批③ 新增字段补默认：旧档（同为 v5）无关系矩阵与停战表，按配置开局基线补齐，
    // 保证「外交接入前存的档」与「接入后新开的局」三家态势一致，不会凭空把邻邦判成敌对
    state.factions.forEach(function (f) {
      if (!f.relations) f.relations = {};
      if (!f.truces) f.truces = {};
      if (f.eliminatedDay === undefined) f.eliminatedDay = null;   // 灭国清算（Wave 4 遗留）：旧档补「存续」
      if (f.aiIntent === undefined) f.aiIntent = null;             // #57 意图广播：旧档补「无定计」
      state.factions.forEach(function (o) {
        if (o.id !== f.id && f.relations[o.id] === undefined) f.relations[o.id] = initRelation(f.id, o.id);
      });
    });

    // v1.31 中立襄平入图（19 城）：旧档（18 城）缺城按 CITY_DEFS 初始态补建，
    // 保证路网完整与「一统 = 占全图城」判定不被旧档卡死（缺城补中立初始态，不入任何势力账本）
    (function backfillCities() {
      var have = {};
      state.cities.forEach(function (c) { have[c.id] = 1; });
      CFG.CITY_DEFS.forEach(function (def) {
        if (!have[def.id]) state.cities.push(cityFromDef(def));
      });
    })();

    if (typeof state.clock.accumulator !== 'number') state.clock.accumulator = 0;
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
    restoreState: restoreState,
    getState: function () { return state; },
    on: on, off: off, emit: emit,
    cityById: cityById, factionById: factionById, passById: passById, playerFaction: playerFaction
  };
})(typeof window !== 'undefined' ? window : global);
