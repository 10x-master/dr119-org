# Dr.119 (dr119.org) 요구사항 및 QA 결함 전수 추적표

> **강제 기준 (`.agents/rules/dr119-promise-rules.md`)**
> - **✅ 실서버 완료**: 화면 + Supabase 실서버 DB 저장/조회 + 라이브 배포(`completed/success`) + 실데이터 검증 완료
> - **🟡 화면·로컬만 됨**: UI 및 브라우저 `localStorage` 로직만 존재 (다른 기기·관리자에서 조회 불가 — **완료 아님**)
> - **🔴 실측 결함/보안 취약점**: 코드·보안 전수 점검에서 확인된 실제 오류 (`file:line` 근거)
> - **❌ 미구현**: 코드 미작성 또는 외부 연동(알림톡/PG) 착수 전

---

## 1. 대표님 요구사항 전수 분류 (팩트 기준)

| # | 대표님 요구 항목 | 현재 상태 | 실제 동작 현황 (팩트) | 미완료 사유 / 필수 보완 |
| :-: | :--- | :-: | :--- | :--- |
| 1 | 고객 접수 6자리 PIN 보안(SHA-256) | 🟡 부분 완료 (결함 있음) | 접수 시 PIN 해시 저장됨 (`orders`), 단 조회 시 `localStorage` 우회·전체 주문 다운로드 보안 결함 발견 (`P0-3`) | Supabase RPC 서버 검증으로 전환 필요 |
| 2 | 탑소닉 실사진·국산 듀라소닉 문구·자발적 후기·메인 푸터 | ✅ 실서버 완료 | `index.html`, `landing.html` 라이브 반영 완료 | 단, `landing.html` 문의 폼(`dr119_topsonic_inquiries`)은 로컬 전용이라 DB 연동 필요 |
| 3 | 더미 데이터 전면 삭제 | ✅ 실서버 완료 | `dr119-core.js` 시드 비움 + 기존 로컬 더미 삭제 배포 완료 | - |
| 4 | 우측 `평생수익 창업·부업` 반짝임(요술봉) 버튼 | ✅ 실서버 완료 | `index.html` 우측 하단 도크에 노출 완료 | 모바일 하단 바 `앱설치` 버튼 클릭 핸들러 누락 별도 수정 필요 (`P1-4`) |
| 5 | 영업 파트너 가입(5대 사업, 1년 연장, 명함/도무송/유포지/강접 스티커, 카카오 노란색 키트) | 🟡 화면·로컬만 됨 | 화면/QR 생성/복사 UI만 있고 **`localStorage` 전용** (`partner-apply.html:529, 627`), `agents` 테이블 미등록 | Supabase `partners`·`kit_orders` 테이블 신설 및 실서버 REST 연동 필요 |
| 6 | **소개자(후원자) 관리 및 하위 파트너 매출 추적** | 🟡 화면·로컬만 됨 | `?sponsor=` 링크 인식과 `partner-hub.html` 화면만 존재, **타 기기 가입자/매출 집계 불가** | Supabase `partners(sponsor_code)` + `affiliate_sales` 실서버 조인·집계 연동 필요 |
| 7 | 파트너 품목 제안·관리자 소통 커뮤니티 | 🟡 화면·로컬만 됨 | `partner-hub.html:222, 255`에 글쓰기 UI만 있고 **본인 브라우저에만 저장**, 관리자 답변 화면 없음 | Supabase `partner_community` 연동 + `admin.html` 답변 탭 추가 필요 |
| 8 | 역경매·인테리어 2단계 실측·100점 평가·평면도 라이브러리 | 🟡 화면·로컬만 됨 | `schema.sql`에 DDL은 있으나 **Supabase 미실행**, `dr119-core.js:953-1341` 전부 `localStorage` 전용 | `schema.sql` Supabase 실행 + REST API 연동 필요 |
| 9 | 1차 전화 상담 기록 저장 및 고객 조회 연동 | 🔴 버그 (로컬 전용) | `dr119-core.js:813-836` `saveConsultation`이 Supabase에 저장 안 함, `orderToRow`/`rowToOrder`에서 `consultation` 누락 | `orderToRow`/`rowToOrder` 및 `saveConsultation` Supabase 연동 수정 필요 |
| 10 | 카카오 간편 로그인(전화번호 포함) 실운영 | 🟡 설정 대기 | SDK 코드·오류 폴백 반영, 콘솔 `dr119.org` 도메인 및 비즈 앱(전화번호) 설정 미확정 | 카카오 콘솔 도메인 등록 또는 `today.or.kr` 비즈 앱 키 교체 필요 |
| 11 | 관리자 페이지(`admin.html`) 파트너 키트·커뮤니티 관리 탭 | ❌ 미구현 | `admin.html`에 명함/스티커 주문·커뮤니티 답변 관리 탭 없음 | 탭 신설 및 상태 관리(제작/발송/답변) 구현 필요 |
| 12 | 영업사원 가입 시 발급 코드·QR·안내문 자동 발송(알림톡/SMS) | ❌ 미구현 | 화면 복사만 가능, 자동 발송 서버 없음 | Supabase Edge Function + 솔라피/알리고 연동 필요 |
| 13 | 역경매 초음파 세척기 `신품 / 인증중고 / 모두 비교` 선택 | ❌ 미구현 | `auction.html` 입력 폼에 선택 옵션 미반영 | 라디오 선택 UI + `auctions` 컬럼 연동 필요 |
| 14 | PG 결제(NHN KCP·토스) + 에스크로(계약금 30%·7일 검수·세척기 즉시 정산) | ❌ 미구현 | 정책 합의 완료, 테이블/코드 착수 전 | 결제/정산 테이블 4종 + 듀얼 PG 어댑터 구현 필요 |

---

## 2. 코드·보안 + 라이브 브라우저 전수 점검 실측 결함 (2026-11-30 기준)

### 🚨 테스트 영업사원 가상 가입 실측 결과 (`partner-apply.html`) — **실패 (FAIL)**
- **실측 원인 (`P0-0` 최긴급)**: `https://www.dr119.org/partner-apply.html:660`에서 **`Uncaught SyntaxError: Invalid or unexpected token`** 발생 (`w.document.write(...)` 내부 `</script>` 미이스케이프).
- **증상**: 푸터 아래에 `'); w.document.close(); }); })();` 원시 JS 코드가 노출되며, 페이지 내 모든 스크립트가 중단됨.
- **검증 결과**:
  1. `"카카오로 1초 만에 파트너 시작하기"` 클릭 → **무반응 (FAIL)**
  2. 고유 발급 코드 생성 → **실패 (FAIL)**
  3. 동적 QR 생성 / 추천 문구 복사 / 스티커 제작 신청 → **버튼 전부 비활성·작동 불가 (FAIL)**
  4. `partner-hub.html` 세션 연계 → **테스트 불가 (FAIL)**

### 🔴 P0 치명적 결함 (즉시 수정 필요)
0. **`P0-0` `partner-apply.html:660` JS 구문 오류로 파트너 가입 전면 먹통** (위 실측 결과).
1. **`P0-1` Supabase RLS 정책 전면 개방** (`schema.sql:275-320`): 11개 테이블이 `USING (true)`로 누구나 조회/수정/삭제 가능하며, `products`·`affiliate_sales`는 RLS 자체가 꺼져 있음.
2. **`P0-2` 관리자 인증 클라이언트 전용 우회 가능** (`dr119-core.js:1393-1467`, `admin.js:754-756`): `ADMIN_AUTH_HASH`가 `window.Dr119.ADMIN_AUTH_HASH`로 공개 노출되어 `sessionStorage` 1줄로 관리자 화면 우회 가능.
3. **`P0-3` 고객 조회 시 전체 주문 PII 다운로드 + PIN 우회** (`dr119-core.js:870-874`, `script.js:252-263, 808-834`): 조회 시 전체 `orders`를 브라우저로 내려받고, `localStorage('dr119_kakao_phone')` 조작으로 PIN 검증 우회 가능.
4. **`P0-4` B2B 대리점 지원 폼 실행 오류(먹통)** (`script.js:1003`): 폼 제출 시 존재하지 않는 `D.api.submitPartnerLead()`를 호출해 `TypeError` 발생.
5. **`P0-5` 신규 기능 전면 `localStorage` 고립** (`dr119-core.js:813-1341`, `landing.html:1104-1115`): 1차 상담·역경매·제휴상품·파트너가입·커뮤니티·탑소닉문의가 Supabase에 저장되지 않음(탑소닉 문의는 읽는 화면조차 없음).

### 🟠 P1 주요 결함
1. **`P1-1` 저장형 XSS 취약점** (`script.js:790-795`, `auction.html:978-1084`, `partner-apply.html:660`): 사용자 입력값이 `escapeHTML` 없이 `innerHTML`/`document.write`에 삽입됨.
2. **`P1-2` 총판 대시보드(`partner.html`) 무인증 접근** (`partner.html:19-21`, `partner.js:140`): 로그인 없이 누구나 고객 연락처 조회 및 `orders` 상태 변경 가능.
3. **`P1-3` 카카오 폴백 무검증 파트너 코드 발급** (`partner-apply.html:544-591`): 이름만 임의 입력해도 즉시 활성 파트너 코드 발급.
4. **`P1-4` 모바일 하단 바 `앱설치` 버튼 먹통** (`index.html:862-865`, `script.js:631`): 클릭 이벤트가 데스크톱 버튼에만 연결됨.
5. **`P1-5` 화물 운임 계산기 `"✓ undefined"` 노출** (`auction.html:1250`, `dr119-core.js:1377-1386`): 없는 속성 `res.recommendation` 참조.
6. **`P1-6` `landing.html` ↔ `index.html`/`auction.html` QR 귀속 키 불일치** (`landing.html:840-849` vs `dr119-core.js:64`): `dr119_first_agent_id` vs `dr119_attribution`으로 나뉘어 유입 추적 단절.

### 🟡 P2/P3 및 라이브 UI·모바일 실측 결함 (`1280x800` / `390x844`)
- **`index.html`**: 데스크톱 우측 도크가 휴대폰 폼 테두리와 겹침 / 모바일 상단 180px 빈 여백 / 모바일 `메뉴 열기` 버튼 무반응 / 스크롤 시 유튜브 iframe이 하단 고정 바를 가림
- **`landing.html`**: 이미지 9개 정상 로드, 단 모바일 상단 헤더 5개 링크가 세로로 깨져 배너 침범 / 하단 상담 폼 모바일 2열 좁음
- **`partner-apply.html`**: 모바일 헤더 부제 4줄 겹침 / 노란 배경(`#fee500`) 위 QR URL·비활성 버튼 대비 낮음 / `"4대 확장 사업"` ↔ `"5대 확장 사업"` 문구·그리드 불일치
- **`partner-hub.html`**: 비로그인 초기 화면에 `260,000원`·`400,000원`·`9건` 노출 / 모바일 5~6열 표 가로 스크롤 없이 글자 세로 깨짐(`400,000/원`)
- **`auction.html`**: 모바일 헤더 2줄 넘침 / 하단 고정 CTA가 콘텐츠 가림 / 빠른 견적 칩 활성화 불일치(`auction.html:463, 475-479`)
- **`admin.html`**: 초기 인증 화면 정상(콘솔 오류 0), 단 `body` 높이 부족으로 하단 배경 끊김(`min-height: 100vh` 필요)
- **기타 코드/성능**: `images/cho02.png`(6.7MB 미사용) 제거 및 `images/03cho.png`(1.24MB) 최적화 / `dr119-core.js:518` `localhost` 운영 DB 오염 방지 / `sw.js` 관리자 캐싱 제외 / `og:image` 추가
