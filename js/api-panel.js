/* 「接入 API」面板：一个带纸感的薄对话框，不是通用弹窗组件
   ─────────────────────────────────────────────────────────────
   为什么必须自己写这个面板：
   演示用的免费通道（text.pollinations.ai）每 IP 45 秒 1 次，现场讲解必然撞限速，
   「模型决策器」这一栏就成了摆设。晋真实产品里，这一步本来就该是「填自己的 Key」。
   这个面板填完以后，模型决策器走的就是用户自己的账号，限速、token、模型都归他自己。
   ───────────────────────────────────────────────────────────── */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var mask = null;
  var lastFocus = null;
  var onChange = function () {};

  /* 现在的 DeepSeek 模型名：deepseek-flash = DeepSeek-V4.1-Flash，deepseek-v4-pro = V4-Pro。
     deepseek-chat / deepseek-reasoner 已于 2026-07-24 停用，别再当默认值。 */
  var MODEL_SUGGEST = ['deepseek-flash', 'deepseek-v4-pro'];

  function build() {
    if (mask) return mask;
    mask = document.createElement('div');
    mask.className = 'sheet-mask';
    mask.id = 'apiMask';
    mask.innerHTML = '' +
      '<div class="sheet" role="dialog" aria-modal="true" aria-labelledby="apiTitle">' +
        '<div class="sheet-h">' +
          '<div>' +
            '<h2 id="apiTitle">接入自己的模型</h2>' +
            '<p class="sheet-sub">填一个兼容 OpenAI 格式的地址和 Key，模型决策器就用你的账号跑，不再受公共通道 45 秒限速。</p>' +
          '</div>' +
          '<button class="sheet-x" id="apiClose" aria-label="关闭">' +
            '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg>' +
          '</button>' +
        '</div>' +
        '<div class="sheet-b">' +
          '<label class="fld">' +
            '<span>接口地址</span>' +
            '<input id="apiBase" type="text" spellcheck="false" autocomplete="off" placeholder="https://api.deepseek.com">' +
            '<em>填到域名或 /v1 都行，会自动补 /chat/completions</em>' +
          '</label>' +
          '<label class="fld">' +
            '<span>API Key</span>' +
            '<div class="fld-key">' +
              '<input id="apiKey" type="password" spellcheck="false" autocomplete="off" placeholder="sk-...">' +
              '<button class="fld-eye" id="apiEye" type="button" aria-label="显示或隐藏 Key">显示</button>' +
            '</div>' +
            '<em>只存在这台电脑的浏览器里（localStorage），不上传、不经过任何第三方。</em>' +
          '</label>' +
          '<label class="fld">' +
            '<span>模型</span>' +
            '<input id="apiModel" type="text" spellcheck="false" autocomplete="off" list="apiModels" placeholder="deepseek-flash">' +
            '<datalist id="apiModels">' + MODEL_SUGGEST.map(function (m) { return '<option value="' + m + '">'; }).join('') + '</datalist>' +
            '<em>要能调工具的模型。DeepSeek 推荐 <b>deepseek-flash</b>（V4.1-Flash），备选 deepseek-v4-pro。</em>' +
          '</label>' +
          '<div class="fld-note" id="apiNote">' +
            '<b>这个 Key 会出现在哪</b>' +
            '<span>只在你点「发送」时，由这个页面直接请求你填的地址。换电脑、换浏览器都要重新填；共用电脑记得用完点「清除」。</span>' +
          '</div>' +
        '</div>' +
        '<div class="sheet-f">' +
          '<span class="sheet-stat" id="apiStat"></span>' +
          '<div class="sheet-btns">' +
            '<button class="ghost" id="apiClear" type="button">清除</button>' +
            '<button class="ghost" id="apiTest" type="button">测试连通</button>' +
            '<button class="btn primary" id="apiSave" type="button">保存并启用</button>' +
          '</div>' +
        '</div>' +
      '</div>';
    document.body.appendChild(mask);

    $('apiClose').addEventListener('click', close);
    mask.addEventListener('mousedown', function (e) { if (e.target === mask) close(); });
    $('apiEye').addEventListener('click', function () {
      var k = $('apiKey');
      var show = k.type === 'password';
      k.type = show ? 'text' : 'password';
      $('apiEye').textContent = show ? '隐藏' : '显示';
    });
    $('apiTest').addEventListener('click', function () { runTest(); });
    $('apiSave').addEventListener('click', function () { runSave(); });
    $('apiClear').addEventListener('click', function () {
      window.APICFG.clear();
      fill(window.APICFG.load());
      say('已清除。右上角的状态会回到「未接入模型」。', '');
      onChange();
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && mask.classList.contains('open')) close();
    });
    return mask;
  }

  function say(msg, kind) {
    var el = $('apiStat');
    el.textContent = msg || '';
    el.className = 'sheet-stat' + (kind ? ' ' + kind : '');
  }

  function fill(cfg) {
    $('apiBase').value = cfg.base || '';
    $('apiKey').value = cfg.key || '';
    $('apiModel').value = cfg.model || '';
    $('apiKey').type = 'password';
    $('apiEye').textContent = '显示';
    say('');
  }

  function read() {
    return {
      base: $('apiBase').value || window.APICFG.defaults.base,
      key: $('apiKey').value || '',
      model: $('apiModel').value || window.APICFG.defaults.model
    };
  }

  function busy(on) {
    $('apiTest').disabled = !!on;
    $('apiSave').disabled = !!on;
    $('apiTest').textContent = on ? '测试中…' : '测试连通';
  }

  function runTest() {
    var cfg = read();
    if (!cfg.key) { say('先填 API Key。', 'bad'); $('apiKey').focus(); return; }
    busy(true);
    say('正在请求 ' + window.APICFG.normBase(cfg.base) + '/models …');
    window.APICFG.test(cfg).then(function (r) {
      busy(false);
      var has = r.models.indexOf(cfg.model) >= 0;
      say('连上了，这个 Key 能用的模型：' + (r.models.slice(0, 6).join(' / ') || '（接口没返回列表）') +
        (r.models.length && !has ? '。注意：列表里没有 ' + cfg.model : ''), 'ok');
    }).catch(function (e) {
      busy(false);
      say('没连上：' + e.message, 'bad');
    });
  }

  function runSave() {
    var cfg = read();
    if (!cfg.key) { say('先填 API Key，再保存。', 'bad'); $('apiKey').focus(); return; }
    window.APICFG.save(cfg);
    say('已保存。模型决策器会走 ' + window.APICFG.normBase(cfg.base) + ' / ' + cfg.model + '。', 'ok');
    onChange();
    setTimeout(close, 520);
  }

  function open() {
    build();
    lastFocus = document.activeElement;
    fill(window.APICFG.load());
    mask.classList.add('open');
    document.body.classList.add('sheet-lock');
    var s = window.LIVE && window.LIVE.state;
    setTimeout(function () { $('apiBase').focus(); }, 60);
    /* 已经填过的，打开就顺手探一下，省得再点「测试」 */
    if (window.APICFG.ready()) runTest();
    if (s && s.checked && !s.ok) {
      say('附：真实电商那一路也没连上（' + (s.error || '') + '）。那是本地 Python 服务，与这里的 Key 无关。');
    }
  }

  function close() {
    if (!mask) return;
    mask.classList.remove('open');
    document.body.classList.remove('sheet-lock');
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }

  window.APIUI = {
    open: open,
    close: close,
    onChange: function (fn) { onChange = fn; }
  };
})();
