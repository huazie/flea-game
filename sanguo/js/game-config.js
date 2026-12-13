/**
 * 三分天下 · 统一基础数据配置中心（GameConfig）
 * ---------------------------------------------------------------------------
 * 所有"基础数据/可调参数"的唯一权威来源，方便集中查看与调参。
 * 依赖：无（纯数据，必须最先加载）。
 *
 * 分区：
 *   WORLD      地图尺寸
 *   CITY_DEFS  16 城静态定义（坐标/归属/初始资源/建筑/邻接）
 *   PASS_DEFS  2 关隘静态定义
 *   TERRAIN    河道/山脉/森林控制点（地形确定性生成）
 *   FACTIONS   势力初始元数据（id/名/色板 key/玩家标记）
 *   STARTING   开局状态常量（政令点/民心/关隘驻军/初始日/状态版本）
 *   MILESTONES 里程碑链
 *   GENERALS   武将数据（12 位_frame；游戏逻辑用，pixel-art.js 的 GENERAL_INFO 供展示页保留）
 *   ECONOMY    内政系统参数（税收/开发/建造/征兵 + 建筑目录）
 *   MILITARY   军事系统参数（行军/战斗/伤亡）
 *   DECREE     政令点参数（上限/恢复/各指令消耗）
 *   CLOCK      时钟参数（每游戏日毫秒）
 *   AI         AI 参数（参与势力/阶段阈值/冷却/征兵量）
 *   PRODUCTION 每日产出系数
 *   OPS        操作栏 9 图标定义
 *
 * 设计约束（DEVELOPMENT-PLAN §0）：
 *   - 静态定义只读；动态归属/资源在 GameState，由各系统按本配置实例化；
 *   - 像素 sprite / 色板仍在 pixel-art.js（原则 4 冻结），本文件只存数据。
 *
 * 兼容：原模块继续导出 GD.CITY_DEFS / MIL.PARAMS / ECO.PARAMS / CMD.COSTS 等，
 *       这些 API 现在从本配置取值，外部引用无需改动。
 */
(function (global) {
  'use strict';

  // ---------- WORLD ----------
  var WORLD = { cols: 18, rows: 12, tilePx: 48 };

  // ---------- CITY_DEFS（16 城）----------
  // gx/gy 大地图瓦片坐标；owner 为演示用静态归属；troops/food/gold 为开局初值
  var CITY_DEFS = [
    { id: 'jinyang',   name: '晋阳', province: '并州', gx: 8,  gy: 1,  owner: 'wu',  big: false, farm: '太原',   market: '祁县',   troops: 32000, food: 54000, gold: 18000, buildings: ['兵舍', '粮仓'],       neighbors: ['shangdang', 'changshan'] },
    { id: 'changshan', name: '常山', province: '冀州', gx: 11, gy: 1,  owner: 'wei', big: false, farm: '真定',   market: '元氏',   troops: 30000, food: 48000, gold: 19000, buildings: ['农田', '粮仓'],       neighbors: ['yecheng', 'jinyang', 'beihai'] },
    { id: 'shangdang', name: '上党', province: '并州', gx: 9,  gy: 3,  owner: 'wei', big: false, farm: '壶关',   market: '长子',   troops: 28000, food: 41000, gold: 15000, buildings: ['兵舍', '城墙'],       neighbors: ['jinyang', 'changan', 'yecheng'] },
    { id: 'yecheng',   name: '邺城', province: '冀州', gx: 12, gy: 3,  owner: 'wei', big: true,  farm: '魏郡',   market: '邯郸',   troops: 51000, food: 66000, gold: 35000, buildings: ['城墙', '兵舍'],       neighbors: ['changshan', 'shangdang', 'guandu'] },
    { id: 'beihai',    name: '北海', province: '青州', gx: 15, gy: 3,  owner: 'wu',  big: false, farm: '临淄',   market: '寿光',   troops: 26000, food: 47000, gold: 22000, buildings: ['粮仓', '市场'],       neighbors: ['pengcheng', 'changshan', 'jinan'] },
    { id: 'changan',   name: '长安', province: '司隶', gx: 3,  gy: 4,  owner: 'wei', big: true,  farm: '京兆',   market: '冯翊',   troops: 45000, food: 62000, gold: 30000, buildings: ['城墙', '粮仓', '兵舍'], neighbors: ['luoyang', 'shangdang'] },
    { id: 'jinan',     name: '济南', province: '青州', gx: 13, gy: 4,  owner: 'wu',  big: false, farm: '历城',   market: '东平陵', troops: 24000, food: 44000, gold: 20000, buildings: ['市场', '农田'],       neighbors: ['beihai', 'puyang'] },
    { id: 'luoyang',   name: '洛阳', province: '司隶', gx: 7,  gy: 5,  owner: 'wei', big: true,  farm: '河南',   market: '河内',   troops: 58000, food: 71000, gold: 42000, buildings: ['城墙', '市场', '人才府'], neighbors: ['changan', 'chenliu', 'hulao'] },
    { id: 'puyang',    name: '濮阳', province: '兖州', gx: 10, gy: 5,  owner: 'wei', big: false, farm: '东郡',   market: '范阳',   troops: 38000, food: 52000, gold: 26000, buildings: ['兵舍', '市场'],       neighbors: ['chenliu', 'xuchang', 'pengcheng', 'jinan'] },
    { id: 'chenliu',   name: '陈留', province: '兖州', gx: 8,  gy: 6,  owner: 'wei', big: false, farm: '开封',   market: '济阴',   troops: 33000, food: 49000, gold: 28000, buildings: ['市场', '粮仓'],       neighbors: ['puyang', 'luoyang', 'hulao', 'guandu'] },
    { id: 'pengcheng', name: '彭城', province: '徐州', gx: 14, gy: 6,  owner: 'wu',  big: false, farm: '沛县',   market: '吕县',   troops: 35000, food: 56000, gold: 31000, buildings: ['兵舍', '农田'],       neighbors: ['xiapi', 'puyang', 'beihai'] },
    { id: 'xuchang',   name: '许昌', province: '豫州', gx: 7,  gy: 8,  owner: 'shu', big: true,  farm: '颍川',   market: '长社',   troops: 42000, food: 58000, gold: 27000, buildings: ['城墙', '农田'],       neighbors: ['runan', 'puyang', 'guandu', 'wan'] },
    { id: 'runan',     name: '汝南', province: '豫州', gx: 10, gy: 9,  owner: 'shu', big: false, farm: '上蔡',   market: '新息',   troops: 31000, food: 50000, gold: 21000, buildings: ['农田', '市场'],       neighbors: ['xuchang', 'wan', 'xiapi', 'xiangyang'] },
    { id: 'wan',       name: '宛',   province: '荆州', gx: 8,  gy: 10, owner: 'shu', big: false, farm: '南阳',   market: '新野',   troops: 34000, food: 55000, gold: 20000, buildings: ['兵舍', '农田'],       neighbors: ['xiangyang', 'runan', 'xuchang'] },
    { id: 'xiangyang', name: '襄阳', province: '荆州', gx: 6,  gy: 11, owner: 'shu', big: true,  farm: '樊城',   market: '宜城',   troops: 36000, food: 61000, gold: 23000, buildings: ['城墙', '粮仓'],       neighbors: ['wan', 'runan'] },
    { id: 'xiapi',     name: '下邳', province: '徐州', gx: 16, gy: 6,  owner: 'wu',  big: false, farm: '淮阴',   market: '广陵',   troops: 29000, food: 51000, gold: 24000, buildings: ['粮仓', '市场'],       neighbors: ['pengcheng', 'runan'] }
  ];

  // ---------- PASS_DEFS（2 关隘）----------
  var PASS_DEFS = [
    { id: 'hulao',  name: '虎牢关', gx: 9,  gy: 6, connects: '洛阳 ↔ 陈留',       link: ['luoyang', 'chenliu'],          note: '司隶—兖州咽喉，占领后通行无阻' },
    { id: 'guandu', name: '官渡',   gx: 10, gy: 7, connects: '许昌 ↔ 邺城 / 陈留', link: ['xuchang', 'yecheng', 'chenliu'], note: '豫州—冀州咽喉，中期争夺焦点' }
  ];

  // ---------- TERRAIN 控制点（河道已绕开城池节点）----------
  var TERRAIN = {
    riverN:  [[1,5],[2,5],[3,5],[4,5],[5,6],[6,6],[7,6],[8,7],[9,7],[11,6],[12,5],[13,5],[14,5],[15,5],[16,5],[17,6]],
    riverS:  [[2,10],[3,10],[4,10],[5,11],[6,10],[7,11],[8,11],[9,11],[10,10],[11,10],[12,10],[13,10],[14,10],[15,10],[16,11],[17,11]],
    mountN:  [[2,1],[3,1],[4,0],[5,0],[6,1],[9,0],[10,0],[11,1],[12,0],[13,1]],
    mountW:  [[0,2],[1,2],[0,3],[1,4],[0,5],[1,6],[0,7],[1,8]],
    mountS:  [[2,11],[3,11],[4,11],[5,11]],
    forest:  [[13,2],[14,2],[15,2],[16,3],[2,7],[3,8],[4,9],[12,8],[13,9],[11,10],[5,2],[2,3]],
    hashA: 73856093, hashB: 19349663   // 地形变体固定哈希盐（同一格永远同一变体）
  };

  // ---------- FACTIONS（势力初始元数据）----------
  // color 为色板 key（与 pixel-art.js FACTIONS.main 一致）；isPlayer 为开局玩家
  var FACTIONS = [
    { id: 'wei', name: '魏', color: 'b', isPlayer: true },
    { id: 'shu', name: '蜀', color: 'a', isPlayer: false },
    { id: 'wu',  name: '吴', color: '7', isPlayer: false }
  ];

  // ---------- STARTING（开局状态常量）----------
  var STARTING = {
    day: 1,
    speed: 1,
    paused: false,
    stateVersion: 2,
    decreePoints: 10,
    lastDecreeDay: 1,
    morale: 70,
    passGarrison: 6000,      // 关隘初始中立驻军：一夫当关
    taxBaseRate: 10          // 税率基准（taxFactor 以 10% 为 1.0）
  };

  // ---------- MILESTONES（里程碑链）----------
  var MILESTONES = [
    { id: 'take_hulao',    text: '夺取虎牢关' },
    { id: 'first_general', text: '招揽第一名将' },
    { id: 'hold_attack',   text: '守住一次进攻' },
    { id: 'five_cities',   text: '控制五座城池' }
  ];

  // ---------- GENERALS（武将数据，游戏逻辑用）----------
  // 12 位帧武将；faction 'other' → 初始在野(factionId=null)；五维占位 0（Wave 3 填真实值）
  // 注：pixel-art.js 的 GENERAL_INFO 保留同名元数据供展示页使用，两者 name/faction 保持一致
  var GENERALS = [
    { id: 'caocao',     name: '曹操',   spriteKey: 'caocao',     faction: 'wei',   role: '霸主', weapon: '倚天剑',     force: 0, command: 0, intelligence: 0, politics: 0, charm: 0, skill: '霸主', loyalty: 80, age: 0, compat: 'wei' },
    { id: 'simayi',     name: '司马懿', spriteKey: 'simayi',     faction: 'wei',   role: '谋臣', weapon: '羽扇',       force: 0, command: 0, intelligence: 0, politics: 0, charm: 0, skill: '谋臣', loyalty: 80, age: 0, compat: 'wei' },
    { id: 'xiahoudun',  name: '夏侯惇', spriteKey: 'xiahoudun',  faction: 'wei',   role: '猛将', weapon: '长枪',       force: 0, command: 0, intelligence: 0, politics: 0, charm: 0, skill: '猛将', loyalty: 80, age: 0, compat: 'wei' },
    { id: 'zhangliao',  name: '张辽',   spriteKey: 'zhangliao',  faction: 'wei',   role: '名将', weapon: '钩镰刀',     force: 0, command: 0, intelligence: 0, politics: 0, charm: 0, skill: '名将', loyalty: 80, age: 0, compat: 'wei' },
    { id: 'guanyu',     name: '关羽',   spriteKey: 'guanyu',     faction: 'shu',   role: '名将', weapon: '青龙偃月刀', force: 0, command: 0, intelligence: 0, politics: 0, charm: 0, skill: '名将', loyalty: 80, age: 0, compat: 'shu' },
    { id: 'zhangfei',   name: '张飞',   spriteKey: 'zhangfei',   faction: 'shu',   role: '猛将', weapon: '丈八蛇矛',   force: 0, command: 0, intelligence: 0, politics: 0, charm: 0, skill: '猛将', loyalty: 80, age: 0, compat: 'shu' },
    { id: 'zhaoyun',    name: '赵云',   spriteKey: 'zhaoyun',    faction: 'shu',   role: '名将', weapon: '龙胆亮银枪', force: 0, command: 0, intelligence: 0, politics: 0, charm: 0, skill: '名将', loyalty: 80, age: 0, compat: 'shu' },
    { id: 'zhugeliang', name: '诸葛亮', spriteKey: 'zhugeliang', faction: 'shu',   role: '谋臣', weapon: '羽扇',       force: 0, command: 0, intelligence: 0, politics: 0, charm: 0, skill: '谋臣', loyalty: 80, age: 0, compat: 'shu' },
    { id: 'zhouyu',     name: '周瑜',   spriteKey: 'zhouyu',     faction: 'wu',    role: '都督', weapon: '佩剑',       force: 0, command: 0, intelligence: 0, politics: 0, charm: 0, skill: '都督', loyalty: 80, age: 0, compat: 'wu' },
    { id: 'sunce',      name: '孙策',   spriteKey: 'sunce',      faction: 'wu',    role: '霸王', weapon: '长枪',       force: 0, command: 0, intelligence: 0, politics: 0, charm: 0, skill: '霸王', loyalty: 80, age: 0, compat: 'wu' },
    { id: 'ganning',    name: '甘宁',   spriteKey: 'ganning',    faction: 'wu',    role: '猛将', weapon: '铃刀',       force: 0, command: 0, intelligence: 0, politics: 0, charm: 0, skill: '猛将', loyalty: 80, age: 0, compat: 'wu' },
    { id: 'lubu',       name: '吕布',   spriteKey: 'lubu',       faction: 'other', role: '群雄', weapon: '方天画戟',   force: 0, command: 0, intelligence: 0, politics: 0, charm: 0, skill: '群雄', loyalty: 80, age: 0, compat: null }
  ];

  // ---------- ECONOMY（内政参数，原 economy.js PARAMS）----------
  var ECONOMY = {
    tax: { maxRate: 30, minRate: 5, moralePerPoint: 2, goldPerRate: 220, baseRate: 10, lowMoraleDelta: 1 },
    develop: { cost: 8000, gain: 12, cap: 200 },
    build: {
      cost: 6000, costPerLevel: 1.6, maxLevel: 3, maxSlots: 4,
      catalog: [
        { type: '农田', effect: '粮草产出 +18%' },
        { type: '市场', effect: '金币产出 +18%' },
        { type: '兵舍', effect: '征兵上限 +8000' },
        { type: '粮仓', effect: '粮草产出 +12%' },
        { type: '城墙', effect: '城防 +1' },
        { type: '人才府', effect: '政令点恢复 +1 / 金币 +20' }
      ]
    },
    recruit: { goldPerTroop: 0.55, foodPerTroop: 0.35, baseMax: 12000, charmBonusPer10: 0.06, barracksBonus: 8000 }
  };

  // ---------- MILITARY（军事参数，原 military.js PARAMS）----------
  var MILITARY = {
    marchDays: 3,
    minTroops: 1000,
    atkPct: 0.45,
    defPct: 0.5,
    wallBonus: 8000,
    winCapturePct: 0.4,
    winSurvivorPct: 0.6,
    loseSurvivorPct: 0.5,
    loseDefenderPct: 0.75,     // 败局守军折损系数（原内联 0.75）
    passGarrisonFactor: 0.75   // 攻关失败守军折损系数（原内联 0.75）
  };

  // ---------- DECREE（政令点参数）----------
  var DECREE = {
    max: 10,
    recoverEveryDays: 3,
    costs: {
      tax: 1, develop: 1, build: 2, recruit: 1,
      diplomacy: 1, talent: 1, attack: 1, defend: 1, scout: 1
    }
  };

  // ---------- CLOCK（时钟参数）----------
  var CLOCK = { dayMs: 60000, frameDtCap: 100 };   // 1× 下 1 日 60 秒；后台帧 dt 限幅

  // ---------- AI（原 prototype.js 内联数值，ai.js 抽离后共用）----------
  var AI = {
    factions: ['shu', 'wu'],
    phaseDecisiveMax: 2,       // 城 ≤2 → 决战
    phaseExpandMax: 4,         // 城 ≤4 → 扩张，否则发展
    initCooldownMin: 6,        // 开局冷却 6 + rand(8)
    initCooldownSpan: 8,
    noCityCooldown: 20,
    recruitMin: 800,           // 征兵量 800 + rand(1200)
    recruitSpan: 1200,
    recruitCooldownMin: 8,     // 发展期冷却 8 + rand(6)
    recruitCooldownSpan: 6,
    noTargetCooldown: 10,      // 扩张无目标冷却
    attackCooldownMin: 12,     // 出兵冷却 12 + rand(8)
    attackCooldownSpan: 8,
    decisiveCooldown: 10       // 决战期冷却
  };

  // ---------- PRODUCTION（每日产出系数，原 prototype.js settleEconomy）----------
  var PRODUCTION = {
    baseGold: 60,
    baseFood: 50,
    buildingGold: { '市场': 90, '人才府': 20 },
    buildingFood: { '农田': 100, '粮仓': 30 },
    bigCityMult: 1.3,
    commerceDivisor: 400,      // 开发度加成：(1 + commerce/400)
    agricultureDivisor: 400,
    taxFactorMoraleFloor: 0.7, // taxFactor = rate/10 * (0.7 + morale/100 * 0.3)
    taxFactorMoraleWeight: 0.3
  };

  // ---------- OPS（操作栏 9 图标）----------
  var OPS = [
    { type: 'tax',        sprite: 'tax',        label: '税收', enable: true },
    { type: 'develop',   sprite: 'farm',        label: '开发', enable: true },
    { type: 'build',      sprite: 'build',      label: '建造', enable: true },
    { type: 'recruit',   sprite: 'recruit',   label: '征兵', enable: true },
    { type: 'attack',   sprite: 'attack',    label: '出兵', enable: true },
    { type: 'defend',   sprite: 'defend',    label: '防守', hint: '防守指令后续开放' },
    { type: 'scout',    sprite: 'scout',    label: '侦察', hint: '侦察指令后续开放' },
    { type: 'diplomacy',sprite: 'diplomacy', label: '外交', wave: 3 },
    { type: 'talent',   sprite: 'talent',    label: '招揽', wave: 3 }
  ];
  var WAVE_TEXT = { 3: '人才与外交' };

  global.GameConfig = {
    WORLD: WORLD,
    CITY_DEFS: CITY_DEFS,
    PASS_DEFS: PASS_DEFS,
    TERRAIN: TERRAIN,
    FACTIONS: FACTIONS,
    STARTING: STARTING,
    MILESTONES: MILESTONES,
    GENERALS: GENERALS,
    ECONOMY: ECONOMY,
    MILITARY: MILITARY,
    DECREE: DECREE,
    CLOCK: CLOCK,
    AI: AI,
    PRODUCTION: PRODUCTION,
    OPS: OPS,
    WAVE_TEXT: WAVE_TEXT
  };
})(typeof window !== 'undefined' ? window : global);
