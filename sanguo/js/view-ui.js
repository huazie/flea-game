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
  if (!GS || !CMD || !ECO || !PA) throw new Error('game-state/command/economy/pixel-art must load first');

  // 操作定义：sprite 图标 + 内政可用 + 后续波次说明
  var OPS = [
    { type: 'tax',        sprite: 'tax',        label: '税收', enable: true },
    { type: 'develop',   sprite: 'farm',        label: '开发', enable: true },
    { type: 'build',      sprite: 'build',      label: '建造', enable: true },
    { type: 'recruit',   sprite: 'recruit',   label: '征兵', enable: true },
    { type: 'attack',   sprite: 'attack',    label: '进攻', wave: 2 },
    { type: 'defend',   sprite: 'defend',    label: '防守', wave: 2 },
    { type: 'scout',    sprite: 'scout',    label: '侦察', wave: 2 },
    { type: 'diplomacy',sprite: 'diplomacy', label: '外交', wave: 3 },
    { type: 'talent',   sprite: 'talent',    label: '招揽', wave: 3 }
  ];
  var WAVE_TEXT = { 2: '出兵与战斗', 3: '人才与外交' };

  var hostEl = null;
  var activeOp = null;      // 当前展开参数面板的操作 type
  var toastTimer = null;

  // 当前选中的城池动态对象（视图选区经 Prototype.state.selected 代理）
  function currentCity() {
    if (!global.Prototype || !global.Prototype.state) return null;
    var sel = global.Prototype.state.selected;
    if (!sel || sel.connects) return null;      // 关隘不可内政
    return GS.cityById(sel.id);
  }

  function opButton(op, city) {
    var isPlayer = city && city.owner === 'wei';
    var enabled = op.enable && isPlayer;
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'op-btn' + (enabled ? '' : ' is-disabled') + (activeOp === op.type ? ' is-active' : '');
    b.setAttribute('data-op', op.type);
    if (!enabled) {
      b.setAttribute('data-future', op.enable ? '需选中己方城池' : ('Wave ' + op.wave + ' ' + (WAVE_TEXT[op.wave] || '')));
      b.title = op.label + '（' + (op.enable ? '需选中己方城池' : '后续开放') + '）';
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
    var city = currentCity();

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

    if (activeOp && city && city.owner === 'wei') {
      var detail = document.createElement('div');
      detail.className = 'op-detail';
      detail.innerHTML = buildDetail(activeOp, city, f);
      hostEl.appendChild(detail);
    }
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
      renderOpsPanel();
      return;
    }
    var act = btn.getAttribute('data-act');
    if (!act) return;
    var city = currentCity();
    if (!city) return;
    var params = { cityId: city.id };
    if (btn.hasAttribute('data-rate')) params.rate = +btn.getAttribute('data-rate');
    if (btn.hasAttribute('data-type')) params.type = btn.getAttribute('data-type');
    if (btn.hasAttribute('data-amount')) params.amount = +btn.getAttribute('data-amount');
    var r = CMD.issue(act, params);
    toast(r.msg || (r.ok ? '指令已下达' : '指令未生效'));
    if (r.ok) {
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
    // 点选城池后刷新操作面板（含政令点）
    global.Prototype.setSelectHook(function () { activeOp = null; renderOpsPanel(); });
    renderOpsPanel();
  }

  global.ViewUI = {
    init: init,
    renderOpsPanel: renderOpsPanel
  };
})(typeof window !== 'undefined' ? window : global);
