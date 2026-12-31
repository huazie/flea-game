/**
 * 三国策略游戏 · AI 加权状态机（Wave 6，DEVELOPMENT-PLAN §4 Wave 6）
 * 依赖：game-config.js（AI 分区）、game-data.js、game-state.js、command.js、systems/military.js、diplomacy.js（可选）、talent.js（可选）
 * 职责：非玩家势力的全部日常决策，从 prototype.js 抽离（Wave 6 步骤①）。
 * 口径：
 *   - 评分 = 收益 − 风险，再按邦交权重打折（盟友权重 0 永不出手）；权重集中在顶部 W 常量，调参不进配置中心
 *     （权重是策略调参面而非运行时数值；阶段阈值/冷却等数值仍取 CFG.AI）；
 *   - 四阶段状态机：发展（征兵+用人）/ 扩张（加权评分选目标）/ 决战（门槛放宽、集兵出击）/ 防守
 *     （解围驰援 → 围魏救赵打围军后方 → 主动设防/死守），阶段写入 GS.factions[].aiPhase 入档；
 *   - 冷却统一存 GS.factions[].aiCooldown（随档入档，prototype 不再留本地 map）；
 *   - 一切改状态动作走 Command.issue 与玩家同一校验（政令点/金粮/兵力下限），指令失败静默放弃本轮进冷却；
 *   - 日志写 state.log（scout 同法，上限 12 条），不碰 DOM；
 *   - 难度档（Wave 6 步骤②）：CFG.AI.levels[state.difficulty] 给冷却与激进度系数，缺省 normal 全 1 保基线；
 *   - 侦察公平化（§3.16 遗留收口）：AI 决策评分前一律经 Scout.intelOf 取快照（己方城实时、敌城按情报时效），
 *     复用精确/粗略/陈旧三档精度与同一条 Command.issue('scout') 刷新情报，不新增状态；
 *   - 意图广播（#57 两拍决策）：出兵冷却到期前 CFG.AI.intentLeadDays 日先定计（planAttack 同一套评分）
 *     写 self.aiIntent 入档，供预警层提前挂「图谋」角标；到期日重新评估执行，防守/发展/无目标等
 *     非出兵分支一律先清意图，出兵即撤广播；
 *   - 本文件无 DOM 依赖，可在 Node 中 require 做逻辑校验。
 */
(function (global) {
  'use strict';

  var CFG = global.GameConfig;
  var GD = global.GameData;
  var GS = global.GameState;
  var CMD = global.Command;
  var MIL = global.Military;
  var SC = global.Scout;
  if (!CFG || !GD || !GS || !CMD || !MIL || !SC) {
    throw new Error('game-config.js / game-data.js / game-state.js / command.js / systems/military.js / systems/scout.js must load first');
  }

  // ---------- 评分权重（Wave 6 调参面：改这里，不进配置中心） ----------
  var W = {
    gainCity: 30,       // 收益：夺城基础分
    gainPass: 18,       // 收益：夺关基础分（走廊价值略低于城）
    gainBig: 10,        // 收益：大城额外分
    gainDev: 1,         // 收益：目标开发度（商业+农业+建筑数）每点加分
    riskDays: 3,        // 风险：行军每 1 日扣分
    riskHopeless: 60,   // 风险：预判「难支」（战力比压不到退兵线）的重罚
    riskSiege: 18,      // 风险：预判「围城相持」（时间成本与互耗）
    riskMerged: 10,     // 风险：目标已被己方围军围住（再派兵合围、边际收益低）
    riskRatio: 50,      // 风险：战力比 <1 时按差距扣分（每差 0.1 扣 riskRatio/10）
    gainRear: 25,       // 收益：围魏救赵打围军出发城（迫其回救）
    minScore: 10,       // 扩张出手门槛：最高分低于此值不出手，进冷却
    decideBonus: 30,    // 决战阶段门槛放宽量（决战就是要打）
    defendThreat: 400   // 主动设防触发：邻接敌军 + 在途来攻合计兵力下限
  };

  function fmt(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
  function findIn(list, id) {
    for (var i = 0; i < (list || []).length; i++) if (list[i].id === id) return list[i];
    return null;
  }
  function pushLog(state, text) {
    state.log.push(text);
    if (state.log.length > 12) state.log.shift();
  }
  function factionName(id) {
    var meta = (CFG.FACTIONS || []).filter(function (f) { return f.id === id; })[0];
    return meta ? meta.name : (id || '未知');
  }
  function nodeDyn(state, id) { return findIn(state.cities, id) || findIn(state.passes, id); }

  // ---------- 侦察公平化（§3.16）：AI 只读情报快照，不读真实敌城 ----------
  /** AI 情报唯一读口：己方节点实时精确、非己方按新鲜度落精确/粗略/陈旧三档 */
  function intelOf(state, self, id) { return SC.intelOf(state, self.id, id); }

  /** 把 intelOf 快照折成军事层 defenseOf 可用的只读目标视图（绝不引用实时敌方对象） */
  function intelTarget(state, toId, it) {
    var def = GD.cityById(toId);
    var isPass = !!GD.passById(toId);
    var pIdx = (CFG.TALENT.posts || []).indexOf('commander');
    var cname = pIdx >= 0 && it.posts ? it.posts[pIdx] : null;
    var commanderId = null;
    if (cname) {
      for (var i = 0; i < (state.generals || []).length; i++) {
        if (state.generals[i].name === cname) { commanderId = state.generals[i].id; break; }
      }
    }
    return {
      id: toId, owner: it.owner, troops: it.troops,
      // 己方城实时建筑；敌城只取静态初始建筑，不读实时营建状态
      buildings: it.live ? ((GS.cityById(toId) || {}).buildings || []) : ((def && def.buildings) || []),
      commanderId: commanderId,
      defend: it.defend || null,
      siege: it.siege || null
    };
  }

  /** 与出兵面板同公式的战力预判，但目标取 intelOf 快照（三档精度同源，不另算一套） */
  function outlookOfIntel(state, self, o, troops) {
    var it = intelOf(state, self, o.toId);
    if (!it) return null;
    return {
      intel: it,
      out: MIL.assaultOutlook(state, o.fromId, o.toId, troops, self.id, intelTarget(state, o.toId, it))
    };
  }

  /** AI 模拟侦察：与玩家同走 Command.issue('scout')，同扣政令点/金、同军师智力精度 */
  function aiScout(state, self) {
    var best = null, bestScore = -1;
    MIL.attackOptions(state, self.id).forEach(function (o) {
      var it = intelOf(state, self, o.toId);
      if (!it || it.live || it.quality === 'exact') return;
      var val = gainOf(state, o.toId) + (it.quality === 'stale' ? 20 : 0) - o.days;
      if (val > bestScore) { bestScore = val; best = o; }
    });
    return best ? CMD.issue('scout', { targetId: best.toId }, self.id) : null;
  }

  /** 邦交权重（diplomacy 缺省按中立 1 处理）：盟友 0、停战打折、交兵加权 */
  function dipW(state, self, ownerId) {
    var DP = global.Diplomacy;
    if (!DP || !ownerId) return 1;
    return DP.attackWeight(self.id, ownerId, state);
  }

  /** 难度档系数（Wave 6 步骤②接入；缺省 normal 全 1 保 Wave 6 前基线） */
  function levelOf(state) {
    var levels = CFG.AI.levels || {};
    var lv = levels[(state && state.difficulty) || 'normal'] || levels.normal || {};
    return {
      cooldown: lv.cooldownMult == null ? 1 : lv.cooldownMult,       // 冷却倍率：>1 更稳、<1 更频繁
      aggression: lv.aggression == null ? 1 : lv.aggression          // 激进度：作用于出手门槛与评分
    };
  }
  function cd(state, base) { return Math.max(1, Math.round(base * levelOf(state).cooldown)); }

  /** 收益分：夺城/夺关基础分 + 大城 + 开发度 */
  function gainOf(state, toId) {
    var def = GD.cityById(toId) || GD.passById(toId);
    var dyn = nodeDyn(state, toId);
    if (!def || !dyn) return 0;
    var g = def.big ? W.gainCity + W.gainBig : (GD.passById(toId) ? W.gainPass : W.gainCity);
    if (!GD.passById(toId)) {
      g += ((dyn.commerce || 0) + (dyn.agriculture || 0) + (dyn.buildings || []).length) * W.gainDev;
    }
    return g;
  }

  /**
   * 出兵评分（Wave 6 步骤①核心）：收益 − 风险，再按邦交打折（关系代价）。
   * 盟友权重 0 直接出局、停战打折、交兵加权；中立关隘（无归属）不受邦交影响仍可夺。
   * out 取 Military.assaultOutlook（与出兵面板、抵达结算同一套 defenseOf/atkRatio/阈值，绝不另算）。
   */
  function scoreOption(state, self, o, troops, out) {
    var gain = gainOf(state, o.toId);
    var risk = W.riskDays * o.days;
    if (out) {
      if (out.kind === 'hopeless') risk += W.riskHopeless;
      else if (out.kind === 'siege') risk += W.riskSiege + (out.merged ? W.riskMerged : 0);
      if (out.ratio < 1) risk += W.riskRatio * (1 - out.ratio);
    }
    var s = (gain - risk) * dipW(state, self, dynOwner(state, o.toId));
    // 请兵焦点（Wave 3 口径保留）：被盟友请兵的目标再加权，帮盟友打他的敌人
    var DP = global.Diplomacy;
    if (DP && DP.focusOf) {
      var focus = DP.focusOf(self.id, state);
      if (focus && dynOwner(state, o.toId) === focus.factionId) s *= (DP.PARAMS.focusBoost || 1);
    }
    return s;
  }
  function dynOwner(state, id) {
    var d = nodeDyn(state, id);
    return d ? d.owner : null;
  }

  /** 目标去重：同目标选出发节点（城池优先于关隘，同级取最近）——沿用 Wave 2 走廊口径 */
  function dedupeOptions(state, self) {
    var opts = MIL.attackOptions(state, self.id);
    var best = {};
    opts.forEach(function (o) {
      if (MIL.marchCapOf(state, o.fromId) < CFG.MILITARY.minTroops) return;   // 凑不出一路兵的出发节点丢弃
      var cur = best[o.toId];
      if (cur) {
        if (cur.fromIsPass === o.fromIsPass) return;   // opts 已按天数升序，先到先得即最近
        if (!cur.fromIsPass) return;                   // 关隘只剩残驻军，不抢城池出发的名额
      }
      best[o.toId] = o;
    });
    return best;
  }

  /**
   * 扩张/决战的加权选目标：返回 {o, troops, score} 最高分项或 null（无目标/全不过线）。
   * 决战阶段门槛放宽 W.decideBonus（就是要打），并在同等分数下偏好大城。
   */
  function planAttack(state, self, phase) {
    var best = dedupeOptions(state, self);
    var scored = [];
    Object.keys(best).forEach(function (toId) {
      var o = best[toId];
      var srcNode = GD.passById(o.fromId) ? GS.passById(o.fromId) : GS.cityById(o.fromId);
      if (!srcNode) return;
      // 出兵量 = 出发节点兵力与随行指挥带兵上限取小：超过上限的指令会被 march 直接拒绝，白耗一次决策
      var troops = Math.min(srcNode.troops, MIL.marchCapOf(state, o.fromId));
      if (troops < CFG.MILITARY.minTroops) return;
      var out = outlookOfIntel(state, self, o, troops);   // 决策评分只吃情报快照
      var s = scoreOption(state, self, o, troops, out ? out.out : null);
      if (phase === '决战' && (GD.cityById(toId) || {}).big) s += W.gainBig;   // 决战偏好大城
      scored.push({ o: o, troops: troops, score: s });
    });
    if (!scored.length) return null;
    var lv = levelOf(state);
    var threshold = phase === '决战' ? W.minScore - W.decideBonus : W.minScore / lv.aggression;
    var pick = null;
    scored.forEach(function (x) {
      if (x.score < threshold) return;
      if (!pick || x.score > pick.score) pick = x;
    });
    return pick;
  }

  /** 主动设防候选（Wave 6 步骤①「AI 主动设防」）：邻接敌军 + 在途来攻合计兵力超线，且未在设防有效期内 */
  function threatsOf(state, self, mine) {
    var day = state.clock.day;
    var out = [];
    mine.forEach(function (def) {
      var c = GS.cityById(def.id);
      if (!c || c.siege) return false;                              // 被围城走解围链，不在此列
      if (c.defend && c.defend.until && c.defend.until >= day) return false;   // 已设防且未到期
      var threat = 0;
      (def.neighbors || []).forEach(function (nid) {
        var n = nodeDyn(state, nid);
        if (!n || n.owner === self.id) return;
        if (dipW(state, self, n.owner) <= 0) return;                // 盟友城不算威胁
        var nit = intelOf(state, self, nid);                        // 邻境敌军按情报时效，不读真实兵力
        threat += (nit ? nit.troops : 0) || 0;
      });
      var own = intelOf(state, self, def.id);                       // 己方城实时含在途来攻
      ((own && own.incoming) || []).forEach(function (u) {
        if (u.owner !== self.id) threat += u.troops || 0;
      });
      if (threat < W.defendThreat) return;
      def._threat = threat;                                         // 档位选择用（静态定义上的临时挂载）
      out.push(def);
    });
    return out;
  }

  /** 围魏救赵（Wave 6 步骤①）：解围压不退时，改打围军出发城迫其回救。返回出兵方案或 null */
  function rearStrike(state, self, defId) {
    var siegers = (state.armies || []).filter(function (u) {
      return u.phase === 'siege' && u.to === defId && u.owner !== self.id;
    });
    if (!siegers.length) return null;
    // 打兵最多那路围军的出发城（多家争城时打主力后方）
    var main = siegers.reduce(function (a, b) { return (b.troops || 0) > (a.troops || 0) ? b : a; });
    var rearId = main.fromId || main.from;
    var rear = nodeDyn(state, rearId);
    if (!rear || rear.owner === self.id) return null;
    if (dipW(state, self, rear.owner) <= 0) return null;            // 停战守约，绝不打
    var own = (state.cities || []).concat(state.passes || []).filter(function (n) {
      return n.owner === self.id && !n.siege;
    });
    var best = null;
    own.forEach(function (n) {
      var cap = MIL.marchCapOf(state, n.id);
      if (cap < CFG.MILITARY.minTroops) return;
      if (!MIL.routeTo(state, n.id, rearId, self.id)) return;       // 走廊不可达就不折腾
      if (!best || cap > best.cap) best = { node: n, cap: cap };
    });
    if (!best) return null;
    return { fromId: best.node.id, toId: rearId, troops: Math.min(best.node.troops, best.cap), rear: rear };
  }

  /** 每局/读档重置 AI 计时（prototype.boot / applyLoadedState 调用）：错峰开局，读档即日+常规冷却 */
  function resetTimers(state, opts) {
    var ai = CFG.AI;
    var day = state.clock.day;
    state.factions.forEach(function (f) {
      if (f.isPlayer) return;
      f.aiCooldown = opts && opts.loaded
        ? day + cd(state, ai.recruitCooldownMin)
        : day + cd(state, ai.initCooldownMin + Math.floor(Math.random() * ai.initCooldownSpan));
      if (!f.aiPhase) f.aiPhase = '发展';
    });
  }

  /** 防守链：解围驰援 → 围魏救赵 → 主动设防/死守（全部走 Command.issue） */
  function actDefend(state, self, mine, underSiege, threatened) {
    var ai = CFG.AI;
    var day = state.clock.day;
    var fn = factionName(self.id);

    // ① 解围（Wave 5 口径原样迁入）：reliefOutlook 算得出能压退才派够用的最小兵
    if (underSiege.length) {
      var relief = null;
      underSiege.forEach(function (def) {
        // 驰援出发节点问军事层 sourcesTo（己方城池 + 已占关隘，须沿 routeTo 走廊可达被围城）
        MIL.sourcesTo(state, def.id, self.id).forEach(function (s) {
          var avail = MIL.marchCapOf(state, s.id);
          if (avail < CFG.MILITARY.minTroops) return;             // 一路兵都凑不出，不占解围名额
          var ro = MIL.reliefOutlook(state, def.id, s.id, null);
          if (!ro || !ro.lifts || ro.arrive > ro.daysLeft) return; // 压不退或赶在围城结束之后都不算
          var send = Math.min(avail, ro.need);
          if (send < ro.need) return;                              // 这座城抽不出够用的兵
          if (!relief || send < relief.send || (send === relief.send && ro.arrive < relief.arrive)) {
            relief = { def: def, donorId: s.id, send: send, arrive: ro.arrive };
          }
        });
      });
      if (relief) {
        var rr = CMD.issue('attack', { cityId: relief.donorId, toId: relief.def.id, troops: relief.send }, self.id);
        if (rr.ok) pushLog(state, '第 ' + day + ' 日 · ' + fn + '·' + MIL.nodeName(relief.donorId) + ' 出兵 ' +
          fmt(relief.send) + ' 驰援被围的 ' + relief.def.name + '（' + relief.arrive + ' 日可至，预计压退围军）');
        // #56 兵源补偿：防守态此前零征兵，被围守军逐日折损只能干耗（模拟实测长期防守的魏 30 日掉 25%+）；
        // 解围出手的同时就地补员，围城之外的驻军厚城优先。
        aiRecruitCities(state, self, mine, 1, day, fn, true);
        self.aiCooldown = day + cd(state, ai.reliefCooldown);   // 解围调援比常规出兵更急，冷却更短
        return;
      }
      // ② 围魏救赵：压不退就打围军出发城迫其回救（读邦交权重，停战不打；科技权重 Wave 6 步骤③接入）
      for (var i = 0; i < underSiege.length; i++) {
        var plan = rearStrike(state, self, underSiege[i].id);
        if (!plan) continue;
        var pr = CMD.issue('attack', { cityId: plan.fromId, toId: plan.toId, troops: plan.troops }, self.id);
        if (pr.ok) {
          pushLog(state, '第 ' + day + ' 日 · ' + fn + ' 压不退 ' + underSiege[i].name + ' 城下之围，改出奇兵 ' +
            fmt(plan.troops) + ' 直捣围军后方 ' + plan.rear.name + '（围魏救赵）');
          self.aiCooldown = day + cd(state, ai.reliefCooldown);
          return;
        }
      }
      // ③ 死守：被围城就地设防拖住相持（已死守到围城结束之后的不再重复付费）
      var hold = underSiege[0], hc = GS.cityById(hold.id);
      var tiers = CFG.MILITARY.defend.tiers, heldTier = '';
      var curUntil = (hc.defend || {}).until || 0, curBonus = (hc.defend || {}).bonus || 0;
      if (!(curUntil >= day + CFG.SIEGE.maxDays && curBonus >= tiers[2].bonus)) {
        for (var lv = 3; lv >= 1; lv--) {
          if (CMD.issue('defend', { cityId: hold.id, level: lv }, self.id).ok) { heldTier = tiers[lv - 1].label; break; }
        }
      }
      pushLog(state, '第 ' + day + ' 日 · ' + fn + ' 无力压退 ' + hold.name + ' 城下之围，' +
        (heldTier ? '就地' + heldTier + '设防拖住相持' : '兵金两缺，闭城自守'));
      // #56 兵源补偿：相持期守军逐日折损，就地补员拖消耗战（同样避围城征兵）
      aiRecruitCities(state, self, mine, 1, day, fn, true);
      self.aiCooldown = day + cd(state, ai.reliefCooldown);
      return;
    }

    // ④ 主动设防（Wave 6 新增）：邻接敌军压境先设防，不等被围才反应；威胁大直接上最高档
    var acted = false;
    threatened.forEach(function (def) {
      var heavy = (def._threat || 0) >= W.defendThreat * 2;   // 威胁超线一倍 → 直接上最高档
      var from = heavy ? 3 : 2;
      for (var lv = from; lv >= 1; lv--) {
        if (CMD.issue('defend', { cityId: def.id, level: lv }, self.id).ok) {
          pushLog(state, '第 ' + day + ' 日 · ' + fn + ' 察觉 ' + def.name + ' 邻境敌军压境，先发' +
            CFG.MILITARY.defend.tiers[lv - 1].label + '设防');
          acted = true;
          break;
        }
      }
    });
    if (!acted) {
      pushLog(state, '第 ' + day + ' 日 · ' + fn + ' 边境吃紧，然兵金两缺，暂取守势');
    }
    // #56 兵源补偿：压境设防期同样补员（防守态不再是纯耗兵）
    aiRecruitCities(state, self, mine, 1, day, fn, true);
    self.aiCooldown = day + cd(state, ai.reliefCooldown);
  }

  /**
   * 征兵一步（#56 兵源补偿，发展期与扩张/决战期共用）：
   * 配置量起征；金粮撑不起整单时自动降到可负担额（AI 不像玩家会自己调小数目，
   * 不降档就整单被拒、白耗一轮冷却）；单次上限仍由 Economy.recruit 校验兜底。
   * 返回 Command 结果（征不起成建制队伍返回 null，不占出手名额）。
   */
  function aiRecruit(state, self, city, day, fn) {
    var ai = CFG.AI, REC = CFG.ECONOMY.recruit;
    var want = ai.recruitMin + Math.floor(Math.random() * ai.recruitSpan);
    // 金粮可负担额打 8 折留余量（别把势力金库/城仓征到见底，留出后续出兵粮耗）
    var afford = Math.floor(Math.min(self.gold / REC.goldPerTroop, city.food / REC.foodPerTroop) * 0.8);
    var cap = REC.baseMax + (global.Economy ? Economy.buildingLevel(city, '兵舍') : 0) * REC.barracksBonus;
    var amount = Math.min(want, afford, cap);
    if (amount < CFG.MILITARY.minTroops) return null;
    var r = CMD.issue('recruit', { cityId: city.id, amount: amount }, self.id);
    if (r.ok) pushLog(state, '第 ' + day + ' 日 · ' + fn + '·' + GD.cityById(city.id).name + ' ' + r.msg);
    return r;
  }

  /**
   * 一次行动补员 n 城（#56 兵源补偿）：驻军最厚的 n 座各征一次，发展/扩张/防守三态共用。
   * excludeBesieged 时跳过被围城（围城之下守军逐日折损，征进去也白耗，且道义上征不进去）。
   */
  function aiRecruitCities(state, self, mine, n, day, fn, excludeBesieged) {
    var used = {};
    for (var i = 0; i < n; i++) {
      var target = null;
      for (var j = 0; j < mine.length; j++) {
        var c = GS.cityById(mine[j].id);
        if (used[c.id] || (excludeBesieged && c.siege)) continue;
        if (!target || c.troops > target.troops) target = c;
      }
      if (!target) break;
      used[target.id] = true;
      aiRecruit(state, self, target, day, fn);
    }
  }

  /**
   * AI 决策主入口（Clock 结算链 aiTick 钩子调用，prototype 只负责 renderLog）：
   * 到期的势力各做一次决策（防守/发展/扩张/决战）。
   * 遍历全部非玩家势力（按 isPlayer 跳过玩家）——不能按固定名单，否则选蜀时魏不在名单里就彻底不动。
   */
  /**
   * #57 意图广播（两拍决策·第一拍）：出兵冷却到期前 CFG.AI.intentLeadDays 日先「定计」——
   * 用与真出兵同一条 planAttack 评分选最可能目标，写入 self.aiIntent 供预警层提前挂「图谋」角标，
   * 并记一条战报；不派兵、不改冷却。语义是「预测」：到期日 actOnCooldown 会用当日情报重新评估，
   * 局势生变改打别处或不出手，角标随之消失。
   */
  function prePlanIntent(state, self, day) {
    var ai = CFG.AI;
    var mine = GD.CITY_DEFS.filter(function (def) {
      var c = GS.cityById(def.id);
      return c && c.owner === self.id;
    });
    if (!mine.length) return;
    if (mine.some(function (def) { return !!GS.cityById(def.id).siege; })) return;   // 被围走解围链，不生攻意
    var phase = mine.length <= ai.phaseDecisiveMax ? '决战' : (mine.length <= ai.phaseExpandMax ? '扩张' : '发展');
    if (phase === '发展') return;                                                    // 发展期不出兵，无意图可广播
    var pick = planAttack(state, self, phase);
    if (!pick) return;
    self.aiIntent = { toId: pick.o.toId, fromId: pick.o.fromId, day: day };
    pushLog(state, '第 ' + day + ' 日 · ' + factionName(self.id) + ' 虎视 ' + pick.o.toName + '，其志不小');
  }

  function tick(state) {
    var ai = CFG.AI;
    state.factions.forEach(function (self) {
      if (self.isPlayer) return;
      var day = state.clock.day;
      var cdUntil = self.aiCooldown || 0;
      if (day >= cdUntil) { actOnCooldown(state, self, day); return; }
      // #57 两拍决策·第一拍：冷却临近到期且尚未定计 → 广播意图（每轮只定一次，到期日执行时清）
      if (self.aiIntent) return;
      if (cdUntil - day > ai.intentLeadDays) return;
      prePlanIntent(state, self, day);
    });
  }

  /** 两拍决策·第二拍：冷却到期日的完整决策（原 tick 主体原样迁入，所有分支先清意图再落冷却） */
  function actOnCooldown(state, self, day) {
    var ai = CFG.AI;
    var fn = factionName(self.id);
    var mine = GD.CITY_DEFS.filter(function (def) {
      var c = GS.cityById(def.id);
      return c && c.owner === self.id;
    });
    if (!mine.length) { self.aiIntent = null; self.aiCooldown = day + cd(state, ai.noCityCooldown); return; }
    // Wave 5.2 围城相持：自家城池被围 → 解围优先于一切常规决策；压不退先试围魏救赵，再就地死守。
    var underSiege = mine.filter(function (def) { return !!GS.cityById(def.id).siege; })
      .sort(function (a, b) { return GS.cityById(a.id).troops - GS.cityById(b.id).troops; });  // 最危急的先救
    var threatened = underSiege.length ? [] : threatsOf(state, self, mine);
    if (underSiege.length || threatened.length) {
      self.aiPhase = '防守';
      self.aiIntent = null;                                   // 防守接管本轮决策，此前的攻意作废
      actDefend(state, self, mine, underSiege, threatened);
      return;
    }
    aiScout(state, self);                         // 决策前按玩家同口径派遣探马刷新陈旧情报
    var phase = mine.length <= ai.phaseDecisiveMax ? '决战' : (mine.length <= ai.phaseExpandMax ? '扩张' : '发展');
    self.aiPhase = phase;
    if (phase === '发展') {
      // 发展期：征兵 + 寻访在野将（滞留地在自家者优先），全部走 Command.issue 与玩家同校验。
      // #56 兵源补偿：单城单次上限有限（baseMax 12000），大势力（魏 9 城）一轮只征一城补不上
      // 互攻战损（模拟实测 30 日 ×0.70），改为驻军最厚的两城各征一次，城数不足两城时退化为单城。
      var TL = global.Talent;
      aiRecruitCities(state, self, mine, 2, day, fn, false);
      aiUseTalent(state, self, mine, day, fn, TL);
      self.aiIntent = null;
      self.aiCooldown = day + cd(state, ai.recruitCooldownMin + Math.floor(Math.random() * ai.recruitCooldownSpan));
    } else {
      // 扩张/决战：加权评分选目标（收益 − 风险，邦交打折）；无目标或全不过线进冷却，绝不硬打盟约
      var pick = planAttack(state, self, phase);
      // #56 兵源补偿：扩张/决战期同样要补员——此前只有发展期征兵，蜀吴开局 ≤7 城永远扩张，
      // 30 日零征兵、兵力只出不入，模拟对照实测三家兵力 30 日掉 24%~33%。选驻军最厚的城补员。
      aiRecruitCities(state, self, mine, 1, day, fn, false);
      if (!pick) {
        if (phase === '决战') pushLog(state, '第 ' + day + ' 日 · ' + fn + ' 集中兵力，伺机决战（' + mine.length + ' 城）');
        self.aiIntent = null;
        self.aiCooldown = day + cd(state, ai.noTargetCooldown);
        return;
      }
      var rr = CMD.issue('attack', { cityId: pick.o.fromId, toId: pick.o.toId, troops: pick.troops }, self.id);
      self.aiIntent = null;                                   // #57 出兵即意图兑现，广播撤下
      if (rr.ok && phase === '决战') {
        pushLog(state, '第 ' + day + ' 日 · ' + fn + ' 倾力一击：自 ' + MIL.nodeName(pick.o.fromId) +
          ' 出兵 ' + fmt(pick.troops) + ' 直取 ' + pick.o.toName);
      }
      self.aiCooldown = day + cd(state, ai.attackCooldownMin + Math.floor(Math.random() * ai.attackCooldownSpan));
    }
  }

  /** AI 用人（Wave 3 子批③口径原样迁入）：发展期寻访在野将，登用后补一个空缺职位 */
  function aiUseTalent(state, self, mine, day, fn, TL) {
    if (!TL) return;
    var ai = CFG.AI;
    var pick = null, pickCity = null, pickScore = -1;
    TL.freeGenerals(state).forEach(function (g) {
      var at = GS.cityById(g.home);
      var cands = (at && at.owner === self.id) ? [at] : mine.map(function (d) { return GS.cityById(d.id); });
      for (var i = 0; i < cands.length; i++) {
        if (!TL.canRecruit(state, self, g, cands[i]).ok) continue;
        var score = TL.statSum(g) + ((at && at === cands[i]) ? 100 : 0);   // 在家门口才好寻访
        if (score > pickScore) { pickScore = score; pick = g; pickCity = cands[i]; }
        return;                                                            // 同一将只取首个可用出使城
      }
    });
    if (!pick || !pickCity) return;
    var r = CMD.issue('talent', { cityId: pickCity.id, generalId: pick.id }, self.id);
    if (!r.ok) return;
    var here = GD.cityById(pickCity.id) || {};
    pushLog(state, '第 ' + day + ' 日 · ' + fn + '·' + (here.name || pickCity.id) + ' 遣使寻访：' + r.msg);
    var c = GS.cityById(pickCity.id);
    if (!c || pick.post) return;
    for (var p = 0; p < TL.PARAMS.posts.length; p++) {
      var post = TL.PARAMS.posts[p];
      if (c[post + 'Id']) continue;
      if ((pick[TL.PARAMS.postStats[post]] || 0) < (ai.talentStatMin || 0)) continue;   // 主维不够就别占位
      if (CMD.issue('appoint', { cityId: c.id, post: post, generalId: pick.id }, self.id).ok) break;
    }
  }

  global.AI = {
    W: W,                        // 评分权重（测试/调参读口，改值请改顶部常量）
    tick: tick,
    resetTimers: resetTimers,
    intelOf: intelOf,            // 情报视角唯一读口（§3.16 公平化）
    intelTarget: intelTarget,    // intelOf 快照 → 军事层只读目标视图
    outlookOfIntel: outlookOfIntel, // 情报版战力预判（与出兵面板同公式）
    aiScout: aiScout,            // 模拟侦察（同一条 Command.issue）
    scoreOption: scoreOption,    // 单项评分（verify-wave6 断言用）
    planAttack: planAttack,      // 加权选目标（断言：盟友出局、风险惩罚、决战放宽）
    threatsOf: threatsOf,        // 主动设防候选（断言：邻接敌军超线才触发）
    rearStrike: rearStrike       // 围魏救赵方案（断言：停战不打、走廊不可达不打）
  };
})(typeof window !== 'undefined' ? window : global);
