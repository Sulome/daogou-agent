/* 实时决策器：本地演示库覆盖不了的品类，去真实电商查
   ─────────────────────────────────────────────────────────────
   为什么单独一层：
   · 演示库只有 30 件、5 个品类，是为了把「工具调用 / 校验 / 轨迹」讲清楚刻意收窄的；
     但真实用户第一句往往就是库里没有的东西（按摩仪、空气炸锅、跑鞋）。
   · 以前这一类的回法是「库里没有」，诚实但没有用。现在多一层：先承认本地库没有，
     再用 search_live_products 去网易严选搜真实在售商品，用真实价格和真实差评做推荐。
   · 这一层是异步的：网络往返几百毫秒，轨迹上写的就是真实耗时。
   ───────────────────────────────────────────────────────────── */
(function () {
  'use strict';

  /* ---------- 从一句大白话里抠出能拿去搜的词 ----------
     严选的搜索对整句自然语言不友好：「想买台空气炸锅，三四百的」直接搜会跑偏。
     所以先剥掉意图词、语气词、价格、量词，剩下的名词短语才是检索词。
     剥不干净也没关系——搜不到会退一步换更短的词，全程写在轨迹里。 */
  var STRIP = [
    /我想买|想买|想入|想换|打算买|准备买|帮我|给我|替我|请问|麻烦/g,
    /推荐一下|推荐|有没有|有什么|哪个好|哪个|怎么选|选哪个|帮我看看|看看|查查|瞧瞧|瞅瞅/g,
    /一个|一件|一台|一把|一双|一套|一款|一只|个|件|台|把|双|套|款|只/g,
    /预算|左右|以内|以下|上下|差不多|大概|大约|不超过|最多/g,
    /块钱|块|元|rmb/gi,
    /\d+/g,
    /最好|比较|有点|稍微|特别|非常|真的|其实|就是|然后|而且/g,
    /的话|那种|这种|之类的|什么的|吧|呢|吗|啊|呀|哦|嗯|了|的/g,
    /[，。！？、,.!?~～\s]+/g
  ];
  /* 这些词抠完就剩不下东西了，不能拿去搜 */
  var TOO_GENERIC = /^(东西|玩意儿|什么|啥|好物|产品|商品|货|玩意|一点|一些)$/;

  function keywordOf(text) {
    var t = String(text || '');
    STRIP.forEach(function (re) { t = t.replace(re, ' '); });
    var parts = t.split(/\s+/).filter(function (w) {
      return w && w.length >= 2 && !TOO_GENERIC.test(w);
    });
    /* 长词优先：「降噪蓝牙耳机」比「降噪」更准 */
    parts.sort(function (a, b) { return b.length - a.length; });
    return parts[0] || '';
  }

  /* 明确说要「真货 / 网上 / 严选」的，直接走这一层 */
  var LIVE_HINT = /真实|真货|实际在售|严选|网易|网上|网购|电商|淘宝|京东|拼多多|现货|能买到/;

  /* 用户自己点名的，优先级最高：不用再猜本地有没有 */
  function wantsLive(question) {
    return LIVE_HINT.test(String(question || ''));
  }

  /* 本地库到底有没有这件东西，不能只看「品类关键词命中了没有」：
     「帮我看看工学椅」会命中「桌面办公」这一类，但库里的桌面办公是台灯、支架、键盘，
     一件工学椅都没有——按品类判会漏到规则那边去，最后答一句「没找到」。
     所以这里直接用检索结果说话：拿抠出来的词在本地目录搜一遍，搜得到就交给本地，
     搜不到才去联网。这一步是纯内存查表，不花时间也不花网。 */
  function localHas(question, it) {
    if (!it || !it.cats || !it.cats.length) return false;
    if (!window.CATALOG || !window.runTool) return true;
    var kw = keywordOf(question);
    var named = it.raw && it.raw.replace(/\s+/g, '');
    var keywords = [];
    if (kw) keywords.push(kw);
    /* 抠出来的词可能太泛（「看看工学椅」剥完是「工学椅」，还行；剥成「看看」就作废） */
    var ok = false;
    for (var i = 0; i < it.cats.length && !ok; i++) {
      var r = window.runTool('search_products', { category: it.cats[i], keywords: keywords, require_stock: true });
      if (r && r.ok && (r.items || []).length) ok = true;
    }
    return ok;
  }

  function looksLive(question, it) {
    /* 点名了库里的编号（P21、P03）→ 这是对比/查参数，本地一定答得了，别联网 */
    if (it && it.ids && it.ids.length) return false;
    if (wantsLive(question)) return true;
    var kw = keywordOf(question);
    if (!kw) return false;
    /* 本地检索得到了，就别联网：这一段是「本地优先」的闸门 */
    if (localHas(question, it)) return false;
    return true;
  }

  /* 配件降权：「空气炸锅」搜出来的第一条是一包专用纸盘，「降噪耳机」搜出耳罩。
     这些不是用户要的那个东西，但要直接删又可能误杀（有人真的只买配件）。
     做法是降权不删除：主件排前面，配件/耗材/周边排后面，并且在理由里说清它是配件。
     判断只看标题——不猜商品内容，只认这些明确的配件词。 */
  var ACCESSORY = /纸盘|烘焙纸|硅油纸|锡纸|滤纸|滤网|替换|配件|耗材|收纳袋|保护套|贴膜|支架|清洁|刷头|补充装|刀头|替换头|便携包|防尘罩|垫子|隔板|内胆|说明书/;

  function isAccessory(title) {
    return ACCESSORY.test(String(title || ''));
  }

  /* 主件优先 + 同价位里标题更短的优先（短标题通常是标准品，不是「XX 专用 XX 配件」） */
  function sortForUser(items) {
    return items.slice().sort(function (a, b) {
      var aa = isAccessory(a.title) ? 1 : 0;
      var bb = isAccessory(b.title) ? 1 : 0;
      if (aa !== bb) return aa - bb;
      return 0;
    });
  }

  /* 把长评论截成一句完整的话：优先在句号/问号/感叹号处切，其次逗号，都没有才硬截。 */
  function clip(text, max) {
    var t = String(text || '').replace(/\s+/g, ' ').trim();
    if (t.length <= max) return t;
    var head = t.slice(0, max);
    var cut = Math.max(head.lastIndexOf('。'), head.lastIndexOf('！'), head.lastIndexOf('？'));
    if (cut < max * 0.45) cut = Math.max(cut, head.lastIndexOf('，'));
    if (cut >= max * 0.45) return head.slice(0, cut + 1);
    return head.replace(/[，、；：,;:]$/, '') + '…';
  }

  /* 好评里也有不能当卖点的：
     「还好，就是没有说明书」这种带转折的，「功能还没用」这种没验证的。
     直接贴到「为什么是它」上等于自打脸。过滤掉，实在没有就用商品自带的描述。 */
  var BAD_WHY = /但是|但就是|不过|就是|可惜|缺点|美中不足|不太|不满意|退货|换货|一般|没来得及|还没用|还没试|没有说明书|功能还没/;

  function goodWhy(pros, fallback) {
    var ok = (pros || []).filter(function (x) { return x && !BAD_WHY.test(x); });
    return clip(ok[0] || '', 46) || clip(fallback || '', 46);
  }

  function money(n) {
    var v = Number(n);
    if (!isFinite(v)) return '—';
    return '¥' + (Math.round(v * 100) / 100).toLocaleString('zh-CN');
  }

  window.plannerLiveKeyword = keywordOf;
  window.plannerLooksLive = looksLive;
  window.plannerWantsLive = wantsLive;

  window.plannerLive = function (question) {
    return function (ctx) {
      var it = window.plannerParse ? window.plannerParse(question) : { budget: null, cats: [], uses: [], cares: [] };
      var kw = keywordOf(question);
      var live = window.LIVE;

      if (!kw) {
        ctx.emit({ type: 'plan', label: '没从这句话里抠出能检索的名词，先反问，不浪费一次网络请求' });
        return { reply: '你想买什么？说个具体的东西我就去查——耳机、椅子这类本地库里有，没有的我去真实电商搜。', picks: [], needMore: '报个具体品名，比如「空气炸锅」「按摩仪」。', meta: { intent: it } };
      }

      if (!live) {
        ctx.emit({ type: 'plan', label: '真实数据层没加载，退回本地演示库' });
        return { reply: '真实电商那一层没加载起来，这次只能查本地演示库。', picks: [], needMore: '', meta: { intent: it } };
      }

      ctx.emit({
        type: 'plan',
        label: '本地演示库只有 5 类 30 件，这句要的是「' + kw + '」，库里没有 → 转去真实电商检索'
      });

      var pickN = Math.min(3, 4);
      return ctx.callAsync('search_live_products', { keyword: kw, size: 10 }).then(function (res) {
        if (res.ok === false) {
          /* 网络断了：说清楚，不拿演示库硬凑一个别的东西糊弄 */
          return {
            reply: '真实电商接口这次没连上（' + res.error + '）。本地演示库只有耳机音箱、咖啡器具、户外装备、桌面办公、个护小电五类，没有「' + kw + '」，我不拿别的东西凑给你。',
            picks: [], needMore: '', meta: { intent: it, live: true }
          };
        }
        var items = (res.items || []).slice();
        /* 先把配件排到后面：搜「空气炸锅」第一条不该是一包专用纸盘 */
        var main = items.filter(function (x) { return !isAccessory(x.title); });
        var acc = items.filter(function (x) { return isAccessory(x.title); });
        items = sortForUser(main).concat(sortForUser(acc));
        if (!items.length) {
          return {
            reply: '真实电商里也没搜到「' + kw + '」。换个说法再试一次，或者告诉我你要这个东西干什么用，我按用途找。',
            picks: [], needMore: '', meta: { intent: it, live: true }
          };
        }

        /* 预算过滤用真实到手价，不用猜 */
        var budget = it.budget;
        var inBudget = items.filter(function (x) { return budget == null || x.effective <= budget; });
        var overBudget = !inBudget.length;
        var pool = overBudget ? items : inBudget;

        ctx.emit({
          type: 'plan',
          label: '检索到 ' + res.total + ' 件真实在售，先按「' + (budget != null ? '到手价 ≤ ' + budget + ' 元' : '相关度') + '」筛',
          summary: overBudget ? '预算内一件都没有，最便宜 ' + money(pool[0].effective) : pool.length + ' 件在预算内'
        });

        /* 主件够挑就只用主件；主件太少（比如只搜到 1 件真机）才拿配件补位，
           补进来的那件理由里会明说是配件，不装成主商品。 */
        var mainPool = pool.filter(function (x) { return !isAccessory(x.title); });
        var top = (mainPool.length >= 2 ? mainPool : pool).slice(0, pickN);
        return ctx.callAsync('get_live_product', { id: top[0].id }).then(function (first) {
          /* 首件详情一条一条拉：并发会让轨迹在界面上同时蹦出来，看不出先后 */
          function step(i) {
            if (i >= top.length) return Promise.resolve([]);
            var d = i === 0 ? Promise.resolve(first) : ctx.callAsync('get_live_product', { id: top[i].id });
            return d.then(function (one) {
              if (one.ok === false) return [];
              return [one].concat([]);
            }).then(function (arr) {
              return step(i + 1).then(function (rest) { return arr.concat(rest); });
            });
          }
          return step(0);
        }).then(function (details) {
          if (!details.length) {
            return { reply: '搜到了「' + kw + '」，但详情一条都没拉下来。', picks: [], needMore: '', meta: { intent: it, live: true } };
          }

          var picks = details.map(function (d) {
            var prefix = isAccessory(d.title) ? '这是配件不是整机：' : '';
            /* 真实好评往往写得很长，整段贴上去卡片会炸开；
               截到第一个句号/逗号，保证是完整的一句，而不是半截话。 */
            var why = prefix + goodWhy(d.pros, d.forWho || d.title);
            var watch = (d.cons && d.cons[0]) ? clip(d.cons[0], 60) : (d.note ? clip(d.note, 60) : '这条没拉到低分评价，下单前建议自己翻一遍最新评价');
            return { id: d.id, why: why + '（到手 ' + d.effective + ' 元）', watch: watch };
          });

          var cheapest = details.reduce(function (a, b) { return a.effective <= b.effective ? a : b; });
          var snapAt = window.LIVE && window.LIVE.state && window.LIVE.state.snapshotAt;
          var srcLine = snapAt
            ? '，所以这次是去真实电商（网易严选）查的。线上版是静态托管，这份是 ' + snapAt.slice(0, 16).replace('T', ' ') + ' 抓取的真实商品快照，不是此刻的实时请求：'
            : '，所以这次是去真实电商（网易严选）查的，价格和评价都是此刻页面上的真货：';
          var txt = '本地演示库里没有「' + kw + '」' + srcLine +
            (snapAt ? '快照里存了 ' + items.length + ' 条「' + kw + '」的结果'
                    : '一共 ' + (res.total || items.length) + ' 条结果') +
            (budget != null ? '，其中 ' + inBudget.length + ' 件在你 ' + budget + ' 元预算内' : '') +
            '，最便宜的是「' + cheapest.title + '」' + money(cheapest.effective) + '。';
          if (overBudget) {
            txt += '说实话，预算内一件都没有，最便宜的也要 ' + money(pool[0].effective) + '，差 ' + Math.max(0, Math.round(pool[0].effective - budget)) + ' 元。我把最接近的几件放下面，你可以决定要不要加预算。';
          }
          txt += '每件的推荐理由都摘自真实好评、并标了到手价，「要注意」是真实低分评价的原文——这部分是演示库给不了的东西。' +
            (snapAt ? '想查此刻的价格，本地跑一下 server.py 就是实时的。' : '');

          return { reply: txt, picks: picks, needMore: '', meta: { intent: it, live: true } };
        });
      }).catch(function (e) {
        return { reply: '真实电商这条链路出错了（' + e.message + '），这次没查成。', picks: [], needMore: '', meta: { intent: it, live: true } };
      });
    };
  };
})();
