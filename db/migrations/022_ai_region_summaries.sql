-- 022_ai_region_summaries.sql
-- Cache ringkasan AI per wilayah+indikator (agar tidak boros token).
-- Sifat: TAMBAH-SAJA (idempoten). Tabel lain tidak disentuh.

CREATE TABLE IF NOT EXISTS ai_region_summaries (
  id             BIGSERIAL PRIMARY KEY,
  region_code    TEXT        NOT NULL,
  region_name    TEXT,
  indicator      TEXT        NOT NULL,
  sector_id      INTEGER     NOT NULL DEFAULT 0,
  mode           TEXT        NOT NULL DEFAULT 'triwulanan',
  ringkasan      TEXT        NOT NULL,
  model          TEXT,
  sumber         TEXT        NOT NULL DEFAULT 'llm',   -- llm | template
  fakta          JSONB,
  data_fetched_at TIMESTAMPTZ,
  generated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- satu ringkasan per kombinasi kunci + waktu data (TTL diperiksa saat baca)
CREATE UNIQUE INDEX IF NOT EXISTS ai_region_summaries_key
  ON ai_region_summaries (region_code, indicator, sector_id, mode, data_fetched_at);

CREATE INDEX IF NOT EXISTS ai_region_summaries_lookup
  ON ai_region_summaries (region_code, indicator, sector_id, mode, generated_at DESC);

COMMENT ON TABLE ai_region_summaries IS
  'Cache Ringkasan AI Dashboard Data Ekonomi Daerah (TTL 24 jam).';
