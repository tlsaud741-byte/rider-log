#!/usr/bin/env python3
"""가상 폰 시험용 가짜 블랙박스 서버들 (칩 회사별 말투 하나씩, 포트 하나씩).

가상 폰 안에서 블랙박스 주소(예: 192.72.1.1:80)로 가는 연결을 이 컴퓨터(10.0.2.2)의 포트로 돌려서 (bb_sim.sh 의 iptables)
앱이 '차례로 두드려 보기'로 맞는 방식을 고르는지 본다. 대답 모양은 test/java/BlackboxProtoTest.java 와 같다.
사용: fake_dashcams.py  (멈출 때까지 돔)
"""
import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs

# 지금 시각 근처 이름이면 좋지만, 목록 읽기 시험이라 고정 날짜로 충분하다
AIT_N = [f"/SD/DCIM/{'F' if i % 2 == 0 else 'R'}/REC_261212-10{i // 2:02d}00{'F' if i % 2 == 0 else 'R'}.MOV" for i in range(20)]
AIT_E = ["/SD/DCIM/E/EMR_261212-100530F.MOV"]
NOVA = ["/Novatek/Movie/2026_1212_101010_001F.MP4", "/Novatek/Movie/2026_1212_101110_002F.MP4", "/Novatek/Movie/RO/2026_1212_101210_003F.MP4"]
HISI_N = ["sd//norm/2026_1212_101010_0001.MP4", "sd//norm/2026_1212_101110_0002.MP4"]
HISI_E = ["sd//emr/2026_1212_101040_0003.MP4"]
YIZHI = ["/mnt/card/video_front/20261212_101010_f.ts", "/mnt/card/video_back/20261212_101010_r.ts"]
AMBA = ["20261212_101010_F.MP4", "20261212_101110_F.MP4"]
VIDEO = b"\x00\x00\x00\x18ftypmp42" + b"\x00" * 4000


def ait_xml(prop, paths):
    out = ['<?xml version="1.0" encoding="UTF-8" ?>', f"<{prop}>"]
    for p in paths:
        n = p.rsplit("/", 1)[1]
        t = f"20{n[4:6]}-{n[6:8]}-{n[8:10]} {n[11:13]}:{n[13:15]}:{n[15:17]}"
        out.append(f"<file>\n\t<name>{p}</name>\n\t<format size=\"1920x1080\" fps=\"25\" time=\"60.0\">MOV</format>\n\t<size>4000</size>\n\t<attr>RW</attr>\n\t<time>{t}</time>\n</file>")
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

        def do_GET(self):
            u = urlparse(self.path)
            q = {k: v[0] for k, v in parse_qs(u.query).items()}
            p = u.path
            if family == "ait":
                if p == "/cgi-bin/Config.cgi":
                    src = {"Normal": AIT_N, "Event": AIT_E}.get(q.get("property"))
                    if src is None:
                        return self.send(404, "bad property")
                    f, c = int(q.get("from", 0)), int(q.get("count", 16))
                    return self.send(200, ait_xml(q["property"], src[f:f + c]), "text/xml")
                if p in AIT_N + AIT_E:
                    return self.send(200, VIDEO, "video/quicktime")
            elif family == "novatek":
                if p == "/" and q.get("cmd") == "3015":
                    return self.send(200, nova_xml(), "text/xml")
                if p in NOVA:
                    return self.send(200, VIDEO, "video/mp4")
            elif family == "hisi":
                if p == "/cgi-bin/hisnet/getdirfilelist.cgi":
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
            elif family == "amba":
                if p == "/DCIM/":
                    links = "".join(f'<a href="{n}">{n}</a><br>' for n in AMBA)
                    return self.send(200, f"<html><title>Index of /DCIM/</title><body><a href=\"../\">../</a>{links}</body></html>", "text/html")
                if p in ["/DCIM/" + n for n in AMBA]:
                    return self.send(200, VIDEO, "video/mp4")
            return self.send(404, "not found")
    return H


PORTS = {"ait": 18081, "novatek": 18082, "hisi": 18083, "yizhi": 18084, "amba": 18085}

if __name__ == "__main__":
    for fam, port in PORTS.items():
        s = ThreadingHTTPServer(("0.0.0.0", port), make(fam))
        threading.Thread(target=s.serve_forever, daemon=True).start()
        print("fake", fam, "on", port, flush=True)
    threading.Event().wait()
