/**
 * 三分天下 · 像素三国策略 数据层
 * 18 个决策节点（16 城 + 2 关隘）分布在 18×12 瓦片大陆上；地形/道路确定性生成。
 * 每城辖区（城池+农+商 3 格）在大地图上以「连片领土色块」呈现，决策单元仍是城池节点。
 * 坐标单位：瓦片（gx 0..17, gy 0..11），渲染乘 TILE_PX。
 */
(function (global) {
  'use strict';

  // 16 城：gx/gy 为大地图瓦片坐标；owner 为演示用静态归属
  var CITY_DEFS = [
    { id: 'jinyang',   name: '晋阳', province: '并州', gx: 8,  gy: 1,  owner: 'wu',  big: false, farm: '太原',   market: '祁县',   troops: 32000, food: 54000, gold: 18000, buildings: ['兵舍', '粮仓'],       neighbors: ['shangdang', 'changshan'] },
    { id: 'changshan', name: '常山', province: '冀州', gx: 11, gy: 1,  owner: 'wei', big: false, farm: '真定',   market: '元氏',   troops: 30000, food: 48000, gold: 19000, buildings: ['农田', '粮仓'],       neighbors: ['yecheng', 'jinyang', 'beihai'] },
    { id: 'shangdang', name: '上党', province: '并州', gx: 9,  gy: 3,  owner: 'wei', big: false, farm: '壶关',   market: '长子',   troops: 28000, food: 41000, gold: 15000, buildings: ['兵舍', '城墙'],       neighbors: ['jinyang', 'changan', 'yecheng'] },
    { id: 'yecheng',   name: '邺城', province: '冀州', gx: 12, gy: 3,  owner: 'wei', big: true,  farm: '魏郡',   market: '邯郸',   troops: 51000, food: 66000, gold: 35000, buildings: ['城墙', '兵舍'],       neighbors: ['changshan', 'shangdang', 'guandu'] },
    { id: 'beihai',    name: '北海', province: '青州', gx: 15, gy: 3,  owner: 'wu',  big: false, farm: '临淄',   market: '寿光',   troops: 26000, food: 47000, gold: 22000, buildings: ['粮仓', '市场'],       neighbors: ['pengcheng', 'changshan', 'jinan'] },
    { id: 'changan',   name: '长安', province: '司隶', gx: 3,  gy: 4,  owner: 'wei', big: true,  farm: '京兆',   market: '冯翊',   troops: 45000, food: 62000, gold: 30000, buildings: ['城墙', '粮仓', '兵舍'], neighbors: ['luoyang', 'shangdang'] },
    { id: 'jinan',     name: '济南', province: '青州', gx: 13, gy: 4,  owner: 'wu',  big: false, farm: '历城',   market: '东平陵', troops: 24000, food: 44000, gold: 20000, buildings: ['市场', '农田'],       neighbors: ['beihai', 'puyang'] },
    { id: 'luoyang',   name: '洛阳', province: '司隶', gx: 7,  gy: 5,  owner: 'wei', big: true,  farm: '河南',   market: '河内',   troops: 58000, food: 71000, gold: 42000, buildings: ['城墙', '市场', '人才府'], neighbors: ['changan', 'chenliu', 'hulao'] },
    { id: 'puyang',    name: '濮阳', province: '兖州', gx: 10, gy: 5,  owner: 'wei', big: false, farm: '东郡',   market: '范阳',   troops: 38000, food: 52000, gold: 26000, buildings: ['兵舍', '市场'],       neighbors: ['chenliu', 'xuchang', 'pengcheng', 'jinan'] },
    { id: 'chenliu',   name: '陈留', province: '兖州', gx: 8,  gy: 6,  owner: 'wei', big: false, farm: '开封',   market: '济阴',   troops: 33000, food: 49000, gold: 28000, buildings: ['市场', '粮仓'],       neighbors: ['puyang', 'luoyang', 'hulao', 'guandu'] },
    { id: 'pengcheng', name: '彭城', province: '徐州', gx: 14, gy: 6,  owner: 'wu',  big: false, farm: '沛县',   market: '吕县',   troops: 35000, food: 56000, gold: 31000, buildings: ['兵舍', '农田'],       neighbors: ['xiapi', 'puyang', 'beihai'] },
    { id: 'xuchang',   name: '许昌', province: '豫州', gx: 7,  gy: 8,  owner: 'shu', big: true,  farm: '颍川',   market: '长社',   troops: 42000, food: 58000, gold: 27000, buildings: ['城墙', '农田'],       neighbors: ['runan', 'puyang', 'guandu', 'wan'] },
    { id: 'runan',     name: '汝南', province: '豫州', gx: 10, gy: 9,  owner: 'shu', big: false, farm: '上蔡',   market: '新息',   troops: 31000, food: 50000, gold: 21000, buildings: ['农田', '市场'],       neighbors: ['xuchang', 'wan', 'xiapi', 'xiangyang'] },
    { id: 'wan',       name: '宛',   province: '荆州', gx: 8,  gy: 10, owner: 'shu', big: false, farm: '南阳',   market: '新野',   troops: 34000, food: 55000, gold: 20000, buildings: ['兵舍', '农田'],       neighbors: ['xiangyang', 'runan', 'xuchang'] },
    { id: 'xiangyang', name: '襄阳', province: '荆州', gx: 6,  gy: 11, owner: 'shu', big: true,  farm: '樊城',   market: '宜城',   troops: 36000, food: 61000, gold: 23000, buildings: ['城墙', '粮仓'],       neighbors: ['wan', 'runan'] },
    { id: 'xiapi',     name: '下邳', province: '徐州', gx: 16, gy: 6,  owner: 'wu',  big: false, farm: '淮阴',   market: '广陵',   troops: 29000, food: 51000, gold: 24000, buildings: ['粮仓', '市场'],       neighbors: ['pengcheng', 'runan'] }
  ];

  var PASS_DEFS = [
    // link：关隘连通的城池 id（行军寻路用，与 connects 展示文案对应）
    { id: 'hulao',  name: '虎牢关', gx: 9,  gy: 6, connects: '洛阳 ↔ 陈留',       link: ['luoyang', 'chenliu'],          note: '司隶—兖州咽喉，占领后通行无阻' },
    { id: 'guandu', name: '官渡',   gx: 10, gy: 7, connects: '许昌 ↔ 邺城 / 陈留', link: ['xuchang', 'yecheng', 'chenliu'], note: '豫州—冀州咽喉，中期争夺焦点' }
  ];

  var GRID_COLS = 18, GRID_ROWS = 12, TILE_PX = 48;

  function key(x, y) { return x + ',' + y; }

  // 固定哈希：让同一格永远得到同一地形变体，避免每次刷新跳动
  function tileHash(x, y) { return (((x + 1) * 73856093) ^ ((y + 1) * 19349663)) >>> 0; }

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

  // 河道控制点已绕开城池节点：陈留(8,6)、官渡(10,7)、下邳(16,6)、襄阳(6,11) 原压在河格上
  var RIVER_N = lineSet([[1,5],[2,5],[3,5],[4,5],[5,6],[6,6],[7,6],[8,7],[9,7],[11,6],[12,5],[13,5],[14,5],[15,5],[16,5],[17,6]]);
  var RIVER_S = lineSet([[2,10],[3,10],[4,10],[5,11],[6,10],[7,11],[8,11],[9,11],[10,10],[11,10],[12,10],[13,10],[14,10],[15,10],[16,11],[17,11]]);
  var MOUNT_N = lineSet([[2,1],[3,1],[4,0],[5,0],[6,1],[9,0],[10,0],[11,1],[12,0],[13,1]]);
  var MOUNT_W = lineSet([[0,2],[1,2],[0,3],[1,4],[0,5],[1,6],[0,7],[1,8]]);
  var MOUNT_S = lineSet([[2,11],[3,11],[4,11],[5,11]]);
  var FOREST = {};
  [[13,2],[14,2],[15,2],[16,3],[2,7],[3,8],[4,9],[12,8],[13,9],[11,10],[5,2],[2,3]].forEach(function (p) { FOREST[key(p[0], p[1])] = 1; });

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
