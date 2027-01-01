/**
 * 三国策略游戏 · 军事系统（Wave 2 · military）
 * 依赖：game-config.js（军事参数）、game-state.js、command.js、game-data.js、pixel-art.js（势力名）
 * 职责：attack 出兵（march）/ 每日行军推进与抵达结算（settleMarch）/ 围城相持每日结算（settleSiege）；
 *      可达集（routeTo/sourcesTo/attackOptions）也在此层——出兵面板与 AI 取目标必须共用，不得各建一套邻接。
 *      输入 (state, params, faction)，返回 { ok, msg, ... }，只改 GameState，不碰 DOM。
 *      战报（出兵/攻下/受挫/进驻/围城）统一由本系统写入 GS.log——AI 与玩家共用一套格式。
 * 公式常量集中在 game-config.js 的 MILITARY，围城规则集中在 SIEGE，便于一处调参。
 * 抵达判定三档（Wave 5.2，§3.9）：战力比 ≥ swiftRatio 当日速克、< withdrawRatio 当日退回、
 * 其间转围城相持（army.phase='siege' + city.siege，双方逐日损耗后重算，可破城可退兵）。
 * 关隘仍单日结算：关口无民心/粮草可耗，天险一战定胜负，围城只适用于城池。
 * Wave 3 子批② 五维接入：army.generalId = 出发城指挥（§3.7），攻方战力 ×领将倍率、守方战力 ×守将倍率、
 * 单路带兵上限按指挥统御定——倍率一律运行时取 global.Talent，未任命即 1，数值与本文档所述 Wave 2/5 口径逐位一致。
 */
(function (global) {
  'use strict';

  var CFG = global.GameConfig;
  var GS = global.GameState;
  var CMD = global.Command;
  var GD = global.GameData;
  var PA = global.PixelArt;
  if (!CFG || !GS || !CMD || !GD) throw new Error('game-config.js / game-state.js / command.js / game-data.js must load first');

  // ---------- 可调参数（来自统一配置中心，PARAMS 别名保持对外 API） ----------
  var PARAMS = CFG.MILITARY;
  var SIEGEP = CFG.SIEGE;                 // 围城相持规则（Wave 5.2）

  var armySeq = 0;           // army id 序号：4× 快进连发多路兵防 id 碰撞
  var rng = Math.random;     // 可注入：setRng(fn) 让回归脚本跑出确定的疫病/夜袭序列（与 events/talent/scout 同约定）

  function factionName(id) {
    return (PA && PA.FACTIONS[id] && PA.FACTIONS[id].name) || '中立';
  }
  function pushLog(text) {
    var s = GS.getState();
    s.log.push(text);
    if (s.log.length > 12) s.log.shift();
  }
  function fmt(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }

  /**
   * 战况广播（Wave 5.1）：行军抵达结算与围城终局的每条分支都发一次 'battle'，供视图层在目标节点铺
   * 激战场 / 战损飘字 / 易主脉冲，并决定战况 toast。载荷只描述事实（谁打谁、多少兵、结果），
   * 不含任何渲染参数；def 为 null 表示中立守军。kind：reinforce 进驻 / capture 攻下 / siege 转入围城 /
   * repel 被击退 / riot 围城民变 / night 守军夜袭。
   * repel 额外带回撤事实：fromId 归建节点、survivors 残部兵力、path 原行军路线（视图沿同一条路倒序退回）；
   * siege 同样带 fromId / path（围军从哪儿来，退兵时视图仍要画同一条路）。
   */
  function emitBattle(p) { GS.emit('battle', p); }

  /** 原行军路线快照（repel 载荷）：拷贝一份，避免视图持有的引用被后续结算改动 */
  function marchPath(u) {
    return (u.path && u.path.length > 1 ? u.path : [u.from, u.to]).slice();
  }

  /**
   * 五维接入（Wave 3 子批②，§3.7）：领将倍率一律运行时取 global.Talent，本模块不写五维系数。
   * 未任命（generalId/commanderId 为空）或 talent.js 缺席 → 倍率恒为 1，出兵与守城数值退回 Wave 2 基线。
   */
  function atkMultOf(generalId, state) {
    var T = global.Talent;
    return T && generalId ? T.atkMult(T.generalById(generalId, state || GS.getState())) : 1;
  }
  /** 军事系科技倍率（Wave 6 步骤③）：tech.js 缺席或旧档无记录 → 恒 1，战力退回基线 */
  function techWarMult(fid, state) {
    var T = global.Tech;
    return T ? T.warMult(state || GS.getState(), fid) : 1;
  }
  /** 攻方战力（settleMarch 抵达判定 / settleSiege 每日重算 / 面板预判 / 驰援推演共用）＝兵力 × atkPct × 领将倍率 × 军事系科技 */
  function atkOf(u, state) { return u.troops * PARAMS.atkPct * atkMultOf(u.generalId, state) * techWarMult(u.owner, state); }
  /** 守方将领倍率（本城指挥统御；关隘不设职、副本无 commanderId 时即 1） */
  function defMultOf(tgt, state) {
    var T = global.Talent;
    return T ? T.defMult(state || GS.getState(), tgt) : 1;
  }

  /**
   * 守方现状（settleMarch 抵达判定、settleSiege 每日重算、assaultOutlook 面板预判的共同公式来源）：
   * guard = 城内兵力 + 未到期布防兵力；def = guard ×（基础 defPct + 设防 bonus）× 守将统御倍率 × 守方军事系科技 + 城墙加成 × 剩余比。
   * wallLeft 只在围城期间 <1（城墙逐日磨损），单日结算恒为 1，与 Wave 5 口径完全一致。
   * forceWall=true 用于关隘：无建筑列表但天险与城墙同级（保持原 defP 算法不变）。
   * mult 随结果一起返回：驰援预判要按同一斜率反解最小增兵，绝不在装配层重算一遍。
   */
  function defenseOf(tgt, day, wallLeft, forceWall) {
    var hasWall = !!forceWall || (tgt.buildings || []).some(function (b) { return (b.type || b) === '城墙'; });
    var posture = tgt.defend && tgt.defend.until && day <= tgt.defend.until ? tgt.defend : null;
    var guard = tgt.troops + (posture ? posture.sentries : 0);
    var wall = hasWall ? PARAMS.wallBonus * (wallLeft == null ? 1 : wallLeft) : 0;
    var mult = defMultOf(tgt) * techWarMult(tgt.owner);   // Wave 6 ③：守方军事系科技与统御倍率同乘（城墙项不乘）
    return {
      guard: guard, posture: posture, hasWall: hasWall, mult: mult,
      def: guard * (PARAMS.defPct + (posture ? posture.bonus : 0)) * mult + wall
    };
  }
  /** 战力比：守方战力为 0（空城无墙）视为无穷优势，直接走速克 */
  function atkRatio(atk, def) { return def > 0 ? atk / def : Infinity; }
  /** 该城是否已有围军（factionId 省略 = 任意势力），供并军与 siege 清理判定 */
  function hasBesieger(armies, cityId, factionId) {
    for (var i = 0; i < (armies || []).length; i++) {
      var a = armies[i];
      if (a.phase === 'siege' && a.to === cityId && (!factionId || a.owner === factionId)) return a;
    }
    return null;
  }
  /** 同处一城下的异势力围军路数（争城干涉的计数来源：三方争同一要城时彼此不容） */
  function rivalBesiegers(armies, u, cityId) {
    var n = 0;
    (armies || []).forEach(function (a) {
      if (a !== u && a.phase === 'siege' && a.to === cityId && a.owner !== u.owner) n++;
    });
    return n;
  }

  // ---------- 路网图：城↔城（CITY_DEFS.neighbors，剔除关隘 id）+ 城↔关（PASS_DEFS.link） ----------
  // 邻接按无向图规范化（数据曾出现城侧 neighbors 单向缺反向），缺反向边自动补齐；
  // 边权取地图道路折线格数（GD.roadPath），与行军轨迹同源——寻路最小化的正是玩家看到的行军天数
  var routeCache = null;
  function graph() {
    if (routeCache) return routeCache;
    var g = {};
    function addEdge(a, b) {
      if (!g[a]) return;
      for (var i = 0; i < g[a].length; i++) if (g[a][i].id === b) return;
      g[a].push({ id: b, tiles: Math.max(1, GD.roadPath(a, b).length - 1) });
    }
    GD.CITY_DEFS.forEach(function (c) { g[c.id] = []; });
    GD.PASS_DEFS.forEach(function (p) { g[p.id] = []; });
    GD.CITY_DEFS.forEach(function (c) {
      (c.neighbors || []).forEach(function (id) {
        if (!GD.cityById(id)) return;                      // 关隘 id 不在城图里，由 link 补
        addEdge(c.id, id); addEdge(id, c.id);
      });
    });
    GD.PASS_DEFS.forEach(function (p) {
      (p.link || []).forEach(function (id) { addEdge(p.id, id); addEdge(id, p.id); });
    });
    routeCache = g;
    return g;
  }

  // 单段行军天数 = 道路格数 ÷ 每日行军格数（不足 1 日按 1 日计）
  function legDays(tiles) { return Math.max(1, Math.round(tiles / PARAMS.marchTilesPerDay)); }
  function edgeTiles(a, b) {
    var nbs = graph()[a] || [];
    for (var i = 0; i < nbs.length; i++) if (nbs[i].id === b) return nbs[i].tiles;
    return 1;
  }
  /** 逐段天数，与 path 一一对应（长度 = path.length - 1），视图按此分配各段行程 */
  function routeLegs(path) {
    var out = [];
    if (!path) return out;
    for (var i = 0; i + 1 < path.length; i++) out.push(legDays(edgeTiles(path[i], path[i + 1])));
    return out;
  }
  /** 全程行军天数（出兵面板标注、敌关出发节点、settleMarch 共用，不再各处按跳数估算） */
  function routeDays(path) {
    return routeLegs(path).reduce(function (a, b) { return a + b; }, 0);
  }

  // 节点归属：一律读传入的 state（寻路/推演与快照同源，不隐式回落到实时全局状态）
  function nodeOwner(state, id) {
    var st = state || GS.getState();
    var cs = (st && st.cities) || [];
    for (var i = 0; i < cs.length; i++) if (cs[i].id === id) return cs[i].owner;
    var ps = (st && st.passes) || [];
    for (var j = 0; j < ps.length; j++) if (ps[j].id === id) return ps[j].owner;
    return undefined;
  }
  function nodeName(id) {
    var c = GD.cityById(id), p = GD.passById(id);
    return (c && c.name) || (p && p.name) || id;
  }

  /**
   * 行军寻路（Dijkstra，代价 = 道路格数）：中间节点必须是己方节点（己方城池 + 已占关隘），
   * 未占关隘挡路（"占领后通行无阻"）；代价与 routeDays 同源，所以最短路即最少天数路。
   * 同格数时跳数少者优先、再按节点序，保证同一局面每次算出的路线一致（虚线不跳变）。
   * 目标可为任意节点：己方城=调兵；敌城/关隘=攻打（须与某个可达己方节点相邻）。
   * allowIds：**只读推演用的假设占领名单**（面板算"需先打通哪个关隘"时传入），不影响真实行军。
   * 返回完整路径 [from, ...中途己方节点..., to]，不可达返回 null。
   */
  function routeTo(state, fromId, toId, factionId, allowIds) {
    if (fromId === toId) return null;
    var g = graph();
    var allow = {};
    (allowIds || []).forEach(function (id) { allow[id] = 1; });
    var cost = {}, hops = {}, prev = {}, done = {};
    cost[fromId] = 0; hops[fromId] = 0; prev[fromId] = null;
    for (;;) {
      var cur = null;
      Object.keys(cost).forEach(function (n) {
        if (done[n]) return;
        if (cur === null || cost[n] < cost[cur] || (cost[n] === cost[cur] && hops[n] < hops[cur])) cur = n;
      });
      if (cur === null) break;
      if (cur === toId) break;                                 // 目标已定距，无需继续铺开
      done[cur] = 1;
      (g[cur] || []).forEach(function (e) {
        if (done[e.id]) return;
        if (e.id !== toId && !allow[e.id] && nodeOwner(state, e.id) !== factionId) return;  // 非己方节点不可作中途驿站
        var nc = cost[cur] + e.tiles, nh = hops[cur] + 1;
        if (!(e.id in cost) || nc < cost[e.id] || (nc === cost[e.id] && nh < hops[e.id])) {
          cost[e.id] = nc; hops[e.id] = nh; prev[e.id] = cur;
        }
      });
    }
    if (!(toId in cost)) return null;
    var path = [toId];
    for (var p = prev[toId]; p !== null; p = prev[p]) path.unshift(p);
    return path;
  }

  function combos(list, size) {
    var out = [];
    (function walk(start, picked) {
      if (picked.length === size) { out.push(picked.slice()); return; }
      for (var i = start; i < list.length; i++) { picked.push(list[i]); walk(i + 1, picked); picked.pop(); }
    })(0, []);
    return out;
  }

  /**
   * 出兵面板用：目标不可达时，给出「还要占领哪些关隘」的最小名单。
   * 返回 [] = 现在就能到；['yangping',…] = 占领这些关隘即可到；null = 占哪个都没用（本就不相连，需先取相邻城）。
   */
  function routeBlockers(state, fromId, toId, factionId) {
    if (routeTo(state, fromId, toId, factionId)) return [];
    var free = (state.passes || []).filter(function (p) { return p.owner !== factionId; }).map(function (p) { return p.id; });
    for (var size = 1; size <= free.length; size++) {
      var list = combos(free, size);
      for (var i = 0; i < list.length; i++) {
        if (routeTo(state, fromId, toId, factionId, list[i])) return list[i];
      }
    }
    return null;
  }

  /** 节点目录（城 + 关）+ 按**传入 state** 取动态节点：归属与兵力必须和 routeTo 同源，不回落 GS 单例 */
  function allNodes() { return GD.CITY_DEFS.concat(GD.PASS_DEFS); }
  function dynIn(st, id) {
    var arr = GD.passById(id) ? (st.passes || []) : (st.cities || []);
    for (var i = 0; i < arr.length; i++) if (arr[i].id === id) return arr[i];
    return null;
  }

  /**
   * 攻打 / 驰援某节点的己方出发节点（反向出兵）：己方城池 + 已占关隘里，凡能沿 routeTo 走廊走到目标者。
   * 出兵面板（view-ui.attackSources）与 AI 解围共用此函数，杜绝「面板列得出、AI 想不起」。
   * 返回按行军天数升序的 [{id,name,troops,days,isPass,path}]。
   */
  function sourcesTo(state, targetId, factionId) {
    var st = state || GS.getState(), out = [];
    allNodes().forEach(function (n) {
      if (n.id === targetId) return;
      var dyn = dynIn(st, n.id);
      if (!dyn || dyn.owner !== factionId) return;                    // 只能从己方节点出征
      var path = routeTo(st, n.id, targetId, factionId);
      if (!path) return;
      out.push({ id: n.id, name: n.name, troops: dyn.troops, days: routeDays(path),
        isPass: !!GD.passById(n.id), path: path });
    });
    out.sort(function (a, b) { return a.days - b.days; });
    return out;
  }

  /**
   * 势力级可出兵目标（AI 扩张用）：每个己方出发节点 × routeTo 可达的非己方目标，按天数升序。
   * 必须以寻路为准，不能按城池 neighbors 一跳取目标——夺下边关后该关成了己方节点被邻接表排除，
   * 关后敌城又与该城不相邻，于是「占完阳平关再也打不到长安」，走廊打通在决策层完全没体现。
   * 返回 [{fromId,fromName,fromTroops,fromIsPass,toId,toName,isPass,days}]；无可出兵目标返回 []。
   */
  function attackOptions(state, factionId) {
    var st = state || GS.getState(), out = [];
    allNodes().forEach(function (src) {
      var s = dynIn(st, src.id);
      if (!s || s.owner !== factionId) return;
      allNodes().forEach(function (n) {
        if (n.id === src.id) return;
        var dyn = dynIn(st, n.id);
        if (!dyn || dyn.owner === factionId) return;                  // 己方目标是调兵进驻，不算出兵
        var path = routeTo(st, src.id, n.id, factionId);
        if (!path) return;
        out.push({ fromId: src.id, fromName: src.name, fromTroops: s.troops, fromIsPass: !!GD.passById(src.id),
          toId: n.id, toName: n.name, isPass: !!GD.passById(n.id), days: routeDays(path) });
      });
    });
    out.sort(function (a, b) { return a.days - b.days; });
    return out;
  }

  // ---------- 出兵（Command 'attack'）：校验 → 寻路 → 扣兵 → 造 army ----------
  // 出发节点可为己方城池或己方关隘（驻军出关调动/出击）
  function march(state, params, faction) {
    var srcDef = GD.cityById(params.cityId);
    var srcPass = GD.passById(params.cityId) ? GS.passById(params.cityId) : null;
    var src = srcDef ? GS.cityById(params.cityId) : srcPass;
    if (!src || src.owner !== faction.id) return { ok: false, msg: '只能从本势力城池/关隘出兵' };
    var toId = params.toId;
    if (!GD.cityById(toId) && !GD.passById(toId)) return { ok: false, msg: '目标不存在' };
    if (toId === params.cityId) return { ok: false, msg: '目标与出发地相同' };
    var troops = Math.round(params.troops);
    if (isNaN(troops) || troops < PARAMS.minTroops) return { ok: false, msg: '出兵至少 ' + fmt(PARAMS.minTroops) + ' 兵' };
    if (troops > src.troops) return { ok: false, msg: '兵力不足（城内现 ' + fmt(src.troops) + '）' };
    // Wave 3 子批②：随行将领默认取出发城指挥（面板无需另选），委任后单路带兵受其统御约束
    var generalId = params.generalId || src.commanderId || null;
    var T = global.Talent;
    var cap = T ? T.marchCap(state, src) : Infinity;
    if (troops > cap) {
      return { ok: false, msg: nodeName(src.id) + ' 指挥带兵上限 ' + fmt(cap) +
        '（统御 ' + (T.generalById(src.commanderId, state) || {}).command + '）：改任高统御武将、解任指挥，或分路出兵' };
    }

    var path = routeTo(state, params.cityId, toId, faction.id);
    if (!path) {
      var need = routeBlockers(state, params.cityId, toId, faction.id);
      return { ok: false, msg: need && need.length
        ? '无可行军路线：须先占领 ' + need.map(nodeName).join(' + ') + '（未占关隘不能当驿站）'
        : '无可行军路线：' + nodeName(params.cityId) + ' 与 ' + nodeName(toId) + ' 之间没有相连道路，须先取得途中城池' };
    }
    var days = routeDays(path);

    src.troops -= troops;
    var day = state.clock.day;
    var army = {
      id: 'a' + day + '_' + faction.id + '_' + toId + '_' + (++armySeq),
      owner: faction.id, fromId: params.cityId, toId: toId,
      troops: troops, generalId: generalId,
      progress: 0, path: path,
      phase: 'march',                     // march 在途 / siege 围城相持（抵达不克后置为 siege，见 settleSiege）
      from: params.cityId, to: toId, eta: day + days       // 兼容旧字段名
    };
    state.armies.push(army);
    GS.emit('army:spawn', army);
    var tgt = GS.cityById(toId);
    var passEntry = GD.passById(toId) ? GS.passById(toId) : null;
    var isPassTarget = !!passEntry;                    // 关隘目标
    var isGarrison = isPassTarget
      ? (passEntry.owner === faction.id)               // 己方关隘 = 调兵增援驻军
      : (tgt && tgt.owner === faction.id);             // 己方城 = 调兵进驻
    var verbLog = isGarrison ? '调兵' : (isPassTarget ? '出兵占' : '出兵攻');
    var verbMsg = isGarrison ? '赴 ' : (isPassTarget ? '占 ' : '攻 ');
    pushLog('第 ' + day + ' 日 · ' + factionName(faction.id) + '·' + nodeName(params.cityId) + ' ' + verbLog + ' ' + nodeName(toId) + '（兵 ' + fmt(troops) + '，' + days + ' 日后抵达）');
    GS.emit('city:changed', { id: params.cityId, op: 'march' });
    return { ok: true, msg: (isGarrison ? '调兵 ' : '出兵 ') + fmt(troops) + ' ' + verbMsg + nodeName(toId) + '，' + days + ' 日后抵达', army: army };
  }

  // ---------- 防守指令（Wave 5，Command 'defend'，规则见 DEVELOPMENT-PLAN §3.6）----------
  /**
   * 三档投入换限时守军战力加成：仅己方城池、投兵后城内留 ≥minKeep 兵、势力金币按档全额扣
   * （重申即重付，防零成本续期），投兵差额多退少补；到期由 clock 的 settleDefend 清零且不退还兵力。
   */
  function defend(state, params, faction) {
    var D = PARAMS.defend;
    var lv = Math.round(Number(params.level));
    var tier = D.tiers[lv - 1];
    if (!tier) return { ok: false, msg: '防守档位无效（1=警戒 / 2=固守 / 3=死守）' };
    if (GD.passById(params.cityId)) return { ok: false, msg: '关隘沿用天险固定加成，不支持设防' };
    var city = GS.cityById(params.cityId);
    if (!city || city.owner !== faction.id) return { ok: false, msg: '只能为本势力城池设防' };
    var day = state.clock.day;
    var cur = city.defend || { until: 0, bonus: 0, sentries: 0 };
    var held = day <= cur.until ? cur.sentries : 0;              // 过期姿态的兵力已随到期消耗掉
    var pool = city.troops + held;                               // 含已布防兵力的可动员总数（重下令口径稳定）
    var want = Math.floor(pool * tier.troopsPct);
    var need = Math.max(0, want - held);
    if (city.troops - need < D.minKeep) {
      return { ok: false, msg: '投兵后城内至少留 ' + fmt(D.minKeep) + ' 兵（本档需投 ' + fmt(need) + '，城内仅 ' + fmt(city.troops) + '）' };
    }
    if (faction.gold < tier.gold) return { ok: false, msg: '金币不足（需 ' + fmt(tier.gold) + '，现有 ' + fmt(faction.gold) + '）' };
    faction.gold -= tier.gold;
    city.troops -= (want - held);                                // 升档补投、降档退回（多退少补）
    city.defend = { level: lv, until: day + D.durationDays, bonus: tier.bonus, sentries: want };
    pushLog('第 ' + day + ' 日 · ' + factionName(faction.id) + '·' + nodeName(city.id) +
      ' ' + tier.label + '设防：投兵 ' + fmt(want) + '、耗金 ' + fmt(tier.gold) + '，守军战力 +' +
      Math.round(tier.bonus * 100) + '%（至第 ' + city.defend.until + ' 日）');
    GS.emit('city:changed', { id: city.id, op: 'defend' });
    return { ok: true, msg: tier.label + '设防：' + nodeName(city.id) + ' 投兵 ' + fmt(want) + ' · −' +
      fmt(tier.gold) + ' 金 · 守军战力 +' + Math.round(tier.bonus * 100) + '%（至第 ' + city.defend.until + ' 日）',
      defend: city.defend };
  }

  // ---------- 抵达与围城的共用终局结算（抽成函数以保证单日速克与围城破城走同一条链路）----------
  /**
   * 城池陷落：易主 + 新主按战力留驻 + 攻方残部归建 + 布防瓦解。
   * siegeDays > 0 表示经围城相持后破城（战报带相持日数）；via='surrender' 表示民心崩溃、
   * 城内应开降（不战而得，战报另说原因）。事件序保持「先 city:changed 再 battle」。
   */
  function captureCity(u, src, tgt, d, atk, day, siegeDays, via) {
    var defOwner = tgt.owner;                            // 城破前的归属，供战况事件报原主
    var oldF = factionName(defOwner);
    tgt.owner = u.owner;                                 // GS 动态归属改 → 涂色与旗帜即时反映
    tgt.troops = Math.round(atk * PARAMS.winCapturePct);
    tgt.defend = { until: 0, bonus: 0, sentries: 0 };    // 城破则布防瓦解，新主不继承姿态
    tgt.siege = null;                                    // 围城随破城结束
    var TL = global.Talent;                              // Wave 3：旧主任命一律解除（失任不叛降，新主从零任命）
    if (TL && TL.releaseCity) TL.releaseCity(tgt, GS.getState());
    // §3.7 归属分层第二刀：城破即让据该城的诸侯降附夺方（与登用是两条入口，故不经 Command）
    var joined = TL && TL.surrenderNobles ? TL.surrenderNobles(tgt, GS.getState()) : [];
    var DP = global.Diplomacy;                           // Wave 3 子批③：夺他邦之城即邦交恶化，夺盟邦之城即背盟（中立城无邦交，不触发）
    if (defOwner && DP && DP.onCapture) DP.onCapture(GS.getState(), u.owner, defOwner);
    // 灭国清算（Wave 4 遗留 · 2026-12-31）：末城易主即对该势力一次性清算（残部溃散/全员在野/亡国之君可登用）
    var TLZ = global.Talent;
    if (defOwner && TLZ && TLZ.onFactionFall) {
      var stNow = GS.getState();
      var leftCities = 0;
      stNow.cities.forEach(function (c) { if (c.owner === defOwner) leftCities++; });
      if (!leftCities) TLZ.onFactionFall(stNow, defOwner);
    }
    src.troops += Math.round(u.troops * PARAMS.winSurvivorPct);
    GS.emit('city:changed', { id: tgt.id, from: oldF, to: u.owner });
    emitBattle({ nodeId: tgt.id, nodeKind: 'city', atk: u.owner, def: defOwner, kind: 'capture',
      via: via || null, atkTroops: u.troops, defTroops: d.guard, day: day });
    // 降附与破城同一条战报（战报上限 12 条），插在「版图变更」之前避免句末叠标点
    var nobleNote = joined.length ? '，' + joined.join('、') + ' 举城降附 ' + factionName(u.owner) : '';
    pushLog((via === 'surrender'
      ? '第 ' + day + ' 日 · ' + nodeName(tgt.id) + ' 民心崩溃，城内应开降，' + factionName(u.owner) + ' 不战而得（原属 ' + oldF + '，相持 ' + siegeDays + ' 日）' + nobleNote
      : '第 ' + day + ' 日 · ' + factionName(u.owner) + ' 攻下 ' + nodeName(tgt.id) + '（原属 ' + oldF + '）' +
        (siegeDays ? '，相持 ' + siegeDays + ' 日城破' : '') + nobleNote + '，版图变更！'));
  }

  /**
   * 攻方退兵（当日难支 / 围城期满不克 / 援军至被压回 / 攻方力竭）：统一走击退链路，
   * 视图据此铺残部回撤（fromId + survivors + path 三项事实与单日击退完全同构）。
   * opts.melee = true（单日败退）：守军按 loseDefenderPct 追加一次交锋折损、攻方只余半数残部；
   * opts.melee = false（围城终局）：损耗已在相持逐日发生，此处不二次扣兵，残部全数归建，
   *   defLoss 取「围城起始守军 − 现守军」，战报带相持日数与原因。
   */
  function repelCity(u, src, tgt, d, day, opts) {
    var defLoss;
    if (opts.melee) {
      defLoss = tgt.troops - Math.round(tgt.troops * PARAMS.loseDefenderPct);
      tgt.troops = Math.round(tgt.troops * PARAMS.loseDefenderPct);          // 守军折损
      if (d.posture) d.posture.sentries = Math.round(d.posture.sentries * PARAMS.loseDefenderPct);  // 布防兵同样伤亡
    } else {
      defLoss = Math.max(0, (((tgt.siege || {}).guard0) || d.guard) - d.guard);
    }
    var survivors = Math.round(u.troops * (opts.melee ? PARAMS.loseSurvivorPct : 1));
    src.troops += survivors;
    tgt.siege = null;
    emitBattle({ nodeId: tgt.id, nodeKind: 'city', atk: u.owner, def: tgt.owner, kind: 'repel',
      atkTroops: u.troops, defTroops: d.guard, defLoss: defLoss, day: day,
      fromId: src.id, survivors: survivors, path: marchPath(u) });
    pushLog('第 ' + day + ' 日 · ' + factionName(u.owner) + ' 进攻 ' + nodeName(tgt.id) + ' 受挫' +
      (d.posture ? '（' + nodeName(tgt.id) + ' 设防，守军战力 +' + Math.round(d.posture.bonus * 100) + '%）' : '') +
      (opts.days ? '，相持 ' + opts.days + ' 日' + (opts.why ? '·' + opts.why : '不克') : '') + '，残部退回');
    // 设防期间击退来攻 → 解锁「守住一次进攻」里程碑（milestones.js 加载顺序无关，运行时取）
    if (d.posture) {
      var MS = global.Milestones;
      if (MS && MS.notify) MS.notify('defendHold', { cityId: tgt.id, factionId: tgt.owner });
    }
  }

  /**
   * 转入围城相持：围军留驻目标节点（phase='siege'，仍留在 state.armies 里，撤退/破城时才出列），
   * 城上挂 siege 计时（since 起始日 / wallLeft 城墙剩余比 / guard0 相持起始守军，供战损口径）。
   */
  function beginSiege(u, src, tgt, d, day) {
    u.phase = 'siege';
    u.progress = 1;
    u.eta = day;                                       // 已抵达：行军插值与来攻预警都不再按在途处理
    tgt.siege = { since: day, wallLeft: 1, guard0: d.guard };
    pushLog('第 ' + day + ' 日 · ' + factionName(u.owner) + '·' + nodeName(src.id) + ' 军至 ' + nodeName(tgt.id) +
      ' 城下，强攻不克，转入围城相持（最长 ' + SIEGEP.maxDays + ' 日）');
    GS.emit('city:changed', { id: tgt.id, op: 'siege' });
    emitBattle({ nodeId: tgt.id, nodeKind: 'city', atk: u.owner, def: tgt.owner, kind: 'siege',
      atkTroops: u.troops, defTroops: d.guard, day: day });
  }

  /** 第二路抵达同一被围城：兵力并入先到的围军（一城一势力一围军），归建沿用主力路线，避免同处多条战报 */
  function mergeSiege(v, u, tgt, day) {
    v.troops += u.troops;
    pushLog('第 ' + day + ' 日 · ' + factionName(u.owner) + '·' + nodeName(u.fromId || u.from) + ' 又至 ' +
      fmt(u.troops) + ' 兵，与城下军合围 ' + nodeName(tgt.id) + '，攻方共 ' + fmt(v.troops) + ' 兵');
    GS.emit('city:changed', { id: tgt.id, op: 'siege' });
    emitBattle({ nodeId: tgt.id, nodeKind: 'city', atk: u.owner, def: tgt.owner, kind: 'siege',
      atkTroops: v.troops, defTroops: tgt.troops + ((tgt.defend && day <= tgt.defend.until) ? tgt.defend.sentries : 0),
      day: day });
  }

  // ---------- 每日行军推进 + 抵达结算（挂 Clock.updateMarch） ----------
  function settleMarch(state) {
    state = state || GS.getState();
    var day = state.clock.day;
    var remain = [];
    state.armies.forEach(function (u) {
      // 围城中的部队不再走抵达结算：留驻目标节点，自次日起由 settleSiege 逐日相持
      if (u.phase === 'siege') { u.progress = 1; remain.push(u); return; }
      var span = routeDays(u.path && u.path.length > 1 ? u.path : [u.from, u.to]);
      // 行军全程进度（视图按 path 多段插值用）
      u.progress = Math.min(1, Math.max(0, (span - (u.eta - day)) / span));
      if (day < u.eta) { remain.push(u); return; }
      var srcId = u.fromId || u.from;
      var src = GS.cityById(srcId) || GS.passById(srcId);  // 残部/幸存归出发节点（城或关隘）
      var tgtName = nodeName(u.to);
      if (!src) return;                                    // 出发节点数据异常：丢弃该部

      // 关隘目标：己方关隘 = 调兵增援驻军；否则战守军（天险守势含固定加成），胜则占领打通走廊
      if (GD.passById(u.to)) {
        var pass = GS.passById(u.to);
        if (pass && pass.owner === u.owner) {
          pass.troops += u.troops;
          pushLog('第 ' + day + ' 日 · ' + factionName(u.owner) + '·' + fmt(u.troops) + ' 兵进驻 ' + tgtName + '，驻军增至 ' + fmt(pass.troops));
          emitBattle({ nodeId: u.to, nodeKind: 'pass', atk: u.owner, def: u.owner, kind: 'reinforce',
            atkTroops: u.troops, defTroops: pass.troops, day: day });
          return;
        }
        var garrison = pass ? pass.troops : 0;
        var atkP = atkOf(u, state);
        // 关隘天险 = 墙加成同级（走 defenseOf，与城池判定、面板预判同一套数）
        var defP = pass ? defenseOf(pass, day, 1, true).def : PARAMS.wallBonus;
        if (atkP > defP) {
          var defPOwner = pass ? pass.owner : null;               // 交战前归属（capture 事件要报原主）
          var oldPOwner = defPOwner ? factionName(defPOwner) : '中立';
          if (pass) {
            pass.owner = u.owner;
            pass.troops = Math.round(atkP * PARAMS.winCapturePct); // 胜方留驻关隘
          }
          src.troops += Math.round(u.troops * PARAMS.winSurvivorPct);
          GS.emit('pass:changed', { id: u.to, from: oldPOwner, to: u.owner });
          emitBattle({ nodeId: u.to, nodeKind: 'pass', atk: u.owner, def: defPOwner, kind: 'capture',
            atkTroops: u.troops, defTroops: garrison, day: day });
          pushLog('第 ' + day + ' 日 · ' + factionName(u.owner) + ' 攻占 ' + tgtName + '（原属 ' + oldPOwner + '），走廊打通，通行无阻！');
          var MSP = global.Milestones;                      // 夺关里程碑（配置里 target 指定关隘）
          if (MSP && MSP.notify) MSP.notify('pass', { passId: u.to, factionId: u.owner });
          // 关口原属某势力即等同夺其地（中立关隘 defPOwner 为 null，不涉邦交）
          var DPD = global.Diplomacy;
          if (defPOwner && DPD && DPD.onCapture) DPD.onCapture(state, u.owner, defPOwner);
        } else {
          if (pass) pass.troops = Math.round(pass.troops * PARAMS.passGarrisonFactor);
          var pSurvivors = Math.round(u.troops * PARAMS.loseSurvivorPct);
          src.troops += pSurvivors;
          emitBattle({ nodeId: u.to, nodeKind: 'pass', atk: u.owner, def: pass ? pass.owner : null, kind: 'repel',
            atkTroops: u.troops, defTroops: garrison, day: day,
            fromId: srcId, survivors: pSurvivors, path: marchPath(u) });
          pushLog('第 ' + day + ' 日 · ' + factionName(u.owner) + ' 进攻 ' + tgtName + ' 受挫，关隘天险难破，残部退回');
        }
        return;
      }

      // 城池目标
      var tgt = GS.cityById(u.to);
      if (!tgt) return;                                    // 数据异常：丢弃该部
      // 结算前重查目标归属（Wave 2 步骤 3）：中途易主为我方 → 改为进驻
      if (tgt.owner === u.owner) {
        tgt.troops += u.troops;
        pushLog('第 ' + day + ' 日 · ' + factionName(u.owner) + '·' + fmt(u.troops) + ' 兵进驻 ' + tgtName);
        GS.emit('city:changed', { id: tgt.id, op: 'garrison' });
        emitBattle({ nodeId: tgt.id, nodeKind: 'city', atk: u.owner, def: u.owner, kind: 'reinforce',
          atkTroops: u.troops, defTroops: tgt.troops, day: day });
        return;
      }
      // ---------- 抵达判定三档（Wave 5.2 §3.9）：速克 / 围城相持 / 难支退回 ----------
      var d = defenseOf(tgt, day, 1);
      var atk = atkOf(u, state);
      var ratio = atkRatio(atk, d.def);
      var veteran = hasBesieger(state.armies, tgt.id, u.owner);   // 本势力已在围 → 并军合围，不重算判定
      if (veteran) { mergeSiege(veteran, u, tgt, day); return; }  // 兵力已并入主力围军，本支出列
      if (ratio >= SIEGEP.swiftRatio) { captureCity(u, src, tgt, d, atk, day, 0); return; }
      if (ratio < SIEGEP.withdrawRatio) { repelCity(u, src, tgt, d, day, { melee: true }); return; }
      beginSiege(u, src, tgt, d, day);
      remain.push(u);                          // 围军留在队列里（phase='siege'），破城或退兵时才出列
    });
    state.armies = remain;
  }

  /**
   * 围城变数环境（粮道断绝 + 统将技能，settleSiege 与 reliefOutlook 共用同一判定）：
   * - cut：被围城所有邻节点（城与关）均不属守方 → 粮道断绝。中立城不运粮，守方连一个落脚邻城都没有才断。
   * - defSkill：守将特技命中 commander.defSkill（守御）→ 守军日损与城墙磨损减免。
   * - atkRelief / foresight：攻方领将特技命中 atkSkill（统略）/ foresightSkill（神算）→ 攻方日损减免 / 事件概率压低。
   * 特技一律运行时经 Talent.generalById 读目录，talent.js 缺席或未任命 → 全部退化关闭，数值退回 Wave 5 基线。
   */
  function supplyCutOf(state, tgt) {
    if (!tgt.owner) return false;                        // 中立城无粮道概念
    var nbs = graph()[tgt.id] || [];
    for (var i = 0; i < nbs.length; i++) {
      if (nodeOwner(state, nbs[i].id) === tgt.owner) return false;   // 守方还握着任一邻节点 → 粮道通
    }
    return true;
  }
  function siegeEnv(state, tgt, generalId) {
    var C = SIEGEP.commander, T = global.Talent;
    var skill = (T && generalId && T.generalById(generalId, state) || {}).skill || null;
    return {
      cut: supplyCutOf(state, tgt),
      defSkill: !!tgt.commanderId && (T && T.generalById(tgt.commanderId, state) || {}).skill === C.defSkill,
      atkRelief: skill === C.atkSkill,
      foresight: skill === C.foresightSkill
    };
  }

  /**
   * 围城一日消耗（settleSiege 逐日结算与 reliefOutlook 抵达日推演共用同一份系数）：
   * 攻方折损（含争城互耗）、守军与布防兵折损、城墙磨损、民心受压。只改数值，不做终局判定。
   * env（siegeEnv）按路传入：断粮加码守损与民心，守御减免守损与墙磨，统略减免攻损——
   * 每路围军各算各的特技，reliefOutlook 也按每路 v 逐一生成 env，两侧口径一致。
   */
  function siegeDailyCost(u, tgt, day, rivals, env) {
    var C = SIEGEP.commander;
    var atkLoss = SIEGEP.atkDailyLossPct * (env && env.atkRelief ? 1 - C.atkLossRelief : 1);
    u.troops = Math.round(u.troops * (1 - atkLoss - SIEGEP.rivalLossPct * (rivals || 0)));
    var defLoss = SIEGEP.defDailyLossPct + (env && env.cut ? SIEGEP.supply.defDailyLossAdd : 0);
    if (env && env.defSkill) defLoss *= 1 - C.defLossRelief;
    tgt.troops = Math.round(tgt.troops * (1 - defLoss));
    var held = tgt.defend && tgt.defend.until && day <= tgt.defend.until ? tgt.defend : null;
    if (held) held.sentries = Math.round(held.sentries * (1 - defLoss));   // 布防兵同样消耗
    tgt.morale = Math.max(0, Math.min(100, (tgt.morale || 0) - SIEGEP.moraleDailyDrop - (env && env.cut ? SIEGEP.supply.moraleDailyAdd : 0)));
    var wear = SIEGEP.wallWearPct * (env && env.defSkill ? 1 - C.wallWearRelief : 1);
    tgt.siege.wallLeft = Math.max(0, tgt.siege.wallLeft * (1 - wear));
    return held;
  }

  /**
   * 久围民疲：民心跌破 riotMorale → 城内生变（守军逃散、墙再遭一次内部损坏）。
   * 每轮围城只生一次（riot 记发生日），避免同一座城天天"民变"把兵力磨到零。
   * 只做状态变更、不广播，因此 settleSiege 与 reliefOutlook 的推演都调它——两侧口径必然一致。
   */
  function applyRiot(tgt, day, held) {
    if (tgt.siege.riot || tgt.morale > SIEGEP.riotMorale) return false;
    tgt.siege.riot = day;
    tgt.troops = Math.round(tgt.troops * (1 - SIEGEP.riotGuardLossPct));
    if (held) held.sentries = Math.round(held.sentries * (1 - SIEGEP.riotGuardLossPct));
    tgt.siege.wallLeft = Math.max(0, tgt.siege.wallLeft * (1 - SIEGEP.riotWallLossPct));
    return true;
  }

  /**
   * 围城相持每日结算（挂 Clock 结算链，行军推进之后、胜负判定之前）：
   * 每支持续围军做一次消耗交换后重算战力比，判破城 / 开降 / 退兵 / 继续相持。
   * 时间站在攻方一边：守军按 defDailyLossPct 折损（伤亡、逃亡、断粮），城墙按 wallWearPct 磨损，
   * 民心按 moraleDailyDrop 受压（既削税收，也通向民变与开降）；攻方只按 atkDailyLossPct 缓慢失血。
   * 相持期两条支线：民心 ≤ riotMorale → 城内生变（守军逃散、墙再损，每轮围城一次）；
   * 城下有异势力围军 → 按 rivalLossPct × 对手路数互相消耗（争城者越多各自折得越快）。
   * 五种终局：① 战力比重新 ≥ swiftRatio → 破城（与抵达速克同一阈值，围城只是把战力差磨平）
   * ② 民心 ≤ surrenderMorale 且围军仍压得住 → 城内应开降（不战而得）
   * ③ 援军入场把战力比压回 withdrawRatio 以下 → 退兵
   * ④ 相持满 maxDays 日不克 → 退兵 ⑤ 围军跌破 minTroops → 力竭退兵。
   * ①②复用 captureCity、③④⑤复用 repelCity，所以单日战与围城战的易主/回撤/里程碑/事件序完全同源。
   * 目标中途易主为我方 → 撤围进驻（围军出列）；城上无围军即清 siege 标记。关隘不参与围城。
   * 返回本日终局的城池 id 列表（供上层与校验脚本观测）。
   */
  function settleSiege(state) {
    state = state || GS.getState();
    var day = state.clock.day;
    var remain = [];
    var ended = [];
    state.armies.forEach(function (u) {
      if (u.phase !== 'siege') { remain.push(u); return; }
      var tgt = GS.cityById(u.to);
      var srcId = u.fromId || u.from;
      var src = GS.cityById(srcId) || GS.passById(srcId);
      if (!tgt || !src) { u.phase = null; remain.push(u); return; }          // 数据异常：交回行军结算兜底
      if (!tgt.siege) tgt.siege = { since: day, wallLeft: 1, guard0: tgt.troops };  // 读档兜底，不让围城无起算日

      // 友军先破了这座城 → 撤围进驻，围军并入守军
      if (tgt.owner === u.owner) {
        tgt.troops += u.troops;
        pushLog('第 ' + day + ' 日 · ' + factionName(u.owner) + '·' + fmt(u.troops) + ' 兵随 ' + nodeName(tgt.id) + ' 易主撤围进驻');
        GS.emit('city:changed', { id: tgt.id, op: 'garrison' });
        emitBattle({ nodeId: tgt.id, nodeKind: 'city', atk: u.owner, def: u.owner, kind: 'reinforce',
          atkTroops: u.troops, defTroops: tgt.troops, day: day });
        ended.push(tgt.id);
        return;
      }

      // 1. 本日消耗交换（同一天多路围军各自结算：守军、城墙、民心按路数叠加承压，围得越紧崩得越快）
      //    争城干涉：城下若还有异势力围军，两军互不相让、日夜相攻，本路按对手路数追加折损
      var rivals = rivalBesiegers(state.armies, u, tgt.id);
      var env = siegeEnv(state, tgt, u.generalId);      // 围城变数环境（断粮 + 双方特技），reliefOutlook 同源
      var held = siegeDailyCost(u, tgt, day, rivals, env);

      // 1a. 粮道断绝：每轮围城只记一次战报（siege.cut 记发生日），消耗加码已并入 siegeDailyCost
      if (env.cut && !tgt.siege.cut) {
        tgt.siege.cut = day;
        pushLog('第 ' + day + ' 日 · ' + nodeName(tgt.id) + ' 邻境尽失，粮道断绝——守军日损加剧、民心再挫');
        GS.emit('city:changed', { id: tgt.id, op: 'siege' });
      }

      // 2. 久围民疲（阈值与扣减见 applyRiot，与驰援预判同一份实现）
      if (applyRiot(tgt, day, held)) {
        pushLog('第 ' + day + ' 日 · ' + nodeName(tgt.id) + ' 民心崩坏（' + tgt.morale + '），围城之下城内生变，' +
          '守军逃散、城墙受损，现余 ' + fmt(tgt.troops) + ' 兵');
        emitBattle({ nodeId: tgt.id, nodeKind: 'city', atk: u.owner, def: tgt.owner, kind: 'riot',
          atkTroops: u.troops, defTroops: tgt.troops, day: day });
        GS.emit('city:changed', { id: tgt.id, op: 'siege' });
      }

      var days = day - tgt.siege.since;                    // 相持已历日数（抵达当日 0，次日起计）
      // 2a. 围城变数（相持满 fromDay 日才掷，命中后走同一消耗链路、当日终局照常重判）：
      //     疫病——每轮最多一次（siege.plague 记发生日），双方无差别折损、守方民心再挫；
      //     夜袭——守军尚有余力才出城劫营，攻方额外失血、夜袭者小股折损（战况层标记 kind:'night'）。
      //     攻方领将有神算 → 两种概率同按 eventChanceRelief 压低。概率事件不入 reliefOutlook 推演（非确定项）。
      var ecRelief = env.foresight ? 1 - SIEGEP.commander.eventChanceRelief : 1;
      if (!tgt.siege.plague && days >= SIEGEP.plague.fromDay && rng() < SIEGEP.plague.chance * ecRelief) {
        tgt.siege.plague = day;
        u.troops = Math.round(u.troops * (1 - SIEGEP.plague.lossPct));
        tgt.troops = Math.round(tgt.troops * (1 - SIEGEP.plague.lossPct));
        if (held) held.sentries = Math.round(held.sentries * (1 - SIEGEP.plague.lossPct));
        tgt.morale = Math.max(0, tgt.morale - SIEGEP.plague.moraleDrop);
        pushLog('第 ' + day + ' 日 · ' + nodeName(tgt.id) + ' 城中疫病流行，围城营垒亦被波及——双方各折 ' +
          Math.round(SIEGEP.plague.lossPct * 100) + '%，守方民心再挫');
        GS.emit('city:changed', { id: tgt.id, op: 'siege' });
      }
      if (tgt.troops >= SIEGEP.night.minGuard && days >= SIEGEP.night.fromDay && rng() < SIEGEP.night.chance * ecRelief) {
        u.troops = Math.round(u.troops * (1 - SIEGEP.night.atkLossPct));
        tgt.troops = Math.round(tgt.troops * (1 - SIEGEP.night.defLossPct));
        pushLog('第 ' + day + ' 日 · ' + nodeName(tgt.id) + ' 守军乘夜出城劫营，攻方' + factionName(u.owner) +
          '营地遭袭折 ' + fmt(u.troops) + ' 前余兵，夜袭者亦有伤亡');
        emitBattle({ nodeId: tgt.id, nodeKind: 'city', atk: tgt.owner, def: u.owner, kind: 'night',
          atkTroops: tgt.troops, defTroops: u.troops, day: day });
        GS.emit('city:changed', { id: tgt.id, op: 'siege' });
      }

      var d = defenseOf(tgt, day, tgt.siege.wallLeft);
      var ratio = atkRatio(atkOf(u, state), d.def);

      // 3. 终局判定：强攻破城 → 民心尽处开降 → 力竭/援至退兵 → 期满退兵，其余继续相持
      if (ratio >= SIEGEP.swiftRatio) {
        captureCity(u, src, tgt, d, atkOf(u, state), day, days);
        ended.push(tgt.id);
      } else if (tgt.morale <= SIEGEP.surrenderMorale && ratio >= SIEGEP.withdrawRatio) {
        // 围军虽未达速克，但城里已无人肯守——开降比强攻更省，走同一条 captureCity 链路
        captureCity(u, src, tgt, d, atkOf(u, state), day, days, 'surrender');
        ended.push(tgt.id);
      } else if (u.troops < PARAMS.minTroops) {
        repelCity(u, src, tgt, d, day, { days: days, why: '攻方力竭' }); ended.push(tgt.id);
      } else if (ratio < SIEGEP.withdrawRatio) {
        repelCity(u, src, tgt, d, day, { days: days, why: '守军援至' }); ended.push(tgt.id);
      } else if (days >= SIEGEP.maxDays) {
        repelCity(u, src, tgt, d, day, { days: days }); ended.push(tgt.id);
      } else {
        GS.emit('city:changed', { id: tgt.id, op: 'siege' });   // 相持中：视图围城环与信息卡按日刷新
        remain.push(u);
      }
    });
    state.armies = remain;
    // 城上已无围军（破城 / 退兵 / 进驻）→ 清被围标记，围城环与信息卡不留残影
    state.cities.forEach(function (c) {
      if (c.siege && !hasBesieger(remain, c.id, null)) c.siege = null;
    });
    return ended;
  }

  /**
   * 出兵面板预判（§3.9）：抵达当日属速克 swift / 围城 siege / 难支 hopeless。
   * 与 settleMarch 共用 defenseOf + atkRatio + SIEGE 阈值，绝不在视图层另算一套；
   * 双方将领加成一并走同一条链路（攻方 = 出发城指挥，守方 = 目标城指挥），所以面板上看到的
   * 战力比与抵达当日结算、与 AI 驰援预判完全一致；mult 回传给面板标注「指挥战力 +x%」。
   * 目标城已在围时（同势力）再派兵只会合围，标记 merged=true，面板据此说明「与城下军合围」。
   * intelTgt 可选：AI 公平化时传入 Scout.intelOf 派生的只读目标视图，公式与面板完全一致而不读真实敌城。
   */
  function assaultOutlook(state, fromId, toId, troops, factionId, intelTgt) {
    var st = state || GS.getState();
    var isPass = !!GD.passById(toId);
    var tgt = intelTgt || (isPass ? GS.passById(toId) : GS.cityById(toId));
    if (!tgt) return null;
    var src = GS.cityById(fromId) || GS.passById(fromId);
    var mult = atkMultOf(src && src.commanderId, st);
    var wallLeft = (!isPass && tgt.siege) ? tgt.siege.wallLeft : 1;
    var d = defenseOf(tgt, st.clock.day, wallLeft, isPass);
    var ratio = atkRatio((troops || 0) * PARAMS.atkPct * mult, d.def);
    var kind = ratio >= SIEGEP.swiftRatio ? 'swift'
      : (isPass || ratio < SIEGEP.withdrawRatio) ? 'hopeless' : 'siege';
    return {
      kind: kind, ratio: ratio, guard: d.guard, def: d.def, isPass: isPass, mult: mult, defMult: d.mult,
      maxDays: kind === 'siege' ? SIEGEP.maxDays : 0,
      merged: !isPass && !!hasBesieger(st.armies, toId, factionId || (GS.playerFaction() || {}).id)
    };
  }

  /**
   * 驰援预判（AI 解围用，§6.6）：从 fromId 派兵驰援被围的 cityId，**推演到援军抵达当日**再判能否把
   * 全部围军的战力比压回 withdrawRatio 以下（压回即 settleSiege 当日判退兵）。
   * 关键在"抵达当日"：围城逐日消耗站在攻方一边，按今天的守军算够、走到城下那天就不够，
   * 所以这里和 settleSiege 共用同一个 siegeDailyCost + defenseOf + atkRatio 逐步推演，绝不在装配层另算。
   * need = 压退所需的最小增兵（含援军自己当日要吃的守军损耗）；reinforce 省略时按 need 测算。
   * 返回 null = 无围军 / 城不存在 / 路线不可达；blocked='fallen' = 援军赶到之前城就会破。
   */
  function reliefOutlook(state, cityId, fromId, reinforce) {
    var st = state || GS.getState();
    var tgt = GS.cityById(cityId);
    if (!tgt || !tgt.siege) return null;
    var siegers = (st.armies || []).filter(function (a) {
      return a.phase === 'siege' && a.to === cityId && a.owner !== tgt.owner;
    });
    if (!siegers.length) return null;
    var path = routeTo(st, fromId, cityId, nodeOwner(st, fromId));   // 出发节点可为己方关隘，归属问 nodeOwner
    if (!path) return null;

    var day = st.clock.day, arrive = routeDays(path);
    var daysLeft = Math.max(0, SIEGEP.maxDays - (day - (tgt.siege.since || day)));
    // 推演全程只动副本：援军抵达日的守军 = 现守军经 arrive 天围城消耗后再并入援军，一步都不能少算
    function copy(c) {
      return {
        id: c.id, troops: c.troops, morale: c.morale, buildings: c.buildings,
        commanderId: c.commanderId || null,   // Wave 3：守将统御倍率随副本走，否则驰援预判与逐日结算不同源
        defend: c.defend ? { until: c.defend.until, bonus: c.defend.bonus, sentries: c.defend.sentries } : c.defend,
        siege: { wallLeft: c.siege.wallLeft == null ? 1 : c.siege.wallLeft, riot: c.siege.riot }
      };
    }
    var sim = copy(tgt), atk = siegers.map(function (a) { return { troops: a.troops, generalId: a.generalId || null }; });
    function oneDay(probe, atkList, d) {
      // 每路围军各自生成围城变数环境（断粮看城、特技看领将），与 settleSiege 的 per-army 口径一致
      atkList.forEach(function (v) { applyRiot(probe, d, siegeDailyCost(v, probe, d, 0, siegeEnv(st, tgt, v.generalId))); });
      return worstRatio(atkList, probe, d);
    }
    var d2 = day, fallen = false;
    // ① 援军还在路上的日子：围城照常逐日消耗（不计争城互耗，给守方留出保守余量）
    for (var step = 1; step < arrive; step++) {
      d2++;
      if (oneDay(sim, atk, d2) >= SIEGEP.swiftRatio) { fallen = true; break; }
    }
    var base = { arrive: arrive, daysLeft: daysLeft, siegers: siegers.length, troops: tgt.troops };
    if (fallen) {
      base.lifts = false; base.blocked = 'fallen'; base.need = 0; base.ratio = 0;
      return base;
    }
    // ② 抵达当日：援军先并入驻军，再吃当日消耗，最后按 settleSiege 的同一个 ratio 判退兵
    var arriveDay = d2 + 1;
    function ratioAfter(add) {
      var probe = copy(sim);
      probe.troops = sim.troops + add;
      return oneDay(probe, atk.map(function (v) { return { troops: v.troops, generalId: v.generalId }; }), arriveDay);
    }
    var r0 = ratioAfter(0);
    var need = 1;
    if (r0 >= SIEGEP.withdrawRatio) {
      // 守方战力随兵力线性（斜率 =（defPct + 布防加成）× 守将统御倍率），据此解出最小增兵；取整与墙/兵合并项再由 ratioAfter 校验收敛。
      // 斜率里的日损口径必须随围城变数同步（断粮加码守损、守御减免、统略减免攻损），否则 need 与 oneDay 推演漂移
      var C = SIEGEP.commander, env0 = siegeEnv(st, tgt, null);
      var defLoss = (SIEGEP.defDailyLossPct + (env0.cut ? SIEGEP.supply.defDailyLossAdd : 0)) * (env0.defSkill ? 1 - C.defLossRelief : 1);
      var worstAtk = 0;
      atk.forEach(function (v) {
        var atkLoss = SIEGEP.atkDailyLossPct * (siegeEnv(st, tgt, v.generalId).atkRelief ? 1 - C.atkLossRelief : 1);
        var t = v.troops * (1 - atkLoss) * PARAMS.atkPct * atkMultOf(v.generalId, st);
        if (t > worstAtk) worstAtk = t;
      });
      var per = (PARAMS.defPct + (sim.defend && sim.defend.until >= arriveDay ? sim.defend.bonus : 0)) * defMultOf(sim, st);
      var def0 = worstAtk / r0;
      need = Math.max(1, Math.ceil(def0 * (r0 / SIEGEP.withdrawRatio - 1) / (per * (1 - defLoss))));
      for (var tries = 0; tries < 24 && ratioAfter(need) >= SIEGEP.withdrawRatio; tries++) {
        need += Math.max(1, Math.ceil(need * 0.1));
      }
    }
    var give = reinforce == null ? need : reinforce;
    base.need = need;
    base.ratio = ratioAfter(give);
    base.lifts = give >= need && base.ratio < SIEGEP.withdrawRatio;
    return base;
  }

  /** 单路带兵上限（面板与出兵校验同一数）：未委任指挥 = 城内兵力，委任后按统御受限 */
  function marchCapOf(state, nodeId) {
    var T = global.Talent;
    var node = state && (GS.cityById(nodeId) || GS.passById(nodeId));
    if (!T || !node || !node.commanderId) return (node && node.troops) || 0;
    return Math.min(node.troops, T.marchCap(state, node));
  }

  /** 多路围军里的最大战力比（守方越弱、攻方越强越接近破城），settleSiege 与 reliefOutlook 共用 */
  function worstRatio(atkList, sim, day) {
    var def = defenseOf(sim, day, sim.siege ? sim.siege.wallLeft : 1).def, worst = 0;
    atkList.forEach(function (v) {
      var r = atkRatio(atkOf(v, GS.getState()), def);
      if (r > worst) worst = r;
    });
    return worst;
  }


  // ---------- 注册到 Command 统一入口 ----------
  CMD.register('attack', march);
  CMD.register('defend', defend);

  /**
   * 每日防御姿态到期清理（挂 Clock 结算链，§3.6）：day > until 即清零，投入兵力不退还
   * （修筑布防是一次性消耗）；旬事件的产出修正过期由 events.js 自理。
   */
  function settleDefend(state) {
    var day = state.clock.day;
    var changed = [];
    state.cities.forEach(function (c) {
      var d = c.defend;
      if (d && d.until && day > d.until) {
        c.defend = { until: 0, bonus: 0, sentries: 0 };
        pushLog('第 ' + day + ' 日 · ' + nodeName(c.id) + ' 防御姿态到期，守军战力回落基础值');
        changed.push(c.id);
      }
    });
    changed.forEach(function (id) { GS.emit('city:changed', { id: id, op: 'defend-expire' }); });
    return changed;
  }

  global.Military = {
    PARAMS: PARAMS,
    SIEGE: SIEGEP,          // 围城相持参数别名（对外只读，配置仍是唯一来源）
    march: march,
    defend: defend,
    settleDefend: settleDefend,
    settleMarch: settleMarch,
    settleSiege: settleSiege,          // Wave 5.2 围城每日结算（挂 Clock 结算链）
    assaultOutlook: assaultOutlook,    // 出兵面板预判（与抵达判定同源）
    reliefOutlook: reliefOutlook,      // 驰援预判（AI 解围用，与 settleSiege 同源）
    defenseOf: defenseOf,              // 守方现状（面板/断言复用，避免另算一套）
    atkOf: atkOf,                      // 攻方战力（Wave 3 子批②：兵力 × 系数 × 领将倍率，全链路同一式）
    atkMultOf: atkMultOf,              // 领将出兵战力倍率（面板标注与结算同源）
    defMultOf: defMultOf,              // 守将统御倍率（同上）
    marchCapOf: marchCapOf,            // 单路带兵上限（面板 max 与出兵校验同一数）
    siegeEnv: siegeEnv,                // 围城变数环境（断粮/特技判定，settleSiege 与 reliefOutlook 同源）
    siegeDailyCost: siegeDailyCost,    // 围城一日消耗（校验脚本断言逐项系数；业务层只经 settleSiege/reliefOutlook 调用）
    supplyCutOf: supplyCutOf,          // 粮道断绝判定（守方邻节点尽失；校验脚本复用）
    setRng: function (fn) { rng = typeof fn === 'function' ? fn : Math.random; },   // 疫病/夜袭概率注入（回归确定性复现）
    routeTo: routeTo,          // 出兵面板寻路（目标可达性/最短路线）
    sourcesTo: sourcesTo,      // 攻打/驰援某节点的己方出发节点（面板反向出兵与 AI 解围同源）
    attackOptions: attackOptions,  // 势力级可出兵目标（AI 扩张按走廊寻路取目标，不再一跳邻接）
    routeBlockers: routeBlockers,  // 不可达目标「需先占领哪些关隘」（面板灰显原因，只读推演）
    routeLegs: routeLegs,      // 逐段天数（视图按段分配行军进度）
    routeDays: routeDays,      // 全程天数（面板标注/敌关出发节点/settleMarch 同源）
    nodeName: nodeName
  };
})(typeof window !== 'undefined' ? window : global);
