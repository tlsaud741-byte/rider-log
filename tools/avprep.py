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
import bisect, csv, glob, io, json, math, os, statistics, sys, zipfile
from datetime import datetime, timedelta, timezone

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
    try:
        raw = zf(name)
    except KeyError:
        return []
    return list(csv.DictReader(io.StringIO(raw.decode('utf-8-sig'))))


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
    return 12742000 * math.asin(math.sqrt(min(1.0, max(0.0, x))))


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


def _load_live_dir(root, pts, bumps, halts):
    """ride-live 1분 전송 JSON 폴더(세션별 하위 폴더 포함)를 직접 읽는다."""
    kst = timezone(timedelta(hours=9))
    iso = lambda ms_v: datetime.fromtimestamp(ms_v / 1000.0, kst).isoformat(timespec='milliseconds')
    for f in sorted(glob.glob(os.path.join(root, '**', '*.json'), recursive=True)):
        try:
            d = json.load(open(f, encoding='utf-8'))
        except (OSError, ValueError):
            continue
        if not isinstance(d, dict) or not isinstance(d.get('lines'), list):
            continue
        sess = os.path.dirname(os.path.relpath(f, root))
        dev = sess.split(os.sep)[0] if os.sep in sess else 'live'
        for ln in d['lines']:
            k = ln.get('k')
            t = ln.get('t')
            if t is None or ln.get('lat') is None or ln.get('lon') is None:
                continue
            tid = str(ln.get('trip', ''))
            tkey = ('live', sess, tid)
            ts = iso(t)
            if k == 'p':
                if t in pts:
                    continue
                pts[t] = dict(t=int(t), day=ts[:10], trip=tid, tkey=tkey, src=dev, lat=float(ln['lat']), lon=float(ln['lon']),
                              acc=num(ln.get('acc')), spd=num(ln.get('spd')), vib=num(ln.get('vib')), hdg=num(ln.get('hdg')))
            elif k == 'b':
                bumps.append(dict(time=ts, trip=tid, kind=ln.get('kind') or 'bump', lat=str(ln['lat']), lon=str(ln['lon']),
                                  acc=str(ln.get('acc', '')), spd=str(ln.get('spd', '')), g=str(ln.get('g', '')), ms2=str(ln.get('ms2', '')), _tkey=tkey))
            elif k == 'h' and not (ln.get('kind') or ln.get('dps') is not None):
                halts.append({'from': ts, 'to': iso(ln.get('end', t)), 'trip': tid, 'sec': str(ln.get('sec', '')), 'lat': str(ln['lat']), 'lon': str(ln['lon'])})


def load(sources):
    pts, visits, doors, bumps, halts = {}, [], [], [], []
    labels, gaps, weather, weather_daily = [], [], [], {}
    tags, counts = {}, {}
    for src_i, s in enumerate(sources):
        if os.path.isdir(s) and not os.path.exists(os.path.join(s, 'points.csv')) and glob.glob(os.path.join(s, '**', '*.json'), recursive=True):
            _load_live_dir(s, pts, bumps, halts)
            continue
        g = open_source(s)
        trip_starts = {}
        for r in read_csv(g, 'trips.csv'):
            tid, st = r.get('id', ''), r.get('start', '')
            trip_starts[tid] = st
            tags[(src_i, tid, st)] = {k: r.get(k, '') for k in ('appVer', 'sens', 'rawOn', 'bumpKmh', 'passKmh', 'accMax', 'model', 'mount', 'bike')}
        for r in read_csv(g, 'points.csv'):
            t = ms(r['time'])
            if t in pts:
                continue
            tid = r['trip']
            # trips.csv 시작 시각이 있으면 같은 라이더의 여러 내보내기는 이어지고, 다른 라이더의 같은 trip 번호는 갈린다. 없으면 입력 묶음(src_i)별로 가른다
            tkey = ('s', tid, trip_starts[tid]) if tid in trip_starts and trip_starts[tid] else ('i', src_i, tid)
            pts[t] = dict(t=t, day=r['time'][:10], trip=tid, tkey=tkey, src=src_i, lat=float(r['lat']), lon=float(r['lon']),
                          acc=num(r['acc']), spd=num(r['spd']), vib=num(r['vib']), hdg=num(r['hdg']))
        for r in read_csv(g, 'visits.csv'):
            visits.append(r)
        for r in read_csv(g, 'doors.csv'):
            doors.append(r)
        for r in read_csv(g, 'counts.csv'):
            c = counts.setdefault(r['day'], dict(points=0, bumps=0, raw_samples=0))
            for k in c:
                c[k] = max(c[k], int(num(r.get(k)) or 0))   # 같은 날을 여러 번 내보냈으면 가장 큰 값
        for r in read_csv(g, 'bumps.csv'):
            b = dict(r)
            tid = b.get('trip', '')
            b['_tkey'] = ('s', tid, trip_starts[tid]) if tid in trip_starts and trip_starts[tid] else ('i', src_i, tid)
            bumps.append(b)
        for r in read_csv(g, 'halts.csv'):
            halts.append(r)
        for r in read_csv(g, 'labels.csv'):
            labels.append(r)
        for r in read_csv(g, 'gaps.csv'):
            gp = dict(r)
            tid = gp.get('trip', '')
            gp['_tkey'] = ('s', tid, trip_starts[tid]) if tid in trip_starts and trip_starts[tid] else ('i', src_i, tid)
            gaps.append(gp)
        for r in read_csv(g, 'weather.csv'):
            weather.append(r)
        for r in read_csv(g, 'weather_daily.csv'):
            if r.get('day'):
                weather_daily[r['day']] = r
    P = sorted(pts.values(), key=lambda p: p['t'])
    # 중복 내보내기에서 같은 방문·충격이 두 번 들어오지 않게
    seen = set(); V = []
    for v in visits:
        k = (v['from'], v['plat'])
        if k not in seen: seen.add(k); V.append(v)
    seen = set(); D = []
    for d in doors:
        k = (d.get('lat'), d.get('lon'))
        if k not in seen: seen.add(k); D.append(d)
    seen = set(); B = []
    for b in bumps:
        k = (b['time'], b.get('kind'))
        if k not in seen: seen.add(k); B.append(b)
    seen = set(); Hh = []
    for h in halts:
        k = (h['from'], h['lat'])
        if k not in seen: seen.add(k); Hh.append(h)
    seen = set(); L = []
    for lb in labels:
        k = (lb.get('time'), lb.get('lat'), lb.get('lon'))
        if k not in seen: seen.add(k); L.append(lb)
    seen = set(); Gp = []
    for gp in gaps:
        k = (gp.get('from'), gp.get('to'), gp.get('trip'))
        if k not in seen: seen.add(k); Gp.append(gp)
    return dict(P=P, V=V, D=D, B=B, Hh=Hh, L=L, Gp=Gp, W=weather, Wd=weather_daily, tags=tags, counts=counts)


def by_trip(P):
    d = {}
    for p in P:
        d.setdefault(p.get('tkey') or (p['day'], p['trip']), []).append(p)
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


def door_points(V, D=()):
    out = []
    for v in V:
        # 픽업·배달 구분이 아직 정확하지 않아서(배달을 픽업으로 볼 때가 있음) 걸어간 곳은 종류와 상관없이 모두 뺀다
        for a, b in (('elat', 'elon'), ('dlat', 'dlon')):
            la, lo = num(v.get(a)), num(v.get(b))
            if la is not None and lo is not None:
                out.append((la, lo))
    for d in D:
        la, lo = num(d.get('lat')), num(d.get('lon'))
        if la is not None and lo is not None:
            out.append((la, lo))
    return out


def dwell_doors(trips, min_ms=120000):
    """방문·문 파일이 없을 때 대체용: 1 m/s 미만으로 2분 넘게 선 자리 또는 제자리(30m 안) 2분 이상 끊긴 자리를 문 후보로 찾는다."""
    out = []
    for tr in trips.values():
        st = None; pts_d = []
        for i, p in enumerate(tr):
            if i > 0 and p['t'] - tr[i - 1]['t'] >= min_ms:
                if hav(tr[i - 1]['lat'], tr[i - 1]['lon'], p['lat'], p['lon']) <= 30:
                    out.append(((tr[i - 1]['lat'] + p['lat']) / 2, (tr[i - 1]['lon'] + p['lon']) / 2))
            slow = p['spd'] is None or p['spd'] < 1.0
            if slow:
                if st is None: st = p['t']; pts_d = [p]
                else: pts_d.append(p)
            else:
                if st is not None and pts_d[-1]['t'] - st >= min_ms:
                    out.append((statistics.median(x['lat'] for x in pts_d), statistics.median(x['lon'] for x in pts_d)))
                st = None; pts_d = []
        if st is not None and pts_d[-1]['t'] - st >= min_ms:
            out.append((statistics.median(x['lat'] for x in pts_d), statistics.median(x['lon'] for x in pts_d)))
    return out


def trip_ends(trips):
    """각 운행의 맨 처음·맨 끝 위치(집·기지 후보). GPS가 튄 점은 피해서 고른다."""
    out = []
    for tr in trips.values():
        good = [p for p in tr if p['acc'] is None or p['acc'] <= 50] or tr
        out.append((good[0]['lat'], good[0]['lon']))
        out.append((good[-1]['lat'], good[-1]['lon']))
    return out


def near_any(lat, lon, pts, m):
    return any(abs(lat - a) < m / 111000.0 * 1.2 and hav(lat, lon, a, b) <= m for a, b in pts)


def day_vib_median(P):
    """입력 출처(라이더)·날짜별로 달리는 구간 흔들림 중앙값을 따로 구한다 (다른 폰·라이더 섞임 방지)."""
    by = {}
    for p in P:
        if p['vib'] is not None and p['spd'] is not None and p['spd'] >= 3:
            by.setdefault((p.get('src', 0), p['day']), []).append(p['vib'])
    return {k: statistics.median(v) for k, v in by.items() if v}


def road_cells(P, vm):
    cells = {}
    for p in P:
        if p['acc'] is None or p['acc'] > 60 or p['spd'] is None:
            continue
        k, ctr = cell_key(p['lat'], p['lon'])
        c = cells.setdefault(k, dict(ctr=ctr, trips=set(), days=set(), n=0, spd=[], vib=[], acc=[]))
        c['acc'].append(p['acc'])
        if p['acc'] <= ACC_MAX and p['spd'] >= RIDE_MIN_MS:
            c['trips'].add(p.get('tkey') or (p['day'], p['trip'])); c['days'].add(p['day']); c['n'] += 1
            c['spd'].append(p['spd'] * 3.6)
            med = vm.get((p.get('src', 0), p['day']))
            if p['vib'] is not None and med:
                c['vib'].append(p['vib'] / med)
    return cells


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


def confirm_points(keep, B, ends, doors):
    """반환: (확정 행들, 아직 모름·약한 행들). 행 = [la, lo, passes, hits, hit_rate, days, days_hit, gmax, spd, status, h3_11, h3_12]
    통과 = 한 운행이 그 칸(반경 CELL_M)을 시속 PASS_KMH 이상, GPS 오차 ACC_PASS_MAX 이하 점으로 지나간 것. 1분 넘게 떨어지면 새 통과.
    찍힘 = 통과 시간(앞뒤 HIT_WIN_MS) 안에 같은 칸의 충격이 같은 운행에 있음.
    status: confirmed(3번 이상·절반 넘게 찍힘) / weak(3번 이상이지만 절반 이하) / unknown(2번 이하: 아직 모름)"""
    grid = {}
    for p in keep:
        if p['acc'] is None or p['acc'] > ACC_PASS_MAX or p['spd'] is None or p['spd'] * 3.6 < PASS_KMH:
            continue
        grid.setdefault(cell_key(p['lat'], p['lon'])[0], []).append(p)
    cand = {}
    for b in B:
        if b.get('kind') not in ('bump', None, ''): continue
        la, lo, sp = num(b['lat']), num(b['lon']), num(b.get('spd'))
        g = num(b.get('ms2')) or ((num(b.get('g')) or 0) * 9.81)
        if la is None or sp is None or sp * 3.6 < BUMP_KMH or (g or 0) < BUMP_MS2: continue
        if near_any(la, lo, ends, TRIM_M): continue
        k, ctr = cell_key(la, lo)
        e = cand.setdefault(k, dict(ctr=ctr, hits=[], g=0, sp=[]))
        e['hits'].append((b.get('_tkey') or (b['time'][:10], b['trip']), ms(b['time']))); e['g'] = max(e['g'], g); e['sp'].append(sp * 3.6)
    conf, unc = [], []
    for k, e in cand.items():
        la, lo = e['ctr']
        if near_any(la, lo, doors, DOOR_EXCL_M): continue
        near = []
        for di in (-1, 0, 1):
            for dj in (-1, 0, 1):
                for p in grid.get((k[0] + di, k[1] + dj), ()):
                    if hav(la, lo, p['lat'], p['lon']) <= CELL_M: near.append(p)
        trips = {}
        for p in near: trips.setdefault(p.get('tkey') or (p['day'], p['trip']), []).append((p['t'], p['day']))
        passes = []   # (tkey, day, 시작, 끝)
        for tkey, pts_td in trips.items():
            pts_td.sort(); a = prev = pts_td[0][0]; day = pts_td[0][1]
            for t, _ in pts_td[1:]:
                if t - prev > PASS_GAP_MS: passes.append((tkey, day, a, prev)); a = t
                prev = t
            passes.append((tkey, day, a, prev))
        hit = [any(h[0] == tk and a - HIT_WIN_MS <= h[1] <= b + HIT_WIN_MS for h in e['hits']) for tk, _, a, b in passes]
        n, nh = len(passes), sum(hit)
        status = 'unknown' if n < CONFIRM_MIN_PASSES else 'confirmed' if nh / n > CONFIRM_HIT_FRAC else 'weak'
        row = [round(la, 6), round(lo, 6), n, nh, round(nh / n, 2) if n else '', len({p[1] for p in passes}),
               len({p[1] for p, h in zip(passes, hit) if h}), round(e['g'], 2), round(statistics.mean(e['sp'])), status, h3c(la, lo, 11), h3c(la, lo, 12)]
        (conf if status == 'confirmed' else unc).append(row)
    return conf, unc


def coverage(keep, roads_path=None):
    """범위 숫자. 한 변 약 29m(H3 해상도 11) 칸 기준. 분모(기준 칸 전체)가 없으면 '지난 칸 중' 비율만 낸다.
    roads_path: 기준 H3 해상도 11 칸 번호 목록 csv(열 이름 h3_11, 선택 열 dong·gu).
    dong 열이 있으면 행정동 전체 면적(건물·산 포함) 칸으로 구분해 적는다."""
    if _h3 is None:
        return dict(available=False, reason='h3 라이브러리(pip install h3)가 없어 칸 번호를 못 만들었어요')
    passes = {}
    for p in keep:
        if p['acc'] is None or p['acc'] > ACC_PASS_MAX or p['spd'] is None or p['spd'] * 3.6 < PASS_KMH: continue
        c = passes.setdefault(_h3.latlng_to_cell(p['lat'], p['lon'], 11), dict(trips=set(), days=set()))
        c['trips'].add(p.get('tkey') or (p['day'], p['trip']))
        c['days'].add(p['day'])
    n = len(passes)
    ge3 = sum(1 for v in passes.values() if len(v['trips']) >= 3)
    ge2d = sum(1 for v in passes.values() if len(v['days']) >= 2)
    out = dict(available=True, h3_res=11, cells_passed=n, cells_3plus_passes=ge3, cells_3plus_share=round(ge3 / n, 3) if n else None,
               cells_2plus_days=ge2d, denominator='없음 (기준 칸 CSV를 --roads 로 주면 전체 칸 대비 비율을 계산)')
    if roads_path:
        ref_cells, dong_cells = set(), {}
        with open(roads_path, encoding='utf-8-sig') as f:
            for r in csv.DictReader(f):
                h = (r.get('h3_11') or '').strip()
                if not h: continue
                ref_cells.add(h)
                dg = (r.get('dong') or '').strip()
                if dg:
                    dong_cells.setdefault((dg, (r.get('gu') or '').strip()), set()).add(h)
        if ref_cells:
            on = [c for c in passes if c in ref_cells]
            ge3_on = sum(1 for c in on if len(passes[c]['trips']) >= 3)
            ge2d_on = sum(1 for c in on if len(passes[c]['days']) >= 2)
            if dong_cells:
                # 행정동 전체 면적(건물·산 포함): 도로 전용 비율과 혼동되지 않게 area_cells 로 구분
                out.update(denominator='행정동 전체 면적 칸 %d개 (건물·산 포함, 도로 전용 아님 · %s)' % (len(ref_cells), os.path.basename(roads_path)),
                           denominator_type='dong_area_all',
                           area_cells=len(ref_cells), area_cells_passed=len(on),
                           area_cells_passed_share=round(len(on) / len(ref_cells), 3),
                           area_cells_3plus_passes=ge3_on,
                           area_cells_3plus_share=round(ge3_on / len(ref_cells), 3),
                           area_cells_2plus_days=ge2d_on)
                by_dong = []
                for (dg, gu), cs in dong_cells.items():
                    hit = [c for c in cs if c in passes]
                    h3p = sum(1 for c in hit if len(passes[c]['trips']) >= 3)
                    h2d = sum(1 for c in hit if len(passes[c]['days']) >= 2)
                    tot = len(cs)
                    by_dong.append(dict(dong=dg, gu=gu, area_cells_total=tot, area_cells_passed=len(hit),
                                        area_passed_share=round(len(hit) / tot, 3) if tot else 0.0,
                                        area_cells_3plus_passes=h3p, area_share_3plus=round(h3p / tot, 3) if tot else 0.0,
                                        area_cells_2plus_days=h2d))
                by_dong.sort(key=lambda x: (-x['area_passed_share'], -x['area_cells_passed'], x['dong']))
                out['by_dong'] = by_dong
            else:
                out.update(denominator='도로 칸 %d개 (%s)' % (len(ref_cells), os.path.basename(roads_path)),
                           denominator_type='road_cells',
                           road_cells=len(ref_cells), road_cells_passed=len(on),
                           road_cells_passed_share=round(len(on) / len(ref_cells), 3),
                           road_cells_3plus_passes=ge3_on,
                           road_cells_3plus_share=round(ge3_on / len(ref_cells), 3),
                           road_cells_2plus_days=ge2d_on)
    return out


def missing_report(P, counts):
    """내보내기 때 앱이 적은 날짜별 점 개수(counts.csv)보다 points.csv 의 점이 적으면 그 날을 알린다."""
    have = {}
    for p in P: have[p['day']] = have.get(p['day'], 0) + 1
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


def weather_stats(keep, W, Wd):
    """keep 점들과 날씨 기록을 맞춰 맑은 날 vs 비·눈 온 날의 주행 속도를 요약한다."""
    w_by_t = []
    for r in W:
        try:
            t = ms(r['time'])
        except Exception:
            continue
        wet = (num(r.get('wet')) or 0) > 0 or (num(r.get('rain')) or 0) > 0 or (num(r.get('snow')) or 0) > 0 or (num(r.get('prec')) or 0) > 0
        w_by_t.append((t, wet))
    w_by_t.sort(key=lambda x: x[0])
    w_ts = [x[0] for x in w_by_t]
    dry_sp, wet_sp = [], []
    for p in keep:
        if p['acc'] is None or p['acc'] > ACC_MAX or p['spd'] is None or p['spd'] < RIDE_MIN_MS:
            continue
        is_wet = None
        if w_ts:
            idx = bisect.bisect_left(w_ts, p['t'])
            best_d, best_w = 1800001, None
            for j in (idx - 1, idx):
                if 0 <= j < len(w_ts):
                    d = abs(w_ts[j] - p['t'])
                    if d < best_d: best_d, best_w = d, w_by_t[j][1]
            if best_w is not None: is_wet = best_w
        if is_wet is None and p['day'] in Wd:
            wd = Wd[p['day']]
            is_wet = (num(wd.get('prec')) or 0) > 0 or (num(wd.get('snow')) or 0) > 0
        if is_wet is None: continue
        (wet_sp if is_wet else dry_sp).append(p['spd'] * 3.6)
    return dict(
        weather_records=len(w_by_t) + len(Wd),
        dry_points=len(dry_sp),
        wet_points=len(wet_sp),
        dry_median_kmh=round(statistics.median(dry_sp), 1) if dry_sp else None,
        wet_median_kmh=round(statistics.median(wet_sp), 1) if wet_sp else None,
    )


def build(out, sources, roads=None):
    data = load(sources)
    P, V, D, B, Hh = data['P'], data['V'], data['D'], data['B'], data['Hh']
    L, Gp, W, Wd = data['L'], data['Gp'], data['W'], data['Wd']
    tags, counts = data['tags'], data['counts']
    if not P:
        sys.exit('점이 없어요')
    trips = by_trip(P)
    keep, _ = trim_ends(trips)
    # 길이로 자르는 것만으론 부족하다: 출발 전 제자리에서 GPS가 흔들리면 '걸은 길'이 금세 200m가 차서 집 앞이 남는다.
    # 그래서 운행 처음·끝에서 직선으로 200m 안의 점·정차·충격은 층에 상관없이 모두 뺀다 (test/fuzz 가 찾아낸 구멍)
    ends = trip_ends(trips)
    keep = [p for p in keep if not near_any(p['lat'], p['lon'], ends, TRIM_M)]
    cut = len(P) - len(keep)
    doors = door_points(V, D)
    door_source = 'visits_and_doors'
    if not doors:
        doors = dwell_doors(trips)
        door_source = 'dwell_2min_fallback' if doors else 'none'
    vm = day_vib_median(keep)
    cells = road_cells(keep, vm)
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
        if near_any(la, lo, ends, TRIM_M): continue
        if near_any(la, lo, doors, DOOR_EXCL_M): excl += 1; continue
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
    cells_2plus_days = sum(1 for r in rows if r[3] >= 2)

    # 2) 충격 지점 (같은 칸끼리 묶음)
    bc = {}
    for b in B:
        if b.get('kind') not in ('bump', None, ''): continue
        la, lo, sp = num(b['lat']), num(b['lon']), num(b.get('spd'))
        g = num(b.get('ms2')) or ((num(b.get('g')) or 0) * 9.81)   # 옛 내보내기는 g(중력 배수)만 있다
        if la is None or sp is None or sp * 3.6 < BUMP_KMH or (g or 0) < BUMP_MS2: continue
        if near_any(la, lo, ends, TRIM_M): continue
        k, ctr = cell_key(la, lo)
        e = bc.setdefault(k, dict(ctr=ctr, n=0, g=0, sp=[], days=set()))
        e['n'] += 1; e['g'] = max(e['g'], g); e['sp'].append(sp * 3.6); e['days'].add(b['time'][:10])
    rows = [[round(e['ctr'][0], 6), round(e['ctr'][1], 6), e['n'], len(e['days']), round(e['g'], 2), round(statistics.mean(e['sp'])),
             h3c(e['ctr'][0], e['ctr'][1], 11), h3c(e['ctr'][0], e['ctr'][1], 12)]
            for e in bc.values() if not near_any(e['ctr'][0], e['ctr'][1], ends, TRIM_M) and not near_any(e['ctr'][0], e['ctr'][1], doors, DOOR_EXCL_M)]
    write(sh('bump_candidates.csv'), ['la', 'lo', 'n', 'days', 'gmax', 'spd', 'h3_11', 'h3_12'], rows)
    n_bump = len(rows)

    # 2b) 통과 횟수와 확정 지점: 충격 후보 칸마다 '몇 번 지나갔고 그중 몇 번 충격이 찍혔나'
    conf_rows, unc_rows = confirm_points(keep, B, ends, doors)
    conf_rows = [r for r in conf_rows if not near_any(r[0], r[1], ends, TRIM_M)]
    unc_rows = [r for r in unc_rows if not near_any(r[0], r[1], ends, TRIM_M)]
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
        if la is None or lo is None or near_any(la, lo, ends, TRIM_M): continue
        k, ctr = cell_key(la, lo)
        e = sc.setdefault(k, dict(ctr=ctr, secs=[], days=set()))
        e['secs'].append(sec); e['days'].add(h['from'][:10])
    rows = []
    for e in sc.values():
        la, lo = e['ctr']
        if near_any(la, lo, ends, TRIM_M) or near_any(la, lo, doors, DOOR_EXCL_M): continue
        med = statistics.median(e['secs'])
        rows.append([round(la, 6), round(lo, 6), len(e['secs']), round(med), len(e['days']),
                     '신호·교차로 대기 추정' if med >= 20 else '잠깐 멈춤(양보·보행자 추정)'])
    write(sh('stop_points.csv'), ['la', 'lo', 'n', 'med', 'days', 'kind'], rows)
    n_stop = len(rows)

    # 4) 회전 지점
    tc = {}
    for ang, d, p in turns(keep):
        k, ctr = cell_key(p['lat'], p['lon'])
        e = tc.setdefault(k, dict(ctr=ctr, l=0, r=0, ang=[], spd=[]))
        e['l' if d < 0 else 'r'] += 1; e['ang'].append(ang); e['spd'].append((p['spd'] or 0) * 3.6)
    rows = []
    for e in tc.values():
        la, lo = e['ctr']
        if near_any(la, lo, ends, TRIM_M) or near_any(la, lo, doors, DOOR_EXCL_M): continue
        rows.append([round(la, 6), round(lo, 6), e['l'] + e['r'], '좌회전' if e['l'] >= e['r'] else '우회전', round(statistics.mean(e['ang'])), round(statistics.mean(e['spd']), 1)])
    write(sh('turn_points.csv'), ['la', 'lo', 'n', 'dir', 'ang', 'spd'], rows)
    n_turn = len(rows)

    # 4b) GPS 신호 끊김(음영) 구역:
    # gaps.csv 는 웹·아이폰 전용이라 안드로이드에서는 비어 있다. 그래서 같은 운행의 점 사이가 20초~10분 빈 이동 구간도 함께 찾는다 (제자리 멈춤·일시정지는 제외).
    keep_by_trip = {}
    for p in keep:
        kt = p.get('tkey') or (p['day'], p['trip'])
        keep_by_trip.setdefault(kt, []).append(p)
    keep_ts = {kt: [p['t'] for p in arr] for kt, arr in keep_by_trip.items()}
    gc = {}
    for kt, arr in keep_by_trip.items():
        for i in range(1, len(arr)):
            dt_s = (arr[i]['t'] - arr[i - 1]['t']) / 1000.0
            if not (20 < dt_s <= 600):
                continue
            dist = hav(arr[i - 1]['lat'], arr[i - 1]['lon'], arr[i]['lat'], arr[i]['lon'])
            moving = (arr[i - 1]['spd'] or 0) >= RIDE_MIN_MS or (arr[i]['spd'] or 0) >= RIDE_MIN_MS or dist >= 30
            if not moving:
                continue
            k, ctr = cell_key(arr[i - 1]['lat'], arr[i - 1]['lon'])
            if near_any(ctr[0], ctr[1], ends, TRIM_M) or near_any(ctr[0], ctr[1], doors, DOOR_EXCL_M): continue
            e = gc.setdefault(k, dict(ctr=ctr, secs=[], days=set()))
            e['secs'].append(dt_s); e['days'].add(arr[i - 1]['day'])
    for gp in Gp:
        try:
            t0 = ms(gp['from'])
        except Exception:
            continue
        kt = gp.get('_tkey')
        arr = keep_by_trip.get(kt, [])
        if not arr:
            continue
        ts_list = keep_ts[kt]
        idx = bisect.bisect_left(ts_list, t0)
        best_p, best_dt = None, 60001
        for j in (idx - 1, idx):
            if 0 <= j < len(arr):
                dt = abs(arr[j]['t'] - t0)
                if dt < best_dt: best_dt, best_p = dt, arr[j]
        if best_p is None:
            continue
        k, ctr = cell_key(best_p['lat'], best_p['lon'])
        if near_any(ctr[0], ctr[1], ends, TRIM_M) or near_any(ctr[0], ctr[1], doors, DOOR_EXCL_M): continue
        e = gc.setdefault(k, dict(ctr=ctr, secs=[], days=set()))
        e['secs'].append((num(gp.get('min')) or 0) * 60.0); e['days'].add(gp['from'][:10])
    rows = [[round(e['ctr'][0], 6), round(e['ctr'][1], 6), len(e['secs']), round(statistics.median(e['secs'])),
             round(max(e['secs'])), len(e['days']), h3c(e['ctr'][0], e['ctr'][1], 11)] for e in gc.values()]
    write(sh('gps_gaps.csv'), ['la', 'lo', 'n', 'med_sec', 'max_sec', 'days', 'h3_11'], rows)
    n_gaps = len(rows)

    # 5) private: 방문 목록(손님 집 포함) 및 정확한 시각이 든 라이더 정답 확인
    vkeys = ['from', 'to', 'sec', 'plat', 'plon', 'elat', 'elon', 'walk', 'dlat', 'dlon', 'kind', 'conf', 'pscore', 'src', 'kwhy']
    write(pv('visits_all.csv'), vkeys, [[v.get(k, '') for k in vkeys] for v in V])
    rest = [[v['plat'], v['plon'], v['sec'], v.get('kind', ''), v.get('conf', '')] for v in V if (v.get('kind') or '') == 'pickup']
    write(pv('restaurant_candidates.csv'), ['la', 'lo', 'sec', 'kind', 'conf'], rest)
    rl_rows = []; rl_cnt = dict(total=0, yes=0, no=0, unsure=0)
    for lb in L:
        la, lo = num(lb.get('lat')), num(lb.get('lon'))
        if la is None or lo is None: continue
        ans = lb.get('answer', 'unsure')
        rl_cnt['total'] += 1
        if ans in rl_cnt: rl_cnt[ans] += 1
        rl_rows.append([lb.get('time', ''), round(la, 6), round(lo, 6), ans, lb.get('passes', ''), lb.get('hits', ''), h3c(la, lo, 11)])
    write(pv('rider_labels.csv'), ['time', 'la', 'lo', 'answer', 'passes', 'hits', 'h3_11'], rl_rows)

    cov = coverage(keep, roads)
    if cov.get('by_dong'):
        write(sh('coverage_by_dong.csv'),
              ['gu', 'dong', 'area_cells_total', 'area_cells_passed', 'area_passed_share', 'area_cells_3plus_passes', 'area_share_3plus', 'area_cells_2plus_days'],
              [[r['gu'], r['dong'], r['area_cells_total'], r['area_cells_passed'], r['area_passed_share'], r['area_cells_3plus_passes'], r['area_share_3plus'], r['area_cells_2plus_days']] for r in cov['by_dong']])

    # 6) 출력 파일 다시 읽어 개인정보 검사: 수입 열 없음, shareable 에 정확한 시각+위치 없음, 모든 좌표가 끝 200m·문 30m 밖
    for root, _, fs in os.walk(out):
        is_sh = os.path.basename(root) == 'shareable'
        for fn in fs:
            if not fn.endswith('.csv'): continue
            fp = os.path.join(root, fn)
            with open(fp, encoding='utf-8-sig') as f:
                rd = csv.DictReader(f)
                cols = [c.lower() for c in (rd.fieldnames or [])]
                assert not any(w in c for c in cols for w in ('amt', 'promo', 'income', '수입')), fn + ' 에 수입 열이 있어요'
                if is_sh and 'la' in cols and 'lo' in cols:
                    assert not any(c in ('time', 'from', 'to') for c in cols), fn + ' 에 정확한 시각과 위치가 함께 있어요'
                    for r in rd:
                        la, lo = num(r.get('la')), num(r.get('lo'))
                        if la is None or lo is None: continue
                        assert not near_any(la, lo, ends, TRIM_M - 0.5), fn + ' 에 운행 끝 200m 안 좌표가 남았어요'
                        assert not near_any(la, lo, doors, DOOR_EXCL_M - 0.5), fn + ' 에 문 앞 30m 안 좌표가 남았어요'

    km = 0.0
    for tr in trips.values():
        for i in range(1, len(tr)):
            if tr[i]['t'] - tr[i - 1]['t'] < 60000 and (tr[i]['acc'] or 0) <= 35:
                d = hav(tr[i - 1]['lat'], tr[i - 1]['lon'], tr[i]['lat'], tr[i]['lon'])
                if d < 500: km += d / 1000
    card = dict(
        version=3, built=datetime.now().isoformat(timespec='seconds'),
        days=sorted({p['day'] for p in P}), trips=len(trips), points=len(P), km=round(km, 1),
        points_after_privacy_trim=len(keep), points_trimmed=cut,
        layers=dict(road_cells_15m=n_cells, bump_candidates=n_bump, confirmed_points=n_conf, unconfirmed_points=n_unc,
                    stop_points=n_stop, turn_points=n_turn, gps_gaps=n_gaps),
        thresholds=dict(bump_min_kmh=BUMP_KMH, bump_min_ms2=BUMP_MS2, pass_min_kmh=PASS_KMH, gps_acc_max_m=ACC_PASS_MAX, pass_gap_s=PASS_GAP_MS // 1000,
                        hit_window_s=HIT_WIN_MS // 1000, confirm_min_passes=CONFIRM_MIN_PASSES, confirm_hit_fraction_over=CONFIRM_HIT_FRAC),
        spatial_index=dict(system='H3 (Uber, Apache-2.0)', available=_h3 is not None, resolutions=list(H3_RES),
                           avg_edge_m={'11': 28.7, '12': 10.8}, columns='h3_11, h3_12 (칸 번호). 판매층에는 우리 좌표·H3 칸만 넣고 OSM 도로 번호·모양은 넣지 않는다'),
        coverage=cov,
        field_check=dict(checked=0, correct=0, note='현장 확인은 아직 안 함. 확정 지점 처음 30~50곳을 가서 보고 맞은 비율을 적을 자리'),
        rider_labels=rl_cnt,
        weather_summary=weather_stats(keep, W, Wd),
        baseline='기록 꼬리표(앱 v12 이후)가 있는 운행부터 새 기준. 그 전 기록과 섞이면 record_tags 로 알 수 있다',
        record_tags=tag_summary(tags), missing_records=missing_report(P, counts),
        cells_seen_on_2plus_days=cells_2plus_days,
        privacy=dict(trim_trip_ends_m=TRIM_M, door_exclusion_m=DOOR_EXCL_M, door_source=door_source,
                     door_points_used=len(doors), cells_dropped_near_doors=excl, door_warning=(len(doors) == 0),
                     income_included=False, photos_included=False, private_folder='private/ 는 공유 금지(고객 집·식당 위치·정답 시각)'),
        notes=['속도 등급: 골목<15 / 이면<25 / 큰길 km/h (p85)', 'vib는 입력·날짜별 달린 구간 흔들림 중앙값으로 나눈 상대값이라 폰 종류가 달라도 비교할 수 있다',
               'cell_trust(도로 칸의 신뢰도): 높음=5번 이상·2일 이상, 보통=2번 이상 또는 점 20개 이상, 낮음=그 밖. 노면 충격 지점이 맞는지(확정 여부)와는 별개이며, 확정 여부는 confirmed_points.csv / unconfirmed_points.csv 의 status 로만 말한다'])
    json.dump(card, open(sh('dataset_card.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    print(json.dumps(card, ensure_ascii=False, indent=1))
    if door_source == 'dwell_2min_fallback':
        print('경고: 방문·문 파일(visits.csv/doors.csv)이 없어 2분 넘게 선 자리 %d곳을 문 후보로 대신 뺐어요. 정식 내보내기 zip 으로 다시 확인하세요' % len(doors), file=sys.stderr)
    elif door_source == 'none':
        print('경고: 가린 문이 0곳이에요. 손님 집 보호가 적용되지 않았으니 이 결과는 밖에 주지 마세요', file=sys.stderr)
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
