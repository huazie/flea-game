/**
 * 三分天下 · 统一基础数据配置中心（GameConfig）
 * ---------------------------------------------------------------------------
 * 所有"基础数据/可调参数"的唯一权威来源，方便集中查看与调参。
 * 依赖：无（纯数据，必须最先加载）。
 *
 * 分区：
 *   WORLD      地图尺寸
 *   CITY_DEFS  19 城静态定义（18 属三家 + 中立襄平；坐标/归属/初始资源/建筑/邻接，按汉末地理分布）
 *   PASS_DEFS  4 关隘静态定义（阳平关·濡须口·西陵为三方国境咽喉，虎牢关为中原要冲）
 *   TERRAIN    河道/山脉/森林控制点（地形确定性生成）
 *   FACTIONS   势力初始元数据（id/名/色板 key/玩家标记）
 *   STARTING   开局状态常量（政令点/民心/关隘驻军/初始日/状态版本）
 *   MILESTONES 里程碑链
 *   GENERALS   武将池（44 位：魏蜀吴各 12 + 在野 8，五维/特技/相性/初始归属）；游戏逻辑用，pixel-art.js 的 GENERAL_INFO 供展示页保留
 *   TALENT     人才系统参数（五维区间与字段名 / 登用公式系数 / 金费分档 / 三职 / 五维接入系数 / 特技目录）
 *   DIPLOMACY  外交系统参数（关系区间与开局基线 / 三态阈值与停战时长 / 五种动作金费与增益 / AI 攻打权重 / 请兵焦点）
 *   ECONOMY    内政系统参数（税收/开发/建造/征兵 + 建筑目录）
 *   MILITARY   军事系统参数（行军/战斗/伤亡/防守三档）
 *   SIEGE      围城相持参数（抵达三档判定/每日损耗/墙磨损/民心压力与民变开降/争城干涉/最长围城日数）
 *   EVENTS     旬事件表（权重/条件/选项与产出系数效果）
 *   DECREE     政令点参数（上限/恢复/各指令消耗）
 *   CLOCK      时钟参数（每游戏日毫秒）
 *   AI         AI 参数（参与势力/阶段阈值/冷却/征兵量）
 *   PRODUCTION 每日产出系数
 *   FX         地图战况表现时长（激战场/易主脉冲/来攻预警，视图态）
 *   STORAGE    存档参数（localStorage key / 定时间隔 / 日志上限）
 *   VICTORY    胜负判定参数（城池总数 / 判定日上限）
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

  // ---------- CITY_DEFS（19 城 = 魏9/蜀4/吴5 + 中立襄平，按汉末地理分布）----------
  // 坐标口径：col 自西向东、row 自北向南，18×12 格即「关中—中原—河北 / 巴蜀—江汉—江东」三段。
  // 归属口径：魏据司隶·雍·豫·兖·徐·青·冀·并与荆州北部（襄阳），蜀据益州全境（汉中·蜀郡·巴郡·巴东），
  //          吴据南郡·江夏·豫章·丹杨·会稽（长江以南与江东）。三方边界由关隘/汉水走廊构成。
  // owner 为演示用静态归属；troops/food/gold 为开局初值
  var CITY_DEFS = [
    // 魏 9 城（北方中原）
    { id: 'jinyang',   name: '晋阳', province: '并州', gx: 5,  gy: 1,  owner: 'wei', big: false, farm: '太原',   market: '祁县',   troops: 34000, food: 50000, gold: 22000, buildings: ['兵舍', '粮仓'],       neighbors: ['yecheng', 'changan'] },
    { id: 'yecheng',   name: '邺城', province: '冀州', gx: 10, gy: 2,  owner: 'wei', big: true,  farm: '魏郡',   market: '邯郸',   troops: 48000, food: 62000, gold: 33000, buildings: ['城墙', '兵舍'],       neighbors: ['jinyang', 'jinan', 'chenliu'] },
    { id: 'jinan',     name: '济南', province: '青州', gx: 15, gy: 3,  owner: 'wei', big: false, farm: '历城',   market: '东平陵', troops: 30000, food: 48000, gold: 24000, buildings: ['市场', '农田'],       neighbors: ['yecheng', 'xiapi', 'liaodong'] },
    { id: 'changan',   name: '长安', province: '司隶', gx: 2,  gy: 4,  owner: 'wei', big: true,  farm: '京兆',   market: '冯翊',   troops: 50000, food: 66000, gold: 36000, buildings: ['城墙', '粮仓', '兵舍'], neighbors: ['luoyang', 'jinyang', 'yangping'] },
    { id: 'luoyang',   name: '洛阳', province: '司隶', gx: 6,  gy: 4,  owner: 'wei', big: true,  farm: '河南',   market: '河内',   troops: 58000, food: 71000, gold: 42000, buildings: ['城墙', '市场', '人才府'], neighbors: ['changan', 'hulao', 'xuchang'] },
    { id: 'chenliu',   name: '陈留', province: '兖州', gx: 9,  gy: 4,  owner: 'wei', big: false, farm: '开封',   market: '济阴',   troops: 36000, food: 52000, gold: 26000, buildings: ['市场', '粮仓'],       neighbors: ['hulao', 'yecheng', 'xuchang', 'xiapi'] },
    { id: 'xiapi',     name: '下邳', province: '徐州', gx: 16, gy: 5,  owner: 'wei', big: false, farm: '睢陵',   market: '淮阴',   troops: 32000, food: 50000, gold: 25000, buildings: ['粮仓', '市场'],       neighbors: ['jinan', 'chenliu', 'ruxu'] },
    { id: 'xuchang',   name: '许昌', province: '豫州', gx: 8,  gy: 6,  owner: 'wei', big: true,  farm: '颍阳',   market: '长社',   troops: 42000, food: 58000, gold: 27000, buildings: ['城墙', '农田'],       neighbors: ['luoyang', 'chenliu', 'xiangyang'] },
    { id: 'xiangyang', name: '襄阳', province: '荆州', gx: 7,  gy: 8,  owner: 'wei', big: true,  farm: '樊城',   market: '宜城',   troops: 40000, food: 56000, gold: 26000, buildings: ['城墙', '粮仓'],       neighbors: ['xuchang', 'jiangling'] },
    // 蜀 4 城（益州：秦岭以南、三峡以西）
    { id: 'hanzhong',  name: '汉中', province: '益州', gx: 3,  gy: 6,  owner: 'shu', big: false, farm: '南郑',   market: '成固',   troops: 36000, food: 48000, gold: 20000, buildings: ['兵舍', '城墙'],       neighbors: ['yangping', 'chengdu'] },
    { id: 'chengdu',   name: '成都', province: '益州', gx: 1,  gy: 9,  owner: 'shu', big: true,  farm: '郫县',   market: '广都',   troops: 44000, food: 64000, gold: 30000, buildings: ['城墙', '兵舍', '粮仓'], neighbors: ['hanzhong', 'jiangzhou'] },
    { id: 'jiangzhou', name: '江州', province: '益州', gx: 3,  gy: 10, owner: 'shu', big: false, farm: '垫江',   market: '枳县',   troops: 26000, food: 46000, gold: 20000, buildings: ['兵舍', '农田'],       neighbors: ['chengdu', 'yongan'] },
    { id: 'yongan',    name: '永安', province: '益州', gx: 5,  gy: 9,  owner: 'shu', big: false, farm: '鱼复',   market: '南浦',   troops: 28000, food: 44000, gold: 18000, buildings: ['兵舍', '城墙'],       neighbors: ['jiangzhou', 'xiling'] },
    // 吴 5 城（南郡·江夏·豫章·丹杨·会稽：长江中下游以南）
    { id: 'jiangling', name: '江陵', province: '荆州', gx: 8,  gy: 9,  owner: 'wu',  big: true,  farm: '华容',   market: '当阳',   troops: 34000, food: 52000, gold: 24000, buildings: ['城墙', '粮仓'],       neighbors: ['xiling', 'xiangyang', 'jiangxia'] },
    { id: 'jiangxia',  name: '江夏', province: '荆州', gx: 10, gy: 10, owner: 'wu',  big: false, farm: '鄂县',   market: '沙羡',   troops: 32000, food: 50000, gold: 22000, buildings: ['兵舍', '市场'],       neighbors: ['jiangling', 'chaisang'] },
    { id: 'chaisang',  name: '柴桑', province: '扬州', gx: 12, gy: 10, owner: 'wu',  big: false, farm: '彭泽',   market: '历陵',   troops: 28000, food: 46000, gold: 20000, buildings: ['农田', '市场'],       neighbors: ['jiangxia', 'jianye'] },
    { id: 'jianye',    name: '建业', province: '扬州', gx: 16, gy: 8,  owner: 'wu',  big: true,  farm: '秣陵',   market: '湖熟',   troops: 46000, food: 60000, gold: 34000, buildings: ['城墙', '市场', '人才府'], neighbors: ['ruxu', 'chaisang', 'kuaiji'] },
    { id: 'kuaiji',    name: '会稽', province: '扬州', gx: 16, gy: 10, owner: 'wu',  big: false, farm: '山阴',   market: '永兴',   troops: 24000, food: 44000, gold: 22000, buildings: ['农田', '市场'],       neighbors: ['jianye'] },
    // 中立 1 城（辽东）：诸侯公孙度的根据地，开局无主——沿济南陆路一线可通，谁先取之谁得降附（诸侯中立城彻底方案）
    { id: 'liaodong',  name: '襄平', province: '辽东', gx: 17, gy: 1,  owner: null,  big: false, farm: '辽东',   market: '新昌',   troops: 26000, food: 40000, gold: 16000, buildings: ['城墙'],               neighbors: ['jinan'] }
  ];

  // ---------- PASS_DEFS（4 关隘，按历史战场分布）----------
  // link 是「关隘走廊」的唯一权威：关隘只与 link 里的城直接连通，未占领则这些走廊不通。
  // 城侧 neighbors 必须同时列出该关 id，道路才会铺到关口（tools/verify-routes.js 逐条断言，防止两侧漂移）。
  // 三方交界各置一关，任何两家之间都有可争夺的咽喉：阳平关=魏蜀、濡须口=魏吴、西陵=蜀吴；
  // 虎牢关是中原内部要冲（洛阳↔陈留 的司隶东大门），保留作魏地腹心战场，玩家为魏时最先能打到。
  // 官渡不再作独立节点：陈留↔许昌 直接连通，黄河/长江渡口由道路自动架桥呈现。
  var PASS_DEFS = [
    { id: 'hulao',    name: '虎牢关', gx: 7,  gy: 4,  link: ['luoyang', 'chenliu'], note: '司隶—兖州中原要冲：洛阳出虎牢即抵陈留，比绕行许昌快一日；三家共存的腹心战场' },
    { id: 'yangping', name: '阳平关', gx: 3,  gy: 5,  link: ['changan', 'hanzhong'], note: '关中—汉中咽喉：长安循陈仓·金牛道出阳平才入汉中，未占领则魏蜀完全不通' },
    { id: 'ruxu',     name: '濡须口', gx: 15, gy: 7,  link: ['xiapi', 'jianye'], note: '徐州—扬州淮南咽喉：下邳循淮水出濡须口才抵建业，未占领则魏吴东线被阻断' },
    { id: 'xiling',   name: '西陵',   gx: 6,  gy: 9,  link: ['yongan', 'jiangling'], note: '巴东—南郡三峡咽喉：永安出三峡即西陵，未占领则蜀吴中线不通' }
  ];
  // 「连接」界面文案一律由 link 派生（§3.8 配置化原则：不另写字符串，免得与 link 漂移）
  var CITY_NAME = {};
  CITY_DEFS.forEach(function (c) { CITY_NAME[c.id] = c.name; });
  PASS_DEFS.forEach(function (p) {
    p.connects = p.link.map(function (id) { return CITY_NAME[id] || id; }).join(' / ');
  });

  // ---------- TERRAIN 控制点（黄河/长江/秦岭/太行，节点格由 terrainAt 强制落陆）----------
  // riverN=黄河（西起陇右，经洛阳·陈留北岸，东北经济北入海）；riverS=长江（出三峡，经南郡·江夏·豫章，东北过建业入海）。
  // mountN=燕山·雁门北屏，mountW=秦岭（阳平关正处其山口），mountS=巫山与会稽山；河道与城池节点不重叠。
  var TERRAIN = {
    riverN:  [[0,3],[1,3],[2,3],[3,3],[4,3],[5,3],[6,3],[7,3],[8,3],[9,3],[10,3],[11,3],[12,3],[13,3],[14,2],[15,2],[16,2],[17,2]],
    riverS:  [[2,11],[3,11],[4,10],[5,10],[6,10],[7,10],[8,10],[9,10],[10,11],[11,11],[12,11],[13,11],[14,10],[15,9],[16,9],[17,9]],
    mountN:  [[6,0],[7,0],[8,0],[9,0],[10,0],[11,0],[12,0],[13,0],[14,1]],
    mountW:  [[0,1],[1,1],[1,3],[1,5],[2,5],[4,5],[5,5],[6,5]],
    mountS:  [[4,8],[5,8],[6,8]],
    forest:  [[7,6],[8,7],[11,6],[12,7],[13,6],[9,8],[11,8],[14,6],[16,9],[2,7],[4,2],[12,1],[3,7],[10,6],[13,11],[14,11],[15,11],[16,11],[17,11]],
    hashA: 73856093, hashB: 19349663   // 地形变体固定哈希盐（同一格永远同一变体）
  };

  // ---------- FACTIONS（势力初始元数据）----------
  // color 为色板 key（与 pixel-art.js FACTIONS.main 一致）；
  // isPlayer 为默认开局玩家势力，Wave 4 起可被 createInitialState(playerFactionId) 覆盖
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
    stateVersion: 5,        // Wave 5.2 siege/phase 升 v4；Wave 3 武将新增 kind/skill/compat/home/post/cityId/cooldownUntil → 升 v5，旧档提示不兼容（§2.1）
    decreePoints: 10,
    lastDecreeDay: 1,
    morale: 70,
    passGarrison: 6000,      // 关隘初始中立驻军：一夫当关
    taxBaseRate: 10          // 税率基准（taxFactor 以 10% 为 1.0）
  };

  // ---------- MILESTONES（里程碑链，Wave 5）----------
  // kind 决定达成方式：pass/general/defendHold 由 systems/milestones.js 的 notify() 触发；
  // cityCount 每日 evaluate() 扫描己方城数。reward 为达成奖励（金币入势力账本 / 政令点受上限夹取）。
  var MILESTONES = [
    { id: 'take_hulao',    text: '夺取虎牢关',   kind: 'pass',       target: 'hulao', reward: { gold: 800, decree: 1 } },
    { id: 'first_general', text: '招揽第一名将', kind: 'general',                     reward: { gold: 500 } },
    { id: 'hold_attack',   text: '守住一次进攻', kind: 'defendHold',                   reward: { gold: 600, decree: 1 } },
    { id: 'five_cities',   text: '控制五座城池', kind: 'cityCount',  target: 5,       reward: { gold: 1000, decree: 2 } }
  ];

  // ---------- GENERALS（武将池，Wave 3 · §3.7）----------
  // 44 位：魏 12 / 蜀 12 / 吴 12 / 在野群雄 8；faction 'other' → 初始在野（factionId=null）。
  // 立绘三级：12 位已定版帧武将用专属 spriteKey，其余一律通用 'general'（由势力色 + kind 换色，不新增像素资产）。
  // 五维口径：30–100（TALENT.stats），数值高低对应汉末公认的长短，非某一具体年份的严格考据；
  //           初始归属取 199–207 前后各将的主要阵营关联（如 黄忠 本在荆州、后归蜀）。
  //           人物取「汉末群像」：典韦（197 殁）·吕布（198 殁）等仍在池内作可招之将，属有意游戏化，不作年份考据。
  // role 为图鉴身份（与 pixel-art.js GENERAL_INFO 的 12 位保持一致），kind 决定展示配色：lord 君主 / war 武将 / civil 文臣。
  // kind='lord' 且 faction 非 other 者即该邦**主公**，每家恰好一位（吴主为孙权，孙策按猛将列）——
  //   由池派生成 TALENT.lords，供 talent 层拦「登用主公」与「主公出任三职」，界面候选过滤同读这一份判定。
  // skill 为特技标签，取值必在 TALENT.skills 目录内；compat 为相性势力（在野者可为 null）；
  // home 为在野滞留地（仅在野者有，图上无其根据地者留 null）。
  var GENERALS = [
    // 魏 12（专属立绘 4 + 通用 8）
    { id: 'caocao',     name: '曹操',   spriteKey: 'caocao',     faction: 'wei', role: '霸主', kind: 'lord',  weapon: '倚天剑',     force: 72, command: 96,  intelligence: 90, politics: 94, charm: 96, skill: '统略', loyalty: 100, age: 45, compat: 'wei', home: null },
    { id: 'simayi',     name: '司马懿', spriteKey: 'simayi',     faction: 'wei', role: '谋臣', kind: 'civil', weapon: '羽扇',       force: 40, command: 84,  intelligence: 98, politics: 92, charm: 78, skill: '神算', loyalty: 82,  age: 21, compat: 'wei', home: null },
    { id: 'xiahoudun',  name: '夏侯惇', spriteKey: 'xiahoudun',  faction: 'wei', role: '猛将', kind: 'war',   weapon: '长枪',       force: 90, command: 80,  intelligence: 55, politics: 55, charm: 70, skill: '武勇', loyalty: 95,  age: 45, compat: 'wei', home: null },
    { id: 'zhangliao',  name: '张辽',   spriteKey: 'zhangliao',  faction: 'wei', role: '名将', kind: 'war',   weapon: '钩镰刀',     force: 88, command: 89,  intelligence: 68, politics: 50, charm: 76, skill: '武勇', loyalty: 90,  age: 32, compat: 'wei', home: null },
    { id: 'xiahouyuan', name: '夏侯渊', spriteKey: 'general',    faction: 'wei', role: '猛将', kind: 'war',   weapon: '长枪',       force: 86, command: 82,  intelligence: 52, politics: 45, charm: 64, skill: '武勇', loyalty: 92,  age: 45, compat: 'wei', home: null },
    { id: 'caoren',     name: '曹仁',   spriteKey: 'general',    faction: 'wei', role: '名将', kind: 'war',   weapon: '佩刀',       force: 80, command: 90,  intelligence: 60, politics: 52, charm: 68, skill: '守御', loyalty: 92,  age: 33, compat: 'wei', home: null },
    { id: 'dianwei',    name: '典韦',   spriteKey: 'general',    faction: 'wei', role: '猛将', kind: 'war',   weapon: '双铁戟',     force: 98, command: 62,  intelligence: 35, politics: 30, charm: 52, skill: '无双', loyalty: 95,  age: 40, compat: 'wei', home: null },
    { id: 'xuchu',      name: '许褚',   spriteKey: 'general',    faction: 'wei', role: '猛将', kind: 'war',   weapon: '长枪',       force: 96, command: 60,  intelligence: 32, politics: 30, charm: 48, skill: '武勇', loyalty: 96,  age: 36, compat: 'wei', home: null },
    { id: 'zhanghe',    name: '张郃',   spriteKey: 'general',    faction: 'wei', role: '名将', kind: 'war',   weapon: '长枪',       force: 85, command: 88,  intelligence: 65, politics: 45, charm: 62, skill: '统略', loyalty: 88,  age: 40, compat: 'wei', home: null },
    { id: 'xuhuang',    name: '徐晃',   spriteKey: 'general',    faction: 'wei', role: '名将', kind: 'war',   weapon: '大斧',       force: 87, command: 86,  intelligence: 60, politics: 48, charm: 60, skill: '治军', loyalty: 90,  age: 45, compat: 'wei', home: null },
    { id: 'xunyu',      name: '荀彧',   spriteKey: 'general',    faction: 'wei', role: '文臣', kind: 'civil', weapon: '笏板',       force: 32, command: 45,  intelligence: 94, politics: 96, charm: 86, skill: '政通', loyalty: 92,  age: 48, compat: 'wei', home: null },
    { id: 'guojia',     name: '郭嘉',   spriteKey: 'general',    faction: 'wei', role: '谋臣', kind: 'civil', weapon: '羽扇',       force: 30, command: 50,  intelligence: 97, politics: 78, charm: 84, skill: '奇计', loyalty: 94,  age: 37, compat: 'wei', home: null },
    // 蜀 12（专属立绘 4 + 通用 8）
    { id: 'guanyu',     name: '关羽',   spriteKey: 'guanyu',     faction: 'shu', role: '名将', kind: 'war',   weapon: '青龙偃月刀', force: 97, command: 94,  intelligence: 75, politics: 60, charm: 90, skill: '无双', loyalty: 100, age: 40, compat: 'shu', home: null },
    { id: 'zhangfei',   name: '张飞',   spriteKey: 'zhangfei',   faction: 'shu', role: '猛将', kind: 'war',   weapon: '丈八蛇矛',   force: 98, command: 85,  intelligence: 40, politics: 32, charm: 58, skill: '武勇', loyalty: 98,  age: 35, compat: 'shu', home: null },
    { id: 'zhaoyun',    name: '赵云',   spriteKey: 'zhaoyun',    faction: 'shu', role: '名将', kind: 'war',   weapon: '龙胆亮银枪', force: 96, command: 86,  intelligence: 62, politics: 50, charm: 82, skill: '武勇', loyalty: 96,  age: 33, compat: 'shu', home: null },
    { id: 'zhugeliang', name: '诸葛亮', spriteKey: 'zhugeliang', faction: 'shu', role: '谋臣', kind: 'civil', weapon: '羽扇',       force: 38, command: 88,  intelligence: 100, politics: 95, charm: 92, skill: '神算', loyalty: 100, age: 27, compat: 'shu', home: null },
    { id: 'liubei',     name: '刘备',   spriteKey: 'general',    faction: 'shu', role: '君主', kind: 'lord',  weapon: '双股剑',     force: 73, command: 80,  intelligence: 72, politics: 82, charm: 98, skill: '德望', loyalty: 100, age: 39, compat: 'shu', home: null },
    { id: 'huangzhong', name: '黄忠',   spriteKey: 'general',    faction: 'shu', role: '名将', kind: 'war',   weapon: '弓',         force: 92, command: 84,  intelligence: 55, politics: 42, charm: 66, skill: '神射', loyalty: 85,  age: 60, compat: 'shu', home: null },
    { id: 'weiyuan',    name: '魏延',   spriteKey: 'general',    faction: 'shu', role: '猛将', kind: 'war',   weapon: '大刀',       force: 90, command: 86,  intelligence: 58, politics: 40, charm: 52, skill: '武勇', loyalty: 82,  age: 40, compat: 'shu', home: null },
    { id: 'yanyan',     name: '严颜',   spriteKey: 'general',    faction: 'shu', role: '名将', kind: 'war',   weapon: '长枪',       force: 85, command: 80,  intelligence: 52, politics: 48, charm: 64, skill: '忠烈', loyalty: 78,  age: 58, compat: 'shu', home: null },
    { id: 'pangtong',   name: '庞统',   spriteKey: 'general',    faction: 'shu', role: '谋臣', kind: 'civil', weapon: '羽扇',       force: 32, command: 65,  intelligence: 96, politics: 88, charm: 80, skill: '奇计', loyalty: 88,  age: 28, compat: 'shu', home: null },
    { id: 'fazheng',    name: '法正',   spriteKey: 'general',    faction: 'shu', role: '谋臣', kind: 'civil', weapon: '笏板',       force: 30, command: 58,  intelligence: 92, politics: 80, charm: 68, skill: '奇计', loyalty: 85,  age: 45, compat: 'shu', home: null },
    { id: 'maliang',    name: '马良',   spriteKey: 'general',    faction: 'shu', role: '文臣', kind: 'civil', weapon: '笏板',       force: 30, command: 48,  intelligence: 88, politics: 92, charm: 86, skill: '政通', loyalty: 88,  age: 22, compat: 'shu', home: null },
    { id: 'mizhu',      name: '糜竺',   spriteKey: 'general',    faction: 'shu', role: '文臣', kind: 'civil', weapon: '算筹',       force: 30, command: 35,  intelligence: 66, politics: 84, charm: 80, skill: '商才', loyalty: 95,  age: 50, compat: 'shu', home: null },
    // 吴 12（专属立绘 3 + 通用 9）
    { id: 'zhouyu',     name: '周瑜',   spriteKey: 'zhouyu',     faction: 'wu',  role: '都督', kind: 'war',   weapon: '佩剑',       force: 78, command: 97,  intelligence: 96, politics: 86, charm: 93, skill: '统略', loyalty: 98,  age: 25, compat: 'wu',  home: null },
    // 孙策 200 年即卒、此后吴主为孙权，故按「霸王」猛将列，不与孙权并立为 lord（每家阵营 lord 唯一，见下 LORDS 派生）
    { id: 'sunce',      name: '孙策',   spriteKey: 'sunce',      faction: 'wu',  role: '霸王', kind: 'war',   weapon: '长枪',       force: 92, command: 90,  intelligence: 68, politics: 60, charm: 88, skill: '无双', loyalty: 100, age: 25, compat: 'wu',  home: null },
    { id: 'ganning',    name: '甘宁',   spriteKey: 'ganning',    faction: 'wu',  role: '猛将', kind: 'war',   weapon: '铃刀',       force: 88, command: 78,  intelligence: 50, politics: 38, charm: 60, skill: '武勇', loyalty: 88,  age: 40, compat: 'wu',  home: null },
    { id: 'sunquan',    name: '孙权',   spriteKey: 'general',    faction: 'wu',  role: '君主', kind: 'lord',  weapon: '佩剑',       force: 70, command: 84,  intelligence: 82, politics: 90, charm: 94, skill: '德望', loyalty: 100, age: 18, compat: 'wu',  home: null },
    { id: 'taishici',   name: '太史慈', spriteKey: 'general',    faction: 'wu',  role: '猛将', kind: 'war',   weapon: '弓',         force: 93, command: 80,  intelligence: 55, politics: 42, charm: 72, skill: '神射', loyalty: 88,  age: 36, compat: 'wu',  home: null },
    { id: 'lvmeng',     name: '吕蒙',   spriteKey: 'general',    faction: 'wu',  role: '名将', kind: 'war',   weapon: '佩刀',       force: 82, command: 92,  intelligence: 80, politics: 55, charm: 66, skill: '博学', loyalty: 88,  age: 30, compat: 'wu',  home: null },
    { id: 'luxun',      name: '陆逊',   spriteKey: 'general',    faction: 'wu',  role: '谋臣', kind: 'civil', weapon: '羽扇',       force: 58, command: 95,  intelligence: 96, politics: 90, charm: 86, skill: '统略', loyalty: 90,  age: 20, compat: 'wu',  home: null },
    { id: 'chengpu',    name: '程普',   spriteKey: 'general',    faction: 'wu',  role: '宿将', kind: 'war',   weapon: '铁鞭',       force: 86, command: 84,  intelligence: 56, politics: 48, charm: 70, skill: '守御', loyalty: 90,  age: 60, compat: 'wu',  home: null },
    { id: 'huanggai',   name: '黄盖',   spriteKey: 'general',    faction: 'wu',  role: '宿将', kind: 'war',   weapon: '铁鞭',       force: 84, command: 78,  intelligence: 52, politics: 46, charm: 62, skill: '忠烈', loyalty: 92,  age: 56, compat: 'wu',  home: null },
    { id: 'lusu',       name: '鲁肃',   spriteKey: 'general',    faction: 'wu',  role: '文臣', kind: 'civil', weapon: '笏板',       force: 60, command: 82,  intelligence: 89, politics: 92, charm: 88, skill: '政通', loyalty: 92,  age: 38, compat: 'wu',  home: null },
    { id: 'zhangzhao',  name: '张昭',   spriteKey: 'general',    faction: 'wu',  role: '文臣', kind: 'civil', weapon: '笏板',       force: 30, command: 45,  intelligence: 85, politics: 94, charm: 78, skill: '博学', loyalty: 86,  age: 45, compat: 'wu',  home: null },
    { id: 'lingtong',   name: '凌统',   spriteKey: 'general',    faction: 'wu',  role: '猛将', kind: 'war',   weapon: '双刀',       force: 85, command: 76,  intelligence: 45, politics: 38, charm: 64, skill: '武勇', loyalty: 88,  age: 25, compat: 'wu',  home: null },
    // 在野群雄 8（faction 'other' → factionId null；忠诚为投靠意愿基线，越低越易登用）
    // home 是「滞留地」：取图上可寻访的城；凉州·金城不在 18+1 城图内，韩遂 home 仍留空（无固定滞留地），
    // 公孙度自 v1.31 起据中立襄平（诸侯中立城彻底方案），其滞留地与根据地同为 襄平。
    //   界面只标「在野」，任何己方城皆可出使（不再享本城滞留优先）。
    // 吕布（198 殁）·张鲁·刘璋 的滞留地按史实标注，而该城在图上已归三家 —— 贤才走「敌城藏贤」的登用入口，
    //   诸侯（张鲁 据 汉中、刘璋 据 成都）则不得登用，改走「夺其根据地即举城降附」（§3.7 归属分层第二刀，
    //   由 NOBLES 派生、talent 层 tierOf 与 surrenderNobles 单点落地）。
    { id: 'lubu',       name: '吕布',   spriteKey: 'lubu',       faction: 'other', role: '群雄', kind: 'war',   weapon: '方天画戟',   force: 100, command: 82, intelligence: 30, politics: 30, charm: 72, skill: '桀骜', loyalty: 35, age: 40, compat: null,   home: 'xiapi' },
    { id: 'zhangyan',   name: '张燕',   spriteKey: 'general',    faction: 'other', role: '群雄', kind: 'war',   weapon: '长枪',       force: 84, command: 82,  intelligence: 58, politics: 42, charm: 60, skill: '武勇', loyalty: 45, age: 45, compat: 'wei',  home: 'jinyang' },
    { id: 'hansui',     name: '韩遂',   spriteKey: 'general',    faction: 'other', role: '群雄', kind: 'war',   weapon: '长枪',       force: 72, command: 80,  intelligence: 64, politics: 58, charm: 76, skill: '桀骜', loyalty: 40, age: 55, compat: null,   home: null },
    { id: 'zhanglu',    name: '张鲁',   spriteKey: 'general',    faction: 'other', role: '诸侯', kind: 'lord',  weapon: '如意',       force: 45, command: 55,  intelligence: 72, politics: 78, charm: 84, skill: '德望', loyalty: 42, age: 50, compat: 'wei',  home: 'hanzhong' },
    { id: 'liuzhang',   name: '刘璋',   spriteKey: 'general',    faction: 'other', role: '诸侯', kind: 'lord',  weapon: '佩剑',       force: 35, command: 48,  intelligence: 58, politics: 70, charm: 72, skill: '政通', loyalty: 45, age: 40, compat: 'shu',  home: 'chengdu' },
    { id: 'gongsundu',  name: '公孙度', spriteKey: 'general',    faction: 'other', role: '诸侯', kind: 'lord',  weapon: '佩刀',       force: 78, command: 76,  intelligence: 60, politics: 56, charm: 58, skill: '桀骜', loyalty: 38, age: 55, compat: null,   home: 'liaodong' },
    { id: 'simahui',    name: '司马徽', spriteKey: 'general',    faction: 'other', role: '名士', kind: 'civil', weapon: '麈尾',       force: 30, command: 35,  intelligence: 92, politics: 82, charm: 90, skill: '识鉴', loyalty: 40, age: 60, compat: 'shu',  home: 'xiangyang' },
    { id: 'xushu',      name: '徐庶',   spriteKey: 'general',    faction: 'other', role: '谋臣', kind: 'civil', weapon: '佩剑',       force: 62, command: 74,  intelligence: 90, politics: 82, charm: 84, skill: '奇计', loyalty: 45, age: 35, compat: 'shu',  home: 'xuchang' }
  ];

  // ---------- 主公派生（§3.7 归属分层第一刀）----------
  // 阵营里 kind='lord' 的唯一那位即「开局之主」，只从 GENERALS 派生、不另写名单，免得与武将池漂移。
  // 一位都没有或有两位（如 孙策 与 孙权 并立）时该行落 null，由 tools/verify-talent.js 判负，绝不静默取首个。
  var LORDS = {};
  FACTIONS.forEach(function (f) {
    var hit = GENERALS.filter(function (g) { return g.faction === f.id && g.kind === 'lord'; });
    LORDS[f.id] = hit.length === 1 ? hit[0].id : null;
  });

  // ---------- 诸侯派生（§3.7 归属分层第二刀）----------
  // 在野池里 kind='lord' 者即「据城诸侯」（张鲁 据 汉中、刘璋 据 成都、公孙度 据 中立襄平）：不得登用，夺其根据地则举城降附。
  // 只从武将池派生、绝不另写名单；id → 根据地城 id，home 缺失或图上无此城即落 null 由校验判负。
  // 群雄（吕布 / 张燕 / 韩遂，kind='war'）与贤才（司马徽 / 徐庶，kind='civil'）都不进此表；
  // 公孙度自 v1.31 起改 kind='lord' 据中立襄平（诸侯中立城彻底方案：诸侯不必再寄身三家城池）。
  var NOBLES = {};
  GENERALS.forEach(function (g) {
    if (g.faction !== 'other' || g.kind !== 'lord') return;
    NOBLES[g.id] = g.home || null;
  });

  // ---------- TALENT（人才系统参数，Wave 3 · §3.7）----------
  // stats：五维合法区间（校验与后续生成用）；posts：每城可设的三职（太守/军师/指挥）。
  // recruit：登用成功率 p = clamp(base + 魅力差×charmDiff + 相性×compat − 忠诚×loyaltyK + 特技修正 + 军师智力×advisorBonus, pMin, pMax)；
  //          失败或已登用者进入 cooldownDays 冷却，防同旬刷将；goldTiers 按五维总和分档收费（升序，取最后一个 sum ≤ 总和 的门槛档）。
  // hostileBelow：与目标所属势力关系低于此值视为敌对，不得挖角在任将（外交在子批③接入，此前关系为空即中立）；
  //  advisorBonus：出发城有军师时按其智力追加的成功率加成（魅力始终取势力最高魅力武将）。
  var TALENT = {
    stats: { min: 30, max: 100 },
    // lords：势力 id → 开局之主武将 id（由 GENERALS 派生，见上）。逻辑层据此拦登用与任命，界面据此过滤候选
    lords: LORDS,
    // nobles：在野诸侯 id → 根据地城 id（同样由池派生）。talent 层据此分组、按城归属决定拦登用还是破城降附，界面据此分组
    nobles: NOBLES,
    posts: ['governor', 'advisor', 'commander'],
    postLabels: { governor: '太守', advisor: '军师', commander: '指挥' },
    // 名牌角标单字（头像太小放不下两字职务）：太守取「守」、军师取「军」，指挥取史称督军之「督」
    postBadges: { governor: '守', advisor: '军', commander: '督' },
    // 各职主维（面板排序、候选推荐与加成口径同一来源，视图层不再自行判定）
    postStats: { governor: 'politics', advisor: 'intelligence', commander: 'command' },
    // 五维字段序与名称：名牌串、总和计算、帮助文案都从这里取，视图不另排一遍
    statKeys: ['force', 'command', 'intelligence', 'politics', 'charm'],
    statLabels: { force: '武力', command: '统御', intelligence: '智力', politics: '政治', charm: '魅力' },
    statShorts: { force: '武', command: '统', intelligence: '智', politics: '政', charm: '魅' },
    // 候选名额：任命页每职按主维列前 appointTop 人；登用页按归属分层各自取前 N 人（tiers 顺序即页面分组顺序）。
    // 面板与帮助文案同读这几个数（绝不在文案里写第二遍），名册页不受名额限制故全列。
    // 分成四组而非共用一个总名额，是为了让「别部在任」的挖角入口不至于被在野占满（台账 id 39）。
    // #60 再平衡（44 员池口径）：noble 3 = 开局三诸侯（张鲁/刘璋/公孙度）恰好全列（旧值 2 会裁掉公孙度）；
    //   sage/warlord 提到 6 —— 灭国清算（§4.1）后整邦文臣/武人转在野，旧值 4 会把涌入的名臣裁在面板外；
    //   serving 8 —— 36 员在任池按忠诚升序列出（见 tierSortBy），8 个名额覆盖「易挖的中坚将」主价位段。
    appointTop: 6,
    tiers: ['sage', 'warlord', 'noble', 'serving'],
    tierLabels: { sage: '贤才', warlord: '群雄', noble: '诸侯', serving: '别部在任' },
    // 各层登用页排序主键（#60 再平衡入配置）：statSum = 五维总和降序（强者在前列）；
    //   loyalty = 忠诚升序（易挖者在前列）——serving 层 36 员若按五维总和排，8 个名额永远被
    //   曹操/周瑜级 8000 金终局将占据（忠诚 98~100，成功率 5%~35%），1800~3200 金的中坚将
    //   永远不可见；按忠诚升序则先列忠 78~88 的可挖之人，挖走一人名单即滚动补位，终局级
    //   人物等他们灭国转在野后自然出现在 sage/warlord 层。
    tierSortBy: { sage: 'statSum', warlord: 'statSum', noble: 'statSum', serving: 'loyalty' },
    tierNotes: {
      sage: '在野文臣谋士，常态寻访即可登用',
      warlord: '在野武人豪帅（含亡国之君），忠诚较高须靠相性与军师',
      noble: '据城之主，城在他邦则不可登用、须破城令其降附，城已归我邦则随土待登用',
      serving: '他邦在任之将，按忠诚升序列易挖者，可重金挖角（与之交恶则不可挖）'
    },
    recruitGroups: { sage: 6, warlord: 6, noble: 3, serving: 8 },
    recruit: {
      base: 0.35, charmDiff: 0.01, compat: 0.15, loyaltyK: 0.35,
      pMin: 0.05, pMax: 0.95, cooldownDays: 15, hostileBelow: -50,
      freeLoyalty: 40, joinLoyalty: 65, advisorBonus: 0.10,
      // 来投后的忠诚基线：被挖角 joinLoyalty、举城降附 surrenderLoyalty（失国来投低于主动受挖），
      // 相性与新主契合者再 +compatLoyalty。视图层不得另写这三个数。
      surrenderLoyalty: 45, compatLoyalty: 10
    },
    // 五维接入系数（子批②，§3.7 生效映射表）：一切加成都走「系数 × 五维/100」，
    // 未任命（无将领对象）时系数项恒为 0，出兵战力/守军战力/产出与 Wave 2 基线逐位一致。
    effects: {
      atkForce: 0.30,          // 指挥武力 → 出兵战力 ×(1 + force/100 × 0.30)
      atkCommand: 0.15,        // 指挥统御 → 出兵战力追加 ×(1 + command/100 × 0.15)
      defCommand: 0.30,        // 本城指挥统御 → 守军战力 ×(1 + command/100 × 0.30)
      marchCapBase: 10000,     // 委任指挥后单路带兵基数（未委任不限，保持 Wave 2 口径）
      marchCapCommand: 200,    // 统御每点再 +200 兵（统御 96 → 29,200，弱将统兵反而受束）
      politicsGold: 0.30,      // 太守政治 → 每日金币产出
      politicsFood: 0.30,      // 太守政治 → 每日粮草产出
      politicsDevelop: 0.20,   // 太守政治 → 开发增益（商/农单次 +12 ×(1 + pol/100 × 0.20)）
      eventAdvice: 0.60,       // 军师智力 → 旬事件采纳贤策的概率增益（p = floor + int/100 × 本值）
      adviceFloor: 0.20,       // 贤策保底采纳率（庸才偶尔也说对一句）
      techSpeed: 0.20,         // 军师智力 → 科技研发速度（Wave 6 科技落地后接入，本波仅预留系数）
      skillBoost: 0.15         // 特技主维命中该项时，该项加成再 ×(1 + 0.15)
    },
    goldTiers: [
      { sum: 0, gold: 800 },
      { sum: 300, gold: 1800 },
      { sum: 340, gold: 3200 },
      { sum: 380, gold: 5000 },
      { sum: 420, gold: 8000 }
    ],
    // 特技目录：stat 为该特技加成的主维（五维接入在子批②落地），recruit 为作为登用目标时的成功率修正
    skills: {
      武勇: { stat: 'force' },
      神射: { stat: 'force' },
      无双: { stat: 'force' },
      忠烈: { stat: 'force', recruit: -0.10 },
      桀骜: { stat: 'force', recruit: 0.08 },
      统略: { stat: 'command' },
      治军: { stat: 'command' },
      守御: { stat: 'command' },
      奇计: { stat: 'intelligence' },
      神算: { stat: 'intelligence' },
      博学: { stat: 'intelligence' },
      政通: { stat: 'politics' },
      商才: { stat: 'politics' },
      德望: { stat: 'charm', recruit: 0.06 },
      识鉴: { stat: 'charm', recruit: 0.10 }
    }
  };

  // ---------- DIPLOMACY（外交关系，Wave 3 子批③ · §3.7）----------
  // 关系值 −100~100 写在 GS.factions[].relations[他势力id]，三态一律由关系派生，不另存标志位：
  //   交兵 = rel ≤ warBelow；同盟 = rel ≥ allySet；停战 = truces[t] > 当日（到期在读取时判定，无需每日结算）。
  //   allyMin（可请盟线）低于 allySet（结盟礼成值）：光靠赠礼也能堆到同盟，正式结盟只是省几步并留出缓冲。
  // init 为 199~207 年间的态势基线（官渡前后魏强、孙氏割江东、刘曹尚未公开决裂），取值全部高于 TALENT.recruit.hostileBelow，
  // 保证子批①② 与 Wave 2 的挖角/出兵基线零漂移。宣战/结盟直接把关系写到 warSet/allySet（越过阈值即成态），
  // 背盟（攻打盟友）一步跌到 betraySet 并进入交兵；占领城池与挖角在任将按 captureDrop/poachDrop 扣分。
  var DIPLOMACY = {
    min: -100, max: 100,
    init: { wei_shu: -30, wei_wu: -20, shu_wu: 15 },
    warBelow: -50, allyMin: 50,
    warSet: -70, allySet: 80, betraySet: -90, truceSet: 0,
    truceDays: 40,
    focusDays: 15,           // 请兵奏效后盟友维持该出兵意愿的游戏日数
    captureDrop: -12, poachDrop: -15,
    cost: { truceGold: 1500, giftGold: 800, requestGold: 1200 },
    gain: { gift: 12, request: 6 },
    aiWeight: { war: 1.6, neutral: 1.0, truce: 0.35, ally: 0 },   // 键与 statusOf 的状态名一致
    focusBoost: 1.5          // 请兵焦点方在 AI 目标加权里的加成（0 = 关闭请兵效果）
  };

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
    marchTilesPerDay: 1,       // 每日行军格数：行军天数 = 道路格数 ÷ 本值（寻路代价与 ETA 同源）
    minTroops: 1000,
    atkPct: 0.45,
    defPct: 0.5,
    wallBonus: 8000,
    winCapturePct: 0.4,
    winSurvivorPct: 0.6,
    loseSurvivorPct: 0.5,
    loseDefenderPct: 0.75,     // 败局守军折损系数（原内联 0.75）
    passGarrisonFactor: 0.75,  // 攻关失败守军折损系数（原内联 0.75）

    // 防守指令（Wave 5，§3.6）：三档投入——投兵力按城内现有兵力比例、金币立时消耗、
    // bonus 叠加在 defPct 上；到期由 clock 每日结算清零，投入兵力不退还（修筑布防的代价）。
    // 重复下令允许：档位与到期日刷新，投兵差额「多退少补」。
    defend: {
      durationDays: 10,
      tiers: [
        { id: 'alert', label: '警戒', troopsPct: 0.10, gold: 200,  bonus: 0.10 },
        { id: 'firm',  label: '固守', troopsPct: 0.20, gold: 500,  bonus: 0.20 },
        { id: 'last',  label: '死守', troopsPct: 0.30, gold: 1000, bonus: 0.30 }
      ],
      minKeep: 1              // 投兵后城内至少留 1 兵（防搬空）
    }
  };

  // ---------- 围城相持（Wave 5.2，military.js 共用）----------
  // 抵达当日只算一次「战力比 R = 攻方战力 ÷ 守方战力」，公式与 settleMarch/settleSiege 同源：
  //   R ≥ swiftRatio → 当日破城（战力占优即速克，沿用 Wave 2 口径，优势局不变慢）；
  //   R < withdrawRatio → 兵力悬殊，当日退回（不空耗）；
  //   其间 → 转入围城相持：守军逐日折损、城墙逐日磨损、民心逐日受压，R 逐日上升，
  //          达 swiftRatio 即破城；满 maxDays 不克或被援军压回 withdrawRatio 以下则退兵。
  // 即围城只解决一件事：把「差一点的攻坚」变成「以时间换破城」，而不是另立一套胜负公式。
  // 相持期另有两条时间维度的支线（都读同一套 defenseOf/atkRatio，不另立公式）：
  //   民心崩 → 民变（守军逃散、墙再损）→ 更低的民心与墙使 R 上升，久围可致内应开降；
  //   同处一城下的异势力围军互相干涉，争城者越多各自折得越快。
  // 注意与 FX.siegeMs 区分：FX 是地图特效时长（视图态），本区是战斗持续规则（GameState）。
  var SIEGE = {
    swiftRatio: 1.0,        // 战力比 ≥ 本值 → 当日破城（抵达判定与围城破城共用同一阈值）
    withdrawRatio: 0.6,     // 战力比 < 本值 → 攻不动，当日退回出发节点（悬殊局不空耗）
    maxDays: 6,             // 最长围城日数（1× 下 3 分钟），期满不克自动退兵
    atkDailyLossPct: 0.02,  // 攻方每日损耗系数（攻城伤亡、疫与粮）
    defDailyLossPct: 0.10,  // 守方每日折损系数（守军伤亡逃亡、粮尽）——围城收益的主要来源
    wallWearPct: 0.15,      // 城墙加成每日磨损系数（围城筑垒渐次破墙）
    moraleDailyDrop: 5,     // 被围城池民心每日下降（围城压力，经税收影响产出，并通向民变与开降）
    // 久围民疲：民心是守城意志，被围、重税与疫病天灾都会磨掉它。跌破 riotMorale 即生民变
    // （守军逃散、城墙再遭一次内部破坏），每轮围城只生一次；跌破 surrenderMorale 且围军仍压得住
    // （战力比 ≥ withdrawRatio）则城内应开降，直接破城——史实上久围之城多非力破而是内生变。
    riotMorale: 45,         // 民心 ≤ 本值 → 触发民变
    riotGuardLossPct: 0.08, // 民变导致守军逃散比例（布防兵同折）
    riotWallLossPct: 0.10,  // 民变额外损坏城墙剩余比
    surrenderMorale: 32,    // 民心 ≤ 本值且围军战力比 ≥ withdrawRatio → 内应开降（复用破城链路）
    // 一城下若同时有异势力围军（三方争同一要城），彼此不容、日夜相攻，各按对手数追加损耗
    rivalLossPct: 0.03,     // 每多一路异势力围军，本路每日额外折损比例
    // ---------- 围城变数（粮道断绝、疫病、夜袭、统将技能） ----------
    // 全部只作用于相持期逐日结算，不新增终局分支：概率事件命中后仍走既有消耗链路，
    // 由同一套阈值重判破城/开降/退兵；随机层与 events/talent/scout 同约定，military.js 内 rng 可注入（MIL.setRng）。
    // 粮道断绝：被围城所有邻节点（城与关）均不属守方 → 城外粮道皆断。守军日损与民心日降各加一档，
    // 城墙磨损不变（断粮不助破墙）；每轮围城只记一次战报（siege.cut 记发生日）。
    supply: {
      defDailyLossAdd: 0.05,  // 断粮时守方每日折损追加（绝对值加在 defDailyLossPct 上，布防兵同折）
      moraleDailyAdd: 3       // 断粮时民心每日额外下降
    },
    // 疫病：围营日久、尸气蒸腾，自第 fromDay 日起每日掷疫（chance），未爆发次日再掷，每轮围城最多一次；
    // 爆发当日双方各折 lossPct（营中瘟疫无差别），守方民心再降 moraleDrop。攻方领将有神算 → 概率按 eventChanceRelief 压低。
    plague: {
      fromDay: 2,             // 相持满 N 日才可能生疫（抵达当日不计）
      chance: 0.15,           // 每日掷疫概率
      lossPct: 0.06,          // 爆发当日双方各按本比例折损
      moraleDrop: 6           // 爆发当日守方民心额外下降
    },
    // 夜袭：守军尚有余力（≥ minGuard）且相持满 fromDay 日，每日掷夜袭（chance），
    // 得手攻方额外折 atkLossPct、夜袭者折 defLossPct（奇兵小股，折损远小于劫营所得）。
    night: {
      fromDay: 2,             // 相持满 N 日守军才可能出城夜袭
      chance: 0.12,           // 每日掷夜袭概率
      atkLossPct: 0.05,       // 夜袭得手时攻方额外折损
      defLossPct: 0.01,       // 夜袭者折损
      minGuard: 3000          // 守军低于本值不再夜袭（残城只求自保）
    },
    // 统将技能（复用 TALENT.skills 特技目录，不新增字段）：守御（守将）→ 守军日损与城墙磨损按比例减免；
    // 统略（攻方领将）→ 攻方日损减免；神算（攻方领将）→ 夜袭与疫病概率按比例压低（料敌先机、营中防疫）。
    commander: {
      defSkill: '守御',
      defLossRelief: 0.35,    // 守御：守军日损 ×(1-本值)，布防兵同折
      wallWearRelief: 0.30,   // 守御：城墙磨损 ×(1-本值)
      atkSkill: '统略',
      atkLossRelief: 0.30,    // 攻方领将有统略 → 攻方日损 ×(1-本值)
      foresightSkill: '神算',
      eventChanceRelief: 0.40 // 攻方领将有神算 → 夜袭/疫病概率 ×(1-本值)
    }
  };

  // ---------- EVENTS（旬事件，Wave 5，§3.4）----------
  // 每旬首日（day = 1/11/21…，即 (day-1) % xunDays === 0）按 chance 掷一次；命中后在
  // weight>0 且 when 条件满足的事件里按权重抽 1 件（同旬最多 1 件）。
  // 玩家势力事件入 events.pending 等弹窗处置；AI 势力与「全部忽略」托管走 default:true 的选项。
  // 效果口径：只改产出系数（写 city.mods，带到期日）与民心，goldCost 走势力账本，
  //           不直接改城池粮/兵底数（避免数值失控，§3.4）。
  var EVENTS = {
    xunDays: 10,               // 一旬 = 10 游戏日
    chance: 0.55,              // 每旬有事件发生的概率（其余旬平静，不打断节奏）
    pendingCap: 3,             // 玩家挂起队列上限，超出即按默认选项自动了结最早一件
    autoAfterDays: 3,          // 挂起超过 N 个游戏日未处置 → 按默认选项自动了结（托管兜底）
    // Wave 3 子批② 军师贤策（§3.7 智力 → 旬事件有利结果概率）：把候选选项折算成同一分值以便比较，
    // 采纳与否的概率由 TALENT.effects（adviceFloor / eventAdvice）算，本处只定义「什么算有利」。
    advice: { morale: 1, modPerDay: 5, goldPer: 0.001 },
    defs: [
      {
        id: 'refugees', name: '流民投奔', weight: 20, target: 'rich', when: { minDay: 6 },
        text: '郡县流民数百户携幼来投，愿入籍屯田。',
        options: [
          { text: '接纳屯田', mods: [{ kind: 'food', factor: 1.20, days: 10 }], morale: 3, default: true, log: '流民入籍，{city}粮草产出 +20%（10 日）' },
          { text: '拒之门外', morale: -4, log: '拒绝流民入境，{city}民心 -4' }
        ]
      },
      {
        id: 'caravan', name: '商队过境', weight: 18, target: 'trade', when: { minDay: 11, building: '市场' },
        text: '一行商旅欲借道赴邻郡，愿输税关市以求庇护。',
        options: [
          { text: '征税放行', mods: [{ kind: 'gold', factor: 1.25, days: 8 }], log: '向商队征税，{city}金币产出 +25%（8 日）', default: true },
          { text: '免税招徕', morale: 4, mods: [{ kind: 'gold', factor: 1.12, days: 15 }], log: '免税招徕商旅，{city}民心 +4、金币产出 +12%（15 日）' }
        ]
      },
      {
        id: 'plague', name: '疫病流行', weight: 14, target: 'rich', when: { minDay: 16 },
        text: '城中水井染疠，病者日增，田畴几近停耕。',
        options: [
          { text: '延医隔离', goldCost: 300, mods: [{ kind: 'food', factor: 0.85, days: 6 }], log: '出资延医隔离，{city}粮草产出 -15%（6 日）', default: true },
          { text: '听之任之', morale: -8, mods: [{ kind: 'food', factor: 0.60, days: 12 }, { kind: 'gold', factor: 0.75, days: 12 }], log: '疫病蔓延不受，{city}产出大损（12 日）、民心 -8' }
        ]
      },
      {
        id: 'bandits', name: '黄巾余党', weight: 16, target: 'weak', when: { minDay: 11 },
        text: '黄巾余党数千掠县，兵锋直指城郊村落。',
        options: [
          { text: '坚壁清野', mods: [{ kind: 'food', factor: 0.80, days: 6 }], log: '坚壁清野避其锋，{city}郊野粮草 -20%（6 日）', default: true },
          { text: '赏勇出剿', goldCost: 400, morale: 5, mods: [{ kind: 'food', factor: 0.90, days: 4 }], log: '赏钱出城急剿，{city}民心 +5、短期粮草 -10%（4 日）' }
        ]
      },
      {
        id: 'sage', name: '名士求见', weight: 12, target: 'trade', when: { minDay: 21, goldMin: 500 },
        text: '一位避乱名士携图籍求见，观望主公是否礼贤。',
        options: [
          { text: '厚礼留居', goldCost: 500, morale: 5, mods: [{ kind: 'gold', factor: 1.08, days: 15 }, { kind: 'food', factor: 1.08, days: 15 }], log: '礼聘名士劝课农商，{city}农商产出 +8%（15 日）、民心 +5', default: true },
          { text: '婉言相送', log: '婉拒名士，未有所得' }
        ]
      },
      {
        id: 'disaster', name: '天灾歉收', weight: 12, target: 'rich', when: { minDay: 21 },
        text: '连日霖雨溃堤，禾稼浸水，里正请减赋。',
        options: [
          { text: '减免赋税', morale: 6, mods: [{ kind: 'gold', factor: 0.75, days: 10 }, { kind: 'food', factor: 0.85, days: 10 }], log: '减免受灾赋税，{city}民心 +6、产出受抑（10 日）', default: true },
          { text: '照常征缴', morale: -6, mods: [{ kind: 'food', factor: 0.70, days: 10 }], log: '照常征缴，{city}粮草 -30%（10 日）、民心 -6' }
        ]
      }
    ]
  };

  // ---------- DECREE（政令点参数）----------
  var DECREE = {
    max: 10,
    recoverEveryDays: 3,
    costs: {
      tax: 1, develop: 1, build: 2, recruit: 1,
      diplomacy: 1, talent: 1, appoint: 1, attack: 1, defend: 1, scout: 1
    }
  };

  // ---------- CLOCK（时钟参数）----------
  var CLOCK = { dayMs: 30000, frameDtCap: 250 };   // 1× 下 1 日 30 秒；帧 dt 限幅 250ms（手机低帧率下时间不被拖慢，切回后台仍防暴涨）

  // ---------- AI（原 prototype.js 内联数值，ai.js 抽离后共用）----------
  // 不设固定 AI 名单：aiTick 遍历 GameState.factions 里所有非 isPlayer 势力，选谁为玩家其余两家自动交给 AI
  var AI = {
    phaseDecisiveMax: 3,       // 城 ≤3 → 决战（18 城图上的"亡国边缘"）
    phaseExpandMax: 7,         // 城 ≤7 → 扩张（出兵夺关），否则发展（征兵蓄力）；魏 9 城守成、蜀 4 吴 5 主动出击
    initCooldownMin: 1,        // 开局冷却 1 + rand(3)：第 1~3 日即有 AI 行动，1× 下开局就看得见事发生
    initCooldownSpan: 3,
    noCityCooldown: 20,
    recruitMin: 9000,          // 征兵量 9000 + rand(9000)，单次上限仍由 ECONOMY.recruit 兜底（#56 兵源补偿：原 800+1200 与互攻战损差两个量级，30 日模拟实测三家兵力掉 24%~33%）
    recruitSpan: 9000,
    recruitCooldownMin: 8,     // 发展期冷却 8 + rand(6)
    recruitCooldownSpan: 6,
    noTargetCooldown: 10,      // 扩张无目标冷却
    attackCooldownMin: 12,     // 出兵冷却 12 + rand(8)
    attackCooldownSpan: 8,
    intentLeadDays: 1,         // #57 意图广播：出兵冷却到期前 N 日先「定计」广播意图（预警层提前挂「图谋」角标），到期日才真出兵
    decisiveCooldown: 10,      // 决战期冷却
    reliefCooldown: 3,         // 己方城池被围 → 解围优先，每 3 日一次调援（短于常规出兵冷却）
    talentStatMin: 80,         // 发展期登用在野将后，该职主维达此值才占位任命（不够就别浪费三职之一）
    // 难度档（Wave 6 刀2）：ai.js 按档位缩放冷却（cooldownMult）与出手门槛（aggression 作除数，
    // >1 放低门槛更激进）；缺档回 normal 基线，档位由主菜单写入 state.difficulty
    levels: {
      easy:   { cooldownMult: 1.4,  aggression: 0.75 },
      normal: { cooldownMult: 1,    aggression: 1 },
      hard:   { cooldownMult: 0.75, aggression: 1.3 }
    }
  };

  // ---------- TECH（科技研发，Wave 6 步骤③）----------
  // 两系各 2 级、按势力独立推进（systems/tech.js）：内政系抬金/粮产出，军事系抬攻守战力；
  // 研发全自动（Clock 第 11 步 techTick），本级耗时 = baseDays ×（1 − 最高智力/100 ×
  // TALENT.effects.techSpeed）——谋士越快，屯田越早；灭国势力科技冻结。数值全在此调。
  var TECH = {
    baseDays: 75,              // 每级基准研发天数（1× 下 75 日 ≈ 7 旬，智力 100 → 60 日）
    govStep: 0.10,             // 内政系每级：金/粮产出 +10%（满级 +20%）
    warStep: 0.05,             // 军事系每级：攻守战力 +5%（满级 +10%）
    branches: {
      gov: { name: '内政系', steps: ['屯田制', '盐铁专营'] },
      war: { name: '军事系', steps: ['精练兵甲', '强弩齐射'] }
    }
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

  // ---------- FX（地图战况表现，Wave 5.1）----------
  // 全部是「视图态」时长（真实毫秒），与游戏日无关：暂停时结算链冻结，但已在播的动效照常收尾，
  // 不会留下未清理的队列。maxConcurrent 防全线开战糊屏，warnLeadDays 决定来攻预警提前量。
  var FX = {
    siegeMs: 1600,           // 单处激战场持续时长（impact 动画在其中循环重播）
    flashMs: 800,            // 城池/关隘易主的势力色脉冲时长
    floatMs: 1200,           // 战损飘字上浮时长
    retreatMs: 2600,         // 击退回撤动画时长上限（多段长路也在这之内收尾；须长于 siegeMs）
    retreatCellMs: 340,      // 回撤恒速（#58）：每一路网格的行进毫秒，时长 = 格数 × 此值再夹下限与上限
    retreatMinMs: 1700,      // 回撤最短时长（#58）：相邻一格的短撤也走这么久不至闪没，且不早于激战场（siegeMs）收尾
    warnLeadDays: 1,         // 敌军 ETA 落在 N 个游戏日内 → 目标节点显示来攻预警
    maxConcurrent: 6,        // 同屏最多渲染的激战场数，超出只保留最新的
    toastQueueCap: 4         // 同一结算日多条战况的 toast 排队上限，超出折叠成「另有 N 处」
  };

  // ---------- STORAGE（存档，Wave 4）----------
  var STORAGE = {
    key: 'sanguo-save',
    saveEveryDays: 30,         // 定时：每 N 游戏日自动存档（宣战/攻城易主/势力覆灭另走关键操作即时存）
    saveLogCap: 12             // 存档日志上限，与运行时 GS.log 窗口一致
  };

  // ---------- VICTORY（胜负判定，Wave 4）----------
  var VICTORY = {
    dayLimit: 365,                      // 第 N 日仍未分胜负则按城池数判定；0 = 关闭该判定
    totalCities: CITY_DEFS.length,      // 全图城池数（占领全部即一统）
    // 城池数并列居首时的次级指标链（依序比，全并列判玩家落败）；调参面在此，不进配置编辑器
    tiebreak: ['troops', 'gold', 'food'],
    tiebreakNames: { troops: '兵力', gold: '金', food: '粮' }
  };

  // ---------- SCOUT（侦察指令，情报时效与精度，§3.16）----------
  var SCOUT = {
    goldCost: 300,          // 单次侦察耗金
    freshDays: 5,           // 情报新鲜天数，超过即按陈旧区间展示
    roughPct: 0.15,         // 侦察粗略时兵力区间 ±15%
    stalePct: 0.35,         // 陈旧或无情报时兵力区间 ±35%
    baseExact: 0.25,        // 精确回报基础概率
    intBonus: 0.55,         // 军师/在任将智力对精确率的加成系数
    exactMin: 0.30,         // 精确率下限
    exactMax: 0.95,         // 精确率上限
    exactInt: 90            // 在任最高智力达到此值必得精确回报
  };

  // ---------- OPS（操作栏 9 图标）----------
  var OPS = [
    { type: 'tax',        sprite: 'tax',        label: '税收', enable: true },
    { type: 'develop',   sprite: 'farm',        label: '开发', enable: true },
    { type: 'build',      sprite: 'build',      label: '建造', enable: true },
    { type: 'recruit',   sprite: 'recruit',   label: '征兵', enable: true },
    { type: 'attack',   sprite: 'attack',    label: '出兵', enable: true },
    { type: 'defend',   sprite: 'defend',    label: '防守', enable: true },
    { type: 'scout',    sprite: 'scout',    label: '侦察', enable: true },
    { type: 'diplomacy',sprite: 'diplomacy', label: '外交', enable: true },
    { type: 'talent',   sprite: 'talent',    label: '招揽', enable: true }
  ];
  // 9 个图标全部开放；未开放波次文案表保留为空
  var WAVE_TEXT = {};

  global.GameConfig = {
    WORLD: WORLD,
    CITY_DEFS: CITY_DEFS,
    PASS_DEFS: PASS_DEFS,
    TERRAIN: TERRAIN,
    FACTIONS: FACTIONS,
    STARTING: STARTING,
    MILESTONES: MILESTONES,
    GENERALS: GENERALS,
    TALENT: TALENT,
    DIPLOMACY: DIPLOMACY,
    ECONOMY: ECONOMY,
    MILITARY: MILITARY,
    SIEGE: SIEGE,
    EVENTS: EVENTS,
    DECREE: DECREE,
    CLOCK: CLOCK,
    AI: AI,
    TECH: TECH,
    PRODUCTION: PRODUCTION,
    FX: FX,
    STORAGE: STORAGE,
    VICTORY: VICTORY,
    SCOUT: SCOUT,
    OPS: OPS,
    WAVE_TEXT: WAVE_TEXT
  };
})(typeof window !== 'undefined' ? window : global);
