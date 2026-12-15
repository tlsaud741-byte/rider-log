package kr.golmok.rider;

/** 계단 수 세기를 가짜 기압·걸음 값으로 시험한다. node test/stairs.test.js 가 javac 로 돌린다. */
public class StairCoreTest {
    static int fails = 0;
    static void check(boolean ok, String name) { System.out.println((ok ? "PASS " : "FAIL ") + name); if (!ok) fails++; }

    /** 5Hz 로 높이를 천천히 올리며(초당 rise m) sec 초. walk=false 면 걸음 없음 */
    static long run(StairCore c, long t, double alt0, double rise, double sec, boolean walk) {
        double a = alt0;
        for (int i = 0; i < sec * 5; i++) {
            t += 200; a += rise * 0.2;
            if (walk && i % 2 == 0) c.step(t);
            c.alt(t, a + 0.05 * Math.sin(i * 1.7));       // 기압 잡음
        }
        return t;
    }

    public static void main(String[] a) {
        StairCore c = new StairCore();
        long t = run(c, 0, 10, 0, 5, true);
        check(c.take() < 0.5, "제자리 걷기는 거의 0");
        t = run(c, t, 10, 0.6, 20, true);                  // 12 m = 4층
        double m = c.take();
        check(StairCore.floors(m) >= 3 && StairCore.floors(m) <= 5, "걸어서 12m 오르기 ≈ 4층, 실제 " + StairCore.floors(m));
        t = run(c, t, 22, 1.0, 12, false);                 // 엘리베이터 12m
        check(c.take() < 2.0, "걸음 없이 오르면(엘리베이터·오토바이 언덕) 안 센다");
        t = run(c, t, 34, -0.6, 20, true);                 // 내려가기
        check(c.take() < 0.5, "내려가는 건 안 센다");
        t = run(c, t, 22, 0.6, 10, true); t = run(c, t, 28, -0.6, 10, true); t = run(c, t, 22, 0.6, 10, true);
        check(StairCore.floors(c.take()) >= 3, "올라갔다 내려와 다시 오르면 오른 만큼 더한다");
        check(StairCore.floors(0) == 0 && StairCore.floors(3.0) == 1 && StairCore.floors(1.4) == 0, "미터→층 반올림");
        if (fails > 0) System.exit(1);
    }
}
