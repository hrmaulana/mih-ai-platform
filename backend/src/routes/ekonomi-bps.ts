/**
 * Endpoint Data Ekonomi Daerah — sumber Web API BPS LANGSUNG.
 *
 * Sifat: READ-ONLY. Hanya membaca basis data (tabel bps_values & kawan-kawan).
 * TIDAK memanggil Web API BPS saat melayani permintaan — penarikan data
 * dilakukan oleh skrip terjadwal (scripts/sync-bps-langsung.py) sesuai pola
 * Scheduled Sync → PostgreSQL.
 *
 * Keunggulan dibanding sumber sebelumnya (perantara MCP):
 *   • mencakup 38 provinsi (termasuk provinsi hasil pemekaran Papua)
 *   • PDRB tersedia untuk provinsi DAN kabupaten/kota, ADHB & ADHK
 *   • data tersimpan sebagai nilai ternormalisasi (var × wilayah × sektor × periode)
 */
import { Router } from "express";
import { pool } from "../db";

export const ekonomiBpsRoutes = Router();

/** satuan per kategori (untuk tampilan) */
/**
 * Arah indikator: true = makin TINGGI makin BAIK (mis. PDRB, IPM).
 * false = makin TINGGI makin BERAT tekanannya (mis. kemiskinan, gini, TPT,
 * inflasi) — peringkat #1 berarti angka TERTINGGI, bukan "terbaik".
 */
const HIGHER_IS_BETTER: Record<string, boolean> = {
  pdrb_triwulanan_adhb: true,
  pdrb_triwulanan_adhk: true,
  pdrb_triwulanan_adhb_kab: true,
  pdrb_triwulanan_adhk_kab: true,
  pdrb_tahunan_prov: true,
  ipm_prov: true,
  ipm_kab: true,
  penduduk_prov: true,
  kepadatan_prov: true,
  kemiskinan_p0_prov: false,
  kemiskinan_p0_kab: false,
  gini_rasio_prov: false,
  tpt_prov: false,
  tpt_kab: false,
  inflasi_yoy_prov: false,
  inflasi_yoy_kab: false,
};

const SATUAN: Record<string, string> = {
  pdrb: "Miliar Rupiah",
  inflasi: "Persen",
  kemiskinan: "Persen",
  ketenagakerjaan: "Persen",
  ipm: "Indeks",
  kependudukan: "Jiwa",
};

/** label ringkas indikator (kode → label tampilan) */
const LABEL: Record<string, string> = {
  pdrb_triwulanan_adhb: "PDRB (harga berlaku)",
  pdrb_triwulanan_adhk: "PDRB (harga konstan)",
  pdrb_triwulanan_adhb_kab: "PDRB (harga berlaku)",
  pdrb_triwulanan_adhk_kab: "PDRB (harga konstan)",
  inflasi_yoy_prov: "Inflasi (YoY)",
  kemiskinan_p0_prov: "Kemiskinan (P0)",
  kemiskinan_p0_kab: "Kemiskinan (P0)",
  tpt_prov: "Tingkat Pengangguran Terbuka",
  ipm_prov: "Indeks Pembangunan Manusia",
  ipm_kab: "Indeks Pembangunan Manusia",
  penduduk_kab: "Jumlah Penduduk",
};

/** label triwulan */
const TRIWULAN: Record<number, string> = {
  0: "Tahunan", 31: "Triwulan I", 32: "Triwulan II",
  33: "Triwulan III", 34: "Triwulan IV", 35: "Tahunan",
};

/** label bulan (beberapa indikator seperti inflasi memakai 1–12) */
const BULAN: Record<number, string> = {
  1: "Januari", 2: "Februari", 3: "Maret", 4: "April", 5: "Mei", 6: "Juni",
  7: "Juli", 8: "Agustus", 9: "September", 10: "Oktober", 11: "November", 12: "Desember",
};

/** label periode: triwulan (31–35) atau bulan (1–12) */
function labelPeriode(q: number | null | undefined): string {
  if (!q) return "";
  if (TRIWULAN[q]) return TRIWULAN[q];
  if (BULAN[q]) return BULAN[q];
  const KHUSUS: Record<number, string> = {
    13: "Tahunan",
    61: "Maret", 62: "September", 63: "Tahunan",
    189: "Februari", 190: "Agustus", 191: "Tahunan",
    0: "Tahunan",
  };
  if (KHUSUS[q]) return KHUSUS[q];
  return "";   // periode BPS yang tidak dikenali → cukup tampilkan tahunnya
}

/**
 * Filter baris agregat — TIDAK boleh masuk peta/ranking/KPI:
 *   • total nasional: kode '9999' atau nama 'INDONESIA'
 *   • total provinsi pada tabel kab/kota: kode berakhiran '00'
 */
// Catatan: baris kode berakhiran '00' (mis. 1100) adalah PROVINSI — SAH untuk
// tampilan provinsi. Yang dibuang hanya total nasional (9999 / INDONESIA).
const BUKAN_AGREGAT = `NOT (
  v.region_code = '9999'
  OR upper(r.name) = 'INDONESIA'
)`;

/** ubah nilai NUMERIC (dikirim pg sebagai string) menjadi number */
function angka(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

/**
 * Ambil periode terbaru + sector_id yang benar-benar ada untuk satu indikator.
 *
 * PDRB  → sector 2022 (TOTAL PDRB) atau sector yang diminta
 * Lain  → sector_id yang tersedia (mis. kemiskinan memakai 432/433/434 untuk
 *         P0/P1/P2, bukan 0)
 */
/** indikator yang datanya TAHUNAN (quarter_id = 0), bukan triwulanan */
const INDIKATOR_TAHUNAN = new Set([
  "tpt_prov", "tpt_kab", "kemiskinan_p0_prov", "kemiskinan_p0_kab",
  "ipm_prov", "ipm_kab", "gini_rasio_prov", "kepadatan_prov",
  "penduduk_prov", "pdrb_tahunan_prov", "pdrb_tahunan_adhk_prov",
]);

/** var kabupaten untuk PDRB triwulanan (2776 ADHB / 2775 ADHK) */
const VAR_KAB: Record<string, string> = {
  pdrb_triwulanan_adhb: "pdrb_triwulanan_adhb_kab",
  pdrb_triwulanan_adhk: "pdrb_triwulanan_adhk_kab",
};

/** sector_id default untuk indikator yang rinciannya bukan 0 */
const SEKTOR_DEFAULT: Record<string, number> = {
  pdrb_tahunan_prov: 530,        // 286: 530 ADHB / 531 ADHK
  pdrb_tahunan_adhk_prov: 531,
  penduduk_prov: 585,            // 2781: 583 L / 584 P / 585 Jumlah
  kemiskinan_p0_prov: 434,       // 192: 434 Jumlah
  gini_rasio_prov: 189,          // 98: 189 Perkotaan / 190 Perdesaan / 191 Total
  tpt_prov: 0,
  tpt_kab: 585,                  // 2824: 585 Jumlah
  inflasi_yoy_prov: 0,           // 2263: 0 = total (tanpa sector)
  inflasi_mtm_prov: 0,           // 2262: 0 = total (tanpa sector)
};

async function periodeTerbaru(kode: string, sektorDiminta: number | null = null) {
  const sektor = sektorDiminta ?? SEKTOR_DEFAULT[kode] ?? (kode.startsWith("pdrb") ? 2022 : null);
  const r = await pool.query<{ year: number; quarter_id: number; sector_id: number }>(
    `SELECT v.year, v.quarter_id, v.sector_id
       FROM bps_values v JOIN bps_metrics m ON m.var_id = v.var_id
      WHERE m.kode = $1
        AND ($2::int IS NULL OR v.sector_id = $2)
        AND v.quarter_id IN (0,1,2,3,4,5,6,7,8,9,10,11,12,31,32,33,34,61,62,189,190)
      ORDER BY v.year DESC, v.quarter_id DESC
      LIMIT 1`,
    [kode, sektor],
  );
  return r.rows[0] ?? null;
}

/** GET /api/ekonomi-bps/indikator — daftar indikator yang tersedia */
ekonomiBpsRoutes.get("/indikator", async (_req, res) => {
  const r = await pool.query(
    `SELECT m.kode, m.kategori, m.label, m.satuan, m.level,
            count(v.*)::int AS nilai,
            count(DISTINCT v.region_code)::int AS wilayah,
            max(v.year) AS tahun_terbaru
       FROM bps_metrics m
       LEFT JOIN bps_values v ON v.var_id = m.var_id
      GROUP BY m.kode, m.kategori, m.label, m.satuan, m.level
      ORDER BY m.kategori, m.kode`,
  );
  res.json({
    jumlah: r.rows.length,
    indikator: r.rows.map((x) => ({
      ...x,
      label_tampil: LABEL[x.kode as string] ?? x.label,
    })),
  });
});

/** GET /api/ekonomi-bps/status — ringkasan ketersediaan + kesegaran data */
ekonomiBpsRoutes.get("/status", async (_req, res) => {
  const ringkas = await pool.query(
    `SELECT m.kode, m.label, m.satuan, m.level,
            count(v.*)::int AS nilai,
            count(DISTINCT v.region_code)::int AS wilayah,
            max(v.year) AS tahun, max(v.quarter_id) AS triwulan,
            max(v.fetched_at) AS terakhir_diambil
       FROM bps_metrics m
       LEFT JOIN bps_values v ON v.var_id = m.var_id
      GROUP BY m.kode, m.label, m.satuan, m.level, m.kategori
      ORDER BY m.kategori, m.kode`,
  );
  const sinkron = await pool.query(
    `SELECT id, var_id, level, status, rows_upserted, pesan,
            started_at, finished_at
       FROM bps_sync_runs ORDER BY started_at DESC LIMIT 10`,
  );
  const total = await pool.query(
    `SELECT (SELECT count(*) FROM bps_values)::int   AS nilai,
            (SELECT count(*) FROM bps_regions)::int  AS wilayah,
            (SELECT count(*) FROM bps_sectors)::int  AS sektor,
            (SELECT count(*) FROM bps_metrics)::int  AS indikator`,
  );
  res.json({
    total: total.rows[0],
    indikator: ringkas.rows.map((x) => ({
      ...x,
      label_tampil: LABEL[x.kode as string] ?? x.label,
      periode: `${x.tahun ?? "-"}${x.triwulan ? `-${TRIWULAN[x.triwulan as number] ?? ""}` : ""}`,
    })),
    sinkron_terakhir: sinkron.rows,
  });
});

/** GET /api/ekonomi-bps/kategori?indikator= — daftar sektor (khusus PDRB) */
/** GET /api/ekonomi-bps/sektor-label?kategori=2022 — label sektor dari bps_sectors */
ekonomiBpsRoutes.get("/sektor-label", async (req, res) => {
  const id = Number(req.query.kategori ?? 0);
  const r = await pool.query(
    `SELECT sector_id, code, label FROM bps_sectors WHERE sector_id = $1 LIMIT 1`,
    [id],
  );
  res.json({ sector_id: id, label: r.rows[0]?.label ?? null, kode: r.rows[0]?.code ?? null });
});

ekonomiBpsRoutes.get("/kategori", async (req, res) => {
  const kode = String(req.query.indikator ?? "");
  const r = await pool.query(
    `SELECT s.sector_id, s.code, s.label
       FROM bps_sectors s
      WHERE s.sector_id IN (
        SELECT DISTINCT v.sector_id FROM bps_values v
          JOIN bps_metrics m ON m.var_id = v.var_id
         WHERE m.kode = $1 AND v.sector_id > 0)
      ORDER BY s.urut`,
    [kode],
  );
  res.json({ indikator: kode, jumlah: r.rows.length, kategori: r.rows });
});

/** GET /api/ekonomi-bps/provinsi?indikator=&kategori= — agregat per provinsi */
ekonomiBpsRoutes.get("/provinsi", async (req, res) => {
  const kode = String(req.query.indikator ?? "");
  const kategori = req.query.kategori ? Number(req.query.kategori) : null;
  const p = await periodeTerbaru(kode, kategori);
  if (!p) return res.json({ indikator: kode, jumlah: 0, data: [] });

  // sektor: dari periode terbaru (PDRB → 2022 TOTAL; lain → sector yang tersedia)
  const sektor = p.sector_id;
  const r = await pool.query(
    `SELECT v.region_code AS kode_wilayah, r.name AS nama_wilayah,
            v.value AS nilai, v.year AS tahun_data, v.quarter_id AS triwulan,
            m.satuan, (v.year::text || CASE WHEN v.quarter_id > 0
              THEN ' - ' || COALESCE(v.quarter_id::text, '') ELSE '' END) AS periode
       FROM bps_values v
       JOIN bps_metrics m ON m.var_id = v.var_id
       JOIN bps_regions r ON r.code   = v.region_code
      WHERE m.kode = $1 AND v.sector_id = $2
        AND v.year = $3 AND v.quarter_id = $4
        AND (length(r.code) = 2 OR r.code LIKE '%00')
        AND ${BUKAN_AGREGAT}
      ORDER BY v.value DESC NULLS LAST`,
    [kode, sektor, p.year, p.quarter_id],
  );
  res.json({
    indikator: kode,
    label: LABEL[kode] ?? kode,
    satuan: r.rows[0]?.satuan ?? SATUAN[kode.split("_")[0]] ?? "",
    tahun: p.year, triwulan: TRIWULAN[p.quarter_id] ?? null,
    jumlah: r.rows.length,
    data: r.rows.map((x) => ({
      ...x,
      nilai: angka(x.nilai),
      // periode tampilan: tahun + triwulan (bila ada)
      periode: [x.tahun_data ?? p.year, labelPeriode(x.triwulan as number)]
        .filter(Boolean).join(" - "),
    })),
  });
});

/** GET /api/ekonomi-bps/perbandingan?indikator=&provinsi=&kategori= */
ekonomiBpsRoutes.get("/perbandingan", async (req, res) => {
  const kodeDiminta = String(req.query.indikator ?? "");
  const provinsi = String(req.query.provinsi ?? "");
  const kategori = req.query.kategori ? Number(req.query.kategori) : null;

  // BUG 2: untuk PDRB triwulanan, drill-down kab/kota memakai var KABUPATEN
  //        (2776 ADHB / 2775 ADHK), bukan var provinsi (2268/2267)
  const kode = VAR_KAB[kodeDiminta] ?? kodeDiminta;

  const p = await periodeTerbaru(kode, kategori);
  if (!p) return res.json({ indikator: kode, provinsi, jumlah: 0, data: [] });

  const sektor = p.sector_id;
  const r = await pool.query(
    `SELECT v.region_code AS kode_wilayah, r.name AS nama_wilayah,
            v.value AS nilai, m.satuan, v.year AS tahun_data,
            v.quarter_id AS triwulan, r.province_code,
            (CASE WHEN length(v.region_code) = 4
                   AND substring(v.region_code from 3) ~ '^7[1-9]$'
                  THEN 'Kota ' || r.name ELSE r.name END) AS nama_tampil
       FROM bps_values v
       JOIN bps_metrics m ON m.var_id = v.var_id
       JOIN bps_regions r ON r.code   = v.region_code
      WHERE m.kode = $1 AND ($2::int IS NULL OR v.sector_id = $2)
        AND v.year = $3
        AND (CASE WHEN $6::boolean THEN v.quarter_id = 0 ELSE v.quarter_id = $4 END)
        AND (CASE WHEN $5 = ''
                  THEN (length(r.code) = 4 AND r.level = 'prov')
                  ELSE (r.level = 'kab' AND r.province_code = $5)
             END)
        AND ${BUKAN_AGREGAT}
      ORDER BY v.value DESC NULLS LAST`,
    [kode, sektor, p.year, p.quarter_id, provinsi, INDIKATOR_TAHUNAN.has(kodeDiminta)],
  );
  res.json({
    indikator: kode, label: LABEL[kode] ?? kode, provinsi,
    tahun: p.year, triwulan: TRIWULAN[p.quarter_id] ?? null,
    jumlah: r.rows.length,
    data: r.rows.map((x) => ({ ...x, nilai: angka(x.nilai) })),
  });
});

/**
 * GET /api/ekonomi-bps/benchmark?indikator=&kategori=
 * Nilai NASIONAL (kode 9999) sebagai pembanding — dipakai badge & garis tren.
 * TIDAK ikut peta/ranking/KPI.
 */
ekonomiBpsRoutes.get("/benchmark", async (req, res) => {
  const kode = String(req.query.indikator ?? "");
  const kategori = req.query.kategori ? Number(req.query.kategori) : null;
  const mode = String(req.query.mode ?? "triwulanan");

  // Mode TAHUNAN + PDRB → pakai baris 9999 dari var 286 ("PDB Indonesia")
  if (mode === "tahunan" && kode.startsWith("pdrb")) {
    const th = await pool.query(
      `SELECT v.value AS nilai, v.year AS tahun_data, m.satuan, m.kategori
         FROM bps_values v JOIN bps_metrics m ON m.var_id = v.var_id
        WHERE v.region_code = '9999' AND m.kode = 'pdrb_tahunan_prov'
          AND v.sector_id = 530
        ORDER BY v.year DESC LIMIT 1`,
    );
    if (th.rows.length) {
      const x = th.rows[0];
      return res.json({
        indikator: kode, label: LABEL[kode] ?? kode,
        nasional: {
          nilai: angka(x.nilai), satuan: x.satuan, kategori: x.kategori,
          tahun: x.tahun_data, periode: String(x.tahun_data),
          garis_tren: false, label: "PDB Indonesia",
        },
      });
    }
  }

  const sektor = kategori ?? SEKTOR_DEFAULT[kode] ?? (kode.startsWith("pdrb") ? 2022 : 0);
  const r = await pool.query(
    `SELECT v.value AS nilai, v.year AS tahun_data, v.quarter_id AS triwulan,
            m.satuan, m.kategori
       FROM bps_values v JOIN bps_metrics m ON m.var_id = v.var_id
      WHERE m.kode = $1 AND v.region_code = '9999' AND v.sector_id = $2
        AND v.quarter_id IN (0,1,2,3,4,5,6,7,8,9,10,11,12,31,32,33,34,61,62,189,190)
      ORDER BY v.year DESC, v.quarter_id DESC
      LIMIT 1`,
    [kode, sektor],
  );
  const satuanAwal = (r.rows[0]?.satuan as string) ?? "";

  // PDRB triwulanan: BPS TIDAK menyediakan baris nasional (9999).
  // → pakai TOTAL agregat 38 provinsi, diberi label "Total 38 Provinsi".
  let labelNasional = "Nasional";
  let baris = r.rows[0];

  if (!baris) {
    const agg = await pool.query(
      `SELECT sum(v.value) AS nilai, max(v.year) AS tahun_data,
              max(v.quarter_id) AS triwulan, max(m.satuan) AS satuan,
              max(m.kategori) AS kategori, count(DISTINCT v.region_code) AS wilayah
         FROM bps_values v JOIN bps_metrics m ON m.var_id = v.var_id
        WHERE m.kode = $1 AND v.sector_id = $2
          AND (v.year, v.quarter_id) = (SELECT v2.year, v2.quarter_id FROM bps_values v2
                          JOIN bps_metrics m2 ON m2.var_id = v2.var_id
                         WHERE m2.kode = $1 AND v2.sector_id = $2
                           AND v2.quarter_id = ANY($3::int[])
                         ORDER BY v2.year DESC, v2.quarter_id DESC LIMIT 1)
          AND (length(v.region_code) = 2 OR v.region_code LIKE '%00')
          AND v.region_code <> '9999'`,
      [kode, sektor, kode.includes("inflasi") ? [1,2,3,4,5,6,7,8,9,10,11,12] : [31,32,33,34]],
    );
    if (agg.rows[0]?.nilai) {
      baris = agg.rows[0];
      labelNasional = `Total ${agg.rows[0].wilayah ?? 38} Provinsi`;
    }
  }

  if (!baris) return res.json({ indikator: kode, nasional: null });

  const satuan = (baris.satuan as string) ?? satuanAwal;
  const nominal = /rupiah|jiwa|orang|km/i.test(satuan);
  res.json({
    indikator: kode,
    label: LABEL[kode] ?? kode,
    nasional: {
      nilai: angka(baris.nilai),
      satuan,
      kategori: baris.kategori,
      tahun: baris.tahun_data,
      periode: [baris.tahun_data, labelPeriode(baris.triwulan as number)]
        .filter(Boolean).join(" - "),
      // nominal besar (PDRB/penduduk) → badge saja, tanpa garis rujukan
      garis_tren: !nominal,
      label: labelNasional,
    },
  });
});

/** GET /api/ekonomi-bps/daftar-provinsi — provinsi yang ada datanya */
ekonomiBpsRoutes.get("/daftar-provinsi", async (_req, res) => {
  const r = await pool.query(
    `SELECT DISTINCT r.code, r.name,
            (SELECT count(*) FROM bps_regions k
              WHERE k.province_code = r.code AND k.level = 'kab')::int AS jumlah_kabupaten
       FROM bps_regions r
      WHERE (length(r.code) = 2 OR r.code LIKE '%00')
        AND r.code <> '9999' AND upper(r.name) <> 'INDONESIA'
        AND EXISTS (SELECT 1 FROM bps_values v WHERE v.region_code = r.code)
      ORDER BY r.name`,
  );
  res.json({ jumlah: r.rows.length, provinsi: r.rows });
});

/** GET /api/ekonomi-bps/rincian?kode= — rincian satu wilayah */
ekonomiBpsRoutes.get("/rincian", async (req, res) => {
  const kode = String(req.query.kode ?? "");
  if (!kode) return res.status(400).json({ pesan: "kode wajib diisi" });

  const wilayah = await pool.query(
    `SELECT code, name, province_code, level FROM bps_regions WHERE code = $1`,
    [kode],
  );
  if (!wilayah.rows.length) return res.status(404).json({ pesan: "wilayah tidak ditemukan" });

  // indikator utama (nilai terbaru per indikator)
  const utama = await pool.query(
    `SELECT DISTINCT ON (m.kode)
            m.kode, m.label, m.satuan, v.value, v.year, v.quarter_id
       FROM bps_values v JOIN bps_metrics m ON m.var_id = v.var_id
      WHERE v.region_code = $1 AND v.sector_id = 0
      ORDER BY m.kode, v.year DESC, v.quarter_id DESC`,
    [kode],
  );

  // PDRB total + rincian sektor
  const pdrb = await pool.query(
    `SELECT v.sector_id, s.code AS sektor_kode, s.label AS sektor_label,
            v.value, v.year, v.quarter_id
       FROM bps_values v
       JOIN bps_metrics m ON m.var_id = v.var_id
       JOIN bps_sectors s ON s.sector_id = v.sector_id
      WHERE v.region_code = $1 AND m.kode = 'pdrb_triwulanan_adhb_kab'
        AND v.year = (SELECT max(year) FROM bps_values v2
                       JOIN bps_metrics m2 ON m2.var_id = v2.var_id
                      WHERE v2.region_code = $1 AND m2.kode = 'pdrb_triwulanan_adhb_kab')
        AND v.quarter_id = (SELECT max(quarter_id) FROM bps_values v3
                             JOIN bps_metrics m3 ON m3.var_id = v3.var_id
                            WHERE v3.region_code = $1 AND m3.kode = 'pdrb_triwulanan_adhb_kab')
      ORDER BY v.sector_id`,
    [kode],
  );

  const totalPdrb = pdrb.rows.find((x) => Number(x.sektor_kode === "TOTAL" ? 1 : 0) === 1);

  const w = wilayah.rows[0];
  const tw = TRIWULAN[pdrb.rows[0]?.quarter_id as number] ?? "";
  const periode = pdrb.rows[0] ? `${pdrb.rows[0].year}-${tw}` : "";

  res.json({
    // ── bentuk yang dipakai halaman dasbor ──
    kode_wilayah: w.code,
    nama_wilayah: w.name,
    nama_tampil: w.name,
    provinsi: w.province_code,
    utama: utama.rows.map((x) => ({
      indikator: x.kode,
      label: LABEL[x.kode as string] ?? x.label,
      nilai: angka(x.value),
      satuan: x.satuan,
      periode: `${x.year}${x.quarter_id ? `-${TRIWULAN[x.quarter_id as number] ?? ""}` : ""}`,
      tahun_data: x.year,
    })),
    total_pdrb: totalPdrb
      ? { nilai: angka(totalPdrb.value), periode, satuan: "Miliar Rupiah" }
      : null,
    sektor: pdrb.rows
      .filter((x) => x.sektor_kode !== "TOTAL")
      .map((x) => ({
        kategori: x.sektor_label,
        nilai: angka(x.value),
        satuan: "Miliar Rupiah",
        periode,
      }))
      .sort((a, b) => Number(b.nilai ?? 0) - Number(a.nilai ?? 0)),
    // ── tambahan informasi ──
    wilayah: w,
    pdrb: {
      total: angka(totalPdrb?.value) ?? null,
      tahun: pdrb.rows[0]?.year ?? null,
      triwulan: tw || null,
    },
  });
});

/** GET /api/ekonomi-bps/tren?kode=&indikator= — deret waktu */
ekonomiBpsRoutes.get("/tren", async (req, res) => {
  const kode = String(req.query.kode ?? "9999");
  const ind = String(req.query.indikator ?? "pdrb_triwulanan_adhb");
  const mode = String(req.query.mode ?? "triwulanan");   // triwulanan | tahunan
  const kategori = req.query.kategori ? Number(req.query.kategori) : null;
  const sektor = kategori ?? SEKTOR_DEFAULT[ind] ?? (ind.startsWith("pdrb") ? 2022 : 0);

  // mode tahunan → pakai var tahunan (286) bila tersedia; triwulanan → var triwulan
  const ind2 = mode === "tahunan" && ind.startsWith("pdrb")
    ? "pdrb_tahunan_prov"
    : ind;
  const sektor2 = mode === "tahunan" && ind.startsWith("pdrb") ? 530 : sektor;

  // BUG 3: mode triwulanan HANYA quarter 31..34 (35 = "Tahunan" → lonjakan palsu)
  const filterQ = mode === "bulanan"
    ? "AND v.quarter_id BETWEEN 1 AND 12"
    : mode === "semesteran"
      ? (ind2 === "tpt_prov" ? "AND v.quarter_id IN (189,190)" : "AND v.quarter_id IN (61,62)")
      : mode === "tahunan" || INDIKATOR_TAHUNAN.has(ind2)
        ? "AND v.quarter_id = 0"
        : "AND v.quarter_id IN (31,32,33,34)";

  let r = await pool.query(
    `SELECT v.year, v.quarter_id, v.value
       FROM bps_values v JOIN bps_metrics m ON m.var_id = v.var_id
      WHERE v.region_code = $1 AND m.kode = $2 AND v.sector_id = $3 ${filterQ}
      ORDER BY v.year, v.quarter_id`,
    [kode, ind2, sektor2],
  );
  // BPS tidak menyediakan baris nasional (9999) untuk sebagian indikator.
  // • mode TRIWULANAN → jumlahkan 38 provinsi per (tahun, triwulan), hanya
  //   quarter 31..34 (35 = "Tahunan" → lonjakan palsu).
  // • mode TAHUNAN    → pakai var tahunan (286) baris 9999 bila ada.
  if (kode === "9999" && mode === "triwulanan" && !INDIKATOR_TAHUNAN.has(ind2)) {
    r = await pool.query(
      `SELECT v.year, v.quarter_id, SUM(v.value) AS value
         FROM bps_values v
         JOIN bps_metrics m  ON m.var_id = v.var_id
         JOIN bps_regions rg ON rg.code = v.region_code
        WHERE m.kode = $1 AND v.sector_id = $2
          AND rg.level = 'prov'
          AND v.quarter_id IN (31,32,33,34)
        GROUP BY v.year, v.quarter_id
        ORDER BY v.year, v.quarter_id`,
      [ind2, sektor2],
    );
  } else if (!r.rows.length && kode === "9999") {
    r = await pool.query(
      `SELECT v.year, v.quarter_id, v.value
         FROM bps_values v JOIN bps_metrics m ON m.var_id = v.var_id
        WHERE v.region_code = '9999' AND m.kode = 'pdrb_tahunan_prov' AND v.sector_id = 530
        ORDER BY v.year`,
    );
  }

  // gabung per tahun bila mode tahunan (triwulan dijumlahkan/diambil totalnya)
  const titik = r.rows.map((x) => ({
    tahun: x.year,
    triwulan: x.quarter_id,
    periode: mode === "tahunan"
      ? String(x.year)
      : mode === "bulanan"
        ? `${BULAN[x.quarter_id as number] ?? ""} ${x.year}`.trim()
        : [x.year, labelPeriode(x.quarter_id as number)].filter(Boolean).join(" "),
    nilai: angka(x.value),
  }));

  res.json({ kode, indikator: ind2, mode, satuan: "Miliar Rupiah", titik });
});

/* ═══════════════════════════════════════════════════════════════════════
   BAGIAN 3 — Ringkasan lengkap satu provinsi (snapshot semua indikator)
   GET /api/ekonomi-bps/provinsi/:kode/ringkasan
   :kode = kode provinsi 4 digit (3100, 6500, …)
   ═══════════════════════════════════════════════════════════════════════ */

/** daftar indikator provinsi yang disertakan pada ringkasan */
const INDIKATOR_RINGKASAN: { kode: string; label: string; sektor: number; unit: string }[] = [
  { kode: "pdrb_triwulanan_adhb", label: "PDRB Triwulanan (ADHB)", sektor: 2022, unit: "Miliar Rupiah" },
  { kode: "pdrb_triwulanan_adhk", label: "PDRB Triwulanan (ADHK)", sektor: 2022, unit: "Miliar Rupiah" },
  { kode: "pdrb_tahunan_prov",    label: "PDRB Tahunan",           sektor: 530,  unit: "Miliar Rupiah" },
  { kode: "kemiskinan_p0_prov",   label: "Kemiskinan (P0)",        sektor: 434,  unit: "Persen" },
  { kode: "tpt_prov",             label: "TPT",                    sektor: 0,    unit: "Persen" },
  { kode: "gini_rasio_prov",      label: "Gini Rasio",             sektor: 189,  unit: "Indeks" },
  { kode: "ipm_prov",             label: "IPM",                    sektor: 0,    unit: "Indeks" },
  { kode: "inflasi_yoy_prov",     label: "Inflasi (YoY)",          sektor: 0,    unit: "Persen" },
  { kode: "penduduk_prov",        label: "Penduduk",               sektor: 585,  unit: "Jiwa" },
  { kode: "kepadatan_prov",       label: "Kepadatan Penduduk",     sektor: 0,    unit: "Jiwa/km2" },
];

ekonomiBpsRoutes.get("/provinsi/:kode/ringkasan", async (req, res) => {
  const kode = String(req.params.kode);
  const indikatorAktif = String(req.query.indikator ?? "");

  try {
    const hasil: Record<string, unknown>[] = [];

    const isNas = kode === '9999';
    for (const ind of INDIKATOR_RINGKASAN) {
      // ambil nilai terbaru provinsi ini + peringkat nasional
      const q = await pool.query(
        `WITH terbaru AS (
           SELECT DISTINCT ON (v.region_code) v.region_code, v.value, v.year, v.quarter_id, v.fetched_at,
                  rg.level
             FROM bps_values v JOIN bps_metrics m ON m.var_id = v.var_id
             JOIN bps_regions rg ON rg.code = v.region_code
            WHERE m.kode = $1 AND v.sector_id = $2
            ORDER BY v.region_code, v.year DESC, v.quarter_id DESC
         )
         SELECT t.value, t.year, t.quarter_id, t.fetched_at,
                rg.name AS nama, rg.level,
                (SELECT count(*) FROM terbaru WHERE level = 'prov') AS total_provinsi,
                (SELECT count(*) FROM terbaru t2 WHERE t2.value > t.value AND t2.level = 'prov') + 1 AS rank_nasional,
                (SELECT t3.value FROM terbaru t3 WHERE t3.region_code = '9999') AS nilai_nasional
           FROM terbaru t JOIN bps_regions rg ON rg.code = t.region_code
          WHERE t.region_code = $3`,
        [ind.kode, ind.sektor, kode],
      );
      const r0 = q.rows[0];
      if (!r0) {
        if (isNas) {
          const agg = await pool.query(
            `SELECT sum(v.value) AS value, v.year, v.quarter_id
               FROM bps_values v JOIN bps_metrics m ON m.var_id = v.var_id
              WHERE m.kode = $1 AND v.sector_id = $2
                AND v.quarter_id IN (31,32,33,34)
                AND (v.year, v.quarter_id) = (SELECT v3.year, v3.quarter_id FROM bps_values v3
                        JOIN bps_metrics m3 ON m3.var_id = v3.var_id
                       WHERE m3.kode = $1 AND v3.sector_id = $2 AND v3.quarter_id IN (31,32,33,34)
                       ORDER BY v3.year DESC, v3.quarter_id DESC LIMIT 1)
              GROUP BY v.year, v.quarter_id`,
            [ind.kode, ind.sektor]);
          const a = agg.rows[0];
          if (a?.value) {
            hasil.push({ var_id: ind.kode, label: ind.label, value: angka(a.value),
              unit: ind.unit, year: a.year, quarter_id: a.quarter_id,
              kodeWilayah: kode, rank_nasional: null, total_provinsi: 38, nilai_nasional: null, fetched_at: null });
          }
        }
        continue;
      }
      hasil.push({
        var_id: ind.kode,
        label: ind.label,
        value: angka(r0.value),
        unit: ind.unit,
        year: r0.year,
        quarter_id: r0.quarter_id,
        kodeWilayah: kode,
        rank_nasional: isNas ? null : Number(r0.rank_nasional),
        total_provinsi: Number(r0.total_provinsi),
        nilai_nasional: r0.nilai_nasional === null ? null : angka(r0.nilai_nasional),
        fetched_at: r0.fetched_at,
      });
    }

    // Top 5 sektor lapangan usaha (PDRB ADHB triwulanan, sektor selain TOTAL)
    const qSektor = await pool.query(
      `SELECT SUM(v.value) AS value, max(v.year) AS year, max(v.quarter_id) AS quarter_id,
               v.sector_id, s.label, s.code
          FROM bps_values v JOIN bps_metrics m ON m.var_id = v.var_id
          JOIN bps_regions rg ON rg.code = v.region_code
          LEFT JOIN bps_sectors s ON s.sector_id = v.sector_id
         WHERE m.kode = 'pdrb_triwulanan_adhb' AND rg.level = 'prov'
           AND ($1 = '9999' OR v.region_code = $1)
           AND v.sector_id <> 2022
           AND v.quarter_id IN (31,32,33,34)
           AND (v.year, v.quarter_id) = (
             SELECT v2.year, v2.quarter_id FROM bps_values v2
               JOIN bps_metrics m2 ON m2.var_id = v2.var_id
              WHERE m2.kode = 'pdrb_triwulanan_adhb' AND v2.quarter_id IN (31,32,33,34)
              ORDER BY v2.year DESC, v2.quarter_id DESC LIMIT 1)
         GROUP BY v.sector_id, s.label, s.code
        ORDER BY SUM(v.value) DESC
        LIMIT 5`,
      [kode],
    );
    const top5 = qSektor.rows.map((x) => ({
      sector_id: x.sector_id,
      kode: x.code ?? null,
      label: x.label ?? `Sektor ${x.sector_id}`,
      value: angka(x.value),
      year: x.year,
      quarter_id: x.quarter_id,
    }));

    // total PDRB (sektor 2022) untuk menghitung porsi top5
    const qTotal = await pool.query(
      `SELECT SUM(v.value) AS value, v.year, v.quarter_id
         FROM bps_values v JOIN bps_metrics m ON m.var_id = v.var_id
        WHERE m.kode = 'pdrb_triwulanan_adhb' AND ($1 = '9999' OR v.region_code = $1) AND v.sector_id = 2022
          AND v.quarter_id IN (31,32,33,34)
        GROUP BY v.year, v.quarter_id
        ORDER BY v.year DESC, v.quarter_id DESC LIMIT 1`,
      [kode],
    );
    const totalPdrb = qTotal.rows[0] ? angka(qTotal.rows[0].value) : null;

    const prov = await pool.query(
      `SELECT code, name, province_code FROM bps_regions WHERE code = $1`,
      [kode],
    );

    res.json({
      kode,
      nama: prov.rows[0]?.name ?? kode,
      province_code: prov.rows[0]?.province_code ?? kode.slice(0, 2),
      indikator: hasil,
      top5_sektor: top5.map((s: any) => ({
        ...s,
        kontribusi_persen: totalPdrb && totalPdrb > 0
          ? Math.round((Number(s.value ?? s.nilai) / Number(totalPdrb)) * 10000) / 100
          : 0,
      })),
      total_pdrb: totalPdrb,
      has_kab_data: ["pdrb_triwulanan_adhb", "pdrb_triwulanan_adhk", "kemiskinan_p0_kab", "tpt_kab", "ipm_kab"]
        .includes(indikatorAktif),
      generated_at: new Date().toISOString(),
    });
  } catch (e) {
    res.status(500).json({ galat: String(e) });
  }
});

/* ═══════════════════════════════════════════════════════════════════════
   BAGIAN 4 — Ringkasan AI berbasis data PostgreSQL (tanpa mengarang angka)
   POST /api/ekonomi-bps/ai-summary
   Body: { region_code, indicator, sector_id, mode, refresh? }
   ═══════════════════════════════════════════════════════════════════════ */

/** susun ringkasan deterministik dari angka (fallback bila LLM gagal) */
function ringkasanTemplate(f: Record<string, unknown>): string {
  const nama = String(f.nama ?? "Wilayah");
  const ind = (f.indikator as Record<string, unknown>[]) ?? [];
  const top5 = (f.top5_sektor as Record<string, unknown>[]) ?? [];
  const tren = (f.tren as Record<string, unknown>[]) ?? [];
  const pdrb = ind.find((x) => x.var_id === "pdrb_triwulanan_adhb");
  const kem = ind.find((x) => x.var_id === "kemiskinan_p0_prov");
  const tpt = ind.find((x) => x.var_id === "tpt_prov");
  const ipm = ind.find((x) => x.var_id === "ipm_prov");

  const baris: string[] = [];
  baris.push(`**Highlight Utama**`);
  if (pdrb) {
    baris.push(
      `- PDRB triwulanan ${nama} mencapai ${Number(pdrb.value).toLocaleString("id-ID")} miliar rupiah` +
        (pdrb.rank_nasional ? ` (peringkat ${pdrb.rank_nasional} dari ${pdrb.total_provinsi} provinsi)` : "") +
        ` pada ${pdrb.year}.`,
    );
  }
  if (kem) baris.push(`- Tingkat kemiskinan (P0) ${Number(kem.value).toFixed(2)} persen pada ${kem.year}.`);
  if (tpt) baris.push(`- Tingkat Pengangguran Terbuka ${Number(tpt.value).toFixed(2)} persen pada ${tpt.year}.`);
  if (ipm) baris.push(`- Indeks Pembangunan Manusia ${Number(ipm.value).toFixed(2)} pada ${ipm.year}.`);

  baris.push(`\n**Arah Tren & Sektor Pendorong**`);
  if (tren.length >= 2) {
    const a = tren[tren.length - 2], b = tren[tren.length - 1];
    const d = Number(b.nilai) - Number(a.nilai);
    const pct = Number(a.nilai) ? (d / Number(a.nilai)) * 100 : 0;
    baris.push(
      `- Dibanding periode sebelumnya (${a.periode}), nilai ${d >= 0 ? "naik" : "turun"} ` +
        `${Math.abs(pct).toFixed(2)} persen menjadi ${Number(b.nilai).toLocaleString("id-ID")} pada ${b.periode}.`,
    );
  }
  if (top5.length) {
    baris.push(`- Tiga sektor terbesar: ${top5.slice(0, 3).map((s) => `${s.label} (${Number(s.value).toLocaleString("id-ID")})`).join(", ")}.`);
  }

  baris.push(`\n**Catatan**`);
  baris.push(
  );
  return baris.join("\n");
}

/* HELPER BERSAMA — fakta wilayah untuk /ai-summary DAN /ai-chat */
async function buildRegionFacts(
  region_code: string,
  indicator: string,
  sector_id: number,
  mode: string,
) {
  const namaQ = await pool.query(`SELECT name FROM bps_regions WHERE code = $1`, [region_code]);
  const nama = namaQ.rows[0]?.name ?? (region_code === "9999" ? "Indonesia" : region_code);
  const nasional = region_code === "9999";

  const qNilai = await pool.query(
    `SELECT v.year, v.quarter_id, v.value
       FROM bps_values v JOIN bps_metrics m ON m.var_id = v.var_id
      WHERE m.kode = $1 AND v.region_code = $2
      ORDER BY v.year DESC, v.quarter_id DESC LIMIT 1`,
    [indicator, region_code],
  );
  const periode_label = qNilai.rows.length
    ? (qNilai.rows[0].quarter_id >= 31 && qNilai.rows[0].quarter_id <= 34
        ? `${labelPeriode(qNilai.rows[0].quarter_id)} ${qNilai.rows[0].year}`
        : String(qNilai.rows[0].year))
    : null;

  const qTren = await pool.query(
    `SELECT v.year, v.quarter_id, v.value
       FROM bps_values v JOIN bps_metrics m ON m.var_id = v.var_id
      WHERE m.kode = $1 AND v.region_code = $2 AND v.quarter_id <> 35
        AND (v.quarter_id IN (31,32,33,34) OR v.quarter_id = 0)
      ORDER BY v.year DESC, v.quarter_id DESC LIMIT 8`,
    [indicator, region_code],
  );

  let top5: Record<string, unknown>[] = [];
  if (nasional) {
    const qN = await pool.query(
      `WITH p AS (
         SELECT v.year AS th, v.quarter_id AS tw
           FROM bps_values v JOIN bps_metrics m ON m.var_id = v.var_id
           JOIN bps_regions rg ON rg.code = v.region_code
          WHERE m.kode = $1 AND rg.level = 'prov'
          AND v.quarter_id IN (31,32,33,34)
          ORDER BY v.year DESC, v.quarter_id DESC LIMIT 1
       )
       SELECT s.code, s.label, SUM(v.value) AS value
         FROM bps_values v JOIN bps_metrics m ON m.var_id = v.var_id
         JOIN bps_sectors s ON s.sector_id = v.sector_id
         JOIN bps_regions rg ON rg.code = v.region_code
         CROSS JOIN p
        WHERE m.kode = $1 AND rg.level = 'prov' AND v.sector_id <> 2022
          AND v.year = p.th AND v.quarter_id = p.tw
        GROUP BY s.code, s.label ORDER BY SUM(v.value) DESC LIMIT 5`,
      [indicator],
    );
    const qTN = await pool.query(
      `WITH p AS (
         SELECT v.year AS th, v.quarter_id AS tw
           FROM bps_values v JOIN bps_metrics m ON m.var_id = v.var_id
           JOIN bps_regions rg ON rg.code = v.region_code
          WHERE m.kode = $1 AND rg.level = 'prov'
          AND v.quarter_id IN (31,32,33,34)
          ORDER BY v.year DESC, v.quarter_id DESC LIMIT 1
       )
       SELECT SUM(v.value) AS total
         FROM bps_values v JOIN bps_metrics m ON m.var_id = v.var_id
         JOIN bps_regions rg ON rg.code = v.region_code
         CROSS JOIN p
        WHERE m.kode = $1 AND rg.level = 'prov' AND v.sector_id = 2022
          AND v.year = p.th AND v.quarter_id = p.tw`,
      [indicator],
    );
    const tot = Number(qTN.rows[0]?.total ?? 0);
    top5 = qN.rows.map((x) => ({
      kode: String(x.code ?? ""), label: String(x.label ?? ""), nilai: angka(x.value),
      kontribusi_persen: tot > 0 ? Math.round((Number(x.value) / tot) * 10000) / 100 : 0,
    }));
  } else {
    const qS = await pool.query(
      `WITH p AS (
         SELECT DISTINCT ON (v.sector_id) v.sector_id, v.value
           FROM bps_values v JOIN bps_metrics m ON m.var_id = v.var_id
          WHERE m.kode = $1 AND v.region_code = $2 AND v.sector_id <> 2022
            AND v.quarter_id <> 35
          ORDER BY v.sector_id, v.year DESC, v.quarter_id DESC
       )
       SELECT s.code, s.label, p.value
         FROM p JOIN bps_sectors s ON s.sector_id = p.sector_id
        ORDER BY p.value DESC LIMIT 5`,
      [indicator, region_code],
    );
    const qT = await pool.query(
      `SELECT DISTINCT ON (v.sector_id) v.value
         FROM bps_values v JOIN bps_metrics m ON m.var_id = v.var_id
        WHERE m.kode = $1 AND v.region_code = $2 AND v.sector_id = 2022
          AND v.quarter_id IN (31,32,33,34)
        ORDER BY v.sector_id, v.year DESC, v.quarter_id DESC LIMIT 1`,
      [indicator, region_code],
    );
    const tot = Number(qT.rows[0]?.value ?? 0) || qS.rows.reduce((a, x) => a + Number(x.value), 0);
    top5 = qS.rows.map((x) => ({
      kode: String(x.code ?? ""), label: String(x.label ?? ""), nilai: angka(x.value),
      kontribusi_persen: tot > 0 ? Math.round((Number(x.value) / tot) * 10000) / 100 : 0,
    }));
  }

  const qNas = await pool.query(
    `SELECT v.value FROM bps_values v JOIN bps_metrics m ON m.var_id = v.var_id
      WHERE m.kode = $1 AND v.region_code = '9999' ORDER BY v.year DESC LIMIT 1`,
    [indicator],
  );
  const qRata = await pool.query(
    `WITH p AS (
       SELECT v.year AS th, v.quarter_id AS tw
         FROM bps_values v JOIN bps_metrics m ON m.var_id = v.var_id
         JOIN bps_regions rg ON rg.code = v.region_code
        WHERE m.kode = $1 AND rg.level = 'prov' AND rg.code <> '9999'
          AND v.sector_id = 2022 AND v.quarter_id IN (31,32,33,34)
        ORDER BY v.year DESC, v.quarter_id DESC LIMIT 1
     )
     SELECT count(*) AS n, avg(v.value) AS rata
       FROM bps_values v JOIN bps_metrics m ON m.var_id = v.var_id
       JOIN bps_regions rg ON rg.code = v.region_code
       CROSS JOIN p
      WHERE m.kode = $1 AND rg.level = 'prov' AND rg.code <> '9999'
        AND v.sector_id = 2022 AND v.year = p.th AND v.quarter_id = p.tw`,
    [indicator],
  );

  let peringkat: number | null = null;
  if (!nasional) {
    const qR = await pool.query(
      `WITH p AS (
         SELECT v.year AS th, v.quarter_id AS tw
           FROM bps_values v JOIN bps_metrics m ON m.var_id = v.var_id
           JOIN bps_regions rg ON rg.code = v.region_code
          WHERE m.kode = $1 AND rg.level = 'prov'
          ORDER BY v.year DESC, v.quarter_id DESC LIMIT 1
       ), nilai AS (
         SELECT v.region_code, v.value
           FROM bps_values v JOIN bps_metrics m ON m.var_id = v.var_id
           JOIN bps_regions r ON r.code = v.region_code
           CROSS JOIN p
          WHERE m.kode = $1 AND v.year = p.th AND v.quarter_id = p.tw
            AND r.level = 'prov'
       )
       SELECT count(*) + 1 AS peringkat FROM nilai
        WHERE value > (SELECT value FROM nilai WHERE region_code = $2 LIMIT 1)`,
      [indicator, region_code],
    );
    peringkat = Number(qR.rows[0]?.peringkat ?? 0) || null;
  }

  return {
    wilayah: nama, region_code, indikator: indicator, sector_id, mode, periode_label,
    nilai_terbaru: qNilai.rows.length
      ? { tahun: qNilai.rows[0].year, quarter_id: qNilai.rows[0].quarter_id, nilai: angka(qNilai.rows[0].value) }
      : null,
    peringkat_nasional: peringkat,
    total_provinsi: 38,
    nilai_nasional: qNas.rows.length ? angka(qNas.rows[0].value) : null,
    rata_rata_38_provinsi: qRata.rows.length ? angka(qRata.rows[0].rata) : null,
    total_38_provinsi: 38,
    higher_is_better: HIGHER_IS_BETTER[indicator] ?? null,
    tren_8_periode: qTren.rows.reverse().map((x) => ({
      periode: `${x.year}${x.quarter_id >= 31 && x.quarter_id <= 34 ? ` ${labelPeriode(x.quarter_id)}` : ""}`,
      nilai: angka(x.value),
    })),
    top5_sektor: top5,
  };
}


ekonomiBpsRoutes.post("/ai-summary", async (req, res) => {
  const region_code = String(req.body?.region_code ?? "9999");
  const indicator = String(req.body?.indicator ?? "pdrb_triwulanan_adhb");
  const sector_id = Number(req.body?.sector_id ?? 2022);
  const mode = String(req.body?.mode ?? "triwulanan");
  const refresh = Boolean(req.body?.refresh);

  try {
    /* ── 1. kumpulkan FAKTA dari PostgreSQL ── */
    const namaQ = await pool.query(`SELECT name FROM bps_regions WHERE code = $1`, [region_code]);
    const nama = namaQ.rows[0]?.name ?? (region_code === "9999" ? "Indonesia" : region_code);

    let indikator: Record<string, unknown>[] = [];
    if (region_code === "9999") {
      // agregat nasional: rata-rata/penjumlahan dari 38 provinsi
      const q = await pool.query(
        `WITH terbaru AS (
           SELECT DISTINCT ON (m.kode, v.region_code) m.kode, v.region_code, v.value, v.year, v.quarter_id, v.fetched_at
             FROM bps_values v JOIN bps_metrics m ON m.var_id = v.var_id
             JOIN bps_regions rg ON rg.code = v.region_code
            WHERE rg.level = 'prov' AND v.sector_id IN (0, 2022, 434, 189, 585, 530)
            ORDER BY m.kode, v.region_code, v.year DESC, v.quarter_id DESC
         )
         SELECT kode, count(*) AS total_provinsi,
                avg(value) AS rata, sum(value) AS jumlah, max(year) AS year, max(fetched_at) AS fetched_at
           FROM terbaru GROUP BY kode`,
      );
      // angka NASIONAL RESMI BPS (baris 9999) — dipakai bila tersedia agar
      // konsisten dengan badge & garis tren
      const qNas = await pool.query(
        `WITH nas AS (
           SELECT DISTINCT ON (m.kode) m.kode, v.value, v.year, v.fetched_at
             FROM bps_values v JOIN bps_metrics m ON m.var_id = v.var_id
            WHERE v.region_code = '9999' AND v.sector_id IN (0, 2022, 434, 189, 585, 530)
            ORDER BY m.kode, v.year DESC, v.quarter_id DESC
         )
         SELECT * FROM nas`,
      );
      const nasional: Record<string, number> = {};
      for (const x of qNas.rows) nasional[x.kode] = angka(x.value) as number;
      const labelMap: Record<string, string> = {
        pdrb_triwulanan_adhb: "PDRB Triwulanan (ADHB)",
        pdrb_tahunan_prov: "PDRB Tahunan",
        kemiskinan_p0_prov: "Kemiskinan (P0)",
        tpt_prov: "TPT", gini_rasio_prov: "Gini Rasio",
        ipm_prov: "IPM", inflasi_yoy_prov: "Inflasi (YoY)",
        penduduk_prov: "Penduduk", kepadatan_prov: "Kepadatan Penduduk",
      };
      indikator = q.rows.map((x) => ({
        var_id: x.kode,
        label: labelMap[x.kode] ?? x.kode,
        value: nasional[x.kode] ?? (x.kode.startsWith("pdrb") || x.kode === "penduduk_prov" ? angka(x.jumlah) : angka(x.rata)),
        sumber_angka: nasional[x.kode] !== undefined ? "nasional_resmi_bps" : "agregat_38_provinsi",
        year: x.year,
        total_provinsi: Number(x.total_provinsi),
        fetched_at: x.fetched_at,
      }));
    } else {
      const rk = await fetch(`http://127.0.0.1:${process.env.PORT ?? 8080}/api/ekonomi-bps/provinsi/${region_code}/ringkasan?indikator=${indicator}`, {
        headers: { "x-internal": "1" },
      }).then((x) => x.json()).catch(() => null);
      indikator = (rk?.indikator as Record<string, unknown>[]) ?? [];
    }

    // tren indikator aktif
    const qTren = await pool.query(
      `SELECT v.year, v.quarter_id, v.value
         FROM bps_values v JOIN bps_metrics m ON m.var_id = v.var_id
        WHERE m.kode = $1 AND v.region_code = $2 AND v.sector_id = $3
          AND v.quarter_id = 0
        ORDER BY v.year DESC LIMIT 6`,
      [indicator, region_code, sector_id],
    );
    let tren = qTren.rows.reverse().map((x) => ({ periode: String(x.year), nilai: angka(x.value) }));
    if (!tren.length) {
      const qTren2 = await pool.query(
        `SELECT v.year, v.quarter_id, v.value
           FROM bps_values v JOIN bps_metrics m ON m.var_id = v.var_id
          WHERE m.kode = $1 AND v.region_code = $2 AND v.sector_id = $3
            AND v.quarter_id IN (31,32,33,34)
          ORDER BY v.year DESC, v.quarter_id DESC LIMIT 8`,
        [indicator, region_code, sector_id],
      );
      tren = qTren2.rows.reverse().map((x) => ({
        periode: `${x.year} ${labelPeriode(x.quarter_id)}`,
        nilai: angka(x.value),
      }));
    }

    // ── Top 5 sektor PDRB wilayah aktif (dari DB, bukan karangan) ──
    let top5Sektor: { kode: string; label: string; nilai: number; kontribusi_persen: number }[] = [];
    if (indicator.startsWith("pdrb")) {
      // untuk 9999 (Indonesia): SUM 38 provinsi (var triwulanan tak punya baris 9999)
      const isNasional = region_code === "9999";
      const qSek = await pool.query(
        isNasional
          ? `WITH terbaru AS (
               SELECT v.sector_id, SUM(v.value) AS value
                 FROM bps_values v JOIN bps_metrics m ON m.var_id = v.var_id
                 JOIN bps_regions rg ON rg.code = v.region_code
                WHERE m.kode = $1 AND rg.level = 'prov' AND v.sector_id <> 2022
                  AND v.quarter_id IN (31,32,33,34)
                GROUP BY v.sector_id
             )
             SELECT s.code, s.label, t.value
               FROM terbaru t JOIN bps_sectors s ON s.sector_id = t.sector_id
              ORDER BY t.value DESC LIMIT 5`
          : `WITH terbaru AS (
               SELECT DISTINCT ON (v.sector_id) v.sector_id, v.value
                 FROM bps_values v JOIN bps_metrics m ON m.var_id = v.var_id
                WHERE m.kode = $1 AND v.region_code = $2 AND v.sector_id <> 2022
                  AND v.quarter_id IN (31,32,33,34)
                ORDER BY v.sector_id, v.year DESC, v.quarter_id DESC
             )
             SELECT s.code, s.label, t.value
               FROM terbaru t JOIN bps_sectors s ON s.sector_id = t.sector_id
              ORDER BY t.value DESC LIMIT 5`,
        isNasional ? [indicator] : [indicator, region_code],
      );
      const qTot = await pool.query(
        isNasional
          ? `SELECT SUM(v.value) AS value FROM bps_values v JOIN bps_metrics m ON m.var_id = v.var_id
               JOIN bps_regions rg ON rg.code = v.region_code
              WHERE m.kode = $1 AND rg.level = 'prov' AND v.sector_id = 2022
                AND v.quarter_id IN (31,32,33,34)`
          : `SELECT DISTINCT ON (v.sector_id) v.value FROM bps_values v JOIN bps_metrics m ON m.var_id = v.var_id
              WHERE m.kode = $1 AND v.region_code = $2 AND v.sector_id = 2022
                AND v.quarter_id IN (31,32,33,34)
              ORDER BY v.sector_id, v.year DESC, v.quarter_id DESC`,
        isNasional ? [indicator] : [indicator, region_code],
      );
      const total = Number(qTot.rows[0]?.value ?? 0) || qSek.rows.reduce((a, x) => a + Number(x.value), 0);
      top5Sektor = qSek.rows.map((x) => ({
        kode: String(x.code ?? ""),
        label: String(x.label ?? ""),
        nilai: angka(x.value),
        kontribusi_persen: total > 0 ? Math.round((Number(x.value) / total) * 10000) / 100 : 0,
      }));
    }

    // lengkapi dengan helper bersama agar konsisten dengan /ai-chat
    const fBersama = await buildRegionFacts(region_code, indicator, sector_id, mode);

    const fakta: Record<string, unknown> = {
      wilayah: nama,
      region_code,
      indicator,
      sector_id,
      mode,
      periode_label: fBersama.periode_label,
      indikator,
      tren,
      top5_sektor: fBersama.top5_sektor ?? top5Sektor,
      nilai_nasional: fBersama.nilai_nasional,
      rata_rata_38_provinsi: fBersama.rata_rata_38_provinsi,
      total_38_provinsi: fBersama.total_38_provinsi,
      higher_is_better: fBersama.higher_is_better,
      nilai_terbaru: fBersama.nilai_terbaru,
      peringkat_nasional: fBersama.peringkat_nasional,
    };

    const fetchedAt = new Date().toISOString();

    /* ── 2. cache 24 jam ── */
    if (!refresh) {
      const c = await pool.query(
        `SELECT ringkasan, sumber, model, generated_at, data_fetched_at
           FROM ai_region_summaries
          WHERE region_code = $1 AND indicator = $2 AND sector_id = $3 AND mode = $4
            AND generated_at > now() - interval '24 hours'
          ORDER BY generated_at DESC LIMIT 1`,
        [region_code, indicator, sector_id, mode],
      );
      if (c.rows.length) {
        return res.json({
          ringkasan: c.rows[0].ringkasan,
          sumber: c.rows[0].sumber,
          model: c.rows[0].model,
          cached: true,
          generated_at: c.rows[0].generated_at,
          data_fetched_at: c.rows[0].data_fetched_at,
          fakta,
        });
      }
    }

    /* ── 3. minta LLM (system prompt ketat) ── */
    let ringkasan = "";
    let sumber = "template";
    let model: string | null = null;
    const key = process.env.OPENROUTER_API_KEY ?? process.env.OPENAI_API_KEY ?? "";

    if (key) {
      try {
        const sys = [
          "Anda analis ekonomi daerah di Kedeputian Bidang Makro, Bappenas.",
          "Susun ringkasan briefing eksekutif berbahasa Indonesia yang ringkas dan profesional.",
          "WAJIB memakai format 3 bagian: (a) Highlight Utama (2-3 poin),",
          "(b) Arah Tren & Sektor Pendorong (1-2 kalimat, sebut Top 3 sektor dari data)," +
          " (c) Catatan & Implikasi Singkat (perbandingan dengan nasional, status angka sementara, " +
          "atau indikator yang perlu dicermati).",
          "ATURAN KERAS: HANYA gunakan angka yang ada di JSON input.",
                "WAJIB pakai field rata_rata_38_provinsi dan total_38_provinsi dari JSON untuk pertanyaan banding dengan nasional/rata-rata; JANGAN bilang datanya tidak tersedia bila field itu ada. " +
      "Perhatikan higher_is_better: untuk Gini, Kemiskinan, TPT, Inflasi, angka makin TINGGI = makin BURUK.",
          "Untuk INFLASI: angka lebih rendah dari nasional dalam rentang sehat/terkendali (sekitar 1,5%-3,5%) bersifat POSITIF/terkendali - jangan pakai nada peringatan.",
          "Jika wilayah aktif adalah INDONESIA (region_code 9999), JANGAN pernah menulis dibandingkan angka nasional atau dibandingkan rata-rata nasional - karena wilayahnya sendiri adalah nasional. Sebut angka itu sebagai nilai Indonesia.",
          "Sebut periode_label secara eksplisit bila tersedia.",
          "JANGAN mengarang atau memperkirakan angka yang tidak diberikan.",
        ].join(" ");
        const r = await fetch("https://openrouter.ai/api/v1/chat/completions", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
          body: JSON.stringify({
            model: process.env.NEWS_OPENROUTER_MODEL ?? "openai/gpt-4o-mini",
            messages: [
              { role: "system", content: sys },
              { role: "user", content: `Berikut fakta dari basis data:\n${JSON.stringify(fakta, null, 2)}` },
            ],
            temperature: 0.2,
            max_tokens: 700,
          }),
          signal: AbortSignal.timeout(25000),
        });
        if (r.ok) {
          const j = await r.json();
          const t = j?.choices?.[0]?.message?.content;
          if (t && String(t).trim().length > 40) {
            ringkasan = String(t).trim();
            sumber = "llm";
            model = j?.model ?? null;
          }
        }
      } catch {
        /* fallback di bawah */
      }
    }

    /* ── 4. fallback deterministik (bukan error) ── */
    if (!ringkasan) ringkasan = ringkasanTemplate(fakta);

    /* ── 5. simpan cache ── */
    try {
      await pool.query(
        `INSERT INTO ai_region_summaries
           (region_code, region_name, indicator, sector_id, mode, ringkasan, model, sumber, fakta, data_fetched_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
         ON CONFLICT (region_code, indicator, sector_id, mode, data_fetched_at) DO UPDATE
           SET ringkasan = EXCLUDED.ringkasan, generated_at = now()`,
        [region_code, nama, indicator, sector_id, mode, ringkasan, model, sumber, JSON.stringify(fakta), fetchedAt],
      );
    } catch {
      /* cache gagal tidak boleh menggagalkan respons */
    }

    res.json({
      ringkasan,
      sumber,
      model,
      cached: false,
      generated_at: new Date().toISOString(),
      data_fetched_at: fetchedAt,
      fakta,
    });
  } catch (e) {
    res.status(500).json({ galat: String(e) });
  }
});

/* ═══════════════════════════════════════════════════════════════════════
   BAGIAN 3 — CHAT AI PUBLIK (tanpa login) — KHUSUS DATA BPS
   Rate limit per IP + batas panjang pesan.
   ═══════════════════════════════════════════════════════════════════════ */

const _rlChat = new Map<string, number[]>();
const RL_MAKS = 15;          // maks 15 permintaan
const RL_JENDELA = 60_000;   // per 60 detik
const PESAN_MAKS = 500;      // karakter

function _izinChat(ip: string): boolean {
  const now = Date.now();
  const arr = (_rlChat.get(ip) ?? []).filter((t) => now - t < RL_JENDELA);
  if (arr.length >= RL_MAKS) { _rlChat.set(ip, arr); return false; }
  arr.push(now); _rlChat.set(ip, arr);
  if (_rlChat.size > 5000) for (const [k, v] of _rlChat) if (!v.some((t) => now - t < RL_JENDELA)) _rlChat.delete(k);
  return true;
}

ekonomiBpsRoutes.post("/ai-chat", async (req, res) => {
  try {
    const ip = String(req.ip ?? req.socket.remoteAddress ?? "?");
    if (!_izinChat(ip)) {
      return res.status(429).json({ galat: "Terlalu banyak pertanyaan. Coba lagi sebentar lagi." });
    }
    const b = (req.body ?? {}) as Record<string, unknown>;
    const pesan = String(b.message ?? "").trim();
    if (!pesan) return res.status(400).json({ galat: "Pertanyaan kosong." });
    if (pesan.length > PESAN_MAKS) {
      return res.status(400).json({ galat: `Pertanyaan maksimal ${PESAN_MAKS} karakter.` });
    }
    const regionCode = String(b.region_code ?? "9999");
    const indikator = String(b.indicator ?? "pdrb_triwulanan_adhb");
    const sectorId = Number(b.sector_id ?? 2022);
    const mode = String(b.mode ?? "triwulanan") === "tahunan" ? "tahunan" : "triwulanan";
    const history = Array.isArray(b.history) ? (b.history as { role?: string; content?: string }[]).slice(-6) : [];

    /* ── konteks nyata dari PostgreSQL (HANYA tabel BPS) ── */
    const rg = await pool.query(`SELECT code, name, level FROM bps_regions WHERE code = $1`, [regionCode]);
    const namaWil = rg.rows[0]?.name ?? regionCode;

    const fakta = await buildRegionFacts(regionCode, indikator, sectorId, mode);

    const key = process.env.OPENROUTER_API_KEY ?? process.env.OPENAI_API_KEY;
    if (!key) {
      return res.json({
        jawaban: "Layanan AI belum dikonfigurasi. Silakan hubungi pengelola dashboard.",
        sumber: "tanpa_llm", fakta,
      });
    }

    const sys =
      "Kamu asisten analisis Data Ekonomi Daerah BPS pada dashboard Portal PMP.\n" +
      "Jawab HANYA berdasarkan data BPS yang diberikan di konteks JSON.\n" +
      "Jangan pernah menyebut data perpustakaan atau mengarang angka yang tidak ada di konteks.\n" +
            "WAJIB pakai field rata_rata_38_provinsi dan total_38_provinsi dari JSON untuk pertanyaan banding dengan nasional/rata-rata; JANGAN bilang datanya tidak tersedia bila field itu ada. " +
      "Perhatikan higher_is_better: untuk Gini, Kemiskinan, TPT, Inflasi, angka makin TINGGI = makin BURUK; " +
  "Untuk INFLASI: angka lebih rendah dari nasional dalam rentang sehat/terkendali (sekitar 1,5%-3,5%) bersifat POSITIF/terkendali - jangan pakai nada peringatan (\"perlu dicermati\"). Deflasi (negatif) atau inflasi sangat tinggi barulah risiko. " +
            "Jika wilayah aktif adalah INDONESIA (region_code 9999), JANGAN pernah menulis 'dibandingkan angka nasional' atau 'dibandingkan rata-rata nasional' — karena wilayahnya sendiri adalah nasional. Sebut angka itu sebagai nilai Indonesia.\n" +
      "jangan menyebut peringkat atas indikator itu sebagai 'rendah' atau 'baik'.\n" +
      "Jika pertanyaan di luar cakupan data BPS di dashboard ini, tolak dengan sopan dan arahkan " +
      "kembali ke topik ekonomi daerah BPS.\n" +
      "Jawab ringkas (maks 5 kalimat), Bahasa Indonesia profesional.";

    const isiPesan = [
      { role: "system", content: sys },
      { role: "system", content: `KONTEKS DATA BPS:\n${JSON.stringify(fakta)}` },
      ...history
        .filter((h) => h.role === "user" || h.role === "assistant")
        .map((h) => ({ role: h.role as string, content: String(h.content ?? "").slice(0, 1000) })),
      { role: "user", content: pesan },
    ];

    const model = process.env.NEWS_OPENROUTER_MODEL ?? "openai/gpt-4o-mini";
    let jawaban = "";
    let sumber = "llm";
    try {
      const rr = await fetch("https://openrouter.ai/api/v1/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
        body: JSON.stringify({ model, messages: isiPesan, max_tokens: 400, temperature: 0.2 }),
        signal: AbortSignal.timeout(30_000),
      });
      if (!rr.ok) throw new Error(`HTTP ${rr.status}`);
      const j = (await rr.json()) as { choices?: { message?: { content?: string } }[] };
      jawaban = String(j.choices?.[0]?.message?.content ?? "").trim();
      if (!jawaban) throw new Error("kosong");
    } catch {
      sumber = "cadangan";
      const s0 = fakta.top5_sektor[0];
      jawaban =
        `Wilayah ${namaWil}: indikator ${indikator} bernilai ` +
        `${fakta.nilai_terbaru ? fakta.nilai_terbaru.nilai : "belum tersedia"}` +
        `${fakta.peringkat_nasional ? ` (peringkat ${fakta.peringkat_nasional} dari 38 provinsi)` : ""}. ` +
        (s0 ? `Sektor terbesar: ${s0.label} (${s0.kontribusi_persen}%).` : "") +
        ` Bandingkan dengan angka nasional${fakta.nilai_nasional ? ` ${fakta.nilai_nasional}` : ""}. ` +
        `Silakan tanyakan hal lain seputar data ekonomi daerah BPS.`;
    }

    res.json({ jawaban, sumber, fakta, generated_at: new Date().toISOString() });
  } catch (e) {
    res.status(500).json({ galat: (e as Error).message });
  }
});
