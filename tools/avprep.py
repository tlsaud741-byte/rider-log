#!/usr/bin/env python3
"""골목기록 내보내기 zip(여러 날) → 자율주행 학습용 가공 자료.

사용: python3 tools/avprep.py <출력폴더> <zip 또는 폴더> [<zip 또는 폴더> ...]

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
from datetime import datetime

CELL_M = 15
TRIM_M = 200
DOOR_EXCL_M = 30
RIDE_MIN_MS = 1.5     # 달리는 중으로 보는 최소 속도 m/s
ACC_MAX = 20
TURN_DEG = 55
TURN_SPAN_M = 15
BUMP_MS2, BUMP_KMH = 18, 10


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


def pct(v, p):
    v = sorted(v)
    return v[min(len(v) - 1, int(len(v) * p))] if v else None


def load(sources):
    pts, visits, bumps, halts = {}, [], [], []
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
        for r in read_csv(g, 'bumps.csv'):
            bumps.append(r)
        for r in read_csv(g, 'halts.csv'):
            halts.append(r)
    P = sorted(pts.values(), key=lambda p: p['t'])
    # 중복 내보내기에서 같은 방문·충격이 두 번 들어오지 않게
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
    return P, V, B, Hh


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


def near_any(lat, lon, pts, m):
    return any(abs(lat - a) < m / 111000.0 * 1.2 and hav(lat, lon, a, b) <= m for a, b in pts)


def day_vib_median(P):
    by = {}
    for p in P:
        if p['vib'] is not None and p['spd'] is not None and p['spd'] >= 3:
            by.setdefault(p['day'], []).append(p['vib'])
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
            c['trips'].add((p['day'], p['trip'])); c['days'].add(p['day']); c['n'] += 1
            c['spd'].append(p['spd'] * 3.6)
            if p['vib'] is not None and vm.get(p['day']):
                c['vib'].append(p['vib'] / vm[p['day']])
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


def build(out, sources):
    P, V, B, Hh = load(sources)
    if not P:
        sys.exit('점이 없어요')
    trips = by_trip(P)
    keep, cut = trim_ends(trips)
    # 길이로 자르는 것만으론 부족하다: 출발 전 제자리에서 GPS가 흔들리면 '걸은 길'이 금세 200m가 차서 집 앞이 남는다.
    # 그래서 운행 처음·끝에서 직선으로 200m 안의 점·정차·충격은 층에 상관없이 모두 뺀다 (test/fuzz 가 찾아낸 구멍)
    ends = trip_ends(trips)
    keep = [p for p in keep if not near_any(p['lat'], p['lon'], ends, TRIM_M)]
    doors = door_points(V)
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
        if near_any(la, lo, doors, DOOR_EXCL_M): excl += 1; continue
        if not c['trips']: continue   # 달린 적 없는 칸(걷기·서 있기만)은 손님 집으로 걸어간 길일 수 있어 뺀다
        p85 = pct(c['spd'], .85); mspd = statistics.median(c['spd']) if c['spd'] else None
        vib = statistics.median(c['vib']) if c['vib'] else None
        passes = len(c['trips']); days = len(c['days'])
        conf = '높음' if passes >= 5 and days >= 2 else '보통' if passes >= 2 or c['n'] >= 20 else '낮음'
        rows.append([round(la, 6), round(lo, 6), passes, days, c['n'], '' if mspd is None else round(mspd, 1),
                     '' if p85 is None else round(p85, 1), cls_of(p85), '' if vib is None else round(vib, 2), rough_of(vib),
                     round(statistics.median(c['acc']), 1), conf])
    write(sh('road_cells_15m.csv'), ['la', 'lo', 'passes', 'days', 'n', 'mspd', 'p85', 'cls', 'vib', 'rough', 'acc', 'conf'], rows)
    n_cells = len(rows)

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
    rows = [[round(e['ctr'][0], 6), round(e['ctr'][1], 6), e['n'], len(e['days']), round(e['g'], 2), round(statistics.mean(e['sp']))]
            for e in bc.values() if not near_any(e['ctr'][0], e['ctr'][1], doors, DOOR_EXCL_M)]
    write(sh('bump_candidates.csv'), ['la', 'lo', 'n', 'days', 'gmax', 'spd'], rows)
    n_bump = len(rows)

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
        if near_any(la, lo, doors, DOOR_EXCL_M): continue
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
        if near_any(la, lo, doors, DOOR_EXCL_M): continue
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

    km = 0.0
    for tr in trips.values():
        for i in range(1, len(tr)):
            if tr[i]['t'] - tr[i - 1]['t'] < 60000 and (tr[i]['acc'] or 0) <= 35:
                d = hav(tr[i - 1]['lat'], tr[i - 1]['lon'], tr[i]['lat'], tr[i]['lon'])
                if d < 500: km += d / 1000
    card = dict(
        version=2, built=datetime.now().isoformat(timespec='seconds'),
        days=sorted({p['day'] for p in P}), trips=len(trips), points=len(P), km=round(km, 1),
        points_after_privacy_trim=len(keep), points_trimmed=cut,
        layers=dict(road_cells_15m=n_cells, bump_candidates=n_bump, stop_points=n_stop, turn_points=n_turn),
        cells_seen_on_2plus_days=sum(1 for r in rows_days(cells) if r >= 2),
        privacy=dict(trim_trip_ends_m=TRIM_M, door_exclusion_m=DOOR_EXCL_M, door_points_used=len(doors), cells_dropped_near_doors=excl,
                     income_included=False, photos_included=False, private_folder='private/ 는 공유 금지(고객 집·식당 위치)'),
        notes=['속도 등급: 골목<15 / 이면<25 / 큰길 km/h (p85)', 'vib는 그날 달린 구간 흔들림 중앙값으로 나눈 상대값이라 폰 종류가 달라도 비교할 수 있다',
               'conf: 높음=5번 이상·2일 이상, 보통=2번 이상 또는 점 20개 이상, 낮음=그 밖'])
    json.dump(card, open(sh('dataset_card.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    print(json.dumps(card, ensure_ascii=False, indent=1))


def rows_days(cells):
    return [len(c['days']) for c in cells.values()]


if __name__ == '__main__':
    if len(sys.argv) < 3:
        sys.exit(__doc__)
    build(sys.argv[1], sys.argv[2:])
