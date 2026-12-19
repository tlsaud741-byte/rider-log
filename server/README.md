# RoadPixel 주행 데이터 받는 서버

`api.roadpixel.co.kr` 에서 돌아가는 작은 프로그램(파이썬, 추가 설치 없음).
- `PUT /v1/live/<기기번호>/<세션>/<NNNN.json>` 위치·충격 기록 조각
- `PUT /v1/clips/<기기번호>/<날짜>/<이름>.mp4` 모자이크한 영상
- `DELETE /v1/me/<기기번호>` 내가 올린 것 전부 지우기
- 인증: `Authorization: Bearer <기기 비밀키>` (처음 보낸 키의 해시만 저장)
- 수입·메모·사진 항목은 서버가 한 번 더 걸러서 저장하지 않음
- 기기당 3GB, 디스크 여유 5GB 미만이면 거절
- 저장 위치 `/var/lib/roadpixel/`, 설치 `install.sh`
