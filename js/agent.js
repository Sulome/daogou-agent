/* Agent 核心：可插拔决策器（pluggable planner）
   ─────────────────────────────────────────────────────────────
   这个文件只做「调度」，不含任何业务判断。它对应招聘 JD 里四件事：
   · 任务规划        决策器给出下一步该干什么，核心负责执行与记账
   · 工具调用        统一的 call(name, args)：执行 → 记 trace → 去重缓存 → 记账
   · 上下文管理      缓存重复调用（省一次往返）；早期结果压成摘要；检索只回摘要不回全文
   · 效果评估        每一步都留 trace，可事后统计工具次数、耗时、缓存命中率
   决策器有两种实现，用同一套 ctx 接口，热切换：
   · planner-rules.js  规则决策器，0ms、0 成本，覆盖常见意图
   · planner-llm.js    模型决策器，真实 Function Calling，处理没见过的说法
   ───────────────────────────────────────────────────────────── */
(function () {
  'use strict';

  var MAX_STEPS = 8;

  function now() { return Date.now(); }
  function key(name, args) {
    return name + '\u0001' + JSON.stringify(args || {}, Object.keys(args || {}).sort());
  }

  /* 上下文压缩：把早期工具原文压成一行「调了什么 → 得到什么」 */
  function compressOne(rec) {
    var d = rec.out, m = rec.name, a = rec.args;
    var gist;
    if (d.ok === false) gist = '失败：' + d.error;
    else if (d.items) gist = d.items.length + ' 条候选：' + d.items.map(function (x) { return x.id; }).join('/');
    else if (d.rows) gist = '对比 ' + d.rows.map(function (r) { return r.id; }).join('/');
    else if (d.pros) gist = d.id + ' 好评' + d.pros.length + ' 差评' + d.cons.length;
    else if (d.subtotal != null) gist = d.id + ' 到手' + d.subtotal;
    else if (d.params) gist = d.id + ' 参数' + Object.keys(d.params).length + '项';
    else gist = '完成';
    return '【已压缩】' + m + '(' + JSON.stringify(a) + ') → ' + gist;
  }

  /**
   * @param {string} question
   * @param {{planner?:string, onStep?:Function, budgetMs?:number}} opts
   */
  window.runAgent = function (question, opts) {
    opts = opts || {};
    var emit = opts.onStep || function () {};
    var plannerName = opts.planner || window.DEFAULT_PLANNER || 'rules';
    /* 手动选中某个决策器（不是 auto）时，就老实按它跑，不做跨决策器的兜底掉头 */
    var explicitPlanner = !!(opts.planner && opts.planner !== 'auto');
    var wantsLiveNow = false;   /* 用户要真货、但这台机器连不上真实电商 */
    var t0 = now();
    var trace = [];
    var cache = {};
    var counts = { tools: 0, cache: 0, compress: 0, ms: 0 };
    var facts = { products: {}, prices: [], ids: [], saidBudget: null };
    var compressedLog = [];

    function log(o) {
      o.t = now() - t0;
      trace.push(o);
      emit(o);
    }

    /* 一次工具调用的收尾：记 trace、记账、写缓存。同步和异步共用这一份。 */
    function record(name, args, k, out, cost) {
      counts.tools++;
      counts.ms += cost;

      var summary;
      if (out.ok === false) summary = out.error;
      else if (out.items) summary = '返回 ' + out.items.length + ' 条候选（共 ' + out.total + ' 条）';
      else if (out.rows) summary = '对比 ' + out.rows.length + ' 件';
      else if (out.params) summary = out.id + ' 完整参数 ' + Object.keys(out.params).length + ' 项';
      else if (out.subtotal != null) summary = out.id + ' × ' + out.qty + ' 到手 ' + out.subtotal + ' 元';
      else if (out.pros) summary = out.id + ' 好评 ' + out.pros.length + ' / 差评 ' + out.cons.length;
      else summary = '完成';

      log({
        type: 'tool', label: '调用 ' + name, tool: name, args: args, ms: cost,
        ok: out.ok !== false, summary: summary,
        /* 真实网络请求单独标出来：轨迹上要能一眼看出这一步是不是真的联网了 */
        net: out.networkMs != null ? out.networkMs : null,
        src: out.source || out.src || null
      });

      /* 记账：模型/规则说的话必须能落到这些事实上 */
      if (out.ok !== false) {
        if (out.id) { facts.products[out.id] = true; if (facts.ids.indexOf(out.id) < 0) facts.ids.push(out.id); }
        if (out.items) out.items.forEach(function (x) { facts.products[x.id] = true; if (facts.ids.indexOf(x.id) < 0) facts.ids.push(x.id); });
        if (out.rows) out.rows.forEach(function (r) { facts.products[r.id] = true; });
        if (out.subtotal != null) facts.prices.push(out.subtotal);
        if (out.listPrice != null) facts.prices.push(out.listPrice);
        if (out.effective != null) facts.prices.push(out.effective);
      }
      cache[k] = out;
      return out;
    }

    function cached(k, name, args) {
      if (!cache[k]) return null;
      counts.cache++;
      log({ type: 'cache', label: '命中缓存：' + name + ' 不重复执行', tool: name, args: args, ms: 0 });
      return cache[k];
    }

    /* 核心给决策器的同步入口（演示库的工具全是同步的） */
    function call(name, args) {
      var k = key(name, args);
      var hit = cached(k, name, args);
      if (hit) return hit;
      var s = now();
      var out = window.runTool(name, args);
      /* 异步工具被同步调用说明决策器写错了；但也不要炸，直接退化成错误结果 */
      if (out && typeof out.then === 'function') {
        return { ok: false, error: name + ' 是异步工具，要用 ctx.callAsync' };
      }
      return record(name, args, k, out, now() - s);
    }

    /* 异步入口：真实电商检索走这里，await 出来的耗时就是真实网络往返 */
    function callAsync(name, args) {
      var k = key(name, args);
      var hit = cached(k, name, args);
      if (hit) return Promise.resolve(hit);
      var s = now();
      return Promise.resolve(window.runTool(name, args)).then(function (out) {
        return record(name, args, k, out, now() - s);
      });
    }

    /* 上下文超限时，把最早的一批工具结果压成摘要（只影响喂给模型的内容，trace 不动） */
    function maybeCompress() {
      var live = Object.keys(cache).filter(function (k) { return !cache[k]._compressed; });
      if (live.length <= 4) return;
      var drop = live.slice(0, live.length - 4);
      drop.forEach(function (k) { compressedLog.push(compressOne({ name: cache[k]._meta.name, args: cache[k]._meta.args, out: cache[k] })); cache[k]._compressed = true; });
      counts.compress++;
      log({ type: 'compress', label: '上下文压缩：' + drop.length + ' 条早期工具结果转成摘要（原文仍可在 trace 里查）' });
    }

    /* ── 分层路由：这才是真实 C 端产品的做法 ──
       默认 auto：规则先解析意图，解析得出来就规则跑完（0 延迟 0 成本）；
       解析不出来（没品类、没用途、口语绕）才升级到模型决策器。
       用户也可以手动锁定 rules / llm，用来对比。 */
    function pickPlanner(name) {
      /* 现场网络不可靠时，模型那一路可以走「录播」：过程是真的，但不是这一刻算出来的。
         界面上必须标出来，不能让人以为实时跑通了。 */
      if (name === 'replay') return { fn: window.plannerReplay, name: 'replay' };
      if (name === 'chat') return { fn: window.plannerChat, name: 'chat' };
      if (name === 'llm') return { fn: window.plannerLLM, name: 'llm' };
      if (name === 'rules') return { fn: window.plannerRules, name: 'rules' };
      /* 手动锁定「真实电商」：不管本地库有没有，都去联网查 */
      if (name === 'live') return { fn: window.plannerLive, name: 'live' };
      var it = window.plannerParse ? window.plannerParse(question) : {};
      if (it && it.budget != null) facts.saidBudget = it.budget;

      /* 填了自己的 Key：默认走「对话决策器」。
         它自己判断这句是聊天还是要查商品——不会像以前那样把「你好」当成商品名去搜。
         没填 Key 时不走这里：公共通道 45 秒 1 次，拿来陪聊只会更慢更难用。 */
      var ownModel = !!(window.APICFG && window.APICFG.ready && window.APICFG.ready());
      if (ownModel && window.plannerChat) {
        log({ type: 'plan', label: '路由判定：已接入自己的模型，走对话决策器（它自己决定要不要查商品）' });
        return { fn: window.plannerChat, name: 'chat' };
      }

      /* 分层路由：本地优先，兜不住再联网。顺序就是优先级：
         1) 明说要「真货 / 严选 / 网上」→ 用户自己点的，直接联网；
         2) 点了编号（P21）→ 对比/查参数，本地一定答得了；
         3) 规则能落到「品类 + 用途/在意/预算」，且本地真能搜到 → 本地答（0ms、0 成本）；
         4) 本地搜不到（工学椅、帐篷、空气炸锅）或压根没品类但抠得出词 → 联网；
         5) 连品类都没有、也抠不出词 → 交给模型兜。
         本地服务没起来时（LIVE.state.ok=false）联网这一层整个跳过，不让它拖慢或报错。 */
      var liveUp = !(window.LIVE && window.LIVE.state.checked && !window.LIVE.state.ok);
      var wantsLive = window.plannerWantsLive ? window.plannerWantsLive(question) : false;
      wantsLiveNow = wantsLive && !liveUp;
      if (wantsLive && liveUp && window.plannerLive) {
        log({ type: 'plan', label: '路由判定：用户明确要真实在售的商品，走真实电商检索' });
        return { fn: window.plannerLive, name: 'live' };
      }
      var confident = !!(it && (it.ids.length || (it.cats.length && (it.uses.length || it.cares.length || it.budget))));
      if (confident) {
        /* 本地有货就走本地；真挑不出来时，runAgent 收尾会自动再转一次真实电商 */
        return { fn: window.plannerRules, name: 'rules' };
      }
      if (liveUp && window.plannerLive && window.plannerLooksLive && window.plannerLooksLive(question, it)) {
        log({ type: 'plan', label: '路由判定：本地演示库覆盖不到这个品类，走真实电商检索' });
        return { fn: window.plannerLive, name: 'live' };
      }
      if (window.plannerLLM) {
        log({ type: 'plan', label: '路由判定：规则解析不出明确意图，升级到模型决策器' });
        return { fn: window.plannerLLM, name: 'llm' };
      }
      log({ type: 'plan', label: '路由判定：模型不可用，退回规则决策器' });
      return { fn: window.plannerRules, name: 'rules' };
    }

    var chosenPlanner = pickPlanner(plannerName);
    var planner = chosenPlanner.fn;
    if (!planner) throw new Error('找不到决策器：' + plannerName);

    var ctx = {
      call: call,
      callAsync: callAsync,
      emit: function (o) { log(o); },
      compress: maybeCompress,
      get compressed() { return compressedLog.slice(); },
      counts: counts,
      question: question,
      maxSteps: MAX_STEPS
    };

    var p;
    try { p = planner(question)(ctx); }
    catch (e) { p = Promise.reject(e); }
    if (!p || typeof p.then !== 'function') p = Promise.resolve(p);

    /* 兜底掉头：本地库跑完一件没挑出来（「这个演示库里没有帐篷」），
       不代表这个需求就是死的——只要真实电商那一层在，就再去联网查一次。
       路由那一步已经尽量把「本地有货」的句子留下了，能走到这里的是真没有的。
       宁可多一次网络往返，也不要让用户对着「没有」两个字发呆。 */
    function retryLive(res) {
      if (!res || chosenPlanner.name !== 'rules') return null;
      /* 用户手动锁了「规则」就是只想看本地库，别偷偷联网——自测也靠这条保证可离线复现 */
      if (explicitPlanner) return null;
      if ((res.picks || []).length) return null;
      if (!window.plannerLive) return null;
      if (window.LIVE && window.LIVE.state.checked && !window.LIVE.state.ok) return null;
      var kw = window.plannerLiveKeyword ? window.plannerLiveKeyword(question) : '';
      if (!kw) return null;
      log({ type: 'plan', label: '本地演示库这一轮没挑出东西，改去真实电商再查一次' });
      var live = window.plannerLive(question)(ctx);
      return Promise.resolve(live);
    }

    var planned = p.then(function (res) {
      res = res || {};
      var fallback = retryLive(res);
      if (!fallback) return res;
      return fallback.then(function (res2) {
        res2 = res2 || {};
        /* 切换了决策器，收尾时按真实电商这一路记账 */
        chosenPlanner = { fn: window.plannerLive, name: 'live' };
        /* 联网也没查到时，把本地那句「没有」留给用户，别变成两个空 */
        if (!(res2.picks || []).length && String(res.reply || '').trim()) {
          res2.reply = String(res.reply).trim();
        }
        return res2;
      });
    });

    return planned.then(finish).catch(guardFn);

    function finish(res) {
      res = res || {};
      /* 用户点名要真货、但本地服务没起来：只能给演示库的东西，就必须在开头说清楚，
         不能让「本地演示数据」冒充「此刻真实在售」——这条比多给一个推荐重要。 */
      if (wantsLiveNow && chosenPlanner.name !== 'live' && String(res.reply || '').trim()) {
        res.reply = '⚠️ 真实电商这一层没连上（本机服务没起来，跑 `python3 server.py` 就能用），下面这些是本地演示库的数据，不是此刻真实在售的商品。\n\n' + String(res.reply).trim();
      }
      var picks = (res.picks || []).filter(function (x) { return x && x.id; });
      var guard = window.verifyResult({ reply: res.reply, picks: picks, meta: res.meta }, facts);
      if (guard.length) {
        log({ type: 'guard', label: '自检不通过：' + guard.slice(0, 2).join('；'), ok: false });
        var fixed = picks.filter(function (x) { return facts.products[x.id]; });
        picks = fixed.length ? fixed : [];
        log({ type: 'guard', label: '已剔除没有工具依据的内容' + (picks.length !== (res.picks || []).length ? '（去掉 ' + ((res.picks || []).length - picks.length) + ' 条）' : ''), ok: true });
      } else if (chosenPlanner.name !== 'replay') {
        /* 回放时录播数据里已经有那一轮的「自检通过」，这里再打一条就是重复 */
        var pureChat = !picks.length && !facts.ids.length;
        log({
          type: 'guard',
          label: pureChat ? '这一轮是聊天，没有引用商品，不需要校验商品依据' : '自检通过：引用的商品和价格全部有工具依据',
          ok: true
        });
      }
      if (!picks.length && !String(res.reply || '').trim()) {
        res.reply = '这次没查出来，换个说法我再试一次。';
      }
      return {
        ok: true,
        reply: String(res.reply || '').trim(),
        picks: picks,
        needMore: res.needMore || '',
        meta: res.meta || {},
        /* 回放出来的答案，界面上要说清楚是哪一刻的模型在说话 */
        replay: chosenPlanner.name === 'replay' ? (window.LLM_REPLAY || null) : null,
        planner: chosenPlanner.name,
        steps: counts.tools + counts.cache,
        ms: now() - t0,
        counts: counts,
        trace: trace
      };
    }

    function guardFn(e) {
      /* 内部错误码（RATE_LIMIT: / API_KEY_INVALID: 之类）是给上层判断用的，
         不能原样出现在人看的句子里——「API_KEY_INVALID:」对用户是噪音。 */
      var msg = String(e && e.message || '未知错误').replace(/^[A-Z][A-Z_]{2,}:/, '');
      log({ type: 'error', label: '中断：' + msg });
      var fb = window.fallbackPicks(facts);
      return {
        ok: false, reply: '决策器出错了（' + msg + '），下面是直接按你的条件筛出来的结果，理由和注意事项都来自商品数据。',
        picks: fb, needMore: '', planner: chosenPlanner.name, degraded: true,
        steps: counts.tools, ms: now() - t0, counts: counts, trace: trace, error: e.message
      };
    }
  };

  /* 校验：不通过就说明模型在编，必须拦 */
  /* 允许的价格集合 = 工具算过的价 + 任意两价之和/差（合计、价差、找零都是这么来的）
     这条边界很关键：不放开推导值会误杀正确回答，放开任意数又会放过编造。 */
  function allowedPrices(prices) {
    var set = {};
    prices.forEach(function (v) { set[v] = 1; });
    for (var i = 0; i < prices.length; i++) {
      for (var j = i + 1; j < prices.length; j++) {
        set[Math.abs(prices[i] - prices[j])] = 1;
        set[prices[i] + prices[j]] = 1;
      }
    }
    return set;
  }

  window.verifyResult = function (res, facts) {
    var problems = [];
    /* 套装合计、预算余额这类数是从多个到手价推出来的，允许集合里补上 */
    var extra = [];
    var m = res.meta || {};
    if (m.intent && m.intent.budget != null) extra.push(m.intent.budget);
    /* 用户自己说的预算，模型转述时复述一遍（「在你 500 元预算内」）是合理的：
       这个数虽然没进过工具，但它出自从用户原话解析出来的 intent。
       只补这一个数，不放开正文里的所有数字 —— 编造的价格照样拦。 */
    if (facts.saidBudget != null) extra.push(facts.saidBudget);
    if (m.bundle) {
      if (m.bundle.total != null) extra.push(m.bundle.total);
      if (m.bundle.budget != null && m.bundle.total != null) extra.push(Math.abs(m.bundle.budget - m.bundle.total));
    }
    (res.picks || []).forEach(function (pk) {
      if (!pk.id) { problems.push('推荐没有商品 ID'); return; }
      if (!facts.products[pk.id]) problems.push('推荐了没查过的 ' + pk.id);
      if (!String(pk.watch || '').trim()) problems.push(pk.id + ' 缺「要注意」');
      if (!String(pk.why || '').trim()) problems.push(pk.id + ' 缺推荐理由');
    });
    var text = String(res.reply || '');
    /* 纯聊天（这轮没调过任何商品工具）不判「数字必须来自算价工具」：
       「800 块的耳机算中端」这种常识性表述没有算价依据，也不是编造。
       一旦调过工具、或给了 picks，就照旧严格判。 */
    if (m.strictPrice !== false) {
      var ok = allowedPrices(facts.prices.concat(extra));
      (text.match(/(\d{2,5})\s*元/g) || []).forEach(function (s) {
        var v = parseInt(s, 10);
        if (!ok[v]) problems.push('正文价格 ' + v + ' 元没有算价依据');
      });
    }
    (text.match(/P\d{2}/g) || []).forEach(function (id) {
      if (!facts.products[id]) problems.push('正文提到没查过的 ' + id);
    });
    /* 真实商品 ID 是 Y 开头的一串数字：正文里提了就得查过，不然就是编的 */
    (text.match(/Y\d{5,}/g) || []).forEach(function (id) {
      if (!facts.products[id]) problems.push('正文提到没查过的 ' + id);
    });
    return problems;
  };

  window.fallbackPicks = function (facts) {
    var find = window.findProduct || function (id) {
      return window.CATALOG.products.filter(function (x) { return x.id === id; })[0];
    };
    return facts.ids.slice(0, 3).map(function (id) {
      var p = find(id);
      if (!p) return null;
      var watch = p.note || ((p.cons || [])[0]) || '暂无明显短板';
      return { id: id, why: p.forWho || p.title, watch: watch };
    }).filter(Boolean);
  };

  window.parseQuestion = function (q) {
    /* 给界面槽位面板用：规则决策器暴露解析函数，保证面板和实际决策同源 */
    return window.plannerParse ? window.plannerParse(q) : {};
  };
})();
