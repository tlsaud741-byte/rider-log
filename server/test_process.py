#!/usr/bin/env python3
"""가공(process.py) 시험: 하루씩 읽는 방식이 한꺼번에 읽는 방식과 같은 결과를 내고, 메모리를 적게 쓰고, 바뀐 것만 다시 읽는지. 사용: python3 server/test_process.py"""
import csv, gzip, json, math, os, random, shutil, subprocess, sys, tempfile, time, unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE); sys.path.insert(1, os.path.join(HERE, '..', 'tools'))
import avprep, process as P
DEV = '0123456789abcdef'
T0 = 1797606000000      # 2026-12-19 00:00 (한국)
LA, LO = 1 / 111320, 1 / (111320 * math.cos(math.radians(37.55)))


def ride(t, n, trip, R):
    """격자 골목을 1초마다 달리는 가짜 운행 → (점, 충격). 가끔 서고, 정해진 자리에 턱이 있다."""
    x, y, h, v, stand, pts, bumps = R.randrange(-4, 5) * 90.0, R.randrange(-4, 5) * 90.0, 0, 7.0, 0, [], []
    for i in range(n):
        if stand > 0: stand -= 1; s = .2
        else:
            if R.random() < .004: stand = R.choice([10, 40, 150, 200])
            v = min(14, max(2.5, v + R.gauss(0, .8))); s = v; x += v * (1, 0, -1, 0)[h]; y += v * (0, 1, 0, -1)[h]
            if R.random() < .07: h = (h + R.choice([1, 3])) % 4
            if abs(x) > 700: h = 2 if x > 0 else 0
            if abs(y) > 700: h = 3 if y > 0 else 1
        hole = (round(x / 45) * 7 + round(y / 45) * 13) % 37 == 0
        p = dict(t=t + i * 1000, trip=trip, lat=round(37.55 + (y + R.gauss(0, 2)) * LA, 7), lon=round(126.92 + (x + R.gauss(0, 2)) * LO, 7), acc=5.5, spd=round(s, 2), hdg=90, vib=round(4 + 4 * hole + R.random(), 2))
        if R.random() < .003: p['acc'] = None
        if R.random() < .003: p['spd'] = None
        pts.append(p)
        if s > 3 and R.random() < (.9 if hole else .004): bumps.append(dict(t=p['t'], trip=trip, lat=p['lat'], lon=p['lon'], acc=5.5, spd=p['spd'], g=2.4, ms2=25.0))
    return pts, bumps


def put(root, ses, pts, bumps, step=60):
    d = os.path.join(root, 'live', DEV, ses); os.makedirs(d, exist_ok=True)
    for k in range(0, len(pts), step):
        a, b = pts[k]['t'], pts[min(len(pts), k + step) - 1]['t']
        with open(os.path.join(d, '%04d.json' % (k // step + 1)), 'w') as f: json.dump(dict(pts=pts[k:k + step], bumps=[x for x in bumps if a <= x['t'] <= b]), f)


def run(root):
    r = subprocess.run([sys.executable, '-I', '-c', 'import sys; sys.path[:0] = sys.argv[1:3]; import process; sys.exit(process.main(sys.argv[3], sys.argv[4]))', HERE, os.path.join(HERE, '..', 'tools'), root, DEV], capture_output=True, text=True)
    assert r.returncode == 0, r.stderr
    return json.load(open(os.path.join(root, 'processed', 'private', DEV, 'run.json')))


def layers(d):
    out = {}
    for f in sorted(os.listdir(d)):
        s = open(os.path.join(d, f), encoding='utf-8-sig').read()
        out[f] = '\n'.join(l for l in s.split('\n') if '"built"' not in l)
    return out


def shareable(root):
    d = os.path.join(root, 'processed', 'shareable'); return os.path.join(d, os.listdir(d)[0])


class T(unittest.TestCase):
    def setUp(self): self.root = tempfile.mkdtemp(prefix='rp-proc-')
    def tearDown(self): shutil.rmtree(self.root, ignore_errors=True)

    def test_same_as_reading_all_at_once(self):
        R = random.Random(3); allp, allb = [], []
        for d in range(4):                                       # 둘째 날 운행은 자정을 넘긴다
            pts, bumps = ride(T0 + d * 86400000 + int((23.6 if d == 1 else 15) * 3600000), 4000, d + 1, R)
            put(self.root, 'n%d' % d, pts, bumps); allp += pts; allb += bumps
        put(self.root, 'o1', [dict(p, acc=99) for p in allp[:200]], [])          # 옛 기록을 또 올린 것: 먼저 온 것이 이긴다
        os.makedirs(os.path.join(self.root, 'doors')); door = dict(lat=37.5503, lon=126.9211)
        json.dump([door], open(os.path.join(self.root, 'doors', DEV + '.json'), 'w'))
        run(self.root); got = layers(shareable(self.root))
        with tempfile.TemporaryDirectory() as inp, tempfile.TemporaryDirectory() as out:
            def w(name, cols, rows):
                with open(os.path.join(inp, name), 'w', newline='') as f: o = csv.writer(f); o.writerow(cols); o.writerows([['' if v is None else v for v in r] for r in rows])
            cols = ['lat', 'lon', 'acc', 'spd', 'vib', 'hdg']
            w('points.csv', ['time', 'trip'] + cols, [[P.iso(p['t']), p['trip']] + [p[c] for c in cols] for p in allp])
            w('bumps.csv', P.BUMP_COLS, [[P.iso(b['t']), b['trip'], 'bump', b['lat'], b['lon'], b['acc'], b['spd'], b['g'], b['ms2']] for b in allb])
            st = P.Stands()
            for p in sorted(allp, key=lambda p: p['t']): st.add(dict(p, trip=str(p['trip'])))
            w('visits.csv', P.VIS_COLS, [list(r.values()) for r in P.visit_rows(st.done(), [door])])
            sys.stdout, keep = open(os.devnull, 'w'), sys.stdout
            try: avprep.build(out, [inp])
            finally: sys.stdout = keep
            want = layers(os.path.join(out, 'shareable'))
        self.assertEqual(json.loads(want['dataset_card.json'])['trips'], 5)     # 자정을 넘긴 운행은 두 날로 나뉜다
        self.assertGreater(len(want['road_cells_15m.csv'].split('\n')), 200); self.assertGreater(len(want['confirmed_points.csv'].split('\n')), 3)
        for f in want: self.assertEqual(want[f], got[f], f)

    def test_only_new_groups_are_read_again(self):
        R = random.Random(4); rides = [ride(T0 + d * 86400000, 1500, d + 1, R) for d in range(3)]
        for d in (0, 1): put(self.root, 'n%d' % d, *rides[d])
        self.assertEqual(run(self.root)['groups_reread'], 2)
        self.assertEqual(run(self.root)['groups_reread'], 0)
        put(self.root, 'n2', *rides[2]); r = run(self.root); a = layers(shareable(self.root))
        self.assertEqual((r['groups_reread'], r['dev_points'], r['days']), (1, 4500, 3))
        shutil.rmtree(os.path.join(self.root, 'processed', 'cache')); run(self.root)
        self.assertEqual(a, layers(shareable(self.root)))         # 작은 파일을 지우고 처음부터 해도 같다
        shutil.rmtree(os.path.join(self.root, 'live', DEV, 'n0')); r = run(self.root)
        self.assertEqual((r['dev_points'], len(os.listdir(os.path.join(self.root, 'processed', 'cache', DEV)))), (3000, 2))   # 원본이 지워지면 작은 파일도 지워진다

    def test_memory_does_not_pile_up(self):
        R = random.Random(5); peak = []
        for d in range(8):
            put(self.root, 'n%d' % d, *ride(T0 + d * 86400000, 14400, d + 1, R))
            if d in (1, 7): peak.append(run(self.root)['peak_mb'])
        self.assertLess(peak[1], 110, peak); self.assertLess(peak[1] - peak[0], 40, peak)       # 날 수가 네 배여도 조금만 는다 (예전 방식은 8일치 11만 점에 300MB 넘음)

    def test_raw_before_points_is_redone(self):
        pts, bumps = ride(T0, 1200, 1, random.Random(6)); put(self.root, 'n0', pts[:300], [])
        d = os.path.join(self.root, 'raw', DEV, '2026-12-19'); os.makedirs(d)
        with gzip.open(os.path.join(d, 'sensor_raw_1.csv.gz'), 'wt') as f:
            f.write('# raw2 trip=1 t0=%d unit=0.01 total=1\nd,x,y,z\n' % T0); f.writelines('%d,0,0,%d\n' % (20 if i else 0, 981 + (100 if i % 2 else -100)) for i in range(60000))
        n = lambda: len(open(os.path.join(self.root, 'processed', 'vib', DEV, '2026-12-19_sensor_raw_1.csv')).readlines()) - 1
        self.assertEqual(run(self.root)['vib_files_new'], 1); self.assertLess(n(), 310)
        put(self.root, 'n0', pts, bumps); self.assertEqual(run(self.root)['vib_files_new'], 1); self.assertEqual(n(), 1200)   # 위치가 늦게 와도 이어 붙는다
        self.assertEqual(run(self.root)['vib_files_new'], 0)

    def test_strange_values_do_not_stop_it(self):
        pts, bumps = ride(T0, 900, 1, random.Random(7))
        pts[5] = dict(pts[5], t=10 ** 18); pts[6] = dict(pts[6], t=-5); pts[7] = dict(pts[7], spd='빠름', vib=True); pts[8] = 'x'; pts[9] = dict(pts[9], lat=None)
        d = os.path.join(self.root, 'live', DEV, 'n0'); os.makedirs(d); json.dump(dict(pts=pts, bumps=bumps), open(os.path.join(d, '0001.json'), 'w')); open(os.path.join(d, '0002.json'), 'w').write('{잘린')
        self.assertEqual(run(self.root)['dev_points'], 896)

    def test_own_service_mode(self):
        """받는 프로그램과 따로 돌 때: --process-due 가 대기열을 비우고, 가공 중에 새 기록이 오면 대기열에 남기고 시각을 새로 센다."""
        put(self.root, 'n0', *ride(T0, 900, 1, random.Random(8))); q = os.path.join(self.root, 'processed', 'queue'); os.makedirs(q); mark = os.path.join(q, DEV)
        b = os.path.join(self.root, 'bin'); os.makedirs(b); shutil.copy(os.path.join(HERE, '..', 'tools', 'avprep.py'), b); shutil.copy(os.path.join(HERE, 'process.py'), b)
        slow = os.path.join(b, 'slow.py'); open(slow, 'w').write('import os, sys, time\ntime.sleep(1.1)\nos.utime(%r)\n' % mark)
        def due(script): return subprocess.run([sys.executable, '-I', os.path.join(HERE, 'roadpixel_server.py'), '--process-due'], env=dict(os.environ, RP_DATA=self.root, RP_PROCESS=script), capture_output=True, text=True, timeout=60)
        old = time.time() - 4000
        def queue():
            open(mark, 'w').write('%d' % old); os.utime(mark, (old, old))
        queue(); r = due(os.path.join(b, 'process.py')); self.assertEqual(r.returncode, 0, r.stderr); self.assertFalse(os.path.exists(mark)); self.assertTrue(os.path.exists(shareable(self.root)))
        queue(); due(slow); self.assertGreater(float(open(mark).read()), time.time() - 60)
        open(slow, 'w').write('raise SystemExit(3)'); queue(); self.assertEqual(due(slow).returncode, 1); self.assertGreater(float(open(mark).read()), time.time() - 60)

    def test_median_by_counting(self):
        import statistics
        from collections import Counter
        R = random.Random(9)
        for n in (1, 2, 3, 10, 151, 400):
            v = [round(R.random() * 5, 2) for _ in range(n)]; self.assertAlmostEqual(P.mid(Counter(v)), statistics.median(v), places=12)


if __name__ == '__main__':
    unittest.main()
