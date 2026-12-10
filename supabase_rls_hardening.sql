-- ============================================================================
-- Dr.119 (dr119.org) — Supabase RLS 보안 강화 마이그레이션 (최소 권한 원칙)
-- 실행 위치: Supabase Dashboard → SQL Editor
-- 사전 준비: Supabase Authentication → Users에서 본사 관리자 이메일 계정 1개 생성
-- ============================================================================

-- 1) 기존 전체 개방형(USING true) 정책 일괄 제거
DO $$
DECLARE
  pol RECORD;
BEGIN
  FOR pol IN
    SELECT schemaname, tablename, policyname
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename IN (
        'orders', 'partners', 'margins', 'contracts', 'penalties',
        'products', 'affiliate_sales', 'auctions', 'auction_dealers', 'auction_bids',
        'partner_evaluations', 'floor_plans', 'partner_leads', 'partner_community',
        'topsonic_inquiries', 'payment_milestones', 'payments', 'change_orders',
        'settlement_ledger', 'page_views', 'attributions'
      )
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I.%I', pol.policyname, pol.schemaname, pol.tablename);
  END LOOP;
END $$;

-- 2) 모든 테이블 RLS 강제 활성화 (존재하는 테이블만 안전 적용)
DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'orders', 'partners', 'margins', 'contracts', 'penalties',
    'products', 'affiliate_sales', 'auctions', 'auction_dealers', 'auction_bids',
    'partner_evaluations', 'floor_plans', 'partner_leads', 'partner_community',
    'topsonic_inquiries', 'payment_milestones', 'payments', 'change_orders',
    'settlement_ledger', 'page_views', 'attributions'
  ]
  LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    END IF;
  END LOOP;
END $$;

-- ============================================================================
-- 3) 관리자(authenticated) 전체 권한 부여 (Supabase Auth JWT 로그인 필수)
-- ============================================================================
DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'orders', 'partners', 'margins', 'contracts', 'penalties',
    'products', 'affiliate_sales', 'auctions', 'auction_dealers', 'auction_bids',
    'partner_evaluations', 'floor_plans', 'partner_leads', 'partner_community',
    'topsonic_inquiries', 'payment_milestones', 'payments', 'change_orders',
    'settlement_ledger', 'page_views', 'attributions'
  ]
  LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format(
        'CREATE POLICY "admin_all_%s" ON public.%I FOR ALL TO authenticated USING (true) WITH CHECK (true)',
        t, t
      );
    END IF;
  END LOOP;
END $$;

-- ============================================================================
-- 4) 익명(anon) 최소 권한 정책 — 공개 접수·조회만 허용, 민감 정보 읽기/수정/삭제 전면 차단
-- ============================================================================

-- A. 결제·정산·패널티·계약·제휴매출: anon 전면 차단 (정책 없음 = 기본 거부)
--    대상: payments, payment_milestones, change_orders, settlement_ledger,
--          affiliate_sales, contracts, penalties, partners, margins

-- B. 고객 접수/문의/귀속/로그 (PII 포함): anon은 INSERT만 허용 (SELECT/UPDATE/DELETE 차단)
DO $$
BEGIN
  IF to_regclass('public.orders') IS NOT NULL THEN
    CREATE POLICY "anon_insert_orders" ON public.orders FOR INSERT TO anon WITH CHECK (true);
  END IF;
  IF to_regclass('public.topsonic_inquiries') IS NOT NULL THEN
    CREATE POLICY "anon_insert_topsonic_inquiries" ON public.topsonic_inquiries FOR INSERT TO anon WITH CHECK (true);
  END IF;
  IF to_regclass('public.partner_leads') IS NOT NULL THEN
    CREATE POLICY "anon_insert_partner_leads" ON public.partner_leads FOR INSERT TO anon WITH CHECK (true);
  END IF;
  IF to_regclass('public.page_views') IS NOT NULL THEN
    CREATE POLICY "anon_insert_page_views" ON public.page_views FOR INSERT TO anon WITH CHECK (true);
  END IF;
  IF to_regclass('public.attributions') IS NOT NULL THEN
    CREATE POLICY "anon_insert_attributions" ON public.attributions FOR INSERT TO anon WITH CHECK (true);
  END IF;
  IF to_regclass('public.partner_evaluations') IS NOT NULL THEN
    CREATE POLICY "anon_insert_partner_evaluations" ON public.partner_evaluations FOR INSERT TO anon WITH CHECK (true);
  END IF;
  IF to_regclass('public.floor_plans') IS NOT NULL THEN
    CREATE POLICY "anon_insert_floor_plans" ON public.floor_plans FOR INSERT TO anon WITH CHECK (true);
  END IF;
END $$;

-- C. 공개 카탈로그·커뮤니티·역경매: anon은 SELECT + INSERT만 허용 (UPDATE/DELETE는 관리자만)
DO $$
BEGIN
  IF to_regclass('public.products') IS NOT NULL THEN
    CREATE POLICY "anon_select_products" ON public.products FOR SELECT TO anon USING (status = 'ACTIVE');
    CREATE POLICY "anon_insert_products" ON public.products FOR INSERT TO anon WITH CHECK (true);
  END IF;
  IF to_regclass('public.partner_community') IS NOT NULL THEN
    CREATE POLICY "anon_select_partner_community" ON public.partner_community FOR SELECT TO anon USING (true);
    CREATE POLICY "anon_insert_partner_community" ON public.partner_community FOR INSERT TO anon WITH CHECK (true);
  END IF;
  IF to_regclass('public.auctions') IS NOT NULL THEN
    CREATE POLICY "anon_select_auctions" ON public.auctions FOR SELECT TO anon USING (true);
    CREATE POLICY "anon_insert_auctions" ON public.auctions FOR INSERT TO anon WITH CHECK (true);
  END IF;
  IF to_regclass('public.auction_bids') IS NOT NULL THEN
    CREATE POLICY "anon_select_auction_bids" ON public.auction_bids FOR SELECT TO anon USING (true);
    CREATE POLICY "anon_insert_auction_bids" ON public.auction_bids FOR INSERT TO anon WITH CHECK (true);
  END IF;
  IF to_regclass('public.auction_dealers') IS NOT NULL THEN
    CREATE POLICY "anon_select_auction_dealers" ON public.auction_dealers FOR SELECT TO anon USING (true);
    CREATE POLICY "anon_insert_auction_dealers" ON public.auction_dealers FOR INSERT TO anon WITH CHECK (true);
  END IF;
END $$;

-- ============================================================================
-- 5) 공개 미니홈피(p.html)용 안전 RPC — 계좌번호·관리자메모·타인목록 노출 ZERO
-- ============================================================================
CREATE OR REPLACE FUNCTION public.get_public_partner_profile(p_code TEXT)
RETURNS TABLE (
  agent_code TEXT,
  name TEXT,
  region TEXT,
  role_label TEXT,
  memo TEXT
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    pl.agent_code,
    pl.name,
    pl.region,
    pl.role_label,
    -- 민감 정보(계좌/관리자메모)는 제외하고 공개용 미니홈피 필드만 전달
    CASE
      WHEN pl.memo ~ '__CRM__:\{.*\}$' THEN
        '__CRM__:' || jsonb_build_object(
          'shop_title', COALESCE((regexp_replace(pl.memo, '^[\s\S]*__CRM__:', '')::jsonb)->>'shop_title', ''),
          'shop_intro', COALESCE((regexp_replace(pl.memo, '^[\s\S]*__CRM__:', '')::jsonb)->>'shop_intro', ''),
          'shop_phone', COALESCE((regexp_replace(pl.memo, '^[\s\S]*__CRM__:', '')::jsonb)->>'shop_phone', ''),
          'shop_kakao', COALESCE((regexp_replace(pl.memo, '^[\s\S]*__CRM__:', '')::jsonb)->>'shop_kakao', '')
        )::text
      ELSE ''
    END AS memo
  FROM public.partner_leads pl
  WHERE upper(pl.agent_code) = upper(trim(p_code))
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.get_public_partner_profile(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_partner_profile(TEXT) TO anon, authenticated;
