# uiautomator 화면 목록(xml)에서 글자/설명에 패턴이 들어 있는 첫 칸의 가운데 좌표와 칸 모서리를 'cx cy x1 y1 x2 y2' 로 찍는다. 없으면 아무것도 안 찍음.
import re, sys, xml.etree.ElementTree as ET
pat = re.compile(sys.argv[2], re.I)
for n in ET.parse(sys.argv[1]).iter('node'):
    t = (n.get('text') or '') + ' ' + (n.get('content-desc') or '') + ' ' + (n.get('resource-id') or '')
    if pat.search(t):
        m = re.findall(r'\d+', n.get('bounds') or '')
        if len(m) == 4:
            x1, y1, x2, y2 = map(int, m)
            print((x1 + x2) // 2, (y1 + y2) // 2, x1, y1, x2, y2)
            break
