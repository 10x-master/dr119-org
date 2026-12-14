-- Dr.119 관리자·총판 계정 디렉터리 및 휴대폰 번호 이메일 찾기 보안 RPC
-- 실행 대상: Supabase SQL Editor (acpibgztyugrcdrpiiuk)

CREATE TABLE IF NOT EXISTS public.admin_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  role text NOT NULL DEFAULT 'DISTRIBUTOR',
  name text NOT NULL,
  phone text NOT NULL,
  email text NOT NULL,
  memo text DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.admin_accounts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "admin_accounts_auth_all" ON public.admin_accounts;
CREATE POLICY "admin_accounts_auth_all"
  ON public.admin_accounts
  FOR ALL
  TO authenticated
  USING (true)
  WITH CHECK (true);

-- 본사 최종 관리자 기본 등록 (중복 방지)
INSERT INTO public.admin_accounts (role, name, phone, email, memo)
SELECT 'HQ_ADMIN', '최광웅 대표 (본사 최종 관리자)', '010-5553-8250', 'cyshop@naver.com', '본사 슈퍼관리자 기본 계정'
WHERE NOT EXISTS (
  SELECT 1 FROM public.admin_accounts WHERE lower(email) = 'cyshop@naver.com'
);

-- 비로그인 사용자도 등록된 휴대폰 번호를 정확히 입력한 경우에만 마스킹된 이메일 반환 (테이블 노출 원천 차단)
CREATE OR REPLACE FUNCTION public.find_account_email_by_phone(p_phone text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  clean_phone text;
  rec record;
  local_part text;
  domain_part text;
  masked text;
  results jsonb := '[]'::jsonb;
BEGIN
  clean_phone := regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g');
  IF length(clean_phone) < 10 THEN
    RETURN jsonb_build_object('found', false, 'accounts', '[]'::jsonb);
  END IF;

  FOR rec IN
    SELECT role, name, email
    FROM public.admin_accounts
    WHERE regexp_replace(phone, '[^0-9]', '', 'g') = clean_phone
    ORDER BY created_at ASC
  LOOP
    local_part := split_part(rec.email, '@', 1);
    domain_part := split_part(rec.email, '@', 2);
    IF length(local_part) <= 2 THEN
      masked := left(local_part, 1) || '*@' || domain_part;
    ELSE
      masked := left(local_part, 2) || repeat('*', greatest(2, length(local_part) - 2)) || '@' || domain_part;
    END IF;
    results := results || jsonb_build_object(
      'role', rec.role,
      'name', rec.name,
      'masked_email', masked
    );
  END LOOP;

  RETURN jsonb_build_object(
    'found', jsonb_array_length(results) > 0,
    'accounts', results
  );
END;
$$;

REVOKE ALL ON FUNCTION public.find_account_email_by_phone(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.find_account_email_by_phone(text) TO anon, authenticated;
