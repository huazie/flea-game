/* 反恐突袭 v3 刀4 验证：地图库 + 三种模式 + 小地图 + 设置/战绩（node，驱动真实 Game 实例）
 *   1) 固定地图满足全部布局约束：8 盒、4 矮 4 高、盒间距 ≥ GAP、避开出生/巡逻点、出生点留空、全部可达；
 *   2) 选图生效：厂区/码头采用固定布局，仓库每局随机；
 *   3) 歼灭战：按难度一次性放出全部敌人，清场即胜；计时挑战：倒计时、补员、到时即胜；波次防守不变；
 *   4) 小地图：10Hz 节流，开火暴露 1.5s 后消失；
 *   5) 设置：默认值、持久化、推送到输入/音效/帧率/画质/难度/模式；战绩累计。
 * 运行：node tools/verify-maps.js（在 cs/ 目录下） */
'use strict';
const { boot } = require('./harness');

let pass = 0, fail = 0;
function ok(cond, name) {
    if (cond) { pass++; console.log('  PASS ' + name); }
    else { fail++; console.log('  FAIL ' + name); }
}

const h = boot();
const CS = h.CS, W = CS.World, C = CS.CFG, AI = CS.AI, Maps = CS.Maps, S = CS.Settings;

console.log('== 地图库 ==');
ok(Maps.LIST.length === 3 && Maps.LIST.every((m) => m.name && m.desc), '三张地图，均有名称与描述');
ok(Maps.select(1) && Maps.get().id === 'plant' && Maps.select(2) && Maps.get().id === 'dock', '选图接口生效');
ok(!Maps.select(9) && Maps.current === 2, '越界选图被拒绝');

function checkLayout(map) {
    const boxes = map.fixed, probs = [];
    if (boxes.length !== C.LAYOUT_INNER) probs.push('盒数 ' + boxes.length);
    let tall = 0;
    for (const b of boxes) {
        if (b[4] === C.WALL_H) tall++;
        else if (b[4] !== C.COVER_H) probs.push('非法高度 ' + b[4]);
        if (b[0] <= -15 || b[1] >= 15 || b[2] <= -15 || b[3] >= 15) probs.push('出界 ' + b.join(','));
    }
    if (tall < 2 || tall > 6) probs.push('全高墙数 ' + tall);
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i], b = boxes[j];
        if (a[0] < b[1] + C.LAYOUT_GAP && a[1] > b[0] - C.LAYOUT_GAP && a[2] < b[3] + C.LAYOUT_GAP && a[3] > b[2] - C.LAYOUT_GAP) probs.push('盒间距不足 ' + i + '-' + j);
    }
    for (const p of W.waypoints.concat(W.spawns)) {
        for (const b of boxes) {
            if (p.x > b[0] - 1 && p.x < b[1] + 1 && p.z > b[2] - 1 && p.z < b[3] + 1) probs.push('压住点位 ' + p.x + ',' + p.z);
        }
    }
    for (const b of boxes) if (0 > b[0] - 1.2 && 0 < b[1] + 1.2 && 0 > b[2] - 1.2 && 0 < b[3] + 1.2) probs.push('压住出生点');
    return probs;
}
let allOk = true;
for (const m of Maps.LIST) {
    if (!m.fixed) continue;
    const probs = checkLayout(m);
    if (probs.length) allOk = false;
    ok(probs.length === 0, m.name + ' 布局约束满足' + (probs.length ? '（' + probs.slice(0, 3).join('; ') + '）' : ''));
}
ok(allOk, '固定地图全部通过布局约束');

console.log('== 选图生效 ==');
const g = CS.game;
Maps.select(1); W.randomize(1); AI.buildNav();
let inner = W.boxes.slice(4).map((b) => [b.minX, b.maxX, b.minZ, b.maxZ, b.h]);
ok(JSON.stringify(inner) === JSON.stringify(Maps.LIST[1].fixed), '厂区：randomize 直接采用固定布局');
ok(W.waypoints.every((p) => AI.findPath(0, 0, p.x, p.z)), '厂区：全部巡逻点可达');
ok(Maps.palette() && Maps.palette().sky, '厂区：有专属配色');
Maps.select(2); W.randomize(1); AI.buildNav();
ok(W.boxes.slice(4).every((b, i) => b.minX === Maps.LIST[2].fixed[i][0]), '码头：固定布局生效');
ok(W.waypoints.every((p) => AI.findPath(0, 0, p.x, p.z)), '码头：全部巡逻点可达');
ok(AI.findCover(0, 6, 0, 0, 1.6) !== null, '码头：能在玩家附近找到掩体格');
Maps.select(0);
W.randomize(11); const a1 = W.boxes[4].minX;
W.randomize(22); const a2 = W.boxes[4].minX;
ok(a1 !== a2, '仓库：每局随机布局');

console.log('== 歼灭战 ==');
h.start(); h.god(); h.step(2);
ok(g.mode === 'wave' && g.bots.filter((b) => b.alive).length === 3, '默认波次防守：第一波 3 人');
g.mode = 'elim'; g.difficulty = 0;
h.start(); h.god(true); h.step(2);
ok(g.bots.filter((b) => b.alive).length === C.ELIM_COUNTS[0], '歼灭战（新兵）：一次放出 ' + C.ELIM_COUNTS[0] + ' 人');
ok(g.intermission === 0, '歼灭战：无波间整备');
ok(CS.Tactics.activePickups >= 2, '歼灭战：开局投放补给');
let titles = 0;
const origFinish = g.finish.bind(g);
g.finish = function (win) { titles++; return origFinish(win); };
for (const b of g.bots) { if (b.alive) g.killBot(b, false); }
h.step(3);
ok(titles === 1 && g.state === 'over', '清场 → 立即结算胜利');
ok(h.el('result-title').textContent === '任务完成', '结算标题：任务完成');
ok(/歼灭 6\/6/.test(h.el('r-wave').textContent), '结算行显示歼灭进度（' + h.el('r-wave').textContent + '）');
g.finish = origFinish;
ok(g.objectiveText().indexOf('歼灭') === 0, '目标描述：' + g.objectiveText());

console.log('== 计时挑战 ==');
g.mode = 'rush';
h.start(); h.god(true); h.step(2);
ok(Math.abs(g.rushLeft - C.RUSH_TIME) < 0.2, '计时挑战：倒计时 ' + C.RUSH_TIME + 's 起');
ok(h.el('wave-label').textContent.indexOf('计时') === 0, 'HUD 显示倒计时（' + h.el('wave-label').textContent + '）');
const alive0 = g.bots.filter((b) => b.alive).length;
for (const b of g.bots) if (b.alive) g.killBot(b, false);
ok(g.bots.filter((b) => b.alive).length === 0 && g.state === 'playing', '全部击杀后不结算（计时模式）');
h.step(Math.ceil(C.RUSH_RESPAWN * 60) + 2);
const alive1 = g.bots.filter((b) => b.alive).length;
ok(alive1 >= 1 && alive1 <= C.RUSH_MAX_ALIVE, C.RUSH_RESPAWN + 's 内补员（' + alive0 + ' → ' + alive1 + '）');
ok(g.bots.filter((b) => b.alive).every((b) => b.state === 'hunt' || b.state === 'engage'), '补员的 Bot 直奔玩家（hunt/engage）');
/* 快进到结束 */
g.rushLeft = 0.05;
h.step(3);
ok(g.state === 'over' && h.el('result-title').textContent === '任务完成', '倒计时归零 → 胜利结算');
ok(g.objectiveText() === '坚持 2:00', '目标描述：' + g.objectiveText());

console.log('== 波次防守回归 ==');
g.mode = 'wave';
h.start(); h.god(true); h.step(2);
for (const b of g.bots) if (b.alive) g.killBot(b, false);
h.step(3);
ok(g.state === 'playing' && g.intermission > 0, '第一波清场 → 进入整备而非结算');
ok(h.el('wave-label').textContent === 'WAVE 1/3', 'HUD 波次标签正确');

console.log('== 小地图 ==');
/* 上一段是波次整备期（场上无 Bot），重开一局拿满员 Bot 来测雷达 */
h.start(); h.god(true); h.step(2);
const d0 = CS.Minimap.draws;
h.step(60);
const d1 = CS.Minimap.draws - d0;
ok(d1 >= 9 && d1 <= 12, '1s 内绘制 ' + d1 + ' 次（10Hz 节流）');
const b0 = g.bots.find((b) => b.alive);
ok(!!b0, '场上有存活 Bot 供雷达测试');
b0.los = false; b0.radarT = 0;
CS.Minimap.markFire(b0);
ok(b0.radarT === 1.5, '开火暴露 1.5s');
/* 衰减窗口内 Bot 再开火会合法重置 1.5s——为确定性验证，把玩家与 Bot 拉到对角：
 * 距离 ~36m 超出视距 18m，1.67s 内也够不着，保证窗口内不再开火 */
g.player.x = 13; g.player.z = 13;
for (const b of g.bots) if (b.alive) { b.x = -13; b.z = -13; }
h.step(100);
ok(b0.radarT <= 0, '暴露时间过后消失');

console.log('== 设置与战绩 ==');
ok(S.get() && S.get().sens === 1 && S.get().mode === 'wave', '默认设置加载');
S.set('sens', 1.8); S.set('cap', 60); S.set('vol', 0.2); S.set('invertY', 1);
ok(CS.Input.sensMul === 1.8 && CS.Input.invertY === true, '灵敏度/Y 反转推送到输入层');
ok(CS.Sfx.getVolume() === 0.2, '音量推送到音效');
ok(g.fpsCap === 60, '帧率上限推送到游戏');
ok(JSON.parse(h.store.cs_settings).sens === 1.8, '设置持久化到 localStorage');
S.set('difficulty', 2); S.set('mode', 'elim');
ok(g.difficulty === 2 && g.mode === 'elim', '难度/模式推送到游戏');
const q0 = CS.Renderer.setQuality('compat');
ok(q0 === '2d' && CS.Renderer.backend === '2d', '画质兼容 → Canvas2D');
const q1 = CS.Renderer.setQuality('hq');
ok(q1 === 'gl' && CS.Renderer.backend === 'gl', '画质高清 → GL');
S.set('map', 1);
ok(Maps.current === 1, '地图设置生效');
const st0 = Object.assign({}, S.getStats());   /* getStats 返回活引用，快照须拷贝 */
S.record(true, 5, 300); S.record(false, 2, 100);
const st1 = S.getStats();
ok(st1.games === st0.games + 2 && st1.wins === st0.wins + 1 && st1.kills === st0.kills + 7 && st1.best >= 300, '战绩累计：场次/胜场/击杀/最高分');
ok(JSON.parse(h.store.cs_stats).games === st1.games, '战绩持久化');
/* 重载：新实例读回持久化设置 */
const h2 = boot({ store: h.store });
ok(h2.CS.Settings.get().sens === 1.8 && h2.CS.Settings.get().map === 1 && h2.CS.Settings.get().mode === 'elim', '重新加载后设置恢复');
ok(h2.CS.game.difficulty === 2 && h2.CS.game.mode === 'elim' && h2.CS.game.fpsCap === 60, '重载后游戏读取到设置');

console.log('\n结果：' + pass + ' PASS / ' + fail + ' FAIL');
process.exit(fail ? 1 : 0);
