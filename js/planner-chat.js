/* 对话决策器：一个能聊天、也能真去查商品的决策器
   ─────────────────────────────────────────────────────────────
   和「规则 / 模型（只导购）」的区别：
   · 规则决策器把每句话都当导购需求；用户问「耳机怎么挑」它只会去搜耳机。
   · 这个决策器先判断你是在聊天还是在买东西：
       - 聊天 / 问知识 / 问挑法 / 让你比较讲道理 → 直接用模型回答，不查库；
       - 要推荐 / 要比价 / 问某件值不值 → 必须调工具查真数据，再回答。
   · 带上下文：多轮对话记得住上一句（预算、型号、排除掉的东西）。
   需要自己的 API Key（右上角「接入 API」）。没填就走回原来的本地路由，
   不会拿公共免费通道（45 秒 1 次）来陪聊——那样每句话都要等 45 秒，体验更差。 */
(function () {
  'use strict';

  var MAX_STEPS = 6;

  var SYS = [
    '你是「导购 Agent」——一个懂消费决策的中文助手。你既会聊天，也能真的去查商品。',
    '',
    '先判断用户这句话属于哪一类，再决定怎么做：',
    'A. 只是想聊、问知识、问「怎么挑」、让你比较或讲道理 → 直接用你自己的知识回答，不要调工具。',
    '   回答要像人说话：先给结论，再给两三条具体理由，别念产品说明书，别堆术语。',
    'B. 要你推荐、挑一件、比价、问某件商品值不值 → 必须先调用工具查真实数据，不许凭记忆编商品。',
    '',
    '调工具时的硬规则（违反即失败）：',
    '1. 只能推荐工具返回过的商品 ID，没查过的商品不许出现在 picks 里。',
    '2. 到手价只能引用 calc_price 返回的 subtotal；没调过 calc_price 就不许报具体价格。',
    '3. 推荐理由必须来自 get_product 的 params / pros；「要注意」必须来自 get_reviews 的 cons 或 get_product 的 note。',
    '4. 库存 0 不能推荐。',
    '5. 用户没说预算就不要假设预算；预算不够要如实说，不要硬凑。',
    '',
    '你可以记得前面几轮说过的话（预算、排除掉的型号、用途）。用户说「那第二个呢」这种，结合上文回答。',
    '',
    '最后一步（不再调工具时）只输出一个 JSON，不要代码块、不要解释、不要在 JSON 外写字：',
    '{"reply":"给用户看的正文，口语，先给结论","picks":[{"id":"P01","why":"为什么是它","watch":"要注意什么"}],"needMore":"还需要问用户的一句话，没有就空字符串"}',
    '',
    'picks 只在真的推荐了商品时才有；纯粹聊天、讲道理、回答问题就留空数组 []。'
  ].join('\n');

  function parseJSON(s) {
    if (!s) return null;
    var t = String(s).trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
    try { return JSON.parse(t); } catch (e) {}
    var i = t.indexOf('{'), j = t.lastIndexOf('}');
    if (i >= 0 && j > i) { try { return JSON.parse(t.slice(i, j + 1)); } catch (e) {} }
    return null;
  }

  function chat(endpoint, model, messages, useTools, headers, toolChoice) {
    var body = { model: model, messages: messages, temperature: 0.6 };
    /* DeepSeek 现行模型默认开思考模式：不吃 temperature，用 low 换响应速度 */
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
   * 对话决策器，签名与其它 planner 一致。
   * 多轮历史从 window.CHAT_HISTORY 读（由界面层维护），格式 [{role, content}]。
   */
  window.plannerChat = function (question) {
    return function (ctx) {
      var cfg = (window.APICFG && window.APICFG.active()) || null;
      /* 没 Key 不能借公共免费通道陪聊：那个通道 45 秒 1 次，问一句等 45 秒，比不做还糟。
         这里直接拦下来，界面会提示去「接入 API」。 */
      if (!cfg || !cfg.key) throw new Error('NO_KEY:还没有接入 API Key');
      var endpoint = cfg.endpoint, model = cfg.model, headers = cfg.headers;

      var history = (window.CHAT_HISTORY || []).slice(-12);
      var messages = [{ role: 'system', content: SYS }];
      history.forEach(function (m) {
        if (m && m.role && m.content) messages.push({ role: m.role, content: String(m.content).slice(0, 2000) });
      });
      messages.push({ role: 'user', content: question });

      var step = 0;
      var usedTools = false;

      ctx.emit({
        type: 'plan',
        label: '对话决策器接管：' + model + ' 先判断这句是聊天还是要查商品' +
          (history.length ? '，带上前面 ' + Math.floor(history.length / 2) + ' 轮对话' : '')
      });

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
            if (obj) {
              obj.meta = obj.meta || {};
              /* 没调工具时，正文里的数字是他自己说的（比如「800 块在耳机里算中端」），
                 不该按「必须来自算价工具」去判伪。有 picks 时仍然严格。 */
              if (!usedTools) obj.meta.strictPrice = false;
              return obj;
            }
            ctx.emit({ type: 'repair', label: '模型没按格式输出，要求它只回 JSON' });
            messages.push({ role: 'user', content: '只输出那个 JSON 对象，不要任何其它文字。' });
            return chat(endpoint, model, messages, isDeepSeek, headers, isDeepSeek ? 'none' : '').then(function (j2) {
              var m2 = keepCot(j2.choices[0].message);
              messages.push(m2);
              var o2 = parseJSON(m2.content);
              if (!o2) o2 = { reply: String(m2.content || '').slice(0, 400), picks: [], needMore: '' };
              o2.meta = o2.meta || {};
              if (!usedTools) o2.meta.strictPrice = false;
              return o2;
            });
          }

          usedTools = true;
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
        if (e.status === 401) throw new Error('API_KEY_INVALID:API Key 被拒了（401）');
        if (e.status === 402) throw new Error('API_BALANCE:这个 Key 余额不足（402）');
        if (e.status === 429) throw new Error('API_RATELIMIT:这个 Key 被限流了（429）');
        throw e;
      });
    };
  };
})();
