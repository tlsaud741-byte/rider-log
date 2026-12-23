package kr.golmok.rider;

import com.sun.net.httpserver.HttpServer;
import java.io.*;
import java.net.*;
import java.nio.file.Files;
import java.util.*;

/** 3분짜리 TS 에서 필요한 부분만 받기: 시각(PCR)이 적힌 가짜 TS 를 만들어 구간이 맞는지, 서버가 일부만 받기를 모르거나 중간에 끊을 때도 괜찮은지 본다 */
public class TsCutTest {
    static int fails = 0;
    static void check(boolean ok, String name) { System.out.println((ok ? "PASS " : "FAIL ") + name); if (!ok) fails++; }

    /** ms 길이의 TS. 1초마다 묶음 수가 달라지고(장면마다 용량 다름), 40ms 마다 PCR, 다른 PID 의 가짜 PCR 도 섞는다. 묶음 안에 그 시각(ms)을 적어 둔다 */
    static byte[] ts(int sec, long t0, Random r) {
        ByteArrayOutputStream o = new ByteArrayOutputStream();
        for (int s = 0; s < sec; s++) {
            int per = 4 + r.nextInt(40); // 40ms 마다 묶음 수
            for (int k = 0; k < 25; k++) for (int i = 0; i < per; i++) {
                long ms = s * 1000L + k * 40L;
                byte[] p = new byte[188];
                Arrays.fill(p, (byte) 0xff);
                boolean other = i == 1 && k % 5 == 0;
                int pid = other ? 0x200 : 0x100;
                p[0] = 0x47; p[1] = (byte) (pid >> 8); p[2] = (byte) pid; p[3] = (byte) (i == 0 || other ? 0x30 : 0x10);
                if (i == 0 || other) {
                    long v = ((other ? 5_000_000L : t0) + ms * 90) & 0x1FFFFFFFFL;
                    p[4] = 7; p[5] = 0x10;
                    p[6] = (byte) (v >> 25); p[7] = (byte) (v >> 17); p[8] = (byte) (v >> 9); p[9] = (byte) (v >> 1); p[10] = (byte) ((v & 1) << 7);
                }
                for (int b = 0; b < 4; b++) p[20 + b] = (byte) (ms >> (8 * b));
                o.write(p, 0, 188);
            }
        }
        return o.toByteArray();
    }
    static long at(byte[] f, long off) { long v = 0; for (int b = 0; b < 4; b++) v |= (f[(int) off + 20 + b] & 0xffL) << (8 * b); return v; }
    static TsCut.Reader mem(byte[] f, long[] n) { return (from, len) -> { n[0] += len; return Arrays.copyOfRange(f, (int) from, (int) Math.min(f.length, from + len)); }; }

    static BlackboxHttp http(HttpServer s) {
        BlackboxHttp h = new BlackboxHttp("127.0.0.1", "http://127.0.0.1:" + s.getAddress().getPort(), u -> (HttpURLConnection) u.openConnection(Proxy.NO_PROXY));
        h.connectMs = 1500; h.readMs = 1500; h.saveDeadlineMs = 8000;
        for (BlackboxProto.Proto p : BlackboxProto.defaults()) if (p.id.equals("ait")) h.proto = p;
        return h;
    }

    public static void main(String[] a) throws Exception {
        Random r = new Random(7);
        boolean in = true, small = true, base = true;
        for (int i = 0; i < 60; i++) {
            long t0 = i % 3 == 0 ? 0x1FFFFFFFFL - 90L * 1000 * r.nextInt(170) : r.nextInt(1 << 30); // 셋 중 하나는 파일 중간에 시각이 0으로 돌아감
            byte[] f = ts(180, t0, r);
            long from = r.nextInt(150000), to = from + 1000 + r.nextInt(29000);
            long[] n = { 0 };
            TsCut.Plan p = TsCut.plan(mem(f, n), f.length, from, to);
            if (p == null) { in = false; System.out.println("null " + i + " " + from); continue; }
            long s = at(f, p.from), e = p.to >= f.length ? 180000 : at(f, p.to - 188);
            if (s > Math.max(0, from - 2000) || e < Math.min(to, 179960) || (p.to - p.from) % 188 != 0) { in = false; System.out.println("miss " + from + "-" + to + " got " + s + "-" + e); }
            if (Math.abs(p.baseMs - s) > 45) { base = false; System.out.println("base " + p.baseMs + " " + s); }
            if (s < from - 12000 || e > to + 12000) { small = false; System.out.println("big " + from + "-" + to + " got " + s + "-" + e); }
        }
        check(in, "아무 데나 60번: 필요한 구간이 늘 다 들어 있다 (앞 2초 여유 포함)");
        check(base, "받은 조각의 시작 시각이 맞다");
        check(small, "필요한 것보다 12초 넘게 더 받지 않는다");
        byte[] f = ts(180, 1000, r);
        long[] n = { 0 };
        check(TsCut.plan(mem(new byte[500000], n), 500000, 0, 30000) == null, "TS 가 아니면 null");
        TsCut.Plan late = TsCut.plan(mem(f, n), f.length, 200000, 230000);
        check(late != null && late.past && late.to == 0, "파일이 끝난 뒤 시각이면 받을 것이 없다고 알려 준다 (통째로 받지 않게)");
        byte[] jump = new byte[f.length * 2]; byte[] g = ts(180, 900_000_000L, r);
        System.arraycopy(f, 0, jump, 0, f.length); jump = Arrays.copyOf(jump, f.length + g.length); System.arraycopy(g, 0, jump, f.length, g.length);
        TsCut.plan(mem(jump, n), jump.length, 60000, 90000); // 시각이 중간에 뛰어도 멈추거나 터지지 않는다
        check(true, "시각이 뛰는 파일에서도 끝난다");

        // 서버: 일부만 받기를 앎 / 모름(200) / 큰 구간을 중간에 한 번 끊음
        File dir = Files.createTempDirectory("tscut").toFile();
        BlackboxProto.Entry en = new BlackboxProto.Entry();
        en.name = "REC_261220-201646-009699F.TS"; en.path = "/SD/DCIM/F/" + en.name; en.folder = "Normal";
        for (String mode : new String[] { "range", "plain", "cut" }) {
            long[] sent = { 0 }; int[] cuts = { 0 };
            HttpServer s = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
            s.createContext("/", x -> {
                String h = x.getRequestHeaders().getFirst("Range");
                if (mode.equals("plain") || h == null) { x.sendResponseHeaders(200, f.length); try (OutputStream o = x.getResponseBody()) { o.write(f); sent[0] += f.length; } catch (IOException ignored) { } return; }
                String[] q = h.substring(6).split("-");
                int from = Integer.parseInt(q[0]), to = Math.min(f.length - 1, Integer.parseInt(q[1])), len = to - from + 1;
                x.getResponseHeaders().add("CONTENT-RANGE", "bytes " + from + "-" + to + "/" + f.length);
                x.sendResponseHeaders(206, len);
                int give = mode.equals("cut") && len > 2_000_000 && cuts[0]++ == 0 ? len / 2 : len;
                try (OutputStream o = x.getResponseBody()) { o.write(f, from, give); sent[0] += give; } catch (IOException ignored) { }
            });
            s.start();
            BlackboxHttp h = http(s);
            BlackboxHttp.Part p = h.savePart(dir, en, 60000, 90000);
            if (mode.equals("plain")) {
                check(p == null && h.noRange, "일부만 받기를 모르는 블랙박스: null 로 알리고 다시 시도하지 않는다");
                File whole = h.saveEntry(dir, en);
                check(whole != null && whole.length() == f.length, "그때는 통째로 받아진다");
            } else {
                byte[] got = p == null ? new byte[0] : Files.readAllBytes(p.file.toPath());
                boolean same = p != null && got.length == p.bytes && got.length % 188 == 0 && at(got, 0) <= 58000 && at(got, got.length - 188) >= 90000;
                for (int i = 0; same && i + 188 < got.length; i += 188) same = got[i] == 0x47 && at(got, i) <= at(got, i + 188);
                check(same, "(" + mode + ") 60~90초가 든 조각을 빠짐없이 받았다");
                check(p != null && got.length < f.length / 3, "(" + mode + ") 통째의 1/3 보다 적게 받았다");
                if (mode.equals("cut")) check(cuts[0] >= 2 && h.log.toString().contains("이어 받기"), "중간에 끊기면 받은 데서부터 이어 받는다");
            }
            if (mode.equals("range")) { long b0 = sent[0]; BlackboxHttp.Part none = h.savePart(dir, en, 190000, 220000); check(none != null && none.past && none.file == null && sent[0] - b0 < 2_000_000, "끝난 뒤 시각이면 조금만 읽어 보고 그만둔다"); }
            s.stop(0);
        }

        // 블랙박스 시계 읽기
        check("2026-12-23 00:43:20".equals(BlackboxProto.clockText("0\nOK\nCamera.Preview.MJPEG.TimeStamp.year=2026\nCamera.Preview.MJPEG.TimeStamp.month=12\nCamera.Preview.MJPEG.TimeStamp.day=23\nCamera.Preview.MJPEG.TimeStamp.hour=0\nCamera.Preview.MJPEG.TimeStamp.minute=43\nCamera.Preview.MJPEG.TimeStamp.second=20\n")), "시계 대답(여섯 줄)을 읽는다");
        check("2022-07-20 21:12:49".equals(BlackboxProto.clockText("0\nOK\nCamera.TimeDate=2022/7/20 21/12/49\n")), "시계 대답(한 줄)을 읽는다");
        check(BlackboxProto.clockText("703\nUnknown CGI-PARAM") == null && BlackboxProto.clockText("Camera.Preview.MJPEG.TimeStamp.year=2026") == null && BlackboxProto.clockText(null) == null, "모르는 대답이면 시계를 지어내지 않는다");
        System.exit(fails == 0 ? 0 : 1);
    }
}
