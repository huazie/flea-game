/* 反恐突袭 v3 刀4 - 设置与战绩：持久化到 localStorage（cs_settings / cs_stats），跨局生效
 * 设置项：灵敏度（0.3~2.5×）、Y 轴反转、帧率上限（不限/60/30）、画质（自动/高清/兼容）、音量。
 * 地图/模式/难度三项在主菜单上选，也经本模块持久化（它们决定一局怎么开）。
 * apply() 把设置推到各模块：Input.sensMul / invertY，Sfx.setVolume，Renderer 后端与分辨率，Game.fpsCap。
 * 手机端默认：帧率上限 60（省电防发热），画质自动（GL 可用即 GL）；PC 默认不限。 */
(function (global) {
    'use strict';
    var CS = global.CS || (global.CS = {});

    var KEY = 'cs_settings', STATS_KEY = 'cs_stats';
    var coarse = global.matchMedia && global.matchMedia('(pointer: coarse)').matches;
    var DEFAULTS = { sens: 1, invertY: 0, cap: coarse ? 60 : 0, quality: 'auto', vol: 0.5, map: 0, mode: 'wave', difficulty: 1 };
    var stats = { games: 0, wins: 0, kills: 0, best: 0 };
    var cur = null;
    var onChange = null;

    function clone(o) { var r = {}; for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) r[k] = o[k]; return r; }

    function load() {
        var out = clone(DEFAULTS), raw;
        try { raw = global.localStorage.getItem(KEY); } catch (e) { raw = null; }
        if (raw) {
            var s = JSON.parse(raw) || {};
            if (isFinite(s.sens)) out.sens = Math.min(2.5, Math.max(0.3, +s.sens));
            out.invertY = s.invertY ? 1 : 0;
            if (s.cap === 0 || s.cap === 30 || s.cap === 60 || s.cap === 90) out.cap = s.cap;
            if (s.quality === 'auto' || s.quality === 'hq' || s.quality === 'compat') out.quality = s.quality;
            if (isFinite(s.vol)) out.vol = Math.min(1, Math.max(0, +s.vol));
            if (s.map === 1 || s.map === 2) out.map = s.map;
            if (s.mode === 'wave' || s.mode === 'elim' || s.mode === 'rush') out.mode = s.mode;
            if (s.difficulty === 0 || s.difficulty === 2) out.difficulty = s.difficulty;
        }
        return out;
    }

    function save() {
        try { global.localStorage.setItem(KEY, JSON.stringify(cur)); } catch (e) { /* 隐私模式：仅本次会话生效 */ }
    }

    function loadStats() {
        try {
            var s = JSON.parse(global.localStorage.getItem(STATS_KEY) || 'null');
            if (s && isFinite(s.games)) { stats.games = s.games | 0; stats.wins = s.wins | 0; stats.kills = s.kills | 0; stats.best = s.best | 0; }
        } catch (e) { /* 忽略 */ }
    }
    function saveStats() {
        try { global.localStorage.setItem(STATS_KEY, JSON.stringify(stats)); } catch (e) { /* 忽略 */ }
    }
    function record(win, kills, score) {
        stats.games++; if (win) stats.wins++;
        stats.kills += kills; if (score > stats.best) stats.best = score;
        saveStats();
        return stats;
    }

    /* 把当前设置推到各模块（幂等，可在任意时刻调用） */
    function apply() {
        var s = cur;
        if (CS.Input) { CS.Input.sensMul = s.sens; CS.Input.invertY = !!s.invertY; }
        if (CS.Sfx && CS.Sfx.setVolume) CS.Sfx.setVolume(s.vol);
        /* 地图变化：切换布局 + 重建配色/纹理；菜单态顺便重画静态画面 */
        if (CS.Maps && CS.Maps.current !== s.map) {
            CS.Maps.select(s.map);
            if (CS.Renderer && CS.Renderer.refreshTheme) CS.Renderer.refreshTheme();
            if (CS.game && CS.game.state !== 'playing' && CS.game.renderStatic) CS.game.renderStatic();
        }
        if (CS.game) {
            CS.game.fpsCap = s.cap;
            CS.game.difficulty = s.difficulty;
            CS.game.mode = s.mode;
        }
        if (CS.Renderer && CS.Renderer.setQuality) CS.Renderer.setQuality(s.quality);
    }

    function set(key, val) {
        if (!cur || cur[key] === val) return;
        cur[key] = val;
        save();
        apply();
        if (onChange) onChange(cur);
    }

    function get() { return cur; }
    function getStats() { return stats; }

    function init() {
        cur = load();
        loadStats();
        apply();
    }

    CS.Settings = {
        init: init, apply: apply, get: get, set: set, record: record, getStats: getStats,
        get DEFAULTS() { return DEFAULTS; },
        set onChange(fn) { onChange = fn; }
    };
})(window);
