"""가상 폰 웹뷰 안의 화면 코드를 부르는 작은 도구. 사용: cdp.py eval '<js>'  |  cdp.py metrics <초>"""
import json, subprocess, sys, time, urllib.request
import websocket

PKG = 'kr.roadpixel.riderwallet'


def sh(*a):
    return subprocess.run(['adb', *a], capture_output=True, text=True).stdout


def connect():
    pid = sh('shell', 'pidof', PKG).split()
    if not pid:
        raise SystemExit('NOPID')
    sh('forward', 'tcp:9333', 'localabstract:webview_devtools_remote_' + pid[0])
    pages = json.load(urllib.request.urlopen('http://127.0.0.1:9333/json', timeout=10))
    pages = [p for p in pages if p.get('type') == 'page']
    page = next((p for p in pages if p['url'].endswith('/index.html')), None)
    if page is None:
        raise SystemExit('NOPAGE ' + ' '.join(p['url'][:60] for p in pages))
    return websocket.create_connection(page['webSocketDebuggerUrl'], suppress_origin=True, timeout=40)


class C:
    def __init__(self):
        self.ws, self.n = connect(), 0

    def call(self, m, **p):
        self.n += 1
        self.ws.send(json.dumps({'id': self.n, 'method': m, 'params': p}))
        while True:
            r = json.loads(self.ws.recv())
            if r.get('id') == self.n:
                return r.get('result', r)


c = C()
if sys.argv[1] == 'eval':
    r = c.call('Runtime.evaluate', expression=sys.argv[2], awaitPromise=True, returnByValue=True)
    print(json.dumps(r.get('exceptionDetails', {}).get('exception', r.get('result', {}).get('value')), ensure_ascii=False))
else:
    s = int(sys.argv[2])
    c.call('Performance.enable')
    g = lambda: {x['name']: x['value'] for x in c.call('Performance.getMetrics')['metrics']}
    a = g(); time.sleep(s); b = g()
    out = {k: round((b[k] - a[k]) / s * 100, 1) for k in ('TaskDuration', 'ScriptDuration', 'RecalcStyleDuration', 'LayoutDuration')}
    out.update(frames=b.get('Frames'), nodes=b.get('Nodes'), heapMB=round(b['JSHeapUsedSize'] / 1e6, 1))
    print(json.dumps(out))
