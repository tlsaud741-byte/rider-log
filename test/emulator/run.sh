#!/usr/bin/env bash
# 가상 안드로이드 폰에서 앱을 설치하고 화면을 찍는다. 사용: run.sh <apk 경로> <결과 폴더>
set -u
APK="$1"; OUT="$2"; mkdir -p "$OUT"
PKG=kr.golmok.rider
LOG="$OUT/checks.txt"; : > "$LOG"
ok(){ echo "PASS $1" | tee -a "$LOG"; }
bad(){ echo "FAIL $1" | tee -a "$LOG"; }
shot(){ adb exec-out screencap -p > "$OUT/$1.png"; }
dump(){ adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1; adb pull /sdcard/ui.xml "$OUT/$1.xml" >/dev/null 2>&1; }
has(){ grep -q "$2" "$OUT/$1.xml" 2>/dev/null; }
# 글자로 요소를 찾아 가운데를 누른다. 못 찾으면 비율 좌표(x y 0~1)로 누른다
tap(){ local text="$1" fx="$2" fy="$3"
  dump cur
  local c; c=$(python3 - "$OUT/cur.xml" "$text" <<'P'
import sys,re
x=open(sys.argv[1],encoding='utf8',errors='ignore').read()
for m in re.finditer(r'<node[^>]*>',x):
    n=m.group(0)
    t=re.search(r'(?:text|content-desc)="([^"]*)"',n)
    b=re.search(r'bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"',n)
    if t and b and sys.argv[2] in t.group(1):
        a=list(map(int,b.groups())); print((a[0]+a[2])//2,(a[1]+a[3])//2); break
P
)
  if [ -z "$c" ]; then
    local sz; sz=$(adb shell wm size | grep -oE '[0-9]+x[0-9]+' | tail -1); local w=${sz%x*} h=${sz#*x}
    c="$(python3 -c "print(int($w*$fx), int($h*$fy))")"; echo "(좌표로 누름: $text $c)" >> "$LOG"
  fi
  adb shell input tap $c; sleep 2; }

adb wait-for-device
adb shell settings put global window_animation_scale 0; adb shell settings put global transition_animation_scale 0; adb shell settings put global animator_duration_scale 0
adb install -r "$APK" >/dev/null 2>&1 && ok "APK 설치" || { bad "APK 설치"; exit 1; }
for p in ACCESS_FINE_LOCATION ACCESS_COARSE_LOCATION POST_NOTIFICATIONS; do adb shell pm grant $PKG android.permission.$p 2>/dev/null; done
adb emu geo fix 126.9019 37.5663 2>/dev/null
adb shell am start -n $PKG/.MainActivity >/dev/null; sleep 12
shot 01-home; dump 01-home
has 01-home "골목기록" && ok "앱이 열리고 화면 글자가 보인다" || bad "앱 화면 글자가 안 보인다"
has 01-home "새 버전이 나왔어요" && bad "업데이트 막대가 보인다" || ok "업데이트 막대 없음"
has 01-home "업데이트" && bad "'업데이트' 버튼이 보인다" || ok "업데이트 버튼 없음"

tap "자료" 0.89 0.84; shot 02-data; dump 02-data
has 02-data "내려받기" && ok "자료 탭에 다운로드 카드가 보인다" || bad "자료 탭에 다운로드 카드가 안 보인다"

tap "기록" 0.30 0.84; shot 03-rec; dump 03-rec
tap "REC" 0.5 0.45; sleep 6; shot 04-rec-on; dump 04-rec-on
has 04-rec-on "일시정지" && ok "기록 중 일시정지 버튼이 보인다" || bad "일시정지 버튼이 안 보인다"
tap "일시정지" 0.5 0.62; sleep 2; shot 05-paused; dump 05-paused
has 05-paused "다시 시작" && ok "일시정지가 눌렸다 (다시 시작 표시)" || bad "일시정지가 안 눌렸다"
tap "다시 시작" 0.5 0.62; sleep 2; shot 06-resumed; dump 06-resumed
has 06-resumed "일시정지" && ok "다시 시작이 눌렸다" || bad "다시 시작이 안 눌렸다"

tap "지도" 0.5 0.84; sleep 4; shot 07-map; dump 07-map
has 07-map "격자" && ok "지도 탭에 격자 버튼이 보인다" || bad "지도 탭에 격자 버튼이 안 보인다"
adb logcat -d -s AndroidRuntime:E 2>/dev/null | head -30 > "$OUT/crash.txt"
[ -s "$OUT/crash.txt" ] && bad "앱 오류 로그 있음" || ok "앱 오류 없음"
