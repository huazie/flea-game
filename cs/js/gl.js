/* 反恐突袭 - WebGL 批量光栅后端（零依赖、手写 WebGL1，不用任何库）
 * 职责：把「已投影到屏幕空间的多边形 + 特效矩形」合并进单个顶点缓冲，一次 drawArrays 画完。
 * 与 Canvas2D 后端的差别只在光栅化：投影、近裁剪、画家算法排序全部由 renderer.js 复用，
 * 因此两个后端的画面几何逐位一致，只是 GL 把每面 4 次 path 填充压成一次 GPU 绘制。
 *
 * 顶点布局（10 floats / vertex，stride 40B）：
 *   0:x 1:y      屏幕 CSS 像素坐标（y 向下，shader 内翻转）
 *   2:u 3:v      纹理坐标（世界坐标派生，shader 内 fract 重复）
 *   4:r 5:g 6:b 7:a  顶点色（已含伪光照 shade 乘子与透明度）
 *   8:fog        距离雾强度 0..1（片元内 mix 到雾色）
 *   9:tex        图集格号：0 砖墙 / 1 混凝土 / 2 木箱 / 3 地面 / 4 纯白（纯色面）
 * 图集：5 格 × 64×64 = 320×64，NEAREST 采样（像素风、格间不渗色）。
 * 无深度缓冲：沿用 CPU 画家算法排序；alpha 混合 SRC_ALPHA / ONE_MINUS_SRC_ALPHA。
 * 逐帧零分配：顶点 Float32Array 预分配，超容量自动分段 flush（顺序不变）。 */
(function (global) {
    'use strict';
    var CS = global.CS || (global.CS = {});

    var FLOATS = 10, MAX_VERTS = 49152;
    var data = new Float32Array(MAX_VERTS * FLOATS);
    var n = 0;                       // 已写入顶点数
    var gl = null, canvas = null, prog = null, buf = null, tex = null;
    var loc = null, ok = false;
    var curR = 1, curG = 1, curB = 1, curA = 1, curFog = 0, curTex = 4;
    var cssW = 1, cssH = 1;
    var drawCalls = 0, vertCount = 0;   // 只读统计：供性能探针验证「单帧绘制调用数」

    var VS = [
        'attribute vec2 aPos; attribute vec2 aUV; attribute vec4 aCol;',
        'attribute float aFog; attribute float aTex;',
        'varying vec2 vUV; varying vec4 vCol; varying float vFog; varying float vTex;',
        'uniform vec2 uRes;',
        'void main(){ vUV=aUV; vCol=aCol; vFog=aFog; vTex=aTex;',
        ' gl_Position=vec4(aPos.x/uRes.x*2.0-1.0, 1.0-aPos.y/uRes.y*2.0, 0.0, 1.0); }'
    ].join('\n');
    var FS = [
        'precision mediump float;',
        'varying vec2 vUV; varying vec4 vCol; varying float vFog; varying float vTex;',
        'uniform sampler2D uTex; uniform vec3 uFog;',
        'void main(){',
        ' vec2 uv=vec2((vTex+fract(vUV.x))*0.2, fract(vUV.y));',
        ' vec4 t=texture2D(uTex, uv);',
        ' vec3 c=mix(t.rgb*vCol.rgb, uFog, clamp(vFog,0.0,1.0));',
        ' gl_FragColor=vec4(c, t.a*vCol.a); }'
    ].join('\n');

    function shader(type, src) {
        var s = gl.createShader(type);
        gl.shaderSource(s, src); gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
            gl.deleteShader(s); return null;
        }
        return s;
    }

    function init(canvasEl) {
        canvas = canvasEl;
        var opts = { alpha: false, antialias: false, depth: false, stencil: false,
            preserveDrawingBuffer: false, powerPreference: 'high-performance' };
        try { gl = canvas.getContext('webgl', opts) || canvas.getContext('experimental-webgl', opts); }
        catch (e) { gl = null; }
        if (!gl) { ok = false; return false; }
        var vs = shader(gl.VERTEX_SHADER, VS), fs = shader(gl.FRAGMENT_SHADER, FS);
        if (!vs || !fs) { ok = false; gl = null; return false; }
        prog = gl.createProgram();
        gl.attachShader(prog, vs); gl.attachShader(prog, fs); gl.linkProgram(prog);
        if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { ok = false; gl = null; return false; }
        gl.useProgram(prog);
        loc = {
            pos: gl.getAttribLocation(prog, 'aPos'), uv: gl.getAttribLocation(prog, 'aUV'),
            col: gl.getAttribLocation(prog, 'aCol'), fog: gl.getAttribLocation(prog, 'aFog'),
            tex: gl.getAttribLocation(prog, 'aTex'),
            res: gl.getUniformLocation(prog, 'uRes'), fogC: gl.getUniformLocation(prog, 'uFog'),
            smp: gl.getUniformLocation(prog, 'uTex')
        };
        buf = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.bufferData(gl.ARRAY_BUFFER, data.byteLength, gl.DYNAMIC_DRAW);
        var S = FLOATS * 4;
        gl.enableVertexAttribArray(loc.pos); gl.vertexAttribPointer(loc.pos, 2, gl.FLOAT, false, S, 0);
        gl.enableVertexAttribArray(loc.uv); gl.vertexAttribPointer(loc.uv, 2, gl.FLOAT, false, S, 8);
        gl.enableVertexAttribArray(loc.col); gl.vertexAttribPointer(loc.col, 4, gl.FLOAT, false, S, 16);
        gl.enableVertexAttribArray(loc.fog); gl.vertexAttribPointer(loc.fog, 1, gl.FLOAT, false, S, 32);
        gl.enableVertexAttribArray(loc.tex); gl.vertexAttribPointer(loc.tex, 1, gl.FLOAT, false, S, 36);
        gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE);
        gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        gl.uniform1i(loc.smp, 0);
        tex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        ok = true;
        /* 上下文丢失（手机切后台/显存压力常见）：标记不可用，由 renderer 决定回退或重建 */
        canvas.addEventListener('webglcontextlost', function (e) {
            e.preventDefault(); ok = false;
        }, false);
        canvas.addEventListener('webglcontextrestored', function () {
            ok = false;   // 由 renderer.initGL 重新走完整初始化（纹理/缓冲需重建）
        }, false);
        return true;
    }

    /* 上传图集：5 格 64×64，最后一格纯白供纯色面使用 */
    function setAtlas(atlasCanvas) {
        if (!ok) return;
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlasCanvas);
    }

    function resize(bw, bh, w, h) {
        if (!canvas) return;
        if (canvas.width !== bw || canvas.height !== bh) { canvas.width = bw; canvas.height = bh; }
        cssW = w; cssH = h;
        if (ok) gl.viewport(0, 0, bw, bh);
    }

    function begin(fogR, fogG, fogB) {
        if (!ok) return;
        n = 0; drawCalls = 0; vertCount = 0;
        gl.useProgram(prog);
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.uniform2f(loc.res, cssW, cssH);
        gl.uniform3f(loc.fogC, fogR, fogG, fogB);
        gl.clearColor(fogR, fogG, fogB, 1);
        gl.clear(gl.COLOR_BUFFER_BIT);
    }

    function style(r, g, b, a, fog) { curR = r; curG = g; curB = b; curA = a; curFog = fog || 0; }
    function texId(t) { curTex = t; }

    function flush() {
        if (!ok || n === 0) { n = 0; return; }
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, data.subarray(0, n * FLOATS));
        gl.drawArrays(gl.TRIANGLES, 0, n);
        drawCalls++; vertCount += n;
        n = 0;
    }

    function vert(x, y, u, v) {
        if (n >= MAX_VERTS) flush();
        var o = n * FLOATS;
        data[o] = x; data[o + 1] = y; data[o + 2] = u; data[o + 3] = v;
        data[o + 4] = curR; data[o + 5] = curG; data[o + 6] = curB; data[o + 7] = curA;
        data[o + 8] = curFog; data[o + 9] = curTex;
        n++;
    }

    /* 屏幕空间多边形（三角形扇）：sx/sy 为屏幕坐标数组，uv 为对应纹理坐标（可空） */
    function fan(sx, sy, cnt, uv) {
        var k, i0 = 0;
        for (k = 1; k < cnt - 1; k++) {
            vert(sx[i0], sy[i0], uv ? uv[i0 * 2] : 0, uv ? uv[i0 * 2 + 1] : 0);
            vert(sx[k], sy[k], uv ? uv[k * 2] : 0, uv ? uv[k * 2 + 1] : 0);
            vert(sx[k + 1], sy[k + 1], uv ? uv[(k + 1) * 2] : 0, uv ? uv[(k + 1) * 2 + 1] : 0);
        }
    }

    /* 纯色轴对齐矩形：天空/地面/粒子/弹壳/浮层块 */
    function rect(x, y, w, h) {
        if (w <= 0 || h <= 0) return;
        vert(x, y, 0, 0); vert(x + w, y, 0, 0); vert(x + w, y + h, 0, 0);
        vert(x, y, 0, 0); vert(x + w, y + h, 0, 0); vert(x, y + h, 0, 0);
    }

    /* 任意四边形（弹孔贴花、斜置块），4 点按绕序 */
    function quad(x0, y0, x1, y1, x2, y2, x3, y3) {
        vert(x0, y0, 0, 0); vert(x1, y1, 0, 0); vert(x2, y2, 0, 0);
        vert(x0, y0, 0, 0); vert(x2, y2, 0, 0); vert(x3, y3, 0, 0);
    }

    CS.GLBatch = {
        init: init, setAtlas: setAtlas, resize: resize, begin: begin,
        style: style, texId: texId, fan: fan, rect: rect, quad: quad, flush: flush,
        get available() { return ok; },
        get drawCalls() { return drawCalls; },
        get vertCount() { return vertCount; },
        /* QA/回归用：直接读顶点缓冲，验证「一次绘制调用承载全部面」而非空壳 */
        _debug: { data: data, FLOATS: FLOATS, MAX_VERTS: MAX_VERTS,
            get count() { return n; } }
    };
})(window);
