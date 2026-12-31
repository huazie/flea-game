/**
 * 三国策略游戏 · 可操作视图层 UI（Wave 1 + Wave 2 + Wave 4）
 * 依赖：game-config.js / game-state.js / command.js / economy.js / military.js / talent.js / diplomacy.js / storage.js / pixel-art.js / pixel-anim.js / Prototype(兼容层)
 * 职责：把城池信息卡改造成可操作面板——渲染 9 个操作图标（8 沿用 sprite + 开发用 farm），
 *       内政 4 项（税收/开发/建造/征兵）与出兵接 Command.issue，其余禁用提示；HUD 显示政令点；
 *       Wave 4 起承载主菜单（像素标题画面：拼绘远景 + 择势力直接开局 / 继续读档 / 操作说明 / 删除存档）与终局结算界面。
 * 原则：不直接改 GameState，只通过 Command.issue 下指令；订阅 city:changed/faction:changed/game:over 重绘。
 */
(function (global) {
  'use strict';

  var GS = global.GameState;
  var CMD = global.Command;
  var ECO = global.Economy;
  var PA = global.PixelArt;
  var PAnim = global.PixelAnim;
  var GD = global.GameData;
  var MIL = global.Military;
  var TL = global.Talent;
  var DP = global.Diplomacy;
  var SC = global.Scout;
  var CFG = global.GameConfig;
  if (!GS || !CMD || !ECO || !PA || !PAnim || !GD || !MIL || !CFG || !TL || !DP || !SC) throw new Error('game-config/game-state/command/economy/pixel-art/pixel-anim/game-data/military/talent/diplomacy/scout must load first');

  // 操作定义与波次文案来自统一配置中心（sprite 图标 + 内政可用 + 后续波次说明）
  var OPS = CFG.OPS;
  var WAVE_TEXT = CFG.WAVE_TEXT;

  var hostEl = null;
  var activeOp = null;      // 当前展开参数面板的操作 type
  var attackTarget = null;  // 进攻面板当前选中的目标城 id
  var attackSrc = null;     // 敌关反向出兵：当前选中的己方出发节点 id
  var scoutTarget = null;   // 侦察面板当前选中的目标节点 id（视图态，不入 GameState）
  var toastTimer = null;

  // 玩家势力 id 跟随 GS.isPlayer 标记（为 Wave 4 开局选势力铺路，不写死 wei）
  function playerId() {
    var f = GS.playerFaction();
    return f ? f.id : 'wei';
  }

  /**
   * 出兵面板的目标分组表：己方 / 关隘 / 其余各势力（一律由 CFG.FACTIONS 派生）/ 其他。
   * 敌国分组必须来自势力表而非写死 shu·wu——写死会让所选势力之外的整族目标从面板消失
   * （选蜀开局时所有魏城既不在「己方」也不在「攻打」组里，占完阳平关也看不见长安）。
   */
  function attackGroups(pid) {
    var own = pid || playerId();
    var ownDef = CFG.FACTIONS.filter(function (f) { return f.id === own; })[0] || CFG.FACTIONS[0];
    var out = [
      { fac: 'own', label: '己方 · 调兵进驻', color: PA.PALETTE[ownDef.color] },
      { fac: 'pass', label: '关隘 · 占领通行', color: null }
    ];
    CFG.FACTIONS.forEach(function (f) {
      if (f.id === own) return;
      out.push({ fac: f.id, label: f.name + ' · 攻打', color: PA.PALETTE[f.color] });
    });
    out.push({ fac: 'other', label: '其他 · 攻打', color: null });
    return out;
  }

  // 当前选中的城池动态对象（视图选区经 Prototype.state.selected 代理）
  function currentCity() {
    if (!global.Prototype || !global.Prototype.state) return null;
    var sel = global.Prototype.state.selected;
    if (!sel || sel.connects) return null;      // 关隘不可内政
    return GS.cityById(sel.id);
  }

  // 关隘选区：返回伪城对象（驻军当兵力，仅 attack 可用）
  // 己方关隘 = 以此为出发节点出兵；敌关/中立关 = 反向选出发节点攻打本关
  function currentPass() {
    if (!global.Prototype || !global.Prototype.state) return null;
    var sel = global.Prototype.state.selected;
    if (!sel || !sel.connects) return null;
    var ps = GS.passById(sel.id);
    if (!ps) return null;
    var pd = GD.passById(sel.id);
    return { id: ps.id, name: pd ? pd.name : ps.id, troops: ps.troops, owner: ps.owner, isPass: true,
      connects: pd ? pd.connects : '', buildings: [] };
  }

  // 当前可选中的出兵节点（城池优先，其次己方/敌方关隘）
  function currentSource() {
    return currentCity() || currentPass();
  }

  // 行军节奏提示：随 MILITARY.marchTilesPerDay 派生，调参时界面文案同步（不写死天数）
  function marchPaceHint() {
    return '远征经己方走廊行军，按地图道路格数计日（' + CFG.MILITARY.marchTilesPerDay + ' 格/日）。';
  }

  // 攻打敌关/中立关时可选的己方出发节点（反向出兵：目标锁定本关，从己方城池/己方关隘寻路过来）
  // 出兵按钮的可点性与面板内容同源此函数，避免「按钮亮着但面板是空的」
  // 寻路与 AI 共用军事层 sourcesTo，界面层不再自建节点遍历
  function attackSources(passId) {
    return MIL.sourcesTo(GS.getState(), passId, playerId());
  }

  function opButton(op, city) {
    // 关隘只开放出兵：己方关隘=驻军调动/出击；敌关/中立关=发起攻打（反向选出发节点）
    var isPlayer = false;
    var reason = null;                    // 仅「关隘无己方出发节点」时给出的具体原因
    if (city) {
      if (city.owner === playerId()) isPlayer = !city.isPass || op.type === 'attack';
      else if (city.isPass && op.type === 'attack') {
        isPlayer = attackSources(city.id).length > 0;
        if (!isPlayer) reason = city.name + ' 只连通 ' + (city.connects || '相邻城') + '：先取得其中一城（且与我方道路相通）才能攻打';
      }
    }
    if (op.type === 'diplomacy' || op.type === 'scout') isPlayer = true;   // 外交与侦察是势力级动作：无需选中城池也可展开
    var enabled = op.enable && isPlayer;
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'op-btn' + (enabled ? '' : ' is-disabled') + (activeOp === op.type ? ' is-active' : '');
    b.setAttribute('data-op', op.type);
    if (!enabled) {
      var why = reason || op.hint || (op.enable ? (city && city.isPass ? '关隘不可内政' : '需选中己方城池') : ('Wave ' + op.wave + ' ' + (WAVE_TEXT[op.wave] || '')));
      b.setAttribute('data-future', why);
      b.title = op.label + '（' + why + '）';
    } else {
      b.title = op.label;
    }
    b.appendChild(PA.makeCanvas(op.sprite, 2, null, PA.PALETTE['6'] || PA.PALETTE['d']));
    var cap = document.createElement('span');
    cap.className = 'op-cap';
    cap.textContent = op.label;
    b.appendChild(cap);
    return b;
  }

  function renderOpsPanel() {
    if (!hostEl) return;
    if (!GS.getState()) { hostEl.innerHTML = ''; return; }   // 主菜单阶段尚未开局
    hostEl.innerHTML = '';
    var city = currentSource();

    var bar = document.createElement('div');
    bar.className = 'ops-bar';
    OPS.forEach(function (op) { bar.appendChild(opButton(op, city)); });
    hostEl.appendChild(bar);

    var f = GS.playerFaction();
    var p = document.createElement('div');
    p.className = 'op-decree';
    p.innerHTML = '政令点 <b>' + f.decreePoints + '/' + CMD.DECREE_MAX + '</b>' +
      ' · 每 ' + CMD.RECOVER_EVERY_DAYS + ' 日 +1' +
      (f.decreePoints < CMD.DECREE_MAX ? ' · 距恢复 ' + CMD.daysToRecover(f) + ' 日' : ' · 已满');
    hostEl.appendChild(p);

    // 外交与侦察面板是势力级（无需选中城池即可展开）；其余面板仍要求选中己方城池（敌关反向出兵除外）
    if (activeOp && (activeOp === 'diplomacy' || activeOp === 'scout' ||
      (city && (city.owner === playerId() || (activeOp === 'attack' && city.isPass))))) {
      var detail = document.createElement('div');
      detail.className = 'op-detail';
      detail.innerHTML = buildDetail(activeOp, city, f);
      hostEl.appendChild(detail);
      mountFaces(detail);                     // 武将名牌的像素头像在此挂载（innerHTML 承载不了 canvas）
      if (activeOp === 'diplomacy') mountSprites(detail, 2);   // 外交面板的势力旗同源
      positionGenDetail();
      positionPick();
    }
  }

  // 把兵数模块移动到被点按钮所在那一行的末尾，使其作为块级元素自然排在该行正下方：
  // 横向左对齐、宽度撑满容器（点同一行第一个/第二个按钮位置一致），且不遮挡后续按钮。
  function positionPick() {
    if (!hostEl) return;
    var pick = hostEl.querySelector('.od-pick');
    if (!pick) return;
    var targets = pick.parentNode;
    var active = targets ? targets.querySelector('.od-btn.is-active') : null;
    if (!active) return;
    var rowTop = active.offsetTop;
    // 只取列表容器的直接子按钮（排除兵数浮层内部的快捷档/确认按钮）
    var btns = targets.children;
    var lastInRow = active;
    for (var i = 0; i < btns.length; i++) {
      var el = btns[i];
      // 同处一行的目标按钮 offsetTop 相同；取该行最后一个，把浮层插到它后面
      if (el !== pick && el.nodeName === 'BUTTON' && el.offsetTop === rowTop) lastInRow = el;
    }
    var anchor = lastInRow.nextSibling;
    if (anchor !== pick) targets.insertBefore(pick, anchor);
  }

  /**
   * 招揽面板的武将详情块与出兵面板兵数模块同一口径：插到被点名牌所在那一行的末尾，
   * 作为块级元素自然排在该行正下方、左对齐撑满容器，同行其余名牌原地不动。
   */
  function positionGenDetail() {
    if (!hostEl) return;
    var det = hostEl.querySelector('.gen-detail');
    if (!det) return;
    var targets = det.parentNode;
    var active = targets.querySelector('.gen-btn.is-active');
    if (!active) return;
    targets.removeChild(det);              // 详情块整行独占，留在流内会把同行后续名牌挤到下一行，量行前先脱流
    var rowTop = active.offsetTop;
    var kids = targets.children;
    var lastInRow = active;
    for (var i = 0; i < kids.length; i++) {
      if (kids[i].nodeName === 'BUTTON' && kids[i].offsetTop === rowTop) lastInRow = kids[i];
    }
    if (lastInRow.nextSibling) targets.insertBefore(det, lastInRow.nextSibling);
    else targets.appendChild(det);
  }

  /**
   * 出兵后果预判（Wave 5.2 §3.9）：一律调 Military.assaultOutlook，与抵达结算同一套数，
   * 视图层绝不自己再算一遍战力比。三档即围城规则的三档：当日速克 / 转入围城 / 悬殊难支；
   * 关隘不参与围城，所以 assaultOutlook 对关隘只给速克与难支两档。
   * 兵数一改就重算（见 refreshOutlook），免得填完兵看不出后果、出兵变成猜谜。
   */
  function outlookText(o) {
    if (!o) return null;
    var ratio = isFinite(o.ratio) ? o.ratio.toFixed(2) : '∞';
    var head = o.kind === 'swift' ? '可速克：抵达当日破' + (o.isPass ? '关' : '城')
      : o.kind === 'siege' ? '围城相持：强攻不克，转入围城（最长 ' + o.maxDays + ' 日）逐日耗守'
      : '难以得手：敌守势远强，硬攻只折兵';
    var tail = '战力比 ' + ratio + '（速克 ≥ ' + CFG.SIEGE.swiftRatio + '、退回 < ' + CFG.SIEGE.withdrawRatio + '）' +
      ' · 守备战力 ' + fmt(Math.round(o.def)) + ' · 守军 ' + fmt(o.guard) +
      (o.merged ? ' · 城下已有己方围军，本次并兵合围' : '');
    return { cls: o.kind, head: head, tail: tail };
  }

  /** 情报不足时的预判提示，与 Scout.intelOf 同源 */
  function intelWarn(toId) {
    var it = SC.intelOf(GS.getState(), playerId(), toId);
    if (!it || it.live || it.quality === 'exact') return '';
    return it.quality === 'stale'
      ? '（军情陈旧，仅参考，可先侦察）'
      : '（军情约略 ±' + Math.round(it.pct * 100) + '%，仅参考）';
  }

  /** 预判条 HTML：from/to 挂在节点上，供兵数变化时原地刷新（不整块重绘，保住输入框焦点） */
  function outlookBar(fromId, toId, troops) {
    var t = outlookText(MIL.assaultOutlook(GS.getState(), fromId, toId, troops, playerId()));
    if (!t) return '';
    return '<div class="od-out ' + t.cls + '" data-out-from="' + fromId + '" data-out-to="' + toId + '">' +
      '<b>' + t.head + '</b><i>' + t.tail + intelWarn(toId) + '</i></div>';
  }

  /** 输入框/快捷档改兵数 → 只重算预判条文本 */
  function refreshOutlook() {
    if (!hostEl) return;
    var bar = hostEl.querySelector('.od-out'), inp = hostEl.querySelector('#odTroops');
    if (!bar || !inp) return;
    var tid = bar.getAttribute('data-out-to');
    var t = outlookText(MIL.assaultOutlook(GS.getState(),
      bar.getAttribute('data-out-from'), tid,
      Math.floor(+inp.value || 0), playerId()));
    if (!t) return;
    bar.className = 'od-out ' + t.cls;
    bar.innerHTML = '<b>' + t.head + '</b><i>' + t.tail + intelWarn(tid) + '</i>';
  }

  // 兵数选择片段：输入框 + 快捷档 + 提示。作为列表容器的绝对定位子元素，
  // 位置由 positionPick() 对齐到被点按钮所在行下方，左对齐、宽度撑满容器。
  function troopPicker(maxTroops, half, confirmLabel, modeAttr, hintHtml, selectedName, outlookHtml) {
    return '<div class="od-pick">' +
      (selectedName ? '<div class="od-title">已选：<i>' + selectedName + '</i></div>' : '') +
      (outlookHtml || '') +
      '<div class="od-numrow">' +
        '<input id="odTroops" class="od-num" type="number" inputmode="numeric" min="1000" max="' + maxTroops + '" step="500" value="' + half + '">' +
        '<button class="od-btn od-confirm" data-act="attack" ' + modeAttr + '>' + confirmLabel + '</button>' +
      '</div>' +
      '<div class="od-btns">' + [0.25, 0.5, 1].map(function (pct) {
        var n = pct === 1 ? maxTroops : Math.round(maxTroops * pct);
        return '<button class="od-btn" data-fill="' + n + '">' +
          (pct === 1 ? '全部' : (pct * 100) + '%') + '（' + n + '）</button>';
      }).join('') + '</div>' +
      '<div class="od-hint">' + hintHtml + '</div>' +
    '</div>';
  }

  // ---------- 招揽面板（Wave 3 子批②，§3.7 人才系统）----------
  // 视图态：面板分「任命三职 / 登用武将 / 麾下名册」三页，只活在 UI 里，绝不进 GameState（存档不带）
  var talentTab = 'appoint';
  // 视图态：点开看详情的那一行（ap:职:将 / un:职 / rc:将 / rs:将 / up:将），翻页与换城即清
  var genSel = '';

  /** 武将名牌五维串：一律读 CFG.TALENT 的字段序与简名，面板与校验脚本同一格式 */
  function statLine(g) {
    var S = CFG.TALENT.statShorts;
    return CFG.TALENT.statKeys.map(function (k) { return S[k] + (g[k] || 0); }).join(' ');
  }
  /** 像素头像占位：由 mountFaces 换成 sprite 帧（12 位专属 key，其余 general 通用帧按势力换色，资产零新增） */
  function faceTag(g, inner) {
    var kind = g.kind === 'civil' ? ' is-civil' : (g.kind === 'lord' ? ' is-lord' : '');
    return '<i class="gen-face' + kind + '" data-face="' + (g.spriteKey || 'general') +
      '" data-fac="' + (g.factionId || 'other') + '">' + (inner || '') + '</i>';
  }
  /**
   * 在任角标：单字职务只从 CFG.TALENT.postBadges 取，与城池卡「在任」标签、详情串里的职务名同源。
   * tone='away' 表示此人在别城他职已任（本城点确认即迁任），用灰底与现任的金底分开。
   */
  function postMark(g, tone) {
    var ch = g && g.post ? CFG.TALENT.postBadges[g.post] : '';
    if (!ch) return '';
    return '<em class="gen-post' + (tone === 'away' ? ' is-away' : '') + '">' + ch + '</em>';
  }
  function mountFaces(root) {
    Array.prototype.forEach.call(root.querySelectorAll('.gen-face'), function (el) {
      el.appendChild(PA.makeCanvas(el.getAttribute('data-face'), 2, el.getAttribute('data-fac') || 'other'));
    });
  }
  // 势力名只从 CFG.FACTIONS 派生（PA.FACTIONS 仅管配色，不作第二份名单），图上无归属者显示为群雄
  var FAC_NAMES = CFG.FACTIONS.reduce(function (m, f) { m[f.id] = f.name; return m; }, {});
  function facName(id) { return FAC_NAMES[id] || '群雄'; }
  function statSum(g) { return TL.statSum(g); }

  /**
   * 武将行：只排头像与姓名，外加一枚在任角标。五维、特技、归属与后果一律写进 title（PC 悬浮即看）
   * 与点开后的详情块（手机无悬浮，先看清再按确认），同一份串两处复用，不写第二套文案。
   * tone='post' 本城现任（金底角标 + 名牌描金）、'away' 他城已任（灰底角标，确认即迁任）。
   */
  function genBtn(key, g, tip, off, tone) {
    return '<button class="od-btn gen-btn' + (genSel === key ? ' is-active' : '') + (off ? ' is-off' : '') +
      (tone === 'post' ? ' is-post' : '') +
      '" data-gen="' + key + '" title="' + tip + '">' + faceTag(g, postMark(g, tone)) + g.name + '</button>';
  }
  /**
   * 详情块的动作区：一组「确认键 → 标签（可禁用）」，与同一行的悬浮串复用同一份 tip。
   * 名册一页要给一人多个任用入口，故把动作列表抽出来，任命/登用页仍走单令的 genDetail。
   */
  function genActs(key, tip, acts) {
    if (genSel !== key) return '';
    return '<div class="gen-detail"><span class="gd-tip">' + tip + '</span><div class="gd-acts">' +
      acts.map(function (a) {
        return '<button class="od-btn gd-ok" data-confirm="' + a[0] + '"' + (a[2] ? ' disabled' : '') + '>' + a[1] + '</button>';
      }).join('') +
      '<button class="od-btn" data-gen="' + key + '">收起</button></div></div>';
  }
  /** 详情块：仅选中行展开，内含下指令的确认按钮与收起按钮（两步交互，指令仍走原 Command 路径） */
  function genDetail(key, tip, label, off) {
    return genActs(key, tip, [[key, label, off]]);
  }
  /** 键 → 指令参数（确认按钮据此发令，与旧版一行一令的入参完全一致） */
  function genPlan(key, cityId) {
    var p = key.split(':');
    if (p[0] === 'ap') return { act: 'appoint', params: { cityId: cityId, post: p[1], generalId: p[2] } };
    if (p[0] === 'un') return { act: 'appoint', params: { cityId: cityId, post: p[1], generalId: null } };
    if (p[0] === 'rc') return { act: 'talent', params: { cityId: cityId, generalId: p[1] } };
    // 名册页解任：目标城与职位取武将自身任职（可能与当前选中城不同），指令仍是原 appoint 传空
    if (p[0] === 'up') {
      var g = TL.generalById(p[1]);
      return g && g.post ? { act: 'appoint', params: { cityId: g.cityId, post: g.post, generalId: null } } : null;
    }
    return null;
  }

  /** 三家之主姓名：一律从 CFG.TALENT.lords 派生（ Talent.lordOf ），界面不另写名单 */
  function lordNames() {
    return CFG.FACTIONS.map(function (f) {
      var g = TL.lordOf(f.id);
      return g ? g.name : '';
    }).filter(Boolean).join(' / ');
  }

  /** 任命页：一城三职并列，候选按该职主维降序取前 CFG.TALENT.appointTop（现任置顶，可解任；在他职者点选即迁任） */
  function appointSection(city, f) {
    var st = GS.getState(), T = TL, html = '';
    CFG.TALENT.posts.forEach(function (post) {
      var label = CFG.TALENT.postLabels[post], stat = CFG.TALENT.postStats[post];
      var holder = T.postGeneral(st, city, post);
      // 主公不入候选（logic 层 appoint 同口径拒绝），其余本势力武将按主维择优
      var pool = T.factionGenerals(f.id, st).filter(function (g) { return g.id !== (holder || {}).id && !T.isLord(g); });
      pool.sort(function (a, b) { return (b[stat] || 0) - (a[stat] || 0) || statSum(b) - statSum(a) || (a.id < b.id ? -1 : 1); });
      var cands = pool.slice(0, CFG.TALENT.appointTop);
      var rows = '';
      if (holder) {
        var unKey = 'un:' + post;
        var unTip = label + '现任：' + holder.name + ' ' + statLine(holder) +
          (holder.skill ? ' · ' + holder.skill : '') + ' · 点确认解任（只失任，仍在本势力）';
        rows += genBtn(unKey, holder, unTip, false, 'post') + genDetail(unKey, unTip, '解任 ' + holder.name);
      }
      rows += cands.map(function (g) {
        var away = g.post && g.cityId ? ' · 迁任（现 ' + MIL.nodeName(g.cityId) + CFG.TALENT.postLabels[g.post] + '）' : '';
        var tip = label + '：' + g.name + ' ' + statLine(g) + (g.skill ? ' · ' + g.skill : '') +
          ' · 主维' + CFG.TALENT.statLabels[stat] + ' ' + (g[stat] || 0) + away;
        var key = 'ap:' + post + ':' + g.id;
        return genBtn(key, g, tip, false, 'away') + genDetail(key, tip, '任命 ' + g.name + ' 为 ' + label);
      }).join('');
      html += '<div class="od-group">' + label + '<i>（主维 ' + CFG.TALENT.statLabels[stat] + ' · 现任 ' +
        (holder ? holder.name : '未任命') + '）</i></div><div class="od-btns od-targets">' + rows + '</div>';
    });
    return html;
  }

  /**
   * 登用页：按归属分层四组各取名额（贤才 / 群雄 / 诸侯 / 别部在任，组序与组名都读 CFG.TALENT）。
   * 分成四组而不是共用一个总名额，是因为在野恒 8 位会把「别部在任」的挖角入口挤光（台账 id 39）；
   * 诸侯照列，能否登用与置灰原因一律取 canRecruit——其根据地仍在他邦则写明「破其城则举城降附」，
   * 城已归本邦则放行并按普通登用给率与金费（标签随之改「已归本邦」），本层不自写第二套判定。
   * 率与金费一律取 Talent 的算式结果，本层不写任何系数。
   */
  function recruitSection(city, f) {
    var st = GS.getState(), T = TL, day = st.clock.day, Q = CFG.TALENT.recruitGroups, LAB = CFG.TALENT.tierLabels;
    // 别邦之主不可登用（logic 层 canRecruit 同口径拒绝），列出只会白占一个名额，故直接出池
    var pool = (st.generals || []).filter(function (g) { return g.factionId !== f.id && !T.isLord(g); });
    function rank(g) { return g.home === city.id ? 0 : (g.factionId ? 2 : 1); }
    var html = '', listed = 0;
    CFG.TALENT.tiers.forEach(function (tier) {
      var list = pool.filter(function (g) { return T.tierOf(g) === tier; });
      // 各层排序主键读配置（#60 再平衡）：serving 按忠诚升序列易挖者，其余按五维总和降序列强者
      var key = CFG.TALENT.tierSortBy[tier] || 'statSum';
      list.sort(function (a, b) {
        var d = rank(a) - rank(b);
        if (d) return d;
        d = key === 'loyalty' ? (a.loyalty || 0) - (b.loyalty || 0) : statSum(b) - statSum(a);
        return d || (a.id < b.id ? -1 : 1);
      });
      var shown = list.slice(0, Q[tier]);
      if (!shown.length) return;
      listed += shown.length;
      html += '<div class="od-group">' + LAB[tier] + '<i>（列 ' + shown.length + ' / 共 ' + list.length + '）</i></div>';
      shown.forEach(function (g) {
        var odds = T.recruitChance(st, f, g, city), chk = T.canRecruit(st, f, g, city);
        var seat = tier === 'noble' ? MIL.nodeName(T.nobleSeat(g)) : '';
        var from = g.factionId ? facName(g.factionId) + '·' + (g.post ? MIL.nodeName(g.cityId) + CFG.TALENT.postLabels[g.post] : '在任')
          : (seat ? (T.seatHeldBy(g, f.id, st) ? '诸侯·' + seat + ' 已归本邦' : '诸侯·据 ' + seat)
            : (g.home ? '在野·' + MIL.nodeName(g.home) : '在野'));
        var tail = chk.ok ? '率 ' + Math.round(odds.p * 100) + '% · ' + fmt(T.goldCost(g)) + ' 金'
          : (g.cooldownUntil > day ? '冷却至第 ' + g.cooldownUntil + ' 日' : chk.msg);
        var tip = g.name + ' ' + statLine(g) + (g.skill ? ' · ' + g.skill : '') + ' · ' + from + ' · ' + tail;
        var key = 'rc:' + g.id;
        html += genBtn(key, g, tip, !chk.ok, 'away') +
          genDetail(key, tip, chk.ok ? '登用 ' + g.name + '（' + fmt(T.goldCost(g)) + ' 金）' : tail, !chk.ok);
      });
    });
    if (!listed) html = '<div class="od-hint">四方无待登用之士（本势力之外已无武将）。</div>';
    var R = CFG.TALENT.recruit;
    return html + '<div class="od-hint">点武将看五维与登用率，再按确认才下令。成功率 = 基础 ' + Math.round(R.base * 100) + '% + 魅力差×' + R.charmDiff +
      ' + 相性 ' + Math.round(R.compat * 100) + '% + 特技 − 忠诚/100×' + R.loyaltyK + ' + 军师智力/100×' + R.advisorBonus +
      '（钳制 ' + Math.round(R.pMin * 100) + '~' + Math.round(R.pMax * 100) + '%）；金费按五维总和分档、无论成败即付，' +
      '婉拒后 ' + R.cooldownDays + ' 日不得再试。与之为敌（关系 < ' + R.hostileBelow + '）不可挖其在任将。</div>' +
      '<div class="od-hint">' + CFG.TALENT.tiers.map(function (k) {
        return LAB[k] + ' ' + Q[k] + ' 人：' + CFG.TALENT.tierNotes[k];
      }).join('；') + '。</div>';
  }

  /**
   * 麾下页：本邦全名册（含未任命者与主公）。任命页每职只列主维前 TALENT.appointTop 人，落选的将在此必然可见，
   * 且就地给「任命为本城 X / 解任现职」入口——登用之后"人不见了"多半是缺了这一页。
   * 名单一律取 Talent.factionGenerals，主公标记同读 Talent.isLord，界面不写第二套判定。
   */
  function rosterSection(city, f) {
    var st = GS.getState(), T = TL;
    var all = T.factionGenerals(f.id, st);
    var groups = [['本城在任', function (g) { return !!g.post && g.cityId === city.id; }, 'post'],
      ['他城在任', function (g) { return !!g.post && g.cityId !== city.id; }, 'away'],
      ['未任命', function (g) { return !g.post; }, '']];
    var html = '';
    groups.forEach(function (grp) {
      var list = all.filter(grp[1]).sort(function (a, b) { return statSum(b) - statSum(a) || (a.id < b.id ? -1 : 1); });
      if (!list.length) return;
      var rows = list.map(function (g) {
        var lord = T.isLord(g);
        var tail = lord ? ' · 一邦之主（不入三职）'
          : (g.post ? ' · 现任 ' + MIL.nodeName(g.cityId) + CFG.TALENT.postLabels[g.post] : ' · 未任命（五维无加成）');
        var tip = g.name + ' ' + statLine(g) + (g.skill ? ' · ' + g.skill : '') + tail;
        var key = 'rs:' + g.id;
        var acts = [];
        if (!lord) CFG.TALENT.posts.forEach(function (post) {
          if (g.post === post && g.cityId === city.id) return;   // 已是本城该职（logic 层同口径拒绝），不给重复入口
          acts.push(['ap:' + post + ':' + g.id, '任' + CFG.TALENT.postLabels[post], false]);
        });
        if (g.post) acts.push(['up:' + g.id, '解任现职', false]);
        return genBtn(key, g, tip, false, grp[2]) + genActs(key, tip, acts);
      }).join('');
      html += '<div class="od-group">' + grp[0] + '<i>（' + list.length + ' 人）</i></div>' +
        '<div class="od-btns od-targets">' + rows + '</div>';
    });
    if (!all.length) html = '<div class="od-hint">麾下无人——先去「登用武将」页招贤。</div>';
    return html + '<div class="od-hint">点武将看五维，再按确认才下令：任命即入 ' + MIL.nodeName(city.id) + ' 三职' +
      '（一职一将，他城任职者点任命即连同原城槽位一起迁来）；解任只失任、人仍在麾下。' +
      '主公不入三职序列，故任命页与登用页都不见其名牌。</div>';
  }

  function buildDetail(op, city, f) {
    if (op === 'tax') {
      var cur = city.taxRate == null ? 10 : city.taxRate;
      var rates = [5, 10, 15, 20, 25, 30];
      return '<div class="od-title">税率（当前 ' + cur + '% · 民心 ' + Math.round(city.morale) + '）</div>' +
        '<div class="od-btns">' + rates.map(function (r) {
          return '<button class="od-btn" data-act="tax" data-rate="' + r + '"' + (r === cur ? ' disabled' : '') + '>' + r + '%</button>';
        }).join('') + '</div><div class="od-hint">税率越高金币产出越多，但民心下降；民心过低会反向削减产出。</div>';
    }
    if (op === 'develop') {
      return '<div class="od-title">开发（商 ' + (city.commerce || 0) + ' · 农 ' + (city.agriculture || 0) + '）</div>' +
        '<div class="od-btns"><button class="od-btn" data-act="develop">投入 ' + ECO.PARAMS.develop.cost + ' 金 · 商农各 +' + ECO.PARAMS.develop.gain + '</button></div>' +
        '<div class="od-hint">开发度直接提升该城的粮钱产出。</div>';
    }
    if (op === 'build') {
      return '<div class="od-title">建造 / 升级（槽位 ' + city.buildings.length + '/' + ECO.PARAMS.build.maxSlots + ' · 金 ' + f.gold + '）</div>' +
        '<div class="od-btns">' + ECO.catalog.map(function (b) {
          var lvl = ECO.buildingLevel(city, b.type);
          var cost = Math.round(ECO.PARAMS.build.cost * Math.pow(ECO.PARAMS.build.costPerLevel, lvl));
          var label = b.type + (lvl ? ' Lv' + (lvl + 1) + ' · ' + cost : ' · ' + cost);
          var dis = (!lvl && city.buildings.length >= ECO.PARAMS.build.maxSlots) || lvl >= ECO.PARAMS.build.maxLevel;
          return '<button class="od-btn" data-act="build" data-type="' + b.type + '"' + (dis ? ' disabled' : '') + ' title="' + b.effect + '">' + label + '</button>';
        }).join('') + '</div><div class="od-hint">' + ECO.catalog.map(function (b) { return b.type + '：' + b.effect; }).join(' · ') + '</div>';
    }
    if (op === 'recruit') {
      return '<div class="od-title">征兵（现有 ' + city.troops + ' 兵 · 粮 ' + city.food + ' · 金 ' + f.gold + '）</div>' +
        '<div class="od-btns">' + [2000, 5000, 8000, 12000].map(function (n) {
          return '<button class="od-btn" data-act="recruit" data-amount="' + n + '">+' + n + ' 兵</button>';
        }).join('') + '</div><div class="od-hint">耗金 0.55/兵、粮 0.35/兵；建兵舍 / 任命高魅力太守可提升单次上限。</div>';
    }
    if (op === 'defend') {
      var D = MIL.PARAMS.defend;
      var day = GS.getState().clock.day;
      var cur = city.defend || { until: 0, bonus: 0, sentries: 0, level: 0 };
      var on = day <= cur.until;                       // 姿态是否仍在有效期内
      var held = on ? cur.sentries : 0;                // 已布防兵力（过期即已消耗，不再计入池子）
      var pool = city.troops + held;                   // 含已布防兵力的可动员总数（重申口径稳定）
      var tierBtns = D.tiers.map(function (t, i) {
        var lv = i + 1;
        var want = Math.floor(pool * t.troopsPct);
        var need = want - held;                        // >0 补投，<0 降档退回
        var short = need > 0 && city.troops - need < D.minKeep;
        var poor = f.gold < t.gold;
        var dis = short || poor;
        var detail = (need >= 0 ? '投 ' + fmt(need) : '退 ' + fmt(-need)) + ' 兵 · ' + fmt(t.gold) + ' 金 · 战力 +' + Math.round(t.bonus * 100) + '%';
        var tip = t.label + '：' + detail + '（持续 ' + D.durationDays + ' 日）' + (short ? ' · 兵力不足' : '') + (poor ? ' · 金币不足' : '');
        return '<button class="od-btn' + (on && cur.level === lv ? ' is-active' : '') + '" data-act="defend" data-level="' + lv + '"' +
          (dis ? ' disabled' : '') + ' title="' + tip + '">' + t.label + '<i> ' + detail + '</i></button>';
      }).join('');
      var now = on
        ? '当前：<b>' + (D.tiers[cur.level - 1] || D.tiers[0]).label + '</b>设防 · 守军 ' + fmt(pool) +
          ' 兵（城内 ' + fmt(city.troops) + ' + 布防 ' + fmt(cur.sentries) + '）· 战力 +' + Math.round(cur.bonus * 100) +
          '% · 至第 ' + cur.until + ' 日（还 ' + (cur.until - day) + ' 日）'
        : '当前：未设防（守军战力为基础 ' + Math.round(MIL.PARAMS.defPct * 100) + '%）。';
      var mods = global.Events ? global.Events.activeMods(city, day) : [];
      var modText = mods.length ? '<div class="od-hint od-mods">旬事件影响：' + mods.map(function (m) {
        return (m.kind === 'gold' ? '金币' : '粮草') + ' ' + (m.factor >= 1 ? '+' : '') + Math.round((m.factor - 1) * 100) + '%（至第 ' + m.until + ' 日）';
      }).join(' · ') + '</div>' : '';
      return '<div class="od-title">防守（城内 ' + fmt(city.troops) + ' 兵 · 金 ' + fmt(f.gold) + ' · 政令点 ' + CMD.costOf('defend') + '）</div>' +
        '<div class="od-btns">' + tierBtns + '</div>' +
        '<div class="od-hint">' + now + '</div>' + modText +
        '<div class="od-hint">设防即扣兵扣金，持续 ' + D.durationDays + ' 日：期间敌军来攻，守军按「城内 + 布防」兵力 ×（基础 ' +
        Math.round(MIL.PARAMS.defPct * 100) + '% + 档位加成）结算（城墙加成照常叠加）；击退时布防兵同样折损，到期兵力不退还。' +
        '重复下令按新档刷新到期日，投兵差额多退少补。</div>';
    }
    if (op === 'attack') {
      // 敌关/中立关：反向出兵——目标锁定本关，列出所有可达的己方出发节点（城池/己方关隘）
      if (city.isPass && city.owner !== playerId()) {
        var sources = attackSources(city.id);
        if (!sources.length) return '<div class="od-title">攻打 ' + city.name + '</div><div class="od-hint">打不到：本关只连通 ' + (city.connects || '相邻城') + '，需先取得其中一城且与我方道路相通（未占关隘不能当驿站）。</div>';
        var selSrc = null;
        sources.forEach(function (s) { if (s.id === attackSrc) selSrc = s; });
        var sHtml = sources.map(function (s) {
          return '<button class="od-btn' + (attackSrc === s.id ? ' is-active' : '') + '" data-src="' + s.id + '">' +
            s.name + '<i> ' + (s.isPass ? '驻军 ' : '城内 ') + s.troops + ' · ' + s.days + '日</i></button>';
        }).join('');
        var pickHtml = '';
        if (selSrc) {
          var hint = '从 ' + selSrc.name + ' 行军 ' + selSrc.days + ' 日攻关（天险守势强：驻军战力 ' +
            Math.round(MIL.PARAMS.defPct * 100) + '% + ' + fmt(MIL.PARAMS.wallBonus) + '）；占领后走廊打通，可通行调兵。单次至少 ' + fmt(MIL.PARAMS.minTroops) + ' 兵。';
          pickHtml = troopPicker(MIL.marchCapOf(GS.getState(), selSrc.id), Math.round(Math.min(selSrc.troops, MIL.marchCapOf(GS.getState(), selSrc.id)) / 2), '出兵', 'data-srcmode="1"', hint, selSrc.name,
            outlookBar(selSrc.id, city.id, Math.round(selSrc.troops / 2)));
        }
        var outP = '<div class="od-title">攻打 ' + city.name + '（守军 ' + city.troops + ' · 连通 ' + city.connects + ' · 政令点 ' + CMD.costOf('attack') + '）</div>' +
          '<div class="od-btns od-targets">' + sHtml + pickHtml + '</div>';
        if (!selSrc) {
          outP += '<div class="od-hint">先点选一个己方出发节点（城池/己方关隘），再选兵力攻关。' + marchPaceHint() + '</div>';
        }
        return outP;
      }

      // 全图目标：可达的按「己方 → 关隘 → 各敌国」分组、组内按行军天数升序；
      // 被未占关隘阻断的**也列出但置灰**，并写明需先打通哪条走廊（否则玩家只看到地图有路却找不到目标）
      var targets = [];
      var blocked = [];
      GD.CITY_DEFS.concat(GD.PASS_DEFS).forEach(function (n) {
        if (n.id === city.id) return;
        var isPass = !!n.connects;
        var path = MIL.routeTo(GS.getState(), city.id, n.id, playerId());
        if (!path) {
          var need = MIL.routeBlockers(GS.getState(), city.id, n.id, playerId());
          blocked.push({
            name: n.name,
            off: need && need.length
              ? '需先占领 ' + need.map(function (id) { return MIL.nodeName(id); }).join(' + ')
              : (isPass
                ? '只连通 ' + (n.connects || '相邻城') + '：需先取其城且与我方道路相通'
                : '沿途还有他方城池：需先取得通往该城道路上的城池')
          });
          return;
        }
        var dyn = GS.cityById(n.id);
        var ps = isPass ? GS.passById(n.id) : null;
        var days = MIL.routeDays(path);                     // 天数由寻路结果给出，不再按跳数估
        var mine = isPass ? (ps && ps.owner === playerId()) : (dyn && dyn.owner === playerId());
        var fac = mine ? 'own' : (isPass ? 'pass' : (dyn && dyn.owner ? dyn.owner : 'other'));
        // 情报口径与信息卡同源：精确读实数，粗略/陈旧读区间，己方节点实时
        var intel = SC.intelOf(GS.getState(), playerId(), n.id);
        var troopTxt = mine ? (isPass ? '关隘 · 调兵进驻' : '调兵进驻')
          : (intel && intel.quality === 'exact' ? '兵' + fmt(intel.troops)
            : (intel ? '兵约 ' + fmt(intel.low) + '~' + fmt(intel.high) + (intel.quality === 'stale' ? ' · 陈旧' : '') : '兵?'));
        // Wave 5.2 围城标记：己方城被围 → 提示这是驰援解围的入口；敌城相持中 → 说明已有军在围（陈旧情报不泄露）
        var siegeHint = '';
        if (!isPass && dyn && dyn.siege && (mine || !intel || intel.quality !== 'stale')) siegeHint = mine ? ' · 被围·可驰援' : ' · 相持中';
        targets.push({
          id: n.id,
          name: n.name,
          btn: n.name + '<i> ' + (isPass ? (mine ? '关隘 · 调兵进驻' : '关隘 · 占领 ' + troopTxt)
            : troopTxt) + ' · ' + days + '日' + siegeHint + '</i>',
          days: days,
          mine: mine, isPass: isPass, fac: fac
        });
      });
      targets.sort(function (a, b) { return a.days - b.days; });   // 组内近的在前
      if (!targets.length && !blocked.length) return '<div class="od-title">出兵</div><div class="od-hint">无可行军路线（全部要道被未占领的关隘阻断）。</div>';

      // 分组渲染：标签染势力主色，空组跳过（分组表由势力表派生，见 attackGroups）
      var GROUPS = attackGroups();
      var sel = null;
      targets.forEach(function (t) { if (t.id === attackTarget) sel = t; });
      var tHtml = '';
      GROUPS.forEach(function (g) {
        var items = targets.filter(function (t) { return t.fac === g.fac; });
        if (!items.length) return;
        tHtml += '<div class="od-group"' + (g.color ? ' style="color:' + g.color + '"' : '') + '>' + g.label + '</div>';
        items.forEach(function (t) {
          tHtml += '<button class="od-btn' + (attackTarget === t.id ? ' is-active' : '') + '" data-target="' + t.id + '">' + t.btn + '</button>';
        });
      });
      // 置灰区：看得见、点不动，原因写在标签里（关隘名由寻路推演给出，不硬编码）
      if (blocked.length) {
        tHtml += '<div class="od-group od-group-off">不可达 · 需先打通走廊</div>';
        blocked.forEach(function (b) {
          tHtml += '<button class="od-btn is-off" disabled title="' + b.off + '">' + b.name + '<i> ' + b.off + '</i></button>';
        });
      }
      var pickHtml = '';
      if (sel) {
        var isGarrison = sel.mine;
        var isPassTgt = sel.isPass;
        // Wave 3 子批②：委任指挥后单路带兵受统御约束，上限与 military.march 校验同一个数（面板不另算）
        var cap = MIL.marchCapOf(GS.getState(), city.id);
        var lead = TL.generalById((GS.cityById(city.id) || {}).commanderId, GS.getState());
        var half = Math.min(Math.round(city.troops / 2), cap);
        var hint = isPassTgt
          ? (isGarrison
            ? '行军 ' + sel.days + ' 日进驻关隘，抵达后并入守军驻防。单次至少 ' + fmt(MIL.PARAMS.minTroops) + ' 兵。'
            : '行军 ' + sel.days + ' 日攻关隘（天险守势强：驻军战力 ' + Math.round(MIL.PARAMS.defPct * 100) + '% + ' + fmt(MIL.PARAMS.wallBonus) +
              '，关隘不参与围城，胜负当日见分晓）。单次至少 ' + fmt(MIL.PARAMS.minTroops) + ' 兵。')
          : isGarrison
            ? '行军 ' + sel.days + ' 日进驻目标城，抵达后并入守军。单次至少 ' + fmt(MIL.PARAMS.minTroops) + ' 兵。'
            : '行军 ' + sel.days + ' 日抵达；战力占优当日破城，差一档则转入围城相持，守军有城墙则守势 +' + fmt(MIL.PARAMS.wallBonus) +
              '。出征即扣兵，败退残部约半数归城。单次至少 ' + fmt(MIL.PARAMS.minTroops) + ' 兵。';
        var label = isPassTgt ? '占关' : (isGarrison ? '调兵' : '出兵');
        pickHtml = troopPicker(Math.min(city.troops, cap), half, label, 'data-custom="1"',
          hint + (lead ? '<br><b>指挥 ' + lead.name + '</b>（统御 ' + lead.command + '）：本路带兵上限 ' + fmt(Math.min(city.troops, cap)) +
            '，战力 ×' + (MIL.atkMultOf(lead.id, GS.getState())).toFixed(2) + '。'
            : '<br><b>未设指挥</b>：本路不限兵力，但出征战力与守御均无武将加成（招揽 → 任命指挥）。'), sel.name,
          isGarrison ? '' : outlookBar(city.id, sel.id, half));
      }
      var out = '<div class="od-title">出兵（' + (city.isPass ? '驻军 ' : '城内 ') + city.troops + ' 兵 · 政令点 ' + CMD.costOf('attack') + '）</div>' +
        '<div class="od-btns od-targets">' + tHtml + pickHtml + '</div>';
      if (!sel) {
        out += '<div class="od-hint">点选目标城（敌城攻打 / 己方城调兵 / 关隘占领），再选兵力出征。' + marchPaceHint() + '</div>';
      }
      return out;
    }
    if (op === 'talent') {
      var st = GS.getState(), roster = TL.factionGenerals(playerId(), st);
      var inpost = roster.filter(function (g) { return g.post; }).length;
      var free = (st.generals || []).filter(function (g) { return !g.factionId; }).length;
      var tabs = [['appoint', '任命三职'], ['recruit', '登用武将'], ['roster', '麾下 ' + roster.length]].map(function (t) {
        return '<button class="od-btn' + (talentTab === t[0] ? ' is-active' : '') + '" data-tab="' + t[0] + '">' + t[1] + '</button>';
      }).join('');
      var page = talentTab === 'recruit' ? recruitSection(city, f)
        : talentTab === 'roster' ? rosterSection(city, f) : appointSection(city, f);
      return '<div class="od-title">招揽 · ' + MIL.nodeName(city.id) + '（金 ' + fmt(f.gold) + ' · 政令点 任命 ' +
        CMD.costOf('appoint') + ' / 登用 ' + CMD.costOf('talent') + '）</div>' +
        '<div class="od-btns">' + tabs + '</div>' +
        '<div class="od-targets">' + page +
        '<div class="od-hint">麾下 ' + roster.length + ' 将（在任 ' + inpost + '）· 天下在野 ' + free +
        ' 人（' + CFG.TALENT.tiers.filter(function (k) { return k !== 'serving'; }).map(function (k) {
          return CFG.TALENT.tierLabels[k] + (st.generals || []).filter(function (g) { return TL.tierOf(g) === k; }).length;
        }).join('/') + '）。任命页每职只列主维前 ' + CFG.TALENT.appointTop + ' 人，落选者（含刚登用回来的）在「麾下 ' + roster.length + '」页全列并就地任用。' +
        '一城三职、一职一将：武将行只显示头像与姓名，头像右上角角标即职务——金底是本城现任（' +
        CFG.TALENT.posts.map(function (k) { return CFG.TALENT.postBadges[k]; }).join(' ') +
        '）、灰底是他城已任；PC 悬浮或手机点开即看五维与后果，' +
        '再按确认才下令（灰底者确认即迁任、金底者确认即解任；解任只失任，武将仍在本势力）。' +
        '三家之主（' + lordNames() + '）各守其国，不列登用、不出任三职。</div></div>';
    }
    if (op === 'diplomacy') return dipSection(f);
    if (op === 'scout') return scoutSection(f);
    return '';
  }

  /**
   * 外交面板（Wave 3 子批③ · §3.7）：逐家列关系值与态势标签，动作按钮一律经 CMD.issue('diplomacy')。
   * 状态、阈值、价目全读 CFG.DIPLOMACY 与 Diplomacy 的判定函数——面板不自行算第二套数（呈现与逻辑同源）。
   */
  /** 侦察面板（两步交互）：点敌城时只列该城并默认选中，点己方城时列全部非己方目标 */
  function scoutSection(f) {
    var s = GS.getState(), D = SC.PARAMS;
    var sel = currentSource();
    var focus = sel && sel.owner !== playerId() ? SC.intelOf(s, f.id, sel.id) : null;
    var list = focus ? [focus] : SC.targetsOf(s, f.id);
    if (focus) scoutTarget = focus.id;
    var ai = SC.advisorIntel(s, f.id), chance = SC.exactChance(s, f.id);
    var freshN = 0, body = '';
    list.forEach(function (t) {
      var stale = t.quality === 'stale';
      if (!stale) freshN++;
      var tag = stale ? ('军情陈旧' + (t.age != null ? ' · ' + t.age + ' 日前' : ''))
        : (t.quality === 'exact' ? '精确 · ' + t.age + ' 日前' : '约略 · ' + t.age + ' 日前');
      var troops = t.quality === 'exact' ? '兵' + fmt(t.troops) : '兵约 ' + fmt(t.low) + '~' + fmt(t.high);
      body += '<button class="od-btn' + (scoutTarget === t.id ? ' is-active' : '') + '" data-scout="' + t.id + '">' +
        t.name + '<i> ' + (t.isPass ? '关隘 · ' : '') + troops + ' · ' + tag + '</i></button>';
    });
    var pick = '';
    if (scoutTarget) {
      var it = SC.intelOf(s, f.id, scoutTarget);
      var off = '';
      if (!it || it.live) off = '目标不可侦察';
      else if (f.gold < D.goldCost) off = '金币不足（需 ' + fmt(D.goldCost) + '）';
      else if (f.decreePoints < CMD.costOf('scout')) off = '政令点不足（需 ' + CMD.costOf('scout') + '）';
      var willExact = ai && ai.intelligence >= D.exactInt;
      pick = '<div class="od-pick">' +
        '<div class="od-title">已选：<i>' + (it ? it.name : scoutTarget) + '</i></div>' +
        '<div class="od-hint">当前' + (it.quality === 'stale' ? '军情陈旧' : (it.quality === 'exact' ? '军情精确' : '军情约略')) +
        '；遣探马后' + (willExact ? '必得精确回报' : '得精确回报概率约 ' + Math.round(chance * 100) + '%') +
        '，并揭示在途来攻。</div>' +
        '<button class="od-btn' + (off ? ' is-off' : '') + '" data-scout-confirm="' + scoutTarget + '"' + (off ? ' disabled' : '') + '>' +
        '侦察 · ' + fmt(D.goldCost) + ' 金 + ' + CMD.costOf('scout') + ' 政令' + (off ? '（' + off + '）' : '') + '</button></div>';
    }
    return '<div class="od-title">侦察 · 军情（金 ' + fmt(f.gold) + ' · 政令点 ' + CMD.costOf('scout') + '/次）</div>' +
      '<div class="od-btns od-targets">' + body + pick + '</div>' +
      '<div class="od-hint">军师 ' + (ai ? ai.name + '（智力 ' + ai.intelligence + '）' : '未任命（智力 0）') +
      '，精确率 ' + (ai && ai.intelligence >= D.exactInt ? '必精确' : Math.round(chance * 100) + '%') +
      '；新鲜 ' + D.freshDays + ' 日，粗略 ±' + Math.round(D.roughPct * 100) + '%、陈旧 ±' + Math.round(D.stalePct * 100) +
      '%，精确回报另揭示在途来攻。新鲜 ' + freshN + ' / ' + list.length + ' 处。' +
      (focus ? '当前仅列所点敌城。' : '') + '</div>';
  }

  function dipSection(f) {
    var s = GS.getState(), D = DP.PARAMS, pid = f.id, rows = '';
    (s.factions || []).forEach(function (o) {
      if (o.id === pid) return;
      var r = DP.rel(pid, o.id, s), key = DP.statusOf(pid, o.id, s), left = DP.truceLeft(pid, o.id, s);
      var wars = (s.factions || []).filter(function (x) {
        return x.id !== pid && x.id !== o.id && DP.isAtWar(pid, x.id, s);
      });
      var foe = wars.length === 1 ? wars[0].id : null;
      var tips = {
        war: key === 'ally' ? '撕毁盟约公开宣战，关系一步跌到 ' + D.betraySet + '（背盟比宣战更难修复）'
          : '公开宣战，关系定为 ' + D.warSet + '（低于 ' + D.warBelow + ' 即交兵，其属将不再放人）',
        truce: '出金议和：关系回 ' + D.truceSet + '，' + D.truceDays + ' 日内互不攻击',
        gift: '赠金帛修好，关系 +' + D.gain.gift + '（累到 ' + D.allyMin + ' 方可结盟）',
        alliance: '结盟线 ' + D.allyMin + '：达成后关系 ' + D.allySet + '，两家 AI 互不攻击',
        request: '请盟友对 ' + (foe ? facName(foe) : '某邦') + ' 出兵，盟约 +' + D.gain.request + '，' + D.focusDays + ' 日内有效'
      };
      var acts = [];
      function act(a, label, gold) {
        var off = '';
        if (a === 'alliance' && r < D.allyMin) off = '关系 ' + r + '，未达结盟线 ' + D.allyMin;
        if (a === 'request' && !foe) off = wars.length ? '请先在出兵面板与某邦交兵' : '当前无交兵对象，无兵可请';
        if (!off && gold && f.gold < gold) off = '金币不足（需 ' + fmt(gold) + '）';
        acts.push('<button class="od-btn' + (off ? ' dip-off' : '') + '" data-dip="' + a + '" data-dip-target="' + o.id + '"' +
          (foe ? ' data-dip-foe="' + foe + '"' : '') + (off ? ' disabled' : '') + ' title="' + tips[a] + '">' +
          label + (off ? '（' + off + '）' : '') + '</button>');
      }
      DP.availableActions(pid, o.id, s).forEach(function (a) {
        if (a === 'war') act('war', (key === 'ally' ? '背盟宣战 ' : '宣战 ') + CMD.costOf('diplomacy') + ' 政令', 0);
        else if (a === 'truce') act('truce', '停战 ' + fmt(D.cost.truceGold) + ' 金', D.cost.truceGold);
        else if (a === 'gift') act('gift', '赠礼 ' + fmt(D.cost.giftGold) + ' 金 +' + D.gain.gift, D.cost.giftGold);
        else if (a === 'alliance') act('alliance', '结盟 ' + CMD.costOf('diplomacy') + ' 政令', 0);
        else if (a === 'request') act('request', '请兵攻 ' + (foe ? facName(foe) : '敌') + ' ' + fmt(D.cost.requestGold) + ' 金', D.cost.requestGold);
      });
      rows += '<div class="dip-row"><i class="dip-flag" data-sprite="flag" data-faction="' + o.id + '"></i>' +
        '<div class="dip-info"><b>' + facName(o.id) + '</b>' +
        '<span class="dip-tag is-' + key + '">' + DP.STATUS_LABEL[key] + '</span>' +
        '<i class="dip-rel">关系 ' + r + (left ? ' · 停战余 ' + left + ' 日' : '') + '</i>' +
        '<div class="dip-sub">城 ' + (s.cities || []).filter(function (c) { return c.owner === o.id; }).length +
        ' · 兵 ' + fmt((s.cities || []).reduce(function (n, c) { return c.owner === o.id ? n + (c.troops || 0) : n; }, 0)) +
        '（夺其城 ' + D.captureDrop + '、挖其将 ' + D.poachDrop + '）</div></div>' +
        '<div class="od-btns dip-acts">' + acts.join('') + '</div></div>';
    });
    return '<div class="od-title">外交 · 邦交态势（金 ' + fmt(f.gold) + ' · 政令点 ' + CMD.costOf('diplomacy') + '/次）</div>' +
      '<div class="od-targets">' + rows +
      '<div class="od-hint">关系 −100~100：≤ ' + D.warBelow + ' 即交兵（其在任将不再供挖角）、≥ ' + D.allyMin +
      ' 可正式结盟（盟成定为 ' + D.allySet + '，赠礼堆到 ' + D.allySet + ' 以上同样算同盟），盟成后两家 AI 互不攻击并可请兵；' +
      '停战 ' + D.truceDays + ' 日、赠礼 +' + D.gain.gift + ' 点是关系唯一的上行通道。攻打盟友或撕毁停战即背盟，关系直落 ' + D.betraySet + '。</div></div>';
  }

  function onOpsClick(e) {
    var btn = e.target.closest('button');
    if (!btn || !hostEl.contains(btn)) return;
    if (global.Prototype && Prototype.isOver && Prototype.isOver()) {
      toast('本局已终结，点「再来一局」或回主菜单');
      return;
    }
    var future = btn.getAttribute('data-future');
    if (future) { toast(btn.querySelector('.op-cap').textContent + '：' + future); return; }

    var op = btn.getAttribute('data-op');
    if (op) {
      activeOp = (activeOp === op) ? null : op;
      if (op !== 'attack') { attackTarget = null; attackSrc = null; }  // 换操作面板时清目标；进攻面板保留便于反复出兵
      if (op !== 'scout') scoutTarget = null;
      genSel = '';                                                     // 换面板时收起武将详情
      renderOpsPanel();
      return;
    }
    // 进攻面板：点选目标城（两步交互的第一步，不出兵只选中）
    var target = btn.getAttribute('data-target');
    if (target) {
      attackTarget = (attackTarget === target) ? null : target;
      renderOpsPanel();
      return;
    }
    // 侦察面板：点敌城时侦察目标已锁定当前节点，点目标钮不切换；全表时点目标只选中，确认钮才发令
    var sc = btn.getAttribute('data-scout');
    if (sc) {
      var scSel = currentSource();
      if (scSel && scSel.owner !== playerId() && scSel.id === sc) return;
      scoutTarget = (scoutTarget === sc) ? null : sc; renderOpsPanel(); return;
    }
    var scConf = btn.getAttribute('data-scout-confirm');
    if (scConf) {
      var sr = CMD.issue('scout', { targetId: scConf });
      toast(sr.msg || (sr.ok ? '侦察回报已至' : '侦察未生效'));
      if (sr.ok) {
        scoutTarget = null;
        global.Prototype.renderTopbar();
        renderOpsPanel();
      }
      return;
    }
    // 招揽面板翻页（任命 / 登用）：视图态，不触发任何指令
    var tab = btn.getAttribute('data-tab');
    if (tab) { talentTab = tab; genSel = ''; renderOpsPanel(); return; }
    // 招揽面板：点武将行只展开详情（五维与后果），不发指令
    var gen = btn.getAttribute('data-gen');
    if (gen) { genSel = (genSel === gen) ? '' : gen; renderOpsPanel(); return; }
    // 招揽面板：详情块里的确认按钮才真正下指令（参数与原一行一令完全一致）
    var conf = btn.getAttribute('data-confirm');
    if (conf) {
      var gcity = currentSource();
      var plan = gcity ? genPlan(conf, gcity.id) : null;
      if (!plan) return;
      var gr = CMD.issue(plan.act, plan.params);
      toast(gr.msg || (gr.ok ? '指令已下达' : '指令未生效'));
      if (gr.ok) { genSel = ''; global.Prototype.renderTopbar(); renderOpsPanel(); }
      return;
    }
    // 外交面板动作（Wave 3 子批③）：势力级指令，与是否选中城池无关
    var dip = btn.getAttribute('data-dip');
    if (dip) {
      var dr = CMD.issue('diplomacy', {
        action: dip,
        target: btn.getAttribute('data-dip-target'),
        foe: btn.getAttribute('data-dip-foe') || null
      });
      toast(dr.msg || (dr.ok ? '外交指令已下达' : '外交指令未生效'));
      if (dr.ok) { global.Prototype.renderTopbar(); renderOpsPanel(); }
      return;
    }
    // 敌关反向出兵：点选己方出发节点（不出兵只选中）
    var src = btn.getAttribute('data-src');
    if (src) {
      attackSrc = (attackSrc === src) ? null : src;
      renderOpsPanel();
      return;
    }
    // 快捷档：只填充输入框，不直接出兵（顺带刷新预判条）
    var fill = btn.getAttribute('data-fill');
    if (fill) {
      var inp = hostEl.querySelector('#odTroops');
      if (inp) { inp.value = fill; refreshOutlook(); }
      return;
    }
    var act = btn.getAttribute('data-act');
    if (!act) return;
    var city = currentSource();
    if (!city) return;
    var params = { cityId: city.id };
    if (btn.hasAttribute('data-rate')) params.rate = +btn.getAttribute('data-rate');
    if (btn.hasAttribute('data-type')) params.type = btn.getAttribute('data-type');
    if (btn.hasAttribute('data-amount')) params.amount = +btn.getAttribute('data-amount');
    if (btn.hasAttribute('data-level')) params.level = +btn.getAttribute('data-level');   // 防守三档
    if (act === 'attack') {
      var cur = currentSource();
      var rev = cur && cur.isPass && cur.owner !== playerId();
      if (rev) {
        if (!attackSrc) { toast('先点选一个己方出发节点'); return; }
        params.cityId = attackSrc;
        params.toId = cur.id;
      } else {
        if (!attackTarget) { toast('先点选一个目标'); return; }
        params.toId = attackTarget;
      }
      var numInp = hostEl.querySelector('#odTroops');
      var n = Math.floor(+numInp.value || 0);
      if (isNaN(n) || n <= 0) { toast('请输入出兵数量'); return; }
      params.troops = n;
    }
    var r = CMD.issue(act, params);
    toast(r.msg || (r.ok ? '指令已下达' : '指令未生效'));
    if (r.ok) {
      if (act === 'attack') { attackTarget = null; attackSrc = null; }  // 出兵成功清目标，避免误连发
      global.Prototype.renderTopbar();
      renderOpsPanel();
    }
  }

  function toast(text) {
    var t = document.getElementById('toast');
    if (!t) return;
    t.textContent = text;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove('show'); }, 2000);
  }

  function init() {
    hostEl = document.getElementById('cityOps');
    if (!hostEl || uiInited) return;
    uiInited = true;
    hostEl.addEventListener('click', onOpsClick);
    // Wave 5.2：手改兵数即时刷新出兵后果预判（原地更新，不重绘面板抢输入框焦点）
    hostEl.addEventListener('input', function (e) {
      if (e.target && e.target.id === 'odTroops') refreshOutlook();
    });
    GS.on('city:changed', renderOpsPanel);
    GS.on('faction:changed', renderOpsPanel);
    // 点选城池后刷新操作面板（含政令点）；换城清进攻目标与反向出发节点
    if (global.Prototype) {
      global.Prototype.setSelectHook(function () { activeOp = null; attackTarget = null; attackSrc = null; scoutTarget = null; genSel = ''; renderOpsPanel(); });
    }
    // Wave 4：主菜单 / 结算界面（结算按钮在 #resultMask，与菜单共用同一委托）
    GS.on('game:over', showResult);
    menuHost = document.getElementById('mainMenu');
    if (menuHost) menuHost.addEventListener('click', onMenuClick);
    resultHost = document.getElementById('resultMask');
    if (resultHost) resultHost.addEventListener('click', onMenuClick);
    // 帮助层图例与操作图标：产物里只是占位，开局挂一次真实像素帧（与地图同源）
    var helpEl = document.getElementById('helpMask');
    if (helpEl) mountSprites(helpEl, 1);
    // Wave 5：旬事件浮层（新事件与每日推进都刷新，逾期托管后自动收起）+ 里程碑达成播报
    evtHost = document.getElementById('evtPanel');
    if (evtHost) evtHost.addEventListener('click', onEventClick);
    GS.on('event:pending', renderEventPanel);
    GS.on('clock:tick', renderEventPanel);
    GS.on('milestone:done', onMilestone);
    // 右上「←」：对局中回本游戏主菜单（捕获阶段抢占，晚加载的站点 common.js 不再跳首页）
    window.addEventListener('click', onBackClick, true);
    renderOpsPanel();
  }

  // ===================== Wave 4 · 主菜单（像素标题画面）与结算界面 =====================

  var menuHost = null;
  var resultHost = null;
  var evtHost = null;           // Wave 5 旬事件浮层容器（非阻断，pending 为空即收起）
  var menuUi = null;            // 菜单内容层：远景 canvas 只建一次，改选势力不重画画面
  var uiInited = false;
  var pickedFaction = null;     // 标题画面直接三选一，不设二级页
  var pickedDifficulty = 'normal';   // Wave 6 刀2：主菜单难度档，随开局写进 state.difficulty
  var AI_DIFFS = [
    { id: 'easy',   label: '简单', note: '更迟缓保守' },
    { id: 'normal', label: '普通', note: '基准难度' },
    { id: 'hard',   label: '困难', note: '更快更激进' }
  ];
  var SITE_HOME = '../';        // 站点游戏中心：与 assets/js/common.js 的 goBack 口径一致

  // 标题画面网格：24 × 8 格（16px/格），地平线 y=56；全部用既有 sprite 拼绘，不新增素材
  var ART_W = 384, ART_H = 132, HORIZON = 56;

  /** 像素圆：实心 + 边缘二值抖动（无抗锯齿，守住 16 色硬边） */
  function pxDisc(ctx, cx, cy, r, core, edge) {
    for (var y = -r - 1; y <= r + 1; y++) {
      for (var x = -r - 1; x <= r + 1; x++) {
        var d = x * x + y * y;
        if (d <= r * r) ctx.fillStyle = core;
        else if (d <= (r + 1) * (r + 1) && ((x + y) & 1) === 0) ctx.fillStyle = edge;
        else continue;
        ctx.fillRect(cx + x, cy + y, 1, 1);
      }
    }
  }

  /** 势力旗：PixelAnim 的 flag 首帧按势力主色绘制（S 表无 flag 键，走不了 makeCanvas） */
  function flagCanvas(factionId, scale) {
    var c = document.createElement('canvas');
    c.width = 16 * scale;
    c.height = 16 * scale;
    var ctx = c.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    new PAnim.Animator('flag', factionId).draw(ctx, -3 * scale, 0, scale);
    return c;
  }

  /** 占位元素换像素帧：flag 走动画首帧（S 表无此键），其余走 PixelArt 帧表；势力色与地图同源 */
  function mountSprites(root, scale) {
    Array.prototype.forEach.call(root.querySelectorAll('[data-sprite]'), function (holder) {
      var fac = holder.getAttribute('data-faction');
      var c = holder.getAttribute('data-sprite') === 'flag'
        ? flagCanvas(fac, scale)
        : PA.makeCanvas(holder.getAttribute('data-sprite'), scale, fac || null, PA.PALETTE['6']);
      c.className = 'px-canvas sprite-thumb';
      holder.innerHTML = '';
      holder.appendChild(c);
    });
  }

  /** 标题画面远景：山峦 + 城寨 + 三面旗 + 武将部队，零图片文件 */
  function drawTitleArt(c) {
    c.width = ART_W;
    c.height = ART_H;
    var ctx = c.getContext('2d');
    var P = PA.PALETTE;
    ctx.imageSmoothingEnabled = false;
    // 天空：墨 + 深岩两层硬边（不用渐变），月与星点用二值抖动圆
    ctx.fillStyle = P['0']; ctx.fillRect(0, 0, ART_W, 20);
    ctx.fillStyle = P['1']; ctx.fillRect(0, 20, ART_W, HORIZON - 20);
    pxDisc(ctx, 322, 20, 8, P['6'], P['5']);
    ctx.fillStyle = P['5']; ctx.fillRect(319, 18, 2, 2); ctx.fillRect(325, 23, 2, 2);
    [[18, 10], [46, 26], [84, 8], [126, 30], [214, 24], [258, 12], [292, 34]].forEach(function (s) {
      ctx.fillStyle = P['6']; ctx.fillRect(s[0], s[1], 1, 1);
    });
    // 两道山脊：远山整排、近山错半格，避免等距锯齿像栅栏
    for (var i = 0; i < ART_W / 16; i++) {
      PA.draw(ctx, i % 3 === 1 ? 'mountain_snow' : 'mountain', i * 16, HORIZON - 32, 1);
    }
    for (var j = 0; j < ART_W / 16; j++) {
      if (j % 2) continue;
      PA.draw(ctx, j % 4 === 3 ? 'mountain_snow' : 'mountain', j * 16 + 8, HORIZON - 16, 1);
    }
    // 地面：草原铺底 + 农田块 + 石道 + 河道
    for (var r = HORIZON; r < ART_H; r += 16) {
      for (var x = 0; x < ART_W; x += 16) {
        var key = 'plain';
        if (r === HORIZON + 16 && (x === 176 || x === 208)) key = 'plain_farm';
        if (r === HORIZON + 32 && (x === 176 || x === 208)) key = 'plain_farm';
        if (x === 192 && r >= HORIZON + 16) key = 'road_stone';
        if (r === ART_H - 16 && x >= 272 && x < 352) key = 'river';
        PA.draw(ctx, key, x, r, 1);
      }
    }
    // 林带：竹林在左、森林点缀中右，压住大片空草地
    [[16, HORIZON], [32, HORIZON + 16], [112, HORIZON], [240, HORIZON], [336, HORIZON + 16]].forEach(function (t, n) {
      PA.draw(ctx, n % 2 ? 'forest' : 'forest_bamboo', t[0], t[1], 1);
    });
    // 城寨分列左右两翼（中央留给标题与按钮，避免主角建筑被整块遮住）：
    // 左翼关隘+小城+市集，右翼主城放大两倍+城墙+粮仓，石道居中通向主城
    PA.draw(ctx, 'pass', 16, HORIZON - 16, 1);
    PA.draw(ctx, 'city_small', 72, HORIZON - 16, 1);
    PA.draw(ctx, 'wall', 56, HORIZON, 1);
    PA.draw(ctx, 'market', 96, HORIZON, 1);
    PA.draw(ctx, 'city_large', 288, HORIZON - 16, 2);
    PA.draw(ctx, 'wall', 272, HORIZON, 1);
    PA.draw(ctx, 'wall', 328, HORIZON, 1);
    PA.draw(ctx, 'granary', 256, HORIZON, 1);
    // 三家旗帜立于城头（与地图同一帧数据）
    [['shu', 16, HORIZON - 32], ['wei', 72, HORIZON - 32], ['wu', 296, HORIZON - 32]].forEach(function (f) {
      new PAnim.Animator('flag', f[0]).draw(ctx, f[1], f[2], 1);
    });
    // 前景部队：三名主将居中列阵，步骑在两侧成队
    [['zhangliao', 48, 96], ['guanyu', 176, 96], ['zhouyu', 296, 96]].forEach(function (u) {
      PA.draw(ctx, u[0], u[1], u[2], 1);
    });
    [[24, 108], [72, 112], [120, 104], [232, 112], [256, 104], [344, 100]].forEach(function (p, n) {
      PA.draw(ctx, n % 3 === 2 ? 'cavalry' : 'infantry', p[0], p[1], 1);
    });
  }

  /** 菜单外壳：远景 + 抖动压暗层只建一次，内容层每次重渲染 */
  function menuShell() {
    if (!menuHost) return null;
    if (menuUi) return menuUi;
    menuHost.innerHTML = '';
    var art = document.createElement('canvas');
    art.className = 'ms-art';
    art.setAttribute('aria-hidden', 'true');
    drawTitleArt(art);
    var shade = document.createElement('div');
    shade.className = 'ms-shade';
    shade.setAttribute('aria-hidden', 'true');
    menuUi = document.createElement('div');
    menuUi.className = 'ms-ui';
    menuHost.appendChild(art);
    menuHost.appendChild(shade);
    menuHost.appendChild(menuUi);
    return menuUi;
  }

  function fmt(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }

  function factionCard(f) {
    var cities = 0, troops = 0;
    CFG.CITY_DEFS.forEach(function (c) {
      if (c.owner !== f.id) return;
      cities++; troops += c.troops;
    });
    var meta = PA.FACTIONS[f.id];
    var color = (meta && PA.PALETTE[meta.main]) || PA.PALETTE[f.color] || PA.PALETTE['b'];
    return '<button class="ms-faction' + (pickedFaction === f.id ? ' is-active' : '') + '" data-faction="' + f.id + '"' +
      ' style="--fx:' + color + '">' +
      '<span class="ms-flag" data-faction="' + f.id + '"></span>' +
      '<b>' + ((meta && meta.name) || f.name) + '</b>' +
      '<i>' + cities + ' 城 · 兵 ' + fmt(troops) + '</i>' +
      (f.isPlayer ? '<em>默认</em>' : '') +
    '</button>';
  }

  function renderMenu() {
    var ui = menuShell();
    if (!ui) return;
    if (!pickedFaction) {
      var def = CFG.FACTIONS.filter(function (f) { return f.isPlayer; })[0];
      pickedFaction = def ? def.id : CFG.FACTIONS[0].id;
    }
    var meta = global.GameSave ? GameSave.readMeta() : null;
    // 存档不兼容（版本/结构）时不拿旧日数冒充进度：按钮置灰并把原因写在副标上
    var resumable = !!meta && meta.compatible !== false;
    var saveSub = !meta ? '暂无存档'
      : !resumable ? '存档版本不兼容 · 需重开'
      : '第 ' + meta.day + ' 日 · ' + meta.playerFactionName + (meta.status !== 'playing' ? ' · 已终局' : '');
    ui.innerHTML =
      '<div class="ms-brand">' +
        '<b class="ms-title">三分天下</b>' +
        '<i class="ms-sub">像素三国 · 实时自由发展</i>' +
      '</div>' +
      '<div class="ms-rule"></div>' +
      '<div class="ms-factions">' + CFG.FACTIONS.map(factionCard).join('') + '</div>' +
      '<div class="ms-diffs" role="radiogroup" aria-label="AI 难度">' +
        '<span class="ms-diffs-cap">AI 难度</span>' +
        '<div class="ms-diff-row">' + AI_DIFFS.map(function (d) {
          return '<button class="ms-diff' + (pickedDifficulty === d.id ? ' is-active' : '') +
            '" data-diff="' + d.id + '"><b>' + d.label + '</b><i>' + d.note + '</i></button>';
        }).join('') + '</div>' +
      '</div>' +
      '<div class="ms-actions">' +
        '<button class="ms-btn ms-go" data-menu="start">开局</button>' +
        '<button class="ms-btn ms-meta" data-menu="continue"' + (resumable ? '' : ' disabled') + '>继续作战<i>' +
          saveSub + '</i></button>' +
      '</div>' +
      '<div class="ms-tools">' +
        '<button class="ms-btn" data-menu="help">操作说明</button>' +
        (meta ? '<button class="ms-btn ms-danger ms-meta" data-menu="deletesave">删除存档<i>' +
          (resumable ? '第 ' + meta.day + ' 日' : '不兼容档') + '</i></button>' : '') +
        '<button class="ms-btn" data-menu="home">游戏中心</button>' +
      '</div>' +
      '<p class="ms-foot">择一势力开局，其余两家交给 AI 自主征兵出兵；1 游戏日约 ' +
        Math.round(CFG.CLOCK.dayMs / 1000) + ' 秒，可随时暂停调速；未占关隘阻断行军走廊。</p>';
    // 旗帜与地图同源：真实动画首帧 + 势力换色（不是另画的色块）
    Array.prototype.forEach.call(ui.querySelectorAll('.ms-flag'), function (holder) {
      holder.innerHTML = '';
      holder.appendChild(flagCanvas(holder.getAttribute('data-faction'), 3));
    });
    menuHost.classList.add('open');
  }

  function onMenuClick(e) {
    var btn = e.target.closest('button');
    if (!btn || btn.disabled) return;
    var act = btn.getAttribute('data-menu');
    if (act === 'help') {
      var h = document.getElementById('helpMask');
      if (h) h.classList.add('open');
      return;
    }
    if (act === 'deletesave') {
      var r = GameSave.clear();
      toast(r.msg || '存档已删除');
      openMenu();
      return;
    }
    var fac = btn.getAttribute('data-faction');
    if (fac) { pickedFaction = fac; renderMenu(); return; }
    var diff = btn.getAttribute('data-diff');
    if (diff) { pickedDifficulty = diff; renderMenu(); return; }
    if (act === 'start') { if (pickedFaction) startGame(pickedFaction); return; }
    if (act === 'continue') { resumeGame(); return; }
    if (act === 'menu') { openMenu(); return; }
    if (act === 'again') { newGameRound(); return; }
    if (act === 'home') { window.location.href = SITE_HOME; return; }
  }

  function closeMenu() {
    if (menuHost) menuHost.classList.remove('open');
    var res = document.getElementById('resultMask');
    if (res) res.classList.remove('open');
    var help = document.getElementById('helpMask');
    if (help) help.classList.remove('open');
  }

  /**
   * 对局中点右上「←」：冻结时间并按对局口径落盘，再收起对局界面回标题画面，
   * 因此菜单里的「继续作战」能原样接回。站点首页只在标题画面作出口（见 home），
   * 捕获阶段 + stopImmediatePropagation 抢占，避免站点 common.js 把点击带向首页。
   */
  function onBackClick(e) {
    var btn = e.target && e.target.closest ? e.target.closest('#back-button') : null;
    if (!btn || !document.body.classList.contains('game-active')) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    backToMenu();
  }

  function backToMenu() {
    var st = global.Prototype ? global.Prototype.getGS() : null;
    if (!st) return;
    st.clock.paused = true;
    var sv = global.Prototype.saveNow('返回主菜单');
    activeOp = null; attackTarget = null; attackSrc = null; scoutTarget = null;
    closeMenu();
    openMenu();
    // 提示按落盘结果说：写入失败时不能说「已保存」，否则菜单里的旧日数看起来像进度回退
    toast(sv && sv.ok ? '已返回主菜单 · 进度已保存（第 ' + sv.day + ' 日）'
                      : '已返回主菜单 · 本次进度未落盘：' + ((sv && sv.msg) || '存档写入失败'));
  }

  /** 进入对局的公共收尾：显示对局控件、暂停等待玩家布置 */
  function enterGame(msg) {
    document.body.classList.add('game-active');
    closeMenu();
    global.Prototype.renderTopbar();
    renderOpsPanel();
    renderEventPanel();                        // 读档回来可能仍有待办旬事件
    if (msg) toast(msg);
  }

  /** 开新局：装配 → 挂 UI → 关菜单 → 时间即以 1× 流动（实时制的"开局"就该看得见推进） */
  function startGame(playerFactionId) {
    global.Prototype.boot(playerFactionId, pickedDifficulty);
    init();                                  // 首次装配事件订阅；重开一局因 uiInited 直接跳过
    var f = GS.factionById(playerFactionId);
    enterGame('已开局：玩家势力 ' + (f ? f.name : playerFactionId) + ' · 时间按 ' +
      GS.getState().clock.speed + '× 流动（' + Math.round(CFG.CLOCK.dayMs / 1000) + ' 秒/日）');
  }

  /** 读档继续：先验档（版本/结构不符只提示，不动当前局面），再装配运行层并接管存档状态 */
  function resumeGame() {
    var r = GameSave.load();
    if (!r.ok) { toast(r.msg || '存档不可用'); return; }
    global.Prototype.ensureWired();           // 只装 DOM/时钟，不重建初始状态，避免覆盖刚读回的存档
    global.Prototype.applyLoadedState();
    GS.getState().clock.paused = true;        // 读档后默认暂停（DEVELOPMENT-PLAN §3.5）
    var st = GS.getState();
    if (st.status !== 'playing') {
      enterGame('已读取终局存档 · 第 ' + st.clock.day + ' 日');
      showResult({ status: st.status, text: '该存档已终局（第 ' + st.clock.day + ' 日）· 可再来一局或回主菜单' });
      return;
    }
    enterGame('已读取存档 · 第 ' + st.clock.day + ' 日（时间已暂停）');
  }

  /** 结算界面「再来一局」/「回主菜单」：收起结算层，回到标题画面 */
  function openMenu() {
    if (resultHost) resultHost.classList.remove('open');
    if (evtHost) { evtHost.classList.remove('open'); evtHost.innerHTML = ''; }   // 标题画面不留对局浮层
    // 标题画面即「不在对局中」：HUD、城池卡、速度控件一并让位（与 closeMenu 对称）
    document.body.classList.remove('game-active');
    renderMenu();
  }

  function newGameRound() {
    var cur = GS.playerFaction();
    pickedFaction = cur ? cur.id : CFG.FACTIONS[0].id;
    openMenu('new');
  }

  function showResult(payload) {
    var res = document.getElementById('resultMask');
    if (!res) return;
    if (evtHost) { evtHost.classList.remove('open'); evtHost.innerHTML = ''; }   // 终局即冻结，待办不再弹窗
    var s = GS.getState();
    var player = GS.playerFaction();
    var counts = {};
    s.cities.forEach(function (c) { counts[c.owner] = (counts[c.owner] || 0) + 1; });
    var win = payload && payload.status === 'victory';
    var rows = s.factions.map(function (f) {
      return '<div class="rs-row' + (player && f.id === player.id ? ' is-me' : '') + '">' +
        '<span class="rs-flag" data-sprite="flag" data-faction="' + f.id + '"></span>' +
        '<b>' + f.name + '</b><i>' + (counts[f.id] || 0) + ' 城</i>' +
        '<em>' + ((counts[f.id] || 0) ? Math.round((counts[f.id] || 0) / CFG.VICTORY.totalCities * 100) + '%' : '覆灭') + '</em>' +
      '</div>';
    }).join('');
    res.innerHTML = '<div class="rs-box px-frame">' +
      '<div class="rs-head ' + (win ? 'is-win' : 'is-lose') + '">' + (win ? '天下归一' : '势力覆灭') + '</div>' +
      '<div class="rs-text">' + ((payload && payload.text) || '') + '</div>' +
      '<div class="rs-stats">' + rows + '</div>' +
      '<div class="rs-meta">第 ' + s.clock.day + ' 日结算 · 玩家势力 ' + (player ? player.name : '—') + '</div>' +
      '<div class="rs-btns">' +
        '<button class="px-btn rs-again" data-menu="again">再来一局</button>' +
        '<button class="px-btn rs-menu" data-menu="menu">回主菜单</button>' +
      '</div>' +
    '</div>';
    mountSprites(res, 2);   // 势力旗走动画首帧，与主菜单/地图同源
    res.classList.add('open');
  }

  // ---------- Wave 5 · 旬事件浮层与里程碑反馈 ----------
  // 非阻断式浮层：实时制下不冻结时间，不处置则 autoAfterDays 日后按默认选项托管了结。
  // 视图只调 Events.resolve（系统层改状态并 emit），自身不写 GameState。
  function optionBrief(o) {
    var bits = [];
    if (o.goldCost) bits.push('−' + fmt(o.goldCost) + ' 金');
    if (o.morale) bits.push('民心 ' + (o.morale > 0 ? '+' : '') + o.morale);
    (o.mods || []).forEach(function (m) {
      bits.push((m.kind === 'gold' ? '金币' : '粮草') + ' ' + (m.factor >= 1 ? '+' : '') +
        Math.round((m.factor - 1) * 100) + '% · ' + m.days + ' 日');
    });
    return bits.join(' · ');
  }

  function renderEventPanel() {
    var el = document.getElementById('evtPanel');
    if (!el) return;
    var list = global.Events ? global.Events.pending() : [];
    var s = GS.getState();
    if (!list.length || !s || s.status !== 'playing') { el.classList.remove('open'); el.innerHTML = ''; return; }
    var ev = list[0];
    var left = (global.Events.PARAMS.autoAfterDays || 3) - (s.clock.day - ev.day);
    // Wave 3 子批②：该城若任命军师，兜底处置不再写死默认选项——弹窗标出贤策与采纳率（数值全来自 Events.advice）
    var adv = global.Events.advice ? global.Events.advice(ev) : null;
    el.innerHTML =
      '<div class="evt-head"><span class="evt-name">' + ev.name + '</span>' +
        '<span class="evt-meta">第 ' + ev.day + ' 日 · ' + ev.cityName + '</span>' +
        (list.length > 1 ? '<span class="evt-queue">待办 ' + list.length + ' 件</span>' : '') + '</div>' +
      '<div class="evt-text">' + ev.text + '</div>' +
      '<div class="evt-btns">' + ev.options.map(function (o, i) {
        var brief = optionBrief(o);
        return '<button class="px-btn evt-opt" data-ev="' + ev.id + '" data-opt="' + i + '">' +
          '<b>' + o.text + '</b>' + (brief ? '<em>' + brief + '</em>' : '') +
          (adv && adv.idx === i ? '<i class="evt-adv">军师' + adv.advisor + '建议' + (adv.idx === adv.defaultIdx ? '（同默认）' : '') + '</i>'
            : (o.default ? '<i class="evt-def">默认</i>' : '')) + '</button>';
      }).join('') + '</div>' +
      '<div class="evt-foot"><span>' + (adv
        ? '不处置将于 ' + Math.max(0, left) + ' 日后由军师 ' + adv.advisor + '（智 ' + adv.intelligence +
          (adv.skill ? ' · ' + adv.skill : '') + '）代为主持 · 贤策采纳率 ' + adv.chance + '%'
        : '不处置将于 ' + Math.max(0, left) + ' 日后按默认了结') + '</span>' +
        '<button class="evt-skip" data-ev-skip="1">全部忽略</button></div>';
    el.classList.add('open');
  }

  function onEventClick(e) {
    var btn = e.target.closest('button');
    if (!btn) return;
    if (!global.Events) return;
    if (btn.hasAttribute('data-ev-skip')) {
      var r = global.Events.skipAll(GS.getState());
      toast(r.msg);
      if (r.count) { global.Prototype.renderTopbar(); renderOpsPanel(); }
      renderEventPanel();
      return;
    }
    var id = btn.getAttribute('data-ev');
    if (!id) return;
    var res = global.Events.resolve(GS.getState(), { id: id, option: +btn.getAttribute('data-opt') });
    toast(res.msg || (res.ok ? '已处置' : '事件已失效'));
    if (res.ok) {
      global.Prototype.renderTopbar();
      renderOpsPanel();
    }
    renderEventPanel();
  }

  function onMilestone(p) {
    toast('霸业里程碑 · ' + p.text + (p.reward ? '（' + p.reward + '）' : ''));
    if (global.Prototype) global.Prototype.renderTopbar();
    renderOpsPanel();
  }

  global.ViewUI = {
    init: init,
    renderOpsPanel: renderOpsPanel,
    // 只读派生表：出兵目标分组（回归脚本据此断言分组来自势力表，不写死敌国）
    attackGroups: attackGroups,
    renderEventPanel: renderEventPanel,
    renderMenu: renderMenu,
    startGame: startGame,
    resumeGame: resumeGame,
    backToMenu: backToMenu
  };
})(typeof window !== 'undefined' ? window : global);
