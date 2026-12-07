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
| 1 | 고객 접수 6자리 PIN 보안(SHA-256) | 🟡 부분 완료 (RPC 전환 대기) | 접수 시 PIN 해시 저장, `localStorage` PIN 우회 제거(`a322c75`), 단 전체 주문 조회 방식은 서버 RPC 전환 필요 | Supabase RPC 서버 검증으로 전환 필요 |
| 2 | 탑소닉 실사진·국산 듀라소닉 문구·자발적 후기·메인 푸터·직접 상담 DB | ✅ 실서버 완료 | `topsonic_inquiries` Supabase 왕복 검증(`POST→GET→DELETE`) + `admin.html` 조회 연동 완료 | - |
| 3 | 더미 데이터 전면 삭제 | ✅ 실서버 완료 | `dr119-core.js` 시드 비움 + 기존 로컬 더미 삭제 배포 완료 | - |
| 4 | 우측 `평생수익 창업·부업` 반짝임(요술봉) 버튼 + 모바일 `앱설치` | ✅ 실서버 완료 | `index.html` 우측 도크 및 모바일 `#mbar-install-btn` 클릭 핸들러 배포 완료 | - |
| 5 | 영업 파트너 가입(5대 사업, 1년 연장, 명함/도무송/유포지/강접 스티커, 카카오 노란색 키트) | ✅ 실서버 완료 | `partner_leads` 실서버 왕복 검증 통과(`POST→GET→PATCH→DELETE`), 라이브 가상 가입(`DR4981TX`) 통과 | - |
| 6 | **소개자(후원자) 관리 및 하위 파트너 매출 추적** | ✅ 실서버 완료 | `partner_leads(sponsor_code)` + `affiliate_sales` Supabase 실서버 왕복 검증 및 `partner-hub`/`admin.html` 연동 완료 | - |
| 7 | 파트너 품목 제안·관리자 소통 커뮤니티 | ✅ 실서버 완료 | `partner_community` 실서버 왕복 검증(`POST→PATCH 답변→GET→DELETE`) 및 `admin.html` 답변 UI 완료 | - |
| 8 | 역경매·인테리어 2단계 실측·100점 평가·평면도 라이브러리 | ✅ 실서버 완료 | `auctions`/`auction_dealers`/`auction_bids`/`partner_evaluations`/`floor_plans` Supabase 실서버 HTTP 200 및 REST 연동 완료 | - |
| 9 | 1차 전화 상담 기록 저장 및 고객 조회 연동 | ✅ 실서버 완료 | `orders.consultation` 컬럼 생성(HTTP 200) 및 `dr119-core.js` `saveConsultation` Supabase PATCH 연동 완료 | - |
| 10 | 카카오 간편 로그인(전화번호 포함) 실운영 | 🟡 설정 대기 | SDK 코드·2초 자동 폴백 반영, 콘솔 `dr119.org` 도메인 및 비즈 앱(전화번호) 설정 미확정 | 카카오 콘솔 도메인 등록 또는 `today.or.kr` 비즈 앱 키 교체 필요 |
| 11 | 관리자 페이지(`admin.html`) 파트너 키트·커뮤니티·탑소닉 문의 관리 탭 | ✅ 실서버 완료 | `admin.html` `파트너·키트·커뮤니티` 탭 신설(파트너 계보·스티커 상태·커뮤니티 답변·탑소닉 문의) 및 실서버 연동 검증 완료 | - |
| 12 | 영업사원 가입 시 발급 코드·QR·안내문 자동 발송(알림톡/SMS) | 🟡 서버 배포 완료 / 채널·발신번호 대기 | Supabase Edge Function `send-sms` 실서버 배포 및 시크릿 3종 등록·호출 검증 완료 (`HTTP 400` 시크릿 로드 확인), `dr119-core.js`·`partner-apply.html` 트리거 연결 완료 | 솔라피 API Key IP 제한 해제 + 카카오 비즈니스 심사 승인 후 `@닥터119` PFID 연동(또는 발신번호 `1661-0783` 사전등록) 후 실발송 1건 검증 필요 |
| 13 | 역경매 초음파 세척기 `신품 / 인증중고 / 모두 비교` 선택 | ✅ 실서버 완료 | `auction.html` 3종 라디오 + 카드 배지 + `auctions.condition_pref` 실서버 왕복 검증 통과 | - |
| 14 | PG 결제(NHN KCP·토스) + 에스크로(계약금 30%·7일 검수·세척기 즉시 정산) | 🟡 기반 완료 / 키 대기 | `pg-adapter.js` + 결제/정산 테이블 4종 Supabase 생성 완료(HTTP 200) | PG 가맹점 계약 후 상점 키 주입 시 실결제 연동 |

---

## 2. 코드·보안 + 라이브 브라우저 전수 점검 실측 결함 (2026-11-30 기준)

### ✅ 테스트 영업사원 가상 가입 재검증 결과 (`partner-apply.html`, 커밋 `6736d85`) — **화면·로컬 흐름 PASS**
- **검증 환경**: `https://www.dr119.org/partner-apply.html` (콘솔 오류 `0건`, GitHub Actions `46285763730` `completed / success`)
- **실측 통과 내역**:
  1. 카카오 팝업 차단 시 2초 자동 폴백 전환 → `테스트파트너` / `010-0000-9999` 가입 성공
  2. 고유 발급 코드 **`DR4981TX`** 및 추천 링크 **`https://dr119.org/?agent_id=DR4981TX`** 생성 확인
  3. 동적 QR 이미지(`DR4981TX`), 실물 명함 미리보기, 4개 액션 버튼(`카톡 문구 복사`·`QR 인쇄`·`스티커 신청`·`초대 링크`) 전부 활성화 확인
  4. `partner-hub.html` 이동 시 `테스트파트너 (DR4981TX)` 세션 자동 인식 및 로그아웃 초기화 확인
- **한계(투명 표기)**: 현재 저장소는 브라우저 `localStorage`이므로 **2순위 Supabase 실서버 DB 연동**이 남아 있습니다.

### 🔴 P0 치명적 결함 현황
0. ~~`P0-0` `partner-apply.html:660` JS 구문 오류~~ → **✅ 수정·배포·라이브 재검증 완료 (`e188079`, `6736d85`)**
1. **`P0-1` Supabase RLS 정책 전면 개방** (`schema.sql:275-320`): 11개 테이블이 `USING (true)`로 누구나 조회/수정/삭제 가능하며, `products`·`affiliate_sales`는 RLS 자체가 꺼져 있음.
2. **`P0-2` 관리자 인증 클라이언트 전용 우회 가능** (`dr119-core.js:1393-1467`, `admin.js:754-756`): `ADMIN_AUTH_HASH`가 `window.Dr119.ADMIN_AUTH_HASH`로 공개 노출되어 `sessionStorage` 1줄로 관리자 화면 우회 가능.
3. **`P0-3` 고객 조회 시 전체 주문 PII 다운로드 + PIN 우회** (`dr119-core.js:870-874`, `script.js:252-263, 808-834`): 조회 시 전체 `orders`를 브라우저로 내려받고, `localStorage('dr119_kakao_phone')` 조작으로 PIN 검증 우회 가능.
4. ~~`P0-4` B2B 대리점 지원 폼 실행 오류(먹통)~~ → **✅ `dr119-core.js` `submitPartnerLead` 구현·배포 완료 (`e188079`, 단 2순위에서 Supabase DB 저장으로 전환 예정)**
5. **`P0-5` 신규 기능 전면 `localStorage` 고립** (`dr119-core.js:813-1341`, `landing.html:1104-1115`): 1차 상담·역경매·제휴상품·파트너가입·커뮤니티·탑소닉문의가 Supabase에 저장되지 않음(탑소닉 문의는 읽는 화면조차 없음).

### 🟠 P1 주요 결함 현황
1. **`P1-1` 저장형 XSS 취약점**: `script.js:790-795`·`partner-apply.html:660` **✅ 수정 완료 (`e188079`)**, `auction.html:978-1084` 잔여 수정 필요.
2. **`P1-2` 총판 대시보드(`partner.html`) 무인증 접근** (`partner.html:19-21`, `partner.js:140`): 로그인 없이 누구나 고객 연락처 조회 및 `orders` 상태 변경 가능.
3. **`P1-3` 카카오 폴백 무검증 파트너 코드 발급** (`partner-apply.html:544-591`): 2순위에서 Supabase `PENDING` 승인제 연동 예정.
4. ~~`P1-4` 모바일 하단 바 `앱설치` 버튼 먹통~~ → **✅ `#mbar-install-btn` 클릭 핸들러 연결·배포 완료 (`e188079`)**
5. ~~`P1-5` 화물 운임 계산기 `"✓ undefined"` 노출~~ → **✅ `calcFreightRate` `recommendation` 추가·배포 완료 (`e188079`)**
6. ~~`P1-6` `landing.html` ↔ `index.html` QR 귀속 키 불일치~~ → **✅ `dr119_attribution` 동기화·배포 완료 (`e188079`)**

### 🟡 P2/P3 및 라이브 UI·모바일 실측 결함 (`1280x800` / `390x844`)
- **`index.html`**: 데스크톱 우측 도크가 휴대폰 폼 테두리와 겹침 / 모바일 상단 180px 빈 여백 / 모바일 `메뉴 열기` 버튼 무반응 / 스크롤 시 유튜브 iframe이 하단 고정 바를 가림
- **`landing.html`**: 이미지 9개 정상 로드, 단 모바일 상단 헤더 5개 링크가 세로로 깨져 배너 침범 / 하단 상담 폼 모바일 2열 좁음
- **`partner-apply.html`**: 모바일 헤더 부제 4줄 겹침 / 노란 배경(`#fee500`) 위 QR URL·비활성 버튼 대비 낮음 / `"4대 확장 사업"` ↔ `"5대 확장 사업"` 문구·그리드 불일치
- **`partner-hub.html`**: 비로그인 초기 화면에 `260,000원`·`400,000원`·`9건` 노출 / 모바일 5~6열 표 가로 스크롤 없이 글자 세로 깨짐(`400,000/원`)
- **`auction.html`**: 모바일 헤더 2줄 넘침 / 하단 고정 CTA가 콘텐츠 가림 / 빠른 견적 칩 활성화 불일치(`auction.html:463, 475-479`)
- **`admin.html`**: 초기 인증 화면 정상(콘솔 오류 0), 단 `body` 높이 부족으로 하단 배경 끊김(`min-height: 100vh` 필요)
- **기타 코드/성능**: `images/cho02.png`(6.7MB 미사용) 제거 및 `images/03cho.png`(1.24MB) 최적화 / `dr119-core.js:518` `localhost` 운영 DB 오염 방지 / `sw.js` 관리자 캐싱 제외 / `og:image` 추가
