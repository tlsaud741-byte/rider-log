#!/usr/bin/env python3
"""RoadPixel 주행 데이터 받는 서버 (표준 라이브러리만 사용).
Caddy(https) 뒤에서 127.0.0.1:8080 으로 듣는다.

  PUT    /v1/live/<기기>/<세션>/<NNNN.json>   위치·충격 기록 조각
  PUT    /v1/clips/<기기>/<날짜>/<이름>.mp4   모자이크 끝난 영상
  DELETE /v1/me/<기기>                        내가 올린 것 전부 지우기
  GET    /v1/health

인증: 'Authorization: Bearer <기기 비밀키>'. 처음 보낸 키의 해시를 저장하고, 그 뒤엔 같은 키만 받는다.
수입·사진·메모는 서버가 한 번 더 걸러서 저장하지 않는다.

문지기 (보안 강화):
- 새 기기 등록은 IP 하나당 하루 REG_PER_IP 대, 서버 전체로 하루 REG_PER_DAY 대, 총 MAX_DEVICES 대까지.
- /etc/roadpixel/closed 파일이 있으면 새 기기는 아예 안 받는다 (이미 등록한 기기는 계속 받음).
- 새 기기는 처음 NEW_DAYS 일 동안 NEW_QUOTA 까지만 저장 (가짜 기기로 디스크 채우기 막기).
- IP·기기별 요청 속도 제한, 틀린 키를 자꾸 보내는 IP는 한 시간 차단.
- 영상은 진짜 mp4(ftyp) 인지, 기록은 JSON 객체인지 확인. 동시 연결 수 상한.
"""
import hashlib, hmac, json, os, re, shutil, socket, sys, tempfile, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.environ.get('RP_DATA', '/var/lib/roadpixel')
PORT = int(os.environ.get('RP_PORT', '8080'))
CLOSED_FLAG = os.environ.get('RP_CLOSED', '/etc/roadpixel/closed')
MAX_JSON = 2 * 1024 * 1024
MAX_CLIP = 120 * 1024 * 1024
DEV_QUOTA = 3 * 1024 ** 3
NEW_QUOTA = int(os.environ.get('RP_NEW_QUOTA', str(300 * 1024 ** 2)))
NEW_DAYS = 3
MIN_FREE = 5 * 1024 ** 3
REG_PER_IP = int(os.environ.get('RP_REG_PER_IP', '3'))
REG_PER_DAY = int(os.environ.get('RP_REG_PER_DAY', '30'))
MAX_DEVICES = int(os.environ.get('RP_MAX_DEVICES', '300'))
RATE_IP = 120      # 분당 요청 (IP 하나)
RATE_DEV = 30      # 분당 요청 (기기 하나). 앱은 1분에 1번 보냄
FAIL_MAX = 20      # 10분 안에 틀린 키가 이만큼이면 그 IP 1시간 차단
MAX_CONN = 64
BANNED = {'income', 'memo', 'photo', 'photos', 'clips', 'pay', 'salary', 'earn', 'revenue'}
DEV_RE = re.compile(r'^[0-9a-f]{16}$')
SEG_RE = re.compile(r'^[A-Za-z0-9][A-Za-z0-9_.-]{0,59}$')
KEY_RE = re.compile(r'^[A-Za-z0-9_-]{32,128}$')
LOCK = threading.Lock()
SLOTS = threading.BoundedSemaphore(MAX_CONN)


class Bucket:
    """분당 n 번까지 (토큰 통). 키마다 따로."""
    def __init__(self, per_min):
        self.rate, self.cap, self.d, self.lk = per_min / 60.0, float(per_min), {}, threading.Lock()

    def take(self, k):
        now = time.monotonic()
        with self.lk:
            if len(self.d) > 20000: self.d.clear()  # 메모리 보호
            t, last = self.d.get(k, (self.cap, now))
            t = min(self.cap, t + (now - last) * self.rate)
            if t < 1: self.d[k] = (t, now); return False
            self.d[k] = (t - 1, now); return True


IP_RATE, DEV_RATE = Bucket(RATE_IP), Bucket(RATE_DEV)
FAILS, BLOCK, REGS = {}, {}, {}  # ip -> [시각들], ip -> 풀리는 시각, ip -> [등록 시각들]
GUARD = threading.Lock()


def recent(lst, win, now):
    return [t for t in lst if now - t < win]


def blocked(ip):
    with GUARD:
        u = BLOCK.get(ip, 0)
        if u and u < time.time(): BLOCK.pop(ip, None); return False
        return bool(u)


def note_fail(ip):
    now = time.time()
    with GUARD:
        if len(FAILS) > 20000: FAILS.clear()
        f = recent(FAILS.get(ip, []), 600, now) + [now]
        FAILS[ip] = f
        if len(f) >= FAIL_MAX:
            BLOCK[ip] = now + 3600; FAILS.pop(ip, None)
            sys.stderr.write('block %s (틀린 키 반복)\n' % iph(ip))


def iph(ip):
    # 기록에는 IP 원문 대신 짧은 해시만 남긴다
    return hashlib.sha256(('rp:' + ip).encode()).hexdigest()[:10]


def strip(o):
    if isinstance(o, dict):
        return {k: strip(v) for k, v in o.items() if str(k).lower() not in BANNED}
    if isinstance(o, list):
        return [strip(v) for v in o]
    return o


def depth_ok(o, d=0):
    if d > 12: return False
    if isinstance(o, dict): return all(depth_ok(v, d + 1) for v in o.values())
    if isinstance(o, list): return all(depth_ok(v, d + 1) for v in o)
    return True


def dev_bytes(dev):
    n = 0
    for sub in ('live', 'clips'):
        for d, _, fs in os.walk(os.path.join(ROOT, sub, dev)):
            for f in fs:
                try: n += os.path.getsize(os.path.join(d, f))
                except OSError: pass
    return n


def key_path(dev):
    return os.path.join(ROOT, 'devices', dev + '.key')


def reg_check(ip):
    """새 기기를 받아도 되는지. 안 되면 이유 문자열."""
    if os.path.exists(CLOSED_FLAG): return 'registration closed'
    now = time.time()
    keys = [e for e in os.scandir(os.path.join(ROOT, 'devices')) if e.name.endswith('.key')]
    if len(keys) >= MAX_DEVICES: return 'device limit'
    if sum(1 for e in keys if now - e.stat().st_mtime < 86400) >= REG_PER_DAY: return 'daily limit'
    if len(recent(REGS.get(ip, []), 86400, now)) >= REG_PER_IP: return 'ip limit'
    return ''


class Server(ThreadingHTTPServer):
    daemon_threads = True
    request_queue_size = 64

    def process_request(self, request, client_address):
        if not SLOTS.acquire(blocking=False):
            try:
                request.sendall(b'HTTP/1.1 503 Busy\r\nContent-Length: 0\r\nConnection: close\r\n\r\n')
            except OSError: pass
            self.shutdown_request(request); return
        try:
            super().process_request(request, client_address)
        except Exception:
            SLOTS.release(); raise

    def process_request_thread(self, request, client_address):
        try: super().process_request_thread(request, client_address)
        finally: SLOTS.release()


class H(BaseHTTPRequestHandler):
    server_version = 'roadpixel'
    sys_version = ''
    protocol_version = 'HTTP/1.1'
    timeout = 60  # 한 번 읽을 때 60초 넘게 아무것도 안 오면 끊는다 (느린 공격 막기)

    def log_message(self, fmt, *a):
        sys.stderr.write('%s %s %s\n' % (iph(self.ip()), self.command, self.path.split('?')[0]))

    def ip(self):
        # Caddy 만 이 포트에 붙는다(127.0.0.1). Caddy 가 실제 접속 IP 를 X-Forwarded-For 에 넣는다
        x = self.headers.get('X-Forwarded-For', '') if self.client_address[0] == '127.0.0.1' and hasattr(self, 'headers') and self.headers else ''
        return (x.split(',')[-1].strip() or self.client_address[0])[:64]

    def out(self, code, obj, close=False):
        b = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(b)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        if close: self.send_header('Connection', 'close'); self.close_connection = True
        self.cors()
        self.end_headers()
        self.wfile.write(b)

    def cors(self):
        # 앱 화면(웹뷰·브라우저)이 직접 부를 수 있게. 쿠키가 아니라 Bearer 키로 인증하므로 * 로 열어도 안전
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Headers', 'Authorization, Content-Type')
        self.send_header('Access-Control-Allow-Methods', 'GET, PUT, DELETE, OPTIONS')
        self.send_header('Access-Control-Max-Age', '86400')

    def clen(self):
        try:
            n = int(self.headers.get('Content-Length') or 0)
        except ValueError:
            return -1
        return n

    def gate(self):
        """IP 차단·속도 제한. 통과하면 True."""
        ip = self.ip()
        if blocked(ip):
            self.out(403, {'error': 'blocked'}, close=True); return False
        if not IP_RATE.take(ip):
            self.out(429, {'error': 'slow down'}, close=True); return False
        return True

    def do_OPTIONS(self):
        if not self.gate(): return
        self.send_response(204)
        self.cors()
        self.send_header('Content-Length', '0')
        self.end_headers()

    def drain(self, n):
        # 작은 남은 본문만 읽어서 버리고, 크면 연결을 끊는다 (쓸데없이 다 받지 않기)
        if n > 65536 or n < 0:
            self.close_connection = True; return
        try:
            while n > 0:
                c = self.rfile.read(min(n, 65536))
                if not c: break
                n -= len(c)
        except Exception: self.close_connection = True

    def key(self):
        h = self.headers.get('Authorization', '')
        k = h[7:].strip() if h.startswith('Bearer ') else ''
        return k if KEY_RE.match(k) else ''

    def auth(self, dev, may_register):
        """'ok' | 'new' | 'bad' | 거절 이유"""
        k = self.key()
        if not k: return 'bad'
        hv = hashlib.sha256(k.encode()).hexdigest()
        p = key_path(dev)
        with LOCK:
            if not os.path.exists(p):
                if not may_register: return 'bad'
                why = reg_check(self.ip())
                if why: return why
                os.makedirs(os.path.dirname(p), exist_ok=True)
                fd = os.open(p, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
                with os.fdopen(fd, 'w') as f: f.write(hv)
                with GUARD:
                    if len(REGS) > 20000: REGS.clear()
                    REGS[self.ip()] = recent(REGS.get(self.ip(), []), 86400, time.time()) + [time.time()]
                sys.stderr.write('new device %s from %s\n' % (dev[:4] + '…', iph(self.ip())))
                return 'new'
            with open(p) as f: ok = hmac.compare_digest(f.read().strip(), hv)
            return 'ok' if ok else 'bad'

    def do_GET(self):
        if not self.gate(): return
        if self.path.split('?')[0] == '/v1/health':
            return self.out(200, {'ok': True})
        self.out(404, {'error': 'not found'})

    def do_PUT(self):
        if not self.gate(): return
        parts = self.path.split('?')[0].strip('/').split('/')
        n = self.clen()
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
            self.close_connection = True; return self.out(413, {'error': 'size'}, close=True)
        if not DEV_RATE.take(dev):
            self.drain(n); return self.out(429, {'error': 'slow down'})
        # 영상은 이미 등록한 기기만 (새 기기는 기록 조각부터)
        a = self.auth(dev, may_register=not is_clip)
        if a == 'bad':
            note_fail(self.ip()); self.drain(n); return self.out(403, {'error': 'auth'})
        if a not in ('ok', 'new'):
            self.drain(n); return self.out(403, {'error': a})
        if shutil.disk_usage(ROOT).free < MIN_FREE + n:
            self.drain(n); return self.out(507, {'error': 'server full'})
        try: age = time.time() - os.stat(key_path(dev)).st_mtime
        except OSError: age = 0
        quota = NEW_QUOTA if age < NEW_DAYS * 86400 else DEV_QUOTA
        if dev_bytes(dev) + n > quota:
            self.drain(n); return self.out(429, {'error': 'quota'})
        d = os.path.join(ROOT, kind, dev, seg)
        os.makedirs(d, exist_ok=True)
        dest = os.path.join(d, name)
        fd, tmp = tempfile.mkstemp(dir=d, prefix='.up')
        try:
            with os.fdopen(fd, 'wb') as f:
                if is_clip:
                    left, first = n, True
                    while left > 0:
                        c = self.rfile.read(min(left, 65536))
                        if not c: raise IOError('cut')
                        if first:
                            # mp4 는 앞 8바이트 안에 'ftyp' 가 있다. 아니면 영상이 아님
                            if len(c) < 12 or c[4:8] != b'ftyp': raise ValueError('not mp4')
                            first = False
                        f.write(c); left -= len(c)
                else:
                    raw = self.rfile.read(n)
                    if len(raw) != n: raise IOError('cut')
                    o = json.loads(raw)
                    if not isinstance(o, dict) or not depth_ok(o): raise ValueError('shape')
                    f.write(json.dumps(strip(o), ensure_ascii=False, separators=(',', ':')).encode())
            os.replace(tmp, dest)
        except Exception:
            try: os.unlink(tmp)
            except OSError: pass
            if a == 'new':  # 첫 조각이 엉터리면 등록도 취소
                try: os.unlink(key_path(dev))
                except OSError: pass
            return self.out(400, {'error': 'bad body'}, close=True)
        self.out(200, {'ok': True})

    def do_DELETE(self):
        if not self.gate(): return
        parts = self.path.split('?')[0].strip('/').split('/')
        n = self.clen()
        if n: self.drain(n)
        if len(parts) != 3 or parts[:2] != ['v1', 'me'] or not DEV_RE.match(parts[2]):
            return self.out(404, {'error': 'not found'})
        dev = parts[2]
        if not DEV_RATE.take(dev): return self.out(429, {'error': 'slow down'})
        if not os.path.exists(key_path(dev)):
            return self.out(200, {'ok': True, 'deleted': 0})
        if self.auth(dev, may_register=False) != 'ok':
            note_fail(self.ip()); return self.out(403, {'error': 'auth'})
        cnt = 0
        for sub in ('live', 'clips'):
            p = os.path.join(ROOT, sub, dev)
            for _, _, fs in os.walk(p): cnt += len(fs)
            shutil.rmtree(p, ignore_errors=True)
        try: os.unlink(key_path(dev))
        except OSError: pass
        self.out(200, {'ok': True, 'deleted': cnt})

    def do_POST(self):
        if not self.gate(): return
        self.drain(self.clen()); self.out(405, {'error': 'method'})


if __name__ == '__main__':
    os.umask(0o077)
    for s in ('live', 'clips', 'devices'): os.makedirs(os.path.join(ROOT, s), exist_ok=True)
    srv = Server(('127.0.0.1', PORT), H)
    srv.socket.setsockopt(socket.SOL_SOCKET, socket.SO_KEEPALIVE, 1)
    srv.serve_forever()
