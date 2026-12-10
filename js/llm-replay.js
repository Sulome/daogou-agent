/* 一次真实模型运行的原样记录（离线录播用）。
   为什么要有：免费通道每 IP 45 秒只能跑 1 次，现场点「模型」决策器大概率撞限速；
   把一次真实跑通的完整过程录下来，现场可以回放，工具调用参数和回复一个字没改。
   录于 2026-12-10，模型 openai，共 4 次工具调用、端到端 193 秒。 */
window.LLM_REPLAY = {
 "question": "我老是出差住酒店，房间里吵得睡不着，想搞点能挡住噪音的东西，五百以内",
 "reply": "五百以内我会优先选听岳智能睡眠耳塞，单件到手 349 元；它有被动隔音和白噪音，评价提到能盖住隔壁说话，侧睡也不硌。",
 "picks": [
  {
   "id": "P27",
   "why": "入耳式被动隔音加 App 白噪音，单次续航 9 小时，适合酒店睡觉时遮挡环境声。",
   "watch": "iOS 不支持主动降噪切换，且 App 偶尔连不上；如果你用 iPhone，功能会受限。"
  }
 ],
 "trace": [
  {
   "type": "plan",
   "label": "模型决策器接管：把 5 个工具的 JSON Schema 交给 openai，由它自己选"
  },
  {
   "type": "think",
   "label": "模型第 1 轮推理"
  },
  {
   "type": "tool",
   "label": "调用 search_products",
   "tool": "search_products",
   "args": {
    "category": "care",
    "keywords": [
     "睡眠",
     "隔音",
     "降噪",
     "耳塞"
    ],
    "budget_max": 500,
    "require_stock": true,
    "sort": "relevance"
   },
   "ms": 3,
   "summary": "返回 1 条候选（共 1 条）"
  },
  {
   "type": "think",
   "label": "模型第 2 轮推理"
  },
  {
   "type": "tool",
   "label": "调用 get_product",
   "tool": "get_product",
   "args": {
    "id": "P27"
   },
   "ms": 1,
   "summary": "P27 完整参数 4 项"
  },
  {
   "type": "think",
   "label": "模型第 3 轮推理"
  },
  {
   "type": "tool",
   "label": "调用 get_reviews",
   "tool": "get_reviews",
   "args": {
    "id": "P27",
    "focus": "遮噪、出差酒店睡眠、连接稳定性"
   },
   "ms": 1,
   "summary": "P27 好评 2 / 差评 2"
  },
  {
   "type": "think",
   "label": "模型第 4 轮推理"
  },
  {
   "type": "tool",
   "label": "调用 calc_price",
   "tool": "calc_price",
   "args": {
    "id": "P27",
    "qty": 1
   },
   "ms": 1,
   "summary": "P27 × 1 到手 349 元"
  },
  {
   "type": "think",
   "label": "模型第 5 轮推理"
  },
  {
   "type": "guard",
   "label": "自检通过：引用的商品和价格全部有工具依据"
  }
 ],
 "model": "公共免费通道 gpt-6-luna-classic",
 "date": "2026-12-10",
 "tools": 4,
 "ms": 193199
};
