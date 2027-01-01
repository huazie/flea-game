/**
 * 路网一致性审计（Node 纯逻辑，无 DOM）
 * 用法：node tools/verify-routes.js  （在 sanguo/ 目录下执行）
 * 目的：地图道路（视觉）与可出兵边（逻辑）必须同源同集；关隘「连接」文案由 link 派生；
 *      占关后的走廊目标既要进 AI 决策集，也要在出兵面板有组可渲染（否则玩家看不见新目标）。
 * 输出：先打印诊断（幽灵相邻 / 缺路 / 文案漂移），再做断言。
 */
'use strict';
var fs = require('fs'), path = require('path');
require('../js/game-config.js');
require('../js/pixel-art.js');
require('../js/game-data.js');
require('../js/game-state.js');
require('../js/command.js');
require('../js/systems/economy.js');
require('../js/systems/military.js');
require('../js/pixel-anim.js');
require('../js/systems/talent.js');
require('../js/systems/diplomacy.js');
require('../js/systems/scout.js');
require('../js/view-ui.js');          // 只取 attackGroups 这一处纯派生逻辑，不触发渲染

var CFG = global.GameConfig, GD = global.GameData, MIL = global.Military, GS = global.GameState;
var UI = global.ViewUI;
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
ok('三方陆上直接接壤只有荆州战线 襄阳↔江陵（中立襄平不入接壤口径）', (function () {
  var contacts = [];
  CFG.CITY_DEFS.forEach(function (c) {
    if (!c.owner) return;                                 // 中立城不算三方接壤的一极
    c.neighbors.forEach(function (id) {
      var n = GD.cityById(id);
      if (!n || !n.owner || n.owner <= c.owner) return;
      contacts.push(c.name + '↔' + n.name);
    });
  });
  return contacts.length === 1 && contacts[0] === '襄阳↔江陵';
})(), '实际接壤：' + CFG.CITY_DEFS.reduce(function (acc, c) {
  c.neighbors.forEach(function (id) {
    var n = GD.cityById(id);
    if (n && n.owner && c.owner && n.owner !== c.owner) acc.push(c.name + '↔' + n.name);
  });
  return acc;
}, []).filter(function (v, i, arr) { return arr.indexOf(v) === i; }).join(' '));
ok('中立襄平只接济南（不构成三方接触面，归属易主后才进入邦交/走廊口径）',
  GD.cityById('liaodong').neighbors.join(',') === 'jinan' &&
  GD.cityById('jinan').neighbors.filter(function (id) { return GD.cityById(id) && GD.cityById(id).owner === null; }).length === 1);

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

// ---------------------------------------------------------------- 诊断 8 夺关后的可出兵目标集
section('诊断 8 · 夺关后的可出兵目标（AI 扩张集 = 出兵面板可达集）');
// 走廊门户被自家拿下之后，关后敌城必须立刻进入可出兵目标——按城池 neighbors 一跳取目标会漏：
// 该关刚变己方被排除，关后城又与该城不相邻，于是「占完阳平关再也打不到长安」。
function corridorState(passId, owner) {
  var s = GS.createInitialState('wei');
  s.passes.forEach(function (p) { p.owner = p.id === passId ? owner : null; });
  return s;
}
var CORRIDOR = [
  { pass: 'yangping', fan: 'shu', from: 'hanzhong', beyond: 'changan' },
  { pass: 'ruxu',     fan: 'wei', from: 'xiapi',    beyond: 'jianye' },
  { pass: 'xiling',   fan: 'shu', from: 'yongan',   beyond: 'jiangling' }
];
CORRIDOR.forEach(function (c) {
  var open = corridorState(c.pass, c.fan), shut = corridorState(c.pass, null);
  var pathOpen = MIL.routeTo(open, c.from, c.beyond, c.fan);
  var optsOpen = MIL.attackOptions(open, c.fan).filter(function (o) { return o.toId === c.beyond; });
  var optsShut = MIL.attackOptions(shut, c.fan).filter(function (o) { return o.toId === c.beyond; });
  var srcs = MIL.sourcesTo(open, c.beyond, c.fan);
  var pn = nameOf(c.pass), cn = nameOf(c.from), bn = nameOf(c.beyond);
  console.log('  ' + pn + ' 归 ' + c.fan + '：' + cn + '→' + bn + ' ' +
    (pathOpen ? MIL.routeDays(pathOpen) + ' 日（' + pathOpen.map(nameOf).join('·') + '）' : '不通') +
    ' ｜ 出兵选项 ' + (optsOpen.length ? optsOpen.map(function (o) { return o.fromName + (o.fromIsPass ? '(关)' : '') + ' ' + o.days + '日'; }).join(' / ') : '空') +
    ' ｜ 未占关时选项 ' + optsShut.length);
  ok(pn + '：占领后 ' + cn + '→' + bn + ' 有走廊路线且途经本关',
    !!pathOpen && pathOpen.indexOf(c.pass) >= 0, pathOpen ? pathOpen.map(nameOf).join('·') : 'null');
  ok(pn + '：占领后 ' + bn + ' 进入可出兵目标集（含从己方城池出发）',
    optsOpen.some(function (o) { return !o.fromIsPass && o.fromId === c.from; }),
    optsOpen.map(function (o) { return o.fromName; }).join(','));
  ok(pn + '：占领后本关自身也是出发节点',
    optsOpen.some(function (o) { return o.fromId === c.pass && o.fromIsPass; }));
  ok(pn + '：未占领时 ' + bn + ' 不出现在出兵目标集（门控仍然成立）', optsShut.length === 0,
    optsShut.map(function (o) { return o.fromName; }).join(','));
  ok(pn + '：反向出发节点集与目标集同源（sourcesTo 含 ' + cn + '，天数一致）',
    srcs.some(function (d) { return d.id === c.from && d.days === MIL.routeDays(pathOpen); }));
});

// ---------------------------------------------------------------- 断言
section('断言 · 决策层与界面层复用同一路网');
var mainSrc = fs.readFileSync(path.join(__dirname, '..', 'js/main.js'), 'utf8');
var aiSrc = fs.readFileSync(path.join(__dirname, '..', 'js/systems/ai.js'), 'utf8');
var uiSrc = fs.readFileSync(path.join(__dirname, '..', 'js/view-ui.js'), 'utf8');
ok('AI 扩张目标取自军事层可达集 attackOptions（Wave 6 起断言指向 systems/ai.js）',
  /MIL\.attackOptions\(state, self\.id\)/.test(aiSrc));
ok('AI 扩张不再按城池一跳 neighbors 取目标（夺关后打不到关后城的根因）',
  aiSrc.indexOf('srcDef.neighbors') < 0 && mainSrc.indexOf('srcDef.neighbors') < 0,
  (aiSrc.indexOf('srcDef.neighbors') >= 0 || mainSrc.indexOf('srcDef.neighbors') >= 0) ? '仍在用' : '已移除');
ok('AI 驰援出发节点走军事层 sourcesTo（不再只扫邻城）',
  /MIL\.sourcesTo\(state, def\.id, self\.id\)/.test(aiSrc));
ok('出兵面板的反向出发节点复用军事层 sourcesTo（不另建遍历）',
  /MIL\.sourcesTo\(GS\.getState\(\), passId, playerId\(\)\)/.test(uiSrc));
ok('目标集与出发节点集已在 Military 导出',
  typeof MIL.attackOptions === 'function' && typeof MIL.sourcesTo === 'function');

// ---------------------------------------------------------------- 断言
section('断言 · 出兵面板分组覆盖全部势力（占关后目标得看得见）');
// 走廊可达只是必要条件：面板按势力分组渲染，敌国分组一旦写死 shu·wu，
// 选蜀开局时所有魏城都落不进任何组——占完阳平关依旧看不见长安（用户报障的真实根因）。
var CFGF = CFG.FACTIONS.map(function (f) { return f.id; });
CFGF.forEach(function (pid) {
  var facs = UI.attackGroups(pid).map(function (g) { return g.fac; });
  var expect = ['own', 'pass'].concat(CFGF.filter(function (id) { return id !== pid; })).concat(['other']);
  ok('玩家=『' + pid + '』的出兵分组 = 己方/关隘/其余两家/其他（不重不漏）',
    facs.join(',') === expect.join(','), facs.join(','));
});
(function () {
  var s = GS.createInitialState('shu');
  s.passes.forEach(function (p) { p.owner = p.id === 'yangping' ? 'shu' : null; });
  var facs = UI.attackGroups('shu').map(function (g) { return g.fac; });
  var orphans = [];
  var hitChangan = false;
  CFG.CITY_DEFS.concat(CFG.PASS_DEFS).forEach(function (n) {
    if (n.id === 'hanzhong') return;
    var path = MIL.routeTo(s, 'hanzhong', n.id, 'shu');
    if (!path) return;                                        // 置灰区另行渲染，不在本断言范围
    var dyn = GD.cityById(n.id), ps = GD.passById(n.id) ? s.passes.filter(function (x) { return x.id === n.id; })[0] : null;
    var mine = GD.passById(n.id) ? (ps && ps.owner === 'shu') : (dyn && dyn.owner === 'shu');
    var fac = mine ? 'own' : (GD.passById(n.id) ? 'pass' : (dyn && dyn.owner ? dyn.owner : 'other'));
    if (facs.indexOf(fac) < 0) orphans.push(n.name + '(' + fac + ')');
    if (n.id === 'changan') hitChangan = true;
  });
  ok('汉中可达目标全部有组可归（无整族凭空消失）', orphans.length === 0, orphans.join(' '));
  ok('玩家=蜀且阳平关归蜀：长安是可达目标且落在魏组', hitChangan && facs.indexOf('wei') >= 0,
    '可达=' + hitChangan + ' 魏组=' + (facs.indexOf('wei') >= 0));
})();
ok('出兵面板分组由势力表派生（不再出现写死的 shu/wu 分组项）',
  /CFG\.FACTIONS\.forEach/.test(uiSrc) && !/\{\s*fac:\s*'shu'/.test(uiSrc) && !/\{\s*fac:\s*'wu'/.test(uiSrc),
  /\{\s*fac:\s*'shu'/.test(uiSrc) ? '仍有写死分组' : '已派生');

console.log('\n----------------------------------------');
console.log('路网审计：' + pass + ' PASS / ' + fail + ' FAIL');
process.exit(fail ? 1 : 0);
