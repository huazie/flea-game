/**
 * 三国策略游戏 · 内政系统（Wave 1 · economy）
 * 依赖：game-config.js（内政参数）、game-state.js、command.js
 * 职责：tax 税收 / develop 开发 / build 建造升级 / recruit 征兵。
 *      输入 (state, params, faction)，返回 { ok, msg, ... }，只改 GameState，不碰 DOM。
 * 公式常量集中在 game-config.js 的 ECONOMY，便于一处调参。
 */
(function (global) {
  'use strict';

  var CFG = global.GameConfig;
  var GS = global.GameState;
  var CMD = global.Command;
  if (!CFG || !GS || !CMD) throw new Error('game-config.js / game-state.js / command.js must load first');

  // ---------- 可调参数（来自统一配置中心，PARAMS 别名保持对外 API） ----------
  var PARAMS = CFG.ECONOMY;

  function cityOf(state, cityId) {
    return GS.cityById(cityId);
  }

  function hasBuilding(city, type) {
    return city.buildings.some(function (b) { return (b.type || b) === type; });
  }

  function buildingLevel(city, type) {
    for (var i = 0; i < city.buildings.length; i++) {
      var b = city.buildings[i];
      if ((b.type || b) === type) return b.level || 1;
    }
    return 0;
  }

  /**
   * Wave 3 子批② 太守政治接入（§3.7）：倍率一律运行时取 global.Talent，本模块不写五维系数。
   * 未任命太守（或 talent.js 缺席）→ 恒为 1，产出与开发数值保持 Wave 1~5 基线。
   */
  function politicsMult(city, kind) {
    var T = global.Talent;
    return T ? T.yieldMult(GS.getState(), city, kind) : 1;
  }
  /** 开发增益倍率：太守政治决定同一笔投入换到多少商业/农业提升 */
  function developMult(city) {
    var T = global.Talent;
    return T ? T.developMult(GS.getState(), city) : 1;
  }

  // ---------- 税收：调整税率，民心随之反向变动 ----------
  function tax(state, params, faction) {
    var city = cityOf(state, params.cityId);
    if (!city || city.owner !== faction.id) return { ok: false, msg: '只能对本势力城池征税' };
    var rate = Math.round(params.rate);
    if (isNaN(rate) || rate < PARAMS.tax.minRate || rate > PARAMS.tax.maxRate) {
      return { ok: false, msg: '税率须在 ' + PARAMS.tax.minRate + '%–' + PARAMS.tax.maxRate + '%' };
    }
    var old = city.taxRate == null ? CFG.STARTING.taxBaseRate : city.taxRate;
    var delta = rate - old;
    // 高于基准税率的部分每点降民心，低于则每点升民心（系数来自配置）
    var moraleDelta = delta > 0 ? -(delta * PARAMS.tax.moralePerPoint) : (-delta * PARAMS.tax.lowMoraleDelta);
    city.taxRate = rate;
    city.morale = Math.max(0, Math.min(100, (city.morale || 70) + moraleDelta));
    GS.emit('city:changed', { id: city.id, op: 'tax' });
    return { ok: true, msg: '税率调至 ' + rate + '%（民心 ' + (moraleDelta >= 0 ? '+' : '') + moraleDelta + '）' };
  }

  // ---------- 开发：投钱提升商业/农业 ----------
  function develop(state, params, faction) {
    var city = cityOf(state, params.cityId);
    if (!city || city.owner !== faction.id) return { ok: false, msg: '只能开发本势力城池' };
    if (faction.gold < PARAMS.develop.cost) return { ok: false, msg: '金币不足（需 ' + PARAMS.develop.cost + '）' };
    if ((city.commerce || 0) >= PARAMS.develop.cap && (city.agriculture || 0) >= PARAMS.develop.cap) {
      return { ok: false, msg: '开发度已达上限' };
    }
    faction.gold -= PARAMS.develop.cost;
    // Wave 3 子批②：同一笔投入的提升量按太守政治放大（无任命 → 倍率 1，与 Wave 1 基线逐位一致）
    var gain = Math.max(1, Math.round(PARAMS.develop.gain * developMult(city)));
    city.commerce = Math.min(PARAMS.develop.cap, (city.commerce || 0) + gain);
    city.agriculture = Math.min(PARAMS.develop.cap, (city.agriculture || 0) + gain);
    GS.emit('city:changed', { id: city.id, op: 'develop' });
    return { ok: true, msg: '开发完成：商 ' + city.commerce + ' · 农 ' + city.agriculture + '（各 +' + gain + ' · −' + PARAMS.develop.cost + ' 金）' };
  }

  // ---------- 建造 / 升级：槽位 + 3 级 ----------
  function build(state, params, faction) {
    var city = cityOf(state, params.cityId);
    if (!city || city.owner !== faction.id) return { ok: false, msg: '只能在本势力城池建造' };
    var type = params.type;
    var def = null;
    for (var i = 0; i < PARAMS.build.catalog.length; i++) {
      if (PARAMS.build.catalog[i].type === type) { def = PARAMS.build.catalog[i]; break; }
    }
    if (!def) return { ok: false, msg: '未知建筑：' + type };
    var lvl = buildingLevel(city, type);
    var isUpgrade = lvl > 0;
    if (!isUpgrade && city.buildings.length >= PARAMS.build.maxSlots) {
      return { ok: false, msg: '建筑槽位已满（' + PARAMS.build.maxSlots + '）' };
    }
    if (isUpgrade && lvl >= PARAMS.build.maxLevel) {
      return { ok: false, msg: def.type + ' 已达最高级（' + PARAMS.build.maxLevel + '）' };
    }
    var nextLevel = isUpgrade ? lvl + 1 : 1;
    var cost = Math.round(PARAMS.build.cost * Math.pow(PARAMS.build.costPerLevel, nextLevel - 1));
    if (faction.gold < cost) return { ok: false, msg: '金币不足（需 ' + cost + '）' };
    faction.gold -= cost;
    if (isUpgrade) {
      city.buildings.forEach(function (b) { if ((b.type || b) === type) b.level = nextLevel; });
    } else {
      city.buildings.push({ type: type, level: 1 });
    }
    if (type === '城墙') city.defense = nextLevel;
    GS.emit('city:changed', { id: city.id, op: 'build' });
    return { ok: true, msg: (isUpgrade ? def.type + ' 升至 ' + nextLevel + ' 级' : '建成 ' + def.type + '（' + def.effect + '）') + '（−' + cost + ' 金）' };
  }

  // ---------- 征兵：钱粮人口 → 兵，魅力/兵舍加成 ----------
  function recruit(state, params, faction) {
    var city = cityOf(state, params.cityId);
    if (!city || city.owner !== faction.id) return { ok: false, msg: '只能在本势力城池征兵' };
    var amount = Math.round(params.amount);
    if (isNaN(amount) || amount <= 0) return { ok: false, msg: '征兵数量无效' };
    var charm = 0;
    if (city.governorId) {
      for (var i = 0; i < state.generals.length; i++) {
        if (state.generals[i].id === city.governorId) { charm = state.generals[i].charm || 0; break; }
      }
    }
    var max = PARAMS.recruit.baseMax + buildingLevel(city, '兵舍') * PARAMS.recruit.barracksBonus;
    max = Math.round(max * (1 + Math.floor(charm / 10) * PARAMS.recruit.charmBonusPer10));
    if (amount > max) return { ok: false, msg: '单次征兵上限 ' + max + '（建兵舍 / 任命高魅力太守可提升）' };
    var goldCost = Math.round(amount * PARAMS.recruit.goldPerTroop);
    var foodCost = Math.round(amount * PARAMS.recruit.foodPerTroop);
    if (faction.gold < goldCost) return { ok: false, msg: '金币不足（需 ' + goldCost + '）' };
    if (city.food < foodCost) return { ok: false, msg: '粮草不足（需 ' + foodCost + '）' };
    faction.gold -= goldCost;
    city.food -= foodCost;
    city.troops += amount;
    GS.emit('city:changed', { id: city.id, op: 'recruit' });
    return { ok: true, msg: '征兵 +' + amount + '（−' + goldCost + ' 金 / −' + foodCost + ' 粮）' };
  }

  // ---------- 税额系数：供 settleEconomy 按税率放缩金币产出 ----------
  function taxFactor(city) {
    // 未主动征税的城池保持 Wave 0 基线产出（factor=1），避免数值回归
    if (city.taxRate == null) return 1;
    var rate = city.taxRate;
    var morale = city.morale == null ? CFG.STARTING.morale : city.morale;
    // 基准税率为 1.0；高税率提产但民心低会打折（系数来自配置）
    var prod = CFG.PRODUCTION;
    return (rate / CFG.STARTING.taxBaseRate) * (prod.taxFactorMoraleFloor + morale / 100 * prod.taxFactorMoraleWeight);
  }

  /**
   * 每日经济结算（Clock 第 2 步，Wave 6 §3.20 从 main.js 抽出单点）：
   * 持续产出 = 每城按建筑给所属势力（粮入城、金入势力库），叠加
   * 税额系数 + 开发度 + 旬事件系数 + 太守政治 + 内政系科技倍率。
   * main.js 与模拟脚本（tools/sim-balance.js）共用本实现，不各写一份。
   */
  function settleEconomy(state) {
    var s = state || GS.getState();
    var day = s.clock.day;
    var prod = CFG.PRODUCTION;
    var GD = global.GameData;
    GD.CITY_DEFS.forEach(function (def) {
      var city = GS.cityById(def.id);
      var g = prod.baseGold, f = prod.baseFood;    // 基础产出（来自配置）
      city.buildings.forEach(function (b) {
        var t = b.type || b;                      // 兼容旧字符串/新 {type,level}
        if (prod.buildingGold[t]) g += prod.buildingGold[t];
        if (prod.buildingFood[t]) f += prod.buildingFood[t];
      });
      if (def.big) { g = Math.round(g * prod.bigCityMult); f = Math.round(f * prod.bigCityMult); }
      // Wave 1：税额系数 + 开发度加成（未设置则保持 1.0 基线，兼容 Wave 0 数值）
      g = Math.round(g * taxFactor(city));
      g = Math.round(g * (1 + (city.commerce || 0) / prod.commerceDivisor));
      f = Math.round(f * (1 + (city.agriculture || 0) / prod.agricultureDivisor));
      // Wave 5 旬事件：只按 city.mods 调产出系数（带到期日），不改粮/金/兵底数
      if (global.Events) {
        g = Math.round(g * global.Events.factor(city, 'gold', day));
        f = Math.round(f * global.Events.factor(city, 'food', day));
      }
      // Wave 3 子批②：太守政治加成（未任命太守 → 倍率 1，产出保持 Wave 0~5 基线）
      g = Math.round(g * politicsMult(city, 'gold'));
      f = Math.round(f * politicsMult(city, 'food'));
      // Wave 6 步骤③：内政系科技产出倍率（tech.js 缺席 → 恒 1，产出退回基线）
      if (global.Tech) {
        var tm = global.Tech.govMult(s, city.owner);
        g = Math.round(g * tm);
        f = Math.round(f * tm);
      }
      city.food += f;
      var fac = GS.factionById(city.owner);
      if (fac) fac.gold += g;
    });
    GS.emit('faction:changed', null);
  }

  // ---------- 注册到 Command 统一入口 ----------
  CMD.register('tax', tax);
  CMD.register('develop', develop);
  CMD.register('build', build);
  CMD.register('recruit', recruit);

  global.Economy = {
    PARAMS: PARAMS,
    tax: tax, develop: develop, build: build, recruit: recruit,
    settleEconomy: settleEconomy,    // Clock 第 2 步每日结算（main 与模拟脚本同源）
    taxFactor: taxFactor,
    politicsMult: politicsMult,      // 太守政治 → 金/粮产出倍率（面板与 settleEconomy 同一式）
    developMult: developMult,        // 太守政治 → 开发增益倍率
    hasBuilding: hasBuilding,
    buildingLevel: buildingLevel,
    catalog: PARAMS.build.catalog
  };
})(typeof window !== 'undefined' ? window : global);
