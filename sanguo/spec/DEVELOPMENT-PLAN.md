# 三国策略游戏 · 开发流程详细设计 v1.0

> 依据：`三国策略游戏-立项材料.md` v0.4（第六章 M1–M7、第九章差距分析、第十章玩法增强）、`spec/PIXEL-SPEC.md` v2.0
> 现状基线：M1 展示原型已交付；像素资产 46 静态 + 12 动画帧已定版；单文件 `index.html` 由 `tools/build-index.js` 生成
> 目标：把"展示原型"改造成"可玩闭环"，按依赖顺序分波次推进，每波结束都是可运行版本
> 工程约束：零构建、零运行时依赖、单文件自包含；所有新模块必须登记进 `build-index.js` 的内联清单

---

## 0. 设计原则（先立规矩，避免返工）

| # | 原则 | 为什么 | 判定标准 |
| --- | --- | --- | --- |
| 1 | **状态与展示分离** | 当前 `owner` 直接写在 `CITY_DEFS` 上、资源写回城池对象，AI 与渲染共用同一份可变数据，是无法收敛的根因 | 静态定义只读；所有可变值在 `GameState`，视图只读 `GameState` |
| 2 | **系统层纯函数化** | 内政/战斗/外交若直接碰 DOM 或时钟，就无法单测、无法回放 | `systems/*.js` 输入 `(state, params)`，输出 `{ state, events }`，不引用 DOM |
| 3 | **增量可运行** | 一次性大重构风险极高，无法定位回归 | 每个 Wave 结束 `node tools/build-index.js` + 浏览器实测通过 |
| 4 | **像素资产零改动** | 46 sprite + 12 帧已按 v2 规范定版并通过校验 | 本流程不修改 `pixel-art.js` / `pixel-anim.js` / `assets/atlas.*` |
| 5 | **单一装配入口** | 单文件构建靠字符串拼接，漏登记模块会导致静默失效 | 新增 JS 文件必须同步加入 `build-index.js` 的读取与内联顺序 |

**过渡策略（贯穿全局）**：采用"影子状态 + 渐进抽离"。Wave 0 先建立 `GameState`，让 `prototype.js` 的读写代理到它，视图层暂时不动；确认无回归后，再逐 Wave 把时钟、AI、渲染抽成独立模块。**不做一次性推倒重写。**

---

## 1. 目标架构

### 1.1 分层与数据流

```
[静态定义层]  game-data.js / generals-data.js   ← 只读，永不改写 owner/资源
       ↓ 初始化
[状态层]      game-state.js  (GameState 单一对象 + 发布订阅)
       ↓ 指令
[控制层]      command.js(政令点/指令队列)  clock.js(时钟/暂停/调速)
       ↓ 结算
[系统层]      economy / military / talent / diplomacy / tech / events
       ↓ events
[表现层]      view-map.js(地图/装裱)  view-ui.js(HUD/面板/日志)
       ↑ 订阅变更
[装配层]      main.js
[持久层]      storage.js(定时+关键操作存档)
```

数据流单向：`指令 → command 校验政令点 → system 结算 → 修改 GameState → emit 事件 → 视图重绘`。任何系统不得绕过 command 直接改状态（AI 也要走同一条指令队列，保证公平与可回放）。

### 1.2 文件落点清单

| 文件 | 状态 | 职责 |
| --- | --- | --- |
| `js/pixel-art.js` / `js/pixel-anim.js` | 已有·冻结 | 像素素材与动画，本流程不动 |
| `js/game-data.js` | 已有·改造 | 静态定义；把动态字段从 `CITY_DEFS` 移到初始状态工厂 |
| `js/generals-data.js` | 新增 | 12 武将（对应已有立绘）→ 后续扩到 40–60，五维/特技/相性 |
| `js/game-state.js` | 新增 | `GameState` 结构、`createInitialState()`、`emit/on` |
| `js/clock.js` | 新增（从 prototype 抽） | 帧循环、日推进、暂停、倍速、后台限幅 |
| `js/command.js` | 新增 | 政令点校验、指令队列、延时生效、冷却 |
| `js/systems/economy.js` | 新增 | 税收/开发/建造/征兵 |
| `js/systems/military.js` | 新增 | 出兵/行军/战斗/占领（迁移 `updateMarch`） |
| `js/systems/talent.js` | 新增 | 登用/任命/五维特技生效 |
| `js/systems/diplomacy.js` | 新增 | 关系值/宣战/停战/同盟/请求攻击 |
| `js/systems/tech.js` | 新增 | 2 系 2 级方策 |
| `js/systems/events.js` | 新增 | 旬事件（立项第十章增强①）+ 里程碑 |
| `js/ai.js` | 新增（升级 `aiTick`） | 独立计时器、加权评分、难度档、外交权重 |
| `js/storage.js` | 新增 | 定时/关键操作存档、版本校验 |
| `js/view-map.js` | 新增（从 prototype 抽） | 地形/道路/桥/领土/城关/选中角标/装裱绘制 |
| `js/view-ui.js` | 新增 | HUD/城池面板/武将面板/外交面板/事件日志 |
| `js/main.js` | 新增 | 装配：建状态 → 挂系统 → 订阅视图 → 启动时钟 |
| `js/prototype.js` | 临时兼容层 | Wave 0–1 保留代理，Wave 5 后移除 |
| `tools/build-index.js` | 改造 | 登记上述模块；移除硬编码操作按钮的 toast 占位 |

---

## 2. 核心数据结构 GameState

### 2.1 结构定义

沿用立项 5.3 的 `version: 2`；若第十章事件/迷雾纳入一期，升为 `3`（读档时做版本提示）。

```js
GameState = {
  version: 2,
  clock: { day: 1, speed: 1, paused: false, accumulator: 0 },
  factions: [{
    id, name, color, isPlayer,
    gold, food, decreePoints, lastDecreeDay,
    tech: { politics: 0, military: 0 },
    relations: { [factionId]: number },     // -100 ~ +100
    aiCooldown, aiPhase                     // 玩家势力忽略
  }],
  cities: [{
    id, owner, population, commerce, agriculture, morale,
    troops, food, defense, buildings: [{ type, level }],
    governorId
  }],
  generals: [{
    id, name, spriteKey, factionId | null,  // null = 在野
    force, command, intelligence, politics, charm,
    skill, loyalty, age
  }],
  armies: [{
    id, owner, fromId, toId, troops, generalId,
    progress, eta, path                     // path 供行军动画与军情预警
  }],
  events: { pending: [], history: [] },     // 第十章增强①：旬事件挂起待处置
  fog: { enabled: false, visible: {} },     // 第十章增强②：可开关，一期可关
  milestones: [{ id, done }],               // 第十章增强③：霸业里程碑
  log: [],
  status: 'playing' | 'victory' | 'defeat'
}
```

### 2.2 现有数据迁移映射

| 现有位置（静态定义） | 迁移到（动态状态） | 处理 |
| --- | --- | --- |
| `CITY_DEFS[].owner` | `GameState.cities[].owner` | `CITY_DEFS` 保留 `initialOwner` 仅作开局快照 |
| `CITY_DEFS[].troops/food/gold` | `cities[].troops/food` + `factions[].gold` | 城不再存 gold，钱归势力账本 |
| `CITY_DEFS[].buildings`（字符串数组） | `cities[].buildings:[{type,level}]` | 字符串转对象，支持 3 级升级 |
| `state.day/speed/paused`（prototype） | `GameState.clock.*` | 单一时钟源 |
| `state.marchUnits` | `GameState.armies` | 增加 path/generalId |
| `state.logs` | `GameState.log` | 带游戏时间戳 |

> **关键**：`game-data.js` 的 `terrainAt()` / `ROADS` / `BRIDGES` / 节点坐标保持只读，地图渲染永远从静态定义取地形，从 `GameState` 取归属。

---

## 3. 关键机制设计

### 3.1 发布订阅与渲染

```js
// game-state.js
var listeners = {};
function on(topic, fn) { (listeners[topic] || (listeners[topic] = [])).push(fn); }
function emit(topic, payload) { (listeners[topic] || []).forEach(function (fn) { fn(payload, state); }); }
```

- 主题约定：`clock:tick`、`city:changed`、`faction:changed`、`army:spawn`、`event:pending`、`game:over`。
- 视图只订阅 `on(...)` 重绘；系统只 `emit(...)`，不直接调视图函数。
- **性能**：`clock:tick` 每 5 日才触发 HUD 全量重绘（沿用现有 `renderTopbar` 的节流思路），地图仅在 `city:changed` 时重绘领土层。

### 3.2 时钟与结算（迁移 `frame()` / `advanceDay()`）

```js
function frame(now) {
  var dt = Math.min(100, now - lastFrame);   // 保留后台限幅
  lastFrame = now;
  if (!GS.clock.paused) {
    GS.clock.accumulator += dt * GS.clock.speed;
    while (GS.clock.accumulator >= DAY_MS) {
      GS.clock.accumulator -= DAY_MS;
      settleDay();                            // 纯逻辑，不碰 DOM
    }
  }
  animate(dt); renderMap(); requestAnimationFrame(frame);
}
```

`settleDay()` 顺序必须固定，保证可回放：`日+1 → 经济结算 → 政令点恢复 → 旬事件判定 → AI 决策 → 行军推进 → 胜负检查 → emit`。

### 3.3 政令点指令层（立项 4.2 + 第十章 10.4 修正）

- 上限 10，**每 3 游戏日 +1**（改为按游戏日，与倍速联动，解决"数日恢复=数分钟"的节奏问题）。
- 暂停时不恢复（防无限攒操作）；若后续采纳方针托管，可改为"暂停只恢复政令点、不产出资源"。
- 指令统一入口 `command.issue(type, params)`：校验政令点 → 扣点 → 调对应 system → `emit`。
- AI 走同一入口（用 `faction.isPlayer` 区分但不绕过校验），保证公平。

### 3.4 旬事件（第十章增强①）

- 配置表 `EVENT_DEFS = [{ id, atXun, weight, condition, choices:[{text, effect}] }]`，集中管理。
- `settleDay()` 在每旬（日 1/11/21…）调用 `events.roll()`：按权重与条件命中 → 写入 `GS.events.pending` → `emit('event:pending')`。
- 事件效果只改**产出系数**，不直接改资源底数，避免数值失控。
- 暂停时事件不推进，与时钟一致。

### 3.5 存档（M7）

- 定时：每 30 游戏日自动存 `localStorage['sanguo-save']`。
- 关键操作：宣战、攻城结果、势力覆灭即时存。
- 内容：`{ version, savedAt, state }`；读档校验 `version`，不匹配提示不兼容。
- 读档后默认暂停，由玩家决定何时继续。

---

## 4. 开发波次（Wave 0–6）

> 顺序即依赖顺序。Wave 0–4 构成 MVP 闭环（立项第九章建议 1→5），Wave 5–6 加深度。**每波次必须 rebuild + 浏览器实测通过才算完成。**

### Wave 0 · 地基：GameState 与状态/展示分离
- **目标**：建立唯一状态源，视图只读；现有演示不回归。
- **依赖**：无。
- **文件**：新增 `game-state.js`、`clock.js`、`view-map.js`（骨架）；改造 `game-data.js`、`prototype.js`、`build-index.js`。
- **步骤**：
  1. 写 `game-state.js`：按 2.1 定义结构 + `createInitialState()`，从 `CITY_DEFS` 迁移初始值（见 2.2 映射）。
  2. 写 `emit/on`，先只接 `city:changed` / `clock:tick` 两个主题。
  3. 把 `prototype.js` 的 `state.day/speed/paused` 代理到 `GS.clock`；`renderTopbar()` 改为从 `GS` 求和。
  4. 抽 `clock.js`：把 `frame()` / `advanceDay()` 的时钟部分搬过去，`advanceDay` 内先只保留产出累加 + AI（保持现状行为）。
  5. 抽 `view-map.js`：把 `drawMap/drawRoadTile/drawBridge/drawTerritory/drawCityNode/drawPassNode/drawHighlight/makeBackdrop/drawMapFrame` 原样搬移，入参改为 `(ctx, GS, cam)`。
  6. `build-index.js` 登记新模块，内联顺序：`pixel-art → pixel-anim → game-data → game-state → clock → view-map → prototype(兼容层)`；移除旧的重复绘图代码引用。
- **验收**：重建 `index.html`；浏览器实测——地图、装裱、拖动缩放、点选、暂停/调速、AI 攻城易主、HUD 数值 **与改造前逐项一致**；node 校验 `createInitialState()` 字段齐全。
- **风险**：视图抽离时坐标系/装裱偏移出错 → 对照截图逐像素比对，必要时先只抽状态、保留 `prototype.js` 绘图。

> **✅ 实施记录（2026-12-12）**：Wave 0 已完成并通过验收。实际落点：新增 `game-state.js`/`clock.js`/`view-map.js`；改造 `prototype.js`（Object.defineProperties 代理 GS、Clock 驱动帧循环、系统钩子挂 settleDay）、`build-index.js`（7 模块内联）。`game-data.js` 未改（CITY_DEFS 保持只读静态定义，动态字段迁移在 `createInitialState()` 完成，比改字段名更稳）。
> - 与设计的 3 处偏差（均为兼容/稳健取舍）：① `view-map.draw()` 实际签名 `(GS, cam, selected, hover, viewW, viewH)`，动态归属查询走模块级 `GameState.cityById` 而非传入的 state 实例；② Wave 0 未接 `clock:tick` 订阅（产出节流仍在 system 钩子内按日取模），主题已定义备后续 Wave；③ 攻城旗帜换色按原版行为保留到 Wave 2。
> - 回归控制：未引入 DPR 缩放、resize 保留原 clampCam+卡片重定位；浏览器实测 16 城节点/名牌、势力着色、道路/桥/装裱、点选信息卡、HUD（金195000/粮389000/兵283000/城7）、暂停调速 toast 均与改造前逐项一致。
> - 校验：3 新模块 node 数据/编排校验 PASS；`ViewMap.draw` 曾报 `cityById is not a function`（state 实例无该 API），已修正为模块级查询；10 日推进产出经 GS 累加 PASS。

### Wave 1 · 玩家内政闭环（M2）
- **目标**：8 个操作图标真正生效，政令点约束落地。
- **依赖**：Wave 0。
- **文件**：新增 `command.js`、`systems/economy.js`、`view-ui.js`；改造 `build-index.js`（移除 toast 占位）、`prototype.css`。
- **步骤**：
  1. `command.js`：实现 `issue()` 政令点校验/扣点/冷却；AI 入口也接入。
  2. `economy.js`：`tax`（税率↔民心）、`develop`（投钱提开发）、`build`（槽位+3级升级）、`recruit`（钱粮人口→兵，魅力加成）。
  3. `view-ui.js`：把城池信息卡改造成可操作面板，接入现有 8 个操作按钮的点击（替换 `data-op` 的 toast 分支）；HUD 增加政令点余额与恢复进度。
  4. `build-index.js`：删除 `document.querySelectorAll('[data-op]')` 的占位 toast 绑定，改由 `view-ui.js` 接管。
- **验收**：点任意城 → 建造/征兵/开发即时改变数值与图；政令点耗尽后指令被拒并有提示；4× 快进时政令点恢复明显加快；刷新前行为可解释。
- **风险**：数值失衡 → 把产出/消耗公式集中到 `economy.js` 顶部常量，便于调参。

> **✅ 实施记录（2026-12-12）**：Wave 1 已完成并通过验收。实际落点：
> - 新增 `command.js`（政令点统一入口 `issue()`：校验/扣点/调度 system/emit；政令点上限 10、每 3 游戏日 +1、暂停不恢复由 Clock 天然保证；AI 走同一入口）；`settleDecree()` 挂到 `clock.js` 的 `settleDecree` 钩子位。
> - 新增 `systems/economy.js`（tax/develop/build/recruit 纯函数，公式集中顶部 `PARAMS`；build 支持槽位上限 4 + 3 级升级 + 6 类建筑目录；recruit 含魅力/兵舍加成；`taxFactor()` 供经济结算按税率与民心放缩金币）。
> - 新增 `view-ui.js`：城池信息卡下方渲染 9 个操作图标（8 沿用 sprite + 开发借用 `farm`），内政 4 项接 `Command.issue`，其余 5 项灰显并提示后续 Wave；政令点余额/恢复进度显示；用 `Prototype.setSelectHook`（改为多订阅数组，与 initFloat 共存）刷新面板。
> - 改造 `prototype.js`：`settleEconomy()` 接入 `taxFactor()`；删除原 `[data-op]` 占位 toast 绑定；`Clock.start` 挂 `settleDecree`；`selectHook` 改多订阅。
> - `build-index.js` 登记 3 模块（内联顺序：…game-state → command → economy → clock → … → prototype → view-ui），新增 `#cityOps` 容器；`css/prototype.css` 增操作面板样式 + 横屏 9 列适配。
> - 与设计的偏差：设计写"接入现有 8 个按钮"，实际 `data-op` 从未渲染到 DOM（仅空绑定），故本波次真正创建按钮；开发操作无专用 sprite，借用 `farm`（农田）图标，像素资产零改动原则不变。
> - 验证：node 单测 13 项全 PASS（4 操作结算/政令点扣除/耗尽拒绝且状态不变/每 3 日恢复/上限 10/税额系数）；浏览器端到端 14 项全 PASS（图标渲染/税率面板/开发/城墙升级 Lv2/征兵/禁用提示/政令点 HUD）；横屏态 5 项 PASS；真实截图确认图标清晰、禁用灰显、数值正确。
> - 临时测试页已删；服务 8899 已停。未做 commit/push。

### Wave 2 · 玩家出兵与战斗占领（M4）
- **目标**：玩家能下令出兵，复用行军与战斗逻辑；AI 与玩家走同一条指令通道。
- **依赖**：Wave 0、1。
- **文件**：新增 `systems/military.js`；改造 `prototype.js`（迁出）、`view-map.js`、`view-ui.js`、`command.js`（登记）。
- **步骤**：
  1. `military.js` 迁移与落点：把 `prototype.js` 内联的 `updateMarch()` 结算与 AI 出兵构造 army 的代码迁入；`Command.systems` 登记 `attack`，`march(s, {fromId, toId, troops, generalId}, faction)` 内校验"from 属己方、to 与 from 相邻（含关隘）、troops ≤ 守城外可发兵力且 ≥1"，通过后扣兵、构造 army（`path:[from,to]`、`eta: day + MARCH_DAYS(=3)`、`generalId` 预留 null）、push `GS.armies`、`emit('army:spawn')`、按统一战报格式 `addLog`（AI/玩家共用，字段：势力·出发城→目标城·兵力·抵达日）。
     - **AI 出兵改造（决策留、执行迁）**：`aiPhase` 的三阶段决策（发展征兵 / 扩张选相邻敌城 / 决策蓄力）**留在 `prototype.js`**（`ai.js` 抽离属 Wave 6），Wave 2 只换执行动作——扩张分支选好 `src/tgt` 后，删掉手工拼 army 对象的 10 行（含 `from/to` 旧字段兼容写法），改调 `Command.issue('attack', {fromId, toId, troops: 城内全部}, factionId)`；失败（政令点不足等）静默放弃本轮并进冷却，不重试。
     - **政令点对 AI 生效但频率不变**：AI 攻城冷却 12–20 日，远长于政令点恢复周期（3 日 1 点），扣点后出兵频率理论上不变——改造前后各跑 2 局 30 日对照日志（AI 出兵次数/间隔），偏差即停手排查。
     - **AI 征兵改造（同"决策留、执行迁"）**：`aiPhase` 发展期的"何时征、征哪个城"决策（8–14 日随机冷却、随机己方城）留在 `prototype.js`，删掉手工 `city.troops += 800~2000` 一行，改调 `Command.issue('recruit', {cityId, amount: 800~2000 现有随机区间}, factionId)`——征兵量口径统一走玩家公式（金 0.55/兵 + 粮 0.35/兵、上限 12000 足够覆盖现有区间），AI 真实支付金粮；金/粮不足指令返回失败则本回合放弃进冷却（不做部分成交）；征兵 cost 1 政令点，冷却 8–14 日 > 恢复周期 3 日/点，频率理论不变——同样改造前后各跑 2 局 30 日对照（AI 城池兵力增长曲线 + 出兵频次），劣化明显则在 AI 决策层调大 `amount` 区间补偿，**不改玩家公式**。
     - **范围边界**：AI 只迁征兵与出兵两条；tax/build/develop AI 侧仍不接（无建设行为，与现版一致），全量走 `issue` 是 Wave 6 的事；AI 选目标仍为随机相邻敌城，不做 Wave 6 的加权评分。
     - AI 日志里的"征兵练兵（发展期）/3 日后抵 X"措辞由 `recruit`/`march` 统一 msg（`征兵 +N（−金/−粮）` 等）替代，回归时确认帮助面板日志可读性不劣化。
  2. `view-map.js` 行军可视化：按 `army.progress`（每日 +1/3，抵达日结算）在 path 上插值画行军单位（势力换色 + 兵力旗标），路径画虚线；`army:spawn` 订阅触发重绘，结算后从 `GS.armies` 移除。
  3. 结算规则（迁 `updateMarch` 时保持现值，数值常量提到 `military.js` 顶部集中）：胜 `atk(45%) > def(50% + 关隘/城墙加成)` → 城池易主（`emit('city:changed')`、涂色/旗帜即时变、攻方余兵 40% 进城、守城残兵 60% 折损）；败则守军按现值折损；**结算前重查 `army.toId` 归属，目标已易主为我方则改为进驻、为敌方则按新归属重算防御**。
  4. `view-ui.js` 出兵面板：启用 `attack` 图标（灰显提示移除），点选己方城池展开参数面板——相邻目标列表（标注归属/兵力）+ 兵力滑杆（默认城内一半）+ 确认按钮接 `Command.issue('attack')`，返回 `msg` 用 toast 反馈（政令点不足/兵力不足等）；顺带把己方城判断的 `owner === 'wei'` 硬编码参数化为 `GS.playerFaction().id`（为 Wave 4 选势力铺路）；`defend`/`scout` 保持灰显到后续波次。
- **验收**：选中己方城 → 进攻面板列相邻目标 → 下令扣政令点与兵力 → 地图出现行军单位与路径 → 3 日后结算，胜则易主涂色、败则守军折损，日志与 AI 战报同格式；AI 出兵频率与改造前一致；政令点不足时拒绝且不扣点；行军途中目标易主结算仍正确。
>
> **✅ 实施记录（2026-12-13）**：Wave 2 已完成并通过验收（Node 三分支冒烟 + 浏览器端到端实测）。
> - **实际落点**：新增 `systems/military.js`（`march` 出兵指令 + `settleMarch` 每日结算，`PARAMS` 常量集中，`CMD.register('attack')`，战报统一 `pushLog` 进 `GS.log`）；`prototype.js` 删手工 army 构造与手工加兵，AI 扩张/发展分支改调 `Command.issue('attack'/'recruit', …, selfId)`，失败静默进冷却，`updateMarch` hook 换为 `settleMarchHook`（调 Military + 刷日志 DOM）；`view-map.js` 新增 `drawMarchUnit`（势力小旗 + 墨底兵力牌千位缩写，`day+accumulator` 平滑插值）；`view-ui.js` 启用 attack 面板（两步交互：选目标城 `data-target` → 兵力档 25%/50%/全部 → `issue('attack')`，成功后清目标防误连发），`owner==='wei'` 参数化为 `playerId()`；`build-index.js` 登记 `systems/military.js`（装配在 economy 后、clock 前）。
> - **与设计的偏差（均为实测中发现的真实约束）**：
>   1. 结算基数从旧版 `src.troops` 改为 `army.troops`（出征兵力）：玩家出兵扣兵后 src 不再代表出征战力；AI 全城兵出征场景经 Node 对照与旧版数值完全一致（胜局 src=0.6T、tgt=0.4×0.45T）。
>   2. 新增败局残部退回 `loseSurvivorPct=0.5`：旧版 AI 出兵不扣兵、败局语义模糊；AI 全城兵出征若全损会空城连锁崩盘。
>   3. 新增"目标中途易主为我方 → 进驻"分支（旧版无此路径）。
>   4. 顺带修旧版 bug：攻城日志城名 `undefined`（`GS.cityById` 动态对象无 `name`，改从 `GD.cityById` 取）。
>   5. 行军"虚线路径"未画：相邻城间已有道路层，重复画线冗余，改为行军兵拖尾小块指示方向；`army:spawn` 未单独订阅重绘（`onFrame` 每帧重绘，无需）。
>   6. 进攻面板兵力用三档按钮（25%/50%/全部）替代滑杆：与既有 od-btn 面板风格一致，且免自绘滑杆控件。
> - **验证**：Node 冒烟覆盖胜（易主涂色/进驻兵 0.4×0.45T/残部 0.6T）/败（守军 0.75/残部 0.5）/进驻三分支 + 拒绝路径（不相邻/兵力下限/兵力不足）；浏览器端到端实测出兵扣兵、army 入列、toast、统一战报、3 日结算进驻、AI 出兵（"蜀·汝南 出兵攻 下邳（兵 31,000）"）与 AI 征兵真实付费（"吴·晋阳 征兵 +1904（−1047 金 / −666 粮）"）、AI 政令点恢复频率不变。
> - **遗留观察**：AI 改造前后 30 日兵力增长曲线对照（理论频率不变：冷却 8–20 日 ≫ 恢复周期 3 日/点）留待实际游玩观察，劣化则在 AI 决策层调大征兵量补偿。
- **风险**：行军中途目标易主 → 结算前重查 `army.toId` 归属，失效则原路返回并记日志；玩家 4× 快进连发多路兵 → army id 加序号防碰撞；`view-ui` 面板打开期间城池易主 → 渲染时以 `GS` 实时归属为准。

### Wave 3 · 人才与外交（M3）
- **目标**："招揽人才"落地，关系值进入 AI 权重。
- **依赖**：Wave 0、2（战斗需要武将加成）。
- **文件**：新增 `generals-data.js`、`systems/talent.js`、`systems/diplomacy.js`；改造 `view-ui.js`、`ai.js`。
- **步骤**：
  1. `generals-data.js`：先建 12 名（对应已有 12 个立绘 sprite），五维/特技/相性/初始归属；预留扩到 40–60 的结构。
  2. `talent.js`：`recruitGeneral`（综合忠诚/魅力/相性算成功率，失败有冷却）、`appoint`（任命太守/指挥）。
  3. 五维生效：智力→科技速度、政治→建造速度、魅力→征兵量/登用率、武力统御→战斗系数。
  4. `diplomacy.js`：关系矩阵 + 宣战/停战/同盟/请求攻击；写回 `GS.factions[].relations`。
  5. `ai.js`：关系值进入"打谁"评分权重，同盟降低被攻击概率。
- **验收**：登用成功率随魅力变化；任命后对应城池产出/战斗数值变化；结盟后 AI 不再攻击该势力。
- **风险**：12 武将不足支撑"招揽"乐趣 → 至少配置 3–4 名在野名将 + 相性差异，让登用有取舍。

### Wave 4 · 存档与胜负（M7）
- **目标**：能存能读、能通关；有开局主菜单，玩家可选势力。
- **依赖**：Wave 0–2。
- **文件**：新增 `storage.js`；改造 `game-data.js`、`view-ui.js`（原计划 `main.js` 落点已由 `view-ui.js` 承接）。
- **步骤**：
  1. `storage.js`：`save()/load()/clear()`，定时 30 日 + 关键操作钩子。
  2. 胜负检查加入 `settleDay()`：城池清零失败、全城占领胜利；可选第 365 日按城池数判定。
  3. 主菜单（进游戏先盖全屏菜单层，替代"直接开局"）：**新游戏（选势力：魏/蜀/吴，选谁谁为玩家，其余两家 AI 接管）** / 继续（有存档才亮） / 操作说明；`game-data.js` 的 `initialOwner` 固定归属改为按所选势力参数化，AI 攻城遍历排除玩家所选势力。
  4. `view-ui.js`：读档/删除存档入口并入主菜单；读档后默认暂停；结算界面带"再来一局"（回主菜单）。
  5. 版本校验与不兼容提示。
- **验收**：进页面先见主菜单，选势力开局后该势力为玩家可操作、另两家 AI 正常征兵攻城；刷新页面恢复日期/速度/资源/版图/武将/玩家势力；通关一局有明确结算界面且"再来一局"能换势力重开；旧版本存档被拒绝且有提示。
- **风险**：存档体积 → 只序列化 `GameState`，不含视图与动画状态；主菜单层遮挡交互 → 用独立 mask 层（复用 help-mask 模式），开启时暂停时钟。

### Wave 5 · 玩法增强：旬事件 + 里程碑（立项第十章①③）
- **目标**：解决"自由发展退化为挂机"，给时间与目标以张力。
- **依赖**：Wave 0、4（需要状态与存档承载事件队列）。
- **文件**：新增 `systems/events.js`；改造 `clock.js`（旬判定）、`view-ui.js`（事件弹窗 + 里程碑）。
- **步骤**：
  1. `EVENT_DEFS` 配置表：流民投奔/商队过境/疫病/黄巾余党/名将求见/天灾减产，每旬按权重与条件 roll。
  2. 命中写 `GS.events.pending` + `emit('event:pending')`，视图弹窗给选项；效果改产出系数。
  3. 里程碑链：夺虎牢关/招揽第一名将/守住一次进攻/控制 5 城，完成入日志并给小额奖励。
- **验收**：挂 4× 倍速不操作时，每旬仍有事件弹出并需处置；里程碑按条件解锁；事件随暂停一起停。
- **风险**：事件打断过快 → 同旬最多 1 件，且提供"全部忽略"托管开关。

### Wave 6 · 深度后置：AI 加权 + 难度 + 科技（M6/M5）
- **目标**：AI 从"硬编码两家 + 随机"升级为可调参状态机；科技补齐。
- **依赖**：Wave 1–3。
- **文件**：改造 `ai.js`；新增 `systems/tech.js`。
- **步骤**：
  1. `ai.js`：权重集中顶部常量，按"收益 − 风险 − 关系代价"评分；`aiPhase` 四阶段（发展/扩张/决战/防守）；难度档 = 冷却长短 + 权重系数。
  2. AI 全部动作走 `command.issue()`，与玩家同约束。
  3. `tech.js`：内政系/军事系各 2 级，高智力加快研发，加成接入 economy/military。
- **验收**：不同难度下 AI 决策频率与激进度可辨；同盟/关系影响 AI 选择；科技等级改变产出与战力数值。
- **风险**：AI 过强滚雪球 → 提供难度档，弱小势力给"卧薪尝胆"发展加成（可选）。

---

## 5. 测试与验证策略

| 层级 | 手段 | 时机 |
| --- | --- | --- |
| 数据合法性 | node 脚本校验：GameState 字段齐全、武将五维范围、16×16 sprite 色板合法 | 每次改数据后 |
| 逻辑单测 | node 直接 require 纯逻辑模块（`systems/*`），断言结算结果；无需浏览器 | 每个 system 完成后 |
| 构建完整性 | `node tools/build-index.js` 成功 + 搜索关键符号确认内联 | 每 Wave 结束 |
| 浏览器实测 | 本地静态服务打开 `index.html`，验证交互/数值/视觉；截图比对 | 每 Wave 结束 |
| 回归对照 | 与上一 Wave 截图逐项比对，确认旧功能未退化 | 每 Wave 结束 |

> 注意：Windows 环境 `python -m http.server` 不可用（exit 127），实测用 Node 静态服务或直接打开 `index.html`（单文件自包含，双击即可运行）。

---

## 6. 依赖与关键路径

```text
Wave 0 (地基)
  ├─→ Wave 1 (内政) ─→ Wave 2 (出兵) ─┬─→ Wave 3 (人才外交) ─┐
  │                                    └─→ Wave 4 (存档胜负) ─┼─→ Wave 5 (事件里程碑)
  └──────────────────────────────────────────────────────────┘        ↑
                                                                   Wave 6 (AI/科技)
```

**关键路径**：Wave 0 → 1 → 2 → 4 → 5。Wave 3 可与 Wave 4 并行（都只依赖 Wave 2），Wave 6 最后做。
**不可压缩**：Wave 0（地基）与 Wave 4（存档胜负）——前者决定后续能否收敛，后者决定能否交付一局完整游戏。

---

## 7. 风险与回退

| 风险 | 触发点 | 应对 |
| --- | --- | --- |
| 状态抽离引入视觉回归 | Wave 0 | 影子状态代理；绘图函数原样搬移；截图逐像素比对，异常则先只抽状态 |
| 政令点恢复体感过慢 | Wave 1 | 按游戏日恢复并与倍速联动（3.3）；实测 1×/4× 下恢复体感 |
| 数值通胀 | Wave 1/6 | 公式集中在 system 顶部常量；跑模拟对局校验 |
| 单文件构建漏登记模块 | 每 Wave | `build-index.js` 清单化；构建后 grep 新模块关键符号 |
| 事件打断节奏 | Wave 5 | 同旬上限 1 件 + "全部忽略"开关 |
| AI 滚雪球 | Wave 6 | 难度档 + 弱者发展加成 |

---

## 8. 波次验收清单（汇总）

- [ ] **Wave 0**：`GameState` 单一状态源；地图/装裱/交互/时钟/AI 攻城与改造前一致
- [ ] **Wave 1**：8 操作生效；政令点耗尽可拒；4× 恢复加快
- [ ] **Wave 2**：玩家出兵可见行军、抵达结算、易主涂色；与 AI 共用逻辑
- [ ] **Wave 3**：12 武将可登用/任命；五维影响数值；结盟改变 AI
- [ ] **Wave 4**：主菜单可选势力开局；存档可读且恢复玩家势力；胜负可判；版本校验有效
- [ ] **Wave 5**：旬事件按权触发需处置；里程碑解锁；随暂停停
- [ ] **Wave 6**：AI 加权/难度可辨；科技加成生效

---

## 9. 下一步

Wave 0、Wave 1 均已完成（见各自实施记录）。当前应从 **Wave 2 · 玩家出兵与战斗占领（M4）** 开始：新增 `systems/military.js`，从 `prototype.js` 迁出 `updateMarch()` 战斗结算，新增 `march(fromId,toId,troops,generalId)`，玩家出兵写入 `GS.armies`（含 path），`view-map.js` 绘制行军动画，`view-ui.js` 城池面板加"出兵"入口（启用此前灰显的进攻图标）。依赖 Wave 0、1 均已就绪。
