/**
 * 三国策略游戏 · 地图视图层（Wave 0 抽离）
 * 依赖：game-config.js（时钟 dayMs）/ pixel-art.js / pixel-anim.js / game-data.js / game-state.js
 * 职责：地形/道路/桥/领土/城关/选中角标/装裱木框的纯绘制，外加战况特效层
 *      （来攻预警、激战场、易主脉冲——Wave 5.1，队列是本模块的视图态，不进 GameState）。
 * 原则：从 GameData 取静态地形/坐标，从 GameState 取动态归属（owner），
 *       视图只读、不改状态（特效层同理：外部经 sparkBattle 推入，视图自己计时与回收）；
 *       绘制逻辑与抽离前逐字一致，避免视觉回归；特效只复用既有 sprite 与动画帧，不动像素资产。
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

  // ---------- 战况特效（Wave 5.1，纯视图态）----------
  // 抵达结算是瞬时的一帧，而"激战"是过程：特效只存在本模块队列里，绝不写进 GameState
  //（状态/展示分离，DEVELOPMENT-PLAN §0 原则）。计时用 updateAnim 累加的真实毫秒，
  // 所以暂停时结算链冻结、已在播的动效仍会正常收尾，不留残影。
  var FXC = global.GameConfig.FX;
  var SIEGEP = global.GameConfig.SIEGE;         // 围城日数上限（进度牌只读展示，判定全在 military.js）
  var fxList = [];
  var fxMs = 0;
  var KIND_RANK = { capture: 3, repel: 2, siege: 2, riot: 1, reinforce: 1, night: 1 };   // 同节点并发战果取更重的一条

  // ---------- 初始化：创建画布局部资源（从 prototype.js 迁来） ----------
  function prepare(context) {
    ctx = context;
    ctx.imageSmoothingEnabled = false;
    backdrop = makeBackdrop();
    riverPhase = new AN.Animator('river');
    GD.CITY_DEFS.forEach(function (c) { flagAnims[c.id] = new AN.Animator('flag', c.owner || 'other'); });
  }

  function updateAnim(dt) {
    fxMs += dt;
    riverPhase.update(dt);
    Object.keys(flagAnims).forEach(function (k) { flagAnims[k].update(dt); });
    // 特效队列：过期即回收，impact 是一次性动画，激战窗口内反复 reset 重播
    for (var i = fxList.length - 1; i >= 0; i--) {
      var f = fxList[i];
      if (fxMs - f.born > fxLife(f)) { fxList.splice(i, 1); continue; }
      f.anim.update(dt);
      if (f.anim.done) f.anim.reset();
    }
  }

  /** 队列条目寿命：被击退的一路要看完整段回撤（#58 恒速时长，入队时已算好），其余按激战时长 */
  function fxLife(f) {
    return (f.kind === 'repel' && f.fromId) ? (f.retLife || FXC.retreatMs) : FXC.siegeMs;
  }

  /**
   * 回撤时长（#58 恒速·单点）：原路折线去重后的格数 × retreatCellMs，夹在 retreatMinMs~retreatMs 之间。
   * 修复 Wave 5.1 遗留③：时长此前恒为 retreatMs——相邻一格的短撤只有约 48px 却同样爬 2.6s（观感弱），
   * 多段长路反被压缩成残影；恒速后短撤保底可见、长路按同一速度走完不糊屏。
   * 折线口径与 drawRetreat 完全同源（roadPath 方向不对称，倒序现算会走岔路）。
   */
  function retreatLife(path) {
    var ids = (path && path.length > 1) ? path : null;
    if (!ids) return FXC.retreatMs;
    var n = 0, last = null;
    for (var s = 0; s < ids.length - 1; s++) {
      var pts = GD.roadPath(ids[s], ids[s + 1]);
      for (var i = 0; i < pts.length; i++) {
        var q = pts[i][0] + ',' + pts[i][1];
        if (q === last) continue;
        n++; last = q;
      }
    }
    return Math.max(FXC.retreatMinMs, Math.min(FXC.retreatMs, n * FXC.retreatCellMs));
  }

  /** 战况入队：military.js 抵达结算广播 'battle' 时由装配层调用 */
  function sparkBattle(info) {
    if (!info || !info.nodeId) return;
    var at = -1;
    for (var i = 0; i < fxList.length; i++) if (fxList[i].nodeId === info.nodeId) { at = i; break; }
    if (at >= 0 && (KIND_RANK[fxList[at].kind] || 0) > (KIND_RANK[info.kind] || 0)) return;
    var fx = {
      nodeId: info.nodeId, nodeKind: info.nodeKind || 'city', kind: info.kind || 'repel',
      via: info.via || null,                              // capture 的子原因（surrender=开降），只影响战果条文案
      atk: info.atk, def: info.def || null, atkTroops: info.atkTroops || 0,
      defTroops: info.defTroops || 0, born: fxMs, anim: new AN.Animator('impact'),
      fromId: info.fromId || null, survivors: info.survivors || 0,
      path: (info.path && info.path.length > 1) ? info.path.slice() : null,
      retLife: (info.kind === 'repel' && info.fromId) ? retreatLife(info.path) : null   // #58 恒速时长入队即定
    };
    if (at >= 0) fxList[at] = fx; else fxList.push(fx);
    if (fxList.length > FXC.maxConcurrent) {
      fxList.sort(function (a, b) { return a.born - b.born; });
      fxList.splice(0, fxList.length - FXC.maxConcurrent);
    }
  }

  /** 只读快照（供断言与调试，返回副本不动内部队列） */
  function battleFx() {
    return fxList.map(function (f) {
      return { nodeId: f.nodeId, nodeKind: f.nodeKind, kind: f.kind, via: f.via, atk: f.atk, def: f.def,
        atkTroops: f.atkTroops, defTroops: f.defTroops, fromId: f.fromId, survivors: f.survivors,
        age: fxMs - f.born, life: fxLife(f) };
    });
  }

  /** 节点瓦片的世界坐标原点（城与关隘同为 48×48 瓦片） */
  function nodeTile(nodeId) {
    var nd = GD.cityById(nodeId) || GD.passById(nodeId);
    return nd ? { x: nd.gx * TILE, y: nd.gy * TILE, node: nd } : null;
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
    //    围军（phase='siege'）不画在路上——它已抵达并扎营，改由 5.4 围城层表现
    (GS.armies || []).forEach(function (u) { if (u.phase !== 'siege') drawMarchUnit(u); });

    // 5.4 围城相持（Wave 5.2）：从 GS.cities[].siege + phase='siege' 的围军派生的**持续**表现
    drawSiegeLayer(GS);

    // 5.5 战况（Wave 5.1）：来攻预警在激战场之下，两者都画在部队之上、高亮括号之下
    drawApproachWarn(GS);
    drawBattleFx(GS);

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
          var owner = GS_API.cityById(best.id).owner;   // 动态归属（抽离核心；中立城回退群雄沙色，与关隘同口径）
          var a = 0.13 + (radius - bestD) * 0.09;
          var ox = gx * TILE, oy = gy * TILE;
          ctx.fillStyle = PA.PALETTE[(PA.FACTIONS[owner] || PA.FACTIONS.other).main];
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
    var owner = GS_API.cityById(c.id).owner;      // 动态归属（抽离核心；中立城回退群雄沙色）
    var px = c.gx * TILE, py = c.gy * TILE;
    // 投影用硬边像素块，不用半透明模糊
    ctx.fillStyle = PA.PALETTE['0'];
    ctx.fillRect(px + 5, py + 40, TILE - 10, 3);
    PA.draw(ctx, c.big ? 'city_large' : 'city_small', px, py, 3, owner || 'other');
    flagAnims[c.id].draw(ctx, px + 30, py - 2, 1);
    // 名牌：墨底 + 顶部金线 + 势力色条（中立不画色条，与关隘同口径）
    ctx.fillStyle = PA.PALETTE['0'];
    ctx.fillRect(px + 6, py + 36, TILE - 12, 15);
    ctx.fillStyle = PA.PALETTE['d'];
    ctx.fillRect(px + 6, py + 36, TILE - 12, 2);
    if (owner && PA.FACTIONS[owner]) {
      ctx.fillStyle = PA.PALETTE[PA.FACTIONS[owner].main];
      ctx.fillRect(px + 8, py + 49, TILE - 16, 2);
    }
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
    drawArmyMarker(x, y, main, abbrev(u.troops), bx, by);
  }

  /**
   * 一枚部队标记：墨底影子 + 势力旗 + 墨底金字兵力牌（千位缩写），(bx,by) 为指向来路的拖尾方向。
   * 行军部队与击退残部共用同一画法，保证「在路上的兵」在地图上是同一种东西。
   */
  function drawArmyMarker(x, y, mainKey, label, bx, by) {
    var P = PA.PALETTE;
    if (bx || by) {
      ctx.fillStyle = P['0'];
      ctx.fillRect(x + bx * 14 - 1, y + by * 14 - 1, 3, 3);
      ctx.fillRect(x + bx * 18 - 1, y + by * 18 - 1, 2, 2);
    }
    // 影子
    ctx.fillStyle = P['0'];
    ctx.fillRect(x - 10, y + 13, 25, 3);
    // 旗杆 + 旗面（势力主色，墨色包边）
    ctx.fillStyle = P['0'];
    ctx.fillRect(x - 7, y - 15, 3, 27);
    ctx.fillStyle = P[mainKey] || P['d'];
    ctx.fillRect(x - 4, y - 14, 10, 6);
    ctx.fillStyle = P['0'];
    ctx.fillRect(x - 4, y - 9, 10, 1);
    // 兵力牌：墨底金边金字
    ctx.fillStyle = P['0'];
    ctx.fillRect(x - 12, y + 1, 25, 12);
    ctx.fillStyle = P['d'];
    ctx.fillRect(x - 12, y + 1, 25, 1);
    ctx.font = 'bold 9px "Courier New", monospace';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = P['f'];
    ctx.fillText(label, x + 1, y + 8);
  }

  /**
   * 残部退回（Wave 5.1）：击退的部队在结算当帧就从 GS.armies 里移除，行军虚线与兵牌同帧消失，
   * 看上去像凭空蒸发。这里改用 battle 事件带的 fromId/path/survivors 在视图层补一段可见过程——
   * 残部沿**原行军路线正序折线**倒着退回出发节点，身后留一条渐隐尾迹，头部一枚势力旗 + 残兵数。
   * 折线口径与 drawMarchRoutes 完全同源（roadPath 方向不对称，倒序现算会走岔路）。
   * #58 观感增强：时长改恒速（入队时按路程经 retreatLife 算好，条目自带 retLife），途经中间节点亮过境脉冲。
   */
  function drawRetreat(f, age) {
    var P = PA.PALETTE;
    var ids = (f.path && f.path.length > 1) ? f.path : [f.fromId, f.nodeId];
    var cells = [], last = null;
    for (var s = 0; s < ids.length - 1; s++) {
      var pts = GD.roadPath(ids[s], ids[s + 1]);
      for (var i = 0; i < pts.length; i++) {
        var q = pts[i][0] + ',' + pts[i][1];
        if (q === last) continue;
        cells.push(pts[i]); last = q;
      }
    }
    if (cells.length < 2) return;
    var endI = cells.length - 1;                        // 行军终点＝被击退处
    var life = f.retLife || FXC.retreatMs;              // #58 恒速时长（入队时按路程算好）
    var pos = endI * (1 - Math.min(1, age / life));
    var atkMain = (PA.FACTIONS[f.atk] || {}).main || 'd';
    // 多段行军重放（#58 遗留③后半）：残部倒退途经原行军路线上的每个中间节点（城/关）时，
    // 该节点位亮一枚攻方主色的扩散框脉冲——无状态按头部位置渐明渐暗，路过即峰，多段撤军一眼读出「沿原路各站退回」
    for (var m = 1; m < ids.length - 1; m++) {
      var t = nodeTile(ids[m]);
      if (!t) continue;
      var wx = t.x + TILE / 2, wy = t.y + TILE / 2;
      var bi = -1, bd = 1e9;
      for (var ci = 0; ci < cells.length; ci++) {
        var ddx = cells[ci][0] * TILE + TILE / 2 - wx, ddy = cells[ci][1] * TILE + TILE / 2 - wy;
        var dist2 = ddx * ddx + ddy * ddy;
        if (dist2 < bd) { bd = dist2; bi = ci; }
      }
      if (bi < 0) continue;
      var glow = Math.max(0, 1 - Math.abs(pos - bi) / 1.4);   // 头部行至该节点 ±1.4 格内渐明渐暗
      if (glow <= 0) continue;
      var r = 5 + glow * 9;
      ctx.globalAlpha = glow * 0.85;
      ctx.strokeStyle = P[atkMain];
      ctx.strokeRect(wx - r / 2, wy - r / 2, r, r);
      ctx.globalAlpha = 1;
    }
    // 尾迹：残部位置 → 战场，越靠近战场越淡（那段路已经被放弃）
    var span = Math.max(1, cells.length - 1 - pos);
    for (var j = Math.floor(pos) + 1; j < cells.length; j++) {
      var cx = cells[j][0] * TILE + TILE / 2;
      var cy = cells[j][1] * TILE + TILE / 2;
      ctx.globalAlpha = Math.max(0.1, 0.6 - ((j - pos) / span) * 0.45);
      ctx.fillStyle = P['0'];
      ctx.fillRect(cx - 2, cy - 2, 5, 5);
      ctx.fillStyle = P[atkMain];
      ctx.fillRect(cx - 1, cy - 1, 3, 3);
    }
    // 归建标记：沿相邻两格插值，拖尾指向战场（退回的反方向）
    var i0 = Math.min(cells.length - 1, Math.max(0, Math.floor(pos)));
    var i1 = Math.min(cells.length - 1, i0 + 1);
    var fr = pos - i0;
    var gx = cells[i0][0] + (cells[i1][0] - cells[i0][0]) * fr;
    var gy = cells[i0][1] + (cells[i1][1] - cells[i0][1]) * fr;
    var bx = Math.sign(cells[i1][0] - cells[i0][0]), by = Math.sign(cells[i1][1] - cells[i0][1]);
    ctx.globalAlpha = age > life * 0.86 ? 0.5 : 1;   // 到点前收一下，不硬切
    drawArmyMarker(Math.round(gx * TILE + TILE / 2), Math.round(gy * TILE + TILE / 2),
      atkMain, abbrev(f.survivors), bx, by);
    ctx.globalAlpha = 1;
  }

  /**
   * 来攻预警：ETA 落在 FX.warnLeadDays 之内的敌军，在目标节点右上角挂一枚攻方主色的「来攻」角标。
   * 完全从 GS.armies 的 eta/accumulator 派生（与行军插值同源），不新增任何状态字段；
   * 同目标多路并成一条并标倍数，免得三城围攻时角标糊成一团。
   * #57 意图广播：AI 出兵冷却到期前 intentLeadDays 日先「定计」（ai.js prePlanIntent 写 factions[].aiIntent），
   * 同点位提前挂灰绿「图谋」角标（不闪烁，与橙色闪烁的「来攻」区分）；同一目标已挂「来攻」则不再重复；
   * 攻方已灭国或目标已入其手则意图作废不画。
   */
  function drawApproachWarn(GS) {
    var P = PA.PALETTE;
    var dayF = GS.clock.day + GS.clock.accumulator / DAY_MS;
    var seen = {};
    (GS.armies || []).forEach(function (u) {
      if (u.phase === 'siege') return;          // 已在城下围城的部队不是"来攻"，由围城层表现
      if (u.eta - dayF > FXC.warnLeadDays) return;
      var dyn = GS_API.cityById(u.to) || (GS_API.passById ? GS_API.passById(u.to) : null);
      if (!dyn || dyn.owner === u.owner) return;      // 己方进驻不是威胁
      var s = seen[u.to];
      if (s) s.n++; else seen[u.to] = { n: 1, atk: u.owner };
    });
    (GS.factions || []).forEach(function (f) {
      if (f.isPlayer || f.eliminatedDay != null) return;
      var it = f.aiIntent;
      if (!it || !it.toId || seen[it.toId]) return;
      var dyn = GS_API.cityById(it.toId) || (GS_API.passById ? GS_API.passById(it.toId) : null);
      if (!dyn || dyn.owner === f.id) return;         // 目标已入己手 → 定计作废
      seen[it.toId] = { n: 1, atk: f.id, intent: true };
    });
    Object.keys(seen).forEach(function (id) {
      var t = nodeTile(id);
      if (!t) return;
      var s = seen[id];
      var main = (PA.FACTIONS[s.atk] || {}).main || 'd';
      var bx = t.x + TILE - 30, by = t.y - 10;
      var blink = s.intent ? 0 : Math.floor(fxMs / 420) % 2;   // 意图角标稳定不闪，与来攻的硬边闪烁区分
      ctx.fillStyle = P['0'];
      ctx.fillRect(bx - 1, by - 1, 32 + 1, 15);
      ctx.fillStyle = P[main];
      ctx.fillRect(bx, by, 30, 2);
      ctx.fillStyle = blink ? P['1'] : P['0'];
      ctx.fillRect(bx, by + 2, 30, 11);
      ctx.font = 'bold 9px "Courier New", monospace';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillStyle = s.intent ? P['3'] : P['8'];      // 橙 = 敌情（来攻）；灰绿 = 传闻（图谋）
      var txt = s.intent ? '图谋' : (s.n > 1 ? '来攻×' + s.n : '来攻');
      ctx.fillText(txt, bx + 15, by + 8);
    });
  }

  /**
   * 按被围城池聚合围军（phase='siege'）：一城一组，配色取兵力最多的一路。
   * 关隘不参与围城（无民心/粮草可耗，抵达仍单日结算），所以这里只会聚到城池。
   */
  function groupSieges(GS) {
    var map = {}, order = [];
    (GS.armies || []).forEach(function (u) {
      if (u.phase !== 'siege') return;
      var g = map[u.to];
      if (!g) { g = map[u.to] = { id: u.to, atk: u.owner, atkTroops: 0, troops: 0, paths: 0 }; order.push(g); }
      g.troops += u.troops; g.paths++;
      if (u.troops > g.atkTroops) { g.atkTroops = u.troops; g.atk = u.owner; }
    });
    return order;
  }

  /**
   * 围城相持层（Wave 5.2）：围城是**持续状态**（GS.cities[].siege + phase='siege' 的围军），
   * 不是一次性战果，所以每帧从状态派生绘制、绝不进 fxList 队列（状态与特效各归各层）。
   * 三段信息：① 沿瓦片外缘跳动的攻方主色合围环 ② 城侧营寨（复用 barracks 像素，零新增素材）
   * ③ 右侧进度牌「围 n/N」+ 围军合计 + 守军剩余条，一眼看出是快破城还是快退兵。
   */
  function drawSiegeLayer(GS) {
    var P = PA.PALETTE;
    var groups = groupSieges(GS);
    if (!groups.length) return;
    var day = GS.clock.day;
    var pulse = Math.floor(fxMs / 700) % 2;              // 硬边跳动，不用 alpha，保持像素风
    groups.forEach(function (g) {
      var c = GS_API.cityById(g.id), t = nodeTile(g.id);
      if (!c || !t || !c.siege) return;
      var main = (PA.FACTIONS[g.atk] || {}).main || 'd';
      var defMain = (PA.FACTIONS[c.owner] || {}).main || '5';

      // ① 合围环：四边各 3 枚主色短划（外扩 1px 墨底托边），随脉搏整体偏移
      var ring = [[6, -4], [20, -4], [34, -4], [6, TILE + 1], [20, TILE + 1], [34, TILE + 1],
        [-4, 8], [-4, 22], [-4, 36], [TILE + 1, 8], [TILE + 1, 22], [TILE + 1, 36]];
      ctx.fillStyle = P['0'];
      ring.forEach(function (p) { ctx.fillRect(t.x + p[0] - 1, t.y + p[1] - pulse, 7, 5); });
      ctx.fillStyle = P[main];
      ring.forEach(function (p) { ctx.fillRect(t.x + p[0], t.y + p[1] - pulse, 5, 3); });

      // ② 营寨：城左两枚 barracks（最多画出两路，其余并进牌上的合计兵力）
      var camps = Math.min(2, g.paths);
      for (var i = 0; i < camps; i++) {
        var cx = t.x - 18, cy = t.y + (i ? -2 : 24);
        ctx.fillStyle = P['0'];
        ctx.fillRect(cx - 2, cy - 2, 20, 20);
        PA.draw(ctx, 'barracks', cx, cy, 1, g.atk);
      }

      // ③ 进度牌：墨底 + 攻方主色顶条 + 围 n/N + 围军合计 + 守军剩余条（避开右上「来攻」角标）
      var bx = t.x + TILE + 4, by = t.y - 6, bw = 40;
      var days = Math.max(0, day - (c.siege.since || day));
      var held = c.defend && c.defend.until && day <= c.defend.until ? c.defend : null;
      var guard = c.troops + (held ? held.sentries : 0);
      var left = c.siege.guard0 ? Math.max(0, Math.min(1, guard / c.siege.guard0)) : 1;
      ctx.fillStyle = P['0'];
      ctx.fillRect(bx, by, bw, 28);
      ctx.fillStyle = P[main];
      ctx.fillRect(bx, by, bw, 2);
      ctx.font = 'bold 9px "Courier New", monospace';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillStyle = P['f'];
      ctx.fillText('围' + days + '/' + SIEGEP.maxDays, bx + bw / 2, by + 10);
      ctx.fillStyle = P[main];
      ctx.fillText(abbrev(g.troops) + (g.paths > 1 ? '×' + g.paths : ''), bx + bw / 2, by + 19);
      // 守军剩余条：满条 = 合围当日守备兵力，随逐日折损变短（时间站在攻方一边）
      ctx.fillStyle = P['1'];
      ctx.fillRect(bx + 2, by + 24, bw - 4, 3);
      ctx.fillStyle = P[defMain];
      ctx.fillRect(bx + 2, by + 24, Math.max(1, Math.round((bw - 4) * left)), 3);
    });
  }

  /** 围城层只读快照（断言与调试用）：全部从 GameState 派生，不含任何渲染参数 */
  function siegeView() {
    var GS = GS_API.getState();
    if (!GS || !GS.armies) return [];
    var day = GS.clock.day;
    return groupSieges(GS).map(function (g) {
      var c = GS_API.cityById(g.id) || {};
      var held = c.defend && c.defend.until && day <= c.defend.until ? c.defend : null;
      var guard = (c.troops || 0) + (held ? held.sentries : 0);
      return {
        id: g.id, atk: g.atk, paths: g.paths, troops: g.troops,
        days: c.siege ? day - (c.siege.since || day) : 0, maxDays: SIEGEP.maxDays,
        guardLeft: c.siege && c.siege.guard0 ? guard / c.siege.guard0 : 1
      };
    });
  }

  /** 战况特效：冲击帧 + 攻守对峙牌 + 战损飘字 + 易主脉冲 + 击退残部回撤，全部按 age 计时 */
  function drawBattleFx(GS) {
    var P = PA.PALETTE;
    fxList.forEach(function (f) {
      var t = nodeTile(f.nodeId);
      if (!t) return;
      var age = fxMs - f.born;
      var beat = Math.floor(age / 130) % 2;            // 对砍节拍：两牌交替上下 1px
      var atkMain = (PA.FACTIONS[f.atk] || {}).main || 'd';
      var defMain = f.def ? ((PA.FACTIONS[f.def] || {}).main || 'd') : '5';
      var fighting = age < FXC.siegeMs;                // 击退条目活到回撤结束，交锋画面只占前段
      // 民变是城内自发（无外部攻守），与进驻一样不画冲击帧与对峙牌，只飘一条结果
      var external = f.kind !== 'reinforce' && f.kind !== 'riot';

      // 1. 冲击波（pixel-anim 的 impact 帧，画在城楼顶）
      if (external && fighting) f.anim.draw(ctx, t.x, t.y + 2, 3);

      // 2. 攻（斜刀）守（盾）对峙：左右各一枚墨底小牌，顶条取各自势力主色
      if (external && fighting) {
        drawClashMark(t.x - 20, t.y + 16 - beat, 'attack', f.atk, atkMain);
        drawClashMark(t.x + TILE + 4, t.y + 16 + beat, 'defend', f.def, defMain);
      }

      // 3. 战果条：墨底金字写结果，两侧兵力按各自势力色（缩写 k），随 age 上浮并在窗口末段淡出
      if (age < FXC.floatMs) {
        var rise = (age / FXC.floatMs) * 10;
        var label = f.kind === 'capture' ? (f.via === 'surrender' ? '开降' : (f.nodeKind === 'pass' ? '夺关' : '易主'))
          : f.kind === 'reinforce' ? '进驻' : f.kind === 'siege' ? '合围' : f.kind === 'riot' ? '民变'
          : f.kind === 'night' ? '夜袭' : '击退';
        var lx = t.x + TILE / 2, ly = t.y - 22 - rise;
        ctx.font = 'bold 10px "Courier New", monospace';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        var w = (f.kind === 'reinforce' || f.kind === 'riot' || f.kind === 'night') ? 46 : 76;
        ctx.globalAlpha = age > FXC.floatMs * 0.6 ? 0.55 : 1;
        ctx.fillStyle = P['0'];
        ctx.fillRect(lx - w / 2, ly - 8, w, 16);
        ctx.fillStyle = f.kind === 'capture' ? P[atkMain] : P['d'];
        ctx.fillRect(lx - w / 2, ly - 8, w, 2);
        ctx.fillStyle = P['f'];
        // 民变只报城内残兵（无外部攻方部队），进驻不报兵力，其余报攻守两侧
        var nums = f.kind === 'reinforce' ? '' : f.kind === 'riot' ? ' ' + abbrev(f.defTroops)
          : ' ' + abbrev(f.atkTroops) + '·' + abbrev(f.defTroops);
        ctx.fillText(label + nums, lx, ly + 1);
        ctx.globalAlpha = 1;
      }

      // 4. 易主脉冲：占领瞬间从节点外扩的硬色方框（主色 → 沙色收尾，两阶段代替渐隐）
      if (f.kind === 'capture' && age < FXC.flashMs) {
        var k = age / FXC.flashMs;
        var grow = Math.round(4 + k * 12);
        ctx.strokeStyle = k < 0.5 ? P[atkMain] : P['5'];
        ctx.lineWidth = 3;
        ctx.strokeRect(t.x - grow, t.y - grow, TILE + grow * 2, TILE + 8 + grow * 2);
        ctx.lineWidth = 1;                              // 笔宽不外泄，避免影响后续 stroke
        if (k < 0.4) {                                  // 首帧内闪一层墨底，强化"破城"的一下
          ctx.fillStyle = P['0'];
          ctx.globalAlpha = 0.35;
          ctx.fillRect(t.x, t.y, TILE, TILE - 12);
          ctx.globalAlpha = 1;
        }
      }

      // 5. 击退残部：沿原路退回出发节点（战场只占前段，回撤铺满整条寿命）
      if (f.kind === 'repel' && f.fromId) drawRetreat(f, age);
    });
  }

  /** 一枚对峙标记：墨底 + 势力色顶条 + 现成 sprite（16px 原尺寸，无新增素材） */
  function drawClashMark(x, y, sprite, factionId, mainKey) {
    var P = PA.PALETTE;
    ctx.fillStyle = P['0'];
    ctx.fillRect(x - 1, y - 1, 18, 18);
    PA.draw(ctx, sprite, x, y, 1, factionId);
    ctx.fillStyle = P[mainKey] || P['d'];
    ctx.fillRect(x, y + 15, 16, 2);
  }

  /** 兵力缩写：32000 → 32k，与行军兵力牌同口径 */
  function abbrev(n) { return n >= 1000 ? (Math.round(n / 100) / 10) + 'k' : String(n); }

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

  /** 换局/回主菜单时清空特效队列，避免上一局的激战场残留到新局地图上 */
  function clearFx() { fxList.length = 0; }

  global.ViewMap = {
    TILE: TILE, MAP_W: MAP_W, MAP_H: MAP_H, ART: ART,
    prepare: prepare, updateAnim: updateAnim, syncFlagFaction: syncFlagFaction,
    sparkBattle: sparkBattle, battleFx: battleFx, clearFx: clearFx,
    siegeView: siegeView,
    draw: draw
  };
})(typeof window !== 'undefined' ? window : global);
