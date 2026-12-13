/**
 * 三国策略游戏 · 军事系统（Wave 2 · military）
 * 依赖：game-state.js、command.js、game-data.js、pixel-art.js（势力名）
 * 职责：attack 出兵（march）/ 每日行军推进与战斗结算（settleMarch）。
 *      输入 (state, params, faction)，返回 { ok, msg, ... }，只改 GameState，不碰 DOM。
 *      战报（出兵/攻下/受挫/进驻）统一由本系统写入 GS.log——AI 与玩家共用一套格式。
 * 公式常量集中在顶部 PARAMS（迁移自 prototype.js 旧值，保持 Wave 0 数值基线）。
 */
(function (global) {
  'use strict';

  var GS = global.GameState;
  var CMD = global.Command;
  var GD = global.GameData;
  var PA = global.PixelArt;
  if (!GS || !CMD || !GD) throw new Error('game-state.js / command.js / game-data.js must load first');

  // ---------- 可调参数（迁移自 prototype.js updateMarch，数值保持现值） ----------
  var PARAMS = {
    marchDays: 3,            // 行军耗时（游戏日）
    minTroops: 1000,         // 单次出兵下限（防误操把城池搬空）
    atkPct: 0.45,            // 攻方战力 = 出征兵力 × 此值
    defPct: 0.5,             // 守方战力 = 守军 × 此值
    wallBonus: 8000,         // 有城墙的守方固定加成
    winCapturePct: 0.4,      // 胜：攻方战力 × 此值 = 进驻新占城兵力
    winSurvivorPct: 0.6,     // 胜：出征兵力 × 此值 = 幸存返出发城（对齐旧版 src*0.6 语义）
    loseSurvivorPct: 0.5     // 败：出征兵力 × 此值 = 残部退回（AI 全城兵出征败不至空城连锁崩盘）
  };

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
  // 邻接按无向图规范化（数据曾出现单向边如 济南→濮阳 缺反向），缺反向边自动补齐
  var routeCache = null;
  function graph() {
    if (routeCache) return routeCache;
    var g = {};
    GD.CITY_DEFS.forEach(function (c) { g[c.id] = []; });
    GD.CITY_DEFS.forEach(function (c) {
      (c.neighbors || []).forEach(function (id) {
        if (!GD.cityById(id)) return;                      // 关隘 id 不在城图里，由 link 补
        if (g[c.id].indexOf(id) < 0) g[c.id].push(id);
        if (g[id] && g[id].indexOf(c.id) < 0) g[id].push(c.id);
      });
    });
    GD.PASS_DEFS.forEach(function (p) {
      g[p.id] = (p.link || []).slice();                    // 关隘自身只连 link 里的城
      (p.link || []).forEach(function (id) {
        if (g[id] && g[id].indexOf(p.id) < 0) g[id].push(p.id);  // 双向边
      });
    });
    routeCache = g;
    return g;
  }

  // 节点归属：城池查 GS 动态对象，关隘查 state.passes
  function nodeOwner(state, id) {
    var c = GS.cityById(id);
    if (c) return c.owner;
    var ps = state.passes;
    if (ps) for (var i = 0; i < ps.length; i++) if (ps[i].id === id) return ps[i].owner;
    return undefined;
  }
  function nodeName(id) {
    var c = GD.cityById(id), p = GD.passById(id);
    return (c && c.name) || (p && p.name) || id;
  }

  /**
   * 行军寻路（BFS）：中间节点必须是己方节点（己方城池 + 已占关隘），未占关隘挡路（"占领后通行无阻"）。
   * 目标可为任意节点：己方城=调兵；敌城/关隘=攻打（须与某个可达己方节点相邻）。
   * 返回完整路径 [from, ...中途己方节点..., to]，不可达返回 null。
   */
  function routeTo(state, fromId, toId, factionId) {
    if (fromId === toId) return null;
    var g = graph();
    var prev = {}; prev[fromId] = null;
    var queue = [fromId];
    while (queue.length) {
      var cur = queue.shift();
      var nbs = g[cur] || [];
      for (var i = 0; i < nbs.length; i++) {
        var nb = nbs[i];
        if (nb in prev) continue;
        prev[nb] = cur;
        if (nb === toId) {                                 // 抵达目标：回溯整条路径
          var path = [toId], p = cur;
          while (p !== null) { path.unshift(p); p = prev[p]; }
          return path;
        }
        if (nodeOwner(state, nb) === factionId) queue.push(nb);  // 只有己方节点可作中间节点通行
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
    if (!path) return { ok: false, msg: '无可行军路线：需经己方城池连通（未占关隘挡路，可先出兵占领）' };
    var hops = path.length - 1;
    var days = hops * PARAMS.marchDays;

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

  // ---------- 每日行军推进 + 抵达结算（挂 Clock.updateMarch） ----------
  function settleMarch(state) {
    state = state || GS.getState();
    var day = state.clock.day;
    var remain = [];
    state.armies.forEach(function (u) {
      var hops = (u.path && u.path.length > 1) ? u.path.length - 1 : 1;
      var span = hops * PARAMS.marchDays;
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
        } else {
          if (pass) pass.troops = Math.round(pass.troops * 0.75);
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
      var atk = u.troops * PARAMS.atkPct;
      var def = tgt.troops * PARAMS.defPct + (hasWall ? PARAMS.wallBonus : 0);
      if (atk > def) {
        var oldF = factionName(tgt.owner);
        tgt.owner = u.owner;                               // GS 动态归属改 → 涂色与旗帜即时反映
        tgt.troops = Math.round(atk * PARAMS.winCapturePct);
        src.troops += Math.round(u.troops * PARAMS.winSurvivorPct);
        GS.emit('city:changed', { id: tgt.id, from: oldF, to: u.owner });
        pushLog('第 ' + day + ' 日 · ' + factionName(u.owner) + ' 攻下 ' + tgtName + '（原属 ' + oldF + '），版图变更！');
      } else {
        tgt.troops = Math.round(tgt.troops * 0.75);        // 守军折损（保持旧值）
        src.troops += Math.round(u.troops * PARAMS.loseSurvivorPct);
        pushLog('第 ' + day + ' 日 · ' + factionName(u.owner) + ' 进攻 ' + tgtName + ' 受挫，残部退回');
      }
    });
    state.armies = remain;
  }

  // ---------- 注册到 Command 统一入口 ----------
  CMD.register('attack', march);

  global.Military = {
    PARAMS: PARAMS,
    march: march,
    settleMarch: settleMarch,
    routeTo: routeTo,          // 出兵面板寻路（目标可达性/天数标注）
    nodeName: nodeName
  };
})(typeof window !== 'undefined' ? window : global);
