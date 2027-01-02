/**
 * 配置覆盖层（ConfigOverlay）回归：Node 下用假 localStorage 校验
 * 合并 / 持久化 / 类型与派生拒绝 / 原位恢复 / 刷新重载 / 存储失败降级。
 * 用法：node tools/verify-config-editor.js
 */
'use strict';
var fs = require('fs');
var path = require('path');
var root = path.resolve(__dirname, '..');

var pass = 0, fail = 0;
function ok(cond, name) {
  if (cond) { pass++; console.log('  ✅ ' + name); }
  else { fail++; console.log('  ❌ ' + name); }
}
function eq(a, b, name) { ok(a === b, name + '（期望 ' + JSON.stringify(b) + '，实得 ' + JSON.stringify(a) + '）'); }

// 假 localStorage：可切换写入失败
var store = {};
var throwOnWrite = false;
global.localStorage = {
  getItem: function (k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
  setItem: function (k, v) { if (throwOnWrite) throw new Error('quota'); store[k] = String(v); },
  removeItem: function (k) { if (throwOnWrite) throw new Error('quota'); delete store[k]; }
};

function fresh() {
  delete require.cache[require.resolve(path.join(root, 'js/game-config.js'))];
  delete require.cache[require.resolve(path.join(root, 'js/config-overlay.js'))];
  require(path.join(root, 'js/game-config.js'));
  require(path.join(root, 'js/config-overlay.js'));
  return { CFG: global.GameConfig, OV: global.ConfigOverlay };
}

// ---------- 1. 初始状态 ----------
console.log('\n[1] 初始合并与接口');
var m = fresh();
eq(m.CFG.MILITARY.atkPct, 0.45, '原始值未被篡改');
eq(m.OV.count(), 0, '初始覆盖数为 0');
eq(m.OV.canPersist(), true, '存储可用标记');
eq(m.OV.valueOf('ECONOMY.tax.maxRate'), 30, 'valueOf 读当前值');
eq(m.OV.baseValue('ECONOMY.tax.maxRate'), 30, 'baseValue 读原始值');

// ---------- 2. set / 即时生效 / 持久化 ----------
console.log('\n[2] set 写入与即时生效');
var milRef = m.CFG.MILITARY;
var r = m.OV.set('MILITARY.atkPct', 0.6);
ok(r.ok && r.persisted && r.overridden, 'set 成功并持久化');
eq(milRef.atkPct, 0.6, '共享引用即时看到新值');
eq(m.OV.count(), 1, '覆盖数 1');
ok(m.OV.isOverridden('MILITARY.atkPct'), 'isOverridden 标记');
eq(JSON.parse(store[m.OV.KEY])['MILITARY.atkPct'], 0.6, 'localStorage 写入覆盖 JSON');
r = m.OV.set('MILITARY.atkPct', 0.45);
ok(r.ok && !r.overridden && r.persisted, '改回原始值自动取消覆盖');
eq(m.OV.count(), 0, '改回原值后覆盖数归零');
ok(store[m.OV.KEY] === undefined, '无覆盖时移除 localStorage 键');

// ---------- 3. 类型 / 路径 / 派生字段拒绝 ----------
console.log('\n[3] 非法写入拒绝');
ok(!m.OV.set('MILITARY.atkPct', '0.5').ok, '数字字段拒绝字符串');
ok(!m.OV.set('MILITARY.atkPct', true).ok, '数字字段拒绝布尔');
ok(!m.OV.set('MILITARY.atkPct', NaN).ok, '数字字段拒绝 NaN');
ok(!m.OV.set('MILITARY.atkPct', Infinity).ok, '数字字段拒绝 Infinity');
ok(!m.OV.set('MILESTONES.0.text', null).ok, '文本字段拒绝 null');
ok(!m.OV.set('MILITARY', { atkPct: 1 }).ok, '非叶子路径拒绝');
ok(!m.OV.set('NO_SUCH.atkPct', 1).ok, '不存在的路径拒绝');
ok(!m.OV.set('PASS_DEFS.0.connects', 'x').ok, '派生字段 PASS_DEFS.connects 拒绝');
ok(!m.OV.set('TALENT.lords.wei', 'x').ok, '派生字段 TALENT.lords 拒绝');
ok(!m.OV.set('TALENT.nobles.lubu', 'x').ok, '派生字段 TALENT.nobles 拒绝');
eq(m.OV.count(), 0, '非法写入后覆盖数仍为 0');
eq(m.CFG.MILITARY.atkPct, 0.45, '非法写入不改当前配置');

// null 型字段：只接受 null / 字符串
console.log('\n[4] null 字段与布尔字段');
eq(m.CFG.GENERALS[0].home, null, '曹操 home 原为 null');
ok(m.OV.set('GENERALS.0.home', 'luoyang').ok, 'null 字段接受字符串');
ok(!m.OV.set('GENERALS.0.home', 123).ok, 'null 字段拒绝数字');
ok(m.OV.set('GENERALS.0.home', null).ok, 'null 字段可改回 null');
eq(m.OV.count(), 0, '改回 null 后覆盖清零');
ok(m.OV.set('OPS.0.enable', false).ok, '布尔字段可写');
eq(m.CFG.OPS[0].enable, false, '布尔字段生效');
m.OV.resetAll();

// ---------- 5. 单项 reset / resetAll 原位恢复 ----------
console.log('\n[5] reset / resetAll 原位恢复');
m.OV.set('CLOCK.dayMs', 15000);
m.OV.set('ECONOMY.tax.maxRate', 50);
m.OV.set('CITY_DEFS.0.troops', 1);
var city0Ref = m.CFG.CITY_DEFS[0];
var genRef = m.CFG.GENERALS;
r = m.OV.reset('CLOCK.dayMs');
ok(r.ok && r.persisted, '单项 reset 成功');
eq(m.CFG.CLOCK.dayMs, 30000, '单项恢复原始值');
eq(m.OV.count(), 2, '单项恢复后剩 2 项覆盖');
var ra = m.OV.resetAll();
ok(ra.ok && ra.persisted, 'resetAll 成功');
eq(m.OV.count(), 0, 'resetAll 清空覆盖');
eq(m.CFG.CLOCK.dayMs, 30000, 'resetAll 恢复 CLOCK.dayMs');
eq(m.CFG.ECONOMY.tax.maxRate, 30, 'resetAll 恢复 ECONOMY.tax.maxRate');
eq(m.CFG.CITY_DEFS[0].troops, 34000, 'resetAll 恢复城兵初值');
ok(m.CFG.MILITARY === milRef, 'resetAll 保持顶层对象引用不变');
ok(m.CFG.CITY_DEFS[0] === city0Ref, 'resetAll 保持数组项引用不变');
ok(m.CFG.GENERALS === genRef, 'resetAll 保持 GENERALS 引用不变');
ok(store[m.OV.KEY] === undefined, 'resetAll 清掉 localStorage 键');

// ---------- 6. 模拟刷新：覆盖值在启动时自动合并 ----------
console.log('\n[6] 模拟刷新重载');
store[m.OV.KEY] = JSON.stringify({
  'CLOCK.dayMs': 15000,
  'ECONOMY.tax.maxRate': 50,
  'MILITARY.atkPct': 0.5
});
m = fresh();
eq(m.OV.count(), 3, '刷新后覆盖数 3');
eq(m.CFG.CLOCK.dayMs, 15000, '刷新后 CLOCK.dayMs 自动应用');
eq(m.CFG.ECONOMY.tax.maxRate, 50, '刷新后 ECONOMY.tax.maxRate 自动应用');
eq(m.CFG.MILITARY.atkPct, 0.5, '刷新后 MILITARY.atkPct 自动应用');
eq(m.OV.baseValue('CLOCK.dayMs'), 30000, '刷新后 base 仍是原始值');
ok(m.OV.isOverridden('CLOCK.dayMs'), '刷新后覆盖标记保留');

// 非法内容（坏路径 / 类型不符 / 派生字段）启动时忽略，不污染配置
store[m.OV.KEY] = JSON.stringify({
  'MILITARY.atkPct': 'oops',
  'NO_SUCH.flag': 1,
  'PASS_DEFS.0.connects': 'hack',
  'TALENT.lords.wei': 'lubu',
  'ECONOMY.build.cost': 6500
});
m = fresh();
eq(m.OV.count(), 1, '脏存储只保留合法 1 项');
eq(m.CFG.MILITARY.atkPct, 0.45, '类型不符的覆盖被忽略');
eq(m.CFG.PASS_DEFS[0].connects, m.OV.baseValue('PASS_DEFS.0.connects'), '派生字段覆盖被忽略');
eq(m.CFG.TALENT.lords.wei, m.OV.baseValue('TALENT.lords.wei'), 'lords 覆盖被忽略');
eq(m.CFG.ECONOMY.build.cost, 6500, '合法覆盖照常应用');
m.OV.resetAll();

// ---------- 7. 存储写入失败降级 ----------
console.log('\n[7] 存储失败降级');
store = {};
throwOnWrite = true;
m = fresh();
r = m.OV.set('ECONOMY.develop.cost', 9000);
ok(r.ok && !r.persisted, '写入失败仍即时生效，但标记未持久化');
eq(m.CFG.ECONOMY.develop.cost, 9000, '运行中配置已更新');
eq(m.OV.canPersist(), false, 'canPersist 反映失败');
throwOnWrite = false;

// ---------- 8. 构建产物静态断言 ----------
console.log('\n[8] 构建产物与装配');
var html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
ok(html.indexOf('id="configBtn"') >= 0, 'index.html 含配置入口按钮');
ok(html.indexOf('window.ConfigEditor.init()') >= 0, 'DOMContentLoaded 调用 ConfigEditor.init');
// #67 手机端修复：配置绑定须先于 initOrientation（首个 relayout 可能抛错，串行链不能连累配置入口），
// 且 resize() 对 wire() 前的 relayout 有空值守卫（wrapEl 未赋值时直接返回）
ok(html.indexOf('window.ConfigEditor.init();initOrientation()') >= 0,
  '初始化顺序：ConfigEditor.init 先于 initOrientation（#67）');
var mainSrc67 = fs.readFileSync(path.join(root, 'js/main.js'), 'utf8');
ok(/function resize\(\) \{\s*\n\s*if \(!wrapEl\) return;/.test(mainSrc67),
  'resize() 对 wire() 前的 relayout 有 wrapEl 空值守卫（#67）');
ok(html.indexOf('global.ConfigOverlay =') >= 0, 'index.html 内联 ConfigOverlay');
ok(html.indexOf('global.ConfigEditor =') >= 0, 'index.html 内联 ConfigEditor');
var iCfg = html.indexOf('global.GameConfig =');
var iOv = html.indexOf('global.ConfigOverlay =');
var iPa = html.indexOf('global.PixelArt =');
ok(iCfg >= 0 && iOv > iCfg && iPa > iOv, '内联顺序：GameConfig → ConfigOverlay → PixelArt');
var cfgEditorSrc = fs.readFileSync(path.join(root, 'js/config-editor.js'), 'utf8');
ok(cfgEditorSrc.indexOf('cfg-mask') >= 0 && html.indexOf('.cfg-mask') >= 0, '编辑器样式已进入构建产物');
ok(fs.readFileSync(path.join(root, 'js/config-editor.js'), 'utf8').indexOf('OV.isDerived') >= 0, '编辑器过滤派生字段');

// ---------- 9. 字段中文名与说明覆盖 ----------
console.log('\n[9] 字段中文名与说明覆盖（不暴露英文 key）');
delete require.cache[require.resolve(path.join(root, 'js/config-editor.js'))];
require(path.join(root, 'js/config-editor.js'));
var CE = global.ConfigEditor;
var CFG9 = global.GameConfig, OV9 = global.ConfigOverlay;
var leafTotal = 0, missingName = [], missingDesc = [], rawKey = [];
(function walk9(n, p) {
  if (p && OV9.isDerived(p)) return;
  if (n === null || typeof n !== 'object') {
    if (!p) return;
    leafTotal++;
    var d = CE.describe(p);
    var last = p.split('.').pop();
    if (!d.label) missingName.push(p);
    if (!d.desc) missingDesc.push(p);
    if (/^[A-Za-z_]+$/.test(last) && d.label === last) rawKey.push(p);
    return;
  }
  Object.keys(n).forEach(function (k) { walk9(n[k], p ? p + '.' + k : k); });
})(CFG9, '');
ok(leafTotal > 1000, '遍历全部配置叶子（' + leafTotal + ' 项）');
ok(missingName.length === 0, '每个字段都有中文名' + (missingName.length ? '；缺：' + missingName.slice(0, 5).join(', ') : ''));
ok(missingDesc.length === 0, '每个字段都有中文说明' + (missingDesc.length ? '；缺：' + missingDesc.slice(0, 5).join(', ') : ''));
ok(rawKey.length === 0, '英文 key 不直接作为显示名' + (rawKey.length ? '；裸 key：' + rawKey.slice(0, 5).join(', ') : ''));
var src9 = cfgEditorSrc;
ok(src9.indexOf('SEC_META') >= 0 && src9.indexOf('cfg-nav') >= 0, '界面含中文分区元数据与分类导航');
ok(src9.indexOf('cfg-pct') >= 0 && src9.indexOf('cfg-tog') >= 0, '界面含比例预览与开关控件');
ok(src9.indexOf('itemTitle') >= 0 && src9.indexOf('城池编号') >= 0, '实体卡片以中文标题呈现');

// 卡片分组（非叶节点，不含顶级分区）也必须有中文名
var groupRaw = [], groupNoDesc = [];
(function walkG(n, p) {
  if (!p || OV9.isDerived(p)) return;
  if (n === null || typeof n !== 'object') return;
  var parts = p.split('.'), last = parts[parts.length - 1];
  if (parts.length > 1 && /^[A-Za-z_]+$/.test(last)) {
    var dn = CE.describeNode(p);
    if (dn.label === last) groupRaw.push(p);
    if (!dn.desc) groupNoDesc.push(p);
  }
  Object.keys(n).forEach(function (k) { walkG(n[k], p + '.' + k); });
})(CFG9, '');
ok(groupRaw.length === 0, '卡片分组都有中文标题' + (groupRaw.length ? '；缺：' + groupRaw.slice(0, 5).join(', ') : ''));
ok(groupNoDesc.length === 0, '卡片分组都有中文说明' + (groupNoDesc.length ? '；缺：' + groupNoDesc.slice(0, 5).join(', ') : ''));

console.log('\n配置编辑器回归：' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail === 0 ? 0 : 1);
