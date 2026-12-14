/**
 * 三国策略游戏 · 地图视图层（Wave 0 抽离）
 * 依赖：game-config.js（时钟 dayMs）/ pixel-art.js / pixel-anim.js / game-data.js / game-state.js
 * 职责：地形/道路/桥/领土/城关/选中角标/装裱木框的纯绘制。
 * 原则：从 GameData 取静态地形/坐标，从 GameState 取动态归属（owner），
 *       视图只读、不改状态；绘制逻辑与抽离前逐字一致，避免视觉回归。
 */
(function (global) {
  'use strict';

  var PA = global.PixelArt, AN = global.PixelAnim, GD = global.GameData, GS_API = global.GameState;
  if (!PA || !AN || !GD || !GS_API) throw new Error('pixel-art / pixel-anim / game-data / game-state must load first');

  var DAY_MS = global.GameConfig.CLOCK.dayMs;   // 行军插值要把 accumulator(ms) 折成日分数，须与时钟同源

  var TILE = GD.TILE_PX;                        // 48
  var MAP_W = GD.GRID_COLS * TILE;              // 864
  var MAP_H = GD.GRID_ROWS * TILE;              // 576
  var FRAME = 22;                               // 装裱木框厚度（世界像素）
  var SHADOW = 8;                               // 木框硬投影右下偏移（画幅之外，贴边时被画面裁掉）
  var LINING = 10;                              // 木框内侧宣纸绫边宽度
  var INK = 3;                                  // 木框外沿墨描边宽度（与 drawMapFrame 同源）
  /**
   * 画幅（世界坐标）= 木框**墨描边**的外沿，四边对称、四周不留底纹空白：
   * -25 → MAP_W+FRAME+INK / MAP_H+FRAME+INK。右下硬投影（SHADOW）画在画幅之外，
   * 投影与绫绢底纹同为墨色，贴边时被画面裁掉不可见，故不会在墨线与画面边之间留暗带。
   * 铺满与相机夹取都用它，所以放大后拖到任一边缘，那一侧的边框墨线正好贴住画面边缘，
   * 既不会"拖到头看不见边框"，也不会拖出画幅外的空白。
   */
  var ART = {
    x: -FRAME - INK, y: -FRAME - INK,
    w: MAP_W + FRAME * 2 + INK * 2,             // 914：左右都到墨描边外沿
    h: MAP_H + FRAME * 2 + INK * 2              // 626
  };
  var BACKDROP_TILE = 32;                       // 地图外绫绢底纹单元（世界像素）

  var ctx = null;
  var backdrop = null;                          // 地图外绫绢底纹 CanvasPattern
  var riverPhase, flagAnims = {};

  // ---------- 初始化：创建画布局部资源（从 prototype.js 迁来） ----------
  function prepare(context) {
    ctx = context;
    ctx.imageSmoothingEnabled = false;
    backdrop = makeBackdrop();
    riverPhase = new AN.Animator('river');
    GD.CITY_DEFS.forEach(function (c) { flagAnims[c.id] = new AN.Animator('flag', c.owner); });
  }

  function updateAnim(dt) {
    riverPhase.update(dt);
    Object.keys(flagAnims).forEach(function (k) { flagAnims[k].update(dt); });
  }

  // 城池易主后用 GameState 的当前归属同步旗帜色（视图只读 GS，不改状态）
  function syncFlagFaction(id, owner) {
    if (flagAnims[id]) flagAnims[id].faction = owner;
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
    ctx.fillRect(x0 + SHADOW, y0 + SHADOW, fw, fh);
    // 2. 墨色外描边
    ctx.fillStyle = P['0'];
    ctx.fillRect(x0 - INK, y0 - INK, fw + INK * 2, fh + INK * 2);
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

  /**
   * 主绘制：入参 (GS, cam, selected, hover, viewW, viewH)。
   * 静态地形/坐标取自 GameData，动态归属取自 GameState。
   */
  function draw(GS, cam, selected, hover, viewW, viewH) {
    var z = cam.zoom;
    // 地图外：绫绢底纹，锚定世界坐标（拖动时纹理随地图一起移动）
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (backdrop) {
      ctx.save();
      ctx.translate(-cam.x * z % BACKDROP_TILE, -cam.y * z % BACKDROP_TILE);
      ctx.fillStyle = backdrop;
      ctx.fillRect(-BACKDROP_TILE, -BACKDROP_TILE, viewW + BACKDROP_TILE * 2, viewH + BACKDROP_TILE * 2);
      ctx.restore();
    } else {
      ctx.fillStyle = PA.PALETTE['1'];
      ctx.fillRect(0, 0, viewW, viewH);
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

    // 2. 领土色块（归属从 GameState 取）
    drawTerritory(GS);

    // 3. 节点（归属从 GameState 取）
    GD.CITY_DEFS.forEach(function (c) { drawCityNode(c, GS); });
    GD.PASS_DEFS.forEach(drawPassNode);

    // 4. 行军路线（Wave 2）：沿完整 path 折线画淡淡虚线，指示部队行进方向（画在部队之下）
    drawMarchRoutes(GS);

    // 5. 行军部队（Wave 2）：GS.armies 沿 path 插值绘制（势力旗 + 兵力牌）
    (GS.armies || []).forEach(function (u) { drawMarchUnit(u); });

    // 6. 高亮
    if (selected) drawHighlight(selected, PA.PALETTE['f'], 3);
    if (hover && (!selected || hover !== selected.id)) {
      var hn = GD.cityById(hover) || GD.passById(hover);
      if (hn) drawHighlight(hn, PA.PALETTE['e'], 2);
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  /**
   * 按连接方向画道路：从瓦片中心向每个相邻方向铺沙色像素线。
   * dirs 元素为 "dx,dy"（dx/dy ∈ {-1,0,1}）；横 "1,0"、竖 "0,1"、斜 "1,1" 等。
   */
  function drawRoadTile(gx, gy, dirs) {
    if (!dirs || !dirs.length) return;
    var cx = gx * TILE + TILE / 2, cy = gy * TILE + TILE / 2;
    var half = 4; // 路宽 8px（像素块）
    ctx.fillStyle = PA.PALETTE['d']; // 路缘（木棕）
    for (var i = 0; i < dirs.length; i++) {
      var p = dirs[i].split(',');
      var dx = +p[0], dy = +p[1];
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
   * 领土染色：底色 + 6px 方格抖动，归属从 GameState.cities 取（只读）。
   */
  function drawTerritory(GS) {
    var radius = 2.2, step = 6;
    for (var gy = 0; gy < GD.GRID_ROWS; gy++) {
      for (var gx = 0; gx < GD.GRID_COLS; gx++) {
        var best = null, bestD = 1e9;
        GD.CITY_DEFS.forEach(function (c) {
          var d = Math.sqrt((gx - c.gx) * (gx - c.gx) + (gy - c.gy) * (gy - c.gy));
          if (d < bestD) { bestD = d; best = c; }
        });
        if (best && bestD <= radius) {
          var owner = GS_API.cityById(best.id).owner;   // 动态归属（抽离核心）
          var a = 0.13 + (radius - bestD) * 0.09;
          var ox = gx * TILE, oy = gy * TILE;
          ctx.fillStyle = PA.PALETTE[PA.FACTIONS[owner].main];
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

  function drawCityNode(c, GS) {
    var owner = GS_API.cityById(c.id).owner;      // 动态归属（抽离核心）
    var px = c.gx * TILE, py = c.gy * TILE;
    // 投影用硬边像素块，不用半透明模糊
    ctx.fillStyle = PA.PALETTE['0'];
    ctx.fillRect(px + 5, py + 40, TILE - 10, 3);
    PA.draw(ctx, c.big ? 'city_large' : 'city_small', px, py, 3, owner);
    flagAnims[c.id].draw(ctx, px + 30, py - 2, 1);
    // 名牌：墨底 + 顶部金线 + 势力色条
    ctx.fillStyle = PA.PALETTE['0'];
    ctx.fillRect(px + 6, py + 36, TILE - 12, 15);
    ctx.fillStyle = PA.PALETTE['d'];
    ctx.fillRect(px + 6, py + 36, TILE - 12, 2);
    ctx.fillStyle = PA.PALETTE[PA.FACTIONS[owner].main];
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
    // 关隘归属染色：中立 sand，被占领后换势力主色（GS 动态状态）
    var ps = GS_API.passById ? GS_API.passById(p.id) : null;
    var owner = ps ? ps.owner : null;
    PA.draw(ctx, 'pass', px, py, 3, owner || 'other');
    ctx.fillStyle = PA.PALETTE['0'];
    ctx.fillRect(px + 2, py + 34, TILE - 4, 15);
    ctx.fillStyle = PA.PALETTE['d'];
    ctx.fillRect(px + 2, py + 34, TILE - 4, 2);
    // 归属色条（中立不画）
    if (owner && PA.FACTIONS[owner]) {
      ctx.fillStyle = PA.PALETTE[PA.FACTIONS[owner].main];
      ctx.fillRect(px + 4, py + 47, TILE - 8, 2);
    }
    ctx.fillStyle = PA.PALETTE['e'];
    ctx.font = 'bold 10px "Courier New", monospace';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.lineWidth = 3; ctx.strokeStyle = PA.PALETTE['0'];
    ctx.strokeText(p.name, px + TILE / 2, py + 41);
    ctx.fillStyle = owner ? PA.PALETTE['f'] : PA.PALETTE['e'];
    ctx.fillText(p.name, px + TILE / 2, py + 41);
  }

  /**
   * 行军路线虚线（Wave 2）：沿完整 path 的道路折线画「点——点」虚线，指示行进方向。
   * 用 2px 像素方块按固定步距铺点（不用 canvas setLineDash，避免反锯齿破坏像素硬边），
   * 势力主色半透明，画在部队之下、领土之上；出发端偏淡、目标端偏亮，暗示方向感。
   */
  function drawMarchRoutes(GS) {
    var P = PA.PALETTE;
    (GS.armies || []).forEach(function (u) {
      var ids = (u.path && u.path.length > 1) ? u.path : [u.from, u.to];
      var main = P[(PA.FACTIONS[u.owner] || {}).main] || P['d'];
      // 收集整条路线的折线格点（逐段 roadPath，段间去重）
      var cells = [], last = null;
      for (var s = 0; s < ids.length - 1; s++) {
        var pts = GD.roadPath(ids[s], ids[s + 1]);
        for (var i = 0; i < pts.length; i++) {
          var q = pts[i][0] + ',' + pts[i][1];
          if (q === last) continue;                    // 段接缝重复点
          cells.push(pts[i]); last = q;
        }
      }
      if (cells.length < 2) return;
      // 逐格铺点（格距 24px 本身就是虚线节奏）：墨底 + 势力色心，沙色路上才看得清；
      // 首/尾格是城/关节点会被精灵盖住，跳过以免浪费。出发淡→目标亮暗示方向。
      for (var k = 1; k < cells.length - 1; k++) {
        var cx = cells[k][0] * TILE + TILE / 2;
        var cy = cells[k][1] * TILE + TILE / 2;
        var t = k / (cells.length - 1);
        ctx.globalAlpha = 0.5 + 0.32 * t;
        ctx.fillStyle = P['0'];
        ctx.fillRect(cx - 2, cy - 2, 5, 5);        // 墨底描边
        ctx.globalAlpha = 0.85;
        ctx.fillStyle = main;
        ctx.fillRect(cx - 1, cy - 1, 3, 3);        // 势力主色点
      }
      ctx.globalAlpha = 1;
    });
  }

  /**
   * 行军单位（Wave 2）：在出发城与目标城之间按进度插值定位，
   * 画小旗（势力色）+ 兵力牌（墨底金字，千位缩写 k）。
   * 进度用 clock.day + accumulator 平滑插值（暂停时 accumulator 不增，兵自然停住）；
   * 数值步进仍以 settleMarch 的每日 progress 为准，此处仅为视觉平滑。
   * 完整行军路线的虚线由 drawMarchRoutes 绘制；此处兵身后拖尾小块补足即时行进方向。
   */
  function drawMarchUnit(u) {
    // 多段路径插值：path = [出发城, ...己方走廊, 目标]，按全程进度定位当前段
    var ids = (u.path && u.path.length > 1) ? u.path : [u.from, u.to];
    var nodes = [];
    for (var i = 0; i < ids.length; i++) {
      var nd = GD.cityById(ids[i]) || GD.passById(ids[i]);
      if (!nd) return;
      nodes.push(nd);
    }
    var GS = GS_API.getState();
    var hops = nodes.length - 1;
    // 各段天数不等（道路格数决定），按累计天数定位当前段，与 settleMarch 的 ETA 完全对齐
    var legs = (global.Military && global.Military.routeLegs) ? global.Military.routeLegs(ids) : [];
    if (legs.length !== hops) {
      legs = [];
      for (var li = 0; li < hops; li++) legs.push(1);
    }
    var span = legs.reduce(function (a, b) { return a + b; }, 0);
    var el = GS.clock.day + GS.clock.accumulator / DAY_MS - (u.eta - span);
    el = Math.max(0, Math.min(span, el));
    var seg = 0;
    while (seg < hops - 1 && el > legs[seg]) { el -= legs[seg]; seg++; }
    var lt = el / legs[seg];
    var from = nodes[seg], to = nodes[seg + 1];
    // 沿道路折线插值：复用建路时的同一条折线（Bresenham 方向不对称，必须用 roadPath 而非现算，否则走岔路）
    var pts = GD.roadPath(ids[seg], ids[seg + 1]);
    var steps = pts.length - 1;                       // 本段折线经过的瓦片步数
    var pos = Math.min(steps, Math.max(0, lt * steps));
    var i0 = Math.min(steps - 1, Math.floor(pos)), i1 = i0 + 1;
    var f = pos - i0;
    var gx = pts[i0][0] + (pts[i1][0] - pts[i0][0]) * f;
    var gy = pts[i0][1] + (pts[i1][1] - pts[i0][1]) * f;
    var x = Math.round(gx * TILE + TILE / 2);
    var y = Math.round(gy * TILE + TILE / 2);
    var P = PA.PALETTE, main = PA.FACTIONS[u.owner] ? PA.FACTIONS[u.owner].main : 'd';
    // 方向拖尾：沿当前折线小段方向（贴路），指向出发城
    var bx = Math.sign(pts[i0][0] - pts[i1][0]), by = Math.sign(pts[i0][1] - pts[i1][1]);
    ctx.fillStyle = P['0'];
    ctx.fillRect(x + bx * 14 - 1, y + by * 14 - 1, 3, 3);
    ctx.fillRect(x + bx * 18 - 1, y + by * 18 - 1, 2, 2);
    // 影子
    ctx.fillStyle = P['0'];
    ctx.fillRect(x - 10, y + 13, 25, 3);
    // 旗杆 + 旗面（势力主色，墨色包边）
    ctx.fillStyle = P['0'];
    ctx.fillRect(x - 7, y - 15, 3, 27);
    ctx.fillStyle = P[main];
    ctx.fillRect(x - 4, y - 14, 10, 6);
    ctx.fillStyle = P['0'];
    ctx.fillRect(x - 4, y - 9, 10, 1);
    // 兵力牌：墨底金边金字，兵力千位缩写（32,000 → 32k）
    ctx.fillStyle = P['0'];
    ctx.fillRect(x - 12, y + 1, 25, 12);
    ctx.fillStyle = P['d'];
    ctx.fillRect(x - 12, y + 1, 25, 1);
    ctx.font = 'bold 9px "Courier New", monospace';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    var label = u.troops >= 1000 ? (Math.round(u.troops / 100) / 10) + 'k' : String(u.troops);
    ctx.fillStyle = P['f'];
    ctx.fillText(label, x + 1, y + 8);
  }

  /** 像素角标：四角 L 形括号，底边下延包住名牌，落在整个区块的左下/右下角。 */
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
      pts.forEach(function (p, i) {
        var vx = (i === 1 || i === 3) ? p[0] + len - t : p[0];
        var vy = (i === 2 || i === 3) ? p[1] + t - len : p[1];
        ctx.fillRect(p[0], p[1], len, t);
        ctx.fillRect(vx, vy, t, len);
      });
    });
  }

  global.ViewMap = {
    TILE: TILE, MAP_W: MAP_W, MAP_H: MAP_H, ART: ART,
    prepare: prepare, updateAnim: updateAnim, syncFlagFaction: syncFlagFaction,
    draw: draw
  };
})(typeof window !== 'undefined' ? window : global);
