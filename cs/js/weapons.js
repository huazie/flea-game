/* 反恐突袭 v3 刀2 - 武器系统：数据 + 每局弹药状态 + 射击参数派生
 * 五把枪互不支配（速度/精度/伤害/射程/节奏各有前沿点，见 docs/design-brief v3 第 12 节）：
 *   rifle   中距全能：30 发全自动，躯干 34 / 爆头 85（一枪），是基准枪
 *   smg     近距压制：射速最快、移速 +5%，但 22m 外衰减明显、单发最低
 *   sniper  远距一击：躯干 95 必杀，1.25s 拉栓 + 移动散布 ±8°，站桩才有效
 *   shotgun 近身爆发：8 丸 ×12，全中 96；5.5° 固定锥角使中远距期望伤害急降
 *   pistol  保底武器：备弹无限、半自动、换弹最快，永远可靠但不占优
 * 伤害随距离线性衰减（range 内满伤，range~range*2 衰减到 35%），霰弹与冲锋枪因此不敢远点。
 * 全部数值集中在此，game.js / HUD / 回归脚本同源读取，禁止在别处写死。 */
(function (global) {
    'use strict';
    var CS = global.CS || (global.CS = {});

    var LIST = [
        {
            id: 'rifle', name: '突击步枪', short: '步枪', slot: 1,
            dmg: 34, headMult: 2.5, interval: 0.11, mag: 30, reserve: 120,
            reload: 2.2, spread: 0.6, moveSpread: 2.6, pellets: 1,
            range: 40, auto: true, kick: 1.0, zoom: 1.15, moveMul: 1.0,
            vm: 'rifle', pitch: 1.0, sfx: 'rifle'
        },
        {
            id: 'smg', name: '冲锋枪', short: '冲锋', slot: 2,
            dmg: 24, headMult: 2.0, interval: 0.075, mag: 32, reserve: 160,
            reload: 1.9, spread: 1.2, moveSpread: 3.2, pellets: 1,
            range: 22, auto: true, kick: 0.7, zoom: 1.1, moveMul: 1.05,
            vm: 'smg', pitch: 1.25, sfx: 'smg'
        },
        {
            id: 'sniper', name: '狙击枪', short: '狙击', slot: 3,
            dmg: 95, headMult: 2.0, interval: 1.25, mag: 5, reserve: 25,
            reload: 3.2, spread: 0.0, moveSpread: 8.0, pellets: 1,
            range: 80, auto: false, kick: 3.2, zoom: 2.6, moveMul: 0.9,
            vm: 'sniper', pitch: 0.7, sfx: 'sniper'
        },
        {
            id: 'shotgun', name: '霰弹枪', short: '霰弹', slot: 4,
            dmg: 12, headMult: 1.5, interval: 0.9, mag: 6, reserve: 36,
            reload: 2.8, spread: 5.5, moveSpread: 1.0, pellets: 8,
            range: 14, auto: false, kick: 2.6, zoom: 1.0, moveMul: 0.98,
            vm: 'shotgun', pitch: 0.8, sfx: 'shotgun'
        },
        {
            id: 'pistol', name: '手枪', short: '手枪', slot: 5,
            dmg: 28, headMult: 2.4, interval: 0.18, mag: 12, reserve: Infinity,
            reload: 1.4, spread: 0.8, moveSpread: 2.2, pellets: 1,
            range: 30, auto: false, kick: 0.9, zoom: 1.1, moveMul: 1.02,
            vm: 'pistol', pitch: 1.1, sfx: 'pistol'
        }
    ];

    var BY_ID = {};
    for (var i = 0; i < LIST.length; i++) BY_ID[LIST[i].id] = LIST[i];

    /* 每局弹药状态：五槽常驻，切换不丢弹匣/备弹（战术选择 = 资源分配，而非免费满弹） */
    function createState() {
        var slots = [], k;
        for (k = 0; k < LIST.length; k++) {
            slots.push({ id: LIST[k].id, ammo: LIST[k].mag, reserve: LIST[k].reserve });
        }
        return { slots: slots, current: 0, grenades: 2, grenadeMax: 3 };
    }

    function def(state) { return BY_ID[state.slots[state.current].id]; }
    function slot(state) { return state.slots[state.current]; }

    function select(state, idx) {
        if (idx < 0 || idx >= state.slots.length || idx === state.current) return false;
        state.current = idx;
        return true;
    }
    function cycle(state, dir) {
        var n = state.slots.length;
        state.current = ((state.current + dir) % n + n) % n;
        return state.current;
    }

    /* 距离衰减：range 内 1.0，range*2 处 0.35，超出按 0.35 保底（狙击 range 80 实际无衰减） */
    function falloff(w, dist) {
        if (dist <= w.range) return 1;
        var t = (dist - w.range) / w.range;
        if (t >= 1) return 0.35;
        return 1 - 0.65 * t;
    }

    function damage(w, dist, head) {
        var d = w.dmg * (head ? w.headMult : 1) * falloff(w, dist);
        return Math.max(1, Math.round(d));
    }

    /* 备弹补充：弹药包按弹匣倍数补，∞ 备弹（手枪）不变 */
    function addReserve(state, mags) {
        var s = slot(state), w = def(state);
        if (s.reserve === Infinity) return 0;
        var add = Math.round(w.mag * mags);
        s.reserve += add;
        return add;
    }

    /* 换弹完成：从备弹扣入弹匣；∞ 备弹直接装满 */
    function finishReload(state) {
        var s = slot(state), w = def(state);
        if (s.reserve === Infinity) { s.ammo = w.mag; return w.mag; }
        var need = w.mag - s.ammo;
        var take = Math.min(need, s.reserve);
        s.ammo += take; s.reserve -= take;
        return take;
    }

    function reserveText(state) {
        var s = slot(state);
        return s.reserve === Infinity ? '∞' : String(s.reserve);
    }

    CS.Weapons = {
        list: LIST, byId: BY_ID,
        createState: createState, def: def, slot: slot,
        select: select, cycle: cycle,
        falloff: falloff, damage: damage,
        addReserve: addReserve, finishReload: finishReload,
        reserveText: reserveText
    };
})(window);
