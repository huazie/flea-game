/* 反恐突袭 v3 测试台（node，无浏览器）：假 DOM + 假 Canvas2D + 假 WebGL，
 * 按 index.html 的顺序加载全部模块并驱动真实 Game 实例逐帧运行。
 * 各 verify-*.js 复用本文件，避免每个脚本各写一套桩。
 * 用法：const h = require('./harness').boot(); h.CS.game.start(); h.step(60); */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const stat = { path: 0, fill: 0, stroke: 0, fillRect: 0, drawArrays: 0, texImage: 0, bufferSub: 0 };

function makeClassList() {
    const s = new Set();
    return {
        add() { for (const c of arguments) s.add(c); },
        remove() { for (const c of arguments) s.delete(c); },
        toggle(c, f) {
            if (f === undefined) { if (s.has(c)) { s.delete(c); return false; } s.add(c); return true; }
            if (f) s.add(c); else s.delete(c);
            return !!f;
        },
        contains(c) { return s.has(c); }
    };
}

function make2D() {
    const base = {
        createPattern() { return {}; },
        createLinearGradient() { return { addColorStop() {} }; },
        getImageData(x, y, w, h) { return { data: new Uint8ClampedArray(Math.max(4, w * h * 4)) }; },
        measureText() { return { width: 10 }; },
        beginPath() { stat.path++; },
        fill() { stat.fill++; },
        stroke() { stat.stroke++; },
        fillRect() { stat.fillRect++; }
    };
    return new Proxy(base, {
        get(t, k) { return k in t ? t[k] : function () { }; },
        set() { return true; }
    });
}

function makeGL() {
    const c = {};
    ['VERTEX_SHADER', 'FRAGMENT_SHADER', 'COMPILE_STATUS', 'LINK_STATUS', 'ARRAY_BUFFER',
        'DYNAMIC_DRAW', 'FLOAT', 'DEPTH_TEST', 'CULL_FACE', 'BLEND', 'SRC_ALPHA',
        'ONE_MINUS_SRC_ALPHA', 'TEXTURE_2D', 'TEXTURE_MIN_FILTER', 'NEAREST', 'TEXTURE_MAG_FILTER',
        'TEXTURE_WRAP_S', 'TEXTURE_WRAP_T', 'CLAMP_TO_EDGE', 'RGBA', 'UNSIGNED_BYTE',
        'UNPACK_PREMULTIPLY_ALPHA_WEBGL', 'COLOR_BUFFER_BIT', 'TRIANGLES'].forEach((k, i) => { c[k] = i + 1; });
    return new Proxy(c, {
        get(t, k) {
            if (k in t) return t[k];
            if (k === 'getShaderParameter' || k === 'getProgramParameter') return () => true;
            if (k === 'getAttribLocation') return () => 0;
            if (k === 'getUniformLocation') return () => ({});
            if (k === 'createShader' || k === 'createProgram' || k === 'createBuffer' || k === 'createTexture') return () => ({});
            if (k === 'drawArrays') return () => { stat.drawArrays++; };
            if (k === 'bufferSubData') return () => { stat.bufferSub++; };
            if (k === 'texImage2D') return () => { stat.texImage++; };
            return function () { };
        },
        set() { return true; }
    });
}

function makeEl(tag) {
    const listeners = {};
    const styleStore = {};
    const style = new Proxy(styleStore, {
        get(t, k) {
            if (k === 'setProperty') return (n, v) => { t[n] = v; };
            if (k === 'removeProperty') return (n) => { delete t[n]; };
            return t[k] || '';
        },
        set(t, k, v) { t[k] = v; return true; }
    });
    const el = {
        tagName: (tag || 'div').toUpperCase(), id: '', dataset: {}, children: [], style: style,
        classList: makeClassList(), _text: '',
        addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
        removeEventListener() { },
        dispatch(type, ev) {
            ev = ev || {};
            ev.preventDefault = ev.preventDefault || function () { };
            ev.stopPropagation = ev.stopPropagation || function () { };
            (listeners[type] || []).slice().forEach((fn) => fn(ev));
        },
        getBoundingClientRect() { return { left: 0, top: 0, width: 800, height: 450, right: 800, bottom: 450 }; },
        get offsetWidth() { return 0; },
        querySelector() { return makeEl('i'); },
        querySelectorAll() { return []; },
        closest() { return null; },
        setAttribute() { }, removeAttribute() { }, getAttribute() { return null; },
        getContext(kind) { return kind === '2d' ? make2D() : makeGL(); },
        insertBefore() { }, appendChild(c) { this.children.push(c); }, removeChild() { },
        contains() { return false; },
        focus() { }, blur() { },
        click() { this.dispatch('click', {}); },
        setPointerCapture() { }
    };
    Object.defineProperty(el, 'textContent', { get() { return el._text; }, set(v) { el._text = String(v); } });
    return el;
}

function boot(opts) {
    opts = opts || {};
    for (const k of Object.keys(stat)) stat[k] = 0;
    const els = {};
    const docListeners = {};
    const winListeners = {};
    const store = opts.store || {};   /* 可共享存储以模拟"重新加载" */
    const sandbox = {
        console,
        performance: { now: () => Date.now() },
        /* 不注入宿主 Math/Date 等_intrinsics_：跨上下文访问宿主对象慢一个量级，让沙箱用自己的 */
        requestAnimationFrame() { }, cancelAnimationFrame() { },
        setTimeout() { return 0; }, clearTimeout() { },
        location: { search: opts.search || '', href: 'http://localhost/cs/index.html' },
        navigator: { maxTouchPoints: 0, userAgent: 'node' },
        screen: { orientation: {} },
        matchMedia() { return { matches: false, addEventListener() { } }; },
        getComputedStyle() { return { getPropertyValue() { return '#8899aa'; } }; },
        localStorage: {
            getItem(k) { return k in store ? store[k] : null; },
            setItem(k, v) { store[k] = String(v); },
            removeItem(k) { delete store[k]; }
        },
        document: {
            documentElement: { dataset: { theme: 'light' }, style: makeEl().style, requestFullscreen() { } },
            body: makeEl('body'),
            hidden: false, pointerLockElement: null,
            getElementById(id) {
                if (!els[id]) { els[id] = makeEl(id === 'cs-canvas' ? 'canvas' : 'div'); els[id].id = id; }
                return els[id];
            },
            createElement(tag) { return makeEl(tag); },
            querySelector() { return makeEl(); },
            addEventListener(t, fn) { (docListeners[t] = docListeners[t] || []).push(fn); },
            removeEventListener() { },
            exitPointerLock() { sandbox.document.pointerLockElement = null; }
        },
        addEventListener(t, fn) { (winListeners[t] = winListeners[t] || []).push(fn); },
        removeEventListener() { }
    };
    sandbox.window = sandbox;
    sandbox.self = sandbox;
    sandbox.globalThis = sandbox;
    vm.createContext(sandbox);

    function dispatchDoc(type, ev) {
        (docListeners[type] || []).slice().forEach((fn) => fn(ev || { preventDefault() { } }));
    }
    function dispatchWin(type, ev) {
        (winListeners[type] || []).slice().forEach((fn) => fn(ev || { preventDefault() { } }));
    }

    const root = path.resolve(__dirname, '..');
    const order = ['config', 'world', 'maps', 'gl', 'weapons', 'tactics', 'ai', 'entities', 'renderer', 'sfx',
        'input', 'hud', 'orientation', 'touchcfg', 'minimap', 'settings', 'game'];
    const loaded = [];
    for (const name of order) {
        if (opts.skip && opts.skip.indexOf(name) >= 0) continue;
        const file = path.join(root, 'js', name + '.js');
        try {
            vm.runInContext(fs.readFileSync(file, 'utf8'), sandbox, { filename: file });
            loaded.push(name);
        } catch (e) {
            /* 非核心模块（朝向/触控布局）失败不阻断：补一个空壳继续 */
            if (name === 'orientation') { sandbox.CS.Orientation = { init() { }, onStart() { }, stop() { }, isBlocking() { return false; }, onConfig() { } }; loaded.push(name + '(stub)'); }
            else if (name === 'touchcfg') { sandbox.CS.TouchCfg = null; loaded.push(name + '(stub)'); }
            else throw e;
        }
    }

    const CS = sandbox.CS;
    const h = {
        CS, sandbox, stat, els, loaded, store,
        el(id) { return sandbox.document.getElementById(id); },
        doc: dispatchDoc, win: dispatchWin,
        key(code, down) { dispatchWin(down ? 'keydown' : 'keyup', { code, preventDefault() { } }); },
        mouse(button, down) { dispatchDoc(down ? 'mousedown' : 'mouseup', { button, target: null, preventDefault() { } }); },
        action(code) { CS.game.onAction(code); },
        /* 推进 n 帧（16.7ms/帧），可选每帧回调 */
        step(n, each) {
            let now = h._now || 0;
            for (let i = 0; i < n; i++) {
                now += 16.7;
                if (each) each(i);
                CS.game.frame(now);
            }
            h._now = now;
        },
        start() {
            CS.game.start();
            CS.game.state = 'playing';
            /* 时钟保持单调：frame() 有「距上一帧 <8ms 跳帧」门，归零会让后续帧全部被跳过 */
        },
        /* 和平模式：清场 Bot、冻结波次推进、玩家免伤——供长时间机制测试，避免被打死进入结算态 */
        peace() {
            const g = CS.game;
            for (const b of g.bots) b.alive = false;
            h.god();
        },
        /* 无敌模式：Bot 保留并照常行动，但玩家不掉血、波次不推进；伤害累计到 h.dmgTaken。
         * keepObjective=true 时恢复原型上的真实 checkObjective（god() 打的桩是实例属性，须显式删除才能还原）。 */
        god(keepObjective) {
            const g = CS.game;
            if (keepObjective) delete g.checkObjective;
            else g.checkObjective = function () { };
            h.dmgTaken = 0;
            g.applyDamage = function (dmg) { h.dmgTaken += dmg; };
        },
        /* 恢复真实伤害（和平模式下测手雷自伤等场景前调用） */
        danger() {
            const g = CS.game, p = g.player;
            g.applyDamage = function (dmg) {
                p.hp -= dmg;
                if (p.hp < 0) p.hp = 0;
                if (p.hp <= 0) g.finish(false);
            };
        }
    };
    return h;
}

module.exports = { boot, stat, makeEl };
