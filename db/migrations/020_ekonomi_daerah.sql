-- ============================================================================
-- Migrasi 020 — Data Ekonomi Daerah (cache BPS)
--
-- TAMBAH-SAJA: tidak mengubah, menghapus, atau menyentuh tabel/kolom apa pun
-- yang sudah ada. Aman dijalankan berulang (idempoten).
--
-- Tujuan: menyimpan salinan data indikator ekonomi daerah dari BPS agar
-- halaman Dashboard → Data Ekonomi Daerah cepat, tidak terkena batas laju
-- (rate limit) BPS, dan dapat dipakai bersama oleh dashboard maupun AI.
--
-- Sumber data : BPS (webapi.bps.go.id) / MCP trans.router
-- Indikator   : pdrb_berlaku, pdrb_konstan, ipm, kemiskinan_p0, penduduk
-- ============================================================================

-- ── Tabel 1: nilai indikator per wilayah ───────────────────────────────────
CREATE TABLE IF NOT EXISTS ekonomi_daerah (
  id            BIGSERIAL PRIMARY KEY,
  kode_wilayah  TEXT        NOT NULL,          -- kode BPS, mis. '3310' (Klaten)
  nama_wilayah  TEXT        NOT NULL,          -- mis. 'Klaten'
  provinsi      TEXT,                          -- mis. 'Jawa Tengah'
  indikator     TEXT        NOT NULL,          -- pdrb_berlaku|pdrb_konstan|ipm|kemiskinan_p0|penduduk
  kategori      TEXT        NOT NULL DEFAULT '', -- kategori/sektor (mis. 'C Industri Pengolahan'); '' untuk indikator tunggal
  periode       TEXT        NOT NULL,          -- mis. '2026' atau '2026-TW1'
  nilai         NUMERIC,                       -- nilai angka
  satuan        TEXT,                          -- mis. 'Miliar Rupiah', 'Persen', 'Jiwa', 'Indeks'
  tahun_data    INTEGER,                       -- tahun data (mis. 2026)
  sumber        TEXT        NOT NULL DEFAULT 'BPS',
  diambil_pada  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- satu nilai unik per (wilayah, indikator, kategori, periode)
CREATE UNIQUE INDEX IF NOT EXISTS ekonomi_daerah_unik
  ON ekonomi_daerah (kode_wilayah, indikator, kategori, periode);

CREATE INDEX IF NOT EXISTS ekonomi_daerah_wilayah_idx
  ON ekonomi_daerah (kode_wilayah);

CREATE INDEX IF NOT EXISTS ekonomi_daerah_indikator_idx
  ON ekonomi_daerah (indikator, periode);

CREATE INDEX IF NOT EXISTS ekonomi_daerah_provinsi_idx
  ON ekonomi_daerah (provinsi, indikator, periode);

-- ── Tabel 2: catatan pengambilan (agar pengambilan bisa dilanjutkan) ───────
CREATE TABLE IF NOT EXISTS ekonomi_ambil_meta (
  id            BIGSERIAL PRIMARY KEY,
  kode_wilayah  TEXT        NOT NULL,
  nama_wilayah  TEXT,
  indikator     TEXT        NOT NULL,
  periode       TEXT,
  status        TEXT        NOT NULL DEFAULT 'menunggu',  -- menunggu|ok|gagal
  jumlah_baris  INTEGER     NOT NULL DEFAULT 0,
  pesan_galat   TEXT,
  diambil_pada  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS ekonomi_ambil_meta_unik
  ON ekonomi_ambil_meta (kode_wilayah, indikator, COALESCE(periode, ''));

CREATE INDEX IF NOT EXISTS ekonomi_ambil_meta_status_idx
  ON ekonomi_ambil_meta (status);

-- ── Komentar tabel (dokumentasi) ──────────────────────────────────────────
COMMENT ON TABLE ekonomi_daerah IS
  'Salinan (cache) indikator ekonomi daerah dari BPS. BPS tetap sumber resmi. '
  'Diisi berkala oleh pengambil data; dipakai dashboard & AI.';
COMMENT ON TABLE ekonomi_ambil_meta IS
  'Catatan pengambilan data ekonomi daerah per wilayah+indikator, agar '
  'pengambilan bertahap dapat dilanjutkan dari yang belum selesai.';
COMMENT ON COLUMN ekonomi_daerah.indikator IS
  'pdrb_berlaku | pdrb_konstan | ipm | kemiskinan_p0 | penduduk';
COMMENT ON COLUMN ekonomi_daerah.kategori IS
  'Kategori/sektor untuk PDRB (mis. "C Industri Pengolahan"). Kosong untuk indikator tunggal.';
