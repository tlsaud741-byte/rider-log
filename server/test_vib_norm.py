# 기기·속도별 흔들림 정규화 시험: python3 -I server/test_vib_norm.py
import os, sys, unittest
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(1, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'tools'))
import process as P


class T(unittest.TestCase):
    def test_same_road_two_mounts(self):
        # 핸들 거치(평소 3배 흔들림)와 가슴 거치가 '같은 길'을 지나면 상대 점수는 같아야 한다
        calm = [(1.0, 20.0)] * 400
        harsh = [(3.0, 20.0)] * 400
        bc, bh = P.vib_baseline(calm), P.vib_baseline(harsh)
        self.assertAlmostEqual(P.vib_rel(1.0, 20, bc), 1.0)
        self.assertAlmostEqual(P.vib_rel(3.0, 20, bh), 1.0)
        # 포트홀: 각자 평소의 2배 → 상대 2.0 으로 같아진다 (원래 값은 2.0 vs 6.0 으로 3배 차이)
        self.assertAlmostEqual(P.vib_rel(2.0, 20, bc), P.vib_rel(6.0, 20, bh))

    def test_speed_bins(self):
        s = [(1.0, 10.0)] * 200 + [(2.0, 30.0)] * 200
        b = P.vib_baseline(s)
        self.assertAlmostEqual(P.vib_rel(2.0, 30, b), 1.0)   # 빠를 때 평소 2.0 이면 1.0
        self.assertAlmostEqual(P.vib_rel(2.0, 10, b), 2.0)   # 느릴 때 2.0 이면 2배

    def test_too_little_data(self):
        b = P.vib_baseline([(1.0, 20.0)] * 20)
        self.assertIsNone(P.vib_rel(1.0, 20, b))             # 자료가 모자라면 점수를 만들지 않는다


if __name__ == '__main__':
    unittest.main()
