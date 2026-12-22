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

중복 막기 / 원본·가공본 / 입구 노트:
- 기록 조각 안의 점·충격·정차·끊김 하나하나를 (종류, 시각, 위치) 로 지문을 만들어 index.db 에 적는다.
  이미 받은 기록이면(같은 기기든 다른 기기든) 저장하지 않는다. 새 기록이 하나도 없는 조각은 파일을 안 만든다.
- 원본은 live/ clips/ (삭제 요청·2년 뒤 지움). 새 원본이 오면 그 기기를 가공 대기열(processed/queue)에 넣고,
  10분 조용하거나 1시간이 지나면 process.py(avprep) 가 돌아 processed/private/<기기>, processed/shareable/<익명> 을 만든다.
- 같은 사람의 여러 번호: 앱을 새로 깔아 번호가 바뀌면 '--same <옛 번호> <지금 번호>' 로 적어 둔다(same.json). 가공, 입구 노트의 라이더 수, 삭제가 사람 단위로 된다.
- 입구 노트: PUT/GET /v1/doors/<기기> (건물 입구 위치까지만, 정해진 숫자 칸만 저장 → 글자 칸이 없어 비밀번호가 들어갈 수 없다).
"""
import hashlib, hmac, json, os, re, shutil, socket, sqlite3, subprocess, sys, tempfile, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.environ.get('RP_DATA', '/var/lib/roadpixel')
PORT = int(os.environ.get('RP_PORT', '8080'))
CLOSED_FLAG = os.environ.get('RP_CLOSED', '/etc/roadpixel/closed')
MAX_JSON = 2 * 1024 * 1024
MAX_CLIP = 120 * 1024 * 1024
DEV_QUOTA = 3 * 1024 ** 3
MAX_RAW = 64 * 1024 * 1024               # 진동 원본(gzip) 한 파일
RAW_QUOTA = 2 * 1024 ** 3                # 진동 원본 전용 칸 (영상·기록 3GB 와 따로)
RAW_NEW_QUOTA = 150 * 1024 ** 2          # 새 기기 처음 3일
READER_HASH = os.environ.get('RP_READER', '/etc/roadpixel/reader.sha256')  # 읽기 전용 열쇠의 해시 (파일이 없으면 읽기 길 닫힘)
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
DB_PATH = os.path.join(ROOT, 'index.db')
QUEUE_QUIET = int(os.environ.get('RP_QUEUE_QUIET', '600'))   # 이만큼 새 원본이 없으면 가공
QUEUE_MAX = int(os.environ.get('RP_QUEUE_MAX', '3600'))      # 계속 올라와도 첫 원본에서 이만큼 지나면 가공
KEEP_SHAREABLE = os.environ.get('RP_KEEP_SHAREABLE', '1') != '0'  # 삭제 요청 뒤에도 익명 가공본(shareable)은 남길지
PROC_SCRIPT = os.environ.get('RP_PROCESS', '/opt/roadpixel/process.py')
WORKER = os.environ.get('RP_WORKER', 'in') != 'off'          # off = 가공은 따로 된 서비스(roadpixel-process)가 한다. 가공이 메모리를 넘쳐도 받는 일은 멈추지 않게
MAX_DOORS = 2000
DIRS = ('', '북쪽', '북동쪽', '동쪽', '남동쪽', '남쪽', '남서쪽', '서쪽', '북서쪽')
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


def raw_bytes(dev):
    n = 0
    for d, _, fs in os.walk(os.path.join(ROOT, 'raw', dev)):
        for f in fs:
            try: n += os.path.getsize(os.path.join(d, f))
            except OSError: pass
    return n


def dev_bytes(dev):
    n = 0
    for sub in ('live', 'clips'):
        for d, _, fs in os.walk(os.path.join(ROOT, sub, dev)):
            for f in fs:
                try: n += os.path.getsize(os.path.join(d, f))
                except OSError: pass
    return n


# ---------- 중복 막기: 기록 하나하나의 지문 ----------
DB = None
DBLOCK = threading.Lock()
SECTIONS = (('pts', 'p'), ('bumps', 'b'), ('stops', 's'), ('gaps', 'g'))


def db():
    global DB
    if DB is None:
        DB = sqlite3.connect(DB_PATH, check_same_thread=False, isolation_level=None)
        DB.execute('PRAGMA journal_mode=WAL')
        DB.execute('CREATE TABLE IF NOT EXISTS seen (k INTEGER PRIMARY KEY, dev TEXT NOT NULL)')
        DB.execute('CREATE INDEX IF NOT EXISTS seen_dev ON seen(dev)')
        DB.execute('CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT)')
    return DB


def _n5(v):
    return '' if not isinstance(v, (int, float)) or isinstance(v, bool) else '%.5f' % v


def rec_key(kind, r):
    """기록 하나의 지문 (정수). 시각이 없으면 None → 중복 검사 안 하고 그냥 저장."""
    if not isinstance(r, dict): return None
    t = r.get('t')
    if not isinstance(t, (int, float)) or isinstance(t, bool): return None
    raw = '|'.join((kind, '%d' % t, _n5(r.get('lat')), _n5(r.get('lon')), '%d' % r['to'] if isinstance(r.get('to'), (int, float)) and not isinstance(r.get('to'), bool) else ''))
    return int.from_bytes(hashlib.sha1(raw.encode()).digest()[:8], 'big', signed=True)


def iter_records(o):
    """(목록 객체, 목록 안 위치 → 종류) 를 돌려준다: 웹 조각의 pts/bumps/stops/gaps 와 앱 서비스 조각의 lines."""
    for sec, kind in SECTIONS:
        if isinstance(o.get(sec), list): yield o[sec], lambda r, kind=kind: kind
    if isinstance(o.get('lines'), list):
        yield o['lines'], lambda r: str(r.get('k', 'x'))[:8] if isinstance(r, dict) else 'x'


def dedupe(o, seen_new):
    """o 안의 이미 받은 기록을 뺀다. 반환: (새 지문 목록, 새 기록 수, 중복 수, 처음부터 기록이 몇 개였는지)"""
    keys, new, dup, total = [], 0, 0, 0
    c = db()
    for lst, kindof in iter_records(o):
        keep = []
        for r in lst:
            total += 1
            k = rec_key(kindof(r), r)
            if k is None:
                keep.append(r); new += 1; continue
            if k in seen_new or c.execute('SELECT 1 FROM seen WHERE k=?', (k,)).fetchone():
                dup += 1; continue
            seen_new.add(k); keys.append(k); keep.append(r); new += 1
        lst[:] = keep
    return keys, new, dup, total


def seed_index():
    """index.db 가 처음이면 이미 쌓인 원본에서 지문을 만들어 둔다 (파일은 건드리지 않음 — 이미 있는 중복은 그대로)."""
    c = db()
    if c.execute("SELECT 1 FROM meta WHERE k='seeded'").fetchone(): return
    n = 0
    files = []
    for d, _, fs in os.walk(os.path.join(ROOT, 'live')):
        for f in fs:
            if f.endswith('.json'):
                fp = os.path.join(d, f)
                try: files.append((os.path.getmtime(fp), fp))
                except OSError: pass
    files.sort()
    c.execute('BEGIN')
    for _, fp in files:
        dev = os.path.relpath(fp, os.path.join(ROOT, 'live')).split(os.sep)[0]
        if not DEV_RE.match(dev): continue
        try: o = json.load(open(fp))
        except Exception: continue
        if not isinstance(o, dict): continue
        for lst, kindof in iter_records(o):
            for r in lst:
                k = rec_key(kindof(r), r)
                if k is not None:
                    c.execute('INSERT OR IGNORE INTO seen(k,dev) VALUES(?,?)', (k, dev)); n += 1
    c.execute("INSERT OR REPLACE INTO meta(k,v) VALUES('seeded','1')")
    c.execute('COMMIT')
    sys.stderr.write('index seeded: %d 기록, 파일 %d개\n' % (n, len(files)))


# ---------- 같은 사람의 여러 번호 ----------
SAME_PATH = os.path.join(ROOT, 'same.json')      # {옛 번호: 지금 번호}


def same_map():
    try:
        with open(SAME_PATH) as f: return {a: b for a, b in json.load(f).items() if DEV_RE.match(a) and DEV_RE.match(b)}
    except (OSError, ValueError, AttributeError, TypeError): return {}


def save_same(m):
    with open(SAME_PATH + '.tmp', 'w') as f: json.dump(m, f)
    os.replace(SAME_PATH + '.tmp', SAME_PATH)


def owner(same, dev):
    """이 번호를 쓰던 사람의 지금 번호"""
    for _ in range(len(same)): dev = same.get(dev, dev)
    return dev


def older(same, dev):
    """이 번호로 합쳐진 옛 번호 전부"""
    out, todo = [], [dev]
    while todo:
        todo = [a for a, b in same.items() if b in todo and a != dev and a not in out]; out += todo
    return out


def same_command(args):
    """--same <옛 번호> <지금 번호> : 한 사람으로 합치기 / --same-undo <옛 번호> : 되돌리기. 번호는 앞 네 글자만 적어도 된다. 원본은 옮기지 않아 언제든 되돌릴 수 있다."""
    def find(x):
        hit = [d for d in sorted(set(os.listdir(os.path.join(ROOT, 'live'))) | set(same_map())) if DEV_RE.match(d) and d.startswith(x)]
        if len(x) < 4 or len(hit) != 1: sys.exit('%s 로 시작하는 번호가 %d개라서 아무것도 바꾸지 않았어요.' % (x, len(hit)))
        return hit[0]
    m = same_map()
    if len(args) == 3 and args[0] == '--same':
        old, cur = find(args[1]), find(args[2])
        if old == owner(m, cur) or cur in older(m, old): sys.exit('%s 쪽이 이미 지금 번호로 되어 있어서 아무것도 바꾸지 않았어요.' % args[1])
        m[old] = cur; save_same(m); again = [cur]; print('합침: %s… 의 기록을 %s… 와 한 사람으로 가공합니다.' % (old[:4], cur[:4]))
    elif len(args) == 2 and args[0] == '--same-undo':
        old = find(args[1])
        if old not in m: sys.exit('%s 는 합쳐져 있지 않아요.' % args[1])
        again = [old, owner(m, old)]; del m[old]; save_same(m); print('되돌림: %s… 를 다시 따로 가공합니다.' % old[:4])
    else: sys.exit(same_command.__doc__)
    for d in again:
        enqueue(owner(m, d))
        with open(os.path.join(queue_dir(), owner(m, d)), 'w') as f: f.write('1')      # 기다리지 않고 다음 차례(1분 안)에 가공


# ---------- 원본 → 가공본 대기열 ----------
def queue_dir():
    return os.path.join(ROOT, 'processed', 'queue')


def enqueue(dev):
    d = queue_dir(); os.makedirs(d, exist_ok=True)
    p = os.path.join(d, dev)
    now = time.time()
    if not os.path.exists(p):
        with open(p, 'w') as f: f.write('%d' % now)
    else:
        os.utime(p, (now, now))


def queue_due(now=None):
    now = now or time.time(); out = []
    try: names = os.listdir(queue_dir())
    except OSError: return out
    for n in names:
        if not DEV_RE.match(n): continue
        p = os.path.join(queue_dir(), n)
        try:
            last = os.path.getmtime(p)
            try: first = float(open(p).read().strip() or last)
            except ValueError: first = last
        except OSError: continue
        if now - last >= QUEUE_QUIET or now - first >= QUEUE_MAX: out.append((n, last))
    return out


def run_process(dev):
    """가공 한 번 (다른 프로세스, 낮은 우선순위). 성공 여부."""
    try:
        r = subprocess.run([sys.executable, '-I', PROC_SCRIPT, ROOT, dev], capture_output=True, timeout=7200,
                           preexec_fn=lambda: os.nice(10))
        said = ((r.stderr if r.returncode else b'') or r.stdout or r.stderr).decode('utf-8', 'replace').strip().split('\n')
        sys.stderr.write('process %s: rc=%d %s\n' % (dev[:4] + '…', r.returncode, said[-1][-300:]))       # 마지막 줄만: '가공 끝: …' 또는 오류 이유
        return r.returncode == 0
    except Exception as e:
        sys.stderr.write('process %s: 실패 %s\n' % (dev[:4] + '…', e)); return False


def process_due():
    """대기열에서 때가 된 기기를 차례로 가공한다. 모두 성공했는지."""
    good = True
    for dev, last in queue_due():
        p = os.path.join(queue_dir(), dev)
        ok = run_process(dev); good &= ok
        try:
            # 가공하는 동안 새 원본이 오지 않았을 때만 대기열에서 뺀다 (왔으면 다음에 또)
            if ok and os.path.getmtime(p) == last: os.unlink(p)
            else:                                                     # 새 원본이 더 왔거나 실패했으면 지금부터 다시 세어 기다린다
                with open(p, 'w') as f: f.write('%d' % time.time())   # (첫 시각을 그대로 두면 한 시간 규칙에 걸려 쉬지 않고 다시 가공한다)
        except OSError: pass
    return good


def worker():
    while True:
        time.sleep(30)
        try: process_due()
        except Exception as e:
            sys.stderr.write('worker: %s\n' % e)


# ---------- 입구 노트 ----------
DOORS = {}   # dev -> 깨끗한 노트 목록 (메모리 캐시)
DOORS_LK = threading.Lock()


def doors_path(dev):
    return os.path.join(ROOT, 'doors', dev + '.json')


def clean_door(d):
    """정해진 숫자·방향·달 칸만 남긴다. 글자 자유입력이 없어서 비밀번호가 들어갈 수 없다. 이상하면 None."""
    if not isinstance(d, dict): return None
    def num(k, lo, hi, null=False):
        v = d.get(k)
        if v is None and null: return None
        if isinstance(v, bool) or not isinstance(v, (int, float)) or not (lo <= v <= hi): raise ValueError(k)
        return v
    try:
        lat, lon = num('lat', 33.0, 39.0), num('lon', 124.0, 132.0)
        dr = d.get('dir', '')
        if dr not in DIRS: raise ValueError('dir')
        m = d.get('month', '')
        if m != '' and not (isinstance(m, str) and re.fullmatch(r'20\d\d-(0[1-9]|1[0-2])', m)): raise ValueError('month')
        w = num('walkM', 0, 2000, True)
        return {'v': 1, 'lat': round(lat, 5), 'lon': round(lon, 5), 'dir': dr,
                'walkM': None if w is None else int(w), 'lost': 1 if num('lost', 0, 1) else 0,
                'n': int(num('n', 1, 9999)), 'lostMin': int(num('lostMin', 0, 240)), 'month': m}
    except (ValueError, TypeError):
        return None


def load_doors():
    d = os.path.join(ROOT, 'doors')
    os.makedirs(d, exist_ok=True)
    for n in os.listdir(d):
        if n.endswith('.json') and DEV_RE.match(n[:-5]):
            try: DOORS[n[:-5]] = json.load(open(os.path.join(d, n)))
            except Exception: pass


def merge_doors(me, s, w, n, e, exclude_me=True):
    """다른 기기들의 노트를 약 6m 안끼리 한 입구로 합쳐 돌려준다."""
    G = 0.00006
    cells = {}
    same = same_map(); me = owner(same, me)              # 라이더 수는 기기 수가 아니라 사람 수. 내 옛 번호의 노트도 내 것
    with DOORS_LK:
        items = [(owner(same, dv), d) for dv, ds in DOORS.items() if not (exclude_me and owner(same, dv) == me) for d in ds]
    for dv, d in items:
        if s <= d['lat'] <= n and w <= d['lon'] <= e:
            cells.setdefault((int(d['lat'] / G), int(d['lon'] / G)), []).append((dv, d))
    # 이웃 칸까지 묶기 (간단한 연결 요소)
    keys = set(cells); seen = set(); out = []
    for k in sorted(keys):
        if k in seen: continue
        comp, stack = [], [k]; seen.add(k)
        while stack:
            a = stack.pop(); comp += cells[a]
            for da in (-1, 0, 1):
                for db_ in (-1, 0, 1):
                    b = (a[0] + da, a[1] + db_)
                    if b in keys and b not in seen: seen.add(b); stack.append(b)
        tot = sum(d['n'] for _, d in comp)
        dirs = [d['dir'] for _, d in comp if d['dir']]
        walks = sorted(d['walkM'] for _, d in comp if d['walkM'] is not None)
        out.append({'v': 1, 'lat': round(sum(d['lat'] * d['n'] for _, d in comp) / tot, 5), 'lon': round(sum(d['lon'] * d['n'] for _, d in comp) / tot, 5),
                    'dir': max(set(dirs), key=dirs.count) if dirs else '', 'walkM': walks[len(walks) // 2] if walks else None,
                    'lost': 1 if any(d['lost'] for _, d in comp) else 0, 'n': tot, 'riders': len({dv for dv, _ in comp}),
                    'lostMin': max(d['lostMin'] for _, d in comp), 'month': max(d['month'] for _, d in comp)})
        if len(out) >= 500: break
    return out


def anon_id(dev):
    """shareable 폴더 이름: 기기 번호와 이어지지 않게 서버만 아는 소금으로 섞은 값"""
    sp = os.path.join(ROOT, 'salt')
    if not os.path.exists(sp):
        fd = os.open(sp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, 'w') as f: f.write(os.urandom(16).hex())
    return hashlib.sha256((open(sp).read().strip() + ':' + dev).encode()).hexdigest()[:12]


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
        parts = self.path.split('?')[0].strip('/').split('/')
        if len(parts) == 3 and parts[:2] == ['v1', 'doors']: return self.get_doors(parts[2])
        if parts[:2] == ['v1', 'export']: return self.get_export(parts[2:])
        self.out(404, {'error': 'not found'})

    def do_PUT(self):
        if not self.gate(): return
        parts = self.path.split('?')[0].strip('/').split('/')
        n = self.clen()
        if len(parts) == 3 and parts[:2] == ['v1', 'doors']: return self.put_doors(parts[2], n)
        if len(parts) != 5 or parts[0] != 'v1' or parts[1] not in ('live', 'clips', 'raw'):
            self.drain(n); return self.out(404, {'error': 'not found'})
        kind, dev, seg, name = parts[1], parts[2], parts[3], parts[4]
        if not (DEV_RE.match(dev) and SEG_RE.match(seg) and SEG_RE.match(name)):
            self.drain(n); return self.out(400, {'error': 'bad path'})
        is_clip = kind == 'clips'
        is_raw = kind == 'raw'
        if (is_clip and not name.endswith('.mp4')) or (is_raw and not name.endswith('.csv.gz')) or (kind == 'live' and not name.endswith('.json')):
            self.drain(n); return self.out(400, {'error': 'bad file type'})
        limit = MAX_CLIP if is_clip else MAX_RAW if is_raw else MAX_JSON
        if n <= 0 or n > limit:
            self.close_connection = True; return self.out(413, {'error': 'size'}, close=True)
        if not DEV_RATE.take(dev):
            self.drain(n); return self.out(429, {'error': 'slow down'})
        # 영상은 이미 등록한 기기만 (새 기기는 기록 조각부터)
        a = self.auth(dev, may_register=kind == 'live')
        if a == 'bad':
            note_fail(self.ip()); self.drain(n); return self.out(403, {'error': 'auth'})
        if a not in ('ok', 'new'):
            self.drain(n); return self.out(403, {'error': a})
        if shutil.disk_usage(ROOT).free < MIN_FREE + n:
            self.drain(n); return self.out(507, {'error': 'server full'})
        try: age = time.time() - os.stat(key_path(dev)).st_mtime
        except OSError: age = 0
        if is_raw:
            have, quota = raw_bytes(dev), RAW_NEW_QUOTA if age < NEW_DAYS * 86400 else RAW_QUOTA
            if os.path.exists(os.path.join(ROOT, 'raw', dev, seg, name)): have -= os.path.getsize(os.path.join(ROOT, 'raw', dev, seg, name))  # 같은 이름을 다시 올리면 바꿔치기
        else:
            have, quota = dev_bytes(dev), NEW_QUOTA if age < NEW_DAYS * 86400 else DEV_QUOTA
        if have + n > quota:
            self.drain(n); return self.out(429, {'error': 'quota'})
        d = os.path.join(ROOT, kind, dev, seg)
        os.makedirs(d, exist_ok=True)
        dest = os.path.join(d, name)
        fd, tmp = tempfile.mkstemp(dir=d, prefix='.up')
        info = {'ok': True}
        try:
            with os.fdopen(fd, 'wb') as f:
                if is_clip or is_raw:
                    left, first = n, True
                    while left > 0:
                        c = self.rfile.read(min(left, 65536))
                        if not c: raise IOError('cut')
                        if first:
                            # mp4 는 앞 8바이트 안에 'ftyp' 가 있다. 아니면 영상이 아님
                            if is_raw:
                                if c[:2] != b'\x1f\x8b': raise ValueError('not gzip')   # 진동 원본은 gzip 만
                            elif len(c) < 12 or c[4:8] != b'ftyp': raise ValueError('not mp4')
                            first = False
                        f.write(c); left -= len(c)
                else:
                    raw = self.rfile.read(n)
                    if len(raw) != n: raise IOError('cut')
                    o = json.loads(raw)
                    if not isinstance(o, dict) or not depth_ok(o): raise ValueError('shape')
                    o = strip(o)
                    with DBLOCK:
                        keys, new, dup, total = dedupe(o, set())
                        info = {'ok': True, 'new': new, 'dup': dup}
                        if total and not new:
                            # 받은 적 있는 기록뿐: 파일을 만들지 않는다
                            f.close(); os.unlink(tmp)
                            return self.out(200, info)
                        f.write(json.dumps(o, ensure_ascii=False, separators=(',', ':')).encode())
                        f.flush()
                        if os.path.exists(dest):  # 같은 이름이 이미 있으면 덮어쓰지 않고 다른 이름으로 (먼저 받은 기록 보존)
                            dest = os.path.join(d, name[:-5] + '.%x.json' % int(time.time() * 1000))
                        os.replace(tmp, dest)
                        c = db(); c.execute('BEGIN')
                        c.executemany('INSERT OR IGNORE INTO seen(k,dev) VALUES(?,?)', [(k, dev) for k in keys])
                        c.execute('COMMIT')
                        enqueue(dev)
            if is_clip or is_raw:
                if os.path.exists(dest): os.unlink(dest)
                os.replace(tmp, dest)
                if is_raw: enqueue(dev)
        except Exception:
            try: os.unlink(tmp)
            except OSError: pass
            if a == 'new':  # 첫 조각이 엉터리면 등록도 취소
                try: os.unlink(key_path(dev))
                except OSError: pass
            return self.out(400, {'error': 'bad body'}, close=True)
        self.out(200, info)

    def put_doors(self, dev, n):
        """이 기기의 입구 노트 전체를 바꿔 넣는다 (같은 걸 여러 번 보내도 한 벌만 남음)."""
        if not DEV_RE.match(dev):
            self.drain(n); return self.out(400, {'error': 'bad path'})
        if n <= 0 or n > 1024 * 1024:
            self.close_connection = True; return self.out(413, {'error': 'size'}, close=True)
        if not DEV_RATE.take(dev):
            self.drain(n); return self.out(429, {'error': 'slow down'})
        if self.auth(dev, may_register=False) != 'ok':
            note_fail(self.ip()); self.drain(n); return self.out(403, {'error': 'auth'})
        raw = self.rfile.read(n)
        if len(raw) != n: self.close_connection = True; return
        try:
            o = json.loads(raw)
            lst = o.get('doors') if isinstance(o, dict) else None
            if not isinstance(lst, list) or len(lst) > MAX_DOORS: raise ValueError('shape')
        except Exception:
            return self.out(400, {'error': 'bad body'})
        good = [c for c in (clean_door(d) for d in lst) if c]
        # 같은 자리(약 1m)가 겹치면 하나로
        by = {}
        for c in good:
            k = (c['lat'], c['lon'])
            if k in by: by[k]['n'] = min(9999, by[k]['n'] + c['n']); by[k]['lost'] |= c['lost']
            else: by[k] = c
        good = list(by.values())
        p = doors_path(dev)
        os.makedirs(os.path.dirname(p), exist_ok=True)
        fd, tmp = tempfile.mkstemp(dir=os.path.dirname(p), prefix='.up')
        with os.fdopen(fd, 'w') as f: json.dump(good, f, ensure_ascii=False, separators=(',', ':'))
        os.replace(tmp, p)
        with DOORS_LK: DOORS[dev] = good
        self.out(200, {'ok': True, 'saved': len(good), 'dropped': len(lst) - len(good)})

    def get_doors(self, dev):
        """다른 라이더들이 올린 입구 노트 (상자 안). ?bbox=남,서,북,동  (한 변 0.2도 이하)  &me=1 이면 내 것도 포함."""
        if not DEV_RE.match(dev): return self.out(400, {'error': 'bad path'})
        if not DEV_RATE.take(dev): return self.out(429, {'error': 'slow down'})
        if self.auth(dev, may_register=False) != 'ok':
            note_fail(self.ip()); return self.out(403, {'error': 'auth'})
        q = dict(kv.split('=', 1) for kv in (self.path.split('?', 1)[1].split('&') if '?' in self.path else []) if '=' in kv)
        try:
            s_, w_, n_, e_ = (float(x) for x in q.get('bbox', '').split(','))
            if not (n_ >= s_ and e_ >= w_ and n_ - s_ <= 0.2 and e_ - w_ <= 0.2): raise ValueError
        except ValueError:
            return self.out(400, {'error': 'bbox'})
        self.out(200, {'doors': merge_doors(dev, s_, w_, n_, e_, exclude_me=q.get('me') != '1')})

    def reader_ok(self):
        """읽기 전용 열쇠. 해시 파일(RP_READER)이 없으면 항상 거절 → 파일을 지우면 열쇠가 바로 끊긴다."""
        k = self.key()
        try: want = open(READER_HASH).read().strip()
        except OSError: return False
        return bool(k) and bool(re.fullmatch(r'[0-9a-f]{64}', want)) and hmac.compare_digest(want, hashlib.sha256(k.encode()).hexdigest())

    def get_export(self, rest):
        """익명 가공본(processed/shareable)만 읽게 한다. 원본·기기 번호·개인용 가공본은 이 길로 나갈 수 없다.
        /v1/export/index.json  /v1/export/<익명12자리>/<파일.csv|json>"""
        if not self.reader_ok():
            note_fail(self.ip()); return self.out(403, {'error': 'auth'})
        base = os.path.join(ROOT, 'processed', 'shareable')
        if rest == ['index.json']:
            out = {}
            try: anons = sorted(os.listdir(base))
            except OSError: anons = []
            for a in anons:
                if not re.fullmatch(r'[0-9a-f]{12}', a): continue
                try: out[a] = {f: os.path.getsize(os.path.join(base, a, f)) for f in sorted(os.listdir(os.path.join(base, a))) if re.fullmatch(r'[a-z0-9_]+\.(csv|json)', f)}
                except OSError: pass
            return self.out(200, {'shareable': out})
        if len(rest) == 2 and re.fullmatch(r'[0-9a-f]{12}', rest[0]) and re.fullmatch(r'[a-z0-9_]+\.(csv|json)', rest[1]):
            fp = os.path.join(base, rest[0], rest[1])
            try: b = open(fp, 'rb').read()
            except OSError: return self.out(404, {'error': 'not found'})
            self.send_response(200)
            self.send_header('Content-Type', 'text/csv; charset=utf-8' if fp.endswith('.csv') else 'application/json')
            self.send_header('Content-Length', str(len(b))); self.send_header('Cache-Control', 'no-store'); self.send_header('X-Content-Type-Options', 'nosniff')
            self.end_headers(); self.wfile.write(b); return
        self.out(404, {'error': 'not found'})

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
        same = same_map(); mine, now = [dev] + older(same, dev), owner(same, dev)
        cnt = sum(self.wipe(d) for d in mine)             # 같은 사람의 옛 번호 기록도 함께 지운다
        if any(d in same for d in mine): save_same({a: b for a, b in same.items() if a not in mine})
        if now not in mine:                               # 옛 번호에서 지웠으면, 그 기록이 섞인 지금 번호의 가공본도 지우고 남은 것으로 다시 만든다
            shutil.rmtree(os.path.join(ROOT, 'processed', 'private', now), ignore_errors=True)
            if not KEEP_SHAREABLE: shutil.rmtree(os.path.join(ROOT, 'processed', 'shareable', anon_id(now)), ignore_errors=True)
            enqueue(now)
        self.out(200, {'ok': True, 'deleted': cnt})

    def wipe(self, dev):
        """한 번호의 기록 전부 지우기 → 지운 파일 수"""
        cnt = 0
        for sub in ('live', 'clips', 'raw', os.path.join('processed', 'vib'), os.path.join('processed', 'cache')):
            p = os.path.join(ROOT, sub, dev)
            for _, _, fs in os.walk(p): cnt += len(fs)
            shutil.rmtree(p, ignore_errors=True)
        # 입구 노트, 가공 대기·개인용 가공본, 중복 막기 지문도 함께 지움. 익명 shareable 은 설정(KEEP_SHAREABLE)에 따라
        for p in (doors_path(dev), os.path.join(queue_dir(), dev)):
            if os.path.exists(p):
                cnt += 1
                try: os.unlink(p)
                except OSError: pass
        with DOORS_LK: DOORS.pop(dev, None)
        for sub in (os.path.join('processed', 'private', dev),) + (() if KEEP_SHAREABLE else (os.path.join('processed', 'shareable', anon_id(dev)),)):
            p = os.path.join(ROOT, sub)
            for _, _, fs in os.walk(p): cnt += len(fs)
            shutil.rmtree(p, ignore_errors=True)
        with DBLOCK:
            try: db().execute('DELETE FROM seen WHERE dev=?', (dev,))
            except sqlite3.Error: pass
        try: os.unlink(key_path(dev))
        except OSError: pass
        return cnt

    def do_POST(self):
        if not self.gate(): return
        self.drain(self.clen()); self.out(405, {'error': 'method'})


if __name__ == '__main__':
    os.umask(0o077)
    if sys.argv[1:] == ['--process-due']:      # 따로 된 서비스가 1분마다 부른다
        sys.exit(0 if process_due() else 1)
    if sys.argv[1:2] in (['--same'], ['--same-undo']): sys.exit(same_command(sys.argv[1:]))
    for s in ('live', 'clips', 'raw', 'devices', 'doors', 'processed'): os.makedirs(os.path.join(ROOT, s), exist_ok=True)
    seed_index(); load_doors()
    if WORKER: threading.Thread(target=worker, daemon=True).start()
    srv = Server(('127.0.0.1', PORT), H)
    srv.socket.setsockopt(socket.SOL_SOCKET, socket.SO_KEEPALIVE, 1)
    srv.serve_forever()
