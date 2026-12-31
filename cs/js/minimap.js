/* 反恐突袭 v3 刀4 - 小地图：右上角圆形雷达，随玩家朝向旋转（前方恒朝上）
 * 10Hz 刷新（与帧率解耦），只画：围墙/盒体轮廓、玩家箭头、补给、手雷，
 * 以及「暴露的」敌人——玩家看得见的（b.los）或 1.5s 内开过枪的。躲掩体后不开火的敌人不上图，
 * 与 CS 的雷达语义一致：信息是奖励，不是全知。
 * 2× 分辨率绘制，圆裁剪，零逐帧分配。 */
(function (global) {
    'use strict';
    var CS = global.CS || (global.CS = {});
    var C = CS.CFG, W = CS.World;

    var SIZE = 118, SCALE = 3.0, RANGE = 17;    /* 3px/m：半径 59px ≈ 19.6m 视野 */
    var cv = null, g = null, acc = 1;

    function init() {
        cv = document.getElementById('cs-minimap');
        if (!cv) return;
        cv.width = SIZE * 2; cv.height = SIZE * 2;
        g = cv.getContext('2d');
        if (!g) cv = null;
    }

    var draws = 0;
    function draw(game) {
        if (!cv || !g) return;
        draws++;
        var p = game.player, k, b, col;
        g.setTransform(2, 0, 0, 2, 0, 0);
        g.clearRect(0, 0, SIZE, SIZE);
        g.save();
        g.beginPath(); g.arc(SIZE / 2, SIZE / 2, SIZE / 2 - 1, 0, Math.PI * 2); g.clip();
        g.fillStyle = 'rgba(10,14,20,0.55)';
        g.fillRect(0, 0, SIZE, SIZE);
        g.translate(SIZE / 2, SIZE / 2);
        g.rotate(-p.yaw);
        g.translate(-p.x * SCALE, p.z * SCALE);     /* 世界 x→右，z→下（旋转后前方朝上） */
        /* 盒体：矮掩体细线、全高墙粗线 */
        g.lineWidth = 1.2;
        for (k = 0; k < W.boxes.length; k++) {
            b = W.boxes[k];
            g.strokeStyle = b.h >= C.WALL_H ? 'rgba(255,255,255,0.55)' : 'rgba(255,255,255,0.28)';
            g.strokeRect(b.minX * SCALE, -b.maxZ * SCALE, (b.maxX - b.minX) * SCALE, (b.maxZ - b.minZ) * SCALE);
        }
        /* 补给与手雷（走 Tactics 的只读快照） */
        if (CS.Tactics && CS.Tactics.radarDots) {
            var dots = CS.Tactics.radarDots;
            for (k = 0; k < dots.length; k++) {
                var d = dots[k];
                g.fillStyle = d.kind === 'nade' ? '#ffb347' : (d.kind === 'medkit' ? '#4caf7d' : '#e0b33c');
                g.fillRect(d.x * SCALE - 1.5, -d.z * SCALE - 1.5, 3, 3);
            }
        }
        /* 暴露的敌人 */
        for (k = 0; k < game.bots.length; k++) {
            b = game.bots[k];
            if (!b.alive || !(b.los || b.radarT > 0)) continue;
            g.fillStyle = b.los ? '#ff5a4d' : 'rgba(255,90,77,0.55)';
            g.beginPath(); g.arc(b.x * SCALE, -b.z * SCALE, 3, 0, Math.PI * 2); g.fill();
        }
        g.restore();
        /* 玩家箭头（恒在中心朝上） */
        g.fillStyle = '#7fd1ff';
        g.beginPath();
        g.moveTo(SIZE / 2, SIZE / 2 - 6); g.lineTo(SIZE / 2 - 4.5, SIZE / 2 + 5); g.lineTo(SIZE / 2 + 4.5, SIZE / 2 + 5);
        g.closePath(); g.fill();
        g.strokeStyle = 'rgba(255,255,255,0.35)'; g.lineWidth = 1;
        g.beginPath(); g.arc(SIZE / 2, SIZE / 2, SIZE / 2 - 1, 0, Math.PI * 2); g.stroke();
    }

    function update(dt, game) {
        if (!cv) return;
        acc += dt;
        if (acc < 0.1) return;
        acc = 0;
        draw(game);
    }

    /* Bot 开火后在雷达上残留 1.5s（由 AI 每帧递减 b.radarT） */
    function markFire(b) { b.radarT = 1.5; }

    CS.Minimap = { init: init, update: update, markFire: markFire, draw: draw, get draws() { return draws; } };
})(window);
