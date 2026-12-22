#!/usr/bin/env python3
"""서버 시험 (로컬, 임시 폴더). 사용: python3 server/test_server.py"""
import http.client, json, os, shutil, subprocess, sys, tempfile, time, unittest, random

HERE = os.path.dirname(os.path.abspath(__file__))
PORT = 18099
DEV = 'a1b2c3d4e5f60718'
DEV2 = '0123456789abcdef'
KEY = 'k' * 40
KEY2 = 'q' * 40


def req(method, path, body=None, key=KEY, raw=None):
    c = http.client.HTTPConnection('127.0.0.1', PORT, timeout=10)
    h = {'Authorization': 'Bearer ' + key}
    data = raw if raw is not None else (json.dumps(body).encode() if body is not None else None)
    if data is not None: h['Content-Length'] = str(len(data))
    c.request(method, path, body=data, headers=h)
    r = c.getresponse(); b = r.read()
    try: j = json.loads(b)
    except Exception: j = {}
    return r.status, j


def pts(t0, n, trip=1, lat0=37.55, lon0=126.92, spd=8.0):
    out = []
    for i in range(n):
        out.append({'t': t0 + i * 1000, 'trip': trip, 'lat': round(lat0, 6), 'lon': round(lon0 + ((t0 + i * 1000) // 1000 % 100000) * 8 / 88000.0 % 0.3, 6), 'acc': 5, 'spd': spd, 'hdg': 90, 'vib': 1.2})
    return out


class T(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.root = tempfile.mkdtemp(prefix='rp-test-')
        env = dict(os.environ, RP_DATA=cls.root, RP_PORT=str(PORT), RP_CLOSED=cls.root + '/closed', RP_QUEUE_QUIET='1', RP_READER=cls.root + '/reader.sha256', RP_QUEUE_MAX='1',
                   RP_PROCESS=os.path.join(HERE, 'process.py'), PYTHONPATH=HERE)
        # process.py 가 avprep 를 찾도록 tools 를 같은 폴더처럼 쓰게 복사
        cls.bin = tempfile.mkdtemp(prefix='rp-bin-')
        for f in ('roadpixel_server.py', 'process.py'): shutil.copy(os.path.join(HERE, f), cls.bin)
        shutil.copy(os.path.join(HERE, '..', 'tools', 'avprep.py'), cls.bin)
        env['RP_PROCESS'] = os.path.join(cls.bin, 'process.py')
        cls.p = subprocess.Popen([sys.executable, '-I', os.path.join(cls.bin, 'roadpixel_server.py')], env=env, stderr=subprocess.PIPE)
        for _ in range(50):
            try:
                if req('GET', '/v1/health')[0] == 200: break
            except OSError: time.sleep(0.1)

    @classmethod
    def tearDownClass(cls):
        cls.p.terminate(); cls.p.wait()
        shutil.rmtree(cls.root, ignore_errors=True); shutil.rmtree(cls.bin, ignore_errors=True)

    def live_files(self, dev=DEV):
        n = 0
        for _, _, fs in os.walk(os.path.join(self.root, 'live', dev)): n += len([f for f in fs if f.endswith('.json')])
        return n

    def test_1_dedupe_same_and_other_session(self):
        t0 = 1766000000000
        body = {'trip': t0, 'from': t0, 'to': t0 + 59000, 'pts': pts(t0, 60), 'bumps': [{'t': t0 + 5000, 'lat': 37.55, 'lon': 126.92, 'g': 3.0, 'trip': 1}]}
        s, j = req('PUT', '/v1/live/%s/n1/0001.json' % DEV, body)
        self.assertEqual((s, j.get('new'), j.get('dup')), (200, 61, 0))
        self.assertEqual(self.live_files(), 1)
        # 같은 조각을 다른 세션 이름(옛 기록 올리기 'o…')으로 또 → 새 기록 0, 파일 안 늘어남
        s, j = req('PUT', '/v1/live/%s/o1/0001.json' % DEV, dict(body, old=True))
        self.assertEqual((s, j.get('new'), j.get('dup')), (200, 0, 61))
        self.assertEqual(self.live_files(), 1)
        # 같은 경로 다시 → 역시 무시, 원본 그대로
        s, j = req('PUT', '/v1/live/%s/n1/0001.json' % DEV, body)
        self.assertEqual(j.get('new'), 0)
        # 겹치는 조각: 앞 30개는 중복, 뒤 30개는 새것
        s, j = req('PUT', '/v1/live/%s/o2/0001.json' % DEV, {'trip': t0, 'pts': pts(t0 + 30000, 60)})
        self.assertEqual((j.get('new'), j.get('dup')), (30, 30))
        # 같은 경로에 더 큰 내용 → 덮어쓰지 않고 새 파일로 (먼저 받은 기록 보존)
        before = self.live_files()
        s, j = req('PUT', '/v1/live/%s/n1/0001.json' % DEV, {'trip': t0, 'pts': pts(t0 + 200000, 5)})
        self.assertEqual(j.get('new'), 5)
        self.assertEqual(self.live_files(), before + 1)
        n1 = json.load(open(os.path.join(self.root, 'live', DEV, 'n1', '0001.json')))
        self.assertEqual(len(n1['pts']), 60)

    def test_2_other_device_same_records(self):
        t0 = 1766000000000
        s, j = req('PUT', '/v1/live/%s/n1/0001.json' % DEV2, {'pts': pts(t0, 60)}, key=KEY2)
        self.assertEqual(s, 200); self.assertEqual((j.get('new'), j.get('dup')), (0, 60))
        # 다른 위치의 기록은 새것
        s, j = req('PUT', '/v1/live/%s/n1/0002.json' % DEV2, {'pts': pts(t0, 10, lat0=37.6)}, key=KEY2)
        self.assertEqual(j.get('new'), 10)

    def test_3_native_lines_dedupe(self):
        t0 = 1766100000000
        lines = [{'k': 'p', 't': t0 + i * 1000, 'trip': 5, 'lat': 37.5, 'lon': 126.9 + i * 1e-4, 'acc': 5, 'spd': 6.0} for i in range(20)]
        s, j = req('PUT', '/v1/live/%s/n9/0001.json' % DEV, {'native': True, 'from': 1, 'to': 20, 'lines': lines})
        self.assertEqual(j.get('new'), 20)
        s, j = req('PUT', '/v1/live/%s/n9/0002.json' % DEV, {'native': True, 'from': 1, 'to': 20, 'lines': lines})
        self.assertEqual(j.get('dup'), 20)

    def test_4_banned_stripped(self):
        t0 = 1766200000000
        req('PUT', '/v1/live/%s/n8/0001.json' % DEV, {'pts': [dict(pts(t0, 1)[0], income=1234)], 'income': [{'amt': 3500}]})
        txt = open(os.path.join(self.root, 'live', DEV, 'n8', '0001.json')).read()
        self.assertNotIn('income', txt); self.assertNotIn('3500', txt)

    def test_5_processing_runs(self):
        # 운행 하나 (집 근처 출발·도착 포함). 큐 → 가공 (QUEUE_QUIET=1 이라 곧 돈다)
        t0 = 1766300000000
        M = 1 / 111320
        body = {'pts': [{'t': t0 + i * 1000, 'trip': 77, 'lat': 37.55, 'lon': round(126.92 + i * 8 / (111320 * 0.7934), 7), 'acc': 5, 'spd': 8.0, 'hdg': 90, 'vib': 1.2} for i in range(150)]}
        s, j = req('PUT', '/v1/live/%s/n7/0001.json' % DEV, body)
        self.assertEqual(j.get('new'), 150)
        out = os.path.join(self.root, 'processed', 'private', DEV, 'run.json')
        for _ in range(120):
            if os.path.exists(out): break
            time.sleep(0.5)
        self.assertTrue(os.path.exists(out), '가공이 돌지 않았어요')
        sh = os.path.join(self.root, 'processed', 'shareable')
        dirs = os.listdir(sh)
        self.assertTrue(all(DEV not in x and DEV2 not in x for x in dirs))
        dirs = [x for x in dirs if os.path.exists(os.path.join(sh, x, 'road_cells_15m.csv')) and len(open(os.path.join(sh, x, 'road_cells_15m.csv'), encoding='utf-8-sig').read().splitlines()) > 20][:1]
        self.assertTrue(os.path.exists(os.path.join(sh, dirs[0], 'road_cells_15m.csv')))
        import csv
        rows = list(csv.reader(open(os.path.join(sh, dirs[0], 'road_cells_15m.csv'), encoding='utf-8-sig')))[1:]
        self.assertGreater(len(rows), 20)
        body = open(os.path.join(sh, dirs[0], 'road_cells_15m.csv'), encoding='utf-8-sig').read()
        self.assertNotIn(DEV, body)

    def test_6_doors(self):
        d = {'v': 1, 'lat': 37.55123, 'lon': 126.92345, 'dir': '동쪽', 'walkM': 40, 'lost': 1, 'n': 3, 'lostMin': 2, 'month': '2026-12'}
        s, j = req('PUT', '/v1/doors/%s' % DEV, {'doors': [d, d, dict(d, lat=37.56)]})
        self.assertEqual((s, j.get('saved')), (200, 2))
        # 글자 칸·이상한 값은 걸러짐: 비밀번호가 들어갈 자리가 없다
        s, j = req('PUT', '/v1/doors/%s' % DEV, {'doors': [dict(d, note='공동현관 1234*'), dict(d, dir='비밀번호 9999'), dict(d, month='1234'), dict(d, lat=99), d]})
        self.assertEqual(j.get('saved'), 1)  # 이상한 3개는 버림, note 달린 것과 d 는 같은 자리라 하나로 합침
        txt = open(os.path.join(self.root, 'doors', DEV + '.json')).read()
        self.assertNotIn('1234', txt); self.assertNotIn('9999', txt); self.assertNotIn('note', txt)
        # 다른 기기가 본다
        s, j = req('PUT', '/v1/live/%s/n1/0099.json' % DEV2, {'pts': pts(1766400000000, 3, lat0=37.7)}, key=KEY2)
        s, j = req('PUT', '/v1/doors/%s' % DEV2, {'doors': [dict(d, lat=37.55124, lon=126.92346, n=2)]}, key=KEY2)
        self.assertEqual(s, 200)
        s, j = req('GET', '/v1/doors/%s?bbox=37.5,126.9,37.6,126.95' % DEV2, key=KEY2)
        self.assertEqual(s, 200); self.assertGreaterEqual(len(j['doors']), 1)
        self.assertTrue(all('riders' in x for x in j['doors']))
        s, j = req('GET', '/v1/doors/%s?bbox=37.5,126.9,37.6,126.95' % DEV2, key=KEY)  # 남의 번호에 내 키 → 거절
        self.assertEqual(s, 403)
        s, j = req('GET', '/v1/doors/%s?bbox=30,120,40,130' % DEV2, key=KEY2)
        self.assertEqual(s, 400)

    def test_7_delete(self):
        cache = os.path.join(self.root, 'processed', 'cache', DEV2); os.makedirs(cache, exist_ok=True); open(os.path.join(cache, 'x.bin'), 'w').close()
        s, j = req('DELETE', '/v1/me/%s' % DEV2, key=KEY2)
        self.assertFalse(os.path.exists(os.path.join(cache, 'x.bin')))     # 가공용 작은 파일에도 위치가 들어 있어 함께 지운다
        self.assertEqual(s, 200); self.assertGreater(j['deleted'], 0)
        self.assertFalse(os.path.exists(os.path.join(self.root, 'doors', DEV2 + '.json')))
        # 지운 기기가 같은 기록을 다시 올릴 수 있다 (지문도 지워짐)... 다른 기기(DEV)가 먼저 받은 건 여전히 중복
        t0 = 1766000000000
        s, j = req('PUT', '/v1/live/%s/n1/0001.json' % DEV2, {'pts': pts(t0, 5)}, key=KEY2)
        self.assertEqual(j.get('dup'), 5)
        s, j = req('PUT', '/v1/live/%s/n1/0002.json' % DEV2, {'pts': pts(t0, 10, lat0=37.6)}, key=KEY2)
        self.assertEqual(j.get('new'), 10)

    def test_9_same_person(self):
        """앱을 새로 깔아 번호가 바뀐 사람: 합치기 명령, 라이더 수, 옛 번호에서 지우기, 지금 번호에서 지우기, 되돌리기."""
        me, old, mate = '%016x' % 0xb7e1, 'c0de' + '0' * 12, 'aaaa' + '1' * 12; me = 'b7e1' + me[4:]; keys = {me: 'm' * 40, old: 'o' * 40, mate: 'f' * 40}
        for x in keys:                                       # 이 시험은 새 기기 등록 한도와 상관없게 등록부에 직접 적는다
            with open(os.path.join(self.root, 'devices', x + '.key'), 'w') as f: f.write(__import__('hashlib').sha256(keys[x].encode()).hexdigest())
        def go(*a): return subprocess.run([sys.executable, '-I', os.path.join(self.bin, 'roadpixel_server.py'), *a], env=dict(os.environ, RP_DATA=self.root), capture_output=True, text=True, timeout=30)
        def fill(x, i): return req('PUT', '/v1/live/%s/n1/0001.json' % x, {'pts': pts(1767000000000 + i * 1000000, 40, lat0=37.58)}, key=keys[x])[1].get('new')
        d = {'v': 1, 'lat': 37.58123, 'lon': 126.92345, 'dir': '', 'walkM': 40, 'lost': 0, 'n': 1, 'lostMin': 0, 'month': '2026-12'}
        for i, x in enumerate(keys):
            self.assertEqual(fill(x, i), 40); self.assertEqual(req('PUT', '/v1/doors/%s' % x, {'doors': [d]}, key=keys[x])[0], 200)
        riders = lambda who, extra='': [x['riders'] for x in req('GET', '/v1/doors/%s?bbox=37.58,126.92,37.59,126.93%s' % (who, extra), key=keys[who])[1]['doors']]
        self.assertEqual((riders(me), riders(me, '&me=1')), ([2], [3]))
        self.assertNotEqual(go('--same', 'c9', 'b7e1').returncode, 0); self.assertNotEqual(go('--same', 'c0de', 'ffff').returncode, 0); self.assertFalse(os.path.exists(os.path.join(self.root, 'same.json')))
        r = go('--same', 'c0de', 'b7e1'); self.assertEqual(r.returncode, 0, r.stderr)
        self.assertNotEqual(go('--same', 'b7e1', 'c0de').returncode, 0)          # 거꾸로 또 적어 돌고 도는 일은 막는다
        self.assertEqual((riders(me), riders(me, '&me=1'), riders(mate)), ([1], [2], [1]))
        self.assertEqual(go('--same-undo', 'c0de').returncode, 0); self.assertEqual(riders(me), [2]); self.assertEqual(go('--same', 'c0de', 'b7e1').returncode, 0)
        at = lambda *p: os.path.exists(os.path.join(self.root, *p))
        os.makedirs(os.path.join(self.root, 'processed', 'private', me), exist_ok=True); open(os.path.join(self.root, 'processed', 'private', me, 'visits.csv'), 'w').close()
        self.assertEqual(req('DELETE', '/v1/me/%s' % old, key=keys[old])[0], 200)      # 옛 번호에서 지우면: 옛 기록과 그게 섞인 가공본만
        self.assertEqual((at('live', old), at('live', me), at('processed', 'private', me, 'visits.csv')), (False, True, False)); self.assertEqual(json.load(open(os.path.join(self.root, 'same.json'))), {})
        with open(os.path.join(self.root, 'devices', old + '.key'), 'w') as f: f.write(__import__('hashlib').sha256(keys[old].encode()).hexdigest())
        self.assertEqual(fill(old, 1), 40); self.assertEqual(go('--same', 'c0de', 'b7e1').returncode, 0)
        self.assertEqual(req('DELETE', '/v1/me/%s' % me, key=keys[me])[0], 200)        # 지금 번호에서 지우면: 그 사람 것 전부, 다른 사람 것은 그대로
        self.assertEqual((at('live', old), at('live', me), at('doors', old + '.json'), at('devices', old + '.key'), at('live', mate)), (False, False, False, False, True))

    def test_7b_raw_two_formats_give_same_vib(self):
        """앱 v54 의 새 원본 모양(# raw2, 1초 100줄)도 예전 모양과 같은 1초 요약이 나온다."""
        import gzip, math, sys, tempfile
        sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
        import process
        t0 = 1797759197000; old, new = ['time_ms,trip,ax,ay,az,gx,gy,gz\n'], ['# raw2 trip=5 t0=%d unit=0.01 total=1\n' % t0, 'd,x,y,z\n']
        for i in range(2000):
            az = 3 * math.sin(2 * math.pi * 12 * i / 100)
            old.append('%d,5,0,0,%.3f,0,0,9.81\n' % (t0 + i * 10, az)); new.append('%d,0,0,%d\n' % (10 if i else 0, round((az + 9.81) * 100)))
        new.append('10,3')                        # 폰이 꺼져 잘린 줄
        with tempfile.TemporaryDirectory() as d:
            r = []
            for n, l in (('a', old), ('b', new)):
                fp = os.path.join(d, n + '.csv.gz')
                with gzip.open(fp, 'wt', encoding='utf-8') as f: f.writelines(l)
                r.append(process.vib_seconds(fp))
        self.assertEqual([x[:2] for x in r[0]], [x[:2] for x in r[1]]); self.assertEqual(len(r[0]), 20)
        for x, y in zip(r[0][2:], r[1][2:]): self.assertLess(abs(x[2] - y[2]) / x[2], 0.12)

    def test_7c_raw_after_kill_and_pause(self):
        """강제 종료로 줄이 잘린 뒤 새 머리줄이 붙어도, 일시정지로 한 줄의 시간 차가 커도 시각과 세기가 맞다."""
        import gzip, math, sys, tempfile
        sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
        import process
        t0 = 1797759197000; z = lambda i: round((3 * math.sin(2 * math.pi * 12 * i / 100) + 9.81) * 100)
        run = lambda t, n: '# raw2 trip=5 t0=%d unit=0.01 total=1\nd,x,y,z\n' % t + ''.join('%d,0,0,%d\n' % (10 if i else 0, z(i)) for i in range(n))
        killed = run(t0, 1000) + '10,0,0,9' + run(t0 + 60000, 1000)                       # 981 이 9 로 잘린 채 다음 머리줄이 붙음
        paused = run(t0, 1000) + '600010,981,0,0\n' + ''.join('10,%d,0,0\n' % z(i) for i in range(1, 990))   # 10분 쉬고 폰 방향도 바뀜
        with tempfile.TemporaryDirectory() as d:
            for name, text, back in (('k', killed, 60000), ('p', paused, 610000)):
                fp = os.path.join(d, name + '.csv.gz')
                with gzip.open(fp, 'wt', encoding='utf-8') as f: f.write(text)
                r = process.vib_seconds(fp)
                self.assertEqual([x[0] for x in r], [t0 + s * 1000 for s in range(10)] + [t0 + back + s * 1000 for s in range(10)], name)
                self.assertEqual({x[1] for x in r}, {'5'}, name)
                for x in r: self.assertLess(x[4], 4.0, (name, x))                       # 잘린 값이나 방향이 바뀐 것이 가짜 충격이 되지 않는다

    def test_8_raw_vib_and_reader(self):
        import gzip, hashlib
        t0 = 1766000000000
        lines = ['time_ms,trip,ax,ay,az,gx,gy,gz']
        for i in range(20 * 30):   # 30초, 폰이 옆으로 누워 있어도(중력이 x축) 수직 흔들림이 잡혀야 한다
            lines.append('%d,1,%.3f,0.100,0.050,9.80,0.10,0.20' % (t0 + i * 50, (3.0 if i % 2 else -3.0)))
        gz = gzip.compress(('\n'.join(lines) + '\n').encode())
        s, j = req('PUT', '/v1/raw/%s/2026-12-20/sensor_raw_1.csv.gz' % DEV, raw=gz)
        self.assertEqual(s, 200, j)
        s, j = req('PUT', '/v1/raw/%s/2026-12-20/bad.csv.gz' % DEV, raw=b'hello not gzip')
        self.assertEqual(s, 400)
        s, j = req('PUT', '/v1/raw/%s/2026-12-20/x.csv' % DEV, raw=gz)   # 이름 형식이 틀림
        self.assertEqual(s, 400)
        s, j = req('PUT', '/v1/raw/fedcba9876543210/2026-12-20/y.csv.gz', raw=gz, key='z' * 40)  # 등록 안 된 기기는 raw 로 기기를 만들 수 없다
        self.assertEqual(s, 403)
        # 가공: 1초 요약이 persistent 폴더에 생기고, 원본을 지워도 요약은 남는다
        r = subprocess.run([sys.executable, '-I', os.path.join(self.bin, 'process.py'), self.root, DEV], capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)
        vd = os.path.join(self.root, 'processed', 'vib', DEV)
        self.assertEqual(len(os.listdir(vd)), 1)
        rows = open(os.path.join(vd, os.listdir(vd)[0])).read().strip().split('\n')
        self.assertGreater(len(rows), 10)
        v = float(rows[3].split(',')[4])   # x축이 아래 → 흔들림은 x 방향 ±3 → 수직 rms ≈ 3
        self.assertAlmostEqual(v, 3.0, delta=0.6)
        # 읽기 전용 열쇠: 해시 파일이 없으면 닫힘 → 만들면 열림 → 지우면 다시 닫힘. 익명 가공본만 보인다
        s, j = req('GET', '/v1/export/index.json', key='r' * 40); self.assertEqual(s, 403)
        hp = os.path.join(self.root, 'reader.sha256')
        open(hp, 'w').write(hashlib.sha256(('r' * 40).encode()).hexdigest())
        s, j = req('GET', '/v1/export/index.json', key='r' * 40); self.assertEqual(s, 200)
        anons = list(j['shareable'])
        self.assertTrue(all(len(a) == 12 for a in anons))
        self.assertNotIn(DEV, json.dumps(j))      # 기기 번호는 어디에도 없다
        self.assertTrue(any('vib_cells.csv' in v for v in j['shareable'].values()))  # 칸별 흔들림이 익명 가공본에 들어감
        self.assertFalse(any('vib_1s.csv' in v for v in j['shareable'].values()))
        for a in anons:
            for f in j['shareable'][a]:
                s, _ = req('GET', '/v1/export/%s/%s' % (a, f), key='r' * 40); self.assertEqual(s, 200)
        s, _ = req('GET', '/v1/export/%s/vib_1s.csv' % (anons[0] if anons else 'a' * 12), key='r' * 40); self.assertEqual(s, 404)
        s, _ = req('GET', '/v1/export/../live/x', key='r' * 40); self.assertEqual(s, 404)
        s, _ = req('GET', '/v1/export/index.json', key=KEY); self.assertEqual(s, 403)   # 기기 키로는 못 읽는다
        os.unlink(hp)                                                                    # 해시 파일을 지우면 바로 끊김
        s, _ = req('GET', '/v1/export/index.json', key='r' * 40); self.assertEqual(s, 403)


if __name__ == '__main__':
    unittest.main(verbosity=2)
