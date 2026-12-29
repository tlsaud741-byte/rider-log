#!/usr/bin/env bash
# 폰과 같은 종류의 칩(ARM 64비트)에서 음성 인식을 돌려 글이 맞는지, 얼마나 빠른지 본다. 칩 기능이 다른 폰을 흉내 내어 세 가지로.
set -euo pipefail
cd "$(dirname "$0")/.."; W=$(mktemp -d)
COMMIT=$(grep -oP '^COMMIT=\K\w+' voice/build.sh)
git init -q "$W/src"; git -C "$W/src" fetch -q --depth 1 https://github.com/dkaraush/tinyasr "$COMMIT"; git -C "$W/src" checkout -q FETCH_HEAD
(cd "$W/src" && cargo rustc --release --offline --lib --features c-api --crate-type staticlib)
gzip -dc "$W/src/models/ko.tzf.gz" > "$W/ko"; gzip -dc "$W/src/models/silero_vad.onnx.gz" > "$W/vad"
cc -O2 -I"$W/src/include" test/voice/bench.c "$W/src/target/release/libtinyasr.a" -o "$W/bench" -lm -lpthread -ldl
lscpu | grep -E 'Model name|MHz|Flags' | cut -c1-300
for k in i8mm dot neon; do for th in 1 2; do
  echo "== 칩 기능 $k, 스레드 $th"; TINYASR_KERNEL=$k "$W/bench" "$W/ko" "$W/vad" $th test/voice/*.wav > "$W/$k$th.tsv"; node test/voice/check.js "$W/$k$th.tsv"
done; done
