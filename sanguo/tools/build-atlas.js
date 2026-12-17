/**
 * 像素图集构建器（零依赖）
 * 输入：pixel-art.js（26 sprite）+ pixel-anim.js（12 动画帧）
 * 输出：assets/atlas.png（网格图集）+ assets/atlas.json（帧坐标表）
 * 用法：node tools/build-atlas.js
 *
 * PNG 编码手写实现：IHDR + IDAT(zlib deflate) + IEND，逐行 filter=0。
 */
'use strict';
var fs = require('fs');
var path = require('path');
var zlib = require('zlib');

var ROOT = path.resolve(__dirname, '..');
global.window = global;
require(path.join(ROOT, 'js', 'pixel-art.js'));
require(path.join(ROOT, 'js', 'pixel-anim.js'));
var PA = global.PixelArt;
var AN = global.PixelAnim;

var CELL = 16;
var COLS = 10;
var FACTION = process.env.ATLAS_FACTION || 'wei';

// 收集所有帧：静态 + 动画帧（命名 key#frame）
var frames = [];
Object.keys(PA.SPRITES).forEach(function (key) {
  frames.push({ name: key, rows: PA.SPRITES[key] });
});
Object.keys(AN.ANIMS).forEach(function (key) {
  AN.ANIMS[key].frames.forEach(function (rows, i) {
    frames.push({ name: key + '#' + i, rows: rows });
  });
});

var ROWS = Math.ceil(frames.length / COLS);
var W = COLS * CELL;
var H = ROWS * CELL;

// RGBA 画布，透明底
var pixels = Buffer.alloc(W * H * 4, 0);
var fc = PA.factionColors(FACTION);

function hexToRgb(hex) {
  return [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16)
  ];
}
function colorOf(ch) {
  if (ch === '.') return null;
  if (ch === 'K') return hexToRgb(PA.PALETTE['0']);
  if (fc[ch]) return hexToRgb(fc[ch]);
  return PA.PALETTE[ch] ? hexToRgb(PA.PALETTE[ch]) : null;
}

var index = {};
frames.forEach(function (f, idx) {
  var cx = (idx % COLS) * CELL;
  var cy = Math.floor(idx / COLS) * CELL;
  index[f.name] = { x: cx, y: cy, w: CELL, h: CELL };
  for (var y = 0; y < CELL; y++) {
    for (var x = 0; x < CELL; x++) {
      var rgb = colorOf(f.rows[y][x]);
      if (!rgb) continue;
      var px = cx + x, py = cy + y;
      var off = (py * W + px) * 4;
      pixels[off] = rgb[0];
      pixels[off + 1] = rgb[1];
      pixels[off + 2] = rgb[2];
      pixels[off + 3] = 255;
    }
  }
});

// ---- PNG 编码 ----
var CRC_TABLE = (function () {
  var t = new Int32Array(256);
  for (var n = 0; n < 256; n++) {
    var c = n;
    for (var k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c;
  }
  return t;
})();
function crc32(buf) {
  var c = 0xFFFFFFFF;
  for (var i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}
function chunk(type, data) {
  var len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  var typeBuf = Buffer.from(type, 'ascii');
  var crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}
var ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(W, 0);
ihdr.writeUInt32BE(H, 4);
ihdr[8] = 8;   // bit depth
ihdr[9] = 6;   // RGBA
ihdr[10] = 0;  // compression
ihdr[11] = 0;  // filter
ihdr[12] = 0;  // interlace

// 每行前加 filter byte 0
var raw = Buffer.alloc((W * 4 + 1) * H);
for (var y = 0; y < H; y++) {
  raw[y * (W * 4 + 1)] = 0;
  pixels.copy(raw, y * (W * 4 + 1) + 1, y * W * 4, (y + 1) * W * 4);
}
var png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk('IHDR', ihdr),
  chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
  chunk('IEND', Buffer.alloc(0))
]);

var pngPath = path.join(ROOT, 'assets', 'atlas.png');
var jsonPath = path.join(ROOT, 'assets', 'atlas.json');
var atlasData = {
  meta: {
    generated: new Date().toISOString(),
    cell: CELL, cols: COLS, rows: ROWS,
    width: W, height: H, faction: FACTION,
    frames: frames.length,
    palette: PA.PALETTE, factions: PA.FACTIONS,
    animations: Object.keys(AN.ANIMS).map(function (k) {
      return { key: k, fps: AN.ANIMS[k].fps, loop: AN.ANIMS[k].loop, frames: AN.ANIMS[k].frames.length };
    })
  },
  frames: index
};
var jsonText = JSON.stringify(atlasData, null, 2);
fs.writeFileSync(pngPath, png);
fs.writeFileSync(jsonPath, jsonText);

// 同步数据脚本：验证页用 <script> 加载，避免 fetch 异步竞态
var jsPath = path.join(ROOT, 'assets', 'atlas-data.js');
fs.writeFileSync(jsPath, 'window.ATLAS = ' + JSON.stringify(atlasData) + ';\n');

console.log('atlas:', W + 'x' + H, '| frames:', frames.length, '| faction:', FACTION);
console.log('png:', pngPath, png.length + ' bytes');
console.log('json:', jsonPath);
console.log('js:', jsPath);
