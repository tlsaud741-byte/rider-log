#!/usr/bin/env bash
# 가상 폰 모자이크 확인: 얼굴 사진 + 번호판(12가 3456)이 든 4초짜리 블랙박스 모양(.TS) 영상을 만들어
# 앱의 '가져온 영상' 폴더에 넣고, 앱이 모자이크 사본(.mp4)을 만드는지 본다. 전·후 프레임을 사진으로 남긴다.
# 사용: blur_sim.sh <결과 폴더> <단계: put|check>
set -u
OUT="$1"; STEP="$2"; mkdir -p "$OUT/blur"
PKG=kr.roadpixel.riderwallet
DAY=2026-12-14; NAME=REC_261214-120000F
DIR=/sdcard/Android/data/$PKG/files
LOG="$OUT/checks.txt"
if [ "$STEP" = put ]; then
  W=$(mktemp -d)
  curl -sfL -o "$W/face.jpg" https://raw.githubusercontent.com/opencv/opencv/4.x/samples/data/messi5.jpg || { echo "FAIL 얼굴 사진 받기" >> "$LOG"; exit 0; }
  FONT=$(fc-list :lang=ko file | head -1 | cut -d: -f1)
  ffmpeg -hide_banner -loglevel error -y -loop 1 -i "$W/face.jpg" -t 4 -r 30 \
    -vf "scale=1280:720,drawbox=x=880:y=560:w=340:h=100:color=white:t=fill,drawtext=fontfile=$FONT:text='12가 3456':x=905:y=575:fontsize=64:fontcolor=black" \
    -c:v libx264 -pix_fmt yuv420p -g 30 -f mpegts "$W/$NAME.TS" || { echo "FAIL 시험 영상 만들기" >> "$LOG"; exit 0; }
  ffmpeg -hide_banner -loglevel error -y -ss 1 -i "$W/$NAME.TS" -frames:v 1 "$OUT/blur/before.png"
  adb shell ls -la $DIR/ $DIR/blackbox >> "$OUT/blur/ls.txt" 2>&1
  adb shell mkdir -p $DIR/blackbox/$DAY
  adb push "$W/$NAME.TS" $DIR/blackbox/$DAY/$NAME.TS >/dev/null && echo "PASS 시험 영상 넣기" >> "$LOG" || echo "FAIL 시험 영상 넣기" >> "$LOG"
  exit 0
fi
# check: 앱이 만든 사본을 기다린다 (최대 6분)
adb shell ls -laR $DIR/ >> "$OUT/blur/ls.txt" 2>&1
for i in $(seq 1 72); do
  if adb shell ls $DIR/blurred/$DAY/$NAME.mp4 >/dev/null 2>&1; then break; fi
  if adb shell ls $DIR/blurred/$DAY/$NAME.mp4.fail >/dev/null 2>&1; then adb pull $DIR/blurred/$DAY/$NAME.mp4.fail "$OUT/blur/" >/dev/null; echo "FAIL 모자이크 ($(cat "$OUT/blur/$NAME.mp4.fail"))" >> "$LOG"; exit 0; fi
  sleep 5
done
adb pull $DIR/blurred/$DAY/$NAME.mp4 "$OUT/blur/after.mp4" >/dev/null 2>&1 || { echo "FAIL 모자이크 사본이 6분 안에 안 생김" >> "$LOG"; adb logcat -d -s ClipBlur:V AndroidRuntime:E > "$OUT/blur/logcat.txt"; exit 0; }
adb pull $DIR/blurred/$DAY/$NAME.mp4.json "$OUT/blur/" >/dev/null 2>&1
adb logcat -d -s ClipBlur:V > "$OUT/blur/logcat.txt"
echo "PASS 모자이크 사본 생김 $(cat "$OUT/blur/$NAME.mp4.json" 2>/dev/null)" >> "$LOG"
ffmpeg -hide_banner -loglevel error -y -ss 1 -i "$OUT/blur/after.mp4" -frames:v 1 "$OUT/blur/after.png"
ffprobe -v error -show_entries stream=codec_type,codec_name,width,height,duration -of compact "$OUT/blur/after.mp4" >> "$OUT/blur/probe.txt" 2>&1
grep -q audio "$OUT/blur/probe.txt" && echo "FAIL 소리 트랙이 남음" >> "$LOG" || echo "PASS 소리 트랙 없음" >> "$LOG"
adb shell ls $DIR/blackbox/$DAY/$NAME.TS >/dev/null 2>&1 && echo "PASS 원본 그대로 있음" >> "$LOG" || echo "FAIL 원본이 없어짐" >> "$LOG"
rm -f "$OUT/blur/after.mp4"
