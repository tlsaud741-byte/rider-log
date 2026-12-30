#!/usr/bin/env python3
"""서버 자료를 내 구글 드라이브로 올린다 (표준 라이브러리만 사용).

  --login          구글 계정 연결 (한 번만)
  --devices a b    올릴 기기 정하기 (번호 앞 네 글자). 같은 사람으로 합친 번호는 자동으로 따라온다. 적지 않은 기기는 절대 올리지 않는다
  --backup         그날 새로 들어온 기록을 묶어 올린다 (매일). 서버에서 아무것도 지우지 않는다
  --raw            진동 원본을 날짜별 zip 으로 올리고, 드라이브에 똑같이 올라간 것이 확인된 원본만 서버에서 지운다 (매주)
  --raw --keep     올리기만 하고 지우지 않는다
  --status         지금 상태

드라이브 권한은 drive.file: 이 프로그램이 만든 파일만 보고 고칠 수 있고, 드라이브의 다른 파일은 볼 수 없다.
라이더가 '서버에 보낸 기록 지우기'를 누르면(기기 열쇠가 없어지거나 새로 생김) 드라이브에 올린 그 기기 것도 휴지통으로 보낸다(구글이 30일 뒤 완전히 지움).
되살리기: 매일백업 zip 들을 날짜 순서대로 자료 폴더(/var/lib/roadpixel)에 풀면 된다 (뒤의 것이 앞의 것을 덮는다).
"""
import datetime, fcntl, hashlib, http.client, json, os, re, sys, tempfile, time, urllib.parse, zipfile

ROOT = os.environ.get('RP_DATA', '/var/lib/roadpixel')
CONF = os.environ.get('RP_CONF', '/etc/roadpixel')
API = os.environ.get('RP_GAPI', 'https://www.googleapis.com')
OAUTH = os.environ.get('RP_GOAUTH', 'https://oauth2.googleapis.com')
STATE = os.path.join(ROOT, 'drive', 'state.json')
SCOPE = 'https://www.googleapis.com/auth/drive.file'
TOP, RAW_DIR, BAK_DIR = '라이더월렛 서버', '진동원본', '매일백업'
PART = int(os.environ.get('RP_PART', str(1024 ** 3)))    # zip 하나에 담는 최대 크기
CHUNK = 16 * 1024 * 1024
SETTLE = 7 * 86400                                       # process.py 가 위치를 기다리며 요약을 다시 만드는 기간
KST = datetime.timezone(datetime.timedelta(hours=9))
DEV_RE = re.compile(r'^[0-9a-f]{16}$')


class Err(Exception): pass


def now_kst(): return datetime.datetime.now(KST)


def load(p, default):
    try:
        with open(p, encoding='utf-8') as f: return json.load(f)
    except FileNotFoundError: return default              # 깨진 파일은 그냥 넘어가지 않고 멈춘다


def save(p, o, mode=0o600):
    os.makedirs(os.path.dirname(p), exist_ok=True)
    fd = os.open(p + '.tmp', os.O_WRONLY | os.O_CREAT | os.O_TRUNC, mode)
    with os.fdopen(fd, 'w', encoding='utf-8') as f:
        json.dump(o, f, ensure_ascii=False); f.flush(); os.fsync(f.fileno())
    os.replace(p + '.tmp', p)


# ---------- 구글 ----------
def fetch(method, url, body=None, headers=None):
    """→ (상태, 머리말, 본문). 넘겨주기(3xx)를 따라가지 않는다."""
    u = urllib.parse.urlsplit(url)
    c = (http_cls(u.scheme))(u.netloc, timeout=300)
    try:
        c.request(method, u.path + ('?' + u.query if u.query else ''), body=body, headers=headers or {})
        r = c.getresponse(); return r.status, r.headers, r.read()
    finally: c.close()


def http_cls(scheme): return http.client.HTTPSConnection if scheme == 'https' else http.client.HTTPConnection


def form(path, **kw):
    st, _, b = fetch('POST', OAUTH + path, urllib.parse.urlencode(kw), {'Content-Type': 'application/x-www-form-urlencoded'})
    try: o = json.loads(b)
    except ValueError: o = {}
    return st, o


def client():
    o = load(os.path.join(CONF, 'drive-client.json'), None)
    if not o: raise Err('구글 연결 파일(drive-client.json)이 없어요')
    o = o.get('installed') or o.get('web') or o
    return o['client_id'], o['client_secret']


def login():
    cid, sec = client()
    st, o = form('/device/code', client_id=cid, scope=SCOPE)
    if st != 200: raise Err('구글이 연결 시작을 거절했어요: %s' % o.get('error', st))
    print('아래 주소를 열고 코드를 넣은 뒤 허용을 눌러 주세요.\n주소: %s\n코드: %s' % (o.get('verification_url') or o.get('verification_uri'), o['user_code']), flush=True)
    end, wait = time.time() + o.get('expires_in', 1800), o.get('interval', 5)
    while time.time() < end:
        time.sleep(wait)
        st, t = form('/token', client_id=cid, client_secret=sec, device_code=o['device_code'], grant_type='urn:ietf:params:oauth:grant-type:device_code')
        if st == 200 and t.get('refresh_token'):
            save(os.path.join(CONF, 'drive-token.json'), {'refresh_token': t['refresh_token']}, 0o640); print('연결됐어요.'); return
        if t.get('error') == 'slow_down': wait += 5
        elif t.get('error') != 'authorization_pending': raise Err('연결 실패: %s' % t.get('error', st))
    raise Err('시간이 지났어요. 다시 해 주세요')


class Drive:
    def __init__(self):
        self.tok, self.exp = None, 0

    def auth(self):
        if time.time() > self.exp - 300:
            cid, sec = client(); t = load(os.path.join(CONF, 'drive-token.json'), None)
            if not t: raise Err('구글 계정이 아직 연결되지 않았어요 (--login)')
            st, o = form('/token', client_id=cid, client_secret=sec, refresh_token=t['refresh_token'], grant_type='refresh_token')
            if st != 200: raise Err('구글 연결이 끊겼어요: %s' % o.get('error', st))
            self.tok, self.exp = o['access_token'], time.time() + o.get('expires_in', 3600)
        return {'Authorization': 'Bearer ' + self.tok}

    def call(self, method, path, q=None, body=None):
        h = self.auth()
        if body is not None: body = json.dumps(body).encode(); h['Content-Type'] = 'application/json; charset=UTF-8'
        for i in range(5):
            try: st, _, b = fetch(method, API + path + ('?' + urllib.parse.urlencode(q) if q else ''), body, h)
            except (OSError, http.client.HTTPException): st, b = 0, b''
            if st in (200, 204): return json.loads(b) if b else {}
            if st not in (0, 429, 500, 502, 503, 504): break
            time.sleep(2 ** i)
        raise Err('드라이브 응답 %s: %s' % (st, b[:200].decode('utf-8', 'replace')))

    def find(self, name, parent, folder=False):
        q = "name = '%s' and '%s' in parents and trashed = false and mimeType %s 'application/vnd.google-apps.folder'" % (name.replace("'", "\\'"), parent, '=' if folder else '!=')
        return self.call('GET', '/drive/v3/files', {'q': q, 'fields': 'files(id,name,size,md5Checksum)', 'spaces': 'drive'}).get('files', [])

    def folder(self, name, parent='root'):
        got = self.find(name, parent, True)
        return got[0]['id'] if got else self.call('POST', '/drive/v3/files', {'fields': 'id'}, {'name': name, 'parents': [parent], 'mimeType': 'application/vnd.google-apps.folder'})['id']

    def upload(self, fp, name, parent):
        """올리고, 구글이 계산한 크기·지문(md5)이 내 것과 같을 때만 파일 번호를 돌려준다."""
        size, md5 = os.path.getsize(fp), digest(fp)
        def same(o): return o.get('md5Checksum') == md5 and int(o.get('size', -1)) == size
        for o in self.find(name, parent):
            if same(o): return o['id']                    # 지난번에 올리고 적기 전에 끊긴 것
        h = dict(self.auth(), **{'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': 'application/zip', 'X-Upload-Content-Length': str(size)})
        st, hd, b = fetch('POST', API + '/upload/drive/v3/files?uploadType=resumable&fields=id,size,md5Checksum', json.dumps({'name': name, 'parents': [parent]}).encode(), h)
        if st != 200: raise Err('올리기 시작 실패 %s: %s' % (st, b[:200].decode('utf-8', 'replace')))
        url, at, bad = hd['Location'], 0, 0
        with open(fp, 'rb') as f:
            while True:
                try:
                    if bad:                               # 끊긴 뒤에는 어디까지 갔는지 물어본다
                        time.sleep(min(60, 2 ** bad)); st, hd, b = fetch('PUT', url, b'', {'Content-Range': 'bytes */%d' % size, 'Content-Length': '0'})
                    else:
                        f.seek(at); c = f.read(CHUNK)
                        st, hd, b = fetch('PUT', url, c, {'Content-Range': 'bytes %d-%d/%d' % (at, at + len(c) - 1, size), 'Content-Length': str(len(c))})
                except (OSError, http.client.HTTPException): st = 0
                if st in (200, 201): break
                if st == 308: at = int(hd['Range'].split('-')[1]) + 1 if hd.get('Range') else 0; bad = 0; continue
                bad += 1
                if bad > 6 or st not in (0, 429, 500, 502, 503, 504): raise Err('올리기 실패 %s' % st)
        o = self.call('GET', '/drive/v3/files/' + json.loads(b)['id'], {'fields': 'id,size,md5Checksum,trashed'})
        if not same(o) or o.get('trashed'): raise Err('올린 파일이 원본과 달라요: ' + name)
        return o['id']

    def trash(self, fid):
        try: self.call('PATCH', '/drive/v3/files/' + fid, body={'trashed': True})
        except Err as e:
            if '응답 404' not in str(e): raise            # 이미 사용자가 지운 파일


def digest(fp):
    h = hashlib.md5()
    with open(fp, 'rb') as f:
        for c in iter(lambda: f.read(1 << 20), b''): h.update(c)
    return h.hexdigest()


# ---------- 어떤 기기를 올리나 ----------
def key_path(dev): return os.path.join(ROOT, 'devices', dev + '.key')


def devices():
    """정해 둔 기기 + 같은 사람으로 합친 번호들"""
    out = {d for d in load(os.path.join(CONF, 'drive-devices.json'), []) if DEV_RE.match(d)}
    if not out: raise Err('올릴 기기를 아직 정하지 않았어요 (--devices)')
    same = load(os.path.join(ROOT, 'same.json'), {})
    while True:
        more = {b for a, b in same.items() if a in out} | {a for a, b in same.items() if b in out}
        if more <= out: return sorted(d for d in out if DEV_RE.match(d))
        out |= more


def set_devices(args):
    have = [n[:-4] for n in os.listdir(os.path.join(ROOT, 'devices')) if n.endswith('.key') and DEV_RE.match(n[:-4])]
    out = []
    for x in args:
        hit = [d for d in have if d.startswith(x)]
        if len(x) < 4 or len(hit) != 1: raise Err('%s 로 시작하는 번호가 %d개라서 아무것도 바꾸지 않았어요' % (x, len(hit)))
        out += hit
    if not out: raise Err('기기 번호를 적어 주세요')
    save(os.path.join(CONF, 'drive-devices.json'), out, 0o640)
    print('올릴 기기: ' + ', '.join(d[:4] for d in devices()))


def key_sig(dev):
    try: s = os.stat(key_path(dev)); return [s.st_mtime_ns, s.st_size]
    except FileNotFoundError: return None


def forget_deleted(st, g):
    """삭제를 요청한 기기: 열쇠 파일이 없어졌거나 새로 만들어졌다 → 드라이브 것도 휴지통으로"""
    if not os.path.isdir(os.path.join(ROOT, 'devices')): raise Err('자료 폴더가 이상해요. 아무것도 하지 않았어요')
    for dev, d in list(st['dev'].items()):
        if key_sig(dev) == d['key']: continue
        n = len(d['drive'])
        while d['drive']: g.trash(d['drive'][-1]); d['drive'].pop(); save(STATE, st)
        del st['dev'][dev]; save(STATE, st)
        print('%s: 삭제를 요청한 기기라 드라이브 파일 %d개를 휴지통으로 보냈어요' % (dev[:4], n))


def dev_state(st, dev):
    return st['dev'].setdefault(dev, {'key': key_sig(dev), 'drive': [], 'bak': {}, 'raw': {}})


# ---------- 묶기 ----------
def sig(p): s = os.stat(p); return [s.st_mtime_ns, s.st_size]


def walk(base):
    for d, _, fs in os.walk(base):
        for f in sorted(fs):
            if not f.startswith('.up') and not f.endswith('.tmp'): yield os.path.join(d, f)


def parts(files):
    """[(경로, sig)] → 크기가 PART 를 넘지 않는 묶음들"""
    cur, n = [], 0
    for x in files:
        if cur and n + x[1][1] > PART: yield cur; cur, n = [], 0
        cur.append(x); n += x[1][1]
    if cur: yield cur


def make_zip(tmp, files, base, packed):
    """같은 자료면 늘 똑같은 zip 이 나온다(시각 고정). 묶는 동안 바뀐 파일은 빼고, 담은 것만 돌려준다."""
    done = []
    with zipfile.ZipFile(tmp, 'w', zipfile.ZIP_STORED if packed else zipfile.ZIP_DEFLATED, allowZip64=True) as z:
        for p, s in files:
            try:
                if sig(p) != s: continue
                i = zipfile.ZipInfo(os.path.relpath(p, base), datetime.datetime.fromtimestamp(s[0] / 1e9, KST).timetuple()[:6])
                i.compress_type = zipfile.ZIP_STORED if packed or p.endswith(('.mp4', '.gz')) else zipfile.ZIP_DEFLATED
                i.external_attr = 0o600 << 16; i.file_size = s[1]
                h = hashlib.md5()
                with open(p, 'rb') as f, z.open(i, 'w') as o:
                    for c in iter(lambda: f.read(1 << 20), b''): h.update(c); o.write(c)
                if sig(p) == s: done.append((p, s, h.hexdigest()))
                else: raise Err('묶는 동안 파일이 바뀌었어요. 다음에 다시 해요')
            except FileNotFoundError: continue
    with zipfile.ZipFile(tmp) as z:
        if z.testzip(): raise Err('묶음 파일이 깨졌어요')
    return done


def ship(g, st, dev, files, base, name, folder, packed):
    """묶어서 올리고 확인한 뒤 기록부에 적는다. → [(경로, sig, md5)]"""
    fd, tmp = tempfile.mkstemp(dir=os.path.join(ROOT, 'drive'), prefix='.zip'); os.close(fd)
    try:
        done = make_zip(tmp, files, base, packed)
        if not done: return []
        fid = g.upload(tmp, name, folder)
        if key_sig(dev) != st['dev'][dev]['key']:         # 올리는 사이에 삭제를 요청했다
            g.trash(fid); return []
        if fid not in st['dev'][dev]['drive']: st['dev'][dev]['drive'].append(fid)
        print('올림: %s (%d개, %.1fMB)' % (name, len(done), os.path.getsize(tmp) / 1e6), flush=True)
        return done
    finally: os.unlink(tmp)


def free_name(g, stem, folder, tmp_taken):
    """같은 날짜 이름이 이미 있으면 _2, _3 … 을 붙인다"""
    n = 1
    while True:
        name = stem + ('' if n == 1 else '_%d' % n) + '.zip'
        if name not in tmp_taken: tmp_taken.add(name); return name
        n += 1


def names_in(g, folder):
    out, tok = set(), None
    while True:
        q = {'q': "'%s' in parents and trashed = false" % folder, 'fields': 'nextPageToken,files(name)', 'pageSize': 1000}
        if tok: q['pageToken'] = tok
        o = g.call('GET', '/drive/v3/files', q); out |= {f['name'] for f in o.get('files', [])}; tok = o.get('nextPageToken')
        if not tok: return out


# ---------- 매일 백업 ----------
def backup(st, g):
    folder = g.folder(BAK_DIR, g.folder(TOP)); taken = names_in(g, folder); day = now_kst().strftime('%Y-%m-%d'); total = 0
    for dev in devices():
        if key_sig(dev) is None: continue
        d = dev_state(st, dev); bak = d['bak']
        src = [p for sub in ('live', 'clips', os.path.join('processed', 'vib')) for p in walk(os.path.join(ROOT, sub, dev))]
        src += [p for p in (key_path(dev), os.path.join(ROOT, 'doors', dev + '.json')) if os.path.exists(p)]
        rel = {}
        for p in src:
            try: rel[os.path.relpath(p, ROOT)] = (p, sig(p))
            except FileNotFoundError: pass
        for r in [r for r in bak if r not in rel]: del bak[r]
        new = [x for r, x in sorted(rel.items()) if bak.get(r) != x[1]]
        if all(p == key_path(dev) for p, _ in new): new = []
        for part in parts(new):
            for p, s, _ in ship(g, st, dev, part, ROOT, free_name(g, '%s_%s' % (day, dev[:4]), folder, taken), folder, False):
                bak[os.path.relpath(p, ROOT)] = s; total += 1
            save(STATE, st)
    st['last_backup'] = now_kst().isoformat(timespec='seconds'); save(STATE, st)
    print('매일 백업 끝: 새 파일 %d개' % total)


# ---------- 진동 원본 ----------
def summarized(dev, p, s):
    """1초 요약이 만들어졌고 더 고쳐질 일이 없나 (process.py raw_to_vib 와 같은 이름)"""
    v = os.path.join(ROOT, 'processed', 'vib', dev, os.path.basename(os.path.dirname(p)) + '_' + os.path.basename(p)[:-7] + '.csv')
    try: return os.stat(v).st_mtime >= s[0] / 1e9 or time.time() - s[0] / 1e9 > SETTLE
    except FileNotFoundError: return False


def raw(st, g, keep):
    folder = g.folder(RAW_DIR, g.folder(TOP)); taken = names_in(g, folder); today = now_kst().strftime('%Y-%m-%d'); up = gone = wait = 0
    for dev in devices():
        base = os.path.join(ROOT, 'raw', dev)
        if key_sig(dev) is None or not os.path.isdir(base): continue
        d = dev_state(st, dev); led = d['raw']
        for day in sorted(os.listdir(base)):
            if not re.fullmatch(r'\d{4}-\d\d-\d\d', day) or day >= today: continue      # 오늘 것은 아직 더 올 수 있다
            files = [(p, sig(p)) for p in walk(os.path.join(base, day)) if p.endswith('.csv.gz')]
            new = [x for x in files if (led.get(os.path.relpath(x[0], base)) or [None])[0] != x[1]]
            for part in parts(new):
                for p, s, h in ship(g, st, dev, part, base, free_name(g, '진동원본_%s_%s' % (day, dev[:4]), folder, taken), folder, True):
                    led[os.path.relpath(p, base)] = [s, h, d['drive'][-1]]; up += 1
                save(STATE, st)
            if keep: continue
            alive = {}
            for p, s in files:
                r = os.path.relpath(p, base); e = led.get(r)
                if not e or e[0] != s: continue
                if not summarized(dev, p, s): wait += 1; continue
                if e[2] not in alive:                     # 지우기 직전에 드라이브에 아직 있는지 다시 본다
                    try: alive[e[2]] = not g.call('GET', '/drive/v3/files/' + e[2], {'fields': 'trashed'}).get('trashed')
                    except Err: alive[e[2]] = False
                if alive[e[2]] and sig(p) == s and digest(p) == e[1]: os.unlink(p); gone += 1
                else: wait += 1
            try: os.rmdir(os.path.join(base, day))
            except OSError: pass
        for r in [r for r in led if not os.path.exists(os.path.join(base, r))]: del led[r]
        save(STATE, st)
    st['last_raw'] = now_kst().isoformat(timespec='seconds'); save(STATE, st)
    print('진동 원본 끝: 올림 %d개, 서버에서 지움 %d개, 아직 남겨 둠 %d개' % (up, gone, wait))


def status(st):
    print('마지막 매일 백업: %s\n마지막 진동 원본: %s' % (st.get('last_backup', '없음'), st.get('last_raw', '없음')))
    try: print('올릴 기기: ' + ', '.join(d[:4] for d in devices()))
    except Err as e: print(e)
    print('구글 연결: ' + ('됨' if os.path.exists(os.path.join(CONF, 'drive-token.json')) else '아직'))


def main(a):
    if a[:1] == ['--login']: return login()
    if a[:1] == ['--devices']: return set_devices(a[1:])
    if a[:1] not in (['--backup'], ['--raw'], ['--status']) or set(a[1:]) - {'--keep'}: sys.exit(__doc__)
    os.makedirs(os.path.dirname(STATE), mode=0o700, exist_ok=True)
    if a[0] == '--status': return status(load(STATE, {'dev': {}}))
    with open(os.path.join(os.path.dirname(STATE), 'lock'), 'w') as lk:
        fcntl.flock(lk, fcntl.LOCK_EX)                    # 매일 백업과 매주 올리기가 겹치지 않게
        for f in os.listdir(os.path.dirname(STATE)):
            if f.startswith('.zip'): os.unlink(os.path.join(os.path.dirname(STATE), f))
        st, g = load(STATE, {'dev': {}}), Drive()
        forget_deleted(st, g)
        backup(st, g) if a[0] == '--backup' else raw(st, g, '--keep' in a)


if __name__ == '__main__':
    try: main(sys.argv[1:])
    except Err as e: sys.exit('멈춤: %s' % e)
