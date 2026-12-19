/**
 * 三国策略游戏 · 人才系统（Wave 3 · talent，规则见 DEVELOPMENT-PLAN §3.7）
 * 依赖：game-config.js（GENERALS 池 / TALENT 系数 / DECREE 消耗）、game-state.js、command.js
 * 职责：登用（'talent' 指令：在野与中立势力在任将的寻访招募）+ 任命（'appoint' 指令：太守/军师/指挥三职）
 *      + 五维加成算式的唯一出处（eff / atkMult / defMult / yieldMult / marchCap / adviceChance）。
 *        military、economy、events、prototype 一律在运行时取 global.Talent 调这些函数——
 *        系数只写在 game-config 的 TALENT.effects，本模块之外不得再出现任何五维换算式。
 * 口径：
 *   - 一切改状态只经 Command.issue 进入，本模块不扣政令点（由指令层统一扣）；
 *   - 金费按五维总和分档、无论成败即付（寻访之资），失败另进 cooldownDays 冷却防刷；
 *   - 未任命（post/cityId 为空）时五维不产生任何加成，数值与 Wave 2 基线逐位一致；
 *   - 敌对势力（关系 < TALENT.recruit.hostileBelow）不得挖角其在任将——关系值由外交（子批③）写入；
 *   - 一邦之主（TALENT.lords 派生）既不可被他邦登用，也不出任本邦三职；在野诸侯来投后不在此列；
 *   - 任何摘除任职（解任/迁任/挖角来投/城池易主）都经 unpost 单点，城池在任引用与武将自身字段同清。
 * 本文件无 DOM 依赖，可在 Node 中 require 做逻辑校验。
 */
(function (global) {
  'use strict';

  var CFG = global.GameConfig;
  var GS = global.GameState;
  var CMD = global.Command;
  if (!CFG || !GS || !CMD) throw new Error('game-config.js / game-state.js / command.js must load first');

  var PARAMS = CFG.TALENT;
  var R = PARAMS.recruit;
  var rng = Math.random;                       // 可注入：setRng(fn) 让回归脚本跑出确定登用序列

  function fmt(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
  function pushLog(text) {
    var s = GS.getState();
    s.log.push(text);
    if (s.log.length > 12) s.log.shift();
  }
  function factionName(id) {
    var PA = global.PixelArt;
    return (id && PA && PA.FACTIONS[id] && PA.FACTIONS[id].name) || '在野';
  }

  // ---------- 查询 ----------
  function generalById(id, state) {
    var list = (state || GS.getState()).generals || [];
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }
  function factionGenerals(factionId, state) {
    return ((state || GS.getState()).generals || []).filter(function (g) { return g.factionId === factionId; });
  }
  function freeGenerals(state) {
    return ((state || GS.getState()).generals || []).filter(function (g) { return !g.factionId; });
  }
  /**
   * 某邦之主（§3.7 归属分层第一刀）：id 一律取 CFG.TALENT.lords（由武将池派生），此处不另写名单。
   * 在野诸侯来投后 factionId 虽改但其 id 不在 lords 表内 → 按普通武将对待（可任三职、可再被登用）。
   */
  function lordOf(factionId, state) {
    var id = PARAMS.lords[factionId];
    return id ? generalById(id, state) : null;
  }
  /** 是否某邦之主：登用拦截与任命拦截的同一判定，界面过滤候选也走它（呈现与逻辑同源） */
  function isLord(g) {
    return !!(g && g.factionId && PARAMS.lords[g.factionId] === g.id);
  }
  function statSum(g) {
    return PARAMS.statKeys.reduce(function (s, k) { return s + (g[k] || 0); }, 0);
  }
  /** 特技主维（呈现与判定同源：一律从 CFG.TALENT.skills 取，不在状态里冗余字段） */
  function skillStat(g) {
    var def = PARAMS.skills[g.skill];
    return def ? def.stat : '';
  }
  /** 金费分档：五维总和落在最后一个 sum ≤ 总和 的档（升序表，档位越高越贵） */
  function goldCost(g) {
    var sum = statSum(g), cost = PARAMS.goldTiers[0].gold;
    for (var i = 0; i < PARAMS.goldTiers.length; i++) {
      if (sum >= PARAMS.goldTiers[i].sum) cost = PARAMS.goldTiers[i].gold;
    }
    return cost;
  }
  /** 势力内最高魅力武将即登用招牌（§3.7）；无人可算时按 0，与 Wave 2 基线一致 */
  function recruitCharm(state, faction) {
    var best = 0;
    factionGenerals(faction.id, state).forEach(function (g) {
      if ((g.charm || 0) > best) best = g.charm || 0;
    });
    return best;
  }
  /** 出发城军师（未任命即无加成） */
  function advisorOf(state, city) {
    return city && city.advisorId ? generalById(city.advisorId, state) : null;
  }

  // ---------- 五维接入（子批②，§3.7 生效映射）：加成算式只在这里有一份 ----------
  /** 某职在任将；未任命返回 null，调用方一律写成 `1 + eff(...)`，于是无武将即原公式 */
  function postGeneral(state, city, post) {
    return city && city[post + 'Id'] ? generalById(city[post + 'Id'], state) : null;
  }
  function governorOf(state, city) { return postGeneral(state, city, 'governor'); }
  function commanderOf(state, city) { return postGeneral(state, city, 'commander'); }

  /**
   * 单项五维加成 = 该维/100 × 系数，武将特技主维命中该维时再乘 (1 + skillBoost)。
   * 系数一律由调用方从 TALENT.effects 传入，本函数不硬编码任何数值。
   */
  function eff(g, stat, coef) {
    if (!g || !coef) return 0;
    var v = (g[stat] || 0) / 100 * coef;
    if (!v) return 0;
    var sk = PARAMS.skills[g.skill];
    return sk && sk.stat === stat ? v * (1 + PARAMS.effects.skillBoost) : v;
  }
  /** 出兵战力倍率：指挥的武力 + 统御（§3.7 前两行），无将 = 1 */
  function atkMult(g) {
    var E = PARAMS.effects;
    return 1 + eff(g, 'force', E.atkForce) + eff(g, 'command', E.atkCommand);
  }
  /** 守军战力倍率：本城指挥统御（关隘不设职 → 恒 1） */
  function defMult(state, city) { return 1 + eff(commanderOf(state, city), 'command', PARAMS.effects.defCommand); }
  /** 太守政治 → 每日金/粮产出倍率 */
  function yieldMult(state, city, kind) {
    var E = PARAMS.effects;
    return 1 + eff(governorOf(state, city), 'politics', kind === 'food' ? E.politicsFood : E.politicsGold);
  }
  /** 太守政治 → 开发增益倍率（每次商/农提升量放大） */
  function developMult(state, city) {
    return 1 + eff(governorOf(state, city), 'politics', PARAMS.effects.politicsDevelop);
  }
  /** 单路带兵上限：委任指挥后按统御定（未委任不限，保持 Wave 2「城内兵尽可调」口径） */
  function marchCap(state, city) {
    var c = commanderOf(state, city), E = PARAMS.effects;
    return c ? Math.round(E.marchCapBase + (c.command || 0) * E.marchCapCommand) : Infinity;
  }
  /** 军师贤策采纳率：无军师 = 0（旬事件按默认选项了结，与 Wave 5 基线一致） */
  function adviceChance(state, city) {
    var a = advisorOf(state, city), E = PARAMS.effects;
    return a ? Math.min(1, E.adviceFloor + eff(a, 'intelligence', E.eventAdvice)) : 0;
  }

  /**
   * 登用成功率（返回 { p, parts } 供面板与校验复算同一份算式，绝不在视图层另写一遍）：
   * p = clamp(base + 魅力差×k1 + 相性 + 特技修正 − 忠诚×k3 + 军师智力×k4, pMin, pMax)
   */
  function recruitChance(state, faction, g, city) {
    var mine = recruitCharm(state, faction);
    var advisor = advisorOf(state, city);
    var charmTerm = (mine - (g.charm || 0)) * R.charmDiff;
    var compatTerm = g.compat && g.compat === faction.id ? R.compat : 0;
    var skillTerm = (PARAMS.skills[g.skill] || {}).recruit || 0;
    var loyaltyTerm = -(g.loyalty || 0) / 100 * R.loyaltyK;
    var advisorTerm = advisor ? advisor.intelligence / 100 * R.advisorBonus : 0;
    var raw = R.base + charmTerm + compatTerm + skillTerm + loyaltyTerm + advisorTerm;
    var p = Math.max(R.pMin, Math.min(R.pMax, raw));
    return {
      p: Math.round(p * 100) / 100, raw: raw, charm: mine, advisor: advisor,
      parts: {
        base: R.base, charm: Math.round(charmTerm * 1000) / 1000, compat: compatTerm,
        skill: skillTerm, loyalty: Math.round(loyaltyTerm * 1000) / 1000,
        advisor: Math.round(advisorTerm * 1000) / 1000
      }
    };
  }

  /** 登用前置校验（不产生副作用）：返回 { ok, msg } */
  function canRecruit(state, faction, g, city) {
    var day = state.clock.day;
    if (!g) return { ok: false, msg: '武将不存在' };
    if (g.factionId === faction.id) return { ok: false, msg: g.name + ' 已在我方麾下' };
    // 别邦之主不可登用：挖走一国之君会让该势力群龙无首，史实与玩法都不成立（§3.7 主公口径）
    if (isLord(g)) return { ok: false, msg: g.name + ' 为' + factionName(g.factionId) + '之主，不可登用' };
    if (!city || city.owner !== faction.id) return { ok: false, msg: '须由本势力城池出使寻访' };
    if (g.cooldownUntil > day) return { ok: false, msg: g.name + ' 新近拒绝登用，第 ' + g.cooldownUntil + ' 日方可再试' };
    if (g.factionId) {
      var rel = (faction.relations || {})[g.factionId];
      if (rel != null && rel < R.hostileBelow) {
        return { ok: false, msg: '与 ' + factionName(g.factionId) + ' 交恶，不可登用其在任武将' };
      }
    }
    var cost = goldCost(g);
    if (faction.gold < cost) return { ok: false, msg: '金币不足（需 ' + fmt(cost) + '，现有 ' + fmt(faction.gold) + '）' };
    return { ok: true, cost: cost };
  }

  // ---------- 任职清理（单点） ----------
  /**
   * 摘除一处任职：武将身上的 post/cityId 与原城池字段引用同时清，返回离任职位（无职则 null）。
   * 归属改写（登用挖角）、迁任、解任、城池易主一律走这里——否则会出现一将两城同职、
   * 或人已来投却仍挂在敌城在任名单上（本模块唯一写空 post/cityId 的地方）。
   */
  function unpost(g) {
    if (!g) return null;
    var post = g.post;
    if (post) {
      var city = GS.cityById(g.cityId);
      var field = post + 'Id';
      if (city && city[field] === g.id) city[field] = null;
    }
    g.post = null;
    g.cityId = null;
    return post;
  }

  // ---------- 登用（Command 'talent'）----------
  function recruit(state, params, faction) {
    var g = generalById(params.generalId, state);
    var city = GS.cityById(params.cityId);            // 寻访必须由己方城池出使（关隘无人才往来）
    var chk = canRecruit(state, faction, g, city && city.owner === faction.id ? city : null);
    if (!chk.ok) return chk;
    var day = state.clock.day;
    faction.gold -= chk.cost;
    var odds = recruitChance(state, faction, g, city);
    var from = g.factionId ? factionName(g.factionId) : '在野';
    if (rng() <= odds.p) {
      var poachedFrom = g.factionId;                      // 他邦在任将 → 撬墙脚要还外交债（子批③）
      var wasPost = g.post, wasCity = g.cityId;           // 摘职前先记下原任职，供播报与城池重绘
      unpost(g);                                          // 挖角在任将：原城在任引用一并摘除，不留一将两邦
      g.factionId = faction.id;
      g.loyalty = R.joinLoyalty + (g.compat === faction.id ? 10 : 0);
      g.cooldownUntil = 0;
      pushLog('第 ' + day + ' 日 · ' + factionName(faction.id) + '·' + nodeName(city.id) + ' 出使 ' +
        (g.home ? nodeName(g.home) : from) + '，' + g.name + '（' + g.skill + '）应召来投！');
      GS.emit('general:changed', { id: g.id, to: faction.id, op: 'recruit', day: day });
      GS.emit('city:changed', { id: city.id, op: 'recruit' });
      if (wasPost) GS.emit('city:changed', { id: wasCity, op: 'appoint' });
      var MS = global.Milestones;                      // 「招揽第一名将」里程碑（运行时取，与加载顺序无关）
      if (MS && MS.notify) MS.notify('general', { factionId: faction.id, generalId: g.id });
      var DP = global.Diplomacy;                       // 挖角在任将 → 原主关系下滑（低于 hostileBelow 后其属将不再放人）
      if (poachedFrom && DP && DP.onPoach) DP.onPoach(state, faction.id, poachedFrom);
      return {
        ok: true, general: g, cost: chk.cost, chance: odds.p, gained: true, unposted: wasPost || null,
        msg: g.name + '（' + g.skill + '）登用成功（率 ' + Math.round(odds.p * 100) + '% · −' + fmt(chk.cost) + ' 金）' +
          (wasPost ? '同时卸任 ' + nodeName(wasCity) + PARAMS.postLabels[wasPost] + '，可在「麾下」页重新任用' : '')
      };
    }
    g.cooldownUntil = day + R.cooldownDays;
    pushLog('第 ' + day + ' 日 · ' + factionName(faction.id) + '·' + nodeName(city.id) + ' 出使 ' +
      (g.home ? nodeName(g.home) : from) + '，' + g.name + ' 婉拒登用（耗金 ' + fmt(chk.cost) + '，' + R.cooldownDays + ' 日后可再试）');
    GS.emit('general:changed', { id: g.id, to: g.factionId, op: 'refused', day: day });
    return {
      ok: true, general: g, cost: chk.cost, chance: odds.p, gained: false,
      msg: g.name + ' 婉拒登用（率 ' + Math.round(odds.p * 100) + '% · −' + fmt(chk.cost) + ' 金 · 冷却至第 ' + g.cooldownUntil + ' 日）'
    };
  }

  function nodeName(id) {
    var c = GS.cityById(id);
    if (c) return (global.GameData && global.GameData.cityById(id) ? global.GameData.cityById(id).name : c.id);
    var p = GS.passById(id);
    return p ? (global.GameData && global.GameData.passById(id) ? global.GameData.passById(id).name : p.id) : (id || '未知');
  }

  // ---------- 任命（Command 'appoint'）----------
  /**
   * 一城三职：太守 governorId / 军师 advisorId / 指挥 commanderId。
   * generalId 传空 = 解任该职；武将已在别城任职（无论同职异职）则自动迁任，原城槽位由 unpost 一并清空。
   * 关隘不设职（无内政与随军编制）。
   */
  function appoint(state, params, faction) {
    var city = GS.cityById(params.cityId);
    if (!city) return { ok: false, msg: '只能在本势力城池任命文武' };
    if (city.owner !== faction.id) return { ok: false, msg: '只能为本势力城池任命' };
    var post = params.post;
    if (PARAMS.posts.indexOf(post) < 0) {
      return { ok: false, msg: '职位无效（' + PARAMS.posts.map(function (k) { return PARAMS.postLabels[k]; }).join('/') + '）' };
    }
    var field = post + 'Id';
    var day = state.clock.day;
    var label = PARAMS.postLabels[post];
    // 解任：只清任命关系，武将归属与忠诚不变
    if (!params.generalId) {
      if (!city[field]) return { ok: false, msg: label + '本无人任职' };
      var out = generalById(city[field], state);
      city[field] = null;
      if (out) unpost(out);
      pushLog('第 ' + day + ' 日 · ' + factionName(faction.id) + '·' + nodeName(city.id) + ' ' + (out ? out.name : '') + ' 离任' + label);
      GS.emit('city:changed', { id: city.id, op: 'appoint' });
      GS.emit('general:changed', { id: out ? out.id : null, op: 'unpost', post: post, day: day });
      return { ok: true, msg: label + ' 已解任', post: post, general: null };
    }
    var g = generalById(params.generalId, state);
    if (!g) return { ok: false, msg: '武将不存在' };
    if (g.factionId !== faction.id) return { ok: false, msg: g.name + ' 非本势力武将' };
    // 主公不自领郡职：一国之君不入太守/军师/指挥序列，加成改由麾下武将承担（§3.7 主公口径）
    if (isLord(g)) return { ok: false, msg: g.name + ' 为' + factionName(faction.id) + '之主，不出任' + label };
    if (city[field] === g.id) return { ok: false, msg: g.name + ' 已任' + label };
    var prev = city[field] ? generalById(city[field], state) : null;
    if (prev) unpost(prev);
    // 迁任一律先摘旧职（含「同职跨城」：原写法带 post !== post 前置条件，会让一将两城同职）
    unpost(g);
    city[field] = g.id;
    g.post = post;
    g.cityId = city.id;
    pushLog('第 ' + day + ' 日 · ' + factionName(faction.id) + '·' + nodeName(city.id) + ' 任命 ' + g.name + ' 为 ' + label +
      '（' + g.skill + '）');
    GS.emit('city:changed', { id: city.id, op: 'appoint' });
    GS.emit('general:changed', { id: g.id, op: 'appoint', post: post, cityId: city.id, day: day });
    return {
      ok: true, post: post, general: g, replaced: prev ? prev.name : null,
      msg: g.name + ' 出任 ' + nodeName(city.id) + ' ' + label + (prev ? '（卸任 ' + prev.name + '）' : '')
    };
  }

  /**
   * 城池易主时由军事系统调用：三职一并解除，离任武将仍在原势力（只失任，不叛降）。
   * 保持「未任命即无加成」的单点约定，避免新主继承旧主加成。
   */
  function releaseCity(city, state) {
    if (!city) return [];
    var released = [];
    PARAMS.posts.forEach(function (post) {
      var field = post + 'Id';
      if (!city[field]) return;
      var g = generalById(city[field], state);
      city[field] = null;
      if (g) { unpost(g); released.push(g.name + '·' + PARAMS.postLabels[post]); }
    });
    if (released.length) GS.emit('city:changed', { id: city.id, op: 'release' });
    return released;
  }

  CMD.register('talent', recruit);
  CMD.register('appoint', appoint);

  global.Talent = {
    PARAMS: PARAMS,
    COSTS: { talent: CMD.costOf('talent'), appoint: CMD.costOf('appoint') },
    generalById: generalById, factionGenerals: factionGenerals, freeGenerals: freeGenerals,
    lordOf: lordOf, isLord: isLord,
    statSum: statSum, skillStat: skillStat, goldCost: goldCost,
    postGeneral: postGeneral, governorOf: governorOf, commanderOf: commanderOf,
    eff: eff, atkMult: atkMult, defMult: defMult, yieldMult: yieldMult, marchCap: marchCap,
    developMult: developMult, adviceChance: adviceChance,
    recruitCharm: recruitCharm, advisorOf: advisorOf, recruitChance: recruitChance, canRecruit: canRecruit,
    recruit: recruit, appoint: appoint, releaseCity: releaseCity, unpost: unpost,
    setRng: function (fn) { rng = typeof fn === 'function' ? fn : Math.random; }
  };
})(typeof window !== 'undefined' ? window : global);
