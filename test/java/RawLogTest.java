package kr.golmok.rider;

import java.io.FileWriter;
import java.util.Random;

/** 흔들림 원본 쓰기(RawLog) 시험. node test/rawlog.test.js 가 javac 로 돌리고, 쓴 파일을 tools/orient.py 로 다시 읽어 본다. */
public class RawLogTest {
    static int fails = 0;
    static void check(boolean ok, String name) { System.out.println((ok ? "PASS " : "FAIL ") + name); if (!ok) fails++; }

    public static void main(String[] a) throws Exception {
        java.io.StringWriter w = new java.io.StringWriter(); RawLog r = new RawLog(w, 7);
        r.add(1000, 1.234f, -9.81f, 0f); r.add(1009, 0f, 0f, 0.005f); r.add(1012, 9f, 9f, 9f); r.add(1019, 1f, 2f, 3f);
        check(w.toString().equals("# raw2 trip=7 t0=1000 unit=0.01 total=1\nd,x,y,z\n0,123,-981,0\n9,0,0,1\n10,100,200,300\n"), "줄 모양, 5ms 안에 또 온 값은 건너뜀");
        r.add(500, 0f, 0f, 0f); check(w.toString().endsWith("# raw2 trip=7 t0=500 unit=0.01 total=1\nd,x,y,z\n0,0,0,0\n"), "시계가 뒤로 가면 새로 시작");

        RawLog c = new RawLog(new java.io.StringWriter(), 1); long boot = 5_000_000_000_000L, now = 1_797_759_197_381L;
        check(c.wall(boot - 3_000_000L, boot, now) == now - 3, "센서가 3ms 전에 쟀으면 3ms 전으로");
        long late = c.wall(boot + 10_000_000L, boot + 400_000_000L, now + 400); check(Math.abs(late - (now + 10)) <= 1, "앱이 390ms 늦게 받아도 잰 시각 그대로");
        check(c.wall(1000L, boot, now) == now, "센서 시계 기준이 다른 폰은 받은 시각");
        check(Math.abs(c.wall(boot + 1_000_000_000L, boot + 1_000_000_000L, now + 1000 + 3_600_000) - (now + 1000 + 3_600_000)) <= 1, "폰 시계가 바뀌면 다시 맞춤");

        // 10분, 1초 107번, 가끔 큰 충격: 파일 크기와 충격이 남는지
        Random g = new Random(1); int big = 0; long t = now; double e = 0;
        try (FileWriter f = new FileWriter(a[0])) {
            RawLog q = new RawLog(f, 18);
            for (int i = 0; i < 107 * 600; i++) {
                e += 1000.0 / 107; float z = (float) (9.81 + g.nextGaussian() * 3); if (i % 700 == 350) { z = 9.81f + 40f; big++; }
                q.add(t + Math.round(e), (float) (g.nextGaussian() * 2), (float) (g.nextGaussian() * 2), z);
            }
            q.close();
        }
        long len = new java.io.File(a[0]).length(); check(len * 6 < 8_000_000L, "한 시간 8MB 안쪽 (" + len * 6 / 1000 + "KB)"); System.out.println("BIG " + big);
        if (fails > 0) System.exit(1);
    }
}
