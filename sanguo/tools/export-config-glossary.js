/**
 * 三分天下 · 配置字段中文对照表导出（tools/export-config-glossary.js）
 * ---------------------------------------------------------------------------
 * 作用：读取 game-config.js 的全量叶子字段与 config-editor.js 的中文名/说明元数据，
 *       导出 spec/CONFIG-GLOSSARY.md（分组阅读）与 spec/CONFIG-GLOSSARY.csv（表格筛选）。
 * 用法：node tools/export-config-glossary.js
 * 约束：只读配置，不改任何运行时文件；派生字段（PASS_DEFS.connects / TALENT.lords /
 *       TALENT.nobles）与编辑器一致，不计入对照表。
 */
'use strict';

var fs = require('fs');
var path = require('path');
var root = path.join(__dirname, '..');

// 模拟浏览器环境加载配置与编辑器（Node 下无 localStorage 时覆盖层自动跳过持久化）
global.localStorage = { getItem: function () { return null; }, setItem: function () {}, removeItem: function () {} };
require(path.join(root, 'js/game-config.js'));
require(path.join(root, 'js/config-overlay.js'));
require(path.join(root, 'js/config-editor.js'));

var CFG = global.GameConfig;
var OV = global.ConfigOverlay;
var CE = global.ConfigEditor;

// 与 config-editor.js 保持一致的分区信息（仅用于对照表表头，不参与运行时逻辑）
var NAV_GROUPS = [
  { title: '版图', keys: ['WORLD', 'CITY_DEFS', 'PASS_DEFS', 'TERRAIN'] },
  { title: '势力', keys: ['FACTIONS', 'STARTING', 'MILESTONES', 'VICTORY'] },
  { title: '人才', keys: ['GENERALS', 'TALENT', 'DIPLOMACY'] },
  { title: '内政', keys: ['ECONOMY', 'PRODUCTION', 'DECREE'] },
  { title: '军事', keys: ['MILITARY', 'SIEGE'] },
  { title: '天下', keys: ['EVENTS', 'AI', 'CLOCK'] },
  { title: '系统', keys: ['FX', 'OPS', 'STORAGE', 'WAVE_TEXT'] }
];

var MODE_TEXT = {
  instant: '即时生效',
  refresh: '需刷新页面',
  newgame: '重新开局生效',
  partial: '部分需刷新'
};

// 从 config-editor.js 源码中读取 SEC_META / MODE（避免在工具里复制一份中文标题）
var editorSrc = fs.readFileSync(path.join(root, 'js/config-editor.js'), 'utf8');
function readObjFromSource(name, stopPattern) {
  var i = editorSrc.indexOf('var ' + name + ' = {');
  if (i < 0) return {};
  var j = editorSrc.indexOf('};', i);
  var body = editorSrc.slice(i + ('var ' + name + ' = ').length, j + 1);
  return Function('"use strict"; return (' + body + ');')();
}
var SEC_META = readObjFromSource('SEC_META');
var MODE = readObjFromSource('MODE');

function escCell(s) {
  return String(s == null ? '' : s).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

function fmtVal(v) {
  if (v === null) return '（空）';
  if (typeof v === 'boolean') return v ? '开启' : '关闭';
  if (v === '') return '（空串）';
  return String(v);
}

function normPath(p) {
  return String(p).replace(/\.\d+/g, '.$');
}

// 实体标题（与编辑器卡片标题同口径，用于「所属对象」列）
function itemTitle(parentNorm, item, idx) {
  if (item === null || typeof item !== 'object') return String(item);
  var fLabel = function (id) {
    if (id === 'other') return '在野';
    var hit = null;
    CFG.FACTIONS.forEach(function (f) { if (f.id === id) hit = f.name; });
    return hit || String(id || '');
  };
  var cName = function (id) {
    var hit = null;
    CFG.CITY_DEFS.forEach(function (c) { if (c.id === id) hit = c.name; });
    return hit || String(id || '');
  };
  switch (parentNorm) {
    case 'CITY_DEFS': return item.name || item.id || ('第 ' + (idx + 1) + ' 城');
    case 'PASS_DEFS': return item.name || item.id || ('第 ' + (idx + 1) + ' 关');
    case 'FACTIONS': return item.name || item.id || ('第 ' + (idx + 1) + ' 方');
    case 'MILESTONES': return item.text || item.id || ('第 ' + (idx + 1) + ' 项');
    case 'GENERALS': return item.name || item.id || ('第 ' + (idx + 1) + ' 将');
    case 'TALENT.goldTiers': return '第 ' + (idx + 1) + ' 档（五维 ≥ ' + item.sum + '）';
    case 'ECONOMY.build.catalog': return item.type || ('建筑 ' + (idx + 1));
    case 'MILITARY.defend.tiers': return item.label || item.id || ('第 ' + (idx + 1) + ' 档');
    case 'EVENTS.defs': return item.name || item.id || ('事件 ' + (idx + 1));
    case 'EVENTS.defs.$.options': return '选项 ' + (idx + 1) + (item.text ? '（' + item.text + '）' : '');
    case 'EVENTS.defs.$.options.$.mods': {
      var k = item.kind === 'gold' ? '金币' : item.kind === 'food' ? '粮草' : item.kind;
      return k + ' ×' + item.factor + '（' + (item.days || 0) + ' 日）';
    }
    case 'OPS': return item.label || item.type || ('第 ' + (idx + 1) + ' 项');
    default: break;
  }
  return item.name || item.label || item.text || item.type || item.id || ('第 ' + (idx + 1) + ' 项');
}

// 遍历全部叶子
var rows = [];
var secOrder = [];
var secSeen = {};
var groupsSeen = {};

NAV_GROUPS.forEach(function (g) {
  groupsSeen[g.title] = g.keys.filter(function (k) { return Object.prototype.hasOwnProperty.call(CFG, k); });
  groupsSeen[g.title].forEach(function (k) {
    if (!secSeen[k]) { secSeen[k] = true; secOrder.push(k); }
  });
});
Object.keys(CFG).forEach(function (k) {
  if (!secSeen[k]) { secSeen[k] = true; secOrder.push(k); }
});

function walk(node, p, stack, secKey) {
  if (p && OV.isDerived(p)) return;
  if (node === null || typeof node !== 'object') {
    if (!p) return;
    var m = CE.describe(p);
    var sec = SEC_META[secKey] || { title: secKey, desc: '' };
    var mode = MODE[secKey] || 'instant';
    rows.push({
      sec: secKey,
      secTitle: sec.title || secKey,
      secDesc: sec.desc || '',
      mode: MODE_TEXT[mode] || mode,
      owner: stack.filter(Boolean).join(' · '),
      label: m.label,
      path: p,
      np: normPath(p),
      value: fmtVal(OV.baseValue(p)),
      desc: m.desc || ''
    });
    return;
  }
  if (Array.isArray(node)) {
    node.forEach(function (item, idx) {
      var cp = p + '.' + idx;
      if (OV.isDerived(cp)) return;
      if (item !== null && typeof item === 'object' && !Array.isArray(item)) {
        stack.push(itemTitle(normPath(p), item, idx));
        walk(item, cp, stack, secKey);
        stack.pop();
      } else if (Array.isArray(item)) {
        // 坐标点等「数组套数组」：补上所属分组与格号，如「黄河走向 · 第 1 格」
        var gn = CE.describeNode(p).label;
        stack.push((gn && gn !== p ? gn : '') + ' · 第 ' + (idx + 1) + ' 格');
        walk(item, cp, stack, secKey);
        stack.pop();
      } else {
        walk(item, cp, stack, secKey);
      }
    });
    return;
  }
  Object.keys(node).forEach(function (k) {
    walk(node[k], p ? p + '.' + k : k, stack, secKey);
  });
}

secOrder.forEach(function (secKey) {
  var node = CFG[secKey];
  if (node === null || typeof node !== 'object') {
    if (!OV.isDerived(secKey)) walk(node, secKey, [], secKey);
  } else {
    walk(node, secKey, [], secKey);
  }
});

// 序号（全局）
rows.forEach(function (r, i) { r.no = i + 1; });

// 缺中文名或说明直接失败，避免静默导出裸 key
var noName = rows.filter(function (r) { return !r.label; });
var noDesc = rows.filter(function (r) { return !r.desc; });
if (noName.length || noDesc.length) {
  console.error('导出失败：存在缺少中文名/说明的字段');
  noName.slice(0, 10).forEach(function (r) { console.error('  缺中文名：' + r.path); });
  noDesc.slice(0, 10).forEach(function (r) { console.error('  缺说明：' + r.path); });
  process.exit(1);
}

// ---------- 生成 CSV ----------
var csvHead = ['序号', '分类', '分区', '分区键', '生效时机', '所属对象', '字段中文名', '配置路径', '归一化路径', '当前值', '说明'];
function csvCell(s) {
  s = String(s == null ? '' : s);
  if (/[",\r\n]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
  return s;
}
var csvLines = [csvHead.map(csvCell).join(',')];
var groupOfSec = {};
NAV_GROUPS.forEach(function (g) {
  g.keys.forEach(function (k) { groupOfSec[k] = g.title; });
});
rows.forEach(function (r) {
  csvLines.push([
    r.no,
    groupOfSec[r.sec] || '其他',
    r.secTitle,
    r.sec,
    r.mode,
    r.owner || '—',
    r.label,
    r.path,
    r.np,
    r.value,
    r.desc
  ].map(csvCell).join(','));
});
var csvPath = path.join(root, 'spec/CONFIG-GLOSSARY.csv');
fs.writeFileSync(csvPath, '\ufeff' + csvLines.join('\r\n') + '\r\n', 'utf8');

// ---------- 生成 Markdown ----------
var md = [];
md.push('# 《三分天下》配置字段中文对照表');
md.push('');
md.push('> 由 `tools/export-config-glossary.js` 自动生成，请勿手改；修改配置或中文名后重新执行 `node tools/export-config-glossary.js`。');
md.push('>');
md.push('> - 配置源：`js/game-config.js`（`GameConfig`）；中文名与说明：`js/config-editor.js`（`PATH_META` / `KEY_META` / `SEC_META`）。');
md.push('> - 共 **' + rows.length + '** 个可编辑字段（叶子），按调参台左侧「分类 → 分区」顺序排列；派生的 `PASS_DEFS[].connects`、`TALENT.lords`、`TALENT.nobles` 不展示、不收录。');
md.push('> - 同名字段的「配置路径」列是带下标的**真实路径**（可直接作为 `ConfigOverlay.set(path, value)` 的参数或导出 JSON 的键）；「所属对象」用于区分同一模板下的具体城池、武将、事件等。');
md.push('> - 「生效时机」与调参台一致：即时生效 / 部分需刷新 / 需刷新页面 / 重新开局生效。');
md.push('> - 配套 CSV（可 Excel 直接打开筛选）：`spec/CONFIG-GLOSSARY.csv`。');
md.push('');

// 总览表
md.push('## 总览');
md.push('');
md.push('| 分类 | 分区 | 分区键 | 生效时机 | 字段数 |');
md.push('| --- | --- | --- | --- | ---: |');
secOrder.forEach(function (secKey) {
  var list = rows.filter(function (r) { return r.sec === secKey; });
  var sec = SEC_META[secKey] || { title: secKey };
  md.push('| ' + (groupOfSec[secKey] || '其他') + ' | ' + escCell(sec.title || secKey) + ' | `' + secKey + '` | ' +
    (MODE_TEXT[MODE[secKey] || 'instant']) + ' | ' + list.length + ' |');
});
md.push('| **合计** |  |  |  | **' + rows.length + '** |');
md.push('');

// 各分类 / 分区明细
NAV_GROUPS.forEach(function (g) {
  var keys = (groupsSeen[g.title] || []).filter(function (k) { return secSeen[k]; });
  if (!keys.length) return;
  md.push('## ' + g.title);
  md.push('');
  keys.forEach(function (secKey) {
    var list = rows.filter(function (r) { return r.sec === secKey; });
    if (!list.length) return;
    var sec = SEC_META[secKey] || { title: secKey, icon: '设', desc: '' };
    var mode = MODE_TEXT[MODE[secKey] || 'instant'];
    md.push('### ' + sec.title + ' · `' + secKey + '`（' + list.length + ' 项 · ' + mode + '）');
    md.push('');
    if (sec.desc) { md.push('> ' + sec.desc); md.push(''); }
    md.push('| # | 所属对象 | 字段中文名 | 配置路径 | 当前值 | 说明 |');
    md.push('| ---: | --- | --- | --- | --- | --- |');
    list.forEach(function (r) {
      md.push('| ' + r.no + ' | ' + escCell(r.owner || '—') + ' | ' + escCell(r.label) + ' | `' + r.path + '` | ' +
        escCell(r.value) + ' | ' + escCell(r.desc) + ' |');
    });
    md.push('');
  });
});

// 其他（如有）
var rest = secOrder.filter(function (k) { return !groupOfSec[k]; });
if (rest.length) {
  md.push('## 其他');
  md.push('');
  rest.forEach(function (secKey) {
    var list = rows.filter(function (r) { return r.sec === secKey; });
    if (!list.length) return;
    md.push('### `' + secKey + '`（' + list.length + ' 项）');
    md.push('');
    md.push('| # | 所属对象 | 字段中文名 | 配置路径 | 当前值 | 说明 |');
    md.push('| ---: | --- | --- | --- | --- | --- |');
    list.forEach(function (r) {
      md.push('| ' + r.no + ' | ' + escCell(r.owner || '—') + ' | ' + escCell(r.label) + ' | `' + r.path + '` | ' +
        escCell(r.value) + ' | ' + escCell(r.desc) + ' |');
    });
    md.push('');
  });
}

var mdPath = path.join(root, 'spec/CONFIG-GLOSSARY.md');
fs.writeFileSync(mdPath, md.join('\n'), 'utf8');

console.log('配置字段对照表已生成');
console.log('  字段总数：' + rows.length);
console.log('  分区数：' + secOrder.length);
console.log('  Markdown：' + path.relative(process.cwd(), mdPath) + '（' + fs.statSync(mdPath).size + ' bytes）');
console.log('  CSV：' + path.relative(process.cwd(), csvPath) + '（' + fs.statSync(csvPath).size + ' bytes）');
