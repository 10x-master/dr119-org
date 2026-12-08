-- Dr.119 (초음파닥터119) — 영업회원·QR·네트워크 계보 CRM 확장 마이그레이션
-- 기본 설계: 네트워크 마케팅 표준 계보(lineage_path, upline_depth) 저장
-- 초기 정산 정책: MAX_PAYOUT_DEPTH = 1 (본인 직추천 + 1대만 정산, 정식 신고 후 N대 확장 가능)

ALTER TABLE public.partner_leads
  ADD COLUMN IF NOT EXISTS member_status TEXT DEFAULT 'ACTIVE',
  ADD COLUMN IF NOT EXISTS member_grade TEXT DEFAULT 'PARTNER',
  ADD COLUMN IF NOT EXISTS lineage_path TEXT DEFAULT 'HQ',
  ADD COLUMN IF NOT EXISTS upline_depth INTEGER DEFAULT 1,
  ADD COLUMN IF NOT EXISTS bank_name TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS bank_account TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS bank_holder TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ DEFAULT (NOW() + INTERVAL '1 year'),
  ADD COLUMN IF NOT EXISTS admin_memo TEXT DEFAULT '';

-- 기존 데이터 기본값 보정 (후원인 코드 기반 1차 계보 경로 생성)
UPDATE public.partner_leads
SET
  member_status = COALESCE(NULLIF(member_status, ''), 'ACTIVE'),
  member_grade = COALESCE(NULLIF(member_grade, ''), 'PARTNER'),
  expires_at = COALESCE(expires_at, created_at + INTERVAL '1 year'),
  lineage_path = CASE
    WHEN COALESCE(NULLIF(sponsor_code, ''), '') = '' OR sponsor_code = 'HQ'
      THEN 'HQ/' || COALESCE(NULLIF(agent_code, ''), id)
    ELSE 'HQ/' || sponsor_code || '/' || COALESCE(NULLIF(agent_code, ''), id)
  END,
  upline_depth = CASE
    WHEN COALESCE(NULLIF(sponsor_code, ''), '') = '' OR sponsor_code = 'HQ' THEN 1
    ELSE 2
  END
WHERE lineage_path IS NULL OR lineage_path = '' OR lineage_path = 'HQ';

CREATE INDEX IF NOT EXISTS idx_partner_leads_sponsor ON public.partner_leads (sponsor_code);
CREATE INDEX IF NOT EXISTS idx_partner_leads_status ON public.partner_leads (member_status);
CREATE INDEX IF NOT EXISTS idx_partner_leads_lineage ON public.partner_leads (lineage_path);
