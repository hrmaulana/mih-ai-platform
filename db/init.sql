-- MVP MIH schema — idempotent. Dijalankan saat container db pertama kali naik.
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS documents (
  id             BIGSERIAL PRIMARY KEY,
  filename       TEXT NOT NULL,
  file_type      TEXT NOT NULL,
  file_extension TEXT NOT NULL,
  sha256         TEXT NOT NULL UNIQUE,
  file_path      TEXT NOT NULL,
  status         TEXT NOT NULL DEFAULT 'pending',
  error_message  TEXT,
  chunk_count    INT NOT NULL DEFAULT 0,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS chunks (
  id            BIGSERIAL PRIMARY KEY,
  document_id   BIGINT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  content       TEXT NOT NULL,
  embedding     vector(1536),
  page_or_slide INT,
  section_title TEXT,
  chunk_index   INT NOT NULL,
  is_outdated   BOOLEAN NOT NULL DEFAULT FALSE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS users (
  id            BIGSERIAL PRIMARY KEY,
  name          TEXT NOT NULL,
  email         TEXT NOT NULL UNIQUE,
  unit_kerja    TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  is_admin      BOOLEAN NOT NULL DEFAULT FALSE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS api_tokens (
  id           BIGSERIAL PRIMARY KEY,
  user_id      BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name         TEXT NOT NULL DEFAULT 'default',
  token_hash   TEXT NOT NULL UNIQUE,
  scope        TEXT NOT NULL DEFAULT 'internal-read',
  daily_limit  INT NOT NULL DEFAULT 100,
  expires_at   TIMESTAMPTZ,
  revoked_at   TIMESTAMPTZ,
  last_used_at TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS usage_logs (
  id           BIGSERIAL PRIMARY KEY,
  token_id     BIGINT REFERENCES api_tokens(id) ON DELETE CASCADE,
  user_id      BIGINT NOT NULL REFERENCES users(id),
  question     TEXT NOT NULL,
  answer       TEXT NOT NULL,
  cited_chunks JSONB NOT NULL DEFAULT '[]',
  model        TEXT,
  latency_ms   INT,
  token_in     INT,
  token_out    INT,
  biaya_usd    NUMERIC(12,6),
  sumber       TEXT NOT NULL DEFAULT 'playground',
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS chunks_embedding_idx      ON chunks USING hnsw (embedding vector_cosine_ops);
CREATE INDEX IF NOT EXISTS chunks_document_id_idx    ON chunks (document_id);
CREATE INDEX IF NOT EXISTS chunks_is_outdated_idx    ON chunks (is_outdated);
CREATE INDEX IF NOT EXISTS usage_logs_token_created_idx ON usage_logs (token_id, created_at);

-- Konten publik (berita & publikasi) yang dikelola lewat admin CRUD.
CREATE TABLE IF NOT EXISTS content (
  id            SERIAL PRIMARY KEY,
  type          TEXT NOT NULL CHECK (type IN ('news','publication')),
  slug          TEXT NOT NULL UNIQUE,
  title         TEXT NOT NULL,
  excerpt       TEXT NOT NULL DEFAULT '',
  image         TEXT NOT NULL DEFAULT '',
  category      TEXT NOT NULL DEFAULT '',
  author        TEXT NOT NULL DEFAULT '',
  date          TEXT NOT NULL DEFAULT '',
  content       TEXT NOT NULL DEFAULT '',
  document_url  TEXT NOT NULL DEFAULT '',
  document_name TEXT NOT NULL DEFAULT '',
  gallery       TEXT[] NOT NULL DEFAULT '{}',
  is_published  BOOLEAN NOT NULL DEFAULT true,
  created_by    INT REFERENCES users(id),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS content_type_published_idx ON content (type, is_published, date DESC);

CREATE TABLE IF NOT EXISTS conversations (
  id         SERIAL PRIMARY KEY,
  user_id    INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title      TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS messages (
  id              SERIAL PRIMARY KEY,
  conversation_id INT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  role            TEXT NOT NULL CHECK (role IN ('user','assistant')),
  content         TEXT NOT NULL,
  citations       JSONB NOT NULL DEFAULT '[]',
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS messages_conversation_idx ON messages (conversation_id, created_at);

ALTER TABLE documents ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'upload';
CREATE INDEX IF NOT EXISTS documents_source_idx ON documents (source);

-- ==== 009/010: harga model + metrik harian (setara migrasi) ====
CREATE TABLE IF NOT EXISTS model_prices (
  model text PRIMARY KEY,
  usd_in_per_1m numeric(12, 6),
  usd_out_per_1m numeric(12, 6),
  catatan text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO model_prices (model, usd_in_per_1m, usd_out_per_1m, catatan) VALUES
  ('openai/gpt-4o-mini', 0.150000, 0.600000, 'indikatif 2026'),
  ('openai/gpt-4o', 2.500000, 10.000000, 'indikatif 2026'),
  ('deepseek/deepseek-v4-flash', 0.070000, 0.280000, 'indikatif 2026'),
  ('deepseek/deepseek-v4.1-flash-1017', 0.070000, 0.280000, 'indikatif 2026'),
  ('gpt-6-luna', 1.000000, 3.000000, 'indikatif - verifikasi ulang')
ON CONFLICT (model) DO NOTHING;

CREATE INDEX IF NOT EXISTS usage_logs_created_idx ON usage_logs (created_at DESC);

CREATE TABLE IF NOT EXISTS daily_metrics (
  tanggal date NOT NULL,
  kategori text NOT NULL,
  metrik text NOT NULL,
  dimensi text NOT NULL DEFAULT '',
  nilai numeric NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tanggal, kategori, metrik, dimensi)
);

CREATE INDEX IF NOT EXISTS daily_metrics_kat_idx ON daily_metrics (kategori, tanggal DESC);

CREATE TABLE IF NOT EXISTS access_daily (
  tanggal date NOT NULL,
  jalur text NOT NULL,
  kelas_status text NOT NULL,
  is_bot boolean NOT NULL,
  hits integer NOT NULL DEFAULT 0,
  ip_unik integer NOT NULL DEFAULT 0,
  PRIMARY KEY (tanggal, jalur, kelas_status, is_bot)
);

CREATE INDEX IF NOT EXISTS access_daily_tgl_idx ON access_daily (tanggal DESC);

-- ==== disalin dari migrasi 015_konteks_evidence.sql (agar skema CI/dev sama) ====
-- S2 Konteks Situasi — penyimpanan record ringkasan sebagai evidence.
-- Tambah-saja: tidak mengubah/menyentuh tabel apa pun yang sudah ada
-- (tidak ada tabel monitoring/kinerja yang disentuh).
-- Memakai skema penyegelan evidence MIH yang sudah ada (`ar.evidence/1`) —
-- tidak membuat skema penyegelan baru.
CREATE TABLE IF NOT EXISTS evidence_records (
  id BIGSERIAL PRIMARY KEY,
  kapan TIMESTAMPTZ NOT NULL DEFAULT now(),
  subject_kind TEXT NOT NULL,
  subject_key TEXT NOT NULL,
  subject_value JSONB NOT NULL,
  authority TEXT NOT NULL CHECK (authority IN ('observed','derived','inferred')),
  coverage TEXT NOT NULL CHECK (coverage IN ('complete','partial','unknown')),
  provenance JSONB NOT NULL DEFAULT '[]'::jsonb,
  limitations TEXT[] NOT NULL DEFAULT '{}',
  unknowns TEXT[] NOT NULL DEFAULT '{}',
  skema TEXT NOT NULL DEFAULT 'ar.evidence/1',
  record_canonical TEXT NOT NULL,
  record_sha256 TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS evidence_records_subject_uidx
  ON evidence_records (subject_kind, subject_key);

CREATE INDEX IF NOT EXISTS evidence_records_kapan_idx
  ON evidence_records (kapan DESC);


-- ==== disalin dari migrasi 016_layanan_publik.sql (agar skema CI/dev sama) ====
-- 015_layanan_publik.sql
-- Menu Layanan Publik: konten 6 bagian dikelola dari CMS admin.
-- Struktur generik: tiap baris punya `jenis` + `payload` (JSONB) agar
-- satu tabel menampung enam bentuk konten tanpa migrasi berulang.
--
-- Seed awal: 8 layanan utama (deskripsi dari portal.ts) + 3 layanan lainnya
-- + baris tunggal teknis & survey. Field yang belum ada datanya dibiarkan
-- kosong agar diisi lewat CMS (bukan dikarang di sini).

CREATE TABLE IF NOT EXISTS layanan_publik (
  id           SERIAL PRIMARY KEY,
  jenis        TEXT NOT NULL CHECK (jenis IN
                 ('dasar_hukum','jenis_layanan','teknis','survey','layanan_lainnya','dokumentasi')),
  slug         TEXT NOT NULL UNIQUE,
  judul        TEXT NOT NULL,
  urutan       INT NOT NULL DEFAULT 0,
  akses        TEXT NOT NULL DEFAULT 'publik' CHECK (akses IN ('publik','login')),
  is_published BOOLEAN NOT NULL DEFAULT true,
  payload      JSONB NOT NULL DEFAULT '{}',
  created_by   INT REFERENCES users(id),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS layanan_publik_jenis_idx ON layanan_publik (jenis, urutan);

INSERT INTO layanan_publik (jenis, slug, judul, urutan, akses, payload) VALUES
  ('jenis_layanan', 'pelayanan-pendampingan-pengalokasian-anggaran-bagi-kementerian-lembaga', 'Pelayanan Pendampingan Pengalokasian Anggaran bagi Kementerian/Lembaga', 1, 'publik', $j${"deskripsi": "Diberikan kepada Kementerian/Lembaga (K/L) dalam menyusun perencanaan dan pengalokasian anggaran.", "ruang_lingkup": [], "unit_pengampu": [], "lampiran": []}$j$::jsonb),
  ('jenis_layanan', 'konsultasi-arah-kebijakan-nasional-bagi-sektor-di-daerah', 'Konsultasi Arah Kebijakan Nasional bagi Sektor di Daerah', 2, 'publik', $j${"deskripsi": "Diberikan kepada Pemerintah Daerah/Masyarakat umum/Mahasiswa/Lembaga Non-Pemerintah/Organisasi Masyarakat dalam penyusunan perencanaan Pembangunan daerah agar dapat selaras dengan kebijakan nasional.", "ruang_lingkup": [], "unit_pengampu": [], "lampiran": []}$j$::jsonb),
  ('jenis_layanan', 'konsultasi-dokumen-perencanaan-nasional-dan-daerah', 'Konsultasi Dokumen Perencanaan Nasional dan Daerah', 3, 'publik', $j${"deskripsi": "Jenis layanan ini merupakan pelayanan yang diberikan kepada Kementerian/Lembaga/Pemerintah Daerah/DPRD dalam rangka menyusun atau menyesuaikan dokumen perencanaan nasional dan daerah, yang mencakup Rencana Strategis (Renstra) dan Rencana Kerja (Renja) K/L, serta Rencana Pembangunan Jangka Menengah Daerah (RPJMD) dan Rencana Kerja Pemerintah Daerah (RKPD) Provinsi/Kabupaten/Kota, termasuk penyelarasannya dengan Rencana Pembangunan Jangka Menengah Nasional (RPJMN).", "ruang_lingkup": [], "unit_pengampu": [], "lampiran": []}$j$::jsonb),
  ('jenis_layanan', 'fasilitasi-pendampingan-perencanaan-pembangunan-nasional', 'Fasilitasi Pendampingan Perencanaan Pembangunan Nasional', 4, 'publik', $j${"deskripsi": "Jenis layanan ini merupakan layanan yang diberikan kepada Kementerian/Lembaga, Pemerintah Daerah, DPRD, masyarakat umum, mahasiswa, lembaga nonpemerintah, dan organisasi masyarakat, khususnya dalam rangka mendukung pemahaman serta penjabaran teknis dan substantif mengenai keterkaitan perencanaan pembangunan di tingkat pusat dan daerah.", "ruang_lingkup": [], "unit_pengampu": [], "lampiran": []}$j$::jsonb),
  ('jenis_layanan', 'fasilitasi-penyusunan-model-model-pembangunan', 'Fasilitasi Penyusunan Model-Model Pembangunan', 5, 'publik', $j${"deskripsi": "Jenis layanan ini merupakan layanan yang diberikan kepada Kementerian/Lembaga, Pemerintah Daerah, DPRD, masyarakat umum, mahasiswa, lembaga nonpemerintah, dan organisasi masyarakat dalam rangka meningkatkan pemahaman mengenai pengembangan inovasi di bidang perencanaan pembangunan.", "ruang_lingkup": [], "unit_pengampu": [], "lampiran": []}$j$::jsonb),
  ('jenis_layanan', 'fasilitasi-penyusunan-rencana-akse-percepatan-pembangunan-nasional', 'Fasilitasi Penyusunan Rencana Aksi Percepatan Pembangunan Nasional', 6, 'publik', $j${"deskripsi": "Jenis layanan ini merupakan layanan yang diberikan kepada Pemerintah Daerah, DPRD, masyarakat umum, mahasiswa, lembaga nonpemerintah, dan organisasi masyarakat dalam rangka mendukung perumusan kerangka hingga pemantauan rencana aksi pelaksanaan kegiatan percepatan pembangunan nasional, termasuk upaya mengidentifikasi dan mengatasi hambatan (debottlenecking) dalam pelaksanaan pembangunan nasional.", "ruang_lingkup": [], "unit_pengampu": [], "lampiran": []}$j$::jsonb),
  ('jenis_layanan', 'fasilitasi-kegiatan-tematis-perencanaan-pembangunan-nasional', 'Fasilitasi Kegiatan Tematis Perencanaan Pembangunan Nasional', 7, 'publik', $j${"deskripsi": "Jenis layanan ini merupakan layanan yang diberikan kepada Pemerintah Daerah, DPRD, masyarakat umum, mahasiswa, lembaga nonpemerintah, dan organisasi masyarakat dalam rangka mendukung penyusunan perencanaan pembangunan berbasis tema tertentu agar selaras dengan prioritas pembangunan nasional.", "ruang_lingkup": [], "unit_pengampu": [], "lampiran": []}$j$::jsonb),
  ('jenis_layanan', 'fasilitasi-pendampingan-perhitungan-indikator-tematik', 'Fasilitasi Pendampingan Perhitungan Indikator Tematik', 8, 'publik', $j${"deskripsi": "Jenis layanan ini merupakan layanan yang diberikan kepada Pemerintah Daerah, DPRD, masyarakat umum, mahasiswa, lembaga nonpemerintah, dan organisasi masyarakat dalam rangka mendukung penyusunan dan perhitungan indikator tematik, seperti Blue Economy, GRK, IMD, dan indikator tematik lainnya dalam perencanaan pembangunan nasional.", "ruang_lingkup": [], "unit_pengampu": [], "lampiran": []}$j$::jsonb),
  ('layanan_lainnya', 'penerimaan-mahasiswa', 'Penerimaan Mahasiswa', 1, 'publik', $j${"penjelasan": "Layanan penerimaan mahasiswa magang/PKL di lingkungan Kedeputian PMP.", "kontak": {"nama": "", "wa": "", "email": ""}}$j$::jsonb),
  ('layanan_lainnya', 'pemanfaatan-ruang-pmo', 'Pemanfaatan Ruang PMO', 2, 'publik', $j${"penjelasan": "Permohonan penggunaan ruang rapat/PMO untuk kegiatan koordinasi.", "kontak": {"nama": "", "wa": "", "email": ""}}$j$::jsonb),
  ('layanan_lainnya', 'penerimaan-tamu-dinas', 'Penerimaan Tamu Dinas', 3, 'publik', $j${"penjelasan": "Permohonan kunjungan/tamu dinas dari instansi lain ke Kedeputian PMP.", "kontak": {"nama": "", "wa": "", "email": ""}}$j$::jsonb),
  ('teknis', 'teknis-permohonan', 'Teknis Permohonan Layanan', 1, 'publik', $j${"poster_url": "", "wa": "", "email": ""}$j$::jsonb),
  ('survey', 'survey-kepuasan', 'Survey Kepuasan Masyarakat', 1, 'publik', $j${"poster_url": "", "link": ""}$j$::jsonb)
ON CONFLICT (slug) DO NOTHING;


-- ==== disalin dari migrasi 017_content_published_date.sql (agar skema CI/dev sama) ====
-- 017_content_published_date.sql
-- Tanggal terbit sebagai kolom DATE tersendiri.
--
-- Latar belakang: kolom `date` bertipe TEXT berisi format campur ("8 Agustus 2026"
-- dari data awal, "2026-11-12" dari CMS) sehingga `ORDER BY date DESC` mengurutkan
-- secara leksikografis (angka hari lebih dulu) — urutan berita/publikasi jadi salah.
--
-- `created_at` TIDAK diubah: tetap menandai kapan baris dibuat. Kolom `date` lama
-- juga dibiarkan utuh (dipakai sebagai fallback tampilan bila perlu), sedangkan
-- urutan & tampilan beralih ke `published_date`.

ALTER TABLE content ADD COLUMN IF NOT EXISTS published_date DATE;

-- Isi dari kolom `date`: dukung format Indonesia ("8 Agustus 2026") dan ISO
-- ("2026-11-12"). Nama bulan Indonesia dipetakan manual karena to_date()
-- memakai nama bulan Inggris.
UPDATE content AS c
   SET published_date = p.tgl
  FROM (
    SELECT id,
           CASE
             WHEN date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(date, 10)::date
             WHEN date ~ '^[0-9]{1,2}\s+[A-Za-z]+\s+[0-9]{4}$' THEN
               make_date(
                 split_part(date, ' ', 3)::int,
                 CASE split_part(date, ' ', 2)
                   WHEN 'Januari'   THEN 1  WHEN 'Februari'  THEN 2
                   WHEN 'Maret'     THEN 3  WHEN 'April'     THEN 4
                   WHEN 'Mei'       THEN 5  WHEN 'Juni'      THEN 6
                   WHEN 'Juli'      THEN 7  WHEN 'Agustus'   THEN 8
                   WHEN 'September' THEN 9  WHEN 'Oktober'   THEN 10
                   WHEN 'November'  THEN 11 WHEN 'Desember'  THEN 12
                 END,
                 split_part(date, ' ', 1)::int
               )
             ELSE NULL
           END AS tgl
      FROM content
  ) AS p
 WHERE c.id = p.id
   AND p.tgl IS NOT NULL
   AND c.published_date IS DISTINCT FROM p.tgl;

-- Baris tanpa tanggal terbit yang bisa dibaca → pakai tanggal pembuatan baris
-- (agar tidak ada berita yang "hilang" dari urutan).
UPDATE content
   SET published_date = created_at::date
 WHERE published_date IS NULL;

CREATE INDEX IF NOT EXISTS content_published_idx
  ON content (type, is_published, published_date DESC);

COMMENT ON COLUMN content.published_date IS
  'Tanggal terbit berita/publikasi (DATE). Sumber urutan & tampilan. created_at tetap waktu pembuatan baris.';


-- ==== disalin dari migrasi 018_konteks_asumsi.sql (agar skema CI/dev sama) ====
-- S11 Konteks Situasi — asumsi indikator makro per tahun.
-- Tambah-saja: TIDAK ada DROP / ALTER / UPDATE / DELETE dan tidak menyentuh
-- tabel yang sudah ada. Asumsi diisi manusia (APBN/rujukan), bukan model.
CREATE TABLE IF NOT EXISTS konteks_asumsi (
  indikator_kode TEXT NOT NULL,
  tahun INT NOT NULL,
  nilai NUMERIC NOT NULL,
  diperbarui_oleh INT NULL,
  diperbarui_pada TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (indikator_kode, tahun)
);

CREATE INDEX IF NOT EXISTS konteks_asumsi_indikator_idx
  ON konteks_asumsi (indikator_kode, tahun DESC);

CREATE INDEX IF NOT EXISTS konteks_asumsi_pada_idx
  ON konteks_asumsi (diperbarui_pada DESC);


-- ==== disalin dari migrasi 002_early_warnings.sql (agar skema CI/dev sama) ====
CREATE TABLE IF NOT EXISTS early_warnings (
    id SERIAL PRIMARY KEY,
    judul VARCHAR(500) NOT NULL,
    sumber VARCHAR(100) NOT NULL,
    url TEXT NOT NULL UNIQUE,
    konten TEXT,
    published_at TIMESTAMP,
    fetched_at TIMESTAMP DEFAULT NOW(),
    keyword VARCHAR(100),
    sentimen VARCHAR(20) DEFAULT 'netral',
    sentimen_score DECIMAL(4,3),
    confidence VARCHAR(10) DEFAULT 'high',
    ringkasan TEXT,
    lex_score DECIMAL(4,3),
    llm_score DECIMAL(4,3),
    is_alert BOOLEAN DEFAULT FALSE,
    alert_level VARCHAR(10) DEFAULT 'info',
    created_at TIMESTAMP DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_early_warnings_sentimen ON early_warnings(sentimen);
CREATE INDEX IF NOT EXISTS idx_early_warnings_alert ON early_warnings(is_alert);
CREATE INDEX IF NOT EXISTS idx_early_warnings_fetched ON early_warnings(fetched_at DESC);
CREATE INDEX IF NOT EXISTS idx_early_warnings_sumber ON early_warnings(sumber);

-- Kolom dari 003_early_warnings_clusters.sql.
ALTER TABLE early_warnings ADD COLUMN IF NOT EXISTS pkpn_clusters INTEGER[] DEFAULT '{}';
ALTER TABLE early_warnings ADD COLUMN IF NOT EXISTS pkpn_score INTEGER DEFAULT 0;
ALTER TABLE early_warnings ADD COLUMN IF NOT EXISTS pkpn_literal BOOLEAN DEFAULT false;
CREATE INDEX IF NOT EXISTS idx_early_warnings_pkpn_score ON early_warnings(pkpn_score);


-- ==== disalin dari migrasi 004_pantau_berita_pkpn.sql (agar skema CI/dev sama) ====
CREATE TABLE IF NOT EXISTS articles (
  id           BIGSERIAL PRIMARY KEY,
  url          TEXT NOT NULL UNIQUE,
  url_hash     TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  sumber       TEXT NOT NULL,
  judul        TEXT NOT NULL,
  isi          TEXT NOT NULL,
  ringkasan    TEXT,
  bahasa       TEXT DEFAULT 'id',
  terbit_at    TIMESTAMPTZ NOT NULL,
  diambil_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_articles_terbit_at ON articles (terbit_at DESC);
CREATE INDEX IF NOT EXISTS idx_articles_content_hash ON articles (content_hash);

CREATE TABLE IF NOT EXISTS article_scores (
  id                  BIGSERIAL PRIMARY KEY,
  article_id          BIGINT NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
  model               TEXT NOT NULL,
  prompt_version      TEXT NOT NULL DEFAULT 'v1',
  relevansi_llm       SMALLINT NOT NULL CHECK (relevansi_llm BETWEEN 0 AND 3),
  relevansi_final     SMALLINT NOT NULL CHECK (relevansi_final BETWEEN 0 AND 3),
  lantai_diterapkan   BOOLEAN NOT NULL DEFAULT false,
  dampak              TEXT NOT NULL CHECK (dampak IN ('positif','negatif','netral','tidak_ada')),
  sentimen_teks       TEXT NOT NULL CHECK (sentimen_teks IN ('positif','negatif','netral')),
  klaster_pkpn        SMALLINT[] NOT NULL DEFAULT '{}',
  topik               TEXT,
  alasan              TEXT,
  keyword_highlight   JSONB NOT NULL DEFAULT '[]',
  lexicon_score       REAL,
  confidence          REAL,
  perlu_review_manual BOOLEAN NOT NULL DEFAULT false,
  status              TEXT NOT NULL DEFAULT 'ok',
  dibuat_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (article_id, model, prompt_version)
);

CREATE INDEX IF NOT EXISTS idx_article_scores_klaster ON article_scores USING GIN (klaster_pkpn);
CREATE INDEX IF NOT EXISTS idx_article_scores_perlu_review
  ON article_scores (perlu_review_manual) WHERE perlu_review_manual;

CREATE TABLE IF NOT EXISTS reviews (
  id           BIGSERIAL PRIMARY KEY,
  article_id   BIGINT NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
  reviewer     TEXT NOT NULL,
  relevansi    SMALLINT CHECK (relevansi BETWEEN 0 AND 3),
  dampak       TEXT CHECK (dampak IN ('positif','negatif','netral','tidak_ada')),
  klaster_pkpn SMALLINT[],
  catatan      TEXT,
  dibuat_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);


-- ==== disalin dari migrasi 005_news_budget.sql (agar skema CI/dev sama) ====
-- Tabel ledger anggaran berita OpenRouter. Fungsi news_budget_reserve/finish
-- TIDAK disalin ke sini: dijalankan oleh pipeline deploy (db/migrations).
CREATE TABLE IF NOT EXISTS news_budget_months (
  month date PRIMARY KEY CHECK (EXTRACT(DAY FROM month) = 1),
  charged_idr numeric NOT NULL DEFAULT 0 CHECK (charged_idr >= 0),
  reserved_idr numeric NOT NULL DEFAULT 0 CHECK (reserved_idr >= 0)
);

CREATE TABLE IF NOT EXISTS news_budget_calls (
  id uuid PRIMARY KEY,
  month date NOT NULL REFERENCES news_budget_months(month),
  requested_model text NOT NULL,
  actual_model text,
  usd_idr_rate numeric NOT NULL CHECK (usd_idr_rate > 0),
  reservation_usd numeric NOT NULL CHECK (reservation_usd > 0),
  held_idr numeric NOT NULL CHECK (held_idr >= 0),
  actual_usd numeric CHECK (actual_usd >= 0),
  actual_idr numeric CHECK (actual_idr >= 0),
  unresolved_usd numeric NOT NULL DEFAULT 0 CHECK (unresolved_usd >= 0),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 3),
  state text NOT NULL DEFAULT 'reserved' CHECK (state IN ('reserved', 'settled', 'unresolved', 'overrun')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  settled_at timestamptz
);

CREATE INDEX IF NOT EXISTS news_budget_calls_state_month ON news_budget_calls(state, month);


-- ==== disalin dari migrasi 006_chat_feedback.sql (agar skema CI/dev sama) ====
CREATE TABLE IF NOT EXISTS chat_feedback (
  id BIGSERIAL PRIMARY KEY,
  user_id INT REFERENCES users(id) ON DELETE SET NULL,
  pertanyaan TEXT NOT NULL,
  jawaban TEXT NOT NULL,
  sitasi JSONB NOT NULL DEFAULT '[]'::jsonb,
  nilai SMALLINT NOT NULL CHECK (nilai IN (-1, 1)),
  alasan TEXT,
  model TEXT,
  skor_terbaik REAL,
  prompt_variant INT,
  dibuat_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS chat_feedback_dibuat_idx ON chat_feedback (dibuat_at DESC);
CREATE INDEX IF NOT EXISTS chat_feedback_nilai_idx ON chat_feedback (nilai, dibuat_at DESC);


-- ==== disalin dari migrasi 007_eval_runs.sql (agar skema CI/dev sama) ====
CREATE TABLE IF NOT EXISTS eval_runs (
  id BIGSERIAL PRIMARY KEY,
  kapan TIMESTAMPTZ NOT NULL DEFAULT now(),
  model TEXT,
  prompt_variant INT,
  jumlah_kasus INT NOT NULL,
  agregat JSONB NOT NULL,
  catatan TEXT
);

CREATE TABLE IF NOT EXISTS eval_cases (
  id BIGSERIAL PRIMARY KEY,
  run_id BIGINT NOT NULL REFERENCES eval_runs(id) ON DELETE CASCADE,
  kasus_id TEXT NOT NULL,
  jenis TEXT NOT NULL,
  putusan TEXT NOT NULL,
  peringkat_fakta INT,
  skor_terbaik REAL,
  detik REAL,
  jawaban TEXT,
  UNIQUE (run_id, kasus_id)
);

CREATE INDEX IF NOT EXISTS eval_runs_kapan_idx ON eval_runs (kapan DESC);
CREATE INDEX IF NOT EXISTS eval_cases_run_idx ON eval_cases (run_id);


-- ==== disalin dari migrasi 008_prompt_versions.sql (agar skema CI/dev sama) ====
CREATE TABLE IF NOT EXISTS prompt_versions (
  id BIGSERIAL PRIMARY KEY,
  variant INT NOT NULL,
  catatan TEXT NOT NULL,
  isi TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draf' CHECK (status IN ('draf', 'disetujui', 'ditolak')),
  diusulkan_oleh TEXT,
  disetujui_oleh TEXT,
  disetujui_at TIMESTAMPTZ,
  dibuat_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS kasus_kandidat (
  id BIGSERIAL PRIMARY KEY,
  feedback_id BIGINT REFERENCES chat_feedback(id) ON DELETE CASCADE,
  pertanyaan TEXT NOT NULL,
  jawaban_dinilai TEXT NOT NULL,
  alasan TEXT,
  status TEXT NOT NULL DEFAULT 'kandidat' CHECK (status IN ('kandidat', 'diterima', 'ditolak')),
  dibuat_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (feedback_id)
);

CREATE INDEX IF NOT EXISTS kasus_kandidat_status_idx ON kasus_kandidat (status, dibuat_at DESC);


-- ==== disalin dari migrasi 011_retrieval_cases.sql (agar skema CI/dev sama) ====
CREATE TABLE IF NOT EXISTS retrieval_cases (
  id          BIGSERIAL PRIMARY KEY,
  pertanyaan  TEXT NOT NULL,
  jawaban     TEXT NOT NULL,
  dokumen_id  BIGINT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  chunk_id    BIGINT,
  dibuat_oleh TEXT NOT NULL DEFAULT 'generator',
  aktif       BOOLEAN NOT NULL DEFAULT TRUE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (pertanyaan)
);

CREATE INDEX IF NOT EXISTS retrieval_cases_aktif_idx ON retrieval_cases (aktif);


-- ==== disalin dari migrasi 013_e2e_runs.sql (agar skema CI/dev sama) ====
CREATE TABLE IF NOT EXISTS e2e_runs (
  id bigserial PRIMARY KEY,
  kapan timestamptz NOT NULL DEFAULT now(),
  jumlah_kasus integer NOT NULL,
  konfigurasi jsonb NOT NULL DEFAULT '{}'::jsonb,
  agregat jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS e2e_runs_kapan_idx ON e2e_runs (kapan DESC);
