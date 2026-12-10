/* 商品目录（本地演示数据，虚构）
   这一份是「快而可控」的那一层：0ms、断网也能演，字段结构与真实商品数据一致
   （价格 / 券 / 满减 / 库存 / 参数 / 评分 / 评价关键词）。
   库里没有的品类由 js/live.js 那一层去网易严选查真实在售商品——两边结构一样，
   card()、算价、校验器不用写第二套分支。
   模型调用是真实的（见 js/agent.js），商品事实一律来自这份文件或真实接口，模型不许自己编。
   数据里刻意埋了几处「坑」，用来验证 Agent 的边界：
   - P09 库存 0（售罄，但不能直接消失）
   - P14 评分 4.1 但差评集中在「续航虚标」——推荐时必须能说出来
   - P21 标价低但券门槛够不到，到手价高于 P22
   - P27 参数里写着「不支持 iOS 主动降噪切换」，跨平台限制
*/
window.CATALOG = {
  updated: '2026-12-06',
  currency: 'CNY',
  categories: [
    { key: 'audio',   name: '耳机音箱' },
    { key: 'coffee',  name: '咖啡器具' },
    { key: 'outdoor', name: '户外装备' },
    { key: 'desk',    name: '桌面办公' },
    { key: 'care',    name: '个护小电' }
  ],
  products: [
    {
      id: 'P01', cat: 'audio', brand: '声谷', title: '声谷 Air S2 真无线降噪耳机',
      price: 499, coupon: { type: '满减券', threshold: 400, off: 60 }, promo: null,
      stock: 42, rating: 4.6, reviews: 8214,
      params: { 佩戴: '入耳式', 降噪: '主动降噪 42dB', 续航: '单次 7 小时 / 带仓 32 小时', 蓝牙: '5.3', 防水: 'IPX4', 重量: '4.6g 单耳' },
      pros: ['通勤地铁里降噪够用', '同价位续航偏长', '通话降噪对方听得清'],
      cons: ['耳塞偏硬，戴两小时有点胀', '不支持无线充电'],
      forWho: '每天通勤、预算 500 以内的上班族',
      tags: ['降噪', '通勤', '长续航', '安卓友好']
    },
    {
      id: 'P02', cat: 'audio', brand: '声谷', title: '声谷 Buds Lite 半入耳耳机',
      price: 199, coupon: null, promo: { type: '满 2 件 9 折' },
      stock: 130, rating: 4.3, reviews: 21530,
      params: { 佩戴: '半入耳式', 降噪: '无', 续航: '单次 6 小时 / 带仓 28 小时', 蓝牙: '5.2', 防水: 'IPX4', 重量: '3.8g 单耳' },
      pros: ['轻，久戴不闷', '便宜，坏了不心疼'],
      cons: ['没降噪，地铁里基本听不清', '低频偏薄'],
      forWho: '办公室、图书馆、只在安静环境听歌的人',
      tags: ['半入耳', '轻', '入门', '办公室']
    },
    {
      id: 'P03', cat: 'audio', brand: '听岳', title: '听岳 QC45 头戴式降噪耳机',
      price: 1299, coupon: { type: '满减券', threshold: 1200, off: 150 }, promo: null,
      stock: 8, rating: 4.8, reviews: 6108,
      params: { 佩戴: '头戴包耳', 降噪: '主动降噪 46dB', 续航: '单次 30 小时', 蓝牙: '5.3', 防水: '无', 重量: '250g' },
      pros: ['长途飞机上降噪明显', '可以同时连两台设备', '戴着不夹头'],
      cons: ['夏天闷耳朵', '折叠后包还是偏大'],
      forWho: '经常出差、飞长途、要在嘈杂环境里专注的人',
      tags: ['头戴', '强降噪', '差旅', '双设备']
    },
    {
      id: 'P04', cat: 'audio', brand: '木石', title: '木石小音箱 Mini 蓝牙音箱',
      price: 259, coupon: null, promo: null,
      stock: 65, rating: 4.4, reviews: 3902,
      params: { 功率: '10W', 续航: '12 小时', 防水: 'IPX7', 重量: '390g', 连接: '蓝牙 5.3 / AUX' },
      pros: ['洗澡、露营都能带', '这个体积低频算厚'],
      cons: ['音量拉满会破音'],
      forWho: '露营、浴室、阳台，需要随手一放就响的人',
      tags: ['便携', '防水', '露营', '蓝牙']
    },
    {
      id: 'P05', cat: 'audio', brand: '声谷', title: '声谷 Studio 监听耳机（有线）',
      price: 899, coupon: null, promo: null,
      stock: 12, rating: 4.7, reviews: 1204,
      params: { 佩戴: '头戴包耳', 阻抗: '32Ω', 线材: '可换 3.5mm', 重量: '290g' },
      pros: ['声音直白，听人声和录东西都准'],
      cons: ['有线，出门不方便', '没有麦克风'],
      forWho: '在家剪音频、听无损、不介意线的人',
      tags: ['有线', '监听', '剪辑', '高保真']
    },
    {
      id: 'P06', cat: 'audio', brand: '听岳', title: '听岳 Clip 骨传导运动耳机',
      price: 649, coupon: { type: '满减券', threshold: 600, off: 80 }, promo: null,
      stock: 27, rating: 4.2, reviews: 4471,
      params: { 佩戴: '耳夹式', 降噪: '无', 续航: '单次 8 小时', 防水: 'IPX5', 重量: '28g' },
      pros: ['跑步不掉，还能听见车声', '出汗不闷'],
      cons: ['嘈杂马路上听不清', '漏音，安静办公室别人能听见'],
      forWho: '夜跑、骑行、需要在户外保持听感的人',
      tags: ['运动', '骨传导', '安全', '防汗']
    },

    {
      id: 'P07', cat: 'coffee', brand: '勺间', title: '勺间手冲壶 600ml 细口',
      price: 189, coupon: null, promo: null,
      stock: 88, rating: 4.7, reviews: 2761,
      params: { 容量: '600ml', 材质: '304 不锈钢', 壶嘴: '细口鹅颈', 适用: '电磁炉 / 明火' },
      pros: ['出水稳，新手也能画圈'],
      cons: ['壶身重，单手控水久了累'],
      forWho: '刚开始学手冲、想要一只够用的壶',
      tags: ['手冲', '入门', '不锈钢']
    },
    {
      id: 'P08', cat: 'coffee', brand: '豆间', title: '豆间半自动意式咖啡机 20Bar',
      price: 1699, coupon: { type: '满减券', threshold: 1500, off: 200 }, promo: null,
      stock: 6, rating: 4.5, reviews: 3318,
      params: { 泵压: '20Bar', 锅炉: '单锅炉', 蒸汽: '独立蒸汽杆', 水箱: '2L', 预热: '约 30 秒' },
      pros: ['奶泡打得出绵密的', '预热快，早上不磨时间'],
      cons: ['没有压力表，全靠手感', '单锅炉打奶时咖啡容易凉'],
      forWho: '想每天自己出一杯拿铁、愿意花两周练手的人',
      tags: ['意式', '拿铁', '半自动', '家庭']
    },
    {
      id: 'P09', cat: 'coffee', brand: '勺间', title: '勺间便携手摇磨豆机 S1',
      price: 299, coupon: null, promo: null,
      stock: 0, rating: 4.8, reviews: 5590,
      params: { 刀盘: '不锈钢锥刀', 档位: '24 档', 容量: '25g', 重量: '510g' },
      pros: ['研磨均匀度在这个价位很少见'],
      cons: ['手摇 25g 要一分半，早上赶时间会烦'],
      forWho: '愿意为风味多花一分半钟的人',
      tags: ['手摇', '磨豆', '便携'],
      note: '当前库存 0，下一批预计 12 月中旬'
    },
    {
      id: 'P10', cat: 'coffee', brand: '豆间', title: '豆间冷萃壶 1L 带滤网',
      price: 129, coupon: null, promo: null,
      stock: 150, rating: 4.4, reviews: 1877,
      params: { 容量: '1L', 材质: '高硼硅玻璃', 滤网: '双层不锈钢', 适用: '冷萃 / 冰滴' },
      pros: ['一次能做一周的量', '滤网好洗'],
      cons: ['玻璃的，摔一次就没了'],
      forWho: '夏天每天喝冰美式、懒得天天冲的人',
      tags: ['冷萃', '大容量', '玻璃']
    },
    {
      id: 'P11', cat: 'coffee', brand: '勺间', title: '勺间电子秤 0.1g 计时款',
      price: 159, coupon: null, promo: null,
      stock: 74, rating: 4.6, reviews: 2210,
      params: { 精度: '0.1g', 量程: '3kg', 计时: '支持', 充电: 'Type-C' },
      pros: ['手冲和意式都能用', '反应快，不飘'],
      cons: ['面板是镜面的，会留指纹'],
      forWho: '开始在意粉水比的人',
      tags: ['电子秤', '计时', '手冲']
    },
    {
      id: 'P12', cat: 'coffee', brand: '豆间', title: '豆间胶囊咖啡机 家用小台',
      price: 499, coupon: { type: '满减券', threshold: 400, off: 50 }, promo: null,
      stock: 33, rating: 4.1, reviews: 6602,
      params: { 泵压: '19Bar', 胶囊: '通用小胶囊', 水箱: '0.6L', 预热: '25 秒' },
      pros: ['按一下就有，早上零学习成本'],
      cons: ['只能用小胶囊，口味被锁死', '长期喝比挂耳贵'],
      forWho: '只想快、不想学的人',
      tags: ['胶囊', '快', '省事']
    },

    {
      id: 'P13', cat: 'outdoor', brand: '石阶', title: '石阶轻量冲锋衣 3 层压胶',
      price: 899, coupon: { type: '满减券', threshold: 800, off: 100 }, promo: null,
      stock: 21, rating: 4.6, reviews: 1932,
      params: { 防水: '20000mm', 透气: '15000g/m²/24h', 重量: '380g', 压胶: '全压胶' },
      pros: ['雨天骑车半小时不渗', '收起来只有拳头大'],
      cons: ['袖口魔术贴用久了会起毛'],
      forWho: '周末爬山、通勤骑车、需要一件能塞包里的',
      tags: ['冲锋衣', '防水', '轻量', '徒步']
    },
    {
      id: 'P14', cat: 'outdoor', brand: '野行', title: '野行头灯 800 流明 充电款',
      price: 179, coupon: null, promo: { type: '满 199 减 20' },
      stock: 56, rating: 4.1, reviews: 3120,
      params: { 亮度: '800 流明', 续航: '标称 8 小时（中亮实测约 5 小时）', 防水: 'IPX6', 重量: '96g' },
      pros: ['够亮，夜爬看得清路标', '头带不勒'],
      cons: ['续航虚标，中亮五小时就没电', '高亮十分钟就烫'],
      forWho: '夜爬、露营、修车，能接受带充电宝的人',
      tags: ['头灯', '夜爬', '露营'],
      note: '差评集中在续航：标称 8 小时，实测中亮约 5 小时'
    },
    {
      id: 'P15', cat: 'outdoor', brand: '石阶', title: '石阶折叠椅 铝合金 承重 120kg',
      price: 249, coupon: null, promo: null,
      stock: 40, rating: 4.5, reviews: 1408,
      params: { 承重: '120kg', 重量: '1.1kg', 收纳: '38cm 长', 面料: '600D 牛津布' },
      pros: ['收起来能塞进背包侧袋', '坐着不塌腰'],
      cons: ['没有扶手，起身费点劲'],
      forWho: '露营、钓鱼、看演出',
      tags: ['折叠椅', '露营', '轻']
    },
    {
      id: 'P16', cat: 'outdoor', brand: '野行', title: '野行 20L 徒步背包 带背负',
      price: 359, coupon: { type: '满减券', threshold: 300, off: 40 }, promo: null,
      stock: 18, rating: 4.4, reviews: 986,
      params: { 容量: '20L', 重量: '780g', 背负: '网架透气', 雨罩: '自带' },
      pros: ['背一天肩不酸', '背后不捂汗'],
      cons: ['装不下睡袋，只能一日线'],
      forWho: '一日徒步、城市通勤两用',
      tags: ['背包', '徒步', '透气']
    },
    {
      id: 'P17', cat: 'outdoor', brand: '野行', title: '野行保温杯 750ml 316 内胆',
      price: 139, coupon: null, promo: null,
      stock: 210, rating: 4.7, reviews: 8841,
      params: { 容量: '750ml', 保温: '12 小时 ≥ 55℃', 内胆: '316 不锈钢', 重量: '330g' },
      pros: ['一天下来还是热的', '盖子能当小杯'],
      cons: ['瓶身粗，一般杯架放不进'],
      forWho: '冬天通勤、爬山要喝热水的人',
      tags: ['保温杯', '大容量', '316']
    },

    {
      id: 'P18', cat: 'desk', brand: '案头', title: '案头显示器支架 单臂气压',
      price: 399, coupon: { type: '满减券', threshold: 350, off: 40 }, promo: null,
      stock: 31, rating: 4.6, reviews: 5290,
      params: { 承重: '2-9kg', 屏幕: '17-32 英寸', 调节: '气压升降 / 旋转', 夹桌: '≤8cm' },
      pros: ['桌子一下空出来', '调到眼睛平视，脖子舒服'],
      cons: ['桌子太薄夹不住', '装的时候要两个人'],
      forWho: '桌面小、显示器只能靠墙放的人',
      tags: ['显示器支架', '桌面', '人体工学']
    },
    {
      id: 'P19', cat: 'desk', brand: '案头', title: '案头机械键盘 87 键 静音红轴',
      price: 459, coupon: null, promo: null,
      stock: 24, rating: 4.5, reviews: 3610,
      params: { 配列: '87 键', 轴体: '静音红轴', 连接: '有线 / 2.4G / 蓝牙', 电池: '4000mAh' },
      pros: ['办公室用不吵人', '三模切换快'],
      cons: ['键帽是 ABS，用久会打油'],
      forWho: '在开放办公区打字、又想要手感的人',
      tags: ['机械键盘', '静音', '三模', '办公']
    },
    {
      id: 'P20', cat: 'desk', brand: '案头', title: '案头护眼台灯 无频闪 显色 95',
      price: 329, coupon: null, promo: { type: '满 299 减 30' },
      stock: 45, rating: 4.8, reviews: 4127,
      params: { 显色: 'Ra95', 照度: '国 AA 级', 色温: '2700-6500K', 频闪: '无' },
      pros: ['看纸不反光，眼睛不累', '色温能调到很暖'],
      cons: ['底座偏大，占桌面'],
      forWho: '长期看屏幕 / 看纸、晚上要工作的人',
      tags: ['台灯', '护眼', '显色', '桌面']
    },
    {
      id: 'P21', cat: 'desk', brand: '砚边', title: '砚边移动固态硬盘 1TB',
      price: 599, coupon: { type: '满减券', threshold: 800, off: 100 }, promo: null,
      stock: 15, rating: 4.5, reviews: 2408,
      params: { 容量: '1TB', 读取: '1050MB/s', 接口: 'USB 3.2 Gen2', 重量: '38g' },
      pros: ['剪 4K 素材直接在上面剪不卡'],
      cons: ['线材是专用接口，丢了难配'],
      forWho: '剪视频、素材多、要随身带的人',
      tags: ['移动硬盘', 'SSD', '剪辑', '1TB'],
      note: '券门槛 800，单品 599 用不上；要凑单才能到 499'
    },
    {
      id: 'P22', cat: 'desk', brand: '砚边', title: '砚边移动固态硬盘 512GB',
      price: 379, coupon: { type: '满减券', threshold: 300, off: 60 }, promo: null,
      stock: 38, rating: 4.5, reviews: 1902,
      params: { 容量: '512GB', 读取: '1000MB/s', 接口: 'USB 3.2 Gen2', 重量: '36g' },
      pros: ['同系列里最便宜，价格是 1TB 版的六成'],
      cons: ['容量小，4K 素材两小时就满'],
      forWho: '素材不多、主要存文档和照片的人',
      tags: ['移动硬盘', 'SSD', '512GB', '性价比']
    },
    {
      id: 'P23', cat: 'desk', brand: '砚边', title: '砚边氮化镓充电器 65W 双口',
      price: 149, coupon: null, promo: null,
      stock: 320, rating: 4.6, reviews: 12033,
      params: { 功率: '65W', 接口: '2C1A', 协议: 'PD/PPS/QC', 重量: '112g' },
      pros: ['一个头带电脑和手机', '比原装小一圈'],
      cons: ['满功率时有点烫'],
      forWho: '出差只带一个充电头的人',
      tags: ['充电器', '65W', '出差', '氮化镓']
    },

    {
      id: 'P24', cat: 'care', brand: '净野', title: '净野电动牙刷 声波 5 档',
      price: 269, coupon: { type: '满减券', threshold: 200, off: 30 }, promo: null,
      stock: 92, rating: 4.4, reviews: 7745,
      params: { 振动: '38000 次/分', 档位: '5 档', 续航: '45 天', 防水: 'IPX7' },
      pros: ['刷牙力度会提醒，不再刷出血', '续航真的久'],
      cons: ['刷头三个月一换，长期成本不低'],
      forWho: '牙龈容易出血、想改刷牙习惯的人',
      tags: ['电动牙刷', '声波', '长续航']
    },
    {
      id: 'P25', cat: 'care', brand: '净野', title: '净野高速吹风机 11 万转',
      price: 599, coupon: { type: '满减券', threshold: 500, off: 80 }, promo: null,
      stock: 26, rating: 4.7, reviews: 5188,
      params: { 转速: '11 万转/分', 功率: '1600W', 温控: '每秒 100 次', 重量: '390g' },
      pros: ['长发五分钟吹干', '不会越吹越烫'],
      cons: ['声音尖，比普通吹风机吵'],
      forWho: '头发长、每天洗头、嫌吹干慢的人',
      tags: ['吹风机', '高速', '护发', '速干']
    },
    {
      id: 'P26', cat: 'care', brand: '净野', title: '净野筋膜枪 迷你 4 档',
      price: 299, coupon: null, promo: null,
      stock: 60, rating: 4.2, reviews: 2903,
      params: { 档位: '4 档', 振幅: '8mm', 续航: '6 小时', 重量: '420g' },
      pros: ['跑完步放松小腿够用', '放包里不占地方'],
      cons: ['力度比大枪弱，深层肌肉推不动'],
      forWho: '跑步、健身、久坐腰背紧的人',
      tags: ['筋膜枪', '迷你', '运动恢复']
    },
    {
      id: 'P27', cat: 'care', brand: '听岳', title: '听岳智能睡眠耳塞（App 调音）',
      price: 349, coupon: null, promo: null,
      stock: 19, rating: 4.3, reviews: 1560,
      params: { 佩戴: '入耳式', 降噪: '被动 + App 白噪音', 续航: '单次 9 小时', 平台: '安卓全功能；iOS 不支持主动降噪切换' },
      pros: ['侧睡压着也不硌', '白噪音能盖住隔壁说话'],
      cons: ['iOS 上功能被砍一半', 'App 偶尔连不上'],
      forWho: '合租、楼上吵、需要靠声音睡着的人（安卓优先）',
      tags: ['睡眠', '耳塞', '白噪音', '安卓'],
      note: '跨平台限制：iOS 不支持主动降噪切换，推荐时需说明'
    },
    {
      id: 'P28', cat: 'care', brand: '净野', title: '净野冲牙器 便携 3 档',
      price: 199, coupon: null, promo: { type: '满 2 件 9 折' },
      stock: 0, rating: 4.3, reviews: 4410,
      params: { 档位: '3 档', 水箱: '200ml', 续航: '20 天', 防水: 'IPX7' },
      pros: ['牙缝里的东西冲得出来'],
      cons: ['水箱小，冲一次要加两次水'],
      forWho: '戴牙套、牙缝容易塞东西的人',
      tags: ['冲牙器', '便携', '口腔'],
      note: '当前库存 0'
    },
    {
      id: 'P29', cat: 'outdoor', brand: '石阶', title: '石阶露营桌 铝合金折叠',
      price: 459, coupon: { type: '满减券', threshold: 400, off: 50 }, promo: null,
      stock: 11, rating: 4.6, reviews: 872,
      params: { 尺寸: '90×60cm', 承重: '30kg', 重量: '2.8kg', 收纳: '手提箱式' },
      pros: ['桌腿能调，草地也稳'],
      cons: ['2.8kg，走远了扛着累'],
      forWho: '开车露营、摆一桌吃的东西',
      tags: ['露营桌', '折叠', '铝合金']
    },
    {
      id: 'P30', cat: 'audio', brand: '木石', title: '木石便携播放器 M1（支持无损）',
      price: 1099, coupon: null, promo: null,
      stock: 7, rating: 4.4, reviews: 613,
      params: { 存储: '64GB 可扩卡', 格式: 'DSD/FLAC/APE', 续航: '18 小时', 输出: '3.5mm / 4.4mm 平衡' },
      pros: ['不插手机也能听，声音干净', '平衡口推得动大耳机'],
      cons: ['要自己拷歌，没有流媒体', '体积比手机厚'],
      forWho: '有本地无损曲库、想脱离手机听歌的人',
      tags: ['播放器', '无损', 'HiFi', '平衡口']
    }
  ]
};
