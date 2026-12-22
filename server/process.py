#!/usr/bin/env python3
"""원본(live/<기기>/…json) → 가공본. 서버가 새 원본이 올라온 뒤 알아서 부른다 (손으로도 가능).

사용: python3 -I process.py <데이터 폴더> <기기 번호>

만드는 것
  processed/private/<기기>/   그 기기 주인만의 층 (방문·식당 후보 …). 삭제 요청 때 함께 지운다.
  processed/shareable/<익명>/ 남에게 줘도 되는 층. 처음·끝 200m 와 문 앞 30m 는 빠진 상태. 기기 번호와 이어지지 않는 이름.
가공 규칙은 tools/avprep.py 와 같다 (그 파일을 그대로 불러 쓴다). 수입·메모·사진은 원본에도 없다.

앱은 '방문(문 앞)' 목록을 서버에 보내지 않으므로, 문 위치는 이렇게 모은다:
  - 같은 자리에서 2분 넘게 선 곳 (신호 대기보다 길게 선 곳은 문 앞일 수 있어 일단 뺀다)
  - 그 기기가 올린 입구 노트의 문 위치
안전한 쪽으로 넉넉히 빼는 거라, 실제보다 더 빠질 수 있다.

메모리: 원본 조각(json)은 새로 온 묶음만 읽어 작은 파일(processed/cache/<기기>/)로 바꿔 두고, 가공은 하루 치씩 읽는다.
그래서 기록이 몇 달 쌓여도 한 번에 하루 치 점과 칸별 값만 메모리에 올라간다. 작은 파일은 언제든 지워도 원본에서 다시 만든다.

같은 사람의 여러 번호: 앱을 새로 깔면 기기 번호가 바뀐다. same.json({"옛 번호": "지금 번호"})에 적힌 옛 번호의 기록은 지금 번호와 합쳐 한 사람으로
가공한다 (roadpixel_server.py --same). 원본은 번호별로 그대로 둔다.
"""
import csv, gzip, hashlib, json, math, os, resource, shutil, statistics, sys, tempfile, time
from array import array
from collections import Counter
from datetime import date, datetime, timedelta, timezone

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
KST = timezone(timedelta(hours=9))
STAND_SEC = 120      # 이만큼 서 있으면 문 후보
STAND_MS = 1.0       # m/s 미만이면 서 있는 것
BUMP_COLS = 'time,trip,kind,lat,lon,acc,spd,g,ms2'.split(',')
VIS_COLS = 'from,to,trip,sec,plat,plon,elat,elon,walk,dlat,dlon,wlen,lost,kind,pair,sure,why'.split(',')


def iso(t):
    return datetime.fromtimestamp(t / 1000.0, KST).strftime('%Y-%m-%dT%H:%M:%S.') + '%03d+09:00' % (int(t) % 1000)


def anon_id(root, dev):
    sp = os.path.join(root, 'salt')
    if not os.path.exists(sp):
        fd = os.open(sp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, 'w') as f: f.write(os.urandom(16).hex())
    return hashlib.sha256((open(sp).read().strip() + ':' + dev).encode()).hexdigest()[:12]


def same_map(root):
    """{옛 번호: 지금 번호}. 파일이 없거나 깨졌으면 아무도 합치지 않는다."""
    try:
        with open(os.path.join(root, 'same.json')) as f: m = json.load(f)
        return {str(a): str(b) for a, b in m.items()}
    except (OSError, ValueError, AttributeError): return {}


def owner(same, dev):
    """이 번호를 쓰던 사람의 지금 번호 (여러 번 새로 깔았으면 끝까지 따라간다)"""
    for _ in range(len(same)): dev = same.get(dev, dev)
    return dev


def num(v):
    return v if isinstance(v, (int, float)) and not isinstance(v, bool) else None


# ---------- 원본 조각 → 하루씩 꺼내 쓰는 작은 파일 ----------
MAGIC = b'rpcache1\n'
FCOLS = ('lat', 'lon', 'acc', 'spd', 'vib', 'hdg')
T_MIN, T_MAX = 1420038000000, 4102412400000     # 2015년 ~ 2100년. 이 밖의 시각은 폰이 잘못 적은 것이라 버린다


def fnum(v):
    """숫자(또는 숫자 글자)면 실수, 아니면 nan. 파일에는 nan 으로, 꺼낼 때는 None 으로."""
    if v is None or isinstance(v, bool): return math.nan
    try: return float(v)
    except (TypeError, ValueError): return math.nan


def text(v):
    return '' if v is None else str(v)


def day_of(t):
    return (t + 9 * 3600000) // 86400000             # 한국 날짜 번호


def day_name(n):
    return date.fromordinal(719163 + n).isoformat()


class Chunks:
    """한 기기의 원본 조각 전부. 묶음(운행 폴더)마다 작은 파일 하나로 바꿔 두고, 조각이 늘거나 바뀐 묶음만 다시 만든다."""
    def __init__(self, root, dev):
        self.base, self.dir = os.path.join(root, 'live', dev), os.path.join(root, 'processed', 'cache', dev)
        self.heads, self.bumps, self.remade = [], {}, 0     # heads: [(작은 파일, 머리)] 묶음 이름 순
        groups = {}
        for d, _, fs in os.walk(self.base):
            for f in fs:
                if not f.endswith('.json'): continue
                try: st = os.stat(os.path.join(d, f))
                except OSError: continue
                groups.setdefault(os.path.relpath(d, self.base), {})[f] = [st.st_size, st.st_mtime_ns]
        os.makedirs(self.dir, exist_ok=True)
        want = set()
        for g in sorted(groups, key=lambda x: x + '/'):
            name = hashlib.sha256(g.encode()).hexdigest()[:24] + '.bin'; want.add(name)
            fp = os.path.join(self.dir, name); h = self.head(fp)
            if h is None or h['files'] != groups[g]:
                self.make(fp, os.path.join(self.base, g), groups[g]); self.remade += 1; h = self.head(fp)
            self.heads.append((fp, h))
            for t, k, row in h.pop('bumps'): self.bumps.setdefault((t, k), row)
            h.pop('files')
        for f in os.listdir(self.dir):                      # 원본이 지워진 묶음(보관 기간·삭제 요청)은 작은 파일도 지운다
            if f not in want: os.unlink(os.path.join(self.dir, f))
        self.days = sorted({int(n) for _, h in self.heads for n in h['days']})
        self.names = {day_name(n): n for n in self.days}

    @staticmethod
    def head(fp):
        try:
            with open(fp, 'rb') as f:
                if f.readline() != MAGIC: return None
                n = int(f.readline()); h = json.loads(f.read(n)); h['at'] = f.tell(); return h
        except (OSError, ValueError): return None

    @staticmethod
    def make(fp, folder, files):
        """조각을 읽어 날짜별로 묶어 적는다. 같은 시각 점은 먼저 온 하나만."""
        days, bumps, trips, seen = {}, [], {}, set()
        for name in sorted(files):
            try:
                with open(os.path.join(folder, name)) as f: o = json.load(f)
            except Exception: continue
            if not isinstance(o, dict): continue
            recs = [('p', r) for r in o.get('pts') or []] + [('b', r) for r in o.get('bumps') or []]
            recs += [(str(r.get('k')), r) for r in o.get('lines') or [] if isinstance(r, dict)]
            for k, r in recs:
                if not isinstance(r, dict) or num(r.get('t')) is None or not T_MIN < r['t'] < T_MAX: continue
                t = int(r['t'])
                if k == 'p':
                    if num(r.get('lat')) is None or num(r.get('lon')) is None or t in seen: continue
                    seen.add(t); c = days.setdefault(day_of(t), (array('q'), array('q')) + tuple(array('d') for _ in FCOLS))
                    c[0].append(t); c[1].append(trips.setdefault(text(r.get('trip')), len(trips)))
                    for x, col in zip(c[2:], FCOLS): x.append(fnum(r.get(col)))
                elif k in ('b', 'h'):
                    bumps.append([t, k, [text(x) for x in (r.get('trip'), r.get('kind') or ('bump' if k == 'b' else 'crash'), r.get('lat'), r.get('lon'), r.get('acc'), r.get('spd'), r.get('g'), r.get('ms2'))]])
        at, where = 0, {}
        for n in sorted(days): where[n] = [at, len(days[n][0])]; at += 8 * len(days[n]) * len(days[n][0])
        h = json.dumps(dict(files=files, trips=list(trips), days=where, bumps=bumps), ensure_ascii=False).encode()
        with open(fp + '.tmp', 'wb') as f:
            f.write(MAGIC + b'%d\n' % len(h) + h)
            for n in sorted(days):
                for x in days[n]: x.tofile(f)
        newest = max(v[1] for v in files.values()); os.utime(fp + '.tmp', ns=(newest, newest))   # 보관 기간은 원본과 똑같이 센다
        os.replace(fp + '.tmp', fp)

    def points(self, day):
        """그날의 점 목록 (시각 순). 여러 묶음에 같은 시각 점이 있으면 앞 묶음 것만."""
        n, out = self.names.get(day) if isinstance(day, str) else day, {}
        for fp, h in self.heads:
            w = h['days'].get(str(n))
            if not w: continue
            cols = [array('q'), array('q')] + [array('d') for _ in FCOLS]
            with open(fp, 'rb') as f:
                f.seek(h['at'] + w[0])
                for c in cols: c.fromfile(f, w[1])
            name, trips = day_name(n), h['trips']
            for t, tr, la, lo, acc, spd, vib, hdg in zip(*cols):
                if t not in out:
                    out[t] = dict(t=t, day=name, trip=trips[tr], lat=la, lon=lo, acc=acc if acc == acc else None, spd=spd if spd == spd else None,
                                  vib=vib if vib == vib else None, hdg=hdg if hdg == hdg else None)
        return [out[t] for t in sorted(out)]

    def bump_rows(self):
        """avprep 이 읽는 bumps.csv 한 줄과 같은 모양"""
        return [dict(zip(BUMP_COLS, [iso(t)] + self.bumps[(t, k)])) for t, k in sorted(self.bumps)]


class Person:
    """한 사람이 쓴 여러 번호의 Chunks 를 한 기기처럼 읽는다. parts 의 맨 앞이 지금 번호, 뒤는 옛 번호들.
    - 운행 번호는 앱을 새로 깔면 1부터 다시 시작한다. 그대로 합치면 다른 운행 둘이 하나로 붙어 처음·끝 200m 가 덜 빠지므로, 옛 번호의 운행에는 앞에 '1:' 을 붙여 가른다.
    - 한 운행의 조각이 두 번호에 나뉘어 있으면(옛 기록을 새 앱에서 이어 올린 경우: 시간이 겹치고 짝이 하나뿐) 한 운행으로 본다. 짝이 애매하면 가른다(더 많이 빠지는 쪽).
    - 두 번호가 같은 때를 함께 적었으면 앞 번호의 것만 쓴다."""
    def __init__(self, parts):
        self.parts, self.days = parts, sorted({n for c in parts for n in c.days})
        self.names, self.remade = {day_name(n): n for n in self.days}, sum(c.remade for c in parts)
        self.label = [{} for _ in parts]                    # 번호마다 {(날, 운행): 합친 뒤 운행 이름}
        for n in self.days:
            known = {}                                      # 합친 뒤 운행 이름 → [처음, 끝]
            for i, c in enumerate(parts):
                if sum(n in x.days for x in parts) < 2: break
                spans = {}
                for p in c.points(n): spans.setdefault(p['trip'], [p['t'], p['t']])[1] = p['t']
                pairs = [(tr, lb) for tr, (a, b) in spans.items() for lb, (x, y) in known.items() if a <= y and x <= b]
                for tr, (a, b) in spans.items():
                    mine = [lb for t, lb in pairs if t == tr]
                    if len(mine) == 1 and sum(lb == mine[0] for _, lb in pairs) == 1:
                        self.label[i][n, tr] = mine[0]; known[mine[0]] = [min(a, known[mine[0]][0]), max(b, known[mine[0]][1])]
                    else: known[self.trip(i, n, tr)] = [a, b]
        self.bumps = {}
        for i, c in enumerate(parts):
            had = {(t // 1000 + d, k) for t, k in self.bumps for d in (-1, 0, 1)}
            for (t, k), row in c.bumps.items():
                if (t // 1000, k) not in had: self.bumps[t, k] = [self.trip(i, day_of(t), row[0])] + row[1:]

    def trip(self, i, n, tr):
        return self.label[i].get((n, tr), '%d:%s' % (i, tr) if i else tr)

    def points(self, day):
        n, out, had = self.names.get(day) if isinstance(day, str) else day, [], set()
        for i, c in enumerate(self.parts):
            if n not in c.days: continue
            new = [dict(p, trip=self.trip(i, n, p['trip'])) for p in c.points(n) if p['t'] // 1000 not in had]
            had.update(p['t'] // 1000 for p in new); out += new
        return sorted(out, key=lambda p: p['t'])

    bump_rows = Chunks.bump_rows


class Stands:
    """한 운행 안에서 2분 넘게 서 있던 자리를 찾는다. 점을 시각 순으로 하나씩 넣는다 (날이 바뀌어도 이어진다)."""
    def __init__(self):
        self.runs, self.found = {}, {}

    def add(self, p):
        tr = p['trip']; run = self.runs.setdefault(tr, []); self.found.setdefault(tr, [])
        if p['spd'] is not None and p['spd'] < STAND_MS and (p['acc'] or 0) <= 50: run.append((p['t'], p['lat'], p['lon']))
        elif run: self.close(tr)

    def close(self, tr):
        run = self.runs[tr]
        if len(run) >= 2 and run[-1][0] - run[0][0] >= STAND_SEC * 1000:
            self.found[tr].append((sum(p[1] for p in run) / len(run), sum(p[2] for p in run) / len(run), run[0][0], run[-1][0], tr))
        self.runs[tr] = []

    def done(self):
        """[(lat, lon, 시작 t, 끝 t, 운행)]"""
        for tr in self.runs: self.close(tr)
        return [x for v in self.found.values() for x in v]


def visit_rows(stands, doors):
    """avprep 이 읽는 visits.csv 한 줄과 같은 모양: 오래 선 자리 + 입구 노트의 문"""
    vis = [[iso(t0), iso(t1), trip, int((t1 - t0) / 1000), la, lo, la, lo, '', la, lo, '', 'false', 'stand', '', '', 'stood'] for la, lo, t0, t1, trip in stands]
    vis += [['', '', '', 0, d['lat'], d['lon'], d['lat'], d['lon'], '', d['lat'], d['lon'], '', 'false', 'door', '', '', 'note'] for d in doors]
    return [dict(zip(VIS_COLS, map(text, r))) for r in vis]


def swap(src, dst):
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    old = dst + '.old'
    shutil.rmtree(old, ignore_errors=True)
    if os.path.exists(dst): os.rename(dst, old)
    shutil.copytree(src, dst)
    shutil.rmtree(old, ignore_errors=True)


# ---------- 진동 원본(raw) → 1초 요약 ----------
GRAV_S = 2.0     # 중력(아래) 방향을 이 시간 평균으로 잡는다 (tools/orient.py 와 같은 방식)


GRAV_TAU_MS = 88   # 앱의 중력 걸러내기(1초 107번일 때 0.9/0.1)와 같은 빠르기


def raw_rows(lines):
    """진동 원본 두 가지 모양을 모두 읽는다 → (시각 ms, 운행, 중력 뺀 가속도, 중력).
    예전: time_ms,trip,ax,ay,az,gx,gy,gz (1초 약 18줄) / 새 모양(앱 v54부터): '# raw2 trip= t0= unit=' 다음에 d,x,y,z (1초 약 100줄, 중력이 든 가속도)"""
    v2, t, trip, k, g = False, 0, '', 0.01, None
    for line in lines:
        h = line.find('# raw2')                      # 앱이 강제로 꺼지면 잘린 줄 뒤에 다음 머리줄이 붙는다. 앞의 잘린 값은 버린다
        if h >= 0:
            line = line[h:]
            m = dict(x.split('=', 1) for x in line.split() if '=' in x)
            try: t, trip, k, g, v2 = int(m['t0']), m.get('trip', ''), float(m.get('unit', 0.01)), None, True
            except (KeyError, ValueError): v2 = False
            continue
        c = line.rstrip('\n').split(',')
        try:
            if v2:
                if len(c) < 4: continue
                d = int(c[0]); a = tuple(int(x) * k for x in c[1:4]); t += d
                if g is None or d > 1000: g = a
                w = math.exp(-d / GRAV_TAU_MS); g = tuple(w * p + (1 - w) * q for p, q in zip(g, a))
                yield t, trip, tuple(p - q for p, q in zip(a, g)), g
            elif len(c) >= 8:
                yield int(c[0]), c[1], tuple(float(x) for x in c[2:5]), tuple(float(x) for x in c[5:8])
        except ValueError:
            continue                                 # 머리글이나 잘린 줄


def vib_seconds(fp):
    """raw csv.gz (time_ms,trip,ax,ay,az,gx,gy,gz) → 1초마다 (초 시작 ms, 운행, 수직 rms, 수평 rms, 수직 최대). 폰을 어떻게 꽂았든 '땅에 수직'을 기준으로 가른다."""
    out, win, gs = [], [], []   # win: 현재 1초 칸의 (수직, 수평), gs: 최근 중력 벡터
    cur, trip = None, ''
    gsum = [0.0, 0.0, 0.0]; gq = []
    def flush():
        if cur is not None and len(win) >= 5:
            v = [w[0] for w in win]; h = [w[1] for w in win]
            out.append((cur * 1000, trip, round(math.sqrt(sum(x * x for x in v) / len(v)), 3), round(math.sqrt(sum(x * x for x in h) / len(h)), 3), round(max(abs(x) for x in v), 2)))
    with gzip.open(fp, 'rt', encoding='utf-8', errors='replace') as f:
        for t, tr, a, g in raw_rows(f):
            gq.append((t, g)); gsum = [gsum[i] + g[i] for i in range(3)]
            while gq and gq[0][0] < t - GRAV_S * 1000:
                o = gq.pop(0)[1]; gsum = [gsum[i] - o[i] for i in range(3)]
            n = len(gq); gv = [x / n for x in gsum]; gl = math.sqrt(sum(x * x for x in gv))
            if gl < 1: continue
            u = [x / gl for x in gv]
            vert = a[0] * u[0] + a[1] * u[1] + a[2] * u[2]
            tot2 = a[0] ** 2 + a[1] ** 2 + a[2] ** 2
            hor = math.sqrt(max(0.0, tot2 - vert * vert))
            sec = t // 1000
            if cur is None: cur, trip = sec, tr
            if sec != cur or tr != trip:
                flush(); win = []; cur, trip = sec, tr
            win.append((vert, hor))
        flush()
    return out


def raw_to_vib(root, dev, src):
    """새로 온 raw 파일만 1초 요약으로 바꿔 processed/vib/<기기>/ 에 둔다 (raw 는 90일 뒤 지워져도 요약은 남음). 위치는 같은 초의 점."""
    rd, vd = os.path.join(root, 'raw', dev), os.path.join(root, 'processed', 'vib', dev)
    if not os.path.isdir(rd): return 0
    held = {}                                            # 날 → {초: 점}. 최근 이틀 치만 들고 있는다
    def at(sec):
        n = day_of(sec * 1000)
        if n not in held:
            if len(held) > 1: held.pop(next(iter(held)))
            held[n] = d = {}
            if n in src.days:
                for p in src.points(n): d.setdefault(p['t'] // 1000, p)
        return held[n].get(sec)
    done = 0
    for d, _, fs in os.walk(rd):
        for f in sorted(fs):
            if not f.endswith('.csv.gz'): continue
            fp = os.path.join(d, f)
            day = os.path.basename(d)
            vp = os.path.join(vd, day + '_' + f[:-7] + '.csv')
            try:
                got = os.path.getmtime(fp)
                if os.path.exists(vp) and os.path.getmtime(vp) >= got: continue
                rows = vib_seconds(fp)
            except (OSError, EOFError, ValueError) as e:
                print('raw 건너뜀', f, e); continue
            os.makedirs(vd, exist_ok=True)
            tmp, n = vp + '.tmp', 0
            with open(tmp, 'w', newline='') as o:
                w = csv.writer(o); w.writerow(['t', 'trip', 'lat', 'lon', 'vrms', 'hrms', 'vmax', 'spd_kmh'])
                for t, trip, vr, hr, vm in rows:
                    p = at(t // 1000) or at(t // 1000 + 1) or at(t // 1000 - 1)
                    if p:
                        n += 1; sp = p['spd']
                        w.writerow([t, trip, p['lat'], p['lon'], vr, hr, vm, '' if sp is None else round(sp * 3.6, 1)])
            # 진동 원본이 위치보다 먼저 왔으면(위치가 없는 초가 1할 넘음) 일주일 동안은 다음 가공 때 다시 만들게 시각을 옛날로 적는다
            if n < len(rows) * 0.9 and time.time() - got < 7 * 86400: os.utime(tmp, (got - 1, got - 1))
            os.replace(tmp, vp); done += 1
    return done


VIB_BINS = [(5, 15), (15, 25), (25, 35), (35, 999)]   # 속도 구간(km/h). 같은 길도 빨리 가면 더 흔들리니 구간별로 따로 비교한다
VIB_MIN_BASE = 150                                    # 기준값을 내려면 한 구간에 최소 이만큼의 초(秒)가 있어야 한다


def vib_bin(kmh):
    for i, (a, b) in enumerate(VIB_BINS):
        if a <= kmh < b: return i
    return None


def mid(c):
    """Counter(값 → 개수)의 중앙값. 값은 소수 셋째 자리까지라 종류가 적어서, 몇 달 치여도 메모리를 거의 안 쓴다."""
    n, seen, lo = sum(c.values()), 0, None
    for v in sorted(c):
        seen += c[v]
        if lo is None and seen >= (n + 1) // 2: lo = v
        if seen >= n // 2 + 1: return (lo + v) / 2 if n % 2 == 0 else v


def vib_baseline(samples):
    """samples: [(vrms, km/h)] → {구간번호: 중앙값, 'all': 전체 중앙값}. 이 기기·거치에서 '평소' 흔들림. 자료가 모자라면 None."""
    by, al = {}, Counter()
    for v, k in samples:
        b = vib_bin(k)
        if b is not None: by.setdefault(b, Counter())[v] += 1; al[v] += 1
    base = {b: mid(c) if sum(c.values()) >= VIB_MIN_BASE else None for b, c in by.items()}
    base['all'] = mid(al) if sum(al.values()) >= VIB_MIN_BASE else None
    return base


def vib_rel(v, kmh, base):
    """흔들림을 평소 값으로 나눈 상대 점수(1.0 = 이 기기의 평소). 기준 없으면 None."""
    b = vib_bin(kmh)
    ref = base.get(b) or base.get('all')
    return None if not ref else v / ref


def vib_cells(root, devs, out_shareable):
    """1초 요약 → 15m 칸별 수직 흔들림. 원래 값(중앙값·상위 10%)에 더해, 그 기기의 평소 흔들림(속도 구간별, 번호마다 따로)으로 나눈 상대 점수를 같이 낸다. 핸들 거치 폰이 많이 지난 길이 거짓으로 나쁘게 나오지 않게 하려는 것. 이번에 만든 shareable 의 도로 칸(처음·끝·문 앞은 이미 뺀 상태)에 있는 칸만 낸다."""
    import avprep
    keep = set()
    try:
        with open(os.path.join(out_shareable, 'road_cells_15m.csv'), encoding='utf-8-sig') as f:
            for r in csv.DictReader(f): keep.add((round(float(r['la']), 6), round(float(r['lo']), 6)))
    except OSError: return 0
    cells = {}                                           # 칸 → [흔들림들, km/h들, 파일 수, 마지막 파일, 몇 번째 번호의 값인지]
    dirs = [d for d in (os.path.join(root, 'processed', 'vib', x) for x in devs) if os.path.isdir(d)]
    if not dirs: return 0
    def seconds(i, vd):
        for f in sorted(os.listdir(vd)):
            if not f.endswith('.csv'): continue
            with open(os.path.join(vd, f)) as fh:
                for r in csv.DictReader(fh):
                    try: la, lo, v = float(r['lat']), float(r['lon']), float(r['vrms'])
                    except (ValueError, KeyError): continue
                    try: kmh = float(r.get('spd_kmh') or '')
                    except ValueError: kmh = None
                    ctr = avprep.cell_key(la, lo)[1]
                    key = (round(ctr[0], 6), round(ctr[1], 6))
                    if key in keep:
                        c = cells.setdefault(key, [array('d'), array('d'), 0, None, array('B')])
                        if len(c[0]) < 5000:
                            c[0].append(v); c[1].append(math.nan if kmh is None else kmh); c[4].append(i)
                            if c[3] != (i, f): c[2] += 1; c[3] = (i, f)
                    if kmh is not None: yield v, kmh
    base = [vib_baseline(seconds(i, d)) for i, d in enumerate(dirs)]
    rows = []
    for (la, lo), (vs, ks, nf, _, who) in sorted(cells.items()):
        v = sorted(vs)
        rel = sorted(r for r in (vib_rel(x, k, base[i]) for x, k, i in zip(vs, ks, who) if k == k) if r is not None)
        rows.append([la, lo, len(v), round(statistics.median(v), 3), round(v[min(len(v) - 1, int(len(v) * 0.9))], 3),
                     round(statistics.median(rel), 3) if rel else '', round(rel[min(len(rel) - 1, int(len(rel) * 0.9))], 3) if rel else '', nf])
    with open(os.path.join(out_shareable, 'vib_cells.csv'), 'w', newline='', encoding='utf-8') as o:
        w = csv.writer(o); w.writerow(['la', 'lo', 'n_sec', 'vert_rms_med', 'vert_rms_p90', 'rel_med', 'rel_p90', 'n_files']); w.writerows(rows)
    return len(rows)


def main(root, dev):
    import avprep
    began, same = time.time(), same_map(root)
    dev = owner(same, dev)                                  # 옛 번호로 불러도 그 사람의 지금 번호로 가공한다
    olds = sorted(d for d in same if d != dev and owner(same, d) == dev)
    parts = [Chunks(root, d) for d in [dev] + olds if os.path.isdir(os.path.join(root, 'live', d))] or [Chunks(root, dev)]
    src = parts[0] if len(parts) == 1 else Person(parts)
    if not src.days:
        print('점이 없어서 가공 안 함'); return 0
    doors = []
    for d in [dev] + olds:
        try: doors += json.load(open(os.path.join(root, 'doors', d + '.json')))
        except Exception: pass
    st, n_pts = Stands(), 0
    for day in src.names:
        P = src.points(day); n_pts += len(P)
        for p in P: st.add(p)
    P = None
    with tempfile.TemporaryDirectory(prefix='rp-out-') as out:
        V, B, _ = avprep.once(visit_rows(st.done(), doors), src.bump_rows(), [])
        nraw = sum(raw_to_vib(root, d, src) for d in [dev] + olds)
        try:
            avprep.build_days(out, list(src.names), src.points, V, B, [], {}, {})
        except SystemExit as e:
            print('가공 건너뜀:', e); return 0
        ncell = vib_cells(root, [dev] + olds, os.path.join(out, 'shareable'))
        gone = [c for c in parts if not os.path.isdir(c.base)]
        if gone:                                            # 가공하는 사이 삭제 요청이 왔으면 아무것도 남기지 않는다
            for c in gone: shutil.rmtree(c.dir, ignore_errors=True); shutil.rmtree(os.path.join(root, 'processed', 'vib', os.path.basename(c.base)), ignore_errors=True)
            print('원본이 지워져서 가공본을 만들지 않음'); return 0
        run = {'vib_files_new': nraw, 'vib_cells': ncell, 'dev_points': n_pts, 'dev_bumps': len(src.bumps), 'doors_excluded_from': len(V), 'days': len(src.days), 'devices_joined': len(parts),
               'groups_reread': src.remade, 'seconds': round(time.time() - began, 1), 'peak_mb': resource.getrusage(resource.RUSAGE_SELF).ru_maxrss // 1024,
               'at': datetime.now(KST).isoformat(timespec='seconds')}
        with open(os.path.join(out, 'private', 'run.json'), 'w') as f: json.dump(run, f)
        swap(os.path.join(out, 'private'), os.path.join(root, 'processed', 'private', dev))
        swap(os.path.join(out, 'shareable'), os.path.join(root, 'processed', 'shareable', anon_id(root, dev)))
        for d in olds:                                      # 합쳐졌으니 옛 번호 이름으로 따로 있던 가공본은 치운다 (원본은 그대로)
            shutil.rmtree(os.path.join(root, 'processed', 'private', d), ignore_errors=True); shutil.rmtree(os.path.join(root, 'processed', 'shareable', anon_id(root, d)), ignore_errors=True)
    print('가공 끝: 점 %d, 충격 %d, 문 후보 %d, 새로 읽은 묶음 %d, %.0f초, 최대 %dMB' % (n_pts, len(src.bumps), len(V), src.remade, run['seconds'], run['peak_mb']) + (', 번호 %d개를 한 사람으로 합침' % len(parts) if len(parts) > 1 else ''))
    return 0


if __name__ == '__main__':
    if len(sys.argv) != 3 or not (len(sys.argv[2]) == 16 and all(c in '0123456789abcdef' for c in sys.argv[2])):
        sys.exit(__doc__)
    sys.exit(main(os.path.abspath(sys.argv[1]), sys.argv[2]))
