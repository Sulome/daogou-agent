#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""本地服务：静态页 + 真实电商商品查询代理（网易严选公开接口）。

为什么要它：严选的商品接口不支持 CORS，浏览器里 fetch 会被挡死；
公共 CORS 代理实测全挂（r.jina.ai 超时、codetabs 521、scrape.do 要 token）。
所以工程自带一个只用标准库的小服务：转发 + 归一化，顺便把字段翻译成
Agent 认得的结构。

用法：
    python3 server.py            # 起在 8765，自动打开浏览器
    python3 server.py --port 9000 --no-open

接口：
    GET /api/health                     健康检查（前端用它判断要不要走真实数据）
    GET /api/search?keyword=工学椅&size=10
    GET /api/item?id=Y4059667           详情 + 真实评论（好评/差评各取几条）
"""
import json
import os
import re
import socket
import sys
import threading
import urllib.error
import urllib.parse
import urllib.request
import webbrowser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.dirname(os.path.abspath(__file__))
UPSTREAM = 'https://you.163.com'
UA = ('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 '
      '(KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36')

# 搜索结果的临时缓存：搜过的东西才能在详情/评论里用（严选没有免鉴权的详情接口）
ITEM_CACHE = {}
CACHE_LOCK = threading.Lock()
CACHE_MAX = 500


def http_get(url, timeout=12):
    req = urllib.request.Request(url, headers={
        'User-Agent': UA,
        'Referer': UPSTREAM + '/',
        'Accept': 'application/json, text/plain, */*',
    })
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode('utf-8', 'ignore'))


def money(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return 0.0


def specs_of(it):
    out = []
    for spec in (it.get('skuSpecList') or []):
        for v in (spec.get('skuSpecValueList') or []):
            name = (v.get('value') or '').strip()
            if name and name not in out:
                out.append(name)
    return out[:8]


def normalize(it):
    """把严选的搜索结果翻成 Agent 的字段结构。
    只翻译真实存在的字段——评分、参数这些接口没给，就留空，前端不许编。"""
    raw_id = it.get('id')
    title = (it.get('name') or '').strip()
    return {
        'id': 'Y%s' % raw_id,
        'source': 'yanxuan',
        'title': title,
        'brand': brand_of(title),
        'price': money(it.get('retailPrice')),
        'listPrice': money(it.get('counterPrice')),
        'sold': int(money(it.get('sellVolume'))),
        'pic': it.get('primaryPicUrl') or it.get('listPicUrl') or '',
        'url': '%s/item/detail?id=%s' % (UPSTREAM, raw_id),
        'specs': specs_of(it),
        'desc': (it.get('simpleDesc') or '').strip(),
        'soldOut': bool(it.get('soldOut')),
    }


def brand_of(title):
    """标题里没有单独的 brand 字段，取开头到第一个空格的短词，没有就用店铺名兜底。"""
    head = re.split(r'[\s（(【]', title.strip())[0]
    return head[:12] if head else '严选'


def handle_search(qs):
    keyword = (qs.get('keyword', [''])[0] or '').strip()
    if not keyword:
        return 400, {'ok': False, 'error': '缺少 keyword'}
    try:
        size = max(1, min(40, int(qs.get('size', ['10'])[0])))
    except ValueError:
        size = 10
    url = '%s/xhr/search/search.json?%s' % (UPSTREAM, urllib.parse.urlencode({
        'keyword': keyword, 'size': size, 'page': 1}))
    try:
        data = http_get(url)
    except Exception as e:
        return 502, {'ok': False, 'error': '上游请求失败：%s' % e}

    node = ((data.get('data') or {}).get('directly') or {}).get('searcherResult') or {}
    raw_items = node.get('result') or []
    items = [normalize(x) for x in raw_items]
    with CACHE_LOCK:
        for x in raw_items:
            if len(ITEM_CACHE) < CACHE_MAX:
                ITEM_CACHE[str(x.get('id'))] = x
    return 200, {
        'ok': True,
        'source': 'yanxuan',
        'keyword': keyword,
        'total': ((node.get('pagination') or {}).get('total')) or len(items),
        'items': items,
    }


def handle_item(qs):
    pid = (qs.get('id', [''])[0] or '').strip()
    m = re.match(r'^[Yy]?(\d{5,})$', pid)
    if not m:
        return 400, {'ok': False, 'error': '商品 ID 不合法：%s' % pid}
    raw_id = m.group(1)
    with CACHE_LOCK:
        raw = ITEM_CACHE.get(raw_id)
    if not raw:
        return 404, {'ok': False, 'error': '这件商品不在本次会话的检索结果里，先搜一次再来查详情'}

    item = normalize(raw)
    comments = fetch_comments(raw_id)
    item['comments'] = comments
    return 200, {'ok': True, 'item': item}


# 「刚打开」「还没用」「已收到」这类不算评价内容：不是夸也不是骂，是物流回执。
# 直接当推荐理由贴出去，用户一眼就看出是拿评论凑的。
NOT_A_REVIEW = re.compile(
    r'^(收到|已收到|刚收到|刚打开|还没|没有用|暂时|先给个|好评|不错|可以|还行|一般般?|'
    r'看起来|包装|物流|快递|发货|还没用|待用|试用中|用用看|先评价|习惯性)'
)
MEANINGFUL_MIN = 10

# 不是人写的评价，是系统占位或二次加工：拿去当推荐理由会翻车
NOT_HUMAN = re.compile(r'系统默认为好评|未及时进行评价|原评论[:：]|重写后[:：]|默认好评|此用户没有填写评价')

# 好评里带转折的，多半是「还行但有小毛病」，不能整条当卖点，要排到后面
TURNING = re.compile(r'但是|但就是|就是|可惜|缺点|美中不足|不太|不满意|退货|换货|差评|一般')


def review_ok(text):
    """一条评论值不值得当依据：够长、不是物流回执、不是系统占位、不是二次加工。"""
    t = re.sub(r'\s+', ' ', text).strip()
    if len(t) < MEANINGFUL_MIN:
        return False
    if NOT_A_REVIEW.match(t):
        return False
    if NOT_HUMAN.search(t):
        return False
    return True


def fetch_pages(raw_id, pages, size=30, order_by=0):
    """翻几页评论，返回 (评论行, 该商品真实评价总数)。翻不动就返回已拿到的。"""
    rows, total = [], 0
    for p in range(1, pages + 1):
        url = '%s/xhr/comment/listByItemByTag.json?%s' % (UPSTREAM, urllib.parse.urlencode({
            'itemId': raw_id, 'page': p, 'size': size, 'orderBy': order_by}))
        try:
            data = http_get(url, timeout=10)
        except Exception:
            break
        node = data.get('data') or {}
        if not total:
            total = int(money((node.get('pagination') or {}).get('total')))
        batch = node.get('commentList') or []
        if not batch:
            break
        rows.extend(batch)
    return rows, total


def fetch_comments(raw_id):
    """真实评论。默认排序（orderBy=0）是好中差混排、能翻页；
    orderBy=1 会把低分的往前挪一点，但也不是严格按星级排。
    所以两路都取：默认排序拿好评，orderBy=1 捞差评，合起来去重。
    拿不到就返回空，不编。"""
    r1, total = fetch_pages(raw_id, pages=2, size=30, order_by=0)
    r2, _ = fetch_pages(raw_id, pages=2, size=30, order_by=1)
    rows = r1 + r2

    seen = set()
    pros, cons = [], []
    for c in rows:
        text = (c.get('content') or '').strip()
        star = int(money(c.get('star'))) or 5
        if not text or not review_ok(text):
            continue
        short = re.sub(r'\s+', ' ', text)[:80]
        key = short[:20]
        if key in seen:
            continue
        seen.add(key)
        if star <= 3:
            if len(cons) < 4:
                cons.append(short)
        elif star >= 4:
            if len(pros) < 8:
                pros.append(short)
    # 好评排序：不带转折的、写得具体（长）的排前面；带「就是/但是」的往后放
    pros.sort(key=lambda x: (1 if TURNING.search(x) else 0, -len(x)))
    return {'ok': True, 'total': total, 'sampled': len(rows), 'pros': pros[:4], 'cons': cons}


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=ROOT, **kw)

    def log_message(self, fmt, *args):
        sys.stderr.write('[%s] %s\n' % (self.log_date_time_string(), fmt % args))

    def _cors(self):
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Headers', '*')
        self.send_header('Access-Control-Allow-Methods', 'GET, OPTIONS')

    def _json(self, code, obj):
        body = json.dumps(obj, ensure_ascii=False).encode('utf-8')
        self.send_response(code)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self._cors()
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors()
        self.end_headers()

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        path, qs = parsed.path, urllib.parse.parse_qs(parsed.query)
        if path == '/api/health':
            return self._json(200, {'ok': True, 'source': 'yanxuan', 'provider': UPSTREAM})
        if path == '/api/search':
            code, obj = handle_search(qs)
            return self._json(code, obj)
        if path == '/api/item':
            code, obj = handle_item(qs)
            return self._json(code, obj)
        if path == '/':
            self.path = '/index.html'
        return super().do_GET()


def free_port(start):
    for p in range(start, start + 20):
        with socket.socket() as s:
            try:
                s.bind(('127.0.0.1', p))
                return p
            except OSError:
                continue
    raise SystemExit('8765 起连续 20 个端口都被占用了')


def main():
    port = 8765
    args = sys.argv[1:]
    if '--port' in args:
        port = int(args[args.index('--port') + 1])
    else:
        port = free_port(port)

    srv = ThreadingHTTPServer(('127.0.0.1', port), Handler)
    url = 'http://127.0.0.1:%d/' % port
    print('导购 Agent 已启动：%s' % url)
    print('  真实商品查询走 /api/search，Ctrl+C 停止')
    if '--no-open' not in args:
        threading.Timer(0.6, lambda: webbrowser.open(url)).start()
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print('\n已停止')


if __name__ == '__main__':
    main()
