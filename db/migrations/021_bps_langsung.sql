-- 021_bps_langsung.sql
-- Data ekonomi dari Web API BPS LANGSUNG (https://webapi.bps.go.id).
-- Skema ternormalisasi: wilayah, sektor, katalog indikator, nilai, log sinkronisasi.
--
-- Sifat: TAMBAH-SAJA (additive) + IDEMPOTEN. Tidak mengubah/menghapus tabel
-- yang sudah ada (termasuk ekonomi_daerah & ekonomi_ambil_meta dari migrasi 020).

-- ── 1. Wilayah ────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS bps_regions (
  code          TEXT PRIMARY KEY,           -- '64' (provinsi) atau '6471' (kab/kota)
  province_code TEXT NOT NULL,              -- 2 digit pertama
  name          TEXT NOT NULL,
  level         TEXT NOT NULL CHECK (level IN ('prov', 'kab')),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_bps_regions_prov
  ON bps_regions (province_code, level);

-- ── 2. Sektor (turvar BPS) ────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS bps_sectors (
  sector_id INTEGER PRIMARY KEY,            -- turvar_id BPS: 2005..2022
  code      TEXT NOT NULL,                  -- 'A'..'R,S,T,U', 'TOTAL'
  label     TEXT NOT NULL,
  urut      INTEGER NOT NULL DEFAULT 0
);

-- ── 3. Katalog indikator (var BPS) ────────────────────────────────────────
CREATE TABLE IF NOT EXISTS bps_metrics (
  var_id     INTEGER PRIMARY KEY,           -- contoh: 2268, 2267, 2776, 2775, 2263
  kategori   TEXT NOT NULL,                 -- pdrb | inflasi | kemiskinan | ketenagakerjaan | ipm | kependudukan | lainnya
  kode       TEXT NOT NULL,                 -- kode ringkas (mis. pdrb_triwulanan_adhb)
  label      TEXT NOT NULL,
  satuan     TEXT NOT NULL,
  price_base TEXT,                          -- adhb | adhk | NULL
  level      TEXT NOT NULL CHECK (level IN ('prov', 'kab'))
);

-- ── 4. Nilai ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS bps_values (
  var_id      INTEGER NOT NULL REFERENCES bps_metrics(var_id) ON DELETE CASCADE,
  region_code TEXT    NOT NULL REFERENCES bps_regions(code)  ON DELETE CASCADE,
  sector_id   INTEGER NOT NULL DEFAULT 0,   -- 0 = indikator non-sektor
  year        INTEGER NOT NULL,
  quarter_id  INTEGER NOT NULL DEFAULT 0,   -- 31..34 triwulan, 35 tahunan, 0 non-triwulan
  value       NUMERIC,
  fetched_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (var_id, region_code, sector_id, year, quarter_id)
);

CREATE INDEX IF NOT EXISTS idx_bps_values_lookup
  ON bps_values (var_id, sector_id, year, quarter_id);
CREATE INDEX IF NOT EXISTS idx_bps_values_region
  ON bps_values (region_code, var_id, year);

-- ── 5. Log sinkronisasi ───────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS bps_sync_runs (
  id            BIGSERIAL PRIMARY KEY,
  var_id        INTEGER,
  level         TEXT,
  tahun         INTEGER,
  triwulan      INTEGER,
  status        TEXT NOT NULL,              -- ok | gagal
  rows_upserted INTEGER NOT NULL DEFAULT 0,
  pesan         TEXT,
  started_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at   TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_bps_sync_runs_waktu
  ON bps_sync_runs (started_at DESC);

-- ── 6. Tampilan ringkas untuk dasbor ──────────────────────────────────────
-- Menyatukan nilai + nama wilayah + label indikator + label sektor
CREATE OR REPLACE VIEW bps_nilai_lengkap AS
SELECT
  v.var_id,
  m.kode            AS indikator_kode,
  m.label           AS indikator_label,
  m.satuan,
  m.kategori,
  v.region_code,
  r.name            AS nama_wilayah,
  r.province_code,
  r.level           AS level_wilayah,
  v.sector_id,
  COALESCE(s.code, '')  AS sektor_kode,
  COALESCE(s.label, '') AS sektor_label,
  v.year,
  v.quarter_id,
  v.value,
  v.fetched_at
FROM bps_values v
JOIN bps_metrics m ON m.var_id = v.var_id
JOIN bps_regions r ON r.code   = v.region_code
LEFT JOIN bps_sectors s ON s.sector_id = v.sector_id;

COMMENT ON TABLE bps_regions     IS 'Wilayah BPS (provinsi & kabupaten/kota) — sumber Web API BPS';
COMMENT ON TABLE bps_values      IS 'Nilai indikator BPS (ternormalisasi) — di-UPSERT idempoten oleh sync bulanan';
COMMENT ON TABLE bps_sync_runs   IS 'Log keberhasilan sinkronisasi tiap penarikan';

-- Penyesuaian: level wilayah juga mencakup 'nasional' (baris benchmark 9999)
ALTER TABLE bps_regions DROP CONSTRAINT IF EXISTS bps_regions_level_check;
ALTER TABLE bps_regions ADD CONSTRAINT bps_regions_level_check
  CHECK (level IN ('prov','kab','nasional'));
