# 영상 정리 시험: python3 -I server/test_cleanup.py  (OpenCV·numpy 가 없으면 건너뜀)
import os, sys, tempfile, time, unittest
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
try:
    import analyze as A
except ImportError:
    A = None


def mk(root, dev, name, size, age_days, det='json'):
    d = os.path.join(root, 'clips', dev, '2026-12-20'); os.makedirs(d, exist_ok=True)
    p = os.path.join(d, name + '.mp4'); open(p, 'wb').write(b'x' * size)
    t = time.time() - age_days * 86400
    os.utime(p, (t, t))
    if det:
        j = os.path.join(d, name + '.det.' + det); open(j, 'w').write('{}'); os.utime(j, (t, t))
    return p


@unittest.skipIf(A is None, 'no cv2')
class T(unittest.TestCase):
    def test_age_rule(self):
        with tempfile.TemporaryDirectory() as r:
            old = mk(r, 'dev1', 'a', 10, 8); new = mk(r, 'dev1', 'b', 10, 2); wait = mk(r, 'dev1', 'c', 10, 30, det=None)
            fail_old = mk(r, 'dev1', 'd', 10, 15, det='fail'); fail_new = mk(r, 'dev1', 'e', 10, 5, det='fail')
            self.assertEqual(A.cleanup(r), 2)
            self.assertFalse(os.path.exists(old)); self.assertFalse(os.path.exists(fail_old))
            self.assertTrue(os.path.exists(new)); self.assertTrue(os.path.exists(wait)); self.assertTrue(os.path.exists(fail_new))
            self.assertTrue(os.path.exists(old[:-4] + '.det.json'))   # 분석 결과는 남는다

    def test_size_cap_oldest_first(self):
        with tempfile.TemporaryDirectory() as r:
            A.DEV_CAP = 25
            ps = [mk(r, 'dev1', 'v%d' % i, 10, 6 - i) for i in range(4)]   # 6,5,4,3일 전, 각 10바이트 = 40 > 25
            other = mk(r, 'dev2', 'z', 10, 1)
            self.assertEqual(A.cleanup(r), 2)
            self.assertEqual([os.path.exists(p) for p in ps], [False, False, True, True])
            self.assertTrue(os.path.exists(other))                    # 다른 기기는 영향 없음


if __name__ == '__main__':
    unittest.main()
