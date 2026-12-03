/**
 * S11 Konteks Makro — asumsi indikator per tahun (tabel `konteks_asumsi`).
 *
 * Asumsi adalah angka rujukan APBN/perencanaan yang **diisi manusia**, bukan
 * keluaran model. Modul ini hanya menyimpan & membaca; tidak mengarang nilai.
 * Migrasi tambah-saja: `db/migrations/018_konteks_asumsi.sql`.
 */
import { pool } from "../../db";
import { KODE_INDIKATOR, type AsumsiMakro } from "./te";

export type { AsumsiMakro };

export interface MasukanAsumsi {
  indikator_kode: string;
  tahun: number;
  nilai: number;
}

export class ValidasiAsumsi extends Error {
  status = 400;
  constructor(pesan: string) {
    super(pesan);
    this.name = "ValidasiAsumsi";
  }
}

const TAHUN_MIN = 2000;
const TAHUN_MAKS = 2100;
const NILAI_MAKS = 1_000_000_000;

/** Validasi satu baris asumsi; melempar `ValidasiAsumsi` (HTTP 400). */
export function validasiAsumsi(mentah: unknown): MasukanAsumsi {
  if (!mentah || typeof mentah !== "object") {
    throw new ValidasiAsumsi("asumsi harus berupa objek {indikator_kode, tahun, nilai}");
  }
  const o = mentah as Record<string, unknown>;

  const kode = typeof o.indikator_kode === "string" ? o.indikator_kode.trim() : "";
  if (!kode) throw new ValidasiAsumsi("indikator_kode wajib diisi");
  if (!KODE_INDIKATOR.has(kode)) {
    throw new ValidasiAsumsi(
      `indikator_kode tidak dikenal: ${kode} (pilihan: ${[...KODE_INDIKATOR].join(", ")})`,
    );
  }

  const tahun = Number(o.tahun);
  if (!Number.isInteger(tahun) || tahun < TAHUN_MIN || tahun > TAHUN_MAKS) {
    throw new ValidasiAsumsi(`tahun harus bilangan bulat ${TAHUN_MIN}–${TAHUN_MAKS}`);
  }

  const nilai = Number(o.nilai);
  if (!Number.isFinite(nilai) || Math.abs(nilai) > NILAI_MAKS) {
    throw new ValidasiAsumsi(`nilai harus angka berhingga (|nilai| <= ${NILAI_MAKS})`);
  }

  return { indikator_kode: kode, tahun, nilai };
}

/** Baca seluruh asumsi, terurut indikator lalu tahun. */
export async function bacaAsumsi(): Promise<AsumsiMakro[]> {
  const hasil = await pool.query<{
    indikator_kode: string;
    tahun: number;
    nilai: string;
    diperbarui_oleh: number | null;
    diperbarui_pada: Date;
  }>(
    `SELECT indikator_kode, tahun, nilai, diperbarui_oleh, diperbarui_pada
       FROM konteks_asumsi
      ORDER BY indikator_kode, tahun`,
  );
  return hasil.rows.map((b) => ({
    indikator_kode: b.indikator_kode,
    tahun: b.tahun,
    nilai: Number(b.nilai),
    diperbarui_oleh: b.diperbarui_oleh,
    diperbarui_pada:
      b.diperbarui_pada instanceof Date
        ? b.diperbarui_pada.toISOString()
        : String(b.diperbarui_pada),
  }));
}

/**
 * Simpan (upsert) satu atau beberapa asumsi. Semua baris divalidasi dulu —
 * bila satu tidak sah, tidak ada yang ditulis.
 */
export async function simpanAsumsi(
  mentah: unknown,
  diperbaruiOleh: number | null,
): Promise<AsumsiMakro[]> {
  const daftarMentah = Array.isArray(mentah) ? mentah : [mentah];
  if (daftarMentah.length === 0) throw new ValidasiAsumsi("asumsi tidak boleh kosong");
  if (daftarMentah.length > 200) throw new ValidasiAsumsi("maksimal 200 baris per permintaan");

  const daftar = daftarMentah.map(validasiAsumsi);

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    for (const a of daftar) {
      await client.query(
        `INSERT INTO konteks_asumsi (indikator_kode, tahun, nilai, diperbarui_oleh, diperbarui_pada)
         VALUES ($1, $2, $3, $4, now())
         ON CONFLICT (indikator_kode, tahun) DO UPDATE SET
           nilai = EXCLUDED.nilai,
           diperbarui_oleh = EXCLUDED.diperbarui_oleh,
           diperbarui_pada = now()`,
        [a.indikator_kode, a.tahun, a.nilai, diperbaruiOleh],
      );
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }

  return bacaAsumsi();
}
