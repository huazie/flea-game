/* 反恐突袭 v3 刀2 - 战术道具：手雷（抛物线 + 反弹 + 范围伤害）与战场补给
 * 手雷：引线 1.8s，初速 8.5m/s + 上抛 3m/s，重力 12m/s²，撞墙水平反弹衰减、落地弹跳；
 *       爆炸半径 5m，伤害随距离线性衰减且被墙遮挡（躲掩体后确实能防雷），自伤 50%。
 * 补给：弹药 / 医疗 / 手雷三类，波间定点投放 + 击杀概率掉落，走近 1.0m 自动拾取。
 * 实体全部预分配池（手雷 4 / 补给 8），渲染复用 Renderer.drawBillboard 走同一面池与排序，
 * 因此 GL 与 2D 两个后端都能画，且被墙正确遮挡。 */
(function (global) {
    'use strict';
    var CS = global.CS || (global.CS = {});
    var C = CS.CFG, W = CS.World;

    var G = {
        MAX: 4, FUSE: 1.8, SPEED: 8.5, UP: 3, GRAVITY: 12,
        RADIUS: 5.0, DMG: 110, SELF: 0.5, MIN_DMG: 20,
        PICKUPS: 8, PICK_DIST: 1.0, MEDKIT: 40, AMMO_MAGS: 0.75,
        DROP_AMMO: 0.16, DROP_MED: 0.07
    };

    var nades = [], pickups = [], i;
    for (i = 0; i < G.MAX; i++) nades.push({ on: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, t: 0 });
    for (i = 0; i < G.PICKUPS; i++) pickups.push({ on: false, kind: 'ammo', x: 0, z: 0, bob: 0 });

    function reset() {
        for (var k = 0; k < nades.length; k++) nades[k].on = false;
        for (k = 0; k < pickups.length; k++) pickups[k].on = false;
    }

    function throwGrenade(game) {
        var ws = game.weapons;
        if (!ws || ws.grenades <= 0) return false;
        var slot = null;
        for (var k = 0; k < nades.length; k++) if (!nades[k].on) { slot = nades[k]; break; }
        if (!slot) return false;
        var ray = CS.Renderer.aimRay(game.player, game.viewMode);
        slot.on = true;
        slot.x = ray.ox + ray.dx * 0.4; slot.y = ray.oy; slot.z = ray.oz + ray.dz * 0.4;
        slot.vx = ray.dx * G.SPEED; slot.vy = ray.dy * G.SPEED + G.UP; slot.vz = ray.dz * G.SPEED;
        slot.t = G.FUSE;
        ws.grenades--;
        if (CS.Sfx && CS.Sfx.throwNade) CS.Sfx.throwNade();
        return true;
    }

    function spawnPickup(kind, x, z) {
        for (var k = 0; k < pickups.length; k++) {
            var p = pickups[k];
            if (p.on) continue;
            p.on = true; p.kind = kind; p.x = x; p.z = z; p.bob = Math.random() * 6.28;
            return true;
        }
        return false;
    }

    /* 击杀掉落：由 game.killBot 调用（概率集中在 G，不在别处散落） */
    function dropOnKill(x, z) {
        var r = Math.random();
        if (r < G.DROP_AMMO) spawnPickup('ammo', x, z);
        else if (r < G.DROP_AMMO + G.DROP_MED) spawnPickup('medkit', x, z);
    }

    /* 波间补给投放：在随机巡逻点放一组，保证每波之间资源可回复 */
    function stockWave(waveIdx) {
        var n = 2 + (waveIdx > 1 ? 1 : 0);
        for (var k = 0; k < n; k++) {
            var wp = W.waypoints[W.randomWaypoint()];
            spawnPickup(k === 0 ? 'medkit' : (k === 1 ? 'ammo' : 'grenade'), wp.x, wp.z);
        }
    }

    function explode(n, game) {
        var R = G.RADIUS;
        if (CS.Renderer.spawnParticles) {
            CS.Renderer.spawnParticles(n.x, n.y + 0.2, n.z, 0, 1, 0, 24, 0);
            CS.Renderer.spawnParticles(n.x, n.y + 0.2, n.z, 0, 1, 0, 12, 1);
        }
        if (CS.Sfx && CS.Sfx.explosion) CS.Sfx.explosion();
        var k, b, dx, dz, d, dmg;
        for (k = 0; k < game.bots.length; k++) {
            b = game.bots[k];
            if (!b.alive) continue;
            dx = b.x - n.x; dz = b.z - n.z;
            d = Math.sqrt(dx * dx + dz * dz);
            if (d > R) continue;
            /* 墙体遮挡防雷：与 hitscan 同一条 World.rayWalls，掩体后不掉血 */
            if (!W.lineOfSight(n.x, n.y + 0.2, n.z, b.x, 1.0, b.z)) continue;
            dmg = Math.max(G.MIN_DMG, Math.round(G.DMG * (1 - d / R)));
            b.hp -= dmg; b.hitFlash = 0.12;
            if (b.hp <= 0) { b.hp = 0; b.alive = false; game.killBot(b, false); }
            else if (CS.Entities.notifyHit) CS.Entities.notifyHit(b, game.player);
        }
        var p = game.player;
        dx = p.x - n.x; dz = p.z - n.z;
        d = Math.sqrt(dx * dx + dz * dz);
        if (d <= R && W.lineOfSight(n.x, n.y + 0.2, n.z, p.x, p.eyeCur, p.z)) {
            dmg = Math.max(G.MIN_DMG, Math.round(G.DMG * (1 - d / R) * G.SELF));
            game.applyDamage(dmg);
        }
    }

    function update(dt, game) {
        var k, n, nx, ny, nz;
        for (k = 0; k < nades.length; k++) {
            n = nades[k];
            if (!n.on) continue;
            n.t -= dt;
            if (n.t <= 0) { n.on = false; explode(n, game); continue; }
            n.vy -= G.GRAVITY * dt;
            nx = n.x + n.vx * dt; ny = n.y + n.vy * dt; nz = n.z + n.vz * dt;
            /* 撞墙：从当前点向新位置投射，命中则停在该点并把水平速度反向衰减 */
            var dx = nx - n.x, dy = ny - n.y, dz = nz - n.z;
            var len = Math.sqrt(dx * dx + dy * dy + dz * dz);
            if (len > 1e-5) {
                var hit = W.rayWalls(n.x, n.y, n.z, dx / len, dy / len, dz / len, len);
                if (hit < len) {
                    n.x += dx / len * Math.max(0, hit - 0.05);
                    n.y += dy / len * Math.max(0, hit - 0.05);
                    n.z += dz / len * Math.max(0, hit - 0.05);
                    n.vx *= -0.35; n.vz *= -0.35; n.vy *= 0.4;
                } else { n.x = nx; n.y = ny; n.z = nz; }
            }
            if (n.y <= 0.12) {
                n.y = 0.12;
                if (n.vy < 0) n.vy = -n.vy * 0.4;
                n.vx *= 0.7; n.vz *= 0.7;
                if (Math.abs(n.vy) < 0.4) n.vy = 0;
            }
        }
        var p = game.player;
        for (k = 0; k < pickups.length; k++) {
            var pk = pickups[k];
            if (!pk.on) continue;
            pk.bob += dt * 2.4;
            var ddx = p.x - pk.x, ddz = p.z - pk.z;
            if (ddx * ddx + ddz * ddz > G.PICK_DIST * G.PICK_DIST) continue;
            pk.on = false;
            applyPickup(pk.kind, game);
        }
    }

    function applyPickup(kind, game) {
        var msg = '';
        if (kind === 'medkit') {
            var before = game.player.hp;
            game.player.hp = Math.min(C.PLAYER_HP, before + G.MEDKIT);
            msg = '医疗包 +' + (game.player.hp - before) + ' HP';
            if (CS.Sfx && CS.Sfx.pickup) CS.Sfx.pickup();
        } else if (kind === 'grenade') {
            if (game.weapons.grenades < game.weapons.grenadeMax) game.weapons.grenades++;
            msg = '手雷 +1';
            if (CS.Sfx && CS.Sfx.pickup) CS.Sfx.pickup();
        } else {
            /* 弹药包：给所有有限备弹武器补 0.75 匣（手枪 ∞ 不需要），避免"拿着手枪捡不到收益" */
            var slots = game.weapons.slots, defs = CS.Weapons.byId, total = 0;
            for (var k = 0; k < slots.length; k++) {
                if (slots[k].reserve === Infinity) continue;
                var add = Math.round(defs[slots[k].id].mag * G.AMMO_MAGS);
                slots[k].reserve += add; total += add;
            }
            msg = '弹药补给 +' + total;
            if (CS.Sfx && CS.Sfx.pickup) CS.Sfx.pickup();
        }
        if (CS.HUD && CS.HUD.toast) CS.HUD.toast(msg);
    }

    /* 场景提交：由 renderer.gatherScene 在 genBots 之后调用（公告板轴向已就绪），
     * 复用同一面池与画家算法，两个渲染后端都能正确遮挡。 */
    var COLORS = { ammo: '#e0b33c', medkit: '#4caf7d', grenade: '#5a6b7d' };
    function submitScene(R) {
        var k;
        for (k = 0; k < nades.length; k++) {
            var n = nades[k];
            if (!n.on) continue;
            R.drawBillboard(n.x, n.z, n.y - 0.08, n.y + 0.08, 0.09, '#2b3440', 1, false, n.x, n.z);
        }
        for (k = 0; k < pickups.length; k++) {
            var p = pickups[k];
            if (!p.on) continue;
            var y = 0.32 + Math.sin(p.bob) * 0.06;
            R.drawBillboard(p.x, p.z, y - 0.18, y + 0.18, 0.22, COLORS[p.kind] || '#cccccc', 1, true, p.x, p.z);
        }
    }

    /* QA/雷达只读快照：活跃手雷与补给的世界坐标 */
    var radarBuf = [];
    function radarDots() {
        radarBuf.length = 0;
        for (var k = 0; k < nades.length; k++) if (nades[k].on) radarBuf.push({ kind: 'nade', x: nades[k].x, z: nades[k].z });
        for (k = 0; k < pickups.length; k++) if (pickups[k].on) radarBuf.push({ kind: pickups[k].kind, x: pickups[k].x, z: pickups[k].z });
        return radarBuf;
    }

    CS.Tactics = {
        CFG: G, reset: reset, throwGrenade: throwGrenade,
        spawnPickup: spawnPickup, dropOnKill: dropOnKill, stockWave: stockWave,
        update: update, submitScene: submitScene, radarDots: radarDots,
        get activeGrenades() { var n = 0; for (var k = 0; k < nades.length; k++) if (nades[k].on) n++; return n; },
        get activePickups() { var n = 0; for (var k = 0; k < pickups.length; k++) if (pickups[k].on) n++; return n; },
        /* QA 只读：手雷实时位置（验证弹道/落点用，不暴露可写引用） */
        nadePos: function (i) { var n = nades[i || 0]; return n && n.on ? { x: n.x, y: n.y, z: n.z, t: n.t } : null; }
    };
})(window);
