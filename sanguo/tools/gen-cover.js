/**
 * 生成 flea-game 首页用的三国封面图（亮/暗两套 SVG），零依赖。
 * 设计原则：与游戏内 16 色像素板同源——城池/旗帜用固定像素色板，
 * 只有天空/远景/草地随明暗主题切换（对齐游戏"像素素材固定色板"规范）。
 * 20×20 逻辑网格，每格 16px → 320×320，shape-rendering=crispEdges 保硬边。
 * 同时打印 ASCII 预览，便于核对剪影。
 * 用法：node tools/gen-cover.js （在 sanguo/ 目录下执行）
 */
'use strict';
var fs = require('fs');
var path = require('path');
var root = path.resolve(__dirname, '..');

var N = 20;          // 网格边长
var CELL = 16;       // 每格像素

// 两套主题调色板（key → hex）。城池/旗帜键名一致、色值大多相同。
var THEMES = {
  light: {
    sky: '#dbe9ef', sun: '#f0c419', cloud: '#f7f4e8',
    mtn: '#727a6b', snow: '#f7f4e8',
    ink: '#1b1b29', roof: '#b5402c', eave: '#e8793c', gold: '#c99a5b',
    wall: '#d8c98a', brick: '#a3a86b', doorDark: '#2f2b45', doorWood: '#8a5a3b',
    grass: '#6d9f4f', grassDk: '#356b46', road: '#d8c98a',
    river: '#5fa8c4', riverDk: '#2f6d94',
    wei: '#2f6d94', shu: '#356b46', wu: '#b5402c'
  },
  dark: {
    sky: '#232a40', sun: '#e8e2c0', cloud: '#b9bed6',
    mtn: '#4a4a63', snow: '#c9cbe0',
    ink: '#0e0e18', roof: '#c24730', eave: '#ef8a4c', gold: '#d9ac6e',
    wall: '#e0d09a', brick: '#b09a63', doorDark: '#1b1b29', doorWood: '#9a6642',
    grass: '#3a6b48', grassDk: '#274b34', road: '#c9b986',
    river: '#4a90b8', riverDk: '#2f6d94',
    wei: '#4a90c4', shu: '#4f9a63', wu: '#d9543c'
  }
};

// ASCII 预览字符（每色一个符号）
var CHAR = {
  sky: ' ', sun: '*', cloud: 'o', mtn: 'm', snow: '^',
  ink: '#', roof: 'R', eave: 'e', gold: 'G', wall: 'S', brick: 's',
  doorDark: 'D', doorWood: 'w', grass: 'g', grassDk: 'f', road: '.',
  river: '~', riverDk: 'z', wei: 'B', shu: 'V', wu: 'W'
};

function makeGrid() {
  var g = [];
  for (var y = 0; y < N; y++) { g.push([]); for (var x = 0; x < N; x++) g[y].push('sky'); }
  return g;
}
function set(g, x, y, c) { if (x >= 0 && x < N && y >= 0 && y < N) g[y][x] = c; }
function rect(g, x, y, w, h, c) {
  for (var j = y; j < y + h; j++) for (var i = x; i < x + w; i++) set(g, i, j, c);
}
// 像素三角山峰：顶点(cx,top)，底半宽 half，向下扩张到 base 行
function peak(g, cx, top, half, base, body, cap) {
  for (var y = top; y <= base; y++) {
    var t = (y - top) / Math.max(1, base - top);
    var w = Math.max(0, Math.round(half * t));
    for (var x = cx - w; x <= cx + w; x++) set(g, x, y, (y - top <= 1) ? cap : body);
  }
}

// 共用几何构图
function draw() {
  var g = makeGrid();

  // 天空整块（底色）
  // 太阳/月亮（右上，错开吴旗）
  rect(g, 17, 1, 2, 1, 'sun');
  rect(g, 16, 2, 4, 1, 'sun');
  rect(g, 17, 3, 2, 1, 'sun');
  // 云（左上）
  rect(g, 1, 3, 4, 1, 'cloud'); set(g, 2, 2, 'cloud'); set(g, 3, 2, 'cloud');

  // 远山雪峰（左右靠边，不压城楼；城池后画会盖住靠内的山脚）
  peak(g, 1, 7, 3, 11, 'mtn', 'snow');
  peak(g, 18, 7, 3, 11, 'mtn', 'snow');

  // 城池中央（col3..16, row6..16）——重檐城楼 + 城墙 + 拱门
  // 金顶脊饰
  rect(g, 9, 5, 2, 1, 'gold');
  // 上层檐（朱红 + 橙边）
  rect(g, 7, 6, 6, 1, 'eave');
  rect(g, 8, 7, 4, 1, 'roof');
  // 城楼身（朱红墙体 + 墨窗）
  rect(g, 6, 8, 8, 3, 'roof');
  set(g, 8, 9, 'ink'); set(g, 13, 9, 'ink');
  rect(g, 10, 9, 2, 2, 'doorDark'); // 楼窗
  // 下层檐
  rect(g, 5, 11, 10, 1, 'eave');
  // 城墙（沙色 + 砖纹 + 雉堞）
  rect(g, 4, 12, 12, 5, 'wall');
  for (var bx = 5; bx <= 14; bx += 3) { set(g, bx, 13, 'brick'); set(g, bx + 1, 15, 'brick'); }
  // 雉堞齿（城墙顶）
  for (var tx = 4; tx <= 15; tx += 2) set(g, tx, 12, 'ink');
  // 两侧角楼立柱
  rect(g, 4, 8, 1, 4, 'roof'); rect(g, 15, 8, 1, 4, 'roof');
  // 拱形城门洞 + 木门
  rect(g, 9, 13, 2, 4, 'doorDark');
  rect(g, 9, 14, 2, 3, 'doorWood');
  set(g, 10, 16, 'doorDark');
  // 城墙下墨线（立体感）
  rect(g, 4, 17, 12, 1, 'ink');

  // 三色旗（插在城楼两角楼与中央金顶）
  // 魏（蓝）左
  rect(g, 4, 5, 1, 4, 'ink'); rect(g, 5, 5, 2, 2, 'wei');
  // 蜀（深绿）中
  rect(g, 9, 3, 1, 3, 'ink'); rect(g, 10, 3, 2, 2, 'shu');
  // 吴（朱红）右
  rect(g, 15, 5, 1, 4, 'ink'); rect(g, 16, 5, 2, 2, 'wu');

  // 前景草地（row18-19）
  rect(g, 0, 18, 20, 2, 'grass');
  for (var q = 0; q < 20; q += 3) set(g, q, 19, 'grassDk');
  // 道路（城门正下方）
  rect(g, 9, 18, 2, 2, 'road');
  // 河流（左下斜向入画）
  rect(g, 0, 18, 4, 1, 'river');
  rect(g, 5, 19, 5, 1, 'riverDk');
  rect(g, 0, 19, 3, 1, 'river');
  rect(g, 14, 19, 4, 1, 'river');

  return g;
}

function ascii(g) {
  var out = [];
  for (var y = 0; y < N; y++) {
    var line = '';
    for (var x = 0; x < N; x++) line += CHAR[g[y][x]] || '?';
    out.push(line);
  }
  return out.join('\n');
}

function svg(g, pal) {
  // 逐行合并同色连续像素
  var rects = [];
  for (var y = 0; y < N; y++) {
    var x = 0;
    while (x < N) {
      var c = g[y][x], run = 1;
      while (x + run < N && g[y][x + run] === c) run++;
      if (c !== 'sky') rects.push(
        '<rect x="' + (x * CELL) + '" y="' + (y * CELL) + '" width="' + (run * CELL) +
        '" height="' + CELL + '" fill="' + pal[c] + '"/>');
      x += run;
    }
  }
  return '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="320" viewBox="0 0 320 320" shape-rendering="crispEdges">\n' +
    '  <defs><clipPath id="round"><rect width="320" height="320" rx="28"/></clipPath></defs>\n' +
    '  <g clip-path="url(#round)">\n' +
    '    <rect width="320" height="320" fill="' + pal.sky + '"/>\n' +
    '    ' + rects.join('\n    ') + '\n' +
    '  </g>\n' +
    '</svg>\n';
}

var g = draw();
console.log('=== 构图 ASCII 预览（亮/暗共用几何）===');
console.log(ascii(g));
console.log('');
var imageDir = path.resolve(root, '..', 'assets', 'images');
['light', 'dark'].forEach(function (name) {
  var file = path.join(imageDir, name === 'light' ? 'sanguo.svg' : 'sanguo-dark.svg');
  fs.writeFileSync(file, svg(g, THEMES[name]), 'utf8');
  console.log('wrote', path.relative(process.cwd(), file));
});
