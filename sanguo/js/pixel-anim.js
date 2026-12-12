/**
 * 三国策略游戏 · 像素动画规范与帧数据
 * 依赖：pixel-art.js（提供 PixelArt.SPRITES / PALETTE / draw）
 * 规范：16x16 网格 / 16 色板 / 帧序从 0 开始 / fps 为整数 / loop 可循环
 * 无 DOM 依赖，可在 Node 中加载做数据校验。
 */
(function (global) {
  'use strict';

  var PA = global.PixelArt;
  if (!PA) throw new Error('pixel-art.js must be loaded first');

  function copyRows(rows) { return rows.map(function (r) { return r.slice(); }); }

  // 河流 4 帧：深色水纹 b 沿 x 循环右移 0/1/2/3 像素，形成流动
  function makeRiverFrames() {
    var base = PA.SPRITES.river;
    return [0, 1, 2, 3].map(function (offset) {
      return base.map(function (row) {
        var cells = row.split('');
        var positions = [];
        cells.forEach(function (c, i) { if (c === 'b') positions.push(i); });
        positions.forEach(function (i) { cells[i] = 'c'; });
        positions.forEach(function (i) { cells[(i + offset) % 16] = 'b'; });
        return cells.join('');
      });
    });
  }

  // 旗帜 3 帧：旗面摆动（旗杆固定在 x=6）
  var FLAG_FRAMES = [
    [
      '................','......K.........','......KPPPP.....','......KPPPK.....',
      '......KPPK......','......KPK.......','......K.........','......K.........',
      '......K.........','......K.........','......K.........','......K.........',
      '......K.........','......K.........','................','................'
    ],
    [
      '................','......K.........','......KPPPP.....','......KPPPPK....',
      '......KPPPK.....','......KPPK......','......KPK.......','......K.........',
      '......K.........','......K.........','......K.........','......K.........',
      '......K.........','......K.........','................','................'
    ],
    [
      '................','......K.........','......KPPP......','......KPPPK.....',
      '......KPPK......','......KPK.......','......K.........','......K.........',
      '......K.........','......K.........','......K.........','......K.........',
      '......K.........','......K.........','................','................'
    ]
  ];

  // 步兵行军 2 帧：基于参考图风格步兵（大圆盔+围裙+立地长矛），腿部交替
  var MARCH_FRAMES = [
    copyRows(PA.SPRITES.infantry),
    [
      '.............d..','...KKKKKKK...d..','..K2222222K..d..','..K2111112K..d..',
      '..K6666666K..d..','..K6066660K..d..','..K6666666K..d..','..KPPPPPPPK..d..',
      '..KPPPPPPPPP6d..','..KPPdededPK.d..','..KPPededePK.d..','..KPPdededPK.d..',
      '..KPPededePK.d..','....K0K.K0K..d..','...KK...KK...d..','.............d..'
    ]
  ];

  // 攻城冲击 3 帧：扩散 → 消散（一次性）
  var IMPACT_FRAMES = [
    [
      '................','................','................','.......88.......',
      '......8668......','.......88.......','................','................',
      '................','................','................','................',
      '................','................','................','................'
    ],
    [
      '................','.....8....8.....','......8888......','.....886688.....',
      '.....866668.....','.....886688.....','......8888......','.....8....8.....',
      '................','................','................','................',
      '................','................','................','................'
    ],
    [
      '................','................','................','......5555......',
      '.....56565......','......5555......','................','................',
      '................','................','................','................',
      '................','................','................','................'
    ]
  ];

  /** 动画定义：帧数组、帧率、循环标记、注释 */
  var ANIMS = {
    river:  { frames: makeRiverFrames(), fps: 6,  loop: true,  note: '环境水流，慢速循环避免喧宾夺主' },
    flag:   { frames: FLAG_FRAMES,       fps: 8,  loop: true,  note: '城池旗帜微摆，势力主色 P' },
    march:  { frames: MARCH_FRAMES,      fps: 6,  loop: true,  note: '步兵行军腿部交替，2 帧最小可读' },
    impact: { frames: IMPACT_FRAMES,     fps: 10, loop: false, note: '攻城冲击，一次性，播完停在末帧' }
  };

  // 归一化防御
  Object.keys(ANIMS).forEach(function (key) {
    ANIMS[key].frames = ANIMS[key].frames.map(function (rows) {
      var out = [];
      for (var y = 0; y < 16; y++) {
        var row = rows[y] || '';
        if (row.length < 16) row += new Array(17 - row.length).join('.');
        out.push(row.slice(0, 16));
      }
      return out;
    });
  });

  /** 动画播放器：update(dt 毫秒) 推进，draw 绘制当前帧 */
  function Animator(key, faction) {
    this.def = ANIMS[key];
    if (!this.def) throw new Error('unknown anim: ' + key);
    this.faction = faction || 'wei';
    this.frame = 0;
    this.elapsed = 0;
    this.done = false;
  }
  Animator.prototype.update = function (dt) {
    if (this.done) return;
    this.elapsed += dt;
    var ms = 1000 / this.def.fps;
    while (this.elapsed >= ms) {
      this.elapsed -= ms;
      this.frame++;
      if (this.frame >= this.def.frames.length) {
        if (this.def.loop) this.frame = 0;
        else { this.frame = this.def.frames.length - 1; this.done = true; break; }
      }
    }
  };
  Animator.prototype.reset = function () { this.frame = 0; this.elapsed = 0; this.done = false; };
  Animator.prototype.draw = function (ctx, px, py, scale) {
    var rows = this.def.frames[this.frame];
    var fc = PA.factionColors(this.faction);
    for (var y = 0; y < 16; y++) {
      for (var x = 0; x < 16; x++) {
        var ch = rows[y][x];
        if (ch === '.') continue;
        var color = ch === 'K' ? PA.PALETTE['0'] : (fc[ch] || PA.PALETTE[ch]);
        if (!color) continue;
        ctx.fillStyle = color;
        ctx.fillRect(px + x * scale, py + y * scale, scale, scale);
      }
    }
  };

  global.PixelAnim = { ANIMS: ANIMS, Animator: Animator };
})(typeof window !== 'undefined' ? window : global);
