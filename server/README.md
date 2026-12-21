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

## 영상 분석 (install-analyze.sh)
- 올라온 모자이크 영상을 10분마다 훑어 차·사람·자전거·오토바이·버스·트럭·신호등·정지표지를 찾아 `<영상>.det.json` 으로 저장 (초당 2장, 한 번에 영상 1개, 인터넷 없음).
- 모델 YOLOX-s (Apache-2.0, 상업 이용 가능), 실행 OpenCV dnn (Apache-2.0). Ultralytics YOLO(AGPL)는 쓰지 않음.

- 영상 원본 정리 (clip-retention): 분석이 끝난 영상은 7일 뒤, 분석 실패는 14일 뒤 지우고, 기기 한 대가 2.4GB를 넘으면 오래된 분석 끝 영상부터 지움. 분석 결과(.det.json)와 대표 장면 사진 2장(.snap1/2.jpg)은 남음. 분석 프로그램(analyze.py) 안에서 10분마다 같이 돌아감.
