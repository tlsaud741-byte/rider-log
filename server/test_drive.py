#!/usr/bin/env python3
"""drive.py 시험: 가짜 구글 서버로 (인터넷 안 씀). 사용: python3 server/test_drive.py"""
import filecmp, hashlib, io, json, os, re, shutil, subprocess, sys, tempfile, threading, time, unittest, urllib.parse, zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
HERE = os.path.dirname(os.path.abspath(__file__))
ME, OLD, PAL = 'd738' + '0' * 12, 'c9d0' + '0' * 12, '9c96' + '0' * 12
G = {}


class Fake(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'
    def log_message(self, *a): pass
    def out(self, c, o=None, h=()):
        b = json.dumps(o or {}).encode(); self.send_response(c)
        for k, v in h: self.send_header(k, v)
        self.send_header('Content-Length', str(len(b))); self.end_headers(); self.wfile.write(b)
    def body(self): return self.rfile.read(int(self.headers.get('Content-Length') or 0))
    def meta(self, i):
        f = G['files'][i]; d = f.get('data')
        o = {'id': i, 'name': f['name'], 'trashed': f['trashed']}
        if d is not None: o.update(size=str(len(d)), md5Checksum='0' * 32 if G['corrupt'] else hashlib.md5(d).hexdigest())
        return o
    def add(self, m, data=None):
        i = 'f%d' % (len(G['files']) + 1); G['files'][i] = dict(name=m['name'], parent=m['parents'][0], data=data, trashed=False); return i
    def do_POST(self):
        b = self.body(); u = urllib.parse.urlsplit(self.path)
        if u.path == '/device/code': return self.out(200, dict(device_code='D', user_code='ABCD', verification_url='http://x', interval=0, expires_in=20))
        if u.path == '/token':
            q = dict(urllib.parse.parse_qsl(b.decode()))
            if q['grant_type'] == 'refresh_token': return self.out(200, dict(access_token='A', expires_in=3600))
            G['polls'] += 1
            return self.out(428, dict(error='authorization_pending')) if G['polls'] < 3 else self.out(200, dict(refresh_token='R', access_token='A'))
        assert self.headers['Authorization'] == 'Bearer A'
        if u.path.startswith('/upload'):
            G['up'] = (json.loads(b), bytearray()); return self.out(200, h=[('Location', 'http://%s/session' % self.headers['Host'])])
        self.out(200, {'id': self.add(json.loads(b))})
    def do_PUT(self):
        b = self.body(); m, d = G['up']; r = self.headers['Content-Range']; tot = int(r.split('/')[1])
        if G['fail'] and b: G['fail'] -= 1; d += b[:len(b) // 2]; return self.out(503)   # 반만 받고 끊김
        d += b
        if len(d) < tot: return self.out(308, h=[('Range', 'bytes=0-%d' % (len(d) - 1))] if d else [])
        self.out(200, {'id': self.add(m, bytes(d))})
    def do_PATCH(self):
        self.body(); G['files'][self.path.split('/')[-1]]['trashed'] = True; self.out(200)
    def do_GET(self):
        u = urllib.parse.urlsplit(self.path); q = dict(urllib.parse.parse_qsl(u.query))
        if u.path != '/drive/v3/files': return self.out(200, self.meta(u.path.split('/')[-1]))
        par = re.search(r"'([^']+)' in parents", q['q'])[1]; nm = re.search(r"name = '([^']+)'", q['q'])
        self.out(200, {'files': [self.meta(i) for i, f in G['files'].items() if f['parent'] == par and not f['trashed'] and (not nm or f['name'] == nm[1])]})


class T(unittest.TestCase):
    def setUp(self):
        G.update(files={}, corrupt=False, fail=0, polls=0)
        self.srv = ThreadingHTTPServer(('127.0.0.1', 0), Fake); threading.Thread(target=self.srv.serve_forever, daemon=True).start()
        self.d = tempfile.mkdtemp(); self.root = self.d + '/data'; self.conf = self.d + '/conf'; os.makedirs(self.conf)
        u = 'http://127.0.0.1:%d' % self.srv.server_port
        self.env = dict(os.environ, RP_DATA=self.root, RP_CONF=self.conf, RP_GAPI=u, RP_GOAUTH=u)
        self.put('../conf/drive-client.json', json.dumps({'installed': {'client_id': 'i', 'client_secret': 's'}}))
        self.put('../conf/drive-token.json', '{"refresh_token":"R"}')
        for d in (ME, OLD, PAL): self.put('devices/%s.key' % d, 'h' * 64); self.put('live/%s/n1/0001.json' % d, '{"pts":[]}')
        self.put('same.json', json.dumps({OLD: ME}))
        self.run_('--devices', 'd738')
    def tearDown(self): self.srv.shutdown(); self.srv.server_close(); shutil.rmtree(self.d)
    def put(self, p, s, age=0):
        p = os.path.join(self.root, p); os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p, 'wb') as f: f.write(s if isinstance(s, bytes) else s.encode())
        os.utime(p, (time.time() - age,) * 2); return p
    def run_(self, *a, ok=True):
        r = subprocess.run([sys.executable, '-I', HERE + '/drive.py', *a], env=self.env, capture_output=True, text=True)
        self.assertEqual(r.returncode == 0, ok, r.stdout + r.stderr); return r.stdout + r.stderr
    def zips(self): return {f['name']: f for f in G['files'].values() if f['data'] is not None and not f['trashed']}
    def names(self, z): return zipfile.ZipFile(io.BytesIO(self.zips()[z]['data'])).namelist()
    def rawfile(self, dev=ME, day='2026-12-20', name='sensor_raw_1', vib=True, age=9 * 86400):
        p = self.put('raw/%s/%s/%s.csv.gz' % (dev, day, name), b'\x1f\x8b' + os.urandom(5000), age)
        if vib: self.put('processed/vib/%s/%s_%s.csv' % (dev, day, name), 't', age - 60)
        return p

    def test_login(self):
        os.unlink(self.conf + '/drive-token.json'); o = self.run_('--login')
        self.assertIn('ABCD', o); self.assertEqual(json.load(open(self.conf + '/drive-token.json')), {'refresh_token': 'R'})
        self.assertEqual(os.stat(self.conf + '/drive-token.json').st_mode & 0o777, 0o640)

    def test_backup_incremental_restore_and_friend_excluded(self):
        self.run_('--backup'); z = self.zips(); self.assertEqual(len(z), 2)          # 지금 번호 + 합친 옛 번호
        self.assertFalse(any(PAL in n for k in z for n in self.names(k)))
        self.run_('--backup'); self.assertEqual(len(self.zips()), 2)                 # 새것이 없으면 안 올림
        self.put('live/%s/n1/0002.json' % ME, '{"b":2}'); self.run_('--backup')
        new = [k for k in self.zips() if k.endswith('_2.zip')]; self.assertEqual(self.names(new[0]), ['live/%s/n1/0002.json' % ME])
        out = self.d + '/restore'
        for k in sorted(self.zips()): zipfile.ZipFile(io.BytesIO(self.zips()[k]['data'])).extractall(out)
        for s in ('live/%s/n1/0001.json' % ME, 'live/%s/n1/0002.json' % ME, 'live/%s/n1/0001.json' % OLD, 'devices/%s.key' % ME):
            self.assertTrue(filecmp.cmp(out + "/" + s, self.root + "/" + s, False))
        self.assertTrue(os.path.exists(self.root + '/live/%s/n1/0002.json' % ME))    # 서버 것은 그대로

    def test_raw_upload_then_delete(self):
        a = self.rawfile(); data = open(a, 'rb').read(); b = self.rawfile(day='2026-12-21'); pal = self.rawfile(PAL)
        nov = self.rawfile(day='2026-12-22', vib=False); fresh = self.rawfile(day=time.strftime('%Y-%m-%d', time.gmtime(time.time() + 9 * 3600)), age=100)
        self.run_('--raw', '--keep'); self.assertTrue(os.path.exists(a)); self.assertEqual(len(self.zips()), 3)
        self.run_('--raw'); self.assertEqual(len(self.zips()), 3)                    # 다시 올리지 않고 지우기만
        self.assertEqual([os.path.exists(p) for p in (a, b, pal, nov, fresh)], [False, False, True, True, True])
        z = zipfile.ZipFile(io.BytesIO(self.zips()['진동원본_2026-12-20_d738.zip']['data'])); self.assertEqual(z.read('2026-12-20/sensor_raw_1.csv.gz'), data)
        late = self.rawfile(name='sensor_raw_2'); self.run_('--raw'); self.assertIn('진동원본_2026-12-20_d738_2.zip', self.zips()); self.assertFalse(os.path.exists(late))

    def test_raw_kept_when_drive_copy_wrong_or_gone(self):
        a = self.rawfile(); G['corrupt'] = True; self.assertIn('달라요', self.run_('--raw', ok=False)); self.assertTrue(os.path.exists(a))
        G['corrupt'] = False; self.run_('--raw', '--keep')
        for f in G['files'].values():
            if f['data'] is not None: f['trashed'] = True
        self.run_('--raw'); self.assertTrue(os.path.exists(a))

    def test_resume_after_cut(self):
        a = self.rawfile(); G['fail'] = 2; self.run_('--raw'); self.assertFalse(os.path.exists(a)); self.assertEqual(len(self.zips()), 1)

    def test_delete_request_reaches_drive(self):
        self.run_('--backup'); os.unlink(self.root + '/devices/%s.key' % ME); shutil.rmtree(self.root + '/live/' + ME)
        self.run_('--backup'); self.assertEqual([k[-8:-4] for k in self.zips()], ['c9d0'])
        self.put('devices/%s.key' % OLD, 'h' * 64, 5); self.run_('--raw'); self.assertEqual(self.zips(), {})   # 지운 뒤 곧바로 다시 등록해도


if __name__ == '__main__': unittest.main()
