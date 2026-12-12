/**
 * 三国策略游戏 · 大地图控制器（Wave 0 兼容层）
 * 依赖：pixel-art.js / pixel-anim.js / game-data.js / game-state.js / clock.js / view-map.js
 * 职责：只保留交互（拖动/缩放/点选）、DOM（HUD/卡片/日志/toast）、以及把系统挂载到 Clock。
 * 动态状态一律经 GameState；时钟经 Clock；绘制经 ViewMap。对外 state 兼容导出，避免破坏装配脚本。
 * 明确不做：完整内政操作、玩家出兵指挥、武将/外交/科技（属后续 Wave）。
 */
(function (global) {
  'use strict';

  var PA = global.PixelArt, GD = global.GameData;
  var GS = global.GameState, Clock = global.Clock, ViewMap = global.ViewMap;
  if (!PA || !GD || !GS || !Clock || !ViewMap) {
    throw new Error('pixel-art / game-data / game-state / clock / view-map must load first');
  }

  var TILE = ViewMap.TILE;                      // 48
  var ZOOM_MIN = 0.35, ZOOM_MAX = 6.0;          // 缩放上下限（fit/手动共用）

  var GS_STATE = null;                          // GameState 单例（createInitialState 返回）

  // 视图交互状态（非游戏状态：选中/悬停/摄像机/拖拽都属于视图层，不入 GS）
  var view = {
    selected: null, hover: null,
    cam: { x: 0, y: 0, zoom: 1 }
  };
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
  var canvas, ctx, wrapEl, cardEl, cardWrap, logEl, toastEl;
  var selectHooks = [];                         // 多订阅：initFloat(开卡片) + ViewUI(刷操作面板) 共存
  var viewW = 0, viewH = 0;
  var drag = null;
  var lastClick = { x: 0, y: 0 };               // 最近一次点选的屏幕坐标（信息卡定位/重定位用）

  // ---------- 初始化 ----------
  function init() {
    GS_STATE = GS.createInitialState();
    canvas = document.getElementById('mapCanvas');
    wrapEl = document.getElementById('mapWrap');
    cardEl = document.getElementById('infoCard');
    cardWrap = document.getElementById('floatCard');
    // 城池数据变化时同步刷新信息卡（操作生效后卡片数值实时更新）
    GS.on('city:changed', renderCard);
    // HUD 资源/势力即时刷新：AI 攻城易主、内政操作（税收/征兵等）都走这两个事件
    GS.on('city:changed', renderTopbar);
    GS.on('faction:changed', renderTopbar);
    logEl = document.getElementById('eventLog');
    toastEl = document.getElementById('toast');
    ctx = canvas.getContext('2d');
    ViewMap.prepare(ctx);

    resize();
    fitView();
    window.addEventListener('resize', resize);

    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('pointercancel', onPointerUp);
    canvas.addEventListener('pointerleave', function () { view.hover = null; canvas.style.cursor = 'grab'; });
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

    // AI 独立决策计时器：初始错峰，避免同时行动
    GS_STATE.factions.forEach(function (f) {
      if (!f.isPlayer) aiCooldown[f.id] = 6 + Math.floor(Math.random() * 8);
    });

    // Wave 0 严格对齐原版：城池 sprite/名牌/领土取 GS 动态归属即时换色；
    // 旗帜动画沿用初始化 faction（原版攻城后旗帜不换色，换色留到 Wave 2）。

    addLog('第 1 日 · 玩家（魏）就位，天下进入实时发展');
    addLog('自由发展模式：时间自动流动 · 可暂停/调速 · 城池资源持续增长 · AI 自主行动');
    renderTopbar(); renderCard(); renderLog();

    // 挂载系统钩子到 Clock：Wave 0 只保留产出累加 + AI（保持改造前行为）
    Clock.start({
      settleEconomy: settleEconomy,
      settleDecree: global.Command ? global.Command.settleDecree : null,  // Wave 1 政令点恢复
      aiTick: aiTick,
      updateMarch: updateMarch,
      onFrame: onFrame
    });
  }

  // ---------- 每帧：动画 + 绘制（时钟推进由 Clock 负责） ----------
  function onFrame(dt) {
    ViewMap.updateAnim(dt);
    ViewMap.draw(GS_STATE, view.cam, view.selected, view.hover, viewW, viewH);
  }

  // ---------- 日结算系统（挂到 Clock.settleDay，纯逻辑 + 事件） ----------
  // 持续产出：每城按建筑给所属势力（演示用固定系数），从 GS 取动态归属/建筑
  function settleEconomy() {
    var day = GS_STATE.clock.day;
    GD.CITY_DEFS.forEach(function (def) {
      var city = GS.cityById(def.id);
      var g = 60, f = 50;                         // 基础产出
      city.buildings.forEach(function (b) {
        var t = b.type || b;                      // 兼容旧字符串/新 {type,level}
        if (t === '市场') g += 90;
        if (t === '农田') f += 100;
        if (t === '粮仓') f += 30;
        if (t === '人才府') g += 20;
      });
      if (def.big) { g = Math.round(g * 1.3); f = Math.round(f * 1.3); }
      // Wave 1：税额系数 + 开发度加成（未设置则保持 1.0 基线，兼容 Wave 0 数值）
      if (window.Economy) {
        g = Math.round(g * window.Economy.taxFactor(city));
        g = Math.round(g * (1 + (city.commerce || 0) / 400));
        f = Math.round(f * (1 + (city.agriculture || 0) / 400));
      }
      city.food += f;
      var fac = GS.factionById(city.owner);
      if (fac) fac.gold += g;
    });
    GS.emit('faction:changed', null);
    renderTopbar();                              // 资源显示每日刷新（内政/AI 易主另有事件订阅即时刷新）
    renderClock();
  }

  // AI 独立计时器：到期的势力各做一次决策（发展/扩张/决战）
  function aiTick() {
    ['shu', 'wu'].forEach(function (factionId) {
      var cd = aiCooldown[factionId];
      var day = GS_STATE.clock.day;
      if (day < (cd || 9999)) return;
      var fn = PA.FACTIONS[factionId].name;
      var mine = GD.CITY_DEFS.filter(function (def) {
        return GS.cityById(def.id).owner === factionId;
      });
      if (!mine.length) { aiCooldown[factionId] = day + 20; return; }
      var phase = mine.length <= 2 ? '决战' : (mine.length <= 4 ? '扩张' : '发展');
      if (phase === '发展') {
        var def = mine[Math.floor(Math.random() * mine.length)];
        var city = GS.cityById(def.id);
        city.troops += 800 + Math.floor(Math.random() * 1200);
        addLog('第 ' + day + ' 日 · ' + fn + '·' + def.name + ' 征兵练兵（发展期）');
        aiCooldown[factionId] = day + 8 + Math.floor(Math.random() * 6);
      } else if (phase === '扩张') {
        var srcDef = mine[Math.floor(Math.random() * mine.length)];
        var targets = srcDef.neighbors.map(function (id) { return GD.cityById(id); })
          .filter(function (n) { return n && GS.cityById(n.id).owner !== factionId; });
        if (!targets.length) { aiCooldown[factionId] = day + 10; return; }
        var tgt = targets[Math.floor(Math.random() * targets.length)];
        var army = {
          id: 'a' + day + '_' + factionId + '_' + tgt.id,
          owner: factionId, fromId: srcDef.id, toId: tgt.id,
          troops: GS.cityById(srcDef.id).troops,
          generalId: null, progress: 0, path: [srcDef.id, tgt.id],
          from: srcDef.id, to: tgt.id, eta: day + 3         // 兼容旧字段名
        };
        GS_STATE.armies.push(army);
        GS.emit('army:spawn', army);
        addLog('第 ' + day + ' 日 · ' + fn + ' 自 ' + srcDef.name + ' 出兵，3 日后抵 ' + tgt.name);
        aiCooldown[factionId] = day + 12 + Math.floor(Math.random() * 8);
      } else {
        addLog('第 ' + day + ' 日 · ' + fn + ' 集中兵力，伺机决战（' + mine.length + ' 城）');
        aiCooldown[factionId] = day + 10;
      }
      renderLog();
    });
  }

  // 行军部队抵达时结算：简化战力对比，胜则城池易主（涂色/旗帜随之变化）
  function updateMarch() {
    var day = GS_STATE.clock.day;
    var remain = [];
    GS_STATE.armies.forEach(function (u) {
      if (day < u.eta) { remain.push(u); return; }
      var src = GS.cityById(u.from), tgt = GS.cityById(u.to);
      if (!src || !tgt) return;
      var hasWall = tgt.buildings.some(function (b) { return (b.type || b) === '城墙'; });
      var atk = src.troops * 0.45, def = tgt.troops * 0.5 + (hasWall ? 8000 : 0);
      var fn = PA.FACTIONS[u.owner].name;
      if (atk > def) {
        var oldF = PA.FACTIONS[tgt.owner] ? PA.FACTIONS[tgt.owner].name : '中立';
        tgt.owner = u.owner;                      // GS 动态归属改 → 涂色与旗帜即时反映
        src.troops = Math.round(src.troops * 0.6);
        tgt.troops = Math.round(atk * 0.4);
        GS.emit('city:changed', { id: tgt.id, from: oldF, to: u.owner });
        addLog('第 ' + day + ' 日 · ' + fn + ' 攻下 ' + tgt.name + '（原属 ' + oldF + '），版图变更！');
      } else {
        tgt.troops = Math.round(tgt.troops * 0.75);
        addLog('第 ' + day + ' 日 · ' + fn + ' 进攻 ' + tgt.name + ' 受挫，守军损耗');
      }
      renderLog();
    });
    GS_STATE.armies = remain;
  }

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
    clampCam();
    // 信息卡开着时按最近点击坐标重新贴合（旋转/缩放窗口后不漂出屏幕）
    if (cardWrap && cardWrap.classList.contains('open')) placeCard(lastClick.x, lastClick.y);
  }

  function fitView() {
    var z = Math.max(viewW / ViewMap.MAP_W, viewH / ViewMap.MAP_H);
    view.cam.zoom = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, z));
    view.cam.x = (ViewMap.MAP_W - viewW / view.cam.zoom) / 2;
    view.cam.y = (ViewMap.MAP_H - viewH / view.cam.zoom) / 2;
    clampCam();
    renderTopbar();
  }

  function zoomBy(mult) {
    var old = view.cam.zoom;
    var z = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, old * mult));
    if (z === old) return;
    var cx = view.cam.x + viewW / (2 * old);
    var cy = view.cam.y + viewH / (2 * old);
    view.cam.zoom = z;
    view.cam.x = cx - viewW / (2 * z);
    view.cam.y = cy - viewH / (2 * z);
    clampCam();
    renderTopbar();
  }

  function clampCam() {
    var visW = viewW / view.cam.zoom, visH = viewH / view.cam.zoom;
    view.cam.x = visW >= ViewMap.MAP_W ? (ViewMap.MAP_W - visW) / 2 : Math.max(0, Math.min(ViewMap.MAP_W - visW, view.cam.x));
    view.cam.y = visH >= ViewMap.MAP_H ? (ViewMap.MAP_H - visH) / 2 : Math.max(0, Math.min(ViewMap.MAP_H - visH, view.cam.y));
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
    canvas.setPointerCapture(e.pointerId);
    var p = clientToCanvas(e.clientX, e.clientY);   // 记录逻辑坐标起点，旋转后位移才正确
    drag = { x: p.x, y: p.y, camX: view.cam.x, camY: view.cam.y, moved: false };
    canvas.style.cursor = 'grabbing';
  }
  function onPointerMove(e) {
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
    if (drag && !drag.moved) {
      var p = clientToCanvas(e.clientX, e.clientY);
      var t = screenToTile(e.clientX, e.clientY);
      var node = GD.nodeAt(t.x, t.y);
      if (node) {
        view.selected = node; renderCard();
        selectHooks.forEach(function (fn) { fn(node); });
        placeCard(p.x, p.y);                    // 卡片贴合点击位置（卡片在舞台系内，用逻辑坐标）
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
    var dyn = isPass ? null : GS.cityById(n.id);
    var owner = dyn ? dyn.owner : 'other';
    var ownerName = isPass ? '中立' : PA.FACTIONS[owner].name;
    var ownerColor = isPass ? PA.PALETTE['d'] : PA.PALETTE[PA.FACTIONS[owner].main];
    // 城池名行放在滚动容器直接子级 #cardHead（position: sticky 吸顶，滚动不随动）
    if (headEl) {
      headEl.innerHTML = '<span class="ic-name">' + n.name + '</span>' +
        '<span class="ic-owner" style="color:' + ownerColor + '">' + ownerName + '</span>';
      headEl.style.display = '';
    }
    var html = '<div class="ic-type">' + (isPass ? '关隘' : '城池 · ' + n.province) + '</div>';

    if (!isPass) {
      // 城池动态数值从 GS 取，静态辖区/相邻从 GameData 取
      html += '<div class="ic-stats">' +
        stat('兵力', fmt(dyn.troops)) + stat('粮草', fmt(dyn.food)) + stat('金钱', fmt(GS.factionById(owner).gold)) + '</div>' +
        '<div class="ic-sub">建筑</div><div class="ic-tags">' + dyn.buildings.map(function (b) { return '<span class="ic-tag">' + (b.type || b) + '</span>'; }).join('') + '</div>' +
        '<div class="ic-sub">相邻</div><div class="ic-tags">' + n.neighbors.map(function (id) {
          var nc = GD.cityById(id), np = GD.passById(id);
          return '<span class="ic-tag alt">' + (nc ? nc.name : (np ? np.name : id)) + '</span>';
        }).join('') + '</div>' +
        '<div class="ic-note">辖区：' + n.farm + '（农）· ' + n.market + '（商）· ' + n.name + '（城）</div>';
    } else {
      html += '<div class="ic-sub">连接</div><div class="ic-note">' + n.connects + '</div>' +
        '<div class="ic-sub">说明</div><div class="ic-note">' + n.note + '</div>';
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

  global.Prototype = {
    init: init, state: state, fitView: fitView, zoomBy: zoomBy, renderTopbar: renderTopbar,
    // 舞台旋转/翻转后重算画布尺寸并重新铺满（由 initOrientation 调用）
    relayout: function () { resize(); fitView(); },
    placeCard: placeCard,
    getGS: function () { return GS_STATE; },
    setSelectHook: function (fn) { selectHooks.push(fn); }
  };
})(typeof window !== 'undefined' ? window : global);
