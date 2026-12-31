/* 反恐突袭 v3 刀1 验证：WebGL 批量后端接线与双后端一致性（node，无浏览器）
 * 用假 WebGL 上下文驱动真实 gl.js + renderer.js，验证：
 *   1) GL 初始化成功、图集上传、backend='gl'；
 *   2) 一帧的墙/Bot/特效确实写进顶点缓冲，drawArrays 被调用且调用数 ≤3（批量而非逐面）；
 *   3) GL 模式下 3D 不再走 Canvas2D path（2D 只画视图模型/浮字）；
 *   4) setBackend('2d') 后回退软渲染，2D path 恢复；
 *   5) FPS/TPS 两视角、连续多帧顶点数稳定（无泄漏、无面池溢出）。
 * 运行：node tools/verify-gl.js（在 cs/ 目录下） */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

let pass = 0, fail = 0;
function ok(cond, name) {
    if (cond) { pass++; console.log('  PASS ' + name); }
    else { fail++; console.log('  FAIL ' + name); }
}

/* ── 假 2D 上下文：统计 path/fill 次数，其余为无害空实现 ── */
const stat = { path: 0, fillRect: 0, drawArrays: 0, texImage: 0, bufferSub: 0 };
function make2D() {
    const base = {
        createPattern() { return {}; },
        createLinearGradient() { return { addColorStop() {} }; },
        getImageData(x, y, w, h) { return { data: new Uint8ClampedArray(Math.max(4, w * h * 4)) }; },
        measureText() { return { width: 10 }; },
        beginPath() { stat.path++; },
        fill() { },
        fillRect() { stat.fillRect++; }
    };
    return new Proxy(base, {
        get(t, k) {
            if (k in t) return t[k];
            return function () { };
        },
        set() { return true; }
    });
}

/* ── 假 WebGL 上下文：只关心 drawArrays / bufferSubData / texImage2D 是否发生 ── */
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

const shared2D = make2D();
function makeCanvas(isGL) {
    return {
        width: 300, height: 150, style: {}, id: '',
        getContext(kind) { return kind === '2d' ? shared2D : makeGL(); },
        addEventListener() { }, removeEventListener() { },
        setAttribute() { },
        getBoundingClientRect() { return { width: 800, height: 450 }; }
    };
}

const sandbox = {
    console,
    performance: { now: () => Date.now() },
    requestAnimationFrame() { }, setTimeout() { },
    document: {
        documentElement: { dataset: { theme: 'light' } },
        createElement() { return makeCanvas(); },
        getElementById() { return makeCanvas(); },
        addEventListener() { }
    },
    localStorage: { getItem() { return null; }, setItem() { } }
};
sandbox.window = sandbox;
sandbox.getComputedStyle = () => ({ getPropertyValue: () => '#8899aa' });
vm.createContext(sandbox);

const root = path.resolve(__dirname, '..');
['config', 'world', 'gl', 'entities', 'renderer'].forEach(name => {
    const file = path.join(root, 'js', name + '.js');
    vm.runInContext(fs.readFileSync(file, 'utf8'), sandbox, { filename: file });
});

const CS = sandbox.CS;
console.log('== 初始化 ==');
const canvas = makeCanvas();
const stage = { insertBefore() { }, getBoundingClientRect() { return { width: 800, height: 450 }; } };
CS.Renderer.init(canvas, stage);
ok(CS.Renderer.backend === 'gl', 'WebGL 可用时后端为 gl');
ok(stat.texImage > 0, '纹理图集已上传（texImage2D）');
ok(CS.Renderer2D && CS.Renderer2DFlat && CS.useRenderer, '保留 2D/Flat 后端与切换接口');

function makeGame(view) {
    const bots = CS.Entities.createBots();
    CS.Entities.spawnWave(bots, 2);           // 第 3 波 5 个 Bot，面数峰值
    return {
        player: {
            x: 0, z: 0, y: 0, vy: 0, vx: 0, vz: 0, yaw: 0.4, pitch: 0.05,
            kick: 0, kickT: 0, onGround: true, crouch: false,
            eyeCur: 1.6, eyeFrom: 1.6, eyeTarget: 1.6, eyeT: 0, eyePend: -1,
            hp: 100, ammo: 8, reloading: false, reloadT: 0, fireT: 0
        },
        bots: bots, viewMode: view, moveSpeed: 2, state: 'playing',
        lastLookDX: 0, lastLookDY: 0, waveIdx: 2, score: 0, kills: 0, spreadDeg: 0
    };
}

console.log('== GL 帧绘制（FPS）==');
let game = makeGame('fps');
stat.path = 0; stat.fillRect = 0; stat.drawArrays = 0;
CS.Renderer.beginFrame(game.player, 'fps');
CS.Renderer.endFrame(1 / 60, game);
const glStats = CS.Renderer.glStats;
ok(stat.drawArrays > 0, 'GL 确实发出 drawArrays');
ok(glStats && glStats.verts > 200, '顶点缓冲写入充分（verts=' + (glStats && glStats.verts) + '）');
ok(glStats && glStats.calls <= 3, '整帧批量绘制调用 ≤3（calls=' + (glStats && glStats.calls) + '）');
ok(CS.Renderer.faceCount > 10, '场景面已提交（faceCount=' + CS.Renderer.faceCount + '）');
const glPath = stat.path;
console.log('  2D path 次数=' + glPath + '（视图模型），fillRect=' + stat.fillRect);
ok(stat.fillRect < 40, 'GL 下 3D 不再走 2D 逐面填充');

console.log('== GL 帧绘制（TPS 越肩）==');
game = makeGame('tps');
CS.Renderer.beginFrame(game.player, 'tps');
CS.Renderer.endFrame(1 / 60, game);
ok(CS.Renderer.glStats.verts > 200, 'TPS 顶点写入正常');
ok(CS.Renderer.camDist >= 0, 'TPS 相机距离有效');

console.log('== 连续 120 帧稳定性 ==');
let stable = true, prevVerts = 0;
for (let f = 0; f < 120; f++) {
    game.player.yaw += 0.01;
    CS.Renderer.beginFrame(game.player, 'fps');
    CS.Renderer.endFrame(1 / 60, game);
    const v = CS.Renderer.glStats.verts;
    if (v <= 0) stable = false;
    prevVerts = v;
}
ok(stable, '120 帧每帧均有顶点输出（末帧 verts=' + prevVerts + '）');
ok(CS.GLBatch._debug.count === 0, '帧末缓冲已 flush（无跨帧残留）');

console.log('== 回退 Canvas2D ==');
const backend = CS.Renderer.setBackend('2d');
ok(backend === '2d' && CS.Renderer.backend === '2d', 'setBackend(2d) 强制软渲染');
stat.path = 0; stat.drawArrays = 0;
game = makeGame('fps');
CS.Renderer.beginFrame(game.player, 'fps');
CS.Renderer.endFrame(1 / 60, game);
ok(stat.path > 10, '2D 后端恢复逐面 path 填充（path=' + stat.path + '）');
ok(stat.drawArrays === 0, '2D 模式不再调用 GL');
ok(CS.Renderer.glStats === null, '2D 模式无 glStats');

console.log('== 重新切回 GL ==');
CS.Renderer.setBackend('gl');
CS.Renderer.beginFrame(game.player, 'fps');
CS.Renderer.endFrame(1 / 60, game);
ok(CS.Renderer.backend === 'gl' && CS.Renderer.glStats.verts > 200, '可反复切换且 GL 恢复绘制');

console.log('\n结果：' + pass + ' PASS / ' + fail + ' FAIL');
process.exit(fail ? 1 : 0);
