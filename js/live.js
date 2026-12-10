/* 真实电商数据层：网易严选的公开 H5 接口
   ─────────────────────────────────────────────────────────────
   为什么要有这一层：
   演示库是本地虚构的 30 件商品，讲「工具调用 / 校验 / 轨迹」很干净，
   但第一句就会被问：真去查电商，查得到吗？
   严选的商品接口公开、不要登录、不要 key，能返回真实在售商品和真实评论。
   代价是它不支持 CORS，浏览器直接 fetch 会被挡死——公共 CORS 代理实测全挂
   （r.jina.ai 超时、codetabs 521、scrape.do 要 token），所以工程自带一个
   只用 Python 标准库的本地服务 server.py 做转发，这里连的就是它。

   为什么工具是异步的：
   网络 IO 不能塞进同步调用，否则主线程卡死、轨迹最后一起蹦出来。
   所以这里每个 fetch 都是 Promise，tools.js 里的 runAsync 直接 await 它，
   得到的耗时就是真实网络耗时——轨迹上写的 ms 是量出来的，不是编的。
   ───────────────────────────────────────────────────────────── */
(function () {
  'use strict';

  var IDX = window.PRODUCT_INDEX || (window.PRODUCT_INDEX = {});
  var CAT = window.CATALOG;

  /* 演示库先全部登记进索引：card()/校验器只认这一个表 */
  CAT.products.forEach(function (p) { p.src = 'catalog'; IDX[p.id] = p; });

  var DEFAULT_PORT = 8765;

  var SEARCH_CACHE = {};   /* keyword|size → {total, items, ms} */
  var DETAIL_CACHE = {};   /* id → 已补上真实评论的商品 */

  var state = {
    checked: false,      /* 是否探测过 */
    ok: false,           /* 数据源是否可用 */
    mode: '',            /* live = 本地服务实时查；snapshot = 静态快照兜底 */
    error: '',
    provider: '',
    calls: 0,            /* 真实网络请求次数 */
    ms: 0,               /* 真实网络总耗时 */
    hits: 0              /* 拿到过的真实商品件数 */
  };

  /* 页面由 server.py 提供时同源；双击 file:// 打开时要在几个候选端口里找一个能通的。
     这里不再「猜死一个 8765」——服务可能起在 8765–8784 的任意一个（server.py 会自己找空位），
     也可能被手动指定成 8799。先探测，探到哪个就记下来，后面所有请求都用它。 */
  var RESOLVED = '';       /* 探测成功后缓存的实际 base */
  var PROBING = null;      /* 探测中的 Promise，避免并发重复探 */

  function candidates() {
    var list = [];
    if (window.LIVE_API) list.push(String(window.LIVE_API).replace(/\/+$/, ''));
    /* 只有 http 页面才试同源：https 页面（GitHub Pages）上没有 /api，试了只会多一条 404 */
    if (location.protocol === 'http:') list.push('');
    for (var p = DEFAULT_PORT; p < DEFAULT_PORT + 20; p++) list.push('http://127.0.0.1:' + p);
    list.push('http://127.0.0.1:8799');
    list.push('http://localhost:' + DEFAULT_PORT);
    return list.filter(function (v, i, a) { return a.indexOf(v) === i; });
  }

  function base() {
    if (RESOLVED !== '') return RESOLVED;
    if (window.LIVE_API) return String(window.LIVE_API);
    if (location.protocol === 'http:' || location.protocol === 'https:') return '';
    return 'http://127.0.0.1:' + DEFAULT_PORT;
  }

  /* 逐个探 /api/health：谁先回 ok 用谁；全不通就退回默认地址（让报错里带上真实端口） */
  function probe() {
    if (PROBING) return PROBING;
    if (RESOLVED !== '') return Promise.resolve(RESOLVED);
    var list = candidates();
    var i = 0;
    function next() {
      if (i >= list.length) {
        RESOLVED = '';
        return Promise.reject(new Error('在 ' + DEFAULT_PORT + '–' + (DEFAULT_PORT + 19) + ' 和 8799 都没找到本地服务'));
      }
      var b = list[i++];
      var ctrl = new AbortController();
      var t = setTimeout(function () { ctrl.abort(); }, 1200);
      return fetch(b + '/api/health', { signal: ctrl.signal, cache: 'no-store' })
        .then(function (r) { clearTimeout(t); return r.json().catch(function () { return null; }); })
        .then(function (j) {
          if (j && j.ok) { RESOLVED = b; return b; }
          return next();
        })
        .catch(function () { clearTimeout(t); return next(); });
    }
    PROBING = next().then(function (v) { PROBING = null; return v; }, function (e) { PROBING = null; throw e; });
    return PROBING;
  }

  function getJSON(path) {
    var t0 = Date.now();
    return fetch(base() + path, { cache: 'no-store' }).then(function (r) {
      return r.text().then(function (t) {
        var j;
        try { j = JSON.parse(t); } catch (e) {
          throw new Error('本地服务返回的不是 JSON（HTTP ' + r.status + '）');
        }
        if (r.status >= 400) throw new Error((j && j.error) || ('HTTP ' + r.status));
        if (j && j.ok === false) throw new Error(j.error || '接口返回失败');
        var cost = Date.now() - t0;
        state.calls++;
        state.ms += cost;
        j._ms = cost;
        return j;
      });
    }).catch(function (e) {
      /* 还没定地址、又恰好连不上：探一次，成了就用新地址重试同一条请求。
         这一步是为了让用户「刷新一下就好」，而不是去翻 server.py 起的哪个端口。 */
      if (RESOLVED === '' && !window.LIVE_API) {
        return probe().then(function (b) {
          if (!b) throw e;
          return fetch(b + path, { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (j) {
            if (j && j.ok === false) throw new Error(j.error || '接口返回失败');
            state.calls++;
            j._ms = Date.now() - t0;
            return j;
          });
        }, function () { throw e; });
      }
      throw e;
    });
  }

  /* ---------- 把严选的一件商品翻成和演示库同一个结构 ----------
     这样 card()、effectivePrice()、校验器都不用为真实数据写第二套分支。 */
  function register(it) {
    var old = IDX[it.id] || {};
    var params = {};
    params['平台'] = '网易严选';
    if (it.brand) params['品牌'] = it.brand;
    if (it.listPrice && it.listPrice > it.price) params['划线价'] = '¥' + it.listPrice;
    if (it.sold != null) params['已售'] = it.sold + ' 件';
    if (it.desc) params['一句话'] = it.desc;
    if (it.specs && it.specs.length) {
      params['可选规格'] = it.specs.length + ' 种';
      it.specs.slice(0, 2).forEach(function (s, i) { params['规格 ' + (i + 1)] = String(s).slice(0, 24); });
    }

    var p = {
      id: it.id, cat: 'live', src: 'live',
      title: it.title, brand: it.brand || '严选',
      price: it.price, coupon: null, promo: null,
      stock: it.soldOut ? 0 : 1,
      rating: old.rating != null ? old.rating : null,   /* 接口没给评分，就不编一个数 */
      reviews: old.reviews || null,
      params: params,
      pros: old.pros || [],
      cons: old.cons || [],
      forWho: it.desc || '',
      tags: old.tags || [],
      note: old.note || null,
      pic: it.pic, url: it.url, sold: it.sold, listPrice: it.listPrice,
      specs: it.specs || []
    };
    IDX[it.id] = p;
    return p;
  }

  /* 严选是多词 OR：搜「通勤 降噪 耳机」会把西装马甲也带出来。
     在本地按「命中了几个词」重排，命中最多的排前面。 */
  function rerank(items, keyword) {
    var words = String(keyword).split(/\s+/).filter(Boolean);
    if (words.length < 2) return items;
    var scored = items.map(function (x) {
      var hay = x.title + ' ' + (x.desc || '') + ' ' + (x.specs || []).join(' ');
      return { x: x, hit: words.filter(function (w) { return hay.indexOf(w) >= 0; }).length };
    });
    scored.sort(function (a, b) { return b.hit - a.hit; });
    var keep = scored.filter(function (s) { return s.hit >= Math.max(1, words.length - 1); });
    return (keep.length ? keep : scored).map(function (s) { return s.x; });
  }

  /* ---------- 静态快照兜底 ----------
     线上是纯静态托管（GitHub Pages），没有后端做 CORS 转发，浏览器直连不了严选。
     所以打包时抓了一份快照：真商品、真价格、真评论，只是时间停在抓取那一刻。
     页面上会明确标「快照」，不冒充实时。 */
  var SNAP = window.LIVE_SNAPSHOT || null;

  function snapKey(keyword) {
    if (!SNAP || !SNAP.searches) return null;
    var kws = Object.keys(SNAP.searches);
    if (SNAP.searches[keyword]) return keyword;
    /* 说法不一样时做一次模糊命中：'通勤降噪耳机' 能落到 '降噪耳机' */
    var hit = kws.filter(function (k) { return keyword.indexOf(k) >= 0; })
                 .sort(function (a, b) { return b.length - a.length; })[0];
    if (hit) return hit;
    hit = kws.filter(function (k) { return k.indexOf(keyword) >= 0; })
             .sort(function (a, b) { return a.length - b.length; })[0];
    return hit || null;
  }

  function snapSearch(keyword, size) {
    var k = snapKey(keyword);
    var out = { total: 0, items: [], ms: 0, snapshot: true, at: SNAP.at };
    if (!k) { out.miss = true; return out; }
    var items = (SNAP.searches[k].items || []).filter(function (x) { return x.title; });
    /* 快照只存了前 8 条，报总数就用实际条数，别让「共 78 条」和 8 张卡对不上 */
    out.total = items.length;
    items.forEach(register);
    items = rerank(items, keyword);
    out.items = items.slice(0, size || 12);
    state.hits += out.items.length;
    return out;
  }

  /* ---------- 真实检索 ---------- */
  function search(keyword, size) {
    var k = keyword + '|' + (size || 12);
    if (SEARCH_CACHE[k]) return Promise.resolve(SEARCH_CACHE[k]);
    if (state.mode === 'snapshot') {
      var so = snapSearch(keyword, size);
      SEARCH_CACHE[k] = so;
      return Promise.resolve(so);
    }
    return getJSON('/api/search?keyword=' + encodeURIComponent(keyword) + '&size=' + (size || 12))
      .then(function (j) {
        var items = (j.items || []).filter(function (x) { return x.title; });
        items.forEach(register);
        items = rerank(items, keyword);
        state.hits += items.length;
        var out = { total: j.total || items.length, items: items, ms: j._ms };
        SEARCH_CACHE[k] = out;
        return out;
      });
  }

  /* ---------- 真实详情 + 真实评论（按低分排序，专拿「要注意」） ---------- */
  function detail(id) {
    if (DETAIL_CACHE[id]) return Promise.resolve(DETAIL_CACHE[id]);
    if (state.mode === 'snapshot') {
      var d = SNAP && SNAP.items && SNAP.items[id];
      if (!d) return Promise.reject(new Error('快照里没有这件商品的详情'));
      var sp = register(d.item || {});
      var sc = (d.item && d.item.comments) || {};
      sp.reviews = sc.total || 0;
      sp.pros = sc.pros || [];
      sp.cons = sc.cons || [];
      sp.note = (sp.cons && sp.cons[0]) || null;
      sp.tags = (sp.pros || []).slice(0, 2);
      sp._ms = 0;
      sp._snapshot = true;
      DETAIL_CACHE[id] = sp;
      return Promise.resolve(sp);
    }
    return getJSON('/api/item?id=' + encodeURIComponent(id)).then(function (j) {
      var p = register(j.item || {});
      var c = (j.item && j.item.comments) || {};
      p.reviews = c.total || 0;
      p.pros = c.pros || [];
      p.cons = c.cons || [];
      p.note = (p.cons && p.cons[0]) || null;
      p.tags = (p.pros || []).slice(0, 2);
      p._ms = j._ms;
      DETAIL_CACHE[id] = p;
      return p;
    });
  }

  /* 并行拉一批详情，单件失败不影响整体（缺评论就不写差评，不编） */
  function details(ids) {
    return Promise.all(ids.map(function (id) {
      return detail(id).catch(function () { return IDX[id] || null; });
    }));
  }

  /* ---------- 健康检查：连不上就明说，不假装 ---------- */
  function health() {
    state.checked = true;
    return probe().then(function (b) {
      return fetch(b + '/api/health', { cache: 'no-store' }).then(function (r) { return r.json(); });
    }).then(function (j) {
      state.ok = !!(j && j.ok);
      state.mode = state.ok ? 'live' : '';
      state.provider = (j && j.provider) || '';
      state.port = RESOLVED ? (RESOLVED.replace(/^.*:(\d+)$/, '$1') || '80')
        : (location.port || (location.protocol === 'https:' ? '443' : '80'));
      if (!state.ok) state.error = '服务返回异常';
      return state;
    }).catch(function (e) {
      /* 本地服务不通：线上静态版就用打包时抓的快照，页面上标明不是实时 */
      if (SNAP) {
        state.ok = true;
        state.mode = 'snapshot';
        state.provider = SNAP.provider || '网易严选';
        state.snapshotAt = SNAP.at;
        state.error = '';
        return state;
      }
      state.ok = false;
      state.mode = '';
      state.error = '本地服务没起来（' + (e && e.message ? e.message : '连接被拒绝') + '）';
      return state;
    });
  }

  window.LIVE = {
    state: state,
    index: IDX,
    base: base,
    probe: probe,
    candidates: candidates,
    search: search,
    detail: detail,
    details: details,
    register: register,
    health: health
  };
})();
