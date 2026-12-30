#!/usr/bin/env python3
"""골목기록 내보내기 zip(여러 날) → 자율주행 학습용 가공 자료.

사용: python3 tools/avprep.py <출력폴더> <zip 또는 폴더> [<zip 또는 폴더> ...] [--roads <도로 칸 csv(h3_11 열)>] [--dongs <동 전체 칸 csv(h3_11,dong,gu 열)>]

출력
  shareable/  남에게 줘도 되는 층 (도로 칸, 충격 지점, 정차 지점, 회전 지점, dataset_card.json)
  private/    내 것으로만 (방문 목록, 식당 후보, 위험 후보, 라이더 답, 빈 구간). 고객 집 위치나 정확한 시각이 들어 있다.

지키는 규칙
  - 수입 파일(income.csv)은 열지도 않는다. 출력에 수입 열이 없는지 끝에서 한 번 더 검사한다.
  - 각 운행의 처음·마지막 200m 는 뺀다(집·기지 보호).
  - shareable 에는 정확한 시각을 넣지 않는다(시각+위치는 그 사람의 동선이다).
  - 실시간 전송 JSON 에는 문 위치가 없어 손님 집을 다 가릴 수 없다. 이것이 하나라도 섞이면 shareable 을 만들지 않고 private/layers/ 에만 쓴다.
  - 내보내기에 가릴 문이 하나도 없으면 오래 머문 자리를 문으로 보고 빼고, 그래도 0곳이면 경고한다.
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
STAY_SEC = 60         # 문 위치가 없는 입력: 이만큼 달리지 않고 머문 자리는 문 후보로 보고 뺀다
SWERVE_KMH = 25       # 급핸들 후보: 앱 기준(시속 25km 초과). 옛 기록에는 이보다 느린 것이 섞여 있다
BUMP_NEAR_MS = 2000   # 급핸들 앞뒤 2초 안에 충격이 있으면 노면 떨림일 수 있어 후보에서 뺀다
SAME_BRAKE_MS = 5000  # 급제동과 급감속이 이 안에 같이 있으면 한 번이다
GAP_MS = 20000        # 점 사이가 이보다 비면 '기록이 빈 구간'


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


def _live_rows(root):
    """실시간 전송 JSON 폴더(세션별 하위 폴더 포함)의 줄을 (세션, 줄)로 돌려준다."""
    for f in sorted(glob.glob(os.path.join(root, '**', '*.json'), recursive=True)):
        try:
            with open(f, encoding='utf-8') as fh: d = json.load(fh)
        except (OSError, ValueError):
            continue
        if not isinstance(d, dict) or not isinstance(d.get('lines'), list):
            continue
        sess = os.path.dirname(os.path.relpath(f, root))
        for ln in d['lines']:
            if isinstance(ln, dict) and ln.get('t') is not None and ln.get('lat') is not None and ln.get('lon') is not None:
                yield sess, ln


def _is_live(s):
    return os.path.isdir(s) and not os.path.exists(os.path.join(s, 'points.csv')) and bool(glob.glob(os.path.join(s, '**', '*.json'), recursive=True))


def _read_live(root):
    """실시간 전송 폴더 → 내보내기 zip 과 같은 모양의 표. 방문·문 자료는 들어 있지 않다."""
    kst = timezone(timedelta(hours=9))
    iso = lambda v: datetime.fromtimestamp(v / 1000.0, kst).isoformat(timespec='milliseconds')
    tx = lambda v: '' if v is None else str(v)
    T = {'points.csv': [], 'bumps.csv': [], 'halts.csv': []}
    for sess, ln in _live_rows(root):
        k, tid = ln.get('k'), tx(ln.get('trip'))
        r = dict(time=iso(ln['t']), trip=tid, _sess=sess)
        r.update({c: tx(ln.get(c)) for c in ('lat', 'lon', 'acc', 'spd')})
        if k == 'p':
            r.update({c: tx(ln.get(c)) for c in ('vib', 'hdg')}); T['points.csv'].append(r)
        elif k == 'b' or (k == 'h' and (ln.get('kind') or ln.get('dps') is not None)):
            r.update({c: tx(ln.get(c)) for c in ('g', 'ms2', 'dps', 'decel')})
            r['kind'] = ln.get('kind') or ('bump' if k == 'b' else 'swerve'); T['bumps.csv'].append(r)
        elif k == 'h':
            T['halts.csv'].append({'from': r['time'], 'to': iso(ln.get('end', ln['t'])), 'trip': tid, 'sec': tx(ln.get('sec')), 'lat': r['lat'], 'lon': r['lon']})
    return T


FILES = ('trips.csv', 'points.csv', 'visits.csv', 'doors.csv', 'counts.csv', 'bumps.csv', 'halts.csv', 'labels.csv', 'decels.csv', 'weather.csv', 'weather_daily.csv')


def _riders(tables):
    """입력마다 라이더 번호. 같은 점(시각+위치)이나 같은 운행(번호+시작 시각)이 겹치는 입력은 한 사람의 여러 내보내기로 본다.
    겹치는 것이 없으면 다른 사람으로 본다(한 사람의 서로 다른 날 기록이면 나뉘어도 결과가 거의 같다)."""
    who, owner = list(range(len(tables))), {}
    def root(i):
        while who[i] != i: i = who[i]
        return i
    for i, T in enumerate(tables):
        ids = {(ms(r['time']), num(r['lat']), num(r['lon'])) for r in T['points.csv']}
        ids |= {(r.get('id'), r['start']) for r in T['trips.csv'] if r.get('start')}
        for k in ids:
            a, b = root(owner.setdefault(k, i)), root(i)
            if a != b: who[max(a, b)] = min(a, b)
    return [root(i) for i in range(len(tables))]


def stay_points(P):
    """문 자료가 없는 운행에서 STAY_SEC 넘게 달리지 않은 자리들. 걸어 들어간 길까지 가리려고 머무는 동안의 점을 칸마다 모두 문 후보로 낸다."""
    out = {}
    for tr in by_trip(P).values():
        run = []
        for p in tr + [None]:
            if p is not None and (p['spd'] is None or p['spd'] < RIDE_MIN_MS):
                run.append(p); continue
            if run and run[-1]['t'] - run[0]['t'] >= STAY_SEC * 1000:
                for q in run:
                    if (q['acc'] or 0) <= 50: k, _ = cell_key(q['lat'], q['lon']); out.setdefault(k, (q['lat'], q['lon']))
            run = []
    return list(out.values())


def load(sources):
    pts, visits, doors, bumps, halts = {}, [], [], [], []
    labels, decels, weather, weather_daily = [], [], [], {}
    tags, counts, no_doors = {}, {}, []
    tables = []
    for s in sources:
        if _is_live(s):
            T = _read_live(s)
        else:
            g = open_source(s); T = {n: read_csv(g, n) for n in FILES}
        tables.append({n: T.get(n, []) for n in FILES})
    riders = _riders(tables)
    for src_i, (T, rider) in enumerate(zip(tables, riders)):
        starts = {r.get('id', ''): r.get('start', '') for r in T['trips.csv']}
        # 시작 시각이 있으면 같은 라이더의 여러 내보내기가 한 운행으로 이어진다. 없으면 입력 묶음(과 세션)별로 가른다
        def key(r):
            tid = r.get('trip', '')
            return (rider, 's', tid, starts[tid]) if starts.get(tid) else (rider, 'i', src_i, r.get('_sess', ''), tid)
        def own(rows):
            return [dict(r, _tkey=key(r), _rider=rider) for r in rows]
        for r in T['trips.csv']:
            tags[(rider, r.get('id', ''), r.get('start', ''))] = {k: r.get(k, '') for k in ('appVer', 'sens', 'rawOn', 'bumpKmh', 'passKmh', 'accMax', 'model', 'mount', 'bike')}
        mine = []
        for r in T['points.csv']:
            t = ms(r['time'])
            p = dict(t=t, day=r['time'][:10], trip=r['trip'], tkey=key(r), rider=rider, lat=float(r['lat']), lon=float(r['lon']),
                     acc=num(r['acc']), spd=num(r['spd']), vib=num(r['vib']), hdg=num(r['hdg']))
            mine.append(p)
            pts.setdefault((rider, t), p)      # 폰 시각은 초 단위로 딱 떨어져서, 시각만 보면 같은 때 달린 다른 라이더의 점이 지워진다
        dv, dd = T['visits.csv'], T['doors.csv']
        visits += dv; doors += dd
        if not door_points(dv, dd):            # 이 입력에는 가릴 문이 없다 → 오래 머문 자리로 대신한다
            mine.sort(key=lambda p: p['t']); no_doors.append((src_i, stay_points(mine)))
        for r in T['counts.csv']:
            c = counts.setdefault((rider, r['day']), dict(points=0, bumps=0, raw_samples=0))
            for k in c:
                c[k] = max(c[k], int(num(r.get(k)) or 0))   # 같은 날을 여러 번 내보냈으면 가장 큰 값
        bumps += own(T['bumps.csv']); halts += own(T['halts.csv']); decels += own(T['decels.csv']); labels += T['labels.csv']
        weather += T['weather.csv']
        weather_daily.update({r['day']: r for r in T['weather_daily.csv'] if r.get('day')})
    def uniq(rows, *cols):                     # 중복 내보내기에서 같은 기록이 두 번 들어오지 않게
        seen, out = set(), []
        for r in rows:
            k = tuple(r.get(c) for c in cols)
            if k not in seen: seen.add(k); out.append(r)
        return out
    return dict(P=sorted(pts.values(), key=lambda p: (p['t'], p['rider'])), V=uniq(visits, 'from', 'plat'), D=uniq(doors, 'lat', 'lon'),
                B=uniq(bumps, 'time', 'kind', '_rider'), Hh=uniq(halts, 'from', 'lat'), L=uniq(labels, 'time', 'lat', 'lon'),
                Dc=uniq(decels, 'time', 'lat', 'lon'), W=uniq(weather, 'time', 'lat', 'lon'), Wd=weather_daily, tags=tags, counts=counts,
                stays=[x for _, v in no_doors for x in v], no_doors=[i for i, _ in no_doors], riders=len(set(riders)), live=sum(1 for s in sources if _is_live(s)))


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
    """그날 평소 흔들림. 폰·거치대가 사람마다 달라 라이더별로 따로 구한다."""
    by = {}
    for p in P:
        if p['vib'] is not None and p['spd'] is not None and p['spd'] >= 3:
            by.setdefault((p.get('rider'), p['day']), []).append(p['vib'])
    return {d: statistics.median(v) for d, v in by.items() if v}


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
            base = vm.get((p.get('rider'), p['day']))
            if p['vib'] is not None and base:
                c['vib'].append(p['vib'] / base)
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


def coverage(keep, roads_path=None, dongs_path=None):
    """범위 숫자. 한 변 약 29m(H3 해상도 11) 칸 기준. 분모가 무엇인지 이름에 드러낸다.
    roads_path: 도로가 지나는 칸 목록 csv(h3_11) → road_*  /  dongs_path: 동 전체 칸 목록 csv(h3_11, dong, gu. 건물·산·물 포함) → area_*, by_dong"""
    if _h3 is None:
        return dict(available=False, reason='h3 라이브러리(pip install h3)가 없어 칸 번호를 못 만들었어요')
    passes = {}
    for p in keep:
        if p['acc'] is None or p['acc'] > ACC_PASS_MAX or p['spd'] is None or p['spd'] * 3.6 < PASS_KMH: continue
        c = passes.setdefault(_h3.latlng_to_cell(p['lat'], p['lon'], 11), dict(trips=set(), days=set()))
        c['trips'].add(p.get('tkey') or (p['day'], p['trip'])); c['days'].add(p['day'])
    def tally(cells):
        on = [passes[c] for c in cells if c in passes]
        return len(on), sum(1 for v in on if len(v['trips']) >= 3), sum(1 for v in on if len(v['days']) >= 2)
    def rows_of(path):
        with open(path, encoding='utf-8-sig') as f:
            return [r for r in csv.DictReader(f) if (r.get('h3_11') or '').strip()]
    n, ge3, ge2d = tally(passes)
    out = dict(available=True, h3_res=11, cells_passed=n, cells_3plus_passes=ge3, cells_3plus_share=round(ge3 / n, 3) if n else None,
               cells_2plus_days=ge2d, denominator='없음 (도로 자료를 정하면 도로 칸 대비 비율을 계산)')
    if roads_path:
        rows = rows_of(roads_path)
        if rows and 'dong' in rows[0]:
            sys.exit('%s 는 동 전체 칸(건물·산 포함) 표라 도로 칸으로 쓸 수 없어요. --dongs 로 넣어 주세요' % os.path.basename(roads_path))
        road = {r['h3_11'].strip() for r in rows}
        if road:
            on, r3, _ = tally(road)
            out.update(denominator='도로 칸 %d개 (%s)' % (len(road), os.path.basename(roads_path)), road_cells=len(road), road_cells_passed=on,
                       road_cells_3plus_passes=r3, road_cells_3plus_share=round(r3 / len(road), 3))
    if dongs_path:
        dong = {}
        for r in rows_of(dongs_path):
            dong.setdefault(((r.get('gu') or '').strip(), (r.get('dong') or '').strip()), set()).add(r['h3_11'].strip())
        area = set().union(*dong.values()) if dong else set()
        if area:
            on, a3, a2 = tally(area)
            out.update(area_denominator='동 전체 칸 %d개 (%s). 건물·산·물까지 든 넓이라 도로를 다 달려도 100%%가 되지 않는다' % (len(area), os.path.basename(dongs_path)),
                       area_cells=len(area), area_cells_passed=on, area_cells_passed_share=round(on / len(area), 3), area_cells_3plus_passes=a3, area_cells_2plus_days=a2)
            by = []
            for (gu, dg), cs in dong.items():
                on, d3, d2 = tally(cs)
                by.append(dict(gu=gu, dong=dg, area_cells=len(cs), cells_passed=on, area_share=round(on / len(cs), 3), cells_3plus_passes=d3, cells_2plus_days=d2))
            out['by_dong'] = sorted(by, key=lambda x: (-x['area_share'], x['dong']))
    return out


def ride_gaps(trips):
    """점 사이가 GAP_MS 넘게 빈 곳. 달리다가 빈 것(GPS 먹통 후보)과 서거나 걷다가 빈 것(건물 안·일시정지)을 가른다.
    뒤쪽은 손님 건물일 때가 많아 위치를 private 에만 둔다."""
    out = []
    for tr in trips.values():
        for a, b in zip(tr, tr[1:]):
            if b['t'] - a['t'] > GAP_MS:
                m = hav(a['lat'], a['lon'], b['lat'], b['lon'])
                riding = all(q['spd'] is not None and q['spd'] >= RIDE_MIN_MS for q in (a, b)) and m >= 50
                out.append([a['day'], a['t'], round((b['t'] - a['t']) / 1000), round(m), a['lat'], a['lon'], b['lat'], b['lon'], 'riding' if riding else 'stopped'])
    return out


def hazard_candidates(B, Dc):
    """위험 '후보'. 확인된 위험이 아니다. 느릴 때의 급핸들, 충격과 겹친 급핸들, 넘어짐 의심(거치대에서 뗄 때의 오탐이 있음)은 뺀다.
    급제동과 급감속은 같은 일을 두 가지로 적은 것이라 한 번만 센다."""
    bt, brakes, out, drop = {}, {}, [], dict(slow_swerve=0, swerve_with_bump=0, crash=0, same_brake=0)
    for b in B:
        if (b.get('kind') or 'bump') == 'bump': bt.setdefault(b['_tkey'], []).append(ms(b['time']))
    for v in bt.values(): v.sort()
    def near(ts, t, w):
        i = bisect.bisect_left(ts, t - w)
        return i < len(ts) and ts[i] <= t + w
    def row(b, kind, kmh, size):
        out.append([b['time'], b['lat'], b['lon'], kind, '' if kmh is None else round(kmh, 1), '' if size is None else size])
    for b in B:
        k, t, sp = b.get('kind'), ms(b['time']), num(b.get('spd'))
        if k == 'crash': drop['crash'] += 1
        elif k == 'brake':
            brakes.setdefault(b['_tkey'], []).append(t); row(b, 'brake', None if sp is None else sp * 3.6, num(b.get('decel')))
        elif k == 'swerve':
            if sp is None or sp * 3.6 <= SWERVE_KMH: drop['slow_swerve'] += 1
            elif near(bt.get(b['_tkey'], []), t, BUMP_NEAR_MS): drop['swerve_with_bump'] += 1
            else: row(b, 'swerve', sp * 3.6, num(b.get('dps')))
    for v in brakes.values(): v.sort()
    for d in Dc:
        if near(brakes.get(d['_tkey'], []), ms(d['time']), SAME_BRAKE_MS): drop['same_brake'] += 1
        else: row(d, 'brake', num(d.get('from')), num(d.get('rate')))
    return sorted(out, key=lambda r: r[0]), drop


def missing_report(P, counts):
    """내보내기 때 앱이 적은 날짜별 점 개수(counts.csv)보다 points.csv 의 점이 적으면 그 날을 알린다."""
    have = {}
    for p in P:
        k = (p['rider'], p['day']); have[k] = have.get(k, 0) + 1
    out = []
    for k, c in sorted(counts.items()):
        if have.get(k, 0) < c['points']:
            out.append(dict(day=k[1], expected_points=c['points'], found_points=have.get(k, 0)))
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


def build(out, sources, roads=None, dongs=None):
    data = load(sources)
    P, V, D, B, Hh = data['P'], data['V'], data['D'], data['B'], data['Hh']
    L, Dc, W, Wd = data['L'], data['Dc'], data['W'], data['Wd']
    tags, counts, stays = data['tags'], data['counts'], data['stays']
    layer_dir = os.path.join('private', 'layers') if data['live'] else 'shareable'
    if data['live'] and os.path.isdir(os.path.join(out, 'shareable')) and os.listdir(os.path.join(out, 'shareable')):
        sys.exit('출력 폴더에 예전 shareable 이 남아 있어 헷갈릴 수 있어요. 새 폴더 이름으로 다시 해 주세요')
    if not P:
        sys.exit('점이 없어요')
    trips = by_trip(P)
    keep, _ = trim_ends(trips)
    # 길이로 자르는 것만으론 부족하다: 출발 전 제자리에서 GPS가 흔들리면 '걸은 길'이 금세 200m가 차서 집 앞이 남는다.
    # 그래서 운행 처음·끝에서 직선으로 200m 안의 점·정차·충격은 층에 상관없이 모두 뺀다 (test/fuzz 가 찾아낸 구멍)
    ends = trip_ends(trips)
    keep = [p for p in keep if not near_any(p['lat'], p['lon'], ends, TRIM_M)]
    cut = len(P) - len(keep)
    doors = door_points(V, D) + stays
    vm = day_vib_median(keep)
    cells = road_cells(keep, vm)
    os.makedirs(os.path.join(out, layer_dir), exist_ok=True)
    os.makedirs(os.path.join(out, 'private'), exist_ok=True)
    sh = lambda n: os.path.join(out, layer_dir, n)
    # 칸 가운데는 점에서 최대 11m 떨어질 수 있어, 내보낼 칸 자리로 한 번 더 본다 (끝 200m·문 30m)
    hidden = lambda la, lo: near_any(la, lo, ends, TRIM_M) or near_any(la, lo, doors, DOOR_EXCL_M)
    pv = lambda n: os.path.join(out, 'private', n)
    def write(path, head, rows):
        with open(path, 'w', newline='', encoding='utf-8-sig') as f:
            w = csv.writer(f); w.writerow(head); w.writerows(rows)

    # 1) 도로 칸
    rows = []; excl = 0
    for k, c in cells.items():
        la, lo = c['ctr']
        if near_any(la, lo, doors, DOOR_EXCL_M): excl += 1; continue
        if near_any(la, lo, ends, TRIM_M): continue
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
            for e in bc.values() if not hidden(*e['ctr'])]
    write(sh('bump_candidates.csv'), ['la', 'lo', 'n', 'days', 'gmax', 'spd', 'h3_11', 'h3_12'], rows)
    n_bump = len(rows)

    # 2b) 통과 횟수와 확정 지점: 충격 후보 칸마다 '몇 번 지나갔고 그중 몇 번 충격이 찍혔나'
    conf_rows, unc_rows = [[r for r in rs if not hidden(r[0], r[1])] for rs in confirm_points(keep, B, ends, doors)]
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
        if hidden(la, lo): continue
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
        if hidden(la, lo): continue
        rows.append([round(la, 6), round(lo, 6), e['l'] + e['r'], '좌회전' if e['l'] >= e['r'] else '우회전', round(statistics.mean(e['ang'])), round(statistics.mean(e['spd']), 1)])
    write(sh('turn_points.csv'), ['la', 'lo', 'n', 'dir', 'ang', 'spd'], rows)
    n_turn = len(rows)

    # 5) private: 방문 목록(손님 집 포함)
    vkeys = ['from', 'to', 'sec', 'plat', 'plon', 'elat', 'elon', 'walk', 'dlat', 'dlon', 'kind', 'conf', 'pscore', 'src', 'kwhy']
    write(pv('visits_all.csv'), vkeys, [[v.get(k, '') for k in vkeys] for v in V])
    rest = [[v['plat'], v['plon'], v['sec'], v.get('kind', ''), v.get('conf', '')] for v in V if (v.get('kind') or '') == 'pickup']
    write(pv('restaurant_candidates.csv'), ['la', 'lo', 'sec', 'kind', 'conf'], rest)

    # 5b) 시각과 위치가 함께 있거나 아직 믿을 수 없는 것은 private 에만
    hz_rows, hz_drop = hazard_candidates(B, Dc)
    write(pv('hazard_candidates.csv'), ['time', 'la', 'lo', 'kind', 'kmh', 'size'], hz_rows)
    gap_rows = ride_gaps(trips)
    write(pv('record_gaps.csv'), ['day', 't_ms', 'sec', 'moved_m', 'la0', 'lo0', 'la1', 'lo1', 'state'], gap_rows)
    write(pv('rider_labels.csv'), ['time', 'la', 'lo', 'answer', 'passes', 'hits'], [[b.get(k, '') for k in ('time', 'lat', 'lon', 'answer', 'passes', 'hits')] for b in L])
    rl_cnt = dict(total=len(L), **{a: sum(1 for b in L if b.get('answer') == a) for a in ('yes', 'no', 'unsure')})

    # 6) 검사: 출력에 수입이 섞이지 않았는지, 끝 구간이 정말 빠졌는지
    for root, _, fs in os.walk(out):
        for fn in fs:
            if fn.endswith('.csv'):
                head = open(os.path.join(root, fn), encoding='utf-8-sig').readline().lower()
                assert not any(w in head for w in ('amt', 'promo', 'income', '수입')), fn + ' 에 수입 열이 있어요'

    km = 0.0
    for tr in trips.values():
        for i in range(1, len(tr)):
            if tr[i]['t'] - tr[i - 1]['t'] < 60000 and (tr[i]['acc'] or 0) <= 35:
                d = hav(tr[i - 1]['lat'], tr[i - 1]['lon'], tr[i]['lat'], tr[i]['lon'])
                if d < 500: km += d / 1000
    cov = coverage(keep, roads, dongs)
    if cov.get('by_dong'):
        write(sh('coverage_by_dong.csv'),
              list(cov['by_dong'][0]), [list(r.values()) for r in cov['by_dong']])
    card = dict(
        version=3, built=datetime.now().isoformat(timespec='seconds'),
        days=sorted({p['day'] for p in P}), trips=len(trips), points=len(P), km=round(km, 1),
        points_after_privacy_trim=len(keep), points_trimmed=cut,
        layers=dict(road_cells_15m=n_cells, bump_candidates=n_bump, confirmed_points=n_conf, unconfirmed_points=n_unc,
                    stop_points=n_stop, turn_points=n_turn),
        riders_assumed=data['riders'],
        hazard_candidates=dict(n=len(hz_rows), left_out=hz_drop, note='확인된 위험 지점이 아니라 후보. private 에만 있다'),
        record_gaps=dict(over_s=GAP_MS // 1000, while_riding=sum(1 for r in gap_rows if r[-1] == 'riding'), while_stopped=sum(1 for r in gap_rows if r[-1] == 'stopped'), note='달리다가 빈 것만 GPS 먹통 후보. 서거나 걷다가 빈 것은 건물 안이나 일시정지일 수 있어 위치를 private 에만 둔다'),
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
        privacy=dict(layers_in=layer_dir.replace(os.sep, '/'), trim_trip_ends_m=TRIM_M, door_exclusion_m=DOOR_EXCL_M, door_points_used=len(doors), stay_points_used=len(stays), inputs_without_doors=len(data['no_doors']), cells_dropped_near_doors=excl,
                     income_included=False, photos_included=False, private_folder='private/ 는 공유 금지(고객 집·식당 위치)'),
        notes=['속도 등급: 골목<15 / 이면<25 / 큰길 km/h (p85)', 'vib는 그날 달린 구간 흔들림 중앙값으로 나눈 상대값이라 폰 종류가 달라도 비교할 수 있다',
               'cell_trust(도로 칸의 신뢰도): 높음=5번 이상·2일 이상, 보통=2번 이상 또는 점 20개 이상, 낮음=그 밖. 노면 충격 지점이 맞는지(확정 여부)와는 별개이며, 확정 여부는 confirmed_points.csv / unconfirmed_points.csv 의 status 로만 말한다'])
    json.dump(card, open(sh('dataset_card.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    print(json.dumps(card, ensure_ascii=False, indent=1))
    for m in card['missing_records']:
        print('경고: %s 점이 모자라요 (앱이 적은 %d개, 받은 %d개). 내보내기를 다시 하거나 폰에 남은 기록을 확인하세요' % (m['day'], m['expected_points'], m['found_points']), file=sys.stderr)
    if data['live']:
        print('경고: 실시간 전송 기록에는 문 위치가 없어 손님 집을 다 가릴 수 없어요. 그래서 shareable 을 만들지 않고 private/layers 에만 썼어요. 밖에 줄 후보는 앱의 전체 내보내기 zip 으로 만드세요', file=sys.stderr)
    elif data['no_doors']:
        print('경고: 입력 %d개에 가릴 문이 없어요. %d초 넘게 머문 자리 %d칸을 문으로 보고 뺐어요. 짧게 들른 집은 남을 수 있어요' % (len(data['no_doors']), STAY_SEC, len(stays)), file=sys.stderr)
    if not doors:
        print('경고: 가린 문이 0곳이에요. 손님 집이 남아 있을 수 있으니 이 shareable 은 밖에 주지 마세요', file=sys.stderr)
    if len(card['record_tags'].get('sens', {})) > 1:
        print('경고: 충격 감도가 다른 운행이 섞여 있어요: %s' % card['record_tags']['sens'], file=sys.stderr)


def rows_days(cells):
    return [len(c['days']) for c in cells.values()]


if __name__ == '__main__':
    if len(sys.argv) < 3:
        sys.exit(__doc__)
    args = sys.argv[1:]
    opt = {}
    for k in ('--roads', '--dongs'):
        if k in args:
            i = args.index(k); opt[k[2:]] = args[i + 1]; del args[i:i + 2]
    build(args[0], args[1:], **opt)
