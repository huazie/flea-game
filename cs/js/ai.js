/* 反恐突袭 v3 刀3 - AI：栅格 A* 寻路 + 战术状态机 + 三档难度
 *
 * 寻路：0.5m 导航栅格（64×64，盒体外扩 RADIUS+0.05 即阻挡），二叉堆 A*，路径用视线采样拉直。
 *       每帧最多处理 PATH_BUDGET 条寻路请求，其余排队——寻路开销与 Bot 数解耦、与帧率无关。
 *
 * 状态机（每 Bot 独立）：
 *   patrol  巡逻：沿路径走向随机巡逻点；听到枪声改去查探；看到玩家 → engage
 *   engage  交战：面向玩家开火（受 shooterSlots 同时开火上限约束），横向游走 + 近距后退；
 *           失去视线 > LOSE_SIGHT → hunt 最后已知位置；远距且冷却好 → flank 包抄；
 *           HP < 35% 且本波未撤过 → retreat
 *   hunt    搜寻：A* 走到玩家最后已知点；到达仍无视线 → patrol；途中看到 → engage
 *   flank   包抄：A* 绕到玩家侧翼点，途中保持开火，到达 → engage
 *   retreat 撤退：A* 去最近的「掩体格」（玩家眼位看不到的、紧贴掩体的可走格），
 *           躲 RETREAT_STAY 秒后再包抄回来；被逼到 4m 内直接回身交战
 *
 * 难度（game.difficulty 0 新兵 / 1 老兵 / 2 精英）只改五个旋钮：反应时间、命中率系数、
 * 开火间隔、包抄概率、移动速度。难度不改变「能不能看见」，只改变「多快 / 多准 / 多聪明」。 */
(function (global) {
    'use strict';
    var CS = global.CS || (global.CS = {});
    var C = CS.CFG, W = CS.World;

    var CELL = 0.5, HALF = 16, N = Math.round(HALF * 2 / CELL);   /* 64 格，覆盖 [-16,16) */
    var blocked = new Uint8Array(N * N);
    var cover = new Uint8Array(N * N);
    var navVersion = 0;

    /* ── 栅格 ── */
    function indexOf(x, z) {
        var gx = Math.floor((x + HALF) / CELL), gz = Math.floor((z + HALF) / CELL);
        if (gx < 0 || gz < 0 || gx >= N || gz >= N) return -1;
        return gz * N + gx;
    }
    function centerX(i) { return (i % N + 0.5) * CELL - HALF; }
    function centerZ(i) { return (Math.floor(i / N) + 0.5) * CELL - HALF; }

    /* 点是否落在任一「外扩 RADIUS」盒内（= 玩家/Bot 圆心不可达处） */
    function pointBlocked(x, z) {
        var r = C.RADIUS + 0.05, k, b;
        for (k = 0; k < W.boxes.length; k++) {
            b = W.boxes[k];
            if (x > b.minX - r && x < b.maxX + r && z > b.minZ - r && z < b.maxZ + r) return true;
        }
        return false;
    }

    /* 每局 randomize() 之后调用：重建阻挡图 + 标记掩体格。
     * 掩体格 = 可走、且紧邻某个高于蹲眼位的盒（矮掩体 1.30 / 全高墙都算）。 */
    function buildNav() {
        var gx, gz, i, x, z, b, k, r = C.RADIUS + 0.05;
        blocked.fill(0); cover.fill(0);
        for (gz = 0; gz < N; gz++) {
            for (gx = 0; gx < N; gx++) {
                x = (gx + 0.5) * CELL - HALF; z = (gz + 0.5) * CELL - HALF;
                i = gz * N + gx;
                blocked[i] = pointBlocked(x, z) ? 1 : 0;
            }
        }
        for (k = 0; k < W.boxes.length; k++) {
            b = W.boxes[k];
            if (b.h < C.EYE_CROUCH) continue;
            var x0 = Math.max(0, Math.floor((b.minX - r - CELL + HALF) / CELL));
            var x1 = Math.min(N - 1, Math.floor((b.maxX + r + CELL + HALF) / CELL));
            var z0 = Math.max(0, Math.floor((b.minZ - r - CELL + HALF) / CELL));
            var z1 = Math.min(N - 1, Math.floor((b.maxZ + r + CELL + HALF) / CELL));
            for (gz = z0; gz <= z1; gz++) for (gx = x0; gx <= x1; gx++) {
                i = gz * N + gx;
                if (!blocked[i]) cover[i] = 1;
            }
        }
        navVersion++;
        queue.length = 0;
        return navVersion;
    }

    /* ── A*（二叉堆，缓冲一次分配；closed/seen 用轮次戳代替全量清零）── */
    var gCost = new Float32Array(N * N), fCost = new Float32Array(N * N);
    var parent = new Int32Array(N * N), closed = new Int32Array(N * N), seen = new Int32Array(N * N);
    var heap = new Int32Array(N * N * 2), heapN = 0, stamp = 0, lastIters = 0;

    function heapPush(i) {
        var c = ++heapN, p, t;
        heap[c] = i;
        while (c > 1) {
            p = c >> 1;
            if (fCost[heap[p]] <= fCost[heap[c]]) break;
            t = heap[p]; heap[p] = heap[c]; heap[c] = t; c = p;
        }
    }
    function heapPop() {
        var top = heap[1], c = 1, l, r, m, t;
        heap[1] = heap[heapN--];
        for (;;) {
            l = c * 2; r = l + 1; m = c;
            if (l <= heapN && fCost[heap[l]] < fCost[heap[m]]) m = l;
            if (r <= heapN && fCost[heap[r]] < fCost[heap[m]]) m = r;
            if (m === c) break;
            t = heap[m]; heap[m] = heap[c]; heap[c] = t; c = m;
        }
        return top;
    }

    /* 目标格被挡时螺旋外扩找最近可走格 */
    function nearestOpen(i) {
        if (i < 0) return -1;
        if (!blocked[i]) return i;
        var cx = i % N, cz = (i - cx) / N, ring, dx, dz, gx, gz, j;
        for (ring = 1; ring <= 6; ring++) {
            for (dz = -ring; dz <= ring; dz++) for (dx = -ring; dx <= ring; dx++) {
                if (Math.max(Math.abs(dx), Math.abs(dz)) !== ring) continue;
                gx = cx + dx; gz = cz + dz;
                if (gx < 0 || gz < 0 || gx >= N || gz >= N) continue;
                j = gz * N + gx;
                if (!blocked[j]) return j;
            }
        }
        return -1;
    }

    function astar(s, t, out) {
        s = nearestOpen(s); t = nearestOpen(t);
        if (s < 0 || t < 0) return null;
        out.length = 0;
        if (s === t) { out.push(t); return out; }
        var tx = t % N, tz = (t - tx) / N, st = ++stamp, iter = 0, found = false;
        heapN = 0;
        gCost[s] = 0; fCost[s] = 0; parent[s] = -1; seen[s] = st;
        heapPush(s);
        while (heapN > 0) {
            var cur = heapPop();
            if (cur === t) { found = true; break; }
            if (closed[cur] === st) continue;
            closed[cur] = st;
            if (++iter > 8000) break;
            var cx = cur % N, cz = (cur - cx) / N, k;
            for (k = 0; k < 4; k++) {
                var nx = cx + (k === 0 ? -1 : k === 1 ? 1 : 0);
                var nz = cz + (k === 2 ? -1 : k === 3 ? 1 : 0);
                if (nx < 0 || nz < 0 || nx >= N || nz >= N) continue;
                var nb = nz * N + nx;
                if (blocked[nb] || closed[nb] === st) continue;
                var ng = gCost[cur] + 1;
                if (seen[nb] !== st || ng < gCost[nb]) {
                    seen[nb] = st;
                    gCost[nb] = ng; parent[nb] = cur;
                    /* 启发函数：内层循环不用 Math.abs/min（函数调用开销 > 算术本身） */
                    var hx = nx - tx; if (hx < 0) hx = -hx;
                    var hz = nz - tz; if (hz < 0) hz = -hz;
                    fCost[nb] = ng + hx + hz + (hx < hz ? hx : hz) * 0.41;
                    heapPush(nb);
                }
            }
        }
        lastIters = iter;
        if (!found) return null;
        for (var n = t; n >= 0; n = parent[n]) out.push(n);
        out.reverse();
        return out;
    }

    /* 两点间直线可走：2D 线段 vs「外扩 RADIUS」盒的 slab 精确求交（无采样、无误差、无 Math 调用）。
     * 任一盒与线段 [0,1] 参数区间相交即视为穿墙。 */
    function walkLine(x0, z0, x1, z1) {
        var dx = x1 - x0, dz = z1 - z0, r = C.RADIUS + 0.05, k, b, t1, t2, tmin, tmax, tmp;
        if (dx === 0 && dz === 0) return true;
        for (k = 0; k < W.boxes.length; k++) {
            b = W.boxes[k];
            if (dx === 0) { if (x0 <= b.minX - r || x0 >= b.maxX + r) continue; tmin = 0; tmax = 1; }
            else {
                t1 = (b.minX - r - x0) / dx; t2 = (b.maxX + r - x0) / dx;
                if (t1 > t2) { tmp = t1; t1 = t2; t2 = tmp; }
                tmin = t1; tmax = t2;
            }
            if (dz === 0) { if (z0 <= b.minZ - r || z0 >= b.maxZ + r) continue; }
            else {
                t1 = (b.minZ - r - z0) / dz; t2 = (b.maxZ + r - z0) / dz;
                if (t1 > t2) { tmp = t1; t1 = t2; t2 = tmp; }
                if (t1 > tmin) tmin = t1;
                if (t2 < tmax) tmax = t2;
            }
            if (tmin <= tmax && tmax >= 0 && tmin <= 1) return false;
        }
        return true;
    }

    /* 世界坐标路径：格路径 → 拉直 → [{x,z}]，Bot 直接逐点走向。找不到路返回 null。
     * 拉直用「指数探测 + 二分回退」：从当前点先试 +8 格，通了继续翻倍，不通在区间内二分找最远可直达格。
     * 比从终点倒退逐格试探（O(n²) 次视线采样）快一个量级，单次寻路 <0.2ms。 */
    var rawPath = [];
    function findPath(sx, sz, tx, tz) {
        var cells = astar(indexOf(sx, sz), indexOf(tx, tz), rawPath);
        if (!cells) return null;
        var n = cells.length, pts = [], i = 0;
        while (i < n - 1) {
            var ax = i === 0 ? sx : centerX(cells[i]), az = i === 0 ? sz : centerZ(cells[i]);
            var best = i + 1;
            if (walkLine(ax, az, centerX(cells[best]), centerZ(cells[best]))) {
                var hi = best;
                while (hi + 8 < n && walkLine(ax, az, centerX(cells[hi + 8]), centerZ(cells[hi + 8]))) hi += 8;
                best = hi;
                var l = hi + 1, r = Math.min(hi + 8, n - 1);
                while (l <= r) {
                    var m = (l + r) >> 1;
                    if (walkLine(ax, az, centerX(cells[m]), centerZ(cells[m]))) { best = m; l = m + 1; }
                    else r = m - 1;
                }
            }
            pts.push({ x: centerX(cells[best]), z: centerZ(cells[best]) });
            i = best;
        }
        if (!pts.length) pts.push({ x: centerX(cells[n - 1]), z: centerZ(cells[n - 1]) });
        /* 终点若本身可走、且从上一个锚点可直达，才用真实目标（否则留在格中心），避免停在格中心 */
        var lastPt = pts[pts.length - 1];
        var prevX = pts.length > 1 ? pts[pts.length - 2].x : sx, prevZ = pts.length > 1 ? pts[pts.length - 2].z : sz;
        if (!pointBlocked(tx, tz) && walkLine(prevX, prevZ, tx, tz)) { lastPt.x = tx; lastPt.z = tz; }
        return pts;
    }

    /* ── 寻路请求队列：每帧最多 PATH_BUDGET 条，Bot 等待期间原地待命 ── */
    var queue = [];
    function requestPath(b, tx, tz) {
        b.goalX = tx; b.goalZ = tz;
        b.path = null; b.pathI = 0; b.wantPath = true;
        if (queue.indexOf(b) < 0) queue.push(b);
    }
    function serveQueue(budget) {
        var n = 0;
        while (queue.length && n < budget) {
            var b = queue.shift();
            if (!b.alive) { b.wantPath = false; continue; }
            if (!b.wantPath) continue;
            b.wantPath = false;
            b.path = findPath(b.x, b.z, b.goalX, b.goalZ) || [];
            b.pathI = 0;
            n++;
        }
    }
    function pathDone(b) { return !!b.path && b.pathI >= b.path.length; }

    /* 最近掩体格：从 Bot 位置螺旋外扩，取第一个「玩家眼位看不到」的掩体格（含矮掩体） */
    function findCover(bx, bz, px, pz, eyeY) {
        var ci = indexOf(bx, bz);
        if (ci < 0) return null;
        var cx = ci % N, cz = (ci - cx) / N, ring, dx, dz, gx, gz, i, x, z;
        for (ring = 1; ring <= 14; ring++) {
            for (dz = -ring; dz <= ring; dz++) for (dx = -ring; dx <= ring; dx++) {
                if (Math.max(Math.abs(dx), Math.abs(dz)) !== ring) continue;
                gx = cx + dx; gz = cz + dz;
                if (gx < 0 || gz < 0 || gx >= N || gz >= N) continue;
                i = gz * N + gx;
                if (blocked[i] || !cover[i]) continue;
                x = centerX(i); z = centerZ(i);
                /* 以蹲姿眼高判遮挡：矮掩体(1.30)后的格子对站姿玩家也是掩体（Bot 躲进去即蹲下） */
                if (!W.lineOfSight(px, eyeY, pz, x, C.EYE_CROUCH + 0.1, z)) return { x: x, z: z };
            }
        }
        return null;
    }

    /* ── 难度表（五旋钮）── */
    var DIFF = [
        { name: '新兵', react: 0.80, acc: 0.6, interval: 1.3, flank: 0.10, speed: 1.4, hear: 10 },
        { name: '老兵', react: 0.45, acc: 1.0, interval: 1.0, flank: 0.35, speed: 1.6, hear: 16 },
        { name: '精英', react: 0.25, acc: 1.3, interval: 0.8, flank: 0.60, speed: 1.8, hear: 20 }
    ];
    function diff(game) { return DIFF[game.difficulty | 0] || DIFF[1]; }

    function enter(b, s, D) {
        var combat = (s === 'engage');
        if (combat && b.state === 'patrol') b.reactT = D.react;          /* 遭遇：完整反应时间 */
        else if (combat) b.reactT = Math.max(b.reactT, D.react * 0.5);   /* 已警觉：减半 */
        b.state = s; b.stateT = 0;
    }

    /* 沿路径走一步；返回是否到达终点。卡墙 0.6s 自动重新寻路。 */
    function followPath(b, speed, dt) {
        if (!b.path) return false;
        if (b.pathI >= b.path.length) return true;
        var wp = b.path[b.pathI], dx = wp.x - b.x, dz = wp.z - b.z;
        var d = Math.sqrt(dx * dx + dz * dz);
        if (d < 0.35) { b.pathI++; return b.pathI >= b.path.length; }
        var step = speed * dt; if (step > d) step = d;
        var ox = b.x, oz = b.z;
        W.move(b, dx / d * step, dz / d * step);
        var moved = Math.sqrt((b.x - ox) * (b.x - ox) + (b.z - oz) * (b.z - oz));
        if (moved < step * 0.3) {
            b.stuckAcc += dt;
            if (b.stuckAcc > 0.6) { b.stuckAcc = 0; requestPath(b, b.goalX, b.goalZ); }
        } else b.stuckAcc = 0;
        if (b.state !== 'engage') b.facing = Math.atan2(dx, dz);
        return false;
    }

    function flankTarget(b, player, D) {
        var side = Math.random() < 0.5 ? -1 : 1;
        var fx = Math.sin(player.yaw), fz = Math.cos(player.yaw);
        var tx = player.x + fx * 1.5 + fz * side * C.FLANK_OFFSET;
        var tz = player.z + fz * 1.5 - fx * side * C.FLANK_OFFSET;
        tx = Math.max(-14, Math.min(14, tx)); tz = Math.max(-14, Math.min(14, tz));
        b.flankCool = C.FLANK_COOL;
        enter(b, 'flank', D);
        requestPath(b, tx, tz);
    }

    /* ── 逐帧大脑：感知 → 状态转移 → 移动 → 开火 ── */
    function updateBots(bots, player, game, dt) {
        serveQueue(C.PATH_BUDGET);
        var D = diff(game), acc = C.WAVE_ACC[game.waveIdx];
        if (acc == null) acc = C.WAVE_ACC[C.WAVE_ACC.length - 1];
        var cosFov = Math.cos(C.BOT_HALF_FOV), i, b;
        var shot = game.lastShot, shotAge = shot ? game.elapsed - shot.t : 99;
        for (i = 0; i < bots.length; i++) {
            b = bots[i];
            if (!b.alive) continue;
            if (b.flash > 0) { b.flash -= dt; if (b.flash < 0) b.flash = 0; }
            if (b.hitFlash > 0) { b.hitFlash -= dt; if (b.hitFlash < 0) b.hitFlash = 0; }
            if (b.reactT > 0) b.reactT -= dt;
            if (b.radarT > 0) b.radarT -= dt;
            if (b.flankCool > 0) b.flankCool -= dt;
            if (b.stateT >= 0) b.stateT += dt;
            if (b.evadeT > 0) {
                /* #8 受击侧移优先：沿 notifyHit 方向短距平移，用 W.move 防穿墙 */
                var evStep = C.BOT_EVADE_SPEED * dt;
                if (evStep > b.evadeT * C.BOT_EVADE_SPEED) evStep = b.evadeT * C.BOT_EVADE_SPEED;
                W.move(b, b.evadeX * evStep, b.evadeZ * evStep);
                b.evadeT -= dt; if (b.evadeT < 0) b.evadeT = 0;
            }

            /* 感知：射程 + 视野（交战过的 Bot 全向警觉）+ LOS（蹲下低于掩体顶即失去视线，#12） */
            var ddx = player.x - b.x, ddz = player.z - b.z;
            var dist = Math.sqrt(ddx * ddx + ddz * ddz);
            if (dist < 1e-4) dist = 1e-4;
            var los = false;
            if (dist <= C.BOT_RANGE) {
                var fdot = (Math.sin(b.facing) * ddx + Math.cos(b.facing) * ddz) / dist;
                if (fdot >= cosFov || dist < 2.5 || b.state !== 'patrol') {
                    los = W.lineOfSight(b.x, C.EYE_Y - 0.1, b.z, player.x, player.eyeCur, player.z);
                }
            }
            b.los = los;
            if (los) { b.knownX = player.x; b.knownZ = player.z; b.noSightT = 0; }
            else b.noSightT += dt;
            /* 听觉：玩家 4s 内在 hear 范围内开过枪（同一枪只响应一次）→ 知道大致方位 */
            var heard = !!shot && shotAge < 4 && b.shotHeard !== shot.id
                && Math.abs(b.x - shot.x) + Math.abs(b.z - shot.z) < D.hear;

            switch (b.state) {
                case 'patrol':
                    if (los) enter(b, 'engage', D);
                    else if (heard) { b.shotHeard = shot.id; b.knownX = shot.x; b.knownZ = shot.z; enter(b, 'hunt', D); requestPath(b, shot.x, shot.z); }
                    else if (pathDone(b)) { var wp = W.waypoints[W.randomWaypoint()]; requestPath(b, wp.x, wp.z); }
                    break;
                case 'hunt':
                    if (los) enter(b, 'engage', D);
                    else if (heard) { b.shotHeard = shot.id; b.knownX = shot.x; b.knownZ = shot.z; requestPath(b, shot.x, shot.z); }
                    else if (pathDone(b)) enter(b, 'patrol', D);
                    break;
                case 'engage':
                    if (!los) {
                        if (b.noSightT >= C.LOSE_SIGHT) { enter(b, 'hunt', D); requestPath(b, b.knownX, b.knownZ); }
                    } else if (b.hp < C.BOT_HP * C.RETREAT_HP && !b.retreated) {
                        b.retreated = true;
                        var cv = findCover(b.x, b.z, player.x, player.z, player.eyeCur);
                        if (cv) { enter(b, 'retreat', D); requestPath(b, cv.x, cv.z); b.retreatStay = C.RETREAT_STAY; }
                    } else if (dist > C.FLANK_MIN && b.flankCool <= 0 && b.stateT > 1.5 && Math.random() < D.flank * dt * 2) {
                        flankTarget(b, player, D);
                    }
                    break;
                case 'flank':
                    if (pathDone(b)) enter(b, 'engage', D);
                    else if (!los && b.noSightT >= C.LOSE_SIGHT * 2) { enter(b, 'hunt', D); requestPath(b, b.knownX, b.knownZ); }
                    break;
                case 'retreat':
                    if (pathDone(b)) {
                        b.retreatStay -= dt;
                        if (b.retreatStay <= 0) flankTarget(b, player, D);
                    } else if (los && dist < 4) enter(b, 'engage', D);   /* 被逼到墙角：回身交战 */
                    break;
            }
            b.engaged = b.state === 'engage';

            /* 移动 */
            var ox = b.x, oz = b.z;
            if (b.state === 'patrol') followPath(b, D.speed * 0.75, dt);
            else if (b.state === 'hunt' || b.state === 'flank') followPath(b, D.speed, dt);
            else if (b.state === 'retreat') followPath(b, D.speed * 1.15, dt);
            else if (b.state === 'engage' && b.evadeT <= 0) {
                /* 交战游走：垂直玩家方向横移（1.2~2.4s 换向），5m 内同时后退 */
                if (b.strafeT <= 0) { b.strafeT = 1.2 + Math.random() * 1.2; b.strafeDir = Math.random() < 0.5 ? -1 : 1; }
                b.strafeT -= dt;
                var mx = (-ddz / dist) * b.strafeDir * C.BOT_STRAFE_SPEED;
                var mz = (ddx / dist) * b.strafeDir * C.BOT_STRAFE_SPEED;
                if (dist < 5) { mx -= ddx / dist * 0.8; mz -= ddz / dist * 0.8; }
                W.move(b, mx * dt, mz * dt);
                if (Math.abs(b.x - ox) + Math.abs(b.z - oz) < 0.3 * (Math.abs(mx) + Math.abs(mz)) * dt) b.strafeDir = -b.strafeDir;   /* 顶墙换向 */
                b.facing = Math.atan2(ddx, ddz);
            }
            if (b.state !== 'engage' && b.state !== 'patrol' && b.path && b.pathI < b.path.length) {
                var nx = b.path[b.pathI].x - b.x, nz = b.path[b.pathI].z - b.z;
                if (nx * nx + nz * nz > 0.01) b.facing = Math.atan2(nx, nz);
            }

            /* 开火：有视线 + 反应时间已过 + 间隔到 + 同帧开火上限。命中率随距离下降。 */
            if (los && (b.state === 'engage' || b.state === 'flank' || b.state === 'retreat') && b.reactT <= 0) {
                b.facing = Math.atan2(ddx, ddz);
                b.fireT += dt;
                var interval = C.BOT_FIRE_INTERVAL * D.interval;
                if (b.fireT >= interval && game.shooterSlots < C.BOT_MAX_SHOOTERS) {
                    b.fireT -= interval;
                    game.shooterSlots++;
                    b.flash = 0.09;
                    if (CS.Minimap) CS.Minimap.markFire(b);   /* 雷达：开火暴露 1.5s */
                    game.botFired = true;
                    /* #7 声像：开火者相对玩家的方位投影到玩家右向（右正左负） */
                    game.botFirePan = ((b.x - player.x) * Math.cos(player.yaw)
                        - (b.z - player.z) * Math.sin(player.yaw)) / dist;
                    var distK = 1.15 - dist / C.BOT_RANGE * 0.8;
                    if (distK < 0.35) distK = 0.35;
                    if (Math.random() < acc * D.acc * distK) game.pendingDamage += C.BOT_DMG;
                } else if (b.fireT > interval * 2) {
                    b.fireT = interval * 2;
                }
            } else if (!los) {
                b.fireT = Math.min(b.fireT, 0);   /* 无视线不蓄力：转角遭遇仍需走反应时间 */
            }
        }

        /* Bot 间分离：避免叠在一起（O(n²)，n≤5） */
        for (i = 0; i < bots.length; i++) {
            var a = bots[i];
            if (!a.alive) continue;
            for (var j = i + 1; j < bots.length; j++) {
                var c = bots[j];
                if (!c.alive) continue;
                var sx = c.x - a.x, sz = c.z - a.z, sd = Math.sqrt(sx * sx + sz * sz);
                if (sd > 1e-4 && sd < C.BOT_SEP) {
                    var push = (C.BOT_SEP - sd) * 0.5 / sd;
                    W.move(a, -sx * push, -sz * push);
                    W.move(c, sx * push, sz * push);
                }
            }
        }
    }

    CS.AI = {
        DIFF: DIFF, diff: diff,
        CELL: CELL, N: N,
        buildNav: buildNav, findPath: findPath, walkLine: walkLine, pointBlocked: pointBlocked,
        findCover: findCover, requestPath: requestPath, pathDone: pathDone, updateBots: updateBots,
        get navVersion() { return navVersion; },
        get lastIters() { return lastIters; },
        get blocked() { return blocked; },
        get cover() { return cover; },
        indexOf: indexOf,
        _astar: astar, _walkLine: walkLine
    };
})(window);
