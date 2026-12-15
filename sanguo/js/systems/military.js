/**
 * 三国策略游戏 · 军事系统（Wave 2 · military）
 * 依赖：game-config.js（军事参数）、game-state.js、command.js、game-data.js、pixel-art.js（势力名）
 * 职责：attack 出兵（march）/ 每日行军推进与战斗结算（settleMarch）。
 *      输入 (state, params, faction)，返回 { ok, msg, ... }，只改 GameState，不碰 DOM。
 *      战报（出兵/攻下/受挫/进驻）统一由本系统写入 GS.log——AI 与玩家共用一套格式。
 * 公式常量集中在 game-config.js 的 MILITARY，便于一处调参。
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

  var armySeq = 0;           // army id 序号：4× 快进连发多路兵防 id 碰撞

  function factionName(id) {
    return (PA && PA.FACTIONS[id] && PA.FACTIONS[id].name) || '中立';
  }
  function pushLog(text) {
    var s = GS.getState();
    s.log.push(text);
    if (s.log.length > 12) s.log.shift();
  }
  function fmt(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }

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
      troops: troops, generalId: params.generalId || null,
      progress: 0, path: path,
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

  // ---------- 每日行军推进 + 抵达结算（挂 Clock.updateMarch） ----------
  function settleMarch(state) {
    state = state || GS.getState();
    var day = state.clock.day;
    var remain = [];
    state.armies.forEach(function (u) {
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
          return;
        }
        var garrison = pass ? pass.troops : 0;
        var atkP = u.troops * PARAMS.atkPct;
        var defP = garrison * PARAMS.defPct + PARAMS.wallBonus;   // 关隘天险 = 墙加成同级
        if (atkP > defP) {
          var oldPOwner = pass && pass.owner ? factionName(pass.owner) : '中立';
          if (pass) {
            pass.owner = u.owner;
            pass.troops = Math.round(atkP * PARAMS.winCapturePct); // 胜方留驻关隘
          }
          src.troops += Math.round(u.troops * PARAMS.winSurvivorPct);
          GS.emit('pass:changed', { id: u.to, from: oldPOwner, to: u.owner });
          pushLog('第 ' + day + ' 日 · ' + factionName(u.owner) + ' 攻占 ' + tgtName + '（原属 ' + oldPOwner + '），走廊打通，通行无阻！');
          var MSP = global.Milestones;                      // 夺关里程碑（配置里 target 指定关隘）
          if (MSP && MSP.notify) MSP.notify('pass', { passId: u.to, factionId: u.owner });
        } else {
          if (pass) pass.troops = Math.round(pass.troops * PARAMS.passGarrisonFactor);
          src.troops += Math.round(u.troops * PARAMS.loseSurvivorPct);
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
        return;
      }
      var hasWall = tgt.buildings.some(function (b) { return (b.type || b) === '城墙'; });
      // Wave 5 防守姿态：未到期则守军 = 城内兵力 + 布防兵力，战力系数用 (defPct + bonus)，城墙 wallBonus 照常叠加
      var posture = tgt.defend && day <= tgt.defend.until ? tgt.defend : null;
      var guard = tgt.troops + (posture ? posture.sentries : 0);
      var atk = u.troops * PARAMS.atkPct;
      var def = guard * (PARAMS.defPct + (posture ? posture.bonus : 0)) + (hasWall ? PARAMS.wallBonus : 0);
      if (atk > def) {
        var oldF = factionName(tgt.owner);
        tgt.owner = u.owner;                               // GS 动态归属改 → 涂色与旗帜即时反映
        tgt.troops = Math.round(atk * PARAMS.winCapturePct);
        tgt.defend = { until: 0, bonus: 0, sentries: 0 };  // 城破则布防瓦解，新主不继承姿态
        src.troops += Math.round(u.troops * PARAMS.winSurvivorPct);
        GS.emit('city:changed', { id: tgt.id, from: oldF, to: u.owner });
        pushLog('第 ' + day + ' 日 · ' + factionName(u.owner) + ' 攻下 ' + tgtName + '（原属 ' + oldF + '），版图变更！');
      } else {
        tgt.troops = Math.round(tgt.troops * PARAMS.loseDefenderPct);  // 守军折损
        if (posture) posture.sentries = Math.round(posture.sentries * PARAMS.loseDefenderPct);  // 布防兵同样伤亡
        src.troops += Math.round(u.troops * PARAMS.loseSurvivorPct);
        pushLog('第 ' + day + ' 日 · ' + factionName(u.owner) + ' 进攻 ' + tgtName + ' 受挫' +
          (posture ? '（' + tgtName + ' 设防，守军战力 +' + Math.round(posture.bonus * 100) + '%）' : '') + '，残部退回');
        // 设防期间击退来攻 → 解锁「守住一次进攻」里程碑（milestones.js 加载顺序无关，运行时取）
        if (posture) {
          var MS = global.Milestones;
          if (MS && MS.notify) MS.notify('defendHold', { cityId: tgt.id, factionId: tgt.owner });
        }
      }
    });
    state.armies = remain;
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
    march: march,
    defend: defend,
    settleDefend: settleDefend,
    settleMarch: settleMarch,
    routeTo: routeTo,          // 出兵面板寻路（目标可达性/最短路线）
    routeBlockers: routeBlockers,  // 不可达目标「需先占领哪些关隘」（面板灰显原因，只读推演）
    routeLegs: routeLegs,      // 逐段天数（视图按段分配行军进度）
    routeDays: routeDays,      // 全程天数（面板标注/敌关出发节点/settleMarch 同源）
    nodeName: nodeName
  };
})(typeof window !== 'undefined' ? window : global);
