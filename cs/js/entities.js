/* 反恐突袭 - 实体：Bot 对象池 + hitscan 公告板判定 + 受击侧移通知
 * v3 刀3 起 Bot 行为（巡逻/搜寻/交战/包抄/撤退 + A* 寻路）全部在 ai.js。 */
(function (global) {
    'use strict';
    var CS = global.CS || (global.CS = {});
    var C = CS.CFG, W = CS.World;

    var MAX_BOTS = 8;   /* v3：歼灭战最多 8 个同时在场 */
    var spawnIdx = new Int32Array(MAX_BOTS);

    function createBots() {
        var a = [], i;
        for (i = 0; i < MAX_BOTS; i++) {
            a.push({
                x: 0, z: 0, hp: 0, alive: false,
                facing: 0, fireT: 0, noSightT: 0,
                engaged: false, los: false, flash: 0, hitFlash: 0,
                evadeT: 0, evadeX: 0, evadeZ: 0,   /* #8 受击侧移：剩余时长 + 单位方向 */
                /* v3 刀3 AI 状态（见 ai.js）：state ∈ patrol/hunt/engage/flank/retreat */
                state: 'patrol', stateT: 0, path: null, pathI: 0, goalX: 0, goalZ: 0, wantPath: false,
                knownX: 0, knownZ: 0, strafeDir: 1, strafeT: 0, reactT: 0, flankCool: 0,
                retreated: false, retreatStay: 0, stuckAcc: 0, shotHeard: -1
            });
        }
        return a;
    }

    function resetBrain(b) {
        b.state = 'patrol'; b.stateT = 0; b.path = null; b.pathI = 0; b.wantPath = false;
        b.strafeDir = 1; b.strafeT = 0; b.reactT = 0; b.flankCool = 0;
        b.retreated = false; b.retreatStay = 0; b.stuckAcc = 0; b.shotHeard = -1;
    }

    /* waveIdx 决定数量/精准档；count 可覆盖数量（歼灭战/计时挑战） */
    function spawnWave(bots, waveIdx, count) {
        var n = count || C.WAVE_COUNTS[waveIdx], i, b, s, wp;
        W.pickSpawns(n, spawnIdx);
        for (i = 0; i < bots.length; i++) {
            b = bots[i];
            b.alive = i < n;
            b.hp = C.BOT_HP;
            b.flash = 0; b.hitFlash = 0;
            b.engaged = false; b.los = false;
            b.evadeT = 0; b.evadeX = 0; b.evadeZ = 0;
            b.fireT = Math.random() * C.BOT_FIRE_INTERVAL; // 错峰，避免首轮齐射
            b.noSightT = 0;
            b.patrol = W.randomWaypoint();
            resetBrain(b);
            if (!b.alive) continue;
            s = W.spawns[spawnIdx[i]];
            b.x = s.x; b.z = s.z;
            wp = W.waypoints[b.patrol];
            b.facing = Math.atan2(wp.x - b.x, wp.z - b.z);
        }
    }

    function aliveCount(bots) {
        var n = 0, i;
        for (i = 0; i < bots.length; i++) if (bots[i].alive) n++;
        return n;
    }

    /* v3 刀4 计时挑战补员：挑一个离玩家最远的出生点复活一个 Bot（避免在眼前凭空出现） */
    function spawnReinforcement(bots, player) {
        var slot = null, i, b;
        for (i = 0; i < bots.length; i++) if (!bots[i].alive) { slot = bots[i]; break; }
        if (!slot) return false;
        var best = W.spawns[0], bestD = -1;
        for (i = 0; i < W.spawns.length; i++) {
            var s = W.spawns[i], dx = s.x - player.x, dz = s.z - player.z, d = dx * dx + dz * dz;
            /* 前两名里随机取一个，避免补员点完全可预测 */
            if (d > bestD && (Math.random() < 0.6 || bestD < 0)) { bestD = d; best = s; }
        }
        slot.alive = true; slot.hp = C.BOT_HP;
        slot.flash = 0; slot.hitFlash = 0; slot.engaged = false; slot.los = false;
        slot.evadeT = 0; slot.fireT = Math.random() * C.BOT_FIRE_INTERVAL; slot.noSightT = 0;
        slot.x = best.x; slot.z = best.z;
        slot.facing = Math.atan2(player.x - slot.x, player.z - slot.z);
        resetBrain(slot);
        slot.state = 'hunt'; slot.knownX = player.x; slot.knownZ = player.z;   /* 补员直奔玩家 */
        if (CS.AI) CS.AI.requestPath(slot, player.x, player.z);
        return true;
    }

    /* #8 受击侧移：按玩家→Bot 连线的垂直方向设躲避单位向量，随机选左/右。
     * 只置状态不移动（移动统一在 updateBots 做，便于复用 W.move 防穿墙与 dt 钳制）。 */
    function notifyHit(b, player) {
        if (!b.alive || C.BOT_EVADE_T <= 0) return;
        var dx = b.x - player.x, dz = b.z - player.z;
        var d = Math.sqrt(dx * dx + dz * dz);
        if (d < 1e-4) { dx = Math.cos(b.facing); dz = Math.sin(b.facing); d = 1; }
        var side = Math.random() < 0.5 ? 1 : -1;
        b.evadeX = -dz / d * side;   // 垂直向量 (−dz, dx)/d
        b.evadeZ = dx / d * side;
        b.evadeT = C.BOT_EVADE_T;
    }

    /* 逐帧 Bot 更新已迁至 ai.js（CS.AI.updateBots：A* 寻路 + 战术状态机），本文件只管对象池与命中判定。 */

    /* hitscan 第二段：先取墙距 wallT，再逐 Bot 求「公告板矩形」交点，取最近者。
     * 公告板为面向射手的竖直矩形（法线 n = 射手 - Bot 的水平单位向量）。 */
    var hitT = 0, hitHead = false;
    function hitScan(bots, ox, oy, oz, dx, dy, dz, wallT) {
        var best = wallT, idx = -1, i, b;
        hitHead = false;
        for (i = 0; i < bots.length; i++) {
            b = bots[i];
            if (!b.alive) continue;
            var nx = ox - b.x, nz = oz - b.z;
            var nl = Math.sqrt(nx * nx + nz * nz);
            if (nl < 1e-4) continue;
            nx /= nl; nz /= nl;
            var ux = -nz, uz = nx;
            var denom = dx * nx + dz * nz;
            if (Math.abs(denom) < 1e-6) continue;
            var t = ((b.x - ox) * nx + (b.z - oz) * nz) / denom;
            if (t < C.NEAR || t >= best) continue;
            var px = ox + dx * t, py = oy + dy * t, pz = oz + dz * t;
            if (py < C.BOT_Y0 || py > C.BOT_Y1) continue;
            var u = (px - b.x) * ux + (pz - b.z) * uz;
            if (u < -C.BOT_HALF_W || u > C.BOT_HALF_W) continue;
            best = t; idx = i;
            /* 部位判定：命中高度 ≥ BOT_SPLIT（1.50，MC 头块底缘）即爆头 */
            hitHead = py >= C.BOT_SPLIT;
        }
        hitT = best;
        return idx;
    }

    CS.Entities = {
        createBots: createBots, spawnWave: spawnWave, aliveCount: aliveCount,
        spawnReinforcement: spawnReinforcement, hitScan: hitScan, notifyHit: notifyHit,
        get hitT() { return hitT; },
        get hitHead() { return hitHead; }
    };
})(window);
