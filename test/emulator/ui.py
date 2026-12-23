"""앱 화면(웹뷰)의 칸을 진짜 손가락처럼 누르는 도구. 좌표를 적어 두지 않고 그때그때 칸의 자리를 물어보므로 화면이 바뀌어도 쓸 수 있다.
사용: ui.py tap '<칸>' | hold '<칸>' <밀리초> | text '<칸>' | see '<칸>' | eval '<js>'
tap·hold 는 adb 로 화면을 누르고 누른 자리를 찍는다. see 는 그 칸이 화면(머리글과 아래 메뉴 사이)에 다 보이면 yes."""
import json, os, subprocess, sys, time

HERE = os.path.dirname(os.path.abspath(__file__))
OFF = '/tmp/ui_off.json'


def js(code):
    r = subprocess.run([sys.executable, os.path.join(HERE, 'cdp.py'), 'eval', code], capture_output=True, text=True)
    out = (r.stdout.strip().splitlines() or [r.stderr.strip()[-200:]])[-1]
    try:
        return json.loads(out)
    except ValueError:
        raise SystemExit('ERR ' + out)


def adb(*a):
    return subprocess.run(['adb', 'shell', *a], capture_output=True, text=True).stdout


def offset():
    """웹뷰가 화면 어디서 시작하는지: 화면 가운데를 한 번 눌러(앱에는 안 넘어가게 막고) 웹뷰가 받은 자리와 비교한다"""
    size = js('innerWidth+"x"+innerHeight+"x"+devicePixelRatio')
    try:
        o = json.load(open(OFF))
        if o['size'] == size:
            return o
    except (OSError, ValueError, KeyError):
        pass
    js("""(()=>{window.__cal=null;const f=e=>{if(!window.__cal)window.__cal=[e.clientX,e.clientY];e.stopImmediatePropagation();e.preventDefault()};
      const T=['pointerdown','pointerup','click','touchstart','touchend','mousedown','mouseup'];for(const t of T)addEventListener(t,f,{capture:true,passive:false});
      setTimeout(()=>{for(const t of T)removeEventListener(t,f,{capture:true})},2500);return 1})()""")
    w, h = adb('wm', 'size').split()[-1].split('x')
    x, y = int(w) // 2, int(int(h) * .45)
    adb('input', 'tap', str(x), str(y))
    time.sleep(2.7)
    c, d = js('window.__cal'), js('devicePixelRatio')
    if not c:
        raise SystemExit('ERR 웹뷰가 누름을 못 받음 (다른 창이 덮고 있나?)')
    o = {'size': size, 'x': x - c[0] * d, 'y': y - c[1] * d, 'd': d}
    json.dump(o, open(OFF, 'w'))
    return o


def at(sel):
    o = offset()
    r = js("""(()=>{const e=[...document.querySelectorAll(%s)].find(e=>e.offsetParent!==null||e.getClientRects().length);if(!e)return null;
      const n=document.querySelector('nav').getBoundingClientRect(),h=document.querySelector('header').getBoundingClientRect();let r=e.getBoundingClientRect();
      if(!e.closest('nav,header,.sheet,#onb')&&(r.top<h.bottom||r.bottom>(n.height?n.top:innerHeight)-8))e.scrollIntoView({block:'center',behavior:'instant'});r=e.getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2]})()""" % json.dumps(sel))
    if not r:
        raise SystemExit('ERR 칸이 안 보임: ' + sel)
    return str(round(o['x'] + r[0] * o['d'])), str(round(o['y'] + r[1] * o['d']))


cmd, a = sys.argv[1], sys.argv[2:]
if cmd == 'tap':
    p = at(a[0]); adb('input', 'tap', *p); print(a[0], *p)
elif cmd == 'hold':
    p = at(a[0]); adb('input', 'swipe', *p, *p, a[1]); print(a[0], *p, a[1] + 'ms')
elif cmd == 'text':
    print(js("(document.querySelector(%s)||{textContent:''}).textContent.replace(/\\s+/g,' ').trim()" % json.dumps(a[0])))
elif cmd == 'see':
    print(js("""(()=>{const e=document.querySelector(%s);if(!e||!e.getClientRects().length)return 'no 없음';const r=e.getBoundingClientRect(),n=document.querySelector('nav').getBoundingClientRect(),h=document.querySelector('header').getBoundingClientRect();
      const b=n.height?n.top:innerHeight;return (r.top>=h.bottom-2&&r.bottom<=b+2&&r.left>=-1&&r.right<=innerWidth+1?'yes ':'no ')+[r.top,r.bottom,h.bottom,b].map(Math.round).join(' ')})()""" % json.dumps(a[0])))
else:
    print(json.dumps(js(a[0]), ensure_ascii=False))
