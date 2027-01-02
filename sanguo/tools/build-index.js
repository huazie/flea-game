/**
 * 构建单文件自包含原型：把主题变量 + 两个 CSS + 24 个 JS 内联进 index.html。
 * 目的：任何预览/双击都能运行，不依赖跨目录相对路径（解决"交互不行"的加载问题）。
 * 模块内联顺序（依赖优先，见 DEVELOPMENT-PLAN.md §1.2）：
 *   game-config（基础数据配置中心，须最先）→ config-overlay（本地覆盖层合并）
 *   → pixel-art → pixel-anim → game-data → game-state → storage → command
 *   → systems/economy → systems/military → systems/victory → systems/events
 *   → systems/milestones → systems/talent → systems/diplomacy → systems/scout
 *   → systems/ai（Wave 6 AI 加权状态机）→ clock
 *   → view-map → main（独立装配入口）→ prototype（Wave 0 兼容门面）→ view-ui → config-editor（在线编辑界面）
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
var SCOUT = global.GameConfig.SCOUT;
var SCOUT_FRESH = SCOUT.freshDays;
var SCOUT_ROUGH = Math.round(SCOUT.roughPct * 100);
var SCOUT_STALE = Math.round(SCOUT.stalePct * 100);
var SCOUT_EXACT_INT = SCOUT.exactInt;
// Wave 4 遗留③ 限期次级指标帮助文案派生自配置（并列居首时依次比的指标链）
var VICTORY = global.GameConfig.VICTORY;
var VICT_TIEBREAK = VICTORY.tiebreak.map(function (k) { return VICTORY.tiebreakNames[k] || k; }).join('→');
// Wave 6 步骤③ 科技帮助文案同样派生自配置（两系步进 / 基准天数 / 智力加速，帮助层不写死数值）
var TH = global.GameConfig.TECH;
var TECH_GOVPCT = Math.round(TH.govStep * 100);
var TECH_WARPCT = Math.round(TH.warStep * 100);
var TECH_DAYS = TH.baseDays;
var TECH_STEPS = TH.branches.gov.steps.concat(TH.branches.war.steps).join(' / ');
var TECH_SPEED = Math.round((global.GameConfig.TALENT.effects.techSpeed || 0) * 100);
var EV = global.GameConfig.EVENTS;
var XUN_DAYS = EV.xunDays;
var EVENT_KINDS = EV.defs.length;
var MILESTONES = global.GameConfig.MILESTONES;
var MILESTONE_TOTAL = MILESTONES.length;
var MILESTONE_TEXTS = MILESTONES.map(function (m) { return m.text; }).join(' / ');
var EVENT_NAMES = EV.defs.map(function (d) { return d.name; }).join(' / ');
var CMD_COST_DEFEND = global.GameConfig.DECREE.costs.defend;
// Wave 3 子批② 人才面板文案同样派生自配置（登用系数 / 五维效果 / 三职 / 武将池规模）
var TA = global.GameConfig.TALENT;
var TE = TA.effects;
var TR = TA.recruit;
var POST_LABELS = TA.posts.map(function (k) { return TA.postLabels[k]; }).join(' / ');
var POST_BADGES = TA.posts.map(function (k) { return TA.postBadges[k]; }).join(' ');  // 名牌角标单字，与面板同源
var POST_CAND_TOP = TA.appointTop;   // 任命页每职候选名额，与 appointSection 的 slice 同一份数
var GEN_TOTAL = global.GameConfig.GENERALS.length;
// 三家之主姓名：从 TALENT.lords（武将池派生）取，与 talent.isLord 同一份判定，帮助层不另写名单
var LORD_NAMES = global.GameConfig.FACTIONS.map(function (f) {
  var id = TA.lords[f.id];
  var hit = id ? global.GameConfig.GENERALS.filter(function (x) { return x.id === id; }) : [];
  return hit.length ? hit[0].name : '';
}).filter(Boolean).join(' / ');
var CMD_COST_TALENT = global.GameConfig.DECREE.costs.talent;
var GOLD_TIERS = TA.goldTiers.map(function (t) { return t.gold; }).join(' / ');
// §3.7 归属分层第二刀：分层名额、释义与降附忠诚一律读 TALENT，帮助层不另写名单或数字
var TIER_LAB = TA.tierLabels;
var TIER_QUOTAS = TA.tiers.map(function (k) { return TIER_LAB[k] + ' ' + TA.recruitGroups[k]; }).join(' / ');
// 四组释义同样直接抄 tierNotes（登用页底部说明读同一份），帮助层不再复述一遍诸侯规则
var TIER_NOTES = TA.tiers.map(function (k) { return TIER_LAB[k] + '＝' + TA.tierNotes[k]; }).join(' · ');
var CITY_NAMES = {};
global.GameConfig.CITY_DEFS.forEach(function (c) { CITY_NAMES[c.id] = c.name; });
// 在野池按 nobles 表 + kind 分层（与 Talent.tierOf 同一份判据），帮助层只取计数不取逻辑
var TIER_COUNTS = {};
global.GameConfig.GENERALS.forEach(function (g) {
  if (g.faction !== 'other') return;
  var k = TA.nobles[g.id] ? 'noble' : (g.kind === 'civil' ? 'sage' : 'warlord');
  TIER_COUNTS[k] = (TIER_COUNTS[k] || 0) + 1;
});
var WILD_TOTAL = global.GameConfig.GENERALS.filter(function (g) { return g.faction === 'other'; }).length;
var WILD_SPLIT = ['sage', 'warlord', 'noble'].map(function (k) {
  return TIER_LAB[k] + ' ' + (TIER_COUNTS[k] || 0);
}).join(' / ');
var NOBLE_NAMES = Object.keys(TA.nobles).map(function (id) {
  var hit = global.GameConfig.GENERALS.filter(function (x) { return x.id === id; })[0];
  return hit ? hit.name + '（据 ' + (CITY_NAMES[TA.nobles[id]] || '？') + '）' : '';
}).filter(Boolean).join(' / ');
// Wave 3 子批③ 外交文案同样派生自配置（阈值 / 价目 / 开局态势），调参后说明不漂移
var DIP = global.GameConfig.DIPLOMACY;
var FC = {};
global.GameConfig.FACTIONS.forEach(function (x) { FC[x.id] = x.name; });
var DIP_GOLD = [DIP.cost.truceGold, DIP.cost.giftGold, DIP.cost.requestGold].join(' / ');
var DIP_INIT = Object.keys(DIP.init).map(function (k) {
  var ab = k.split('_');
  return FC[ab[0]] + '·' + FC[ab[1]] + ' ' + DIP.init[k];
}).join('，');
// Wave 5.1 战况表现文案同样派生自配置（时长调参后说明不漂移）
var FX = global.GameConfig.FX;
var FX_SIEGE_SEC = (FX.siegeMs / 1000).toFixed(1);
var FX_WARN_DAYS = FX.warnLeadDays;
var AI_INTENT_DAYS = global.GameConfig.AI.intentLeadDays;   // #57 意图广播提前量（与 ai.js 同源）
var FX_RETREAT_SEC = (FX.retreatMs / 1000).toFixed(1);
var FX_RETREAT_MIN_SEC = (FX.retreatMinMs / 1000).toFixed(1);   // #58 恒速回撤下限
// Wave 5.2 围城相持：判定阈值与每日损耗同样派生自配置，调参后说明不漂移
var SP = global.GameConfig.SIEGE;
var SIEGE_MIN = (SP.maxDays * global.GameConfig.CLOCK.dayMs / 60000).toFixed(1);   // 1× 下围满的分钟数
function fmtHelp(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
var jsGameConfig  = read('js/game-config.js');
var jsConfigOverlay = read('js/config-overlay.js');
var jsConfigEditor  = read('js/config-editor.js');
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
var jsTalent    = read('js/systems/talent.js');
var jsDiplomacy = read('js/systems/diplomacy.js');
var jsScout     = read('js/systems/scout.js');
var jsAI        = read('js/systems/ai.js');
var jsTech      = read('js/systems/tech.js');
var jsClock     = read('js/clock.js');
var jsViewMap   = read('js/view-map.js');
var jsMain      = read('js/main.js');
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
  '    <button id="configBtn" class="float-btn px-btn" title="配置中心 · 在线编辑">⚙</button>',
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
  '          <div class="help-line"><b>AI 自主行动</b> — 未选中的两家势力按时独立征兵/出兵，出兵目标与你看到的走廊可达集同源（夺下关隘后会接着打关后的城，已占关隘也能出征），攻下城池会即时易主涂色</div>',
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
  '          <div class="help-op"><i class="help-sprite" data-sprite="scout"></i><span><b>侦察</b> ✅ 探敌城军情与在途来攻（点敌城只列该城，点己方城列全部敌城）</span></div>',
  '          <div class="help-op"><i class="help-sprite" data-sprite="diplomacy"></i><span><b>外交</b> ✅ 宣战 / 停战 / 赠礼 / 结盟 / 请兵（势力级，不必选中城池）</span></div>',
  '          <div class="help-op"><i class="help-sprite" data-sprite="talent"></i><span><b>招揽</b> ✅ 登用武将 / 任命 ' + POST_LABELS + '</span></div>',
  '        </div>',
  '        <div class="help-line help-tip">外交与侦察是势力级动作，不依赖选中城池即可亮起；侦察点敌城只列该城，点己方城可挑全部敌城。其余操作选中己方城池才亮起。点亮的图标点开会展开参数面板，灰色的点一下会告诉你原因。</div>',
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
  '          <div class="help-line"><b>围城变数</b> — 相持并非只有磨兵一条线：被围城的邻境（城与关）尽失即<b>粮道断绝</b>，守军日损 +' + Math.round(SP.supply.defDailyLossAdd * 100) + '、民心日降 +' + SP.supply.moraleDailyAdd + '；相持满 ' + SP.plague.fromDay + ' 日起每日掷<b>疫病</b>（' + Math.round(SP.plague.chance * 100) + '%，每轮最多一次），爆发双方各折 ' + Math.round(SP.plague.lossPct * 100) + '%、守方民心再降 ' + SP.plague.moraleDrop + '；满 ' + SP.night.fromDay + ' 日起守军尚有余力（≥ ' + SP.night.minGuard + ' 兵）可能<b>夜袭劫营</b>（' + Math.round(SP.night.chance * 100) + '%），攻方额外折 ' + Math.round(SP.night.atkLossPct * 100) + '%。统将特技同样入局：守将<b>' + SP.commander.defSkill + '</b>减免守军日损 ' + Math.round(SP.commander.defLossRelief * 100) + '% 与墙磨 ' + Math.round(SP.commander.wallWearRelief * 100) + '%，攻方领将<b>' + SP.commander.atkSkill + '</b>减免攻损 ' + Math.round(SP.commander.atkLossRelief * 100) + '%、<b>' + SP.commander.foresightSkill + '</b>压低疫病与夜袭概率 ' + Math.round(SP.commander.eventChanceRelief * 100) + '%</div>',
  '          <div class="help-line"><b>激战表现</b> — 抵达开打当场在目标节点铺约 ' + FX_SIEGE_SEC + ' 秒激战场：城头冲击帧、左右攻守对峙牌、上浮战果条（易主 / 夺关 / 开降 / 击退 / 民变 / 夜袭 / 进驻 + 双方兵力），占领瞬间再叠一圈新主色的易主脉冲并即时改旗色；打不下来时残部沿原路退回出发节点（按路程恒速 ' + FX_RETREAT_MIN_SEC + '~' + FX_RETREAT_SEC + ' 秒的撤回虚线与残兵牌，多段行军途经各中间节点亮过境脉冲），玩家与 AI 的仗都同一套表现</div>',
  '          <div class="help-line"><b>来攻预警</b> — 敌军将在 ' + FX_WARN_DAYS + ' 日内抵达且目标不是你的地盘时，该城/关右上角挂一枚攻方主色的「来攻」角标，同目标多路合并计数；另有<b>图谋预警</b>：诸侯出兵冷却到期前 ' + AI_INTENT_DAYS + ' 日先露「图谋」（灰绿角标，不闪烁），到期兑现即转「来攻」、局势生变则自行撤下；同屏最多 ' + FX.maxConcurrent + ' 处激战场，战报队列 ' + FX.toastQueueCap + ' 条，超出折叠成「另有 N 处」</div>',
  '          <div class="help-line"><b>侦察</b> — 点敌城/关时目标列表只列该城并默认选中，点己方城则列出全部非己方城池与关隘供挑选；花 ' + SCOUT.goldCost + ' 金 + 1 政令探一座；新鲜 ' + SCOUT_FRESH + ' 日内得精确或 ±' + SCOUT_ROUGH + '% 约略回报，超时转 ±' + SCOUT_STALE + '% 陈旧并隐藏设防与民心；军师智力 ≥ ' + SCOUT_EXACT_INT + ' 必精确，精确回报另揭示在途来攻</div>',
  '          <div class="help-line"><b>AI 情报公平</b> — AI 攻城评分与设防威胁同样经 Scout.intelOf 取情报快照：己方节点实时，敌城按精确 / 约略 / 陈旧三档，不窥真实兵力；军情陈旧时亦按同一条侦察指令遣探马刷新（同耗 ' + SCOUT.goldCost + ' 金 + 1 政令、同军师精度）</div>',
  '          <div class="help-line"><b>科技</b> — 内政系每级金粮产出 +' + TECH_GOVPCT + '%、军事系每级攻守战力 +' + TECH_WARPCT + '%（' + TECH_STEPS + '）；研发自动推进，本级约 ' + TECH_DAYS + ' 日，麾下最高智力每 100 点再快 ' + TECH_SPEED + '%，研成即入日志；三家各自研发，灭国即冻结，旧档从读档日起零级起步</div>',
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
  '        <h3>人才 · 招揽（操作栏第 9 项）</h3>',
  '        <div class="help-grid">',
  '          <div class="help-line"><b>武将池</b> — 全图 ' + GEN_TOTAL + ' 位（魏蜀吴各 12 + 在野 ' + WILD_TOTAL + '：' + WILD_SPLIT + '），五维 30~100、各有特技/相性/滞留地；立绘 12 位用专属帧，其余共用 general 帧按势力换色（像素资产零新增）</div>',
  '          <div class="help-line"><b>归属分层</b> — 招揽页把在野与别部拆成四组各列其名额（' + TIER_QUOTAS + '），不再混排互相挤位：' + TIER_NOTES + '。诸侯（' + NOBLE_NAMES + '）的主入口是打仗：破其根据地即举城降附，忠诚按失国基线 ' + TR.surrenderLoyalty + '（相性契合再 +' + TR.compatLoyalty + '）转为我将，之后按普通武将任命；行内置灰与放行都出自这条归属判定，界面不另写原因</div>',
  '          <div class="help-line"><b>登用</b> — 选己方城 → 招揽 → 登用武将 → 点武将看详情 → 按确认（PC 悬浮即看五维与登用率）：成功率 = 基础 ' + Math.round(TR.base * 100) + '% + 魅力差×' + TR.charmDiff + ' + 相性 ' + Math.round(TR.compat * 100) + '% + 特技 − 忠诚/100×' + TR.loyaltyK + ' + 军师智力/100×' + TR.advisorBonus + '，钳制在 ' + Math.round(TR.pMin * 100) + '~' + Math.round(TR.pMax * 100) + '%；耗金按五维总和分档（' + GOLD_TIERS + '）且无论成败即付，另 ' + CMD_COST_TALENT + ' 政令点；婉拒后该将 ' + TR.cooldownDays + ' 日内不得再试</div>',
  '          <div class="help-line"><b>挖角</b> — 别部在任将同样可登用（成功即来投、忠诚重置 ' + TR.joinLoyalty + '，同相性再 +' + TR.compatLoyalty + '，并当场卸其原职、原城槽位同时空出）；但与之关系低于 ' + TR.hostileBelow + ' 的敌对势力不放人。在野将多滞留本郡（详情写「在野·某城」），先取该城便于寻访；图上无其根据地的边地群雄只标「在野」，任何己方城皆可出使</div>',
  '          <div class="help-line"><b>名册</b> — 招揽页第 3 页「麾下 N」按 本城在任 / 他城在任 / 未任命 三组列全本邦武将（含主公）：任命页每职只列主维前 ' + POST_CAND_TOP + ' 人，落选者（含刚登用回来的）在此全列，点行即可任命为本城三职或解任现职</div>',
  '          <div class="help-line"><b>任命</b> — 一城三职（' + POST_LABELS + '），一职一将：武将行只显示头像与姓名，头像右上角角标即职务（' + POST_BADGES + '：金底本城现任、灰底他城已任），PC 悬浮或手机点开即看五维、特技与后果，按确认才下令（灰底确认即迁任、金底确认即解任）；关隘不设职；城池易主时旧主三职一并解除（失任不叛降，新主从零任命）</div>',
  '          <div class="help-line"><b>主公</b> — ' + LORD_NAMES + ' 各为其邦之主：不可被他邦登用，也不出任本邦 ' + POST_LABELS + '（一国之君不入郡职序列）；据城诸侯 ' + NOBLE_NAMES + ' 以破其根据地举城降附为主入口，仅当该城已归我邦时才退回普通登用；降附后来投即按普通武将任用，不再算一邦之主</div>',
  '          <div class="help-line"><b>五维加成</b> — 指挥：武力 → 出兵战力 +' + Math.round(TE.atkForce * 100) + '%、统御 → 战力 +' + Math.round(TE.atkCommand * 100) + '% 且守军 +' + Math.round(TE.defCommand * 100) + '%，并按统御定单路带兵上限（' + fmtHelp(TE.marchCapBase) + ' + 统御×' + TE.marchCapCommand + '，未设指挥则不限但无加成）；太守：政治 → 金粮产出 +' + Math.round(TE.politicsGold * 100) + '%、开发增益 +' + Math.round(TE.politicsDevelop * 100) + '%，魅力 → 单次征兵上限；军师：智力 → 登用率 +' + Math.round(TR.advisorBonus * 100) + '% 与旬事件贤策采纳率（保底 ' + Math.round(TE.adviceFloor * 100) + '% + 智力/100×' + Math.round(TE.eventAdvice * 100) + '%）；特技命中该维时该项加成再 ×' + (1 + TE.skillBoost).toFixed(2) + '</div>',
  '          <div class="help-line"><b>未任命即基线</b> — 三职皆空时出兵/守城战力、每日产出、征兵与事件处置与 Wave 2/5 逐位一致；面板里的概率与倍率一律读系统算式（Talent.recruitChance、Military.assaultOutlook），界面不另算第二套数</div>',
  '        </div>',
  '      </div>',
  '      <div class="help-sec">',
  '        <h3>外交 · 邦交态势（操作栏第 8 项）</h3>',
  '        <div class="help-grid">',
  '          <div class="help-line"><b>关系与三态</b> — 三家关系 −' + Math.abs(DIP.min) + '~' + DIP.max + '（开局基线：' + DIP_INIT +
    '）；≤ ' + DIP.warBelow + ' 为<b>交兵</b>、≥ ' + DIP.allySet + ' 为<b>同盟</b>、其间签过的停战在 ' + DIP.truceDays +
    ' 日内为<b>停战</b>，余为中立。三态一律由关系与到期日派生，不另设标志位</div>',
  '          <div class="help-line"><b>五种动作</b> — 宣战（关系定为 ' + DIP.warSet + '，政令点 ' + global.GameConfig.DECREE.costs.diplomacy +
    '）/ 停战（' + fmtHelp(DIP.cost.truceGold) + ' 金，关系回 ' + DIP.truceSet + ' 并约定 ' + DIP.truceDays + ' 日不犯）/ 赠礼（' +
    fmtHelp(DIP.cost.giftGold) + ' 金 +' + DIP.gain.gift + '，<b>关系唯一的上行通道</b>）/ 结盟（须先达 ' + DIP.allyMin + '，成盟定为 ' +
    DIP.allySet + '）/ 请兵（' + fmtHelp(DIP.cost.requestGold) + ' 金，让盟友 ' + DIP.focusDays + ' 日内优先攻打你的敌人）；金费 ' + DIP_GOLD +
    '，与政令点同规矩——指令生效才扣，金不足直接拒绝且不扣款</div>',
  '          <div class="help-line"><b>背盟有价</b> — 夺他邦之城关系 ' + DIP.captureDrop + '、挖走其在任将 ' + DIP.poachDrop +
    '；打盟友的城、或向盟友宣战，关系一步跌到 ' + DIP.betraySet + ' 并即刻进入交兵——盟约不是护身符，只是把背盟的代价后置</div>',
  '          <div class="help-line"><b>AI 也看脸色</b> — 扩张期挑目标按邦交加权：交兵 ×' + DIP.aiWeight.war + '、中立 ×' +
    DIP.aiWeight.neutral + '、停战 ×' + DIP.aiWeight.truce + '、同盟 ×' + DIP.aiWeight.ally + '（权重 0 即永不进目标池，被请兵的目标再 ×' +
    DIP.focusBoost + '）。与任意一家结盟后，它的城池与关隘就不会再出现在另外两家的进攻选择里</div>',
  '          <div class="help-line"><b>与人才联动</b> — 关系低于 ' + TR.hostileBelow + ' 即视为你与该邦为敌，其在任将不再供挖角（招揽面板会写明原因）；停战与结盟则把关系拉回可往来区间</div>',
  '          <div class="help-line"><b>AI 也会用人</b> — 发展期的 AI 除征兵外会遣使寻访在野将（滞留地在自家城池者优先、五维总和高者先），登到手后按该职主维 ≥ ' +
    global.GameConfig.AI.talentStatMin + ' 补一个空缺职位；玩家与 AI 走同一套 Talent 算式与 Command 入口</div>',
  '        </div>',
  '      </div>',
  '      <div class="help-sec">',
  '        <h3>主菜单 · 存档与胜负</h3>',
  '        <div class="help-grid">',
  '          <div class="help-line"><b>选势力开局</b> — 标题画面点魏/蜀/吴择一，再按「开局」进入对局并<b>立即按 1× 流动</b>；选定即为玩家，其余两家交给 AI</div>',
  '          <div class="help-line"><b>自动存档</b> — 每 ' + SAVE_EVERY_DAYS + ' 游戏日、城池/关隘易主、势力覆灭/终局、返回主菜单与离开页面（刷新/关标签）时自动写入浏览器本地；写不进去会当场告诉你，不会假称已保存</div>',
  '          <div class="help-line"><b>返回主菜单</b> — 对局中点右上「←」回到标题画面：时间暂停并即时存档，之后可「继续作战」接回，或换势力重开；要回站点游戏中心，在标题画面点「游戏中心」</div>',
  '          <div class="help-line"><b>继续 / 删除</b> — 标题画面「继续作战」读取存档（读档后默认暂停），可随时删除存档</div>',
  '          <div class="help-line"><b>胜负判定</b> — 占满 ' + VICTORY.totalCities + ' 城即胜；领地尽失判负；第 ' + VICTORY.dayLimit + ' 日仍未分胜负按城池数定胜，并列居首依次比' + VICT_TIEBREAK + '，仍全并列判玩家落败；势力覆灭后残部溃散、麾下武将流落在野（亡国之君亦可登用）</div>',
  '          <div class="help-line"><b>版本校验</b> — 存档版本与当前不一致会拒绝读取并提示，不会污染本局</div>',
  '          <div class="help-line"><b>结算界面</b> — 终局弹出三家版图统计，可「再来一局」或回标题画面换势力</div>',
  '        </div>',
  '      </div>',
  '      <div class="help-sec">',
  '        <h3>战斗 · 双方兵力怎么算</h3>',
  '        <div class="help-grid">',
  '          <div class="help-line"><b>攻方战力</b> — 出征兵 × ' + ATK_PCT + '% × 领将战力倍率（委任指挥后 1 + 武力/100×' + TE.atkForce + ' + 统御/100×' + TE.atkCommand + '，未任命 = 1，攻城/攻关通用）</div>',
  '          <div class="help-line"><b>守方战力</b> — 守军 ×（' + DEF_PCT + '% + 设防加成）× 守将倍率（本城指挥统御/100×' + TE.defCommand + '，未任命 = 1）+ 城防加成<i>（设防期间守军含布防兵）</i></div>',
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
  '      <p class="help-note">18×12 瓦片大陆 · ' + global.GameConfig.CITY_DEFS.length + ' 城（含中立襄平） + ' + global.GameConfig.PASS_DEFS.length + ' 关隘 · 魏据北方中原、蜀守益州、吴有荆扬江东；每城 3 格辖区以连片色块呈现（透明度表示距城远近）。<br>',
  '        本作演示<b>实时自由发展</b>：时间流动、资源增长、AI 自主扩张与城池易主；<b>主菜单选势力与难度档开局、内政（税收/开发/建造/征兵）、出兵（调兵/攻城/占关）、防守设防、每 ' + XUN_DAYS + ' 日一旬的旬事件、霸业里程碑、武将登用与任命、外交邦交、侦察军情、内政系与军事系科技、自动存档与胜负判定已开放</b>。单文件自包含，无外部依赖。</p>',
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
  '  window.Prototype.setSelectHook(function(n){if(n)open();});',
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
  '<script>\n' + jsGameConfig + '\n' + jsConfigOverlay + '\n' + jsPixelArt + '\n' + jsPixelAnim + '\n' + jsGameData + '\n' + jsGameState + '\n' + jsStorage + '\n' + jsCommand + '\n' + jsEconomy + '\n' + jsMilitary + '\n' + jsVictory + '\n' + jsEvents + '\n' + jsMilestones + '\n' + jsTalent + '\n' + jsDiplomacy + '\n' + jsScout + '\n' + jsAI + '\n' + jsTech + '\n' + jsClock + '\n' + jsViewMap + '\n' + jsMain + '\n' + jsPrototype + '\n' + jsViewUI + '\n' + jsConfigEditor + '\n' +
  // Wave 4：装配（地图/时钟/操作面板）改由主菜单开局触发，页面加载只铺菜单。
  // #67：ConfigEditor.init 必须在 initOrientation 之前——手机竖屏首个 sync() 会
  // 触发 relayout，若其抛错（历史：resize 读未赋值的 wrapEl）不能再连累配置绑定；
  // 配置入口是最末端功能，放前面把串行脆弱性摘掉。
  'window.addEventListener("DOMContentLoaded",function(){initHud();initHelp();initSwatches();window.ViewUI.init();window.ViewUI.renderMenu();initFloat();window.ConfigEditor.init();initOrientation();});\n' +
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

// 输出路径可用 SANGUO_INDEX_OUT 覆盖（默认写仓库内 index.html；沙箱环境可先出临时目录再拷回）
var outPath = process.env.SANGUO_INDEX_OUT || path.join(root, 'index.html');
fs.writeFileSync(outPath, html, 'utf8');
console.log('built index.html:', html.length + ' chars (self-contained) ->', outPath);
