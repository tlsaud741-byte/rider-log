package kr.golmok.rider;

/** 계단 수 세기를 가짜 기압·걸음·GPS 속도로 시험한다. node test/stairs.test.js 가 javac 로 돌린다. */
public class StairCoreTest {
    static int fails = 0;
    static void check(boolean ok, String name) { System.out.println((ok ? "PASS " : "FAIL ") + name); if (!ok) fails++; }

    /** 5Hz 높이(초당 rise m 로 오름). walk=걸음 있음(초당 2걸음). mps=GPS 속도(1초마다), 음수면 GPS 없음 */
    static long run(StairCore c, long t, double alt0, double rise, double sec, boolean walk, double mps) {
        double a = alt0;
        for (int i = 0; i < sec * 5; i++) {
            t += 200; a += rise * 0.2;
            if (walk && i % 5 == 0) { c.step(t); c.step(t + 1); }   // 초당 2걸음
            if (mps >= 0 && i % 5 == 0) c.fix(t, mps);
            c.alt(t, a + 0.05 * Math.sin(i * 1.7));                 // 기압 잡음
        }
        return t;
    }

    public static void main(String[] a) {
        StairCore c = new StairCore();
        long t = run(c, 0, 10, 0, 12, true, 0.3);
        check(c.take() < 0.5, "제자리 걷기는 거의 0");
        t = run(c, t, 10, 0.6, 20, true, 0.3);                  // 12 m = 4층
        double m = c.take();
        check(m > 8 && m < 14, "내려서 걸어 12m 오르기 ≈ 12m, 실제 " + m);
        t = run(c, t, 22, 1.0, 12, false, 0.0);                 // 엘리베이터 12m
        check(c.take() < 2.0, "걸음 없이 오르면(엘리베이터) 안 센다");
        t = run(c, t, 34, -0.6, 20, true, 0.3);
        check(c.take() < 0.5, "내려가는 건 안 센다");

        // 오토바이: 6시간 달리며 기압이 천천히 오르내리고 진동 때문에 걸음이 계속 잡히는 경우
        StairCore r = new StairCore(); long rt = 0; double alt = 20;
        for (int h = 0; h < 360; h++) { rt = run(r, rt, alt, h % 2 == 0 ? 0.30 : -0.25, 60, true, 8.0); alt += (h % 2 == 0 ? 18 : -15); }
        check(r.take() < 1.0, "달리는 6시간 동안 높이 오름과 흔들림 걸음이 있어도 0");

        // 달리다 터널: GPS가 끊겨도 한동안은 달리는 중
        StairCore tn = new StairCore(); long tt = run(tn, 0, 10, 0, 5, true, 8.0);
        tt = run(tn, tt, 10, 0.5, 60, true, -1);
        check(tn.take() < 1.0, "달리다 GPS가 끊겨도 한동안 안 센다");

        // 달리다 멈추고 내려서 계단 오르기: 멈춘 직후 8초는 안 세고 그 뒤부터 센다
        StairCore w = new StairCore(); long wt = run(w, 0, 10, 0, 10, true, 8.0);
        wt = run(w, wt, 10, 0.6, 6, true, 0.2);
        check(w.take() < 1.0, "멈춘 직후 6초는 아직 안 센다");
        wt = run(w, wt, 14, 0.6, 20, true, 0.2);
        m = w.take();
        check(m > 8 && m < 14, "그 뒤 걸어 오른 건 센다, 실제 " + m);

        // GPS 속도를 한 번도 못 받으면 세지 않는다
        StairCore n = new StairCore(); run(n, 0, 10, 0.6, 30, true, -1);
        check(n.take() == 0, "속도를 모르면 안 센다");
        check(StairCore.floors(0) == 0 && StairCore.floors(3.0) == 1 && StairCore.floors(1.4) == 0, "미터→층 반올림");
        if (fails > 0) System.exit(1);
    }
}
