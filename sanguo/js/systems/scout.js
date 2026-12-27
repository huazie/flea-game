/**
 * 三国策略游戏 · 侦察系统（情报时效与精度，DEVELOPMENT-PLAN §3.16）
 * 依赖：game-config.js（SCOUT 分区 / DECREE.costs.scout）、game-data.js、game-state.js、command.js、talent.js
 * 职责：非己方节点的动态军情快照（写入 state.intel）+ 情报读口 intelOf + 侦察指令处理器。
 * 口径：
 *   - 己方节点永远实时精确，不走快照；非己方节点按快照新鲜度派生「精确 / 粗略 / 陈旧」三档；
 *   - 情报过期由读取时按 day - snap.day 派生，不新增每日结算步骤；
 *   - 快照写深拷贝，不随真实状态变化；陈旧区间的中心取最近已知值（或静态初始兵力），绝不泄露实时值；
 *   - 一切改状态经 Command.issue 进入，本模块只写快照与日志、emit intel:changed，不扣政令点。
 * 本文件无 DOM 依赖，可在 Node 中 require 做逻辑校验。
 */
(function (global) {
  'use strict';

  var CFG = global.GameConfig;
  var GD = global.GameData;
  var GS = global.GameState;
  var CMD = global.Command;
  if (!CFG || !GD || !GS || !CMD) throw new Error('game-config.js / game-data.js / game-state.js / command.js must load first');

  var D = CFG.SCOUT;
  var rng = Math.random;

  function fmt(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

  function pushLog(state, text) {
    state.log.push(text);
    if (state.log.length > 12) state.log.shift();
  }
  function factionName(id) {
    var meta = (CFG.FACTIONS || []).filter(function (f) { return f.id === id; })[0];
    return meta ? meta.name : (id || '未知');
  }
  function findIn(list, id) {
    for (var i = 0; i < (list || []).length; i++) if (list[i].id === id) return list[i];
    return null;
  }
  function generalName(state, gid) {
    var g = findIn(state.generals, gid);
    return g ? g.name : null;
  }
  function postNames(state, city) {
    return (CFG.TALENT.posts || []).map(function (post) {
      return generalName(state, city[post + 'Id']);
    });
  }

  /** 按传入 state 取节点动态，不回落 GS 单例，保证推演副本可测 */
  function nodeOf(state, id) {
    var c = findIn(state.cities, id);
    if (c) {
      var def = GD.cityById(id);
      var f = findIn(state.factions, c.owner);
      return {
        id: id, name: def ? def.name : id, isPass: false, owner: c.owner,
        troops: c.troops, food: c.food, gold: f ? f.gold : 0,
        defend: c.defend ? { until: c.defend.until, bonus: c.defend.bonus, sentries: c.defend.sentries } : null,
        morale: c.morale, posts: postNames(state, c),
        siege: c.siege ? { since: c.siege.since, riot: !!c.siege.riot, cut: !!c.siege.cut, plague: !!c.siege.plague } : null,
        baseTroops: def ? def.troops : c.troops
      };
    }
    var p = findIn(state.passes, id);
    if (p) {
      var pd = GD.passById(id);
      return {
        id: id, name: pd ? pd.name : id, isPass: true, owner: p.owner,
        troops: p.troops, food: 0, gold: 0, defend: null, morale: null, posts: [], siege: null,
        baseTroops: CFG.STARTING.passGarrison
      };
    }
    return null;
  }

  /** 在途来攻：只算 phase='march' 的行军（phase='siege' 已抵城下，不算在途），侦察独家情报 */
  function incomingOf(state, targetId) {
    return (state.armies || []).filter(function (u) {
      return u.to === targetId && u.phase !== 'siege';
    }).map(function (u) {
      return {
        owner: u.owner, troops: u.troops, eta: u.eta,
        days: Math.max(0, (u.eta || state.clock.day) - state.clock.day)
      };
    });
  }

  /** 生成一份深拷贝快照，绝不引用实时对象 */
  function snapshotOf(state, factionId, node, quality) {
    return {
      day: state.clock.day,
      quality: quality,
      troops: node.troops, food: node.food, gold: node.gold,
      defend: node.defend ? { until: node.defend.until, bonus: node.defend.bonus, sentries: node.defend.sentries } : null,
      morale: node.morale,
      posts: (node.posts || []).slice(),
      siege: node.siege ? { since: node.siege.since, riot: !!node.siege.riot, cut: !!node.siege.cut, plague: !!node.siege.plague } : null,
      incoming: incomingOf(state, node.id)
    };
  }

  /**
   * 开局 / 旧档首次接管时写入每势力对非己方节点的当日精确情报基线。
   * 已有 state.intel（非 null）即跳过，避免读档反复刷新情报、绕过侦察需求。
   */
  function initialIntel(state) {
    if (state.intel != null) return state.intel;
    var out = {};
    (state.factions || []).forEach(function (f) {
      out[f.id] = {};
      (state.cities || []).concat(state.passes || []).forEach(function (dyn) {
        if (dyn.owner === f.id) return;
        var node = nodeOf(state, dyn.id);
        if (node) out[f.id][dyn.id] = snapshotOf(state, f.id, node, 'exact');
      });
    });
    state.intel = out;
    return out;
  }

  /** 该势力在任军师（缺省取全势力在任将）的最高智力，供侦察精度与面板显示 */
  function advisorIntel(state, factionId) {
    var TL = global.Talent;
    var best = null, bestCity = null, bestPost = null;
    var posts = ['advisor', 'commander', 'governor'];
    var labels = CFG.TALENT.postLabels || {};
    (state.cities || []).forEach(function (c) {
      if (c.owner !== factionId) return;
      posts.forEach(function (post) {
        var g = TL ? TL.postGeneral(state, c, post) : general(state, c[post + 'Id']);
        if (g && (!best || (g.intelligence || 0) > (best.intelligence || 0))) {
          best = g; bestCity = c; bestPost = labels[post] || post;
        }
      });
    });
    return best ? {
      id: best.id, name: best.name, intelligence: best.intelligence || 0,
      post: bestPost, cityName: bestCity ? (GD.cityById(bestCity.id) || {}).name : ''
    } : null;
  }
  function general(state, gid) { return findIn(state.generals, gid); }

  /** 精确回报概率：高智力军师有确定性收益，其余按概率掷点 */
  function exactChance(state, factionId) {
    var ai = advisorIntel(state, factionId);
    var int = ai ? ai.intelligence : 0;
    if (int >= D.exactInt) return 1;
    return clamp(D.baseExact + int / 100 * D.intBonus, D.exactMin, D.exactMax);
  }

  /**
   * 情报唯一读口。己方节点实时精确；非己方节点按新鲜度派生三档：
   *   exact（新鲜且精确）/ rough（新鲜但粗略）/ stale（无快照或超 freshDays）
   * 返回对象始终带静态字段 id/name/isPass/owner 与 quality、age、day、troops、pct、low/high；
   * 明细分（food/gold/defend/morale/posts/siege/incoming）仅 exact/rough 提供，stale 一律 null。
   */
  function intelOf(state, factionId, targetId) {
    var node = nodeOf(state, targetId);
    if (!node) return null;
    var live = node.owner === factionId;
    var map = state.intel && state.intel[factionId];
    var snap = !live && map ? map[targetId] : null;
    var day = state.clock.day;
    var age = snap ? Math.max(0, day - snap.day) : null;
    var fresh = !!snap && age <= D.freshDays;
    var quality = live ? 'exact' : (fresh ? snap.quality : 'stale');
    var pct = quality === 'exact' ? 0 : (quality === 'rough' ? D.roughPct : D.stalePct);
    var center = live ? node.troops
      : (fresh ? snap.troops : (snap ? snap.troops : node.baseTroops));
    var low = Math.max(0, Math.round(center * (1 - pct)));
    var high = Math.round(center * (1 + pct));
    var detail = live
      ? { food: node.food, gold: node.gold, defend: node.defend, morale: node.morale,
          posts: node.posts, siege: node.siege, incoming: incomingOf(state, targetId) }
      : (fresh
        ? { food: snap.food, gold: snap.gold, defend: snap.defend, morale: snap.morale,
            posts: (snap.posts || []).slice(), siege: snap.siege,
            incoming: (snap.incoming || []).slice() }
        : { food: null, gold: null, defend: null, morale: null, posts: null, siege: null, incoming: null });
    return {
      id: node.id, name: node.name, isPass: node.isPass, owner: node.owner,
      live: live, quality: quality, exact: quality === 'exact',
      age: live ? 0 : age, day: live ? day : (snap ? snap.day : null),
      troops: live ? node.troops : center, pct: pct, low: low, high: high,
      food: detail.food, gold: detail.gold, defend: detail.defend, morale: detail.morale,
      posts: detail.posts, siege: detail.siege, incoming: detail.incoming
    };
  }

  /** 某势力可侦察目标清单（非己方城池/关隘），带情报状态，供面板与 AI 复用 */
  function targetsOf(state, factionId) {
    return (state.cities || []).concat(state.passes || []).map(function (dyn) {
      return intelOf(state, factionId, dyn.id);
    }).filter(function (it) {
      return it && !it.live;
    });
  }

  /** 侦察指令处理器（Command.issue('scout', { targetId })） */
  function issue(state, params, self) {
    var tid = params && params.targetId;
    var node = nodeOf(state, tid);
    if (!node) return { ok: false, msg: '侦察目标不存在' };
    if (node.owner === self.id) return { ok: false, msg: '己方军情实时可见，无需侦察' };
    var cost = D.goldCost;
    if (self.gold < cost) {
      return { ok: false, msg: '金币不足（侦察需 ' + fmt(cost) + '，现有 ' + fmt(self.gold) + '）' };
    }
    var ai = advisorIntel(state, self.id);
    var p = exactChance(state, self.id);
    var quality = (ai && ai.intelligence >= D.exactInt) || rng() < p ? 'exact' : 'rough';
    self.gold -= cost;
    if (!state.intel) state.intel = {};
    if (!state.intel[self.id]) state.intel[self.id] = {};
    var snap = snapshotOf(state, self.id, node, quality);
    state.intel[self.id][tid] = snap;
    pushLog(state, '第 ' + state.clock.day + ' 日 · ' + factionName(self.id) + ' 遣探马侦察 ' + node.name +
      '（−' + fmt(cost) + ' 金，军情' + (quality === 'exact' ? '精确' : '约略') + '）');
    GS.emit('intel:changed', { factionId: self.id, targetId: tid, quality: quality, day: snap.day });
    return {
      ok: true, quality: quality, chance: p, advisor: ai, cost: cost, snap: snap,
      msg: '探马回报 ' + node.name + '：军情' + (quality === 'exact' ? '精确' : '约略') + '（−' + fmt(cost) + ' 金）'
    };
  }

  CMD.register('scout', issue);

  global.Scout = {
    PARAMS: D,
    nodeOf: nodeOf,
    incomingOf: incomingOf,
    snapshotOf: snapshotOf,
    initialIntel: initialIntel,
    advisorIntel: advisorIntel,
    exactChance: exactChance,
    intelOf: intelOf,
    targetsOf: targetsOf,
    issue: issue,
    setRng: function (fn) { rng = typeof fn === 'function' ? fn : Math.random; }
  };
})(typeof window !== 'undefined' ? window : global);
