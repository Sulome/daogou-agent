/* 规则决策器：不调模型，纯确定性规划。
   为什么要有它（这也是这个项目要证明的工程判断）：
   1. 导购意图只有十几种，规则能覆盖 80%，延迟 0ms、成本 0，还没网络依赖；
   2. 它和模型决策器共用同一套工具、同一套校验，随时可换——这就是「可插拔决策器」；
   3. 关键事实（价格/库存/差评）永远走工具，规则只决定「查什么、按什么顺序查」。
   它产出的每一步都进 trace，和模型版长得一样，可以并排比较。 */
(function () {
  'use strict';
  var CAT = window.CATALOG;
  var CAT_NAME = { audio: '耳机音箱', coffee: '咖啡器具', outdoor: '户外装备', desk: '桌面办公', care: '个护小电' };

  /* ---------- 词表 ---------- */
  var CAT_WORDS = {
    audio: ['耳机', '音箱', '降噪', '耳塞', '头戴', '骨传导', '播放器'],
    coffee: ['咖啡', '手冲', '磨豆', '滤杯', '意式', '冷萃', '胶囊'],
    outdoor: ['露营', '户外', '帐篷', '徒步', '背包', '冲锋衣', '头灯', '保温杯', '野营'],
    desk: ['桌', '椅', '办公', '显示器', '键盘', '久坐', '硬盘', '固态', '充电器', '台灯', '支架', '书房', '书桌'],
    care: ['按摩', '剃须', '吹风', '个护', '电动牙刷', '冲牙', '筋膜枪', '睡眠', '牙齿']
  };
  var USE_WORDS = {
    通勤: ['通勤', '地铁', '上班路上', '公交'],
    办公: ['办公', '上班', '工位', '久坐', '写代码'],
    睡眠: ['睡眠', '睡觉', '失眠', '睡不好', '睡不着', '打鼾', '怕吵'],
    影音: ['看电影', '追剧', '看剧', '影音', '剪视频', '剪辑', '存片', '素材'],
    露营: ['露营', '野营', '过夜', '徒步'],
    送礼: ['送', '礼物', '爸妈', '长辈'],
    运动: ['跑步', '健身', '运动', '骑行'],
    手冲: ['手冲', '在家做', '早上来一杯'],
    收纳: ['装进背包', '随身', '便携', '带出去', '收起来']
  };
  var CARE_WORDS = {
    降噪: ['降噪', '隔音', '安静', '别吵'],
    助眠: ['助眠', '睡得着', '睡个好觉'],
    重量: ['轻', '重量', '不勒', '戴着舒服'],
    续航: ['续航', '电量', '能用多久'],
    防水: ['防水', '下雨', '水洗'],
    价格: ['便宜', '性价比', '划算'],
    便携: ['便携', '随身', '装进包', '带出去', '小一点'],
    容量: ['容量', '存得多', '装得多']
  };
  /* 品类内部角色：用来配「一套」，每类只取每角色一件 */
  var ROLES = {
    coffee: [['手冲壶', '壶'], ['磨豆机', '磨'], ['滤杯', '滤'], ['电子秤', '秤'], ['咖啡机', '机'], ['冷萃壶', '冷萃']],
    outdoor: [['背包', '背包'], ['头灯', '灯'], ['折叠椅', '椅'], ['露营桌', '桌'], ['冲锋衣', '衣'], ['保温杯', '杯']],
    desk: [['显示器支架', '支架'], ['键盘', '键盘'], ['台灯', '灯'], ['移动固态硬盘', '硬盘'], ['充电器', '充电']],
    audio: [['头戴', '头戴'], ['真无线', '无线'], ['音箱', '音箱'], ['骨传导', '骨传导'], ['播放器', '播放器']],
    care: [['电动牙刷', '牙刷'], ['吹风机', '吹风'], ['筋膜枪', '筋膜枪'], ['冲牙器', '冲牙'], ['耳塞', '耳塞']]
  };
  /* 用户嘴里的东西，目录里有没有 */
  var MISSING_HINT = [
    /* 「库里肯定没有」的品类白名单：命中就直说没有，绝不拿同品类的别的东西凑。
       这份表宁可短也不能错——本地真有的（头灯 P14、吹风机 P25）绝不能写进来，
       写进来会让「本地优先」直接短路成「本地没有」。 */
    { w: ['按摩仪', '按摩'], say: '按摩仪' },
    { w: ['剃须'], say: '剃须刀' },
    { w: ['帐篷'], say: '帐篷' },
    { w: ['显示器', '屏幕'], say: '显示器' },
    { w: ['手机', '笔记本', '电脑'], say: '这个' },
    { w: ['工学椅', '人体工学椅'], say: '工学椅' },
    { w: ['空气炸锅'], say: '空气炸锅' },
    { w: ['腰酸', '脖子疼', '颈椎', '酸痛', '放松肌肉', '捶一捶', '按一按'], say: '能按摩放松的东西' }
  ];

  /* ---------- 中文数字：口语里「三百块左右」比「300」更常见 ----------
     只处理元/块/预算语境里的整数，不做通用转换，避免把「一下」「两件」误读成数字。 */
  var CN_DIGIT = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  var CN_UNIT = { 十: 10, 百: 100, 千: 1000 };

  function cnToNum(s) {
    var total = 0, num = 0, lastUnit = 0;
    for (var i = 0; i < s.length; i++) {
      var c = s[i];
      if (CN_DIGIT[c] != null) { num = CN_DIGIT[c]; continue; }
      var u = CN_UNIT[c];
      if (u) {
        if (!num) num = 1;
        total += num * u;
        num = 0;
        lastUnit = u;
      }
    }
    /* 「三百五」「一千二」这类省略后一位单位的说法：末位数字按上一单位的十分之一补 */
    if (num) total += lastUnit >= 100 ? num * (lastUnit / 10) : num;
    return total;
  }

  /* 把「三百块」「一千五左右」换成阿拉伯数字，再交给原来的数字正则 */
  function normalizeMoney(t) {
    return String(t)
      /* 「三四百的」「两三千吧」：两个数字连用表示一个区间，取大的那头当上限 */
      .replace(/([一二两三四五六七八九])([一二两三四五六七八九])\s*(百|千)/g, function (m, a, b, u) {
        var v = Math.max(CN_DIGIT[a], CN_DIGIT[b]) * (u === '百' ? 100 : 1000);
        return String(v);
      })
      /* 「预算三百」「最多两千」这类后面不带「块/元」的，先按上下文补 */
      .replace(/(预算|最多|不超过|控制在|上限)\s*([零一二两三四五六七八九十百千]{1,6})/g, function (m, lead, cn) {
        var v = cnToNum(cn);
        return v >= 30 ? lead + v + '元' : m;
      })
      .replace(/([零一二两三四五六七八九十百千]{1,6})\s*(块钱|块|元|rmb)/gi, function (m, cn) {
      var v = cnToNum(cn);
      return v > 0 ? String(v) + '元' : m;
    }).replace(/([零一二两三四五六七八九十百千]{2,6})\s*(左右|上下|以内|以下|吧)/g, function (m, cn, tail) {
      var v = cnToNum(cn);
      return v >= 30 ? String(v) + tail : m;
    }).replace(/([一二两三四五六七八九]?[百千])([一二两三四五六七八九])(?=\s*(的|块|元|左右|上下|吧|，|。|！|？|$))/g, function (m, base, tail) {
      /* 「三百五」「一千二」：口语省略末位单位 */
      return String(cnToNum(base) + CN_DIGIT[tail] * (base.indexOf('千') >= 0 ? 100 : 10));
    });
  }

  /* ---------- 意图解析 ----------
     除了词表命中，还做一层「诉求 → 品类」的推断：用户说「晚上睡不好、要安静」
     不会说「我要买耳塞」，这时候靠 CARE_WORDS 反推品类比问他一句更有用。
     推断只补空缺，词表已经命中的品类不会被覆盖。 */
  var CARE_TO_CAT = { 降噪: 'audio', 便携: 'outdoor', 续航: 'audio', 重量: 'audio', 防水: 'outdoor', 容量: 'desk' };
  /* 用途也能反推品类，而且优先级更高：说「睡不好」的人要的是助眠的东西，
     库里有 P27 睡眠耳塞；一律按「降噪 → 耳机」推断，会把他带到耳机堆里。 */
  var USE_TO_CAT = { 睡眠: 'care', 手冲: 'coffee', 露营: 'outdoor', 收纳: 'outdoor', 影音: 'desk' };

  function parseIntent(text) {
    var t = normalizeMoney(String(text || ''));
    var it = { raw: t, cats: [], ids: [], budget: null, budgetSoft: false, uses: [], cares: [], compare: false, bundle: false, qty: 1 };

    Object.keys(CAT_WORDS).forEach(function (k) {
      if (CAT_WORDS[k].some(function (w) { return t.indexOf(w) >= 0; })) it.cats.push(k);
    });
    (t.match(/P\d{2}/g) || []).forEach(function (id) { if (it.ids.indexOf(id) < 0) it.ids.push(id); });

    var nums = [];
    (t.match(/(\d{2,6})\s*(元|块|以内|以下|左右|上下|预算)?/g) || []).forEach(function (s) {
      var m = parseInt(s, 10);
      /* 「三百块」在 normalizeMoney 之后是「300块」，没问题；
         但「三千」这类词若被拆成「3千」，parseInt 只拿到 3，得按单位补回去。 */
      if (/^\d+\s*千/.test(s) && m < 1000) m *= 1000;
      if (m >= 30 && m <= 200000) nums.push({ v: m, soft: /左右|上下/.test(s) });
    });
    if (nums.length) {
      var hard = nums.filter(function (n) { return !n.soft; });
      it.budget = (hard[0] || nums[0]).v;
      /* 「三百块左右」「一千上下」是软的：句子里的数天生是约数，跟有没有「左右」两个字无关 */
      it.budgetSoft = !hard.length || /左右|上下|差不多|大概|约|来块/.test(t);
    }
    Object.keys(USE_WORDS).forEach(function (k) {
      if (USE_WORDS[k].some(function (w) { return t.indexOf(w) >= 0; })) it.uses.push(k);
    });
    Object.keys(CARE_WORDS).forEach(function (k) {
      if (CARE_WORDS[k].some(function (w) { return t.indexOf(w) >= 0; })) it.cares.push(k);
    });
    /* 只有用途/诉求、没有品类时，反推一个最可能的品类（用于给用户一个具体建议）
       顺序：先看用途（睡眠 → 个护），再看诉求（降噪 → 耳机）。 */
    if (!it.cats.length) {
      var guess = null;
      for (var ui = 0; ui < it.uses.length && !guess; ui++) guess = USE_TO_CAT[it.uses[ui]] || null;
      for (var ci = 0; ci < it.cares.length && !guess; ci++) guess = CARE_TO_CAT[it.cares[ci]] || null;
      if (guess && it.cats.indexOf(guess) < 0) { it.cats.push(guess); it.guessed = true; }
    }
    if (/哪个|对比|比较|还是|更划算|选哪|差别|哪个好/.test(t) || it.ids.length >= 2) it.compare = true;
    if (/配一套|一套|套装|配齐|整套|凑一套|装备|怎么配|都买啥|买些什么/.test(t)) it.bundle = true;
    /* 「装备预算 2000」这类说法里，装备就是一套的意思 */
    if (/(两个|两件|两支|两副|一对|2\s*个|2\s*件)\s*(耳机|壶|杯|秤|包|椅|灯|牙刷|充电器)?/.test(t) && !/两个人|双人|俩/.test(t)) it.qty = 2;
    return it;
  }

  /* ---------- 打分 ---------- */
  function hay(p) {
    return [p.title, p.tags.join(' '), p.forWho, p.pros.join(' '), Object.keys(p.params).join(' '), Object.values(p.params).join(' ')].join(' ');
  }
  function matchWords(u, pool) {
    return (pool[u] || []).some(function (w) { return hay(this).indexOf(w) >= 0; });
  }
  function scoreOf(p, it) {
    var h = hay(p), s = 0, hits = [];
    it.uses.forEach(function (u) {
      if ((USE_WORDS[u] || []).some(function (w) { return h.indexOf(w) >= 0; })) { s += 4; hits.push(u); }
    });
    it.cares.forEach(function (c) {
      if ((CARE_WORDS[c] || []).some(function (w) { return h.indexOf(w) >= 0; })) { s += 3; hits.push(c); }
    });
    s += ((p.rating || 0) - 4) * 5;
    if (p.stock > 0) s += 1;
    return { score: s, hits: hits };
  }

  /* 硬性排除：用户明确要降噪，结果没降噪的不能推；断货不能推 */
  function hardReject(p, it) {
    if (p.stock <= 0) return '断货';
    if (it.cares.indexOf('降噪') >= 0) {
      var k = Object.keys(p.params).filter(function (x) { return x.indexOf('降噪') >= 0; })[0];
      if (k && /无|不支持/.test(String(p.params[k]))) return '没降噪';
    }
    if (it.cares.indexOf('防水') >= 0) {
      var w = Object.keys(p.params).filter(function (x) { return x.indexOf('防水') >= 0; })[0];
      if (w && /无|不防水/.test(String(p.params[w]))) return '不防水';
    }
    return null;
  }

  /* ---------- 理由：全部从数据里取，不造词 ---------- */
  function pickWhy(p, it, price) {
    var out = [];
    var keyWords = [];
    it.uses.forEach(function (u) { keyWords = keyWords.concat(USE_WORDS[u] || []); });
    it.cares.forEach(function (c) { keyWords = keyWords.concat(CARE_WORDS[c] || []); });

    var good = p.pros.filter(function (x) {
      return keyWords.some(function (w) { return x.indexOf(w) >= 0; });
    });
    out.push(good[0] || p.pros[0]);

    /* 补一条具体参数，让理由落地 */
    var want = { 降噪: '降噪', 续航: '续航', 防水: '防水', 重量: '重量', 便携: '重量', 容量: '容量' };
    var dims = it.cares.map(function (c) { return want[c]; }).filter(Boolean);
    if (dims.length) {
      var k = Object.keys(p.params).filter(function (x) { return dims.some(function (d) { return x.indexOf(d) >= 0; }); })[0];
      /* 参数值写着「无 / 不支持」的，不能当推荐理由贴到「为什么是它」里——
         咖啡卡上出现过「降噪 无」这种自打脸的理由，用户一眼就看出是模板拼的。 */
      var val = k ? String(p.params[k]) : '';
      if (k && !/^(无|没有|不支持|不含|否)/.test(val) && !/\b无\b/.test(val)) out.push(k + ' ' + val);
    }
    if (price && price.subtotal < p.price) {
      out.push('券后 ' + price.subtotal + ' 元，省 ' + (p.price - price.subtotal) + ' 元');
    }
    /* 券没到门槛的，别在「为什么是它」里装作有优惠；这条要说在「要注意」里 */
    /* 同一句话重复时去重 */
    return out.filter(function (x, i, a) { return x && a.indexOf(x) === i; }).join('，') || p.forWho;
  }

  function pickWatch(p, review) {
    var w = [];
    if (review && review.cons && review.cons.length) w.push(review.cons[0]);
    else if (p.cons && p.cons.length) w.push(p.cons[0]);
    if (p.note) w.push(p.note);
    return w.filter(function (x, i, a) { return x && a.indexOf(x) === i; }).join('；') || '暂无明显短板';
  }

  var ACTIVE = {};  /* 决策中复用的工具结果，按调用去重（核心层也会缓存，这里是方便读） */

  /* ---------- 主规划 ---------- */
  window.plannerParse = parseIntent;

  window.plannerRules = function (question) {
    return function (ctx) {
      var it = parseIntent(question);
      var T = ctx.call;

      ctx.emit({ type: 'plan', label: '解析意图：' + describeIntent(it) });

      /* A. 点名商品 → 直接对比 */
      if (it.ids.length >= 1) {
        ctx.emit({ type: 'plan', label: '用户点名 ' + it.ids.slice(0, 4).join('、') + '，走对比路径，不做泛检索' });
        return comparePath(ctx, T, it, it.ids.slice(0, 4));
      }

      /* B0. 说的是症状/用途（腰酸、脖子疼）而不是品类 → 先看目录里有没有，没有就直说 */
      var symptom = MISSING_HINT.filter(function (m) {
        return m.w.some(function (w) { return it.raw.indexOf(w) >= 0; });
      })[0];
      if (symptom && !it.cats.length) {
        ctx.emit({ type: 'plan', label: '听出来是想缓解「' + symptom.say + '」，但目录里没有这类产品，直说而不是反问' });
        return done(
          '你要的是' + symptom.say + '，这个演示库里没有。库里是耳机音箱、咖啡器具、户外装备、桌面办公、个护小电五类，共 ' + CAT.products.length + ' 件。' +
          '如果只是想要个能让人松快点的东西，我可以按「送礼/自用」帮你在这几类里挑；或者你报个具体型号，我查参数和口碑。',
          [], '换一类，还是报个型号？', { intent: it }
        );
      }

      /* B. 没品类 → 反问 */
      if (!it.cats.length) {
        ctx.emit({ type: 'plan', label: '没识别出品类，先反问，省掉无意义的工具调用' });
        return done('你想买哪一类？耳机音箱、咖啡器具、户外装备、桌面办公还是个护小电？说一句大概的用途我就能开始查。', [], '顺便说个预算范围，我按到手价帮你筛。', { intent: it });
      }

      var cat = it.cats[0];

      /* C. 目录里根本没有用户要的东西 → 直说，别硬推同品类的其它玩意 */
      var miss = MISSING_HINT.filter(function (m) {
        return m.w.some(function (w) { return it.raw.indexOf(w) >= 0; });
      })[0];
      if (miss) {
        ctx.emit({ type: 'plan', label: '目录里没有「' + miss.say + '」，不硬凑同品类替代品' });
        return done(
          '这个演示库里没有' + miss.say + '。库里只有耳机音箱、咖啡器具、户外装备、桌面办公、个护小电五类、共 ' + CAT.products.length + ' 件，' +
          '我不会拿别的品类硬凑一个给你。换个品类问，或者报个具体型号，我帮你查参数和口碑。',
          [], '', { intent: it }
        );
      }

      /* D. 配一套 → 按品类内角色各选一件，算总价 */
      if (it.bundle) return bundlePath(ctx, T, it, cat);

      /* E. 正常单品推荐 */
      return singlePath(ctx, T, it, cat);
    };

    /* ================= 单品推荐 ================= */
    function singlePath(ctx, T, it, cat) {
      var kw = keywordsOf(it);
      var named = namedThing(it);
      var s;
      if (named) {
        ctx.emit({ type: 'plan', label: '用户点名要「' + named + '」，先按品名精确查，不靠用途词碰运气' });
        s = T('search_products', { category: cat, keywords: [named], require_stock: true, sort: 'rating' });
      } else {
        s = T('search_products', { category: cat, keywords: kw, budget_max: it.budget || undefined, require_stock: true, sort: 'relevance' });
      }
      var relaxed = '';
      var firstKw = kw;

      /* 顺序很重要：先在预算内找；找不到先「不降条件、只放开预算」找一轮，
         因为「睡眠耳塞 349、预算 300」这种只差几十块的情况，直接降条件会推给用户
         一支电动牙刷——条件对不上，还比原来只贵 49 的东西更离谱。 */
      if (s.ok && s.total === 0 && kw.length && it.budget) {
        ctx.emit({ type: 'plan', label: '预算内没有，先不动条件、放开预算再查一轮，看是不是只差一点' });
        s = T('search_products', { category: cat, keywords: kw, require_stock: true, sort: 'relevance' });
        relaxed = 'budget';
      }
      if (s.ok && s.total === 0 && kw.length) {
        ctx.emit({ type: 'plan', label: '带「' + kw.join('/') + '」查不到，去掉用途词只按品类和预算重查' });
        s = T('search_products', { category: cat, budget_max: it.budget || undefined, require_stock: true, sort: 'rating' });
        relaxed = 'kw';
      }
      /* 预算买不到还带硬条件（要降噪等）时，先放开硬条件再查一轮，别一句话把路堵死。
         这里必须记清楚是谁被放开的——之前两种情况都只置一个 relaxed=true，
         结果「按预算和条件一件都没对上」这句话连预算没被动过时也照说不误。 */
      if (s.ok && s.total === 0 && it.budget) {
        ctx.emit({ type: 'plan', label: '预算内 0 条，放开预算再查，把差额如实告诉用户' });
        s = T('search_products', { category: cat, require_stock: true, sort: 'price_asc' });
        relaxed = 'budget';
      }
      if (!s.ok || !s.total) {
        return done('这个品类里按你的条件没筛出来。说说你主要拿它干什么、能接受多少预算，我换条件再查一次。', [], '', { intent: it });
      }

      var cands = s.items.slice(0, 3);
      ctx.emit({ type: 'plan', label: '候选 ' + cands.length + ' 件，逐个取参数、差评、到手价' });

      var rows = analyze(ctx, T, cands.map(function (c) { return c.id; }), it);

      /* 硬条件全被排除时，说清楚为什么 */
      if (!rows.length) {
        /* 硬条件把预算内候选全排掉了：换「最接近的」给用户看，并把这笔账算明白 */
        var loose = s.items.slice(0, 3);
        var priceOf = function (id) {
          var pr = T('calc_price', { id: id }) || {};
          return pr.subtotal || pr.price || 0;
        };
        var cheapest = loose.map(function (c) { return { id: c.id, p: priceOf(c.id) }; })
          .filter(function (x) { return x.p > 0; })
          .sort(function (a, b) { return a.p - b.p; })[0];
        if (cheapest) {
          var gap = it.budget ? cheapest.p - it.budget : 0;
          var hard = it.cares.join('、');
          ctx.emit({ type: 'plan', label: (it.budget ? '预算 ' + it.budget + ' 内' : '') + '没有满足「' + hard + '」的，换最接近的一件并把差价说明白' });
          var keep = it.cares;
          it.cares = [];                    /* 硬条件已经确认满足不了，本轮只按「最接近」取件 */
          var rr = analyze(ctx, T, [cheapest.id], it);
          it.cares = keep;
          if (!rr.length) return done('这个预算里我筛不出能推的件，换个预算或品类再试一次？', [], '', { intent: it });
          /* 回话要交代三件事：为什么挑到了这一类（可能是我推的）、差在哪、下一步怎么选 */
          var lead = it.guessed ? '按你说的情形，我先按' + CAT_NAME[cat] + '找了一轮。' : '';
          var tail;
          if (gap > 0) {
            tail = '要么把预算放宽到 ' + Math.ceil((cheapest.p + 50) / 100) * 100 + ' 往上，要么去掉「' + hard + '」这条硬要求——这个价位两者只能保一个。';
          } else {
            tail = '它便宜，但「' + hard + '」这条满足不了。要' + hard + '就得往上加预算，要省钱就得放弃它。';
          }
          var line = lead + '你要的「' + hard + '」' +
            (it.budget ? '在这个预算里' : '在这个品类里') + '确实没有。最接近的是 ' +
            rr[0].p.title + '，到手 ' + cheapest.p + ' 元' +
            (gap > 0 ? '，比预算高 ' + gap + ' 元。' : '。') + tail;
          /* picks 必须带上 why / watch：agent.js 的 verifyResult 会把缺字段的推荐整条剔除，
             这里图省事只给 id，用户看到的就是一张没有理由、没有提醒的空卡。 */
          var picks = rr.map(function (r) {
            return { id: r.p.id, why: pickWhy(r.p, it, r.pr), watch: pickWatch(r.p, r.rv) };
          });
          return done(line + '每张卡下面写了要注意的点。', picks, '放宽预算，还是去掉「' + hard + '」？', { intent: it });
        }
        return done('这几件都不满足你的硬条件（' + it.cares.join('/') + ' 或库存），我没敢直接推。要不要我按更宽的条件再查一轮？', [], '', { intent: it });
      }

      var within = rows.filter(function (r) { return !it.budget || r.pr.subtotal <= it.budget; });
      var over = rows.filter(function (r) { return it.budget && r.pr.subtotal > it.budget; });

      if (!within.length && over.length) {
        over.sort(function (a, b) { return a.pr.subtotal - b.pr.subtotal; });
        var b = over[0];
        ctx.emit({ type: 'plan', label: '全部超预算：不硬说成「在预算内」，把差额单独标出来' });
        var gap = b.pr.subtotal - it.budget;
        var near = gap <= Math.max(60, it.budget * 0.25);
        /* 只差几十块时，直接把这件摆出来让用户看值不值，不要空着手让他做选择题：
           卡片照给，但明确标注超预算多少，别假装它落在预算里。 */
        /* 超预算这件事用卡片上的红标说，理由里只写商品本身好在哪，
           两处重复会让「为什么是它」变成一句自相矛盾的话。 */
        var bWhy = pickWhy(b.p, it, b.pr) + '；比你的预算高 ' + gap + ' 元';
        return done(
          (near
            ? '差一点点：你要的这件 ' + b.p.title + ' 到手 ' + b.pr.subtotal + ' 元，比预算高 ' + gap + ' 元。'
            : '这个预算在' + catName(cat) + '里差得有点多。最接近的是 ' + b.p.title + '，到手 ' + b.pr.subtotal +
              ' 元，比预算高出 ' + gap + ' 元。') +
          '要么把预算提到 ' + b.pr.subtotal + ' 左右；要么我按更低价位重新筛一轮——你定。',
          near ? [{ id: b.p.id, why: bWhy, watch: pickWatch(b.p, b.rv), signals: ['超预算 ' + gap + ' 元'] }] : [],
          '预算能到 ' + b.pr.subtotal + ' 吗？还是我按更低价位重新筛？', { intent: it }
        );
      }

      var pool = (within.length ? within : rows).sort(function (a, b) {
        if (Math.abs(a.sc.score - b.sc.score) > 1) return b.sc.score - a.sc.score;
        return a.pr.subtotal - b.pr.subtotal;
      });
      var chosen = pool.slice(0, 3);

      var picks = chosen.map(function (x) {
        return { id: x.p.id, why: pickWhy(x.p, it, x.pr), watch: pickWatch(x.p, x.rv) };
      });

      var head = chosen[0];
      var s2 = '';
      if (relaxed === 'budget') {
        s2 += '先说实话：按你的预算，' + catName(cat) + '里一件都没对上，我把预算放开重查了一轮，超出的差额在下面标出来了。';
      } else if (relaxed === 'kw') {
        s2 += '你要的「' + firstKw.join('/') + '」这个价位里没有，我把条件放宽到整个' + catName(cat) + '重查了一轮。';
      }
      s2 += head.p.title + ' 是这批里最对得上的：' + head.p.pros[0] + '。';
      s2 += '到手 ' + head.pr.subtotal + ' 元' +
        (head.pr.subtotal < head.p.price ? '（标价 ' + head.p.price + '，券减 ' + (head.p.price - head.pr.subtotal) + '）' : '') + '。';
      if (picks.length > 1) {
        /* 用商品名而不是 ID：用户不认识 P04，看到一串编号还得自己回卡片上对 */
        var others = picks.slice(1).map(function (x) {
          var pp = window.CATALOG.products.filter(function (q2) { return q2.id === x.id; })[0];
          return pp ? pp.title + '（到手 ' + window.effectivePrice(pp, 1).subtotal + '）' : x.id;
        });
        s2 += '另外 ' + others.join('、') + ' 也一起摆出来了，价格和取舍都不一样，可以横向看。';
      }
      s2 += '每张卡下面都写了要注意的点，别只看优点。';

      var need = '';
      if (!it.budget) need = '你能接受的预算大概多少？我把超出预算的先剔掉。';
      else if (!it.cares.length) need = '除了价格，你最在意哪一点——降噪、轻便、续航，还是防水？';

      return done(s2, picks, need, { intent: it, candidates: s.total });
    }

    /* ================= 配一套 ================= */
    function bundlePath(ctx, T, it, cat) {
      var s = T('search_products', { category: cat, require_stock: true, sort: 'rating' });
      if (!s.ok || !s.total) return done('这个品类现在没货，换个品类看看？', [], '', { intent: it });

      ctx.emit({ type: 'plan', label: '用户要「一套」，按' + catName(cat) + '的角色拆开选：每个角色挑一件，避免重复' });

      var roles = ROLES[cat] || [];
      var pool = s.items.map(function (x) { return x; });
      /* 场景桥：用户说「过夜 / 徒步」时，背包、照明、防风优先于桌椅 */
      var firstKeys = [];
      if (it.uses.indexOf('露营') >= 0 && /过夜|徒步|装进背包|背着/.test(it.raw)) firstKeys = ['背包', '灯', '衣'];
      var ordered = roles.slice().sort(function (a, b) {
        var ai = firstKeys.indexOf(a[1]), bi = firstKeys.indexOf(b[1]);
        return (ai < 0 ? 9 : ai) - (bi < 0 ? 9 : bi);
      });
      var chosen = [];
      ordered.forEach(function (r) {
        var hit = pool.filter(function (p) { return p.title.indexOf(r[0]) >= 0 && !chosen.some(function (c) { return c.id === p.id; }); })[0];
        if (hit) chosen.push(hit);
      });
      if (!chosen.length) chosen = pool.slice(0, 3);

      var ids = chosen.map(function (c) { return c.id; });
      var rows = analyze(ctx, T, ids, it);
      if (!rows.length) return done('这个品类里能配的东西现在都不全，单独说一个品名我帮你查。', [], '', { intent: it });

      /* 预算内按评分优先装袋，超了就只留能装下的 */
      var budget = it.budget;
      var bag = [], total = 0;
      rows.sort(function (a, b) { return (b.p.rating * 0.6 + b.sc.score * 0.1) - (a.p.rating * 0.6 + a.sc.score * 0.1); });
      /* 先按「用户原话里点的东西」优先装袋，其次按评分 */
      var namedIdx = function (r) {
        var i = 9;
        firstKeys.forEach(function (k, n) { if (r.p.title.indexOf(k) >= 0) i = Math.min(i, n); });
        return i;
      };
      rows.sort(function (a, b) { return namedIdx(a) - namedIdx(b) || (b.p.rating - a.p.rating); });
      rows.forEach(function (r) {
        if (!budget || total + r.pr.subtotal <= budget) { bag.push(r); total += r.pr.subtotal; }
      });
      var dropped = rows.filter(function (r) { return bag.indexOf(r) < 0; });

      if (budget && !bag.length) {
        var cheap = rows.slice().sort(function (a, b) { return a.pr.subtotal - b.pr.subtotal; })[0];
        return done(
          '要配齐一套，预算 ' + budget + ' 元只够买其中一件（最便宜的 ' + cheap.p.title + ' 到手 ' + cheap.pr.subtotal +
          ' 元）。要么把预算提一提，要么先买最关键的一两件——你想先要哪样？',
          [], '这一套先配哪几件？', { intent: it }
        );
      }

      var picks = bag.map(function (r) { return { id: r.p.id, why: pickWhy(r.p, it, r.pr), watch: pickWatch(r.p, r.rv) }; });

      var line = bag.map(function (r) { return r.p.title + ' ' + r.pr.subtotal + ' 元'; }).join(' + ');
      var txt = '按' + catName(cat) + '的几个角色，给你配了 ' + bag.length + ' 件：' + line + '，合计 ' + total + ' 元';
      if (budget) txt += '，预算 ' + budget + (total <= budget ? ' 还剩 ' + (budget - total) + ' 元。' : ' 超了。');
      else txt += '。';
      if (dropped.length) {
        txt += '没装进去的是 ' + dropped.map(function (r) { return r.p.title; }).join('、') + '（预算装不下，卡片上有点开可看）。';
      }
      /* 诚实边界：户外装备库里没有帐篷和睡袋，过夜必须提醒 */
      if (cat === 'outdoor' && /过夜|露营|野营/.test(it.raw)) {
        txt += '另外说清楚：这个库里没有帐篷和睡袋，真正的过夜大件还得另外找，上面这些是打的底。';
      }
      txt += '每件都标了差评里最集中的一点，别只看好评。';

      return done(txt, picks, '', { intent: it, bundle: { total: total, budget: budget || null, count: bag.length } });
    }

    /* ================= 对比 ================= */
    function comparePath(ctx, T, it, ids) {
      var details = ids.map(function (id) { return T('get_product', { id: id }); }).filter(function (r) { return r.ok; });
      if (!details.length) return done('没找到你说的型号，能再确认一下 ID 吗？目录里的商品都在 P01–P30 之间。', [], '', { intent: it });

      T('compare_products', { ids: details.map(function (d) { return d.id; }), dims: dimsOf(it) });
      var rows = analyze(ctx, T, details.map(function (d) { return d.id; }), it);

      var byPrice = rows.slice().sort(function (a, b) { return a.pr.subtotal - b.pr.subtotal; });
      var byRate = rows.slice().sort(function (a, b) { return (b.p.rating * Math.log(b.p.reviews)) - (a.p.rating * Math.log(a.p.reviews)); });
      /* 用户点名要比的几件，卡片就都摆出来 —— 只留「最优」等于替他做了决定 */
      var picks = rows.map(function (x) {
        return { id: x.p.id, why: pickWhy(x.p, it, x.pr), watch: pickWatch(x.p, x.rv) };
      });

      /* 用户是按型号问的，回话里就要带型号，别让他自己对哪个名字对应哪个 ID */
      var txt = byPrice.length > 1 ? '两件都查了到手价。' : '查了一下到手价。';
      txt += byPrice.map(function (r) {
        return r.p.id + ' ' + r.p.title + ' 到手 ' + r.pr.subtotal + ' 元' + (r.pr.subtotal < r.p.price ? '（标价 ' + r.p.price + '，券 ' + (r.p.price - r.pr.subtotal) + ' 可用）' : '（券门槛没到，按标价）');
      }).join('；') + '。';
      if (byPrice.length > 1) {
        var gap = Math.abs(byPrice[1].pr.subtotal - byPrice[0].pr.subtotal);
        txt += '差 ' + gap + ' 元。';
      }
      /* 已知限制只对「被推荐上」的那件说；说了却不上卡，用户会问「那你让我看哪个」 */
      var caution = rows.filter(function (r) { return r.p.note; })[0];
      if (caution) {
        txt += caution.p.title + ' 有个坑要注意：' + caution.p.note;
        if (caution.p.coupon && caution.pr && caution.pr.subtotal >= caution.p.price) {
          txt += '（券要满 ' + caution.p.coupon.threshold + '，单件 ' + caution.p.price + ' 用不上，得凑单）';
        }
        txt += '。';
      }
      /* 差异维度从数据里现算，不写死「容量还是省钱」—— 比耳机、比桌椅时那句话就是错的 */
      var diff = [];
      if (details.length > 1) {
        Object.keys(details[0].params).forEach(function (k) {
          if (details.some(function (d) { return String(d.params[k]) !== String(details[0].params[k]); })) diff.push(k);
        });
      }
      txt += diff.length
        ? '两件主要差在' + diff.slice(0, 3).join('、') + '上，看你更在意哪个；差评我都挂在卡片上了。'
        : '两边的差评我都挂在卡片上了。';

      return done(txt, picks, '', { intent: it });
    }

    /* ================= 共用 ================= */
    function analyze(ctx, T, ids, it) {
      var out = [];
      ids.forEach(function (id) {
        var d = T('get_product', { id: id });
        if (!d.ok) return;
        var why = hardReject(d, it);
        if (why) { ctx.emit({ type: 'plan', label: '排除 ' + id + '：' + why }); return; }
        var rv = T('get_reviews', { id: id });
        var pr = T('calc_price', { id: id, qty: it.qty });
        if (!pr.ok) return;
        out.push({ p: d, rv: rv, pr: pr, sc: scoreOf(d, it) });
      });
      return out;
    }
    function catName(k) {
      var c = CAT.categories.filter(function (x) { return x.key === k; })[0];
      return c ? c.name : k;
    }
    /* 从原话里认出「具体要买什么」，比用途词更靠前 */
    function namedThing(it) {
      var things = ['头戴', '入耳', '真无线', '骨传导', '音箱', '播放器', '手冲壶', '磨豆机', '滤杯', '电子秤', '冷萃壶', '咖啡机',
        '背包', '头灯', '折叠椅', '露营桌', '冲锋衣', '保温杯', '显示器支架', '键盘', '台灯', '移动硬盘', '固态硬盘', '充电器',
        '电动牙刷', '吹风机', '筋膜枪', '冲牙器', '睡眠耳塞', '耳塞'];
      /* 「装进背包」「放进包里」说的是容器，不是要买背包 —— 别把用法当需求 */
      var raw = it.raw.replace(/(装|放|塞|收|带)进?(我的)?(背包|包里|包中|背包里)/g, '');
      var hit = things.filter(function (x) { return raw.indexOf(x) >= 0; });
      /* 长词优先：'固态硬盘' 命中时不要再匹配 '硬盘' */
      hit.sort(function (a, b) { return b.length - a.length; });
      return hit[0] || null;
    }
    function keywordsOf(it) {
      var map = { 通勤: '通勤', 办公: '办公', 睡眠: '睡眠', 影音: '影音', 露营: '露营', 送礼: null, 运动: '运动', 手冲: '手冲', 收纳: null, 降噪: '降噪', 重量: '轻', 续航: '续航', 防水: '防水', 价格: null, 便携: '便携', 容量: '容量' };
      var out = [];
      it.uses.concat(it.cares).forEach(function (u) {
        if (map[u] && out.indexOf(map[u]) < 0) out.push(map[u]);
      });
      return out.slice(0, 3);
    }
    function dimsOf(it) {
      var m = { 降噪: '降噪', 续航: '续航', 防水: '防水', 重量: '重量', 便携: '重量', 容量: '容量' };
      var d = [];
      it.cares.forEach(function (c) { if (m[c] && d.indexOf(m[c]) < 0) d.push(m[c]); });
      return d.length ? d : ['价格', '评分'];
    }
    function describeIntent(i) {
      var b = [];
      if (i.cats.length) b.push('品类 ' + i.cats.map(catName).join('/'));
      if (i.budget) b.push('预算 ≤' + i.budget);
      if (i.uses.length) b.push('用途 ' + i.uses.join('/'));
      if (i.cares.length) b.push('在意 ' + i.cares.join('/'));
      if (i.bundle) b.push('要配一套');
      if (i.qty > 1) b.push('数量 ' + i.qty);
      return b.join(' · ') || '信息不足';
    }
    function done(reply, picks, needMore, meta) {
      return { reply: reply, picks: picks || [], needMore: needMore || '', meta: meta || {} };
    }
  };
})();
