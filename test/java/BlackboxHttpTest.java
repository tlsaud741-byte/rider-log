package kr.golmok.rider;

import com.sun.net.httpserver.HttpServer;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.List;

/** 가짜 블랙박스(대시캠) 서버를 이 컴퓨터에 띄우고 앱의 HTTP 부분(BlackboxHttp)을 붙여 본다. 정상과 고장 상황을 모두 흉내 낸다. */
public class BlackboxHttpTest {
    static int fails = 0;
    static void check(boolean ok, String name) { System.out.println((ok ? "PASS " : "FAIL ") + name); if (!ok) fails++; }
    static final String CLIP = "REC_261212-101010F.TS";

    static byte[] ts(int n) { byte[] b = new byte[n]; for (int i = 0; i < n; i += 188) b[i] = 0x47; return b; }
    static HttpServer server(int[] port) throws Exception { HttpServer s = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0); port[0] = s.getAddress().getPort(); return s; }
    static BlackboxHttp client(int port) {
        BlackboxHttp h = new BlackboxHttp("127.0.0.1", "http://127.0.0.1:" + port, u -> (HttpURLConnection) u.openConnection(Proxy.NO_PROXY));
        h.connectMs = 1000; h.readMs = 700; h.listDeadlineMs = 1500; h.saveDeadlineMs = 1500;
        return h;
    }
    static File tmp() throws Exception { return Files.createTempDirectory("bbfake").toFile(); }
    static int parts(File d) { String[] f = d.list((x, n) -> n.endsWith(".part")); return f == null ? 0 : f.length; }
    static void send(com.sun.net.httpserver.HttpExchange x, int code, byte[] body, String type) throws IOException {
        x.getResponseHeaders().add("Content-Type", type); x.sendResponseHeaders(code, body.length == 0 ? -1 : body.length);
        if (body.length > 0) try (OutputStream o = x.getResponseBody()) { o.write(body); } else x.close();
    }

    public static void main(String[] a) throws Exception {
        int[] p = new int[1];
        // 1) 정상 카메라: 목록 + 영상
        { HttpServer s = server(p);
          s.createContext("/cgi-bin/Config.cgi", x -> { String q = x.getRequestURI().getQuery(); String body = q.contains("property=GSR") ? "<html>GSR_261212-101020F.TS\n</html>" : "<html><body>\nREC_261212-101010F.TS\nREC_261212-101010R.TS\nREC_261212-101010F.TS\n</body></html>"; send(x, 200, body.getBytes(StandardCharsets.UTF_8), "text/html"); });
          s.createContext("/Normal/", x -> send(x, 200, ts(300000), "video/mp2t"));
          s.start(); BlackboxHttp h = client(p[0]); File d = tmp();
          BlackboxHttp.Got g = h.get("http://127.0.0.1:" + p[0] + "/cgi-bin/Config.cgi?action=dir&property=Normal&format=all");
          List<String> n = BlackboxHttp.clipNames(g.body);
          check(g.code == 200 && n.size() == 2 && n.get(0).equals(CLIP), "정상: 목록을 읽고 중복 없이 영상 이름 2개");
          File f = h.saveOne(d, CLIP, "Normal");
          check(f != null && f.length() == 300000 && parts(d) == 0, "정상: 영상 저장");
          File f2 = h.saveOne(d, CLIP, "Normal");
          check(f2 != null && !f2.equals(f) && f2.length() == 300000, "정상: 같은 이름이 있으면 덮어쓰지 않고 새 이름");
          s.stop(0); }
        // 2) 첫 두 주소는 404, 세 번째 주소(다운로드 명령)만 됨
        { HttpServer s = server(p);
          s.createContext("/", x -> { if (x.getRequestURI().getPath().startsWith("/cgi-bin/")) send(x, 200, ts(5000), "video/mp2t"); else send(x, 404, new byte[0], "text/plain"); });
          s.start(); File d = tmp(); File f = client(p[0]).saveOne(d, CLIP, "Normal");
          check(f != null && f.length() == 5000, "다른 주소 방식: 앞 두 주소가 404여도 세 번째로 받음"); s.stop(0); }
        // 3) 목록이 이상함: HTML 오류 페이지, 영상 이름 없음
        { HttpServer s = server(p);
          s.createContext("/", x -> send(x, 200, "<html>Welcome</html>".getBytes(), "text/html")); s.start();
          BlackboxHttp.Got g = client(p[0]).get("http://127.0.0.1:" + p[0] + "/x");
          check(BlackboxHttp.clipNames(g.body).isEmpty(), "엉뚱한 목록: 영상 이름 0개 (앱이 '목록에 없어요'로 알림)"); s.stop(0); }
        // 4) 서버 오류 500
        { HttpServer s = server(p);
          s.createContext("/", x -> send(x, 500, "boom".getBytes(), "text/plain")); s.start();
          BlackboxHttp.Got g = client(p[0]).get("http://127.0.0.1:" + p[0] + "/x");
          check(g.code == 500 && g.body.equals("boom"), "500 오류: 코드와 본문을 돌려줌");
          check(client(p[0]).saveOne(tmp(), CLIP, "Normal") == null, "500 오류: 영상은 받지 않음"); s.stop(0); }
        // 5) 응답이 없음 (연결은 되는데 말이 없다)
        { ServerSocket ss = new ServerSocket(0, 5, InetAddress.getByName("127.0.0.1")); Thread t = new Thread(() -> { try { while (true) { Socket c = ss.accept(); Thread.sleep(60000); c.close(); } } catch (Exception e) { } }); t.setDaemon(true); t.start();
          long t0 = System.currentTimeMillis(); boolean threw = false;
          try { client(ss.getLocalPort()).get("http://127.0.0.1:" + ss.getLocalPort() + "/x"); } catch (Exception e) { threw = true; }
          check(threw && System.currentTimeMillis() - t0 < 4000, "응답 없음: 몇 초 안에 포기하고 예외");
          t0 = System.currentTimeMillis(); File d = tmp();
          check(client(ss.getLocalPort()).saveOne(d, CLIP, "Normal") == null && System.currentTimeMillis() - t0 < 8000 && parts(d) == 0, "응답 없음: 영상 받기도 포기, 찌꺼기 없음"); ss.close(); }
        // 6) 연결 거부 (블랙박스 꺼짐)
        { ServerSocket ss = new ServerSocket(0, 1, InetAddress.getByName("127.0.0.1")); int port = ss.getLocalPort(); ss.close(); boolean threw = false;
          try { client(port).get("http://127.0.0.1:" + port + "/x"); } catch (Exception e) { threw = true; }
          check(threw && client(port).saveOne(tmp(), CLIP, "Normal") == null, "연결 거부: 예외, 영상 null"); }
        // 7) 받는 도중 끊김 (길이를 알려 놓고 일부만 보내고 닫음)
        { ServerSocket ss = new ServerSocket(0, 5, InetAddress.getByName("127.0.0.1")); Thread t = new Thread(() -> { try { while (true) { Socket c = ss.accept(); drain(c); OutputStream o = c.getOutputStream(); o.write("HTTP/1.1 200 OK\r\nContent-Type: video/mp2t\r\nContent-Length: 5000000\r\nConnection: close\r\n\r\n".getBytes()); o.write(ts(1000000)); o.flush(); c.close(); } } catch (Exception e) { } }); t.setDaemon(true); t.start();
          File d = tmp(); File f = client(ss.getLocalPort()).saveOne(d, CLIP, "Normal");
          check(f == null && parts(d) == 0 && d.list().length == 0, "받는 중 끊김(길이 알림): 반쪽 영상을 저장하지 않고 찌꺼기도 지움"); ss.close(); }
        // 8) 받는 도중 끊김 (분할 전송, 마지막 조각 없이 닫음)
        { ServerSocket ss = new ServerSocket(0, 5, InetAddress.getByName("127.0.0.1")); Thread t = new Thread(() -> { try { while (true) { Socket c = ss.accept(); drain(c); OutputStream o = c.getOutputStream(); o.write("HTTP/1.1 200 OK\r\nContent-Type: video/mp2t\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n".getBytes()); byte[] b = ts(100000); o.write((Integer.toHexString(b.length) + "\r\n").getBytes()); o.write(b); o.write("\r\n".getBytes()); o.flush(); c.close(); } } catch (Exception e) { } }); t.setDaemon(true); t.start();
          File d = tmp(); File f = client(ss.getLocalPort()).saveOne(d, CLIP, "Normal");
          check(f == null && d.list().length == 0, "받는 중 끊김(분할 전송): 저장하지 않음"); ss.close(); }
        // 9) 아주 느림 (조금씩 흘림): 전체 시간 제한에 걸려 포기
        { ServerSocket ss = new ServerSocket(0, 5, InetAddress.getByName("127.0.0.1")); Thread t = new Thread(() -> { try { while (true) { Socket c = ss.accept(); new Thread(() -> { try { drain(c); OutputStream o = c.getOutputStream(); o.write("HTTP/1.1 200 OK\r\nContent-Type: video/mp2t\r\nContent-Length: 90000000\r\n\r\n".getBytes()); o.write(ts(2000)); o.flush(); for (int i = 0; i < 400; i++) { o.write(0x47); o.flush(); Thread.sleep(100); } c.close(); } catch (Exception e) { } }).start(); } } catch (Exception e) { } }); t.setDaemon(true); t.start();
          File d = tmp(); long t0 = System.currentTimeMillis(); File f = client(ss.getLocalPort()).saveOne(d, CLIP, "Normal");
          long took = System.currentTimeMillis() - t0;
          check(f == null && took < 12000 && parts(d) == 0, "아주 느린 전송: 제한 시간 안에 포기 (" + took + "ms)"); ss.close(); }
        // 10) 영상이라며 HTML 을 줌 / 너무 작음 / 리다이렉트
        { HttpServer s = server(p);
          s.createContext("/", x -> { String path = x.getRequestURI().getPath();
              if (path.contains("REC_261212-101010F")) send(x, 200, "<html>login</html>".getBytes(), "text/html");
              else if (path.contains("REC_261212-101011F")) send(x, 200, ts(300), "video/mp2t");
              else { x.getResponseHeaders().add("Location", "http://example.com/x"); x.sendResponseHeaders(302, -1); x.close(); } });
          s.start(); BlackboxHttp h = client(p[0]);
          check(h.saveOne(tmp(), CLIP, "Normal") == null, "영상 자리에 HTML: 저장하지 않음");
          check(h.saveOne(tmp(), "REC_261212-101011F.TS", "Normal") == null, "1KB도 안 되는 영상: 저장하지 않음");
          check(h.saveOne(tmp(), "REC_261212-101012F.TS", "Normal") == null, "리다이렉트: 따라가지 않음"); s.stop(0); }
        // 11) 허용 안 된 주소
        { BlackboxHttp h = client(1); boolean threw = false;
          try { h.get("http://example.com/x"); } catch (IllegalArgumentException e) { threw = true; }
          check(threw && !h.trySave("http://example.com/a.ts", new File(tmp(), "a.ts")) && !h.trySave("https://127.0.0.1:1/a.ts", new File(tmp(), "a.ts")), "남의 주소·https 는 거절"); }
        // 12) 쓰레기 입력
        { check(BlackboxHttp.clipNames(null).isEmpty() && BlackboxHttp.clipNames("").isEmpty() && !BlackboxHttp.mediaHead(new byte[0], 0), "빈 입력에 안 터짐");
          check(BlackboxHttp.clipNames("REC_261212-101010F.TS.bak xREC_261212-101010F.TS").size() == 1, "이름 모양만 뽑음 (주변 글자 무시)"); }
        System.exit(fails == 0 ? 0 : 1);
    }
    static void drain(Socket c) throws IOException { InputStream in = c.getInputStream(); byte[] b = new byte[4096]; StringBuilder sb = new StringBuilder(); while (!sb.toString().contains("\r\n\r\n")) { int n = in.read(b); if (n < 0) break; sb.append(new String(b, 0, n)); } }
}
