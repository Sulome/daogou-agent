/* 模型决策器（真实 Function Calling）
   ─────────────────────────────────────────────────────────────
   和规则决策器并列的第二种「大脑」，共用同一套工具、同一套校验、同一套 trace。
   这正是 JD 里「按业务场景选模型和框架」的落点：不是所有请求都值得上一次大模型。
   · 规则覆盖不到的表述（没见过的说法、绕弯子的需求）交给它；
   · 它自己决定调哪个工具、填什么参数——工具 JSON Schema 原样交给模型；
   · 返回结果照旧要过 verifyResult，编了就拦。
   通道有两条：
   · 填了自己的 Key（右上角「接入 API」）→ 直连用户给的地址，限速归用户自己；
   · 没填 → 用公共免费通道，45 秒/IP 一次，撞到 402 会明确报出来并切回规则决策器，
     不假装成功——演示里「失败也要看得见」比「永远成功」重要。 */
(function () {
  'use strict';

  var DEFAULT_ENDPOINT = 'https://text.pollinations.ai/openai';
  var DEFAULT_MODEL = 'openai';
  var MAX_STEPS = 6;

  var SYS = [
    '你是电商导购 Agent。用户用中文说需求，你通过调用工具查商品，最后给推荐。',
    '',
    '硬规则（违反即失败）：',
    '1. 只能推荐工具返回过的商品 ID，没查过的商品不许出现。',
    '2. 价格只能引用 calc_price 返回的 subtotal；没调过 calc_price 就不许报到手价。',
    '3. 给推荐理由前必须先调 get_product，理由必须来自返回的 params / pros / cons。',
    '4. 每条推荐都要写一条「要注意」，来自 get_reviews 的 cons 或 get_product 的 note。',
    '5. 库存 0 不能推荐。',
    '6. 用户没说预算就不要假设预算。预算不够要如实说，不要硬凑。',
    '',
    '最后一步：不要再调工具，只输出一个 JSON，不要代码块、不要解释：',
    '{"reply":"给用户看的正文，2-4 句口语，先给结论","picks":[{"id":"P01","why":"为什么是它","watch":"要注意什么"}],"needMore":"还需要问用户的一句话，没有就空字符串"}'
  ].join('\n');

  function parseJSON(s) {
    if (!s) return null;
    var t = String(s).trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
    try { return JSON.parse(t); } catch (e) {}
    var i = t.indexOf('{'), j = t.lastIndexOf('}');
    if (i >= 0 && j > i) { try { return JSON.parse(t.slice(i, j + 1)); } catch (e) {} }
    return null;
  }

  /* 一次模型调用：带超时；402 速率限制原样抛出，由上面决定怎么处理 */
  function chat(endpoint, model, messages, useTools, headers, toolChoice) {
    var body = { model: model, messages: messages, temperature: 0.3 };
    /* DeepSeek 现行模型（deepseek-flash / deepseek-v4-pro）默认开思考模式，
       思考模式不吃 temperature，且给工具调用留的等待时间更长；演示里用 low 换响应速度。
       其它兼容地址不塞这两个字段，免得被不认识的网关拒掉。 */
    if (/^deepseek-/.test(String(model)) || /api\.deepseek\.com/i.test(String(endpoint))) {
      delete body.temperature;
      body.reasoning_effort = 'low';
    }
    if (useTools) { body.tools = window.TOOL_SCHEMAS; body.tool_choice = toolChoice || 'auto'; }

    var ctrl = new AbortController();
    var timer = setTimeout(function () { ctrl.abort(); }, 60000);
    return fetch(endpoint, {
      method: 'POST',
      headers: headers || { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: ctrl.signal
    }).then(function (r) {
      clearTimeout(timer);
      return r.text().then(function (t) {
        var j;
        try { j = JSON.parse(t); } catch (e) { throw new Error('返回不是 JSON：' + t.slice(0, 120)); }
        if (!r.ok) {
          var e = new Error((j.error && (j.error.code || j.error.message)) || ('HTTP ' + r.status));
          e.code = j.error && j.error.code;
          e.status = r.status;
          e.retryAfter = (j.error && j.error.message || '').match(/after (\d+)s/);
          throw e;
        }
        if (!j.choices || !j.choices[0]) throw new Error('返回缺少 choices');
        return j;
      });
    }, function (e) {
      clearTimeout(timer);
      if (e && e.name === 'AbortError') throw new Error('模型 60 秒没响应，超时中止');
      throw new Error('请求发不出去：' + ((e && e.message) || '网络错误') +
        '（自填的地址必须允许浏览器跨域，且是 https）');
    });
  }

  /**
   * 模型决策器工厂，签名与 plannerRules 完全一致，可热切换。
   */
  window.plannerLLM = function (question, opts) {
    opts = opts || {};
    return function (ctx) {
      /* 通道解析：用户在「接入 API」里填了 Key 就走他自己的账号，否则退回公共免费通道。
         每次调用现算，不缓存——用户可能刚填完 Key 就重跑，不该还要刷新页面。 */
      var own = !opts.endpoint && window.APICFG && window.APICFG.ready();
      var cfg = (window.APICFG && window.APICFG.active(opts)) || {
        endpoint: opts.endpoint || window.LLM_ENDPOINT || DEFAULT_ENDPOINT,
        model: opts.model || window.LLM_MODEL || DEFAULT_MODEL,
        headers: { 'Content-Type': 'application/json' }
      };
      var endpoint = cfg.endpoint;
      var model = cfg.model;
      var headers = cfg.headers;
      var messages = [
        { role: 'system', content: SYS },
        { role: 'user', content: question }
      ];
      var step = 0;

      ctx.emit({
        type: 'plan',
        label: '模型决策器接管：把 ' + ((window.TOOL_SCHEMAS && window.TOOL_SCHEMAS.length) || 0) + ' 个工具的 JSON Schema 交给 ' +
          model + (own ? '（你的 API）' : '（公共免费通道）') + '，由它自己选'
      });

      /* DeepSeek 现行模型带 tools 时必须完整回传 reasoning_content，删了会 400；
         其它网关（公共通道）反过来，上一轮的 CoT 塞回去既费 token 又可能被拒，要删。 */
      var isDeepSeek = /^deepseek-/.test(String(model)) || /api\.deepseek\.com/i.test(String(endpoint));
      function keepCot(msg) {
        if (!msg) return msg;
        if (!msg.reasoning_content || isDeepSeek) return msg;
        var m = Object.assign({}, msg);
        delete m.reasoning_content;
        return m;
      }

      function loop() {
        if (step >= MAX_STEPS) {
          ctx.emit({ type: 'error', label: '超过 ' + MAX_STEPS + ' 步仍未收敛，主动中止' });
          return Promise.reject(new Error('超过最大步数'));
        }
        step++;
        ctx.emit({ type: 'think', label: '模型第 ' + step + ' 轮推理' });

        return chat(endpoint, model, messages, true, headers).then(function (j) {
          var msg = keepCot(j.choices[0].message);
          messages.push(msg);
          var calls = msg.tool_calls || [];

          if (!calls.length) {
            var obj = parseJSON(msg.content);
            if (obj) return obj;
            /* 没给 JSON → 再要一次。DeepSeek 这边保留 tools 但禁掉 tool_choice，
               这样前面几轮的 reasoning_content 仍然合法；别的网关就直接不带工具再问一次。 */
            ctx.emit({ type: 'repair', label: '模型没按格式输出，要求它只回 JSON' });
            messages.push({ role: 'user', content: '只输出那个 JSON 对象，不要任何其它文字。' });
            return chat(endpoint, model, messages, isDeepSeek, headers, isDeepSeek ? 'none' : '').then(function (j2) {
              var m2 = keepCot(j2.choices[0].message);
              messages.push(m2);
              return parseJSON(m2.content) || { reply: String(m2.content || '').slice(0, 300), picks: [], needMore: '' };
            });
          }

          /* 串行执行工具调用（并发也行，但串行更好讲清楚上下文怎么长起来的） */
          return calls.reduce(function (chain, c) {
            return chain.then(function () {
              var name = c.function && c.function.name;
              var args = {};
              try { args = JSON.parse(c.function.arguments || '{}'); } catch (e) {}
              var out = ctx.callAsync ? ctx.callAsync(name, args) : ctx.call(name, args);
              return Promise.resolve(out).then(function (resolved) {
                messages.push({ role: 'tool', tool_call_id: c.id, content: JSON.stringify(resolved) });
                ctx.compress && ctx.compress();
              });
            });
          }, Promise.resolve()).then(loop);
        });
      }

      return loop().catch(function (e) {
        /* 402：免费通道限速。说清楚，然后让上层切回规则决策器，而不是假装成功 */
        if (e.code === 'FREE_LIMIT') {
          var wait = e.retryAfter ? e.retryAfter[1] : '45';
          ctx.emit({ type: 'error', label: '免费通道限速：每 45 秒 1 次请求（还要等 ' + wait + ' 秒）。这是通道限制，不是 Agent 出错。' });
          throw new Error('RATE_LIMIT:' + wait);
        }
        /* 自填通道的 401/402/429 是「你账号那边的问题」，要把话说到能动手改 */
        if (own && e.status === 401) {
          throw new Error('API_KEY_INVALID:API Key 被拒了（401）');
        }
        if (own && e.status === 402) {
          throw new Error('API_BALANCE:这个 Key 余额不足（402）');
        }
        if (own && e.status === 429) {
          throw new Error('API_RATELIMIT:这个 Key 被限流了（429）');
        }
        throw e;
      });
    };
  };
})();
