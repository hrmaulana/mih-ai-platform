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
