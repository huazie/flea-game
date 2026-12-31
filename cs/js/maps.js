/* 反恐突袭 v3 刀4 - 地图库：三张图，同一套 12 盒几何（4 围墙 + 8 内部盒），只换内部布局与配色
 *   warehouse 仓库：每局随机布局（沿用 #13 随机撒点），经典三线掩体
 *   plant     厂区：固定对称——两条全高长墙夹中央走廊，中距离对枪，侧翼靠两侧外圈
 *   dock      码头：固定集装箱阵——高矮交错、多转角，近距离遭遇，掩体后可蹲起反击
 * 固定布局也必须满足：盒间留 GAP、避开出生/巡逻点、玩家出生点留空、全部巡逻点连通
 * （verify-maps.js 逐条断言）。地图只换几何与配色，不动寻路/渲染/判定链路。 */
(function (global) {
    'use strict';
    var CS = global.CS || (global.CS = {});
    var C = CS.CFG;
    var H = C.WALL_H, L = C.COVER_H;

    var LIST = [
        {
            id: 'warehouse', name: '仓库', desc: '随机布局 · 三线掩体',
            fixed: null,
            palette: null
        },
        {
            id: 'plant', name: '厂区', desc: '对称长廊 · 中距对枪',
            /* [minX, maxX, minZ, maxZ, h] */
            fixed: [
                [-9, -6.5, -9, 9, H], [6.5, 8, -9, 9, H],           /* 两条全高长墙 → 中央走廊 + 两侧外圈 */
                [-4.5, -1.5, -1.5, 1.5, L], [1.5, 4.5, -1.5, 1.5, L], /* 中央双掩体（出生点两侧） */
                [-2.5, 2.5, -7, -5, L], [-2.5, 2.5, 8, 10, L],        /* 走廊南北两道横掩体 */
                [-14.5, -11.5, -13, -10, L], [10.5, 13.5, -13, -10.5, L] /* 外圈角落掩体 */
            ],
            palette: { sky: '#6b7f95', floor: '#3b3f46', wall: '#5d6470', cover: '#746a5a' }
        },
        {
            id: 'dock', name: '码头', desc: '集装箱阵 · 近距遭遇',
            fixed: [
                [-13, -8, -5, -3, H], [8, 13, 3, 5, H], [-2, 2, 12, 14, H],
                [-4, -1, -10, -7, L], [1, 4, 7, 10, L], [-6, -3, 2, 4, L],
                [3, 6, -4, -1, L], [10, 13, -12, -9, L]
            ],
            palette: { sky: '#5f7a8c', floor: '#2f3a40', wall: '#4d5a66', cover: '#8a5a3c' }
        }
    ];

    var current = 0;

    function get() { return LIST[current] || LIST[0]; }

    function select(idx) {
        if (idx < 0 || idx >= LIST.length) return false;
        current = idx;
        return true;
    }

    /* 供 world.randomize() 调用：当前地图若有固定布局则返回之（否则 null → 随机） */
    function fixed() { return get().fixed; }

    /* 当前地图配色覆盖（返回 null 表示沿用主题默认） */
    function palette() { return get().palette; }

    CS.Maps = {
        LIST: LIST, get: get, select: select, fixed: fixed, palette: palette,
        get current() { return current; }
    };
})(window);
