#!/usr/bin/env bash
# 홈 화면 위젯 확인 (가상 폰): 위젯을 홈에 올리고 사진을 찍고, 위젯의 '운행 시작'이 진짜 기록을 시작하는지 본다.
# 사용: widget_sim.sh <결과 폴더> (앱은 이미 설치되어 있어야 함). run.sh 가 부른다.
OUT="$1"; PKG=${PKG:-kr.golmok.rider}; LOG="$OUT/checks.txt"
ok(){ echo "PASS $1" | tee -a "$LOG"; }
bad(){ echo "FAIL $1" | tee -a "$LOG"; }
shot(){ adb exec-out screencap -p > "$OUT/$1.png"; }
dump(){ adb shell uiautomator dump /sdcard/u.xml >/dev/null 2>&1; adb pull /sdcard/u.xml "$OUT/.u.xml" >/dev/null 2>&1; }
find_ui(){ dump; python3 test/emulator/ui_find.py "$OUT/.u.xml" "$1"; }
tap_ui(){ local c; c=$(find_ui "$1"); if [ -n "$c" ]; then adb shell input tap ${c%% *} $(echo $c | cut -d" " -f2); echo "(누름: $1 $c)" >> "$LOG"; sleep "${2:-2}"; return 0; fi; echo "(못 찾음: $1)" >> "$LOG"; return 1; }
W=$(adb shell wm size | grep -oE '[0-9]+x[0-9]+' | tail -1); SW=${W%x*}; SH=${W#*x}

# 1) 보여 줄 값을 폰 안 저장소에 미리 넣는다 (가상 폰은 adb root 가능)
adb root >/dev/null 2>&1; sleep 3; adb wait-for-device
adb shell am force-stop $PKG; sleep 1
UID_=$(adb shell stat -c %u /data/data/$PKG 2>/dev/null | tr -d '\r')
DAY=$(adb shell date +%Y-%m-%d | tr -d '\r')
cat > "$OUT/.widget.xml" <<XML
<?xml version='1.0' encoding='utf-8' standalone='yes' ?>
<map>
    <string name="d">{&quot;day&quot;:&quot;$DAY&quot;,&quot;gross&quot;:48600,&quot;cnt&quot;:12,&quot;distM&quot;:18300,&quot;ms&quot;:9000000,&quot;goalKm&quot;:30,&quot;goalWon&quot;:0,&quot;week&quot;:[52000,61000,38000,70500,48600,0,0],&quot;list&quot;:[{&quot;p&quot;:&quot;쿠팡&quot;,&quot;c&quot;:7,&quot;a&quot;:29400},{&quot;p&quot;:&quot;배민&quot;,&quot;c&quot;:5,&quot;a&quot;:19200}]}</string>
</map>
XML
adb push "$OUT/.widget.xml" /data/data/$PKG/shared_prefs/widget.xml >/dev/null 2>&1
adb shell chown $UID_:$UID_ /data/data/$PKG/shared_prefs/widget.xml 2>/dev/null; adb shell chmod 660 /data/data/$PKG/shared_prefs/widget.xml 2>/dev/null

# 2) 홈에서 빈 곳을 길게 눌러 위젯 목록을 연다
adb shell input keyevent KEYCODE_HOME; sleep 3
adb shell input swipe $((SW/2)) $((SH*35/100)) $((SW/2)) $((SH*35/100)) 1200; sleep 2; shot w01-home-longpress
tap_ui "^Widgets$|Widgets" 3 || tap_ui "위젯" 3
shot w02-picker
# 목록에서 앱 이름을 찾는다 (길면 조금씩 올려 가며)
FOUND=0
for i in 1 2 3 4 5 6 7 8; do
  if [ -n "$(find_ui '라이더월렛')" ]; then FOUND=1; break; fi
  adb shell input swipe $((SW/2)) $((SH*75/100)) $((SW/2)) $((SH*35/100)) 400; sleep 1
done
shot w03-picker-found
[ $FOUND = 1 ] && ok "위젯 목록에 라이더월렛이 보임" || bad "위젯 목록에 라이더월렛이 안 보임"
tap_ui "라이더월렛" 2; shot w04-expanded
# 미리보기를 길게 끌어 홈에 놓는다 (런처 버전에 따라 '추가' 버튼이 있으면 그걸 누른다)
C=$(find_ui "rw_widget|위젯|Widget|오늘 번 돈")
if [ -z "$(find_ui '^Add$|추가')" ]; then
  P=$(python3 - "$OUT/.u.xml" <<'PY'
import re,sys,xml.etree.ElementTree as ET
best=None
for n in ET.parse(sys.argv[1]).iter('node'):
    if 'Preview' in (n.get('resource-id') or '') or 'widget_preview' in (n.get('resource-id') or '') or n.get('class','').endswith('ImageView'):
        m=re.findall(r'\d+',n.get('bounds') or '')
        if len(m)==4:
            x1,y1,x2,y2=map(int,m)
            if (x2-x1)>200 and (y2-y1)>100: best=((x1+x2)//2,(y1+y2)//2); break
print('%d %d'%best if best else '')
PY
)
  echo "(미리보기 좌표: $P)" >> "$LOG"
  if [ -n "$P" ]; then set -- $P; adb shell input draganddrop $1 $2 $((SW/2)) $((SH*30/100)) 2500; sleep 3; shot w05a-after-drag; [ -z "$(find_ui '라이더월렛 위젯')" ] && { adb shell input swipe $1 $2 $((SW/2)) $((SH*30/100)) 2500; sleep 3; }; fi
else
  tap_ui "^Add$|추가" 3
fi
shot w05-after-add
adb shell input keyevent KEYCODE_HOME; sleep 3; shot w06-home-widget
if [ -n "$(find_ui '오늘 번 돈|라이더월렛 위젯')" ]; then ok "홈 화면에 위젯이 올라감"; else bad "홈 화면에 위젯이 안 올라감(런처 조작 실패일 수 있음)"; fi

# 3) 위젯의 '운행 시작' 누르면 앱이 열리고 기록이 시작돼야 한다
C=$(find_ui "라이더월렛 위젯")
echo "(위젯 칸: $C)" >> "$LOG"
if [ -n "$C" ]; then
  set -- $C; X1=$3; Y1=$4; X2=$5; Y2=$6
  adb shell input tap $(( X1 + (X2-X1)*71/100 )) $(( Y1 + (Y2-Y1)*88/100 )); sleep 12; shot w07-after-start
  if adb shell dumpsys activity services $PKG 2>/dev/null | grep -q "RecService"; then ok "위젯 ‘운행 시작’ 으로 기록이 시작됨"; else bad "위젯 ‘운행 시작’ 이 기록을 못 시작함"; fi
  adb shell input keyevent KEYCODE_HOME; sleep 3; shot w08-home-recording
  # 수입 적기 버튼: 앱의 수입 입력 창이 열린다
  C=$(find_ui "라이더월렛 위젯"); set -- $C
  if [ -n "$C" ]; then adb shell input tap $(( $3 + ($5-$3)*20/100 )) $(( $4 + ($6-$4)*88/100 )); sleep 6; shot w09-after-add; fi
else
  bad "위젯 칸을 못 찾아 누르기 시험을 못 함"
fi
