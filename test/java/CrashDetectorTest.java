package kr.golmok.rider;

/** 넘어짐 감지를 가짜 센서 값으로 시험한다. node test/crash.test.js 가 javac 로 돌린다. */
public class CrashDetectorTest {
    static int fails = 0;
    static void check(boolean ok, String name) { System.out.println((ok ? "PASS " : "FAIL ") + name); if (!ok) fails++; }

    /** 50Hz 가짜 주행. 중력은 raw 가속도를 0.1 비율로 따라간다(앱과 같음). */
    static class Sim {
        CrashDetector d = new CrashDetector();
        long t = 1_000_000;
        double gx = 0, gy = 0, gz = 9.81;           // 앱의 저역 통과 중력
        double spd = 0; long spdT = 0;
        int events = 0; CrashDetector.Event first;
        void step(double lx, double ly, double lz, double trueGx, double trueGy, double trueGz, double speedMps, boolean gps) {
            t += 20;
            if (gps && (t / 20) % 50 == 0) { spd = speedMps; spdT = t; }
            double ax = lx + trueGx, ay = ly + trueGy, az = lz + trueGz;
            gx = 0.9 * gx + 0.1 * ax; gy = 0.9 * gy + 0.1 * ay; gz = 0.9 * gz + 0.1 * az;
            double m = Math.sqrt((ax - gx) * (ax - gx) + (ay - gy) * (ay - gy) + (az - gz) * (az - gz));
            CrashDetector.Event e = d.feed(t, m, gx, gy, gz, spd, spdT);
            if (e != null) { events++; if (first == null) first = e; }
        }
        /** 가만히 달리기: 잔 떨림만 */
        void ride(double sec, double speed, double leanDeg) {
            double r = Math.toRadians(leanDeg);
            for (int i = 0; i < sec * 50; i++) step(0.6 * Math.sin(i), 0.5 * Math.cos(i * 1.3), 0.7 * Math.sin(i * 0.7),
                9.81 * Math.sin(r), 0, 9.81 * Math.cos(r), speed, true);
        }
        void impactAt(double ms2, double deg) { double r = Math.toRadians(deg); for (int i = 0; i < 4; i++) step(ms2, 0, 0, 9.81 * Math.sin(r), 0, 9.81 * Math.cos(r), 11, true); }
        /** 충격 순간의 GPS 속도를 정해서 */
        void impactSpd(double ms2, double speedMps) { for (int i = 0; i < 4; i++) step(ms2, 0, 0, 0, 0, 9.81, speedMps, true); }
        void fallSpd(double deg, double speedMps) {
            for (int i = 0; i < 20; i++) { double r = Math.toRadians(deg * (i + 1) / 20); step(0, 0, 0, 9.81 * Math.sin(r), 0, 9.81 * Math.cos(r), speedMps, true); }
        }
        /** 1초마다 주어진 속도(km/h)로 달린다(실제 기록 재현용) */
        void rideKmh(int[] kmh) { for (int k : kmh) ride(1, k / 3.6, 0); }
        void impact(double ms2) { for (int i = 0; i < 4; i++) step(ms2, 0, 0, 0, 0, 9.81, 11, true); }
        /** 옆으로 눕기: 0.4초에 걸쳐 deg 까지 */
        void fall(double deg) {
            for (int i = 0; i < 20; i++) { double r = Math.toRadians(deg * (i + 1) / 20); step(0, 0, 0, 9.81 * Math.sin(r), 0, 9.81 * Math.cos(r), 11, true); }
        }
        void lie(double sec, double deg, boolean gps) {
            double r = Math.toRadians(deg);
            for (int i = 0; i < sec * 50; i++) step(0.05 * Math.sin(i), 0.05, 0.05, 9.81 * Math.sin(r), 0, 9.81 * Math.cos(r), 0, gps);
        }
    }

    public static void main(String[] a) {
        { // 실제 넘어짐: 달리다 → 큰 충격 → 눕기 → 정지
            Sim s = new Sim(); s.ride(30, 11, 0); long tImp = s.t + 20; s.impact(45); s.fall(80); s.lie(8, 80, true);
            check(s.events == 1, "넘어짐 1번 감지");
            check(s.first != null && Math.abs(s.first.t - tImp) <= 100, "시각이 충격 순간");
            check(s.first != null && s.first.leanDeg >= 75 && s.first.ms2 >= 40, "눕힘 각도와 세기 기록");
            check(s.first != null && s.first.spdBeforeKmh >= 38, "넘어지기 전 속도 기록");
        }
        { // GPS가 끊긴 채 넘어짐(가만히 3초 이상)
            Sim s = new Sim(); s.ride(30, 11, 0); s.impact(40); s.fall(70); s.lie(10, 70, false);
            check(s.events == 1, "GPS 끊겨도 가만히 누워 있으면 감지");
        }
        { // 눕기가 먼저, 충격이 눕는 중에 (미끄러지며 부딪힘)
            Sim s = new Sim(); s.ride(30, 11, 0); s.fall(75); s.impactAt(38, 75); s.lie(8, 75, true);
            check(s.events == 1, "눕는 중 충격도 감지");
        }
        { // 큰 구멍: 충격만 있고 안 눕는다
            Sim s = new Sim(); s.ride(30, 11, 0); s.impact(60); s.ride(20, 11, 0);
            check(s.events == 0, "구멍·턱은 사고가 아님");
        }
        { // 코너링 50° 기울기 (충격 없음, 달리는 중)
            Sim s = new Sim(); s.ride(20, 11, 0); s.ride(6, 8, 50); s.ride(10, 11, 0);
            check(s.events == 0, "코너링은 사고가 아님");
        }
        { // 달리는 채로 60°+ 기울고 충격도 있지만 안 멈춘다 (속도 유지)
            Sim s = new Sim(); s.ride(30, 11, 0); s.impact(45); s.ride(6, 8, 65);
            check(s.events == 0, "멈추지 않으면 사고가 아님");
        }
        { // 충격 없이 눕는 것 (세워 둔 폰이 천천히 넘어짐, 주차 후 폰 내려놓기)
            Sim s = new Sim(); s.ride(30, 11, 0); s.ride(5, 0, 0); s.fall(90); s.lie(10, 90, true);
            check(s.events == 0, "충격 없이 눕기는 사고가 아님");
        }
        { // 멈춘 지 오래 뒤 폰을 떨어뜨림(달린 지 8초 넘음)
            Sim s = new Sim(); s.ride(30, 11, 0); s.ride(20, 0, 0); s.impactSpd(50, 0); s.fall(85); s.lie(8, 85, true);
            check(s.events == 0, "정차 중 폰 낙하는 사고가 아님");
        }
        { // 눕힘 3초 못 채움(기울었다 다시 섬)
            Sim s = new Sim(); s.ride(30, 11, 0); s.impact(45); s.fall(70); s.lie(1.5, 70, true); s.ride(10, 0, 0);
            check(s.events == 0, "금방 다시 서면 사고가 아님");
        }

        { // 급정차만 (충격 없음): 신호 대기에서 세게 멈춤
            Sim s = new Sim(); s.ride(30, 11, 0); s.ride(1, 6, 0); s.ride(10, 0, 0);
            check(s.events == 0, "급정차만으로는 사고가 아님");
        }
        { // 멈춘 직후(3초) 거치대에서 폰을 떼 충격 + 돌림 + 가만히 (오탐 6건과 같은 모양)
            Sim s = new Sim(); s.ride(30, 11, 0); s.ride(1, 4, 0); s.ride(3, 0, 0); s.impactSpd(50, 0); s.fallSpd(100, 0); s.lie(8, 100, true);
            check(s.events == 0, "멈춘 직후 폰 떼기는 사고가 아님");
        }
        { // 걷다가 폰을 떨어뜨림 (시속 5km)
            Sim s = new Sim(); s.ride(30, 11, 0); s.ride(10, 0, 0); s.ride(5, 1.4, 0); s.impactSpd(45, 1.4); s.fallSpd(90, 1.4); s.lie(8, 90, true);
            check(s.events == 0, "걷다 폰 떨어뜨림은 사고가 아님");
        }
        { // 서 있다가 폰 떨어뜨림 (속도 0, 달린 지 5초 안)
            Sim s = new Sim(); s.ride(30, 11, 0); s.ride(1, 2, 0); s.ride(2, 0, 0); s.impactSpd(55, 0); s.fallSpd(85, 0); s.lie(8, 85, true);
            check(s.events == 0, "서 있다 폰 떨어뜨림은 사고가 아님");
        }
        { // 저속 넘어짐(시속 8km): 놓친다 (알려진 한계)
            Sim s = new Sim(); s.ride(30, 2.2, 0); s.impactSpd(45, 2.2); s.fallSpd(80, 2.2); s.lie(8, 80, true);
            check(s.events == 0, "시속 15km 미만 쓰러짐은 잡지 않음(한계)");
        }
        { // 시속 20km로 달리다 큰 충격 후 넘어져 멈춤
            Sim s = new Sim(); s.ride(30, 5.6, 0); s.impactSpd(45, 5.6); s.fallSpd(80, 5.6); s.lie(8, 80, true);
            check(s.events == 1, "시속 20km 넘어짐 감지");
        }
        { // 실제 오탐 6건 재현: 실제 초당 GPS 속도 + 충격 + 돌림 + 정지
            int[][] real = {{12, 13, 30, 32, 28, 23, 18, 14, 10, 2, 0}, {30, 21, 18, 11, 12, 19, 16, 7, 4, 3, 1}, {27, 30, 32, 34, 35, 33, 21, 20, 4, 4, 1},
                {3, 16, 18, 21, 18, 22, 15, 16, 9, 10, 4}, {12, 6, 6, 11, 20, 19, 17, 16, 7, 3, 1}, {15, 13, 12, 14, 10, 13, 16, 14, 11, 5, 3}};
            int n = 0;
            for (int[] r : real) {
                Sim s = new Sim(); s.ride(30, 11, 0);
                int[] pre = java.util.Arrays.copyOf(r, r.length - 1); s.rideKmh(pre);
                s.impactSpd(50, r[r.length - 1] / 3.6); s.fallSpd(100, r[r.length - 1] / 3.6); s.lie(8, 100, true);
                if (s.events == 0) n++;
            }
            check(n == 6, "실제 오탐 6건 모두 걸러짐 (" + n + "/6)");
        }
        { // 이어지는 같은 사고는 한 번만
            Sim s = new Sim(); s.ride(30, 11, 0); s.impact(45); s.fall(80); s.lie(30, 80, true);
            check(s.events == 1, "한 사고는 한 번만 알림");
        }
        System.exit(fails == 0 ? 0 : 1);
    }
}
