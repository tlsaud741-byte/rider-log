#!/usr/bin/env python3
"""골목기록 내보내기 zip(여러 날) → 자율주행 학습용 가공 자료.

사용: python3 tools/avprep.py <출력폴더> <zip 또는 폴더> [<zip 또는 폴더> ...] [--roads <도로 칸 csv(h3_11 열)>]

출력
  shareable/  남에게 줘도 되는 층 (도로 칸, 충격 지점, 정차 지점, 회전 지점, dataset_card.json)
  private/    내 것으로만 (방문 목록, 식당 후보, 마지막 구간 걸음). 고객 집 위치가 들어 있다.

지키는 규칙
  - 수입 파일(income.csv)은 열지도 않는다. 출력에 수입 열이 없는지 끝에서 한 번 더 검사한다.
  - 각 운행의 처음·마지막 200m 는 뺀다(집·기지 보호).
  - 걸어서 간 모든 방문(종류 상관없이)의 문 위치 30m 안 칸은 shareable 에서 뺀다(손님 집 보호).
  - 달린 적 없는 칸(걷기·서 있기만)은 shareable 에서 뺀다.
  - 같은 날 내보내기를 여러 번 넣어도 점은 시각으로 중복을 없앤다.
  - 날이 쌓일수록 칸마다 days(지나간 날 수)가 늘어 신뢰도가 오른다.
표준 라이브러리만 쓴다.
"""
import csv, io, json, math, os, statistics, sys, zipfile
from array import array
from datetime import datetime

try:                      # H3 칸 번호(Uber H3, Apache-2.0)는 선택: pip install h3 가 있으면 칸 번호를 같이 적는다
    import h3 as _h3
except ImportError:
    _h3 = None
H3_RES = (11, 12)         # 11: 변 평균 약 29m, 12: 약 11m (h3 라이브러리의 평균 변 길이)

CELL_M = 15
TRIM_M = 200
DOOR_EXCL_M = 30
RIDE_MIN_MS = 1.5     # 달리는 중으로 보는 최소 속도 m/s
ACC_MAX = 20
TURN_DEG = 55
TURN_SPAN_M = 15
BUMP_MS2, BUMP_KMH = 18, 10
# 속도·GPS 기준은 앱(hazard.js)과 같은 값이어야 한다. test/avprep.test.js 가 hazard.js 의 BUMP_MIN_KMH·PASS_MIN_KMH·GPS_ACC_MAX 와 같은지 확인한다.
PASS_KMH = 5          # 이 속도(km/h) 이상으로 지나간 점만 '통과'로 센다
ACC_PASS_MAX = 35     # GPS 오차가 이보다 큰 점은 통과에서 뺀다 (정차 중 GPS 흔들림으로 통과가 부풀던 문제)
PASS_GAP_MS = 60000   # 같은 곳에서 1분 넘게 떨어지면 새 통과
HIT_WIN_MS = 3000     # 통과 앞뒤 3초 안에 충격이 있으면 그 통과는 '찍힘'
CONFIRM_MIN_PASSES = 3   # 확정 지점: 3번 이상 지나가고
CONFIRM_HIT_FRAC = 0.5   # 그중 절반 넘게 찍힌 곳


def read_csv(zf, name):
    """한 줄씩 준다 (여러 날 치를 한꺼번에 메모리에 올리지 않게)"""
    try:
        raw = zf(name)
    except KeyError:
        return
    yield from csv.DictReader(io.TextIOWrapper(io.BytesIO(raw), encoding='utf-8-sig', newline=''))


def open_source(p):
    if os.path.isdir(p):
        def get(n):
            fp = os.path.join(p, n)
            if not os.path.exists(fp):
                raise KeyError(n)
            return open(fp, 'rb').read()
        return get
    z = zipfile.ZipFile(p)
    names = set(z.namelist())
    def get(n):
        if n not in names:
            raise KeyError(n)
        return z.read(n)
    return get


def ms(iso):
    return int(datetime.fromisoformat(iso).timestamp() * 1000)


def num(v):
    try:
        return float(v) if v not in ('', None) else None
    except ValueError:
        return None


def hav(a, b, c, d):
    r = math.pi / 180
    dl, dn = (c - a) * r, (d - b) * r
    x = math.sin(dl / 2) ** 2 + math.cos(a * r) * math.cos(c * r) * math.sin(dn / 2) ** 2
    return 12742000 * math.asin(math.sqrt(x))


def bearing(a, b, c, d):
    r = math.pi / 180
    y = math.sin((d - b) * r) * math.cos(c * r)
    x = math.cos(a * r) * math.sin(c * r) - math.sin(a * r) * math.cos(c * r) * math.cos((d - b) * r)
    return (math.degrees(math.atan2(y, x)) + 360) % 360


def cell_key(lat, lon):
    la = CELL_M / 111320.0
    lo = CELL_M / (111320.0 * math.cos(math.radians(37.55)))
    return (round(lat / la), round(lon / lo)), (round(lat / la) * la, round(lon / lo) * lo)


def h3c(lat, lon, res):
    if _h3 is None: return ''
    return _h3.latlng_to_cell(lat, lon, res)


def pct(v, p):
    v = sorted(v)
    return v[min(len(v) - 1, int(len(v) * p))] if v else None


def load(sources):
    pts, visits, bumps, halts = {}, [], [], []
    tags, counts = {}, {}
    for s in sources:
        g = open_source(s)
        for r in read_csv(g, 'points.csv'):
            t = ms(r['time'])
            if t in pts:
                continue
            pts[t] = dict(t=t, day=r['time'][:10], trip=r['trip'], lat=float(r['lat']), lon=float(r['lon']),
                          acc=num(r['acc']), spd=num(r['spd']), vib=num(r['vib']), hdg=num(r['hdg']))
        for r in read_csv(g, 'visits.csv'):
            visits.append(r)
        for r in read_csv(g, 'trips.csv'):
            tags[(r.get('start', '')[:10], r.get('id', ''))] = {k: r.get(k, '') for k in ('appVer', 'sens', 'rawOn', 'bumpKmh', 'passKmh', 'accMax', 'model', 'mount', 'bike')}
        for r in read_csv(g, 'counts.csv'):
            c = counts.setdefault(r['day'], dict(points=0, bumps=0, raw_samples=0))
            for k in c:
                c[k] = max(c[k], int(num(r.get(k)) or 0))   # 같은 날을 여러 번 내보냈으면 가장 큰 값
        for r in read_csv(g, 'bumps.csv'):
            bumps.append(r)
        for r in read_csv(g, 'halts.csv'):
            halts.append(r)
    P = sorted(pts.values(), key=lambda p: p['t'])
    return (P,) + once(visits, bumps, halts) + (tags, counts)


def once(visits, bumps, halts):
    """중복 내보내기에서 같은 방문·충격·정차가 두 번 들어오지 않게"""
    seen = set(); V = []
    for v in visits:
        k = (v['from'], v['plat'])
        if k not in seen: seen.add(k); V.append(v)
    seen = set(); B = []
    for b in bumps:
        k = (b['time'], b.get('kind'))
        if k not in seen: seen.add(k); B.append(b)
    seen = set(); Hh = []
    for h in halts:
        k = (h['from'], h['lat'])
        if k not in seen: seen.add(k); Hh.append(h)
    return V, B, Hh


def by_trip(P):
    d = {}
    for p in P:
        d.setdefault((p['day'], p['trip']), []).append(p)
    return d


def trim_ends(trips):
    """각 운행의 처음·마지막 TRIM_M(m) 구간을 뺀다. 반환: 남은 점 목록, 뺀 점 수"""
    keep, cut = [], 0
    for tr in trips.values():
        n = len(tr)
        if n < 3:
            cut += n; continue
        cum = [0.0]
        for i in range(1, n):
            cum.append(cum[-1] + hav(tr[i - 1]['lat'], tr[i - 1]['lon'], tr[i]['lat'], tr[i]['lon']) if tr[i]['t'] - tr[i - 1]['t'] < 60000 else cum[-1])
        total = cum[-1]
        for i, p in enumerate(tr):
            if cum[i] < TRIM_M or total - cum[i] < TRIM_M:
                cut += 1
            else:
                keep.append(p)
    return keep, cut


def door_points(V):
    out = []
    for v in V:
        # 픽업·배달 구분이 아직 정확하지 않아서(배달을 픽업으로 볼 때가 있음) 걸어간 곳은 종류와 상관없이 모두 뺀다
        for a, b in (('elat', 'elon'), ('dlat', 'dlon')):
            la, lo = num(v.get(a)), num(v.get(b))
            if la is not None and lo is not None:
                out.append((la, lo))
    return out


def trip_ends(trips):
    """각 운행의 맨 처음·맨 끝 위치(집·기지 후보). GPS가 튄 점은 피해서 고른다."""
    out = []
    for tr in trips.values():
        good = [p for p in tr if p['acc'] is None or p['acc'] <= 50] or tr
        out.append((good[0]['lat'], good[0]['lon']))
        out.append((good[-1]['lat'], good[-1]['lon']))
    return out


class Near:
    """'이 위치에서 m 미터 안에 목록의 점이 하나라도 있나'. 바둑판에 나눠 담아 둬서 목록이 길어져도(운행 수백 번) 느려지지 않는다."""
    def __init__(self, pts, m):
        pts = [(a, b) for a, b in pts if math.isfinite(a) and math.isfinite(b)]
        top = math.cos(math.radians(min(89.0, max((abs(a) for a, _ in pts), default=0.0) + 1)))
        self.m, self.da, self.do, self.g = m, m / 111000.0 * 1.2, m / 111000.0 * 1.2 / top, {}
        for a, b in pts:
            self.g.setdefault((math.floor(a / self.da), math.floor(b / self.do)), []).append((a, b))

    def __call__(self, lat, lon):
        if not self.g or not (math.isfinite(lat) and math.isfinite(lon)): return False
        i, j = math.floor(lat / self.da), math.floor(lon / self.do)
        return any(hav(lat, lon, a, b) <= self.m for x in (i - 1, i, i + 1) for y in (j - 1, j, j + 1) for a, b in self.g.get((x, y), ()))


def day_vib_median(P):
    by = {}
    for p in P:
        if p['vib'] is not None and p['spd'] is not None and p['spd'] >= 3:
            by.setdefault(p['day'], []).append(p['vib'])
    return {d: statistics.median(v) for d, v in by.items() if v}


def road_cells(P, vm, cells):
    """하루 치 점을 cells(칸 → 모은 값)에 보탠다"""
    for p in P:
        if p['acc'] is None or p['acc'] > 60 or p['spd'] is None:
            continue
        k, ctr = cell_key(p['lat'], p['lon'])
        c = cells.setdefault(k, dict(ctr=ctr, trips=set(), days=set(), n=0, spd=array('d'), vib=array('d'), acc=array('d')))
        c['acc'].append(p['acc'])
        if p['acc'] <= ACC_MAX and p['spd'] >= RIDE_MIN_MS:
            c['trips'].add((p['day'], p['trip'])); c['days'].add(p['day']); c['n'] += 1
            c['spd'].append(p['spd'] * 3.6)
            if p['vib'] is not None and vm.get(p['day']):
                c['vib'].append(p['vib'] / vm[p['day']])


def cls_of(p85):
    return '' if p85 is None else ('골목' if p85 < 15 else '이면' if p85 < 25 else '큰길')


def rough_of(r):
    return '' if r is None else (0 if r < 0.8 else 1 if r < 1.5 else 2 if r < 2.2 else 3)


def turns(P):
    out = []
    for tr in by_trip(P).values():
        n = len(tr)
        if n < 10: continue
        cum = [0.0]
        for i in range(1, n):
            gap = tr[i]['t'] - tr[i - 1]['t'] > 20000
            cum.append(cum[-1] + (0 if gap else hav(tr[i - 1]['lat'], tr[i - 1]['lon'], tr[i]['lat'], tr[i]['lon'])))
        last_idx = -99; best = None
        for i in range(n):
            p = tr[i]
            if p['spd'] is None or p['spd'] < 2 or (p['acc'] or 0) > ACC_MAX: continue
            b = i
            while b > 0 and cum[i] - cum[b] < TURN_SPAN_M: b -= 1
            a = i
            while a < n - 1 and cum[a] - cum[i] < TURN_SPAN_M: a += 1
            if cum[i] - cum[b] < TURN_SPAN_M * 0.8 or cum[a] - cum[i] < TURN_SPAN_M * 0.8: continue
            if tr[a]['t'] - tr[b]['t'] > 20000: continue
            b1 = bearing(tr[b]['lat'], tr[b]['lon'], p['lat'], p['lon'])
            b2 = bearing(p['lat'], p['lon'], tr[a]['lat'], tr[a]['lon'])
            d = (b2 - b1 + 540) % 360 - 180
            if abs(d) >= TURN_DEG:
                cand = (abs(d), d, p)
                if best and cum[i] - best[3] > 25:
                    out.append(best[:3]); best = None
                if not best or cand[0] > best[0]: best = cand + (cum[i],)
        if best: out.append(best[:3])
    return out


def bump_cells(B, near_end, near_door):
    """충격을 칸끼리 묶은 확정 후보. 칸 → dict(ctr, hits=[(날, 운행, 시각)], g, sp, trips)"""
    cand = {}
    for b in B:
        if b.get('kind') not in ('bump', None, ''): continue
        la, lo, sp = num(b['lat']), num(b['lon']), num(b.get('spd'))
        g = num(b.get('ms2')) or ((num(b.get('g')) or 0) * 9.81)
        if la is None or sp is None or sp * 3.6 < BUMP_KMH or (g or 0) < BUMP_MS2: continue
        if near_end(la, lo): continue
        k, ctr = cell_key(la, lo)
        e = cand.setdefault(k, dict(ctr=ctr, hits=[], g=0, sp=[], trips={}))
        e['hits'].append((b['time'][:10], b['trip'], ms(b['time']))); e['g'] = max(e['g'], g); e['sp'].append(sp * 3.6)
    return {k: e for k, e in cand.items() if not near_door(*e['ctr'])}


def add_passes(keep, cand, around):
    """하루 치 점 가운데 후보 칸(반경 CELL_M)을 지나간 시각을 후보에 보탠다. around = 칸 → 그 칸과 맞닿은 후보 칸들"""
    for p in keep:
        if p['acc'] is None or p['acc'] > ACC_PASS_MAX or p['spd'] is None or p['spd'] * 3.6 < PASS_KMH:
            continue
        for k in around.get(cell_key(p['lat'], p['lon'])[0], ()):
            e = cand[k]
            if hav(e['ctr'][0], e['ctr'][1], p['lat'], p['lon']) <= CELL_M:
                e['trips'].setdefault((p['day'], p['trip']), array('q')).append(p['t'])


def confirm_rows(cand):
    """반환: (확정 행들, 아직 모름·약한 행들). 행 = [la, lo, passes, hits, hit_rate, days, days_hit, gmax, spd, status]
    통과 = 한 운행이 그 칸(반경 CELL_M)을 시속 PASS_KMH 이상, GPS 오차 ACC_PASS_MAX 이하 점으로 지나간 것. 1분 넘게 떨어지면 새 통과.
    찍힘 = 통과 시간(앞뒤 HIT_WIN_MS) 안에 같은 칸의 충격이 같은 운행에 있음.
    status: confirmed(3번 이상·절반 넘게 찍힘) / weak(3번 이상이지만 절반 이하) / unknown(2번 이하: 아직 모름)"""
    conf, unc = [], []
    for e in cand.values():
        la, lo = e['ctr']
        passes = []   # (day, trip, 시작, 끝)
        for (day, trip), ts in e['trips'].items():
            ts = sorted(ts); a = prev = ts[0]
            for t in ts[1:]:
                if t - prev > PASS_GAP_MS: passes.append((day, trip, a, prev)); a = t
                prev = t
            passes.append((day, trip, a, prev))
        hit = [any(h[0] == d and h[1] == tr and a - HIT_WIN_MS <= h[2] <= b + HIT_WIN_MS for h in e['hits']) for d, tr, a, b in passes]
        n, nh = len(passes), sum(hit)
        status = 'unknown' if n < CONFIRM_MIN_PASSES else 'confirmed' if nh / n > CONFIRM_HIT_FRAC else 'weak'
        row = [round(la, 6), round(lo, 6), n, nh, round(nh / n, 2) if n else '', len({p[0] for p in passes}),
               len({p[0] for p, h in zip(passes, hit) if h}), round(e['g'], 2), round(statistics.mean(e['sp'])), status, h3c(la, lo, 11), h3c(la, lo, 12)]
        (conf if status == 'confirmed' else unc).append(row)
    return conf, unc


def add_coverage(keep, passes):
    """하루 치 점이 지난 H3 칸을 passes(칸 → {(날, 운행)})에 보탠다"""
    if _h3 is None: return
    for p in keep:
        if p['acc'] is None or p['acc'] > ACC_PASS_MAX or p['spd'] is None or p['spd'] * 3.6 < PASS_KMH: continue
        passes.setdefault(_h3.latlng_to_cell(p['lat'], p['lon'], 11), set()).add((p['day'], p['trip']))


def coverage(passes, roads_path=None):
    """범위 숫자. 한 변 약 29m(H3 해상도 11) 칸 기준. 분모(도로 칸 전체)가 없으면 '지난 칸 중' 비율만 낸다.
    roads_path: 도로가 지나는 H3 해상도 11 칸 번호 목록 csv(열 이름 h3_11). 도로 자료는 아직 정하지 않아 기본은 없음."""
    if _h3 is None:
        return dict(available=False, reason='h3 라이브러리(pip install h3)가 없어 칸 번호를 못 만들었어요')
    n = len(passes)
    ge3 = sum(1 for v in passes.values() if len(v) >= 3)
    ge2d = sum(1 for v in passes.values() if len({d for d, _ in v}) >= 2)
    out = dict(available=True, h3_res=11, cells_passed=n, cells_3plus_passes=ge3, cells_3plus_share=round(ge3 / n, 3) if n else None,
               cells_2plus_days=ge2d, denominator='없음 (도로 자료를 정하면 도로 칸 대비 비율을 계산)')
    if roads_path:
        with open(roads_path, encoding='utf-8-sig') as f:
            road = {r['h3_11'] for r in csv.DictReader(f) if r.get('h3_11')}
        if road:
            on = [c for c in passes if c in road]
            out.update(denominator='도로 칸 %d개 (%s)' % (len(road), os.path.basename(roads_path)), road_cells=len(road), road_cells_passed=len(on),
                       road_cells_3plus_passes=sum(1 for c in on if len(passes[c]) >= 3),
                       road_cells_3plus_share=round(sum(1 for c in on if len(passes[c]) >= 3) / len(road), 3))
    return out


def missing_report(have, counts):
    """내보내기 때 앱이 적은 날짜별 점 개수(counts.csv)보다 points.csv 의 점이 적으면 그 날을 알린다. have = 날 → 받은 점 수"""
    out = []
    for day, c in sorted(counts.items()):
        if have.get(day, 0) < c['points']:
            out.append(dict(day=day, expected_points=c['points'], found_points=have.get(day, 0)))
    return out


def tag_summary(tags):
    out = {}
    for k in ('appVer', 'sens', 'rawOn', 'model', 'mount'):
        d = {}
        for t in tags.values(): d[t.get(k) or '(없음)'] = d.get(t.get(k) or '(없음)', 0) + 1
        out[k] = d
    return out


def build(out, sources, roads=None):
    P, V, B, Hh, tags, counts = load(sources)
    days = {}
    for p in P: days.setdefault(p['day'], []).append(p)
    del P
    build_days(out, list(days), days.__getitem__, V, B, Hh, tags, counts, roads)


def build_days(out, days, points_of, V, B, Hh, tags, counts, roads=None):
    """하루씩 읽어 가공한다. days = 날짜 목록(이른 날부터), points_of(날짜) = 그날 점 목록(시각 순).
    한 번에 하루 치 점만 메모리에 있으면 되므로, 기록이 몇 달 쌓여도 메모리는 칸 수만큼만 는다."""
    if not days:
        sys.exit('점이 없어요')
    # 첫 번째 읽기: 운행 처음·끝(집·기지 후보)을 전부 모은다. 어느 날의 끝이든 모든 날의 점에서 빼야 하기 때문
    ends, have, n_trips, km = [], {}, 0, 0.0
    for day in days:
        P = points_of(day); trips = by_trip(P)
        have[day] = len(P); n_trips += len(trips); ends += trip_ends(trips)
        for tr in trips.values():
            for i in range(1, len(tr)):
                if tr[i]['t'] - tr[i - 1]['t'] < 60000 and (tr[i]['acc'] or 0) <= 35:
                    d = hav(tr[i - 1]['lat'], tr[i - 1]['lon'], tr[i]['lat'], tr[i]['lon'])
                    if d < 500: km += d / 1000
    doors = door_points(V)
    near_end, near_door = Near(ends, TRIM_M), Near(doors, DOOR_EXCL_M)
    cand = bump_cells(B, near_end, near_door); around = {}
    for k in cand:
        for di in (-1, 0, 1):
            for dj in (-1, 0, 1): around.setdefault((k[0] + di, k[1] + dj), []).append(k)
    # 두 번째 읽기: 처음·끝을 뺀 점으로 칸마다 값을 모은다
    cells, tc, h3p, cut, n_keep = {}, {}, {}, 0, 0
    for day in days:
        keep, c = trim_ends(by_trip(points_of(day))); cut += c
        # 길이로 자르는 것만으론 부족하다: 출발 전 제자리에서 GPS가 흔들리면 '걸은 길'이 금세 200m가 차서 집 앞이 남는다.
        # 그래서 운행 처음·끝에서 직선으로 200m 안의 점·정차·충격은 층에 상관없이 모두 뺀다 (test/fuzz 가 찾아낸 구멍)
        keep = [p for p in keep if not near_end(p['lat'], p['lon'])]
        n_keep += len(keep)
        road_cells(keep, day_vib_median(keep), cells)
        add_passes(keep, cand, around)
        add_coverage(keep, h3p)
        for ang, d, p in turns(keep):
            k, ctr = cell_key(p['lat'], p['lon'])
            e = tc.setdefault(k, dict(ctr=ctr, l=0, r=0, ang=[], spd=[]))
            e['l' if d < 0 else 'r'] += 1; e['ang'].append(ang); e['spd'].append((p['spd'] or 0) * 3.6)
    os.makedirs(os.path.join(out, 'shareable'), exist_ok=True)
    os.makedirs(os.path.join(out, 'private'), exist_ok=True)
    sh = lambda n: os.path.join(out, 'shareable', n)
    pv = lambda n: os.path.join(out, 'private', n)
    def write(path, head, rows):
        with open(path, 'w', newline='', encoding='utf-8-sig') as f:
            w = csv.writer(f); w.writerow(head); w.writerows(rows)

    # 1) 도로 칸
    rows = []; excl = 0
    for k, c in cells.items():
        la, lo = c['ctr']
        if near_door(la, lo): excl += 1; continue
        if not c['trips']: continue   # 달린 적 없는 칸(걷기·서 있기만)은 손님 집으로 걸어간 길일 수 있어 뺀다
        p85 = pct(c['spd'], .85); mspd = statistics.median(c['spd']) if c['spd'] else None
        vib = statistics.median(c['vib']) if c['vib'] else None
        passes = len(c['trips']); days = len(c['days'])
        trust = '높음' if passes >= 5 and days >= 2 else '보통' if passes >= 2 or c['n'] >= 20 else '낮음'
        rows.append([round(la, 6), round(lo, 6), passes, days, c['n'], '' if mspd is None else round(mspd, 1),
                     '' if p85 is None else round(p85, 1), cls_of(p85), '' if vib is None else round(vib, 2), rough_of(vib),
                     round(statistics.median(c['acc']), 1), trust, h3c(la, lo, 11)])
    write(sh('road_cells_15m.csv'), ['la', 'lo', 'passes', 'days', 'n', 'mspd', 'p85', 'cls', 'vib', 'rough', 'acc', 'cell_trust', 'h3_11'], rows)
    n_cells = len(rows)

    # 2) 충격 지점 (같은 칸끼리 묶음)
    bc = {}
    for b in B:
        if b.get('kind') not in ('bump', None, ''): continue
        la, lo, sp = num(b['lat']), num(b['lon']), num(b.get('spd'))
        g = num(b.get('ms2')) or ((num(b.get('g')) or 0) * 9.81)   # 옛 내보내기는 g(중력 배수)만 있다
        if la is None or sp is None or sp * 3.6 < BUMP_KMH or (g or 0) < BUMP_MS2: continue
        if near_end(la, lo): continue
        k, ctr = cell_key(la, lo)
        e = bc.setdefault(k, dict(ctr=ctr, n=0, g=0, sp=[], days=set()))
        e['n'] += 1; e['g'] = max(e['g'], g); e['sp'].append(sp * 3.6); e['days'].add(b['time'][:10])
    rows = [[round(e['ctr'][0], 6), round(e['ctr'][1], 6), e['n'], len(e['days']), round(e['g'], 2), round(statistics.mean(e['sp'])), h3c(e['ctr'][0], e['ctr'][1], 11), h3c(e['ctr'][0], e['ctr'][1], 12)]
            for e in bc.values() if not near_door(e['ctr'][0], e['ctr'][1])]
    write(sh('bump_candidates.csv'), ['la', 'lo', 'n', 'days', 'gmax', 'spd', 'h3_11', 'h3_12'], rows)
    n_bump = len(rows)

    # 2b) 통과 횟수와 확정 지점: 충격 후보 칸마다 '몇 번 지나갔고 그중 몇 번 충격이 찍혔나'
    conf_rows, unc_rows = confirm_rows(cand)
    head = ['la', 'lo', 'passes', 'hits', 'hit_rate', 'days', 'days_hit', 'gmax', 'spd', 'status', 'h3_11', 'h3_12']
    write(sh('confirmed_points.csv'), head, conf_rows)
    write(sh('unconfirmed_points.csv'), head, unc_rows)
    n_conf, n_unc = len(conf_rows), len(unc_rows)

    # 3) 정차 지점: 방문(식당·집 앞)과 겹치는 정차는 빼고, 길 위 정차만
    vspans = [(ms(v['from']), ms(v['to'])) for v in V if v.get('from')]
    sc = {}
    for h in Hh:
        t0, t1, sec = ms(h['from']), ms(h['to']), num(h['sec'])
        if sec is None or sec >= 110: continue   # 오래 선 곳은 방문·식당일 수 있어 shareable 에서 뺀다
        if any(a - 15000 < t1 and b + 15000 > t0 for a, b in vspans): continue
        la, lo = num(h['lat']), num(h['lon'])
        if la is None or lo is None or near_end(la, lo): continue
        k, ctr = cell_key(la, lo)
        e = sc.setdefault(k, dict(ctr=ctr, secs=[], days=set()))
        e['secs'].append(sec); e['days'].add(h['from'][:10])
    rows = []
    for e in sc.values():
        la, lo = e['ctr']
        if near_door(la, lo): continue
        med = statistics.median(e['secs'])
        rows.append([round(la, 6), round(lo, 6), len(e['secs']), round(med), len(e['days']),
                     '신호·교차로 대기 추정' if med >= 20 else '잠깐 멈춤(양보·보행자 추정)'])
    write(sh('stop_points.csv'), ['la', 'lo', 'n', 'med', 'days', 'kind'], rows)
    n_stop = len(rows)

    # 4) 회전 지점
    rows = []
    for e in tc.values():
        la, lo = e['ctr']
        if near_door(la, lo): continue
        rows.append([round(la, 6), round(lo, 6), e['l'] + e['r'], '좌회전' if e['l'] >= e['r'] else '우회전', round(statistics.mean(e['ang'])), round(statistics.mean(e['spd']), 1)])
    write(sh('turn_points.csv'), ['la', 'lo', 'n', 'dir', 'ang', 'spd'], rows)
    n_turn = len(rows)

    # 5) private: 방문 목록(손님 집 포함)
    vkeys = ['from', 'to', 'sec', 'plat', 'plon', 'elat', 'elon', 'walk', 'dlat', 'dlon', 'kind', 'conf', 'pscore', 'src', 'kwhy']
    write(pv('visits_all.csv'), vkeys, [[v.get(k, '') for k in vkeys] for v in V])
    rest = [[v['plat'], v['plon'], v['sec'], v.get('kind', ''), v.get('conf', '')] for v in V if (v.get('kind') or '') == 'pickup']
    write(pv('restaurant_candidates.csv'), ['la', 'lo', 'sec', 'kind', 'conf'], rest)

    # 6) 검사: 출력에 수입이 섞이지 않았는지, 끝 구간이 정말 빠졌는지
    for root, _, fs in os.walk(out):
        for fn in fs:
            if fn.endswith('.csv'):
                head = open(os.path.join(root, fn), encoding='utf-8-sig').readline().lower()
                assert not any(w in head for w in ('amt', 'promo', 'income', '수입')), fn + ' 에 수입 열이 있어요'

    card = dict(
        version=3, built=datetime.now().isoformat(timespec='seconds'),
        days=sorted(have), trips=n_trips, points=sum(have.values()), km=round(km, 1),
        points_after_privacy_trim=n_keep, points_trimmed=cut,
        layers=dict(road_cells_15m=n_cells, bump_candidates=n_bump, confirmed_points=n_conf, unconfirmed_points=n_unc, stop_points=n_stop, turn_points=n_turn),
        thresholds=dict(bump_min_kmh=BUMP_KMH, bump_min_ms2=BUMP_MS2, pass_min_kmh=PASS_KMH, gps_acc_max_m=ACC_PASS_MAX, pass_gap_s=PASS_GAP_MS // 1000,
                        hit_window_s=HIT_WIN_MS // 1000, confirm_min_passes=CONFIRM_MIN_PASSES, confirm_hit_fraction_over=CONFIRM_HIT_FRAC),
        spatial_index=dict(system='H3 (Uber, Apache-2.0)', available=_h3 is not None, resolutions=list(H3_RES),
                           avg_edge_m={'11': 28.7, '12': 10.8}, columns='h3_11, h3_12 (칸 번호). 판매층에는 우리 좌표·H3 칸만 넣고 OSM 도로 번호·모양은 넣지 않는다'),
        coverage=coverage(h3p, roads),
        field_check=dict(checked=0, correct=0, note='현장 확인은 아직 안 함. 확정 지점 처음 30~50곳을 가서 보고 맞은 비율을 적을 자리'),
        baseline='기록 꼬리표(앱 v12 이후)가 있는 운행부터 새 기준. 그 전 기록과 섞이면 record_tags 로 알 수 있다',
        record_tags=tag_summary(tags), missing_records=missing_report(have, counts),
        cells_seen_on_2plus_days=sum(1 for r in rows_days(cells) if r >= 2),
        privacy=dict(trim_trip_ends_m=TRIM_M, door_exclusion_m=DOOR_EXCL_M, door_points_used=len(doors), cells_dropped_near_doors=excl,
                     income_included=False, photos_included=False, private_folder='private/ 는 공유 금지(고객 집·식당 위치)'),
        notes=['속도 등급: 골목<15 / 이면<25 / 큰길 km/h (p85)', 'vib는 그날 달린 구간 흔들림 중앙값으로 나눈 상대값이라 폰 종류가 달라도 비교할 수 있다',
               'cell_trust(도로 칸의 신뢰도): 높음=5번 이상·2일 이상, 보통=2번 이상 또는 점 20개 이상, 낮음=그 밖. 노면 충격 지점이 맞는지(확정 여부)와는 별개이며, 확정 여부는 confirmed_points.csv / unconfirmed_points.csv 의 status 로만 말한다'])
    json.dump(card, open(sh('dataset_card.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    print(json.dumps(card, ensure_ascii=False, indent=1))
    for m in card['missing_records']:
        print('경고: %s 점이 모자라요 (앱이 적은 %d개, 받은 %d개). 내보내기를 다시 하거나 폰에 남은 기록을 확인하세요' % (m['day'], m['expected_points'], m['found_points']), file=sys.stderr)
    if len(card['record_tags'].get('sens', {})) > 1:
        print('경고: 충격 감도가 다른 운행이 섞여 있어요: %s' % card['record_tags']['sens'], file=sys.stderr)


def rows_days(cells):
    return [len(c['days']) for c in cells.values()]


if __name__ == '__main__':
    if len(sys.argv) < 3:
        sys.exit(__doc__)
    args = sys.argv[1:]
    roads = None
    if '--roads' in args:
        i = args.index('--roads'); roads = args[i + 1]; del args[i:i + 2]
    build(args[0], args[1:], roads)
