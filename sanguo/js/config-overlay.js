/**
 * 三分天下 · 配置覆盖层（ConfigOverlay）
 * ---------------------------------------------------------------------------
 * 依赖：game-config.js（必须紧随其后、在其他模块之前加载）。
 * 职责：
 *   - 启动时把浏览器本地保存的覆盖值（localStorage）深合并进 GameConfig，
 *     让在线编辑器的改动刷新页面 / 重新打开后仍生效；
 *   - 为在线编辑器（config-editor.js）提供 set / reset / resetAll / exportJSON /
 *     baseValue / valueOf / isOverridden 等接口；
 *   - 保留原始配置快照（base）用于判断「是否被覆盖」和单项恢复。
 * 约束：
 *   - 只改叶子值（数字 / 字符串 / 布尔 / null），不增删结构、不改对象引用，
 *     各模块持有的 CFG.* 共享引用因此能即时看到改动；
 *   - 派生字段（PASS_DEFS[].connects、TALENT.lords、TALENT.nobles）不接受覆盖；
 *   - 本文件无 DOM 依赖，可在 Node 中 require 做逻辑校验（localStorage 缺失时跳过持久化）。
 */
(function (global) {
  'use strict';

  var CFG = global.GameConfig;
  if (!CFG) throw new Error('game-config.js must load first');

  var KEY = 'sanguo-config-overrides-v1';
  var base = JSON.parse(JSON.stringify(CFG));   // 游戏原始值快照
  var overrides = {};                           // 仅存与原始值不同的叶子：path → value
  var canStore = true;

  function isLeaf(v) { return v === null || typeof v !== 'object'; }
  function isDerived(path) {
    return /^PASS_DEFS\.\d+\.connects$/.test(path) || /^TALENT\.(lords|nobles)(\.|$)/.test(path);
  }
  function getAt(obj, path) {
    var ks = String(path).split('.'), cur = obj;
    for (var i = 0; i < ks.length; i++) {
      if (cur === null || typeof cur !== 'object') return undefined;
      cur = cur[ks[i]];
    }
    return cur;
  }
  function setAt(obj, path, val) {
    var ks = String(path).split('.'), cur = obj;
    for (var i = 0; i < ks.length - 1; i++) {
      if (cur === null || typeof cur !== 'object') return false;
      cur = cur[ks[i]];
    }
    cur[ks[ks.length - 1]] = val;
    return true;
  }
  function typeOk(baseVal, val) {
    if (baseVal === null) return val === null || typeof val === 'string';
    if (typeof baseVal === 'number') return typeof val === 'number' && isFinite(val);
    if (typeof baseVal === 'boolean') return typeof val === 'boolean';
    if (typeof baseVal === 'string') return typeof val === 'string';
    return false;
  }
  function hasStored() {
    return typeof localStorage !== 'undefined' && localStorage !== null;
  }
  function readStore() {
    if (!hasStored()) return {};
    try {
      var raw = localStorage.getItem(KEY);
      if (!raw) return {};
      var o = JSON.parse(raw);
      return (o && typeof o === 'object' && !Array.isArray(o)) ? o : {};
    } catch (e) {
      canStore = false;
      return {};
    }
  }
  function writeStore() {
    if (!hasStored()) { canStore = false; return false; }
    try {
      if (Object.keys(overrides).length === 0) localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, JSON.stringify(overrides));
      canStore = true;
      return true;
    } catch (e) {
      canStore = false;
      return false;
    }
  }

  // 启动即合并：非法路径 / 派生字段 / 类型不符的旧覆盖一律忽略，不污染当前配置
  function boot() {
    var saved = readStore();
    Object.keys(saved).forEach(function (path) {
      if (isDerived(path)) return;
      var b = getAt(base, path);
      if (b === undefined || !isLeaf(b)) return;
      if (!typeOk(b, saved[path])) return;
      overrides[path] = saved[path];
      setAt(CFG, path, saved[path]);
    });
  }

  // 逐叶原位恢复（不替换对象引用，各模块持有的 CFG.* 共享引用仍指向同一对象）
  function restoreInto(target, src) {
    if (Array.isArray(src)) {
      for (var i = 0; i < src.length; i++) {
        if (src[i] !== null && typeof src[i] === 'object' && target[i] !== null && typeof target[i] === 'object') {
          restoreInto(target[i], src[i]);
        } else {
          target[i] = src[i];
        }
      }
      target.length = src.length;
      return;
    }
    Object.keys(src).forEach(function (k) {
      var sv = src[k];
      if (sv !== null && typeof sv === 'object' && target[k] !== null && typeof target[k] === 'object') {
        restoreInto(target[k], sv);
      } else {
        target[k] = sv;
      }
    });
  }

  function set(path, value) {
    if (isDerived(path)) return { ok: false, msg: '派生字段不可覆盖' };
    var baseVal = getAt(base, path);
    if (baseVal === undefined) return { ok: false, msg: '配置项不存在' };
    if (!isLeaf(baseVal)) return { ok: false, msg: '只能编辑叶子值' };
    if (!typeOk(baseVal, value)) return { ok: false, msg: '值与原始类型不符' };
    setAt(CFG, path, value);
    if (value === baseVal) delete overrides[path];
    else overrides[path] = value;
    var persisted = writeStore();
    return { ok: true, persisted: persisted, overridden: value !== baseVal, value: value };
  }

  function reset(path) {
    var baseVal = getAt(base, path);
    if (baseVal === undefined) return { ok: false, msg: '配置项不存在' };
    setAt(CFG, path, baseVal);
    delete overrides[path];
    var persisted = writeStore();
    return { ok: true, persisted: persisted, value: baseVal };
  }

  function resetAll() {
    restoreInto(CFG, base);
    overrides = {};
    var persisted = writeStore();
    return { ok: true, persisted: persisted };
  }

  boot();

  global.ConfigOverlay = {
    KEY: KEY,
    isDerived: isDerived,
    baseValue: function (path) { return getAt(base, path); },
    valueOf: function (path) { return getAt(CFG, path); },
    isOverridden: function (path) { return Object.prototype.hasOwnProperty.call(overrides, path); },
    count: function () { return Object.keys(overrides).length; },
    list: function () { return JSON.parse(JSON.stringify(overrides)); },
    exportJSON: function () { return JSON.stringify(overrides, null, 2); },
    canPersist: function () { return canStore; },
    set: set,
    reset: reset,
    resetAll: resetAll
  };
})(typeof window !== 'undefined' ? window : global);
