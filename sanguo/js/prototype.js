/**
 * 三国策略游戏 · 大地图控制器（Wave 0 兼容层）
 * 依赖：pixel-art.js / pixel-anim.js / game-data.js / game-state.js / clock.js / view-map.js
 * 职责：只保留交互（拖动/缩放/点选）、DOM（HUD/卡片/日志/toast）、以及把系统挂载到 Clock。
 * 动态状态一律经 GameState；时钟经 Clock；绘制经 ViewMap。对外 state 兼容导出，避免破坏装配脚本。
 * 明确不做：武将/外交/科技（属后续 Wave）。内政操作（Wave 1）在 view-ui.js；行军结算（Wave 2）迁 systems/military.js，AI 出兵/征兵走 Command.issue；
 * Wave 4 起主菜单/结算界面在 view-ui.js，本层提供 boot 与 applyLoadedState 两个装配入口、胜负钩子与自动存档；
 * Wave 5.1 起本层还订阅 'battle'，把战况转成地图特效入队、旗帜换色与播报队列（时长与上限一律取 CFG.FX）。
 */
(function (global) {
  'use strict';

  var PA = global.PixelArt, GD = global.GameData, CFG = global.GameConfig;
  var GS = global.GameState, Clock = global.Clock, ViewMap = global.ViewMap, Military = global.Military;
  var Victory = global.Victory;
  if (!PA || !GD || !CFG || !GS || !Clock || !ViewMap || !Military || !Victory) {
    throw new Error('game-config / pixel-art / game-data / game-state / clock / view-map / systems/military / systems/victory must load first');
  }

  var TILE = ViewMap.TILE;                      // 48
  var ZOOM_MIN = 0.35, ZOOM_MAX = 6.0;          // 缩放上下限（fit/手动共用）

  var GS_STATE = null;                          // GameState 单例（createInitialState 返回）

  // 视图交互状态（非游戏状态：选中/悬停/摄像机/拖拽都属于视图层，不入 GS）
  var view = {
    selected: null, hover: null,
    cam: { x: 0, y: 0, zoom: 1 }
  };
  var userZoomed = false;                       // 手动缩放后 resize 只夹取相机，不再自动重铺
  // 兼容层：旧代码/装配脚本读 state.day/speed/paused 等，统一代理到 GS 与 view。
  // 用 getter/setter 保持"单一状态源"——读写都落到 GS_STATE，不在本地留副本。
  var state = {};
  Object.defineProperties(state, {
    day:    { get: function () { return GS_STATE.clock.day; } },
    speed:  { get: function () { return GS_STATE.clock.speed; }, set: function (v) { GS_STATE.clock.speed = v; } },
    paused: { get: function () { return GS_STATE.clock.paused; }, set: function (v) { GS_STATE.clock.paused = v; } },
    selected:  { get: function () { return view.selected; }, set: function (v) { view.selected = v; } },
    hover:     { get: function () { return view.hover; }, set: function (v) { view.hover = v; } },
    logs:   { get: function () { return GS_STATE.log; } },
    aiCooldown: { get: function () { return aiCooldown; } },
    marchUnits: { get: function () { return GS_STATE.armies; } },
    cam:    { get: function () { return view.cam; } }
  });

  var aiCooldown = {};                          // 各 AI 势力下次决策日（Wave 6 迁 GS.factions[].aiCooldown）
  var wired = false;                            // DOM 监听/视图订阅/帧循环只装一次
  var canvas, ctx, wrapEl, cardEl, cardWrap, logEl, toastEl;
  var selectHooks = [];                         // 多订阅：initFloat(开卡片) + ViewUI(刷操作面板) 共存
  var viewW = 0, viewH = 0;
  var drag = null;
  var lastClick = { x: 0, y: 0 };               // 最近一次点选的屏幕坐标（信息卡定位/重定位用）

  // ---------- 初始化 ----------
  /**
   * 一次性装配：DOM 引用、交互监听、视图订阅、时钟帧循环。
   * 与每局重置分开（Wave 4 主菜单可反复重开一局，监听与订阅不能重复挂）。
   */
  function wire() {
    if (wired) return;
    wired = true;
    canvas = document.getElementById('mapCanvas');
    wrapEl = document.getElementById('mapWrap');
    cardEl = document.getElementById('infoCard');
    cardWrap = document.getElementById('floatCard');
    // 城池数据变化时同步刷新信息卡（操作生效后卡片数值实时更新）
    GS.on('city:changed', renderCard);
    // 每日推进后刷新「设防 / 旬事件剩余天数」等信息卡状态（结算链末尾的 clock:tick 状态已稳定）
    GS.on('clock:tick', renderCard);
    // 侦察回报刷新信息卡的情报档位与在途来攻
    GS.on('intel:changed', renderCard);
    // HUD 资源/势力即时刷新：AI 攻城易主、内政操作（税收/征兵等）都走这两个事件
    GS.on('city:changed', renderTopbar);
    GS.on('faction:changed', renderTopbar);
    // Wave 5.1 战况：抵达结算的每条分支都广播 'battle'，本层转成地图激战场特效 + 战况播报
    GS.on('battle', onBattle);
    logEl = document.getElementById('eventLog');
    toastEl = document.getElementById('toast');
    ctx = canvas.getContext('2d');
    ViewMap.prepare(ctx);

    resize();                                  // 内部按 userZoomed 决定是否铺满（首次必铺满）
    window.addEventListener('resize', resize);

    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('pointercancel', onPointerUp);
    canvas.addEventListener('pointerleave', function () { view.hover = null; canvas.style.cursor = 'grab'; });
    // iOS Safari 会无视 touch-action 直接整页捏合缩放，非标准 gesture* 事件里挡掉，把手势留给地图
    ['gesturestart', 'gesturechange', 'gestureend'].forEach(function (g) {
      canvas.addEventListener(g, function (e) { e.preventDefault(); }, { passive: false });
    });
    window.addEventListener('blur', function () { pointers = {}; pinch = null; drag = null; });
    canvas.addEventListener('wheel', onWheel, { passive: false });

    document.getElementById('pauseBtn').addEventListener('click', onPauseToggle);
    // 右下浮层收起/展开：角标展开，▾ 收起（横屏手机默认收起，由 build-index 的 sync 控制）
    var floatBr = document.getElementById('floatBr');
    var brPeek = document.getElementById('brPeek');
    var brCollapse = document.getElementById('brCollapse');
    if (floatBr && brPeek && brCollapse) {
      brPeek.addEventListener('click', function () { floatBr.classList.remove('is-collapsed'); });
      brCollapse.addEventListener('click', function () { floatBr.classList.add('is-collapsed'); });
    }
    Array.prototype.forEach.call(document.querySelectorAll('[data-speed]'), function (btn) {
      btn.addEventListener('click', function () { onSpeed(+btn.getAttribute('data-speed')); });
    });
    document.getElementById('zoomInBtn').addEventListener('click', function () { zoomBy(1.2); });
    document.getElementById('zoomOutBtn').addEventListener('click', function () { zoomBy(1 / 1.2); });
    document.getElementById('fitBtn').addEventListener('click', fitView);
    // Wave 1：原 data-op 占位 toast 已移除，内政指令由 view-ui.js 的城池操作面板接管。

    // 实时制没有「结束回合」这个落盘点：离开页面前补存一次，否则刷新/关标签只能退回上一个存档触发点。
    // 终局档由 endGame 写过，这里只补进行中的局。
    window.addEventListener('pagehide', function () {
      if (GS_STATE && GS_STATE.status === 'playing') autoSave('离开页面');
    });

    // 帧循环只启一次；重开一局经 Clock.resetAccumulator 复位时间累加
    Clock.start({
      settleEconomy: settleEconomy,
      settleDefend: settleDefendHook,            // Wave 5：防御姿态到期清零
      settleDecree: global.Command ? global.Command.settleDecree : null,  // Wave 1 政令点恢复
      rollEvent: rollEventHook,                  // Wave 5：旬事件判定 + 挂起超时托管
      aiTick: aiTick,
      updateMarch: settleMarchHook,              // Wave 2：行军结算迁入 systems/military.js
      settleSiege: settleSiegeHook,              // Wave 5.2：围城相持每日结算
      checkVictory: checkVictoryHook,            // Wave 4：胜负判定 + 定时存档
      settleMilestone: settleMilestoneHook,      // Wave 5：城数类里程碑每日扫描
      onFrame: onFrame
    });
  }

  /**
   * 开一局新游戏（Wave 4：玩家势力由主菜单决定，不再固定魏）。
   * 每局重置：状态实例、选区、AI 计时与覆灭基线、时间累加。
   */
  function boot(playerFactionId) {
    if (!playerFactionId) {
      var def = null;
      for (var i = 0; i < CFG.FACTIONS.length; i++) if (CFG.FACTIONS[i].isPlayer) def = CFG.FACTIONS[i].id;
      playerFactionId = def || 'wei';
    }
    GS_STATE = GS.createInitialState(playerFactionId);
    if (global.Scout) global.Scout.initialIntel(GS_STATE);
    wire();
    view.selected = null; view.hover = null;
    resetBattleView();                           // 新局不继承上一局的激战场与旧旗色
    userZoomed = false; fitView();             // 新的一局一律回到全图视角（含再来一局）
    if (cardWrap) cardWrap.classList.remove('open');

    // AI 独立决策计时器：每局重置并错峰，避免同时行动（参数来自配置）
    aiCooldown = {};
    cityCountSeen = {};                          // 覆灭播报基线随新局重建
    GS_STATE.factions.forEach(function (f) {
      if (!f.isPlayer) aiCooldown[f.id] = CFG.AI.initCooldownMin + Math.floor(Math.random() * CFG.AI.initCooldownSpan);
    });

    var pf = GS.playerFaction();
    addLog('第 1 日 · 玩家（' + (pf ? pf.name : '—') + '）就位，天下进入实时发展');
    addLog('自由发展模式：时间自动流动 · 可暂停/调速 · 城池资源持续增长 · AI 自主行动');
    renderTopbar(); renderCard(); renderLog(); renderClock();
    Clock.resetAccumulator();
  }

  /**
   * 读档后接管状态实例（Wave 4）：重绑 GS_STATE、清掉指向旧对象的选区、默认暂停由装配层决定。
   * 视图订阅跨局保留，因此只需重绘。
   */
  function applyLoadedState() {
    GS_STATE = GS.getState();
    if (global.Scout) global.Scout.initialIntel(GS_STATE);
    view.selected = null; view.hover = null;
    resetBattleView();                           // 存档里的归属决定旗色，特效不留旧局残影
    if (cardWrap) cardWrap.classList.remove('open');   // 旧选区随状态实例作废，收起信息卡避免残留
    aiCooldown = {};
    GS_STATE.factions.forEach(function (f) {
      if (!f.isPlayer) aiCooldown[f.id] = GS_STATE.clock.day + CFG.AI.recruitCooldownMin;
    });
    renderTopbar(); renderCard(); renderLog(); renderClock();
    Clock.resetAccumulator();                  // 存档里的日内进度不延续，读档从当日起点继续
    ViewMap.draw(GS_STATE, view.cam, null, null, viewW, viewH);
  }

  // ---------- 每帧：动画 + 绘制（时钟推进由 Clock 负责） ----------
  function onFrame(dt) {
    if (!GS_STATE) return;                     // 主菜单阶段尚未开局
    ViewMap.updateAnim(dt);
    ViewMap.draw(GS_STATE, view.cam, view.selected, view.hover, viewW, viewH);
  }

  // ---------- 日结算系统（挂到 Clock.settleDay，纯逻辑 + 事件） ----------
  // 持续产出：每城按建筑给所属势力（演示用固定系数），从 GS 取动态归属/建筑
  function settleEconomy() {
    var day = GS_STATE.clock.day;
    var prod = CFG.PRODUCTION;
    GD.CITY_DEFS.forEach(function (def) {
      var city = GS.cityById(def.id);
      var g = prod.baseGold, f = prod.baseFood;    // 基础产出（来自配置）
      city.buildings.forEach(function (b) {
        var t = b.type || b;                      // 兼容旧字符串/新 {type,level}
        if (prod.buildingGold[t]) g += prod.buildingGold[t];
        if (prod.buildingFood[t]) f += prod.buildingFood[t];
      });
      if (def.big) { g = Math.round(g * prod.bigCityMult); f = Math.round(f * prod.bigCityMult); }
      // Wave 1：税额系数 + 开发度加成（未设置则保持 1.0 基线，兼容 Wave 0 数值）
      if (window.Economy) {
        g = Math.round(g * window.Economy.taxFactor(city));
        g = Math.round(g * (1 + (city.commerce || 0) / prod.commerceDivisor));
        f = Math.round(f * (1 + (city.agriculture || 0) / prod.agricultureDivisor));
      }
      // Wave 5 旬事件：只按 city.mods 调产出系数（带到期日），不改粮/金/兵底数
      if (global.Events) {
        g = Math.round(g * global.Events.factor(city, 'gold', day));
        f = Math.round(f * global.Events.factor(city, 'food', day));
      }
      // Wave 3 子批②：太守政治加成（未任命太守 → 倍率 1，产出保持 Wave 0~5 基线）
      if (window.Economy && window.Economy.politicsMult) {
        g = Math.round(g * window.Economy.politicsMult(city, 'gold'));
        f = Math.round(f * window.Economy.politicsMult(city, 'food'));
      }
      city.food += f;
      var fac = GS.factionById(city.owner);
      if (fac) fac.gold += g;
    });
    GS.emit('faction:changed', null);
    renderTopbar();                              // 资源显示每日刷新（内政/AI 易主另有事件订阅即时刷新）
    renderClock();
  }

  /** 扩张目标加权挑选（Wave 3 子批③）：权重全为 0（邻接全是盟友）返回 null，由调用方进冷却 */
  function pickDipTarget(factionId, targets) {
    var DP = global.Diplomacy;
    if (!DP) return targets[Math.floor(Math.random() * targets.length)];
    var focus = DP.focusOf(factionId, GS_STATE);
    var pool = targets.map(function (n) {
      var holder = GS.cityById(n.id) || GS.passById(n.id);
      var owner = holder ? holder.owner : null;
      var w = owner ? DP.attackWeight(factionId, owner, GS_STATE) : 1;   // 中立关隘不涉邦交
      if (focus && owner === focus.factionId) w *= (DP.PARAMS.focusBoost || 1);
      return { node: n, w: w };
    }).filter(function (x) { return x.w > 0; });
    if (!pool.length) return null;
    var sum = pool.reduce(function (s, x) { return s + x.w; }, 0);
    var roll = Math.random() * sum, acc = 0;
    for (var i = 0; i < pool.length; i++) {
      acc += pool[i].w;
      if (roll < acc) return pool[i].node;
    }
    return pool[pool.length - 1].node;
  }

  /** AI 用人（Wave 3 子批③）：发展期寻访在野将，滞留地在自家者优先，登用后补一个空缺职位 */
  function aiUseTalent(self, mine, day, fn) {
    var TL = global.Talent;
    if (!TL) return;
    var ai = CFG.AI;
    var pick = null, pickCity = null, pickScore = -1;
    TL.freeGenerals(GS_STATE).forEach(function (g) {
      var at = GS.cityById(g.home);
      var cands = (at && at.owner === self.id) ? [at] : mine.map(function (d) { return GS.cityById(d.id); });
      for (var i = 0; i < cands.length; i++) {
        if (!TL.canRecruit(GS_STATE, self, g, cands[i]).ok) continue;
        var score = TL.statSum(g) + ((at && at === cands[i]) ? 100 : 0);   // 在家门口才好寻访
        if (score > pickScore) { pickScore = score; pick = g; pickCity = cands[i]; }
        return;                                                            // 同一将只取首个可用出使城
      }
    });
    if (!pick || !pickCity) return;
    var r = global.Command.issue('talent', { cityId: pickCity.id, generalId: pick.id }, self.id);
    if (!r.ok) return;
    var here = GD.cityById(pickCity.id) || {};
    addLog('第 ' + day + ' 日 · ' + fn + '·' + (here.name || pickCity.id) + ' 遣使寻访：' + r.msg);
    var c = GS.cityById(pickCity.id);
    if (!c || pick.post) return;
    for (var p = 0; p < TL.PARAMS.posts.length; p++) {
      var post = TL.PARAMS.posts[p];
      if (c[post + 'Id']) continue;
      if ((pick[TL.PARAMS.postStats[post]] || 0) < (ai.talentStatMin || 0)) continue;   // 主维不够就别占位
      if (global.Command.issue('appoint', { cityId: c.id, post: post, generalId: pick.id }, self.id).ok) break;
    }
  }

  // AI 独立计时器：到期的势力各做一次决策（发展/扩张/决战）
  // Wave 2：决策留本层（ai.js 抽离属 Wave 6），执行动作改走 Command.issue 与玩家同校验；
  // 指令失败（政令点/金粮不足、兵力下限不够等）静默放弃本轮并进冷却，不重试。
  // Wave 4：遍历**全部非玩家势力**（按 `isPlayer` 跳过玩家）——不能按固定名单，
  //         否则选蜀时魏不在名单里就彻底不动，全局只剩一家在发展。
  function aiTick() {
    var ai = CFG.AI;
    GS_STATE.factions.forEach(function (self) {
      if (self.isPlayer) return;
      var factionId = self.id;
      var cd = aiCooldown[factionId];
      var day = GS_STATE.clock.day;
      if (day < (cd || 9999)) return;
      var facMeta = PA.FACTIONS[factionId];
      if (!facMeta) return;
      var fn = facMeta.name;
      var mine = GD.CITY_DEFS.filter(function (def) {
        return GS.cityById(def.id).owner === factionId;
      });
      if (!mine.length) { aiCooldown[factionId] = day + ai.noCityCooldown; return; }
      // Wave 5.2 围城相持：自家城池被围 → 解围优先于一切常规决策。
      // 派不派、派多少一律问 Military.reliefOutlook（与 settleSiege 同一套 defenseOf/atkRatio/阈值）：
      //   能压退 → 只从走廊可达的己方节点（城池/已占关隘）抽「压退所需的最小兵」，余兵留地自守，不再全军搬空去凑热闹；
      //   压不退 → 不白送，改为就地设防（死守→固守→警戒试档）把相持拖住，等围军力竭、期满或他城来救；
      //   围魏救赵（打围军后方）要读关系与科技权重，留 Wave 6 的 ai.js 状态机。
      var underSiege = mine.filter(function (def) { return !!GS.cityById(def.id).siege; })
        .sort(function (a, b) { return GS.cityById(a.id).troops - GS.cityById(b.id).troops; });  // 最危急的先救
      if (underSiege.length) {
        var relief = null;
        underSiege.forEach(function (def) {
          // 驰援出发节点问军事层 sourcesTo（己方城池 + 已占关隘，须沿 routeTo 走廊可达被围城）：
          // 旧口径只扫 def.neighbors 的邻城，占下的边关既当不了驿站也出不了兵，走廊另一侧的城等于放弃解围
          Military.sourcesTo(GS_STATE, def.id, factionId).forEach(function (s) {
            var avail = Military.marchCapOf(GS_STATE, s.id);
            if (avail < CFG.MILITARY.minTroops) return;             // 一路兵都凑不出，不占解围名额
            var ro = Military.reliefOutlook(GS_STATE, def.id, s.id, null);
            if (!ro || !ro.lifts || ro.arrive > ro.daysLeft) return;   // 压不退或赶在围城结束之后都不算
            var send = Math.min(avail, ro.need);
            if (send < ro.need) return;                                // 这座城抽不出够用的兵
            if (!relief || send < relief.send || (send === relief.send && ro.arrive < relief.arrive)) {
              relief = { def: def, donorId: s.id, send: send, arrive: ro.arrive };
            }
          });
        });
        if (relief) {
          var rr = global.Command.issue('attack', { cityId: relief.donorId, toId: relief.def.id, troops: relief.send }, factionId);
          if (rr.ok) addLog('第 ' + day + ' 日 · ' + fn + '·' + Military.nodeName(relief.donorId) + ' 出兵 ' +
            fmt(relief.send) + ' 驰援被围的 ' + relief.def.name + '（' + relief.arrive + ' 日可至，预计压退围军）');
          renderLog();
          aiCooldown[factionId] = day + ai.reliefCooldown;   // 解围调援比常规出兵更急，冷却更短
          return;
        }
        // 压不退 → 就地设防拖住相持（已死守到围城结束之后的不再重复付费）
        var hold = underSiege[0], hc = GS.cityById(hold.id);
        var tiers = CFG.MILITARY.defend.tiers, heldTier = '';
        var curUntil = (hc.defend || {}).until || 0, curBonus = (hc.defend || {}).bonus || 0;
        if (!(curUntil >= day + CFG.SIEGE.maxDays && curBonus >= tiers[2].bonus)) {
          for (var lv = 3; lv >= 1; lv--) {
            if (global.Command.issue('defend', { cityId: hold.id, level: lv }, factionId).ok) { heldTier = tiers[lv - 1].label; break; }
          }
        }
        addLog('第 ' + day + ' 日 · ' + fn + ' 无力压退 ' + hold.name + ' 城下之围，' +
          (heldTier ? '就地' + heldTier + '设防拖住相持' : '兵金两缺，闭城自守'));
        renderLog();
        aiCooldown[factionId] = day + ai.reliefCooldown;
        return;
      }
      var phase = mine.length <= ai.phaseDecisiveMax ? '决战' : (mine.length <= ai.phaseExpandMax ? '扩张' : '发展');
      if (phase === '发展') {
        var def = mine[Math.floor(Math.random() * mine.length)];
        var amount = ai.recruitMin + Math.floor(Math.random() * ai.recruitSpan);
        var r = global.Command.issue('recruit', { cityId: def.id, amount: amount }, factionId);
        if (r.ok) addLog('第 ' + day + ' 日 · ' + fn + '·' + def.name + ' ' + r.msg);
        aiUseTalent(self, mine, day, fn);
        aiCooldown[factionId] = day + ai.recruitCooldownMin + Math.floor(Math.random() * ai.recruitCooldownSpan);
      } else if (phase === '扩张') {
        // 目标一律问军事层的走廊可达集（与出兵面板同一 routeTo）：夺下边关后关后敌城立刻成为目标。
        // 旧口径随机取一城再看它一跳 neighbors——关隘一旦归己就被邻接表排除、关后城又不相邻，
        // 于是蜀占阳平关后目标恒空，永远打不到长安（濡须口/西陵同病）。
        var opts = Military.attackOptions(GS_STATE, factionId);
        var best = {};                                       // 目标 → 出发节点：城池优先于关隘，同级取最近的
        opts.forEach(function (o) {
          if (Military.marchCapOf(GS_STATE, o.fromId) < CFG.MILITARY.minTroops) return;   // 凑不出一路兵的出发节点丢弃
          var cur = best[o.toId];
          if (cur) {
            if (cur.fromIsPass === o.fromIsPass) return;   // opts 已按天数升序，先到先得即最近
            if (!cur.fromIsPass) return;                   // 关隘只剩残驻军，不抢城池出发的名额
          }
          best[o.toId] = o;
        });
        var targets = Object.keys(best).map(function (id) { return GD.cityById(id) || GD.passById(id); });
        if (!targets.length) { aiCooldown[factionId] = day + ai.noTargetCooldown; return; }
        // Wave 3 子批③：目标按邦交加权挑选——盟友权重 0 直接出局、停战打折、交兵加权，
        // 中立关隘（无归属）不受外交影响仍可夺；全是盟友时视为无目标进冷却，绝不硬打盟约
        var tgt = pickDipTarget(factionId, targets);
        if (!tgt) { aiCooldown[factionId] = day + ai.noTargetCooldown; return; }
        var opt = best[tgt.id];
        var srcNode = GD.passById(opt.fromId) ? GS.passById(opt.fromId) : GS.cityById(opt.fromId);
        // 出兵量 = 出发节点兵力与随行指挥带兵上限取小：超过上限的指令会被 march 直接拒绝，白耗一次决策
        global.Command.issue('attack', {
          cityId: opt.fromId, toId: tgt.id,
          troops: Math.min(srcNode.troops, Military.marchCapOf(GS_STATE, opt.fromId))
        }, factionId);
        aiCooldown[factionId] = day + ai.attackCooldownMin + Math.floor(Math.random() * ai.attackCooldownSpan);
      } else {
        addLog('第 ' + day + ' 日 · ' + fn + ' 集中兵力，伺机决战（' + mine.length + ' 城）');
        aiCooldown[factionId] = day + ai.decisiveCooldown;
      }
      renderLog();
    });
  }

  // 行军部队抵达结算迁入 systems/military.js（settleMarch）；本层只刷日志 DOM
  function settleMarchHook() {
    Military.settleMarch();
    renderLog();
  }

  // Wave 5.2 围城相持逐日结算（破城/退兵同样只走 systems/military.js）；本层只刷日志 DOM
  function settleSiegeHook() {
    Military.settleSiege();
    renderLog();
  }

  // ---------- Wave 5.1 · 战况表现（激战场特效 + 战况播报）----------
  /**
   * 'battle' 载荷只描述事实（谁打谁、多少兵、结果），渲染参数一律在 view-map.js 里派生。
   * 本层只做三件事：特效入队（队列是纯视图态，绝不写 GameState）、易主当场把旗帜染成新主色、
   * 战果送播报队列。播报口径：涉及我方的战事全播；AI 之间只播易主，否则互攻会刷屏。
   */
  function onBattle(p) {
    if (!p || !p.nodeId || !ViewMap.sparkBattle) return;
    ViewMap.sparkBattle(p);
    if (p.kind === 'capture') ViewMap.syncFlagFaction(p.nodeId, p.atk);
    if (!GS_STATE) return;
    var pid = (GS.playerFaction() || {}).id;
    if (p.kind !== 'capture' && p.atk !== pid && p.def !== pid) return;
    var nd = GD.cityById(p.nodeId) || GD.passById(p.nodeId);
    var name = nd ? nd.name : p.nodeId;
    var a = facName(p.atk);
    var head = '第 ' + (p.day || GS_STATE.clock.day) + ' 日 · ';
    if (p.kind === 'capture') {
      pushToast(head + a + (p.via === 'surrender'
        ? ' 久围 ' + name + '，民心崩溃、守将开降（不战而得，原守军 ' + fmt(p.defTroops) + '）'
        : (p.nodeKind === 'pass' ? ' 夺取关隘 ' : ' 攻下城池 ') + name +
          '（' + fmt(p.atkTroops) + ' 破 ' + fmt(p.defTroops) + '）'));
    } else if (p.kind === 'riot') {
      // 民变不是外部攻守：只报城内民心崩坏与守军逃散后的余兵，地图上也只飘一枚「民变」牌
      pushToast(head + name + ' 民心崩坏，围城之下城内生变，守军逃散后余 ' + fmt(p.defTroops) + ' 兵');
    } else if (p.kind === 'repel') {
      if (p.atk === pid) {
        // 我方进攻被打退：报清残部有多少、退回哪座城，与地图上的回撤动效同口径
        var back = GD.cityById(p.fromId) || GD.passById(p.fromId);
        pushToast(head + a + ' 进攻 ' + name + ' 受挫，残部 ' + fmt(p.survivors || 0) + ' 退回' +
          (back ? ' ' + back.name : ''));
      } else {
        pushToast(head + name + ' 击退 ' + a + ' 来攻，城防保全');
      }
    } else if (p.kind === 'siege') {
      // 围城是持续状态：开始/合围各播一次，逐日推进由地图围城环与信息卡表现，不再逐日刷屏
      pushToast(head + (p.def === pid
        ? name + ' 被 ' + a + ' 围攻，可派邻城兵驰援解围'
        : a + ' 军至 ' + name + ' 城下，强攻不克，转入围城（最长 ' + CFG.SIEGE.maxDays + ' 日）'));
    } else {
      pushToast(head + a + ' ' + fmt(p.atkTroops) + ' 进驻 ' + name);
    }
  }

  function facName(id) { return (PA && PA.FACTIONS[id] && PA.FACTIONS[id].name) || '中立'; }

  /**
   * 换局/读档的视图复位：清掉上一局残留的激战场，并把旗帜色对齐当前归属。
   * flagAnims 只在 ViewMap.prepare 里按静态定义建一次，易主后必须显式同步，否则旗色停在旧主。
   */
  function resetBattleView() {
    if (!ViewMap.clearFx) return;
    ViewMap.clearFx();
    if (!GS_STATE) return;
    GS_STATE.cities.forEach(function (c) { ViewMap.syncFlagFaction(c.id, c.owner); });
  }

  // Wave 5 三块新结算：防御到期 / 旬事件 / 里程碑扫描，各自只刷日志（城池与 HUD 由事件订阅刷新）
  function settleDefendHook() {
    if (Military.settleDefend) Military.settleDefend(GS_STATE);
    renderLog();
  }
  function rollEventHook() {
    if (!global.Events) return;
    Events.settleDay(GS_STATE);
    renderLog();
  }
  function settleMilestoneHook() {
    if (!global.Milestones) return;
    var done = Milestones.evaluate(GS_STATE);
    if (done.length) renderLog();
  }

  // ---------- Wave 4 · 势力覆灭播报 / 胜负判定 / 定时存档 ----------
  // 判定规则在 systems/victory.js（纯函数）；本层只负责播报、冻结时钟、存档与 emit
  // 每势力上次城池数：从有到无即覆灭，只播一次，不每回合重复刷屏
  var cityCountSeen = {};

  function checkVictoryHook() {
    var s = GS_STATE;
    var day = s.clock.day;
    var res = Victory.evaluate(s);

    s.factions.forEach(function (f) {
      var now = res.counts[f.id] || 0;
      var prev = cityCountSeen[f.id];
      cityCountSeen[f.id] = now;
      if (prev && prev > 0 && now === 0) {
        addLog('第 ' + day + ' 日 · ' + f.name + ' 已无寸土，势力覆灭');
        autoSave('势力覆灭');
      }
    });

    if (res.status !== 'playing' && res.reason !== 'ended') {
      endGame(res.status, res.text);
      return;
    }
    // 定时存档：每 STORAGE.saveEveryDays 游戏日一次
    if (day % CFG.STORAGE.saveEveryDays === 0) autoSave('定时');
  }

  function autoSave(reason) {
    if (!global.GameSave) return { ok: false, msg: '存档层未加载' };
    if (!GS_STATE) return { ok: false, msg: '尚未开局' };
    var r = GameSave.save(GS_STATE);
    var day = GS_STATE.clock.day;
    if (r.ok) addLog('第 ' + day + ' 日 · 自动存档（' + reason + '）');
    else {
      addLog('第 ' + day + ' 日 · 自动存档失败（' + reason + '）：' + (r.msg || '未知原因'));
      toast('⚠ 存档写入失败：' + (r.msg || '未知原因'));   // 失败必须可见，否则界面仍在报「已保存」
    }
    renderLog();
    return { ok: !!r.ok, day: day, msg: r.msg };
  }

  function endGame(status, text) {
    GS_STATE.status = status;
    GS_STATE.clock.paused = true;             // 结算即冻结时间，避免继续跑 AI
    addLog(text);
    autoSave('终局');
    renderTopbar(); renderLog(); renderClock();
    GS.emit('game:over', { status: status, text: text });
  }

  // 关键操作即时存档（DEVELOPMENT-PLAN §3.5）：城池/关隘易主当场落盘。
  // 订阅只挂一次（GameState 的 listeners 跨局保留），故放在模块作用域而非 boot 内。
  GS.on('city:changed', function (p) { if (p && p.from && p.to) autoSave('城池易主'); });
  GS.on('pass:changed', function (p) { if (p && p.from && p.to) autoSave('关隘易主'); });
  // 外交变故即时存档（玩家参与的宣战/停战/结盟/请兵）；夺城、挖角带来的关系下滑已随易主事件存过，不重复落盘
  var SAVE_DIP_OPS = { war: 1, truce: 1, alliance: 1, request: 1 };
  GS.on('diplomacy:changed', function (p) {
    var pf = GS.playerFaction();
    if (!p || !SAVE_DIP_OPS[p.op] || !pf) return;
    if (p.a !== pf.id && p.b !== pf.id) return;
    autoSave('外交变故');
  });
  // 侦察回报即时存档（玩家侦察结果不因未到定时存档而丢失）
  GS.on('intel:changed', function (p) {
    var pf = GS.playerFaction();
    if (!p || !pf || p.factionId !== pf.id) return;
    autoSave('侦察回报');
  });

  function onPauseToggle() {
    GS_STATE.clock.paused = !GS_STATE.clock.paused;
    renderClock();
    toast(GS_STATE.clock.paused ? '⏸ 时间已暂停（指令仍可下达）' : '▶ 时间继续流动');
    addLog('第 ' + GS_STATE.clock.day + ' 日 · ' + (GS_STATE.clock.paused ? '时间已暂停（指令仍可下达）' : '时间继续流动'));
    renderLog();
  }
  function onSpeed(v) {
    GS_STATE.clock.speed = v;
    if (GS_STATE.clock.paused) GS_STATE.clock.paused = false;  // 选速度即恢复流动
    renderClock();
    toast('速度 ' + v + '×' + (v >= 4 ? '（快进中）' : ''));
  }

  // ---------- 缩放/拖动/点选（视图交互，逻辑不变） ----------
  function resize() {
    // 用 clientWidth/clientHeight：它们不受 transform 影响，始终返回舞台的
    // 逻辑布局尺寸；getBoundingClientRect 在旋转 90° 后宽高会对调，不能用于此处。
    viewW = Math.max(320, Math.floor(wrapEl.clientWidth));
    viewH = Math.max(300, Math.floor(wrapEl.clientHeight));
    // 与改造前一致：canvas 尺寸 = 视口 CSS 像素，不引入 DPR 缩放，避免坐标系回归
    canvas.width = viewW;
    canvas.height = viewH;
    canvas.style.width = viewW + 'px';
    canvas.style.height = viewH + 'px';
    // 视口变了（手机转屏/进出全屏/地址栏收放）：未手动缩放过就重新铺满，
    // 保证「边界显示不全」不会因尺寸变化而复现；用户自己缩放的倍率则原样保留
    if (userZoomed) clampCam(); else fitView();
    // 信息卡开着时按最近点击坐标重新贴合（旋转/缩放窗口后不漂出屏幕）
    if (cardWrap && cardWrap.classList.contains('open')) placeCard(lastClick.x, lastClick.y);
  }

  /**
   * 铺满 = **横向刚好铺满画面**（可视宽度 = 画幅 ART 宽），上下按同倍率裁切后可拖拉：
   * 取 cover-width 而非 contain，contain 在宽屏/横屏手机会按高度缩，左右留出底纹、地图整体偏小。
   * 竖屏本来就受宽度限制，两种口径同值，故手机竖屏行为不变。
   */
  function fitView() {
    var a = ViewMap.ART;
    view.cam.zoom = Math.min(ZOOM_MAX, viewW / a.w);   // 铺满不受 ZOOM_MIN 下限约束，否则小屏仍会裁边
    centerArt();
    userZoomed = false;
    if (GS_STATE) renderTopbar();
  }

  /** 画幅定位：横向（铺满时可视宽 = ART 宽，余量为 0）与纵向余量各自均分，露出绫绢底纹 */
  function centerArt() {
    var a = ViewMap.ART, z = view.cam.zoom;
    view.cam.x = a.x + (a.w - viewW / z) / 2;
    view.cam.y = a.y + (a.h - viewH / z) / 2;
  }

  function zoomBy(mult) {
    var old = view.cam.zoom;
    var z = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, old * mult));
    if (z === old) return;
    userZoomed = true;                          // 之后 resize 保留用户倍率，不再自动重铺
    var cx = view.cam.x + viewW / (2 * old);
    var cy = view.cam.y + viewH / (2 * old);
    view.cam.zoom = z;
    view.cam.x = cx - viewW / (2 * z);
    view.cam.y = cy - viewH / (2 * z);
    clampCam();
    renderTopbar();
  }

  // 相机夹取按画幅 ART（= 木框墨描边外沿，非瓦片范围）：放大后拖到任一边缘，那一侧的木框墨线
  // 正好贴住画面边缘，中间不隔底纹、也不留投影暗带；ART 外没有可展示的地图内容，所以拖不出空白。
  // 铺满态下可视宽 = ART 宽，横向被夹死（左右不动），纵向留出拖拉行程看北南两端。
  function clampCam() {
    var a = ViewMap.ART;
    var visW = viewW / view.cam.zoom, visH = viewH / view.cam.zoom;
    view.cam.x = visW >= a.w ? a.x + (a.w - visW) / 2 : Math.max(a.x, Math.min(a.x + a.w - visW, view.cam.x));
    view.cam.y = visH >= a.h ? a.y + (a.h - visH) / 2 : Math.max(a.y, Math.min(a.y + a.h - visH, view.cam.y));
  }

  // ---------- 双指捏合缩放（手机/触屏主用；滚轮与 +/− 走 zoomBy）----------
  var pointers = {};                            // 活跃指针 id -> 画布逻辑坐标（已按舞台旋转反旋）
  var pinch = null;                             // {d0, zoom0, wx, wy}：起始指距 / 起始倍率 / 锚点世界坐标
  function pointerIds() { return Object.keys(pointers); }
  function renderZoom() {
    var el = document.getElementById('zoomLevel');
    if (el) el.textContent = Math.round(view.cam.zoom * 100) + '%';
  }
  function beginPinch() {
    var ids = pointerIds();
    if (ids.length < 2) return;
    var a = pointers[ids[0]], b = pointers[ids[1]];
    var z = view.cam.zoom;
    pinch = {
      d0: Math.hypot(b.x - a.x, b.y - a.y) || 1,
      zoom0: z,
      wx: view.cam.x + (a.x + b.x) / 2 / z,     // 两指中点钉住同一处世界坐标，缩放时地图跟着手指走
      wy: view.cam.y + (a.y + b.y) / 2 / z
    };
    drag = null;                                // 双指期间不平移（平移由中点位移承担）
  }
  function updatePinch() {
    var ids = pointerIds();
    var a = pointers[ids[0]], b = pointers[ids[1]];
    var d = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    view.cam.zoom = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, pinch.zoom0 * d / pinch.d0));
    var z = view.cam.zoom;
    view.cam.x = pinch.wx - (a.x + b.x) / 2 / z;
    view.cam.y = pinch.wy - (a.y + b.y) / 2 / z;
    clampCam();
    userZoomed = true;                          // 与滚轮/+− 同口径：resize 不再自动重铺
    renderZoom();
  }

  // 舞台当前旋转角（度）：0 正常 / 90 顺时针 / -90 逆时针。供触摸坐标反旋使用。
  function activeAngle() {
    var stage = document.getElementById('stage');
    if (!stage || !stage.classList.contains('force-landscape')) return 0;
    return stage.classList.contains('flip') ? -90 : 90;
  }

  // 把屏幕(clientX/clientY) 坐标转成画布逻辑坐标（0..viewW, 0..viewH）。
  // 舞台旋转后画布包围盒宽高对调，但中心仍在视口中心；据此把屏幕偏移反旋回逻辑系。
  function clientToCanvas(clientX, clientY) {
    var angle = activeAngle();
    var rect = canvas.getBoundingClientRect();
    var cx = rect.left + rect.width / 2;
    var cy = rect.top + rect.height / 2;
    var dx = clientX - cx, dy = clientY - cy;
    var lx, ly;
    if (angle === 90) {          // CSS rotate(90°)：逻辑→屏幕 (x,y)->(-y,x)，反旋 (dx,dy)->(dy,-dx)
      lx = viewW / 2 + dy;
      ly = viewH / 2 - dx;
    } else if (angle === -90) {  // 反旋 (dx,dy)->(-dy,dx)
      lx = viewW / 2 - dy;
      ly = viewH / 2 + dx;
    } else {
      lx = (clientX - rect.left) * (viewW / rect.width);
      ly = (clientY - rect.top) * (viewH / rect.height);
    }
    return { x: lx, y: ly };
  }

  function screenToTile(clientX, clientY) {
    var p = clientToCanvas(clientX, clientY);
    var sx = p.x / view.cam.zoom + view.cam.x;
    var sy = p.y / view.cam.zoom + view.cam.y;
    return { x: Math.floor(sx / TILE), y: Math.floor(sy / TILE) };
  }

  function onPointerDown(e) {
    // 快速抬指时指针可能已失效，捕获失败不能挡住后续的平移/捏合
    try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* 忽略：无捕获仅影响手指移出画布后的事件归属 */ }
    pointers[e.pointerId] = clientToCanvas(e.clientX, e.clientY);
    canvas.style.cursor = 'grabbing';
    if (pointerIds().length >= 2) { beginPinch(); return; }   // 第二指落下：拖拽升级为捏合缩放
    var p = pointers[e.pointerId];
    drag = { x: p.x, y: p.y, camX: view.cam.x, camY: view.cam.y, moved: false };
  }
  function onPointerMove(e) {
    if (pointers[e.pointerId]) pointers[e.pointerId] = clientToCanvas(e.clientX, e.clientY);
    if (pointerIds().length >= 2) {                            // 双指：缩放 + 中点平移，不再单指拖拽
      if (!pinch) beginPinch();
      updatePinch();
      return;
    }
    if (pinch) { pinch = null; }
    if (drag) {
      var p = clientToCanvas(e.clientX, e.clientY);
      var dx = p.x - drag.x, dy = p.y - drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
      view.cam.x = drag.camX - dx / view.cam.zoom;
      view.cam.y = drag.camY - dy / view.cam.zoom;
      clampCam();
      return;
    }
    var t = screenToTile(e.clientX, e.clientY);
    var node = GD.nodeAt(t.x, t.y);
    view.hover = node ? node.id : null;
    canvas.style.cursor = node ? 'pointer' : 'grab';
  }
  function onPointerUp(e) {
    if (canvas.hasPointerCapture && canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
    var wasPinch = !!pinch;
    delete pointers[e.pointerId];
    if (wasPinch) {
      pinch = null;
      var rest = pointerIds();
      if (rest.length >= 2) { beginPinch(); }                 // 还有多指：按剩余手指重算锚点继续缩放
      else if (rest.length === 1) {                           // 剩一指接管为拖拽，moved 置真以免抬指定格被误判成点选
        var p = pointers[rest[0]];
        drag = { x: p.x, y: p.y, camX: view.cam.x, camY: view.cam.y, moved: true };
      } else { drag = null; }
      canvas.style.cursor = view.hover ? 'pointer' : 'grab';
      return;
    }
    if (drag && !drag.moved) {
      var q = clientToCanvas(e.clientX, e.clientY);
      var t = screenToTile(e.clientX, e.clientY);
      var node = GD.nodeAt(t.x, t.y);
      if (node) {
        view.selected = node; renderCard();
        selectHooks.forEach(function (fn) { fn(node); });
        placeCard(q.x, q.y);                    // 卡片贴合点击位置（卡片在舞台系内，用逻辑坐标）
      } else if (view.selected) {               // 点空白处（非拖动）：默认关闭展示页——清选区并收起整个悬浮面板
        view.selected = null;
        renderCard();
        selectHooks.forEach(function (fn) { fn(null); });   // 联动收起出兵/侦察/招揽等派生面板
        if (cardWrap) cardWrap.classList.remove('open');    // 面板整体隐藏，与右上角 × 同一口径
      }
    }
    drag = null;
    canvas.style.cursor = view.hover ? 'pointer' : 'grab';
  }
  function onWheel(e) {
    e.preventDefault();
    zoomBy(e.deltaY < 0 ? 1.12 : 1 / 1.12);
  }

  // ---------- 交互响应 ----------
  /**
   * 信息卡贴合点击位置：默认在点击点右侧展开，右侧放不下翻到左侧；垂直居中，越界回弹。
   */
  function placeCard(px, py) {
    if (!cardWrap) return;
    lastClick.x = px; lastClick.y = py;
    var margin = 8, gap = 14;
    var w = cardWrap.offsetWidth, h = cardWrap.offsetHeight;
    var left = px + gap;
    if (left + w > viewW - margin) left = px - w - gap;        // 右侧放不下 → 左侧
    if (left < margin) left = margin;                          // 左侧也放不下 → 贴左边
    if (left + w > viewW - margin) left = viewW - w - margin;  // 窄屏兜底 → 贴右边
    var top = Math.round(py - h / 2);
    if (top < margin) top = margin;
    if (top + h > viewH - margin) top = Math.max(margin, viewH - h - margin);
    cardWrap.style.left = left + 'px';
    cardWrap.style.top = top + 'px';
    cardWrap.style.right = 'auto';
  }

  function renderClock() {
    var d = document.getElementById('gameDay');
    if (d) d.textContent = GS_STATE.clock.day;
    var p = document.getElementById('pauseBtn');
    if (p) { p.textContent = GS_STATE.clock.paused ? '▶' : '⏸'; p.classList.toggle('is-paused', GS_STATE.clock.paused); }
    Array.prototype.forEach.call(document.querySelectorAll('[data-speed]'), function (b) {
      b.classList.toggle('active', +b.getAttribute('data-speed') === GS_STATE.clock.speed);
    });
    var badge = document.getElementById('speedBadge');
    if (badge) badge.textContent = GS_STATE.clock.paused ? '暂停' : GS_STATE.clock.speed + '×';
    // 收起态角标同步显示当前速度/暂停，信息不丢
    var brPeek = document.getElementById('brPeek');
    if (brPeek) brPeek.textContent = GS_STATE.clock.paused ? '⏸ 暂停' : '▶' + GS_STATE.clock.speed + '×';
  }

  // 实时资源：从 GameState 按当前归属动态求和（AI 攻城易主后自动重算）
  function renderTopbar() {
    document.getElementById('zoomLevel').textContent = Math.round(view.cam.zoom * 100) + '%';
    var player = GS.playerFaction();
    var pid = player ? player.id : 'wei';        // 玩家势力跟随 GS.isPlayer 标记，不写死
    var gold = player ? player.gold : 0;         // 钱归势力账本（§2.2 迁移）
    var food = 0, troops = 0, cities = 0;
    GD.CITY_DEFS.forEach(function (def) {
      var city = GS.cityById(def.id);
      if (city.owner === pid) { food += city.food; troops += city.troops; cities++; }
    });
    document.getElementById('resGold').textContent = fmt(gold);
    document.getElementById('resFood').textContent = fmt(food);
    document.getElementById('resTroops').textContent = fmt(troops);
    var cd = document.getElementById('cityCount');
    if (cd) cd.textContent = cities;
    // Wave 5 霸业里程碑进度（HUD 展开区，配置链共 N 条）
    var ms = document.getElementById('msProgress');
    if (ms && global.Milestones) {
      var mp = Milestones.progress();
      ms.textContent = mp.done + '/' + mp.total;
    }
    var fn = document.getElementById('factionName');
    if (fn) {
      fn.textContent = player ? player.name : '—';
      var fc = window.PixelArt && window.PixelArt.factionColors(pid); // 势力名染势力主色（魏蓝/蜀绿/吴朱）
      if (fc && fc.P) fn.style.color = fc.P; else fn.style.color = '';
    }
    drawHudFlag(pid);
  }

  // HUD 势力旗缩略图：与帮助图例同源（PixelAnim.flag 首帧 + 势力换色）；仅势力变化时重绘
  var hudFlagFaction = null;
  function drawHudFlag(pid) {
    var holder = document.getElementById('hudFlag');
    if (!holder || pid === hudFlagFaction) return;
    var PA = window.PixelArt, AN = window.PixelAnim;
    if (!PA || !AN) return;
    var c = document.createElement('canvas');
    c.width = 16; c.height = 16;
    var g = c.getContext('2d'); g.imageSmoothingEnabled = false;
    g.fillStyle = PA.PALETTE['6']; g.fillRect(0, 0, 16, 16);
    var rows = AN.ANIMS.flag.frames[0], fc = PA.factionColors(pid);
    for (var y = 0; y < 16; y++) for (var x = 0; x < 16; x++) {
      var ch = rows[y][x]; if (ch === '.') continue;
      g.fillStyle = (ch === 'K') ? PA.PALETTE['0'] : (fc[ch] || PA.PALETTE[ch]);
      g.fillRect(x, y, 1, 1);
    }
    holder.innerHTML = '';
    holder.appendChild(c);
    hudFlagFaction = pid;
  }

  function renderCard() {
    var headEl = document.getElementById('cardHead');
    var n = view.selected;
    if (!n) {
      if (headEl) headEl.style.display = 'none';
      cardEl.innerHTML = '<div class="ic-empty">点击地图上的城池 / 关隘<br>查看详细信息<br><br><span class="ic-hint">拖动 / 滑动平移 · 滚轮缩放</span></div>';
      return;
    }
    var isPass = !!n.connects;
    var dyn = isPass ? GS.passById(n.id) : GS.cityById(n.id);   // 关隘查动态状态（归属/驻军）
    var owner = isPass ? (dyn ? dyn.owner : null) : (dyn ? dyn.owner : null);
    var ownerName = owner ? PA.FACTIONS[owner].name : '中立';
    var ownerColor = owner ? PA.PALETTE[PA.FACTIONS[owner].main] : PA.PALETTE['d'];
    // 城池名行放在滚动容器直接子级 #cardHead（position: sticky 吸顶，滚动不随动）
    if (headEl) {
      headEl.innerHTML = '<span class="ic-name">' + n.name + '</span>' +
        '<span class="ic-owner" style="color:' + ownerColor + '">' + ownerName + '</span>';
      headEl.style.display = '';
    }
    var html = '<div class="ic-type">' + (isPass ? '关隘' : '城池 · ' + n.province) + '</div>';

    if (!isPass) {
      // 城池动态数值统一经 Scout.intelOf 取：己方实时精确，非己方按情报时效/精度展示
      var day = GS_STATE.clock.day;
      var pid = (GS.playerFaction() || {}).id;
      var intel = global.Scout ? global.Scout.intelOf(GS_STATE, pid, dyn.id) : null;
      var detailed = !intel || intel.live || intel.quality !== 'stale';
      var troopTxt = !intel || intel.live || intel.quality === 'exact' ? fmt(dyn.troops)
        : fmt(intel.low) + '~' + fmt(intel.high);
      var chips = [];
      if (intel && !intel.live) {
        chips.push('<span class="ic-tag st-intel q-' + intel.quality + '">' +
          (intel.quality === 'exact' ? '军情精确 · 第 ' + intel.day + ' 日'
            : (intel.quality === 'rough' ? '军情约略 · ' + intel.age + ' 日前'
              : '军情陈旧 · ' + (intel.age != null ? intel.age + ' 日前 · ' : '') + '需侦察')) + '</span>');
      }
      if (detailed) {
        var dft = dyn.defend;
        if (dft && day <= dft.until) {
          chips.push('<span class="ic-tag st-def">设防 +' + Math.round(dft.bonus * 100) + '% · 至第 ' + dft.until + ' 日</span>');
        }
        // Wave 5.2 围城：被围状态直接从 dyn.siege + phase='siege' 的围军派生（不另设视图字段）
        if (dyn.siege) {
          var siegeAtk = {}, siegeTroops = 0;
          GS_STATE.armies.forEach(function (u) {
            if (u.phase !== 'siege' || u.to !== dyn.id) return;
            siegeAtk[u.owner] = 1; siegeTroops += u.troops;
          });
          var atkNames = Object.keys(siegeAtk).map(facName).join('、');
          chips.push('<span class="ic-tag st-siege">被围 第 ' + (day - dyn.siege.since) + '/' +
            CFG.SIEGE.maxDays + ' 日 · ' + atkNames + ' ' + fmt(siegeTroops) + ' 围城</span>');
          // 民心是围城的第三条时间线（生变/开降阈值都在 CFG.SIEGE），标签直接从 dyn.morale 派生
          var SPG = CFG.SIEGE, mor = Math.round(dyn.morale || 0);
          chips.push('<span class="ic-tag st-morale">民心 ' + mor + (dyn.siege.riot ? ' · 已生变'
            : mor <= SPG.surrenderMorale ? ' · 将开降' : mor <= SPG.riotMorale ? ' · 将生变' : '') + '</span>');
          if (Object.keys(siegeAtk).length > 1) {
            chips.push('<span class="ic-tag st-rival">' + Object.keys(siegeAtk).length +
              ' 家争此城 · 围军互耗日损 +' + Math.round(SPG.rivalLossPct * 100) + '%/家</span>');
          }
        }
        if (global.Events) {
          global.Events.activeMods(dyn, day).forEach(function (m) {
            chips.push('<span class="ic-tag st-mod">' + (m.kind === 'gold' ? '金钱' : '粮草') + ' ' +
              (m.factor >= 1 ? '+' : '') + Math.round((m.factor - 1) * 100) + '% · 至第 ' + m.until + ' 日</span>');
          });
        }
        // 在途来攻（侦察独家情报，仅新鲜回报可见）
        if (intel && !intel.live && intel.incoming && intel.incoming.length) {
          chips.push('<span class="ic-tag st-intel-inc">在途来攻 ' + intel.incoming.map(function (u) {
            return facName(u.owner) + ' ' + fmt(u.troops) + '（' + u.days + ' 日后到）';
          }).join('、') + '</span>');
        }
      }
      // Wave 3 子批②：在任三职一览（文案与人才面板同源 CFG.TALENT；敌城按情报时效决定是否展示）
      var PT = detailed ? CFG.TALENT.posts.map(function (post) {
        var g = global.Talent && global.Talent.postGeneral ? global.Talent.postGeneral(GS_STATE, dyn, post) : null;
        return '<span class="ic-tag' + (g ? ' st-post' : '') + '">' + CFG.TALENT.postLabels[post] + ' ' + (g ? g.name : '—') + '</span>';
      }).join('') : '<span class="ic-tag alt">军情陈旧 · 待侦察</span>';
      html += '<div class="ic-stats">' +
        stat('兵力', troopTxt) + stat('粮草', detailed ? fmt(dyn.food) : '?') +
        stat('金钱', detailed ? fmt(GS.factionById(owner).gold) : '?') + '</div>' +
        (chips.length ? '<div class="ic-sub">状态</div><div class="ic-tags">' + chips.join('') + '</div>' : '') +
        '<div class="ic-sub">建筑</div><div class="ic-tags">' + dyn.buildings.map(function (b) { return '<span class="ic-tag">' + (b.type || b) + '</span>'; }).join('') + '</div>' +
        '<div class="ic-sub">在任</div><div class="ic-tags">' + PT + '</div>' +
        '<div class="ic-sub">相邻</div><div class="ic-tags">' + n.neighbors.map(function (id) {
          var nc = GD.cityById(id), np = GD.passById(id);
          return '<span class="ic-tag alt">' + (nc ? nc.name : (np ? np.name : id)) + '</span>';
        }).join('') + '</div>' +
        '<div class="ic-note">辖区：' + n.farm + '（农）· ' + n.market + '（商）· ' + n.name + '（城）</div>';
    } else {
      // 连通城逐座标出现归属：玩家一眼看出「要攻关得先拿哪座城」，而不是靠地图上的路猜
      var linkTags = (n.link || []).map(function (id) {
        var c = GD.cityById(id), cd = c ? GS.cityById(id) : null;
        var ow = cd ? cd.owner : null;
        return '<span class="ic-tag alt" style="color:' + (ow ? PA.PALETTE[PA.FACTIONS[ow].main] : PA.PALETTE['d']) + '">' +
          (c ? c.name : id) + ' · ' + (ow ? PA.FACTIONS[ow].name : '中立') + '</span>';
      }).join('');
      var mine = !!(dyn && dyn.owner === GS.playerFaction().id);
      var pit = global.Scout ? global.Scout.intelOf(GS_STATE, GS.playerFaction().id, dyn.id) : null;
      var pTroops = pit && !pit.live && pit.quality !== 'exact'
        ? fmt(pit.low) + '~' + fmt(pit.high) + (pit.quality === 'stale' ? ' · 陈旧' : '')
        : (dyn ? fmt(dyn.troops) : '?');
      var pTag = pit && !pit.live
        ? '<div class="ic-tags"><span class="ic-tag st-intel q-' + pit.quality + '">' +
          (pit.quality === 'exact' ? '军情精确 · 第 ' + pit.day + ' 日'
            : (pit.quality === 'rough' ? '军情约略 · ' + pit.age + ' 日前'
              : '军情陈旧 · ' + (pit.age != null ? pit.age + ' 日前 · ' : '') + '需侦察')) + '</span></div>'
        : '';
      html += '<div class="ic-stats">' + stat('驻军', pTroops) + '</div>' + pTag +
        '<div class="ic-sub">连通（未占领不可通行）</div><div class="ic-tags">' + linkTags + '</div>' +
        '<div class="ic-sub">说明</div><div class="ic-note">' + n.note + '</div>' +
        '<div class="ic-note">' + (mine
          ? n.connects + ' 走廊已打通，可在此调驻军 / 出关出击。'
          : n.connects + ' 之间不能经此关行军（须先占领本关，或绕远路）。') + '</div>' +
        '<div class="ic-note">占领前：从相邻己方城选中 → 出兵 → 选关隘即可攻打；占领后走廊打通、通行无阻，选中关隘可直接调驻军出关（出击/调动）。</div>';
    }
    cardEl.innerHTML = html;
  }

  function stat(label, value) { return '<div class="ic-stat"><span>' + label + '</span><b>' + value + '</b></div>'; }
  function renderLog() {
    logEl.innerHTML = GS_STATE.log.map(function (l) { return '<div class="log-line">' + l + '</div>'; }).join('');
    logEl.scrollTop = logEl.scrollHeight;
  }
  function addLog(text) { GS_STATE.log.push(text); if (GS_STATE.log.length > 12) GS_STATE.log.shift(); }
  function fmt(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }

  var toastTimer = null;
  function toast(text) {
    toastEl.textContent = text; toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.remove('show'); }, 1800);
  }

  // 战况播报队列：同一个结算日可能多处同时开战，单元素 toast 会互相覆盖，只留最后一条。
  // 队列上限 CFG.FX.toastQueueCap，被挤掉的条数折叠成「另有 N 处」附在下一次播报尾部；
  // 间隔略长于 toast 自身 1800ms 驻留，保证每条都完整看见。
  var toastQueue = [], toastFold = 0, toastPlaying = false;
  var TOAST_HOLD_MS = 1900;
  function pushToast(text) {
    var cap = CFG.FX.toastQueueCap;
    while (toastQueue.length >= cap) { toastQueue.shift(); toastFold++; }
    toastQueue.push(text);
    if (!toastPlaying) drainToast();
  }
  function drainToast() {
    if (!toastQueue.length) { toastPlaying = false; return; }
    toastPlaying = true;
    var text = toastQueue.shift();
    if (toastFold) { text += '（另有 ' + toastFold + ' 处）'; toastFold = 0; }
    toast(text);
    setTimeout(drainToast, TOAST_HOLD_MS);
  }

  global.Prototype = {
    init: boot, boot: boot, applyLoadedState: applyLoadedState,
    ensureWired: wire,
    state: state, fitView: fitView, zoomBy: zoomBy, renderTopbar: renderTopbar,
    // 舞台旋转/翻转/视口收放后重算画布尺寸（resize 内部决定是否回到全图）
    relayout: function () { resize(); },
    placeCard: placeCard,
    // 供 UI 层在离开对局（返回主菜单）时按同一口径落盘，避免另写一份存档逻辑
    saveNow: function (reason) { return autoSave(reason); },
    getGS: function () { return GS_STATE; },
    isOver: function () { return !!GS_STATE && GS_STATE.status !== 'playing'; },
    // 只读快照：播报队列长度与被折叠条数（验证脚本据此断言防刷屏策略，不暴露写入口）
    toastStat: function () { return { queued: toastQueue.length, folded: toastFold, playing: toastPlaying }; },
    setSelectHook: function (fn) { selectHooks.push(fn); }
  };
})(typeof window !== 'undefined' ? window : global);
