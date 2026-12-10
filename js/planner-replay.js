/* 模型决策器的「录播回放」：一次真实运行的完整过程，按原顺序演给访客看。
   ─────────────────────────────────────────────────────────────
   为什么要这个东西：演示用的免费模型通道是「每 IP 45 秒 1 次」，现场把模型跑通
   全靠运气。与其在讲解时赌网络，不如把一次真实跑通的轨迹录下来离线演。
   · 数据来自 js/llm-replay.js，是真实请求、真实 tool_calls、真实工具返回，没改写；
   · 回放时工具**真的会执行**（同一套 ctx.call），只是参数是录好的，所以卡片上的
     价格、库存、差评都还是当前数据的真值；
   · 界面会明确标「这是录播」，不假装是实时请求——演示可以取巧，但不能骗人。 */
(function () {
  'use strict';

  window.plannerReplay = function (question, opts) {
    return function (ctx) {
      var rec = window.LLM_REPLAY;
      if (!rec || !rec.trace) {
        return Promise.reject(new Error('没有录播数据（js/llm-replay.js 没加载）'));
      }
      ctx.emit({ type: 'plan', label: '回放一次真实模型运行：' + (rec.date || '') + ' / ' + (rec.model || '') + ' 模型，' + (rec.tools || 0) + ' 次工具调用' });
      ctx.emit({ type: 'plan', label: '录播回答的是另一句需求，下面按原轨迹演一遍，工具真的会执行' });

      var chain = Promise.resolve();
      rec.trace.forEach(function (step) {
        chain = chain.then(function () {
          if (step.type === 'tool') {
            /* 工具真跑：参数用录好的，结果用当前数据的真值 —— 回放的是过程，不是假结果 */
            var out = ctx.call(step.tool, step.args || {});
            if (out && out.ok === false) {
              ctx.emit({ type: 'error', label: '这一步按录播参数没跑通：' + out.error });
            }
          } else if (step.type === 'think' || step.type === 'plan' || step.type === 'guard') {
            ctx.emit({ type: step.type, label: step.label });
          }
          return new Promise(function (r) { setTimeout(r, 420); });  /* 让人看清每一步 */
        });
      });

      return chain.then(function () {
        return {
          reply: rec.reply,
          picks: (rec.picks || []).slice(),
          needMore: '',
          meta: { intent: null, replay: true }
        };
      });
    };
  };
})();
