package kr.golmok.rider;

/** 운행 상태 적기·읽기와 쉰 시간 계산. node test/recstate.test.js 가 javac 로 돌린다. */
public class RecStateTest {
    static int fails = 0;
    static void check(boolean ok, String name) { System.out.println((ok ? "PASS " : "FAIL ") + name); if (!ok) fails++; }

    public static void main(String[] a) {
        final long M = 60_000L, T = 1_797_900_000_000L;
        RecState s = new RecState();
        s.trip = 77; s.t0 = T; s.dist = 12345.67; s.pts = 900; s.bumps = 3; s.sens = 22f; s.raw = false;
        check(s.activeMs(T + 10 * M) == 10 * M, "쉬지 않으면 지난 시간 그대로");
        s.pause(T + 10 * M); s.pause(T + 12 * M); // 두 번 눌려도 처음 시각
        check(s.paused() && s.activeMs(T + 40 * M) == 10 * M, "쉬는 동안 시간이 멈춤");
        s.resume(T + 40 * M); s.resume(T + 41 * M);
        check(!s.paused() && s.pausedMs == 30 * M && s.activeMs(T + 50 * M) == 20 * M, "다시 시작하면 이어서 셈");
        s.pause(T + 60 * M);
        RecState r = RecState.read(s.write(T + 61 * M));
        check(r != null && r.trip == 77 && r.t0 == T && Math.abs(r.dist - 12345.7) < 0.01 && r.pts == 900 && r.bumps == 3 && r.sens == 22f && !r.raw, "적고 읽으면 거리·시각·설정이 같음");
        check(r != null && r.paused() && r.pauseAt == T + 60 * M && r.activeMs(T + 90 * M) == 30 * M, "쉬는 중에 꺼져도 쉬는 중으로 돌아옴");
        r.resume(T + 90 * M);
        check(r.pausesJson().equals("[[" + (T + 10 * M) + "," + (T + 40 * M) + "],[" + (T + 60 * M) + "," + (T + 90 * M) + "]]"), "쉰 구간 목록 " + r.pausesJson());
        check(new RecState().pausesJson().equals("[]"), "안 쉬었으면 빈 목록");
        RecState w = new RecState(); w.trip = 1; w.t0 = T; w.write(T);
        check(w.fresh(T + 59 * M) && !w.fresh(T + 61 * M), "한 시간 넘게 꺼져 있던 운행은 잇지 않음");
        w.pause(T); check(w.fresh(T + 5 * 60 * M) && !w.fresh(T + 7 * 60 * M), "쉬는 중이었으면 6시간까지");
        boolean bad = true;
        for (String x : new String[]{ null, "", "1;2;3", "2;" + s.write(T).substring(2), s.write(T) + ";x", "1;0;0;0;0;0;0;12;1;0;0;", "1;5;5;5;NaN;0;0;12;1;0;0;", "1;5;5;5;1;0;0;12;1;0;0;<b>" }) bad &= RecState.read(x) == null;
        check(bad, "깨진 줄은 읽지 않음");
        if (fails > 0) System.exit(1);
    }
}
