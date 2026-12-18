/**
 * 三国策略游戏 · 旬事件系统（Wave 5 · events，DEVELOPMENT-PLAN §3.4）
 * 依赖：game-config.js（EVENTS 表）、game-state.js、game-data.js（城名/建筑查询）
 * 职责：每旬按权重与条件 roll 1 件事件（同旬最多 1 件）→ 玩家势力入 events.pending 等弹窗处置，
 *      AI 势力与「全部忽略」托管走 default 选项即时了结；效果写入 city.mods（带到期日的产出系数）
 *      与民心，不改粮/兵底数；挂起超过 autoAfterDays 日自动兜底了结，pending 超 pendingCap 同处理。
 *      本模块只改 GameState 并 emit（event:pending / city:changed），DOM 由 view-ui 订阅渲染。
 *      Wave 3 子批②：托管与 AI 的选项不再写死 default——该城若任命军师，按智力定采纳率掷骰取「贤策」
 *      选项（advice / advisedIndex），无军师恒按默认，保持 Wave 5 基线；玩家手动处置始终自己选。
 * 可调参数集中在 game-config.js 的 EVENTS，便于一处调参；RNG 可注入以便 Node 回归复现。
 */
(function (global) {
  'use strict';

  var CFG = global.GameConfig;
  var GS = global.GameState;
  var GD = global.GameData;
  var PA = global.PixelArt;
  if (!CFG || !GS || !GD) throw new Error('game-config.js / game-state.js / game-data.js must load first');

  var PARAMS = CFG.EVENTS;
  var rng = Math.random;                       // 可注入：setRng(fn) 让回归脚本跑出确定事件序列

  function factionName(id) {
    return (PA && PA.FACTIONS[id] && PA.FACTIONS[id].name) || '中立';
  }
  function fmt(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
  function pushLog(text) {
    var s = GS.getState();
    s.log.push(text);
    if (s.log.length > 12) s.log.shift();
  }
  function hasBuilding(city, type) {
    return !!city && (city.buildings || []).some(function (b) { return (b.type || b) === type; });
  }

  // ---------- 目标城选择（只在本势力城里挑，同值按配置顺序，保证可复现） ----------
  // rich=缺粮最少? 实为粮草最多；trade=商业/市场优先；weak=兵力最少（防事件全砸在最强城）
  function pickCity(f, strategy, needBuilding) {
    var own = GS.getState().cities.filter(function (c) { return c.owner === f.id; });
    if (needBuilding) own = own.filter(function (c) { return hasBuilding(c, needBuilding); });
    if (!own.length) return null;
    var sorted = own.slice();
    if (strategy === 'weak') {
      sorted.sort(function (a, b) { return a.troops - b.troops || (a.id < b.id ? -1 : 1); });
    } else if (strategy === 'trade') {
      sorted.sort(function (a, b) {
        return (b.commerce || 0) - (a.commerce || 0) || b.troops - a.troops || (a.id < b.id ? -1 : 1);
      });
    } else {
      sorted.sort(function (a, b) { return b.food - a.food || (a.id < b.id ? -1 : 1); });
    }
    return sorted[0];
  }

  // ---------- 条件与权重：返回 { def, city } 或 null（本势力无满足条件的事件） ----------
  function match(f, day) {
    var list = [];
    PARAMS.defs.forEach(function (d) {
      if (!(d.weight > 0)) return;
      var when = d.when || {};
      if (when.minDay && day < when.minDay) return;
      if (when.goldMin && f.gold < when.goldMin) return;
      var city = pickCity(f, d.target, when.building);
      if (!city) return;
      list.push({ def: d, city: city, weight: d.weight });
    });
    if (!list.length) return null;
    var total = list.reduce(function (a, b) { return a + b.weight; }, 0);
    var roll = rng() * total, acc = 0;
    for (var i = 0; i < list.length; i++) {
      acc += list[i].weight;
      if (roll < acc) return list[i];
    }
    return list[list.length - 1];
  }

  function defaultIndex(ev) {
    for (var i = 0; i < ev.options.length; i++) if (ev.options[i].default) return i;
    return 0;
  }

  /**
   * 军师贤策（Wave 3 子批②，§3.7「智力 → 旬事件有利结果概率」）：把同一事件的候选选项折算成
   * 一个可比分值（民心增益 + 产出修正的幅度×持续日 − 耗金），分值最高即贤策所指。
   * 权重来自 EVENTS.advice，采纳概率来自 TALENT.effects，本模块不硬编码任何数值。
   */
  function optionScore(o) {
    var W = PARAMS.advice;
    var v = (o.morale || 0) * W.morale - (o.goldCost || 0) * W.goldPer;
    (o.mods || []).forEach(function (m) { v += (m.factor - 1) * 100 * (m.days || 0) / 100 * W.modPerDay; });
    return v;
  }
  function bestIndex(ev) {
    var best = 0, bv = null;
    (ev.options || []).forEach(function (o, i) {
      var v = optionScore(o);
      if (bv === null || v > bv) { bv = v; best = i; }
    });
    return best;
  }
  /** 军师建议（面板只读）：该城无军师 / talent 缺席 → null，弹窗按原样只给默认标记 */
  function advice(ev) {
    var T = global.Talent;
    if (!T) return null;
    var st = GS.getState(), city = GS.cityById(ev.cityId);
    var a = T.advisorOf(st, city);
    if (!a) return null;
    var idx = bestIndex(ev);
    return {
      idx: idx, advisor: a.name, intelligence: a.intelligence, skill: a.skill || '',
      chance: Math.round(T.adviceChance(st, city) * 100), defaultIdx: defaultIndex(ev),
      score: Math.round(optionScore(ev.options[idx]) * 10) / 10
    };
  }
  /** 托管处置取哪项：有军师则按智力对应的采纳率掷骰，命中用贤策、未命中仍用默认（无军师 = 恒默认） */
  function advisedIndex(ev) {
    var adv = advice(ev);
    if (!adv) return null;
    return rng() * 100 < adv.chance ? adv.idx : null;
  }

  // ---------- 效果落地：民心 + 产出系数（city.mods，带 until）+ 金币消耗 ----------
  function apply(f, ev, idx, how) {
    var opt = ev.options[idx];
    var s = GS.getState();
    var day = s.clock.day;
    var city = GS.cityById(ev.cityId);
    if (opt.goldCost) f.gold = Math.max(0, f.gold - opt.goldCost);
    if (opt.morale && city) city.morale = Math.max(0, Math.min(100, (city.morale || 0) + opt.morale));
    var mods = [];
    (opt.mods || []).forEach(function (m) {
      if (!city) return;
      // 同类修正叠乘而非覆盖：多件事件可同时增益/受抑，强度由配置里的 factor × days 控制
      var mod = { kind: m.kind, factor: m.factor, until: day + m.days, label: ev.name };
      (city.mods || (city.mods = [])).push(mod);
      mods.push(mod);
    });
    var text = (opt.log || '').replace(/\{city\}/g, cityName(ev.cityId));
    if (text) pushLog('第 ' + day + ' 日 · ' + factionName(f.id) + '·' + ev.name +
      (how ? '（' + how + '）' : '') + '：' + text);
    s.events.history.push({
      id: ev.id, defId: ev.defId, name: ev.name, day: day, cityId: ev.cityId,
      factionId: f.id, option: opt.text, text: text
    });
    if (s.events.history.length > 24) s.events.history.shift();
    if (city) GS.emit('city:changed', { id: city.id, op: 'event' });
    GS.emit('faction:changed', { id: f.id, op: 'event' });
    return { ok: true, msg: text || (ev.name + '：' + opt.text), mods: mods };
  }

  function cityName(id) {
    var c = GD.cityById(id);
    return (c && c.name) || id;
  }

  // ---------- 挂起队列（只收玩家势力事件） ----------
  // 选项连效果一起快照进 pending，读档后仍可独立处置（不依赖配置对象的存活）
  function copyOption(o) {
    return {
      text: o.text, default: !!o.default, goldCost: o.goldCost || 0, morale: o.morale || 0,
      log: o.log || '', mods: (o.mods || []).map(function (m) {
        return { kind: m.kind, factor: m.factor, days: m.days };
      })
    };
  }

  function makeEvent(hit, f, day) {
    return {
      id: 'e' + day + '_' + f.id + '_' + hit.def.id,
      defId: hit.def.id,
      name: hit.def.name,
      text: hit.def.text,
      day: day,
      factionId: f.id,
      cityId: hit.city.id,
      cityName: cityName(hit.city.id),
      options: hit.def.options.map(copyOption)
    };
  }

  /** 超时/超上限的兜底：按 default 选项了结，返回被了结的事件 id 列表 */
  function autoResolve(s, f, ev, why) {
    var i = indexOfPending(s, ev.id);
    if (i >= 0) s.events.pending.splice(i, 1);
    var idx = advisedIndex(ev);                                  // Wave 3：有军师且掷中贤策 → 按军师建议处置
    var r = apply(f, ev, idx == null ? defaultIndex(ev) : idx, why || '托管处置');
    r.msg = (why || '托管处置') + '：' + (r.msg || ev.name);
    return r;
  }

  function indexOfPending(s, id) {
    for (var i = 0; i < s.events.pending.length; i++) if (s.events.pending[i].id === id) return i;
    return -1;
  }

  function pending() {
    var s = GS.getState();
    return (s && s.events && s.events.pending) || [];
  }

  /**
   * 每日结算入口（挂 Clock.rollEvent）：
   *   1) 清过期产出修正 + 挂起超时兜底；2) 仅在旬首日（day = 1/11/21…）按权重抽事件。
   * 玩家事件入 pending 并 emit('event:pending')，AI 事件直接按默认选项生效。
   */
  function settleDay(state) {
    var s = state || GS.getState();
    var day = s.clock.day;
    prune(s, day);

    // 挂起超时托管：玩家长时间不处置也不让队列烂在里面
    var player = GS.playerFaction();
    if (player) {
      var stale = pending().filter(function (ev) { return day - ev.day > PARAMS.autoAfterDays; });
      stale.forEach(function (ev) { autoResolve(s, player, ev, '逾期待办'); });
    }

    if (((day - 1) % PARAMS.xunDays) !== 0) return [];      // 非旬日不掷事件
    if (rng() >= (PARAMS.chance == null ? 1 : PARAMS.chance)) return [];
    var out = [];
    s.factions.forEach(function (f) {
      var hit = match(f, day);
      if (!hit) return;
      var ev = makeEvent(hit, f, day);
      if (f.isPlayer) {
        if (pending().length >= PARAMS.pendingCap) {         // 超上限：先兜底了结最早一件
          autoResolve(s, f, s.events.pending[0], '待办已满');
        }
        s.events.pending.push(ev);
        GS.emit('event:pending', ev);
        out.push(ev);
      } else {
        var ai = advisedIndex(ev);                              // Wave 3：AI 同样按麾下军师智力决定采纳贤策
        apply(f, ev, ai == null ? defaultIndex(ev) : ai);
      }
    });
    return out;
  }

  /** 清理已到期的产出修正（mods 的 until 即最后生效日） */
  function prune(s, day) {
    var changed = [];
    (s.cities || []).forEach(function (c) {
      if (!c.mods || !c.mods.length) return;
      var keep = c.mods.filter(function (m) { return day <= m.until; });
      if (keep.length !== c.mods.length) { c.mods = keep; changed.push(c.id); }
    });
    changed.forEach(function (id) { GS.emit('city:changed', { id: id, op: 'event-expire' }); });
    return changed;
  }

  /** 处置一件挂起事件：resolve(state, { id, option })，option 为选项下标 */
  function resolve(state, params) {
    var s = state || GS.getState();
    var p = params || {};
    var i = indexOfPending(s, p.id);
    if (i < 0) return { ok: false, msg: '该事件已处置或已逾期' };
    var ev = s.events.pending[i];
    var idx = Math.max(0, Math.min(ev.options.length - 1, Math.round(Number(p.option))));
    if (isNaN(Number(p.option))) return { ok: false, msg: '选项无效' };
    var f = GS.factionById(ev.factionId);
    if (!f) return { ok: false, msg: '事件所属势力已不存在' };
    s.events.pending.splice(i, 1);
    var r = apply(f, ev, idx);
    r.event = ev;
    return r;
  }

  /** 「全部忽略」托管：pending 全部按默认选项了结，返回处理条数 */
  function skipAll(state) {
    var s = state || GS.getState();
    var f = GS.playerFaction();
    if (!f) return { ok: false, msg: '无玩家势力', count: 0 };
    var list = pending().slice();
    list.forEach(function (ev) { autoResolve(s, f, ev, '全部忽略'); });
    return { ok: true, msg: list.length ? '已按默认处置 ' + list.length + ' 件事件' : '暂无待办事件', count: list.length };
  }

  /** 产出系数（挂 prototype.settleEconomy）：kind = 'food' | 'gold'，只算未过期项 */
  function factor(city, kind, day) {
    var mods = city && city.mods;
    if (!mods || !mods.length) return 1;
    var mul = 1;
    mods.forEach(function (m) { if (m.kind === kind && day <= m.until) mul *= m.factor; });
    return mul;
  }

  /** 面板/HUD 用：某城当前生效的产出修正（含剩余天数） */
  function activeMods(city, day) {
    return ((city && city.mods) || []).filter(function (m) { return day <= m.until; });
  }

  global.Events = {
    PARAMS: PARAMS,
    settleDay: settleDay,
    resolve: resolve,
    skipAll: skipAll,
    pending: pending,
    factor: factor,
    activeMods: activeMods,
    prune: prune,
    advice: advice, bestIndex: bestIndex, advisedIndex: advisedIndex,
    setRng: function (fn) { rng = typeof fn === 'function' ? fn : Math.random; },
    fmt: fmt
  };
})(typeof window !== 'undefined' ? window : global);
