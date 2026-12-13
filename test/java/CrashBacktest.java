package kr.golmok.rider;

import java.util.Random;

/**
 * 넘어짐 감지 백테스트: 가짜 라이더 N명을 만들어 진짜 넘어짐은 얼마나 잡고, 오탐 상황은 얼마나 거르는지 센다.
 * 실행: javac -d out CrashDetector.java CrashDetectorTest.java CrashBacktest.java && java -cp out kr.golmok.rider.CrashBacktest 10000
 * 주의: 상황은 사람이 가정해서 만든 것이다. 실제 사고·실제 라이더의 분포를 증명하지 않는다.
 */
public class CrashBacktest {
    static double u(Random r, double a, double b) { return a + r.nextDouble() * (b - a); }

    static final String[] POS = {"달리다 넘어짐 15~50km/h", "달리다 넘어짐 5~15km/h(저속)"};
    static final String[] NEG = {"멈춘 뒤 거치대에서 폰 떼기(충격+돌림)", "서 있다 폰 떨어뜨림", "걷다 폰 떨어뜨림", "급정차만(충격 없음)", "주행 중 구덩이(충격만)", "엘리베이터 손에 든 폰(돌림+가만)"};

    /** 한 명 시뮬레이션: 감지됐으면 true */
    static boolean run(int kind, Random r) {
        CrashDetectorTest.Sim s = new CrashDetectorTest.Sim();
        double v = u(r, 4.2, 14) ;           // 15~50 km/h
        double slow = u(r, 1.4, 4.1);         // 5~15 km/h
        s.ride(u(r, 20, 60), (kind == 1 ? slow : v), 0);
        switch (kind) {
            case 0: case 1: { // 진짜 넘어짐: 충격 → 미끄러지며 속도 0 → 눕기
                double sp = kind == 0 ? v : slow;
                s.impactSpd(u(r, 30, 100), sp);
                s.fallSpd(u(r, 60, 100), sp * 0.5);
                s.lie(u(r, 4, 15), u(r, 60, 100), r.nextDouble() > 0.1);
                break; }
            case 2: { // 멈춘 직후 거치대에서 폰 떼기
                s.ride(u(r, 1, 4), u(r, 0.5, 2), 0);
                s.ride(u(r, 0, 5), 0, 0);
                s.impactSpd(u(r, 30, 70), u(r, 0, 1));
                s.fallSpd(u(r, 70, 130), u(r, 0, 1));
                if (r.nextBoolean()) s.lie(u(r, 3, 10), u(r, 70, 130), true); else handled(s, r, u(r, 3, 10));
                break; }
            case 3: { // 서 있다 폰 떨어뜨림
                s.ride(2, 0, 0); s.ride(u(r, 0, 40), 0, 0);
                s.impactSpd(u(r, 30, 70), 0); s.fallSpd(u(r, 70, 130), 0); s.lie(u(r, 3, 10), u(r, 70, 130), true);
                break; }
            case 4: { // 걷다 폰 떨어뜨림
                s.ride(u(r, 3, 15), 0, 0); s.ride(u(r, 2, 8), u(r, 1, 1.7), 0);
                double w = u(r, 1, 1.7);
                s.impactSpd(u(r, 30, 70), w); s.fallSpd(u(r, 70, 130), w); s.lie(u(r, 3, 10), u(r, 70, 130), true);
                break; }
            case 5: { // 급정차만
                s.ride(1, v / 2, 0); s.ride(u(r, 5, 20), 0, 0);
                break; }
            case 6: { // 주행 중 구덩이
                s.impactSpd(u(r, 30, 90), v); s.ride(u(r, 10, 30), v, 0);
                break; }
            default: { // 엘리베이터: 폰을 손에 들고 돌림, 속도 0
                s.ride(u(r, 2, 6), 0, 0);
                s.impactSpd(u(r, 30, 60), 0); s.fallSpd(u(r, 60, 120), 0); s.lie(u(r, 5, 20), u(r, 60, 120), true);
            }
        }
        return s.events > 0;
    }

    /** 손으로 만지며 계속 움직임 */
    static void handled(CrashDetectorTest.Sim s, Random r, double sec) {
        double deg = u(r, 70, 130), rd = Math.toRadians(deg);
        for (int i = 0; i < sec * 50; i++) s.step(u(r, -3, 3), u(r, -3, 3), u(r, -3, 3), 9.81 * Math.sin(rd), 0, 9.81 * Math.cos(rd), 0, true);
    }

    public static void main(String[] a) {
        int n = a.length > 0 ? Integer.parseInt(a[0]) : 10000;
        String[] names = {POS[0], POS[1], NEG[0], NEG[1], NEG[2], NEG[3], NEG[4], NEG[5]};
        int[] hit = new int[8], tot = new int[8];
        Random r = new Random(1213);
        for (int i = 0; i < n; i++) { int k = i % 8; tot[k]++; if (run(k, r)) hit[k]++; }
        for (int k = 0; k < 8; k++) System.out.printf("%s\t%d\t%d\t%.1f%%%n", names[k], hit[k], tot[k], 100.0 * hit[k] / tot[k]);
    }
}
