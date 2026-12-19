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
seed(){
cat > "$OUT/.widget.xml" <<XML
<?xml version='1.0' encoding='utf-8' standalone='yes' ?>
<map>
    <string name="d">{&quot;day&quot;:&quot;$DAY&quot;,&quot;gross&quot;:48600,&quot;cnt&quot;:12,&quot;distM&quot;:18300,&quot;ms&quot;:9000000,&quot;goalKm&quot;:30,&quot;goalWon&quot;:0,&quot;week&quot;:[52000,61000,38000,70500,44000,48600,0],&quot;list&quot;:[{&quot;p&quot;:&quot;쿠팡&quot;,&quot;c&quot;:7,&quot;a&quot;:29400},{&quot;p&quot;:&quot;배민&quot;,&quot;c&quot;:5,&quot;a&quot;:19200}]}</string>
</map>
XML
adb push "$OUT/.widget.xml" /data/data/$PKG/shared_prefs/widget.xml >/dev/null 2>&1
adb shell chown $UID_:$UID_ /data/data/$PKG/shared_prefs/widget.xml 2>/dev/null; adb shell chmod 660 /data/data/$PKG/shared_prefs/widget.xml 2>/dev/null
  # 떠 있는 기록창: 설정에서 켠 것으로 하고 '다른 앱 위에 표시' 를 허용해 둔다 (실제 폰에서는 사용자가 설정 창에서 허용)
  printf "<?xml version='1.0' encoding='utf-8' standalone='yes' ?>\n<map>\n    <boolean name=\"on\" value=\"true\" />\n</map>\n" > "$OUT/.overlay.xml"
  adb push "$OUT/.overlay.xml" /data/data/$PKG/shared_prefs/overlay.xml >/dev/null 2>&1
  adb shell chown $UID_:$UID_ /data/data/$PKG/shared_prefs/overlay.xml 2>/dev/null; adb shell chmod 660 /data/data/$PKG/shared_prefs/overlay.xml 2>/dev/null
  adb shell appops set $PKG SYSTEM_ALERT_WINDOW allow 2>/dev/null
}
seed

# 2) 홈에서 빈 곳을 길게 눌러 위젯 목록을 열고, 라이더월렛 미리보기를 끌어 홈에 놓는다.
#    add_widget <번째 미리보기(0부터)> <놓을 높이 비율%> <사진 이름>
add_widget(){
  local idx=$1 ypct=$2 tag=$3 edge=${4:-0}
  for try in 1 2 3; do
    adb shell am start -a android.intent.action.MAIN -c android.intent.category.HOME >/dev/null 2>&1; sleep 3
    adb shell input keyevent KEYCODE_HOME; sleep 2
    adb shell input swipe $((SW/2)) $((SH*55/100)) $((SW/2)) $((SH*55/100)) 1200; sleep 2
    tap_ui "Widgets" 3 && break
    tap_ui "위젯" 3 && break
  done
  local f=0
  for i in 1 2 3 4 5 6 7 8; do
    if [ -n "$(find_ui '라이더월렛')" ]; then f=1; break; fi
    adb shell input swipe $((SW/2)) $((SH*75/100)) $((SW/2)) $((SH*35/100)) 400; sleep 1
  done
  [ $f = 1 ] && ok "위젯 목록에 라이더월렛이 보임($tag)" || bad "위젯 목록에 라이더월렛이 안 보임($tag)"
  tap_ui "라이더월렛" 2
  # 미리보기는 화면 아래쪽에 있어 위로 조금 올린 뒤 찾는다
  adb shell input swipe $((SW/2)) $((SH*70/100)) $((SW/2)) $((SH*40/100)) 400; sleep 1
  shot w04-expanded-$tag
  local P
  P=$(python3 - "$idx" <<'PY'
import re,sys,subprocess,xml.etree.ElementTree as ET
subprocess.run(['adb','shell','uiautomator','dump','/sdcard/u.xml'],capture_output=True)
subprocess.run(['adb','pull','/sdcard/u.xml','/tmp/u2.xml'],capture_output=True)
c=[]
for n in ET.parse('/tmp/u2.xml').iter('node'):
    if 'widget_preview' in (n.get('resource-id') or '') or 'Preview' in (n.get('resource-id') or ''):
        m=re.findall(r'\d+',n.get('bounds') or '')
        if len(m)==4:
            x1,y1,x2,y2=map(int,m)
            if (x2-x1)>200: c.append(((x1+x2)//2,(y1+y2)//2))
i=int(sys.argv[1])
print('%d %d'%c[i] if len(c)>i else (('%d %d'%c[-1]) if c else ''))
PY
)
  echo "(미리보기 좌표 $tag: $P)" >> "$LOG"
  if [ -n "$P" ]; then set -- $P
    if [ "$edge" = 1 ]; then
      # 오른쪽 가장자리로 끌어 새 홈 화면 쪽을 만든 뒤 놓는다
      adb shell input motionevent DOWN $1 $2; sleep 2.5
      adb shell input motionevent MOVE $((SW/2)) $2; sleep 0.5
      adb shell input motionevent MOVE $((SW-4)) $((SH*ypct/100)); sleep 3
      adb shell input motionevent MOVE $((SW-6)) $((SH*ypct/100)); sleep 2
      adb shell input motionevent MOVE $((SW/2)) $((SH*ypct/100)); sleep 1
      adb shell input motionevent UP $((SW/2)) $((SH*ypct/100)); sleep 3
    else
      adb shell input draganddrop $1 $2 $((SW/2)) $((SH*ypct/100)) 2500; sleep 3
    fi
  fi
  shot w05-after-add-$tag
  if [ "$edge" = 1 ]; then
    # 막 놓은 위젯의 아래 손잡이를 끌어 4x4 로 키운다 (크기를 바꿔도 그림이 맞게 다시 그려지는지도 본다)
    # 막 놓은 위젯은 선택 상태라 화면 목록에 안 잡힌다: 지난 시험에서 본 위치(화면 높이의 46.9%)의 아래 손잡이를 끈다
    adb shell input swipe $((SW/2)) $((SH*469/1000)) $((SW/2)) $((SH*469/1000 + 780)) 900; sleep 3; shot w05b-resized-$tag
  fi
}
add_widget 0 28 small
adb shell input keyevent KEYCODE_HOME; sleep 3; shot w06-home-widget
if [ -n "$(find_ui '오늘 번 돈|라이더월렛 위젯')" ]; then ok "홈 화면에 위젯이 올라감"; else bad "홈 화면에 위젯이 안 올라감(런처 조작 실패일 수 있음)"; fi

# 3) 위젯의 '운행 시작' 누르면 앱이 열리고 기록이 시작돼야 한다
C=$(find_ui "라이더월렛 위젯" )
echo "(위젯 칸: $C)" >> "$LOG"
if [ -n "$C" ]; then
  set -- $C; X1=$3; Y1=$4; X2=$5; Y2=$6
  adb shell input tap $(( X1 + (X2-X1)*71/100 )) $(( Y2 - 57 )); sleep 12; shot w07-after-start
  if adb shell dumpsys activity services $PKG 2>/dev/null | grep -q "RecService"; then ok "위젯 ‘운행 시작’ 으로 기록이 시작됨"; else bad "위젯 ‘운행 시작’ 이 기록을 못 시작함"; fi
  adb shell input keyevent KEYCODE_HOME; sleep 4; shot w08-home-recording
  if adb shell dumpsys window windows 2>/dev/null | grep -q "TYPE_APPLICATION_OVERLAY\|Window{.*$PKG.*}" ; then :; fi
  if adb shell dumpsys window 2>/dev/null | grep -i "mAttrs" | grep -q "ty=APPLICATION_OVERLAY"; then ok "운행 중 홈에서 떠 있는 기록창이 보임"; else bad "떠 있는 기록창을 못 찾음(사진 확인)"; fi
  # 수입 적기 버튼: 앱의 수입 입력 창이 열린다
  C=$(find_ui "라이더월렛 위젯"); set -- $C
  if [ -n "$C" ]; then adb shell input tap $(( $3 + ($5-$3)*20/100 )) $(( $6 - 57 )); sleep 6; shot w09-after-add; fi
else
  bad "위젯 칸을 못 찾아 누르기 시험을 못 함"
fi

# 4) 값을 다시 넣고, 큰 위젯을 옆 홈 화면에 올려 7일 막대·오늘 목록 화면을 본다
adb shell am force-stop $PKG; sleep 1; seed
add_widget 1 40 big 1
adb shell input keyevent KEYCODE_HOME; sleep 2
adb shell input swipe $((SW*85/100)) $((SH*50/100)) $((SW*15/100)) $((SH*50/100)) 300; sleep 2; shot w11-home-big
C=$(find_ui "라이더월렛 위젯")
echo "(큰 위젯 칸: $C)" >> "$LOG"
if [ -n "$C" ]; then set -- $C; if [ $(( $6 - $4 )) -gt 700 ]; then ok "큰 위젯이 홈에 올라감(높이 $(( $6 - $4 ))px)"; else bad "큰 위젯이 아직 안 올라감(칸 높이 $(( $6 - $4 ))px)"; fi; else bad "큰 위젯이 홈에 안 올라감"; fi
