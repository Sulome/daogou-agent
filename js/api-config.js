/* 模型接入配置：把自己的大模型 API Key 填进来，网页直接用它做决策
   ─────────────────────────────────────────────────────────────
   为什么放在前端直连而不是走本地服务中转：
   · 这是个纯静态页面，发给别人双击就能开；要求对方先跑一个 Python 服务才能用模型，
     门槛太高，也让「接入 API」这件事变成一个假功能。
   · DeepSeek 官方 API 的预检响应放行浏览器跨域（Access-Control-Allow-Origin 回源、
     允许 authorization / content-type），前端直连是可行的。
   代价与边界（必须写清楚，不能瞒着）：
   · Key 存在 localStorage，只在这台电脑的这个浏览器里；不上传、不经过第三方。
   · 谁拿到这台电脑的浏览器数据，谁就能拿到 Key。共用电脑要记得点「清除」。
   · 界面默认走 api.deepseek.com；换任何兼容 OpenAI 格式的地址都能用。
   ───────────────────────────────────────────────────────────── */
(function () {
  'use strict';

  var STORE_KEY = 'dg.api.v1';

  var FALLBACK = {
    base: 'https://api.deepseek.com',
    /* DeepSeek 现在的模型名：deepseek-flash = DeepSeek-V4.1-Flash，deepseek-v4-pro = V4-Pro。
       旧的 deepseek-chat / deepseek-reasoner 已于 2026-07-24 停用。 */
    model: 'deepseek-flash',
    key: ''
  };

  /* 用户可能粘进来各种形态的地址，统一收敛成「根地址 + /chat/completions」：
     https://api.deepseek.com
     https://api.deepseek.com/
     https://api.deepseek.com/v1
     https://api.deepseek.com/v1/chat/completions
     都要能认。 */
  function normBase(u) {
    var s = String(u || '').trim();
    if (!s) s = FALLBACK.base;
    if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
    s = s.replace(/\s+/g, '');
    s = s.replace(/\/+$/, '');
    s = s.replace(/\/chat\/completions$/i, '');
    return s;
  }

  /* 老版本默认存的是 deepseek-chat，这个模型名 2026-07-24 已停用，
     浏览器里存着旧值的，不手动改就会一直 404 —— load 时顺手迁到新模型名。 */
  var RETIRED = ['deepseek-chat', 'deepseek-reasoner'];

  function load() {
    var cfg = { base: FALLBACK.base, model: FALLBACK.model, key: '' };
    try {
      var raw = localStorage.getItem(STORE_KEY);
      if (raw) {
        var o = JSON.parse(raw) || {};
        if (o.base) cfg.base = normBase(o.base);
        if (o.model) cfg.model = String(o.model).trim();
        if (o.key) cfg.key = String(o.key).trim();
        if (RETIRED.indexOf(cfg.model) >= 0 && /deepseek\.com/i.test(cfg.base)) {
          cfg.model = FALLBACK.model;
        }
      }
    } catch (e) { /* 隐私模式 / 存了坏 JSON：退回默认，不炸 */ }
    return cfg;
  }

  function save(cfg) {
    var out = {
      base: normBase(cfg && cfg.base),
      model: String((cfg && cfg.model) || FALLBACK.model).trim(),
      key: String((cfg && cfg.key) || '').trim()
    };
    try { localStorage.setItem(STORE_KEY, JSON.stringify(out)); } catch (e) {}
    return out;
  }

  function clear() {
    try { localStorage.removeItem(STORE_KEY); } catch (e) {}
  }

  /* 配置齐不齐：三个字段都在才算「已接入」 */
  function ready(cfg) {
    var c = cfg || load();
    return !!(c.key && c.base && c.model);
  }

  /* 真正请求时用的一份解析结果：面板里存的配置 < window.LLM_* 覆盖 */
  function active(opts) {
    var c = load();
    opts = opts || {};
    var endpoint = opts.endpoint || window.LLM_ENDPOINT || (normBase(c.base) + '/chat/completions');
    var model = opts.model || window.LLM_MODEL || c.model || FALLBACK.model;
    var key = opts.key || c.key || '';
    return { endpoint: endpoint, model: model, key: key, base: normBase(c.base), headers: headers(key) };
  }

  function headers(key) {
    var h = { 'Content-Type': 'application/json' };
    if (key) h['Authorization'] = 'Bearer ' + key;
    return h;
  }

  /* 连通性测试：拉一次 /models。比「发一条 chat」便宜，也不会耗 token。
     401 说明 Key 不对，404 说明地址不对，网络错误说明跨域或断网——分开写清楚。 */
  function test(cfg) {
    var c = cfg || load();
    var base = normBase(c.base);
    if (!c.key) return Promise.reject(new Error('还没填 API Key'));
    var ctrl = new AbortController();
    var timer = setTimeout(function () { ctrl.abort(); }, 20000);
    return fetch(base + '/models', {
      method: 'GET',
      headers: { 'Authorization': 'Bearer ' + c.key },
      signal: ctrl.signal,
      cache: 'no-store'
    }).then(function (r) {
      clearTimeout(timer);
      return r.text().then(function (t) {
        var j;
        try { j = JSON.parse(t); } catch (e) { j = null; }
        if (r.status === 401) throw new Error('Key 不对（401）');
        if (r.status === 403) throw new Error('Key 没权限（403）');
        if (r.status === 404) throw new Error('地址不对（404），检查 Base URL');
        if (!r.ok) throw new Error((j && j.error && (j.error.message || j.error.code)) || ('HTTP ' + r.status));
        var models = (j && j.data) || [];
        return {
          ok: true,
          models: models.map(function (m) { return m && m.id; }).filter(Boolean)
        };
      });
    }).catch(function (e) {
      clearTimeout(timer);
      if (e && e.name === 'AbortError') throw new Error('超时（20 秒没响应）');
      if (e && /Failed to fetch|NetworkError|Load failed/i.test(e.message || '')) {
        throw new Error('连不上：可能是地址写错、断网，或这个地址不允许浏览器跨域');
      }
      throw e;
    });
  }

  window.APICFG = {
    defaults: FALLBACK,
    load: load,
    save: save,
    clear: clear,
    ready: ready,
    active: active,
    headers: headers,
    normBase: normBase,
    test: test
  };
})();
