# RoadPixel 주행 데이터 받는 서버

`api.roadpixel.co.kr` 에서 돌아가는 작은 프로그램(파이썬, 추가 설치 없음).
- `PUT /v1/live/<기기번호>/<세션>/<NNNN.json>` 위치·충격 기록 조각
- `PUT /v1/clips/<기기번호>/<날짜>/<이름>.mp4` 모자이크한 영상
- `DELETE /v1/me/<기기번호>` 내가 올린 것 전부 지우기
- 인증: `Authorization: Bearer <기기 비밀키>` (처음 보낸 키의 해시만 저장)
- 수입·메모·사진 항목은 서버가 한 번 더 걸러서 저장하지 않음
- 기기당 3GB, 디스크 여유 5GB 미만이면 거절
- 저장 위치 `/var/lib/roadpixel/`, 설치 `install.sh`

## 보안 (브랜치 server-harden)
- 새 기기 등록 문지기: IP 하나당 하루 3대, 서버 전체 하루 30대, 총 300대까지. 새 기기는 처음 3일 300MB까지만 저장. 영상은 이미 등록한 기기만.
- 새 기기 받기 멈춤(비상): `sudo touch /etc/roadpixel/closed` / 다시 열기: `sudo rm /etc/roadpixel/closed`
- 요청 속도 제한(IP 분당 120, 기기 분당 30), 틀린 키 10분에 20번이면 그 IP 1시간 차단, 동시 연결 64개까지, 느린 연결 60초에 끊음.
- 영상은 진짜 mp4(ftyp)만, 기록은 JSON 객체(깊이 12 이하)만. 기록에는 IP 대신 짧은 해시만.
- Caddy: HSTS·nosniff·Server 헤더 숨김, 시간 제한, /v1/ 밖은 404.
- 서버: SSH 비밀번호·root 로그인 금지(열쇠만), fail2ban(SSH 5번 틀리면 1시간~하루 차단), 보안 업데이트 매일 자동(필요 시 04:30 재시작), systemd 격리(쓰기는 /var/lib/roadpixel 만), 커널 네트워크 기본 방어.
- 시험: 가짜 요청 25가지 로컬 시험 통과.
- 보관 기간 2년: 매일 03:30 에 올린 지 730일 지난 기록·영상을 지움 (roadpixel-retention.timer, /opt/roadpixel/retention.sh). 지금 바로 돌려 보기: `sudo systemctl start roadpixel-retention`

## 중복 막기 · 원본/가공본 · 입구 노트 (브랜치 server-harden)
- 중복 막기: 기록 조각 안의 점·충격·정차·끊김 하나하나를 (종류, 시각, 위치 1m) 지문으로 `index.db`(SQLite)에 적고, 이미 받은 기록은 저장하지 않는다. 같은 기기든 다른 기기든 같다. 새 기록이 하나도 없는 조각은 파일을 만들지 않고 `{"new":0,"dup":N}` 로 답한다(앱은 200이면 보낸 걸로 본다). 같은 경로에 다른 내용이 오면 덮어쓰지 않고 새 이름으로 저장.
- 이미 쌓인 중복은 건드리지 않는다. 처음 켜질 때 index.db 만 채운다. 점검: `sudo -u roadpixel python3 -I /opt/roadpixel/dedupe_tool.py report` (보고만). 정리는 `apply` — 원래 파일을 `dup-trash/` 로 옮기고 중복만 뺀 파일로 바꾼다. 사용자 확인 뒤에만.
- 원본 = `live/`, `clips/` (삭제 요청, 2년 뒤 지움). 새 원본이 오면 기기를 `processed/queue/` 에 넣고, 10분 조용하거나 첫 원본 후 1시간이 지나면 `process.py` 가 `avprep.py` 규칙(처음·끝 200m, 문 앞 30m, 달린 적 없는 칸 제외)으로 `processed/private/<기기>/` 와 `processed/shareable/<익명>/` 을 만든다. 가공본은 2년 지움에 걸리지 않는다. 삭제 요청 시 private 는 지우고 shareable(기기 번호와 이어지지 않는 이름, 손님 집·집 주변 뺀 격자 자료)은 남긴다 (`RP_KEEP_SHAREABLE=0` 이면 같이 지움).
- 앱이 '방문(문 앞)' 목록을 안 보내므로 문 위치 = 2분 넘게 선 자리 + 그 기기의 입구 노트. 실제보다 넉넉히 빠진다.
- 입구 노트: `PUT /v1/doors/<기기>` (내 노트 전체 교체, 같은 걸 또 보내도 한 벌), `GET /v1/doors/<기기>?bbox=남,서,북,동[&me=1]` (다른 라이더들의 노트, 약 6m 안은 한 입구로 합침, 한 변 0.2도 이하). 저장하는 건 위치(1m)·방향 낱말·걸은 m·헤맴·횟수·달뿐이고 글자 칸이 없어 비밀번호가 들어갈 수 없다.
- 시험: `python3 server/test_server.py`

## 가공을 따로 돌리기 · 메모리 (브랜치 raw-rate-server)
- 가공은 `roadpixel-process.timer`(1분마다) → `roadpixel_server.py --process-due` 가 한다. 받는 프로그램(`RP_WORKER=off`)과 다른 서비스라서, 가공이 메모리 한도(1GB)를 넘어도 기록 받기는 멈추지 않는다. 지금 바로 돌려 보기: `sudo systemctl start roadpixel-process`, 지난 결과: `journalctl -u roadpixel-process -n 20`
- 원본 조각(json)은 새로 온 묶음만 읽어 `processed/cache/<기기>/` 의 작은 파일로 바꿔 두고, 가공은 하루 치씩 읽는다. 결과 파일은 예전 방식과 한 글자도 다르지 않다. 하루 8시간 기록으로 재면 8일치 635MB → 104MB, 60일치 189MB·34초(두 번째부터 22초).
- `processed/cache` 는 언제든 지워도 원본에서 다시 만든다. 삭제 요청, 2년 보관 기간 때 원본과 함께 지워진다.
- 진동 원본이 위치 기록보다 먼저 오면, 일주일 동안은 다음 가공 때 1초 요약을 다시 만든다.
- 시험: `python3 server/test_process.py`

## 같은 사람의 여러 번호 합치기
- 앱을 새로 깔면 기기 번호가 바뀐다. 한 사람으로 합치기: `sudo -u roadpixel python3 -I /opt/roadpixel/roadpixel_server.py --same <옛 번호> <지금 번호>` (앞 네 글자만 적어도 됨). 되돌리기: `--same-undo <옛 번호>`. 1분 안에 다시 가공한다.
- 원본은 번호별로 그대로 두고 `same.json` 에 짝만 적는다. 가공본(`processed/private`, `processed/shareable`)은 지금 번호 하나로 나온다.
- 새 앱의 운행 번호는 1부터 다시 시작하므로 옛 번호의 운행은 따로 가른다. 한 운행이 두 번호에 나뉘어 있으면(시간이 겹치고 짝이 하나뿐) 한 운행으로 잇는다. 두 번호가 같은 초를 함께 적었으면 지금 번호 것만 쓴다.
- 입구 노트의 라이더 수(`riders`)는 기기 수가 아니라 사람 수다.
- 삭제 요청: 지금 번호에서 지우면 합쳐진 옛 번호 기록도 함께 지운다. 옛 번호에서 지우면 옛 기록만 지우고 가공본을 다시 만든다.
- 날마다 기록이 다 왔는지 보기(읽기만 함): `curl -fsSL https://raw.githubusercontent.com/tlsaud741-byte/rider-log/raw-rate-server/server/days.py | sudo python3 -I -` (며칠 치를 볼지는 끝에 숫자, 기본 3일). 날짜별 점 수·시간대·마지막 도착, 폰에서 못 올라온 줄이 있으면 그 시간대. 위치는 찍지 않는다. 시험 `python3 -m unittest test_days`.
