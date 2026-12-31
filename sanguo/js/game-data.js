/**
 * 三分天下 · 像素三国策略 数据层
 * 23 个决策节点（19 城 = 三家 18 + 中立襄平，另 4 关隘）分布在 18×12 瓦片大陆上；地形/道路确定性生成。
 * 每城辖区（城池+农+商 3 格）在大地图上以「连片领土色块」呈现，决策单元仍是城池节点。
 * 坐标单位：瓦片（gx 0..17, gy 0..11），渲染乘 TILE_PX。
 *
 * 基础数据现已集中在 game-config.js；本模块只做地形生成/路网计算与查询，
 * 数据一律从 GameConfig 读取，对外导出 API（CITY_DEFS/PASS_DEFS/terrainAt/roadPath…）保持不变。
 */
(function (global) {
  'use strict';

  var CFG = global.GameConfig;
  if (!CFG) throw new Error('game-config.js must load first');

  // 城池/关隘/世界尺寸/地形控制点全部来自统一配置中心
  var CITY_DEFS = CFG.CITY_DEFS;
  var PASS_DEFS = CFG.PASS_DEFS;
  var GRID_COLS = CFG.WORLD.cols, GRID_ROWS = CFG.WORLD.rows, TILE_PX = CFG.WORLD.tilePx;
  var TERRAIN = CFG.TERRAIN;

  function key(x, y) { return x + ',' + y; }

  // 固定哈希：让同一格永远得到同一地形变体，避免每次刷新跳动（哈希盐来自配置）
  function tileHash(x, y) { return (((x + 1) * TERRAIN.hashA) ^ ((y + 1) * TERRAIN.hashB)) >>> 0; }

  // 返回一条线经过的有序点数组 [[x,y],...]（Bresenham），供道路按序记录连接方向
  function linePoints(a, b) {
    var pts = [];
    var dx = Math.abs(b[0] - a[0]), dy = Math.abs(b[1] - a[1]);
    var sx = a[0] < b[0] ? 1 : -1, sy = a[1] < b[1] ? 1 : -1;
    var err = dx - dy, x = a[0], y = a[1], guard = 0;
    while (guard++ < 500) {
      pts.push([x, y]);
      if (x === b[0] && y === b[1]) break;
      var e2 = 2 * err;
      if (e2 > -dy) { err -= dy; x += sx; }
      if (e2 < dx) { err += dx; y += sy; }
    }
    return pts;
  }

  function lineSet(points) {
    var set = {};
    for (var i = 0; i < points.length - 1; i++) {
      var a = points[i], b = points[i + 1];
      var dx = Math.abs(b[0] - a[0]), dy = Math.abs(b[1] - a[1]);
      var sx = a[0] < b[0] ? 1 : -1, sy = a[1] < b[1] ? 1 : -1;
      var err = dx - dy, x = a[0], y = a[1];
      while (true) {
        set[key(x, y)] = 1;
        if (x === b[0] && y === b[1]) break;
        var e2 = 2 * err;
        if (e2 > -dy) { err -= dy; x += sx; }
        if (e2 < dx)  { err += dx; y += sy; }
      }
    }
    return set;
  }

  // 河道控制点已绕开城池节点；河道/山脉/森林控制点全部来自统一配置
  var RIVER_N = lineSet(TERRAIN.riverN);
  var RIVER_S = lineSet(TERRAIN.riverS);
  var MOUNT_N = lineSet(TERRAIN.mountN);
  var MOUNT_W = lineSet(TERRAIN.mountW);
  var MOUNT_S = lineSet(TERRAIN.mountS);
  var FOREST = {};
  TERRAIN.forest.forEach(function (p) { FOREST[key(p[0], p[1])] = 1; });

  // 道路：连接相邻城池/关隘的直线，记录每个瓦片连向哪些相邻格（dirs），供渲染按方向画线
  // 同时缓存每条边建路时用的有序折线到 ROAD_PATHS——Bresenham 方向不对称（A→B 与 B→A 可能走不同格），
  // 行军必须复用建路时的同一条折线，否则会走岔到没有道路的格子上。
  var ROAD_PATHS = {};
  function buildRoads() {
    var roads = {}, done = {}, nodes = {};
    CITY_DEFS.concat(PASS_DEFS).forEach(function (n) { nodes[n.id] = n; });
    function link(cells) {
      for (var i = 0; i < cells.length - 1; i++) {
        var a = cells[i], b = cells[i + 1];
        var dx = b[0] - a[0], dy = b[1] - a[1];
        if (dx === 0 && dy === 0) continue;
        var ka = key(a[0], a[1]), kb = key(b[0], b[1]);
        if (!roads[ka]) roads[ka] = [];
        if (!roads[kb]) roads[kb] = [];
        if (roads[ka].indexOf(dx + ',' + dy) < 0) roads[ka].push(dx + ',' + dy);
        if (roads[kb].indexOf((-dx) + ',' + (-dy)) < 0) roads[kb].push((-dx) + ',' + (-dy));
      }
    }
    CITY_DEFS.forEach(function (c) {
      c.neighbors.forEach(function (nid) {
        var pair = [c.id, nid].sort().join('|');
        if (done[pair]) return;
        done[pair] = 1;
        var t = nodes[nid];
        if (!t) return;
        var cells = linePoints([c.gx, c.gy], [t.gx, t.gy]);
        link(cells);
        ROAD_PATHS[pair] = cells;                 // 建路折线（保持 c→t 方向），供行军复用
      });
    });
    return roads;
  }
  var ROADS = buildRoads();

  var NODE_MAP = {}, NODE_BY_ID = {};
  CITY_DEFS.concat(PASS_DEFS).forEach(function (n) { NODE_MAP[key(n.gx, n.gy)] = n; NODE_BY_ID[n.id] = n; });

  function terrainAt(x, y) {
    var k = key(x, y);
    // 节点格（城池/关隘）永远落在陆地：有路则铺路，否则平地。
    // 避免地形折线与节点坐标硬编码打架（旧 bug：4 城在水上、常山在山上）。
    var h = tileHash(x, y);
    if (NODE_MAP[k]) {
      if (ROADS[k]) return { sprite: 'road', dirs: ROADS[k] };
      return { sprite: h % 5 === 0 ? 'plain_farm' : 'plain' };
    }
    if (RIVER_N[k] || RIVER_S[k]) {
      // 路河交叉处架桥：河从桥下流过，路从桥面通过（避免路「断流」消失）
      if (ROADS[k]) return { sprite: 'bridge_wood', anim: 'river', dirs: ROADS[k] };
      return { sprite: 'river', anim: 'river' };
    }
    if (MOUNT_N[k] || MOUNT_W[k] || MOUNT_S[k]) return { sprite: h % 3 === 0 ? 'mountain_snow' : 'mountain' };
    // 有道路经过的格优先铺路，避免行军沿路走时个别格被树林盖住、看着「脱离道路」
    if (ROADS[k]) return { sprite: 'road', dirs: ROADS[k] };
    if (FOREST[k]) return { sprite: h % 4 === 0 ? 'forest_bamboo' : 'forest' };
    return { sprite: h % 7 === 0 ? 'plain_farm' : 'plain' };
  }

  global.GameData = {
    CITY_DEFS: CITY_DEFS, PASS_DEFS: PASS_DEFS,
    GRID_COLS: GRID_COLS, GRID_ROWS: GRID_ROWS, TILE_PX: TILE_PX,
    terrainAt: terrainAt,
    linePoints: linePoints,   // 道路与行军共用的 Bresenham 折线，保证部队沿道路像素走
    roadPath: function (idA, idB) {                 // 建路时的有序折线，返回方向始终从 idA 到 idB
      var a = NODE_BY_ID[idA], b = NODE_BY_ID[idB];
      if (!a || !b) return [[0, 0], [0, 0]];
      var pts = ROAD_PATHS[[idA, idB].sort().join('|')];
      if (!pts) return linePoints([a.gx, a.gy], [b.gx, b.gy]);  // 无直连边：直线兜底（正常寻路每段都是直连）
      return (pts[0][0] === a.gx && pts[0][1] === a.gy) ? pts : pts.slice().reverse();
    },
    nodeAt: function (x, y) { return NODE_MAP[key(x, y)] || null; },
    cityById: function (id) {
      for (var i = 0; i < CITY_DEFS.length; i++) if (CITY_DEFS[i].id === id) return CITY_DEFS[i];
      return null;
    },
    passById: function (id) {
      for (var i = 0; i < PASS_DEFS.length; i++) if (PASS_DEFS[i].id === id) return PASS_DEFS[i];
      return null;
    }
  };
})(typeof window !== 'undefined' ? window : global);
