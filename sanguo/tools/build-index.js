/**
 * 构建单文件自包含原型：把主题变量 + 两个 CSS + 16 个 JS 内联进 index.html。
 * 目的：任何预览/双击都能运行，不依赖跨目录相对路径（解决"交互不行"的加载问题）。
 * 模块内联顺序（依赖优先，见 DEVELOPMENT-PLAN.md §1.2）：
 *   game-config（基础数据配置中心，须最先）→ pixel-art → pixel-anim → game-data
 *   → game-state → storage → command → systems/economy → systems/military
 *   → systems/victory → systems/events → systems/milestones → clock → view-map
 *   → prototype → view-ui
 * 用法：node tools/build-index.js  （在 sanguo/ 目录下执行）
 */
'use strict';
var fs = require('fs');
var path = require('path');
var root = path.resolve(__dirname, '..');
function read(p) { return fs.readFileSync(path.join(root, p), 'utf8'); }

var jsGameConfig = read('js/game-config.js');
require(path.join(root, 'js/game-config.js'));   // 取真实时钟参数，帮助文案不与配置漂移
var DAY_SECONDS = Math.round(global.GameConfig.CLOCK.dayMs / 1000);
var MARCH_TILES_PER_DAY = global.GameConfig.MILITARY.marchTilesPerDay;   // 行军节奏：天数按道路格数派生
var SAVE_EVERY_DAYS = global.GameConfig.STORAGE.saveEveryDays;           // 存档节奏：文案随配置走
// Wave 5 帮助文案派生自配置，数值调参不再和说明漂移
var MIL = global.GameConfig.MILITARY;
var ATK_PCT = Math.round(MIL.atkPct * 100);
var DEF_PCT = Math.round(MIL.defPct * 100);
var WALL_BONUS = MIL.wallBonus;
var DEFEND = MIL.defend;
var DEFEND_TIERS = DEFEND.tiers.map(function (t) {
  return t.label + '（投 ' + Math.round(t.troopsPct * 100) + '% 兵 / ' + t.gold + ' 金 / 战力 +' + Math.round(t.bonus * 100) + '%）';
}).join('、');
var DEFEND_DAYS = DEFEND.durationDays;
var EV = global.GameConfig.EVENTS;
var XUN_DAYS = EV.xunDays;
var EVENT_KINDS = EV.defs.length;
var MILESTONES = global.GameConfig.MILESTONES;
var MILESTONE_TOTAL = MILESTONES.length;
var MILESTONE_TEXTS = MILESTONES.map(function (m) { return m.text; }).join(' / ');
var EVENT_NAMES = EV.defs.map(function (d) { return d.name; }).join(' / ');
var CMD_COST_DEFEND = global.GameConfig.DECREE.costs.defend;
// Wave 5.1 战况表现文案同样派生自配置（时长调参后说明不漂移）
var FX = global.GameConfig.FX;
var FX_SIEGE_SEC = (FX.siegeMs / 1000).toFixed(1);
var FX_WARN_DAYS = FX.warnLeadDays;
var FX_RETREAT_SEC = (FX.retreatMs / 1000).toFixed(1);
// Wave 5.2 围城相持：判定阈值与每日损耗同样派生自配置，调参后说明不漂移
var SP = global.GameConfig.SIEGE;
var SIEGE_MIN = (SP.maxDays * global.GameConfig.CLOCK.dayMs / 60000).toFixed(1);   // 1× 下围满的分钟数
function fmtHelp(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
var jsPixelArt  = read('js/pixel-art.js');
var jsPixelAnim = read('js/pixel-anim.js');
var jsGameData  = read('js/game-data.js');
var jsGameState = read('js/game-state.js');
var jsStorage   = read('js/storage.js');
var jsCommand   = read('js/command.js');
var jsEconomy   = read('js/systems/economy.js');
var jsMilitary  = read('js/systems/military.js');
var jsVictory   = read('js/systems/victory.js');
var jsEvents    = read('js/systems/events.js');
var jsMilestones = read('js/systems/milestones.js');
var jsClock     = read('js/clock.js');
var jsViewMap   = read('js/view-map.js');
var jsPrototype = read('js/prototype.js');
var jsViewUI    = read('js/view-ui.js');
var cssPixel    = read('css/pixel.css');
var cssProto    = read('css/prototype.css');

var themeCSS = [
  ':root{--background-color:#f0f2f5;--text-color:#333;--header-color:#2c3e50;--card-bg:#fff;--card-shadow:rgba(0,0,0,.1);--card-text:#2c3e50;--card-description:#666;--button-bg:#3498db;--button-text:#fff;--header-bg:#fff}'
].join('\n');

// 接入 flea-game 站点后的补充样式：
// - float-tr 的返回按钮用 fa 图标，统一尺寸并让图标居中；
// - 隐藏右下角站点评轮/分享 FAB，避免压住本游戏右下角的缩放/速度控件
//   （沿用 cs 的「游戏态隐藏 FAB」策略，全屏地图无主菜单故全程隐藏）。
var siteCSS = [
  '.float-tr .float-btn{display:flex;align-items:center;justify-content:center;padding:0;font-size:14px}',
  'body #flea-comments-fab,body #flea-share-fab,body .flea-comments-fab,body .flea-share{display:none!important}'
].join('\n');

var body = [
  // 强制横屏舞台：所有 UI 层都在其中，旋转舞台即旋转整个游戏
  '  <div id="stage">',
  // 全屏地图
  '  <div id="mapWrap"><canvas id="mapCanvas"></canvas></div>',
  '',
  // 左上：状态 HUD（默认收起，点击展开速度/城池/势力/金粮兵）——实时制：日期常驻，其余收进展开区
  '  <div class="hud px-frame" id="hud">',
  '    <button class="hud-toggle" id="hudToggle" title="展开/收起详情" aria-label="展开或收起详情">',
  '      <span class="tb-block"><span class="tb-label">第</span><span class="tb-value" id="gameDay">1</span><span class="tb-label">日</span></span>',
  '      <span class="tb-block tb-extra"><span class="tb-label">速度</span><span class="tb-value" id="speedBadge">1×</span></span>',
  '      <span class="tb-block tb-extra"><span class="tb-label">城</span><span class="tb-value" id="cityCount">0</span></span>',
  '      <span class="tb-block tb-extra hud-faction"><span class="tb-label">势力</span><span class="tb-value" id="factionName">魏</span></span>',
  '      <span class="hud-flag" id="hudFlag" title="当前势力"></span>',
  '      <span class="hud-caret">▾</span>',
  '    </button>',
  '    <div class="hud-extra">',
  '      <div class="tb-block"><span class="tb-label">金</span><span class="tb-value" id="resGold">0</span></div>',
  '      <div class="tb-block"><span class="tb-label">粮</span><span class="tb-value" id="resFood">0</span></div>',
  '      <div class="tb-block"><span class="tb-label">兵</span><span class="tb-value" id="resTroops">0</span></div>',
  '      <div class="tb-block"><span class="tb-label">霸业</span><span class="tb-value" id="msProgress">0/0</span></div>',
  '    </div>',
  '  </div>',
  '',
  // 右上：返回主菜单 / 帮助（「←」由 view-ui 接管：对局中回三分天下标题画面，
  // 站点首页只从标题画面的「游戏中心」离开；主题切换按钮已移除）
  '  <div class="float-tr">',
  '    <button id="back-button" class="float-btn px-btn" title="返回主菜单"><i class="fas fa-arrow-left"></i></button>',
  '    <button id="helpBtn" class="float-btn px-btn" title="操作说明">?</button>',
  '  </div>',
  '',
  // 右下：缩放 + 时间控制（暂停/调速，实时制无结束回合）——可收起为角标（横屏手机默认收起，避免遮挡贴点弹出的城池卡）
  '  <div class="float-br" id="floatBr">',
  '    <button id="brPeek" class="br-peek px-btn" title="展开 缩放/速度">▶1×</button>',
  '    <div class="br-panel">',
  '      <button id="brCollapse" class="br-collapse px-btn" title="收起 缩放/速度">▾</button>',
  '      <div class="zoom-float px-frame">',
  '        <button id="zoomOutBtn" title="缩小">−</button>',
  '        <span id="zoomLevel">100%</span>',
  '        <button id="zoomInBtn" title="放大">+</button>',
  '        <button id="fitBtn" title="铺满视图">铺满</button>',
  '      </div>',
  '      <div class="speed-float px-frame">',
  '        <button id="pauseBtn" class="pause-btn" title="暂停/继续">⏸</button>',
  '        <button data-speed="1" class="active" title="1 倍速">1×</button>',
  '        <button data-speed="2" title="2 倍速">2×</button>',
  '        <button data-speed="4" title="4 倍速">4×</button>',
  '      </div>',
  '    </div>',
  '  </div>',
  '',
  // 右侧悬浮：信息卡（点选后弹出）
  '  <div class="float-card px-frame" id="floatCard">',
  '    <button class="card-close px-btn" id="cardClose" aria-label="关闭">×</button>',
  '    <div id="cardHead" class="card-head"></div>',
  '    <div class="info-card" id="infoCard"></div>',
  '    <div id="cityOps" class="city-ops"></div>',
  '  </div>',
  '',
  '  <div id="toast"></div>',
  '',
  // Wave 5 · 旬事件浮层（顶部居中，非阻断：不点也会按默认选项托管了结；内容由 ViewUI.renderEventPanel 渲染）
  '  <div id="evtPanel" class="evt-panel px-frame" role="status" aria-label="旬事件"></div>',
  '',
  // Wave 4 · 主菜单（像素标题画面，进页面先盖住对局；内容由 ViewUI.renderMenu 渲染：择势力开局 / 继续 / 操作说明 / 删除存档 / 游戏中心）
  '  <div id="mainMenu" class="main-mask" role="dialog" aria-label="主菜单"></div>',
  '',
  // Wave 4 · 终局结算（胜负判定后由 ViewUI.showResult 填充并展开）
  '  <div id="resultMask" class="result-mask" role="dialog" aria-label="本局结算"></div>',
  '',
  '  <div id="helpMask" class="help-mask" role="dialog" aria-label="操作说明">',
  '    <div class="help-box px-frame">',
  '      <h2>操作说明 <button id="helpClose" class="help-close px-btn" aria-label="关闭">×</button></h2>',
  '      <div class="help-sec">',
  '        <h3>实时发展 · 时间控制</h3>',
  '        <div class="help-grid">',
  '          <div class="help-line"><b>时间自动流动</b> — 无回合、无「结束回合」；<b>点「开局」即以 1× 流动</b>，每 1 日约 ' + DAY_SECONDS + ' 秒，资源随城池持续产出</div>',
  '          <div class="help-line"><b>暂停 / 继续</b> — 右下 ⏸/▶ 按钮，暂停后时间停止但指令仍可下达；点任一速度档（1×/2×/4×）立即恢复流动</div>',
  '          <div class="help-line"><b>调速</b> — 右下 1× / 2× / 4× 快进，观察 AI 发展与攻城</div>',
  '          <div class="help-line"><b>AI 自主行动</b> — 未选中的两家势力按时独立征兵/出兵，攻下城池会即时易主涂色</div>',
  '        </div>',
  '      </div>',
  '      <div class="help-sec">',
  '        <h3>地图操作</h3>',
  '        <div class="help-grid">',
  '          <div class="help-line"><b>拖动 / 滑动平移</b> — 按住地图拖动查看，手机端单指滑动；双指捏合时由两指中点带动地图；「铺满」下地图**横向铺满画面**（左右不留底纹、也不横向拖），上下方向拖拉看北南两端；放大后拖到边缘，那一侧的木框会贴住画面边</div>',
  '          <div class="help-line"><b>缩放</b> — 滚轮、手机双指捏合/张开，或点 +/− 按钮（捏合以两指中点为锚，地图跟着手指走）；「铺满」回到横向铺满视角（缩小到该倍率以下可看整幅地图），转屏/进出全屏会自动重排（手动缩放过则保留倍率）</div>',
  '          <div class="help-line"><b>点选详情</b> — 点城池/关隘，右侧弹出的卡片看兵力·粮钱·建筑·相邻</div>',
  '          <div class="help-line"><b>展开详情</b> — 点左上 HUD 展开速度·城池·势力·金粮兵·霸业进度；再点一次收起</div>',
  '          <div class="help-line"><b>手机横屏</b> — 竖屏打开自动转为横屏；横握手机即为正向，方向反了点顶部「翻转」，顶部提示条可点「收起▲」让出画面</div>',
  '        </div>',
  '      </div>',
  '      <div class="help-sec">',
  '        <h3>操作栏 · 9 个图标各做什么</h3>',
  '        <div class="help-ops">',
  '          <div class="help-op"><i class="help-sprite" data-sprite="tax"></i><span><b>税收</b> ✅ 调税率，高税多金但降民心</span></div>',
  '          <div class="help-op"><i class="help-sprite" data-sprite="farm"></i><span><b>开发</b> ✅ 花钱提升商业/农业</span></div>',
  '          <div class="help-op"><i class="help-sprite" data-sprite="build"></i><span><b>建造</b> ✅ 建/升级 6 类建筑</span></div>',
  '          <div class="help-op"><i class="help-sprite" data-sprite="recruit"></i><span><b>征兵</b> ✅ 花钱粮招兵</span></div>',
  '          <div class="help-op"><i class="help-sprite" data-sprite="attack"></i><span><b>出兵</b> ✅ 调兵 / 攻城 / 占关</span></div>',
  '          <div class="help-op"><i class="help-sprite" data-sprite="defend"></i><span><b>防守</b> ✅ ' + DEFEND.tiers.length + ' 档设防，限时提守军战力</span></div>',
  '          <div class="help-op"><i class="help-sprite" data-sprite="scout"></i><span><b>侦察</b> ⛔ 后续开放</span></div>',
  '          <div class="help-op"><i class="help-sprite" data-sprite="diplomacy"></i><span><b>外交</b> ⛔ Wave 3 开放</span></div>',
  '          <div class="help-op"><i class="help-sprite" data-sprite="talent"></i><span><b>招揽</b> ⛔ Wave 3 开放</span></div>',
  '        </div>',
  '        <div class="help-line help-tip">选中己方城池才亮起；点亮的图标点开会展开参数面板，灰色的点一下会告诉你原因。</div>',
  '      </div>',
  '      <div class="help-sec">',
  '        <h3>内政 · 点选己方城池</h3>',
  '        <div class="help-grid">',
  '          <div class="help-line"><b>税收</b> — 5%~30% 六档，高税提产但降民心；每次 1 政令点</div>',
  '          <div class="help-line"><b>开发</b> — 8000 金，商业/农业各 +12，提升粮钱产出</div>',
  '          <div class="help-line"><b>建造</b> — 6 类建筑、每城 4 槽、每类最高 3 级；城墙 +8000 城防</div>',
  '          <div class="help-line"><b>征兵</b> — 0.55 金 + 0.35 粮/兵，兵舍/魅力提升单次上限</div>',
  '        </div>',
  '      </div>',
  '      <div class="help-sec">',
  '        <h3>出兵 · 操作面板第 5 项</h3>',
  '        <div class="help-grid">',
  '          <div class="help-line"><b>选目标</b> — 己方城调兵进驻 / 敌城攻打 / 关隘占领；按势力分组、组内近者在前；被未占关隘阻断的目标仍列出但置灰划线，写明「需先占领某关」或「沿途还有他方城池」</div>',
  '          <div class="help-line"><b>从关隘出兵</b> — 占领后选关隘，驻军可作出发节点；点未占关隘可反向选出发地攻打（无可达出发节点时出兵置灰，原因取该关的连通城）</div>',
  '          <div class="help-line"><b>选兵数</b> — 快捷档只填充输入框，可自定义；至少 1000 兵，出征即扣兵、扣 1 政令点</div>',
  '          <div class="help-line"><b>行军战斗</b> — 走道路最短路线，按格数计日（' + MARCH_TILES_PER_DAY + ' 格/日），仅经己方走廊；胜留驻 40%战力、退回 60%兵，败守军折至 75%、残部退回 50%</div>',
  '          <div class="help-line"><b>围城相持</b> — 兵至城下不再一帧定胜负：战力比 ≥ ' + SP.swiftRatio + ' 当日破城，&lt; ' + SP.withdrawRatio + ' 当日退回，其间转入围城（最长 ' + SP.maxDays + ' 日，1× 约 ' + SIEGE_MIN + ' 分钟）。相持期间围军每日损 ' + Math.round(SP.atkDailyLossPct * 100) + '%、守军日损 ' + Math.round(SP.defDailyLossPct * 100) + '%、城墙日磨 ' + Math.round(SP.wallWearPct * 100) + '%、民心日降 ' + SP.moraleDailyDrop + '，时间站在攻方一边；守军援至把战力比压回 ' + SP.withdrawRatio + ' 以下则围军自退，期满不克亦退。关隘无民心粮草可耗，仍是当日结算</div>',
  '          <div class="help-line"><b>久围民疲</b> — 民心降到 ' + SP.riotMorale + ' 以下，围城之下即生民变（守军逃散 ' + Math.round(SP.riotGuardLossPct * 100) + '%、城墙再损 ' + Math.round(SP.riotWallLossPct * 100) + '%，每轮围城只生一次）；继续降到 ' + SP.surrenderMorale + ' 以下且围军仍压得住，城内应开降、不战而得。所以重税或疫病之后被围，城会塌得更快。城下若同时有异势力围军（多家争同一城），彼此不容、每日额外互耗 ' + Math.round(SP.rivalLossPct * 100) + '%/家</div>',
  '          <div class="help-line"><b>围城表现</b> — 被围城池在地图上挂攻方主色的合围环与城侧营寨，右侧进度牌写「围 n/' + SP.maxDays + '」+ 围军合计 + 守军剩余条；信息卡同步「被围 第 n/N 日 · 攻方兵力」与民心标签（将生变 / 将开降），出兵面板按你填的兵数即时预判「可速克 / 围城相持 / 难以得手」。己方城被围时 AI 按同一套公式估援：算得出能压退才派够用的兵，压不退就就地设防拖住相持</div>',
  '          <div class="help-line"><b>激战表现</b> — 抵达开打当场在目标节点铺约 ' + FX_SIEGE_SEC + ' 秒激战场：城头冲击帧、左右攻守对峙牌、上浮战果条（易主 / 夺关 / 开降 / 击退 / 民变 / 进驻 + 双方兵力），占领瞬间再叠一圈新主色的易主脉冲并即时改旗色；打不下来时残部沿原路退回出发节点（约 ' + FX_RETREAT_SEC + ' 秒的撤回虚线与残兵牌），玩家与 AI 的仗都同一套表现</div>',
  '          <div class="help-line"><b>来攻预警</b> — 敌军将在 ' + FX_WARN_DAYS + ' 日内抵达且目标不是你的地盘时，该城/关右上角挂一枚攻方主色的「来攻」角标，同目标多路合并计数；同屏最多 ' + FX.maxConcurrent + ' 处激战场，战报队列 ' + FX.toastQueueCap + ' 条，超出折叠成「另有 N 处」</div>',
  '          <div class="help-line"><b>待开放</b> — 侦察 / 外交 / 招揽 / 武将 / 科技将在后续版本开放</div>',
  '        </div>',
  '      </div>',
  '      <div class="help-sec">',
  '        <h3>防守 · 旬事件 · 霸业里程碑</h3>',
  '        <div class="help-grid">',
  '          <div class="help-line"><b>设防</b> — 选己方城 → 防守 → 三档投入：' + DEFEND_TIERS + '；每次 ' + CMD_COST_DEFEND + ' 政令点，投兵后城内至少留 ' + DEFEND.minKeep + ' 兵</div>',
  '          <div class="help-line"><b>效果</b> — 有效期内（' + DEFEND_DAYS + ' 日）敌军来攻，守方战力按 ' + DEF_PCT + '% + 档位加成算，城墙 ' + fmtHelp(WALL_BONUS) + ' 照常叠加；到期姿态清零、投入兵力不退还</div>',
  '          <div class="help-line"><b>重申</b> — 同一城可反复下令：档位与到期日刷新，投兵差额多退少补（升档补投、降档退回城内）；关隘沿用天险加成，不支持设防</div>',
  '          <div class="help-line"><b>旬事件</b> — 每 ' + XUN_DAYS + ' 日（旬首日）有 ' + Math.round(EV.chance * 100) + '% 概率命中 ' + EVENT_KINDS + ' 类事件之一（' + EVENT_NAMES + '），同旬最多 1 件、其余旬平静；顶部浮层给 2 个选项，不处置满 ' + EV.autoAfterDays + ' 日或点「全部忽略」即按默认选项托管</div>',
  '          <div class="help-line"><b>事件效果</b> — 只调该城粮/钱产出系数（带到期日）与民心，不动粮兵底数；AI 两家同步吃这套判定，只是不弹窗</div>',
  '          <div class="help-line"><b>霸业里程碑</b> — ' + MILESTONE_TEXTS + '；达成即入日志、HUD「霸业」计数 +1 并发小额奖励（金币 / 政令点）</div>',
  '          <div class="help-line"><b>随暂停停</b> — 旬事件、防御到期与里程碑扫描都挂在每日结算里，暂停即一并冻结</div>',
  '        </div>',
  '      </div>',
  '      <div class="help-sec">',
  '        <h3>主菜单 · 存档与胜负</h3>',
  '        <div class="help-grid">',
  '          <div class="help-line"><b>选势力开局</b> — 标题画面点魏/蜀/吴择一，再按「开局」进入对局并<b>立即按 1× 流动</b>；选定即为玩家，其余两家交给 AI</div>',
  '          <div class="help-line"><b>自动存档</b> — 每 ' + SAVE_EVERY_DAYS + ' 游戏日、城池/关隘易主、势力覆灭/终局、返回主菜单与离开页面（刷新/关标签）时自动写入浏览器本地；写不进去会当场告诉你，不会假称已保存</div>',
  '          <div class="help-line"><b>返回主菜单</b> — 对局中点右上「←」回到标题画面：时间暂停并即时存档，之后可「继续作战」接回，或换势力重开；要回站点游戏中心，在标题画面点「游戏中心」</div>',
  '          <div class="help-line"><b>继续 / 删除</b> — 标题画面「继续作战」读取存档（读档后默认暂停），可随时删除存档</div>',
  '          <div class="help-line"><b>胜负判定</b> — 占满 18 城即胜；领地尽失判负；第 365 日仍未分胜负按城池数定胜</div>',
  '          <div class="help-line"><b>版本校验</b> — 存档版本与当前不一致会拒绝读取并提示，不会污染本局</div>',
  '          <div class="help-line"><b>结算界面</b> — 终局弹出三家版图统计，可「再来一局」或回标题画面换势力</div>',
  '        </div>',
  '      </div>',
  '      <div class="help-sec">',
  '        <h3>战斗 · 双方兵力怎么算</h3>',
  '        <div class="help-grid">',
  '          <div class="help-line"><b>攻方战力</b> — 出征兵 × ' + ATK_PCT + '%（攻城/攻关通用）</div>',
  '          <div class="help-line"><b>守方战力</b> — 守军 × ' + DEF_PCT + '% + 城防加成 + 设防加成<i>（设防期间守军含布防兵）</i></div>',
  '          <div class="help-line"><b>城池加成</b> — 仅建「城墙」才 +' + fmtHelp(WALL_BONUS) + '</div>',
  '          <div class="help-line"><b>设防加成</b> — 下令防守后 ' + DEFEND_DAYS + ' 日内守军系数 +' +
    DEFEND.tiers.map(function (t) { return Math.round(t.bonus * 100) + '%'; }).join(' / ') + '（三档对应）；城破即失效</div>',
  '          <div class="help-line"><b>关隘加成</b> — 天险恒 +' + fmtHelp(WALL_BONUS) + '（无需城墙，也不吃设防）</div>',
  '        </div>',
  '        <div class="help-line help-tip"><b>判定</b> — 攻方战力 &gt; 守方战力才算胜，相等算败</div>',
  '        <div class="help-line help-tip"><b>胜</b> — 目标留驻 = 攻方战力 × 40%（≈出征兵 × 18%），出发地回收 60% 出征兵；城易主/关被占并染旗</div>',
  '        <div class="help-line help-tip"><b>败</b> — 目标守军降到 75%，出发地回收 50% 出征兵（不至于空城）</div>',
  '        <div class="help-line help-tip"><b>友方进驻</b> — 不战斗，兵力 100% 并入目标</div>',
  '        <div class="help-line help-tip"><b>例</b> — 3 万兵打中立关（驻军 6000）：攻 13,500 vs 守 11,000 → 胜，关上留 5,400，出发城回 18,000</div>',
  '      </div>',
  '      <div class="help-sec">',
  '        <h3>攻城 vs 攻关 · 并排对比</h3>',
  '        <table class="help-cmp">',
  '          <thead><tr><th>对比项</th><th>攻敌方城池</th><th>攻 / 占关隘</th></tr></thead>',
  '          <tbody>',
  '            <tr><td>守方加成</td><td>守军 × ' + DEF_PCT + '%（设防后最高 × ' + (DEF_PCT + Math.round(DEFEND.tiers[DEFEND.tiers.length - 1].bonus * 100)) + '%）+ 城墙 ' + fmtHelp(WALL_BONUS) + '<br>（城墙需先建）</td><td>驻军 × ' + DEF_PCT + '% + 天险 ' + fmtHelp(WALL_BONUS) + '<br>（恒有，不可设防）</td></tr>',
  '            <tr><td>胜了以后</td><td>城易主、涂色换旗</td><td>关被占、走廊打通</td></tr>',
  '            <tr><td>其余规则</td><td colspan="2">攻方战力、胜败结算完全相同</td></tr>',
  '          </tbody>',
  '        </table>',
  '        <div class="help-line help-tip"><b>记住</b> — 只有「加成来源」和「赢了之后」不同；攻关固定多 8000 门槛，要带更多兵。</div>',
  '      </div>',
  '      <div class="help-sec">',
  '        <h3>事件日志</h3>',
  '        <div class="log-list" id="eventLog"></div>',
  '      </div>',
  '      <div class="help-sec">',
  '        <h3>势力（旗帜按势力主色换色）</h3>',
  '        <div class="help-grid">',
  '          <span class="help-swatch"><i class="help-sprite" data-sprite="flag" data-faction="wei"></i>魏 · 蓝</span>',
  '          <span class="help-swatch"><i class="help-sprite" data-sprite="flag" data-faction="shu"></i>蜀 · 深绿</span>',
  '          <span class="help-swatch"><i class="help-sprite" data-sprite="flag" data-faction="wu"></i>吴 · 朱红</span>',
  '          <span class="help-swatch"><i class="help-sprite" data-sprite="pass"></i>中立关隘 · 木棕灰岩</span>',
  '        </div>',
  '      </div>',
  '      <div class="help-sec">',
  '        <h3>地形与地物（实际地图素材缩略图）</h3>',
  '        <div class="help-grid">',
  '          <span class="help-swatch"><i class="help-sprite" data-sprite="plain"></i>平原</span>',
  '          <span class="help-swatch"><i class="help-sprite" data-sprite="plain_farm"></i>农田</span>',
  '          <span class="help-swatch"><i class="help-sprite" data-sprite="mountain"></i>山地</span>',
  '          <span class="help-swatch"><i class="help-sprite" data-sprite="mountain_snow"></i>雪峰</span>',
  '          <span class="help-swatch"><i class="help-sprite" data-sprite="forest"></i>森林</span>',
  '          <span class="help-swatch"><i class="help-sprite" data-sprite="forest_bamboo"></i>竹林</span>',
  '          <span class="help-swatch"><i class="help-sprite" data-sprite="river"></i>河流（实时流动）</span>',
  '          <span class="help-swatch"><i class="help-sprite" data-sprite="road"></i>道路</span>',
  '          <span class="help-swatch"><i class="help-sprite" data-sprite="road_stone"></i>石路</span>',
  '          <span class="help-swatch"><i class="help-sprite" data-sprite="bridge_wood"></i>桥（河上渡口，路从桥面过）</span>',
  '        </div>',
  '      </div>',
  '      <p class="help-note">18×12 瓦片大陆 · 18 城 + 4 关隘 · 魏据北方中原、蜀守益州、吴有荆扬江东；每城 3 格辖区以连片色块呈现（透明度表示距城远近）。<br>',
  '        本作演示<b>实时自由发展</b>：时间流动、资源增长、AI 自主扩张与城池易主；<b>主菜单选势力开局、内政（税收/开发/建造/征兵）、出兵（调兵/攻城/占关）、防守设防、每 ' + XUN_DAYS + ' 日一旬的旬事件、霸业里程碑、自动存档与胜负判定已开放</b>，武将/外交/科技将在后续版本开放。单文件自包含，无外部依赖。</p>',
  '    </div>',
  '  </div>',
  '',
  // 横屏提示条：舞台坐标系内顶部居中，横握手机后即为正向；含翻转 / 竖屏 / 收起兜底
  '  <div id="orientTip" class="orient-tip" aria-hidden="true">',
  '    <span class="orient-text">↻ 请横屏握持手机</span>',
  '    <button id="orientFlip" class="px-btn" title="方向反了？点此翻转">翻转</button>',
  '    <button id="orientSkip" class="px-btn" title="不横屏，竖屏继续">竖屏</button>',
  '    <button id="orientFold" class="px-btn" title="收起提示条">收起▲</button>',
  '  </div>',
  '  <button id="orientPeek" class="orient-peek" title="展开横屏设置" aria-hidden="true" aria-label="展开横屏设置">↻</button>',
  '</div>' // #stage
].join('\n');

var initHelp = [
  'function initHelp(){',
  '  var mask=document.getElementById("helpMask");',
  '  function open(){mask.classList.add("open");}',
  '  function close(){mask.classList.remove("open");}',
  '  document.getElementById("helpBtn").onclick=open;',
  '  document.getElementById("helpClose").onclick=close;',
  '  mask.onclick=function(e){if(e.target===mask)close();};',
  '  document.addEventListener("keydown",function(e){if(e.key==="Escape")close();});',
  '}'
].join('\n');

var initFloat = [
  'function initFloat(){',
  '  var card=document.getElementById("floatCard");',
  '  function open(){card.classList.add("open");}',
  '  function close(){card.classList.remove("open");}',
  '  document.getElementById("cardClose").onclick=close;',
  '  window.Prototype.setSelectHook(function(){open();});',
  '  return {open:open,close:close};',
  '}'
].join('\n');

var initHud = [
  'function initHud(){',
  '  var hud=document.getElementById("hud");',
  '  document.getElementById("hudToggle").onclick=function(){hud.classList.toggle("expanded");};',
  '}'
].join('\n');

// 帮助图例：把 <i class="help-sprite"> 占位符替换成真实 sprite 缩略图 canvas，
// 与地图渲染同源（同一份 PixelArt.SPRITES + 势力换色），避免色块与实物脱节。
// flag 用动画首帧 + 势力主色，其余地形直接用静态 sprite；底色用宣纸色融进帮助面板纸面。
var initSwatches = [
  'function initSwatches(){',
  '  var PA=window.PixelArt, AN=window.PixelAnim;',
  '  var bg=PA.PALETTE["6"];',
  '  Array.prototype.forEach.call(document.querySelectorAll(".help-sprite"),function(holder){',
  '    var key=holder.getAttribute("data-sprite");',
  '    var faction=holder.getAttribute("data-faction");',
  '    var c=document.createElement("canvas");',
  '    c.width=16; c.height=16; c.className="sprite-thumb";',
  '    var g=c.getContext("2d"); g.imageSmoothingEnabled=false;',
  '    g.fillStyle=bg; g.fillRect(0,0,16,16);',
  '    if(key==="flag"){',
  '      var rows=AN.ANIMS.flag.frames[0], fc=PA.factionColors(faction);',
  '      for(var y=0;y<16;y++)for(var x=0;x<16;x++){',
  '        var ch=rows[y][x]; if(ch===".")continue;',
  '        g.fillStyle=(ch==="K")?PA.PALETTE["0"]:(fc[ch]||PA.PALETTE[ch]);',
  '        g.fillRect(x,y,1,1);',
  '      }',
  '    } else {',
  '      PA.draw(g,key,0,0,1,faction);',
  '    }',
  '    holder.innerHTML=""; holder.appendChild(c);',
  '  });',
  '}'
].join('\n');

// 手机强制横屏：纯 CSS transform 旋转整个舞台，不依赖系统方向锁、也不依赖全屏 API。
// 网页无权解除系统竖屏锁定；screen.orientation.lock 在 iOS/微信 X5 上不可用。
// 因此改为把 #stage 旋转 90°，内部 fixed 层以其为包含块 → 逻辑视口变横屏，
// 用户横握手机即得正向画面。全屏仅作为「首次手势内顺带隐藏地址栏」的增强，失败无感。
var initOrientation = [
  'function initOrientation(){',
  '  var stage=document.getElementById("stage");',
  '  var tip=document.getElementById("orientTip");',
  '  var peek=document.getElementById("orientPeek");',
  '  var flipBtn=document.getElementById("orientFlip");',
  '  var skipBtn=document.getElementById("orientSkip");',
  '  var foldBtn=document.getElementById("orientFold");',
  '  var skipped=false, folded=false;',  // folded: 用户点「收起」后提示条缩成角标，不再遮挡顶部
  '  function isPhone(){',
  '    var coarse=window.matchMedia && window.matchMedia("(pointer: coarse)").matches;',
  '    return !!coarse && Math.min(window.innerWidth,window.innerHeight)<=480;',
  '  }',
  '  function isPortrait(){return window.innerWidth<window.innerHeight;}',
  '  function relayout(){if(window.Prototype&&window.Prototype.relayout)window.Prototype.relayout();}',
  '  // 提示条可见性：强制横屏时才显示；folded 时长条隐藏、显示小角标',
  '  function paintTip(force){',
  '    var show=force&&!skipped;',
  '    tip.classList.toggle("is-active",show&&!folded);',
  '    tip.classList.toggle("is-collapsed",show&&folded);',
  '    tip.setAttribute("aria-hidden",(show&&!folded)?"false":"true");',
  '    peek.classList.toggle("is-active",show&&folded);',
  '    peek.setAttribute("aria-hidden",(show&&folded)?"false":"true");',
  '  }',
  '  // 核心：手机竖屏 → 舞台转 90°（横握即正向）；横屏 / 非手机 → 还原',
  '  function sync(){',
  '    var force=isPhone()&&!skipped&&isPortrait();',
  '    var was=stage.classList.contains("force-landscape");',
  '    stage.classList.toggle("force-landscape",force);',
  '    var floatBr=document.getElementById("floatBr");',
  '    if(floatBr&&force&&!was)floatBr.classList.add("is-collapsed");  // 进入强制横屏那一刻默认收起右下浮层（后续 resize 不打扰用户手动展开态）',
  '    paintTip(force);',
  '    if(force!==was)relayout();',   // 逻辑视口尺寸改变，重算 canvas 与 fit
  '  }',
  '  flipBtn.onclick=function(e){e.preventDefault();e.stopPropagation();stage.classList.toggle("flip");};',
  '  skipBtn.onclick=function(e){e.preventDefault();e.stopPropagation();skipped=true;stage.classList.remove("force-landscape");tip.classList.remove("is-active");peek.classList.remove("is-active");relayout();};',
  '  foldBtn.onclick=function(e){e.preventDefault();e.stopPropagation();folded=true;paintTip(stage.classList.contains("force-landscape"));};',
  '  peek.onclick=function(e){e.preventDefault();e.stopPropagation();folded=false;paintTip(stage.classList.contains("force-landscape"));};',
  '  // 首次真实手势内顺带尝试全屏（仅隐藏浏览器地址栏；被拒也完全不影响横屏）',
  '  var tried=false;',
  '  function tryFull(){',
  '    if(tried||!isPhone())return; tried=true;',
  '    var de=document.documentElement;',
  '    var fn=de.requestFullscreen||de.webkitRequestFullscreen||de.msRequestFullscreen;',
  '    if(!fn)return;',
  '    try{var p=fn.call(de);if(p&&p.catch)p.catch(function(){});}catch(e){}',
  '  }',
  '  document.addEventListener("pointerdown",tryFull,{once:true});',
  '  document.addEventListener("click",tryFull,{once:true});',
  '  window.addEventListener("orientationchange",sync);',
  '  window.addEventListener("resize",sync);',
  // 手机地址栏/导航条收放（含进全屏）在部分内核只触发 visualViewport.resize，
  // 不触发 window.resize → 舞台尺寸变了但画布没跟上，底部与边缘被切
  '  if(window.visualViewport&&window.visualViewport.addEventListener){',
  '    window.visualViewport.addEventListener("resize",function(){ sync(); relayout(); });',
  '  }',
  '  document.addEventListener("fullscreenchange",sync);',
  '  sync();',
  '}'
].join('\n');

var html = '<!DOCTYPE html>\n<html lang="zh-CN">\n<head>\n<meta charset="UTF-8">\n' +
  '<meta name="viewport" content="width=device-width, initial-scale=1.0">\n' +
  '<meta name="author" content="Huazie">\n' +
  '<meta name="description" content="三分天下：实时自由的像素大地图，招兵买马、内政经营，与魏蜀吴逐鹿中原">\n' +
  '<link rel="shortcut icon" href="../assets/images/flea-game.ico">\n' +
  '<link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/css/all.min.css" media="print" onload="this.media=\'all\'">\n' +
  '<title>三分天下 · 像素三国策略</title>\n' +
  '<style>\n' + themeCSS + '\nbody{margin:0;background:var(--background-color);color:var(--text-color)}\n' +
  cssPixel + '\n' + cssProto + '\n' + siteCSS + '\n</style>\n</head>\n<body>\n' + body + '\n' +
  '<script>\n' + jsGameConfig + '\n' + jsPixelArt + '\n' + jsPixelAnim + '\n' + jsGameData + '\n' + jsGameState + '\n' + jsStorage + '\n' + jsCommand + '\n' + jsEconomy + '\n' + jsMilitary + '\n' + jsVictory + '\n' + jsEvents + '\n' + jsMilestones + '\n' + jsClock + '\n' + jsViewMap + '\n' + jsPrototype + '\n' + jsViewUI + '\n' +
  // Wave 4：装配（地图/时钟/操作面板）改由主菜单开局触发，页面加载只铺菜单
  'window.addEventListener("DOMContentLoaded",function(){initHud();initHelp();initSwatches();window.ViewUI.init();window.ViewUI.renderMenu();initFloat();initOrientation();});\n' +
  initHud + '\n' + initHelp + '\n' + initSwatches + '\n' + initFloat + '\n' + initOrientation + '\n</script>\n' +
  // ===== 站点公共能力（返回由 common.js 接管，主题仅应用已保存值、无切换入口；评论/分享增强，均不阻塞游戏首屏） =====
  '<script src="../assets/js/common.js"></script>\n' +
  '<script src="../assets/js/comments.js"></script>\n' +
  '<script>\n' +
  'window.__sgCommentsLazy=function(){if(window.__sgCommentsDone)return;window.__sgCommentsDone=1;' +
  'if(window.FleaComments)FleaComments.init("sanguo");};\n' +
  '</script>\n' +
  '<script src="../assets/js/share.js"></script>\n' +
  '<script>if(window.FleaShare)FleaShare.init();</script>\n' +
  '</body>\n</html>\n';

fs.writeFileSync(path.join(root, 'index.html'), html, 'utf8');
console.log('built index.html:', html.length + ' chars (self-contained)');
