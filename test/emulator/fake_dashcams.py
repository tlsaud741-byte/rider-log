#!/usr/bin/env python3
"""가상 폰 시험용 가짜 블랙박스 서버들 (칩 회사별 말투 하나씩, 포트 하나씩).

가상 폰 안에서 블랙박스 주소(예: 192.72.1.1:80)로 가는 연결을 이 컴퓨터(10.0.2.2)의 포트로 돌려서 (bb_sim.sh 의 iptables)
앱이 '차례로 두드려 보기'로 맞는 방식을 고르는지 본다. 대답 모양은 test/java/BlackboxProtoTest.java 와 같다.
사용: fake_dashcams.py  (멈출 때까지 돔)
"""
import datetime
import json
import os
import queue
import re
import socket
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs

# 지금 시각 근처 이름이면 좋지만, 목록 읽기 시험이라 고정 날짜로 충분하다
# AIT: 진짜 MotoDV_D7 목록과 같은 모양 (12/23 확인: 3분짜리 TS, 최근 것 먼저, 뒤에 번호, 손으로 잠근 KEY_ 파일이 섞임)
# 앱이 최근 7일의 위험 순간을 알아서 찾아 받는지도 보므로, 가장 새 파일은 이 서버를 띄운 시각에 시작한 것으로 한다
CLOCK_AHEAD = 90  # 가짜 AIT 블랙박스 시계는 90초 빠르다 (앱이 읽어서 맞추는지 시험)
KST = datetime.timezone(datetime.timedelta(hours=9))
AIT_T0 = datetime.datetime.now(KST).replace(microsecond=0) + datetime.timedelta(seconds=CLOCK_AHEAD)
AIT_N = [f"/SD/DCIM/F/REC_{AIT_T0 - datetime.timedelta(minutes=3 * (18 - i)):%y%m%d-%H%M%S}-00{9700 + i}F.TS" for i in range(18, -1, -1)] + ["/SD/DCIM/F/KEY_250127-124637-001587F.TS"]
AIT_E = ["/SD/DCIM/E/EMR_261212-100530F.TS"]
NOVA = ["/Novatek/Movie/2026_1212_101010_001F.MP4", "/Novatek/Movie/2026_1212_101110_002F.MP4", "/Novatek/Movie/RO/2026_1212_101210_003F.MP4"]
HISI_N = ["sd//norm/2026_1212_101010_0001.MP4", "sd//norm/2026_1212_101110_0002.MP4"]
HISI_E = ["sd//emr/2026_1212_101040_0003.MP4"]
YIZHI = ["/mnt/card/video_front/20261212_101010_f.ts", "/mnt/card/video_back/20261212_101010_r.ts"]
AMBA = ["20261212_101010_F.MP4", "20261212_101110_F.MP4"]
BV = ["/Record/20261212_101010_NF.mp4", "/Record/20261212_101110_NF.mp4", "/Record/20261212_101040_EF.mp4"]
# 앰바렐라 7878: (폴더, 이름, 시각)
A78 = [("/tmp/SD0/cont_rec", "REC_0001.MP4", "2026-12-12 10:10:10"), ("/tmp/SD0/cont_rec", "REC_0002.MP4", "2026-12-12 10:11:10"),
       ("/tmp/SD0/evt_rec", "EVT_0001.MP4", "2026-12-12 10:10:40")]
# 진짜 영상(가상 폰에서 앞뒤 15초 자르기 시험): BBSIM_VIDEO 에 60초 mp4 가 있으면 그것, 없으면 가짜 바이트
_vp = os.environ.get("BBSIM_VIDEO", "")
VIDEO = open(_vp, "rb").read() if _vp and os.path.exists(_vp) else b"\x00\x00\x00\x18ftypmp42" + b"\x00" * 4000
# 3분짜리 진짜 TS (필요한 부분만 받기 시험): BBSIM_TS
_tp = os.environ.get("BBSIM_TS", "")
TS = open(_tp, "rb").read() if _tp and os.path.exists(_tp) else VIDEO
# 녹화를 멈추고 켜는 칩의 상태 (끝나면 녹화가 다시 켜졌는지 시험이 본다)
STATE = {"novatek": {"rec": True, "mode": 0}, "hisi": {"rec": True}}


def say_state(fam):
    print("STATE", fam, " ".join(f"{k}={int(v)}" for k, v in STATE[fam].items()), flush=True)


def ait_xml(prop, paths):
    out = ['<?xml version="1.0" encoding="UTF-8" ?>', f"<{prop}>"]
    for p in paths:
        n = p.rsplit("/", 1)[1]
        t = f"20{n[4:6]}-{n[6:8]}-{n[8:10]} {n[11:13]}:{n[13:15]}:{n[15:17]}"
        out.append(f"<file>\n\t<name>{p}</name>\n\t<format>BAD</format>\n\t<size>{len(TS) + (int(time.time() * 1000) % 10**9 if p == AIT_N[0] else 0)}</size>\n\t<attr>RW</attr>\n\t<time>{t}</time>\n</file>")
    out.append(f"</{prop}>")
    return "\n".join(out)


def nova_xml():
    out = ['<?xml version="1.0" encoding="UTF-8" ?>', "<LIST>"]
    for p in NOVA:
        n = p.rsplit("/", 1)[1]
        out.append(f"<ALLFile><File>\n<NAME>{n}</NAME>\n<FPATH>A:{p.replace('/', chr(92))}</FPATH>\n<SIZE>4000</SIZE>\n<TIME>2026/12/12 10:11:10</TIME>\n<ATTR>32</ATTR></File>\n</ALLFile>")
    out.append("</LIST>")
    return "\n".join(out)


def make(family):
    class H(BaseHTTPRequestHandler):
        def log_message(self, *a):
            print(family, self.command, self.path, flush=True)

        def send(self, code, body, typ="text/plain"):
            b = body if isinstance(body, bytes) else body.encode()
            self.send_response(code)
            self.send_header("Content-Type", typ)
            self.send_header("Content-Length", str(len(b)))
            self.end_headers()
            self.wfile.write(b)

        def send_ts(self):
            """진짜처럼 일부만 받기(Range)를 안다. 보낸 양을 남겨서 시험이 본다"""
            m = re.match(r"bytes=(\d+)-(\d+)$", self.headers.get("Range", ""))
            a, b = (int(m[1]), min(int(m[2]), len(TS) - 1)) if m else (0, len(TS) - 1)
            self.send_response(206 if m else 200)
            if m:
                self.send_header("CONTENT-RANGE", f"bytes {a}-{b}/{len(TS)}")
            self.send_header("Content-Type", "video/mp2t")
            self.send_header("Content-Length", str(b - a + 1))
            self.end_headers()
            self.wfile.write(TS[a:b + 1])
            print("SENT ait", b - a + 1, "of", len(TS), flush=True)

        def do_GET(self):
            u = urlparse(self.path)
            q = {k: v[0] for k, v in parse_qs(u.query).items()}
            p = u.path
            if family == "ait":
                if p == "/cgi-bin/Config.cgi" and q.get("action") == "get":
                    if q.get("property") != "Camera.Preview.MJPEG.TimeStamp.*":
                        return self.send(200, "703\nUnknown CGI-PARAM\n")
                    t = datetime.datetime.now(KST) + datetime.timedelta(seconds=CLOCK_AHEAD)
                    return self.send(200, "0\nOK\n" + "".join(f"Camera.Preview.MJPEG.TimeStamp.{k}={getattr(t, k)}\n" for k in ("year", "month", "day", "hour", "minute", "second")))
                if p == "/cgi-bin/Config.cgi":
                    src = {"Normal": AIT_N, "Event": AIT_E}.get(q.get("property"))
                    if src is None:
                        return self.send(404, "bad property")
                    f, c = int(q.get("from", 0)), int(q.get("count", 16))
                    return self.send(200, ait_xml(q["property"], src[f:f + c]), "text/xml")
                if p in AIT_N + AIT_E:
                    return self.send_ts()
            elif family == "novatek":
                st = STATE["novatek"]
                if p == "/" and "cmd" in q:
                    cmd, par, status = q["cmd"], q.get("par"), "0"
                    if cmd == "2001":
                        st["rec"] = par == "1"; say_state("novatek")
                    elif cmd == "3001":
                        st["mode"] = int(par or 0); say_state("novatek")
                    elif cmd == "3015":
                        if st["mode"] == 2 and not st["rec"]:
                            return self.send(200, nova_xml(), "text/xml")
                        status = "-22"  # 재생 모드가 아니면 목록을 안 줌
                    elif cmd == "3014":
                        status = "0" if st["rec"] and st["mode"] == 0 else "-1"
                    elif cmd not in ("3016", "3005", "3006"):
                        return self.send(404, "no")
                    return self.send(200, f'<?xml version="1.0" encoding="UTF-8" ?>\n<Function>\n<Cmd>{cmd}</Cmd>\n<Status>{status}</Status>\n</Function>', "text/xml")
                if p in NOVA:
                    return self.send(200, VIDEO, "video/mp4")
            elif family == "hisi":
                st = STATE["hisi"]
                if p == "/cgi-bin/hisnet/getworkstate.cgi":
                    return self.send(200, f'var workstate="{"NORM_REC" if st["rec"] else "IDLE"}";\nSvrFuncResult="0"')
                if p == "/cgi-bin/hisnet/workmodecmd.cgi":
                    st["rec"] = q.get("-cmd") == "start"; say_state("hisi")
                    return self.send(200, 'SvrFuncResult="0"')
                if p == "/cgi-bin/hisnet/getdirfilelist.cgi":
                    if st["rec"]:
                        return self.send(200, 'SvrFuncResult="-2222"')  # 녹화 중에는 거절
                    d = q.get("-dir")
                    if d == "norm":
                        return self.send(200, ";".join(HISI_N) + ";")
                    if d == "emr":
                        return self.send(200, ";".join(HISI_E) + ";")
                if p in ["/" + x.replace("//", "/") for x in HISI_N + HISI_E]:
                    return self.send(200, VIDEO, "video/mp4")
            elif family == "yizhi":
                if p == "/app/getfilelist":
                    files = [{"name": x, "size": 4000, "duration": 60} for x in YIZHI] if q.get("folder") == "loop" else []
                    return self.send(200, json.dumps({"result": 0, "info": [{"folder": q.get("folder"), "count": len(files), "files": files}]}), "application/json")
                if p in YIZHI:
                    return self.send(200, VIDEO, "video/mp2t")
            elif family == "blackvue":
                if p == "/blackvue_vod.cgi":
                    return self.send(200, "v:1.00\r\n" + "".join(f"n:{x},s:{len(VIDEO)}\r\n" for x in BV))
                if p in BV:
                    return self.send(200, VIDEO, "video/mp4")
            elif family == "amba":
                if p == "/DCIM/":
                    links = "".join(f'<a href="{n}">{n}</a><br>' for n in AMBA)
                    return self.send(200, f"<html><title>Index of /DCIM/</title><body><a href=\"../\">../</a>{links}</body></html>", "text/html")
                if p in ["/DCIM/" + n for n in AMBA]:
                    return self.send(200, VIDEO, "video/mp4")
            return self.send(404, "not found")
    return H


PORTS = {"ait": 18081, "novatek": 18082, "hisi": 18083, "yizhi": 18084, "amba": 18085, "blackvue": 18086}
A78_CTRL, A78_DATA = 18087, 18088
_dq = queue.Queue()


def a78_data():
    srv = socket.socket(); srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1); srv.bind(("0.0.0.0", A78_DATA)); srv.listen(5)
    while True:
        c, _ = srv.accept(); _dq.put(c)


def a78_serve(c):
    buf, depth, cur = b"", 0, b""
    try:
        while True:
            ch = c.recv(1)
            if not ch:
                return
            if depth == 0 and ch != b"{":
                continue
            cur += ch
            if ch == b"{":
                depth += 1
            elif ch == b"}":
                depth -= 1
                if depth == 0:
                    m = json.loads(cur.decode()); cur = b""
                    mid = m.get("msg_id"); print("amba7878", mid, m.get("param", ""), flush=True)
                    if mid == 257:
                        r = {"rval": 0, "msg_id": 257, "param": 3}
                    elif mid == 1282:
                        d = str(m.get("param", "")).split(" ")[0].rstrip("/")
                        items = [{n: f"{len(VIDEO)} bytes|{t}"} for (f, n, t) in A78 if f == d]
                        r = {"rval": 0, "msg_id": 1282, "listing": items} if items else {"rval": -26, "msg_id": 1282}
                    elif mid == 1285:
                        path = m.get("param", "")
                        if path not in [f + "/" + n for (f, n, t) in A78]:
                            r = {"rval": -26, "msg_id": 1285}
                        else:
                            c.sendall(json.dumps({"rval": 0, "msg_id": 1285, "size": len(VIDEO), "rem_size": 0}).encode())
                            try:
                                d = _dq.get(timeout=5)
                                d.sendall(VIDEO); d.close()
                            except queue.Empty:
                                pass
                            r = {"msg_id": 7, "type": "get_file_complete", "param": path + "|md5"}
                    else:
                        r = {"rval": 0, "msg_id": mid}
                    c.sendall(json.dumps(r).encode())
    except OSError:
        return
    finally:
        c.close()


def a78_ctrl():
    srv = socket.socket(); srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1); srv.bind(("0.0.0.0", A78_CTRL)); srv.listen(5)
    while True:
        c, _ = srv.accept()
        threading.Thread(target=a78_serve, args=(c,), daemon=True).start()


if __name__ == "__main__":
    # 휴대폰 시계로 본, 가장 새 파일이 시작한 때 (bb_sim.sh 가 위험 순간 시각을 여기서 잰다)
    print("T0", int((AIT_T0.timestamp() - CLOCK_AHEAD) * 1000), flush=True)
    for fam, port in PORTS.items():
        s = ThreadingHTTPServer(("0.0.0.0", port), make(fam))
        threading.Thread(target=s.serve_forever, daemon=True).start()
        print("fake", fam, "on", port, flush=True)
    threading.Thread(target=a78_data, daemon=True).start()
    threading.Thread(target=a78_ctrl, daemon=True).start()
    print("fake amba7878 on", A78_CTRL, A78_DATA, flush=True)
    threading.Event().wait()
