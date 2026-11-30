-- ============================================================================
-- Dr.119 (dr119.org) 통합 마이그레이션 SQL (1번 + 2번 전체 일괄 적용)
-- Supabase SQL Editor에 전체 붙여넣기 후 Run 1회 실행 (재실행 안전/멱등)
-- ============================================================================

-- 0. orders 테이블 1차 상담 컬럼 보강
ALTER TABLE orders ADD COLUMN IF NOT EXISTS consultation JSONB NOT NULL DEFAULT '{}';

-- 1. 입점/제휴사 등록 상품
CREATE TABLE IF NOT EXISTS products (
  id                TEXT PRIMARY KEY,
  vendor_name       TEXT NOT NULL,
  name              TEXT NOT NULL,
  category          TEXT NOT NULL,
  price             INTEGER NOT NULL,
  supply_price      INTEGER NOT NULL,
  partner_share_pct NUMERIC(5, 2) NOT NULL DEFAULT 10.0,
  specs             TEXT NOT NULL DEFAULT '',
  description       TEXT NOT NULL DEFAULT '',
  image_url         TEXT NOT NULL DEFAULT '',
  status            TEXT NOT NULL DEFAULT 'ACTIVE',
  created_at        TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- 2. QR 영업자 1년간 수익 배분 실적 (agents 및 partner_leads 코드 모두 수용)
CREATE TABLE IF NOT EXISTS affiliate_sales (
  sale_id           TEXT PRIMARY KEY,
  agent_id          TEXT NOT NULL,
  customer_phone    TEXT NOT NULL,
  product_id        TEXT,
  product_name      TEXT NOT NULL,
  sale_amount       INTEGER NOT NULL,
  commission_rate   NUMERIC(5, 2) NOT NULL,
  commission_amount INTEGER NOT NULL,
  valid_until       TIMESTAMPTZ NOT NULL,
  status            TEXT NOT NULL DEFAULT 'ACCUMULATED',
  created_at        TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- 3. 역경매 · 인테리어 견적 요청
CREATE TABLE IF NOT EXISTS auctions (
  auction_id           TEXT PRIMARY KEY,
  project_group_id     TEXT,
  customer_name        TEXT NOT NULL DEFAULT '',
  customer_phone       TEXT NOT NULL,
  customer_phone_mask  TEXT NOT NULL DEFAULT '',
  access_pin_hash      TEXT,
  agent_id             TEXT,
  title                TEXT NOT NULL,
  category             TEXT NOT NULL CHECK (category IN ('EQUIPMENT', 'FACILITY', 'INTERIOR', 'SUPPLIES')),
  condition_pref       TEXT NOT NULL DEFAULT 'BOTH' CHECK (condition_pref IN ('NEW', 'USED', 'BOTH')),
  size_spec            TEXT NOT NULL DEFAULT '',
  desired_price        INTEGER NOT NULL DEFAULT 0 CHECK (desired_price >= 0),
  region               TEXT NOT NULL,
  area_pyeong          NUMERIC(6, 1),
  biz_type             TEXT NOT NULL DEFAULT '',
  work_scope           TEXT NOT NULL DEFAULT '',
  desired_start_date   TEXT NOT NULL DEFAULT '',
  apt_complex_name     TEXT NOT NULL DEFAULT '',
  apt_type_spec        TEXT NOT NULL DEFAULT '',
  floor_plan_id        TEXT,
  site_photos          JSONB NOT NULL DEFAULT '[]',
  notes                TEXT NOT NULL DEFAULT '',
  status               TEXT NOT NULL DEFAULT 'OPEN'
                       CHECK (status IN ('OPEN', 'SURVEYING', 'ACCEPTED', 'CONTRACTED', 'COMPLETED', 'CLOSED', 'EXPIRED')),
  selected_bid_id      TEXT,
  bid_count            INTEGER NOT NULL DEFAULT 0,
  lowest_bid           INTEGER NOT NULL DEFAULT 0,
  commission_rate_pct  NUMERIC(5, 2) NOT NULL DEFAULT 3.0 CHECK (commission_rate_pct >= 0 AND commission_rate_pct <= 30),
  deadline             TIMESTAMPTZ NOT NULL,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_auctions_category_status ON auctions (category, status);
CREATE INDEX IF NOT EXISTS idx_auctions_project_group ON auctions (project_group_id);

-- 4. 역경매 공급사 · 인테리어 시공사 (승인제 + 100점 평가 등급제)
CREATE TABLE IF NOT EXISTS auction_dealers (
  dealer_id              TEXT PRIMARY KEY,
  company_name           TEXT NOT NULL,
  dealer_type            TEXT NOT NULL DEFAULT 'DISTRIBUTOR'
                         CHECK (dealer_type IN ('MANUFACTURER', 'DISTRIBUTOR', 'FACILITY', 'INTERIOR', 'WHOLESALE')),
  allowed_categories     JSONB NOT NULL DEFAULT '["EQUIPMENT"]',
  biz_no                 TEXT NOT NULL,
  rep_name               TEXT NOT NULL,
  phone                  TEXT NOT NULL,
  pin_hash               TEXT,
  region                 TEXT NOT NULL DEFAULT '전국',
  status                 TEXT NOT NULL DEFAULT 'PENDING'
                         CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED', 'ACTIVE')),
  assoc_certified        BOOLEAN NOT NULL DEFAULT FALSE,
  education_status       TEXT NOT NULL DEFAULT 'PENDING'
                         CHECK (education_status IN ('PENDING', 'COMPLETED', 'EXEMPT')),
  education_completed_at TIMESTAMPTZ,
  eval_quality_score     NUMERIC(5, 2) NOT NULL DEFAULT 27.0 CHECK (eval_quality_score BETWEEN 0 AND 30),
  eval_schedule_score    NUMERIC(5, 2) NOT NULL DEFAULT 22.5 CHECK (eval_schedule_score BETWEEN 0 AND 25),
  eval_pricing_score     NUMERIC(5, 2) NOT NULL DEFAULT 18.0 CHECK (eval_pricing_score BETWEEN 0 AND 20),
  eval_service_score     NUMERIC(5, 2) NOT NULL DEFAULT 22.5 CHECK (eval_service_score BETWEEN 0 AND 25),
  eval_total_score       NUMERIC(5, 2) NOT NULL DEFAULT 90.0 CHECK (eval_total_score BETWEEN 0 AND 100),
  grade                  TEXT NOT NULL DEFAULT 'A' CHECK (grade IN ('S', 'A', 'B', 'C')),
  penalty_strikes        INTEGER NOT NULL DEFAULT 0 CHECK (penalty_strikes >= 0),
  rating                 NUMERIC(3, 2) NOT NULL DEFAULT 5.0,
  review_count           INTEGER NOT NULL DEFAULT 0,
  approved_at            TIMESTAMPTZ,
  approved_by            TEXT,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_auction_dealers_status_grade ON auction_dealers (status, grade);

-- 5. 역경매 실시간 블라인드 입찰
CREATE TABLE IF NOT EXISTS auction_bids (
  bid_id               TEXT PRIMARY KEY,
  auction_id           TEXT NOT NULL REFERENCES auctions(auction_id) ON UPDATE CASCADE,
  dealer_id            TEXT NOT NULL,
  dealer_name          TEXT NOT NULL,
  dealer_grade         TEXT NOT NULL DEFAULT 'A' CHECK (dealer_grade IN ('S', 'A', 'B', 'C')),
  assoc_certified      BOOLEAN NOT NULL DEFAULT FALSE,
  bid_price            INTEGER NOT NULL CHECK (bid_price > 0),
  final_price          INTEGER,
  warranty_months      INTEGER NOT NULL DEFAULT 12 CHECK (warranty_months >= 0),
  delivery_days        INTEGER NOT NULL DEFAULT 3 CHECK (delivery_days >= 0),
  work_scope_detail    TEXT NOT NULL DEFAULT '',
  benefits             TEXT NOT NULL DEFAULT '',
  status               TEXT NOT NULL DEFAULT 'BIDDING'
                       CHECK (status IN ('BIDDING', 'SURVEY_SELECTED', 'ACCEPTED', 'REJECTED', 'WITHDRAWN')),
  created_at           TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_auction_bids_auction_price ON auction_bids (auction_id, bid_price);

-- 6. 파트너 100점 정량 평가 이력
CREATE TABLE IF NOT EXISTS partner_evaluations (
  eval_id              TEXT PRIMARY KEY,
  dealer_id            TEXT NOT NULL REFERENCES auction_dealers(dealer_id) ON UPDATE CASCADE,
  auction_id           TEXT REFERENCES auctions(auction_id) ON UPDATE CASCADE,
  evaluator_type       TEXT NOT NULL CHECK (evaluator_type IN ('CUSTOMER', 'HQ_ADMIN', 'ASSOCIATION')),
  quality_score        INTEGER NOT NULL CHECK (quality_score BETWEEN 0 AND 30),
  schedule_score       INTEGER NOT NULL CHECK (schedule_score BETWEEN 0 AND 25),
  pricing_score        INTEGER NOT NULL CHECK (pricing_score BETWEEN 0 AND 20),
  service_score        INTEGER NOT NULL CHECK (service_score BETWEEN 0 AND 25),
  total_score          INTEGER NOT NULL CHECK (total_score = quality_score + schedule_score + pricing_score + service_score),
  dumping_violation    BOOLEAN NOT NULL DEFAULT FALSE,
  memo                 TEXT NOT NULL DEFAULT '',
  created_at           TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- 7. 아파트·매장 공용 평면도 라이브러리
CREATE TABLE IF NOT EXISTS floor_plans (
  floor_plan_id        TEXT PRIMARY KEY,
  region               TEXT NOT NULL DEFAULT '',
  complex_name         TEXT NOT NULL,
  type_spec            TEXT NOT NULL,
  area_pyeong          NUMERIC(6, 1),
  image_data_url       TEXT NOT NULL,
  usage_count          INTEGER NOT NULL DEFAULT 1,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_floor_plans_lookup ON floor_plans (complex_name, type_spec);

-- 8. 영업 파트너 가입 · 소개자(후원인) 계보 · 명함/스티커 제작 신청
CREATE TABLE IF NOT EXISTS partner_leads (
  id                  TEXT PRIMARY KEY,
  agent_code          TEXT UNIQUE NOT NULL,
  kakao_id            TEXT,
  sponsor_code        TEXT,
  role                TEXT NOT NULL DEFAULT 'SALES_PARTNER',
  role_label          TEXT NOT NULL DEFAULT '평생 수익 영업 파트너',
  name                TEXT NOT NULL,
  phone               TEXT NOT NULL DEFAULT '',
  region              TEXT NOT NULL DEFAULT '전국',
  memo                TEXT NOT NULL DEFAULT '',
  training_status     TEXT NOT NULL DEFAULT '가입 완료 · QR 활성',
  card_requested      BOOLEAN NOT NULL DEFAULT FALSE,
  card_request_type   TEXT NOT NULL DEFAULT '',
  card_request_label  TEXT NOT NULL DEFAULT '',
  card_request_status TEXT NOT NULL DEFAULT '',
  card_requested_at   TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_partner_leads_sponsor ON partner_leads (sponsor_code);
CREATE INDEX IF NOT EXISTS idx_partner_leads_kakao ON partner_leads (kakao_id);

-- 9. 파트너 품목 제안 및 관리자 소통 커뮤니티
CREATE TABLE IF NOT EXISTS partner_community (
  id          TEXT PRIMARY KEY,
  type        TEXT NOT NULL DEFAULT 'ITEM_SUGGEST',
  author      TEXT NOT NULL,
  agent_code  TEXT,
  title       TEXT NOT NULL,
  body        TEXT NOT NULL,
  admin_reply TEXT NOT NULL DEFAULT '',
  replied_at  TIMESTAMPTZ,
  status      TEXT NOT NULL DEFAULT 'OPEN',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- 10. 탑소닉 공식 브랜드관 직접 상담 신청
CREATE TABLE IF NOT EXISTS topsonic_inquiries (
  id         TEXT PRIMARY KEY,
  dealer_id  TEXT NOT NULL DEFAULT 'topsonic',
  agent_id   TEXT,
  product    TEXT NOT NULL DEFAULT '',
  region     TEXT NOT NULL,
  phone      TEXT NOT NULL,
  status     TEXT NOT NULL DEFAULT 'RECEIVED',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- 11. PG 결제·에스크로·정산 원장 4종 (NHN KCP / 토스페이먼츠 듀얼 어댑터용)
ALTER TABLE auctions ADD COLUMN IF NOT EXISTS condition_pref TEXT NOT NULL DEFAULT 'BOTH';

CREATE TABLE IF NOT EXISTS payment_milestones (
  milestone_id  TEXT PRIMARY KEY,
  auction_id    TEXT,
  order_id      TEXT,
  step          TEXT NOT NULL CHECK (step IN ('DEPOSIT', 'INTERIM', 'BALANCE', 'FULL')),
  pct           NUMERIC(5, 2) NOT NULL DEFAULT 100,
  amount        INTEGER NOT NULL CHECK (amount >= 0),
  hold_days     INTEGER NOT NULL DEFAULT 0,
  status        TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'PAID', 'RELEASED', 'DISPUTE_HOLD', 'REFUNDED')),
  due_at        TIMESTAMPTZ,
  paid_at       TIMESTAMPTZ,
  release_at    TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS payments (
  payment_id    TEXT PRIMARY KEY,
  milestone_id  TEXT REFERENCES payment_milestones(milestone_id) ON UPDATE CASCADE,
  provider      TEXT NOT NULL CHECK (provider IN ('KCP', 'TOSS', 'BANK_TRANSFER')),
  pg_tid        TEXT,
  amount        INTEGER NOT NULL CHECK (amount >= 0),
  status        TEXT NOT NULL DEFAULT 'READY' CHECK (status IN ('READY', 'APPROVED', 'CANCELLED', 'FAILED')),
  raw_payload   JSONB NOT NULL DEFAULT '{}',
  approved_at   TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS change_orders (
  change_id     TEXT PRIMARY KEY,
  auction_id    TEXT NOT NULL,
  reason        TEXT NOT NULL,
  delta_amount  INTEGER NOT NULL,
  status        TEXT NOT NULL DEFAULT 'PROPOSED' CHECK (status IN ('PROPOSED', 'APPROVED', 'REJECTED')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS settlement_ledger (
  ledger_id       TEXT PRIMARY KEY,
  source_type     TEXT NOT NULL CHECK (source_type IN ('ORDER', 'AUCTION', 'AFFILIATE')),
  source_id       TEXT NOT NULL,
  payee_type      TEXT NOT NULL CHECK (payee_type IN ('DEALER', 'DISTRIBUTOR', 'PARTNER', 'SPONSOR')),
  payee_id        TEXT NOT NULL,
  gross_amount    INTEGER NOT NULL DEFAULT 0,
  commission_fee  INTEGER NOT NULL DEFAULT 0,
  net_payout      INTEGER NOT NULL DEFAULT 0,
  status          TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'INSPECTION_7D', 'READY_IMMEDIATE', 'DISPUTE_HOLD', 'PAID')),
  release_at      TIMESTAMPTZ,
  paid_at         TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- 12. RLS 및 권한 설정 + PostgREST 스키마 캐시 리로드
ALTER TABLE products ENABLE ROW LEVEL SECURITY;
ALTER TABLE affiliate_sales ENABLE ROW LEVEL SECURITY;
ALTER TABLE auctions ENABLE ROW LEVEL SECURITY;
ALTER TABLE auction_dealers ENABLE ROW LEVEL SECURITY;
ALTER TABLE auction_bids ENABLE ROW LEVEL SECURITY;
ALTER TABLE partner_evaluations ENABLE ROW LEVEL SECURITY;
ALTER TABLE floor_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE partner_leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE partner_community ENABLE ROW LEVEL SECURITY;
ALTER TABLE topsonic_inquiries ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_milestones ENABLE ROW LEVEL SECURITY;
ALTER TABLE payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE change_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE settlement_ledger ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "allow_all_products" ON products;
CREATE POLICY "allow_all_products" ON products FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "allow_all_affiliate_sales" ON affiliate_sales;
CREATE POLICY "allow_all_affiliate_sales" ON affiliate_sales FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "allow_all_auctions" ON auctions;
CREATE POLICY "allow_all_auctions" ON auctions FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "allow_all_auction_dealers" ON auction_dealers;
CREATE POLICY "allow_all_auction_dealers" ON auction_dealers FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "allow_all_auction_bids" ON auction_bids;
CREATE POLICY "allow_all_auction_bids" ON auction_bids FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "allow_all_partner_evaluations" ON partner_evaluations;
CREATE POLICY "allow_all_partner_evaluations" ON partner_evaluations FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "allow_all_floor_plans" ON floor_plans;
CREATE POLICY "allow_all_floor_plans" ON floor_plans FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "allow_all_partner_leads" ON partner_leads;
CREATE POLICY "allow_all_partner_leads" ON partner_leads FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "allow_all_partner_community" ON partner_community;
CREATE POLICY "allow_all_partner_community" ON partner_community FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "allow_all_topsonic_inquiries" ON topsonic_inquiries;
CREATE POLICY "allow_all_topsonic_inquiries" ON topsonic_inquiries FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "allow_all_payment_milestones" ON payment_milestones;
CREATE POLICY "allow_all_payment_milestones" ON payment_milestones FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "allow_all_payments" ON payments;
CREATE POLICY "allow_all_payments" ON payments FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "allow_all_change_orders" ON change_orders;
CREATE POLICY "allow_all_change_orders" ON change_orders FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "allow_all_settlement_ledger" ON settlement_ledger;
CREATE POLICY "allow_all_settlement_ledger" ON settlement_ledger FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

GRANT SELECT, INSERT, UPDATE, DELETE ON products, affiliate_sales, auctions, auction_dealers, auction_bids, partner_evaluations, floor_plans, partner_leads, partner_community, topsonic_inquiries, payment_milestones, payments, change_orders, settlement_ledger TO anon, authenticated;
NOTIFY pgrst, 'reload schema';
