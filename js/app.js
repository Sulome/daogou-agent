/* 界面层：只负责「把 Agent 的运行过程演出来」，不含任何推理逻辑。
   —— 槽位解析是本地正则预解析（快、可解释），真正的判断在模型和工具里。 */
(function () {
  'use strict';

  var CAT = window.CATALOG;
  var $ = function (id) { return document.getElementById(id); };
  var chat = $('chat'), traceBody = $('traceBody'), q = $('q');
  var busy = false;
  var totals = { tools: 0, cache: 0, ms: 0, runs: 0 };

  function prod(id) {
    if (window.PRODUCT_INDEX && window.PRODUCT_INDEX[id]) return window.PRODUCT_INDEX[id];
    return CAT.products.filter(function (p) { return p.id === id; })[0];
  }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]; }); }
  function yuan(n) { return '¥' + Number(n).toLocaleString('zh-CN'); }

  /* 线上静态版没有后端，跑的是打包时抓的快照——标签上要说清，不冒充接口实时返回 */
  function isSnap() {
    return !!(window.LIVE && window.LIVE.state && window.LIVE.state.mode === 'snapshot');
  }

  /* 品类名：真实商品没有本地品类，直接标「真实在售」 */
  function catName(p) {
    if (p.cat === 'live') return '网易严选 · ' + (isSnap() ? '真实在售（快照）' : '真实在售');
    var c = CAT.categories.filter(function (x) { return x.key === p.cat; })[0];
    return c ? c.name : '其他';
  }

  /* ---------- 图标：一套线性图标，16px / 1.5 描边，跟着文字颜色走 ---------- */
  var SVG = function (d, extra) {
    return '<svg class="ico" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">' + d + (extra || '') + '</svg>';
  };
  var ICON_SVG = {
    think: SVG('<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M19.1 4.9L17 7M7 17l-2.1 2.1"/>'),
    tool: SVG('<path d="M14.7 6.3a4 4 0 1 0 5 5L21 21H10L4.3 15.3a4 4 0 0 1 5-5z"/>'),
    cache: SVG('<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 3v18M15 3v18M3 9h18M3 15h18"/>'),
    compress: SVG('<path d="M4 9h16M4 15h16"/>'),
    guard: SVG('<path d="M20 6L9 17l-5-5"/>'),
    repair: SVG('<path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/>'),
    error: SVG('<path d="M18 6L6 18M6 6l12 12"/>')
  };

  /* ---------- 商品卡 ---------- */
  function card(pick) {
    var p = prod(pick.id);
    if (!p) return '';
    var pr = window.effectivePrice(p, 1);
    /* 真实商品接口不返回评分就不写分数，编一个 4.8 出来是最容易被戳穿的地方 */
    var ratingHtml = p.rating != null ? '<span class="rt">' + p.rating + ' 分</span>' : '';
    var discount = p.price > pr.subtotal ? '<span class="cut">' + yuan(pr.subtotal) + '</span><span class="was">' + yuan(p.price) + '</span>' : '<span class="cut">' + yuan(p.price) + '</span>';
    var reviewTxt = p.reviews != null ? p.reviews + ' 条评价' : (p.sold ? '已售 ' + p.sold : '');
    var stockTxt = p.cat === 'live'
      ? (p.stock > 0 ? '<span class="stock-ok">在售</span>' : '<span class="stock-no">下架</span>')
      : (p.stock > 0 ? '<span class="stock-ok">现货 ' + p.stock + '</span>' : '<span class="stock-no">缺货</span>');
    /* 一行元信息用细点隔开，不靠颜色分主次 */
    var metaBits = [];
    if (ratingHtml) metaBits.push(ratingHtml);
    if (reviewTxt) metaBits.push('<span>' + reviewTxt + '</span>');
    metaBits.push(stockTxt);
    var metaHtml = metaBits.join('<span class="sep">·</span>');
    return '' +
      '<article class="pcard' + (p.cat === 'live' ? ' live' : '') + '" data-id="' + p.id + '">' +
        '<div class="pcard-h">' +
          '<div class="pcard-ico">' + (p.pic ? '<img src="' + esc(p.pic) + '" alt="" loading="lazy" referrerpolicy="no-referrer">' : esc(p.title.slice(0, 2))) + '</div>' +
          '<div class="pcard-title"><strong>' + esc(p.title) + '</strong><span>' + esc(p.brand) + ' · ' + esc(catName(p)) + '</span></div>' +
          '<div class="pcard-price">' + discount + '</div>' +
        '</div>' +
        '<div class="pcard-meta">' +
          metaHtml +
          (p.cat === 'live' ? '<span class="live-flag">' + (isSnap() ? '真实快照' : '真实接口') + '</span>' : '') +
        '</div>' +
        '<div class="why"><b>为什么是它</b><p>' + esc(pick.why) + '</p></div>' +
        '<div class="watch"><b>要注意</b><p>' + esc(pick.watch) + '</p></div>' +
        (pick.signals && pick.signals.length ? '<div class="signals">' + pick.signals.map(function (t) { return '<span>' + esc(t) + '</span>'; }).join('') + '</div>' : '') +
        '<details class="pc-more"><summary>完整参数</summary><div class="params">' +
          Object.keys(p.params || {}).map(function (k) {
            return '<div class="pr-row"><span>' + esc(k) + '</span><b>' + esc(p.params[k]) + '</b></div>';
          }).join('') +
          '<div class="pr-note">' + (p.rating != null ? '评分 ' + p.rating + ' · 依据 ' + p.reviews + ' 条评价' : '数据来自真实接口，未提供评分') + '</div>' +
        '</div></details>' +
        (p.url ? '<a class="pcard-link" href="' + esc(p.url) + '" target="_blank" rel="noopener">去严选看这件<span class="arr">→</span></a>' : '') +
      '</article>';
  }

  /* ---------- 消息 ---------- */
  function addUser(text) {
    var el = document.createElement('div');
    el.className = 'msg user';
    el.innerHTML = '<div class="bubble">' + esc(text) + '</div>';
    chat.appendChild(el);
    scroll();
  }

  function addAgentShell() {
    var el = document.createElement('div');
    el.className = 'msg agent';
    el.innerHTML = '<div class="av">导</div><div class="bubble"><div class="typing"><i></i><i></i><i></i></div><div class="body"></div></div>';
    chat.appendChild(el);
    scroll();
    return el;
  }

  /* 首屏那叠纸收走时，先别急着滚到底：纸还在占位置，一滚就把这 280ms 的动效甩出屏幕了。
     等收完再滚一次，看到的是「纸被拿走、内容顶上来」。 */
  var collapsing = false;
  function scroll() { if (collapsing) return; chat.scrollTop = chat.scrollHeight; }

  /* ---------- 轨迹 ---------- */
  /* 图标全部换成同一套线性 SVG：原来这里是 ◌ ⚙ ⧉ ⌁ ✓ ↻ ✕ 这些字符，
     每个字体渲染出来的粗细都不一样，一眼就是拼出来的。 */
  var ICON = ICON_SVG;

  function traceLine(o) {
    var el = document.createElement('div');
    el.className = 'tl tl-' + o.type;
    var meta = '';
    if (o.type === 'tool') {
      meta = '<code>' + esc(o.tool) + '</code>' + (o.args && Object.keys(o.args).length ? '<em>' + esc(JSON.stringify(o.args)) + '</em>' : '') +
        '<span class="ms' + (o.net != null ? ' net' : '') + '">' + (o.ms || 0) + 'ms' + (o.net != null ? ' · 其中联网 ' + o.net + 'ms' : '') + '</span>';
      /* 真实商品来源单独标一枚：让人一眼分清这一步查的是本地演示库还是真电商 */
      if (o.src === 'yanxuan') meta += '<span class="src-live">真实电商</span>';
    } else if (o.type === 'cache') {
      meta = '<code>' + esc(o.tool) + '</code><span class="ms zero">0ms</span>';
    }
    /* 自检不通过时不要画成绿勾：同一套图标，颜色跟着结果走 */
    var ic = o.type === 'guard' && o.ok === false ? ICON.error : (ICON[o.type] || ICON.think);
    if (o.type === 'guard' && o.ok === false) el.className = 'tl tl-error';
    el.innerHTML = '<span class="ic">' + ic + '</span><div class="tl-body"><span class="lb">' + esc(o.label) + '</span>' + meta + (o.summary ? '<span class="sm">' + esc(o.summary) + '</span>' : '') + '</div>';
    traceBody.appendChild(el);
    /* 第一行轨迹出现时把「发一句话，这里会出现它的每一步」的空态占位移掉 */
    var empty = traceBody.querySelector('.trace-empty');
    if (empty) empty.remove();
    traceBody.scrollTop = traceBody.scrollHeight;
  }

  /* ---------- 槽位：直接复用真实决策器的解析结果 ----------
     之前这里是一套手写的关键词匹配，和 planner-rules 各算各的，用户会看到
     「槽位写着预算 800、它却按 600 查」这种自相矛盾。现在只有一个解析器。 */
  var CAT_NAME = { audio: '耳机音箱', coffee: '咖啡器具', outdoor: '户外装备', desk: '桌面办公', care: '个护小电' };

  function parseSlots(text) {
    var out = { cat: '—', budget: '—', use: '—', care: '—' };
    var it = window.plannerParse ? window.plannerParse(text) : null;
    if (!it) return out;
    if (it.cats.length) out.cat = it.cats.map(function (k) { return CAT_NAME[k]; }).join(' / ');
    if (it.budget) out.budget = (it.budgetSoft ? '≈ ' : '≤ ') + yuan(it.budget);
    if (it.uses.length) out.use = it.uses.slice(0, 2).join(' / ');
    if (it.cares.length) out.care = it.cares.slice(0, 2).join(' / ');
    if (it.bundle) out.cat = (out.cat === '—' ? '' : out.cat + ' · ') + '配一套';
    if (it.ids.length) out.cat = (out.cat === '—' ? '' : out.cat + ' · ') + it.ids.slice(0, 3).join('/') + ' 对比';
    return out;
  }

  function paintSlots(s) {
    $('sCat').textContent = s.cat; $('sBudget').textContent = s.budget;
    $('sUse').textContent = s.use; $('sCare').textContent = s.care;
    ['sCat', 'sBudget', 'sUse', 'sCare'].forEach(function (id) {
      var el = $(id); el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop');
    });
  }

  /* 首屏原始 HTML 存一份：重置时整体还原，不要在代码里再手写一遍首屏
     （之前就是手写版，改首页时忘了同步，重置后说明块会凭空消失） */
  var introHTML = (document.getElementById('intro') || {}).outerHTML || '';

  /* ---------- 主流程 ---------- */
  /* 多轮上下文：只有对话决策器会读它。
     存的是「用户说了什么 / 助手最终答了什么」的纯文本，不存工具轨迹——工具结果每轮都该重新查，
     把上一轮的库存和价格喂给模型反而是隐患（用户会问「那这个还有货吗」）。 */
  window.CHAT_HISTORY = window.CHAT_HISTORY || [];

  /* 首屏那叠纸：先播收起的动效，再让它退出布局。
     直接用 display:none 会把动效吃掉；也不在重置时手写恢复，重置走的是整块 innerHTML 还原。 */
  function hideIntro() {
    var el = $('intro');
    if (!el || el.classList.contains('gone')) return;
    el.classList.add('gone');
    collapsing = true;
    setTimeout(function () {
      if (!el.classList.contains('gone')) { collapsing = false; return; }
      el.style.display = 'none';
      collapsing = false;
      scroll();
    }, 280);
  }

  function ask(text, opts) {
    if (busy || !text.trim()) return;
    busy = true;
    $('sendBtn').disabled = true;
    hideIntro();
    traceBody.innerHTML = '';
    paintSlots(parseSlots(text));
    addUser(text);
    var shell = addAgentShell();
    var bodyEl = shell.querySelector('.body');
    var typing = shell.querySelector('.typing');
    var stepCount = 0;

    window.runAgent(text, {
      planner: (opts && opts.planner) || undefined,
      onStep: function (o) {
        traceLine(o);
        if (o.type === 'tool') { totals.tools++; stepCount++; $('stepTag').textContent = stepCount + ' 步'; }
        if (o.type === 'cache') { totals.cache++; }
        $('stTools').textContent = totals.tools;
        $('stCache').textContent = totals.cache;
      }
    }).then(function (res) {
      typing.remove();
      /* 模型通道挂了（限速 / 超时 / 网络）：不假装成功，也不把错误甩给访客，
         直接换规则决策器把同一句重跑一遍，并在气泡上说明「这一轮是谁答的、为什么」。
         自动模式下只会发生在规则判不准、已经升级给模型的那一类句子上。 */
      var rate = /RATE_LIMIT:(\d+)/.exec(res.error || '');
      var apiErr = /API_(KEY_INVALID|BALANCE|RATELIMIT):([^\n]*)/.exec(res.error || '');
      /* 对话决策器出错：不能像导购那样切回规则把「你好」当商品搜。
         如实说这一轮没答上，把补救办法放在气泡里，别硬编一段。 */
      if (res.planner === 'chat' && (res.error || res.degraded)) {
        res.picks = [];
        if (/NO_KEY/.test(res.error || '')) {
          res.reply = '这句是聊天，得先接上模型才能答。右上角「接入 API」填一个 Key，填完把这句重发一遍。';
          res.noticeHTML = '没接 Key 时我只会去商品库里搜，「耳机怎么挑」会被当成「找耳机」去查，那答得不对。' +
            '<button class="linkbtn" data-api="1">打开「接入 API」</button>';
          return res;
        }
        res.reply = apiErr ? '这一轮没答上来：' + apiErr[2] + '。'
          : '这一轮没答上来：模型通道没通' + (rate ? '（在限速，等 ' + rate[1] + ' 秒再发）' : '') + '。';
        res.noticeHTML = '检查右上角「接入 API」里的地址、Key、模型名，改完把这句重发一遍。' +
          '<button class="linkbtn" data-api="1">打开「接入 API」</button>';
        return res;
      }
      var llmFailed = res.planner === 'llm' && (res.error || res.degraded);
      if (llmFailed) {
        traceLine({
          type: 'repair',
          label: (apiErr ? '自填通道报错：' + apiErr[2]
            : rate ? '模型通道限速 ' + rate[1] + ' 秒'
            : '模型通道这次没跑通') + '，自动切规则决策器重跑同一句需求'
        });
        return window.runAgent(text, {
          planner: 'rules',
          onStep: function (o) { traceLine(o); }
        }).then(function (r2) {
          if (apiErr) {
            r2.noticeHTML = esc(apiErr[2]) +
              ' <button class="linkbtn" data-api="1">打开「接入 API」改一下</button>，改完这句重发即可。这一轮先用规则决策器答的，工具链路和结论一样。';
          } else if (rate) {
            r2.notice = '模型通道这会儿在限速（免费额度每 45 秒 1 次，这一轮要等 ' + rate[1] + ' 秒）。所以这句先用规则决策器答的——工具链路和结论一样，只是措辞是模板化的，也不会追问那么细。';
          } else {
            r2.notice = '模型通道这次没跑通，这句先用规则决策器答的，工具链路和结论一样。';
          }
          return r2;
        });
      }
      return res;
    }).then(function (res) {
      totals.ms += res.ms;
      totals.runs++;
      $('stMs').textContent = totals.ms;
      if ($('runTag')) $('runTag').textContent = totals.runs + ' 次';
      $('statNote').textContent = '成本 = 模型轮次 × 上下文长度；上下文压过 3 轮工具结果后会自动摘要。平均每次 ' + Math.round(totals.ms / totals.runs) + ' ms。';
      render(res, bodyEl);
      /* 记住这一轮：只有对话决策器会读，规则/录播不读。
         上限 12 条（六轮），超了从最早的丢——再长就只是烧 token。 */
      if (res.planner === 'chat' && !res.error && String(res.reply || '').trim()) {
        window.CHAT_HISTORY.push({ role: 'user', content: text });
        window.CHAT_HISTORY.push({ role: 'assistant', content: String(res.reply).trim() });
        if (window.CHAT_HISTORY.length > 12) window.CHAT_HISTORY = window.CHAT_HISTORY.slice(-12);
      }
    }).catch(function (e) {
      typing.remove();
      bodyEl.innerHTML = '<div class="err">出错了：' + esc(e.message) + '</div>';
    }).then(function () {
      busy = false;
      $('sendBtn').disabled = false;
      scroll();
    });
  }

  function render(res, bodyEl) {
    var html = '';
    if (res.replay) {
      html += '<div class="notice info"><b>录播回放</b><span>这一条是 ' + esc(res.replay.date || '') + ' 用 ' + esc(res.replay.model || '') +
        ' 模型真实跑通的那一次，按原轨迹重演（工具调用仍然真执行，数字是当前数据的真值）。不是这一刻的实时请求。</span></div>';
    }
    if (res.notice) html += '<div class="notice info">' + esc(res.notice) + '</div>';
    if (res.noticeHTML) html += '<div class="notice warn">' + res.noticeHTML + '</div>';
    if (res.degraded) {
      html += '<div class="notice warn">这一步模型没给出合规回答，已降级为规则推荐：理由与注意事项直接取自商品数据，未经模型改写。原因见下面的运行轨迹。</div>';
    }
    html += '<p class="reply">' + esc(res.reply) + '</p>';
    if (res.picks && res.picks.length) {
      html += '<div class="cards">' + res.picks.map(card).join('') + '</div>';
    }
    if (res.needMore) {
      html += '<div class="notice ask"><b>还要确认一点</b><span>' + esc(res.needMore) + '</span></div>';
    }
    bodyEl.innerHTML = html;
    var foot = document.createElement('div');
    foot.className = 'runfoot';
    /* 工具是本地同步调用，毫秒级；说「0.0 秒」反而让人以为是假的，直接报工具次数和微秒级耗时 */
    foot.innerHTML = '共 ' + res.steps + ' 步 · 端到端 ' + res.ms + ' ms · 工具调用 ' + (res.trace || []).filter(function (t) { return t.type === 'tool'; }).length + ' 次' +
      (res.trace && res.trace.some(function (t) { return t.type === 'cache'; }) ? ' · 缓存命中 ' + res.trace.filter(function (t) { return t.type === 'cache'; }).length + ' 次' : '');
    bodyEl.appendChild(foot);
    scroll();
  }

  /* 正文里的「打开接入 API」按钮（自填通道报错时出现）：事件委托，避免每次渲染重复绑 */
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-api]');
    if (!b) return;
    e.preventDefault();
    window.APIUI.open();
  });

  /* ---------- 事件 ---------- */
  /* 输入框现在是能换行的 textarea：回车发送，Shift+回车换行。
     高度跟着内容长，最多 140px（超过就内部滚动），不把下面的对话框顶掉。 */
  function autoGrow() {
    q.style.height = 'auto';
    q.style.height = Math.min(q.scrollHeight, 140) + 'px';
  }
  function getInput() { return (q.value || '').trim(); }
  function submit() {
    var v = getInput();
    if (!v) return;
    q.value = '';
    autoGrow();
    ask(v);
  }
  q.addEventListener('input', autoGrow);
  $('sendBtn').addEventListener('click', submit);
  q.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit(); }
  });
  $('chips').addEventListener('click', function (e) {
    var b = e.target.closest('.chip'); if (!b) return;
    /* 「聊天」类示例需要模型在场：没接 Key 时先别说它能聊，否则点了只会被当成商品名去搜 */
    if (b.dataset.chat && !(window.APICFG && window.APICFG.ready())) {
      hideIntro();
      var el = document.createElement('div');
      el.className = 'msg agent';
      el.innerHTML = '<div class="av">导</div><div class="bubble"><p class="reply">这类问题是聊天，得先接上模型才能答——右上角「接入 API」填一个 Key（DeepSeek 的就行），填完这句再点一次。\n\n没接 Key 的时候我只会去商品库里搜，「耳机怎么挑」会被我当成「找耳机」去查，那答得不对。</p></div>';
      chat.appendChild(el);
      scroll();
      return;
    }
    /* 只对这一句指定决策器，不偷偷改全局模式——用户没点按钮，就别替他换 */
    ask(b.dataset.q, b.dataset.chat ? { planner: 'chat' } : null);
  });
  $('resetBtn').addEventListener('click', function () {
    chat.innerHTML = introHTML;
    window.CHAT_HISTORY = [];
    traceBody.innerHTML = '<div class="trace-empty">发一句话，这里会出现它的每一步：调了什么工具、参数是什么、花了多久。</div>';
    totals = { tools: 0, cache: 0, ms: 0, runs: 0 };
    $('statNote').textContent = '成本 = 模型轮次 × 上下文长度；上下文压过 3 轮工具结果后会自动摘要。';
    $('stTools').textContent = 0; $('stCache').textContent = 0; $('stMs').textContent = 0;
    if ($('runTag')) $('runTag').textContent = '0 次';
    $('stepTag').textContent = '0 步';
    $('evalTag').textContent = window.EVAL_CASES.length + ' 条';
    $('evalBody').innerHTML = '<div class="trace-empty">点「自测」，用真实工具链路跑一遍回归，看它在哪些话上会翻车。</div>';
    paintSlots({ cat: '—', budget: '—', use: '—', care: '—' });
  });

  /* ---------- 决策器切换：自动 / 对话 / 规则 / 真实电商 / 模型 / 录播 ---------- */
  var MODES = [
    { k: 'auto', t: '自动', h: '默认自动：填了 Key 就交给对话决策器，没填就本地优先、兜不住再联网' },
    { k: 'chat', t: '对话', h: '对话决策器：能闲聊、问挑法、讲道理；要买东西时才去查真数据（需要先接入 API）' },
    { k: 'rules', t: '规则', h: '强制规则决策器：0 延迟、0 成本，只查本地演示库' },
    { k: 'live', t: '真实电商', h: '强制走网易严选真实接口：真商品、真价格、真差评，需要本地服务在跑' },
    { k: 'llm', t: '模型', h: '强制模型决策器：真实 Function Calling；没填 Key 时走公共免费通道，每 45 秒限 1 次' },
    { k: 'replay', t: '录播', h: '回放一次真实模型运行的原轨迹：工具照样真跑，回复是当时录下的' }
  ];
  function brainLabel(k) {
    return '决策器：' + MODES.filter(function (x) { return x.k === k; })[0].t;
  }
  var mode = 0;
  /* 关键：初始必须是 auto。之前这里没赋值，window.DEFAULT_PLANNER 一直是 undefined，
     agent 里 `opts.planner || window.DEFAULT_PLANNER || 'rules'` 就永远落到 rules，
     所谓「分层路由」从来没生效过——按钮写着「自动」其实一直是规则。 */
  window.DEFAULT_PLANNER = 'auto';
  $('brainBtn').textContent = brainLabel('auto');
  $('brainBtn').addEventListener('click', function () {
    mode = (mode + 1) % MODES.length;
    var m = MODES[mode];
    $('brainBtn').textContent = brainLabel(m.k);
    $('brainBtn').classList.toggle('on', m.k !== 'auto');
    $('hint').textContent = '回车发送 · ' + m.h + ' · 下面可看每一步';
    window.DEFAULT_PLANNER = m.k;
  });

  /* ---------- 回归自测：把全部用例真跑一遍，红了就是有问题 ---------- */
  var evalRunning = false;
  var EVAL_N = (window.EVAL_CASES && window.EVAL_CASES.length) || 0;
  function runEvalUI() {
    if (evalRunning || busy) return;
    evalRunning = true;
    var body = $('evalBody'), tag = $('evalTag');
    body.innerHTML = '';
    tag.textContent = '跑 0/' + EVAL_N;
    var done = 0, pass = 0;
    window.runEval(function (row) {
      done++;
      if (row.ok) pass++;
      tag.textContent = '跑 ' + done + '/' + EVAL_N;
      var el = document.createElement('div');
      el.className = 'ev-row ' + (row.ok ? 'ok' : 'bad');
      el.innerHTML = '<span class="ev-mark">' + (row.ok ? ICON.guard : ICON.error) + '</span>' +
        '<div class="ev-body"><span class="ev-q">' + esc(row.q) + '</span>' +
        '<span class="ev-msg">' + esc(row.msg) + '</span></div>' +
        '<span class="ev-ms">' + row.tools + ' 工具</span>';
      body.appendChild(el);
      body.scrollTop = body.scrollHeight;
    }).then(function (r) {
      tag.textContent = r.pass + '/' + (r.pass + r.fail) + ' 通过';
      tag.className = 'tag ' + (r.fail ? 'bad' : 'ok');
      evalRunning = false;
    });
  }
  $('evalN').textContent = window.EVAL_CASES.length;
  $('evalTag').textContent = window.EVAL_CASES.length + ' 条';
  $('evalBody').innerHTML = '<div class="trace-empty">点「自测」，用真实工具链路跑一遍回归，看它在哪些话上会翻车。</div>';
  $('evalBtn').addEventListener('click', runEvalUI);

  /* 真实电商连通性：探一次本地服务，连不上就把话说明白（按钮上写清楚，不装作能查） */
  (function livePing() {
    var btn = $('brainBtn');
    var wrap = document.createElement('div');
    wrap.className = 'pill live-pill';
    wrap.id = 'livePill';
    wrap.innerHTML = '<i class="dot"></i><span id="liveName">真实电商检测中</span>';
    var top = document.querySelector('.topbar-right');
    if (top) top.insertBefore(wrap, top.firstChild);
    if (!window.LIVE) { wrap.classList.add('off'); $('liveName').textContent = '真实电商未加载'; return; }
    window.LIVE.health().then(function (st) {
      if (st.ok && st.mode === 'snapshot') {
        wrap.classList.add('snap');
        $('liveName').textContent = '真实电商 · 快照';
        wrap.title = '线上是静态托管，没有后端代理；这份是真商品的抓取快照（' + (st.snapshotAt || '') +
                     '）。本地跑 python3 server.py 就是实时检索。';
      } else if (st.ok) {
        wrap.classList.add('on');
        $('liveName').textContent = '真实电商已连 · 网易严选';
        wrap.title = '本地服务：' + (window.LIVE.base() || location.origin) + '（端口 ' + (st.port || '') + '）';
      } else {
        wrap.classList.add('off');
        $('liveName').textContent = '真实电商未连';
        wrap.title = st.error + '。在项目目录运行 python3 server.py，再刷新本页。';
      }
    }).catch(function () {});
  })();

  /* ---------- 模型通道：右上角的指示灯 + 「接入 API」面板 ----------
     两种状态要分清，别混成一句「未连接」：
     · 没填 Key → 公共免费通道（能用，45 秒限 1 次），指示灯黄；
     · 填了 Key → 你的账号（右上角会显示模型名），探测通过就绿。
     没填也能用，指示灯不能吓人；填了不通才要红。 */
  var modelPill = $('modelPill'), modelName = $('modelName');

  function paintModel() {
    var cfg = window.APICFG.load();
    var own = window.APICFG.ready(cfg);
    if (!own) {
      modelPill.className = 'pill';
      modelName.textContent = '公共通道 · 免费';
      modelPill.title = '没填 API Key，用公共免费通道：每 45 秒限 1 次。点「接入 API」填自己的。';
      return;
    }
    modelPill.className = 'pill';
    modelName.textContent = '检测中 · ' + cfg.model;
    window.APICFG.test(cfg).then(function () {
      modelPill.className = 'pill on';
      modelName.textContent = '已接入 · ' + cfg.model;
      modelPill.title = window.APICFG.normBase(cfg.base) + ' · 你的账号';
    }).catch(function (e) {
      modelPill.className = 'pill off';
      modelName.textContent = '接入失败 · ' + cfg.model;
      modelPill.title = e.message + '。点「接入 API」检查。';
    });
  }

  $('apiBtn').addEventListener('click', function () { window.APIUI.open(); });
  window.APIUI.onChange(paintModel);
  paintModel();

  /* 深链：?ask=xxx 打开即演示，方便直接把某条需求发给别人看 */
  (function deepLink() {
    var m = location.search.match(/[?&]ask=([^&]+)/);
    if (!m) return;
    var text = decodeURIComponent(m[1].replace(/\+/g, ' '));
    setTimeout(function () { ask(text); }, 260);
  })();
})();
