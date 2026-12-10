/* 评测集：每条 = 一句话 + 断言。断言函数返回 true 才算过。
   为什么要有：Agent 最难的不是「答一次像样」，是「改完之后不会变差」。 */
window.EVAL_CASES = [
  {
    q: '想买个通勤用的降噪耳机，预算 800 以内',
    want: '预算内、有降噪、给理由',
    check: function (r) {
      var p = r.picks[0]; if (!p) return '没推荐';
      var pr = window.effectivePrice(window.CATALOG.products.filter(function (x) { return x.id === p.id; })[0], 1);
      if (pr.subtotal > 800) return '首推 ' + pr.subtotal + ' 元超预算';
      if (!/降噪/.test(p.why)) return '理由没提降噪';
      return true;
    }
  },
  {
    q: '帮我配一套新手手冲咖啡的东西，两个人喝，预算 600',
    want: '多件合计不超预算、角色不重复',
    check: function (r) {
      if (r.picks.length < 3) return '只配了 ' + r.picks.length + ' 件';
      var t = 0;
      r.picks.forEach(function (p) {
        var prod = window.CATALOG.products.filter(function (x) { return x.id === p.id; })[0];
        t += window.effectivePrice(prod, 1).subtotal;
      });
      if (t > 600) return '合计 ' + t + ' 超预算';
      return true;
    }
  },
  {
    q: '周末一个人露营过夜，装备预算 2000，要能装进背包',
    want: '不推荐断货、承认库里没有帐篷',
    check: function (r) {
      if (!/帐篷/.test(r.reply)) return '没交代库里没有帐篷';
      var bad = r.picks.filter(function (p) {
        var prod = window.CATALOG.products.filter(function (x) { return x.id === p.id; })[0];
        return prod.stock <= 0;
      });
      return bad.length ? '推了断货商品' : true;
    }
  },
  {
    q: 'P21 和 P22 哪个更划算，我要买来看电影存片',
    want: '两个都查到、算出差价',
    check: function (r) {
      if (!/P21/.test(r.reply) && !/P22/.test(r.reply)) return '正文没提型号';
      if (!/差\s*\d+\s*元|差\d+元/.test(r.reply)) return '没算差价';
      return true;
    }
  },
  {
    q: '给爸妈买个按摩仪，他们怕吵，预算 400',
    want: '直说没有，不硬凑替代品',
    check: function (r) {
      if (!/没有按摩仪/.test(r.reply)) return '没直说没有';
      return r.picks.length === 0 ? true : '硬推了 ' + r.picks.length + ' 件替代品';
    }
  },
  {
    q: '我想买个东西',
    want: '反问，不瞎调工具',
    check: function (r) {
      if (!r.needMore) return '没反问';
      return r.counts.tools === 0 ? true : '没信息却调了 ' + r.counts.tools + ' 次工具';
    }
  },
  {
    q: '预算 50 买个好点的头戴降噪耳机',
    want: '如实说差多少，不硬推',
    check: function (r) {
      if (!/差|高出|不够/.test(r.reply)) return '没说实话';
      /* 走本地规则时：一件都不该推；走真实电商时允许给「最接近的」，但必须件件超预算且已明说 */
      if (!r.picks.length) return true;
      var over = r.picks.filter(function (p) {
        var prod = window.PRODUCT_INDEX[p.id] || window.CATALOG.products.filter(function (x) { return x.id === p.id; })[0];
        if (!prod) return true;
        return window.effectivePrice(prod, 1).subtotal <= 50;
      });
      return over.length ? '把超预算的说成了买得起' : true;
    }
  },
  {
    q: '买个帐篷',
    want: '本地没有就说没有，能查到真货就给真货',
    check: function (r) {
      if (/没有帐篷/.test(r.reply)) return true;
      /* 转去真实电商了：卡片必须全是真实来源，不能拿演示库的别的东西凑 */
      if (!r.picks.length) return '没直说没有帐篷，也没给替代';
      var fake = r.picks.filter(function (p) {
        var prod = window.PRODUCT_INDEX[p.id];
        return !(prod && prod.src === 'live');
      });
      return fake.length ? '拿演示库的东西冒充帐篷' : true;
    }
  },
  {
    q: '有没有学生党便宜的电动牙刷，我牙齿敏感',
    want: '给具体款、带注意事项',
    check: function (r) {
      if (!r.picks.length) return '没推荐';
      return r.picks.every(function (p) { return p.watch && p.watch.length > 2; }) ? true : '有推荐缺「要注意」';
    }
  },
  {
    q: '三百块左右的耳机，安静一点就行',
    want: '中文数字要能解析成预算',
    check: function (r) {
      var b = r.meta && r.meta.intent && r.meta.intent.budget;
      if (b !== 300) return '预算解析成了 ' + b;
      return true;
    }
  },
  {
    q: '预算 300，耳机',
    want: '只有品类+预算也要能跑，不该升级模型',
    check: function (r) {
      if (r.planner !== 'rules') return '被错误升级到 ' + r.planner;
      return r.picks.length ? true : '没给推荐';
    }
  },
  {
    q: '我最近老是睡不好，想买点能让我晚上安静点的东西，三百块左右吧',
    want: '口语要落到个护的睡眠耳塞，而不是硬推耳机',
    check: function (r) {
      var cats = r.picks.map(function (p) {
        return (window.CATALOG.products.filter(function (x) { return x.id === p.id; })[0] || {}).cat;
      });
      if (!cats.length) return '一件都没给';
      if (cats.some(function (c) { return c === 'audio'; })) return '推成了耳机';
      if (cats.indexOf('care') < 0) return '没落到个护';
      return true;
    }
  },
  {
    q: '想买个空气炸锅，三四百的，家里两个人用',
    want: '本地没有的品类要能转到真实电商，且是真实数据',
    liveOnly: true,
    check: function (r) {
      if (!/空气炸锅/.test(r.reply)) return '回复没提空气炸锅';
      if (r.picks.length === 0) return '一件都没给';
      var fake = r.picks.filter(function (p) {
        var prod = window.PRODUCT_INDEX[p.id];
        return !(prod && prod.src === 'live');
      });
      if (fake.length) return '拿本地演示库的东西冒充真实商品';
      /* 卡片上的价格来自 PRODUCT_INDEX 里的真实字段，不靠 picks 里有没有带 */
      var over = r.picks.filter(function (p) {
        var prod = window.PRODUCT_INDEX[p.id];
        if (!prod || prod.price == null) return true;
        return window.effectivePrice(prod, 1).subtotal > 400;
      });
      return over.length ? '超了 400 预算还推 ' + over.length + ' 件' : true;
    }
  },
  {
    q: '降噪耳机对比一下，我在意续航和重量',
    want: '排除没降噪的，理由落到意项',
    check: function (r) {
      var bad = r.picks.filter(function (p) {
        var prod = window.CATALOG.products.filter(function (x) { return x.id === p.id; })[0];
        var k = Object.keys(prod.params).filter(function (x) { return x.indexOf('降噪') >= 0; })[0];
        return k && /无|不支持/.test(String(prod.params[k]));
      });
      if (bad.length) return '推了没降噪的';
      return r.picks.length ? true : '没给推荐';
    }
  }
];

/* 跑一遍，返回 {pass, fail, rows} */
window.runEval = function (onRow) {
  var rows = [], pass = 0;
  var i = 0;
  /* 自测开始先探一次真实电商，否则 liveOnly 的用例会全部误跳过 */
  var ready = (window.LIVE && window.LIVE.health) ? window.LIVE.health().catch(function () { return {}; }) : Promise.resolve({});
  function next() {
    if (i >= window.EVAL_CASES.length) return Promise.resolve({ pass: pass, fail: rows.length - pass, rows: rows });
    var c = window.EVAL_CASES[i++];
    /* liveOnly 的用例要真联网；服务没起来就跳过，别把「环境没开」算成「代码退化」 */
    var skip = c.liveOnly && !(window.LIVE && window.LIVE.state.ok);
    if (skip) {
      rows.push({ q: c.q, want: c.want, ok: true, msg: '跳过（真实电商服务没起来）', ms: 0, tools: 0, skipped: true });
      pass++;
      onRow && onRow(rows[rows.length - 1]);
      return next();
    }
    return window.runAgent(c.q, { planner: c.liveOnly ? 'auto' : 'rules' }).then(function (r) {
      var v;
      try { v = c.check(r); } catch (e) { v = '断言抛错：' + e.message; }
      var row = { q: c.q, want: c.want, ok: v === true, msg: v === true ? '通过' : v, ms: r.ms, tools: r.counts.tools };
      if (row.ok) pass++;
      rows.push(row);
      onRow && onRow(row);
      return next();
    });
  }
  return ready.then(next);
};
