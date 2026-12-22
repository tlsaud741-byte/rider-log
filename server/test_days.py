import contextlib, io, json, os, tempfile, time, unittest
from datetime import datetime, timedelta, timezone
import days
NOW = datetime(2026, 1, 5, 21, 0, tzinfo=timezone(timedelta(hours=9))).timestamp()


class T(unittest.TestCase):
    def setUp(self): self.t = tempfile.TemporaryDirectory(); self.root = self.t.name; self.addCleanup(self.t.cleanup)

    def put(self, dev, sess, seq, first, at, n=60, dropped=0, back=0):
        """at 부터 1초에 한 점씩 n 줄이 든 조각. 줄 번호는 first 부터."""
        d = os.path.join(self.root, 'live', dev, sess); os.makedirs(d, exist_ok=True); p = os.path.join(d, '%04d.json' % seq)
        L = [dict(k='p', t=int((at + i) * 1000), lat=37.1234, lon=127.4321, trip=1) for i in range(n)]
        with open(p, 'w') as f: json.dump({'native': True, 'from': first, 'to': first + n + dropped - 1, 'dropped': dropped, 'lines': L}, f)
        os.utime(p, (at + n - back,) * 2)

    def run_(self):
        o = io.StringIO()
        with contextlib.redirect_stdout(o): r = days.main(self.root, 3, NOW)
        return r, o.getvalue()

    def test_all_here(self):
        a = NOW - 3600
        for i in range(5): self.put('b7e1' * 4, 'n1', i + 1, 1 + 60 * i, a + 60 * i)
        self.put('b7e1' * 4, 'n2', 1, 309, a + 600)                              # 앱이 새로 켜져 8줄 건너뜀 = 정상
        r, s = self.run_(); self.assertTrue(r); self.assertIn('점 360개 (20:00~20:10)', s); self.assertIn('빠진 줄 없음', s)
        self.assertNotIn('37.12', s); self.assertNotIn('127.43', s); self.assertNotIn('b7e1b7e1', s)

    def test_lost_lines_are_named(self):
        a = NOW - 3600; self.put('b7e1' * 4, 'n1', 1, 1, a); self.put('b7e1' * 4, 'n2', 1, 361, a + 900); self.put('b7e1' * 4, 'n2', 2, 421, a + 960, dropped=7)
        _, s = self.run_(); self.assertIn('빠진 줄 307: 20:00~20:15 에 300줄, 20:16~20:16 에 7줄', s)

    def test_nothing_today(self):
        self.put('b7e1' * 4, 'n1', 1, 1, NOW - 86400); r, s = self.run_(); self.assertFalse(r); self.assertIn('오늘 도착한 위치 기록이 없습니다', s); self.assertIn('01-04 점 60개', s)

    def test_reads_only(self):
        self.put('b7e1' * 4, 'n1', 1, 1, NOW - 600); f = lambda: sorted((d, tuple(x)) for d, _, x in os.walk(self.root)); b = f(); self.run_(); self.assertEqual(b, f())


if __name__ == '__main__': unittest.main()
