/**
 * 三国策略游戏 · 像素素材库与渲染器（v2 重绘版）
 * 规范：16x16 网格 / 16 色板 / 势力色占位符 P(主) D(暗) L(亮) / K=描边 .=透明
 * v2：地形增加变体，城池/关隘强区分，12 位三国武将独立模型，资源/操作图标重画。
 */
(function (global) {
  'use strict';

  // 16 色调色板（水墨 + 汉末土色）
  var PALETTE = {
    '0': '#1b1b29', // 墨
    '1': '#2f2b45', // 深岩
    '2': '#4a445f', // 岩
    '3': '#727a6b', // 灰绿
    '4': '#a3a86b', // 橄榄
    '5': '#d8c98a', // 沙
    '6': '#f0e2b6', // 宣纸
    '7': '#b5402c', // 朱
    '8': '#e8793c', // 橙
    '9': '#6d9f4f', // 叶绿
    'a': '#356b46', // 深绿
    'b': '#2f6d94', // 魏蓝
    'c': '#5fa8c4', // 浅蓝
    'd': '#8a5a3b', // 木棕
    'e': '#c99a5b', // 金
    'f': '#f7f4e8'  // 纸白
  };

  var FACTIONS = {
    wei:  { name: '魏', main: 'b', dark: '1', light: 'c' },
    shu:  { name: '蜀', main: 'a', dark: '1', light: '9' },
    wu:   { name: '吴', main: '7', dark: '1', light: '8' },
    other:{ name: '群雄', main: 'd', dark: '1', light: 'e' }
  };

  // 武将图鉴元数据：展示页与后续武将系统共用
  var GENERAL_INFO = {
    caocao:    { name: '曹操',   faction: 'wei',  role: '霸主', weapon: '倚天剑' },
    simayi:    { name: '司马懿', faction: 'wei',  role: '谋臣', weapon: '羽扇' },
    xiahoudun: { name: '夏侯惇', faction: 'wei',  role: '猛将', weapon: '长枪' },
    zhangliao: { name: '张辽',   faction: 'wei',  role: '名将', weapon: '钩镰刀' },
    guanyu:    { name: '关羽',   faction: 'shu',  role: '名将', weapon: '青龙偃月刀' },
    zhangfei:  { name: '张飞',   faction: 'shu',  role: '猛将', weapon: '丈八蛇矛' },
    zhaoyun:   { name: '赵云',   faction: 'shu',  role: '名将', weapon: '龙胆亮银枪' },
    zhugeliang:{ name: '诸葛亮', faction: 'shu',  role: '谋臣', weapon: '羽扇' },
    zhouyu:    { name: '周瑜',   faction: 'wu',   role: '都督', weapon: '佩剑' },
    sunce:     { name: '孙策',   faction: 'wu',   role: '霸王', weapon: '长枪' },
    ganning:   { name: '甘宁',   faction: 'wu',   role: '猛将', weapon: '铃刀' },
    lubu:      { name: '吕布',   faction: 'other',role: '群雄', weapon: '方天画戟' }
  };

  /**
   * 将盔武将模板（v4 左右对称）：高耸盔缨 + 护颊将盔 + 金肩甲 + 两侧披风 + 鱼鳞甲片 + 居中须髯 + 战裙。
   * 16 宽严格回文：中心轴在 7.5 列，每行 row[i] === row[15-i]，彻底消除 v3 的左右歪斜。
   * 与步兵（圆盔 + 格纹围裙 + 小脚 + 立地长矛）拉开剪影差距：宽肩、披风垂坠、缨冠高耸、甲片成排；不持兵器。
   * 占位符 H=盔缨/冠, R=袍甲主色, C=披风, V=须髯；最后统一替换，避免与小写色板字符冲突。
   */
  function generalSprite(robe, helm, beard, cape) {
    var art = [
      '.......HH.......',   // 缨尖（居中两格）
      '......KHHK......',   // 盔缨
      '.....KHHHHK.....',   // 缨座
      '....KK2222KK....',   // 盔顶
      '...K22222222K...',   // 将盔
      '...K21111112K...',   // 盔沿 + 护颊
      '...K20666602K...',   // 脸 + 双眼 + 两侧护颊
      '...K26666662K...',   // 脸颊
      '...K26VVVV62K...',   // 居中短须 / 无须时填脸色
      '..eRRRRRRRRRRe..',   // 金肩甲（左右对等）
      '..CRRRRRRRRRRC..',   // 披风 + 甲身
      '..CR0RRRRRR0RC..',   // 鱼鳞甲片·上排（墨缝）
      '..CRRR0RR0RRRC..',   // 鱼鳞甲片·下排（交错）
      '..CRReReeReRRC..',   // 甲片金钉高光 + 披风（对称）
      '..CCRRRRRRRRCC..',   // 披风下摆外扩
      '...KddddddddK...'    // 战裙 / 靴
    ];
    var VV = beard || '6';   // 无须时用脸色填掉须位
    return art.map(function (row) {
      return row.replace(/H/g, helm)
                .replace(/R/g, robe)
                .replace(/C/g, cape)
                .replace(/V/g, VV);
    });
  }

  var S = {
    // ===== 地形：草原 / 农田 / 山地 / 雪峰 / 森林 / 竹林 / 河流 / 道路 / 桥 =====
    plain: [
      '9994949999499999','9999999999999999','9499999399999994','9999999999999999',
      '9999949999999499','9999999999999999','9999999939999999','9499999999999949',
      '9999999999999999','9999499999999999','9999999999999999','9999999949999999',
      '9499999999999994','9999999999999999','9999499999939999','9999999999999999'
    ],
    plain_farm: [
      '4444444444444444','4e4e4e4e4e4e4e4e','4444444444444444','4e4e4e4e4e4e4e4e',
      '4444444444444444','4e4e4e4e4e4e4e4e','4444444444444444','4e4e4e4e4e4e4e4e',
      '4444444444444444','4e4e4e4e4e4e4e4e','4444444444444444','4e4e4e4e4e4e4e4e',
      '4444444444444444','4e4e4e4e4e4e4e4e','4444444444444444','4444444444444444'
    ],
    // 山峰：宽矮双峰岩石山（灰绿岩体 + 深岩纹），完全无白 f；与雪峰靠「矮宽灰 vs 高尖白」双重区分。
    mountain: [
      '................','................','................','.....K....K.....',
      '....K2K..K2K....','...K233KK233K...','..K2333333332K..','..K2332333323K..',
      '.K233333333332K.','.K233233333233K.','K23333333333332K','K33323332333333K',
      'K33333333333333K','KKKKKKKKKKKKKKKK','................','................'
    ],
    // 雪峰：高尖单峰，白冠 f 占大半山头 + 锯齿雪线露灰岩；剪影高耸尖锐，与宽矮无白的山峰一眼可分。
    mountain_snow: [
      '.......K........','......KfK.......','.....KfffK......','....KfffffK.....',
      '...KfffKfffK....','...KfffffffK....','..KfffffffffK...','..Kfff3f3ffffK..',
      '.Kffff333fffffK.','.Kfff33333ffffK.','Kfff33333333ffK','Kff3333333333fK',
      'K33333333333333K','KKKKKKKKKKKKKKKK','................','................'
    ],
    forest: [
      'aaaaaaaaaaaaaaaa','aaa9aaaaa9aaaaa9','aaa9aaaaa9aaaaa9','aa999aaa999aaa99',
      'aa999aaa999aaa99','a99999a99999a999','a99999a99999a999','aaa9aaaaa9aaaaa9',
      'aaa9aaaaa9aaaaa9','aaa9aaaaa9aaaaa9','aaadddaaadddaaad','aaadddaaadddaaad',
      'aaaaaaaaaaaaaaaa','aaaaaaaaaaaaaaaa','aaaaaaaaaaaaaaaa','aaaaaaaaaaaaaaaa'
    ],
    forest_bamboo: [
      'aaaaaaaaaaaaaaaa','aa3a3aa3aa3a3aa3','aa3a3aa3aa3a3aa3','aa4a4aa4aa4a4aa4',
      'aa4a4aa4aa4a4aa4','aaa4aaa4aaa4aaa4','aaa4aaa4aaa4aaa4','aa4a4aa4aa4a4aa4',
      'aa4a4aa4aa4a4aa4','aa3a3aa3aa3a3aa3','aa3a3aa3aa3a3aa3','aaa4aaa4aaa4aaa4',
      'aaa4aaa4aaa4aaa4','aa4a4aa4aa4a4aa4','aaaaaaaaaaaaaaaa','aaaaaaaaaaaaaaaa'
    ],
    river: [
      'cccccccccccccccc','ccccbccccccccbcc','ccbbbbcccccccccc','ccccbbbbcccccccc',
      'ccccccccbbbccccc','cccccccccbbbbccc','ccccccccccccbbcc','ccbccccccccccccc',
      'bbbccccccccccccc','cbbbbccccccccccc','ccccbbbbcccccccc','ccccccbbbbcccccc',
      'ccccccccbbbbcccc','ccccccccccbbcccc','ccccccccccccccbc','cccccccccccccccc'
    ],
    road: [
      '....dddddddd....','....d555555d....','....d5d55d5d....','....d555555d....',
      '....d55dd55d....','....d555555d....','....d5d55d5d....','....d555555d....',
      '....d55dd55d....','....d555555d....','....d5d55d5d....','....d555555d....',
      '....d55dd55d....','....d555555d....','....dddddddd....','................'
    ],
    road_stone: [
      '....dddddddd....','....d666666d....','....d6d66d6d....','....d666666d....',
      '....d66dd66d....','....d666666d....','....d6d66d6d....','....d666666d....',
      '....d66dd66d....','....d666666d....','....d6d66d6d....','....d666666d....',
      '....d66dd66d....','....d666666d....','....dddddddd....','................'
    ],
    bridge_wood: [
      '................','...KKKKKKKKKK...','...KddddddddK...','...Kd6d6d6d6dK..',
      '...KddddddddK...','...Kd6d6d6d6dK..','...KddddddddK...','...Kd6d6d6d6dK..',
      '...KddddddddK...','...Kd6d6d6d6dK..','...KddddddddK...','...Kd6d6d6d6dK..',
      '...KddddddddK...','...KKKKKKKKKK...','................','................'
    ],

    // ===== 城池 / 关隘：小城紧凑、 大城双塔、关隘中立山门 =====
    // 小城：石城墙 + 顶部雉堞 + 拱形城门 + 双旗（势力换色）；紧凑低矮，一眼是「城」。
    city_small: [
      '................','....K......K....','....KPP....KPP..','................',
      '..KK.KK.KK.KK...','..KPPPPPPPPPPK..','..KPKPPPPPPKPK..','..KPKK1111KKPK..',
      '..KPPK1111KPPK..','..KPPK1dd1KPPK..','..KPPK1dd1KPPK..','..KPPKKKKKKPPK..',
      '..KPPPPPPPPPPK..','..KKKKKKKKKKKK..','................','................'
    ],
    // 大城：朱红重檐城楼 + 双角旗 + 雉堞高城墙 + 大门（势力换色）；比小城更高更繁复。
    city_large: [
      '.....KPPPPK.....','.....KPLLPK.....','.....KPPPPK.....','...KKKKKKKKKK...',
      '..K7777777777K..','..K7e777777e7K..','..K7KPPPPPPK7K..','..KKPP6PP6PPKK..',
      '..KPPPPPPPPPPK..','KKKKKKKKKKKKKKKK','KPPPPPPPPPPPPPPK','KPKK11111111KKPK',
      'KPPK11111111KPPK','KPPK1dddddd1KPPK','KPPKKKKKKKKKKPPK','KKKKKKKKKKKKKKKK'
    ],
    // 关隘：左右灰岩双峰夹一座横跨木门楼 + 栅栏门；两峰间插一面旗（P=归属势力主色，
    // 中立时染群雄木棕）。与城池的方墙剪影不同。
    pass: [
      '................','................','K3K....KK....K3K','K333K.PPPP.K333K',
      'K33333K..K33333K','K333333KK333333K','KKKKKKKKKKKKKKKK','..KddddddddddK..',
      '..Kd6d6d6d6d6K..','..KdKKKKKKKKdK..',      '..KdK666666KdK..','..KdK6d6d6d6dK..',
      '..KdK6d6d6d6dK..','..KdKKKKKKKKdK..','..KddddddddddK..','..KKKKKKKKKKKK..'
    ],

    // ===== 城内建筑 =====
    market: [
      '................','..KKKKKKKKKKKK..','..K7777777777K..','..K7e7e7e7e7K..',
      '..K7777777777K..','..Ke7e7e7e7e7K..','..KKKKKKKKKKKK..','..KddddddddddK..',
      '..Kd6d6d6d6d6K..','..KddddddddddK..','..Kd6d6d6d6d6K..','..KddddddddddK..',
      '..KKKKKKKKKKKK..','................','................','................'
    ],
    farm: [
      '................','.KKKKKKKKKKKKKK.','.K444444444444K.','.K4e4e4e4e4e4eK.',
      '.K444444444444K.','.K4e4e4e4e4e4eK.','.K444444444444K.','.K4e4e4e4e4e4eK.',
      '.K444444444444K.','.K4e4e4e4e4e4eK.','.K444444444444K.','.K4e4e4e4e4e4eK.',
      '.KKKKKKKKKKKKKK.','................','................','................'
    ],
    // 兵舍：红瓦营房 + 顶部交叉兵器（c 金属刃 + d 柄），与市场的红条纹棚拉开剪影。
    barracks: [
      '................','..c..........c..','..cc........cc..','...cc......cc...',
      '....cc....cc....','.....cc..cc.....','......cccc......','......dddd......',
      '.....KddddK.....','...KK777777KK...','..K7777777777K..','..KddddddddddK..',
      '..KdKddddddKdK..','..KdKd6666dKdK..','..KKKKKKKKKKKK..','................'
    ],
    granary: [
      '................','....KKKKKKKK....','...K55555555K...','..K5e5e5e5e5K..',
      '..K5555555555K..','..K5e5e5e5e5K..','..K5555555555K..','..KddddddddddK..',
      '..Kd6dddddd6dK..','..Kd6dddddd6dK..','..KddddddddddK..','..Kd6dddddd6dK..',
      '..Kd6dddddd6dK..','..KKKKKKKKKKKK..','................','................'
    ],
    wall: [
      'K.K.K.K.K.K.K.K.','KKKKKKKKKKKKKKKK','KPPPPPPPPPPPPPPK','KPKDKDKDKDKDKDPK',
      'KPPPPPPPPPPPPPPK','KPKDKDKDKDKDKDPK','KPPPPPPPPPPPPPPK','KPKDKDKDKDKDKDPK',
      'KPPPPPPPPPPPPPPK','KPKDKDKDKDKDKDPK','KPPPPPPPPPPPPPPK','KPKDKDKDKDKDKDPK',
      'KPPPPPPPPPPPPPPK','KKKKKKKKKKKKKKKK','................','................'
    ],
    // 人才府：蓝瓦招贤馆 + 顶部金冠（呼应 talent 操作图标），与外交府卷轴顶明确区分。
    talent_hall: [
      '................','......KKKK......','......KeeK......','.....KeeeeK.....',
      '.....K2ee2K.....','...KKbbbbbbKK...','..KbbbbbbbbbbK..','..KddddddddddK..',
      '..Kd6dddddd6dK..','..Kd6dddddd6dK..','..KddddddddddK..','..KdKddddddKdK..',
      '..KdKd6666dKdK..','..KKKKKKKKKKKK..','................','................'
    ],
    // 外交府：浅蓝瓦使馆 + 顶部盟书卷轴 + 朱印（呼应 diplomacy 操作图标）。
    diplomacy_hall: [
      '................','................','...KdK....KdK...','..KdKKKKKKKKdK..',
      '..KdK666666KdK..','..KdK667766KdK..','..KdKKKKKKKKdK..','...KdK....KdK...',
      '...KKccccccKK...','..KccccccccccK..','..KddddddddddK..','..Kd6dddddd6dK..',
      '..KdKd6666dKdK..','..KKKKKKKKKKKK..','................','................'
    ],

    // ===== 单位 / 通用武将 =====
    infantry: [
      // 参考图风格：大圆盔露脸 + 长袍 + 身前格纹围裙 + 右侧立地长矛 + 小脚
      '.............d..','...KKKKKKK...d..','..K2222222K..d..','..K2111112K..d..',
      '..K6666666K..d..','..K6066660K..d..','..K6666666K..d..','..KPPPPPPPK..d..',
      '..KPPPPPPPPP6d..','..KPPdededPK.d..','..KPPededePK.d..','..KPPdededPK.d..',
      '..KPPededePK.d..','....K0KK0K...d..','....KK..KK...d..','.............d..'
    ],
    cavalry: [
      // 参考图风格骑兵：骑士大圆盔露脸 + 势力袍 + 格纹围裙，骑棕色马（头朝右）
      '..KKKKKKK........','.K2222222K.......','.K2111112K.......','.K6666666K.......',
      '.K6066660K.......','.K6666666K.......','..KPPPPPK........','.KPPPPPPPK.......',
      '.KPdededPK..KK...','.KPededePK.KddK..','..KPPPPPK.Kd0ddK.','..KddddddddddK...',
      '.KddddddddddddK..','.KddddddddddddK..','...KddK..KddK....','...K00K..K00K....'
    ],
    // 通用武将（势力换色）：将盔 + 金肩甲 + 势力披风(L) + 势力袍甲(P) + 须髯，不持兵器
    general: generalSprite('P', '7', 'd', 'L'),

    // ===== 三国武将：12 位共用将盔模板，靠 袍/缨冠/须髯/披风 四维区分（不持兵器） =====
    // 参数：robe 袍甲 · helm 盔缨/冠 · beard 须髯色(null=无须) · cape 披风色
    caocao:     generalSprite('b', 'e', 'd', '7'),    // 曹操：魏蓝甲金缨红披风
    simayi:     generalSprite('f', 'f', 'd', '1'),    // 司马懿：白甲白缨墨披风
    xiahoudun:  generalSprite('7', '7', 'd', '1'),    // 夏侯惇：朱甲红缨墨披风
    zhangliao:  generalSprite('8', '7', 'd', 'b'),    // 张辽：橙甲红缨蓝披风
    guanyu:     generalSprite('a', 'a', 'd', '7'),    // 关羽：绿甲绿缨红披风
    zhangfei:   generalSprite('1', '7', '0', '1'),    // 张飞：墨甲红缨墨须墨披风
    zhaoyun:    generalSprite('f', 'c', null, 'b'),   // 赵云：白甲银缨蓝披风无须
    zhugeliang: generalSprite('f', 'f', 'd', 'a'),    // 诸葛亮：白甲白缨绿披风
    zhouyu:     generalSprite('7', '8', 'd', 'c'),    // 周瑜：朱甲橙缨浅蓝披风（原 f 纸白融进浅底）
    sunce:      generalSprite('8', '8', null, '7'),   // 孙策：橙甲橙缨红披风无须
    ganning:    generalSprite('1', '7', 'd', '7'),    // 甘宁：墨甲红缨红披风
    lubu:       generalSprite('7', 'e', null, '1'),   // 吕布：朱甲金缨黑披风无须

    // ===== 资源图标 =====
    // 金钱：圆形方孔铜钱（圆剪影）。K 描边 + e 金缘 + 5 沙色钱面 + 4×4 墨色方孔，一眼可辨。
    gold: [
      '................','......KKKK......','....KeeeeeeK....','...Ke555555eK...',
      '..Ke55555555eK..','..Ke55KKKK55eK..','..Ke55KKKK55eK..','..Ke55KKKK55eK..',
      '..Ke55KKKK55eK..','..Ke55555555eK..','...Ke555555eK...','....KeeeeeeK....',
      '......KKKK......','................','................','................'
    ],
    // 粮草：饱满麦穗（纺锤剪影）。e 描边 + 4/5 交错麦粒 + 顶部麦尖 + 底部朱红扎绳。
    food: [
      '.......ee.......','......e55e......','.....e5454e.....','....e545454e....',
      '...e54545454e...','...e54545454e...','....e545454e....','....e545454e....',
      '.....e5454e.....','......e55e......','.......55.......','.......55.......',
      '......e77e......','.......77.......','.......7........','................'
    ],
    // 兵力：交叉兵器（X 剪影）。c 浅蓝金属刃 + d 木棕杆柄，兵器交叉是"军事/兵力"通用符号。
    soldiers: [
      '................','..c..........c..','..cc........cc..','...cc......cc...',
      '....cc....cc....','.....cc..cc.....','......cccc......','......cccc......',
      '.....dd..dd.....','....dd....dd....','...dd......dd...','..dd........dd..',
      '.dd..........dd.','dd............dd','d..............d','................'
    ],

    // ===== 操作图标 v2（符号化重绘：约定俗成符号 + 剪影互不撞形）=====
    // 税收 = 束口钱袋（鼓胀袋形 + 扎绳 + 袋面方孔钱纹），与资源「铜钱」的圆剪影区分。
    tax: [
      '................','......K..K......','.....KddddK.....','....KdKddKdK....',
      '....KddddddK....','...KddddddddK...','..KddddddddddK..','..KdddeeeedddK..',
      '..Kdde5555eddK..','..Kdde5KK5eddK..','..Kdde5KK5eddK..','..Kdde5555eddK..',
      '..KdddeeeedddK..','...KddddddddK...','....KKKKKKKK....','................'
    ],
    // 征兵 = 飘扬军旗（木杆 + 朱红燕尾旗 + 金色纹章 + 旗座），旧版斜杆像锄头，已废弃。
    recruit: [
      '................','....e...........','....de..........','....dKKKKKKKKK..',
      '....dK7777777K..','....dK7e777e7K..','....dK77eee77K..','....dK7777777K..',
      '....dK7e777e7K..','....dKKKKK.KKK..','....d...........','....d...........',
      '....d...........','...KdK..........','..KKKKK.........','................'
    ],
    // 外交 = 展开盟书卷轴（两端木轴 + 宣纸面 + 墨字 + 中央朱印），旧版双灯笼已废弃。
    diplomacy: [
      '................','................','................','................',
      '................','................','...KdK....KdK...','..KdKKKKKKKKdK..',
      '..KdK666666KdK..','..KdK660066KdK..','..KdK667766KdK..','..KdK660066KdK..',
      '..KdKKKKKKKKdK..','...KdK....KdK...','................','................'
    ],
    // 招揽 = 高冠文士半身像（方筒进贤冠 + 白面 + 青袍交领），与武将高缨将盔/鱼鳞甲拉开剪影。
    talent: [
      '................','......KKKK......','......KeeK......','......KeeK......',
      '.....KeeeeK.....','.....K2ee2K.....','....KK6666KK....','....K606606K....',
      '....K666666K....','.....K6666K.....','...KaaaaaaaaK...','..Ka6aaaaaa6aK..',
      '..KaaaKaaKaaaK..','.KaaaaKKKKaaaaK.','.KaaaaaaaaaaaaK.','................'
    ],
    // 建造 = 铁锤敲砖（T 形铁锤 + 木柄 + 错缝砖基），比旧版细锤更饱满。
    build: [
      '................','................','................','....KKKKKKKK....',
      '...K22222222K...','...K21111112K...','....KKKKKKKK....','......KddK......',
      '......KddK......','......KddK......','......KddK......','......KddK......',
      '...KKKKKKKKKK...','...Kd5dd5dd5K...','...KKKKKKKKKK...','................'
    ],
    // 进攻 = 环首刀斜斩（f/c 双色刀刃 + 护手 + 木柄），旧版交叉剑与资源「兵力」X 撞形，已废弃。
    attack: [
      '................','.............fc.','............fc..','...........fc...',
      '..........fcc...','.........fcc....','........fcc.....','.......fcc......',
      '......fcc.......','.....fcc........','....Kcc.........','...KdK..........',
      '...KdK..........','...KdK..........','...KdK..........','................'
    ],
    // 防守 = 鸢形盾（上宽下尖 + 蓝盾面 + 中央金兽首），与进攻斜刀剪影相反。
    defend: [
      '................','....KKKKKKKK....','...KbbbbbbbbK...','..KbbbbbbbbbbK..',
      '..KbebbbbbbebK..','..KbbeeeeeebbK..','..KbbeKeeKebbK..','..KbbeeeeeebbK..',
      '..KbbeKeeKebbK..','..Kbbbb66bbbbK..','...KbbbbbbbbK...','...KbbbbbbbbK...',
      '....KbbbbbbK....','.....KbbbbK.....','......KKKK......','................'
    ],
    // 侦察 = 锐眼（墨眉 + 杏仁眼白 + 蓝虹膜 + 墨瞳），一眼可辨「观察/斥候」。
    scout: [
      '................','................','................','................',
      '................','......KKKK......','....KKffffKK....','..KKffffffffKK..',
      '..KffKbbbbKffK..','..KffKbKKbKffK..','..KffKbbbbKffK..','..KKffffffffKK..',
      '....KKffffKK....','................','................','................'
    ]
  };

  // 归一化：补齐到 16x16，避免手写误差
  function normalize(rows) {
    var out = [];
    for (var y = 0; y < 16; y++) {
      var row = rows[y] || '';
      if (row.length < 16) row += new Array(17 - row.length).join('.');
      out.push(row.slice(0, 16));
    }
    return out;
  }
  Object.keys(S).forEach(function (k) { S[k] = normalize(S[k]); });

  function factionColors(faction) {
    var f = FACTIONS[faction] || FACTIONS.wei;
    return { 'P': PALETTE[f.main], 'D': PALETTE[f.dark], 'L': PALETTE[f.light] };
  }

  function colorOf(ch, fc) {
    if (ch === '.' || ch === 'K') return ch === 'K' ? PALETTE['0'] : null;
    if (fc[ch]) return fc[ch];
    return PALETTE[ch] || null;
  }

  /** 在 ctx 上绘制一个 sprite，(px,py) 为像素坐标，scale 为整数放大倍数 */
  function draw(ctx, key, px, py, scale, faction) {
    var rows = S[key];
    if (!rows) return;
    var fc = factionColors(faction);
    for (var y = 0; y < 16; y++) {
      for (var x = 0; x < 16; x++) {
        var color = colorOf(rows[y][x], fc);
        if (!color) continue;
        ctx.fillStyle = color;
        ctx.fillRect(px + x * scale, py + y * scale, scale, scale);
      }
    }
  }

  /** 创建一个渲染好 sprite 的 canvas，返回 DOM 元素 */
  function makeCanvas(key, scale, faction, bg) {
    var s = scale || 3;
    var c = document.createElement('canvas');
    c.width = 16 * s;
    c.height = 16 * s;
    c.className = 'px-canvas';
    var ctx = c.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    if (bg) { ctx.fillStyle = bg; ctx.fillRect(0, 0, c.width, c.height); }
    draw(ctx, key, 0, 0, s, faction);
    return c;
  }

  global.PixelArt = {
    PALETTE: PALETTE,
    FACTIONS: FACTIONS,
    GENERAL_INFO: GENERAL_INFO,
    SPRITES: S,
    draw: draw,
    makeCanvas: makeCanvas,
    factionColors: factionColors
  };
})(typeof window !== 'undefined' ? window : global);
