package kr.golmok.rider;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.*;
import java.net.URLDecoder;

/**
 * 칩 회사별 가짜 블랙박스 서버를 띄우고, 앱이 '차례로 두드려 보기'로 맞는 방식을 고르고 목록을 읽고 영상을 받는지 본다.
 * 진짜 기기의 대답 모양은 공개된 자료를 보고 흉내 낸 것이다 (AIT·노바텍은 공개 예시와 같은 모양, 나머지는 확인 전).
 */
public class BlackboxProtoTest {
    static int fails = 0;
    static void check(boolean ok, String name) { System.out.println((ok ? "PASS " : "FAIL ") + name); if (!ok) fails++; }
    static byte[] vid(int n) { byte[] b = new byte[n]; b[0] = 0; b[1] = 0; b[2] = 0; b[3] = 0x18; b[4] = 'f'; b[5] = 't'; b[6] = 'y'; b[7] = 'p'; return b; }
    static void send(HttpExchange x, int code, byte[] body, String type) throws IOException {
        x.getResponseHeaders().add("Content-Type", type); x.sendResponseHeaders(code, body.length == 0 ? -1 : body.length);
        if (body.length > 0) try (OutputStream o = x.getResponseBody()) { o.write(body); } else x.close();
    }
    static void text(HttpExchange x, int code, String s) throws IOException { send(x, code, s.getBytes(StandardCharsets.UTF_8), "text/plain"); }
    static Map<String, String> q(HttpExchange x) {
        Map<String, String> m = new HashMap<>(); String s = x.getRequestURI().getRawQuery(); if (s == null) return m;
        for (String kv : s.split("&")) { int i = kv.indexOf('='); m.put(i < 0 ? kv : kv.substring(0, i), i < 0 ? "" : kv.substring(i + 1)); }
        return m;
    }

    /** 가짜 서버: 경로 → 영상, 그 밖은 목록 처리기 */
    static HttpServer fake(Set<String> videos, Map<String, Integer> hits, Fn list) throws Exception {
        HttpServer s = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        s.createContext("/", x -> {
            String path = x.getRequestURI().getPath();
            hits.merge(path, 1, Integer::sum);
            if (videos.contains(path)) { send(x, 200, vid(4000), "video/mp4"); return; }
            list.handle(x);
        });
        s.start();
        return s;
    }
    interface Fn { void handle(HttpExchange x) throws IOException; }

    static String aitXml(String prop, List<String> paths) {
        StringBuilder b = new StringBuilder("<?xml version=\"1.0\" encoding=\"UTF-8\" ?>\n<" + prop + ">\n");
        for (String p : paths) {
            String n = p.substring(p.lastIndexOf('/') + 1);
            String t = "20" + n.substring(4, 6) + "-" + n.substring(6, 8) + "-" + n.substring(8, 10) + " " + n.substring(11, 13) + ":" + n.substring(13, 15) + ":" + n.substring(15, 17);
            b.append("<file>\n\t<name>").append(p).append("</name>\n\t<format size=\"1920x1080\" fps=\"25\" time=\"60.0\">MOV</format>\n\t<size>4000</size>\n\t<attr>RW</attr>\n\t<time>").append(t).append("</time>\n</file>\n");
        }
        return b.append("</").append(prop).append(">\n").toString();
    }

    /** 폰이 이미 붙어 있는 와이파이를 그대로 써도 되는지 */
    static void reuse() {
        List<String> h = BlackboxProto.SSID_HINTS, bb = Arrays.asList("192.72.1.100", ""), home = Arrays.asList("192.168.0.12", "192.168.0.1");
        check(BlackboxProto.reuseWifi("MotoDV_D7", bb, "", h), "붙어 있는 MotoDV_D7 은 그대로 쓴다");
        check(BlackboxProto.reuseWifi("", bb, "", h), "이름을 못 읽어도 192.72.1.x 면 블랙박스로 본다 (공유기 주소가 없어도)");
        check(!BlackboxProto.reuseWifi("우리집", home, "", h), "집 와이파이는 쓰지 않는다");
        check(!BlackboxProto.reuseWifi("", home, "", h), "이름 모를 공유기 와이파이는 쓰지 않는다");
        check(!BlackboxProto.reuseWifi("MotoDV_옆", bb, "MotoDV_D7", h), "내 것이 정해져 있으면 옆 라이더 블랙박스는 쓰지 않는다");
        check(BlackboxProto.reuseWifi("내카메라", home, "내카메라", h), "전에 붙었던 이름이면 주소가 흔해도 쓴다");
        check(!BlackboxProto.reuseWifi("", null, "", h), "아무것도 모르면 쓰지 않는다");
        check(BlackboxProto.needsPass("[WPA-PSK-CCMP][WPA2-PSK-CCMP][ESS]") && !BlackboxProto.needsPass("[ESS]") && !BlackboxProto.needsPass(null), "비밀번호가 필요한 와이파이 구별");
    }

    static BlackboxProto.Proto at(BlackboxProto.Proto p, int port) { return p.at(p.id, "127.0.0.1", port); }
    static BlackboxProto.Proto def(String id) { for (BlackboxProto.Proto p : BlackboxProto.defaults()) if (p.id.equals(id)) return p; throw new RuntimeException(id); }
    static int deadPort() throws Exception { ServerSocket ss = new ServerSocket(0, 1, InetAddress.getByName("127.0.0.1")); int p = ss.getLocalPort(); ss.close(); return p; }
    static BlackboxHttp.Maker maker = p -> { BlackboxHttp h = new BlackboxHttp(p.host, p.base(), u -> (HttpURLConnection) u.openConnection(Proxy.NO_PROXY)); h.connectMs = 1500; h.readMs = 1500; h.listDeadlineMs = 3000; h.saveDeadlineMs = 3000; h.proto = p; return h; };

    /** 7가지 방식 모두를 순서대로 두되, 지금 시험하는 칩만 살아 있고 나머지 자리는 꺼진(연결 거부) 상태 */
    static List<BlackboxProto.Proto> lineup(String liveId, int livePort) throws Exception {
        List<BlackboxProto.Proto> out = new ArrayList<>();
        for (BlackboxProto.Proto p : BlackboxProto.defaults()) out.add(at(p, p.id.equals(liveId) ? livePort : deadPort()));
        return out;
    }

    static File tmp() throws Exception { return Files.createTempDirectory("bbproto").toFile(); }

    static BlackboxHttp.Scan run(String id, HttpServer s) throws Exception {
        List<BlackboxProto.Proto> order = lineup(id, s.getAddress().getPort());
        return BlackboxHttp.scan(order, maker, 1000, 1500);
    }
    static BlackboxHttp httpFor(BlackboxHttp.Scan sc) { return maker.make(sc.proto); }


    /** 앰바렐라 7878 가짜: 제어 포트 + 내용 포트 */
    static final class FakeAmba {
        final ServerSocket ctrl, data; final List<Integer> seen = Collections.synchronizedList(new ArrayList<>());
        final java.util.concurrent.BlockingQueue<Socket> dq = new java.util.concurrent.LinkedBlockingQueue<>();
        volatile boolean on = true;
        FakeAmba() throws Exception {
            ctrl = new ServerSocket(0, 5, InetAddress.getByName("127.0.0.1")); data = new ServerSocket(0, 5, InetAddress.getByName("127.0.0.1"));
            Thread a = new Thread(() -> { while (on) try { dq.add(data.accept()); } catch (IOException e) { return; } }); a.setDaemon(true); a.start();
            Thread c = new Thread(() -> { while (on) try { Socket s = ctrl.accept(); Thread t = new Thread(() -> serve(s)); t.setDaemon(true); t.start(); } catch (IOException e) { return; } }); c.setDaemon(true); c.start();
        }
        void serve(Socket s) {
            try (Socket so = s) {
                InputStream in = so.getInputStream(); OutputStream out = so.getOutputStream();
                StringBuilder b = new StringBuilder(); int depth = 0, ch;
                while ((ch = in.read()) >= 0) {
                    if (depth == 0 && ch != '{') continue;
                    b.append((char) ch); if (ch == '{') depth++; if (ch == '}' && --depth == 0) {
                        String m = b.toString(); b.setLength(0);
                        int id = Integer.parseInt(m.replaceAll("(?s).*\"msg_id\"\\s*:\\s*(\\d+).*", "$1")); seen.add(id);
                        String r;
                        if (id == 257) r = "{\"rval\":0,\"msg_id\":257,\"param\":7}";
                        else if (id == 1282) {
                            if (m.contains("/tmp/SD0/cont_rec")) r = "{\"rval\":0,\"msg_id\":1282,\"listing\":[{\"REC_0001.MP4\":\"5000 bytes|2026-12-12 10:10:10\"},{\"REC_0002.MP4\":\"5000 bytes|2026-12-12 10:11:10\"},{\"thumb.jpg\":\"10 bytes|2026-12-12 10:11:10\"}]}";
                            else if (m.contains("/tmp/SD0/evt_rec")) r = "{\"rval\":0,\"msg_id\":1282,\"listing\":[{\"EVT_0001.MP4\":\"5000 bytes|2026-12-12 10:11:10\"}]}";
                            else r = "{\"rval\":-26,\"msg_id\":1282}";
                        } else if (id == 1285) {
                            out.write("{\"msg_id\":7,\"type\":\"battery\",\"param\":\"90\"}".getBytes()); // 사이에 끼는 알림
                            out.write("{\"rval\":0,\"msg_id\":1285,\"size\":5000,\"rem_size\":0}".getBytes()); out.flush();
                            Socket d = dq.poll(3, java.util.concurrent.TimeUnit.SECONDS);
                            if (d != null) try (Socket dd = d) { dd.getOutputStream().write(vid(5000)); }
                            r = "{\"msg_id\":7,\"type\":\"get_file_complete\",\"param\":\"x|md5\"}";
                        } else r = "{\"rval\":0,\"msg_id\":" + id + "}";
                        out.write(r.getBytes(StandardCharsets.UTF_8)); out.flush();
                    }
                }
            } catch (Exception ignored) { }
        }
        void close() throws IOException { on = false; ctrl.close(); data.close(); }
    }

    public static void main(String[] a) throws Exception {
        reuse();
        // 1) AIT 계열 (MotoDV·Vsysto): 일반 20개(16개씩 쪽 넘김) + 이벤트 2개, .MOV, /SD/DCIM/F|R/
        { List<String> normal = new ArrayList<>(), event = new ArrayList<>();
          for (int i = 0; i < 20; i++) normal.add(String.format("/SD/DCIM/%s/REC_261212-10%02d00%s.MOV", i % 2 == 0 ? "F" : "R", i / 2, i % 2 == 0 ? "F" : "R"));
          event.add("/SD/DCIM/E/EMR_261212-100530F.MOV"); event.add("/SD/DCIM/E/EMR_261212-100530R.MOV");
          Set<String> vids = new HashSet<>(normal); vids.addAll(event);
          Map<String, Integer> hits = new HashMap<>();
          HttpServer s = fake(vids, hits, x -> {
              if (!x.getRequestURI().getPath().equals("/cgi-bin/Config.cgi")) { text(x, 404, "no"); return; }
              Map<String, String> m = q(x); String prop = m.get("property");
              int from = Integer.parseInt(m.getOrDefault("from", "0")), count = Integer.parseInt(m.getOrDefault("count", "16"));
              List<String> src = "Normal".equals(prop) ? normal : "Event".equals(prop) ? event : null;
              if (src == null) { text(x, 404, "bad property"); return; }
              List<String> page = src.subList(Math.min(from, src.size()), Math.min(from + count, src.size()));
              send(x, 200, aitXml(prop, page).getBytes(StandardCharsets.UTF_8), "text/xml");
          });
          BlackboxHttp.Scan sc = run("ait", s);
          check(sc.proto != null && sc.proto.id.equals("ait"), "AIT: 첫 번째로 두드려 맞춤");
          long ev = sc.files.stream().filter(e -> e.folder.equals("GSR")).count();
          check(sc.files.size() == 22 && ev == 2, "AIT: 쪽 넘겨 일반 20 + 이벤트 2 = 22개 (" + sc.files.size() + ", 이벤트 " + ev + ")");
          BlackboxProto.Entry e0 = sc.files.get(0);
          check("/SD/DCIM/F/REC_261212-100000F.MOV".equals(e0.path) && "2026-12-12 10:00:00".equals(e0.time) && e0.size == 4000, "AIT: 경로·시각·크기를 읽음");
          File f = httpFor(sc).saveEntry(tmp(), e0);
          check(f != null && f.length() == 4000 && f.getName().equals("REC_261212-100000F.MOV"), "AIT: 경로 그대로 영상 받음 (.MOV)");
          s.stop(0); }
        // 2) 노바텍 계열 (상태가 있는 가짜): 3015 는 재생 모드(3001 par=2)에서만, 녹화는 2001 로 멈추고 켬
        { String xml = "<?xml version=\"1.0\" encoding=\"UTF-8\" ?>\n<LIST>\n<ALLFile><File>\n<NAME>2026_1212_101010_001F.MP4</NAME>\n<FPATH>A:\\Novatek\\Movie\\2026_1212_101010_001F.MP4</FPATH>\n<SIZE>4000</SIZE>\n<TIMECODE>1234</TIMECODE>\n<TIME>2026/12/12 10:11:10</TIME>\n<ATTR>32</ATTR></File>\n</ALLFile>\n<ALLFile><File>\n<NAME>2026_1212_101110_002F.MP4</NAME>\n<FPATH>A:\\Novatek\\Movie\\RO\\2026_1212_101110_002F.MP4</FPATH>\n<SIZE>4000</SIZE>\n<TIME>2026/12/12 10:12:10</TIME>\n<ATTR>33</ATTR></File>\n</ALLFile>\n<ALLFile><File>\n<NAME>2026_1212_101010_001F.JPG</NAME>\n<FPATH>A:\\Novatek\\Photo\\2026_1212_101010_001F.JPG</FPATH>\n</File></ALLFile>\n</LIST>\n";
          Set<String> vids = new HashSet<>(Arrays.asList("/Novatek/Movie/2026_1212_101010_001F.MP4", "/Novatek/Movie/RO/2026_1212_101110_002F.MP4"));
          boolean[] rec = { true }; int[] mode = { 0 }; List<String> seq = new ArrayList<>(); String[] clk = new String[2];
          HttpServer s = fake(vids, new HashMap<>(), x -> {
              Map<String, String> m = q(x); String cmd = m.get("cmd"); seq.add(cmd + (m.containsKey("par") ? "/" + m.get("par") : ""));
              String st = "0";
              if ("2001".equals(cmd)) rec[0] = "1".equals(m.get("par"));
              else if ("3001".equals(cmd)) mode[0] = Integer.parseInt(m.getOrDefault("par", "0"));
              else if ("3015".equals(cmd)) { if (mode[0] == 2 && !rec[0]) { send(x, 200, xml.getBytes(StandardCharsets.UTF_8), "text/xml"); return; } st = "-22"; }
              else if ("3005".equals(cmd)) clk[0] = URLDecoder.decode(m.getOrDefault("str", ""), "UTF-8");
              else if ("3006".equals(cmd)) clk[1] = URLDecoder.decode(m.getOrDefault("str", ""), "UTF-8");
              else if ("3014".equals(cmd)) st = rec[0] && mode[0] == 0 ? "0" : "-1";
              else if (!"3016".equals(cmd)) { text(x, 404, "no"); return; }
              send(x, 200, ("<?xml version=\"1.0\" encoding=\"UTF-8\" ?>\n<Function>\n<Cmd>" + cmd + "</Cmd>\n<Status>" + st + "</Status>\n</Function>").getBytes(), "text/xml");
          });
          BlackboxHttp.Scan sc = run("novatek", s);
          check(sc.proto != null && sc.proto.id.equals("novatek") && sc.tried.get(0).startsWith("ait") && sc.stopped && !rec[0], "노바텍: AIT 실패 뒤 맞춤, 녹화 멈춤 " + sc.tried);
          check(seq.subList(0, 4).equals(Arrays.asList("3016", "2001/0", "3001/2", "3015")), "노바텍: 3016 → 2001 par=0 → 3001 par=2 → 3015 순서 " + seq);
          check(sc.files.size() == 2 && sc.files.get(1).folder.equals("GSR") && sc.files.get(0).path.equals("/Novatek/Movie/2026_1212_101010_001F.MP4"), "노바텍: 영상 2개(사진 뺌), RO 폴더 = 이벤트, A:\\ 경로를 주소로 바꿈");
          File f = httpFor(sc).saveEntry(tmp(), sc.files.get(1));
          check(f != null && f.length() == 4000, "노바텍: 이벤트 영상 받음");
          BlackboxHttp.Resume r = BlackboxHttp.resume(httpFor(sc), sc.proto, sc.stopped, "2026-12-16", "10:20:30");
          int n = seq.size();
          check(r.ok && rec[0] && mode[0] == 0 && seq.subList(n - 5, n).equals(Arrays.asList("3005", "3006", "3001/0", "2001/1", "3014")), "노바텍: 시계(3005→3006) → 3001 par=0 → 2001 par=1 → 3014 확인 " + seq.subList(n - 5, n));
          check("2026-12-16".equals(clk[0]) && "10:20:30".equals(clk[1]), "노바텍: 시계를 폰 시각으로 맞춤");
          s.stop(0); }
        // 2b) 노바텍: 녹화 재개가 안 되면(2001 오류) 실패로 알림 (화면이 크게 알림)
        { HttpServer s = fake(new HashSet<>(), new HashMap<>(), x -> { String cmd = q(x).get("cmd"); String st = "2001".equals(cmd) && "1".equals(q(x).get("par")) ? "-5" : "0";
              send(x, 200, ("<Function><Cmd>" + cmd + "</Cmd><Status>" + st + "</Status></Function>").getBytes(), "text/xml"); });
          BlackboxHttp.Scan sc = run("novatek", s);
          BlackboxHttp.Resume r = BlackboxHttp.resume(httpFor(sc), sc.proto, sc.stopped, null, null);
          check(sc.stopped && !r.ok, "노바텍: 녹화 재개 실패를 알아챔 " + r.log);
          s.stop(0); }
        // 3) 하이실리콘·고케 계열: 녹화 중엔 목록이 -2222 → stop 뒤 다시, 끝나면 start + getworkstate
        { boolean[] rec = { true }; List<String> seq = new ArrayList<>();
          String body = "sd//norm/2026_1212_101010_0001.MP4;sd//norm/2026_1212_101110_0002.MP4;";
          String emr = "sd//emr/2026_1212_101040_0003.MP4;";
          Set<String> vids = new HashSet<>(Arrays.asList("/sd/norm/2026_1212_101010_0001.MP4", "/sd/emr/2026_1212_101040_0003.MP4"));
          HttpServer s = fake(vids, new HashMap<>(), x -> {
              String path = x.getRequestURI().getPath(); Map<String, String> m = q(x);
              String name = path.substring(path.lastIndexOf('/') + 1); seq.add(name + (m.containsKey("-cmd") ? "/" + m.get("-cmd") : ""));
              if (name.equals("getworkstate.cgi")) { text(x, 200, "var workstate=\"" + (rec[0] ? "NORM_REC" : "IDLE") + "\";\nSvrFuncResult=\"0\""); return; }
              if (name.equals("workmodecmd.cgi")) { rec[0] = "start".equals(m.get("-cmd")); text(x, 200, "SvrFuncResult=\"0\""); return; }
              if (name.equals("getdirfilelist.cgi")) {
                  if (rec[0]) { text(x, 200, "SvrFuncResult=\"-2222\""); return; }
                  String d = m.get("-dir"); text(x, 200, "norm".equals(d) ? body : "emr".equals(d) ? emr : "SvrFuncResult=\"-1\""); return;
              }
              text(x, 404, "no"); });
          BlackboxHttp.Scan sc = run("hisi", s);
          check(sc.proto != null && sc.proto.id.equals("hisi") && sc.stopped && sc.files.size() == 3 && sc.files.get(2).folder.equals("GSR"), "하이실리콘: -2222 거절 → 녹화 멈추고 다시 읽어 3개, emr = 이벤트 " + seq);
          check(httpFor(sc).saveEntry(tmp(), sc.files.get(0)) != null, "하이실리콘: 영상 받음");
          BlackboxHttp.Resume r = BlackboxHttp.resume(httpFor(sc), sc.proto, sc.stopped, "2026-12-16", "10:00:00");
          check(r.ok && rec[0] && seq.get(seq.size() - 1).equals("getworkstate.cgi") && seq.get(seq.size() - 2).equals("workmodecmd.cgi/start"), "하이실리콘: -cmd=start 뒤 getworkstate 로 확인 " + seq);
          s.stop(0); }
        // 3b) 하이실리콘: 녹화 중이 아니면 멈추지 않고 바로 읽음 (재개할 것도 없음)
        { HttpServer s = fake(new HashSet<>(), new HashMap<>(), x -> { String path = x.getRequestURI().getPath();
              if (path.endsWith("getworkstate.cgi")) text(x, 200, "SvrFuncResult=\"0\""); else if (path.endsWith("getdirfilelist.cgi")) text(x, 200, "sd//norm/2026_1212_101010_0001.MP4;"); else text(x, 404, "no"); });
          BlackboxHttp.Scan sc = run("hisi", s);
          check(sc.proto != null && !sc.stopped && sc.files.size() == 2 - 1, "하이실리콘: 녹화 중이 아니면 멈추지 않음");
          check(BlackboxHttp.resume(httpFor(sc), sc.proto, sc.stopped, null, null).ok, "하이실리콘: 멈춘 적 없으면 재개도 안 함");
          s.stop(0); }
        // 3c) 하이실리콘을 와이파이 공유기 주소로도 시도 (주소가 허용 목록에 있을 때만)
        { List<BlackboxProto.Proto> w = BlackboxProto.withGateway(BlackboxProto.defaults(), "192.168.169.1", Arrays.asList("192.168.169.1"));
          check(w.get(0).id.equals("hisigw") && w.get(0).host.equals("192.168.169.1") && w.get(0).stops(), "하이실리콘: 공유기 주소 192.168.169.1 로도 시도");
          check(BlackboxProto.withGateway(BlackboxProto.defaults(), "10.9.9.9", Arrays.asList("192.168.169.1")).size() == BlackboxProto.defaults().size(), "허용 안 된 공유기 주소는 시도 안 함"); }
        // 4) 이즈 계열: JSON
        { String js = "{\"result\":0,\"info\":[{\"folder\":\"loop\",\"count\":2,\"files\":[{\"name\":\"/mnt/card/video_front/20261212_101010_f.ts\",\"duration\":60,\"size\":4000,\"createtime\":1765501810,\"type\":2},{\"name\":\"/mnt/card/video_back/20261212_101010_r.ts\",\"size\":4000}]}]}";
          Set<String> vids = new HashSet<>(Arrays.asList("/mnt/card/video_front/20261212_101010_f.ts"));
          HttpServer s = fake(vids, new HashMap<>(), x -> { String f = q(x).get("folder"); if ("loop".equals(f)) text(x, 200, js); else text(x, 200, "{\"result\":0,\"info\":[]}"); });
          BlackboxHttp.Scan sc = run("yizhi", s);
          check(sc.proto != null && sc.proto.id.equals("yizhi") && sc.files.size() == 2, "이즈: 맞춤, 2개 " + sc.tried);
          check(httpFor(sc).saveEntry(tmp(), sc.files.get(0)) != null, "이즈: 영상 받음");
          s.stop(0); }
        // 5) 앰바렐라 계열: 웹 폴더 목록 (상대 주소)
        { String html = "<html><head><title>Index of /DCIM/</title></head><body><a href=\"../\">../</a><a href=\"100MEDIA/\">100MEDIA/</a><a href=\"20261212_101010_F.MP4\">20261212_101010_F.MP4</a><a href=\"thumb.jpg\">t</a></body></html>";
          Set<String> vids = new HashSet<>(Arrays.asList("/DCIM/20261212_101010_F.MP4"));
          HttpServer s = fake(vids, new HashMap<>(), x -> { if (x.getRequestURI().getPath().equals("/DCIM/")) send(x, 200, html.getBytes(StandardCharsets.UTF_8), "text/html"); else text(x, 404, "no"); });
          BlackboxHttp.Scan sc = run("amba", s);
          check(sc.proto != null && sc.proto.id.equals("amba") && sc.files.size() == 1 && sc.files.get(0).path.equals("/DCIM/20261212_101010_F.MP4"), "앰바렐라: 웹 폴더 목록의 상대 주소를 풀어 1개 (../ 와 사진은 뺌)");
          check(httpFor(sc).saveEntry(tmp(), sc.files.get(0)) != null, "앰바렐라: 영상 받음");
          s.stop(0); }
        // 6) 영상이 하나도 없는 AIT 블랙박스: 빈 목록이어도 AIT 로 알아봄
        { HttpServer s = fake(new HashSet<>(), new HashMap<>(), x -> send(x, 200, "<?xml version=\"1.0\"?>\n<DCIM>\n<amount>0</amount>\n</DCIM>".getBytes(), "text/xml"));
          BlackboxHttp.Scan sc = run("ait", s);
          check(sc.proto != null && sc.proto.id.equals("ait") && sc.files.isEmpty(), "빈 블랙박스: 방식은 맞추고 영상 0개");
          s.stop(0); }
        // 7) 아무도 대답 안 함 (모르는 블랙박스): 빨리 포기
        { List<BlackboxProto.Proto> order = new ArrayList<>(); for (BlackboxProto.Proto p : BlackboxProto.defaults()) order.add(at(p, deadPort()));
          long t0 = System.currentTimeMillis(); BlackboxHttp.Scan sc = BlackboxHttp.scan(order, maker, 1000, 1500);
          check(sc.proto == null && sc.tried.size() == order.size() && System.currentTimeMillis() - t0 < 10000, "모르는 블랙박스: " + order.size() + "가지 모두 시도 후 포기 (" + (System.currentTimeMillis() - t0) + "ms)"); }
        // 8) 엉뚱한 대답 (로그인 화면) 은 그 방식으로 보지 않음
        { HttpServer s = fake(new HashSet<>(), new HashMap<>(), x -> send(x, 200, "<html>Welcome. Please log in.</html>".getBytes(), "text/html"));
          List<BlackboxProto.Proto> order = new ArrayList<>(); for (BlackboxProto.Proto p : BlackboxProto.defaults()) if (!p.id.equals("amba") && !p.id.equals("web1")) order.add(at(p, s.getAddress().getPort()));
          BlackboxHttp.Scan sc = BlackboxHttp.scan(order, maker, 1000, 1500);
          check(sc.proto == null, "로그인 화면 같은 엉뚱한 대답: 어떤 방식으로도 보지 않음 " + sc.tried);
          s.stop(0); }
        // 9) 영상 이름은 맞지만 이상한 경로 (.. 로 위로 가기, 남의 주소)
        { check(BlackboxProto.cleanPath("../../etc/passwd.mp4") == null, "위 폴더로 가는 경로(..) 거절");
          check("/a.mp4".equals(BlackboxProto.cleanPath("http://evil.example/a.mp4")), "남의 주소가 섞여도 경로만 쓰고 주소는 블랙박스 것");
          check("/x/y.MP4".equals(BlackboxProto.cleanPath("A:\\x\\y.MP4")), "윈도식 경로 A:\\x\\y.MP4 → /x/y.MP4");
          check(BlackboxProto.cleanPath("/a b.mp4") == null && BlackboxProto.cleanPath("/a.exe") == null && BlackboxProto.cleanPath("/.hidden.mp4") == null, "빈칸·영상 아닌 파일·숨은 파일 거절");
          BlackboxProto.Entry bad = new BlackboxProto.Entry(); bad.name = "a.mp4"; bad.path = "/../a.mp4";
          check(maker.make(at(def("ait"), 1)).saveEntry(tmp(), bad) == null, "받기 단계에서도 이상한 경로 거절"); }
        // 10) 순서: 기억한 방식 → 공유기 주소가 같은 방식 → 나머지
        { List<BlackboxProto.Proto> o = BlackboxProto.order(BlackboxProto.defaults(), "yizhi", "192.168.1.254");
          check(BlackboxProto.ids(o).subList(0, 3).equals(Arrays.asList("yizhi", "novatek", "hisi254")), "두드리는 순서: 기억한 것 → 공유기 주소 같은 것 " + BlackboxProto.ids(o)); }
        // 11) 서버 설정 표: 이상한 줄은 버리고, 같은 id 는 바꾸고, 새 id 는 앞에
        { List<BlackboxProto.Proto> srv = new ArrayList<>();
          srv.add(new BlackboxProto.Proto("newchip", "새 칩", "192.168.1.1", 8080, BlackboxProto.L("/api/list", "Normal", 0), "files"));
          srv.add(new BlackboxProto.Proto("bad", "나쁜 줄", "192.168.1.1", 80, BlackboxProto.L("http://evil/x", "Normal", 0), ""));
          srv.add(new BlackboxProto.Proto("ait", "AIT 고친 것", "192.72.1.1", 80, BlackboxProto.L("/cgi-bin/Config.cgi?action=dir&property=Normal&format=all&count=30&from={from}", "Normal", 30), "<file"));
          List<BlackboxProto.Proto> m = BlackboxProto.merge(srv, BlackboxProto.defaults());
          check(m.get(0).id.equals("newchip") && m.get(1).name.equals("AIT 고친 것") && !BlackboxProto.ids(m).contains("bad") && m.size() == BlackboxProto.defaults().size() + 1, "서버 설정 표 합치기 " + BlackboxProto.ids(m)); }
        // 12) 와이파이 이름 고르기 도우미
        { check(BlackboxProto.dashLike("MotoDV_1234", BlackboxProto.SSID_HINTS) && BlackboxProto.dashLike("70mai_d06_abc", BlackboxProto.SSID_HINTS) && BlackboxProto.dashLike("My_CarDVR", BlackboxProto.SSID_HINTS) && !BlackboxProto.dashLike("iptime", BlackboxProto.SSID_HINTS) && !BlackboxProto.dashLike("KT_GiGA_5G", BlackboxProto.SSID_HINTS), "블랙박스 같은 와이파이 이름 알아보기"); }
        // 13) 블랙뷰 계열: /blackvue_vod.cgi 줄 목록 (n:/Record/..., s:크기), 받기는 같은 경로. 이름의 E 는 이벤트
        { String vod = "v:1.00\r\nn:/Record/20261212_101010_NF.mp4,s:1000000\r\nn:/Record/20261212_101010_NR.mp4,s:1000000\r\nn:/Record/20261212_101110_EF.mp4,s:1000000\r\n";
          Set<String> vids = new HashSet<>(Arrays.asList("/Record/20261212_101010_NF.mp4", "/Record/20261212_101110_EF.mp4"));
          HttpServer s = fake(vids, new HashMap<>(), x -> { if (x.getRequestURI().getPath().equals("/blackvue_vod.cgi")) text(x, 200, vod); else text(x, 404, "no"); });
          BlackboxHttp.Scan sc = run("blackvue", s);
          boolean ok = sc.proto != null && sc.proto.id.equals("blackvue") && sc.files.size() == 3;
          check(ok, "블랙뷰: 맞춤, 3개 " + sc.tried);
          if (ok) {
            check(sc.files.get(0).path.equals("/Record/20261212_101010_NF.mp4") && sc.files.get(0).folder.equals("Normal") && sc.files.get(2).folder.equals("GSR"), "블랙뷰: 경로 그대로, _EF 는 이벤트");
            check(httpFor(sc).saveEntry(tmp(), sc.files.get(2)) != null, "블랙뷰: 영상 받음");
          }
          s.stop(0); }
        // 14) 앰바렐라 7878 계열: JSON 세션 257 → 목록 1282 → 받기 1285(내용은 다른 포트) → 258
        { FakeAmba f = new FakeAmba();
          List<BlackboxProto.Proto> order = new ArrayList<>();
          for (BlackboxProto.Proto p : BlackboxProto.defaults()) { BlackboxProto.Proto q = at(p, p.id.equals("amba7878") ? f.ctrl.getLocalPort() : deadPort()); q.dataPort = f.data.getLocalPort(); order.add(q); }
          BlackboxHttp.Scan sc = BlackboxHttp.scan(order, maker, 1000, 1500);
          boolean ok = sc.proto != null && sc.proto.id.equals("amba7878") && sc.files.size() == 3;
          check(ok, "앰바렐라 7878: 맞춤, 3개 " + sc.tried + " " + sc.raw);
          if (ok) {
            BlackboxProto.Entry ev = null; for (BlackboxProto.Entry e : sc.files) if (e.path.contains("evt_rec")) ev = e;
            check(ev != null && ev.folder.equals("GSR") && "2026-12-12 10:11:10".equals(ev.time), "앰바렐라 7878: 이벤트 폴더·시각 읽음 " + (ev == null ? "" : ev.time));
            File got = httpFor(sc).saveEntry(tmp(), sc.files.get(0));
            check(got != null && got.length() == 5000, "앰바렐라 7878: 다른 포트로 영상 받음 (" + (got == null ? "없음" : got.length()) + ")");
            check(f.seen.contains(257) && f.seen.contains(1282) && f.seen.contains(1285) && f.seen.contains(258), "앰바렐라 7878: 세션 열고 닫음 " + f.seen);
          }
          BlackboxProto.Proto bad = at(def("amba7878"), deadPort());
          check(BlackboxHttp.scan(Arrays.asList(bad), maker, 800, 800).proto == null, "앰바렐라 7878: 대답 없으면 넘어감");
          f.close(); }
        // 15) 공유기 주소: 말투마다(HTTP 하나, 7878 하나) 그 주소로도 시도
        { List<BlackboxProto.Proto> w = BlackboxProto.withGateway(BlackboxProto.defaults(), "192.168.10.1", Arrays.asList("192.168.10.1"));
          check(w.get(0).id.equals("hisigw") && w.get(1).id.equals("amba7878gw") && w.get(1).tcp() && w.get(1).port == 7878, "공유기 주소 시도: " + BlackboxProto.ids(w).subList(0, 3)); }
        System.exit(fails == 0 ? 0 : 1);
    }
}
