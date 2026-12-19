#!/usr/bin/env python3
"""RoadPixel 주행 데이터 받는 서버 (표준 라이브러리만 사용).
Caddy(https) 뒤에서 127.0.0.1:8080 으로 듣는다.

  PUT    /v1/live/<기기>/<세션>/<NNNN.json>   위치·충격 기록 조각
  PUT    /v1/clips/<기기>/<날짜>/<이름>.mp4   모자이크 끝난 영상
  DELETE /v1/me/<기기>                        내가 올린 것 전부 지우기
  GET    /v1/health

인증: 'Authorization: Bearer <기기 비밀키>'. 처음 보낸 키의 해시를 저장하고, 그 뒤엔 같은 키만 받는다.
수입·사진·메모는 서버가 한 번 더 걸러서 저장하지 않는다.
"""
import hashlib, hmac, json, os, re, shutil, sys, tempfile, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.environ.get('RP_DATA', '/var/lib/roadpixel')
PORT = int(os.environ.get('RP_PORT', '8080'))
MAX_JSON = 2 * 1024 * 1024
MAX_CLIP = 120 * 1024 * 1024
DEV_QUOTA = 3 * 1024 ** 3
MIN_FREE = 5 * 1024 ** 3
BANNED = {'income', 'memo', 'photo', 'photos', 'clips', 'pay', 'salary', 'earn', 'revenue'}
DEV_RE = re.compile(r'^[0-9a-f]{16}$')
SEG_RE = re.compile(r'^[A-Za-z0-9][A-Za-z0-9_.-]{0,59}$')
KEY_RE = re.compile(r'^[A-Za-z0-9_-]{16,128}$')
LOCK = threading.Lock()


def strip(o):
    if isinstance(o, dict):
        return {k: strip(v) for k, v in o.items() if str(k).lower() not in BANNED}
    if isinstance(o, list):
        return [strip(v) for v in o]
    return o


def dev_bytes(dev):
    n = 0
    for sub in ('live', 'clips'):
        for d, _, fs in os.walk(os.path.join(ROOT, sub, dev)):
            for f in fs:
                try: n += os.path.getsize(os.path.join(d, f))
                except OSError: pass
    return n


class H(BaseHTTPRequestHandler):
    server_version = 'roadpixel'
    protocol_version = 'HTTP/1.1'

    def log_message(self, fmt, *a):
        sys.stderr.write('%s %s\n' % (self.command, self.path.split('?')[0]) + '')

    def out(self, code, obj):
        b = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(b)))
        self.cors()
        self.end_headers()
        self.wfile.write(b)

    def cors(self):
        # 앱 화면(웹뷰·브라우저)이 직접 부를 수 있게. 쿠키가 아니라 Bearer 키로 인증하므로 * 로 열어도 안전
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Headers', 'Authorization, Content-Type')
        self.send_header('Access-Control-Allow-Methods', 'GET, PUT, DELETE, OPTIONS')
        self.send_header('Access-Control-Max-Age', '86400')

    def do_OPTIONS(self):
        self.send_response(204)
        self.cors()
        self.send_header('Content-Length', '0')
        self.end_headers()

    def drain(self, n):
        try:
            while n > 0:
                c = self.rfile.read(min(n, 65536))
                if not c: break
                n -= len(c)
        except Exception: pass

    def auth(self, dev):
        h = self.headers.get('Authorization', '')
        key = h[7:].strip() if h.startswith('Bearer ') else ''
        if not KEY_RE.match(key): return False
        hv = hashlib.sha256(key.encode()).hexdigest()
        p = os.path.join(ROOT, 'devices', dev + '.key')
        with LOCK:
            if not os.path.exists(p):
                os.makedirs(os.path.dirname(p), exist_ok=True)
                with open(p, 'w') as f: f.write(hv)
                return True
            return hmac.compare_digest(open(p).read().strip(), hv)

    def do_GET(self):
        if self.path.split('?')[0] == '/v1/health':
            return self.out(200, {'ok': True, 'time': int(time.time())})
        self.out(404, {'error': 'not found'})

    def do_PUT(self):
        parts = self.path.split('?')[0].strip('/').split('/')
        n = int(self.headers.get('Content-Length') or 0)
        if len(parts) != 5 or parts[0] != 'v1' or parts[1] not in ('live', 'clips'):
            self.drain(n); return self.out(404, {'error': 'not found'})
        kind, dev, seg, name = parts[1], parts[2], parts[3], parts[4]
        if not (DEV_RE.match(dev) and SEG_RE.match(seg) and SEG_RE.match(name)):
            self.drain(n); return self.out(400, {'error': 'bad path'})
        is_clip = kind == 'clips'
        if (is_clip and not name.endswith('.mp4')) or (not is_clip and not name.endswith('.json')):
            self.drain(n); return self.out(400, {'error': 'bad file type'})
        limit = MAX_CLIP if is_clip else MAX_JSON
        if n <= 0 or n > limit:
            self.drain(min(n, limit)); return self.out(413, {'error': 'size'})
        if not self.auth(dev):
            self.drain(n); return self.out(403, {'error': 'auth'})
        if shutil.disk_usage(ROOT).free < MIN_FREE + n:
            self.drain(n); return self.out(507, {'error': 'server full'})
        if dev_bytes(dev) + n > DEV_QUOTA:
            self.drain(n); return self.out(429, {'error': 'quota'})
        d = os.path.join(ROOT, kind, dev, seg)
        os.makedirs(d, exist_ok=True)
        dest = os.path.join(d, name)
        fd, tmp = tempfile.mkstemp(dir=d, prefix='.up')
        try:
            with os.fdopen(fd, 'wb') as f:
                if is_clip:
                    left = n
                    while left > 0:
                        c = self.rfile.read(min(left, 65536))
                        if not c: raise IOError('cut')
                        f.write(c); left -= len(c)
                else:
                    raw = self.rfile.read(n)
                    f.write(json.dumps(strip(json.loads(raw)), ensure_ascii=False, separators=(',', ':')).encode())
            os.replace(tmp, dest)
        except Exception as e:
            try: os.unlink(tmp)
            except OSError: pass
            return self.out(400, {'error': 'bad body'})
        self.out(200, {'ok': True})

    def do_DELETE(self):
        parts = self.path.split('?')[0].strip('/').split('/')
        if len(parts) != 3 or parts[:2] != ['v1', 'me'] or not DEV_RE.match(parts[2]):
            return self.out(404, {'error': 'not found'})
        dev = parts[2]
        if int(self.headers.get('Content-Length') or 0): self.drain(int(self.headers['Content-Length']))
        if not os.path.exists(os.path.join(ROOT, 'devices', dev + '.key')):
            return self.out(200, {'ok': True, 'deleted': 0})
        if not self.auth(dev): return self.out(403, {'error': 'auth'})
        cnt = 0
        for sub in ('live', 'clips'):
            p = os.path.join(ROOT, sub, dev)
            for _, _, fs in os.walk(p): cnt += len(fs)
            shutil.rmtree(p, ignore_errors=True)
        try: os.unlink(os.path.join(ROOT, 'devices', dev + '.key'))
        except OSError: pass
        self.out(200, {'ok': True, 'deleted': cnt})

    def do_POST(self):
        self.drain(int(self.headers.get('Content-Length') or 0)); self.out(405, {'error': 'method'})


if __name__ == '__main__':
    for s in ('live', 'clips', 'devices'): os.makedirs(os.path.join(ROOT, s), exist_ok=True)
    ThreadingHTTPServer(('127.0.0.1', PORT), H).serve_forever()
