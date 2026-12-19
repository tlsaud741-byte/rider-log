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
import csv, hashlib, io, json, math, os, shutil, sys, tempfile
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
        vis.append(['door-%d' % i, 'door-%d' % i, '', 0, dr['lat'], dr['lon'], dr['lat'], dr['lon'], '', dr['lat'], dr['lon'], '', 'false', 'door', '', '', 'note'])
    w('visits.csv', VIS_COLS, vis)
    return len(vis)


def swap(src, dst):
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    old = dst + '.old'
    shutil.rmtree(old, ignore_errors=True)
    if os.path.exists(dst): os.rename(dst, old)
    shutil.copytree(src, dst)
    shutil.rmtree(old, ignore_errors=True)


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
        try:
            avprep.build(out, [inp])
        except SystemExit as e:
            print('가공 건너뜀:', e); return 0
        run = {'dev_points': len(pts), 'dev_bumps': len(bumps), 'doors_excluded_from': nv, 'at': datetime.now(KST).isoformat(timespec='seconds')}
        with open(os.path.join(out, 'private', 'run.json'), 'w') as f: json.dump(run, f)
        swap(os.path.join(out, 'private'), os.path.join(root, 'processed', 'private', dev))
        swap(os.path.join(out, 'shareable'), os.path.join(root, 'processed', 'shareable', anon_id(root, dev)))
    print('가공 끝: 점 %d, 충격 %d, 문 후보 %d' % (len(pts), len(bumps), nv))
    return 0


if __name__ == '__main__':
    if len(sys.argv) != 3 or not (len(sys.argv[2]) == 16 and all(c in '0123456789abcdef' for c in sys.argv[2])):
        sys.exit(__doc__)
    sys.exit(main(os.path.abspath(sys.argv[1]), sys.argv[2]))
