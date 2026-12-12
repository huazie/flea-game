/**
 * 三国策略游戏 · 大地图展示原型控制器
 * 依赖：pixel-art.js / pixel-anim.js / game-data.js
 * 特性：连续大陆地图（地形+道路+领土色块）、缩放/拖动/悬停/点选、城池信息卡。
 * 模式：实时自由发展——时间自动推进，资源持续产出，AI 独立计时器自主征兵/攻城，可暂停/调速。
 * 明确不做：完整内政操作、玩家出兵指挥、武将/外交/科技（属后续可玩闭环版本）。
 */
(function (global) {
  'use strict';

  var PA = global.PixelArt, AN = global.PixelAnim, GD = global.GameData;
  if (!PA || !AN || !GD) throw new Error('pixel-art / pixel-anim / game-data must load first');

  var TILE = GD.TILE_PX;                        // 48
  var MAP_W = GD.GRID_COLS * TILE;              // 864
  var MAP_H = GD.GRID_ROWS * TILE;              // 576
  var ZOOM_MIN = 0.35, ZOOM_MAX = 6.0;         // 缩放上下限（fit/手动共用）
  var FRAME = 22;                               // 装裱木框厚度（世界像素，非缩略像素）
  var LINING = 10;                              // 木框内侧宣纸绫边宽度
  var BACKDROP_TILE = 32;                       // 地图外绫绢底纹单元（世界像素）

  var state = {
    day: 1, speed: 1, paused: false,             // 实时时钟：游戏日、倍速、是否暂停
    selected: null, hover: null,
    logs: [],
    aiCooldown: {},                              // 各 AI 势力下次决策的游戏日
    marchUnits: [],                              // 在途行军部队（演示 AI 攻城）
    cam: { x: 0, y: 0, zoom: 1 }                // 世界坐标偏移 + 缩放
  };
  var DAY_MS = 60000;                            // 1 游戏日 = 60000ms 真实时间（1× 速度，2×/4× 依次减半）

  var canvas, ctx, wrapEl, cardEl, cardWrap, logEl, toastEl;
  var selectHook = null;
  var viewW = 0, viewH = 0;
  var riverPhase, flagAnims = {}, marchAnim;
  var drag = null;
  var backdrop = null;                          // 地图外绫绢底纹 CanvasPattern（世界坐标对齐）
  var lastClick = { x: 0, y: 0 };               // 最近一次点选的屏幕坐标（信息卡定位/重定位用）

  // ---------- 初始化 ----------
  function init() {
    canvas = document.getElementById('mapCanvas');
    wrapEl = document.getElementById('mapWrap');
    cardEl = document.getElementById('infoCard');
    cardWrap = document.getElementById('floatCard');
    logEl = document.getElementById('eventLog');
    toastEl = document.getElementById('toast');
    ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    backdrop = makeBackdrop();

    riverPhase = new AN.Animator('river');
    GD.CITY_DEFS.forEach(function (c) { flagAnims[c.id] = new AN.Animator('flag', c.owner); });
    marchAnim = new AN.Animator('march', 'wu');

    resize();
    fitView();
    window.addEventListener('resize', resize);

    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('pointercancel', onPointerUp);
    canvas.addEventListener('pointerleave', function () { state.hover = null; canvas.style.cursor = 'grab'; });
    canvas.addEventListener('wheel', onWheel, { passive: false });

    document.getElementById('pauseBtn').addEventListener('click', onPauseToggle);
    Array.prototype.forEach.call(document.querySelectorAll('[data-speed]'), function (btn) {
      btn.addEventListener('click', function () { onSpeed(+btn.getAttribute('data-speed')); });
    });
    document.getElementById('zoomInBtn').addEventListener('click', function () { zoomBy(1.2); });
    document.getElementById('zoomOutBtn').addEventListener('click', function () { zoomBy(1 / 1.2); });
    document.getElementById('fitBtn').addEventListener('click', fitView);
    Array.prototype.forEach.call(document.querySelectorAll('[data-op]'), function (btn) {
      btn.addEventListener('click', function () { toast(btn.getAttribute('data-op') + '：可玩闭环版本开放'); });
    });

    // AI 独立决策计时器：初始错峰，避免同时行动
    GD.CITY_DEFS.forEach(function (c) {
      if (c.owner !== 'wei') state.aiCooldown[c.owner] = state.aiCooldown[c.owner] || (6 + Math.floor(Math.random() * 8));
    });

    addLog('第 1 日 · 玩家（魏）就位，天下进入实时发展');
    addLog('自由发展模式：时间自动流动 · 可暂停/调速 · 城池资源持续增长 · AI 自主行动');
    renderTopbar(); renderCard(); renderLog();
    lastFrame = performance.now();
    requestAnimationFrame(frame);
  }

  function resize() {
    var rect = wrapEl.getBoundingClientRect();
    viewW = Math.max(320, Math.floor(rect.width));
    viewH = Math.max(300, Math.floor(rect.height));
    canvas.width = viewW;
    canvas.height = viewH;
    canvas.style.width = viewW + 'px';
    canvas.style.height = viewH + 'px';
    clampCam();
    // 信息卡开着时按最近点击坐标重新贴合（旋转/缩放窗口后不漂出屏幕）
    if (cardWrap && cardWrap.classList.contains('open')) placeCard(lastClick.x, lastClick.y);
  }

  // cover 模式：地图至少铺满一个维度（取较大缩放比），超出部分靠拖动/滑动查看，
  // 避免把整张图缩小塞进屏幕导致手机上地图过小、四周留白。
  function fitView() {
    var z = Math.max(viewW / MAP_W, viewH / MAP_H);
    state.cam.zoom = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, z));
    // 默认居中：让视口中心对准地图中心，clampCam 保证不越界
    state.cam.x = (MAP_W - viewW / state.cam.zoom) / 2;
    state.cam.y = (MAP_H - viewH / state.cam.zoom) / 2;
    clampCam();
    renderTopbar();
  }

  function zoomBy(mult) {
    var old = state.cam.zoom;
    var z = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, old * mult));
    if (z === old) return;
    var cx = state.cam.x + viewW / (2 * old);
    var cy = state.cam.y + viewH / (2 * old);
    state.cam.zoom = z;
    state.cam.x = cx - viewW / (2 * z);
    state.cam.y = cy - viewH / (2 * z);
    clampCam();
    renderTopbar();
  }

  function clampCam() {
    var visW = viewW / state.cam.zoom, visH = viewH / state.cam.zoom;
    state.cam.x = visW >= MAP_W ? (MAP_W - visW) / 2 : Math.max(0, Math.min(MAP_W - visW, state.cam.x));
    state.cam.y = visH >= MAP_H ? (MAP_H - visH) / 2 : Math.max(0, Math.min(MAP_H - visH, state.cam.y));
  }

  function screenToTile(clientX, clientY) {
    var rect = canvas.getBoundingClientRect();
    var sx = (clientX - rect.left) * (canvas.width / rect.width) / state.cam.zoom + state.cam.x;
    var sy = (clientY - rect.top) * (canvas.height / rect.height) / state.cam.zoom + state.cam.y;
    return { x: Math.floor(sx / TILE), y: Math.floor(sy / TILE) };
  }

  function onPointerDown(e) {
    canvas.setPointerCapture(e.pointerId);
    drag = { x: e.clientX, y: e.clientY, camX: state.cam.x, camY: state.cam.y, moved: false };
    canvas.style.cursor = 'grabbing';
  }
  function onPointerMove(e) {
    if (drag) {
      var dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
      state.cam.x = drag.camX - dx / state.cam.zoom;
      state.cam.y = drag.camY - dy / state.cam.zoom;
      clampCam();
      return;
    }
    var t = screenToTile(e.clientX, e.clientY);
    var node = GD.nodeAt(t.x, t.y);
    state.hover = node ? node.id : null;
    canvas.style.cursor = node ? 'pointer' : 'grab';
  }
  function onPointerUp(e) {
    if (canvas.hasPointerCapture && canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
    if (drag && !drag.moved) {
      var t = screenToTile(e.clientX, e.clientY);
      var node = GD.nodeAt(t.x, t.y);
      if (node) {
        state.selected = node; renderCard();
        if (selectHook) selectHook(node);
        placeCard(e.clientX, e.clientY);        // 卡片贴合点击位置（上下左右自适应）
      }
    }
    drag = null;
    canvas.style.cursor = state.hover ? 'pointer' : 'grab';
  }
  function onWheel(e) {
    e.preventDefault();
    zoomBy(e.deltaY < 0 ? 1.12 : 1 / 1.12);
  }

  // ---------- 实时系统 ----------
  var dayAcc = 0;
  var lastFrame = 0;

  function frame(now) {
    var dt = Math.min(100, now - lastFrame);   // 限幅，防止切后台回来时间暴涨
    lastFrame = now;
    if (!state.paused) {
      dayAcc += dt * state.speed;
      while (dayAcc >= DAY_MS) {
        dayAcc -= DAY_MS;
        advanceDay();
      }
    }
    riverPhase.update(dt);
    Object.keys(flagAnims).forEach(function (k) { flagAnims[k].update(dt); });
    marchAnim.update(dt);
    drawMap();
    requestAnimationFrame(frame);
  }

  // 每推进一个游戏日：资源持续产出、AI 决策、行军推进
  function advanceDay() {
    state.day++;
    // 持续产出：每城按建筑给所属势力（演示用固定系数）
    GD.CITY_DEFS.forEach(function (c) {
      var g = 60, f = 50;                         // 基础产出
      c.buildings.forEach(function (b) {
        if (b === '市场') g += 90;
        if (b === '农田') f += 100;
        if (b === '粮仓') f += 30;
        if (b === '人才府') g += 20;
      });
      if (c.big) { g = Math.round(g * 1.3); f = Math.round(f * 1.3); }
      c.gold += g; c.food += f;
    });
    aiTick();
    updateMarch();
    if (state.day % 5 === 0) renderTopbar();      // 资源显示定期刷新
    renderClock();
  }

  // AI 独立计时器：到期的势力各做一次决策（发展/扩张/决战）
  function aiTick() {
    ['shu', 'wu'].forEach(function (faction) {
      var cd = state.aiCooldown[faction];
      if (state.day < (cd || 9999)) return;
      var fn = PA.FACTIONS[faction].name;
      var mine = GD.CITY_DEFS.filter(function (c) { return c.owner === faction; });
      if (!mine.length) { state.aiCooldown[faction] = state.day + 20; return; }
      var phase = mine.length <= 2 ? '决战' : (mine.length <= 4 ? '扩张' : '发展');
      if (phase === '发展') {
        var c = mine[Math.floor(Math.random() * mine.length)];
        c.troops += 800 + Math.floor(Math.random() * 1200);
        addLog('第 ' + state.day + ' 日 · ' + fn + '·' + c.name + ' 征兵练兵（发展期）');
        state.aiCooldown[faction] = state.day + 8 + Math.floor(Math.random() * 6);
      } else if (phase === '扩张') {
        var src = mine[Math.floor(Math.random() * mine.length)];
        var targets = src.neighbors.map(function (id) { return GD.cityById(id); })
          .filter(function (n) { return n && n.owner !== faction; });
        if (!targets.length) { state.aiCooldown[faction] = state.day + 10; return; }
        var tgt = targets[Math.floor(Math.random() * targets.length)];
        state.marchUnits.push({ from: src.id, to: tgt.id, owner: faction, eta: state.day + 3 });
        addLog('第 ' + state.day + ' 日 · ' + fn + ' 自 ' + src.name + ' 出兵，3 日后抵 ' + tgt.name);
        state.aiCooldown[faction] = state.day + 12 + Math.floor(Math.random() * 8);
      } else {
        addLog('第 ' + state.day + ' 日 · ' + fn + ' 集中兵力，伺机决战（' + mine.length + ' 城）');
        state.aiCooldown[faction] = state.day + 10;
      }
      renderLog();
    });
  }

  // 行军部队抵达时结算：简化战力对比，胜则城池易主（涂色/旗帜随之变化）
  function updateMarch() {
    var remain = [];
    state.marchUnits.forEach(function (u) {
      if (state.day < u.eta) { remain.push(u); return; }
      var src = GD.cityById(u.from), tgt = GD.cityById(u.to);
      if (!src || !tgt) return;
      var atk = src.troops * 0.45, def = tgt.troops * 0.5 + (tgt.buildings.indexOf('城墙') >= 0 ? 8000 : 0);
      var fn = PA.FACTIONS[u.owner].name;
      if (atk > def) {
        var oldF = PA.FACTIONS[tgt.owner] ? PA.FACTIONS[tgt.owner].name : '中立';
        tgt.owner = u.owner;                      // 数据层改归属 → 涂色与旗帜即时反映
        src.troops = Math.round(src.troops * 0.6);
        tgt.troops = Math.round(atk * 0.4);
        addLog('第 ' + state.day + ' 日 · ' + fn + ' 攻下 ' + tgt.name + '（原属 ' + oldF + '），版图变更！');
      } else {
        tgt.troops = Math.round(tgt.troops * 0.75);
        addLog('第 ' + state.day + ' 日 · ' + fn + ' 进攻 ' + tgt.name + ' 受挫，守军损耗');
      }
      renderLog();
    });
    state.marchUnits = remain;
  }

  function onPauseToggle() {
    state.paused = !state.paused;
    renderClock();
    addLog('第 ' + state.day + ' 日 · ' + (state.paused ? '时间已暂停（指令仍可下达）' : '时间继续流动'));
    renderLog();
  }
  function onSpeed(v) {
    state.speed = v;
    if (state.paused) state.paused = false;       // 选速度即恢复流动
    renderClock();
    toast('速度 ' + v + '×' + (v >= 4 ? '（快进中）' : ''));
  }

  // ---------- 装裱：地图外绫绢底纹 + 木框 ----------
  /**
   * 生成一个 32×32 的绫绢纹理单元，仅用 16 色板里的 1/2/3/d/e。
   * 深岩底 + 岩色斜纹 + 零星金线结，供 CanvasPattern 在世界坐标平铺；
   * 地图外区域不再是纯色，拖动时能看出纹理随地图移动。
   */
  function makeBackdrop() {
    var c = document.createElement('canvas');
    c.width = c.height = BACKDROP_TILE;
    var g = c.getContext('2d'), P = PA.PALETTE;
    g.fillStyle = P['1']; g.fillRect(0, 0, BACKDROP_TILE, BACKDROP_TILE);
    // 斜向织纹：每 8px 一个 2px 暗点，形成低对比的绫格
    g.fillStyle = P['2'];
    for (var y = 0; y < BACKDROP_TILE; y += 8) {
      for (var x = 0; x < BACKDROP_TILE; x += 8) {
        g.fillRect(x, y, 2, 2);
        g.fillRect(x + 4, y + 4, 2, 2);
      }
    }
    // 金线结点：稀疏点缀，避免纹理过花压过地图
    g.fillStyle = P['d'];
    g.fillRect(15, 7, 2, 2); g.fillRect(7, 23, 2, 2);
    g.fillStyle = P['e'];
    g.fillRect(15, 7, 1, 1); g.fillRect(7, 23, 1, 1);
    return ctx.createPattern(c, 'repeat');
  }

  /**
   * 画在地图矩形之外的装裱木框：硬投影（右下偏移的墨块）+ 墨色外描边 +
   * 木框主体 + 上下木纹高光 + 内侧宣纸绫边 + 四角金色直角饰。
   * 全部在世界坐标绘制，随缩放/拖动一起移动，保持像素网格对齐。
   */
  function drawMapFrame() {
    var P = PA.PALETTE;
    var x0 = -FRAME, y0 = -FRAME;
    var fw = MAP_W + FRAME * 2, fh = MAP_H + FRAME * 2;

    // 1. 硬投影：右下偏移的墨块（阶梯状，不用半透明模糊）
    ctx.fillStyle = P['0'];
    ctx.fillRect(x0 + 8, y0 + 8, fw, fh);
    // 2. 墨色外描边
    ctx.fillStyle = P['0'];
    ctx.fillRect(x0 - 3, y0 - 3, fw + 6, fh + 6);
    // 3. 木框主体
    ctx.fillStyle = P['d'];
    ctx.fillRect(x0, y0, fw, fh);
    // 4. 木纹高光（上/左）与暗边（下/右）
    ctx.fillStyle = P['e'];
    ctx.fillRect(x0 + 2, y0 + 2, fw - 4, 2);
    ctx.fillRect(x0 + 2, y0 + 2, 2, fh - 4);
    ctx.fillStyle = P['0'];
    ctx.fillRect(x0 + 2, y0 + fh - 4, fw - 4, 2);
    ctx.fillRect(x0 + fw - 4, y0 + 2, 2, fh - 4);
    // 5. 内侧宣纸绫边：沿地图四边铺一圈，四角直角拼接
    ctx.fillStyle = P['5'];
    ctx.fillRect(-LINING, -LINING, MAP_W + LINING * 2, LINING);
    ctx.fillRect(-LINING, MAP_H, MAP_W + LINING * 2, LINING);
    ctx.fillRect(-LINING, 0, LINING, MAP_H);
    ctx.fillRect(MAP_W, 0, LINING, MAP_H);
    // 绫边 2px 墨线（内外各一道）
    ctx.fillStyle = P['0'];
    ctx.fillRect(-LINING, -LINING, MAP_W + LINING * 2, 2);
    ctx.fillRect(-LINING, MAP_H + LINING - 2, MAP_W + LINING * 2, 2);
    ctx.fillRect(-LINING, 0, 2, MAP_H);
    ctx.fillRect(MAP_W + LINING - 2, 0, 2, MAP_H);
    // 6. 木框上的等距木节（每 96px 一处）
    ctx.fillStyle = P['0'];
    for (var i = 48; i < fw - 48; i += 96) {
      ctx.fillRect(x0 + i, y0 + 7, 4, 8);
      ctx.fillRect(x0 + i, y0 + fh - 15, 4, 8);
    }
    for (var j = 48; j < fh - 48; j += 96) {
      ctx.fillRect(x0 + 7, y0 + j, 8, 4);
      ctx.fillRect(x0 + fw - 15, y0 + j, 8, 4);
    }
    // 7. 四角金色直角饰
    var corners = [[x0, y0, 1, 1], [x0 + fw, y0, -1, 1],
                   [x0, y0 + fh, 1, -1], [x0 + fw, y0 + fh, -1, -1]];
    corners.forEach(function (c) {
      var ax = c[0], ay = c[1], sx = c[2], sy = c[3];
      ctx.fillStyle = P['0'];
      ctx.fillRect(ax - (sx < 0 ? 18 : 2), ay - 2, 20, 20);
      ctx.fillStyle = P['e'];
      ctx.fillRect(sx > 0 ? ax : ax - 16, ay - 2, 16, 3);
      ctx.fillRect(ax - 2, sy > 0 ? ay : ay - 16, 3, 16);
      ctx.fillStyle = P['7'];
      ctx.fillRect(sx > 0 ? ax + 4 : ax - 9, sy > 0 ? ay + 4 : ay - 9, 5, 5);
    });
  }

  function drawMap() {
    var cam = state.cam, z = cam.zoom;
    // 地图外：绫绢底纹，锚定世界坐标（拖动时纹理随地图一起移动）
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (backdrop) {
      ctx.save();
      ctx.translate(-cam.x * z % BACKDROP_TILE, -cam.y * z % BACKDROP_TILE);
      ctx.fillStyle = backdrop;
      ctx.fillRect(-BACKDROP_TILE, -BACKDROP_TILE, canvas.width + BACKDROP_TILE * 2, canvas.height + BACKDROP_TILE * 2);
      ctx.restore();
    } else {
      ctx.fillStyle = PA.PALETTE['1'];
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    ctx.setTransform(z, 0, 0, z, -cam.x * z, -cam.y * z);

    // 0. 装裱木框（先画，地形随后覆盖地图矩形内部）
    drawMapFrame();

    // 1. 地形层
    for (var gy = 0; gy < GD.GRID_ROWS; gy++) {
      for (var gx = 0; gx < GD.GRID_COLS; gx++) {
        var t = GD.terrainAt(gx, gy);
        if (t.sprite === 'bridge_wood') {
          riverPhase.draw(ctx, gx * TILE, gy * TILE, 3);  // 桥下河水流过
          drawBridge(gx, gy, t.dirs);                      // 桥面 + 路
        }
        else if (t.anim === 'river') riverPhase.draw(ctx, gx * TILE, gy * TILE, 3);
        else if (t.sprite === 'road') drawRoadTile(gx, gy, t.dirs);
        else PA.draw(ctx, t.sprite, gx * TILE, gy * TILE, 3);
      }
    }

    // 2. 领土色块
    drawTerritory();

    // 3. 节点
    GD.CITY_DEFS.forEach(drawCityNode);
    GD.PASS_DEFS.forEach(drawPassNode);

    // 5. 行军演示
    marchAnim.draw(ctx, 11 * TILE + 8, 8 * TILE + 20, 2);

    // 6. 高亮
    if (state.selected) drawHighlight(state.selected, PA.PALETTE['f'], 3);
    if (state.hover && (!state.selected || state.hover !== state.selected.id)) {
      var hn = GD.cityById(state.hover) || GD.passById(state.hover);
      if (hn) drawHighlight(hn, PA.PALETTE['e'], 2);
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  /**
   * 按连接方向画道路：从瓦片中心向每个相邻方向铺沙色像素线。
   * dirs 元素为 "dx,dy"（dx/dy ∈ {-1,0,1}）；横 "1,0"、竖 "0,1"、斜 "1,1" 等。
   * 每格都画到中心，节点格被城池 sprite 覆盖，视觉上路接到城池脚下。
   */
  function drawRoadTile(gx, gy, dirs) {
    if (!dirs || !dirs.length) return;
    var cx = gx * TILE + TILE / 2, cy = gy * TILE + TILE / 2;
    var half = 4; // 路宽 8px（像素块）
    ctx.fillStyle = PA.PALETTE['d']; // 路缘（木棕）
    for (var i = 0; i < dirs.length; i++) {
      var p = dirs[i].split(',');
      var dx = +p[0], dy = +p[1];
      // 从中心到瓦片边缘中点（斜向则到 45° 边缘）
      var ex = cx + dx * TILE / 2, ey = cy + dy * TILE / 2;
      drawPxLine(Math.round(cx), Math.round(cy), Math.round(ex), Math.round(ey), half + 2);
    }
    ctx.fillStyle = PA.PALETTE['5']; // 路面（沙）
    for (var j = 0; j < dirs.length; j++) {
      var q = dirs[j].split(',');
      var dx2 = +q[0], dy2 = +q[1];
      var ex2 = cx + dx2 * TILE / 2, ey2 = cy + dy2 * TILE / 2;
      drawPxLine(Math.round(cx), Math.round(cy), Math.round(ex2), Math.round(ey2), half);
    }
  }

  /**
   * 桥位：河动画已在下层画好，这里画木质桥面 + 路，两端接住相邻道路。
   * dirs 是路穿过该格的方向（1~2 个），桥沿这些方向铺木板，河从桥下可见。
   */
  function drawBridge(gx, gy, dirs) {
    if (!dirs || !dirs.length) return;
    var cx = Math.round(gx * TILE + TILE / 2), cy = Math.round(gy * TILE + TILE / 2);
    var i, p, dx, dy, ex, ey;
    // 1. 桥基阴影（墨色，比路面宽）— 勾勒桥体轮廓
    ctx.fillStyle = PA.PALETTE['0'];
    for (i = 0; i < dirs.length; i++) {
      p = dirs[i].split(','); dx = +p[0]; dy = +p[1];
      drawPxLine(cx, cy, cx + dx * TILE / 2, cy + dy * TILE / 2, 13);
    }
    // 2. 木桥面（木棕）
    ctx.fillStyle = PA.PALETTE['d'];
    for (i = 0; i < dirs.length; i++) {
      p = dirs[i].split(','); dx = +p[0]; dy = +p[1];
      drawPxLine(cx, cy, cx + dx * TILE / 2, cy + dy * TILE / 2, 9);
    }
    // 3. 路心（沙色）— 与相邻道路同色，视觉上连通
    ctx.fillStyle = PA.PALETTE['5'];
    for (i = 0; i < dirs.length; i++) {
      p = dirs[i].split(','); dx = +p[0]; dy = +p[1];
      drawPxLine(cx, cy, cx + dx * TILE / 2, cy + dy * TILE / 2, 4);
    }
    // 4. 桥头木桩（两端墨色立柱）
    ctx.fillStyle = PA.PALETTE['0'];
    for (i = 0; i < dirs.length; i++) {
      p = dirs[i].split(','); dx = +p[0]; dy = +p[1];
      ex = Math.round(cx + dx * TILE / 2); ey = Math.round(cy + dy * TILE / 2);
      ctx.fillRect(ex - 3, ey - 3, 6, 6);
    }
  }

  /** Bresenham 风格的像素线，每步画一个 width×width 方块 */
  function drawPxLine(x0, y0, x1, y1, width) {
    var dx = Math.abs(x1 - x0), dy = Math.abs(y1 - y0);
    var sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
    var err = dx - dy, guard = 0;
    var o = Math.floor(width / 2);
    while (guard++ < 200) {
      ctx.fillRect(x0 - o, y0 - o, width, width);
      if (x0 === x1 && y0 === y1) break;
      var e2 = 2 * err;
      if (e2 > -dy) { err -= dy; x0 += sx; }
      if (e2 < dx) { err += dx; y0 += sy; }
    }
  }

  /**
   * 领土染色：底色 + 6px 方格抖动（2×2 逻辑像素在 3× 下的整数尺寸），
   * 避免半透明平滑色块带来的“现代 UI”感，保持像素网格一致。
   */
  function drawTerritory() {
    var radius = 2.2, step = 6;
    for (var gy = 0; gy < GD.GRID_ROWS; gy++) {
      for (var gx = 0; gx < GD.GRID_COLS; gx++) {
        var best = null, bestD = 1e9;
        GD.CITY_DEFS.forEach(function (c) {
          var d = Math.sqrt((gx - c.gx) * (gx - c.gx) + (gy - c.gy) * (gy - c.gy));
          if (d < bestD) { bestD = d; best = c; }
        });
        if (best && bestD <= radius) {
          var a = 0.13 + (radius - bestD) * 0.09;
          var ox = gx * TILE, oy = gy * TILE;
          ctx.fillStyle = PA.PALETTE[PA.FACTIONS[best.owner].main];
          ctx.globalAlpha = a * 0.55;
          ctx.fillRect(ox, oy, TILE, TILE);
          ctx.globalAlpha = a;
          for (var sy = 0; sy < TILE; sy += step) {
            for (var sx = 0; sx < TILE; sx += step) {
              if (((sx / step + sy / step) & 1) === 0) ctx.fillRect(ox + sx, oy + sy, step, step);
            }
          }
          ctx.globalAlpha = 1;
        }
      }
    }
    GD.PASS_DEFS.forEach(function (p) {
      var ox = (p.gx - 1) * TILE, oy = (p.gy - 1) * TILE, size = TILE * 3;
      ctx.fillStyle = PA.PALETTE['d'];
      ctx.globalAlpha = 0.12;
      ctx.fillRect(ox, oy, size, size);
      ctx.globalAlpha = 0.22;
      for (var sy = 0; sy < size; sy += step) {
        for (var sx = 0; sx < size; sx += step) {
          if (((sx / step + sy / step) & 1) === 0) ctx.fillRect(ox + sx, oy + sy, step, step);
        }
      }
      ctx.globalAlpha = 1;
    });
  }

  function drawCityNode(c) {
    var px = c.gx * TILE, py = c.gy * TILE;
    // 投影用硬边像素块，不用半透明模糊
    ctx.fillStyle = PA.PALETTE['0'];
    ctx.fillRect(px + 5, py + 40, TILE - 10, 3);
    PA.draw(ctx, c.big ? 'city_large' : 'city_small', px, py, 3, c.owner);
    flagAnims[c.id].draw(ctx, px + 30, py - 2, 1);
    // 名牌：墨底 + 顶部金线 + 势力色条
    ctx.fillStyle = PA.PALETTE['0'];
    ctx.fillRect(px + 6, py + 36, TILE - 12, 15);
    ctx.fillStyle = PA.PALETTE['d'];
    ctx.fillRect(px + 6, py + 36, TILE - 12, 2);
    ctx.fillStyle = PA.PALETTE[PA.FACTIONS[c.owner].main];
    ctx.fillRect(px + 8, py + 49, TILE - 16, 2);
    ctx.font = 'bold 11px "Courier New", monospace';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.lineWidth = 3; ctx.strokeStyle = PA.PALETTE['0'];
    ctx.strokeText(c.name, px + TILE / 2, py + 43);
    ctx.fillStyle = PA.PALETTE['f'];
    ctx.fillText(c.name, px + TILE / 2, py + 43);
  }

  function drawPassNode(p) {
    var px = p.gx * TILE, py = p.gy * TILE;
    PA.draw(ctx, 'pass', px, py, 3, 'other');
    ctx.fillStyle = PA.PALETTE['0'];
    ctx.fillRect(px + 2, py + 34, TILE - 4, 15);
    ctx.fillStyle = PA.PALETTE['d'];
    ctx.fillRect(px + 2, py + 34, TILE - 4, 2);
    ctx.fillStyle = PA.PALETTE['e'];
    ctx.font = 'bold 10px "Courier New", monospace';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.lineWidth = 3; ctx.strokeStyle = PA.PALETTE['0'];
    ctx.strokeText(p.name, px + TILE / 2, py + 41);
    ctx.fillStyle = PA.PALETTE['e'];
    ctx.fillText(p.name, px + TILE / 2, py + 41);
  }

  /** 像素角标：四角 L 形括号，替代抗锯齿的 strokeRect。底边下延包住名牌，让底部两角落在整个区块（城池+名牌）的左下/右下角。 */
  function drawHighlight(node, color, lw) {
    var x = node.gx * TILE, y = node.gy * TILE;
    var th = lw, len = 12, gap = 3;
    var LABEL_EXT = 8;                            // 名牌超出瓦片底缘的下延量
    var bot = y + TILE + LABEL_EXT;               // 括号盒底边（含名牌）
    // 外层墨色，内层势力高亮
    [[PA.PALETTE['0'], th + 2, gap + 1], [color, th, gap]].forEach(function (layer) {
      var c = layer[0], t = layer[1], d = layer[2];
      var pts = [
        [x - d, y - d], [x + TILE + d - len, y - d],
        [x - d, bot + d - len], [x + TILE + d - len, bot + d - len]
      ];
      ctx.fillStyle = c;
      // 竖臂贴各自角的外缘且不越界：左角贴左缘、右角(1/3)贴右缘；
      // 上角(0/1)竖臂向下画、下角(2/3)竖臂向上画，与横臂拼成完整 L 形
      pts.forEach(function (p, i) {
        var vx = (i === 1 || i === 3) ? p[0] + len - t : p[0];
        var vy = (i === 2 || i === 3) ? p[1] + t - len : p[1];
        ctx.fillRect(p[0], p[1], len, t);
        ctx.fillRect(vx, vy, t, len);
      });
    });
  }

  // ---------- 交互响应 ----------
  /**
   * 信息卡贴合点击位置：默认在点击点右侧展开，右侧放不下翻到左侧；
   * 垂直方向跟随点击点居中，越界回弹进视口。窗口尺寸变化时按 lastClick 重定位。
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
    if (d) d.textContent = state.day;
    var p = document.getElementById('pauseBtn');
    if (p) { p.textContent = state.paused ? '▶' : '⏸'; p.classList.toggle('is-paused', state.paused); }
    Array.prototype.forEach.call(document.querySelectorAll('[data-speed]'), function (b) {
      b.classList.toggle('active', +b.getAttribute('data-speed') === state.speed);
    });
    var badge = document.getElementById('speedBadge');
    if (badge) badge.textContent = state.paused ? '暂停' : state.speed + '×';
  }

  // 实时资源：按当前归属动态求和（AI 攻城易主后自动重算）
  function renderTopbar() {
    document.getElementById('zoomLevel').textContent = Math.round(state.cam.zoom * 100) + '%';
    var gold = 0, food = 0, troops = 0, cities = 0;
    GD.CITY_DEFS.forEach(function (c) {
      if (c.owner === 'wei') { gold += c.gold; food += c.food; troops += c.troops; cities++; }
    });
    document.getElementById('resGold').textContent = fmt(gold);
    document.getElementById('resFood').textContent = fmt(food);
    document.getElementById('resTroops').textContent = fmt(troops);
    var cd = document.getElementById('cityCount');
    if (cd) cd.textContent = cities;
  }

  function renderCard() {
    var n = state.selected;
    if (!n) {
      cardEl.innerHTML = '<div class="ic-empty">点击地图上的城池 / 关隘<br>查看详细信息<br><br><span class="ic-hint">拖动 / 滑动平移 · 滚轮缩放</span></div>';
      return;
    }
    var isPass = !!n.connects;
    var ownerName = isPass ? '中立' : PA.FACTIONS[n.owner].name;
    var ownerColor = isPass ? PA.PALETTE['d'] : PA.PALETTE[PA.FACTIONS[n.owner].main];
    var html = '<div class="ic-head"><span class="ic-name">' + n.name + '</span>' +
      '<span class="ic-owner" style="color:' + ownerColor + '">' + ownerName + '</span></div>' +
      '<div class="ic-type">' + (isPass ? '关隘' : '城池 · ' + n.province) + '</div>';

    if (!isPass) {
      html += '<div class="ic-stats">' +
        stat('兵力', fmt(n.troops)) + stat('粮草', fmt(n.food)) + stat('金钱', fmt(n.gold)) + '</div>' +
        '<div class="ic-sub">建筑</div><div class="ic-tags">' + n.buildings.map(function (b) { return '<span class="ic-tag">' + b + '</span>'; }).join('') + '</div>' +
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
    logEl.innerHTML = state.logs.map(function (l) { return '<div class="log-line">' + l + '</div>'; }).join('');
    logEl.scrollTop = logEl.scrollHeight;
  }
  function addLog(text) { state.logs.push(text); if (state.logs.length > 12) state.logs.shift(); }
  function fmt(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }

  var toastTimer = null;
  function toast(text) {
    toastEl.textContent = text; toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.remove('show'); }, 1800);
  }

  global.Prototype = {
    init: init, state: state, fitView: fitView, zoomBy: zoomBy, renderTopbar: renderTopbar,
    setSelectHook: function (fn) { selectHook = fn; }
  };
})(typeof window !== 'undefined' ? window : global);
