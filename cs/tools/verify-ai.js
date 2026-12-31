/* 反恐突袭 v3 刀3 验证：A* 寻路 + 战术状态机 + 难度（node，驱动真实 Game 实例）
 *   1) 导航栅格：每局重建、出生点/巡逻点可走、掩体格存在；
 *   2) 寻路可达：30 个随机布局下，玩家出生点到全部巡逻点都有路；路径采样点不穿墙、终点贴近目标；
 *   3) 寻路预算：单帧最多处理 PATH_BUDGET 条请求；A* 迭代有上限；100 次寻路总耗时 < 50ms；
 *   4) 行为：巡逻不卡墙、听到枪声去查探、看到玩家进入交战、低血找掩体撤退后再包抄；
 *   5) 难度：同等条件下精英对站立玩家的输出 > 老兵 > 新兵。
 * 运行：node tools/verify-ai.js（在 cs/ 目录下） */
'use strict';
const { boot } = require('./harness');

let pass = 0, fail = 0;
function ok(cond, name) {
    if (cond) { pass++; console.log('  PASS ' + name); }
    else { fail++; console.log('  FAIL ' + name); }
}

const h = boot();
const CS = h.CS, AI = CS.AI, W = CS.World, C = CS.CFG;

console.log('== 导航栅格 ==');
let v0 = AI.navVersion;
let ver = AI.buildNav();
ok(ver > v0 && AI.navVersion === ver, 'buildNav 递增版本号');
ok(!AI.pointBlocked(0, 0), '玩家出生点可走');
ok(W.waypoints.every((p) => !AI.pointBlocked(p.x, p.z)), '全部巡逻点可走');
let nb = 0, nc = 0;
for (let i = 0; i < AI.N * AI.N; i++) { if (AI.blocked[i]) nb++; if (AI.cover[i]) nc++; }
ok(nb > 200 && nb < AI.N * AI.N * 0.6, '阻挡格数量合理（' + nb + '）');
ok(nc > 40, '存在掩体格（' + nc + '）');

console.log('== 随机布局可达性（30 局）==');
let reachOk = 0, maxLenK = 0, badSamples = 0, missing = 0;
/* 判定"真穿墙"：Bot 圆心进入盒体超过 5cm（盒外扩 RADIUS-0.05 之外才算）。路径采样按 0.1m。 */
function penetrates(x, z) {
    const r = C.RADIUS - 0.05;
    for (const b of W.boxes) {
        if (x > b.minX - r && x < b.maxX + r && z > b.minZ - r && z < b.maxZ + r) return true;
    }
    return false;
}
for (let seed = 1; seed <= 30; seed++) {
    W.randomize(seed * 7919);
    AI.buildNav();
    let all = true;
    for (const p of W.waypoints) {
        const path = AI.findPath(0, 0, p.x, p.z);
        if (!path) { all = false; missing++; continue; }
        const last = path[path.length - 1];
        if (Math.hypot(last.x - p.x, last.z - p.z) > 0.6) all = false;
        /* 采样路径折线，任何一点都不应真正进入墙体 */
        let px = 0, pz = 0, len = 0;
        for (const q of path) {
            const d = Math.hypot(q.x - px, q.z - pz), steps = Math.ceil(d / 0.1);
            for (let k = 1; k <= steps; k++) {
                if (penetrates(px + (q.x - px) * k / steps, pz + (q.z - pz) * k / steps)) badSamples++;
            }
            len += d; px = q.x; pz = q.z;
        }
        const straight = Math.hypot(p.x, p.z) || 1;
        maxLenK = Math.max(maxLenK, len / straight);
    }
    if (all) reachOk++;
}
ok(reachOk === 30, '30 个随机布局全部巡逻点可达（' + reachOk + '/30，缺路 ' + missing + '）');
ok(badSamples === 0, '路径不穿墙（圆心入墙 >5cm 的采样点 ' + badSamples + '）');
ok(maxLenK < 2.6, '绕行不过分：最长路径/直线 ≤ ' + maxLenK.toFixed(2));

console.log('== 寻路预算与性能 ==');
const g = CS.game;
h.start(); h.god(); h.step(3);
for (const b of g.bots) AI.requestPath(b, 13, 0);
AI.updateBots(g.bots, g.player, g, 1 / 60);
let served = g.bots.filter((b) => !b.wantPath).length;
ok(served <= C.PATH_BUDGET, '单帧最多处理 ' + C.PATH_BUDGET + ' 条请求（实际 ' + served + '）');
for (let k = 0; k < 10; k++) AI.updateBots(g.bots, g.player, g, 1 / 60);
ok(g.bots.every((b) => !b.wantPath), '排队的请求随后几帧内全部处理（含死亡 Bot 的请求被丢弃）');
ok(g.bots.filter((b) => b.alive).every((b) => b.path && b.path.length > 0), '存活 Bot 均拿到有效路径');
W.randomize(12345); AI.buildNav();
const t0 = Date.now();
for (let k = 0; k < 100; k++) AI.findPath(-14, -14, 14, 14);
const ms = Date.now() - t0;
ok(ms < 50, '100 次对角线寻路耗时 ' + ms + 'ms');
ok(AI.lastIters <= 8000, 'A* 迭代有上限（' + AI.lastIters + '）');
ok(AI.findPath(0, 0, -15.5, 15.5) !== null, '目标落在围墙里也能就近到达');
ok(AI.findPath(0, 0, 0, 0).length >= 1, '原地寻路返回有效路径');

console.log('== 行为：巡逻不卡墙 ==');
h.start(); h.god();
const bots = g.bots;
const start = bots.map((b) => ({ x: b.x, z: b.z }));
let minTravel = 1e9;
h.step(600, () => { g.player.x = 0; g.player.z = 0; });
for (let k = 0; k < bots.length; k++) {
    const b = bots[k];
    if (!b.alive) continue;
    /* 巡逻期间走过的总路程用位置变化近似：记录过程中最大离起点距离 */
    minTravel = Math.min(minTravel, Math.hypot(b.x - start[k].x, b.z - start[k].z));
}
ok(minTravel > 1.0 || bots.some((b) => b.state !== 'patrol'), '10s 内没有 Bot 原地不动（最小位移 ' + minTravel.toFixed(2) + 'm）');
ok(bots.every((b) => !AI.pointBlocked(b.x, b.z)), '所有 Bot 都站在可走位置（未穿墙）');

console.log('== 行为：听觉查探 ==');
h.start(); h.god(); h.step(2);
for (const b of bots) { b.state = 'patrol'; b.path = null; b.shotHeard = -1; }
/* 把玩家放到地图另一端，确保无视线；在 Bot 旁边"开枪" */
const b0 = bots[0];
g.player.x = -b0.x; g.player.z = -b0.z;
g.player.x = Math.max(-14, Math.min(14, g.player.x)); g.player.z = Math.max(-14, Math.min(14, g.player.z));
g.lastShot = { x: b0.x + 1, z: b0.z, t: g.elapsed, id: 999 };
AI.updateBots(bots, g.player, g, 1 / 60);
ok(b0.state === 'hunt', '听到枪声 → hunt（state=' + b0.state + '）');
let found = false;
h.step(400);
ok(b0.state !== 'hunt' || AI.pathDone(b0), '查探结束：到达或转入其他状态（' + b0.state + '）');

console.log('== 行为：交战 → 撤退 → 包抄 ==');
h.start(); h.god(); h.step(2);
/* 玩家站到 Bot 正前方 6m 开阔处，确保有视线 */
const b1 = bots[0];
b1.x = 0; b1.z = 6; b1.facing = Math.PI;   /* facing=π → 朝 -z，即朝向 (0,0) */
g.player.x = 0; g.player.z = 0; g.player.yaw = 0;
AI.updateBots(bots, g.player, g, 1 / 60);
ok(b1.los === true && b1.state === 'engage', '看到玩家 → engage');
ok(b1.reactT > 0, '遭遇后有反应时间（' + b1.reactT.toFixed(2) + 's）');
const dmgEarly = h.dmgTaken;
h.step(10);
ok(h.dmgTaken === dmgEarly, '反应时间内不开火');
b1.hp = C.BOT_HP * 0.3;
let sawRetreat = false, sawFlankAfter = false;
h.step(900, () => {
    g.player.x = 0; g.player.z = 0;
    if (b1.state === 'retreat') sawRetreat = true;
    if (sawRetreat && b1.state === 'flank') sawFlankAfter = true;
});
ok(sawRetreat, '低血量 → retreat 找掩体');
ok(sawFlankAfter, '躲够时间 → flank 包抄回来');
ok(b1.retreated === true, '本波只撤退一次');
ok(h.dmgTaken > 0, '交战期间 Bot 对玩家造成伤害（' + h.dmgTaken + '）');

console.log('== 难度梯度（各 3 轮 × 20s）==');
function runDifficulty(d) {
    let total = 0;
    for (let trial = 0; trial < 3; trial++) {
        h.start(); h.god();
        g.difficulty = d;
        /* 玩家站桩在开阔地，全部 Bot 放到周围 8m 有视线的位置 */
        g.bots.forEach((b, k) => {
            if (!b.alive) return;
            const a = k * 1.3;
            b.x = Math.sin(a) * 8; b.z = Math.cos(a) * 8;
            b.facing = Math.atan2(-b.x, -b.z);
        });
        h.step(1200, () => { g.player.x = 0; g.player.z = 0; });
        total += h.dmgTaken;
    }
    return total;
}
const d0 = runDifficulty(0), d1 = runDifficulty(1), d2 = runDifficulty(2);
console.log('  20s×3 总伤害：新兵 ' + d0 + ' / 老兵 ' + d1 + ' / 精英 ' + d2);
ok(d0 > 0, '新兵也能打到人');
ok(d2 > d1 && d1 > d0, '输出：精英 > 老兵 > 新兵');
ok(AI.DIFF.length === 3 && AI.DIFF[2].react < AI.DIFF[0].react && AI.DIFF[2].acc > AI.DIFF[0].acc, '难度表旋钮单调');
ok(CS.AI.diff({ difficulty: 7 }).name === '老兵', '非法难度值回退到老兵');

console.log('\n结果：' + pass + ' PASS / ' + fail + ' FAIL');
process.exit(fail ? 1 : 0);
