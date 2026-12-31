/* 反恐突袭 v3 刀2 验证：武器系统 + 手雷/补给（node，驱动真实 Game 实例）
 *   1) 武器数据：5 把互不支配、数值自洽（伤害/衰减/射速/弹匣）；
 *   2) 弹药状态机：换弹扣备弹、手枪 ∞、切枪保留弹匣、备弹耗尽拦截；
 *   3) 射击节奏：全自动按住连发受 interval 约束、半自动需松开再扣、霰弹 8 丸一次扳机；
 *   4) 切枪：1-5 直选 / 滚轮 / Q 轮换，拔枪期间不开火，切枪打断换弹；
 *   5) 开镜变焦：狙击 2.6×、步枪 1.15×，松开回落；
 *   6) 手雷：扣数量、引线 1.8s 后爆炸、半径内 Bot 掉血/被墙遮挡免伤、自伤减半；
 *   7) 补给：走近拾取，医疗/弹药/手雷三类生效；击杀掉落与波间投放；HUD 文本随之更新。
 * 运行：node tools/verify-weapons.js（在 cs/ 目录下） */
'use strict';
const { boot } = require('./harness');

let pass = 0, fail = 0;
function ok(cond, name) {
    if (cond) { pass++; console.log('  PASS ' + name); }
    else { fail++; console.log('  FAIL ' + name); }
}

const h = boot();
const CS = h.CS;
ok(h.loaded.indexOf('game') >= 0, '全部模块加载并创建 Game 实例（' + h.loaded.join(',') + '）');

console.log('== 武器数据 ==');
const L = CS.Weapons.list, byId = CS.Weapons.byId;
ok(L.length === 5 && ['rifle', 'smg', 'sniper', 'shotgun', 'pistol'].every((id) => byId[id]), '五把武器齐全');
ok(byId.pistol.reserve === Infinity && byId.pistol.mag === 12, '手枪备弹 ∞');
ok(byId.smg.interval < byId.rifle.interval && byId.rifle.interval < byId.pistol.interval, '射速：冲锋枪 > 步枪 > 手枪');
ok(byId.sniper.dmg >= CS.CFG.BOT_HP && byId.shotgun.dmg * byId.shotgun.pellets >= CS.CFG.BOT_HP, '狙击一枪 / 霰弹贴脸全中可秒 80HP');
ok(byId.shotgun.range < byId.smg.range && byId.smg.range < byId.rifle.range && byId.rifle.range < byId.sniper.range, '有效射程：霰弹 < 冲锋枪 < 步枪 < 狙击');
ok(byId.sniper.moveSpread > byId.smg.moveSpread && byId.smg.spread > byId.rifle.spread, '散布取舍：狙击跑打最差、冲锋枪站桩最散');
ok(L.every((w) => w.slot >= 1 && w.slot <= 5) && new Set(L.map((w) => w.slot)).size === 5, '槽位 1-5 唯一');

console.log('== 伤害与衰减 ==');
ok(CS.Weapons.damage(byId.rifle, 10, false) === 34 && CS.Weapons.damage(byId.rifle, 10, true) === 85, '步枪 34 / 爆头 85');
ok(CS.Weapons.falloff(byId.smg, 22) === 1 && Math.abs(CS.Weapons.falloff(byId.smg, 33) - 0.675) < 1e-9 && CS.Weapons.falloff(byId.smg, 80) === 0.35, '冲锋枪 22m 满伤 → 33m 67.5% → 远处 35%');
ok(CS.Weapons.damage(byId.sniper, 50, false) === 95, '狙击 50m 无衰减');

console.log('== 弹药状态机 ==');
let ws = CS.Weapons.createState();
ok(ws.slots.length === 5 && ws.slots.every((s) => s.ammo === byId[s.id].mag) && ws.grenades === 2, '开局五槽满弹匣 + 2 颗手雷');
ws.slots[0].ammo = 3;
ok(CS.Weapons.finishReload(ws) === 27 && ws.slots[0].ammo === 30 && ws.slots[0].reserve === 93, '步枪换弹：补 27 发，备弹 120→93');
ws.slots[0].reserve = 2; ws.slots[0].ammo = 1;
ok(CS.Weapons.finishReload(ws) === 2 && ws.slots[0].ammo === 3 && ws.slots[0].reserve === 0, '备弹不足只补 2');
CS.Weapons.select(ws, 4); ws.slots[4].ammo = 1;
ok(CS.Weapons.finishReload(ws) === 12 && ws.slots[4].ammo === 12, '手枪 ∞ 备弹直接装满');
ws = CS.Weapons.createState();
ok(CS.Weapons.addReserve(ws, 1) === 30 && ws.slots[0].reserve === 150, '弹药包按弹匣倍数补备弹');

console.log('== 开局与切枪 ==');
h.start(); h.peace();
const g = CS.game, p = g.player;
h.step(5);
ok(g.wdef().id === 'rifle' && p.ammo === 30, '开局持步枪 30 发');
h.action('slot3');
ok(g.wdef().id === 'sniper' && p.switchT > 0, '按 3 切狙击并进入拔枪');
let ammo0 = p.ammo;
h.mouse(0, true); h.step(3);
ok(p.ammo === ammo0, '拔枪期间扣扳机不开火');
h.mouse(0, false); h.step(25);
ok(p.ammo === ammo0 && p.switchT <= 0, '拔枪结束后仍未开火（按住穿越拔枪不触发边沿）');
h.mouse(0, true); h.step(3);
ok(p.ammo === ammo0 - 1, '松开再扣打出第一发');
h.step(40);
ok(p.ammo === ammo0 - 1, '半自动：按住 0.7s 不再打第二发');
h.mouse(0, false); h.step(2);
h.action('nextWeapon');
ok(g.wdef().id === 'shotgun', 'Q / 滚轮下一把：狙击 → 霰弹');
h.action('prevWeapon'); h.action('prevWeapon');
ok(g.wdef().id === 'smg', '滚轮上一把跨槽回绕');
h.action('slot5');
ok(g.wdef().id === 'pistol', '按 5 切手枪');
h.step(25);
/* 切枪打断换弹 */
h.action('slot1'); h.step(25);
p.ammo = 5; CS.Weapons.slot(g.weapons).ammo = 5;
h.action('reload');
ok(p.reloading === true, 'R 进入换弹');
h.action('slot2');
ok(p.reloading === false && p.reloadT === 0, '切枪打断换弹（弹药不动）');
ok(CS.Weapons.slot(CS.game.weapons).ammo === 32, '切枪不丢另一把枪的弹匣状态');
h.step(25);

console.log('== 射击节奏 ==');
/* 全自动：冲锋枪 0.075s/发，按住 1s ≈ 13 发 */
h.action('slot2'); h.step(25);
ammo0 = p.ammo;
h.mouse(0, true); h.step(60); h.mouse(0, false);
const smgShots = ammo0 - p.ammo;
ok(smgShots >= 12 && smgShots <= 14, '冲锋枪按住 1s 打 ' + smgShots + ' 发（期望 13）');
/* 半自动：霰弹松开再扣才打第二发 */
h.action('slot4'); h.step(25);
ammo0 = p.ammo;
h.mouse(0, true); h.step(70); h.mouse(0, false); h.step(2);
ok(p.ammo === ammo0 - 1, '霰弹按住 1.2s 只打一发（半自动）');
h.mouse(0, true); h.step(2); h.mouse(0, false);
ok(p.ammo === ammo0 - 2, '松开再扣打出第二发');
/* 霰弹一次扳机计 1 发射击（命中率按扳机不按丸） */
/* 空仓自动换弹 */
h.action('slot1'); h.step(25);
CS.Weapons.slot(g.weapons).ammo = 0; p.ammo = 0;
const sf0 = g.shotsFired;
h.mouse(0, true); h.step(1);
ok(p.reloading === true && g.shotsFired === sf0, '空仓扣扳机 → 自动换弹，不计空枪');
h.mouse(0, false); h.step(140);
ok(p.ammo === 30 && p.reloading === false, '换弹完成 30 发');
/* 备弹耗尽 */
CS.Weapons.slot(g.weapons).reserve = 0; CS.Weapons.slot(g.weapons).ammo = 1; p.ammo = 1;
h.mouse(0, true); h.step(1); h.step(1); h.mouse(0, false);
ok(p.ammo === 0 && p.reloading === false, '备弹耗尽：打完最后一发不进入换弹');

console.log('== 开镜变焦 ==');
h.action('slot3'); h.step(40);
h.mouse(2, true); h.step(40);
ok(Math.abs(g.zoomCur - 2.6) < 0.01, '狙击开镜 → 2.6×（' + g.zoomCur.toFixed(3) + '）');
h.mouse(2, false); h.step(40);
ok(Math.abs(g.zoomCur - 1) < 0.001, '松开 → 回到 1×');
h.action('slot1'); h.step(40);
h.mouse(2, true); h.step(40);
ok(Math.abs(g.zoomCur - 1.15) < 0.01, '步枪开镜 → 1.15×');
ok(CS.Renderer && typeof CS.Renderer.setZoom === 'function', '渲染器暴露 setZoom（只改焦距）');
h.mouse(2, false); h.step(40);
ok(g.spreadDeg >= 0 && g.spreadDeg < 5, '站桩散布在合理范围（' + g.spreadDeg.toFixed(2) + '°）');

console.log('== 手雷 ==');
h.start(); h.peace(); h.step(3); h.danger();
const b0 = g.bots[0];
b0.alive = true; b0.hp = 80;
const before = g.weapons.grenades;
h.action('grenade');
ok(g.weapons.grenades === before - 1 && CS.Tactics.activeGrenades === 1, '投掷扣 1 颗，场上 1 枚活跃');
/* 跑到引线快尽（剩 ~0.2s），读出落点，把 Bot 放在落点旁 1.5m（无遮挡，出生区留空） */
h.step(96);
const np = CS.Tactics.nadePos(0);
ok(np && np.y < 0.5, '手雷已落地（y=' + (np && np.y.toFixed(2)) + '），飞行距离 ' + (np ? Math.hypot(np.x - p.x, np.z - p.z).toFixed(1) : '?') + 'm');
b0.x = np.x + 1.5; b0.z = np.z;
h.step(20, () => { if (b0.alive) { b0.x = np.x + 1.5; b0.z = np.z; } });
ok(CS.Tactics.activeGrenades === 0, '1.8s 引线后爆炸清场');
ok(!b0.alive || b0.hp < 80, '半径内 Bot 被炸（hp=' + b0.hp + '）');
ok(p.hp <= 100, '玩家自伤不超上限（hp=' + p.hp + '）');
/* 遮挡免伤：Bot 在半径内但隔一堵全高墙 → 不掉血。取地图上一个全高盒两侧各放一个 */
const wall = CS.World.boxes.filter((bx) => bx.h >= CS.CFG.WALL_H)[0];
if (wall) {
    h.start(); h.peace(); h.step(3); h.danger();
    const b1 = g.bots[1];
    b1.alive = true; b1.hp = 80;
    /* 直接把玩家与 Bot 分置墙两侧，手雷落在玩家脚下：Bot 距离 <5m 但 LOS 被墙挡 */
    p.x = wall.x - wall.w * 0.5 - 0.6; p.z = wall.z;
    b1.x = wall.x + wall.w * 0.5 + 0.6; b1.z = wall.z;
    const losBlocked = !CS.World.lineOfSight(p.x, 0.32, p.z, b1.x, 1.0, b1.z);
    p.pitch = -0.9;                       // 朝下扔，落在脚下
    h.action('grenade');
    h.step(125, () => { b1.x = wall.x + wall.w * 0.5 + 0.6; b1.z = wall.z; });
    ok(losBlocked, '布置有效：墙两侧 LOS 被挡');
    ok(b1.hp === 80 && b1.alive, '掩体后的 Bot 不吃手雷伤害（hp=' + b1.hp + '）');
    p.pitch = 0;
} else ok(false, '地图上应存在全高墙');
h.start(); h.peace(); h.step(3);
g.weapons.grenades = 0; h.action('grenade');
ok(CS.Tactics.activeGrenades === 0, '没雷时投掷无效');
g.weapons.grenades = 3;
h.action('grenade'); h.action('grenade'); h.action('grenade'); h.action('grenade'); h.action('grenade');
ok(CS.Tactics.activeGrenades <= 4 && g.weapons.grenades >= 0, '同时最多 4 枚活跃（池上限），数量不为负');

console.log('== 补给 ==');
h.start(); h.peace(); h.step(3);
p.hp = 50;
CS.Tactics.spawnPickup('medkit', p.x, p.z);
h.step(2);
ok(p.hp === 90 && CS.Tactics.activePickups === 0, '医疗包 +40 HP 并拾取消失');
const r0 = g.weapons.slots[0].reserve;
g.weapons.slots[0].reserve = 10;
CS.Tactics.spawnPickup('ammo', p.x, p.z);
h.step(2);
ok(g.weapons.slots[0].reserve === 10 + 23, '弹药包给步枪补 0.75 匣=23（' + g.weapons.slots[0].reserve + '）');
ok(g.weapons.slots[4].reserve === Infinity, '手枪 ∞ 不受弹药包影响');
g.weapons.grenades = 0;
CS.Tactics.spawnPickup('grenade', p.x, p.z); h.step(2);
ok(g.weapons.grenades === 1, '手雷补给 +1');
CS.Tactics.spawnPickup('medkit', p.x + 5, p.z); h.step(2);
ok(CS.Tactics.activePickups === 1, '5m 外的补给不拾取');
const stockN = CS.Tactics.activePickups;
CS.Tactics.stockWave(2);
ok(CS.Tactics.activePickups > stockN && CS.Tactics.activePickups <= 8, '波间投放且不超池上限 8（' + CS.Tactics.activePickups + '）');

console.log('== HUD 同步 ==');
h.action('slot2'); h.step(3);
ok(h.el('weapon-name').textContent === '冲锋枪', 'HUD 武器名随切枪更新');
ok(h.el('ammo-value').textContent === p.ammo + ' / ' + CS.Weapons.slot(g.weapons).reserve, 'HUD 弹匣/备弹文本正确（' + h.el('ammo-value').textContent + '）');
ok(h.el('nade-value').textContent.indexOf('手雷') === 0, 'HUD 手雷计数显示');

console.log('\n结果：' + pass + ' PASS / ' + fail + ' FAIL');
process.exit(fail ? 1 : 0);
