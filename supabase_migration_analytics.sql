-- Dr.119 방문자 유입 카운터 및 분석 테이블 (page_views)
CREATE TABLE IF NOT EXISTS page_views (
  id          TEXT PRIMARY KEY,
  visitor_id  TEXT NOT NULL,
  page_path   TEXT NOT NULL,
  agent_id    TEXT,
  referrer    TEXT NOT NULL DEFAULT '',
  device_type TEXT NOT NULL DEFAULT 'DESKTOP',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_page_views_created ON page_views (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_page_views_page ON page_views (page_path);
CREATE INDEX IF NOT EXISTS idx_page_views_agent ON page_views (agent_id);

ALTER TABLE page_views ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "allow_all_page_views" ON page_views;
CREATE POLICY "allow_all_page_views" ON page_views FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

GRANT SELECT, INSERT, UPDATE, DELETE ON page_views TO anon, authenticated;
NOTIFY pgrst, 'reload schema';
