/**
 * 三国策略游戏 · 存档层（Wave 4 · storage）
 * 依赖：game-config.js（存档参数）、game-state.js（getState / STATE_VERSION）
 * 职责：GameState 的序列化落盘与读回——GameSave.save / load / clear / readMeta / exists。
 *      对外命名空间用 GameSave，避免覆盖浏览器原生 window.Storage 接口。
 *      存档内容只含 { version, savedAt, state }，不含视图与动画状态（DEVELOPMENT-PLAN §3.5）。
 * 存储后端可注入（opts.backend），默认取 window.localStorage；Node 校验时可传内存对象复用同一套逻辑。
 * 定时存档由 prototype.js 按 STORAGE.saveEveryDays 触发；攻城易主/势力覆灭等关键操作在 prototype.checkVictory 内即时存。
 */
(function (global) {
  'use strict';

  var CFG = global.GameConfig;
  var GS = global.GameState;
  if (!CFG || !GS) throw new Error('game-config.js / game-state.js must load first');

  var KEY = CFG.STORAGE.key;
  var LOG_CAP = CFG.STORAGE.saveLogCap;

  var injected = null;                     // Node 校验/特殊环境可注入存储后端（setItem/getItem/removeItem）

  function backend() {
    if (injected) return injected;
    try {
      return (global.window && global.window.localStorage) || null;
    } catch (e) {
      return null;                       // 隐私模式等场景下访问 localStorage 会抛错
    }
  }

  // 只取可序列化字段；日志按运行时窗口截断，避免存档无谓膨胀
  function snapshot(s) {
    var out = {};
    Object.keys(s).forEach(function (k) {
      out[k] = (k === 'log') ? (s.log || []).slice(-LOG_CAP) : s[k];
    });
    return out;
  }

  function save(state) {
    var ls = backend();
    if (!ls) return { ok: false, msg: '当前浏览器不支持本地存档' };
    var s = state || GS.getState();
    if (!s) return { ok: false, msg: '尚未开局，无法存档' };
    var payload = { version: GS.STATE_VERSION, savedAt: Date.now(), state: snapshot(s) };
    try {
      ls.setItem(KEY, JSON.stringify(payload));
    } catch (e) {
      return { ok: false, msg: '存档写入失败：' + (e && e.message ? e.message : e) };
    }
    return { ok: true, msg: '已存档（第 ' + s.clock.day + ' 日）', savedAt: payload.savedAt };
  }

  // 主菜单「继续」入口只读摘要，不整包 parse 后再取几个字段
  function readMeta() {
    var raw = readRaw();
    if (!raw) return null;
    var s = raw.state;
    var player = null;
    if (s && s.factions) {
      for (var i = 0; i < s.factions.length; i++) if (s.factions[i].isPlayer) { player = s.factions[i]; break; }
    }
    return {
      version: raw.version,
      savedAt: raw.savedAt,
      // 版本不符的档 load() 必然拒绝，摘要要如实带出，否则主菜单会拿一个读不出来的旧日数冒充进度
      compatible: raw.version === GS.STATE_VERSION,
      day: s && s.clock ? s.clock.day : 0,
      status: s ? s.status : 'playing',
      playerFactionId: player ? player.id : null,
      playerFactionName: player ? player.name : '—'
    };
  }

  function readRaw() {
    var ls = backend();
    if (!ls) return null;
    var text = null;
    try {
      text = ls.getItem(KEY);
    } catch (e) {
      return null;
    }
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch (e) {
      return null;
    }
  }

  /**
   * 读档：版本不符或结构不完整返回 { ok:false, reason:'incompatible'|'missing', msg }，不改运行状态。
   */
  function load() {
    var raw = readRaw();
    if (!raw) return { ok: false, reason: 'missing', msg: '没有找到存档' };
    if (raw.version !== GS.STATE_VERSION) {
      return {
        ok: false, reason: 'incompatible',
        msg: '存档版本 v' + raw.version + ' 与当前 v' + GS.STATE_VERSION + ' 不兼容，请重新开始'
      };
    }
    var s = GS.restoreState(raw.state);
    if (!s) return { ok: false, reason: 'incompatible', msg: '存档数据不完整，无法读取' };
    return { ok: true, state: s, msg: '已读取存档（' + (s.clock.day) + ' 日）' };
  }

  function clear() {
    var ls = backend();
    if (!ls) return { ok: false, msg: '当前浏览器不支持本地存档' };
    try {
      ls.removeItem(KEY);
    } catch (e) {
      return { ok: false, msg: '删除存档失败' };
    }
    return { ok: true, msg: '存档已删除' };
  }

  global.GameSave = {
    KEY: KEY,
    save: save,
    load: load,
    clear: clear,
    readMeta: readMeta,
    exists: function () { return !!readRaw(); },
    setBackend: function (ls) { injected = ls || null; }
  };
})(typeof window !== 'undefined' ? window : global);
