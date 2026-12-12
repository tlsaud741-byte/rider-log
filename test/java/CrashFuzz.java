package kr.golmok.rider;

import java.util.Random;

/** 넘어짐 감지 무작위 시험. 가짜 센서 값을 씨앗 숫자로 만들어 수천 번 돌린다. node test/fuzz.test.js 가 javac 로 돌린다.
 *  args: 시작씨앗 개수. 실패하면 "FAIL 이름 seed=N" 한 줄씩. */
public class CrashFuzz {
    static int fails = 0, runs = 0;
    static void fail(String name, long seed, String why) { fails++; System.out.println("FAIL " + name + " seed=" + seed + " " + why); }

    static class Sim {
        CrashDetector d = new CrashDetector();
        long t = 1_000_000;
        double gx = 0, gy = 0, gz = 9.81, spd = 0; long spdT = 0;
        int events = 0; CrashDetector.Event first; boolean threw = false;
        void step(double lx, double ly, double lz, double tx, double ty, double tz, double speed, boolean gps) {
            t += 20;
            if (gps && (t / 20) % 50 == 0) { spd = speed; spdT = t; }
            double ax = lx + tx, ay = ly + ty, az = lz + tz;
            gx = 0.9 * gx + 0.1 * ax; gy = 0.9 * gy + 0.1 * ay; gz = 0.9 * gz + 0.1 * az;
            double m = Math.sqrt((ax - gx) * (ax - gx) + (ay - gy) * (ay - gy) + (az - gz) * (az - gz));
            try { CrashDetector.Event e = d.feed(t, m, gx, gy, gz, spd, spdT); if (e != null) { events++; if (first == null) first = e; } }
            catch (Throwable x) { threw = true; }
        }
        void ride(Random r, double sec, double speed, double leanDeg) {
            double q = Math.toRadians(leanDeg);
            for (int i = 0; i < sec * 50; i++) step(0.6 * Math.sin(i) + r.nextGaussian() * 0.3, 0.5 * Math.cos(i * 1.3) + r.nextGaussian() * 0.3, 0.7 * Math.sin(i * 0.7) + r.nextGaussian() * 0.3, 9.81 * Math.sin(q), 0, 9.81 * Math.cos(q), speed, true);
        }
        void impact(double ms2, double deg, double speed) { double q = Math.toRadians(deg); for (int i = 0; i < 4; i++) step(ms2, 0, 0, 9.81 * Math.sin(q), 0, 9.81 * Math.cos(q), speed, true); }
        void fall(double deg, double speed, int steps) { for (int i = 0; i < steps; i++) { double q = Math.toRadians(deg * (i + 1) / steps); step(0, 0, 0, 9.81 * Math.sin(q), 0, 9.81 * Math.cos(q), speed, true); } }
        void lie(Random r, double sec, double deg, boolean gps) { double q = Math.toRadians(deg); for (int i = 0; i < sec * 50; i++) step(0.05 * r.nextGaussian(), 0.05, 0.05, 9.81 * Math.sin(q), 0, 9.81 * Math.cos(q), 0, gps); }
    }

    public static void main(String[] a) {
        long from = Long.parseLong(a[0]); int n = Integer.parseInt(a[1]);
        for (long seed = from; seed < from + n; seed++) {
            Random r = new Random(seed);
            // 1) 진짜 넘어짐: 반드시 한 번 잡아야 한다 (놓치면 실패)
            {
                Sim s = new Sim(); double kmh = 20 + r.nextInt(40), v = kmh / 3.6;
                double lean0 = r.nextInt(25);                                  // 거치대에 꽂힌 폰의 기본 기울기
                s.ride(r, 10 + r.nextInt(30), v, lean0);
                double imp = 40 + r.nextInt(50), deg = lean0 + 65 + r.nextInt(45); // 넘어지면 거기서 65~110도 더 눕는다
                boolean gps = r.nextInt(3) != 0;
                s.impact(imp, 0, v); s.fall(deg, v * 0.5, 10 + r.nextInt(30)); s.lie(r, 5 + r.nextInt(10), deg, gps);
                runs++;
                if (s.threw) fail("crash-real-throw", seed, "");
                else if (s.events != 1) fail("crash-real", seed, "events=" + s.events + " kmh=" + kmh + " imp=" + imp + " deg=" + deg + " gps=" + gps);
            }
            // 2) 정차 후 오래 뒤 폰을 만지작/떨어뜨림 (거치대에서 빼서 좌석에 놓기 등): 울리면 오탐
            {
                Sim s = new Sim(); double v = (20 + r.nextInt(30)) / 3.6;
                s.ride(r, 20, v, 0); s.ride(r, 3 + r.nextInt(10), 0, 0);        // 서서 3~12초 뒤
                int stopSec = 9 + r.nextInt(60); s.ride(r, stopSec, 0, 0);      // 8초 기억 지난 뒤
                double imp = 30 + r.nextInt(60), deg = 60 + r.nextInt(50);
                s.impact(imp, 0, 0); s.fall(deg, 0, 5 + r.nextInt(20)); s.lie(r, 4 + r.nextInt(20), deg, true);
                runs++;
                if (s.threw) fail("handling-throw", seed, ""); else if (s.events != 0) fail("handling-after-stop", seed, "events=" + s.events + " stopSec=" + stopSec);
            }
            // 3) 신호 대기 직후(8초 안) 폰을 거치대에서 빼서 눕힘: 설계상 놓칠 수 있는 오탐 경계 — 개수만 센다
            {
                Sim s = new Sim(); double v = (25 + r.nextInt(25)) / 3.6;
                s.ride(r, 20, v, 0);
                int quickStop = 1 + r.nextInt(6);                                 // 서자마자 곧
                s.ride(r, quickStop, 0, 0);
                s.impact(30 + r.nextInt(30), 0, 0); s.fall(90, 0, 10); s.lie(r, 6, 90, true);
                runs++;
                if (s.events != 0) { System.out.println("INFO quick-handling-false-positive seed=" + seed + " quickStopSec=" + quickStop); }
            }
            // 4) 큰 구멍·턱·급제동 후 계속 달림 (눕지 않음): 울리면 오탐
            {
                Sim s = new Sim(); double v = (15 + r.nextInt(45)) / 3.6;
                s.ride(r, 10, v, r.nextInt(20));
                for (int k = 0; k < 1 + r.nextInt(5); k++) { s.impact(30 + r.nextInt(120), r.nextInt(30), v); s.ride(r, 2 + r.nextInt(10), v, r.nextInt(55)); }
                runs++;
                if (s.events != 0) fail("pothole-no-fall", seed, "events=" + s.events);
            }
            // 5) 코너링 큰 기울기 + 급제동으로 정지 + 충격 (넘어지지 않고 서지만 폰은 기울어 있음)
            {
                Sim s = new Sim(); double v = (20 + r.nextInt(30)) / 3.6;
                s.ride(r, 10, v, 0); s.ride(r, 4, v, 45 + r.nextInt(15)); s.impact(35, 50, v); s.ride(r, 8, 0, 20);
                runs++;
                if (s.events != 0) fail("corner-then-stop", seed, "events=" + s.events);
            }
            // 6) 쓰레기 입력: 시각 역행, 같은 시각, NaN, 무한, 아주 큰 값. 던지면 안 된다
            {
                CrashDetector d = new CrashDetector(); boolean threw = false; long t = 5000;
                double[] vals = {0, 1, -1, 9.81, 1e9, -1e9, Double.NaN, Double.POSITIVE_INFINITY, Double.NEGATIVE_INFINITY, 30, 100};
                for (int i = 0; i < 3000; i++) {
                    t += r.nextInt(4) == 0 ? -r.nextInt(500) : r.nextInt(100);
                    try { d.feed(t, vals[r.nextInt(vals.length)], vals[r.nextInt(vals.length)], vals[r.nextInt(vals.length)], vals[r.nextInt(vals.length)], vals[r.nextInt(vals.length)], t - r.nextInt(8000)); }
                    catch (Throwable x) { threw = true; System.out.println("FAIL garbage-throw seed=" + seed + " " + x); break; }
                    if (r.nextInt(500) == 0) d.reset();
                }
                runs++; if (threw) fails++;
            }
        }
        System.out.println("RUNS " + runs + " FAILS " + fails);
        System.exit(fails == 0 ? 0 : 1);
    }
}
