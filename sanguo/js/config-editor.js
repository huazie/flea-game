/**
 * 三分天下 · 配置中心在线编辑界面（ConfigEditor）
 * ---------------------------------------------------------------------------
 * 依赖：game-config.js、config-overlay.js（须先加载）；浏览器 DOM。
 * 职责：
 *   - 右上 ⚙ 按钮打开像素风调参台（与游戏一体的墨/金/羊皮纸视觉）；
 *   - 左侧按「版图 / 势力 / 人才 / 内政 / 军事 / 天下 / 系统」分类，
 *     右侧用中文标题、中文说明与卡片式表单展示每一项配置（不暴露英文 key / 下标路径）；
 *   - 改动经 ConfigOverlay 即时写入运行中配置并存入 localStorage，刷新后仍生效；
 *   - 支持搜索（中文名 / 说明 / 城名 / 武将名 / 数值）、单项恢复、全部重置、导出 JSON；
 *   - 每个分区标注生效时机（即时生效 / 部分需刷新 / 需刷新页面 / 重新开局生效）。
 * 约束：只改配置、不碰 GameState；派生字段（PASS_DEFS.connects / TALENT.lords / TALENT.nobles）不展示。
 */
(function (global) {
  'use strict';

  var CFG = global.GameConfig;
  var OV = global.ConfigOverlay;
  if (!CFG || !OV) throw new Error('game-config.js / config-overlay.js must load first');

  var DEFAULT_TIP = '改动即时写入并保存在本机浏览器；标红即已改动';
  var HIT_CAP = 150;

  // ---------- 分区元数据（中文标题 / 印章字 / 一句话说明） ----------
  var SEC_META = {
    WORLD:      { icon: '图', title: '地图尺寸', sub: '网格规格', desc: '天下地图的列数、行数与单格渲染大小。' },
    CITY_DEFS:  { icon: '城', title: '城池', sub: '19 城初始设定（含中立襄平）', desc: '每座城的名字、位置、归属、开局钱粮兵与道路相邻关系。点开一座城即可逐项修改。' },
    PASS_DEFS:  { icon: '关', title: '关隘', sub: '咽喉要道', desc: '关隘位置与连接的两端城池。关隘未占领时，两端道路不通。' },
    TERRAIN:    { icon: '山', title: '地形', sub: '山河林泽', desc: '黄河、长江、山脉与森林的格子分布；哈希盐用于固定地形变体。' },
    FACTIONS:   { icon: '旗', title: '势力', sub: '魏蜀吴', desc: '势力国号、旗色与默认玩家。' },
    STARTING:   { icon: '启', title: '开局设置', sub: '新局常量', desc: '新开一局时的日期、速度、政令点、民心与关隘驻军。' },
    MILESTONES: { icon: '勋', title: '霸业里程碑', sub: '目标与赏赐', desc: '达成目标的条件与奖励金币、政令点。' },
    GENERALS:   { icon: '将', title: '武将池', sub: '44 位武将', desc: '姓名、头像、阵营、五维、特技、忠诚与相性。' },
    TALENT:     { icon: '才', title: '人才规则', sub: '登用与任命', desc: '登用成功率、五维加成、礼金分档与特技目录。' },
    DIPLOMACY:  { icon: '交', title: '外交关系', sub: '结盟与交兵', desc: '关系上下限、开战与同盟阈值、外交花费与 AI 出兵倾向。' },
    ECONOMY:    { icon: '民', title: '内政', sub: '税收开发建造征兵', desc: '税率范围、开发收益、建筑花费与征兵消耗。' },
    MILITARY:   { icon: '兵', title: '军事', sub: '出兵与战斗', desc: '行军速度、战力公式、伤亡返还与三档防守指令。' },
    SIEGE:      { icon: '围', title: '围城相持', sub: '久围与民变', desc: '速克与退兵阈值、围城损耗、民变与开城投降条件。' },
    SCOUT:      { icon: '探', title: '侦察', sub: '军情时效', desc: '探马耗金、情报新鲜天数、精确与粗略区间及军师智力加成。' },
    EVENTS:     { icon: '变', title: '旬事件', sub: '天灾人祸', desc: '每旬判定概率、待处理上限与各事件的选项效果。' },
    DECREE:     { icon: '令', title: '政令', sub: '点数与消耗', desc: '政令点上限、恢复间隔与各条指令的消耗。' },
    CLOCK:      { icon: '时', title: '时钟', sub: '一日的长度', desc: '一个游戏日在现实中占用的时长。' },
    AI:         { icon: '策', title: '诸侯决策', sub: '攻守节奏', desc: 'AI 的阶段划分、行动冷却与征兵规模。' },
    PRODUCTION: { icon: '产', title: '每日产出', sub: '钱粮公式', desc: '每城每日的钱粮收入与开发、民心、税率系数。' },
    FX:         { icon: '效', title: '战况表现', sub: '地图反馈', desc: '激战场、易主闪烁、战损飘字与预警的显示时长。' },
    STORAGE:    { icon: '档', title: '存档', sub: '本地落盘', desc: '存档键名、自动存档间隔与日志保留条数。' },
    VICTORY:    { icon: '胜', title: '胜负', sub: '一统天下', desc: '期限判定与全图城池数。' },
    OPS:        { icon: '栏', title: '操作栏', sub: '指令入口', desc: '城池操作栏的按钮名称、图标与开放状态。' },
    WAVE_TEXT:  { icon: '文', title: '波次文案', sub: '未开放提示', desc: '预留的波次提示文案（当前为空）。' }
  };

  // 分区生效时机：模块在加载期已拷贝的原始值需刷新页面（或新开局）才重新读取
  var MODE = {
    WORLD: 'refresh', CITY_DEFS: 'refresh', PASS_DEFS: 'refresh', TERRAIN: 'refresh',
    FACTIONS: 'partial', STARTING: 'newgame', GENERALS: 'newgame',
    DIPLOMACY: 'partial', DECREE: 'partial', CLOCK: 'refresh', STORAGE: 'partial'
  };
  var MODE_TEXT = {
    instant: '即时生效',
    refresh: '需刷新页面',
    newgame: '重新开局生效',
    partial: '部分需刷新'
  };

  var NAV_GROUPS = [
    { title: '版图', keys: ['WORLD', 'CITY_DEFS', 'PASS_DEFS', 'TERRAIN'] },
    { title: '势力', keys: ['FACTIONS', 'STARTING', 'MILESTONES', 'VICTORY'] },
    { title: '人才', keys: ['GENERALS', 'TALENT', 'DIPLOMACY'] },
    { title: '内政', keys: ['ECONOMY', 'PRODUCTION', 'DECREE'] },
    { title: '军事', keys: ['MILITARY', 'SIEGE', 'SCOUT'] },
    { title: '天下', keys: ['EVENTS', 'AI', 'CLOCK'] },
    { title: '系统', keys: ['FX', 'OPS', 'STORAGE', 'WAVE_TEXT'] }
  ];

  // ---------- 字段中文名 / 说明 -------------
  // PATH_META 的键为「归一化路径」（数组下标统一写成 $），叶子按此解析；
  // GROUP_META 描述中间层分组（如 ECONOMY.tax、MILESTONES.$.reward）。
  var PATH_META = {};
  var GROUP_META = {};

  function D(path, label, desc, opt) {
    PATH_META[path] = { label: label, desc: desc, opt: opt || {} };
  }
  function G(path, label, desc) {
    GROUP_META[path] = { label: label, desc: desc || '' };
  }

  // --- WORLD ---
  D('WORLD.cols', '地图列数', '东西方向的格子数（列）。改动后需刷新页面。');
  D('WORLD.rows', '地图行数', '南北方向的格子数（行）。改动后需刷新页面。');
  D('WORLD.tilePx', '单格像素', '每个地图格在画面上的像素大小。');

  // --- CITY_DEFS ---
  D('CITY_DEFS.$.id', '城池编号', '程序内部的城池标识，随意改动会断开关联与存档。');
  D('CITY_DEFS.$.name', '城名', '地图与面板上显示的城池名称。');
  D('CITY_DEFS.$.province', '所属州', '城池所在州名，用于展示与归类。');
  D('CITY_DEFS.$.gx', '东西坐标', '列坐标：0 为最西、17 为最东。');
  D('CITY_DEFS.$.gy', '南北坐标', '行坐标：0 为最北、11 为最南。');
  D('CITY_DEFS.$.owner', '初始归属', '开局时这座城属于哪一方。', { sel: 'owner' });
  D('CITY_DEFS.$.big', '大城', '大城每日产出更高（默认 ×1.3）。');
  D('CITY_DEFS.$.farm', '屯田地', '农田与开发在这一带的古地名，仅作展示。');
  D('CITY_DEFS.$.market', '市集名', '市集在这一带的古地名，仅作展示。');
  D('CITY_DEFS.$.troops', '初始兵力', '开局时驻扎在这座城的兵力。', { unit: '兵' });
  D('CITY_DEFS.$.food', '初始粮草', '开局时这座城储备的粮草。');
  D('CITY_DEFS.$.gold', '初始金币', '开局时这座城储备的金币。');
  D('CITY_DEFS.$.buildings', '初始建筑', '开局已建成的建筑，可逐项调整种类。');
  D('CITY_DEFS.$.buildings.$', '建筑位', '开局已建成的其中一座建筑。');
  D('CITY_DEFS.$.neighbors', '相邻城池', '陆路直接相连的城池；关隘两侧的城还要列出对应关隘。');
  D('CITY_DEFS.$.neighbors.$', '相邻城池', '道路直接连通的其中一个节点。');

  // --- PASS_DEFS ---
  D('PASS_DEFS.$.id', '关隘编号', '程序内部标识，改动会断开道路与存档。');
  D('PASS_DEFS.$.name', '关隘名', '地图上显示的关隘名称。');
  D('PASS_DEFS.$.gx', '东西坐标', '列坐标：0 为最西、17 为最东。');
  D('PASS_DEFS.$.gy', '南北坐标', '行坐标：0 为最北、11 为最南。');
  D('PASS_DEFS.$.link', '两端城池', '这座关隘连接的两座城；未占领时两端道路不通。');
  D('PASS_DEFS.$.link.$', '关联城池', '关隘连接的其中一端。');
  D('PASS_DEFS.$.note', '关隘说明', '在关隘信息里展示的文字说明。');
  G('PASS_DEFS.$.link', '两端城池', '这座关隘连接的两座城，通常一西一东、一南一北。');

  // --- TERRAIN ---
  D('TERRAIN.riverN', '黄河走向', '黄河经过的格子（列、行），构成北方水运与地形屏障。');
  D('TERRAIN.riverN.$.$', '节点坐标', '该格的东西坐标（列）与南北坐标（行）。');
  D('TERRAIN.riverS', '长江走向', '长江经过的格子（列、行），横贯荆扬。');
  D('TERRAIN.riverS.$.$', '节点坐标', '该格的东西坐标（列）与南北坐标（行）。');
  D('TERRAIN.mountN', '北境山脉', '燕山—雁门一线的山地格子。');
  D('TERRAIN.mountN.$.$', '节点坐标', '该格的东西坐标（列）与南北坐标（行）。');
  D('TERRAIN.mountW', '秦岭山脉', '秦岭山地格子，阳平关正处其中。');
  D('TERRAIN.mountW.$.$', '节点坐标', '该格的东西坐标（列）与南北坐标（行）。');
  D('TERRAIN.mountS', '南境山脉', '巫山—会稽山山地格子。');
  D('TERRAIN.mountS.$.$', '节点坐标', '该格的东西坐标（列）与南北坐标（行）。');
  D('TERRAIN.forest', '森林', '森林格子，影响通行与地形观感。');
  D('TERRAIN.forest.$.$', '节点坐标', '该格的东西坐标（列）与南北坐标（行）。');
  D('TERRAIN.hashA', '地形随机盐 A', '固定地形变体用的数值，保持默认即可。');
  D('TERRAIN.hashB', '地形随机盐 B', '固定地形变体用的数值，保持默认即可。');

  // --- FACTIONS ---
  D('FACTIONS.$.id', '势力编号', '程序内部标识（wei / shu / wu），外交与存档都按它关联，勿改。');
  D('FACTIONS.$.name', '势力名', '界面显示的国号：魏 / 蜀 / 吴。');
  D('FACTIONS.$.color', '旗色', '势力旗帜的配色。', { sel: 'color' });
  D('FACTIONS.$.isPlayer', '默认玩家', '开启后默认由玩家操控这一方。');

  // --- STARTING ---
  D('STARTING.day', '开局日', '新开一局从第几日算起。', { unit: '日' });
  D('STARTING.speed', '开局速度', '1 为常速、2 为二倍速、4 为四倍速。', { unit: '倍' });
  D('STARTING.paused', '开局暂停', '开启后新开局先处于暂停状态。');
  D('STARTING.stateVersion', '存档版本', '存档结构版本号，只有结构变更才增加，调参勿改。');
  D('STARTING.decreePoints', '初始政令点', '新开局时的政令点。', { unit: '点' });
  D('STARTING.lastDecreeDay', '政令恢复起算日', '上次恢复政令点的日期，通常保持 1。', { unit: '日' });
  D('STARTING.morale', '初始民心', '新开局时各城的民心（0–100）。');
  D('STARTING.passGarrison', '关隘初始驻军', '开局时中立关隘里的守军。', { unit: '兵' });
  D('STARTING.taxBaseRate', '税率基准', '税率为这一档时税赋系数记作 1.0，默认 10%。', { unit: '%' });

  // --- MILESTONES ---
  D('MILESTONES.$.id', '里程碑编号', '程序内部标识。');
  D('MILESTONES.$.text', '目标描述', '达成时展示的目标文案。');
  D('MILESTONES.$.kind', '达成方式', '判定达成的方式：夺关 / 招将 / 守城 / 控城。', { sel: 'msKind' });
  D('MILESTONES.$.target', '目标', '夺关类填关隘编号，控城类填城池数量。');
  D('MILESTONES.$.reward', '达成奖励', '达成后一次性发放的奖励。');
  D('MILESTONES.$.reward.gold', '奖励金币', '奖励的金币，直接入势力账本。', { unit: '金' });
  D('MILESTONES.$.reward.decree', '奖励政令点', '奖励的政令点，受政令上限夹取。', { unit: '点' });
  G('MILESTONES.$.reward', '达成奖励', '达成后一次性发放的金币与政令点。');

  // --- GENERALS ---
  D('GENERALS.$.id', '武将编号', '程序内部标识，特技与立绘都按它关联。');
  D('GENERALS.$.name', '姓名', '武将的姓名。');
  D('GENERALS.$.spriteKey', '头像样式', '使用的像素头像：专属名（如 caocao）或通用 general。');
  D('GENERALS.$.faction', '所属势力', '魏 / 蜀 / 吴，或「在野」。', { sel: 'faction' });
  D('GENERALS.$.role', '身份称号', '图鉴中的身份称号，如名将、谋臣、君主。');
  D('GENERALS.$.kind', '身份类型', '君主不出任三职；文臣武将影响配色与职务推荐。', { sel: 'genKind' });
  D('GENERALS.$.weapon', '兵器', '展示用的兵器名称。');
  D('GENERALS.$.force', '武力', '五维之一：指挥时提升攻方战力。');
  D('GENERALS.$.command', '统御', '五维之一：影响带兵上限、攻防战力与解围。');
  D('GENERALS.$.intelligence', '智力', '五维之一：军师影响贤策采纳与科技研发。');
  D('GENERALS.$.politics', '政治', '五维之一：太守影响金币、粮草与开发加成。');
  D('GENERALS.$.charm', '魅力', '五维之一：影响登用成功率与征兵上限。');
  D('GENERALS.$.skill', '特技', '必须取自「特技目录」，例如 武勇、神算、统略。', { sel: 'skill' });
  D('GENERALS.$.loyalty', '初始忠诚', '0–100，越低越容易被登用或挖角。');
  D('GENERALS.$.age', '年龄', '武将年龄，展示用。', { unit: '岁' });
  D('GENERALS.$.compat', '相性势力', '更亲和的势力，影响登用与来投后的忠诚；在野可无。', { sel: 'compat' });
  D('GENERALS.$.home', '滞留地', '在野时盘踞的城池；无固定滞留选「无」。', { sel: 'home' });

  // --- TALENT ---
  D('TALENT.stats.min', '五维下限', '武将五维允许的最小值。');
  D('TALENT.stats.max', '五维上限', '武将五维允许的最大值。');
  G('TALENT.stats', '五维范围', '武将五维数值的合法区间。');
  D('TALENT.posts', '三职', '每城可任命的三种职务，顺序即展示顺序。');
  D('TALENT.posts.$', '职务', '其中一个可任命的职务。');
  D('TALENT.postLabels', '职务名称', '三职在界面上的称呼。');
  D('TALENT.postLabels.governor', '太守称呼', '「governor」职务的显示名。');
  D('TALENT.postLabels.advisor', '军师称呼', '「advisor」职务的显示名。');
  D('TALENT.postLabels.commander', '指挥称呼', '「commander」职务的显示名。');
  G('TALENT.postLabels', '职务名称', '三职在界面上的称呼。');
  D('TALENT.postBadges', '名牌角标', '头像名牌上的单字角标。');
  D('TALENT.postBadges.governor', '太守角标', '太守头像名牌上的单字。');
  D('TALENT.postBadges.advisor', '军师角标', '军师头像名牌上的单字。');
  D('TALENT.postBadges.commander', '指挥角标', '指挥头像名牌上的单字。');
  G('TALENT.postBadges', '名牌角标', '头像太小放不下两字职务，因此取单字。');
  D('TALENT.postStats', '职务主维', '各职务看重的五维属性。');
  D('TALENT.postStats.governor', '太守主维', '太守看重哪项五维。', { sel: 'stat' });
  D('TALENT.postStats.advisor', '军师主维', '军师看重哪项五维。', { sel: 'stat' });
  D('TALENT.postStats.commander', '指挥主维', '指挥看重哪项五维。', { sel: 'stat' });
  G('TALENT.postStats', '职务主维', '任命排序、候选推荐与加成口径都看这一项。');
  D('TALENT.statKeys', '五维字段序', '五维在界面上的排列顺序。');
  D('TALENT.statKeys.$', '五维字段', '其中一项属性的字段名。');
  D('TALENT.statLabels', '五维名称', '五维属性的显示名称。');
  D('TALENT.statLabels.force', '武力名称', '「force」的显示名称。');
  D('TALENT.statLabels.command', '统御名称', '「command」的显示名称。');
  D('TALENT.statLabels.intelligence', '智力名称', '「intelligence」的显示名称。');
  D('TALENT.statLabels.politics', '政治名称', '「politics」的显示名称。');
  D('TALENT.statLabels.charm', '魅力名称', '「charm」的显示名称。');
  G('TALENT.statLabels', '五维名称', '五维在名牌、说明文案中的显示名。');
  D('TALENT.statShorts', '五维简称', '名牌上使用的单字简称。');
  D('TALENT.statShorts.force', '武力简称', '武力在名牌上的单字。');
  D('TALENT.statShorts.command', '统御简称', '统御在名牌上的单字。');
  D('TALENT.statShorts.intelligence', '智力简称', '智力在名牌上的单字。');
  D('TALENT.statShorts.politics', '政治简称', '政治在名牌上的单字。');
  D('TALENT.statShorts.charm', '魅力简称', '魅力在名牌上的单字。');
  G('TALENT.statShorts', '五维简称', '头像名牌上显示的单字。');
  D('TALENT.appointTop', '任命候选数', '每职按主维列出前几名候选。', { unit: '人' });
  D('TALENT.tiers', '归属分组顺序', '登用页各分组的前后顺序。');
  D('TALENT.tiers.$', '分组', '其中一个归属分组的内部名。');
  D('TALENT.tierLabels', '分组名称', '登用页各分组的标题。');
  D('TALENT.tierLabels.sage', '贤才组名', '在野文臣谋士分组的显示名称。');
  D('TALENT.tierLabels.warlord', '群雄组名', '在野武人豪帅分组的显示名称。');
  D('TALENT.tierLabels.noble', '诸侯组名', '据城之主分组的显示名称。');
  D('TALENT.tierLabels.serving', '别部组名', '他邦在任之将分组的显示名称。');
  G('TALENT.tierLabels', '分组名称', '登用页各归属分组的标题。');
  D('TALENT.tierNotes', '分组说明', '登用页各分组的一句话说明。');
  D('TALENT.tierNotes.sage', '贤才说明', '贤才分组的说明文案。');
  D('TALENT.tierNotes.warlord', '群雄说明', '群雄分组的说明文案。');
  D('TALENT.tierNotes.noble', '诸侯说明', '诸侯分组的说明文案。');
  D('TALENT.tierNotes.serving', '别部说明', '别部在任分组的说明文案。');
  G('TALENT.tierNotes', '分组说明', '登用页各归属分组的说明文案。');
  D('TALENT.recruitGroups', '分组名额', '登用页每组各列前几名武将。');
  D('TALENT.recruitGroups.sage', '贤才名额', '贤才组最多列出几人。', { unit: '人' });
  D('TALENT.recruitGroups.warlord', '群雄名额', '群雄组最多列出几人。', { unit: '人' });
  D('TALENT.recruitGroups.noble', '诸侯名额', '诸侯组最多列出几人。', { unit: '人' });
  D('TALENT.recruitGroups.serving', '别部名额', '别部在任组最多列出几人。', { unit: '人' });
  G('TALENT.recruitGroups', '分组名额', '分成四组而非共用一个总名额，避免在野将占满挖角入口。');
  D('TALENT.tierSortBy', '分组排序', '登用页各分组按什么排序列人。');
  D('TALENT.tierSortBy.sage', '贤才排序', 'statSum=五维总和降序（强者在先）。');
  D('TALENT.tierSortBy.warlord', '群雄排序', 'statSum=五维总和降序（强者在先）。');
  D('TALENT.tierSortBy.noble', '诸侯排序', 'statSum=五维总和降序（强者在先）。');
  D('TALENT.tierSortBy.serving', '别部排序', 'loyalty=忠诚升序（易挖者在先，挖走即补位）。');
  D('TALENT.recruit.base', '基础成功率', '无任何加成时的登用基准（0.35 = 35%）。', { ratio: true });
  D('TALENT.recruit.charmDiff', '魅力差系数', '登用方与目标的魅力差每 1 点带来的成功率修正（0.01 即 1%）。');
  D('TALENT.recruit.compat', '相性加成', '与目标相性契合时额外增加的成功率（0.15 = 15%）。', { ratio: true });
  D('TALENT.recruit.loyaltyK', '忠诚扣减系数', '目标忠诚每 1 点扣减的成功率（0.35 即每点扣 0.35%）。');
  D('TALENT.recruit.pMin', '成功率下限', '条件再差也保留的最低成功率（0.05 = 5%）。', { ratio: true });
  D('TALENT.recruit.pMax', '成功率上限', '条件再好也封顶的最高成功率（0.95 = 95%）。', { ratio: true });
  D('TALENT.recruit.cooldownDays', '失败冷却', '登用失败后多少游戏日内不能再登用同一人。', { unit: '日' });
  D('TALENT.recruit.hostileBelow', '敌对不可挖线', '与目标所属势力的关系低于此值即不可挖角。');
  D('TALENT.recruit.freeLoyalty', '在野初始忠诚', '未指定忠诚的在野武将默认忠诚值。');
  D('TALENT.recruit.joinLoyalty', '来投初始忠诚', '被登用或挖角成功后，该将的忠诚基线。');
  D('TALENT.recruit.surrenderLoyalty', '降附初始忠诚', '举城降附来投时的忠诚基线（低于主动来投）。');
  D('TALENT.recruit.compatLoyalty', '相性契合加忠诚', '来投时若相性与新主契合，额外增加的忠诚。');
  D('TALENT.recruit.advisorBonus', '军师智力加成', '出发城有军师时，按智力/100 追加的成功率（0.10 = 10%）。', { ratio: true });
  G('TALENT.recruit', '登用参数', '成功率 = 基础 + 魅力差 − 忠诚扣减 + 相性 + 特技 + 军师加成，再夹在上下限之间。');
  D('TALENT.effects.atkForce', '武力→攻方战力', '指挥武将武力每 100 点提升的攻方战力（0.30 = 30%）。', { ratio: true });
  D('TALENT.effects.atkCommand', '统御→攻方战力', '指挥武将统御每 100 点追加的攻方战力。', { ratio: true });
  D('TALENT.effects.defCommand', '统御→守军战力', '本城指挥统御每 100 点提升的守军战力。', { ratio: true });
  D('TALENT.effects.marchCapBase', '委任带兵基数', '委任指挥后，单路带兵的基础上限。', { unit: '兵' });
  D('TALENT.effects.marchCapCommand', '统御每点加兵', '指挥统御每 1 点增加的带兵上限。', { unit: '兵' });
  D('TALENT.effects.politicsGold', '政治→金币产出', '太守政治每 100 点提升的每日金币产出。', { ratio: true });
  D('TALENT.effects.politicsFood', '政治→粮草产出', '太守政治每 100 点提升的每日粮草产出。', { ratio: true });
  D('TALENT.effects.politicsDevelop', '政治→开发增益', '太守政治每 100 点提升的开发收益。', { ratio: true });
  D('TALENT.effects.eventAdvice', '智力→贤策采纳', '军师智力每 100 点增加的贤策采纳概率。', { ratio: true });
  D('TALENT.effects.adviceFloor', '贤策保底采纳率', '再平庸的军师也有一定概率说对（0.20 = 20%）。', { ratio: true });
  D('TALENT.effects.techSpeed', '智力→科技速度', '麾下最高智力每 100 点，科技研发天数缩短的比例（0.20 = −20%，systems/tech.js 每日推进接入）。', { ratio: true });
  D('TALENT.effects.skillBoost', '特技命中加成', '特技主维与加成项吻合时，该项加成再提高的比例（0.15 = +15%）。', { ratio: true });
  G('TALENT.effects', '五维加成', '任命武将后，五维按「系数 × 五维/100」转化为各项加成；未任命时全部为 0。');
  D('TALENT.goldTiers.$.sum', '五维门槛', '五维总和达到此值即适用这一档。');
  D('TALENT.goldTiers.$.gold', '所需礼金', '这一档需要花费的金币。', { unit: '金' });
  G('TALENT.goldTiers', '登用礼金分档', '按五维总和分档收费，取不超过总和的最高一档。');
  D('TALENT.skills', '特技目录', '各特技加成的主维与登用修正。');
  G('TALENT.skills', '特技目录', '每个特技归属一项主维；部分特技会修正被登用时的成功率。');

  // --- DIPLOMACY ---
  D('DIPLOMACY.min', '关系下限', '外交关系的最小值。');
  D('DIPLOMACY.max', '关系上限', '外交关系的最大值。');
  D('DIPLOMACY.init', '开局关系', '新开局时三国两两的初始关系。');
  D('DIPLOMACY.init.wei_shu', '魏蜀关系', '开局时魏与蜀的关系，正为友好、负为敌意。');
  D('DIPLOMACY.init.wei_wu', '魏吴关系', '开局时魏与吴的关系。');
  D('DIPLOMACY.init.shu_wu', '蜀吴关系', '开局时蜀与吴的关系。');
  G('DIPLOMACY.init', '开局关系', '新开局时三国两两的初始关系。');
  D('DIPLOMACY.warBelow', '交兵线', '关系低于或等于此值即自动进入交兵状态。');
  D('DIPLOMACY.allyMin', '可请盟线', '关系达到此值即可提议结盟。');
  D('DIPLOMACY.warSet', '宣战落点', '宣战后两国关系直接落到此值。');
  D('DIPLOMACY.allySet', '结盟落点', '结盟礼成后关系直接升到此值。');
  D('DIPLOMACY.betraySet', '背盟落点', '攻打盟友后关系一步跌到此值。');
  D('DIPLOMACY.truceSet', '停战落点', '停战议成后关系回到此值。');
  D('DIPLOMACY.truceDays', '停战天数', '停战协议持续多少游戏日。', { unit: '日' });
  D('DIPLOMACY.focusDays', '请兵意愿持续', '盟友答应出兵后，出兵意愿维持多少游戏日。', { unit: '日' });
  D('DIPLOMACY.captureDrop', '失城关系变化', '城池被敌方占领时双方关系的变化值（负数）。');
  D('DIPLOMACY.poachDrop', '挖角关系变化', '在任将被他国挖走时双方关系的变化值（负数）。');
  D('DIPLOMACY.cost.truceGold', '停战礼金', '提议停战需支付的金币。', { unit: '金' });
  D('DIPLOMACY.cost.giftGold', '赠礼花费', '向别国赠礼一次需支付的金币。', { unit: '金' });
  D('DIPLOMACY.cost.requestGold', '请兵花费', '请盟友出兵需支付的金币。', { unit: '金' });
  G('DIPLOMACY.cost', '外交花费', '停战、赠礼、请兵各自的金币价码。');
  D('DIPLOMACY.gain.gift', '赠礼加关系', '赠礼一次提升的关系值。');
  D('DIPLOMACY.gain.request', '请兵加关系', '请兵一次提升的关系值。');
  G('DIPLOMACY.gain', '外交收益', '赠礼与请兵带来的关系提升。');
  D('DIPLOMACY.aiWeight.war', '交兵时权重', '两国处于交兵状态时，AI 攻打此国的意愿权重。');
  D('DIPLOMACY.aiWeight.neutral', '中立时权重', '中立状态下 AI 攻打此国的意愿权重。');
  D('DIPLOMACY.aiWeight.truce', '停战时权重', '停战期间 AI 攻打此国的意愿权重（通常很低）。');
  D('DIPLOMACY.aiWeight.ally', '同盟时权重', '同盟期间 AI 攻打此国的意愿权重，0 为不会攻打。');
  G('DIPLOMACY.aiWeight', 'AI 出兵倾向', '不同关系状态下，AI 把此国选为出兵目标的权重。');
  D('DIPLOMACY.focusBoost', '请兵焦点加权', '盟友被请求出兵后，攻打焦点势力的目标权重倍率；0 为关闭请兵效果。');

  // --- ECONOMY ---
  D('ECONOMY.tax.maxRate', '税率上限', '可设置的最高税率。', { unit: '%' });
  D('ECONOMY.tax.minRate', '税率下限', '可设置的最低税率。', { unit: '%' });
  D('ECONOMY.tax.moralePerPoint', '加税民心成本', '税率每提高 1 点，民心下降多少。');
  D('ECONOMY.tax.goldPerRate', '每点税率金币', '预留的税率金币换算参数，当前结算按产出与税赋系数公式计算。', { unit: '金' });
  D('ECONOMY.tax.baseRate', '默认税率', '尚未主动征税时的默认税率。', { unit: '%' });
  D('ECONOMY.tax.lowMoraleDelta', '减税民心收益', '税率每降低 1 点，民心恢复多少。');
  G('ECONOMY.tax', '税收', '税率上下限与加减税对民心的影响。');
  D('ECONOMY.develop.cost', '开发花费', '开发一次需要的金币。', { unit: '金' });
  D('ECONOMY.develop.gain', '单次开发增益', '开发一次商业与农业各增加多少（受太守政治加成）。');
  D('ECONOMY.develop.cap', '开发上限', '商业与农业各自的上限。');
  G('ECONOMY.develop', '开发', '开发城池的花费与收益。');
  D('ECONOMY.build.cost', '建造花费', '新建一级建筑的基础金币。', { unit: '金' });
  D('ECONOMY.build.costPerLevel', '升级递增系数', '建筑每升一级的花费倍率（1.6 即每级 ×1.6）。');
  D('ECONOMY.build.maxLevel', '建筑最高等级', '单座建筑可升到的最高等级。', { unit: '级' });
  D('ECONOMY.build.maxSlots', '建筑位上限', '每城最多可建几座建筑。', { unit: '座' });
  G('ECONOMY.build', '建造', '建造与升级建筑的花费、等级与位置上限。');
  D('ECONOMY.build.catalog.$.type', '建筑名', '建筑名称，与城池的初始建筑对应。');
  D('ECONOMY.build.catalog.$.effect', '效果说明', '展示给玩家的效果描述文案。');
  G('ECONOMY.build.catalog', '建筑目录', '可建造的建筑及其效果说明。');
  D('ECONOMY.recruit.goldPerTroop', '每兵金币', '征一名兵消耗的金币。', { unit: '金' });
  D('ECONOMY.recruit.foodPerTroop', '每兵粮草', '征一名兵消耗的粮草。');
  D('ECONOMY.recruit.baseMax', '基础征兵上限', '未计兵舍与魅力时的单次征兵上限。', { unit: '兵' });
  D('ECONOMY.recruit.charmBonusPer10', '魅力每10点加成', '主政武将魅力每满 10 点，征兵上限提高的比例（0.06 = +6%）。', { ratio: true });
  D('ECONOMY.recruit.barracksBonus', '兵舍征兵加成', '兵舍每级增加的征兵上限。', { unit: '兵' });
  G('ECONOMY.recruit', '征兵', '征兵的资源消耗与单次上限。');

  // --- MILITARY ---
  D('MILITARY.marchTilesPerDay', '每日行军格数', '每日行军格数；行军天数 = 道路格数 ÷ 此值，建议不小于 1。');
  D('MILITARY.minTroops', '最少出兵', '单次出兵的最低兵力。', { unit: '兵' });
  D('MILITARY.atkPct', '攻方战力系数', '出兵兵力转化为战力的比例（0.45 = 45%）。', { ratio: true });
  D('MILITARY.defPct', '守方战力系数', '守军兵力转化为战力的比例（0.50 = 50%）。', { ratio: true });
  D('MILITARY.wallBonus', '城防加成', '城池或关隘为守方额外提供的战力。');
  D('MILITARY.winCapturePct', '胜方入城比例', '攻克后，攻方投入兵力中进驻该城的比例（0.40 = 40%）。', { ratio: true });
  D('MILITARY.winSurvivorPct', '胜方返还比例', '获胜后余部返回出发城的比例（0.60 = 60%）。', { ratio: true });
  D('MILITARY.loseSurvivorPct', '败方返还比例', '战败后残部返回出发城的比例（0.50 = 50%）。', { ratio: true });
  D('MILITARY.loseDefenderPct', '败局守军保留', '攻方战败时，守军交战后剩余的比例（0.75 = 75%）。', { ratio: true });
  D('MILITARY.passGarrisonFactor', '关隘失守守军保留', '攻关失败时，关隘守军剩余的比例（0.75 = 75%）。', { ratio: true });
  D('MILITARY.defend.durationDays', '防守持续天数', '一次设防指令持续多少游戏日，到期自动解除。', { unit: '日' });
  D('MILITARY.defend.minKeep', '城内最少留兵', '设防投兵后，城内至少保留的兵力。', { unit: '兵' });
  D('MILITARY.defend.tiers.$', '防守档位', '三档设防中的一档。');
  D('MILITARY.defend.tiers.$.id', '档位编号', '程序内部标识。');
  D('MILITARY.defend.tiers.$.label', '档位名', '界面上显示的档位名称。');
  D('MILITARY.defend.tiers.$.troopsPct', '投兵比例', '按城内现有兵力投入的比例（0.10 = 10%）。', { ratio: true });
  D('MILITARY.defend.tiers.$.gold', '耗费金币', '下令时立即消耗的金币。', { unit: '金' });
  D('MILITARY.defend.tiers.$.bonus', '防御加成', '叠加在守方战力上的加成（0.10 = +10%）。', { ratio: true });
  G('MILITARY.defend', '防守指令', '三档设防：按比例投兵、立时耗金、限时提升城防。');
  G('MILITARY.defend.tiers', '三档设防', '警戒 / 固守 / 死守，投兵与花费依次提高。');

  // --- SIEGE ---
  D('SIEGE.swiftRatio', '速克线', '攻守战力比达到此值，当日即破城。');
  D('SIEGE.withdrawRatio', '退兵线', '战力比低于此值，攻方当日退回出发地。');
  D('SIEGE.maxDays', '最长围城日数', '围城超过此日数仍未破城则自动退兵。', { unit: '日' });
  D('SIEGE.atkDailyLossPct', '攻方每日损耗', '围城期间攻方每日损失的兵力比例（0.02 = 2%）。', { ratio: true });
  D('SIEGE.defDailyLossPct', '守方每日折损', '围城期间守军每日折损的比例（0.10 = 10%）。', { ratio: true });
  D('SIEGE.wallWearPct', '城墙每日磨损', '城防加成每日被磨掉的比例（0.15 = 15%）。', { ratio: true });
  D('SIEGE.moraleDailyDrop', '被围民心日降', '被围城池每天下降的民心。');
  D('SIEGE.riotMorale', '民变触发线', '民心降到或低于此值会爆发民变。');
  D('SIEGE.riotGuardLossPct', '民变守军逃散', '民变时守军逃散的比例（0.08 = 8%）。', { ratio: true });
  D('SIEGE.riotWallLossPct', '民变城墙损毁', '民变时额外损坏的城墙比例（0.10 = 10%）。', { ratio: true });
  D('SIEGE.surrenderMorale', '开城投降线', '民心降到或低于此值且围军仍占优，城中开城投降。');
  D('SIEGE.rivalLossPct', '争城额外折损', '每多一路异势力围军，本路每日额外折损的比例（0.03 = 3%）。', { ratio: true });
  D('SIEGE.supply.defDailyLossAdd', '断粮守军日损追加', '粮道断绝（守方邻节点尽失）时守军每日折损追加的绝对值，布防兵同折。');
  D('SIEGE.supply.moraleDailyAdd', '断粮民心日降追加', '粮道断绝时被围城民心每天额外下降值。');
  D('SIEGE.plague.fromDay', '疫病起始日', '围城相持满此日数后才可能爆发疫病。', { unit: '日' });
  D('SIEGE.plague.chance', '疫病日概率', '相持期间每天掷疫的概率（0.15 = 15%），每轮围城最多爆发一次。', { ratio: true });
  D('SIEGE.plague.lossPct', '疫病双方折损', '疫病爆发当日双方各折损的兵力比例（0.06 = 6%）。', { ratio: true });
  D('SIEGE.plague.moraleDrop', '疫病民心下降', '疫病爆发当日守方额外下降的民心。');
  D('SIEGE.night.fromDay', '夜袭起始日', '围城相持满此日数后守军才可能出城夜袭。', { unit: '日' });
  D('SIEGE.night.chance', '夜袭日概率', '相持期间每天掷夜袭的概率（0.12 = 12%）。', { ratio: true });
  D('SIEGE.night.atkLossPct', '夜袭攻方折损', '夜袭得手时攻方额外折损的兵力比例（0.05 = 5%）。', { ratio: true });
  D('SIEGE.night.defLossPct', '夜袭者折损', '出城夜袭的守军自身折损的兵力比例（0.01 = 1%）。', { ratio: true });
  D('SIEGE.night.minGuard', '夜袭守军下限', '守军低于此值不再出城夜袭（残城只求自保）。');
  D('SIEGE.commander.defSkill', '守御特技名', '守将命中此特技（默认「守御」）时减免守军日损与城墙磨损。');
  D('SIEGE.commander.defLossRelief', '守御守损减免', '守御特技使守军日损乘以（1 - 此值）。', { ratio: true });
  D('SIEGE.commander.wallWearRelief', '守御墙磨减免', '守御特技使城墙磨损乘以（1 - 此值）。', { ratio: true });
  D('SIEGE.commander.atkSkill', '统略特技名', '攻方领将命中此特技（默认「统略」）时减免攻方日损。');
  D('SIEGE.commander.atkLossRelief', '统略攻损减免', '统略特技使攻方日损乘以（1 - 此值）。', { ratio: true });
  D('SIEGE.commander.foresightSkill', '神算特技名', '攻方领将命中此特技（默认「神算」）时压低夜袭与疫病概率。');
  D('SIEGE.commander.eventChanceRelief', '神算概率减免', '神算特技使夜袭/疫病概率乘以（1 - 此值）。', { ratio: true });

  // --- SCOUT ---
  D('SCOUT.goldCost', '侦察耗金', '每次遣探马侦察一座敌城或关隘所耗金币。', { unit: '金' });
  D('SCOUT.freshDays', '情报新鲜天数', '侦察回报在此天数内视为新鲜，超过则按陈旧区间展示。', { unit: '日' });
  D('SCOUT.roughPct', '粗略区间', '侦察未得精确回报时，兵力显示的正负浮动比例（0.15 = ±15%）。', { ratio: true });
  D('SCOUT.stalePct', '陈旧区间', '情报陈旧或缺失时，兵力显示的正负浮动比例（0.35 = ±35%）。', { ratio: true });
  D('SCOUT.baseExact', '精确基础概率', '无军师智力加成时，侦察获得精确回报的基础概率（0.25 = 25%）。', { ratio: true });
  D('SCOUT.intBonus', '智力精确加成', '在任最高智力每 100 点带来的精确回报概率增量（0.55 = 55%）。', { ratio: true });
  D('SCOUT.exactMin', '精确率下限', '精确回报概率的最低夹取值。', { ratio: true });
  D('SCOUT.exactMax', '精确率上限', '精确回报概率的最高夹取值。', { ratio: true });
  D('SCOUT.exactInt', '必精确智力', '在任最高智力达到此值时，侦察必得精确回报。', { unit: '点' });

  // --- EVENTS ---
  D('EVENTS.xunDays', '一旬天数', '多少游戏日为一旬，每旬首日判定事件。', { unit: '日' });
  D('EVENTS.chance', '每旬事件概率', '每旬发生事件的概率（0.55 = 55%）。', { ratio: true });
  D('EVENTS.pendingCap', '待处理上限', '玩家未处理的事件最多挂起几件，超出自动了结最早的。', { unit: '件' });
  D('EVENTS.autoAfterDays', '超时自动了结', '事件挂起超过多少游戏日，按默认选项自动了结。', { unit: '日' });
  D('EVENTS.advice.morale', '民心权重', '军师评判选项时，每 1 点民心变化折合的分值。');
  D('EVENTS.advice.modPerDay', '产出权重', '军师评判选项时，产出修正幅度与天数折合的分值权重。');
  D('EVENTS.advice.goldPer', '耗金权重', '军师评判选项时，每消耗 1 金折合扣减的分值。');
  G('EVENTS.advice', '贤策评判', '军师把各选项折算成分数、挑最高者作为建议。');
  G('EVENTS.defs', '事件表', '每旬可能触发的事件及其条件、选项与效果。');
  D('EVENTS.defs.$.id', '事件编号', '程序内部标识。');
  D('EVENTS.defs.$.name', '事件名', '事件弹窗的标题。');
  D('EVENTS.defs.$.weight', '抽取权重', '越大越容易被抽中；0 表示不会出现。');
  D('EVENTS.defs.$.target', '发生城池', '事件落在哪类城池上。', { sel: 'eventTarget' });
  D('EVENTS.defs.$.when', '触发条件', '事件出现的条件。');
  D('EVENTS.defs.$.when.minDay', '最早出现日', '开局第几天之后才可能出现。', { unit: '日' });
  D('EVENTS.defs.$.when.building', '需要建筑', '该城须建有这件建筑才会触发。');
  D('EVENTS.defs.$.when.goldMin', '金币门槛', '该城金币达到此数才会触发。', { unit: '金' });
  G('EVENTS.defs.$.when', '触发条件', '事件出现所需的最早日期、建筑与金币门槛。');
  D('EVENTS.defs.$.text', '事件描述', '事件弹窗里的正文。');
  D('EVENTS.defs.$.options', '选项列表', '玩家可做的选择。');
  D('EVENTS.defs.$.options.$.text', '选项文案', '按钮上显示的文字。');
  D('EVENTS.defs.$.options.$.morale', '民心变化', '选择后城池民心的增减（负数为下降）。');
  D('EVENTS.defs.$.options.$.goldCost', '金币开销', '选择后立即扣除的金币。', { unit: '金' });
  D('EVENTS.defs.$.options.$.default', '默认选项', '自动或托管处理时选择这一项。');
  D('EVENTS.defs.$.options.$.log', '结果日志', '选择后写入日志的文案，{city} 会替换为城名。');
  D('EVENTS.defs.$.options.$.mods', '产出修正', '选择后施加的临时产出效果。');
  D('EVENTS.defs.$.options.$.mods.$.kind', '影响产出', '修正金币还是粮草产出。', { sel: 'modKind' });
  D('EVENTS.defs.$.options.$.mods.$.factor', '产出倍率', '1.20 表示该产出 ×1.2，0.85 表示 ×0.85。');
  D('EVENTS.defs.$.options.$.mods.$.days', '持续天数', '该修正持续多少游戏日。', { unit: '日' });
  G('EVENTS.defs.$.options', '选项列表', '玩家可选的应对方式，其中一项标记为默认。');
  G('EVENTS.defs.$.options.$.mods', '产出修正', '临时改变金币或粮草产出的倍率与天数。');

  // --- DECREE ---
  D('DECREE.max', '政令点上限', '最多可积攒的政令点。', { unit: '点' });
  D('DECREE.recoverEveryDays', '恢复间隔', '每过多少游戏日恢复 1 点政令。', { unit: '日' });
  D('DECREE.costs.tax', '税收消耗', '下令税收需要几点政令。', { unit: '点' });
  D('DECREE.costs.develop', '开发消耗', '下令开发需要几点政令。', { unit: '点' });
  D('DECREE.costs.build', '建造消耗', '下令建造需要几点政令。', { unit: '点' });
  D('DECREE.costs.recruit', '征兵消耗', '下令征兵需要几点政令。', { unit: '点' });
  D('DECREE.costs.diplomacy', '外交消耗', '下令外交需要几点政令。', { unit: '点' });
  D('DECREE.costs.talent', '招揽消耗', '下令招揽（登用）需要几点政令。', { unit: '点' });
  D('DECREE.costs.appoint', '任命消耗', '下令任命需要几点政令。', { unit: '点' });
  D('DECREE.costs.attack', '出兵消耗', '下令出兵需要几点政令。', { unit: '点' });
  D('DECREE.costs.defend', '防守消耗', '下令防守需要几点政令。', { unit: '点' });
  D('DECREE.costs.scout', '侦察消耗', '下令侦察需要几点政令。', { unit: '点' });
  G('DECREE.costs', '指令消耗', '各条指令分别需要几点政令。');

  // --- CLOCK ---
  D('CLOCK.dayMs', '一游戏日时长', '1× 速度下一个游戏日占用的真实毫秒数（30000 = 30 秒；2× 减半）。', { unit: '毫秒' });
  D('CLOCK.frameDtCap', '帧间隔上限', '单帧时间步长的上限，防止切回后台后时间暴走。', { unit: '毫秒' });

  // --- AI ---
  D('AI.phaseDecisiveMax', '决战阶段阈值', '领土城数 ≤ 此值进入决战期，倾力出兵。', { unit: '城' });
  D('AI.phaseExpandMax', '扩张阶段阈值', '城数 ≤ 此值进入扩张期，否则蓄力发展。', { unit: '城' });
  D('AI.initCooldownMin', '开局冷却基数', '开局后首次行动的冷却基数。', { unit: '日' });
  D('AI.initCooldownSpan', '开局冷却随机', '在基数上额外随机的天数。', { unit: '日' });
  D('AI.noCityCooldown', '无城冷却', '失去全部城池后的休眠天数。', { unit: '日' });
  D('AI.recruitMin', '征兵量基数', '发展期一次征兵的兵力基数。', { unit: '兵' });
  D('AI.recruitSpan', '征兵量随机', '在基数上额外随机的兵力。', { unit: '兵' });
  D('AI.recruitCooldownMin', '征兵冷却基数', '两次征兵之间的冷却基数。', { unit: '日' });
  D('AI.recruitCooldownSpan', '征兵冷却随机', '在基数上额外随机的天数。', { unit: '日' });
  D('AI.noTargetCooldown', '无目标冷却', '找不到出兵目标后等待的天数。', { unit: '日' });
  D('AI.attackCooldownMin', '出兵冷却基数', '两次出兵之间的冷却基数。', { unit: '日' });
  D('AI.attackCooldownSpan', '出兵冷却随机', '在基数上额外随机的天数。', { unit: '日' });
  D('AI.intentLeadDays', '图谋预警提前', 'AI 出兵冷却到期前 N 日先「定计」广播意图，地图提前挂灰绿「图谋」角标；到期兑现转「来攻」，生变撤下。', { unit: '日' });
  D('AI.decisiveCooldown', '决战冷却', '决战期的出兵冷却天数。', { unit: '日' });
    D('AI.reliefCooldown', '解围冷却', '己城被围时派援解围的冷却天数。', { unit: '日' });
    D('AI.talentStatMin', '任命主维门槛', '发展期登用在野将后，主维至少达到此值才占用三职之一。');
    D('AI.levels.easy.cooldownMult', '简单·冷却倍率', '简单档 AI 各类冷却按此倍率拉长，行动更迟缓。');
    D('AI.levels.easy.aggression', '简单·激进度', '简单档出手门槛按此值抬高（作除数），AI 更保守。');
    D('AI.levels.normal.cooldownMult', '普通·冷却倍率', '基准难度，冷却不缩放。');
    D('AI.levels.normal.aggression', '普通·激进度', '基准难度，出手门槛不调整。');
    D('AI.levels.hard.cooldownMult', '困难·冷却倍率', '困难档 AI 各类冷却按此倍率缩短，行动更频繁。');
    D('AI.levels.hard.aggression', '困难·激进度', '困难档出手门槛按此值放低，AI 更激进。');

  // --- TECH（Wave 6 步骤③ 科技研发）---
  D('TECH.baseDays', '科技研发基准天数', '每级科技在无智力加速时的研发天数。', { unit: '日' });
  D('TECH.govStep', '内政系每级加成', '内政系每级提升的金/粮产出比例（0.10 = +10%）。', { ratio: true });
  D('TECH.warStep', '军事系每级加成', '军事系每级提升的攻守战力比例（0.05 = +5%）。', { ratio: true });
  D('TECH.branches.gov.name', '内政系名称', '内政系科技的分支名。');
  D('TECH.branches.gov.steps.$', '内政系各级名称', '内政系逐级科技名（屯田制 → 盐铁专营）。');
  D('TECH.branches.war.name', '军事系名称', '军事系科技的分支名。');
  D('TECH.branches.war.steps.$', '军事系各级名称', '军事系逐级科技名（精练兵甲 → 强弩齐射）。');

  // --- PRODUCTION ---
  D('PRODUCTION.baseGold', '基础金币产出', '每城每日的基础金币收入。', { unit: '金' });
  D('PRODUCTION.baseFood', '基础粮草产出', '每城每日的基础粮草收入。');
  D('PRODUCTION.buildingGold.市场', '市场金币加成', '市场每级每天额外增加的金币。', { unit: '金' });
  D('PRODUCTION.buildingGold.人才府', '人才府金币加成', '人才府每级每天额外增加的金币。', { unit: '金' });
  D('PRODUCTION.buildingFood.农田', '农田粮草加成', '农田每级每天额外增加的粮草。');
  D('PRODUCTION.buildingFood.粮仓', '粮仓粮草加成', '粮仓每级每天额外增加的粮草。');
  G('PRODUCTION.buildingGold', '建筑金币加成', '各类建筑每级增加的金币产出。');
  G('PRODUCTION.buildingFood', '建筑粮草加成', '各类建筑每级增加的粮草产出。');
  D('PRODUCTION.bigCityMult', '大城产出倍率', '大城每日产出的倍率（1.3 即 +30%）。');
  D('PRODUCTION.commerceDivisor', '商业开发除数', '商业开发度加成 = 1 + 商业 ÷ 此值。');
  D('PRODUCTION.agricultureDivisor', '农业开发除数', '农业开发度加成 = 1 + 农业 ÷ 此值。');
  D('PRODUCTION.taxFactorMoraleFloor', '低民心税赋下限', '民心为 0 时税赋系数保留的最低比例。');
  D('PRODUCTION.taxFactorMoraleWeight', '民心税赋权重', '民心对税赋系数的影响权重；与下限相加为 1。');

  // --- FX ---
  D('FX.siegeMs', '激战场时长', '地图上单处交战特效持续多久。', { unit: '毫秒' });
  D('FX.flashMs', '易主脉冲时长', '城池或关隘易主时的势力色闪烁时长。', { unit: '毫秒' });
  D('FX.floatMs', '战损飘字时长', '战损数字上浮的时长。', { unit: '毫秒' });
  D('FX.retreatMs', '撤退回程时长上限', '败军沿原路撤回的动画时长上限（多段长路按恒速夹到此值内），须长于激战场时长。', { unit: '毫秒' });
  D('FX.retreatCellMs', '撤退恒速逐格', '回撤每走一路网格耗多少毫秒，时长 = 格数 × 此值再夹下限与上限（#58）。', { unit: '毫秒' });
  D('FX.retreatMinMs', '撤退最短时长', '相邻一格的短撤也至少走这么久，且不早于激战场收尾（#58）。', { unit: '毫秒' });
  D('FX.warnLeadDays', '来攻预警提前', '敌军预计 N 个游戏日内到达时提前预警。', { unit: '日' });
  D('FX.maxConcurrent', '同屏激战上限', '同屏最多同时渲染几处激战场。', { unit: '处' });
  D('FX.toastQueueCap', '战报排队上限', '同一天的战报提示最多排队几条，超出折叠为「另有 N 处」。');

  // --- STORAGE ---
  D('STORAGE.key', '存档键名', '浏览器本地存储使用的键名，改动后旧存档将读不到。');
  D('STORAGE.saveEveryDays', '自动存档间隔', '每过多少游戏日自动存一次档。', { unit: '日' });
  D('STORAGE.saveLogCap', '日志保留条数', '存档中保留的战报日志条数。', { unit: '条' });

  // --- VICTORY ---
  D('VICTORY.dayLimit', '期限判定日', '到第 N 日仍未分胜负时按城池数判定，填 0 为关闭。', { unit: '日' });
  D('VICTORY.totalCities', '全图城池数', '占领全部城池即一统天下，通常等于城池数量。', { unit: '城' });
  D('VICTORY.tiebreak', '次级指标链', '期限并列居首时依次比较的指标顺序，全并列判玩家落败。');
  D('VICTORY.tiebreak.$', '次级指标', '其中一个指标键（troops=兵力 / gold=金 / food=粮）。');
  D('VICTORY.tiebreakNames.troops', '兵力显示名', 'troops 指标在判定文案与帮助层中的显示名。');
  D('VICTORY.tiebreakNames.gold', '金显示名', 'gold 指标在判定文案与帮助层中的显示名。');
  D('VICTORY.tiebreakNames.food', '粮显示名', 'food 指标在判定文案与帮助层中的显示名。');

  // --- OPS ---
  D('OPS.$.type', '指令编号', '操作栏指令的内部类型，请谨慎修改。', { sel: 'opsType' });
  D('OPS.$.sprite', '图标', '操作栏使用的像素图标名。');
  D('OPS.$.label', '显示名称', '操作栏按钮上的文字。');
  D('OPS.$.enable', '是否开放', '关闭后按钮置灰不可点。');
  D('OPS.$.hint', '提示文案', '按钮置灰时展示的说明。');

  // 兜底：少数通用字段
  var KEY_META = {
    id: { label: '编号', desc: '程序内部标识。' },
    name: { label: '名称', desc: '界面显示名称。' },
    label: { label: '显示名称', desc: '界面显示名称。' },
    text: { label: '文案', desc: '界面展示的文字。' },
    note: { label: '说明', desc: '展示用的文字说明。' },
    type: { label: '类型', desc: '项目类型。' },
    enable: { label: '是否开放', desc: '关闭后该项不开放。' },
    hint: { label: '提示文案', desc: '置灰或未开放时展示的提示。' },
    sprite: { label: '图标', desc: '界面使用的图标。' }
  };

  var STAT_LABEL_DEFAULT = { force: '武力', command: '统御', intelligence: '智力', politics: '政治', charm: '魅力' };
  var TIER_LABEL_DEFAULT = { sage: '贤才', warlord: '群雄', noble: '诸侯', serving: '别部在任' };
  var POST_LABEL_DEFAULT = { governor: '太守', advisor: '军师', commander: '指挥' };

  function normPath(p) {
    return String(p).replace(/\.\d+/g, '.$');
  }

  function selectMap(tag) {
    var T = CFG.TALENT || {};
    switch (tag) {
      case 'owner': {
        var o = {};
        CFG.FACTIONS.forEach(function (f) { o[f.id] = f.name; });
        return o;
      }
      case 'faction': {
        var f = {};
        CFG.FACTIONS.forEach(function (x) { f[x.id] = x.name; });
        f.other = '在野';
        return f;
      }
      case 'genKind': return { lord: '君主', war: '武将', civil: '文臣' };
      case 'msKind': return { pass: '夺取关隘', general: '招揽名将', defendHold: '守住进攻', cityCount: '城池数量' };
      case 'modKind': return { gold: '金币', food: '粮草' };
      case 'eventTarget': return { rich: '富庶之城', trade: '通商之城', weak: '守备薄弱之城' };
      case 'color': return { b: '蓝旗', a: '红旗', '7': '金旗' };
      case 'stat': {
        var s = {};
        (T.statKeys || ['force', 'command', 'intelligence', 'politics', 'charm']).forEach(function (k) {
          s[k] = (T.statLabels && T.statLabels[k]) || STAT_LABEL_DEFAULT[k] || k;
        });
        return s;
      }
      case 'post': {
        var p = {};
        (T.posts || ['governor', 'advisor', 'commander']).forEach(function (k) {
          p[k] = (T.postLabels && T.postLabels[k]) || POST_LABEL_DEFAULT[k] || k;
        });
        return p;
      }
      case 'tier': {
        var t = {};
        (T.tiers || ['sage', 'warlord', 'noble', 'serving']).forEach(function (k) {
          t[k] = (T.tierLabels && T.tierLabels[k]) || TIER_LABEL_DEFAULT[k] || k;
        });
        return t;
      }
      case 'skill': {
        var sk = {};
        Object.keys(T.skills || {}).forEach(function (k) { sk[k] = k; });
        return sk;
      }
      case 'compat': {
        var c = { '': '无（不限）' };
        CFG.FACTIONS.forEach(function (x) { c[x.id] = x.name; });
        return c;
      }
      case 'home': {
        var h = { '': '无（不定居）' };
        CFG.CITY_DEFS.forEach(function (x) { h[x.id] = x.name; });
        return h;
      }
      case 'city': {
        var cm = {};
        CFG.CITY_DEFS.forEach(function (x) { cm[x.id] = x.name; });
        return cm;
      }
      case 'buildings': {
        var b = {};
        ((CFG.ECONOMY.build && CFG.ECONOMY.build.catalog) || []).forEach(function (x) { b[x.type] = x.type; });
        return b;
      }
      case 'opsType': return { tax: '税收', develop: '开发', build: '建造', recruit: '征兵', attack: '出兵', defend: '防守', scout: '侦察', diplomacy: '外交', talent: '招揽' };
    }
    return null;
  }

  var TAG_SELECT = {
    'CITY_DEFS.$.buildings': 'buildings',
    'CITY_DEFS.$.neighbors': 'city',
    'PASS_DEFS.$.link': 'city',
    'TALENT.posts': 'post',
    'TALENT.statKeys': 'stat',
    'TALENT.tiers': 'tier'
  };

  function metaOf(path) {
    var np = normPath(path);
    if (PATH_META[np]) return PATH_META[np];
    // 特技目录条目（键是特技中文名）按模式解析
    var tm = np.match(/^TALENT\.skills\.([^.]+)\.(stat|recruit)$/);
    if (tm) {
      if (tm[2] === 'stat') {
        return { label: '主维', desc: '「' + tm[1] + '」特技加成哪项五维。', opt: { sel: 'stat' } };
      }
      return { label: '登用修正', desc: '「' + tm[1] + '」作为登用目标时，成功率的增减（0.08 = +8%，-0.10 = −10%）。', opt: { ratio: true } };
    }
    var parts = String(path).split('.');
    var last = parts[parts.length - 1];
    if (KEY_META[last]) return KEY_META[last];
    return { label: last, desc: '', opt: {} };
  }

  function nodeMeta(path) {
    var np = normPath(path);
    if (GROUP_META[np]) return GROUP_META[np];
    if (PATH_META[np]) return PATH_META[np];
    var last = String(path).split('.').pop();
    if (KEY_META[last]) return KEY_META[last];
    return { label: last, desc: '', opt: {} };
  }

  function describe(path) {
    var m = metaOf(path);
    return { label: m.label, desc: m.desc || '' };
  }
  function describeNode(path) {
    var m = nodeMeta(path);
    return { label: m.label, desc: m.desc || '' };
  }

  // ---------- 小工具 ----------
  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function isLeaf(v) { return v === null || typeof v !== 'object'; }
  function isObjItem(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
  function fmtPct(v) {
    var n = Number(v) * 100;
    if (!isFinite(n)) return '';
    n = Math.round(n * 10) / 10;
    return n + '%';
  }
  function factionLabel(id) {
    if (id === 'other') return '在野';
    var hit = null;
    CFG.FACTIONS.forEach(function (f) { if (f.id === id) hit = f.name; });
    return hit || String(id || '');
  }
  function cityName(id) {
    var hit = null;
    CFG.CITY_DEFS.forEach(function (c) { if (c.id === id) hit = c.name; });
    return hit || String(id || '');
  }
  function genKindText(k) { return ({ lord: '君主', war: '武将', civil: '文臣' })[k] || k || ''; }
  function msKindText(k) { return ({ pass: '夺取关隘', general: '招揽名将', defendHold: '守住进攻', cityCount: '城池数量' })[k] || k || ''; }
  function modKindText(k) { return ({ gold: '金币', food: '粮草' })[k] || k || ''; }
  function opsTypeText(k) {
    var m = selectMap('opsType');
    return m && m[k] ? m[k] : (k || '');
  }
  function secTitle(key) {
    return (SEC_META[key] && SEC_META[key].title) || key;
  }

  // ---------- 实体标题（城池 / 武将 / 事件……） ----------
  function itemTitle(parentNorm, item, idx) {
    var title = '', sub = '';
    if (!isObjItem(item)) {
      title = String(item);
    } else {
      switch (parentNorm) {
        case 'CITY_DEFS':
          title = item.name || item.id || ('第 ' + (idx + 1) + ' 城');
          sub = [item.province, factionLabel(item.owner)].filter(Boolean).join(' · ');
          break;
        case 'PASS_DEFS':
          title = item.name || item.id || ('第 ' + (idx + 1) + ' 关');
          sub = (item.link || []).map(cityName).join(' — ');
          break;
        case 'FACTIONS':
          title = item.name || item.id || ('第 ' + (idx + 1) + ' 方');
          sub = item.isPlayer ? '玩家势力' : '电脑势力';
          break;
        case 'MILESTONES':
          title = item.text || item.id || ('第 ' + (idx + 1) + ' 项');
          sub = msKindText(item.kind);
          break;
        case 'GENERALS':
          title = item.name || item.id || ('第 ' + (idx + 1) + ' 将');
          sub = [factionLabel(item.faction), item.role, genKindText(item.kind)].filter(Boolean).join(' · ');
          break;
        case 'TALENT.goldTiers':
          title = '第 ' + (idx + 1) + ' 档';
          sub = '五维 ≥ ' + item.sum + ' · 礼金 ' + item.gold;
          break;
        case 'ECONOMY.build.catalog':
          title = item.type || ('建筑 ' + (idx + 1));
          sub = item.effect || '';
          break;
        case 'MILITARY.defend.tiers':
          title = item.label || item.id || ('第 ' + (idx + 1) + ' 档');
          sub = '投兵 ' + fmtPct(item.troopsPct) + ' · 金 ' + item.gold + ' · 防御 +' + fmtPct(item.bonus);
          break;
        case 'EVENTS.defs':
          title = item.name || item.id || ('事件 ' + (idx + 1));
          sub = '权重 ' + item.weight + (item.when && item.when.minDay ? ' · 第 ' + item.when.minDay + ' 日起' : '');
          break;
        case 'EVENTS.defs.$.options':
          title = '选项 ' + (idx + 1);
          sub = item.text || '';
          break;
        case 'EVENTS.defs.$.options.$.mods':
          title = modKindText(item.kind) + ' ×' + item.factor;
          sub = (item.days || 0) + ' 日';
          break;
        case 'OPS':
          title = item.label || item.type || ('第 ' + (idx + 1) + ' 项');
          sub = opsTypeText(item.type);
          break;
      }
    }
    if (!title) title = item && (item.name || item.label || item.text || item.type || item.id) || ('第 ' + (idx + 1) + ' 项');
    return { title: String(title), sub: String(sub || '') };
  }

  // ---------- 状态 ----------
  var maskEl = null, paneEl = null, navEl = null;
  var searchEl = null, tipEl = null, badgeEl = null;
  var curSec = 'WORLD';
  var inited = false;

  // ---------- 控件值同步 ----------
  function setControlValue(el, path) {
    var base = OV.baseValue(path);
    var cur = OV.valueOf(path);
    if (el.classList.contains('cfg-tog')) {
      var on = !!cur;
      el.classList.toggle('is-on', on);
      el.classList.toggle('is-off', !on);
      el.textContent = on ? '开启' : '关闭';
      el.setAttribute('aria-pressed', on ? 'true' : 'false');
      return;
    }
    if (el.tagName === 'SELECT') {
      var cv = cur == null ? '' : String(cur);
      var has = false;
      for (var i = 0; i < el.options.length; i++) { if (el.options[i].value === cv) { has = true; break; } }
      if (!has) {
        var op = document.createElement('option');
        op.value = cv; op.textContent = cv || '无';
        el.appendChild(op);
      }
      el.value = cv;
      return;
    }
    el.value = cur == null ? '' : String(cur);
    // 比例提示
    var wrap = el.closest ? el.closest('.cfg-row') : null;
    if (wrap) {
      var pct = wrap.querySelector('.cfg-pct');
      if (pct) pct.textContent = fmtPct(cur);
    }
  }

  function rowPaths(row) {
    var s = row.getAttribute('data-paths') || row.getAttribute('data-path') || '';
    return s ? s.split('|') : [];
  }

  function paintRow(row) {
    var ps = rowPaths(row);
    var dirty = ps.some(function (p) { return OV.isOverridden(p); });
    row.classList.toggle('is-dirty', dirty);
    var btn = row.querySelector('.cfg-reset');
    if (btn) btn.classList.toggle('show', dirty);
    Array.prototype.forEach.call(row.querySelectorAll('.cfg-in,.cfg-tog'), function (el) {
      var p = el.getAttribute('data-path');
      if (p) el.classList.toggle('is-dirty', OV.isOverridden(p));
    });
    // 所属卡片标题上的改动圆点
    var card = row.closest ? row.closest('details.cfg-card') : null;
    while (card) {
      var any = card.querySelector('.cfg-row.is-dirty');
      card.classList.toggle('has-override', !!any);
      card = card.parentNode && card.parentNode.closest ? card.parentNode.closest('details.cfg-card') : null;
    }
  }

  // ---------- 渲染：单行 ----------
  function makeRow(path, opts) {
    opts = opts || {};
    var meta = metaOf(path);
    var base = OV.baseValue(path);
    var cur = OV.valueOf(path);
    var label = opts.label || meta.label;
    var desc = opts.desc != null ? opts.desc : (meta.desc || '');
    var opt = meta.opt || {};
    var row = document.createElement('div');
    row.className = 'cfg-row';
    row.setAttribute('data-paths', path);

    var lab = '<div class="cfg-lab"><span class="cfg-name" title="' + esc(label) + '">' + esc(label) + '</span>' +
      (opt.ratio ? '<span class="cfg-pct"></span>' : '') +
      (desc ? '<span class="cfg-desc">' + esc(desc) + '</span>' : '') + '</div>';

    var ctl = '', aria = esc(label);
    if (typeof base === 'boolean') {
      ctl = '<button type="button" class="cfg-tog" data-path="' + esc(path) + '" aria-label="' + aria + '"></button>';
    } else if (opt.sel && selectMap(opt.sel) && (typeof base === 'string' || base === null || typeof base === 'number')) {
      var map = selectMap(opt.sel);
      var html = '';
      Object.keys(map).forEach(function (v) {
        html += '<option value="' + esc(v) + '">' + esc(map[v]) + '</option>';
      });
      ctl = '<select class="cfg-in cfg-sel" data-path="' + esc(path) + '" aria-label="' + aria + '">' + html + '</select>';
    } else if (typeof base === 'number') {
      ctl = '<input type="number" step="any" class="cfg-in cfg-num" data-path="' + esc(path) + '" aria-label="' + aria + '">' +
        (opt.unit ? '<span class="cfg-unit">' + esc(opt.unit) + '</span>' : '');
    } else if (base === null) {
      ctl = '<input type="text" class="cfg-in cfg-txt" data-path="' + esc(path) + '" aria-label="' + aria + '" placeholder="（空）">';
    } else {
      ctl = '<input type="text" class="cfg-in cfg-txt" data-path="' + esc(path) + '" aria-label="' + aria + '">';
    }

    row.innerHTML = lab + '<div class="cfg-ctl">' + ctl +
      '<button type="button" class="cfg-reset" title="恢复原始值" aria-label="恢复原始值">↺</button></div>';

    Array.prototype.forEach.call(row.querySelectorAll('.cfg-in,.cfg-tog'), function (el) {
      setControlValue(el, el.getAttribute('data-path'));
    });
    paintRow(row);
    return row;
  }

  // ---------- 渲染：标签数组（建筑 / 相邻城池 / 三职……） ----------
  function tagsRow(node, path) {
    var meta = nodeMeta(path);
    var row = document.createElement('div');
    row.className = 'cfg-row cfg-row-tags';
    var paths = [];
    node.forEach(function (_, i) { paths.push(path + '.' + i); });
    row.setAttribute('data-paths', paths.join('|'));
    var lab = '<div class="cfg-lab"><span class="cfg-name">' + esc(meta.label) + '</span>' +
      (meta.desc ? '<span class="cfg-desc">' + esc(meta.desc) + '</span>' : '') + '</div>';
    var chips = '';
    var selTag = TAG_SELECT[normPath(path)];
    var map = selTag ? selectMap(selTag) : null;
    node.forEach(function (v, i) {
      var ip = path + '.' + i;
      if (map) {
        var html = '';
        var cv = v == null ? '' : String(v);
        var has = Object.prototype.hasOwnProperty.call(map, cv);
        if (!has) {
          html += '<option value="' + esc(cv) + '">' + esc(cv) + '</option>';
        }
        Object.keys(map).forEach(function (k) {
          html += '<option value="' + esc(k) + '">' + esc(map[k]) + '</option>';
        });
        chips += '<select class="cfg-in cfg-chip cfg-sel" data-path="' + esc(ip) + '" aria-label="' + esc(meta.label) + ' ' + (i + 1) + '">' + html + '</select>';
      } else {
        chips += '<input type="text" class="cfg-in cfg-chip cfg-txt" data-path="' + esc(ip) + '" aria-label="' + esc(meta.label) + ' ' + (i + 1) + '">';
      }
    });
    row.innerHTML = lab + '<div class="cfg-ctl cfg-tags">' + chips +
      '<button type="button" class="cfg-reset" title="恢复原始值" aria-label="恢复原始值">↺</button></div>';
    Array.prototype.forEach.call(row.querySelectorAll('.cfg-in'), function (el) {
      setControlValue(el, el.getAttribute('data-path'));
    });
    paintRow(row);
    return row;
  }

  // ---------- 渲染：坐标点（地形 列/行） ----------
  function pointsRows(container, node, path) {
    node.forEach(function (pair, idx) {
      var p = path + '.' + idx;
      if (!Array.isArray(pair)) {
        container.appendChild(makeRow(p));
        return;
      }
      var row = document.createElement('div');
      row.className = 'cfg-row cfg-row-xy';
      row.setAttribute('data-paths', p + '.0|' + p + '.1');
      row.innerHTML =
        '<div class="cfg-lab"><span class="cfg-name">第 ' + (idx + 1) + ' 格</span>' +
        '<span class="cfg-desc">列坐标（东西） / 行坐标（南北）</span></div>' +
        '<div class="cfg-ctl">' +
          '<span class="cfg-xy"><i>列</i><input type="number" step="1" class="cfg-in cfg-num cfg-xynum" data-path="' + esc(p + '.0') + '" aria-label="列坐标"></span>' +
          '<span class="cfg-xy"><i>行</i><input type="number" step="1" class="cfg-in cfg-num cfg-xynum" data-path="' + esc(p + '.1') + '" aria-label="行坐标"></span>' +
          '<button type="button" class="cfg-reset" title="恢复原始值" aria-label="恢复原始值">↺</button>' +
        '</div>';
      Array.prototype.forEach.call(row.querySelectorAll('.cfg-in'), function (el) {
        setControlValue(el, el.getAttribute('data-path'));
      });
      paintRow(row);
      container.appendChild(row);
    });
  }

  // ---------- 渲染：懒加载卡片 ----------
  function attachLazy(details, kids, filler) {
    var filled = false;
    function fill() { if (filled) return; filled = true; filler(kids); }
    details.addEventListener('toggle', function () {
      if (details.open) fill();
    });
    if (details.open) fill();
  }

  function groupOpenRule(norm, node) {
    if (norm.indexOf('TERRAIN.') === 0) return false;       // 地形坐标点默认收起
    if (/^TALENT\.skills\.[^.]+$/.test(norm)) return false; // 15 个特技默认各自收起
    if (Array.isArray(node) && Array.isArray(node[0])) return false;
    return true;
  }

  function entityOpenRule(node) {
    return node.length <= 4 && node.length > 0;
  }

  function emptyNote(text) {
    var d = document.createElement('div');
    d.className = 'cfg-empty';
    d.textContent = text || '（暂无）';
    return d;
  }

  // 分组卡（对象或数组容器）
  function groupCard(path, node) {
    var np = normPath(path);
    var meta = nodeMeta(path);
    var d = document.createElement('details');
    d.className = 'cfg-card cfg-grp';
    d.setAttribute('data-path', path);
    var open = groupOpenRule(np, node);
    if (open) d.open = true;
    var count = Array.isArray(node) ? node.length : Object.keys(node).filter(function (k) {
      return !OV.isDerived(path + '.' + k);
    }).length;

    var sum = document.createElement('summary');
    sum.className = 'cfg-sum';
    sum.innerHTML = '<span class="cfg-gk">' + esc(meta.label) + '</span>' +
      (meta.desc ? '<span class="cfg-note">' + esc(meta.desc) + '</span>' : '') +
      '<span class="cfg-gm">' + count + ' 项</span>';
    d.appendChild(sum);
    var kids = document.createElement('div');
    kids.className = 'cfg-kids';
    d.appendChild(kids);
    attachLazy(d, kids, function (box) { fillGroupBody(box, node, path); });
    return d;
  }

  // 对象正文：叶子成行，子对象/数组成组卡
  function fillObject(container, obj, path) {
    Object.keys(obj).forEach(function (k) {
      var cp = path + '.' + k;
      if (OV.isDerived(cp)) return;
      var v = obj[k];
      if (isLeaf(v)) {
        container.appendChild(makeRow(cp));
      } else if (Array.isArray(v)) {
        if (!v.length) { container.appendChild(emptyNote('（暂无）')); return; }
        if (isObjItem(v[0])) {
          container.appendChild(groupCard(cp, v));
        } else if (Array.isArray(v[0])) {
          container.appendChild(groupCard(cp, v));
        } else {
          container.appendChild(tagsRow(v, cp));
        }
      } else {
        container.appendChild(groupCard(cp, v));
      }
    });
  }

  // 分组正文：可能是数组（实体列表 / 坐标点 / 标签）或对象
  function fillGroupBody(container, node, path) {
    if (Array.isArray(node)) {
      if (!node.length) { container.appendChild(emptyNote('（暂无）')); return; }
      if (isObjItem(node[0])) entityCards(container, node, path);
      else if (Array.isArray(node[0])) pointsRows(container, node, path);
      else container.appendChild(tagsRow(node, path));
      return;
    }
    fillObject(container, node, path);
  }

  // 实体卡（城池 / 武将 / 事件 / 选项……）
  function entityCards(container, node, path) {
    var secKey = path.split('.')[0];
    var sec = SEC_META[secKey] || {};
    var np = normPath(path);
    node.forEach(function (item, idx) {
      if (!isObjItem(item)) return;
      var ip = path + '.' + idx;
      var d = document.createElement('details');
      d.className = 'cfg-card cfg-ent';
      d.setAttribute('data-path', ip);
      if (entityOpenRule(node)) d.open = true;
      var t = itemTitle(np, item, idx);
      var sum = document.createElement('summary');
      sum.className = 'cfg-sum';
      sum.innerHTML = '<span class="cfg-seal">' + esc(sec.icon || '设') + '</span>' +
        '<span class="cfg-ek">' + esc(t.title) + '</span>' +
        (t.sub ? '<span class="cfg-ec-s">' + esc(t.sub) + '</span>' : '') +
        '<span class="cfg-gm">' + Object.keys(item).filter(function (k) { return !OV.isDerived(ip + '.' + k); }).length + ' 项</span>';
      d.appendChild(sum);
      var kids = document.createElement('div');
      kids.className = 'cfg-kids';
      d.appendChild(kids);
      attachLazy(d, kids, function (box) { fillObject(box, item, ip); });
      container.appendChild(d);
    });
  }

  // ---------- 左侧分类导航 ----------
  function buildNav() {
    navEl.innerHTML = '';
    var placed = {};
    var allKeys = Object.keys(CFG);
    function addTab(key) {
      if (!Object.prototype.hasOwnProperty.call(CFG, key)) return;
      placed[key] = true;
      var m = SEC_META[key] || { icon: '设', title: key };
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'cfg-tab' + (key === curSec ? ' is-active' : '');
      b.setAttribute('data-sec', key);
      b.title = m.title;
      b.innerHTML = '<i class="cfg-tab-ico">' + esc(m.icon) + '</i><span class="cfg-tab-tx">' + esc(m.title) + '</span><b class="cfg-tab-dot"></b>';
      navEl.appendChild(b);
    }
    NAV_GROUPS.forEach(function (g) {
      var keys = g.keys.filter(function (k) { return Object.prototype.hasOwnProperty.call(CFG, k); });
      if (!keys.length) return;
      var h = document.createElement('div');
      h.className = 'cfg-nav-grp';
      h.textContent = g.title;
      navEl.appendChild(h);
      keys.forEach(addTab);
    });
    var rest = allKeys.filter(function (k) { return !placed[k]; });
    if (rest.length) {
      var h2 = document.createElement('div');
      h2.className = 'cfg-nav-grp';
      h2.textContent = '其他';
      navEl.appendChild(h2);
      rest.forEach(addTab);
    }
  }

  function syncNav() {
    if (!navEl) return;
    Array.prototype.forEach.call(navEl.querySelectorAll('.cfg-tab'), function (b) {
      b.classList.toggle('is-active', b.getAttribute('data-sec') === curSec);
    });
  }

  // ---------- 分区页 ----------
  function modeChip(key) {
    var m = MODE[key] || 'instant';
    return '<span class="cfg-mode cfg-mode-' + m + '">' + MODE_TEXT[m] + '</span>';
  }

  function renderSection(key) {
    curSec = key;
    syncNav();
    var m = SEC_META[key] || { icon: '设', title: key, desc: '' };
    paneEl.innerHTML = '';
    var page = document.createElement('div');
    page.className = 'cfg-page';
    page.setAttribute('data-sec', key);
    var head = document.createElement('div');
    head.className = 'cfg-page-head';
    head.innerHTML = '<span class="cfg-page-ico">' + esc(m.icon || '设') + '</span>' +
      '<div class="cfg-page-tt"><h2>' + esc(m.title || key) + '</h2>' +
      (m.sub ? '<em class="cfg-page-sub">' + esc(m.sub) + '</em>' : '') +
      '<p>' + esc(m.desc || '') + '</p></div>' + modeChip(key);
    page.appendChild(head);

    var list = document.createElement('div');
    list.className = 'cfg-list';
    var node = CFG[key];
    if (isLeaf(node)) {
      list.appendChild(makeRow(key));
    } else if (Array.isArray(node)) {
      if (!node.length) {
        list.appendChild(emptyNote('本区暂无可调参数'));
      } else if (isObjItem(node[0])) {
        entityCards(list, node, key);
      } else if (Array.isArray(node[0])) {
        list.appendChild(groupCard(key, node));
      } else {
        list.appendChild(tagsRow(node, key));
      }
    } else {
      // 顶层对象：叶子聚成一张素卡，子对象/数组各成组卡
      var plain = null;
      Object.keys(node).forEach(function (k) {
        var cp = key + '.' + k;
        if (OV.isDerived(cp)) return;
        var v = node[k];
        if (isLeaf(v)) {
          if (!plain) {
            plain = document.createElement('div');
            plain.className = 'cfg-card cfg-plain';
            list.appendChild(plain);
          }
          plain.appendChild(makeRow(cp));
        } else {
          plain = null;
          if (Array.isArray(v)) {
            if (!v.length) { list.appendChild(emptyNote('（暂无）')); }
            else if (isObjItem(v[0])) list.appendChild(groupCard(cp, v));
            else if (Array.isArray(v[0])) list.appendChild(groupCard(cp, v));
            else list.appendChild(tagsRow(v, cp));
          } else {
            list.appendChild(groupCard(cp, v));
          }
        }
      });
      if (!list.childNodes.length) list.appendChild(emptyNote('本区暂无可调参数'));
    }
    page.appendChild(list);
    paneEl.appendChild(page);
    paneEl.scrollTop = 0;
  }

  // ---------- 搜索 ----------
  function buildLeaves() {
    var leaves = [];
    (function walk(node, path, stack) {
      if (path && OV.isDerived(path)) return;
      if (isLeaf(node)) {
        if (path) leaves.push({ path: path, owner: stack.filter(Boolean).join(' · ') });
        return;
      }
      if (Array.isArray(node)) {
        node.forEach(function (item, idx) {
          var cp = path + '.' + idx;
          if (isObjItem(item)) {
            var t = itemTitle(normPath(path), item, idx);
            stack.push(t.title);
            walk(item, cp, stack);
            stack.pop();
          } else {
            walk(item, cp, stack);
          }
        });
        return;
      }
      Object.keys(node).forEach(function (k) {
        walk(node[k], path ? path + '.' + k : k, stack);
      });
    })(CFG, '', []);
    return leaves;
  }

  function renderHits(q) {
    var leaves = buildLeaves();
    var qq = q.toLowerCase();
    var matched = leaves.filter(function (lf) {
      var cur = OV.valueOf(lf.path);
      var valStr = (typeof cur === 'string' || typeof cur === 'number') ? String(cur) : '';
      var m = metaOf(lf.path);
      var sec = secTitle(lf.path.split('.')[0]);
      var hay = (lf.path + ' ' + lf.owner + ' ' + m.label + ' ' + (m.desc || '') + ' ' + valStr + ' ' + sec).toLowerCase();
      return hay.indexOf(qq) >= 0;
    });
    paneEl.innerHTML = '';
    var wrap = document.createElement('div');
    wrap.className = 'cfg-hits';
    var head = document.createElement('div');
    head.className = 'cfg-hit-head';
    head.textContent = '找到 ' + matched.length + ' 项' + (matched.length > HIT_CAP ? '（仅列前 ' + HIT_CAP + ' 项）' : '') + '：' + q;
    wrap.appendChild(head);
    if (!matched.length) {
      wrap.appendChild(emptyNote('没有找到匹配的配置项，换个关键词试试（如：税率、骑兵、曹操、晋阳）'));
      paneEl.appendChild(wrap);
      paneEl.scrollTop = 0;
      return;
    }
    matched.slice(0, HIT_CAP).forEach(function (lf) {
      var m = metaOf(lf.path);
      var prefix = lf.owner || secTitle(lf.path.split('.')[0]);
      wrap.appendChild(makeRow(lf.path, { label: prefix + ' · ' + m.label }));
    });
    paneEl.appendChild(wrap);
    paneEl.scrollTop = 0;
  }

  function toggleView() {
    var q = searchEl ? searchEl.value.trim() : '';
    if (q) renderHits(q);
    else renderSection(curSec);
  }

  // ---------- 状态刷新 ----------
  function updateBadge() {
    var n = OV.count();
    if (badgeEl) {
      badgeEl.textContent = '已改 ' + n + ' 项';
      badgeEl.classList.toggle('is-dirty', n > 0);
    }
    var paths = Object.keys(OV.list());
    if (navEl) {
      Array.prototype.forEach.call(navEl.querySelectorAll('.cfg-tab'), function (b) {
        var p = b.getAttribute('data-sec');
        var hit = paths.some(function (x) { return x === p || x.indexOf(p + '.') === 0; });
        b.classList.toggle('has-override', hit);
      });
    }
    var rbtn = document.getElementById('cfgReset');
    if (rbtn) rbtn.disabled = n === 0;
  }

  function showTip(text, warn) {
    if (!tipEl) return;
    tipEl.textContent = text;
    tipEl.classList.toggle('is-warn', !!warn);
  }

  function pathLabel(path) {
    var np = normPath(path);
    var m = metaOf(path);
    // 属于某条具体实体时补上实体名
    var parts = String(path).split('.');
    var prefix = '';
    if (/^CITY_DEFS\.\d+/.test(path)) prefix = (CFG.CITY_DEFS[+parts[1]] || {}).name || '';
    else if (/^GENERALS\.\d+/.test(path)) prefix = (CFG.GENERALS[+parts[1]] || {}).name || '';
    else if (/^PASS_DEFS\.\d+/.test(path)) prefix = (CFG.PASS_DEFS[+parts[1]] || {}).name || '';
    else if (/^MILESTONES\.\d+/.test(path)) prefix = (CFG.MILESTONES[+parts[1]] || {}).text || '';
    else if (/^EVENTS\.defs\.\d+/.test(path)) prefix = (CFG.EVENTS.defs[+parts[2]] || {}).name || '';
    else if (/^OPS\.\d+/.test(path)) prefix = (CFG.OPS[+parts[1]] || {}).label || '';
    return (prefix ? prefix + ' · ' : '') + m.label + (np ? '' : '');
  }

  // ---------- 编辑事件 ----------
  function onFieldChange(e) {
    var input = e.target;
    if (!input || !input.classList || !input.classList.contains('cfg-in')) return;
    var path = input.getAttribute('data-path');
    if (!path) return;
    var row = input.closest ? input.closest('.cfg-row') : null;
    var baseVal = OV.baseValue(path);
    var val;
    if (typeof baseVal === 'number') {
      if (String(input.value).trim() === '') { setControlValue(input, path); return; }
      val = Number(input.value);
      if (!isFinite(val)) { setControlValue(input, path); return; }
    } else if (typeof baseVal === 'boolean') {
      val = !!input.checked;
    } else if (baseVal === null) {
      var raw = String(input.value);
      val = raw.trim() === '' ? null : raw;
    } else {
      val = String(input.value);
    }
    var r = OV.set(path, val);
    if (!r.ok) {
      setControlValue(input, path);
      showTip('未写入：' + r.msg, true);
      return;
    }
    if (typeof baseVal === 'number') input.value = String(OV.valueOf(path));
    if (baseVal === null) input.value = OV.valueOf(path) === null ? '' : String(OV.valueOf(path));
    if (row) paintRow(row);
    updateBadge();
    if (!r.persisted) showTip('已即时生效，但本机存储不可用，刷新后会丢失', true);
    else showTip(r.overridden ? '已改「' + pathLabel(path) + '」（' + (MODE[path.split('.')[0]] === 'refresh' ? '需刷新页面生效，已保存' : '已保存') + '）' : '已恢复「' + pathLabel(path) + '」为原始值');
  }

  function onToggle(e) {
    var btn = e.target && e.target.closest ? e.target.closest('.cfg-tog') : null;
    if (!btn) return false;
    var path = btn.getAttribute('data-path');
    if (!path) return false;
    var cur = OV.valueOf(path);
    var r = OV.set(path, !cur);
    if (!r.ok) { showTip('未写入：' + r.msg, true); return true; }
    setControlValue(btn, path);
    var row = btn.closest('.cfg-row');
    if (row) paintRow(row);
    updateBadge();
    if (!r.persisted) showTip('已即时生效，但本机存储不可用，刷新后会丢失', true);
    else showTip('已改「' + pathLabel(path) + '」为' + (r.overridden ? (OV.valueOf(path) ? '开启' : '关闭') : '原始值'));
    return true;
  }

  function resetRow(row) {
    var ps = rowPaths(row);
    if (!ps.length) return;
    var okAll = true, persisted = true;
    ps.forEach(function (p) {
      var r = OV.reset(p);
      if (r && r.ok === false) okAll = false;
      if (r && r.persisted === false) persisted = false;
    });
    if (!okAll) return;
    Array.prototype.forEach.call(row.querySelectorAll('.cfg-in,.cfg-tog'), function (el) {
      var p = el.getAttribute('data-path');
      if (p) setControlValue(el, p);
    });
    paintRow(row);
    updateBadge();
    showTip(persisted ? '已恢复「' + pathLabel(ps[0]) + '」为原始值' : '已即时恢复；本机存储不可用，刷新后会重新生效', !persisted);
  }

  function refreshView() {
    if (searchEl && searchEl.value.trim()) toggleView();
    else renderSection(curSec);
    updateBadge();
  }

  function copyText(txt, okMsg) {
    function fallback() {
      var ta = document.createElement('textarea');
      ta.value = txt;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed'; ta.style.left = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      document.body.removeChild(ta);
      if (ok) showTip(okMsg);
      else if (typeof window.prompt === 'function') window.prompt('复制以下覆盖配置 JSON', txt);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(txt).then(function () { showTip(okMsg); }, fallback);
    } else {
      fallback();
    }
  }

  function onExport() {
    if (!OV.count()) { showTip('当前没有改动的配置项，所见即游戏原始数值'); return; }
    copyText(OV.exportJSON(), '已复制 ' + OV.count() + ' 项改动 JSON（可回写 game-config.js）');
  }

  function onResetAll() {
    var n = OV.count();
    if (!n) { showTip('当前没有改动项需要重置'); return; }
    if (typeof window.confirm === 'function' && !window.confirm('恢复全部 ' + n + ' 项为游戏原始值？（即时生效，部分参数需刷新页面）')) return;
    var r = OV.resetAll();
    refreshView();
    showTip(r.persisted ? '已恢复全部 ' + n + ' 项为原始值' : '已即时恢复；本机存储不可用，刷新后会重新生效', !r.persisted);
  }

  // ---------- 装配与开关 ----------
  function buildDom() {
    var stage = document.getElementById('stage') || document.body;
    maskEl = document.createElement('div');
    maskEl.id = 'configMask';
    maskEl.className = 'cfg-mask';
    maskEl.setAttribute('role', 'dialog');
    maskEl.setAttribute('aria-label', '配置中心');
    maskEl.innerHTML =
      '<div class="cfg-box px-frame">' +
        '<div class="cfg-head">' +
          '<div class="cfg-title">配置中心 <span class="cfg-sub">调参台 · 仅本机生效</span>' +
            '<span class="cfg-badge" id="cfgBadge">已改 0 项</span></div>' +
          '<div class="cfg-head-btns">' +
            '<button type="button" class="px-btn cfg-btn" id="cfgExport" title="复制改动项 JSON（可回写 game-config.js）">导出</button>' +
            '<button type="button" class="px-btn cfg-btn" id="cfgReset" title="恢复全部原始值">重置</button>' +
            '<button type="button" class="px-btn cfg-close" id="cfgClose" aria-label="关闭">×</button>' +
          '</div>' +
        '</div>' +
        '<div class="cfg-tools">' +
          '<input id="cfgSearch" class="cfg-search" type="search" placeholder="搜索：税率、出兵、曹操、晋阳、围城……" autocomplete="off" spellcheck="false">' +
          '<span class="cfg-tip" id="cfgTip">' + DEFAULT_TIP + '</span>' +
        '</div>' +
        '<div class="cfg-main">' +
          '<nav class="cfg-nav" id="cfgNav" aria-label="配置分类"></nav>' +
          '<div class="cfg-pane" id="cfgPane"></div>' +
        '</div>' +
      '</div>';
    stage.appendChild(maskEl);

    navEl = maskEl.querySelector('#cfgNav');
    paneEl = maskEl.querySelector('#cfgPane');
    searchEl = maskEl.querySelector('#cfgSearch');
    tipEl = maskEl.querySelector('#cfgTip');
    badgeEl = maskEl.querySelector('#cfgBadge');

    maskEl.addEventListener('click', function (e) { if (e.target === maskEl) close(); });
    maskEl.querySelector('#cfgClose').addEventListener('click', close);
    maskEl.querySelector('#cfgExport').addEventListener('click', onExport);
    maskEl.querySelector('#cfgReset').addEventListener('click', onResetAll);
    searchEl.addEventListener('input', toggleView);

    navEl.addEventListener('click', function (e) {
      var b = e.target && e.target.closest ? e.target.closest('.cfg-tab') : null;
      if (!b) return;
      searchEl.value = '';
      renderSection(b.getAttribute('data-sec'));
    });

    paneEl.addEventListener('change', onFieldChange);
    paneEl.addEventListener('click', function (e) {
      if (onToggle(e)) return;
      var t = e.target;
      if (t && t.classList && t.classList.contains('cfg-reset')) {
        var row = t.closest ? t.closest('.cfg-row') : null;
        if (row) resetRow(row);
      }
    });
    paneEl.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && e.target && e.target.classList && e.target.classList.contains('cfg-in')) {
        e.preventDefault();
        e.target.blur();
      }
      e.stopPropagation();
    });

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && maskEl.classList.contains('open')) {
        e.stopImmediatePropagation();
        close();
      }
    }, true);
  }

  function open() {
    init();
    if (!maskEl) return;
    maskEl.classList.add('open');
    searchEl.value = '';
    renderSection(curSec);
    updateBadge();
    showTip(DEFAULT_TIP);
  }

  function close() {
    if (maskEl) maskEl.classList.remove('open');
  }

  function init() {
    if (inited) return;
    inited = true;
    buildDom();
    buildNav();
    renderSection(curSec);
    updateBadge();
    var btn = document.getElementById('configBtn');
    if (btn) btn.addEventListener('click', open);
  }

  global.ConfigEditor = {
    init: init,
    open: open,
    close: close,
    refresh: function () { if (inited) refreshView(); },
    describe: describe,
    describeNode: describeNode
  };
})(typeof window !== 'undefined' ? window : global);
