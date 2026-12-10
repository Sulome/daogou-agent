#!/usr/bin/env python3
"""把 css/js 全部内联成一个 HTML 单文件，方便直接发给别人双击打开。
   用法：python3 build.py  →  dist/导购Agent.html
"""
import re, os, io, datetime

ROOT = os.path.dirname(os.path.abspath(__file__))
html = io.open(os.path.join(ROOT, 'index.html'), encoding='utf-8').read()

def read(rel):
    return io.open(os.path.join(ROOT, rel), encoding='utf-8').read()

# 1) 内联样式表
def css_repl(m):
    href = m.group(1)
    return '<style>\n' + read(href) + '\n</style>'
html = re.sub(r'<link rel="stylesheet" href="([^"]+)">', css_repl, html)

# 2) 内联脚本（保持顺序，逐个替换 script src）
def js_repl(m):
    src = m.group(1)
    body = read(src)
    # 防止脚本内容里出现 </script> 提前闭合
    body = body.replace('</script>', '<\\/script>')
    return '<script>/* ' + src + ' */\n' + body + '\n</script>'
html = re.sub(r'<script src="([^"]+)"></script>', js_repl, html)

os.makedirs(os.path.join(ROOT, 'dist'), exist_ok=True)
out = os.path.join(ROOT, 'dist', '导购Agent.html')
io.open(out, 'w', encoding='utf-8').write(html)
print('写出', out, len(html), 'bytes')
