/**
 * Endpoint Data Ekonomi Daerah — READ-ONLY.
 *
 * Hanya membaca tabel `ekonomi_daerah` (cache dari BPS).
 * TIDAK mengubah tabel/endpoint lain. Tidak ada operasi tulis.
 *
 * Rute:
 *   GET /api/ekonomi/ringkasan?kode=3310&indikator=pdrb_berlaku
 *   GET /api/ekonomi/wilayah?provinsi=Jawa Tengah
 *   GET /api/ekonomi/daftar?indikator=ipm&provinsi=Jawa Tengah
 *   GET /api/ekonomi/tren?kode=3310&indikator=pdrb_berlaku&kategori=TOTAL PDRB
 *   GET /api/ekonomi/perbandingan?provinsi=Jawa Tengah&indikator=ipm
 *   GET /api/ekonomi/status
 */
import { Router } from "express";
import { pool } from "../db";

export const ekonomiRoutes = Router();

const INDIKATOR_SAH = new Set([
  "pdrb_berlaku", "pdrb_konstan", "ipm", "kemiskinan_p0", "penduduk",
]);

/** jenis wilayah dari kode BPS: 3374 → Kota, 3322 → Kabupaten */
function jenisWilayah(kode: string): "Kota" | "Kabupaten" {
  const s = String(kode);
  if (s.length === 4) {
    const duaTerakhir = Number(s.slice(2));
    if (duaTerakhir >= 71 && duaTerakhir <= 79) return "Kota";
  }
  return "Kabupaten";
}

/** nama tampil: "Kota Semarang" / "Kab. Semarang" (BPS memakai nama polos) */
function namaTampil(nama: string, kode: string): string {
  return `${jenisWilayah(kode) === "Kota" ? "Kota" : "Kab."} ${nama}`;
}

function angka(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/** GET /api/ekonomi/status — ketersediaan data & waktu pengambilan terakhir */
ekonomiRoutes.get("/status", async (_req, res) => {
  try {
    const isi = await pool.query<{ indikator: string; baris: string; wilayah: string; terakhir: string | null }>(
      `SELECT indikator, count(*)::text AS baris, count(DISTINCT kode_wilayah)::text AS wilayah,
              max(diambil_pada)::text AS terakhir
         FROM ekonomi_daerah GROUP BY indikator ORDER BY indikator`,
    );
    const meta = await pool.query<{ status: string; jumlah: string }>(
      `SELECT status, count(*)::text AS jumlah FROM ekonomi_ambil_meta GROUP BY status`,
    );
    res.json({
      indikator: isi.rows.map((r) => ({
        nama: r.indikator,
        baris: Number(r.baris),
        wilayah: Number(r.wilayah),
        terakhir_diambil: r.terakhir,
      })),
      pengambilan: Object.fromEntries(meta.rows.map((r) => [r.status, Number(r.jumlah)])),
      sumber: "BPS",
    });
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});

/** GET /api/ekonomi/wilayah?provinsi= — daftar wilayah yang punya data */
ekonomiRoutes.get("/wilayah", async (req, res) => {
  try {
    const provinsi = String(req.query.provinsi ?? "").trim();
    const r = await pool.query<{ kode_wilayah: string; nama_wilayah: string; provinsi: string | null }>(
      provinsi
        ? `SELECT DISTINCT kode_wilayah, nama_wilayah, provinsi
             FROM ekonomi_daerah WHERE provinsi = $1 ORDER BY kode_wilayah`
        : `SELECT DISTINCT kode_wilayah, nama_wilayah, provinsi
             FROM ekonomi_daerah ORDER BY kode_wilayah`,
      provinsi ? [provinsi] : [],
    );
    res.json({ jumlah: r.rows.length, wilayah: r.rows });
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});

/** GET /api/ekonomi/provinsi — agregat per provinsi (untuk peta Indonesia).
 *  PDRB dijumlahkan (nilai absolut); IPM/kemiskinan dirata-ratakan (indeks/persen). */
ekonomiRoutes.get("/provinsi", async (req, res) => {
  try {
    const indikator = String(req.query.indikator ?? "").trim();
    if (!INDIKATOR_SAH.has(indikator)) {
      return res.status(400).json({ error: "indikator tidak dikenal" });
    }
    const mintaKategori = String(req.query.kategori ?? "").trim();
    const kategori = mintaKategori
      ? mintaKategori
      : (indikator.startsWith("pdrb_") ? "TOTAL PDRB" : "");
    const agregat = indikator === "pdrb_berlaku" || indikator === "pdrb_konstan"
      || indikator === "penduduk" ? "SUM" : "AVG";

    // ambil nilai terbaru per wilayah lebih dulu, lalu agregasi per provinsi
    const r = await pool.query<{
      provinsi: string; nilai: string; jumlah_wilayah: string; satuan: string | null; periode: string;
    }>(
      `WITH terbaru AS (
         SELECT DISTINCT ON (kode_wilayah)
                kode_wilayah, provinsi, nilai, satuan, periode, tahun_data
           FROM ekonomi_daerah
          WHERE indikator = $1 AND kategori = $2 AND provinsi IS NOT NULL
          ORDER BY kode_wilayah, tahun_data DESC NULLS LAST, periode DESC
       )
       SELECT provinsi,
              ${agregat === "SUM" ? "SUM(nilai)" : "AVG(nilai)"}::text AS nilai,
              count(*)::text AS jumlah_wilayah,
              max(satuan) AS satuan,
              max(periode) AS periode
         FROM terbaru
        GROUP BY provinsi
        ORDER BY ${agregat === "SUM" ? "SUM(nilai)" : "AVG(nilai)"} DESC`,
      [indikator, kategori],
    );

    res.json({
      indikator,
      kategori,
      agregat,
      jumlah: r.rows.length,
      data: r.rows.map((x) => ({
        provinsi: x.provinsi,
        nilai: angka(x.nilai),
        jumlah_wilayah: Number(x.jumlah_wilayah),
        satuan: x.satuan,
        periode: x.periode,
      })),
    });
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});

/** GET /api/ekonomi/kategori?indikator= — daftar kategori/sektor yang tersedia */
ekonomiRoutes.get("/kategori", async (req, res) => {
  try {
    const indikator = String(req.query.indikator ?? "").trim();
    if (!INDIKATOR_SAH.has(indikator)) {
      return res.status(400).json({ error: "indikator tidak dikenal" });
    }
    const r = await pool.query<{ kategori: string; jumlah: string }>(
      `SELECT kategori, count(DISTINCT kode_wilayah)::text AS jumlah
         FROM ekonomi_daerah
        WHERE indikator = $1 AND kategori <> ''
        GROUP BY kategori ORDER BY kategori`,
      [indikator],
    );
    res.json({ indikator, jumlah: r.rows.length,
      kategori: r.rows.map((x) => ({ nama: x.kategori, wilayah: Number(x.jumlah) })) });
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});

/** GET /api/ekonomi/ringkasan?kode= — nilai terbaru semua indikator untuk satu wilayah */
ekonomiRoutes.get("/ringkasan", async (req, res) => {
  try {
    const kode = String(req.query.kode ?? "").trim();
    if (!kode) return res.status(400).json({ error: "parameter kode wajib" });

    const r = await pool.query<{
      indikator: string; kategori: string; periode: string; nilai: string; satuan: string | null; tahun_data: number | null;
    }>(
      `SELECT DISTINCT ON (indikator, kategori)
              indikator, kategori, periode, nilai::text, satuan, tahun_data
         FROM ekonomi_daerah
        WHERE kode_wilayah = $1
        ORDER BY indikator, kategori, tahun_data DESC NULLS LAST, periode DESC`,
      [kode],
    );
    res.json({ kode_wilayah: kode, jumlah: r.rows.length,
      data: r.rows.map((x) => ({ ...x, nilai: angka(x.nilai) })) });
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});

/** GET /api/ekonomi/rincian?kode= — rincian satu kabupaten/kota
 *  Mengembalikan: (a) nilai terbaru 4 indikator utama, (b) seluruh sektor PDRB. */
ekonomiRoutes.get("/rincian", async (req, res) => {
  try {
    const kode = String(req.query.kode ?? "").trim();
    if (!kode) return res.status(400).json({ error: "parameter kode wajib" });

    // (a) indikator utama (satu nilai terbaru per indikator)
    // PDRB: pakai baris TOTAL PDRB (bukan satu sektor); indikator lain kategori ''.
    const utama = await pool.query<{
      indikator: string; nilai: string; satuan: string | null; periode: string; tahun_data: number | null;
    }>(
      `SELECT DISTINCT ON (indikator)
              indikator, nilai::text, satuan, periode, tahun_data
         FROM ekonomi_daerah
        WHERE kode_wilayah = $1
          AND indikator IN ('pdrb_berlaku','ipm','kemiskinan_p0','penduduk')
          AND kategori = CASE WHEN indikator = 'pdrb_berlaku' THEN 'TOTAL PDRB' ELSE '' END
        ORDER BY indikator, tahun_data DESC NULLS LAST, periode DESC`,
      [kode],
    );

    // (b) sektor PDRB (kecuali baris TOTAL, ditampilkan terpisah)
    const sektor = await pool.query<{ kategori: string; nilai: string; satuan: string | null; periode: string }>(
      `SELECT DISTINCT ON (kategori)
              kategori, nilai::text, satuan, periode
         FROM ekonomi_daerah
        WHERE kode_wilayah = $1 AND indikator = 'pdrb_berlaku'
          AND kategori <> '' AND kategori <> 'TOTAL PDRB'
        ORDER BY kategori, tahun_data DESC NULLS LAST, periode DESC`,
      [kode],
    );

    const total = await pool.query<{ nilai: string; periode: string; satuan: string | null }>(
      `SELECT nilai::text, periode, satuan
         FROM ekonomi_daerah
        WHERE kode_wilayah = $1 AND indikator = 'pdrb_berlaku' AND kategori = 'TOTAL PDRB'
        ORDER BY tahun_data DESC NULLS LAST, periode DESC LIMIT 1`,
      [kode],
    );

    const nama = await pool.query<{ nama_wilayah: string; provinsi: string | null }>(
      `SELECT nama_wilayah, provinsi FROM ekonomi_daerah WHERE kode_wilayah = $1 LIMIT 1`,
      [kode],
    );

    const namaWilayah = nama.rows[0]?.nama_wilayah ?? "";
    res.json({
      kode_wilayah: kode,
      nama_wilayah: namaWilayah,
      nama_tampil: namaWilayah ? namaTampil(namaWilayah, kode) : "",
      jenis: jenisWilayah(kode),
      provinsi: nama.rows[0]?.provinsi ?? null,
      utama: utama.rows.map((x) => ({ ...x, nilai: angka(x.nilai) })),
      total_pdrb: total.rows[0]
        ? { ...total.rows[0], nilai: angka(total.rows[0].nilai) }
        : null,
      sektor: sektor.rows
        .map((x) => ({ ...x, nilai: angka(x.nilai) }))
        .sort((a, b) => (b.nilai ?? 0) - (a.nilai ?? 0)),
    });
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});

/** GET /api/ekonomi/tren?kode=&indikator=&kategori= — deret waktu */
ekonomiRoutes.get("/tren", async (req, res) => {
  try {
    const kode = String(req.query.kode ?? "").trim();
    const indikator = String(req.query.indikator ?? "").trim();
    const kategori = String(req.query.kategori ?? "").trim();
    if (!kode || !INDIKATOR_SAH.has(indikator)) {
      return res.status(400).json({ error: "parameter kode & indikator wajib (indikator tidak dikenal)" });
    }
    const r = await pool.query<{ periode: string; nilai: string; satuan: string | null; tahun_data: number | null }>(
      `SELECT periode, nilai::text, satuan, tahun_data
         FROM ekonomi_daerah
        WHERE kode_wilayah = $1 AND indikator = $2 AND kategori = $3
        ORDER BY tahun_data, periode`,
      [kode, indikator, kategori],
    );
    res.json({ kode_wilayah: kode, indikator, kategori,
      data: r.rows.map((x) => ({ ...x, nilai: angka(x.nilai) })) });
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});

/** GET /api/ekonomi/perbandingan?provinsi=&indikator= — tabel perbandingan antar wilayah */
ekonomiRoutes.get("/perbandingan", async (req, res) => {
  try {
    const provinsi = String(req.query.provinsi ?? "").trim();
    const indikator = String(req.query.indikator ?? "ipm").trim();
    if (!INDIKATOR_SAH.has(indikator)) {
      return res.status(400).json({ error: "indikator tidak dikenal" });
    }
    // PDRB punya banyak kategori (17 sektor + TOTAL). Perbandingan antar wilayah
    // memakai kategori yang diminta; bila tidak disebut, default TOTAL PDRB.
    const mintaKategori = String(req.query.kategori ?? "").trim();
    const kategori = mintaKategori
      ? mintaKategori
      : (indikator.startsWith("pdrb_") ? "TOTAL PDRB" : "");
    const r = await pool.query<{
      kode_wilayah: string; nama_wilayah: string; nilai: string; satuan: string | null; periode: string; tahun_data: number | null;
    }>(
      `SELECT DISTINCT ON (kode_wilayah)
              kode_wilayah, nama_wilayah, nilai::text, satuan, periode, tahun_data
         FROM ekonomi_daerah
        WHERE indikator = $1 AND ($2 = '' OR provinsi = $2) AND kategori = $3
        ORDER BY kode_wilayah, tahun_data DESC NULLS LAST, periode DESC`,
      [indikator, provinsi, kategori],
    );
    const data = r.rows
      .map((x) => ({
        ...x,
        nilai: angka(x.nilai),
        jenis: jenisWilayah(x.kode_wilayah),
        nama_tampil: namaTampil(x.nama_wilayah, x.kode_wilayah),
      }))
      .sort((a, b) => (b.nilai ?? -Infinity) - (a.nilai ?? -Infinity));
    res.json({ provinsi, indikator, jumlah: data.length, data });
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});
