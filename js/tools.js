/* 工具层：Agent 能调用的全部能力，全部是确定性代码，不经过模型。
   设计原则（对应 JD 里的「工具调用 / Function Calling / 上下文管理」）：
   1. 每个工具只做一件事，返回结构化数据，不返回散文——散文交给模型写。
   2. 价格、库存这类事实一律由代码算，模型只负责挑和说，不许自己算。
   3. 返回体带 truncated / total，便于上下文控制：检索结果最多回 6 条。
   4. 出错不抛异常，返回 {ok:false, error} —— 让 Agent 看得见失败原因，自己做下一步。

   两种商品源，同一套工具接口：
   · catalog  演示库，30 件本地商品，离线也能跑
   · live     网易严选真实在售商品，走 server.py 转发（异步）
   工具本身不关心是哪一种，Agent 内核也不关心——它只认返回的结构。 */
(function () {
  'use strict';

  var CATALOG = window.CATALOG;

  /* ---------- 价格：到手价必须由代码算，券门槛够不到就不算 ---------- */
  function effectivePrice(p, qty) {
    qty = qty || 1;
    var unit = p.price;
    var notes = [];
    if (p.coupon && unit >= p.coupon.threshold) {
      unit -= p.coupon.off;
      notes.push('已用' + p.coupon.type + '（满' + p.coupon.threshold + '减' + p.coupon.off + '）');
    } else if (p.coupon) {
      notes.push('券需满' + p.coupon.threshold + '，单品不够门槛，未计入');
    }
    var subtotal = unit * qty;
    if (p.promo && /满 2 件 9 折/.test(p.promo.type) && qty >= 2) {
      subtotal = Math.round(subtotal * 0.9);
      notes.push('满 2 件 9 折已生效');
    }
    return { unit: unit, subtotal: subtotal, notes: notes };
  }

  function brief(p) {
    var pr = effectivePrice(p, 1);
    return {
      id: p.id,
      title: p.title,
      brand: p.brand,
      cat: p.cat,
      src: p.src,
      price: p.price,
      effective: pr.subtotal,
      priceNote: pr.notes.join('；'),
      rating: p.rating,
      reviews: p.reviews,
      stock: p.stock,
      tags: p.tags,
      oneLine: p.forWho
    };
  }

  /* 商品查找：先演示库，再真实索引 */
  function find(id) {
    var p = CATALOG.products.filter(function (x) { return x.id === id; })[0];
    if (p) return p;
    return window.PRODUCT_INDEX ? window.PRODUCT_INDEX[id] : null;
  }

  /* 中文检索：演示库用子串 + 标签命中排序 */
  function norm(s) { return String(s || '').toLowerCase().replace(/\s+/g, ''); }

  function hits(p, kw) {
    var hay = norm([p.title, p.brand, (p.tags || []).join(' '), p.forWho, (p.pros || []).join(' '),
      Object.keys(p.params || {}).join(' '), Object.values(p.params || {}).join(' ')].join(' '));
    return hay.indexOf(norm(kw)) >= 0;
  }

  /* ---------- 同步工具（演示库） ---------- */
  var TOOLS = {
    search_products: {
      schema: {
        type: 'function',
        function: {
          name: 'search_products',
          description: '按品类/预算/必需功能检索商品，返回最多 6 条摘要（不含完整参数）。需要完整参数请再调 get_product。',
          parameters: {
            type: 'object',
            properties: {
              category: { type: 'string', description: '品类 key：audio 耳机音箱 / coffee 咖啡器具 / outdoor 户外装备 / desk 桌面办公 / care 个护小电' },
              keywords: { type: 'array', items: { type: 'string' }, description: '检索词，如 降噪、露营、剪视频' },
              budget_max: { type: 'number', description: '预算上限（元），按到手价比较' },
              budget_min: { type: 'number', description: '预算下限（元）' },
              require_stock: { type: 'boolean', description: '是否只要有货的，默认 true' },
              sort: { type: 'string', description: '排序：relevance 相关度 / price_asc 到手价从低到高 / rating 评分' }
            },
            required: ['category']
          }
        }
      },
      run: function (a) {
        /* 模型偶尔会把 budget_max 写成 budget、把 limit 塞进来：认，别让一句参数名差一个词就整轮失败。
           这是模型侧的容错，不是放宽校验——价格仍然只认 effectivePrice 算出来的数。 */
        var bmax = a.budget_max != null ? a.budget_max : (a.budget != null ? a.budget : a.max_price);
        var bmin = a.budget_min != null ? a.budget_min : a.min_price;
        var list = CATALOG.products.filter(function (p) { return !a.category || p.cat === a.category; });
        if (a.require_stock !== false) list = list.filter(function (p) { return p.stock > 0; });

        var scored = list.map(function (p) {
          var score = 0, kwHit = 0;
          (a.keywords || []).forEach(function (k) { if (k && hits(p, k)) { score += 3; kwHit++; } });
          if (bmax && effectivePrice(p).subtotal <= bmax) score += 2;
          score += ((p.rating || 0) - 4) * 2;
          return { p: p, score: score, kwHit: kwHit };
        }).filter(function (x) {
          var pr = effectivePrice(x.p).subtotal;
          if (bmax && pr > bmax) return false;
          if (bmin && pr < bmin) return false;
          /* 关键词命中与否单独判：预算和评分的加分不能冒充「搜到了」 */
          if ((a.keywords || []).length && x.kwHit === 0) return false;
          return true;
        });

        scored.sort(function (x, y) {
          if (a.sort === 'price_asc') return effectivePrice(x.p).subtotal - effectivePrice(y.p).subtotal;
          if (a.sort === 'rating') return (y.p.rating || 0) - (x.p.rating || 0);
          return y.score - x.score;
        });

        return { ok: true, total: scored.length, truncated: scored.length > 6, items: scored.slice(0, 6).map(function (x) { return brief(x.p); }) };
      }
    },

    get_product: {
      schema: {
        type: 'function',
        function: {
          name: 'get_product',
          description: '取单件商品的完整参数、好评点、差评点、已知限制（note）。给出推荐理由前必须先调它。',
          parameters: {
            type: 'object',
            properties: { id: { type: 'string', description: '商品 ID，如 P01 或 Y4059667' } },
            required: ['id']
          }
        }
      },
      run: function (a) {
        var p = find(a.id);
        if (!p) return { ok: false, error: '没有这个商品 ID：' + a.id + '。只能使用 search_products 返回过的 ID。' };
        var brief_ = brief(p);
        return {
          ok: true, id: p.id, title: p.title, brand: p.brand, src: p.src,
          price: p.price, effective: brief_.effective, priceNote: brief_.priceNote,
          stock: p.stock, rating: p.rating, reviews: p.reviews,
          params: p.params, pros: p.pros, cons: p.cons, forWho: p.forWho,
          tags: p.tags, note: p.note || null, url: p.url || null
        };
      }
    },

    compare_products: {
      schema: {
        type: 'function',
        function: {
          name: 'compare_products',
          description: '按指定维度横向对比 2-4 件商品（价格/评分/库存 + 指定参数名）。',
          parameters: {
            type: 'object',
            properties: {
              ids: { type: 'array', items: { type: 'string' }, description: '2-4 个商品 ID' },
              dims: { type: 'array', items: { type: 'string' }, description: '要比的参数名，如 降噪、续航、防水' }
            },
            required: ['ids']
          }
        }
      },
      run: function (a) {
        var ids = (a.ids || []).slice(0, 4);
        var ps = ids.map(find);
        var missing = ids.filter(function (id, i) { return !ps[i]; });
        if (missing.length) return { ok: false, error: '这些 ID 不存在：' + missing.join(', ') };
        var dims = (a.dims && a.dims.length) ? a.dims : ['降噪', '续航', '重量'];
        var rows = ps.map(function (p) {
          var o = { id: p.id, title: p.title, price: p.price, effective: effectivePrice(p).subtotal, rating: p.rating, stock: p.stock };
          dims.forEach(function (d) {
            var key = Object.keys(p.params || {}).filter(function (k) { return k.indexOf(d) >= 0; })[0];
            o[d] = key ? p.params[key] : '—';
          });
          return o;
        });
        return { ok: true, dims: dims, rows: rows };
      }
    },

    get_reviews: {
      schema: {
        type: 'function',
        function: {
          name: 'get_reviews',
          description: '取一件商品的好评点与差评点。差评点是推荐时必须交代的风险。',
          parameters: {
            type: 'object',
            properties: { id: { type: 'string' }, focus: { type: 'string', description: '关注点，如 续航 / 舒适度' } },
            required: ['id']
          }
        }
      },
      run: function (a) {
        var p = find(a.id);
        if (!p) return { ok: false, error: '没有这个商品 ID：' + a.id };
        var focus = a.focus || '';
        var cons = focus ? (p.cons || []).filter(function (c) { return c.indexOf(focus) >= 0; }) : (p.cons || []);
        return {
          ok: true, id: p.id, rating: p.rating, reviewCount: p.reviews,
          pros: p.pros || [], cons: cons.length ? cons : (p.cons || []),
          sampleSizeNote: p.rating != null ? ('评分 ' + p.rating + '，来自 ' + p.reviews + ' 条评价') : ('来自 ' + (p.reviews || 0) + ' 条真实评价'),
          note: p.note || null,
          src: p.src
        };
      }
    },

    calc_price: {
      schema: {
        type: 'function',
        function: {
          name: 'calc_price',
          description: '算到手价：处理满减券门槛、多件折扣。报价前必须调它，不要自己心算。',
          parameters: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              qty: { type: 'number', description: '件数，默认 1' }
            },
            required: ['id']
          }
        }
      },
      run: function (a) {
        var p = find(a.id);
        if (!p) return { ok: false, error: '没有这个商品 ID：' + a.id };
        var qty = Math.max(1, Math.min(10, a.qty || 1));
        var r = effectivePrice(p, qty);
        return {
          ok: true, id: p.id, title: p.title, qty: qty,
          listPrice: p.price, unitAfterCoupon: r.unit, subtotal: r.subtotal,
          promo: p.promo ? p.promo.type : null, notes: r.notes
        };
      }
    }
  };

  /* ---------- 实物检索：真实电商（异步） ----------
     为什么单独一个工具而不是把 search_products 改成异步：
     演示库那条链路是同步的、0 网络依赖，是「离线也能演示」的保险；
     真实检索必须联网、必须异步、必须有失败分支。
     做成两个工具，Agent 内核同一条 call 通路都能跑（runTool 会 await 返回的 Promise），
     但失败互不牵连——网断了，演示库照跑。 */
  var TOOLS_LIVE = {
    search_live_products: {
      schema: {
        type: 'function',
        function: {
          name: 'search_live_products',
          description: '去真实电商（网易严选）搜索在售商品，返回真实标题、真实价格、真实销量。演示库没有的品类用这个查。',
          parameters: {
            type: 'object',
            properties: {
              keyword: { type: 'string', description: '搜索词，如 降噪耳机、工学椅、手冲咖啡' },
              size: { type: 'number', description: '返回条数，默认 8，最多 12' }
            },
            required: ['keyword']
          }
        }
      },
      run: function (a) {
        if (!window.LIVE) return { ok: false, error: '真实数据层没加载' };
        var kw = String(a.keyword || '').trim();
        if (!kw) return { ok: false, error: '缺少搜索词' };
        var size = Math.max(1, Math.min(12, a.size || 8));
        return window.LIVE.search(kw, size).then(function (r) {
          var snap = r.snapshot ? { snapshot: true, snapshotAt: r.at } : {};
          if (!r.items.length) {
            return Object.assign({
              ok: true, total: 0, truncated: false, items: [], source: 'yanxuan',
              note: r.miss ? '在线版用的是抓取快照，只覆盖常见品类；「' + kw + '」不在快照里，本地跑 server.py 可以实时查'
                           : '严选也没有搜到「' + kw + '」'
            }, snap);
          }
          return Object.assign({
            ok: true, total: r.total, truncated: r.items.length > size,
            source: 'yanxuan', networkMs: r.ms,
            items: r.items.slice(0, size).map(brief)
          }, snap);
        }).catch(function (e) {
          return { ok: false, error: '真实电商接口没连上：' + e.message, hint: '本地服务没起来时，真实检索不可用；演示库仍然可用。' };
        });
      }
    },

    get_live_product: {
      schema: {
        type: 'function',
        function: {
          name: 'get_live_product',
          description: '取一件真实商品的详情和真实评论（好评/差评原文），推荐理由和风险必须基于它。',
          parameters: {
            type: 'object',
            properties: { id: { type: 'string', description: 'LIVE 检索返回的 ID，如 Y4059667' } },
            required: ['id']
          }
        }
      },
      run: function (a) {
        if (!window.LIVE) return { ok: false, error: '真实数据层没加载' };
        var id = String(a.id || '').trim();
        if (!/^Y\d+$/.test(id)) return { ok: false, error: '这不是真实商品 ID：' + id + '。必须用 search_live_products 返回过的 ID。' };
        return window.LIVE.detail(id).then(function (p) {
          var pr = effectivePrice(p, 1);
          return {
            ok: true, id: p.id, title: p.title, brand: p.brand, src: 'live',
            price: p.price, effective: pr.subtotal, priceNote: pr.notes.join('；'),
            stock: p.stock, reviews: p.reviews,
            params: p.params, pros: p.pros, cons: p.cons,
            forWho: p.forWho, tags: p.tags, note: p.note || null,
            url: p.url, networkMs: p._ms
          };
        }).catch(function (e) {
          return { ok: false, error: '取真实商品详情失败：' + e.message };
        });
      }
    }
  };

  /* 合并进同一张表：Agent 只认 TOOLS，不区分同步异步 */
  Object.keys(TOOLS_LIVE).forEach(function (k) { TOOLS[k] = TOOLS_LIVE[k]; });

  window.TOOLS = TOOLS;
  window.TOOL_SCHEMAS = Object.keys(TOOLS).map(function (k) { return TOOLS[k].schema; });
  window.effectivePrice = effectivePrice;
  window.findProduct = find;

  /* runTool 支持同步/异步两种工具：返回 Promise 就等它，返回值结构完全一致。
     同步工具 0 开销（不走微任务），异步工具真实 await——轨迹里的 ms 是量的。 */
  window.runTool = function (name, args) {
    var t0 = performance.now();
    var tool = TOOLS[name];
    if (!tool) {
      var bad = { ok: false, error: '不存在这个工具：' + name };
      bad._meta = { name: name, args: args || {}, ms: 0 };
      return bad;
    }
    var out;
    var isAsync = false;
    try {
      out = tool.run(args || {});
      isAsync = !!out && typeof out.then === 'function';
    } catch (e) {
      var err = { ok: false, error: '工具执行异常：' + e.message };
      err._meta = { name: name, args: args || {}, ms: Math.round(performance.now() - t0) };
      return err;
    }
    if (!isAsync) {
      out._meta = { name: name, args: args || {}, ms: Math.max(1, Math.round(performance.now() - t0)) };
      return out;
    }
    return out.then(function (v) {
      v = v || { ok: false, error: '工具没有返回结果' };
      v._meta = { name: name, args: args || {}, ms: Math.round(performance.now() - t0) };
      return v;
    }, function (e) {
      var err2 = { ok: false, error: '工具执行异常：' + (e && e.message ? e.message : e) };
      err2._meta = { name: name, args: args || {}, ms: Math.round(performance.now() - t0) };
      return err2;
    });
  };
})();
