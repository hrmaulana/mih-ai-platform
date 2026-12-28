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
};

async function periodeTerbaru(kode: string, sektorDiminta: number | null = null) {
  const sektor = sektorDiminta ?? SEKTOR_DEFAULT[kode] ?? (kode.startsWith("pdrb") ? 2022 : null);
  const r = await pool.query<{ year: number; quarter_id: number; sector_id: number }>(
    `SELECT v.year, v.quarter_id, v.sector_id
       FROM bps_values v JOIN bps_metrics m ON m.var_id = v.var_id
      WHERE m.kode = $1
        AND ($2::int IS NULL OR v.sector_id = $2)
        AND v.sector_id = COALESCE($2::int, (
              SELECT v2.sector_id FROM bps_values v2
                JOIN bps_metrics m2 ON m2.var_id = v2.var_id
               WHERE m2.kode = $1 ORDER BY v2.sector_id LIMIT 1))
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
      WHERE m.kode = $1 AND v.sector_id = $2
        AND v.year = $3
        AND (CASE WHEN $6::boolean THEN v.quarter_id = 0 ELSE v.quarter_id = $4 END)
        AND length(r.code) = 4 AND r.code NOT LIKE '%00'
        AND r.province_code = $5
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
      ORDER BY v.year DESC, v.quarter_id DESC
      LIMIT 1`,
    [kode, sektor],
  );
  const satuanAwal = (r.rows[0]?.satuan as string) ?? "";

  // PDRB triwulanan: BPS TIDAK menyediakan baris nasional (9999).
  // → pakai TOTAL agregat 38 provinsi, diberi label "Total 38 Provinsi".
  let labelNasional = "Nasional";
  let baris = r.rows[0];

  if (!baris && kode.startsWith("pdrb")) {
    const agg = await pool.query(
      `SELECT sum(v.value) AS nilai, max(v.year) AS tahun_data,
              max(v.quarter_id) AS triwulan, max(m.satuan) AS satuan,
              max(m.kategori) AS kategori, count(DISTINCT v.region_code) AS wilayah
         FROM bps_values v JOIN bps_metrics m ON m.var_id = v.var_id
        WHERE m.kode = $1 AND v.sector_id = $2
          AND v.year = (SELECT max(v2.year) FROM bps_values v2
                          JOIN bps_metrics m2 ON m2.var_id = v2.var_id
                         WHERE m2.kode = $1 AND v2.sector_id = $2)
          AND (length(v.region_code) = 2 OR v.region_code LIKE '%00')
          AND v.region_code <> '9999'`,
      [kode, sektor],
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
  const filterQ = mode === "tahunan" || INDIKATOR_TAHUNAN.has(ind2)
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
      : [x.year, labelPeriode(x.quarter_id as number)].filter(Boolean).join(" "),
    nilai: angka(x.value),
  }));

  res.json({ kode, indikator: ind2, mode, satuan: "Miliar Rupiah", titik });
});
