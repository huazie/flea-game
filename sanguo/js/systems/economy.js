/**
 * 三国策略游戏 · 内政系统（Wave 1 · economy）
 * 依赖：game-state.js、command.js、game-data.js（建筑槽位常量）
 * 职责：tax 税收 / develop 开发 / build 建造升级 / recruit 征兵。
 *      输入 (state, params, faction)，返回 { ok, msg, ... }，只改 GameState，不碰 DOM。
 * 公式常量集中在顶部 PARAMS，便于调参（DEVELOPMENT-PLAN §Wave1 风险应对）。
 */
(function (global) {
  'use strict';

  var GS = global.GameState;
  var CMD = global.Command;
  var GD = global.GameData;
  if (!GS || !CMD) throw new Error('game-state.js / command.js must load first');

  // ---------- 可调参数 ----------
  var PARAMS = {
    tax: {
      maxRate: 30, minRate: 5,
      moralePerPoint: 2,           // 税率每高于 10 的 1 点，民心 -2；低于则 +1
      goldPerRate: 220             // 每 1% 税率每天基础金币系数（用于衡量，实际产出在 settleEconomy 按 rate 放缩）
    },
    develop: {
      cost: 8000,                  // 每次开发基础花费
      gain: 12,                    // 每次商业+农业提升点数
      cap: 200                     // 开发度上限
    },
    build: {
      cost: 6000,                  // 建造/升级基础花费
      costPerLevel: 1.6,           // 每级成本倍率
      maxLevel: 3,
      maxSlots: 4,
      catalog: [
        { type: '农田', effect: '粮草产出 +18%' },
        { type: '市场', effect: '金币产出 +18%' },
        { type: '兵舍', effect: '征兵上限 +8000' },
        { type: '粮仓', effect: '粮草产出 +12%' },
        { type: '城墙', effect: '城防 +1' },
        { type: '人才府', effect: '政令点恢复 +1 / 金币 +20' }
      ]
    },
    recruit: {
      goldPerTroop: 0.55,          // 每兵耗金
      foodPerTroop: 0.35,          // 每兵耗粮
      baseMax: 12000,              // 每次征兵基础上限（兵舍/魅力加成）
      charmBonusPer10: 0.06,       // 魅力每 10 点 +6% 征兵量
      barracksBonus: 8000          // 每座兵舍提升上限
    }
  };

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

  // ---------- 税收：调整税率，民心随之反向变动 ----------
  function tax(state, params, faction) {
    var city = cityOf(state, params.cityId);
    if (!city || city.owner !== faction.id) return { ok: false, msg: '只能对本势力城池征税' };
    var rate = Math.round(params.rate);
    if (isNaN(rate) || rate < PARAMS.tax.minRate || rate > PARAMS.tax.maxRate) {
      return { ok: false, msg: '税率须在 ' + PARAMS.tax.minRate + '%–' + PARAMS.tax.maxRate + '%' };
    }
    var old = city.taxRate == null ? 10 : city.taxRate;
    var delta = rate - old;
    // 高于基准 10% 的部分每点降民心 2，低于则每点升民心 1
    var moraleDelta = delta > 0 ? -(delta * PARAMS.tax.moralePerPoint) : (-delta * 1);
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
    city.commerce = Math.min(PARAMS.develop.cap, (city.commerce || 0) + PARAMS.develop.gain);
    city.agriculture = Math.min(PARAMS.develop.cap, (city.agriculture || 0) + PARAMS.develop.gain);
    GS.emit('city:changed', { id: city.id, op: 'develop' });
    return { ok: true, msg: '开发完成：商 ' + city.commerce + ' · 农 ' + city.agriculture + '（−' + PARAMS.develop.cost + ' 金）' };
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
    var morale = city.morale == null ? 70 : city.morale;
    // 税率 10% 为基准 1.0；高税率提产但民心低会打折
    return (rate / 10) * (0.7 + morale / 100 * 0.3);
  }

  // ---------- 注册到 Command 统一入口 ----------
  CMD.register('tax', tax);
  CMD.register('develop', develop);
  CMD.register('build', build);
  CMD.register('recruit', recruit);

  global.Economy = {
    PARAMS: PARAMS,
    tax: tax, develop: develop, build: build, recruit: recruit,
    taxFactor: taxFactor,
    hasBuilding: hasBuilding,
    buildingLevel: buildingLevel,
    catalog: PARAMS.build.catalog
  };
})(typeof window !== 'undefined' ? window : global);
