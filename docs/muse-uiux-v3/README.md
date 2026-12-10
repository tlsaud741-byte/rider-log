# Muse가 만든 UI/UX 틀 — 골목기록 (rider-log) v3

> **이 문서는 디자인 제안서입니다. 앱 코드는 바꾸지 않았습니다.**
> 작성: Muse (조물이) · 날짜: 2026-12-10
> 기준 소스: `tlsaud741-byte/rider-log` main 브랜치, 커밋 `4ca360c1cc5d4615a3f124c840934fa4f0111144`
> (README 기준 SHA `4984b4784434c300fb409fb26e4f655832737bfc`, `index.html` SHA `d2d2393ea8537be04208a869de65f0fbdd0a5f0a`)
> 브랜치: `muse-uiux-v3` — main에 머지하기 전, Claude가 이 문서로 검토하기 위한 용도입니다.

## 1. 이 틀이 나온 배경 (소스 기준)

`index.html` / `app.js`를 읽고 확인한 현재 앱의 톤앤매너:

- 이름: 골목기록 — 배달 정산·경로 기록 웹앱 (시범). 자료는 휴대폰 안에만 저장됩니다.
- 코드 속 디자인 주석: "Night Ride. 거의 검정 바탕, 카드는 한 단계 밝은 면, 포인트는 라임. 글꼴은 Pretendard, 실패하면 시스템 한글. 숫자는 크고 굵게, 고정폭."
- 현재 CSS 변수: `--bg:#0E0F12; --card:#17191E; --card2:#1E2128; --ink:#F4F5F7; --mut:#9AA0A8; --dim:#6E747C; --line:rgba(255,255,255,.08); --lime:#C6FF3D; --ink-on:#14180A; --stop:#FF5D63; --blue:#7EB6FF; --warn:#2A2618`
- 폰트 스택: Pretendard → `-apple-system`, Apple SD Gothic Neo, Noto Sans KR, system-ui. 지도는 Leaflet.
- 레이아웃: 스티키 반투명 다크 헤더 + 브랜드 + 상태 필, 본문 최대 720px, 카드 radius 20px, 오늘 실수령 숫자 `clamp(42px,13vw,60px)` · weight 800 · 고정폭 숫자, 3열 미니 스탯 카드, 주간 라임 막대 차트, 큰 원형 라임 REC 버튼(최대 176px, 홀드 진행 링), HUD 셀, Leaflet 지도 + 경로/범례, 하단 내비게이션.
- 탭 5개: `t-inc`(정산) / `t-rec`(기록) / `t-map`(지도) / `t-shop`(라이더 용품) / `t-data`(자료). 하단 내비는 `data-t` 값 inc/rec/map/shop/data.
- 정산 기능: 일/주/월/연 + 플랫폼 필터(전체/배민/쿠팡이츠), 이전/다음/지금 정산 이동, 오늘 기록 입력, 실수령(오늘/주/월), "오늘 기록 이미지" 공유, 하루 km 목표, 공제 설정, 내역, 플로팅 수입 넣기, 스크린샷으로 입력, 수동 수입·비용 입력.
- 기록 기능: 배터리 예외 버튼, REC 시작, 일시정지, 도착/정지 버튼, 턱, 정지, 위험 순간, 블랙박스 동기화/테스트 및 ±1분 보정.
- 지도 기능: 전체 보기, ⬡ 격자(hex) 토글(기본 켜짐), 이날 기록, 이날 기록 이미지, 위험 순간.
- 자료/프라이버시: 안드로이드 앱 다운로드/업데이트, 자료 내보내기(GPX/GeoJSON/CSV/ZIP), 블랙박스, 저장 공간, 설정, 사용법, 모든 자료 지우기. 저장소는 IndexedDB `golmok`(trips, points, bumps, stops, income, gaps, raw). 폰 안에만 저장.
- 가게 관리자: `shop-admin.html`, `shop.json`이 따로 있음. 점수·정산만 공유하고 원본 GPS는 나가지 않는 방향.
- 별도 작업대 `golmok-coverage`: 내보낸 궤적을 브라우저 안에서만 읽어 50m 격자로 동 단위 채점. 마포/서대문 10개 동(합정동, 서교동, 서강동, 망원1·2동, 연남동, 성산1·2동, 신촌동, 연희동), 65% 이상 통과. GPS를 서버에 올리지 않음.

## 2. 디자인 시스템 v3 (Night Ride, 다듬은 버전)

- **배경** `#0E0F12`, **카드** `#17191E`, **글자** `#F4F5F7`, **보조 글자** `#9AA0A8`, **포인트 라임** `#C6FF3D`
- **폰트: Pretendard만, 산세리프 통일.** 제목 800, 라벨 700, 본문 600, 숫자 800 + 고정폭(tabular). 세리프/손글씨/캘리그래피 금지. v2에서 제목·숫자가 세리프처럼 나온 문제가 있어 v3 프롬프트에서 명시적으로 금지했음.
- **카드 radius 20px, 알약(pill) 99px, 간격 16px, 하단 내비 5개(정산/기록/지도/용품/자료), 활성 탭 1개만 라임.**
- 여백을 넓게, 라임은 포인트로만 절제해서 쓰고, 버튼은 라임 솔리드 1개가 주인공이 되게 함.
- **숫자는 전부 예시입니다.** 실제 사용자 데이터가 아닙니다. 예시: 오늘 실수령 ₩128,400, 어제보다 +12%, 18건, 42.8km, ₩3,012/km, 배민 14건 ₩86,200, 쿠팡이츠 4건 ₩42,200, 기록 시간 1:24:36, 턱 3, 정지 5, 합정동 82%, 서교동 71%, 연남동 64%, 65% 통과, 수입 ₩142,000, 비용 -₩13,600, 공제 -₩0.

## 3. 전체 화면 12개

| # | 화면 | 탭(활성) | 핵심 내용 |
|---|------|----------|-----------|
| 01 | 정산 홈 | 정산 | 오늘 실수령 큰 숫자, 미니 스탯 3개, 주간 라임 막대 |
| 02 | 기록 | 기록 | REC 원형 버튼 + 홀드 링, HUD(시간/턱/정지), 일시정지 |
| 03 | 지도·커버리지 | 지도 | 어두운 지도 + 라임 경로, 동별 커버리지 바(합정동 82% 등), 65% 통과 표시 |
| 04 | 정산 상세·프라이버시 | 정산 | 수입/비용/공제 breakdown, "폰 안에만 저장" 안내 |
| 05 | 수입 넣기 | 정산 | 큰 금액 입력, 플랫폼 칩(배민/쿠팡이츠/바로고), 날짜·메모, 수입/비용 토글, 저장 |
| 06 | 스크린샷으로 입력 | 정산 | 스크린샷 미리보기 + 라임 하이라이트, OCR 결과(배민 14건 ₩86,200 등), "이대로 저장" |
| 07 | 도착 기록 | 기록 | 바텀시트, 위치(합정동·연남로 12), 도착 시간 22:41, 메모, 사진 썸네일, 취소/저장 |
| 08 | 오늘 기록 이미지 | 지도 | 공유용 카드(지도 경로 + 실수령 ₩128,400 + 18건·42.8km·합정동 82%), 사진첩에 저장 / 공유하기 |
| 09 | 라이더 용품 | 용품 | 카테고리 칩(전체/헬멧/가방/장갑), 상품 목록 + 가격 + 담기 |
| 10 | 자료·내보내기 | 자료 | 안드로이드 앱 받기, 자료 내보내기(GPX·GeoJSON·CSV·ZIP), 저장 공간 바, 모든 자료 지우기(빨강) |
| 11 | 설정·블랙박스 | 자료 | 하루 km 목표 50km 슬라이더, 공제 3.3% 토글, 블랙박스 연결 테스트, ±1분 보정, 알림 토글 |
| 12 | 가게 관리자 | 지도 | 라이더 3명, 정산 합계 ₩312,000, 평균 커버리지 74%, 라이더별 동·커버리지 바·정산액, 점수 내보내기 |

## 4. 목업 이미지 12장 (v3)

> **주의: 이미지 파일(.webp)은 GitHub 커넥터가 텍스트(UTF-8)만 푸시할 수 있어 이 저장소에 같이 들어가지 않았습니다.**
> 아래 링크는 Muse 저장소 임시 링크로, **2026-12-12 16:30 KST경 만료**됩니다. 링크가 만료되기 전에 Claude가 확인하거나, 로컬 git으로 이미지를 직접 커밋해 주세요.
> 원본 파일은 Muse 작업 공간 `~/workspace/imagine_media/`에 `media-generation-unified-design-system-v3-premi-0-*.webp` 이름으로 있습니다.
> 각 이미지의 생성 프롬프트는 5절에 있습니다. 프롬프트만으로도 같은 틀을 다시 만들 수 있습니다.

- 01 정산 홈: https://muse.ai/files/1524387470754856/3171638776514778/6wpobnwdxdsaj4t42gc23b5n/media-generation-unified-design-system-v3-premi-0-80815839-6dd0-4ce3-9b2c-c99297d1c613.webp
- 02 기록: https://muse.ai/files/1524387470754856/2577478146439564/h4h3eop6jfjnvbl039bz9dn0/media-generation-unified-design-system-v3-premi-0-482209a7-4b20-4596-936d-6179a6fb3968.webp
- 03 지도·커버리지: https://muse.ai/files/1524387470754856/1942973467081701/99rqhigrvwscc1febg4brcj2/media-generation-unified-design-system-v3-premi-0-d2525e01-9160-4ae3-974e-5fbe148655cb.webp
- 04 정산 상세·프라이버시: https://muse.ai/files/1524387470754856/1875292853666069/6vv4hdliekrhydfak7887h7v/media-generation-unified-design-system-v3-premi-0-41f52038-2b3c-47f5-afa5-727d415fcf62.webp
- 05 수입 넣기: https://muse.ai/files/1524387470754856/2243114596282988/ama3ym7qvhnxhhrxdgkaq23x/media-generation-unified-design-system-v3-premi-0-4ecf5516-cc65-4aeb-90d6-40f08168bd82.webp
- 06 스크린샷으로 입력: https://muse.ai/files/1524387470754856/30059556430347188/ooifr66f5tdblqm2xhgu6nsp/media-generation-unified-design-system-v3-premi-0-59c87f32-4fb6-4caf-98b9-b89bdfcc4b65.webp
- 07 도착 기록: https://muse.ai/files/1524387470754856/4586275718287573/9udwwmufw2s3s5nn0zryyytl/media-generation-unified-design-system-v3-premi-0-a6fd8448-f050-498b-9829-0a289aab713e.webp
- 08 오늘 기록 이미지: https://muse.ai/files/1524387470754856/1179525445023922/wzzzac9jjk70fqvl3jo3digr/media-generation-unified-design-system-v3-premi-0-dd5c1d17-6b0c-454a-8e2a-1bec4a8cc1b0.webp
- 09 라이더 용품: https://muse.ai/files/1524387470754856/2264230894154572/aoiobxziiablzipqonb44djq/media-generation-unified-design-system-v3-premi-0-20c60622-aea2-4c06-82c1-3f6f4972b46c.webp
- 10 자료·내보내기: https://muse.ai/files/1524387470754856/1725078515628828/n5cbew1r0tt5mhfk4xnpsboc/media-generation-unified-design-system-v3-premi-0-1d4a89d1-b13c-422a-a8da-48118d262553.webp
- 11 설정·블랙박스: https://muse.ai/files/1524387470754856/1539307084723011/bwt5pqmsmsz8vpfqm08qv5lu/media-generation-unified-design-system-v3-premi-0-4a96aff2-ade7-41b3-b8c6-5b9d1235a6b8.webp
- 12 가게 관리자: https://muse.ai/files/1524387470754856/3503269016512368/2yjt8uigb763ii9uvgnqxpys/media-generation-unified-design-system-v3-premi-0-ee8713be-669d-41a9-9381-431f185dad46.webp

## 5. 생성 프롬프트 (공통 틀 + 화면별 지시)

공통 프롬프트(모든 화면에 동일하게 적용):

> Unified design system v3, premium mobile app UI screenshot, vertical 9:16 phone screen. FONT: only clean Pretendard sans-serif for all Korean text and numbers, NO serif, NO handwritten, NO calligraphy. Headings 800, labels 700, body 600, numbers 800 tabular. COLORS: background #0E0F12, cards #17191E, ink #F4F5F7, muted grey #9AA0A8, lime accent #C6FF3D sparingly, thin white dividers. Radius 20px cards, 99px pills, generous padding, soft shadows, calm premium style. Clean, airy, highly readable, no extra text outside phone.

화면별 지시는 3절 표의 "핵심 내용"과 같습니다. 예: 05는 "큰 금액 입력 ₩86,200, 플랫폼 칩 배민(라임 선택)/쿠팡이츠/바로고, 날짜 2026-12-10, 메모 합정동 배달, 수입/비용 토글, 라임 저장 버튼, 하단 내비 정산만 활성" 식으로 구체화했습니다.

## 6. 목업의 한계 (Claude가 그대로 믿으면 안 되는 부분)

- 생성 이미지라 픽셀이 완벽하지 않습니다. 예: 03·12의 커버리지 바가 왼쪽 끝에서 살짝 떨어져 시작하는 경우가 있고, 07에 작은 "07" 라벨이, 06 미리보기에는 배달 앱이 아니라 음식 사진이 들어간 경우가 있습니다. 10에서는 "모든 자료 지우기"가 저장 공간 카드 안에 합쳐졌습니다.
- v1에서는 기록 화면에 "턱 3회 / 3회" 같은 중복, 지도 화면에 활성 탭 2개, 범위 밖 동(도화동/공덕동)이 있었고, v2에서는 세리프 혼용이 있었습니다. v3에서 대부분 고쳤지만 위의 잔흔은 남아 있습니다.
- 숫자는 전부 예시입니다. 실제 정산 로직·공제율·커버리지 계산(50m 격자, 65% 통과)은 `app.js`와 `golmok-coverage`의 기존 규칙을 그대로 써야 합니다.

## 7. Claude에게 물어볼 것 (사용자가 Claude 세션에서 확인할 질문)

1. 이 v3 토큰(색·radius·폰트 weight)이 지금 `index.html`의 CSS 변수와 충돌하는 곳이 있나? 충돌하면 어느 쪽을 기준으로 정리하는 게 좋나?
2. 12개 화면을 지금 앱 구조(정산/기록/지도/용품/자료 5탭 + 시트/모달)에 그대로 얹을 수 있나? 안 되는 화면이 있으면 어떻게 나누는 게 좋나?
3. "폰 안에만 저장" 프라이버시 주장을 이 UI에서 더 잘 드러내려면, 04·08·10·12의 문구를 어떻게 바꾸는 게 좋나? (원본 GPS는 나가지 않는다는 점 포함)
4. 이 틀을 적용할 때 가장 먼저 바꿀 화면 3개를 골라주고, 그 이유와 리스크를 말해줘. (앱 코드는 이 브랜치에서 바꾸지 말고, 판단만 해줘.)
5. 이미지 파일(.webp 12장)을 이 저장소에 `docs/muse-uiux-v3/images/`로 직접 커밋해 달라는 요청이 있으면, 로컬 git으로 추가하고 이 문서 4절의 임시 링크를 상대 경로 이미지로 바꿔줘.
