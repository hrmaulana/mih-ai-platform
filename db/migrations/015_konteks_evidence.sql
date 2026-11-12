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
