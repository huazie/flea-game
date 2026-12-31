/* 反恐突袭 - 全局常量与纯函数工具（零依赖，须最先加载）
 * 数值基线全部来自 docs/design-brief.md 第 6 节，禁止在其它文件散落魔法数字。 */
(function (global) {
    'use strict';
    var CS = global.CS || (global.CS = {});

    CS.CFG = {
        PLAYER_HP: 100, DMG: 40, DMG_HEAD: 100, MAG: 8,
        /* DMG_HEAD：爆头伤害（≥ BOT_HP 即一枪击杀）；判定线 = BOT_SPLIT（头部视觉块底缘） */
        FIRE_INTERVAL: 0.20, RELOAD_TIME: 1.4,
        WALK: 4.0, SPRINT: 6.0, AIM_WALK: 1.8,
        SPREAD_DEG: 3.0, MOVE_EPS: 0.2,
        FOV_DEG: 75, PITCH_LIMIT: 60 * Math.PI / 180,
        NEAR: 0.1, FAR: 60, DT_MAX: 0.05,
        EYE_Y: 1.6, WALL_H: 3.0, RADIUS: 0.4,
        /* #12 内部矮掩体高度：介于蹲眼 EYE_CROUCH(1.05) 与站眼 EYE_STAND(1.60) 之间。
         * 蹲下眼位低于掩体顶 → rayWalls 挡住 LOS/射线；站起眼位高于顶 → 越顶射击反击。 */
        COVER_H: 1.30,
        /* #13 随机布局：内部盒每局随机撒点，4 矮掩体(COVER_H) + 4 全高墙(WALL_H)。
         * 约束：盒间留 GAP、避开出生/巡逻点 clearance、玩家出生点周围留空、整体连通可达。 */
        LAYOUT_INNER: 8, LAYOUT_COVERS: 4,
        LAYOUT_W_MIN: 2.0, LAYOUT_W_MAX: 5.0,      /* 内部盒 x 向长度 */
        LAYOUT_D_MIN: 1.5, LAYOUT_D_MAX: 4.0,      /* 内部盒 z 向长度 */
        LAYOUT_GAP: 1.2,                            /* 盒间最小空隙（含 RADIUS 余量） */
        LAYOUT_POINT_CLEAR: 1.0,                    /* 盒到出生/巡逻点中心最小距离 */
        LAYOUT_SPAWN_CLEAR: 2.6,                    /* 玩家出生点(0,0)周围禁放半径 */
        LAYOUT_MARGIN: 0.6,                         /* 内部盒到围墙内沿的最小边距 */
        BOT_HP: 80, BOT_DMG: 8, BOT_FIRE_INTERVAL: 1.2,
        BOT_MAX_SHOOTERS: 2, BOT_RANGE: 18,
        BOT_HALF_FOV: 60 * Math.PI / 180, BOT_SPEED: 1.6,
        /* #8：受击后短距侧移（视线垂直方向），避免取得视线后成静止靶。时长/速度独立于巡逻速度。 */
        BOT_EVADE_T: 0.35, BOT_EVADE_SPEED: 1.2,
        LOSE_SIGHT: 2.0,
        /* ── v3 刀3 AI 战术（数值见 ai.js 头注释）── */
        PATH_BUDGET: 2,          /* 每帧最多处理的寻路请求数：开销与 Bot 数/帧率解耦 */
        FLANK_MIN: 9,            /* 交战距离超过此值才可能包抄 */
        FLANK_OFFSET: 4,         /* 包抄落点相对玩家侧向偏移（m） */
        FLANK_COOL: 6,           /* 两次包抄的最短间隔（s） */
        RETREAT_HP: 0.35,        /* HP 低于此比例且本波未撤过 → 找掩体撤退 */
        RETREAT_STAY: 2.0,       /* 躲掩体时长（s），到点后包抄回来 */
        BOT_STRAFE_SPEED: 1.0,   /* 交战横移速度（m/s） */
        BOT_SEP: 0.9,            /* Bot 间最小间距（m） */
        WAVE_COUNTS: [3, 4, 5], WAVE_ACC: [0.35, 0.45, 0.55],
        /* ── v3 刀4 模式 ── */
        ELIM_COUNTS: [6, 7, 8],                /* 歼灭战：按难度一次性放出的敌人数 */
        RUSH_TIME: 120,                        /* 计时挑战：坚持时长（s） */
        RUSH_MAX_ALIVE: 4, RUSH_RESPAWN: 3,    /* 计时挑战：同时在场上限 / 补员间隔（s） */
        RUSH_SUPPLY: 25,                       /* 计时挑战：补给投放间隔（s） */
        WAVE_GAP: 2.0, WAVE_HEAL: 20,
        SCORE_KILL: 100, SCORE_HIT: 10,
        /* 越肩第三人称（ADR-48）：BACK 拉远+UP 抬高让角色退到左下缩小，SHOULDER 右移到肩后
         * 让出中央准星（旧 0.38m 相对 BACK 3.2m 偏移过小=贴脸跟拍、角色居中挡准星），
         * FOCUS 拉远使相机朝向更接近玩家 yaw、构图自然。弹道走 aimRay 与相机前向一致，改相机不动命中。 */
        TPS_BACK: 4.6, TPS_UP: 0.75, TPS_MIN: 0.3, TPS_SHOULDER: 1.20, TPS_FOCUS: 12,
        LOOK_SENS: 0.0022, TOUCH_SENS: 0.005, JOY_RADIUS: 48,
        /* ADR-52/53：槽位静默门控——旧指存活时新指按下，仅当旧指静默超此阈值（判定已死，
         * pointerup 三层兜底都没接住，如息屏/切后台、X5 内核吞事件）才接管；活跃中拒绝（防误触抢槽，ADR-51 语义）。
         * ADR-53 由 3000ms 下调至 350ms：3s 会让丢 up 后的合法新指最长等 3 秒，350ms 覆盖偶发 up 丢失即可。 */
        INPUT_STALE_MS: 350,
        BOT_Y0: 0.10, BOT_Y1: 1.85, BOT_SPLIT: 1.50,
        BOT_HALF_W: 0.32, BOT_HEAD_HALF_W: 0.20,
        FLOAT_LIFE: 0.85, HURT_TIME: 0.20, VIEW_HI_TIME: 0.60,
        DEATH_FX_TIME: 0.20,   /* #9：击杀倒地消散时长，纯 ctx 绘制不占面池 */
        /* ── v2（design-brief 第 11 节，数值不得擅改）── */
        JUMP_V: 4.5, CROUCH_JUMP_MUL: 0.85, GRAVITY: 12, AIR_ACCEL: 3.6,
        /* v3 刀2：切枪拔枪时长（期间不能开火/开镜不打断） */
        SWITCH_TIME: 0.35,
        AIR_SPREAD: 12, LAND_SPREAD: 10, LAND_DECAY: 0.30,
        EYE_STAND: 1.60, EYE_CROUCH: 1.05, EYE_TRANS: 0.15,
        CROUCH_SPEED: 2.0, CROUCH_SPREAD: 1.0, FOOTSTRIDE: 1.8,
        KICK_RAD: 1.2 * Math.PI / 180, KICK_TIME: 0.15,
        SWAY_AMP: 6, SWAY_HZ: 1.6, LAG_DELAY: 0.06, LAG_MAX: 10, LAG_TAU: 0.15,
        RECOIL_UP: 12, RECOIL_BACK: 4, RECOIL_TAU: 0.10,
        VM_ANCHOR_X: 0.72, VM_ANCHOR_Y: 0.85,
        VM_DROP: 40, VM_ROT: 25, VM_TILT: -0.12,
        /* 开火时枪口朝向射击方向（屏幕准星）：几何角自适应横竖屏，GAIN 控制抬起幅度；
         * TAU 快速抬起 / REST_TAU 缓慢落回。 */
        VM_AIM_GAIN: 0.58, VM_AIM_TAU: 0.06, VM_REST_TAU: 0.16,
        RELOAD_DOWN: 0.25, RELOAD_HOLD: 0.90, RELOAD_UP: 0.25,
        MUZZLE_TIME: 0.04, SHELL_LIFE: 0.5,
        PARTICLE_MAX: 64, SHELL_MAX: 8, HOLE_MAX: 32,
        HOLE_SIZE: 0.06, HOLE_OFF: 0.01,
        FOG_START: 10, FOG_RANGE: 40, FPS_MIN: 45,
        /* 性能档位回升（ADR-61）：连续 healthy 帧率 >= FPS_RECOVER（比降级线 FPS_MIN 高 10fps
         * 形成迟滞带）持续 PERF_RECOVER_SEC 秒才回升一级，防止阈值附近来回抖动降级/回升。
         * #14 抖动迟滞（ADR-64）：p90/预算比越过 PERF_JITTER_DROP 才判抖降级，回落到 PERF_JITTER_HOLD
         * 以下才解除——两阈值形成迟滞带，避免同一比例在升降两向反复越线。升档后 PERF_UP_COOL 秒
         * 禁止任何档位动作，吸收 resize 重建 backing store 的慢帧（防升档动作自激再降级）。 */
        FPS_RECOVER: 55, PERF_RECOVER_SEC: 6,
        PERF_JITTER_DROP: 1.8, PERF_JITTER_HOLD: 1.3, PERF_UP_COOL: 12,
        /* #16 升档试探失败锁定（ADR-66）：升档后冷却期内若该档位仍抖/慢，判其在本机不可用，
         * 本局不再升回该档（0=关闭锁定、退回 #14 会反复试探）。重开游戏重置后可再试探一次。 */
        PERF_PROMO_LOCK: 1
    };

    function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }

    /* 仅接受 #rgb / #rrggbb；按 f 缩放通道。解析失败原样返回。
     * 只在主题刷新时调用，绝不在逐帧热路径里执行。 */
    function shade(c, f) {
        c = (c || '').trim();
        var r, g, b;
        if (c.charAt(0) !== '#') return c;
        if (c.length === 4) {
            r = parseInt(c.charAt(1) + c.charAt(1), 16);
            g = parseInt(c.charAt(2) + c.charAt(2), 16);
            b = parseInt(c.charAt(3) + c.charAt(3), 16);
        } else if (c.length >= 7) {
            r = parseInt(c.substr(1, 2), 16);
            g = parseInt(c.substr(3, 2), 16);
            b = parseInt(c.substr(5, 2), 16);
        } else { return c; }
        if (isNaN(r) || isNaN(g) || isNaN(b)) return c;
        r = Math.round(clamp(r * f, 0, 255));
        g = Math.round(clamp(g * f, 0, 255));
        b = Math.round(clamp(b * f, 0, 255));
        return '#' + ((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1);
    }

    CS.Util = { clamp: clamp, shade: shade };
})(window);
