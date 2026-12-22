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
"""
import csv, gzip, hashlib, io, json, math, os, shutil, statistics, sys, tempfile
from datetime import datetime, timedelta, timezone

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
KST = timezone(timedelta(hours=9))
STAND_SEC = 120      # 이만큼 서 있으면 문 후보
STAND_MS = 1.0       # m/s 미만이면 서 있는 것
PT_COLS = 'time,trip,lat,lon,acc,alt,spd,speed_kmh,hdg,vib,vmax,gx,gy,gz,ns'.split(',')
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


def num(v):
    return v if isinstance(v, (int, float)) and not isinstance(v, bool) else None


def read_chunks(root, dev):
    """원본 조각에서 점·충격을 모은다. 같은 시각 점은 하나만 (서버가 이미 중복을 막지만 옛 중복 파일도 안전하게)."""
    pts, bumps = {}, {}
    base = os.path.join(root, 'live', dev)
    files = []
    for d, _, fs in os.walk(base):
        for f in fs:
            if f.endswith('.json'): files.append(os.path.join(d, f))
    for fp in sorted(files):
        try: o = json.load(open(fp))
        except Exception: continue
        if not isinstance(o, dict): continue
        recs = []
        for r in o.get('pts') or []: recs.append(('p', r))
        for r in o.get('bumps') or []: recs.append(('b', r))
        for r in o.get('lines') or []:
            if isinstance(r, dict): recs.append((str(r.get('k')), r))
        for k, r in recs:
            if not isinstance(r, dict) or num(r.get('t')) is None: continue
            t = int(r['t'])
            if k == 'p':
                if num(r.get('lat')) is None or num(r.get('lon')) is None: continue
                pts.setdefault(t, r)
            elif k in ('b', 'h'):
                bumps.setdefault((t, k), r)
    return pts, bumps


def stand_doors(pts):
    """한 운행 안에서 2분 넘게 서 있던 자리 → (lat, lon, 시작 t, 끝 t)"""
    by = {}
    for t in sorted(pts):
        by.setdefault(pts[t].get('trip'), []).append(pts[t])
    out = []
    for tr in by.values():
        run = []
        def flush():
            if len(run) >= 2 and run[-1]['t'] - run[0]['t'] >= STAND_SEC * 1000:
                out.append((sum(p['lat'] for p in run) / len(run), sum(p['lon'] for p in run) / len(run), run[0]['t'], run[-1]['t'], run[0].get('trip')))
        for p in tr:
            s = num(p.get('spd'))
            if s is not None and s < STAND_MS and (num(p.get('acc')) or 0) <= 50:
                run.append(p)
            else:
                flush(); run = []
        flush()
    return out


def write_inputs(d, pts, bumps, doors):
    def w(name, cols, rows):
        with open(os.path.join(d, name), 'w', newline='', encoding='utf-8-sig') as f:
            wr = csv.writer(f); wr.writerow(cols)
            for r in rows: wr.writerow(r)
    rows = []
    for t in sorted(pts):
        p = pts[t]
        spd = num(p.get('spd'))
        rows.append([iso(t), p.get('trip', ''), p['lat'], p['lon'], p.get('acc', ''), p.get('alt', ''), '' if spd is None else spd,
                     '' if spd is None else round(spd * 3.6, 1), p.get('hdg', ''), p.get('vib', ''), p.get('vmax', ''),
                     p.get('gx', ''), p.get('gy', ''), p.get('gz', ''), p.get('ns', '')])
    w('points.csv', PT_COLS, [['' if v is None else v for v in r] for r in rows])
    rows = []
    for (t, k) in sorted(bumps):
        b = bumps[(t, k)]
        kind = b.get('kind') or ('bump' if k == 'b' else 'crash')
        rows.append([iso(t), b.get('trip', ''), kind, b.get('lat'), b.get('lon'), b.get('acc'), b.get('spd'), b.get('g'), b.get('ms2')])
    w('bumps.csv', BUMP_COLS, [['' if v is None else v for v in r] for r in rows])
    vis = []
    for la, lo, t0, t1, trip in stand_doors(pts):
        vis.append([iso(t0), iso(t1), trip, int((t1 - t0) / 1000), la, lo, la, lo, '', la, lo, '', 'false', 'stand', '', '', 'stood'])
    for i, dr in enumerate(doors):
        vis.append(['', '', '', 0, dr['lat'], dr['lon'], dr['lat'], dr['lon'], '', dr['lat'], dr['lon'], '', 'false', 'door', '', '', 'note'])
    w('visits.csv', VIS_COLS, vis)
    return len(vis)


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


def raw_to_vib(root, dev, pts):
    """새로 온 raw 파일만 1초 요약으로 바꿔 processed/vib/<기기>/ 에 둔다 (raw 는 90일 뒤 지워져도 요약은 남음). 위치는 같은 초의 점."""
    rd, vd = os.path.join(root, 'raw', dev), os.path.join(root, 'processed', 'vib', dev)
    if not os.path.isdir(rd): return 0
    bysec = {}
    for t, p in pts.items():
        bysec.setdefault(t // 1000, p)
    done = 0
    for d, _, fs in os.walk(rd):
        for f in sorted(fs):
            if not f.endswith('.csv.gz'): continue
            fp = os.path.join(d, f)
            day = os.path.basename(d)
            vp = os.path.join(vd, day + '_' + f[:-7] + '.csv')
            if os.path.exists(vp) and os.path.getmtime(vp) >= os.path.getmtime(fp): continue
            try: rows = vib_seconds(fp)
            except (OSError, EOFError, ValueError) as e:
                print('raw 건너뜀', f, e); continue
            os.makedirs(vd, exist_ok=True)
            tmp = vp + '.tmp'
            with open(tmp, 'w', newline='') as o:
                w = csv.writer(o); w.writerow(['t', 'trip', 'lat', 'lon', 'vrms', 'hrms', 'vmax', 'spd_kmh'])
                for t, trip, vr, hr, vm in rows:
                    p = bysec.get(t // 1000) or bysec.get(t // 1000 + 1) or bysec.get(t // 1000 - 1)
                    if p:
                        sp = num(p.get('spd'))
                        w.writerow([t, trip, p['lat'], p['lon'], vr, hr, vm, '' if sp is None else round(sp * 3.6, 1)])
            os.replace(tmp, vp); done += 1
    return done


VIB_BINS = [(5, 15), (15, 25), (25, 35), (35, 999)]   # 속도 구간(km/h). 같은 길도 빨리 가면 더 흔들리니 구간별로 따로 비교한다
VIB_MIN_BASE = 150                                    # 기준값을 내려면 한 구간에 최소 이만큼의 초(秒)가 있어야 한다


def vib_bin(kmh):
    for i, (a, b) in enumerate(VIB_BINS):
        if a <= kmh < b: return i
    return None


def vib_baseline(samples):
    """samples: [(vrms, km/h)] → {구간번호: 중앙값, 'all': 전체 중앙값}. 이 기기·거치에서 '평소' 흔들림. 자료가 모자라면 None."""
    by = {}
    for v, k in samples:
        b = vib_bin(k)
        if b is not None: by.setdefault(b, []).append(v)
    allv = [v for l in by.values() for v in l]
    base = {'all': statistics.median(allv) if len(allv) >= VIB_MIN_BASE else None}
    for b, l in by.items():
        base[b] = statistics.median(l) if len(l) >= VIB_MIN_BASE else None
    return base


def vib_rel(v, kmh, base):
    """흔들림을 평소 값으로 나눈 상대 점수(1.0 = 이 기기의 평소). 기준 없으면 None."""
    b = vib_bin(kmh)
    ref = base.get(b) or base.get('all')
    return None if not ref else v / ref


def vib_cells(root, dev, out_shareable):
    """1초 요약 → 15m 칸별 수직 흔들림. 원래 값(중앙값·상위 10%)에 더해, 이 기기의 평소 흔들림(속도 구간별)으로 나눈 상대 점수를 같이 낸다. 핸들 거치 폰이 많이 지난 길이 거짓으로 나쁘게 나오지 않게 하려는 것. 이번에 만든 shareable 의 도로 칸(처음·끝·문 앞은 이미 뺀 상태)에 있는 칸만 낸다."""
    import avprep
    keep = set()
    try:
        with open(os.path.join(out_shareable, 'road_cells_15m.csv'), encoding='utf-8-sig') as f:
            for r in csv.DictReader(f): keep.add((round(float(r['la']), 6), round(float(r['lo']), 6)))
    except OSError: return 0
    cells, allmov = {}, []
    vd = os.path.join(root, 'processed', 'vib', dev)
    if not os.path.isdir(vd): return 0
    for f in sorted(os.listdir(vd)):
        if not f.endswith('.csv'): continue
        with open(os.path.join(vd, f)) as fh:
            for r in csv.DictReader(fh):
                try: la, lo, v = float(r['lat']), float(r['lon']), float(r['vrms'])
                except (ValueError, KeyError): continue
                try: kmh = float(r.get('spd_kmh') or '')
                except ValueError: kmh = None
                if kmh is not None: allmov.append((v, kmh))
                k, ctr = avprep.cell_key(la, lo)
                key = (round(ctr[0], 6), round(ctr[1], 6))
                if key in keep:
                    l = cells.setdefault(key, [])
                    if len(l) < 5000: l.append((v, kmh, f))
    base = vib_baseline(allmov)
    rows = []
    for (la, lo), items in sorted(cells.items()):
        v = sorted(x[0] for x in items)
        rel = sorted(r for r in (vib_rel(x[0], x[1], base) for x in items if x[1] is not None) if r is not None)
        nf = len(set(x[2] for x in items))
        rows.append([la, lo, len(v), round(statistics.median(v), 3), round(v[min(len(v) - 1, int(len(v) * 0.9))], 3),
                     round(statistics.median(rel), 3) if rel else '', round(rel[min(len(rel) - 1, int(len(rel) * 0.9))], 3) if rel else '', nf])
    with open(os.path.join(out_shareable, 'vib_cells.csv'), 'w', newline='', encoding='utf-8') as o:
        w = csv.writer(o); w.writerow(['la', 'lo', 'n_sec', 'vert_rms_med', 'vert_rms_p90', 'rel_med', 'rel_p90', 'n_files']); w.writerows(rows)
    return len(rows)


def main(root, dev):
    import avprep
    pts, bumps = read_chunks(root, dev)
    if not pts:
        print('점이 없어서 가공 안 함'); return 0
    doors = []
    try: doors = json.load(open(os.path.join(root, 'doors', dev + '.json')))
    except Exception: pass
    with tempfile.TemporaryDirectory(prefix='rp-in-') as inp, tempfile.TemporaryDirectory(prefix='rp-out-') as out:
        nv = write_inputs(inp, pts, bumps, doors)
        nraw = raw_to_vib(root, dev, pts)
        try:
            avprep.build(out, [inp])
        except SystemExit as e:
            print('가공 건너뜀:', e); return 0
        ncell = vib_cells(root, dev, os.path.join(out, 'shareable'))
        run = {'vib_files_new': nraw, 'vib_cells': ncell, 'dev_points': len(pts), 'dev_bumps': len(bumps), 'doors_excluded_from': nv, 'at': datetime.now(KST).isoformat(timespec='seconds')}
        with open(os.path.join(out, 'private', 'run.json'), 'w') as f: json.dump(run, f)
        swap(os.path.join(out, 'private'), os.path.join(root, 'processed', 'private', dev))
        swap(os.path.join(out, 'shareable'), os.path.join(root, 'processed', 'shareable', anon_id(root, dev)))
    print('가공 끝: 점 %d, 충격 %d, 문 후보 %d' % (len(pts), len(bumps), nv))
    return 0


if __name__ == '__main__':
    if len(sys.argv) != 3 or not (len(sys.argv[2]) == 16 and all(c in '0123456789abcdef' for c in sys.argv[2])):
        sys.exit(__doc__)
    sys.exit(main(os.path.abspath(sys.argv[1]), sys.argv[2]))
