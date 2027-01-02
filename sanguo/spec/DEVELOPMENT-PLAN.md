# 三国策略游戏 · 开发流程详细设计 v1.0

> 依据：`三国策略游戏-立项材料.md` v0.6（第六章 M1–M7、第十章玩法增强；该材料第九章为 2026-12-11 快照，进度以本文件 §8 为准）、`spec/PIXEL-SPEC.md` v2.0
> 现状基线（2026-12-26）：Wave 0–2 + Wave 3（人才与外交）+ Wave 4 + Wave 5 / 5.1 / 5.2 与补丁 + **§3.15 走廊可达性修正** + **§3.16 侦察指令**已交付，另含配置中心在线编辑界面与字段中文对照表；像素资产 46 静态 + 12 动画帧已定版（本波零改动）；单文件 `index.html` 由 `tools/build-index.js` 生成（21 个 JS 内联）
> 目标：把"展示原型"改造成"可玩闭环"，按依赖顺序分波次推进，每波结束都是可运行版本（**该目标已全部达成**：Wave 6 三刀——刀1 AI 加权状态机、刀2 难度档、刀3 科技——已于 2026-12-27 收官）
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
| 6 | **基础数据配置化** | 数值散落在各模块导致调参要翻代码、易漏改、难对照 | 所有基础数据与可调参数集中在 `game-config.js`（须最先加载）；各模块只读配置、对外 API 保持不变；像素 sprite/色板仍在 `pixel-art.js`（原则 4 冻结） |

**过渡策略（贯穿全局）**：采用"影子状态 + 渐进抽离"。Wave 0 先建立 `GameState`，让 `prototype.js` 的读写代理到它，视图层暂时不动；确认无回归后，再逐 Wave 把时钟、AI、渲染抽成独立模块。**不做一次性推倒重写。**

---

## 1. 目标架构

### 1.1 分层与数据流

```
[配置层]      game-config.js  ← 唯一基础数据源（城池/关隘/地形/势力/武将/里程碑/各系统参数）
       ↓ 读取（只读）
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
| `js/game-config.js` | 新增·唯一数据源 | 所有基础数据与可调参数集中处：世界尺寸/18 城/4 关隘/地形控制点/势力/开局常量/里程碑/12 武将/经济/军事/政令点/时钟/AI/每日产出/操作定义；须最先加载 |
| `js/config-overlay.js` | 新增·覆盖层 | 紧随配置中心加载：启动合并 `localStorage['sanguo-config-overrides-v1']` 到 `GameConfig`，保留原始快照与 set/reset/resetAll/exportJSON；只改叶子、拒绝派生字段、原位恢复保引用；无 DOM |
| `js/config-editor.js` | 新增·在线调参 | 右上 ⚙ 打开三国像素风调参台：左侧中文分类导航（7 类 23 分区）＋右侧中文标题/说明卡片表单（1676 项叶子均有中文名与说明，不暴露英文 key），实体以中文名牌折叠；搜索、单项恢复、全部重置、复制覆盖 JSON；分区标注生效时机 |
| `js/pixel-art.js` / `js/pixel-anim.js` | 已有·冻结 | 像素素材与动画，本流程不动 |
| `js/game-data.js` | 已有·改造 | 静态定义；把动态字段从 `CITY_DEFS` 移到初始状态工厂 |
| `js/generals-data.js` | 新增 | 40+ 武将静态图鉴（五维/特技/相性/初始归属/spriteKey）；12 位用已有专属立绘，其余复用通用 `general` sprite 按势力换色，像素资产零改动 |
| `js/game-state.js` | 新增 | `GameState` 结构、`createInitialState()`、`emit/on` |
| `js/clock.js` | 新增（从 prototype 抽） | 帧循环、日推进、暂停、倍速、后台限幅 |
| `js/command.js` | 新增 | 政令点校验、指令队列、延时生效、冷却 |
| `js/systems/economy.js` | 新增 | 税收/开发/建造/征兵 |
| `js/systems/military.js` | 新增 | 出兵/行军/战斗/占领（迁移 `updateMarch`）+ Wave 5 防守指令与防御姿态结算 |
| `js/systems/victory.js` | 新增·Wave 4 | 胜负判定纯函数（一统/覆灭/限期按城数），不含 DOM 与日志 |
| `js/systems/talent.js` | 新增 | 登用/任命/五维特技生效 |
| `js/systems/diplomacy.js` | 新增 | 关系值/宣战/停战/同盟/请求攻击 |
| `js/systems/tech.js` | 新增 | 2 系 2 级方策 |
| `js/systems/events.js` | 新增·Wave 5 已交付 | 旬事件（立项第十章增强①）：判定/挂起队列/托管了结/产出系数读取 |
| `js/systems/milestones.js` | 新增·Wave 5 已交付 | 霸业里程碑（增强③）：`notify` 事件驱动 + `evaluate` 每日扫描 + 奖励与进度（自 `events.js` 单独拆出，见 Wave 5 实施记录） |
| `js/ai.js` | 新增（升级 `aiTick`） | 独立计时器、加权评分、难度档、外交权重 |
| `js/storage.js` | 新增·Wave 4 已交付 | 对外 `GameSave`（不覆盖原生 `window.Storage`）：定时/关键操作存档、版本校验、存档摘要 |
| `js/view-map.js` | 新增（从 prototype 抽） | 地形/道路/桥/领土/城关/选中角标/装裱绘制 |
| `js/view-ui.js` | 新增 | HUD/城池面板/操作面板/主菜单（选势力·继续·删除存档）/终局结算/武将面板/外交面板/事件日志 |
| `js/main.js` | 新增·独立装配入口 | 装配：建状态 → 挂系统 → 订阅视图 → 启动时钟；承担 `Clock` 钩子注入、HUD/信息卡/日志/toast、`settleEconomy` 与 `renderCard`、存档与胜负播报（Wave 6 由 `prototype.js` 整体迁入） |
| `js/prototype.js` | Wave 0 兼容门面 | Wave 0–1 保留代理；Wave 5 仍未移除（见 2026-12-15 修正）；**（2026-12-28 收敛）**仅保留 `window.Prototype` 历史门面与 `state` 兼容对象，全部转调 `Main`，不再持有装配职责 |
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
    governorId,
    defend: { until: 0, bonus: 0, sentries: 0 }   // Wave 5 防守指令：until=姿态到期游戏日(0=未设防)，bonus=守军战力加成，sentries=已投入修筑的兵力（守军 = troops + sentries）
    mods: [{ kind, factor, until, label }]        // Wave 5 旬事件：kind='food'|'gold' 的产出系数修正，同类叠乘，day > until 即被清理
    siege: null | { since, wallLeft, guard0, riot }  // Wave 5.2 围城相持：since=起算日、wallLeft=城墙剩余比、guard0=相持起始守军、riot=城内生变日（未生变为空）；攻方兵力/归属一律从 armies 派生，不在此冗余
  }],
  generals: [{                              // 由 generals-data.js 静态模板实例化
    id, name, spriteKey, role, factionId | null,  // null = 在野；role=霸主/谋臣/猛将/名将/都督/群雄
    force, command, intelligence, politics, charm, // 五维（静态，读模板）
    skill, compat, loyalty, age,                   // 特技/相性(势力id)/忠诚/年龄
    cityId | null, post | null              // 任命：所在城 + 职位(governor/advisor/commander)
  }],
  armies: [{
    id, owner, fromId, toId, troops, generalId,
    progress, eta, path,                    // path 供行军动画与军情预警
    phase: 'march' | 'siege' | null         // Wave 5.2：march 在途 / siege 城下相持（抵达不克后置为 siege，破城或退兵时出列）/ null 回撤中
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

`settleDay()` 顺序必须固定，保证可回放。**（Wave 5 起实测为 10 步，Wave 5.2 扩为 11 步）**：`日+1 → 经济结算（含旬事件产出系数）→ 防御姿态到期清零 → 政令点恢复 → 旬事件判定 → AI 决策 → 行军推进 → 围城相持每日结算 → 胜负检查 → 霸业里程碑扫描 → emit('clock:tick')`。整条链只在未暂停时执行，因此经济、事件、防御到期、围城消耗、里程碑一律随暂停冻结；`clock:tick` 是视图唯一的每日重绘信号（HUD、信息卡、事件浮层订阅它）。**围城结算排在行军之后**是硬约束：当日抵达的援军必须先并入驻军，再算围城战力比，否则「驰援解围」会慢一天。

### 3.3 政令点指令层（立项 4.2 + 第十章 10.4 修正）

- 上限 10，**每 3 游戏日 +1**（改为按游戏日，与倍速联动，解决"数日恢复=数分钟"的节奏问题）。
- 暂停时不恢复（防无限攒操作）；若后续采纳方针托管，可改为"暂停只恢复政令点、不产出资源"。
- 指令统一入口 `command.issue(type, params)`：校验政令点 → 扣点 → 调对应 system → `emit`。
- AI 走同一入口（用 `faction.isPlayer` 区分但不绕过校验），保证公平。

### 3.4 旬事件（第十章增强①）✅ 已实施（Wave 5，2026-12-15）

- 配置表落在 `game-config.js` 的 `EVENTS` 分区（原计划的 `EVENT_DEFS`）：`{ xunDays, chance, pendingCap, autoAfterDays, defs:[{ id, name, weight, target, when:{minDay,goldMin,building}, text, options:[{ text, default, goldCost, morale, mods, log }] }] }`，6 类事件（流民投奔 / 商队过境 / 疫病流行 / 黄巾余党 / 名士求见 / 天灾歉收）。
- `systems/events.js` 的 `settleDay(state)` 在每旬首日（日 1/11/21…）先过 `chance`（当前 0.55，即约 55% 的旬有事件、其余旬平静），再按权重与条件命中 → 玩家事件写入 `GS.events.pending` → `emit('event:pending')`；同旬每势力最多 1 件。
- 事件效果只写 **`city.mods`（产出系数，带 `until` 到期日）与民心**，不直接改粮/兵底数；同类修正**叠乘**，经济结算经 `Events.factor(city,'food'|'gold',day)` 读取，过期由 `prune()` 清理。
- **非阻断浮层**（`#evtPanel`）而非模态：实时制不冻结时间，玩家不处置也有三条兜底——逾期 `autoAfterDays` 日、待办超 `pendingCap` 挤掉最早一件、点「全部忽略」，一律按配置 `default` 选项了结并在日志前标注原因。
- AI 两家走同一判定，只是不入队、不弹窗，直接按默认选项生效；三方已了结事件共用 `events.history`（上限 24 条，按 `factionId` 区分）。
- 挂起事件连选项效果一起快照进 `pending`，读档后可独立处置，不依赖配置对象存活。
- 暂停时事件不推进（含逾期计时），与时钟一致。

### 3.5 存档（M7）✅ 已实施（Wave 4，2026-12-14）

- 定时：每 30 游戏日自动存 `localStorage['sanguo-save']`（间隔在 `game-config.js` 的 `STORAGE.saveEveryDays`）。
- 关键操作：宣战、攻城结果、势力覆灭即时存。实测落地为 `city:changed` / `pass:changed`（带 `from`+`to` 即易主）与终局 `endGame()` 三处触发；宣战随城池易主一并落盘。
- 内容：`{ version, savedAt, state }`；读档校验 `version`，不匹配提示不兼容。日志按 `STORAGE.saveLogCap` 截断，视图/动画状态不入档。
- 读档后默认暂停，由玩家决定何时继续。**（2026-12-14 修订）开局不再暂停**：标题画面点「开局」即以 1× 流动，玩家要布置随时点 `⏸`；原"开局暂停等布置"实测让玩家误以为游戏没开始（第 1 日静止 + 右下浮层横屏默认收起，够不到速度档）。
- 存储层对外命名空间是 `GameSave`（`js/storage.js`），不占用浏览器原生 `window.Storage`；后端可 `setBackend()` 注入，Node 校验用内存对象跑同一套逻辑。

### 3.6 防守指令（Wave 5，玩家主动守城）✅ 已实施（2026-12-15）
- **定位**：补齐灰显的 `defend` 图标，让玩家能主动降低城池被攻破风险；与 Wave 5 里程碑"守住一次进攻"配套，也是 Wave 6 AI"防守阶段"的前置（AI 届时走同一指令入口）。
- **入口**：点己方城 → 防守图标（`data-op="defend"`）→ 参数面板（三档投入 + 确认）→ `Command.issue('defend', { cityId, level })`。`COSTS.defend = 1` 已在 `command.js` 预留，无需改政令点表。
- **投入与加成**（常量集中在 `game-config.js` 的 `MILITARY.defend`——遵循 §3.8 配置中心原则，`military.js` 只读不算数值）：

  | 档位 | 投入兵力 | 金币消耗 | 守军战力系数 | 持续 |
  | --- | --- | --- | --- | --- |
  | 警戒 | 守备池 10% | 200 | `defPct +0.10`（0.5→0.6） | 10 日 |
  | 固守 | 守备池 20% | 500 | `defPct +0.20`（0.5→0.7） | 10 日 |
  | 死守 | 守备池 30% | 1000 | `defPct +0.30`（0.5→0.8） | 10 日 |

- **效果**：下令即扣兵扣金并置 `city.defend = { level, until: day + durationDays, bonus, sentries }`。`settleMarch()` 结算攻城时，若 `day <= until` 则 **守军 = `city.troops + defend.sentries`（城内 + 布防，兵力守恒）**，战力 = 守军 × `(defPct + bonus)` +（有城墙则 `wallBonus`）；未设防或已到期退回 `troops × defPct`。击退时城内兵力与布防兵**同折至 `loseDefenderPct`**；**城破即姿态清零**（新主不继承）；到期由 `Military.settleDefend()` 清零且**不退还投入兵力**（修筑布防是一次性消耗）。
  - 口径修正记录：初版按 `city.troops × (defPct + bonus)` 结算，导致"投兵反而削base"——固守与死守的守力同为 1.12×基线、死守被严格支配，故改为守军含布防兵，三档守力回到 1.2×/1.4×/1.6× 单调递增。
- **约束**：仅己方城可设防；投兵后城内至少留 `minKeep = 1` 兵（防搬空，空城直接拒绝）；重复下令允许（刷新档位与到期日，兵力差额多退少补，**金币按新档全额重付**防零成本续期）；关隘不支持（沿用天险固定加成，避免双加成）。
- **里程碑联动**：设防期间（未到期）成功击退一次进攻 → `Milestones.notify('defendHold')` 解锁"守住一次进攻"；`military.js` 运行时惰性取全局 `Milestones`，与内联顺序解耦。
- **界面**：`view-ui.js` 的 `defend` 分支渲染三档按钮（含投/退兵、耗金、加成、置灰原因）+ 当前姿态行 + 旬事件影响行；信息卡（`prototype.js` `renderCard`）出现 `设防 +N% · 至第 X 日` 状态标签，并订阅 `clock:tick` 保证剩余天数按日刷新。
- **AI 侧边界**：本波次只做玩家指令；Wave 6 的 AI"防守阶段"再复用同一 `defend` 处理器（AI 选薄弱城设防），不在本波次实现。

### 3.7 人才与外交（Wave 3）✅ 已实施（子批①②③，2026-12-17~12-18）
- **定位**：把"招揽人才"从灰显变成可玩闭环，并让外交关系进入 AI 决策；不把武将池锁死在 12 位已定版立绘上。
- **武将池扩展方案（像素资产零改动前提下的扩容）**：
  - `generals-data.js` 一期建 **40+ 位**（魏/蜀/吴各约 12、在野群雄约 8），数据结构预留到 60+，新增武将只加数据行、不改系统。
  - **立绘映射三级**：① 12 位已有专属立绘者 `spriteKey` 用其 key（`caocao`/`guanyu`…）；② 其余武将用通用 `general` sprite，按 `factionId` 走势力换色（复用现有 `FACTIONS` 配色），用 `role` 区分文臣/武将的色调；③ 展示层若需 16×16 头像，统一从同一 sprite 取图，不新增像素资产（遵守原则 4）。
  - 五维范围统一 30–100；相性 `compat` 取势力 id（同相性登用/加成更优），在野者相性为自身或 null。
- **登用公式**（`talent.recruitGeneral`，常量集中 `PARAMS.talent`）：
  - 成功率 `p = clamp(base + 魅力差×k1 + 相性匹配×k2 + 特技修正 − 忠诚/100×k3, 5%, 95%)`；`base≈0.35`，魅力取玩家势力最高魅力武将（含军师加成）。
  - 在野将忠诚低、易登用；敌势力在任将忠诚高且需外交关系允许（敌对势力拒绝，见外交）。失败后该将进入冷却（如 15 日），期间不可重复登用，防刷。
  - 登用消耗政令点 1 + 金币（按五维总和分档），走 `Command.issue('talent')`；成功后写入 `GS.generals[].factionId`。
- **任命**（`talent.appoint`）：每个己方城可任命 1 名太守（governor）+ 1 名军师（advisor）+ 1 名指挥（commander）；被任命者 `cityId`/`post` 写入，离任/城池易主时清空。政令点 1。
- **主公口径**（归属分层第一刀，v1.26 已实施）：每家的开局之主由 `GENERALS` 里「阵营匹配且 `kind==='lord'` 的唯一那位」**派生**成 `TALENT.lords`（配置不写第二份名单，双主/无主直接落 null 由校验判负），`Talent.isLord()` 是登用与任命两侧的唯一判定——别邦之主不可登用、本邦之主不出任三职、两页候选同口径过滤、面板与帮助层的姓名同源派生。判定按**开局法定**而非当下 `kind`，故在野诸侯来投后按普通武将任用。君主被俘/灭国的势力后果仍留给 Wave 4 胜负扩展。
- **归属分层（第二刀，v1.28 已实施）**：在野池原先把 三种人 混在一起——有地盘的诸侯（张鲁 / 刘璋）、真名士（司马徽 / 徐庶）、武人豪帅（吕布 / 张燕 / 韩遂 / 公孙度）。现由 `Talent.tierOf(g)` 单点按 `CFG.TALENT.tiers` 分 **贤才（在野文臣，可登用）/ 群雄（在野武人，忠诚较高须靠相性与军师）/ 诸侯（其城在他邦则不可登用、夺其根据地即举城降附；城已归我邦则退回普通登用）/ 别部在任（可重金挖角）** 四层，登用页按 `recruitGroups` 四组各配名额（同时解掉「在野 8 位占满一维总名额、挖角入口不可达」的台账 id 39），`TALENT.nobles`（`id → 根据地城`）与 `lords` 同样只从武将池派生；降附走 `captureCity → Talent.surrenderNobles`，忠诚 `surrenderLoyalty` 45（低于挖角的 65，失国来投）+ 相性契合 `compatLoyalty` 10。本刀前置条件均已满足：「登用不清原职、同职迁任不清旧引用」的 P0 由 **v1.27 的 `unpost` 单点**修掉（本刀再给它加 `state` 参数，摘职只动传入的那份状态），落选武将无名册可查的可见性缺口由同轮「麾下 N」页补上，199–207 的归属错位（严颜 / 法正 / 黄忠 / 马良 / 庞统 本属蜀、黄忠不在荆州）也随 44 位池重排一并复核到位。
- **五维生效映射**（数值加成接入现有 system，不新开公式链）：

  | 维度 | 作用系统 | 效果（示例系数，集中常量） |
  | --- | --- | --- |
  | 武力 force | military | 指挥官武力 → 出兵战力 `atk` 加成 `+(force/100)×0.3` |
  | 统御 command | military | 指挥官统御 → 守军/进攻双向系数 + 带兵上限 |
  | 智力 intelligence | tech/events | 科技研发速度、旬事件有利结果概率 |
  | 政治 politics | economy | 太守政治 → 税收/开发产出 `+(politics/100)×0.3` |
  | 魅力 charm | economy/talent | 征兵量加成 + 登用成功率（见上） |

- **特技 skill**：少量标记（如"神算/勇将/治政"），命中对应维度时额外加成，配置在数据里，系统按 tag 读取。
- **外交关系**（`diplomacy.js`，写回 `GS.factions[].relations`，−100~+100）✅ 已实施（Wave 3 子批③，2026-12-18，见 Wave 3 实施记录）：
  - 指令：宣战（关系→敌对，AI 攻击权重上升）、停战（关系回升至中立）、**赠礼**（关系上行，**实施时新增**：不补这条通道同盟永远不可达）、同盟（关系≥阈值方可，互不攻击）、请求攻击（同盟时对共同敌人出兵，复用 Wave 2 `attack`）。均走 `Command.issue('diplomacy')`，政令点 1，**失败不扣点也不扣金**。
  - 关系初值按势力配对设定（`DIPLOMACY.init`）；同势力内部无关系项。**交兵/停战/同盟三态由关系值与停战到期日派生**，不另存标志位、不新增每日结算步骤；夺城与挖角作被动钩子扣关系，夺盟友之城即背盟。
- **AI 权重接入**（本波次先做关系项，完整评分机在 Wave 6）✅ 已实施（Wave 3 子批③）：AI 选攻击目标时，对同盟/高关系势力降低或剔除攻击概率，对宣战/低关系势力提高（`aiWeight` 同盟 ×0 直接出池）；登用在野名将也纳入 AI 发展期决策（按五维总和择优、主维达标才任命）。

### 3.8 基础数据配置中心（已实施，2026-12-14）
- **目标**：所有基础数据与可调参数集中一处，方便管理与调参；消除"改一个数值要翻多个文件、易漏改"的问题。
- **落点**：新增 `js/game-config.js`（`global.GameConfig`，无依赖、须最先加载），分区如下：

  | 分区 | 内容 |
  | --- | --- |
  | `WORLD` | 地图尺寸（cols/rows/tilePx） |
  | `CITY_DEFS` / `PASS_DEFS` | 18 城 + 4 关隘静态定义（坐标/州郡/归属/初始资源/建筑/邻接/link，按汉末地理分布，见 §3.14） |
  | `TERRAIN` | 河道/山脉/森林控制点 + 地形哈希盐 |
  | `FACTIONS` / `STARTING` | 势力初始元数据、开局常量（政令点/民心/关隘驻军/日/版本） |
    | `MILESTONES` / `GENERALS` / `TALENT` | 里程碑链、武将池（Wave 3 子批① 由 12 位扩至 44 位并填五维真实值）、人才系统系数（登用公式 / 金费分档 / 三职 / 特技目录） |
  | `ECONOMY` / `MILITARY` / `DECREE` / `CLOCK` | 内政、军事、政令点、时钟参数 |
  | `AI` / `PRODUCTION` / `OPS` | AI 冷却与征兵区间、每日产出系数、操作栏 9 图标定义 |
  | `EVENTS` / `MILESTONES` / `FX` / `SIEGE` / `STORAGE` / `VICTORY` / `WAVE_TEXT` | 后续波次追加：旬事件表（Wave 5）、霸业链、战况表现时长与上限（Wave 5.1，见 §6.5）、围城相持阈值与逐日损耗（Wave 5.2，见 §6.6）、存档键与节奏、胜负判定、未开放波次文案；Wave 3 子批① 追加 `TALENT`（人才系统参数）、子批③ 追加 `DIPLOMACY`（关系区间与阈值 / 五种动作金费与增益 / AI 攻打权重）——合计 23 个分区 |

- **接入方式**：`game-data.js`（城池/关隘/地形/尺寸）、`game-state.js`（势力/城池初值/武将/里程碑）、`command.js`、`systems/economy.js`、`systems/military.js`、`clock.js`、`prototype.js`（产出/AI）、`view-ui.js`（操作定义）一律从 `GameConfig` 读；各模块原有导出 API（`GD.CITY_DEFS`、`ECO.PARAMS`、`MIL.PARAMS`、`CMD.COSTS/DECREE_MAX` 等）保留为配置引用，外部调用方零改动。
- **像素资产边界**：sprite / 色板仍在 `pixel-art.js`（原则 4 冻结）；`PixelArt.GENERAL_INFO` 保留供展示页用，游戏逻辑武将改从 `GameConfig.GENERALS` 实例化，两者 name/faction 保持一致。
- **构建与验证**：`build-index.js` 将 `game-config.js` 登记为首个内联模块；`verify-military.js` 同步在 require 链首行加载。改造前后逐项数值比对（城池/关隘/势力/资源/政令点/地形采样/原 PARAMS 各字段）全部一致，仅新增了原本内联的 0.75 折损、税率基准等字段；回归 68/68 通过；浏览器实测地图/城池面板/9 操作图标/HUD 数值（金 195,000/粮 389,000/兵 283,000）与改造前一致。
- **在线编辑界面（2026-12-21，已实施）**：
  - **入口**：对局中右上角 ⚙（`#configBtn`，与 `←`/`?` 同排，`body:not(.game-active)` 时随对局控件隐藏）；面板 `#configMask` 挂在 `#stage` 内，随手机强制横屏一起旋转。z-index 160，盖过帮助层与 toast。
  - **覆盖层**（`js/config-overlay.js`）：`localStorage['sanguo-config-overrides-v1']` 存 `path → value`（如 `MILITARY.atkPct`、`CITY_DEFS.4.troops`）；页面加载时在 `pixel-art/game-data/...` 之前把合法覆盖逐叶 `setAt` 进 `GameConfig`，因此刷新后仍生效；只接受叶子（数字/字符串/布尔/null）且类型必须与原始值一致，坏路径/脏数据启动时静默忽略；派生字段 `PASS_DEFS[].connects`、`TALENT.lords`、`TALENT.nobles` 拒绝覆盖且不展示；`resetAll()` 逐叶原位恢复（不替换顶层对象与数组项引用，各模块持有的 `CFG.*` 共享对象保持同一身份）；localStorage 不可或写失败时仍即时生效但返回 `persisted:false`，界面红色提示。
  - **界面**（`js/config-editor.js`，2026-12-22 改版为中文调参台）：与游戏同一套墨/金/羊皮纸像素风，两栏布局——左侧按「版图 / 势力 / 人才 / 内政 / 军事 / 天下 / 系统」分组的印章字分类导航（有改动的分区亮橙点），右侧为分区页头（印章字 + 中文标题 + 一句话说明 + 生效时机标签：`即时生效` / `需刷新页面` (WORLD/CITY_DEFS/PASS_DEFS/TERRAIN/CLOCK) / `重新开局生效` (STARTING/GENERALS) / `部分需刷新` (FACTIONS/DIPLOMACY/DECREE/STORAGE)）与卡片式表单。字段行 = 中文名 + 中文说明（逐项标注作用与百分比含义）+ 控件（数字/文本/下拉/开-关切换，比例字段实时显示 `45%` 预览）+ 单位 + ↺；城池 / 武将 / 关隘 / 里程碑 / 事件 / 选项 / 防守档位 / 建筑目录 / 礼金分档 / 操作栏均以实体卡片呈现（标题取中文名，副标给州郡·归属 / 阵营·身份 / 权重·起始日等），嵌套组（触发条件、选项、产出修正）各自成卡、首次展开才渲染；地形坐标以「第 N 格 列/行」双输入呈现，建筑与相邻城池等数组用下拉标签组。`PATH_META`/`GROUP_META` 覆盖 1676 个叶子与全部英文分组键，`ConfigEditor.describe/describeNode` 供回归逐项校验中文名与说明覆盖。改动即调 `ConfigOverlay.set`，行高亮金黄 + 标题徽标「已改 N 项」+ 卡片/导航橙点 + 提示「已改『晋阳 · 大城』」；搜索按「中文名 / 说明 / 所属实体 / 当前值 / 原始路径」过滤为平铺中文结果（最多 150 项）；导出把覆盖 JSON 复制到剪贴板；`重置` 经确认后 `resetAll()` 并重绘。
  - **构建与验证**：`build-index.js` 在 `game-config.js` 后内联 `config-overlay.js`，在 `view-ui.js` 后内联 `config-editor.js` 并在 `DOMContentLoaded` 调 `ConfigEditor.init()`；`tools/verify-config-editor.js` **74 项全绿**（写入/即时生效/类型与派生拒绝/null 与布尔/单项与全部复位保引用/模拟刷新重载/脏存储忽略/存储失败降级/产物内联顺序/1676 叶子中文名与说明全覆盖/全部英文分组键中文标题与说明）；八套既有基线全 exit=0；浏览器实测（800×600）：打开默认「地图尺寸」、切「城池」展开「晋阳」显示中文名+说明+归属下拉+大城开关，切换大城→行金底、徽标「已改 1 项」、导航/卡片橙点、提示「已改『晋阳 · 大城』为开启」；搜「系数」命中 9 项且「攻方战力系数」实时显示 `45%`；「人才规则」三职下拉标签组换行排列；「军事」防守三档卡片（固守/死守）与比例预览正常；「旬事件」事件表 → 展开「流民投奔」→ 选项/产出修正嵌套卡片正常。产物 472,656 chars。
  - **字段中文对照表**（`spec/CONFIG-GLOSSARY.md` + `spec/CONFIG-GLOSSARY.csv`，由 `tools/export-config-glossary.js` 生成）：按调参台同一套「分类 → 分区」顺序列出全部 **1676** 个可编辑叶子的全局序号、所属对象（城池名 / 武将名 / 事件名 · 选项 / 地形格号等）、字段中文名、带下标的真实配置路径、当前默认值与中文说明；23 个分区各带生效时机，顶部给分区字段数总览。Markdown 供阅读，CSV（UTF-8 BOM）可直接用 Excel 打开筛选；配置或中文名改动后重跑 `node tools/export-config-glossary.js` 即可刷新，派生字段与编辑器同口径不收录。

### 3.9 视口与铺满（已实施，2026-12-14）
- **口径**：画幅只有一个来源——`view-map.js` 导出的 `ViewMap.ART = {x,y,w,h}` **等于 `drawMapFrame()` 的墨描边外沿**（= 瓦片 `MAP_W/H` + `FRAME×2` + 墨描边 `INK×2`，即 [-25, -25, 914×626]；左/上到 `-FRAME-INK`，右/下到 `MAP_W+FRAME+INK` / `MAP_H+FRAME+INK`，四边同取墨描边外沿，故对称），`drawMapFrame()` 的墨描边宽度也用同一 `INK` 常量绘制，画什么就夹什么、夹什么就贴什么。**右下硬投影 `SHADOW=8` 不计入画幅**（见 §3.9 夹取条目）。**铺满取 cover-width**（`fitView()` 的倍率 = `viewW / ART.w`，2026-12-15 由 contain 改）而非 contain：地图按画面宽度放到最大、左右木框墨线贴死画面边（无底纹、也无横向余量可拖），纵向按同倍率裁切后由 `clampCam()` 给出上下拖拉行程看南北两端；`centerArt()` 负责余量均分，竖屏本就受宽度限制，cover-width 与旧 contain 同值，故手机竖屏行为不变。
- **夹取与铺满同源（2026-12-14 修，同日收紧）**：`clampCam()` 早先按**瓦片范围** `[0, MAP_W]` 夹相机，放大后拖到边缘时可视右沿恰停在 `MAP_W`，木框（`MAP_W..MAP_W+22`）与投影整圈被推出画面——用户体感就是"拖到边界看不到边框"。改为按 `ART` 夹取后边框确实回来了，但初版 `ART` 还含 `MAT=6` 世界像素的底纹留白，放大到 3× 以上拖到底仍隔出十几~几十屏幕像素的深色底纹（"边框距离边界还有一段距离"）。**现删掉 `MAT`，`ART` 就是绘制外沿**：**可视矩形要么完整含住画幅（居中，余量两侧均分），要么严格落在画幅之内**，于是拖到底时该侧木框墨线正好压在画面边缘（贴合量 0），既不会看不见边框，也拖不出画幅外的空白。
- **投影不再计入画幅（2026-12-15，v1.15）**：删掉 `MAT` 后用户仍反馈"右侧和下方，边框和边界仍有距离"。几何定位（页面内 1366×728，z=1.69 拖到右下）显示画布 CSS 尺寸 = 视口（1366×728，无站点内边距/DPR 偏差），且 `ART` 外沿本身确实贴死画面边（`artScreenR/B` = 1366/728），但 `ART` 的右/下取的是**硬投影**外沿（`MAP_W+FRAME+SHADOW` = 894 / 606），木框墨线只到 889 / 601 —— 夹到位后墨线与画面边之间必然留 `SHADOW − INK = 5` 世界像素（1.69× 下 8.5 屏幕像素，倍率越大越宽）的墨色带，而左/上以墨线为外沿故无此带，观感正是"只有右下差一段"。修法是把 `ART` 的 `w/h` 改为 `MAP_W/H + FRAME×2 + INK×2`（914×626），四边统一以墨描边外沿为准；投影仍照原样绘制，只是落在画幅之外——贴边时被画面裁掉，而放大到整幅可见（低于铺满倍率）时投影在绫绢底纹上正常显示。`SHADOW` 常量与 `drawMapFrame()` 一字未改。
- **尺寸变化策略**：`resize()` 是唯一入口——未手动缩放过就重新铺满（转屏、进出全屏、地址栏收放都会自动重排），`zoomBy()` 置 `userZoomed` 后只 `clampCam()` 保留用户倍率；`boot()` 每局开始强制回到横向铺满视角。`fitView` 不受 `ZOOM_MIN` 约束（320px 宽的手机 cover-width 只有 0.348，夹到 0.35 就破了横向贴边），`ZOOM_MIN/MAX` 只限手动缩放。
- **手机视口**：`#stage` 与 `.force-landscape` 高度用 `100dvh`（`100vh` 兜底），`initOrientation` 额外监听 `visualViewport.resize` → `sync() + relayout()`；原因：`100vh` 是"地址栏隐藏"的大视口，非全屏时舞台底部（右下浮层、南边州郡）落在可见区之外。
- **验证口径**：铺满与夹取都可在页面内直接断言（把 `#stage` 设为 390×844 / 320×568 / 740×360 / 844×390 / 1366×728 / 2560×1200，`Prototype.relayout()` 或点 `#fitBtn` 后检查：**`visW ≈ ART.w`（≤ 0.5 世界像素）、`cam.x = ART.x`（横向贴死、无横向行程）**、`visH ≤ ART.h` 时 `cam.y ∈ [ART.y, ART.y + ART.h − visH]`、`visH ≥ ART.h` 时纵向居中）；节点在画面内的比例按图幅记录，不再要求整幅 `ART` 可见（2560 以下桌面 22/22 全可见，横屏手机 844×390 为 17/22，余下 5 座靠上下拖拉查看）。边界正确性再补一条不变量——在 z ∈ {1.13, 0.6, 1, 2, 3.5, 6} × 三个拖拽方向共 18 组组合下，`cam` 必须满足「某轴居中（`cam.k ≈ ART.k + (ART.len − vis)/2`）」或「可视矩形 ⊆ ART」二者之一，否则说明画幅被切成半截丢在画面外。贴边另加一条量化断言：凡走夹取分支（`vis ≤ ART.len`）拖到某侧到底，该侧「可视边缘 − 画幅外沿」≤ 0.5 世界像素（`MAT` 底纹留白与 `SHADOW` 投影残留都会以世界像素直接暴露），居中分支则要求两侧余量相等；同时断言 `ART.x + ART.w == MAP_W + FRAME + INK`、`ART.y + ART.h == MAP_H + FRAME + INK`（画幅外沿 = 墨描边外沿，而非投影外沿）。无需真实设备。

### 3.10 返回与导航层级（已实施，2026-12-14）
- **语义**：主菜单（像素标题画面）是本游戏的**一级导航**，站点游戏中心是**上一层出口**。对局中右上 `←` = `ViewUI.backToMenu()`（暂停时间 → `Prototype.saveNow('返回主菜单')` → 清未提交的操作选择 → `openMenu()`）；标题画面「游戏中心」= `../`，与站点 `common.js` 的 `goBack()` 同口径。菜单态用 `body:not(.game-active)` 一并隐藏 `.float-tr`，右上按钮只服务对局。
- **接管方式**：`view-ui.js` 在 `window` 的**捕获阶段**监听 click 命中 `#back-button` 并 `stopImmediatePropagation()`。原因：`common.js` 由 `build-index.js` 放在业务脚本之后加载，它在 target 阶段绑定同名按钮，靠注册顺序或 z-index 都挡不住它；捕获阶段先于 target 阶段，与加载顺序解耦，且 `common.js` 404（如静态服务根目录就是 `sanguo/`）时游戏侧行为不变。
- **状态口径**：`body.game-active` 是"是否处于对局"的唯一标记，因此 `openMenu()` 也负责摘掉它（此前结算层「回主菜单 / 再来一局」只收层不摘类，菜单背后残留一份对局控件）。存档动作复用 `prototype.js` 的 `autoSave()`（新导出 `Prototype.saveNow(reason)`），不在 UI 层另写一份 `GameSave.save`，日志文案与关键操作存档同格式。
- **验证口径**：无需可见面板——页面内 `document.getElementById('back-button').dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true}))`，配一个 `beforeBack` 探针（并把 `detail.defaultPrevented` 置真以免真跳转）即可断言：对局中 `beforeBack` 计数 0 且 `defaultPrevented` 为真、`#mainMenu.open` 为真、`game-active` 已摘、`clock.paused` 为真、`localStorage['sanguo-save']` 已重写；菜单态点击则计数 1（交回站点）。需在**站点根起服务**（如 8796）跑，`sanguo/` 为根时 `common.js` 是 404，测不到冲突面。

### 3.11 路网与关隘咽喉（已实施，2026-12-14）
> 本节记录的是 2026-12-14 那轮的现场（16 城 + 官渡/虎牢 两关）。**同源原则、咽喉成立条件、面板口径、审计工具至今有效**；坐标与天数在 2026-12-15 版图重排后已换（见 §3.14），断言项数由 10 → **13**，再到 2026-12-18 走廊续攻与面板分组修正后的 **39**（见 §3.15）。
- **同源原则（§3.8 的延伸）**：地图道路（视觉）与可行军走廊（逻辑）**必须同集同向**。`game-data.buildRoads()` 只按 `CITY_DEFS.neighbors`（含关隘 id）铺路，`military.graph()` 按 `neighbors` 的城池边 + `PASS_DEFS.link` 的关隘边建图——两侧任一边只写一半就会出现"地图有路却打不到"或"能走却没路"。口径固定为：**城侧 `neighbors` 列关隘 id ⇔ 关侧 `link` 列该城**，`connects` 界面文案一律由 `link` 派生（不手写字符串）。
- **咽喉成立条件**：关隘要真的阻断通行，就**不能有绕开关隘的直连边**。已拆 洛阳↔陈留、濮阳↔许昌、汝南↔襄阳 三条：留着它们，「一夫当关」只是文案，且直连折线会压在关隘瓦片上（视觉上凭空多出"经虎牢关的桥"）。拆除后的量化代价：占虎牢关 洛阳↔陈留 **2 日**，不占绕行河北 **19 日**；占官渡 许昌↔邺城 **7 日**，不占 **20 日**、许昌↔陈留 5 vs 17 日、邺城↔陈留 6 vs 13 日。
- **节点选址约束**：关隘瓦片必须落在它连通的两城连线附近，否则道路折线会穿过第三者瓦片（幽灵相邻）。虎牢关由 (9,6) 移至 **(8,5)**，正好在 洛阳(7,5)—陈留(8,6) 的折线上，经关 2 日 = 原直连 2 格，节奏不变。
- **面板口径**：不可达目标**不再静默剔除**，改为置灰列出并写明原因（`Military.routeBlockers()` 用 `routeTo(state, from, to, faction, allowIds)` 做只读假设占领推演，给出最小关隘名单；`null` = 占哪个关都没用，得先取沿途城池）。`march()` 的拒绝语同源，`nodeOwner()` 也改为只读传入 `state`（推演/快照与实时状态同口径）。
- **审计工具**：新增 `tools/verify-routes.js`（Node 纯逻辑，10 项断言 + 7 段诊断）——道路折线不穿过无关节点、视觉边集合 = 逻辑边集合、占两关后全图连通、无孤城、`link` ⇔ `neighbors` 双向对齐、`connects` 由 `link` 派生、无绕行直连边、两座关隘"经关 vs 绕行"行程差 ≥ 8 日。**改路网必须先跑它**，诊断段直接打印幽灵穿越、集合差、被外来道路压住的关隘瓦片与门控代价表。

### 3.12 触屏双指捏合缩放（已实施，2026-12-14）
- **口径**：手机/触屏的主缩放手势是**双指捏合/张开**（`prototype.js` 的 `beginPinch()/updatePinch()`），与滚轮、`+`/`−` 共用 `ZOOM_MIN=0.35 / ZOOM_MAX=6.0` 与 `clampCam()`，倍率 = `pinch.zoom0 × 当前指距 ÷ 起始指距`。`view` 层新增 `pointers`（活跃指针 id → 画布逻辑坐标）与 `pinch`（`d0/zoom0/wx/wy`）两份视图态，不进 `GameState`（§3.2 状态/展示分离）。
- **锚点跟手**：以**两指中点**为锚，落指时记录该中点对应的世界坐标 `(wx, wy)`，每帧反解 `cam.x = wx − 中点x/zoom`，所以地图跟着手指走而不是往视口中心缩；中点位移同时承担平移，故捏合期间清空 `drag`。竖屏转横屏（`activeAngle()` 90/−90）下坐标先经 `clientToCanvas()` 反旋，指距与中点三种朝向都成立。
- **手势接管链**：第 2 指落下即把单指拖拽升级为捏合；抬 1 指按剩余手指重算锚点继续（≥2 指）或降级为拖拽（1 指，`moved: true` 防止抬指定格被误判成点选城池）；非捏合链路才执行原点选逻辑，因此单指轻点仍可开城卡。`window blur` 与 `pointercancel` 清空 `pointers/pinch/drag`，避免切后台留下幽灵手指；`setPointerCapture` 包 `try/catch`，快速抬指时指针已失效不应中断整个手势。
- **iOS 例外**：Safari 无视 `touch-action: none` 会对整页做捏合缩放，故 canvas 上拦 `gesturestart/gesturechange/gestureend`（`passive: false`）把手势留给地图。
- **验证口径**：无需真机——页面内合成两指 `PointerEvent`（`pointerId` 区分、`pointerType:'touch'`）即可断言：①倍率随指距线性变化且被夹在 35%–600%、`#zoomLevel` 同步；②锚点不变量 `cam.x + 中点逻辑坐标/zoom` 为常数（未旋转时 = `viewW/2`，`.force-landscape` 与 `.flip` 下同样成立）；③中点位移量 = `−Δ画布坐标/zoom`；④捏合全程 `state.selected` 不变、单指轻点仍能选中城池；⑤抬 1 指后单指拖拽仍有效。

### 3.13 主菜单按钮的副标排版（已实施，2026-12-14）
- **问题**：「删除存档 / 第 365 日」「继续作战 / 第 365 日 · 蜀 · 已终局」原本把主文案与 `<i>` 副标塞在同一个 `display:flex` 行内（`justify-content: space-between / center`）。矮视口下 `.ms-tools` 三列各约 113px，内容宽 ~100px 直接溢出，浏览器按 CJK 逐字折行 → 主文案被拆成「删除存 / 档」、副标再吃掉一行，按钮高被顶到 44px 且文字被裁（`scrollWidth > clientWidth`）。
- **口径**：带副标的菜单按钮加 `.ms-meta`（`view-ui.js` 渲染时与 `data-menu` 一起给出），CSS 一律 **纵向两行**：`flex-direction: column` + `justify-content: center` + `gap: 1px`，主文案与副标各自 `white-space: nowrap`、`max-width: 100%` + `overflow: hidden; text-overflow: ellipsis` 兜超长存档。宽按钮（`.ms-actions`）用 `align-items: stretch` + 副标 `text-align: right`，保留原来"主文案靠左 · 副标靠右"的两列感；等宽工具条（`.ms-tools`）改 `align-items: center` 并把副标降到 9px。**界面文案的换行位置由结构决定，不交给浏览器猜测**；层级差用字号（主 12–13px / 副 9–10px）与 `letter-spacing: 1px` 拉开，而不是靠同行挤压。
- **验证口径**：页面内把 `#stage` 设为 844×390 并加 `.force-landscape`（**必须同时 `transform: none`**，否则 `getBoundingClientRect` 拿到的是旋转后的包围盒，宽高与换行判定全反），再 `Prototype.saveNow()` + `ViewUI.renderMenu()` 造出 day=365 / day=888888 两档存档，对每个 `.ms-btn` 断言：`getComputedStyle(btn).flexDirection` 为 `column`、主文案 Range 的 `getClientRects().length === 1`、副标 `getClientRects().length === 1` 且 `scrollWidth <= clientWidth + 1`、副标 top ≥ 主文案 bottom（真的另起一行）。同一脚本里临时把按钮改回 `flex-direction: row; white-space: normal` 即可复现旧问题（`labelFrags=2 / metaClip=true`），作为回归对照。菜单容器 `#mainMenu` 的 `scrollHeight − clientHeight` 保持 4（设计基线：一屏不滚动）。

### 3.14 版图按汉末历史地理重排（已实施，2026-12-15）
- **动因**：实机反馈「虎牢关在 魏 势力之间，不合理吧」「晋阳也在 魏 的势力下，也不合理」，要求按历史的城池分布与地区分布重排。审计旧数据确认这是**史实错置**而非观感问题：晋阳/北海/济南/彭城/下邳 归 **吴**、许昌/汝南/宛/襄阳 归 **蜀**（全在中原·山东·山西），更致命的是 虎牢关（洛阳↔陈留）与 官渡（许昌↔邺城/陈留）**两端全是魏地**——蜀吴永远夺不到，§3.11 辛苦做出来的咽喉机制形同虚设。
- **决策（用户拍板）**：① 关隘方案 = **四关**（阳平关·魏蜀 / 濡须口·魏吴 / 西陵·蜀吴 为三国境咽喉，虎牢关保留作魏国内部的中原要冲）；② 规模 = **18 城，魏 9 / 蜀 4 / 吴 5**。清单与州郡见 `OPERATIONS.md` §3.1，数据源仍是 `CITY_DEFS` / `PASS_DEFS` / `TERRAIN` 三张表，界面文案零硬编码。
- **地理骨架**：魏 尽有黄河流域与中原（晋阳-邺城-济南 为河北山东，长安-洛阳-陈留-许昌 为司隶兖豫，下邳 为徐州，襄阳 为荆州北部）；蜀 4 城全在秦岭·三峡以西的益州；吴 依长江中下游（江陵-江夏-柴桑-建业 北岸、会稽 南岸）。河道 `riverN`=黄河、`riverS`=长江，山脉 `mountN`=燕山·雁门北屏、`mountW`=陇山+秦岭、`mountS`=巫山，江南丘陵与山越用 `forest` 表达。
- **成立性量化（替代 §3.11 旧数字）**：阳平关 占关 **2 日 / 不占不通**；濡须口 **3 / 20 日**（绕行 陈留·许昌·襄阳·江陵·江夏·柴桑）；西陵 **3 / 不通**；虎牢关 **3 / 4 日**（内线捷径，非国境线）。三方**唯一无直连边的接触面只有 襄阳↔江陵**（荆州战线）；内线最远行程 蜀 7 日、魏 14 日、吴 10 日。
- **断言分层**：`verify-routes.js` 用 `INTERIOR_SHORTCUT = { hulao: 1 }` 把两类关隘分开判——边关要求 `绕行 ≥ 经关 + 8 日 或 不通`，中原要冲只要求 `绕行 > 经关`。**不要再拿 +8 去套内线捷径**：中原城镇密集，洛阳-许昌-陈留 三角天然只慢 1 日，硬凑只能靠拆掉 陈留↔许昌 这种史实上本就该直连的边（削足适履）。
- **地形生成的三个坑（改 `TERRAIN` 前必读）**：
  1. `lineSet()` 会把**相邻控制点连成折线**，所以山脉控制点必须逐格连续。旧写法从 (6,8) 直接跳到 (14,11)，插值出的斜线横穿全图并把 江陵↔江夏、柴桑↔江夏 的道路**吃掉**——因为 `terrainAt()` 判定顺序是 节点格 → 河道（有路即 `bridge_wood`）→ **山脉** → 道路 → 森林 → plain，山比道路先判且山没有桥。森林在道路之后判定，可安全与道路重叠，故江南丘陵改用 `forest`。
  2. 城池/关隘瓦片由 `NODE_MAP` 短路返回 plain/road，**节点格永远落陆地**：让山脉折线穿过关隘格就自然形成"山口"缺口（阳平关 (3,5) 正落在秦岭线上），不必额外挖洞。
  3. 辖区色块半径 2.2 瓦片、关隘画 3×3 → 关口不能贴地图边缘；城名 `fillText` 居中在瓦片下方 → 城池列号不取 17，否则名字压木框（故 会稽 放 (16,10)）。
- **连带修复（重排暴露出来的）**：蜀被秦岭·三峡彻底封死后，页面连推 150 日 **AI 零出兵**——`prototype.js` 的 `aiTick` 扩张期用 `GD.cityById(id)` 过滤出发城的 `neighbors`，**关隘被当成非法目标丢弃**，而三方交界现在只由边关相连。改为 `GD.cityById(id) || GD.passById(id)` 并把归属非己方的关隘列入目标；同时按 18 城图调档 `AI.phaseDecisiveMax 2→3`、`phaseExpandMax 4→7`（魏 9 城守成发展、蜀 4 / 吴 5 主动外扩）。`verify-wave4.js` 的限期判定用例原用 `i % 3` 分配城数，18 城整除造成 6/6/6 平局 → 改显式阈值分配。
- **验证口径**：改路网/地形先跑一次性审计（越界、节点同格冲突、关口 3×3 贴边、`neighbors`⇔`link` 双向对齐、GHOST 道路穿无关节点、ROAD-EATEN 道路格 `terrainAt` 非 `road|bridge_wood`、全图连通、势力接触面、内线行程），收敛到 `issues (0)` 后再 rebuild；**审计脚本是临时件，收尾删除**，沉淀为 `tools/verify-routes.js` 的常驻断言。本轮结果：`verify-military 91→100 PASS`、`verify-routes 10→13 PASS`、`verify-wave4 75 PASS` 全 0 FAIL，`build-index` 219584 chars；页面内 22 个节点 `offscreen: []`、owners `{wei:9,shu:4,wu:5}`，成都卡「相邻 汉中·江州」、阳平关卡「连通（未占领不可通行）长安·魏 / 汉中·蜀」、魏 长安出兵面板把 蜀·汉中 灰显为「需先占领 阳平关」、蜀·成都面板把 魏·长安 灰显为同因 → 蜀道难与三峡封锁在 UI 上成立。

---

### 3.15 占关后的走廊续攻（已实施，2026-12-18）
> 实机反馈「蜀国 攻占 阳平关后，没法再继续攻打 长安。其他可能也有类似问题。」——§3.14 的连带修复只解决了"关隘算不算合法目标"，没解决"占下关之后走廊另一侧的城算不算目标"。
- **根因**：`prototype.js` 扩张期取目标是 `srcDef.neighbors` 的**一跳邻接**（出发城随机取一座己方城）。关隘一旦归己就命中 `owner !== factionId` 被过滤掉，而关后敌城从不是这座城的 `neighbors`（长安的邻居是 洛阳·晋阳·阳平关，没有汉中），于是 汉中 的目标集变空；蜀四城互相邻接，四个来源全空 → 直接进 `noTargetCooldown`，AI 只在还剩未占边关时出兵（永安→西陵）。玩家在**自己选魏**时看不到面板侧的问题（`routeTo` 全图枚举，蜀城照常在「蜀 · 攻打」组里），所以第一轮修完只验证了 AI 侧。
- **修法（同源优先，不在装配层补一份邻接表）**：`js/systems/military.js` 新增两个只读推演函数并导出——`sourcesTo(state, targetId, factionId)`（能打/能驰援该节点的己方出发节点，含已占关隘）与 `attackOptions(state, factionId)`（势力级可出兵目标集 = 己方节点 × `routeTo` 可达的非己方节点）。两者按**传入 state** 读归属与兵力（`dynIn()` 走 `state.cities/passes`，不回落 `GS` 单例），与 `routeTo`/`nodeOwner` 同一口径，否则校验里换一份 state 推演就会读到上一局的单例。
- **三处改接线**：① `view-ui.attackSources()` 由自建遍历改直接委托 `MIL.sourcesTo`（面板反向出兵与 AI 解围从此同一份实现）；② AI 扩张取 `MIL.attackOptions`，同一目标只留最优出发节点（**城池优先于关隘**、同级取行程最短，出发节点不足 `MILITARY.minTroops` 者丢弃），外交权重仍走 `pickDipTarget`；③ AI 解围的 donor 由 `def.neighbors` 改 `MIL.sourcesTo(GS_STATE, def.id, factionId)`，并把 `reliefOutlook` 的出发势力从 `GS.cityById(fromId).owner` 改问 `nodeOwner(state, fromId)`——原写法对关隘出发节点恒取到 `undefined`，跨两跳的走廊直接判不可达。
- **顺带**：AI 出兵量改 `min(节点兵力, marchCapOf)`。Wave 3 子批② 任命指挥后带兵上限（`10,000 + 统御×200`）低于全城兵力，旧代码"全城兵出征"会被 `march` 整条拒绝，白耗一次决策且不进冷却。
- **第二轮反馈「还是不行啊」→ 玩家侧还有第二条根因**：`view-ui.js` 出兵面板的 `GROUPS` 把敌邦分组**写死成 蜀/吴 两组**，而 `targets[].fac` 取的是 `dyn.owner`。选蜀开局时魏城的 `fac='wei'` 既不匹配 `own` 也不匹配任何组，渲染时 `GROUPS.forEach` 直接跳过 → **长安虽 `routeTo` 可达却整条从列表消失**（同屏的 魏城 只在「不可达 · 需先打通走廊」置灰区出现，因为该区不按分组渲染）。这是 Wave 4「开局选势力」留下的口径断裂：面板在只有 魏 是玩家的年代写死了敌邦。修法同样是派生——新增并导出 `ViewUI.attackGroups(pid)`，分组表由 `CFG.FACTIONS` 生成（己方 + 关隘 + 其余每一邦 + 其他，标签与配色取该邦名与主色），面板只 `var GROUPS = attackGroups()`，并补功能断言：三种开局下分组 fac 序列**不重不漏**、蜀玩家从 汉中 出发的每个可达目标都有组可归、`长安` 落在 `wei` 组，外加源码断言禁止再出现写死的 `{ fac: 'shu',` 分组项。
- **审计（同型缺陷排查口径）**：`grep -rn "\.neighbors" js/` 只有两处按邻接做可达判断（均在本轮改掉），其余是建图与展示。**判定标准写进 `verify-routes.js`**：三条边关走廊（阳平关↔长安/濡须口↔建业/西陵↔江陵）各 5 条断言——占领后 `routeTo` 途经本关、关后城进目标集且含己方城池出发、本关自身也是出发节点、**未占领时该城绝不进目标集**（门控仍然成立）、`sourcesTo` 与目标集天数一致；再加 4 条源码文本断言锁住"AI/面板必须复用军事层可达集"。虎牢关为内线捷径（两端皆魏地），不构成同类停摆。
- **验证**：`verify-routes` 13 → 33 → **39 项**（33 项锁 AI/走廊，6 项锁出兵面板分组：三种开局的分组不重不漏、蜀玩家可达目标全有组可归、`长安` 进 `wei` 组、分组来自 `CFG.FACTIONS` 的源码断言；该脚本为此多 require 了 `pixel-anim/talent/diplomacy/view-ui` 五个模块，仍不碰 DOM）、`verify-siege` 217 → **220 项**（新增跨己方关隘的两跳驰援：`sourcesTo(成都,shu)` 含 阳平关、`reliefOutlook` 从关隘出发给出 `arrive ≥ 2` 的结论而非 null），八套基线 **100 / 39 / 87 / 169 / 84 / 220 / 199 / 177** 全绿，产物 372,657 chars。页面内 file:// 实测（玩家选魏、把阳平关判归蜀、汉中补 40,000 兵）：蜀目标集由 `西陵` 单点变 `西陵 / 江陵 / 长安`，连推 40 日出现 `蜀·汉中 出兵攻 长安（兵 40,000，2 日后抵达）` 与 `永安→西陵→江陵` 的走廊推进链；魏侧 长安 出兵面板列 `阳平关 关隘 · 占领 · 1日` 并把 汉中 灰显为「需先占领 阳平关」，`sourcesTo(阳平关, wei)` 首条即 `长安 1日`。**玩家选蜀的完整点击链复验（第二轮）**：点 汉中 → 操作栏「出兵」→ 面板出现 `魏 · 攻打` 组与 `长安 兵 50,000 · 2日` → 选中（`is-active`）且选兵区展开 `25%/50%/全部` → 确认钮下达 `shu hanzhong→changan 20,000 phase=march`，两日后抵达，战力比 0.27 判为击退、长安守军 50,000 → 37,500（面板预判「难以得手」与实际一致）。

### 3.16 侦察指令（已实施，2026-12-26；2026-12-25 出稿）
- **先立一个前提**：当前 `prototype.renderCard()` 与 `view-ui` 出兵面板对**敌城完全透明**——兵力、粮草、金钱、设防、围城、民心、在任三职、建筑一览无余，出兵面板还直接给出目标兵数与 `outlookBar` 战力预判。若侦察只做「显示数值」，它将是扣 1 政令点的空操作。因此侦察必须先定义**信息不对称**，再谈刷新情报。
- **路线决策**：

  | 路线 | 做法 | 代价 | 结论 |
  | --- | --- | --- | --- |
  | **A · 情报时效与精度**（推荐） | 保持全图城名/归属/路网/相邻可见；把非己方节点的**动态军情**改为带「情报截至日」的快照，过期转区间估计，侦察刷新为精确或窄区间并额外揭示在途行军 | 1 个新系统 + 1 个配置分区 + `state.intel` + 信息卡/出兵面板改读统一接口；不动 `view-map.js`、不加结算步 | ✅ 采纳 |
  | B · 真战争迷雾 | 启用 `state.fog.enabled`，未探索节点遮蔽兵力与建筑，侦察贴视野并随时间衰减 | 改地图渲染、信息卡、出兵面板、AI 视野与存档，18 城小图操作负担大，改变「一眼看懂」手感 | ❌ 不采纳 |

- **情报模型**（`Scout.intelOf(state, factionId, targetId)` 为唯一读口）：
  - **己方节点永远实时精确**，信息卡与出兵面板对己方城零变化。
  - **非己方节点**按 `state.intel[factionId][targetId]` 的快照与 `day - snap.day` 派生三档，不新增 `clock.settleDay` 步骤（与外交三态同口径）：
    | 档位 | 条件 | 界面呈现 |
    | --- | --- | --- |
    | 精确 | 新鲜（≤ `freshDays`）且 `snap.quality === 'exact'` | 兵力/粮金/设防/在任/围城/民心为实数，另显「在途来攻 N 兵（M 日后到）」 |
    | 粗略 | 新鲜但 `quality === 'rough'` | 兵力 `± roughPct` 区间，设防/在任/民心标「约」，在途仍可见 |
    | 陈旧 | 无快照或超 `freshDays` | 兵力 `± stalePct` 宽区间 +「N 日前 · 军情陈旧」，设防/在途/民心不展示，出兵预判标注「情报陈旧，仅参考」 |
  - **开局基线**：`createInitialState` 为每势力按 `CITY_DEFS` 初始兵力与无设防写入当日快照，故前 `freshDays` 日体验与现状一致，之后自然失真，侦察成为持续需求。
  - **易主与关口**：城池易主后旧情报按 `by` 归属隔离，不跨势力串用；关隘驻军同样纳入快照。
- **指令与精度**（`Command.register('scout')`，`DECREE.costs.scout = 1` 已预留）：
  - `Command.issue('scout', { targetId })`：耗政令点 1 + 金币 `SCOUT.goldCost`；目标须存在且非己方（己方节点实时，拒绝并提示）；校验失败不扣点不扣金。
  - 精度取玩家势力在任军师（缺省取全势力在任将）最高智力 `int`：`pExact = clamp(baseExact + int/100 × intBonus, exactMin, exactMax)`，`int ≥ exactInt` 时必精确；随机源可注入以便回归复现。命中写 `quality='exact'`，否则 `'rough'`。
  - 快照内容：`{ day, troops, food, gold, defend, morale, posts, siege, incoming, quality }`，其中 `incoming` 从当日 `state.armies` 中 `to === targetId` 的在途部队派生，是侦察的独家情报。写入后 `s.log.push('探马回报：…')`、`GS.emit('intel:changed', { factionId, targetId })`，视图重绘。
  - **AI 边界**：本波次 AI 仍读真实状态，不模拟侦察；后续 `ai.js` 若要公平化可直接复用 `intelOf`（已于 2026-12-28 收口，见下方实施记录）。
- **配置与落点**（遵循 §3.8 配置中心原则，新增第 24 分区 `SCOUT`）：

  | 字段 | 建议默认值 | 含义 |
  | --- | --- | --- |
  | `goldCost` | 300 | 单次侦察耗金 |
  | `freshDays` | 5 | 情报新鲜天数，超时转陈旧 |
  | `roughPct` | 0.15 | 粗略侦察兵力区间 ±15% |
  | `stalePct` | 0.35 | 陈旧情报兵力区间 ±35% |
  | `baseExact` / `intBonus` | 0.25 / 0.55 | 精确命中概率基值与智力系数 |
  | `exactMin` / `exactMax` / `exactInt` | 0.30 / 0.95 / 90 | 概率夹取与高智力必精确阈值 |

  | 落点 | 改动 | 理由 |
  | --- | --- | --- |
  | `js/systems/scout.js`（新增） | `issue` 处理器、`intelOf`、`initialIntel` | 无 DOM，Node 可直接 require 回归 |
  | `js/game-config.js` | 第 24 分区 `SCOUT`；`OPS.scout.enable = true`、删 `hint` | 政令点表已预留，调参台自动收录 |
  | `js/game-state.js` | `createInitialState` 增 `intel: {}`；`restoreState` 补默认 | 与外交字段同口径，状态版本仍 **v5**、旧档可续玩 |
  | `js/view-ui.js` | 新增 `scoutSection`；信息卡、出兵目标行与 `outlookBar` 改读 `intelOf` | 情报口径单点，面板不另算 |
  | `js/prototype.js` / `js/view-map.js` | 前者仅订阅 `intel:changed` 重绘与信息卡取数；**后者不改** | 不引入迷雾，零渲染与手机性能风险 |
  | `js/config-editor.js` / `tools/export-config-glossary.js` | 补 `SEC_META` 与 `PATH_META` 中文名说明，刷新两份对照表 | 保持 100% 中文覆盖与回归全绿 |
  | `tools/build-index.js` | 在 `command.js` 后、`view-ui.js` 前内联 `scout.js`，帮助层补侦察口径 | 保持单文件自包含顺序 |

- **入口与交互**：`scout` 按钮为**势力级亮起**（`opButton` 与外交同样放宽 `isPlayer`），实际入口在选中后弹出的信息卡内，故操作栏按**当前选中节点**收敛目标列表：`currentSource()` 为非己方城池/关隘时 `scoutSection` 只列该城、默认设为 `scoutTarget` 并直接展开确认条（点该目标钮不切换，确认钮才发令）；选中己方城池时才列出全部非己方城池/关隘，按两步交互点目标 → 展开确认条（耗金、当前军师、预计精度）→ 确认发令。换城或回主菜单清 `scoutTarget` 视图态。这样「点敌城 → 侦察」所见即所得，不会冒出其他城池；想侦察别的城先点那座城，或在己方城池下从全表挑。
- **实施记录（2026-12-26）**：按路线 A 落地，建议拆两次提交（① 核心逻辑：配置、状态、`scout.js`、`verify-scout.js`；② 界面与情报联动：面板、信息卡、出兵预判、帮助与 `OPERATIONS.md`）。
  - 核心：`game-config.js` 新增第 24 分区 `SCOUT`（9 字段）并启用 `OPS.scout`；`game-state.js` 增 `intel: null`（状态版本仍 v5、旧档可续玩）；`js/systems/scout.js` 提供 `initialIntel` / `intelOf` / `targetsOf` / `advisorIntel` / `exactChance` / `issue` 并 `Command.register('scout')`，随机源可 `setRng` 注入；`prototype.js` 在开局与读档首次接管时调 `initialIntel`、订阅 `intel:changed` 刷信息卡并在玩家侦察后即时存档。
  - 界面：`view-ui.js` 新增两步侦察面板 `scoutSection`（按钮势力级亮起，目标按当前选中节点收敛：敌城只列该城并默认选中，己方城列全表），出兵目标行、`outlookBar` 与信息卡 `renderCard` 同走 `Scout.intelOf`；情报三档显示为实数 / `low~high` 区间 +「N 日前 · 军情陈旧」，陈旧隐藏设防、在任、民心与在途；精确回报另显「在途来攻」标签；CSS 仅增 4 条 `var()` 情报标签样式。
  - 配置与文档：`config-editor.js` 补 `SCOUT` 中文分区与 9 字段说明并归入「军事」类；`build-index.js` 内联 `scout.js` 并同步帮助面板；`verify-config-editor` 74 项、`verify-diplomacy` 与 `verify-talent` 的分区数/内联顺序/待开放文案断言同步更新。
  - 验证：`tools/verify-scout.js` **98 项全绿**（快照深拷贝与过期派生、己方实时、开局基线、精确/粗略概率与注入 rng、非法目标与资源不足不扣点、在途揭示、易主与势力隔离、旧档补默认、源码同源与产物内联顺序）；十套基线全 exit=0，单文件产物 490,266 chars；浏览器实测（800×600）：开局点成都显示「军情精确 · 第 1 日」，侦察面板两步选中成都并确认后扣 300 金 + 1 政令、日志出现「遣探马侦察 成都（−300 金，军情精确）」，刷新页面「继续作战」后情报与存档保留，调参台搜索「情报新鲜」命中「侦察 · 情报新鲜天数」。
  - **AI 侦察公平化实施记录（2026-12-28，改造项 #52）**：`ai.js` 新增 `intelOf` / `intelTarget` / `outlookOfIntel` / `aiScout`，扩张评分的战力预判把 `intelOf` 快照折成只读目标视图传给 `Military.assaultOutlook`（`military.js` 增可选第 6 参 `intelTgt`，守方公式单点不改），`threatsOf` 的邻境敌军与在途来攻改读情报，己方节点仍实时精确；情报陈旧时 `aiScout` 与玩家同走 `Command.issue('scout')` 刷新，复用三档精度与 `state.intel`，不新增状态与每日结算步。`tools/verify-wave6.js` 增分区 12 共 26 项，十三套全绿。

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
>
> **🔧 行军模型修订（2026-12-14）**：寻路从「BFS 最小跳数 + 每段固定 3 日」改为「**道路格数加权 Dijkstra + 天数由格数决定**」（`MILITARY.marchTilesPerDay = 1` 取代原 `marchDays = 3`）。
> - **动因**：实测襄阳→官渡按跳数选了 4 格的汝南而非 2 格的宛，两条同为 3 跳 9 日，实走距离差 30%。全图比对 hop-min 与 tile-min 路线有 **16 对不一致**（如晋阳→虎牢：4 跳 14 格 vs 5 跳 12 格），若保留固定每段天数会出现"更近却更久"的自相矛盾，故寻路代价与 ETA 必须同源。
> - **口径**：边权 = `GD.roadPath(a,b)` 折线格数（与行军虚线同一来源）；`routeLegs(path)` 给逐段天数、`routeDays(path)` 给全程天数，面板标注、敌关出发节点、`settleMarch` 的 ETA 与视图逐段插值全部改读这两个函数，清掉视图里 `(path.length - 1) * 3` 的硬编码。
> - **节奏影响**：26 条道路边格数 min 1 / max 6 / avg 2.88 ≈ 原固定 3 日，整体行军时长基本持平（balance-neutral），只修正"选路不优"。
> - **验证**：`tools/verify-military.js` 68 → **77 项**（新增加权寻路、逐段天数、ETA 同源、多段按格数插值断言）全 PASS；`tools/verify-wave4.js` 67 项全 PASS。操作口径同步在 `OPERATIONS.md` §0/§5.1/§5.3/§6.1。
- **风险**：行军中途目标易主 → 结算前重查 `army.toId` 归属，失效则原路返回并记日志；玩家 4× 快进连发多路兵 → army id 加序号防碰撞；`view-ui` 面板打开期间城池易主 → 渲染时以 `GS` 实时归属为准。

### Wave 3 · 人才与外交（M3）
- **目标**："招揽人才"落地为可玩闭环（40+ 武将池），关系值进入 AI 权重；不局限现有 12 立绘。
- **依赖**：Wave 0、2（战斗/经济需要武将加成接入）。
- **文件**：新增 `generals-data.js`、`systems/talent.js`、`systems/diplomacy.js`；改造 `game-state.js`（ generals 实例化）、`view-ui.js`（武将/外交面板）、`ai.js`；`build-index.js` 登记 3 模块。
- **步骤**：
  1. `generals-data.js`：建 40+ 武将静态图鉴（名单见 3.7 扩展方案）——12 位专属立绘 key 照旧，其余用 `general` + 势力换色；每位含五维/特技/相性/初始归属/role；`GameState.createInitialState()` 按模板实例化 `GS.generals`（填 `factionId`/`loyalty`/`age`，`cityId`/`post` 初始 null）。**校验脚本**：武将数 ≥40、五维在 30–100、`spriteKey` 都能解析。
  2. `talent.js`（规则见 3.7）：`recruitGeneral`（登用成功率按魅力/相性/忠诚/特技算，失败冷却 15 日，敌对势力在任将拒绝）、`appoint`（太守/军师/指挥，城池易主自动离任）；`CMD.register('talent', …)`，政令点 1。
  3. 五维接入：指挥官武力→`military.js` 出兵 `atk` 加成、统御→攻守系数；太守政治→`economy.js` 税收/开发；军师智力→科技/事件；魅力→征兵与登用率；特技按 tag 叠加。加成系数集中 `PARAMS.talent`，保证无武将时数值与当前基线一致（加成默认 0）。
  4. `diplomacy.js`：关系矩阵 + 宣战/停战/同盟/请求攻击，写回 `GS.factions[].relations`；同盟需关系达阈值，请求攻击复用 Wave 2 `attack` 走同一入口；`CMD.register('diplomacy', …)`。
  5. `view-ui.js`：城池面板加"武将"页（在野/在任列表、五维、登用与任命按钮，头像按 3.7 三级映射取 sprite）；加外交面板（关系一览、宣战/停战/同盟操作）；`build-index.js` 帮助面板去掉"招揽人才 ⛔ 后续开放"。
  6. `ai.js`（轻量接入）：AI 选攻击目标时对同盟/高关系势力降权或剔除、对宣战势力加权；本波次只接关系项，完整加权状态机留 Wave 6。
- **验收**：武将池 ≥40 且 12 专属立绘 + 其余通用换色均能正常显示；登用成功率随魅力/相性/忠诚变化、失败有冷却、敌对拒绝；任命后城池产出/出兵战力数值按五维变化、离任/易主自动清空；宣战/停战/同盟改变关系值与图标、结盟后 AI 不再攻击该势力；所有指令走 `Command.issue`、政令点不足拒绝；无武将任命时数值与 Wave 2 基线逐项一致。
- **风险**：40+ 武将数据量大易出错 → 校验脚本兜底（数量/五维范围/sprite 可解析）；通用立绘换色辨识度不足 → 用 role 色调 + 名牌区分，保证能分辨文臣武将；加成叠加致数值失衡 → 系数集中 `PARAMS.talent`，跑 30 日对照确认无任命时不偏离基线。
- **实施记录 · 子批① 武将池与登用任命（2026-12-17，逻辑层已落地，界面留子批②）**：
  > - **落点调整**：武将数据不新建 `generals-data.js`，直接扩 `game-config.js` 的 `GENERALS` 分区（§3.8 配置中心优先于本波步骤 1 的文件划分，避免"数据在 A、参数在 B"两处调参）；新增的只有 `js/systems/talent.js` 一个系统模块（`diplomacy.js` 留子批③）。
  > - **配置层**：`GENERALS` 由 12 位扩到 **44 位**（魏 12 / 蜀 12 / 吴 12 / 在野 8），每位含五维（30–100 真实值）、`kind`（lord/war/civil 决定换色）、`role`、`weapon`、`skill`、`loyalty`、`age`、`compat`、`home`（在野滞留地）；12 位已定版立绘沿用专属 `spriteKey`，其余 32 位一律 `general` 通用帧，像素资产零新增（原则 4）。新增第 22 分区 `TALENT`（`stats` 区间 / `posts`+`postLabels` 三职 / `recruit` 公式系数 / `goldTiers` 金费分档 / `skills` 15 项特技目录）；`DECREE.costs` 增 `appoint: 1`；`STARTING.stateVersion` 4→**5**（武将新增 `kind/role/weapon/compat/home/post/cityId/cooldownUntil` 与城池 `advisorId/commanderId`）。
  > - **`talent.js`**：`recruit`（登用，`CMD.register('talent')`）金费按五维总和分档、无论成败即付，成功率 `p = clamp(0.35 + 魅力差×0.01 + 相性 0.15 + 特技修正 − 忠诚×0.35 + 军师智力×0.10, 5%, 95%)`，命中即改 `factionId` 并触发 `first_general` 里程碑，落空进 15 日冷却；`appoint`（`CMD.register('appoint')`）一城三职、同职顶替、异职迁任、空 generalId 即解任；`releaseCity` 由 `military.captureCity` 在城破时调用，旧主三职清空但归属不变（失任不叛降）；`setRng(fn)` 供回归脚本跑确定序列；事件总线新增 `general:changed`。
  > - **同源约束**：`recruitChance` 返回逐项 `parts` 拆解，子批②的面板文案只能读该结果，不得在视图层另算；未任命（`post/cityId` 皆 null）时任何五维加成为 0，登用魅力也只在有武将时生效——`Economy.recruit` 既有「太守魅力→征兵上限」链路在无人任职时保持 Wave 2 基线 12,000。
  > - **验证**：新增 `tools/verify-talent.js`（**122 项**：池规模与唯一性、五维区间、立绘三级与图鉴一致、特技目录、在野 home 合法、状态实例化与读档补默认、v4 旧档拒绝、金费分档与公式复算、clamp 边界、相性/忠诚/军师三项方向性、成功与失败与冷却与敌对与金不足的扣费守恒、任命顶替迁任解任、太守魅力改征兵上限、易主离任、产物接线）；`verify-wave5.js` 与 `verify-siege.js` 的 `stateVersion` 断言按新结论改 4→5；六套既有基线 100 / 13 / 78 / 169 / 84 / 217 全 PASS。页面内（file:// 自包含产物）实测 `Talent` 与 `Command` 均已内联、console 无 error/warn，`createInitialState('wei')` 后登用吕布（率 55% · −1,800 金）成功、`first_general` 解锁、任命荀彧太守生效。
- **实施记录 · 子批② 五维接入与武将面板（2026-12-18，逻辑 + 面板已落地，外交留子批③）**：
  > - **加成单点**：§3.7 生效映射表的系数全部写进 `TALENT.effects`（12 项），算式全部写进 `talent.js` 的 `eff / atkMult / defMult / yieldMult / developMult / marchCap / adviceChance` 七函数；`military.js`、`economy.js`、`events.js`、`prototype.js` 一律**运行时取 `global.Talent`**，模块缺席或无人任命即退化为 1/0——因此接入点再多，未任命时的数值仍与 Wave 2/5 逐位一致（六套基线复跑 100 / 13 / 78 / 169 / 84 / 217 全 PASS 佐证）。特技主维命中时该项加成再 ×`skillBoost`，权重同样只在配置里（如张辽「武勇」抬武力项、荀彧「政通」抬政治项）。
  > - **带兵上限的取舍**：委任指挥后单路带兵 = `marchCapBase + 统御×marchCapCommand`（统御 89 → 27,800），**不设指挥则不限兵力但完全无武将加成**——这是可选权衡而非隐藏惩罚，出兵面板即时显示上限与战力倍率（`Military.marchCapOf` 与 `march()` 校验同一数），超限文案给出改任/解任/分路三条出路。
  > - **预判与结算同源**：`defenseOf` 返回值新增 `mult`，`reliefOutlook` 的推演副本携带 `commanderId`、攻方副本携带 `generalId`、斜率乘守将倍率，`assaultOutlook` 返回 `mult/defMult`——围城驰援与出兵面板看到的战力比就是 `settleSiege` 将用的数（校验用同一围城实测：任指挥需增兵 3,181 vs 未任命 5,626）。
  > - **军师贤策**：旬事件不再一律按默认了结。`EVENTS.advice` 给折算权重（民心 / 产出修正幅度×持续日 / 耗金），`Events.optionScore→bestIndex→advice→advisedIndex` 定「贤策」与采纳率 `adviceFloor + 智力/100×eventAdvice`；托管、逾期、全部忽略与 AI 分支走掷骰采纳，**玩家手动处置始终自己选**。弹窗的建议徽标与页脚采纳率读同一个 `Events.advice`。
  > - **面板**：`view-ui.js` 新增招揽两页（任命三职 / 登用武将，视图态 `talentTab` 不入存档）——候选按各职主维降序取前 6、现任名牌点即解任、在他职者显示「迁任（现 X 职）」；登用页按「本城滞留 → 其他在野 → 别部在任」排序，按钮尾串直接读 `Talent.recruitChance/canRecruit` 结果（含冷却到第几日）。武将以 `PA.makeCanvas(spriteKey, 2, faction)` 画像素头像（在野将用 `other` 换色，资产零新增），城池信息卡新增「在任」行。`OPS.talent` 转 `enable: true`，帮助面板新增「人才 · 招揽」6 条与战斗公式两行的倍率说明，全部数值由配置派生。
  > - **踩坑两处**：① `captureCity` 里 `TL.releaseCity(tgt, state)` 的 `state` 在该函数作用域不存在（严格模式 ReferenceError），只因旧回归从不真跑破城链路而漏网——修为 `GS.getState()`，并给校验补**真实执行**的破城用例；② 视图层面板标题用 `city.name` 取到 `undefined`（`currentSource()` 对城池返回的是无 name 的动态对象），统一改走 `Military.nodeName(city.id)`，与其余面板同源。
  > - **验证**：`tools/verify-talent.js` 由 122 项扩到 **199 项**（新增出兵战力与带兵上限、守军战力与驰援预判同源、太守政治→产出与开发、军师贤策→旬事件采纳、呈现层与算式同源五节，外加破城实链路与产物接线补断言）；`tools/build-index.js` 移除两个未使用派生变量；页面内 file:// 实测：任命张辽为指挥后出兵面板显示「本路带兵上限 27,800，战力 ×1.44」且 `input[max]=27800`、登用张燕扣 1,800 金并入麾下 13 将、事件弹窗「免税招徕」带「军师司马懿建议」且页脚采纳率 88%、玩家点选后民心 70→74、20 个头像 canvas 均有实像素、console 无 error/warn。

- **实施记录 · 子批③ 外交 + AI 用人（2026-12-18，Wave 3 整波收口）**：
  > - **落点**：新增 `js/systems/diplomacy.js`（关系读写 + 五种动作 + 两个被动钩子，Node 可直接 require）、第 23 分区 `DIPLOMACY`、外交面板（`view-ui.js` 的 `dipSection`）与 `tools/verify-diplomacy.js`；`OPS.diplomacy` 转 `enable: true`、`WAVE_TEXT` 清空为 `{}`（未开放只剩侦察，走 `OPS.hint`）；`build-index.js` 内联模块 16 → **17 个 JS**。
  > - **两处对计划的有意偏差**：① **动作多一个「赠礼」**——§3.7 原列宣战/停战/同盟/请兵四种，但关系只有下行通道时同盟线永远不可达，故补 `gift`（800 金 +12）作为**唯一上行通道**，面板与 AI 共用 `availableActions`；② **不升 `stateVersion`（保持 v5）**——`relations`/`truces`/`aiFocus` 挂在既有 `factions[]` 上，由 `restoreState` 按 `DIPLOMACY.init` 回填双向基线，好处是 Wave 3 子批①② 的旧档仍能续玩（原计划升 v6 会让上一版存档集体置灰，代价大于收益），代价是旧档外交态势回到开局基线。
  > - **状态派生而非记账**：交兵 = `rel ≤ warBelow(−50)`、同盟 = `rel ≥ allySet(80)`、停战 = `truces[对手] > clock.day`，读取时判定，**不新增每日结算步骤**（§3.4 的 11 步链一步不变）、不存标志位；`allyMin(50)` 只做「可请盟」门槛，光靠赠礼堆到 80 以上同样算同盟——首版误把 `allyMin` 当同盟态阈值，导致「刚赠到 50 就显示同盟、结盟按钮反而拒绝」，已在配置注释、面板 hint 与帮助文案三处写清。
  > - **改状态仍只经 Command**：`CMD.register('diplomacy', …)` 单指令多动作（政令点 1，`DECREE.costs.diplomacy` 早已有值），金币在动作内部即时付，且**失败既不扣点也不扣金**（`Command.issue` 见 `ok:false` 直接返回）；本模块自身不碰政令点。
  > - **钩子单点收口**：`military.captureCity` 与关隘占领分支调 `Diplomacy.onCapture`（中立关 `defPOwner === null` 不触发），`talent.recruit` 成功且原主非空才调 `onPoach`；军事层与人才层一律不再自行写 `relations[...] =`，避免"两处改关系"漂移。背盟不是一条指令，而是「打盟友的城」这个动作本身——`onCapture` 一步打到 `betraySet(−90)`。
  > - **AI 接入两处**：扩张期目标由均匀随机改 `pickDipTarget` 加权抽取（`aiWeight` 同盟 ×0 直接出池 / 停战 ×0.35 / 中立 ×1 / 交兵 ×1.6，`aiFocus` 势力再 ×`focusBoost` 1.5；全 0 则按 `AI.noTargetCooldown` 冷却，绝不硬打盟约；`Diplomacy` 缺席时回退旧随机以保持向后兼容），发展期新增 `aiUseTalent`（在野将按五维总和打分、滞留地在自家 +100，走同一 `Command.issue('talent')`，登到手后主维 ≥ `AI.talentStatMin`=80 才补一个空缺职位）。踩坑：`aiWeight` 键名首版写 `atWar` 而 `statusOf` 返回 `war`，权重恒回退 neutral——校验补「键集合与状态名一致」断言。
  > - **面板与呈现同源**：外交是势力级入口，`opButton` 对 `diplomacy` 放宽 `isPlayer` 判定（不必选中城池，进对局即可点开）；每行行首势力旗复用 `view-ui.mountSprites`（`PixelArt.SPRITES` 无 `flag` 键，一律走 `PixelAnim` 首帧按势力主色染色，与 HUD/结算旗同源），状态标签四色与 `.dip-tag.is-*` 一套 CSS 类，按钮清单直接读 `DP.availableActions` + `DP.PARAMS` 门槛与价目，置灰原因写在按钮文案里；新增 CSS 只在 `prototype.css` 加 `.dip-*` 若干类，像素资产零改动。
  > - **即时存档**：新增 `diplomacy:changed` 监听，只在**玩家参与的 war/truce/alliance/request** 落盘（`自动存档（外交变故）`）；赠礼与 AI 之间的起伏不单独落盘，避免小动作刷满存档；`capture`/`poach` 随既有的城池易主触发点保存。
  > - **帮助与文档同源**：`build-index.js` 帮助新增「外交 · 邦交态势（操作栏第 8 项）」6 条（三态阈值、五种动作与金费、背盟代价、AI 权重、人才联动、AI 用人），操作栏一览改 `外交 ✅ 宣战 / 停战 / 赠礼 / 结盟 / 请兵（势力级，不必选中城池）`、开篇段落与待开放清单同步；文案口径经页面内取证修正一处——外交帮助原写「金费无论成败即付」（沿用登用口径），实际是生效才扣，已改并加断言防回归。
  > - **验证**：新增 `tools/verify-diplomacy.js` **177 项**（配置层与键集合、开局双向矩阵、非法入参与指令入口、五种动作成功/失败/守恒、背盟宣战、夺城与挖角钩子、与人才敌对联动、AI 加权与用人、存档不升版与旧档补默认与往返、**连推 60 日结算关系逐位零漂移**、面板与构建接线的源码+产物断言）；`verify-talent.js` 三处旧断言按收口改口径（配置分区 22→23、外交操作栏已开放、产物帮助外交 ✅）；八套基线全绿 **100 / 13 / 87 / 169 / 84 / 217 / 199 / 177**，产物 369,509 chars。页面内 file:// 实测（结构 + 像素 + 状态三层取证）：操作栏 `diplomacy` 在未选城池时即亮起且其余项灰显、面板两行势力旗 canvas 采样到各自主色（蜀 53,107,70 / 吴 181,64,44）、宣战→关系 −70 且按钮只剩「停战」→议和 −1,500 金关系回 0 且停战余 40 日、赠礼 5 次 0→72 双向同值、结盟定为 80 且 `attackWeight` 归 0、请兵 toast「蜀 允诺出兵 吴（第 18 日前）」并写入 `aiFocus`、`onCapture` 一步 −90 且状态转交兵、金不足按钮虚线置灰且强点不扣款不扣点、存档 `version: 5` 内 `relations.wei.shu = 80` 读档原样恢复；连推 14 日 AI 无任何「蜀→魏」来攻（`allyAttackLogs` 为空，蜀改取中立城 西陵），魏由 9 城扩到 9 城、蜀 4 城未失。

- **呈现补丁 · 招揽面板两步交互与竖排名牌（2026-12-19，OPERATIONS §4.5 v1.24）**：玩家反馈武将行信息过密（一行塞头像+姓名+五维串+特技+率+金费），窄面板里既读不清又挤掉候选数量。改法是把**行收成竖排名牌**（32px 头像在上、姓名居中排在下方，一行容 5 位、三字名不换行），其余文本原样合成一份 `tip`，同时挂到 `title`（PC 悬浮）与点开后的 `.gen-detail` 详情块（手机无悬浮），下令改由详情块内的确认按钮经 `genPlan → Command.issue('appoint'/'talent')` 进入——指令入口、参数与消耗一字未改，只是把「选中」与「下令」拆成两步。取舍：① 展开态 `genSel` 与 `talentTab` 同属视图态，**不入 `GameState`、不进存档**，翻页/换城/换面板一律收起，避免"读档后停在别人的详情上"；② 不新增第二套文案与算式，登用率仍取 `Talent.recruitChance(st, f, g, city)`，五维串仍读 `CFG.TALENT.statKeys/statShorts`；③ 旧的 `data-general` / `data-post` 一步直发入参键随之删净（不留兼容分支）。落点：`view-ui.js` 新增 `genBtn / genDetail / genPlan` 三个 helper 并重写 `appointSection / recruitSection` 与面板 hint、`onOpsClick` 补 `data-gen`（切换展开）与 `data-confirm`（发令）两条分支且排在通用 `data-act` 之前；`prototype.css` 把 `.od-btn.gen-btn` 改 `flex-direction: column` 居中排布（`.gen-face` 去右距、`min-width: 46px` 让同名宽统一格宽），`.gen-detail / .gd-tip / .gd-acts / .gd-ok` 沿用 `.od-pick` 的整行独占口径（`width:100% + clear:both`）并在 `#stage.force-landscape` 与小屏 media 同步收到 9px；`tools/build-index.js` 帮助「登用/任命」两条改两步口径。验证：`verify-talent.js` 199 → **207 项**（按钮正文无五维串、`statLine` 只出现在 tip 行、两步发令同源、`genSel` 视图态且不入 `game-state.js`、旧键删净、详情块样式随横屏收紧、名牌竖排且头像无右距、帮助与面板同口径），八套基线全绿 **100 / 39 / 87 / 169 / 84 / 220 / 207 / 177**，产物 372,657 → **375,488 chars**。页面内 file:// 实测（无障碍树 + 真实点击，选蜀 → 汉中）：18 行 `button` 名全为两三字姓名、`description` 才是 `太守：诸葛亮 武38 统88 智100 政95 魅92 · 神算 · 主维政治 95`；Range 逐节点量得姓名文本顶 = 头像底 + 2px、单行不折，格宽统一 48px、一行 5 位；点行后 `.gen-detail` 出现在该行下方且未发令（`governorId` 仍 null），按确认才 `诸葛亮 出任 汉中 太守`、政令点 10→9、金产出倍率 1.000→1.285、展开态自动收起；登用页点张鲁看 `率 40% · 1,800 金`、确认后婉拒（−1,800 金、冷却至第 16 日），该行随即 `is-off` 置灰且确认按钮 `disabled`、串尾改写成 `冷却至第 16 日`；翻页即收起，桌面卡片 `scrollWidth 275 ≤ 294`、加 `force-landscape` 后 `240 ≤ 244` 不撑破。截图受限于 Browser 面板未开（`NATIVE_BROWSER_VIEWPORT_UNAVAILABLE`），像素级观感未经图片取证。本轮**未 commit、未 push**。
  - **同轮再补 · 详情块靠左插行与页签气口（2026-12-19）**：玩家第二轮反馈「任命三职/登用武将跟下面文字太近」「点击人像在下面靠左展示、同一行其他人像保持」，做法是照搬出兵面板 `positionPick()` 的整行独占口径新增 `positionGenDetail()`——按 `offsetTop` 找被点名牌所在行的最后一个 `BUTTON`，把 `.gen-detail` 插到它之后（块级元素自然排该行正下方、左对齐撑满容器）；实测首轮发现详情块自身的整行宽度会把同行后续名牌挤到下一行（只量到被点前面的两位），故**量行前先 `removeChild(det)` 脱流**再复位，末尾无兄弟时 `appendChild`；页签行与下方内容的间距补 7px：先按 `.od-group:first-child` 给组标题加 `margin-top`，玩家第三轮反馈「登用武将 距离下方人像太近」才发现该选择器只覆盖任命页（登用页首行直接是武将名牌），改挂到 `.od-btns + .od-targets { padding-top: 7px }` 容器上让两页同口径（该选择器只命中招揽面板：出兵与攻打面板的列表容器是 `.od-btns.od-targets` 同一元素、外交面板的 `.od-targets` 前兄弟是 `.od-title`，实测两页间距均 7px 且出兵/外交仍 5px 不变）。验证：`verify-talent.js` 207 → **208 项**（该条同时断言脱流、量行、两种复位分支、调用顺序 `positionGenDetail() → positionPick()` 与 CSS 气口），八套基线 **100 / 39 / 87 / 169 / 84 / 220 / 208 / 177** 全绿，产物 **376,522 chars**（本轮登用页间距修正后）。页面内实测（选蜀 → 汉中）：页签行底到下方首行间距任命页 **7px**、登用页 **7px**（首行分别是组标题与武将名牌），出兵与攻打、外交面板的 `.od-targets` 仍 `padding-top: 0`、间距 5px 不变；任命页点第 3 位（庞统）→ 详情块落在 `刘备` 之后（top 67），同行 5 位仍 `offsetTop 0` 原地不动、次行 `法正` 顺移 147；点次行唯一 `法正` → 详情块在其后（top 131）；登用页点次行 `吕布` → 详情块排在同行末位 `刘璋` 之后（top 131）且 `scrollWidth 255 = clientWidth 255`、相对容器左偏移 0；加 `force-landscape` 后 `offsetWidth 224 = 容器 224`、`offsetLeft 0`（`getBoundingClientRect` 因 stage 90° 旋转失真，取未变换的 offset 系列）；确认发令链路未变：任命庞统 → toast「庞统 出任 汉中 太守」、政令点 10→9、详情自动收起。本轮**未 commit、未 push**（界面与产物刀 `8918f43`、文档与校验刀 `eee3274`，均已入库未推送）。
  - **同轮再补 · 在任角标（2026-12-19，OPERATIONS §4.5 v1.25）**：玩家第四轮反馈「任命人员后，人员头像没有明显变化，只在上面文字显示任命」——任命状态原先只体现在组头 `现任 某某` 与城池信息卡「在任」标签（`prototype.js` 的 `ic-tag st-post`），18 枚名牌长得一模一样，扫一眼分不出谁已上任。做法是在头像右上角压一枚单字职务角标并把现任名牌整块强化：**金底墨字 + 名牌描金 + 姓名加粗 + 底色转沙**＝本城现任，**灰底白字**＝他城已任（点确认即迁任）。取舍：① 单字进 `CFG.TALENT.postBadges`（太守 `守` / 军师 `军` / 指挥 `督`，与两字 `postLabels` 逐职不同字以免悬浮串与角标混读），面板 hint、帮助层「任命」条目、`postMark()` 全从这份配置取，视图层不出现写死的职务字；② 角标用绝对定位的 `<em>` 塞进 `.gen-face`（`mountFaces` 在其后 `appendChild` canvas），不参与 flex 排布，故名牌宽度仍 48px、一行仍容 5 位、详情插行的量行逻辑（`offsetTop` 找同行末位 `BUTTON`）不受影响；③ 任职态由调用点显式传 `tone`（`post` / `away`）而非从 HTML 反推，`genBtn` 据此决定是否加 `is-post`。落点：`game-config.js` TALENT 分区加 `postBadges`、`view-ui.js` 的 `faceTag(g, inner)` / 新增 `postMark(g, tone)` / `genBtn(key, g, tip, off, tone)` 与三处调用点（现任 `post`、候选 `away`、登用 `away`）+ 面板 hint 补角标含义、`prototype.css` 加 `.gen-post` / `.gen-post.is-away` / `.od-btn.gen-btn.is-post` 并在 `#stage.force-landscape` 与小屏 media 收到 8px、`tools/build-index.js` 派生 `POST_BADGES` 写进帮助。验证：`verify-talent.js` 208 → **214 项**（角标齐备且与标签不同字、单字一律取配置、三个调用点带任职态、样式随横屏与小屏收紧、面板 hint 与帮助同口径），八套基线 **100 / 39 / 87 / 169 / 84 / 220 / 214 / 177** 全绿，产物 **378,156 chars**。页面内 file:// 实测（选蜀 → 汉中，Browser 面板本轮可用，含元素级截图取证）：任命 庞统 为太守后 `.gen-btn.is-post` 计 1、`.gen-post` 计 2，太守组首行 庞统 带金底「守」且边框转金、姓名加粗，军师组的 庞统 带灰底「守 is-away」，无障碍名 `button "守 庞统"` 且 `description` 仍写 `迁任（现 汉中太守）`；解任后 `governorId` 归 null、`.gen-post` 与 `.is-post` 同时清零（呈现随状态同源）；几何：名牌 `offsetWidth 48` 不变、角标完全落在名牌框内（桌面 inset 左 29 / 右 4 / 上 3px）、卡片 `scrollWidth 265 ≤ clientWidth 265`、横屏 `225 ≤ 225` 且角标字号 8px；详情块插行仍正确（`offsetWidth 245 = 容器 245`、`offsetLeft 0`）。本轮**未 commit、未 push**。
  - **同轮再补 · 归属分层第一刀 主公口径（2026-12-19，OPERATIONS §4.5 v1.26）**：玩家问「人员归属与在野按实际三国分配哪种合适、三国是否缺主公角色」，审计结论是**不缺角色、缺机制**——`kind: 'lord'` 只被 `view-ui.js` 的头像描金读过，`js/systems/` 全层零引用，于是第一天就能挖走曹操（他 `post=null`，连「交恶不放在任将」那道门都不过），也能把刘备派去当太守，且君主被挖对势力存续毫无影响；吴还因 孙策 与 孙权 同为 `lord` 而双主。做法（不新增像素资产、不升 `stateVersion`）：① `game-config.js` 在 GENERALS 之后**派生** `LORDS`（阵营里 `kind='lord'` 的唯一那位，0 位或多位即落 `null` 交由校验判负，绝不静默取首个——双主问题因此会自己暴露），挂进 `TALENT.lords`；② `talent.js` 新增 `lordOf(factionId, state)` 与 `isLord(g)` 作唯一判定，`canRecruit` 在「已在我方麾下」之后拦别邦之主、`appoint` 在「非本势力」之后拦本邦之主出任职务，两条都在扣费扣点之前返回（守恒不受影响），并随 `global.Talent` 导出；③ `view-ui.js` 的 `appointSection` 与 `recruitSection` 各加 `!T.isLord(g)` 过滤（登用页 8 个名额本就被在野占满，列出只会是永久置灰的废行），面板 hint 尾串与 `build-index.js` 帮助层新增「主公」条的姓名都经 `lordOf` / `TA.lords` 派生，界面不硬编码三主；④ 判定用**开局法定**而非「当下 kind」，所以在野诸侯 刘璋 被登用后 `factionId` 虽改但不在 `lords` 表内 → 仍按普通武将可任三职（否则招来的诸侯会变成不能用的人）。数据对齐两处：**孙策** `kind: 'lord' → 'war'`（200 年即卒、此后吴主为孙权，角色「霸王」与专属立绘保留），**韩遂 / 公孙度** 的 `home` 置 `null`（凉州·金城与辽东不在 18 城图内，原写 长安 / 济南 属地理硬伤），界面「在野」标签与 AI 寻访对 null 天然兼容（`cityById(null)` 为空即退化为任意己方城出使）。基线口径同时收紧并写进配置注释与 §3.7：人物取**汉末群像**，典韦（197 殁）·吕布（198 殁）保留作可招之将是有意游戏化，不再逐个争年份。新发现的呈现缺陷记档不动：在野恒 8 位且排序在前把 `slice(0, 8)` 占满，**别部在任将永远进不了登用面板**，帮助层的「挖角」实际只有 AI 路径可达——分组配额改法随第二刀（在野池重划 贤才/群雄/诸侯 + 诸侯夺城降附）一并处理，且必须以先修 §3.7 遗留的招揽归属 P0（登用不清原职、同职迁任不清旧引用）为前提，否则新增的降附路径会把同一缺陷再复制一遍。验证：`verify-talent.js` 214 → **238 项**（lords 派生唯一且值与池一致、阵营 lord 恰为三主、在野诸侯不算邦主、home 空值白名单与"多数有滞留地"、逻辑层 `isLord` 单点定义两处引用、登用/任命各拦一次且被拒不扣金与政令点、界面两处过滤、talent 与 view 不硬编码三主 id、帮助层与产物同源、产物内联 `lords: LORDS`），八套基线 **100 / 39 / 87 / 169 / 84 / 220 / 238 / 177** 全绿，产物 **380,578 chars**。页面内 file:// 实测：选魏 → 洛阳 → 招揽，任命三组 18 枚名牌不含 曹操，登用页 8 位全为在野且 韩遂 / 公孙度 串中只标「在野」（余六位仍标「在野·某城」），hint 尾串「三家之主（曹操 / 刘备 / 孙权）各守其国，不列登用、不出任三职」；选蜀 → 汉中 → 任命，太守组 `诸葛亮,马良,庞统,糜竺,法正,关羽` 不含 刘备；帮助层「主公」条与「挖角」条边界文案均已按新口径渲染。本轮**未 commit、未 push**。
  - **同轮再补 · 麾下名册页与归属改写引用清理（2026-12-19，OPERATIONS §4.5 v1.27）**：玩家问「登用后的武将为何消失了」，Node 复算定位到**两个独立成因**：其一**是正确行为叠加呈现缺口**——登用成功把 `factionId` 改成本邦后，任命页与登用页的 `g.factionId !== f.id` 过滤让他立刻出列（本该如此），但任命页每职只按主维 `slice(0, 6)` 列人，弱将三职全落榜，而 `factionGenerals` 全名单在界面上**只以 hint 里的「麾下 N 将」计数出现、没有任何名册视图**，于是视觉上蒸发（实测开局魏 麾下 12，把 8 位在野全登用后 麾下 20，其中 吕布 / 张燕 / 韩遂 / 刘璋 / 公孙度 5 位在太守·军师·指挥三页全不可见）；其二**是真缺陷**——`recruit` 挖角在任将时只改写 `factionId`、不清 `post/cityId`，原城的 `<post>Id` 字段仍指向他（实测挖 关羽 后 `成都 commanderId === 'guanyu'` 而人已属魏），同一人同时挂在敌城在任名单；顺带查出迁任路径的 `if (g.post && g.cityId && g.post !== post)` 前置条件让「同职跨城迁任」跳过清理，会把同一人同时写进两城同一个槽。修法：① `talent.js` 新增 **`unpost(g)` 单点**——本模块唯一写空 `post/cityId` 的地方，摘武将自身职务时用 `GS.cityById(g.cityId)` 一并清掉原城字段引用（因此 stale `cityId` 也能自愈），解任 / 迁任 / 挖角来投 / `releaseCity` 城池易主四条路径全部改走它，迁任那段带前置条件的旧块删除、一律先 `unpost(g)` 再写新槽，`recruit` 成功分支摘职前先记下 `wasPost/wasCity`，播报补「同时卸任 某城某职，可在「麾下」页重新任用」并在返回体带 `unposted`、给原城发 `city:changed` 重绘；② `view-ui.js` 招揽面板加第 3 个页签 **`roster`「麾下 N」**，`rosterSection` 按 本城在任 / 他城在任 / 未任命 三组列全本邦武将（含主公，组内五维总和降序），行键 `rs:<gid>`、任命确认键复用 `ap:<post>:<gid>`、解任新增 `up:<gid>` 并在 `genPlan` 里按**武将自身** `post/cityId` 发令（故可跨城解任）；详情块拆出 **`genActs(key, tip, acts)`** 多令版本，`genDetail` 退化为它的单令特例，HTML 结构与类名不变所以 **CSS 零改动**、`positionGenDetail()` 插行口径不变、像素资产零新增；主公行仍走 `var lord = T.isLord(g)` 只给 tip 不给按钮，故界面 `!T.isLord(g)` 取反过滤计数仍是 2 处不变；③ 候选名额入配置：`CFG.TALENT.appointTop: 6` / `recruitTop: 8`，面板 `slice` 与帮助层 `POST_CAND_TOP` 同读这两个数，面板 hint 补句说明「任命页只列主维前 N 人，落选者（含刚登用回来的）在「麾下 N」页全列并就地任用」——呈现与逻辑同源，杜绝文案里第二个裸数字。验证：`verify-talent.js` 238 → **265 项**（同职跨城不双挂、`unpost` 返回值与幂等、挖角后原城槽清空且武将职务驻地清空、全图城池槽位与武将任职互校无残留、归属只此一家、登用播报正则含卸任原职与去处、逻辑层 `\.post = null` 恰 1 处且 `unpost` 已导出、界面三页签与 `rosterSection` 读 `factionGenerals`、`genActs` 单点、名额读配置、产物内联同源），八套基线 **100 / 39 / 87 / 169 / 84 / 220 / 265 / 177** 全绿，产物 **380,578 → 384,425 chars**。页面内 file:// 实测：三页签齐（`roster` 显示「麾下 12」）、名册三组 13 行含 曹操 且主公行按钮为空、司马懿行三枚任命入口、就地任太守后组变「本城在任（1）/未任命（11）」金底「守」徽标出现政令点 10→9；**张燕** 登用后 `post=null cityId=null home=jinyang`、任命页前 6 仍不可见但名册可见可任用、页签改口「麾下 13」；切 **长安** 后司马懿显示「他城在任」并多出 `解任现职`，点任太守得 `changanGov=simayi, luoyangGov=null`（旧写法必双挂），跨城解任摘掉洛阳指挥 张燕 → `luoyangCmd=null`；竖屏三页签一行排下无裁切。仍未修：id 39（登用页 `recruitTop` 被在野 8 位占满，别部在任永远进不了面板，本轮只把数字入配置未动配额），名册页只解决**己方可见性**；第二刀（在野池 贤才/群雄/诸侯 重划 + 诸侯夺城降附）未开工，但其前置 P0 引用清理已在本轮落地。本轮**未 commit、未 push**。
  - **同轮再补 · 归属分层第二刀（2026-12-19，OPERATIONS §4.5 / §14 v1.28）**：把「在野」从混装池改成有依据的四层并接上夺城入口，顺带收口两把小刀。**配置层**：`GENERALS` 里 `faction==='other' && kind==='lord'` 派生成 `TALENT.nobles`（`id → home`，实测 `{zhanglu: hanzhong, liuzhang: chengdu}`，home 缺失即落 null 交校验判负，与 `lords` 同一原则、不另写名单）；`recruitTop: 8` 退役，换 `tiers: [sage, warlord, noble, serving]` + `tierLabels` + `tierNotes` + `recruitGroups: {sage:4, warlord:4, noble:2, serving:6}`；`recruit` 补 `surrenderLoyalty: 45` 与 `compatLoyalty: 10`（原先 recruit 里写着裸 `10`）。**人才层**：`tierOf(g)` 作唯一分档点（`factionId` 非空 → serving，其次查 `nobles`，再按 `kind` 分 sage/warlord），`canRecruit` 在主公拦截之后拒绝诸侯并给出「破其城则举城降附」，新增 `surrenderNobles(city, state)` 单点让据该城的诸侯改附夺方（忠诚 45、相性契合 +10、清冷却、幂等），`unpost(g)` 扩成 `unpost(g, state)` 并配 `cityIn(id, state)`——摘职只动传入的那份状态，四条改写路径调用点全部显式传 state。**军事层**：`captureCity` 在 `releaseCity` 之后调降附，降附句插在「版图变更」之前与破城共用一条战报（战报上限 12 行，另占一行会把关键情报挤掉），降附不经 `Command` 故不必再花政令点。**呈现层**：`recruitSection` 按 `tiers` 四组各取 `recruitGroups` 名额、组标题写「列 N / 共 M」、诸侯照列但整行 `is-off` 且拒绝原因直接用 `chk.msg`（呈现与逻辑同源）、底部补一条由四表派生的分层说明；`tools/build-index.js` 帮助层新增「归属分层」条目并把「挖角」条的裸 `+10` 改读 `TR.compatLoyalty`；`talent.factionName` 与 `view-ui.facName` 原先都读像素表 `PA.FACTIONS`（配色与名单双源），改由 `CFG.FACTIONS` 派生。**AI 侧零改动**：`prototype.js` 寻访本就走 `TL.freeGenerals` + `TL.canRecruit`，诸侯被拦即自然不挖。**验证**：`tools/verify-talent.js` 265 → **331 项**（新增第 13 节 66 条：nobles 派生唯一且 home 在城池表内、tiers/labels/notes/groups 四表同键、tierOf 六例、诸侯被拒不扣金与政令点、降附归属 + 忠诚 45/55 + 幂等 + 随城改附、真跑夺成都的降附与战报句序、`unpost` 只动传入副本不污染实时状态、登用页分组与置灰同源、势力名单源单点、产物内联），旧 `recruitTop` 两条断言同步改写；八套基线 **100 / 39 / 87 / 169 / 84 / 220 / 331 / 177** 全 exit=0，产物 **389,971 chars**。**页面取证**：（选魏 → 许昌）登用页四组标题为 `贤才（列 2 / 共 2）/ 群雄（列 4 / 共 4）/ 诸侯（列 2 / 共 2）/ 别部在任（列 6 / 共 22）`——别部入口就此打开（id 39 解），张鲁 / 刘璋 名牌 `is-off`、悬浮串 `诸侯·据 汉中 · …破其城则举城降附`、点开后确认按钮 `disabled` 且 label 即拒绝原因；（选蜀 → 汉中）暂改 成都 归属吴再实跑 `march → settleMarch`，战报 `第 4 日 · 蜀 攻下 成都（原属 吴），刘璋 举城降附 蜀，版图变更！`，`liuzhang` 变 `shu / 忠诚 55 / tier serving`、成都三槽全空无残留，「麾下 13」页「未任命」组可见 刘璋 并给 太守/军师/指挥 三入口，按确认即写入 `chengdu.governorId=liuzhang`，登用页诸侯组随之缩为「列 1 / 共 1」只剩 张鲁。仍留后续：武将池扩到 40+ 之后的分层再平衡、Wave 6（AI 加权 / 难度 / 科技）。本轮**未 commit、未 push**。
  - **同轮修正 · 诸侯放行例外（2026-12-19，OPERATIONS §4.5 / §14 v1.28）**：玩家实玩（选蜀 → 汉中）反馈「张鲁 据 汉中 为诸侯，不可登用；破其城则举城降附 是啥意思」，复算 `CITY_DEFS` 确认这是第二刀留下的**死锁**而非文案问题：汉中 与 成都 开局即 `owner: 'shu'`，而 `NOBLES` 由 `home` 派生成 张鲁→汉中 / 刘璋→成都，`canRecruit` 的诸侯拦截又不看归属——蜀（含蜀的 AI）要"破其城"只能破自己的城，两位诸侯对蜀永久不可达，在野 8 人实际只及 6；同时面板写「诸侯·据 汉中」而地图显示汉中是蜀城（带蜀的太守），呈现与逻辑打架。**最小改法**（不动地图、不动开局归属、不动终局判定）：`talent.js` 新增 `seatHeldBy(g, factionId, state)`（内部走既有 `cityIn`）作这条归属判定的唯一出处并导出，拦截改为 `isNoble(g) && !seatHeldBy(g, faction.id, state)`——城已归我方即退回普通登用（忠诚自然走 `joinLoyalty` 而非降附 45），仍归他邦照旧拦；`tierOf` 不改（身份仍是诸侯，只是入口切换），故放行后仍列在诸侯组、登用成功才转 serving。同源三处：`view-ui.recruitSection` 名牌分写「诸侯·据 某城」/「诸侯·某城 已归本邦」（读 `seatHeldBy`，不自行比 `owner`），`CFG.TALENT.tierNotes.noble` 补例外，`build-index.js` 帮助层「归属分层」条目改为直接抄 `tierNotes`（`TIER_NOTES` 派生，删掉原先复述的第二遍规则）且「主公」条改口「以破城降附为主入口，仅当该城已归我邦时才退回普通登用」；`tierNotes` 内部改用顿号断句以免与 `join(' · ')` 的分隔符打架。**验证**：`verify-talent.js` 331 → **350 项**（蜀视角 `seatHeldBy` 命中/魏视角不命中/非诸侯恒 false/不传 state 取实时、放行不改 `tierOf`、实跑登用张鲁成行且忠诚 65 转 serving、每邦可及在野数 **蜀 8 / 魏 6 / 吴 6** 的死锁消除断言、四条同源判定与产物内联），八套基线 **100 / 39 / 87 / 169 / 84 / 220 / 350 / 177** 全 exit=0，产物 **390,714 chars**。**页面取证**：（选蜀 → 汉中）张鲁/刘璋 两行 `off:false`、名牌「诸侯·汉中 已归本邦」、确认键「登用 张鲁（1,800 金）」可用，实跑后 `factionId=shu / 忠诚 65 / tier serving`、诸侯组缩为「列 1 / 共 1」；（选魏 → 长安）两行恢复 `is-off` 且原因仍是「破其城则举城降附」，说明敌邦入口未被削弱。彻底方案（给诸侯一座真不属于三家的中立城，如 辽东/襄平）需动城池表、AI 目标与城数胜利判定，留作后续独立一刀。本轮**未 commit、未 push**。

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

> **✅ 实施记录（2026-12-14）**：Wave 4 已完成并通过验收（Node 67 项 + 既有 68 项出兵回归全 PASS + 浏览器端到端实测）。
> - **实际落点**：新增 `js/storage.js`（对外命名空间 `GameSave`，避免覆盖浏览器原生 `window.Storage`：`save/load/clear/readMeta/exists/setBackend`；只写 `{ version, savedAt, state }`，log 截断到 `STORAGE.saveLogCap=12`；版本不符或结构缺失返回 `{ok:false, reason}` 且**不改运行状态**；后端可注入，Node 用内存对象复用同一套逻辑）；新增 `js/systems/victory.js`（纯函数 `Victory.evaluate()`：一统 → `victory/unify`、领地尽失 → `defeat/eliminated`、`dayLimit=365` 到期按城池数 → `victory|defeat/daylimit`，已终局原样返回 `reason:'ended'`，判定顺序与参数来自 `CFG.VICTORY`）；`game-config.js` 新增 `STORAGE` / `VICTORY` 两分区；`game-state.js` 加 `createInitialState(playerFactionId)`（选谁谁为玩家）与 `restoreState(raw)`（补默认字段，非法返回 null）；`prototype.js` 拆 `wire()`（DOM 监听/视图订阅/`Clock.start` 一次性装配）与 `boot()`（每局重置），新增 `applyLoadedState()`、`checkVictoryHook()`（判定 + 覆灭播报 + 每 30 日定时存）、`autoSave()`、`endGame()`（冻结时间 → 终局存 → `emit('game:over')`），并在模块作用域订阅 `city:changed`/`pass:changed` 做城池·关隘易主即时存；`view-ui.js` 承载主菜单（新游戏选势力 / 继续 / 操作说明 / 删除存档）与终局结算层（`#resultMask`，含三家城池占比、再来一局、回主菜单）；`build-index.js` 登记 2 个新模块、新增两个 mask DOM、引导改为 `ViewUI.init() + renderMenu()`（不再直接 `Prototype.init()`）、帮助面板加「主菜单 · 存档与胜负」小节；`prototype.css` 加 `body:not(.game-active)` 隐藏对局控件 + 菜单/结算样式 + 横屏紧凑版式。
> - **与设计的偏差（3 处，均为结构收敛）**：
>   1. 步骤 3 说改 `game-data.js` 的 `initialOwner`：实测静态归属表无需改动，开局玩家只由 `createInitialState(playerFactionId)` 写 `factions[].isPlayer`，`aiTick` 改为按 `isPlayer` 跳过（`CFG.AI.factions` 不再决定谁的人类），选蜀/吴时魏自动交 AI 接管。**（2026-12-14 修正）** 该条当时只做到"跳过玩家"，遍历仍按 `CFG.AI.factions = ['shu','wu']`，所以**选蜀时魏整局不动**；现改为遍历 `GameState.factions` 的非玩家势力、删除 `CFG.AI.factions`，语义与本文一致。
>   2. 胜负判定从 `prototype.js` 抽成 `systems/victory.js` 纯函数（§0 原则 2），播报/暂停/存档/emit 留在装配层，便于 Node 断言。
>   3. `GameState` 的订阅表改为跨局保留（原 `createInitialState` 会清空）：视图只在启动时 `on(...)` 一次，"再来一局/读档"才不重复注册；实测一次易主 emit 只触发 1 次即时存档。
> - **验证**：新增 `tools/verify-wave4.js`（67 项：开局三势力玩家标记/唯一性/城池归属/金币汇总、GameSave 存读往返（日数/势力/金币/易主城/日志截断）、版本不符与结构缺失拒绝且运行状态不被替换、JSON 损坏与无存档、`restoreState` 补默认、`Victory` 一统/覆灭/限期胜/限期负/未到期/已终局/`dayLimit=0` 关闭七分支）。既有 `tools/verify-military.js` 68 项无回归。浏览器端到端实测：进页即主菜单且 HUD/浮层隐藏、「继续」无存档置灰、选蜀开局（玩家=蜀、余两家 AI、暂停、9 操作按钮）→ 32 日推进见 AI 征兵与金增长 → 第 30 日「自动存档（定时）」→ 出兵攻下下邳触发「自动存档（城池易主）」且存档日 30→36 → 刷新后「继续」显示"第 36 日 · 蜀"并完整恢复日期/归属/金币/军队/日志（默认暂停、无重复开局日志）→ 一统触发「天下归一」结算层（三家 16/0/0、按钮齐）→ 终局后点操作被拦截（toast「本局已终结，点「再来一局」或回主菜单」）→「再来一局」回选势力视图并预选本局势力 → 换魏开新局（日数复位、魏为玩家、蜀转 AI）→ 读终局存档直接进结算层提示"已终局" → 势力清零触发「势力覆灭」+「自动存档（势力覆灭）」→「回主菜单」→「删除存档」后「继续」置灰。
> - **实测中修掉的问题**：结算层的「再来一局 / 回主菜单」在 `#resultMask` 内，而菜单点击委托只挂在 `#mainMenu`，按钮点了没反应——已让两处共用 `onMenuClick`，并抽 `openMenu(view)` 统一"收起结算层 + 切菜单视图"。
> - **遗留**：① 菜单/结算层的**视觉**（字号、横屏紧凑版式）只做了 DOM 结构与 `getComputedStyle` 断言，真实截图需在 Qoder 内置浏览器面板可见时补拍；② ~~`CFG.AI.factions` 与 `isPlayer` 语义重复，待 Wave 6 抽 `ai.js` 时一并收敛~~（**2026-12-14 已收敛**：`aiTick` 改为遍历 `GameState.factions` 中所有非 `isPlayer` 势力并删除 `CFG.AI.factions`——原实现下选蜀时魏不在名单内，整局只有一家 AI 在行动）；③ ~~限期判定并列居首当前判 `defeat`，次级指标（兵力/钱粮）留后续波次细化~~（**2026-12-31 已交付**：`CFG.VICTORY.tiebreak` 指标链 + `Victory.judgeTiebreak`，见下方实施记录）。未提交。

> **🔧 开局时钟体感修订（2026-12-14）**：实机反馈"选蜀开局 → 点 1× → 时间不流转，跟没开始一样"。排查结论是**机制没坏、体感设计有问题**：`view-ui.startGame()` 按 §3.5 把 `clock.paused` 置真（第 1 日本就静止），而手机进入强制横屏时右下浮层被默认收起为角标，速度档够不到；即便恢复了，`dayMs = 30000` 下 AI 首发在第 6~13 日、打官渡要 7 日，前 3~6 分钟画面几乎不变。按用户决策（①「开局即 1× 流动」②「AI 提前 + 放宽帧限幅」）改为：
> - ① **开局即以 1× 流动**：删 `startGame` 里的 `paused = true`（`STARTING.paused` 本就为 false）；**读档仍默认暂停**（§3.5 不变）。
> - ② `AI.initCooldownMin/Span` 6+rand(8) → **1+rand(3)**：第 1~3 日即有 AI 征兵/出兵，两家仍错峰。
> - ③ `CLOCK.frameDtCap` 100 → **250ms**：低帧率手机每帧可累计更多真实时间、不再被拖慢，切回后台仍防时间暴涨；`dayMs = 30000` 保持不变。
> - ④ **顺带修掉一个真 bug**：`aiTick` 按 `CFG.AI.factions = ['shu','wu']` 硬编码名单遍历，所以**选蜀开局时魏整局不征兵不出兵**，全图只剩一家在活动——这正是"跟没开始一样"的主因之一。现删除 `CFG.AI.factions`，`aiTick` 改为遍历 `GS_STATE.factions` 里所有 `!isPlayer` 的势力（Wave 4 偏差①与遗留②同步更正）。
> - ⑤ 文案随配置派生：`view-ui` 开局 toast 播报当前倍速与秒/日（读 `CFG.CLOCK.dayMs`）；帮助面板「时间自动流动 / 暂停继续 / 选势力开局」三行同步。
>
> 验证：页面内 `startGame('shu')` 后 `clock.paused === false`、`speed === 1`、角标 `▶1×`；连推 `Clock.settleDay()`，第 2 日即见 `吴·彭城 征兵 +1808`，推进到第 11 日魏/吴两家均有行动日志与金币增长。回归：`verify-military.js` 77 项全 PASS；`verify-wave4.js` 67 → **75 项**（新增第 6 节"开局即流动 / AI 行动面"8 项：`STARTING.paused`/`speed`、AI 首发 ≤ 第 4 日、`frameDtCap ≥ 250`、`CFG.AI` 无 `factions`、`aiTick` 源码级遍历 `GS_STATE.factions` 且按 `isPlayer` 跳过、不再引用 `ai.factions`）全 PASS。文档同步 `OPERATIONS.md` §0/§2.1/§2.2/§7/§8/§9（v1.7）。

> **🔧 路网与关隘咽喉修订（2026-12-14）**：实机反馈"地图上看 许昌 有座桥通过 虎牢关，但实际不能占领"，并要求重梳路线文字。审计（新增 `tools/verify-routes.js`）定位到**三层原因**，规则口径见 §3.11：
> - ① **两套路网不同源**：`buildRoads()` 按 `CITY_DEFS.neighbors` 铺路、`military.graph()` 按 `neighbors`（过滤掉关隘）+ `PASS_DEFS.link` 建图，视觉边与可行军边集合不一致（审计实测 V-ONLY / L-ONLY 各若干）。
> - ② **幽灵相邻造出"桥"**：4 处道路折线压在别关节点瓦片上（`陈留↔濮阳`、`陈留↔官渡`、`濮阳↔许昌` 均压住旧关位 (9,6)），使 虎牢关 看起来是四岔路口；`许昌↔官渡` 途中 (9,7) 是 `TERRAIN.riverN` 的桥位、紧贴旧关位正下方 → 玩家读出"许昌经虎牢关的桥"。
> - ③ **关隘当时完全不阻断通行**：存在 洛阳↔陈留、濮阳↔许昌、汝南↔襄阳 三条绕行直连，"一夫当关"只是文案；`connects` 还是手写字符串，有与 `link` 漂移的风险。
> - **改法（用户决策「让关隘真成咽喉」+「灰显不可达目标 + 标注原因」）**：拆 3 条绕行直连；虎牢关 (9,6) → **(8,5)**（落在 洛阳—陈留 连线上，经关 2 日 = 原直连 2 格，节奏不变）；`connects` 改由 `link` 派生；`routeTo` 增只读参数 `allowIds`、新增 `routeBlockers()` 算"还要占哪几关"；`march()` 拒绝语点名关隘、`nodeOwner()` 改读传入 `state`；`view-ui` 出兵面板把不可达目标**置灰列出 + 写明原因**（`.od-group-off` / `.od-btn.is-off` 虚线删除线样式），关隘与敌关文案全部由 `link` 派生；`prototype.js` 关隘卡片逐座列出「连通（未占领不可通行）」并按归属染色，卡面走廊状态句随占领切换。
> - **验证**：新增 `tools/verify-routes.js` **10 项断言 + 7 段诊断**全 PASS（幽灵穿越 0、视觉边集合 = 逻辑边集合、`connects` 派生一致、虎牢关 2 vs 19 日、官渡 7 vs 20 日）。`tools/verify-military.js` 77 → **91 项**全 PASS（第 3 节改测"未占关阻断 + 占关贯通 + 逐段格数"，新增 `routeBlockers` 只读推演 5 项与 `march` 点名关隘拒绝语 2 项，第 6 节多段行军改用 洛阳·虎牢关·陈留·官渡·许昌 走廊 `1,1,2,3 = 7 日`）；`tools/verify-wave4.js` 75 项无回归。页面内实测（蜀）：许昌出兵面板列出 宛2/汝南3/襄阳4/官渡3/下邳9 并灰显 12 项含 `邺城 需先占领 官渡`、`虎牢关 只连通 洛阳 / 陈留…`；点 虎牢关 卡面显示 `洛阳 · 魏`/`陈留 · 魏` 连通标签、出兵钮置灰原因同源；`terrainAt(8,5)` 的 `dirs` 只剩 `-1,0`（洛阳）与 `0,1`（陈留）两个方向，四岔路口错觉消失。文档同步 `OPERATIONS.md` §0/§5.1/§5.3/§6.1/§6.3/§11（v1.8）与 `build-index.js` 帮助层两行。

> **🔧 返回按钮语义修订（2026-12-14）**：右上 `←` 原由站点 `common.js` 接管、直接跳 flea-game 游戏首页，玩家在对局中点它会被整局弹出游戏（见 §3.10）。现改为**对局中回《三分天下》标题画面**：`view-ui.js` 新增 `onBackClick`（window 捕获阶段抢占 `#back-button`）+ `backToMenu()`（暂停 → `Prototype.saveNow('返回主菜单')` → 清 `activeOp/attackTarget/attackSrc` → `openMenu()`），配套 `Prototype.saveNow` 导出、`openMenu()` 统一摘 `body.game-active`、`closeMenu()` 追加收起帮助层；标题画面 `.ms-tools` 增设「游戏中心」出口（`data-menu="home"` → `../`），`prototype.css` 把 `.float-tr` 纳入 `body:not(.game-active)` 隐藏，`build-index.js` 的按钮 `title` 改「返回主菜单」并补帮助行（顺带把「每 30 游戏日」改为从 `CFG.STORAGE.saveEveryDays` 派生）。验证：站点根服务 8796（`common.js` 200）下页面内合成点击断言——对局中 `beforeBack` 计数 0 / `defaultPrevented` 真 / `#mainMenu.open` 真 / `game-active` 已摘 / `clock.paused` 真 / 存档重写且日志出现 `第 1 日 · 自动存档（返回主菜单）`，菜单态点击计数 1（交回站点）；`verify-military.js` 77 项、`verify-wave4.js` 67 项无回归。文档同步 `OPERATIONS.md` §1/§8/§9/§11（v1.6）与 README 中英站点一体化条目。真实鼠标点击链路仍待浏览器面板可见时补做。

> **🗺️ 版图按汉末历史地理重排（2026-12-15）**：实机反馈"虎牢关在 魏 势力之间，不合理吧；晋阳也在 魏 的势力下，也不合理；重新按历史的城池分布和地区分布设计地图中的展示"。规则口径见 §3.14。旧数据把 晋阳/北海/济南/彭城/下邳 判给吴、许昌/汝南/宛/襄阳 判给蜀，且 虎牢关（洛阳↔陈留）与 官渡（许昌↔邺城/陈留）两端皆魏地 → 蜀吴永远攻不到对方本土，咽喉只是装饰。按用户决策（四关 + 18 城 魏9/蜀4/吴5）重写 `CITY_DEFS`（含州郡/县名/初始资源/邻接）、`PASS_DEFS`（阳平关·濡须口·西陵 为三国境咽喉，虎牢关 降为魏国内部中原要冲，官渡删除、陈留↔许昌 直连）、`TERRAIN`（黄河/长江/燕山/陇山·秦岭/巫山 + 江南丘陵以 `forest` 表达）；`game-data.js:3` 与 `military.js` 注释、`build-index.js` 帮助文案随城池数派生。
> - **踩坑**：① `TERRAIN` 山脉控制点跨格跳跃会被 `lineSet()` 插值成横穿全图的斜线，而 `terrainAt()` 中山脉**先于道路**判定且山无桥 → 出现 ROAD-EATEN（江陵↔江夏、柴桑↔江夏 被吃）；改为控制点逐格连续 + 丘陵段移入 `forest`（森林在道路之后判定，可重叠）。② 阳平关 直接落在秦岭折线格上即成"山口"（节点格由 `NODE_MAP` 短路为陆地），无需挖洞。③ 关隘辖区画 3×3 色块、城名居中在瓦片下方 → 关口与城池不能贴 18×12 边缘，会稽 放 (16,10)。
> - **连带修复**：蜀被秦岭·三峡封死后页面连推 150 日 AI **零出兵**——`aiTick` 扩张期 `GD.cityById(id)` 把关隘目标全部丢弃，改 `GD.cityById(id) || GD.passById(id)` 并保留归属非己方者，无目标走 `AI.noTargetCooldown=10`；18 城图调档 `phaseDecisiveMax 2→3`、`phaseExpandMax 4→7`。`verify-wave4.js` 限期用例的 `i % 3` 分配在 18 城上造出 6/6/6 平局（并列判负）→ 改显式阈值分配。
> - **验证**：一次性审计脚本收敛到 `issues (0)` 后删除。回归 `verify-military.js` 91 → **100 项**（第 1 节新增势力城数 魏9/蜀4/吴5 与"蜀全境在秦岭·三峡以西 / 吴据长江中下游以南"的地理分区断言；第 3 节整体按四关重写；第 6 节多段行军改 长安·阳平关·汉中·成都 `1,1,3 = 5 日`）、`verify-routes.js` 10 → **13 项**（新增"国境门户只经关隘""洛阳↔陈留 走虎牢关""三方陆上直接接壤只有 襄阳↔江陵"，咽喉断言按 gate/shortcut 分层）、`verify-wave4.js` 75 项，全 0 FAIL。页面内（1366×728）22 节点 `offscreen: []`、owners `{wei:9,shu:4,wu:5}`；成都卡「相邻 汉中·江州」、阳平关卡「连通（未占领不可通行）长安 · 魏 / 汉中 · 蜀」；魏 长安出兵面板 阳平关 1 日 / 濡须口 17 日、蜀 汉中 灰显「需先占领 阳平关」；蜀 成都面板 阳平关 4 日 / 西陵 5 日、魏 长安 灰显同因。150 日推演见 `第 51 日 · 蜀·永安 出兵占 西陵`、`第 81 日 · 吴·建业 出兵占 濡须口`，`err:null`。文档同步 `OPERATIONS.md` §0/§3.1/§5.3/§6.1/§6.3/§7/§10/§11（v1.13）与 README 中英。

> **🔧 铺满改横向铺满 + 上下拖拉（2026-12-15）**：用户要求"铺满按整个页面横向保持铺满，上下可以拖拉"。原 `fitView()` 取 contain（`min(viewW/ART.w, viewH/ART.h)`），在宽屏与横屏手机上是被**高度**卡住的：1366×728 只有 115.4%、844×390 只有 61.8%，代价是左右各留出大片绫绢底纹、地图整体偏小。改为 **cover-width**：倍率 = `viewW / ViewMap.ART.w`，`clampCam()` 的 ART 夹取逻辑一字不动（本就按画幅夹两轴），于是横向 `visW == ART.w` 被夹死（`cam.x ≡ ART.x`，无横向行程、左右墨线贴边），纵向余量自动变成可拖拉行程。**验证**（in-app Browser 页面内改 `#stage` 尺寸 + `Prototype.relayout()` / 点 `#fitBtn`，并用合成 `PointerEvent` 真实拖拽）：1366×728 → 148.6%（纵向可视 489.8/631，上下各 70.6 行程，22/22 节点在画面内）、844×390 横屏 → 91.8%（行程 206，17/22，晋阳 与 江州·江夏·柴桑·会稽 需拖拉）、740×360 → 80.5%、2560×1200 → 278.6%、390×844 竖屏 → 42.4% 且纵向整幅可见（与旧 contain 同值，竖屏行为不变）；拖拽四向复核：上拖到底 `cam.y−ART.y = 141.23` 且「下沿 − 画幅外沿」= 0、下拖回顶 `cam.y = ART.y`（贴合 0）、左右拖 `cam.x − ART.x` 恒 0（横向确实锁死）；`zoomBy(2)` 后仍可上下拖、`zoomBy(0.2)` 低于铺满倍率即回到整幅可见（露左右底纹）。文档同步 §3.9 口径与验证口径、`OPERATIONS.md` §3（两条 bullet 重写）/§11 与版本 **v1.14**、`build-index.js` 帮助层「拖动 / 缩放」两行、README 中英地图交互条目。

> **🔧 画幅外沿改取墨描边、去掉右下投影暗带（2026-12-15，v1.15）**：用户附截图反馈"右侧和下方，边框和边界仍有距离"（左/上正常）。**排除**了画布尺寸因素（页面实测 `#mapWrap canvas` 的 CSS 与属性尺寸均为 1366×728 = `window.innerWidth/innerHeight`，无站点内边距、无 DPR/页面缩放偏差），也**排除**了夹取算错（拖到底时 `ART` 外沿屏幕落点恰为 1366/728）——根因在 `ART` 的**右/下取值口径**：旧值把 `drawMapFrame()` 的右下硬投影 `SHADOW=8` 算进画幅外沿（`894×606`），而木框墨线只到 `889×601`，夹到位后墨线与画面边之间恒定留 `SHADOW − INK = 5` 世界像素的墨色带（z=1.69 → 8.5 屏幕像素，`SHADOW×zoom` 越大越宽），左/上以墨线为外沿故无此带，于是"只有右下差一段"。改法只动 `view-map.js` 的 `ART` 两行：`w/h = MAP_W/H + FRAME*2 + INK*2` → **`{-25, -25, 914×626}`**（四边同取墨描边外沿、对称），投影仍照原样绘制、只是落在画幅之外（贴边时被画面裁掉，低于铺满倍率整幅可见时投影在底纹上正常显示）；`FRAME/INK/SHADOW` 与 `drawMapFrame()`、`fitView()`、`clampCam()` 逻辑一字未改，仅同步注释。**验证**：z ∈ {1.495 铺满, 1.69, 2.5, 4} × 四方向拖到底共 16 组，被拖一侧「墨线 − 画面边」= **0.00 屏幕像素**（旧口径同一测法右侧 8.45、下侧 8.0）；`ART.x+ART.w = 889 = MAP_W+FRAME+INK`、`ART.y+ART.h = 601 = MAP_H+FRAME+INK`。多视口铺满随 ART 收窄 5 世界像素略增：1366×728 → 149.5%（纵向可视 487.1/626，上下各 103.8 行程，22/22 节点在画面内）、844×390 → 92.3%（行程 188，17/22）、740×360 → 81.0%、2560×1200 → 280.1%、390×844 → 42.7%（纵向整幅可见，行为不变），六档均 `visW = 914 = ART.w` 且 `gapL = gapR = 0`。回归：`verify-military 100 / verify-routes 13 / verify-wave4 75` 全 PASS、`build-index` 219760 chars。文档同步 §3.9 口径/夹取/验证口径、`OPERATIONS.md` §3 两条 bullet 与版本 **v1.15**、README 中英地图交互条目。

### Wave 5 · 玩法增强：防守指令 + 旬事件 + 里程碑（立项第十章①③）

- **目标**：解决"自由发展退化为挂机"，给时间与目标以张力；并补齐玩家防守指令，让被进攻不再是纯被动挨打。
- **依赖**：Wave 0、2（战斗结算需读防御加成）、4（存档承载事件队列与防御姿态）。
- **文件**：新增 `systems/events.js`；改造 `systems/military.js`（防守指令 + 结算读加成）、`game-state.js`（`city.defend` 字段）、`clock.js`（旬判定 + 防御到期）、`view-ui.js`（防守面板 + 事件弹窗 + 里程碑）、`build-index.js`（登记 events.js）。
- **步骤**：
  1. **防守指令**（规则见 3.6）：`military.js` 顶部加 `PARAMS.defend` 三档常量，写 `defend(state, {cityId, level}, faction)`——校验仅己方城/投兵后留 ≥1 兵/金币足 → 扣兵扣金 → 置 `city.defend = {until: day+10, bonus, sentries}` → `pushLog` → `emit('city:changed')`；`CMD.register('defend', defend)`（`COSTS.defend=1` 已预留）。
  2. **结算读加成**：`settleMarch()` 攻城分支把 `def = tgt.troops * defPct + wallBonus` 改为 `defPct + (day <= tgt.defend.until ? tgt.defend.bonus : 0)`；关隘分支不动。`clock.js` 每日结算加防御过期检查（`day > until` 则清零 `defend` 并记日志）；`storage.js` 存档已含 `city.defend`，读档后按当前日判定是否仍有效。
  3. **防守面板**：`view-ui.js` 启用 `defend` 图标（去灰显），点己方城展开三档面板（显示各档投兵/金币/加成/持续 + 当前防御状态与到期日），确认走 `Command.issue('defend')`，toast 反馈成功/拒绝原因；`build-index.js` 帮助面板同步去掉"防守 ⛔ 后续开放"。
  4. `EVENT_DEFS` 配置表：流民投奔/商队过境/疫病/黄巾余党/名将求见/天灾减产，每旬按权重与条件 roll。
  5. 命中写 `GS.events.pending` + `emit('event:pending')`，视图弹窗给选项；效果改产出系数。
  6. 里程碑链：夺虎牢关/招揽第一名将/守住一次进攻/控制 5 城，完成入日志并给小额奖励；"守住一次进攻"判定挂在 `settleMarch()` 攻城失败分支且 `day <= city.defend.until`（设防期间击退），或按计划放宽为任意成功防守。
- **验收**：点己方城 → 防守图标可点 → 选档确认后扣兵扣金、城池进入防御姿态 → AI/玩家来攻时守军战力按加成后数值结算（日志体现）→ 10 日后姿态自动失效、数值回落；重复下令/留兵下限/非己方城/政令点不足均正确拒绝且不扣点；存档读档后防御姿态与到期日保留。挂 4× 倍速不操作时，每旬仍有事件弹出并需处置；里程碑按条件解锁（含设防击退）；事件与防御到期均随暂停一起停。
- **风险**：防守过强导致 AI 永远打不下玩家城 → 加成上限 0.30 + 持续 10 日 + 投兵扣金三重成本，跑 30 日对照确认攻守平衡；事件打断过快 → 同旬最多 1 件，且提供"全部忽略"托管开关。

> **✅ 实施记录（2026-12-15）**：Wave 5 已完成并通过验收（新增 `tools/verify-wave5.js` 159 项 + 既有 100 / 13 / 75 项回归全 PASS + 页面内 38 项 DOM/几何断言，后者经内置浏览器 `evaluateScript` 逐项跑，非落盘脚本）。
> - **实际落点**：
>   1. **配置层**（`game-config.js`）：`MILITARY.defend = { durationDays: 10, tiers: [警戒 10%/200金/+0.10，固守 20%/500/+0.20，死守 30%/1000/+0.30], minKeep: 1 }`；新增 `EVENTS` 分区（`xunDays: 10, chance: 0.55, pendingCap: 3, autoAfterDays: 3` + 6 条 defs，每条带 `weight/target/when/options`）；`MILESTONES` 扩 `kind/target/reward` 四字段；`OPS.defend.enable` 转 true；`STARTING.stateVersion` 2→3（新字段使旧档不兼容，按 §2.1 预授权升版）。
>   2. **状态层**（`game-state.js`）：`buildCities()` 每城新增 `defend: { until: 0, bonus: 0, sentries: 0 }` 与 `mods: []`；`restoreState()` 补 `events.pending/history` 数组兜底，并为旧结构逐城补默认。
>   3. **系统层**：`systems/military.js` 新增 `defend()`（校验链 → 扣金扣兵 → 置姿态 → `pushLog` → `emit('city:changed')`）、`CMD.register('defend')`、`settleDefend()`（`day > until` 清零、不退还兵力、幂等）；`settleMarch()` 城池分支读姿态加成并在击退处 `notify('defendHold')`、破城处清零姿态，关隘分支保持天险口径。新增 `systems/events.js`（`settleDay/resolve/skipAll/pending/factor/activeMods/prune` + 可注入 `setRng`）与 `systems/milestones.js`（`notify/evaluate/unlock/list/progress`）。
>   4. **时钟层**（`clock.js`）：`settleDay()` 由 8 步扩为 10 步，新增 `settleDefend` / `rollEvent` / `settleMilestone` 三个钩子，顺序与 §3.2 一致；三钩子均由 `prototype.js` 注入并各自 `renderLog()`。
>   5. **装配与视图**：`prototype.js` 的 `settleEconomy()` 在税率/开发度之后乘上 `Events.factor(...)`（金/粮各一次），`renderCard()` 增加「设防 / 旬事件」状态标签并订阅 `clock:tick` 逐日刷新；`view-ui.js` 新增 `defend` 分支面板（三档 + 当前姿态 + 事件影响 + 规则说明）、`#evtPanel` 非阻断浮层（`renderEventPanel` / `onEventClick` / `optionBrief`）与 `onMilestone` Toast，HUD 展开区新增 `#msProgress` 霸业计数；`build-index.js` 登记 2 个新模块（14 → 16 个 JS，内联在 `victory` 之后、`clock` 之前）、新增 `#evtPanel` 节点、HUD 霸业 chip 与帮助面板「防守 · 旬事件 · 霸业里程碑」小节（全部数值由配置插值，无写死文案）；`prototype.css` 加 `.evt-panel` 系列（顶部居中、宽度 `min(340px, 100% − 190px)` 避让信息卡、菜单态隐藏）与 `.ic-tag.st-def/.st-mod`。
> - **与设计的偏差（4 处）**：
>   1. **里程碑单独成文件** `systems/milestones.js`（计划文件清单只列 `systems/events.js`）：`events.js` 同时承担随机事件与进度链会是双职责，违反 §0 原则 2；已在模块头注释记录该偏离。
>   2. **设防常量位置**从"军事模块顶部 `PARAMS.defend`"改为 `CFG.MILITARY.defend`，遵循 §3.8 配置中心原则（模块只读配置）。
>   3. **守军口径修正**：首版按 `city.troops × (defPct + bonus)` 结算，投兵反而压低 base，算下来固守与死守守力同为 1.12× 基线（死守被严格支配）。改为 `守军 = 城内 + 布防`，三档守力回到 1.2×/1.4×/1.6× 单调递增，同时明确"击退时布防兵同折损、城破姿态清零"（详见 §3.6）。
>   4. **`chance` 与验收措辞对齐**：验收原文"每旬仍有事件弹出"实为**旬首日 55% 概率命中、同旬最多 1 件**（保持"某一旬平静"的节奏感）。帮助面板与 `OPERATIONS.md §12` 已按配置写出概率与额外条件（市场/势力金门槛），不再表述为"每旬必弹"。
> - **验证**：`tools/verify-wave5.js` 159 项覆盖 9 节——配置与状态骨架、防守指令三档投入与四类拒绝（非己方城 / 关隘 / 档位无效 / 空城留兵下限 / 金币不足 / 政令点不足，逐条断言拒绝后金・点・兵・姿态四项不变）、多退少补与 `sentries + troops = 池子` 不变量、`settleMarch` 加成翻转胜败与击退折损/城破清姿态/里程碑解锁、到期清理幂等且不退还、旬事件 roll→pending→resolve→factor→逾期/超上限/全部忽略三种托管→AI 即时生效、里程碑 notify/evaluate/奖励夹取/幂等/非玩家忽略、存档往返与旧结构补默认、Clock 十步顺序与暂停冻结。既有 `verify-military` 100 / `verify-routes` 13 / `verify-wave4` 75 无回归；页面内断言：防守图标启用、三档按钮文案与置灰、点档后扣金扣点置姿态、信息卡标签、HUD 霸业 0/4→1/4、事件浮层几何（在舞台内、不与信息卡重叠）与处置/托管/收起、回主菜单浮层隐藏。
> - **实测中修掉的问题**：① 回归脚本首版把设防靶城划给玩家后又用玩家军队去打它，`settleMarch` 走「进驻」分支根本没打——改为「玩家城设防 + AI 军来攻」；② `troops = 0` 断言写反，实际留兵下限正确拒绝，已改断言拒绝且不扣金/点；③ 五城里程碑第二段循环重复计入已属玩家的城（实际只 4 城），加 `x.owner !== pf.id` 条件；④ 信息卡「余 0 日」读起来像已过期，统一改为「至第 N 日」。
> - **遗留**：① 事件浮层与防守面板的**视觉截图**仍受限于内置浏览器面板未可见（`visibilityState = hidden` 时 `screenshot` 报 `NATIVE_BROWSER_VIEWPORT_UNAVAILABLE`），已用 `getBoundingClientRect` + `getComputedStyle` 几何/状态断言替代；② `first_general` 里程碑要等 Wave 3 人才系统接上 `notify('general')`，当前自然保持锁定；③ AI 主动设防按 §3.6 留给 Wave 6；④ 30 日攻守平衡对照建议与 Wave 6 AI 改造一并跑；⑤ §1 架构表原写「`prototype.js` Wave 5 后移除」，实际本波仍由它承担装配（新增三钩子 + `Events.factor` 接入经济结算），已把该行修正为"装配层保留、抽 `main.js` 另行收敛"。未提交。

### Wave 5.1 · 战况可视化（补丁波次：界面反馈）

- **动机**：玩家进攻、占领与 AI 自动进攻、占领都只有日志与涂色变化，地图上没有即时可见的战斗反馈，快进时容易漏掉战事发生在哪里、结果如何。
- **目标**：在对应城池/关隘节点上呈现「激战」效果，玩家与 AI 的行动共用同一套表现；同时补上「敌军将至」的预警，以及**击退后「残部沿原路退回出发节点」的可见过程**（不让部队在结算当帧凭空消失）。
- **原则约束**：特效是**视图态**，不入 `GameState`；素材零新增（复用 `pixel-anim.js` 的 `impact` 帧与 `pixel-art.js` 的 `attack`/`defend` sprite）；时长与上限一律从 `CFG.FX` 读取，帮助文案同源派生。
- **文件**：`game-config.js`（新增 `FX` 分区）、`systems/military.js`（`emitBattle` + 6 条抵达分支广播 + 击退回撤事实）、`view-map.js`（特效队列、来攻预警、激战场绘制、残部回撤、`syncFlagFaction`）、`prototype.js`（订阅 `battle`、播报队列、换局复位）、`tools/build-index.js`（帮助小节）、`tools/verify-battle-fx.js`（新增）。
- **步骤**：
  1. 配置层加 `FX = { siegeMs, flashMs, floatMs, retreatMs, warnLeadDays, maxConcurrent, toastQueueCap }`。
  2. `settleMarch()` 每条抵达分支（关隘进驻/夺关/受挫、城池进驻/攻下/受挫）广播 `battle`，载荷只含事实字段；`capture` 在覆盖归属前先取原主；`repel` 额外带 `fromId / survivors / path`（与「残部归入出发节点」的状态增量同源）。
  3. `view-map.js` 建特效队列：去重取更重战果、超上限裁最新、`updateAnim` 按真实毫秒回收（寿命按结果取，带回撤事实的 `repel` 用到 `retreatMs`）；`draw()` 第 5.5 层绘来攻预警 + 激战场 + 残部回撤（复用行军侧同一条 `roadPath` 折线与同一枚部队标记画法）。
  4. `prototype.js` 订阅 `battle` → 入队 + 易主换旗色 + 播报队列（我方全播、AI 之间只播易主、超限折叠；我方进攻受挫的播报带回撤兵数与归建城名）。
  5. 回归 + 页面内断言 + 文档同步。
- **验收**：玩家出兵攻城/占关、AI 出兵攻城/占关四类场景，目标节点都出现冲击帧与对峙牌，占领处有战果条与易主脉冲且旗帜换色；攻城受挫时残部沿原路退回出发节点、沿途有撤回虚线与残兵牌、播报写明残部数与归建城；敌军临近时目标节点出现「来攻」角标；多条战事同日报播不互相覆盖、不刷屏；特效不入存档、暂停不残留、换局即清。

> **✅ 实施记录（2026-12-16）**：已完成并通过验收（`tools/verify-battle-fx.js` 84 项 + 既有 100 / 13 / 75 / 159 项回归全 PASS + 页面内断言两组共 15 项）。
> - **落点**：`CFG.FX` 7 个字段（激战场 1600 ms、易主脉冲 800 ms、战果条 1200 ms、残部回撤 2600 ms、预警提前 1 日、同屏 6 处、播报队列 4 条）；`military.js` 的 `emitBattle()` 挂在 6 条抵达分支（城池受挫额外带 `defLoss`，两类受挫统一带 `fromId / survivors / path`）；`view-map.js` 新增 `sparkBattle / battleFx / clearFx / nodeTile / drawClashMark / drawArmyMarker / abbrev / drawApproachWarn / drawBattleFx / drawRetreat`，在 `draw()` 步骤 5 之后、高亮之前插入 5.5 层；`prototype.js` 新增 `onBattle / facName / resetBattleView` 与播报队列 `pushToast / drainToast`，`boot`/`applyLoadedState` 复位特效与旗色，`Prototype.toastStat()` 只读快照供断言。
> - **顺带修掉的缺陷**：① `ViewMap.syncFlagFaction` 自 Wave 0 起从未被调用，城池易主后旗帜仍是旧主色——现由 `capture` 事件当场同步，页面像素采样验证吴朱 `#b5402c` → 魏蓝 `#2f6d94`；② 易主脉冲把 `ctx.lineWidth` 留在 3 未复位，现随 `globalAlpha` 一并收回。
> - **与计划的偏差**：① 未新增任何像素素材，直接启用 `ANIMS.impact`（此前定义了却无人使用的三帧）；② 播报策略补一条「同节点并发战果取更重的一条」的入队去重（`KIND_RANK`），避免激战窗口内被轻描淡写的进驻覆盖；③ 帮助小节并入既有「出兵」板块而非新开板块，减少一屏滚动；④ 回撤折线**沿用行军正序 `roadPath` 再倒着走**而非反向现算——Bresenham 方向不对称，反向现算会让退兵走岔路，与行军轨迹对不上。
> - **遗留**：① 观感截图仍受 `visibilityState = hidden` 限制，改用 `getImageData` 像素采样 + 只读快照断言（48×48 格内 1728 像素变化、战果条墨底 171→868 px、脉冲描边 351 px；回撤以「同相位有特效 / 无特效」配对采样，头部 96×96 框内在第 1.2 / 1.9 / 2.5 s 分别差 1618 / 1742 / 1994 px，而旧头部时刻只剩约 110 px 尾迹，证明标记确实在路上移动且激战场收尾后仍可见）；② 来攻预警只覆盖「已被派出的部队」，不含 AI 决策意图预测，AI 提前量受 `AI.*Cooldown` 影响，短程袭击可能只来得及看到激战场；③ 相邻节点被击退时回撤只有一格行程（约 48 px），观感偏弱，多段行军中途易主的特效重放留给 Wave 6。未提交。

### Wave 5.2 · 围城相持（把「不克」从一帧改成有限多日）

- **动机**：Wave 2 起攻城是「抵达即瞬时结算」，带来三个真问题——① 出征前就能算死结果，决策退化成算术题，没有中途变数；② §3.6 的「设防 10 日」只在那一帧生效，10 日窗口形同虚设；③ 打不下来当帧判负、军队立刻蒸发，失败一次性不可续。评估后**只把「不克」改成多日**：兵力占优仍当日破城（符合冷兵器攻城史实，也保住 Wave 2 已验收语义），打不下来转为可续的相持。
- **目标**：抵达按战力比分三档（速克 / 相持 / 悬殊击退）；相持期间军队留驻、逐日折守军与布防兵、磨损城墙、压民心，直至**破城 / 攻方力竭 / 守军援至 / 期满不克**四态之一；围城在地图上**持续可见**（不靠一次性特效），出兵面板**预判与结算同源**；被围的己方城可派邻城驰援解围，AI 同样会解围。关隘**不参与围城**（无民心/粮草可耗，天险一战定胜负）。
- **原则约束**：阈值与日损全部来自 `CFG.SIEGE`（零写死数值/时长）；围城是**合法状态**（`city.siege` + `army.phase='siege'`）可进存档，一次性战果仍走**视图态**特效队列，两者不得混层；终局复用 `captureCity` / `repelCity`，保证单日战与围城战的易主、回撤、里程碑、存档触发同源；像素资产冻结（营寨复用 `barracks`，零新增素材）。
- **文件**：`game-config.js`（第 21 分区 `SIEGE`、`AI.reliefCooldown`、`STARTING.stateVersion` 3→4）、`game-state.js`（`city.siege`）、`systems/military.js`（`defenseOf / atkRatio / hasBesieger / beginSiege / mergeSiege / settleSiege / assaultOutlook` + `settleMarch` 三档派发）、`clock.js`（结算链 10→11 步）、`prototype.js`（`settleSiege` 钩子、AI 解围分支、`siege` 播报、信息卡被围标签）、`view-map.js`（`groupSieges / drawSiegeLayer / siegeView` + 绘制 5.4 层 + 来攻预警排除）、`view-ui.js`（`outlookText / outlookBar / refreshOutlook` + 目标列表围城标记 + 面板文案改配置派生）、`css/prototype.css`（`.ic-tag.st-siege` 与 `.od-out` 三档配色）、`tools/build-index.js`（帮助两条）、`tools/verify-siege.js`（新增）、`tools/verify-wave5.js`（结算链顺序用例扩步）。
- **步骤**：
  1. 配置层加 `SIEGE = { swiftRatio, withdrawRatio, maxDays, atkDailyLossPct, defDailyLossPct, wallWearPct, moraleDailyDrop }`，`AI` 补解围冷却，状态版本升 4。
  2. `military.js` 把守备算力收敛成 `defenseOf(tgt, day, wallLeft, forceWall)`（城墙按剩余比折算、关隘走 `forceWall` 使天险与面板预判同数），抵达按 `R` 三档派发，不克则 `beginSiege` 留驻。
  3. 新增 `settleSiege(state)`：先并入当日抵达的援军（排在行军之后），再逐日消耗交换，然后按序判四态；同势力第二路 `mergeSiege` 并兵，异势力各自成路同日叠加承压。
  4. `clock.js` 结算链插入第 8 步 `settleSiege`；`prototype.js` 接钩子并刷日志，AI 决策前置「己方城被围 → 邻城兵力最多者驰援」。
  5. 视图层：`drawSiegeLayer` 每帧从状态派生合围环 + 营寨 + `围 n/N` 进度牌；信息卡与目标列表挂被围标签；出兵面板用 `assaultOutlook` 出三档预判条，随兵数输入原地重算。
  6. 回归 + 页面内断言 + 文档同步（OPERATIONS v1.19 §6.6、README 三处、清单与日志留痕）。

> **✅ 实施记录（2026-12-16）**：已完成并通过验收（新增 `tools/verify-siege.js` 155 项 + 既有 100 / 13 / 75 / 169 / 84 项回归全 PASS + 页面内 11 组断言全 PASS）。
> - **落点与口径**：抵达三档 `R = 出征兵 × 0.45 ÷ 守方战力`，`R ≥ 1.0` 当日破城 / `R < 0.6` 当日击退 / 其间转围城（最长 6 日）；逐日 围军 −2%、守军与布防兵 −10%、城墙剩余比 ×0.85、民心 −3（0–100 夹取，民心直接压低该城税收系数）；终局四态按「破城 → 攻方跌破 `minTroops` 力竭 → `R` 被援军压回退兵线 → 满 `maxDays`」顺序判定，全部复用单日链路，`battle` 事件新增 `kind:'siege'`（抵达转围城 / 合围各一条，载荷仍只含事实字段）。围城终局的折损与单日击退**分离**：相持损耗已逐日发生，终局不二次扣兵、残部全数归建、战损取 `siege.guard0 − 现守军`。`city.siege` 只存 `since / wallLeft / guard0`，攻方兵力与归属一律从 `armies` 派生，不冗余。
> - **数值校准**：手算与实测双向对齐——45,000 攻有墙江陵为相持 3 日、第 7 日破城（守军曲线 30,600 → 27,540 → 24,786）；22,000 攻 15,000+墙 第 4 日破；12,000 攻死守城 `R = 0.34` 当日击退。
> - **表现落位**：合围环贴瓦片外缘（12 枚硬边短划按 700 ms 跳动）、营寨最多两枚放城左列、进度牌放城右 `t.x + TILE + 4`——三处都与既有「来攻」角标、对峙牌、城池名牌不重叠；`phase='siege'` 的部队既不画行军单位也不挂来攻角标，特效队列清空后围城层仍在（证明来自状态）。
> - **与计划的偏差**：① `swiftRatio` 一度设 1.3，会破坏 Wave 2「攻 ≥ 守即当日克」的既有语义与 `verify-military` 用例，回退为 1.0，并删掉原计划的 `breachRatio`（破城直接复用 `swiftRatio`）；② 出兵确认钮文案**保持**「出兵」，三档信息由预判条承担，不在同一屏留两处口径；③ 围城逐日**不再**刷屏播报（只播转围城与合围），持续状态交给地图层；④ 城破/退兵沿用 `capture` / `repel`，没有新增重复事件类型。
> - **顺带清理**：把 `view-ui.js` 里三处写死的数值文案（设防系数、城墙加成、最小出兵数）改为 `MIL.PARAMS` 派生，关隘与城池的出兵提示补上「关隘不参与围城」「战力占优当日破城，差一档转相持」。
> - **遗留**：① ~~围城只建模兵力/城墙/民心三项，粮道断绝、疫病、统将技能、夜袭留给 Wave 6+~~（**2026-12-28 已补**，见 Wave 6 刀4 围城变数）；② ~~民心下降目前只影响税收系数，「民变开城 / 守将投降」未做~~（**2026-12-17 已补**，见下方补丁记录）；③ ~~AI 解围只按「邻城兵力最多」派兵，不预判能否压退围军~~（**2026-12-17 已补** `reliefOutlook` 抵达日预判；围魏救赵已随 Wave 6 刀1 交付）；④ ~~异势力多路围城同日各压一次，未做围军互相干涉~~（**2026-12-17 已补** `rivalLossPct` 互耗）；⑤ 页面断言仍受 `visibilityState = hidden` 限制，只能用 `getImageData` 配对采样而非截图。
>
> **✅ 补丁实施记录（2026-12-17 · 清 Wave 5.2 遗留 ②③④）**：`verify-siege.js` 155 → **217 项**，既有 100 / 13 / 78 / 169 / 84 项回归全 PASS，页面内断言 6 组通过。
> - **② 久围民疲（民心成为守城时间线）**：`CFG.SIEGE` 补 `riotMorale 45 / riotGuardLossPct 0.08 / riotWallLossPct 0.10 / surrenderMorale 32`，`moraleDailyDrop` 3 → **5**（满 6 日围城民心 70 → 40 必生一次民变）。民心 ≤ `riotMorale` → **城内生变**：守军在日损之上再逃散、城墙在日磨之上再损，`siege.riot` 记发生日、**每轮围城只生一次**，广播 `kind:'riot'`；民心 ≤ `surrenderMorale` **且** `R ≥ withdrawRatio` → **内应开降**，复用 `captureCity` 只多传一个 `via='surrender'`（`battle.kind` 仍是 `capture`），所以易主、里程碑、存档、回撤口径与强攻完全同源；援军把 `R` 压回退兵线以下时即便民心已尽也**不开降**（守住了不是投降）。开降不会自然达成——需民心先受疫病/重税等事件创损，这是留给玩家的"攻城先攻心"铺路空间。
> - **④ 争城干涉**：`rivalBesiegers()` 统计城下同目标异势力围军路数，本路日损追加 `rivalLossPct`（3%）× 对手路数（守军/城墙/民心仍按路数叠加承压）。三家同围时围军自己先耗不住。
> - **③ AI 解围改同源预判**：`settleSiege` 的日耗抽成 `siegeDailyCost()`、生变抽成 `applyRiot()`，新增 `Military.reliefOutlook(state, cityId, fromId, reinforce)` **克隆状态推演到援军抵达当日**（路上照算围城消耗与生变，抵达日先并兵再吃当日消耗），线性反解 + `defenseOf` 校验收敛出压退所需最小增兵 `need`，并在援军赶到前就会破城时返回 `blocked:'fallen'`。装配层据此改为：被围城按城内兵力升序（最危急先救）→ 只取"能压退 + 赶得及 + 抽得出兵"的邻城、取抽兵最少且到得最快者按 `need` 定量出兵 → 一家都凑不出则**就地设防**（死守→固守→警戒试档，已死守到围城结束后不重复付费）而不白送兵。**修掉一个系统性偏差**：旧版按"当日守军"估算，实测少算约 7,000 兵（江陵案例 17,500 → 24,390 才是真需），会误导 AI 派出压不住的援军。
> - **表现同源**：`view-map.js` 的 `KIND_RANK` 补 `riot`、`sparkBattle` 透传 `via`、战果条枚举扩到 `易主 / 夺关 / 开降 / 击退 / 民变 / 进驻`，民变只画自发牌（`external` 排除 `reinforce` 与 `riot`，不画攻守对峙）；信息卡补 `民心 N ·（已生变/将开降/将生变）` 与 `K 家争此城 · 围军互耗日损 +3%/家` 两枚标签，阈值全部读 `CFG.SIEGE`；帮助面板新增「久围民疲」一条。
> - **未提交**：改动分布在 `game-config.js` / `systems/military.js` / `prototype.js` / `view-map.js` / `css/prototype.css` / `tools/build-index.js` / 两个 verify 脚本与本两份文档，等用户指示再拆层提交。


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

> - **实施记录 · 刀1 AI 加权状态机（2026-12-27）**：`aiPhase` 四阶段状态机（发展 / 扩张 / 决战 / 防守）与全部 AI 决策从 `prototype.js` 迁入 `js/systems/ai.js`（`AI.tick` / `AI.resetTimers` 单点，`prototype.aiTickHook` 只做转调；`aiCooldown` 落 `GS.factions[].aiCooldown`，读档 `applyLoadedState` 也走 `resetTimers` 补基线）。决策改为「收益 − 风险 − 关系代价」加权评分：权重表 `W` 13 键集中顶部（同盟 0 直接出局、停战 0.35、宣战 1.6、防线破绽加成等），`scoreOption` 对无望攻坚与围城相持叠加罚分，扩张目标取相邻敌城最高分、出兵量与行军上限同源；新增防守阶段：`threatsOf` 按在途行军 + 邻境敌军估威胁，超过 `defendThreat` 即对薄弱城 `Command.issue('defend')`，另设 `rearStrike` 后方城被围时回援（绕关可达与出兵面板同走 routeTo）；全部动作走 `Command.issue`，与玩家同政令点约束；开局/读档冷却错峰由 `resetTimers` 打散。难度档字段（`cooldownMult` / `aggression`）已预留，刀2 接 `CFG.AI.levels`。新增 `tools/verify-wave6.js` 61 项；五套旧脚本共 13 处断言随迁移改指 ai.js；十二套全绿，产物 499,877 chars。未提交。

> - **实施记录 · 刀2 难度档（2026-12-27）**：`CFG.AI.levels` 三档（easy / normal / hard：`cooldownMult` 1.4 / 1 / 0.75、`aggression` 0.75 / 1 / 1.3），`ai.js` 全部冷却走 `cd()` 乘档位倍率、扩张出手门槛取 `W.minScore / aggression`（简单更保守、困难更激进，normal 全 1 保基线）；`state.difficulty` 由主菜单三选一写入（`view-ui` 标题画面新增难度行，`Prototype.boot(playerFactionId, difficulty)` 校验档位后才落状态），开局默认 normal、旧档缺字段补默认（不升状态版本）。顺带修掉刀1 遗留：`boot` 里残留的本地 `aiCooldown` 写入在 strict 模式下会抛 ReferenceError，已随迁移删除。`verify-wave6` 增至 76 项（分区 9 难度档），十二套全绿；对照表刷新至 1691 字段，产物 501,465 chars。未提交。

> - **实施记录 · 刀3 科技（2026-12-27）**：新增 `js/systems/tech.js`（`Tech.tick/stateOf/daysFor/remainingDays/bestInt/govMult/warMult` 单点）与 `CFG.TECH` 分区（`baseDays` 75、`govStep` 0.10、`warStep` 0.05，两系各 2 级：内政「屯田制/盐铁专营」、军事「精练兵甲/强弩齐射」）；研发全自动——`Clock` 结算链第 11 步 `techTick` 每日推进，到期升级、刷新开工日并写播报「研成「名」（金粮产出 +10%）」；速度复用 §4.5 既有 `TALENT.effects.techSpeed`（麾下最高智力每 100 点研发天数 −20%，蜀 100 智 → 60 日），不新增系数；加成接入：`settleEconomy` 乘 `govMult = 1 + govStep×等级`（金粮产出），`military.js` 攻守两侧乘 `techWarMult`（每级 +5%），灭国势力冻结；`state.tech[fid]`（gov/war/govStart/warStart）随存档保留、旧档补默认从读档日起零级，**不升状态版本**。帮助层数值派生 `CFG.TECH`、配置编辑器新增 TECH 分区 7 条、侦察断言改「仅新增 techTick：结算链 12 步 / 10 钩」口径。`verify-wave6` 增至 99 项（分区 10 科技 22 项）；十二套全绿，对照表刷新至 1700 字段 25 分区，产物 508,548 chars。未提交。

> - **实施记录 · 刀4 围城变数（2026-12-28，补 Wave 5.2 遗留①）**：`CFG.SIEGE` 新增 `supply / plague / night / commander` 四子块，military.js 落地四类围城变数——**粮道断绝**（`supplyCutOf`：守方邻节点城+关尽失才断，中立城不判粮，守军日损 +5%、民心日降 +3）、**疫病**（第 2 日起 15%、整轮一次，守军 −6% 民心 −6）、**夜袭**（第 2 日起 12%、守军 ≥3000 才出城，攻军 −5% 守军 −1%，战果条 `night` 分支）、**统将技能**（复用 `TALENT.skills` 不新增字段：守将「守御」守损 −35%/墙磨 −30%、领军「统略」攻损 −30%、「神算」疫病概率 ×0.6）。概率经 `MIL.setRng` 注入口可确定性复现；变数插在 `settleSiege` 内部民变判定之后，**结算链不加步、状态版本仍 v5**；`Military.siegeEnv` 单点判定供 `settleSiege` 与 `reliefOutlook` 同源（推演副本携带 `commanderId` 与双方 `generalId`，AI 解围不吃暗亏）；视图/侦察接线：信息卡 `· 断粮 / · 疫` 后缀、战果条夜袭、侦察快照 `cut/plague`、帮助层「围城变数」条目（数值派生 CFG）、配置编辑器 19 条中文名。`tools/verify-siege.js` 220 → **285 项**（§14–§18 五个新区段），旧区段因断粮/变数默认开启补了保粮道通的前置（§5/§11）与 `setRng` 压制（verify-wave5 同步补 stub，修掉「死守撑成相持后破城日数」的真随机抖动），`verify-talent` 一条源码断言随 per-army 改写更精确；十二套全绿，对照表刷新至 **1718 字段**，产物 **519,055 chars**。OPERATIONS 升 v1.29（§6.6 变数段 + §14 三条问答 + §16 收口）。

> - **实施记录 · 装配层收敛（2026-12-28，Wave 5 遗留⑤）**：`js/main.js` 作为独立装配入口承接原 `prototype.js` 全部装配职责（`Clock` 11 钩注入、DOM 拖动/缩放/点选、HUD/信息卡/日志/toast、`settleEconomy`、`renderCard`、战况播报与存档胜负）；`js/prototype.js` 瘦身为 958 字符的 Wave 0 兼容门面，仅导出 `window.Prototype` 并复用 `Main.state`，对外 API（`boot`/`applyLoadedState`/`ensureWired`/`state`/`renderTopbar`/`saveNow`/`toastStat`/`setSelectHook` 等）逐项转调 `Main`，`view-ui.js` 与 `build-index.js` 引导零改动。`build-index.js` 按 `view-map → main → prototype → view-ui` 内联；六套 verify 脚本的装配层源码断言改指 `main.js`，`verify-wave6` 新增分区 11 拆层断言（`106 PASS`）；十一套全绿（1582 项），产物 **520,052 chars**。

> - **实施记录 · 限期判定次级指标（2026-12-31，Wave 4 遗留③）**：`CFG.VICTORY` 新增 `tiebreak`（指标链，默认 `troops→gold→food`）与 `tiebreakNames`（中文显示名），`victory.js` 新增 `metricOf`（兵力 = 据城驻军 + 布防兵 + 在途军团，gold/food 直读势力账面）与 `judgeTiebreak`（并列居首者依链收窄，全并列返回 `winner:null`）；`evaluate` 的 dayLimit 分支改为「独居首走原文案、并列居首按指标链定胜、全并列判玩家落败（保守口径）」，reason 仍为 `daylimit` 不新增分支。帮助层同源：`build-index.js` 的「胜负判定」行改为从 `VICTORY.totalCities/dayLimit/tiebreak` 插值（不再写死 18/365/口径）；`config-editor` 登记 5 条中文说明（数组 `$` 占位 + 对象键逐条），对照表刷新 **1724 字段**；OPERATIONS §4.1 判定表与分区摘要同步。`verify-wave4` 新增 5h 段共 17 项（AI/玩家兵力胜出、金定胜负、全并列落败、metricOf 口径、build-index 派生源码断言与产物内联文案），`verify-wave4` 95 → **112 项**，十一套全绿，产物 **525,087 chars**。

> - **实施记录 · 灭国清算（2026-12-31，Wave 4 遗留 · 君主被俘/灭国的势力后果）**：`talent.js` 新增 `Talent.onFactionFall(state, factionId)` 单点清算（幂等）：**存续判定**记 `faction.eliminatedDay`（`game-state.restoreState` 旧档补 `null` 视为存续，状态版本仍 v5）；**任命链**麾下全员（含主公）经 `unpost` 摘除在任并转在野——主公 `factionId` 置空后 `isLord`（按 `lords[factionId]` 派生）自动解除，**亡国之君由此可被普通登用**，`canRecruit` 拦截零改动即天然放行；**残部**在途军团全数溃散，杜绝「无国之师」破城复活已灭势力的歧义（灭国即永久出局）。触发点：`military.captureCity` 城池易主后统计守方余城归零即调（单日破城 / 围城破城 / 开降三条终局同链路单点覆盖；关隘易主不触发——存续只按城池数）；播报一条战报并 `emit('faction:fell')`。AI 侧已有 `noCityCooldown` 空势力守卫，无需改动。`verify-talent` 新增 13b 段共 14 项（清算名单/eliminatedDay/三清/溃散/战报/事件载荷/主公身份解除/亡国之君可登用/幂等/存档补默认/military 接线源码断言），`verify-talent` 350 → **364 项**；OPERATIONS 升 v1.30（§4.1 灭国清算条目 + 版本脚注），帮助层「胜负判定」行补灭国口径。

> - **实施记录 · 诸侯中立城彻底方案（2026-12-31，Wave 3 第二刀遗留）**：`CITY_DEFS` 扩为 **19 城**——新增中立 **襄平**（辽东，(17,1)，`owner:null`，驻军 26,000，仅陆路接济南，`jinan.neighbors` 双向补边），诸侯 **公孙度** 由 `kind:'war'` 无滞留地群雄改为 `kind:'lord'` `home:'liaodong'`，`NOBLES` 派生自动收编为 三诸侯（张鲁·汉中 / 刘璋·成都 / 公孙度·中立襄平）——「诸侯据三家城」的临时口径就此收口为「公孙度据真中立城」；一统判定 `VICTORY.totalCities` 随 `CITY_DEFS.length` 自动到 19。连带适配：`game-state.js` 抽 `cityFromDef` 并在 `restoreState` 做**缺城回填**（18 城旧档读入补建中立初始态，不入任何势力账本，状态版本仍 v5）；`military.captureCity` 的 `onCapture` 与灭国清算加 `defOwner` 守卫（中立城无邦交、不计灭国），`factionName(null)='中立'` 战报自动成立，破襄平走 `surrenderNobles` 公孙度举城降附（与刘璋同链路）；`view-map` 领土/城体/名牌三处中立回退群雄沙色（`owner || 'other'`，色条中立不画，与关隘同口径）；出兵面板中立目标天然落「其他 · 攻打」组（`attackGroups` 既有 `other` 组零改动）；AI 侧 `dipW` 对无主节点缺省权重 1、`attackOptions` 不排除无主节点，零改动。帮助层「版图」注记改派生城/关数；config-editor 城池卡片副标改「19 城初始设定（含中立襄平）」，对照表刷新 **1739 字段**。`verify-military` 100 → **103**（19 城计数、中立襄平双向邻接+驻军、attackOptions 含襄平）、`verify-routes` 39 → **40**（三方接壤断言改为只计有主城并补「襄平只接济南」）、`verify-talent` 364 → **365**（tierOf 公孙度诸侯、可及在野数 蜀7/魏5/吴5、在野诸侯名单含公孙度、拒绝事件用例改用吕布）、`verify-wave4` 112 → **116**（旧档 18 城回填为 19 城/中立初始态/不入账本），十一套全绿。OPERATIONS 升 v1.31（§3.1 表新增中立行 + 版本脚注）。

> - **实施记录 · 30 日攻守平衡模拟对照（2026-12-31，改造项 #56）**：新增 `tools/sim-balance.js`（纯逻辑无 DOM）——全 AI 对局（三家均摘 `isPlayer` 走 `AI.tick`）连跑 30 日，日结算借 `Clock.settleDay` 与线上同一条 11 步链（钩子与 `main.js wire()` 逐项对应），逐日记录各势力城池数 / 总兵力（据城驻军 + 布防 + 在途，口径同 `Victory.metricOf`）/ 金粮 / 易主与征兵事件，支持 `--days/--runs/--trace` 与征兵量覆盖参数。对照四组（现状 normal / easy / hard / 设防加成置零）各 20 局取均值。**首轮实测暴露结构性缺口**：① 征兵只存在于发展期分支，蜀吴开局 ≤7 城永远扩张期 → 30 日零征兵；② 征兵量 800+1200 与互攻战损差两个量级（守军被击退按 `loseDefenderPct 0.75` 折损 + 围城守方逐日 10%）；③ 防守态（actDefend）零征兵，长期挨打的魏 30 日 ×0.67。**AI 决策层补偿**：`ai.js` 抽 `aiRecruit`（配置量起征、金粮撑不起整单自动降可负担额 ×0.8、单次上限仍由 `Economy.recruit` 兜底）与 `aiRecruitCities`（驻军最厚 n 城各征一次），发展期 2 城 / 扩张·决战期 1 城 / 防守态三处（解围、死守、压境设防）各 1 城且避开被围城；`CFG.AI.recruitMin/Span` 800+1200 → **9000+9000**。**经济结算同源抽取**：`main.js` 的 `settleEconomy` 实现移入 `systems/economy.js`（`Economy.settleEconomy(state)`，main 只留 DOM 刷新），模拟脚本与线上共用一份，不留双源。**判定口径**（阈值语义见脚本头注）：能攻下城（易主 ≥1/局）· 兵源不劣化（三家合计 ≥0.85 且单家 ≥0.70——全 AI 局中魏 9 城是唯一守成势力、被两家轮番围攻承担主要战损属平衡机制本身，丢城至 ≤7 自动转扩张反攻纠偏）· 无失控一边倒（无一家 ≥12 城、灭国局占比 ≤50%）· 无失控膨胀（单家 ≤1.5）。**终测（20 局×4 组）**：易主 2.1~3 次/局、三家合计兵力 ×0.88~0.93、最低单家 ×0.74（魏）、最高 ×1.24，四项全 PASS。回归：`verify-talent`/`verify-wave6` 三条 settleEconomy 接线源码断言改指 economy.js（363→366、131→133 项），十一套全绿，产物重建 SHA256 与临时目录构建一致。OPERATIONS 升 v1.32。

> - **实施记录 · 来攻预警覆盖 AI 决策意图（2027-01-01，改造项 #57，Wave 5.1 遗留②）**：预警此前只覆盖已派出部队（`GS.armies.eta` 派生、`warnLeadDays=1` 收口），AI 出兵冷却到期当拍才派兵，短程袭击玩家几乎只来得及看到激战场。改为**两拍决策**：`ai.js` 的 `tick` 拆为「定计窗口」与「到期执行」两拍——冷却到期前 `CFG.AI.intentLeadDays = 1` 日，`prePlanIntent` 用与真出兵**同一条 `planAttack` 评分**选最可能目标写 `factions[].aiIntent`（记「虎视」战报，不派兵、不改冷却、每窗口只定一次），到期日 `actOnCooldown`（原 tick 主体原样迁入）用当日情报重新评估执行，兑现即撤广播；防守接管 / 发展期 / 扩张无目标 / 出兵失败等非出兵分支一律先清意图。`view-map.js` 的 `drawApproachWarn` 并入意图派生：同点位提前挂**灰绿不闪烁**的「图谋」角标（与橙色硬闪的「来攻」区分），同目标已挂「来攻」则不重复，攻方灭国（`eliminatedDay`）或目标已入其手则作废不画；`game-state.js` 的 `restoreState` 旧档补 `aiIntent = null`（状态版本仍 v5）。帮助层「来攻预警」条目扩写图谋口径（`AI.intentLeadDays` 派生）、`config-editor` 注册 `AI.intentLeadDays`、对照表重导 **1739 → 1740 字段**。AI 出兵时机与攻守平衡完全不变（`tools/sim-balance.js` 复跑 PASS），只把「要打谁」提前一日亮给玩家。`tools/verify-wave6.js` 133 → **154 项**（定计窗口触发/不派兵/不改冷却/虎视战报/目标非己方、窗口内不重复定、窗口外不定、到期执行清意图且真出兵或重进冷却、防守接管清、发展期清、旧档补默认、预警层接线五条源码断言），十一套全绿，产物重建 SHA256 一致。OPERATIONS 升 v1.33。

> - **实施记录 · 击退回撤观感增强（2027-01-01，改造项 #58，Wave 5.1 遗留③）**：回撤时长此前恒为 `retreatMs = 2600`——相邻节点的短撤只有约 48px 却同样爬满 2.6s（观感弱），多段长路反被压缩成残影。改为**恒速回撤**：`FX` 新增 `retreatCellMs = 340`（逐格毫秒）与 `retreatMinMs = 1700`（最短时长，且 ≥ `siegeMs` 保住「交锋先收尾、退兵走完再散」的队列语义），`view-map.js` 抽时长单点 `retreatLife`（`roadPath` 折线去重格数 × 逐格毫秒再夹下限与上限，折线口径与 `drawRetreat`/`drawMarchRoutes` 同源），`sparkBattle` 入队即算好 `retLife`、`fxLife` 与 `drawRetreat` 都读它（队列寿命与画面推进同一时长，不再各算一份）。**多段行军过境脉冲**（遗留③后半）：残部倒退途经原行军路线上的每个中间节点（城/关）时，该节点亮一枚攻方主色扩散框脉冲——无状态按头部位置渐明渐暗（±1.4 格窗），路过即峰，多段撤军一眼读出「沿原路各站退回」。帮助层回撤秒数改区间派生（`FX_RETREAT_MIN_SEC`~`FX_RETREAT_SEC`）、`config-editor` 注册两字段、对照表重导 **1740 → 1742 字段**。`tools/verify-battle-fx.js` 85 → **91 项**（FX 键齐备、`retreatMinMs ∈ (siegeMs, retreatMs)`、逐格毫秒使典型相邻短撤落在下限、恒速夹取单点与过境脉冲的产物接线），十一套全绿，产物重建 SHA256 一致。OPERATIONS 升 v1.34。

> - **实施记录 · 武将池 44 员四层名额与忠诚/金费再平衡（2027-01-01，改造项 #60，Wave 3 第二刀遗留）**：全池普查（44 员 = 贤才 2 / 群雄 3 / 诸侯 3 / 别部在任 36，金费档分布 800:4 / 1800:16 / 3200:13 / 5000:7 / 8000:4，四层登用成功率带 复算）暴露三处失衡并逐一落地：① `recruitGroups` 名额重定 **sage 4→6 / warlord 4→6 / noble 2→3 / serving 6→8**——诸侯 2 放不下开局三诸侯（公孙度永远不显示的硬伤），贤才/群雄 4 会在灭国清算（§4.1 整邦转在野）后把涌入的名臣裁在面板外；② **排序真失衡**：serving 层 36 员按五维总和降序只列前 6/8，面板永远被 曹操/周瑜/陆逊/孙权/关羽/诸葛亮 这批 8000/5000 金、忠诚 98~100 的终局将占据（成功率 5%~35%，多为废行），1800~3200 金的中坚将（张郃/徐晃/程普/吕蒙 等 20+ 人）永远不可见——新增 `TALENT.tierSortBy` 四层排序配置（sage/warlord/noble = statSum 降序不变，**serving = loyalty 升序**），面板改为先列忠 78~88 的易挖之人（实测前列 8 人 = 严颜/司马懿/魏延/黄忠/法正/张昭/吕蒙/庞统，费 1800~5000 金），挖走一人名单即滚动补位，终局级人物等灭国转在野后自然出现在贤才/群雄层；③ 金费档与忠诚基线复核：800 档仅 许褚(266)/典韦(277)/糜竺(295)/刘璋(283) 四员特型将，「偏科猛将因魅力差（+0.5 主导项）易挖」属招募经济学设计特性而非倒挂，`goldTiers` 门槛与 `recruit.loyaltyK/freeLoyalty/joinLoyalty` 全部不动。亡国之君口径顺带写明：灭国后 `kind:'lord'` 转在野经 `tierOf` 落**群雄层**（非 civil 即 warlord），`tierNotes.warlord` 补「含亡国之君」。帮助层「归属分层」条目直接抄 tierNotes 自动同步、`config-editor` 注册 `tierSortBy` 五键、对照表重导 **1742 → 1747 字段**；概览表「在野 8：贤才 2 / 群雄 4 / 诸侯 2」的人数失真（群雄实 3、诸侯实 3）一并修正。`tools/verify-talent.js` 365 → **370 项**（名额覆盖开局各层人数、tierSortBy 与 tiers 四表同键且取值合法、serving 忠诚升序源码接线、亡国之君落群雄层、产物内联新配额），十一套全绿，产物重建一致。OPERATIONS 升 v1.35。

> - **实施记录 · 修手机端配置界面打不开（2027-01-02，改造项 #67，用户实玩报障）**：手机端点右上 ⚙ 配置中心毫无反应。模拟手机环境（stub `matchMedia('pointer: coarse')` + `innerWidth/innerHeight` 390×844 + 页内 JS 错误角标）实测复现，抓到 `Uncaught TypeError: Cannot read properties of undefined (reading 'clientWidth')`。**根因链**：① `wire()` 给 `wrapEl` 赋 DOM 引用只在主菜单 `boot()` 开局时执行，页面加载时不跑；② `DOMContentLoaded` 串行链 `…initFloat → initOrientation → ConfigEditor.init`，配置绑定排最后；③ 手机竖屏首次 `sync()` 判定 `force !== was` 立即 `relayout()` → `Main.relayout` → `resize()` 读 `wrapEl.clientWidth`，此时 `wrapEl` 尚 undefined → TypeError 同步炸断整个处理器 → **`ConfigEditor.init()` 永不执行 → ⚙ 永不绑定**；此前各 init 已全部完成，故游戏其余功能正常、唯独配置打不开——与报障现象完全吻合。**修复两刀**：`resize()` 开头加 `if (!wrapEl) return;` 空值守卫（单点防御；`wire()` 内部本就有一次 `resize()`，开局路径 sizing 不受影响）；`build-index.js` 的 DOMContentLoaded 链把 `window.ConfigEditor.init()` 挪到 `initOrientation()` **之前**——配置入口不再排在可能出错的环节后面，消掉同类串行脆弱性。**验证**：`tools/verify-config-editor.js` 74 → **76 项**（新增「初始化顺序 ConfigEditor.init 先于 initOrientation」「resize() wrapEl 空值守卫」两条源码断言），十一套回归全绿，产物重建 SHA256 与全新构建一致（`968119e5…`）；浏览器实测 模拟竖屏加载页（**无 JSERR**，修复前同环境有 TypeError 角标）→ 开局 → 点 ⚙ → 配置中心正常打开（分类导航/字段表单/搜索/导出重置全渲染）。OPERATIONS 升 v1.37（§14 常见问题补条目）。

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
>
> 现有 Node 校验脚本：`tools/verify-routes.js`（路网同源审计：视觉边集合 = 逻辑边集合、无幽灵穿越、`link` ⇔ `neighbors` 对齐、`connects` 派生、占关 vs 绕行门控代价（三边关按「≥ +8 日或不通」、中原要冲按「绕行 > 经关」分层，见 §3.14）、国境门户只经关隘、三方陆上接触面唯一、**三条边关走廊占领/未占领两侧的出兵目标集与出发节点集**（§3.15）、AI 与面板复用军事层可达集的源码断言、**出兵面板敌邦分组在三种开局下不重不漏且可达目标都有组可归**（§3.15 第二轮），39 项 + 8 段诊断，**改地图坐标/邻接表/势力表必先跑**）、`tools/verify-military.js`（数据/势力城数与地理分区/寻路与关隘门控/`routeBlockers`/行军结算/指令入口，100 项）、`tools/verify-wave4.js`（开局选势力/存档往返与校验/读档补默认/胜负判定分支/开局即流动与 AI 行动面，75 项）、`tools/verify-wave5.js`（防守指令三档投入与拒绝路径/多退少补不变量/结算读加成与城破与里程碑联动/到期清理/旬事件全链与三种托管/里程碑两类判定/存档承载新字段/Clock 结算链顺序（Wave 5.2 起 11 步，含围城结算插在行军之后）与暂停冻结，169 项）、`tools/verify-battle-fx.js`（`CFG.FX` 时长与上限/`settleMarch` 六条抵达分支的 `battle` 载荷与广播时序/击退回撤事实与归建增量同源/一场抵达恰一条/载荷零渲染参数/构建产物接线，84 项）、`tools/verify-siege.js`（`CFG.SIEGE` 完整性与 `FX.siegeMs < CLOCK.dayMs` 的状态/特效分层/抵达三档与 `city.siege` 初值/围城逐日消耗曲线与单调递减/终局五态（破城·开降·力竭·援至·期满）/久围民疲（生变当日公式级断言、整轮只生一次、`via='surrender'`、压退不开降）/多家争城的 `rivalLossPct` 互耗与守军按路数叠加/`reliefOutlook` 与 `settleSiege` 同源（按 `need` 驰援在真实结算里确实压退）/同势力并兵合围与异势力各自成路同日叠加/关隘仍当日结算/`assaultOutlook` 与抵达结果同源/`siege` 载荷白名单与 `city.siege` 键集合/跨己方关隘的两跳驰援（出发节点归属走 `nodeOwner`，§3.15）/clock·prototype·view-map·view-ui·CSS 的源码接线与产物内联，220 项）、`tools/verify-wave6.js`（AI 权重表 13 键为正与评分罚分/扩张目标加权与同盟出局/威胁估计与设防阈值边界/后方回援绕关可达/冷却错峰与读档补基线/`AI.tick` 冒烟/`prototype` 与构建产物接线，61 项）。七者都只 require 纯逻辑模块，不依赖 DOM（`verify-routes.js` 为取 `ViewUI.attackGroups()` 会连 `pixel-anim/talent/diplomacy/view-ui` 一起 require，但只调纯派生函数、不 `init()` 也不碰任何节点），`verify-wave4.js` 对 `prototype.js` 只做源码文本断言，不加载；`verify-wave5.js` 与 `verify-battle-fx.js`、`verify-siege.js` 同样不加载 `prototype.js` / `view-ui.js` / `view-map.js`（`verify-siege.js` 对这些层做源码文本断言），前者时钟用例只 stub `requestAnimationFrame` 并注入钩子以驱动单帧结算），视图层效果一律在页面内断言；新增波次按同样口径补脚本并把项数写进实施记录。

---

## 6. 依赖与关键路径

```text
Wave 0 (地基)
  ├─→ Wave 1 (内政) ─→ Wave 2 (出兵) ─┬─→ Wave 3 (人才外交) ─┐
  │                                    └─→ Wave 4 (存档胜负) ─┼─→ Wave 5 (防守/事件/里程碑)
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
| 防守过强致 AI 攻不下城 | Wave 5 | 加成上限 0.30 + 持续 10 日 + 投兵扣金三重成本；30 日对照校验攻守平衡 |
| 事件打断节奏 | Wave 5 | 同旬上限 1 件 + "全部忽略"开关 |
| AI 滚雪球 | Wave 6 | 难度档 + 弱者发展加成 |

---

## 8. 波次验收清单（汇总）

- [x] **Wave 0**：`GameState` 单一状态源；地图/装裱/交互/时钟/AI 攻城与改造前一致（2026-12-12）
- [x] **Wave 1**：8 操作生效；政令点耗尽可拒；4× 恢复加快（2026-12-12）
- [x] **Wave 2**：玩家出兵可见行军、抵达结算、易主涂色；与 AI 共用逻辑（2026-12-13）
- [x] **Wave 3**：44 位武将池（12 专属立绘+通用换色）可登用/任命；五维真实影响产出、战力、带兵上限、开发、征兵与旬事件；外交关系矩阵 + 宣战/停战/赠礼/结盟/请兵落地，结盟改变 AI 目标选择（同盟权重 0 即不出现在进攻池）、AI 发展期也会用人（2026-12-18，子批①②③）
- [x] **Wave 4**：主菜单可选势力开局；存档可读且恢复玩家势力；胜负可判；版本校验有效（2026-12-14）
- [x] **Wave 5**：防守指令扣兵扣金/加成结算/到期失效/存档保留；旬事件按权触发需处置；里程碑（含设防击退）解锁；随暂停停（2026-12-15）
- [x] **Wave 5.1**：玩家与 AI 的攻城、夺关、进驻在目标节点都有激战表现（冲击帧 / 对峙牌 / 战果条 / 易主脉冲 + 换旗色），击退时残部沿原路退回出发节点（撤回虚线 + 残兵牌 + 播报带兵数与归建城），并有「来攻」预警；特效不入状态、不刷屏（2026-12-16）
- [x] **Wave 5.2**：攻城按战力比分三档（占优当日破城 / 均势转围城 / 悬殊当日击退），围城逐日折守军、磨城墙、压民心并五态收场（破城 / 开降 / 力竭 / 援至 / 期满 ≤6 日），城下持续显示合围环 + 营寨 + `围 n/N` 进度牌，出兵面板预判与结算同源，己方被围可派邻城驰援解围；围城入状态随存档恢复、关隘不参与（2026-12-16）。补丁（2026-12-17）：民心 ≤ 45 生变、≤ 32 且围军仍压得住即开降，异势力围军 `rivalLossPct` 互耗，AI 解围改 `reliefOutlook` 抵达日预判（压不退则就地设防）
- [x] **Wave 7 · 侦察指令**（§3.16，2026-12-26）：非己方动态军情按快照新鲜度分精确/粗略/陈旧三档，侦察刷新情报并揭示在途来攻；`state.intel` 随存档保留、旧档可续玩、不升状态版本、不新增每日结算步骤（2026-12-26）
- [x] **Wave 6**：AI 加权/难度可辨；科技加成生效（2026-12-27，刀1 加权状态机 / 刀2 难度档 / 刀3 科技三刀交付）

---

## 9. 下一步

Wave 0、1、2、4、5、5.1、5.2 均已完成（见各自实施记录）：玩家能选势力开局、走内政与出兵扩张、招揽武将委任三职、以外交结盟请兵或议和、强攻不克则围城耗守、设防守住攻势、每旬处置随机事件并推进霸业里程碑，战场胜负与相持进程在地图与播报上都看得见，被自动存档兜住进度，并在一局结束时看到明确结算——**"完整一局"已可交付且不再退化为纯挂机**。Wave 3（人才与外交）、Wave 7（侦察军情）与 Wave 6 三刀（AI 加权状态机、难度档、科技）也已交付，**全部波次收官**。

- ~~**Wave 5**~~（**2026-12-15 已交付**）：防守指令 + 旬事件 + 里程碑落地，"自由发展退化为挂机"这一风险已闭环；`city.defend` / `city.mods` / `events` / `milestones` 随状态版本 v3 入档，读档按当前日判定防御是否仍有效。
- ~~**Wave 5.1**~~（**2026-12-16 已交付**）：战况可视化补齐"打仗看不见"的界面缺口（见 §6.5 与 Wave 5.1 实施记录）；`battle` 事件与 `CFG.FX` 为纯表现层契约，Wave 6 的 AI 加权与防守反击可直接复用同一事件。
- ~~**Wave 5.2**~~（**2026-12-16 已交付**）：围城相持把「抵达即瞬时结算」改为「占优速克 / 均势相持 / 悬殊击退」，让 §3.6 的 10 日设防与「援军解围」在时间维度上真正生效（见 §6.6 与 Wave 5.2 实施记录）；`army.phase` / `city.siege` 随状态版本 v4 入档，围城消耗与终局全部复用单日结算链路，Wave 6 的 AI 加权可直接读 `assaultOutlook` 的三档结果与 `reliefOutlook` 的抵达日预判做取舍（后者已把"援军赶到那天城还剩多少"算清楚，加权只需比代价）。
- ~~**Wave 3**~~（**2026-12-18 已交付**，子批①②③）：`js/systems/talent.js` 与 `js/systems/diplomacy.js` 落地 44 位武将池（12 专属立绘 + 通用换色）、一城三职任命、五维十二项加成，以及关系矩阵 + 宣战/停战/**赠礼**/结盟/请兵 + 夺城与挖角钩子；武将数据不新建 `generals-data.js`，直接进 `GENERALS` 分区（§3.8 配置中心优先）。外交三态由关系与到期日派生，**状态版本保持 v5**、每日结算链一步不加（理由见 Wave 3 实施记录 · 子批③）。
- ~~**Wave 6 刀1**~~（**2026-12-27 已交付**）：AI 加权状态机迁入 `js/systems/ai.js`，`aiCooldown` 落 `GS.factions[].aiCooldown`（`CFG.AI.factions` 与 `isPlayer` 的重复语义已于 2026-12-14 收敛，配置项已删；见 Wave 6 实施记录）。~~刀2 难度档~~与~~刀3 科技~~也已交付（**均于 2026-12-27**，见 Wave 6 实施记录 · 刀2 / 刀3）。

**防守指令**随 Wave 5 交付（见 §3.6 与 Wave 5 实施记录），与"守住一次进攻"里程碑同波次落地；Wave 6 的 AI"防守阶段"复用同一 `defend` 指令。**侦察指令**随 Wave 7 交付（见 §3.16），采用情报时效与精度路线，不引入战争迷雾。波次验收清单（§8）已全部勾选——Wave 0–7 含 Wave 6 三刀于 2026-12-27 收官。
