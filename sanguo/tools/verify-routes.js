/**
 * 路网一致性审计（Node 纯逻辑，无 DOM）
 * 用法：node tools/verify-routes.js  （在 sanguo/ 目录下执行）
 * 目的：地图道路（视觉）与可出兵边（逻辑）必须同源同集；关隘「连接」文案由 link 派生。
 * 输出：先打印诊断（幽灵相邻 / 缺路 / 文案漂移），再做断言。
 */
'use strict';
require('../js/game-config.js');
require('../js/pixel-art.js');
require('../js/game-data.js');
require('../js/game-state.js');
require('../js/command.js');
require('../js/systems/economy.js');
require('../js/systems/military.js');

var CFG = global.GameConfig, GD = global.GameData, MIL = global.Military, GS = global.GameState;
var pass = 0, fail = 0;

function ok(desc, cond, extra) {
  if (cond) { pass++; console.log('  PASS  ' + desc + (extra ? '  [' + extra + ']' : '')); }
  else { fail++; console.log('  FAIL  ' + desc + (extra ? '  [' + extra + ']' : '')); }
}
function section(t) { console.log('\n=== ' + t + ' ==='); }
function nameOf(id) { var c = GD.cityById(id), p = GD.passById(id); return (c && c.name) || (p && p.name) || id; }

var NODES = {};
CFG.CITY_DEFS.concat(CFG.PASS_DEFS).forEach(function (n) { NODES[n.id] = n; });
function nodeAtTile(x, y) {
  var hit = null;
  Object.keys(NODES).forEach(function (id) {
    var n = NODES[id];
    if (n.gx === x && n.gy === y) hit = id;
  });
  return hit;
}

// ---------- 视觉道路边（照抄 game-data.buildRoads 的取材口径：仅城 neighbors，含关隘 id） ----------
var visualEdges = {};   // 'a|b' -> polyline
CFG.CITY_DEFS.forEach(function (c) {
  c.neighbors.forEach(function (nid) {
    if (!NODES[nid]) return;
    visualEdges[[c.id, nid].sort().join('|')] = GD.linePoints([c.gx, c.gy], [NODES[nid].gx, NODES[nid].gy]);
  });
});

// ---------- 逻辑边（出兵/寻路的真实走廊）----------
var logicEdges = {};
function addLogic(a, b) { logicEdges[[a, b].sort().join('|')] = 1; }
CFG.CITY_DEFS.forEach(function (c) {
  c.neighbors.forEach(function (nid) { if (GD.cityById(nid)) { addLogic(c.id, nid); addLogic(nid, c.id); } });
});
CFG.PASS_DEFS.forEach(function (p) {
  (p.link || []).forEach(function (cid) { addLogic(p.id, cid); addLogic(cid, p.id); });
});

// ---------------------------------------------------------------- 诊断 1 道路穿过无关节点
section('诊断 1 · 道路折线穿过无关节点（幽灵相邻的根源）');
var ghosts = [];
Object.keys(visualEdges).forEach(function (k) {
  var pts = visualEdges[k];
  var a = k.split('|')[0], b = k.split('|')[1];
  for (var i = 1; i < pts.length - 1; i++) {
    var hit = nodeAtTile(pts[i][0], pts[i][1]);
    if (hit && hit !== a && hit !== b) {
      ghosts.push(nameOf(a) + '→' + nameOf(b) + ' 第' + (i + 1) + '格 (' + pts[i] + ') 落在 ' + nameOf(hit) + ' 瓦片上');
    }
  }
});
ghosts.forEach(function (g) { console.log('  GHOST ' + g); });
if (!ghosts.length) console.log('  （无）');

// ---------------------------------------------------------------- 诊断 2 视觉/逻辑集合差
section('诊断 2 · 有路无逻辑边 / 有逻辑边无路');
var onlyVisual = Object.keys(visualEdges).filter(function (k) { return !logicEdges[k]; });
var onlyLogic = Object.keys(logicEdges).filter(function (k) { return !visualEdges[k]; });
onlyVisual.forEach(function (k) {
  var ids = k.split('|');
  console.log('  V-ONLY ' + nameOf(ids[0]) + ' ↔ ' + nameOf(ids[1]) + '（地图有路，但不能直接行军/占领）');
});
onlyLogic.forEach(function (k) {
  var ids = k.split('|');
  console.log('  L-ONLY ' + nameOf(ids[0]) + ' ↔ ' + nameOf(ids[1]) + '（逻辑可通行，地图未铺路）');
});
if (!onlyVisual.length && !onlyLogic.length) console.log('  （两侧完全一致）');

// ---------------------------------------------------------------- 诊断 3 节点瓦片的邻接道路触碰
section('诊断 3 · 关隘瓦片四周被哪些道路压住（视觉上"像连着"）');
CFG.PASS_DEFS.forEach(function (p) {
  var touch = {};
  Object.keys(visualEdges).forEach(function (k) {
    var ids = k.split('|');
    if (ids.indexOf(p.id) >= 0) return;               // 自己的边不算
    visualEdges[k].forEach(function (pt) {
      var dx = Math.abs(pt[0] - p.gx), dy = Math.abs(pt[1] - p.gy);
      if (dx <= 1 && dy <= 1) {
        var dir = '(' + pt + ')' + (dx === 0 && dy === 0 ? ' 压住瓦片' : ' 紧邻');
        touch[nameOf(ids[0]) + '↔' + nameOf(ids[1])] = (touch[nameOf(ids[0]) + '↔' + nameOf(ids[1])] || []).concat(dir);
      }
    });
  });
  console.log('  ' + p.name + ' 官方连接 = ' + (p.link || []).map(nameOf).join(' / '));
  Object.keys(touch).forEach(function (e) { console.log('    外来道路 ' + e + ' ' + touch[e].join(' ')); });
  if (!Object.keys(touch).length) console.log('    （周围无外来道路）');
});

// ---------------------------------------------------------------- 诊断 4 邻接表自洽
section('诊断 4 · neighbors 对称性与关隘 link 对齐');
CFG.CITY_DEFS.forEach(function (c) {
  c.neighbors.forEach(function (nid) {
    var n = NODES[nid];
    if (!n) { console.log('  MISSING 目标不存在：' + c.name + ' → ' + nid); return; }
    if (GD.cityById(nid) && n.neighbors.indexOf(c.id) < 0) {
      console.log('  ASYM ' + c.name + ' → ' + n.name + ' 无反向边');
    }
    if (GD.passById(nid) && (n.link || []).indexOf(c.id) < 0) {
      console.log('  PASS-ASYM 城侧 ' + c.name + ' 列了 ' + n.name + '，但 ' + n.name + '.link 未含它（逻辑无此走廊）');
    }
  });
});
CFG.PASS_DEFS.forEach(function (p) {
  (p.link || []).forEach(function (cid) {
    var c = GD.cityById(cid);
    if (!c) { console.log('  MISSING link 指向不存在城池：' + p.name + ' → ' + cid); return; }
    if (c.neighbors.indexOf(p.id) < 0) console.log('  ROAD-MISS ' + p.name + '.link 含 ' + c.name + '，但该城 neighbors 未列它（地图无路）');
  });
});

// ---------------------------------------------------------------- 诊断 5 连通性与门控
section('诊断 5 · 全图连通 / 关隘门控');
// 用「玩家=魏且四关中立」判定当前被关隘挡住的节点，再用「四关归魏」验证全图连通
function reachAll(passOwner) {
  var s = GS.createInitialState('wei');
  s.cities.forEach(function (c) { c.owner = 'wei'; });
  s.passes.forEach(function (p) { p.owner = passOwner; });
  var unreachable = [];
  CFG.CITY_DEFS.concat(CFG.PASS_DEFS).forEach(function (n) {
    if (!MIL.routeTo(s, 'jinyang', n.id, 'wei') && n.id !== 'jinyang') unreachable.push(nameOf(n.id));
  });
  return unreachable;
}
console.log('  关隘中立（玩家=魏全部城池）→ 晋阳出发不可达：' + (reachAll('neutral').join(' ') || '无'));
console.log('  关隘归魏（同上但四关已占）→ 不可达：' + (reachAll('wei').join(' ') || '无'));

// ---------------------------------------------------------------- 诊断 6 connects 文案
section('诊断 6 · 关隘「连接」文案 vs link 派生');
CFG.PASS_DEFS.forEach(function (p) {
  var derived = (p.link || []).map(nameOf).join(' / ');
  console.log('  ' + p.name + '：connects="' + p.connects + '" / link="' + derived + '"');
});

// ---------------------------------------------------------------- 诊断 7 关隘门控代价表
section('诊断 7 · 关隘两侧城之间的行程（占关 vs 绕行）');
function probeState(ownPassIds) {
  var s = GS.createInitialState('wei');
  s.cities.forEach(function (c) { c.owner = 'wei'; });
  s.passes.forEach(function (x) { x.owner = ownPassIds.indexOf(x.id) >= 0 ? 'wei' : 'neutral'; });
  return s;
}
CFG.PASS_DEFS.forEach(function (p) {
  var sOwned = probeState([p.id]);           // 只占本关：另一关仍中立，路线不会被顺手借道
  var sBypass = probeState(CFG.PASS_DEFS.filter(function (q) { return q.id !== p.id; })
    .map(function (q) { return q.id; }));    // 不占本关（其余关照占）：逼出真实绕行代价
  console.log('  ' + p.name + ' 连通 ' + (p.link || []).map(nameOf).join(' / '));
  for (var i = 0; i < p.link.length; i++) {
    for (var j = i + 1; j < p.link.length; j++) {
      var a = p.link[i], b = p.link[j];
      var via = MIL.routeTo(sOwned, a, b, 'wei');
      var around = MIL.routeTo(sBypass, a, b, 'wei');
      console.log('    ' + nameOf(a) + ' ↔ ' + nameOf(b) + '：占关 ' +
        (via ? MIL.routeDays(via) + ' 日（' + via.map(nameOf).join('·') + '）' : '不通') +
        ' / 不占关 ' + (around ? MIL.routeDays(around) + ' 日（' + around.map(nameOf).join('·') + '）' : '不通'));
    }
  }
});

// ---------------------------------------------------------------- 断言
section('断言 · 路网自洽与关隘咽喉');
ok('道路折线不穿过无关节点瓦片', ghosts.length === 0, ghosts.length + ' 处幽灵');
ok('视觉边集合 = 逻辑边集合', onlyVisual.length === 0 && onlyLogic.length === 0,
  'V-ONLY ' + onlyVisual.length + ' / L-ONLY ' + onlyLogic.length);
ok('占四关后全图连通（无孤立节点）', reachAll('wei').length === 0, reachAll('wei').join(' '));
ok('每座城至少有一条陆路（无孤城）', CFG.CITY_DEFS.every(function (c) {
  return c.neighbors.some(function (id) { return !!GD.cityById(id); });
}));
ok('关隘 link 与城侧 neighbors 双向对齐', CFG.PASS_DEFS.every(function (p) {
  return (p.link || []).every(function (id) {
    var c = GD.cityById(id);
    return c && c.neighbors.indexOf(p.id) >= 0;
  });
}));
ok('「连接」文案由 link 派生（不手写、不漂移）', CFG.PASS_DEFS.every(function (p) {
  return p.connects === (p.link || []).map(nameOf).join(' / ');
}), CFG.PASS_DEFS.map(function (p) { return p.connects; }).join(' | '));
// 三方国境门户：跨势力走廊必须只经关隘，否则「一夫当关」只是文案
ok('国境门户只经关隘（长安↔汉中、下邳↔建业、永安↔江陵 无直连边）',
  !logicEdges[['changan', 'hanzhong'].sort().join('|')] &&
  !logicEdges[['xiapi', 'jianye'].sort().join('|')] &&
  !logicEdges[['yongan', 'jiangling'].sort().join('|')]);
ok('洛阳↔陈留 走虎牢关，无绕开关隘的直连边', !logicEdges[['luoyang', 'chenliu'].sort().join('|')]);
ok('三方陆上直接接壤只有荆州战线 襄阳↔江陵', (function () {
  var contacts = [];
  CFG.CITY_DEFS.forEach(function (c) {
    c.neighbors.forEach(function (id) {
      var n = GD.cityById(id);
      if (!n || n.owner <= c.owner) return;
      contacts.push(c.name + '↔' + n.name);
    });
  });
  return contacts.length === 1 && contacts[0] === '襄阳↔江陵';
})(), '实际接壤：' + CFG.CITY_DEFS.reduce(function (acc, c) {
  c.neighbors.forEach(function (id) {
    var n = GD.cityById(id);
    if (n && n.owner !== c.owner) acc.push(c.name + '↔' + n.name);
  });
  return acc;
}, []).filter(function (v, i, arr) { return arr.indexOf(v) === i; }).join(' '));

// 咽喉成立判定：
//  · 边关（阳平关·濡须口·西陵）= 国境咽喉，不占关时绕行需显著更远（≥ +8 日）或直接不通；
//  · 虎牢关 = 魏地中原要冲（洛阳↔陈留 的内线捷径，绕行只经许昌一线），按「占关确实更短」判定。
var INTERIOR_SHORTCUT = { hulao: 1 };
CFG.PASS_DEFS.forEach(function (p) {
  var a = p.link[0], b = p.link[1];
  var viaPath = MIL.routeTo(probeState([p.id]), a, b, 'wei');
  var aroundPath = MIL.routeTo(probeState([]), a, b, 'wei');
  var via = viaPath ? MIL.routeDays(viaPath) : -1;
  var around = aroundPath ? MIL.routeDays(aroundPath) : -1;
  var gate = !INTERIOR_SHORTCUT[p.id];
  ok(p.name + '：' + nameOf(a) + '→' + nameOf(b) + (gate ? ' 未占领时明显更绕' : ' 未占领时绕行更慢（内线捷径）'),
    via > 0 && (gate ? (around < 0 || around >= via + 8) : around > via),
    '经关 ' + via + ' 日 / 绕行 ' + (around < 0 ? '不通' : around + ' 日'));
});

console.log('\n----------------------------------------');
console.log('路网审计：' + pass + ' PASS / ' + fail + ' FAIL');
process.exit(fail ? 1 : 0);
