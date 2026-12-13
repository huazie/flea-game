/**
 * 三国策略游戏 · 可操作视图层 UI（Wave 1）
 * 依赖：game-state.js / command.js / economy.js / pixel-art.js / Prototype(兼容层)
 * 职责：把城池信息卡改造成可操作面板——渲染 9 个操作图标（8 沿用 sprite + 开发用 farm），
 *       内政 4 项（税收/开发/建造/征兵）接 Command.issue，其余禁用提示；HUD 显示政令点。
 * 原则：不直接改 GameState，只通过 Command.issue 下指令；订阅 city:changed/faction:changed 重绘。
 */
(function (global) {
  'use strict';

  var GS = global.GameState;
  var CMD = global.Command;
  var ECO = global.Economy;
  var PA = global.PixelArt;
  var GD = global.GameData;
  var MIL = global.Military;
  if (!GS || !CMD || !ECO || !PA || !GD || !MIL) throw new Error('game-state/command/economy/pixel-art/game-data/military must load first');

  // 操作定义：sprite 图标 + 内政可用 + 后续波次说明
  // Wave 2：进攻启用（从己方城出兵）；防守/侦察留后续，用 hint 给准确文案
  var OPS = [
    { type: 'tax',        sprite: 'tax',        label: '税收', enable: true },
    { type: 'develop',   sprite: 'farm',        label: '开发', enable: true },
    { type: 'build',      sprite: 'build',      label: '建造', enable: true },
    { type: 'recruit',   sprite: 'recruit',   label: '征兵', enable: true },
    { type: 'attack',   sprite: 'attack',    label: '出兵', enable: true },
    { type: 'defend',   sprite: 'defend',    label: '防守', hint: '防守指令后续开放' },
    { type: 'scout',    sprite: 'scout',    label: '侦察', hint: '侦察指令后续开放' },
    { type: 'diplomacy',sprite: 'diplomacy', label: '外交', wave: 3 },
    { type: 'talent',   sprite: 'talent',    label: '招揽', wave: 3 }
  ];
  var WAVE_TEXT = { 3: '人才与外交' };

  var hostEl = null;
  var activeOp = null;      // 当前展开参数面板的操作 type
  var attackTarget = null;  // 进攻面板当前选中的目标城 id
  var attackSrc = null;     // 敌关反向出兵：当前选中的己方出发节点 id
  var toastTimer = null;

  // 玩家势力 id 跟随 GS.isPlayer 标记（为 Wave 4 开局选势力铺路，不写死 wei）
  function playerId() {
    var f = GS.playerFaction();
    return f ? f.id : 'wei';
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
    return { id: ps.id, name: pd ? pd.name : ps.id, troops: ps.troops, owner: ps.owner, isPass: true, buildings: [] };
  }

  // 当前可选中的出兵节点（城池优先，其次己方/敌方关隘）
  function currentSource() {
    return currentCity() || currentPass();
  }

  function opButton(op, city) {
    // 关隘只开放出兵：己方关隘=驻军调动/出击；敌关/中立关=发起攻打（反向选出发节点）
    var isPlayer = false;
    if (city) {
      if (city.owner === playerId()) isPlayer = !city.isPass || op.type === 'attack';
      else isPlayer = city.isPass && op.type === 'attack';
    }
    var enabled = op.enable && isPlayer;
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'op-btn' + (enabled ? '' : ' is-disabled') + (activeOp === op.type ? ' is-active' : '');
    b.setAttribute('data-op', op.type);
    if (!enabled) {
      var why = op.hint || (op.enable ? (city && city.isPass ? '关隘不可内政' : '需选中己方城池') : ('Wave ' + op.wave + ' ' + (WAVE_TEXT[op.wave] || '')));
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

    if (activeOp && city && (city.owner === playerId() || (activeOp === 'attack' && city.isPass))) {
      var detail = document.createElement('div');
      detail.className = 'op-detail';
      detail.innerHTML = buildDetail(activeOp, city, f);
      hostEl.appendChild(detail);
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

  // 兵数选择片段：输入框 + 快捷档 + 提示。作为列表容器的绝对定位子元素，
  // 位置由 positionPick() 对齐到被点按钮所在行下方，左对齐、宽度撑满容器。
  function troopPicker(maxTroops, half, confirmLabel, modeAttr, hintHtml, selectedName) {
    return '<div class="od-pick">' +
      (selectedName ? '<div class="od-title">已选：<i>' + selectedName + '</i></div>' : '') +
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
    if (op === 'attack') {
      // 敌关/中立关：反向出兵——目标锁定本关，列出所有可达的己方出发节点（城池/己方关隘）
      if (city.isPass && city.owner !== playerId()) {
        var sources = [];
        GD.CITY_DEFS.concat(GD.PASS_DEFS).forEach(function (n) {
          if (n.id === city.id) return;
          var dynSrc = n.connects ? GS.passById(n.id) : GS.cityById(n.id);
          if (!dynSrc || dynSrc.owner !== playerId()) return;    // 只能从己方节点出征
          var path = MIL.routeTo(GS.getState(), n.id, city.id, playerId());
          if (!path) return;
          sources.push({
            id: n.id, name: n.name, troops: dynSrc.troops,
            days: (path.length - 1) * 3, isPass: !!n.connects
          });
        });
        sources.sort(function (a, b) { return a.days - b.days; });
        if (!sources.length) return '<div class="od-title">攻打 ' + city.name + '</div><div class="od-hint">暂无可达的己方出发节点：需先占领关隘周边城池或打通走廊。</div>';
        var selSrc = null;
        sources.forEach(function (s) { if (s.id === attackSrc) selSrc = s; });
        var sHtml = sources.map(function (s) {
          return '<button class="od-btn' + (attackSrc === s.id ? ' is-active' : '') + '" data-src="' + s.id + '">' +
            s.name + '<i> ' + (s.isPass ? '驻军 ' : '城内 ') + s.troops + ' · ' + s.days + '日</i></button>';
        }).join('');
        var pickHtml = '';
        if (selSrc) {
          var hint = '从 ' + selSrc.name + ' 行军 ' + selSrc.days + ' 日攻关（天险守势强：驻军战力 50% + 8000）；占领后走廊打通，可通行调兵。单次至少 1,000 兵。';
          pickHtml = troopPicker(selSrc.troops, Math.round(selSrc.troops / 2), '出兵', 'data-srcmode="1"', hint, selSrc.name);
        }
        var outP = '<div class="od-title">攻打 ' + city.name + '（守军 ' + city.troops + ' · 政令点 ' + CMD.costOf('attack') + '）</div>' +
          '<div class="od-btns od-targets">' + sHtml + pickHtml + '</div>';
        if (!selSrc) {
          outP += '<div class="od-hint">先点选一个己方出发节点（城池/己方关隘），再选兵力攻关。远征经己方走廊行军，每段 3 日。</div>';
        }
        return outP;
      }

      // 全图可达目标：经己方城池/已占关隘寻路（关隘未占挡路，可先出兵占领打通走廊）
      // 分组：己方（调兵）→ 关隘（占领通行）→ 各敌国（攻打），组内按行军天数升序
      var targets = [];
      GD.CITY_DEFS.concat(GD.PASS_DEFS).forEach(function (n) {
        if (n.id === city.id) return;
        var path = MIL.routeTo(GS.getState(), city.id, n.id, playerId());
        if (!path) return;                                 // 不可达（被未占关隘阻断）不列出
        var dyn = GS.cityById(n.id);
        var isPass = !!n.connects;
        var ps = isPass ? GS.passById(n.id) : null;
        var mine = isPass ? (ps && ps.owner === playerId()) : (dyn && dyn.owner === playerId());
        var fac = mine ? 'own' : (isPass ? 'pass' : (dyn && dyn.owner ? dyn.owner : 'other'));
        targets.push({
          id: n.id,
          name: n.name,
          btn: n.name + '<i> ' + (isPass ? (mine ? '关隘 · 调兵进驻' : '关隘 · 占领')
            : (mine ? '调兵进驻' : '兵' + (dyn ? dyn.troops : '?')))
            + ' · ' + ((path.length - 1) * 3) + '日</i>',
          days: (path.length - 1) * 3,
          mine: mine, isPass: isPass, fac: fac
        });
      });
      targets.sort(function (a, b) { return a.days - b.days; });   // 组内近的在前
      if (!targets.length) return '<div class="od-title">出兵</div><div class="od-hint">无可行军路线（全部要道被未占领的关隘阻断）。</div>';

      // 分组渲染：标签染势力主色，空组跳过
      var GROUPS = [
        { fac: 'own',  label: '己方 · 调兵进驻', color: PA.PALETTE[PA.FACTIONS[playerId()].main] },
        { fac: 'pass', label: '关隘 · 占领通行', color: null },
        { fac: 'shu',  label: PA.FACTIONS.shu.name + ' · 攻打', color: PA.PALETTE[PA.FACTIONS.shu.main] },
        { fac: 'wu',   label: PA.FACTIONS.wu.name + ' · 攻打',  color: PA.PALETTE[PA.FACTIONS.wu.main] },
        { fac: 'other', label: '其他 · 攻打',   color: null }
      ];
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
      var pickHtml = '';
      if (sel) {
        var isGarrison = sel.mine;
        var isPassTgt = sel.isPass;
        var hint = isPassTgt
          ? (isGarrison
            ? '行军 ' + sel.days + ' 日进驻关隘，抵达后并入守军驻防。单次至少 1,000 兵。'
            : '行军 ' + sel.days + ' 日攻关隘（天险守势强：驻军战力 50% + 8000）；占领后走廊打通，可通行调兵。单次至少 1,000 兵。')
          : isGarrison
            ? '行军 ' + sel.days + ' 日进驻目标城，抵达后并入守军。单次至少 1,000 兵。'
            : '行军 ' + (sel ? sel.days : 3) + ' 日抵达；守军有城墙则守势 +8000。出征即扣兵，败退残部约半数归城。单次至少 1,000 兵。';
        var label = isPassTgt ? '占关' : (isGarrison ? '调兵' : '出兵');
        pickHtml = troopPicker(city.troops, Math.round(city.troops / 2), label, 'data-custom="1"', hint, sel.name);
      }
      var out = '<div class="od-title">出兵（' + (city.isPass ? '驻军 ' : '城内 ') + city.troops + ' 兵 · 政令点 ' + CMD.costOf('attack') + '）</div>' +
        '<div class="od-btns od-targets">' + tHtml + pickHtml + '</div>';
      if (!sel) {
        out += '<div class="od-hint">点选目标城（敌城攻打 / 己方城调兵 / 关隘占领），再选兵力出征。远征经己方走廊行军，每段 3 日。</div>';
      }
      return out;
    }
    return '';
  }

  function onOpsClick(e) {
    var btn = e.target.closest('button');
    if (!btn || !hostEl.contains(btn)) return;
    var future = btn.getAttribute('data-future');
    if (future) { toast(btn.querySelector('.op-cap').textContent + '：' + future); return; }

    var op = btn.getAttribute('data-op');
    if (op) {
      activeOp = (activeOp === op) ? null : op;
      if (op !== 'attack') { attackTarget = null; attackSrc = null; }  // 换操作面板时清目标；进攻面板保留便于反复出兵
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
    // 敌关反向出兵：点选己方出发节点（不出兵只选中）
    var src = btn.getAttribute('data-src');
    if (src) {
      attackSrc = (attackSrc === src) ? null : src;
      renderOpsPanel();
      return;
    }
    // 快捷档：只填充输入框，不直接出兵
    var fill = btn.getAttribute('data-fill');
    if (fill) {
      var inp = hostEl.querySelector('#odTroops');
      if (inp) inp.value = fill;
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
    if (!hostEl) return;
    hostEl.addEventListener('click', onOpsClick);
    GS.on('city:changed', renderOpsPanel);
    GS.on('faction:changed', renderOpsPanel);
    // 点选城池后刷新操作面板（含政令点）；换城清进攻目标与反向出发节点
    global.Prototype.setSelectHook(function () { activeOp = null; attackTarget = null; attackSrc = null; renderOpsPanel(); });
    renderOpsPanel();
  }

  global.ViewUI = {
    init: init,
    renderOpsPanel: renderOpsPanel
  };
})(typeof window !== 'undefined' ? window : global);
