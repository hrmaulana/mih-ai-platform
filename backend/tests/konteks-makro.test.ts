/**
 * Tes S11 — Konteks Makro & Asumsi (Trading Economics).
 *
 * Semua pengambilan jaringan **disuntik** (`fetchImpl`) → deterministik, tanpa
 * jaringan nyata. Penyegelan evidence memakai seam `simpanRecordFn` /
 * `bacaRecordFn` pada tes parser, dan DB tes (`mih_test`) pada tes asumsi +
 * record evidence sungguhan.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import express from "express";
import request from "supertest";
import { applySchema, testDb } from "./helpers";
import {
  createAmbilMakro,
  INDIKATOR,
  KETERBATASAN_KALENDER,
  LABEL_PROYEKSI,
  SUBJECT_KIND_MAKRO,
  type HasilMakro,
} from "../src/konteks/makro/te";
import {
  bacaAsumsi,
  simpanAsumsi,
  validasiAsumsi,
  ValidasiAsumsi,
} from "../src/konteks/makro/asumsi";
import { createKonteksRoutes } from "../src/routes/konteks";

// ---------------------------------------------------------------------------
// Fixture
// ---------------------------------------------------------------------------

const SNAPSHOT = [
  {
    Country: "Indonesia",
    Category: "Inflation Rate",
    LatestValueDate: "2026-11-30T00:00:00",
    LatestValue: 3.01,
    PreviousValue: 3.23,
    Source: "Statistics Indonesia",
    SourceURL: "https://www.bps.go.id/",
    Unit: "percent",
    Frequency: "Monthly",
  },
  {
    Country: "Indonesia",
    Category: "Interest Rate",
    LatestValueDate: "2026-11-18T00:00:00",
    LatestValue: 6.0,
    PreviousValue: 5.75,
    Source: "Bank Indonesia",
    SourceURL: "https://www.bi.go.id/",
    Unit: "percent",
    Frequency: "Daily",
  },
  {
    Country: "Indonesia",
    Category: "GDP Annual Growth Rate",
    LatestValueDate: "2026-09-30T00:00:00",
    LatestValue: 5.47,
    PreviousValue: 5.29,
    Source: "Statistics Indonesia",
    SourceURL: "https://www.bps.go.id/",
    Unit: "percent",
    Frequency: "Quarterly",
  },
  {
    Country: "Indonesia",
    Category: "Unemployment Rate",
    LatestValueDate: "2026-09-30T00:00:00",
    LatestValue: 4.75,
    PreviousValue: 4.68,
    Source: "Statistics Indonesia",
    SourceURL: "https://www.bps.go.id/",
    Unit: "percent",
    Frequency: "Quarterly",
  },
  {
    Country: "Indonesia",
    Category: "Government Budget",
    LatestValueDate: "2025-12-31T00:00:00",
    LatestValue: -2.92,
    PreviousValue: -2.3,
    Source: "Ministry of Finance",
    SourceURL: "https://www.kemenkeu.go.id/",
    Unit: "percent of GDP",
    Frequency: "Yearly",
  },
  {
    Country: "Indonesia",
    Category: "Current Account to GDP",
    LatestValueDate: "2025-12-31T00:00:00",
    LatestValue: -0.1,
    PreviousValue: -0.61,
    Source: "Bank Indonesia",
    SourceURL: "https://www.bi.go.id/",
    Unit: "percent of GDP",
    Frequency: "Yearly",
  },
];

const RIWAYAT = [
  { DateTime: "2026-11-30T00:00:00", Value: 3.01 },
  { DateTime: "2021-01-31T00:00:00", Value: 1.55 },
  { DateTime: "2023-06-30T00:00:00", Value: 3.52 },
  { DateTime: "2022-09-30T00:00:00", Value: 5.95 },
  { DateTime: "2025-03-31T00:00:00", Value: 1.65 },
  { DateTime: "2024-12-31T00:00:00", Value: 1.57 },
];

const PROYEKSI = [
  {
    Country: "Indonesia",
    Category: "Inflation Rate",
    q1: 3.0,
    q2: 2.4,
    q3: 2.6,
    q4: 2.2,
    YearEnd: 3.0,
    YearEnd2: 2.0,
    YearEnd3: 2.2,
    q1_date: "2026-12-31T00:00:00",
    q2_date: "2027-03-31T00:00:00",
    q3_date: "2027-06-30T00:00:00",
    q4_date: "2027-09-30T00:00:00",
    ForecastLastUpdate: "2026-09-25T09:01:00",
    Unit: "percent",
    HistoricalDataSymbol: "IDCPIY",
  },
];

const KOMODITAS = [
  {
    Symbol: "CO1:COM",
    Name: "Brent",
    Close: 94.4774,
    YTDPercentualChange: 55.2628,
    YearlyPercentualChange: 49.3478,
    Date: "2026-12-03T05:52:27.683",
  },
  {
    Symbol: "CL1:COM",
    Name: "Crude Oil",
    Close: 86.4892,
    YTDPercentualChange: 50.6256,
    YearlyPercentualChange: 44.9459,
    Date: "2026-12-03T05:52:24.247",
  },
];

const MATA_UANG = [
  {
    Symbol: "USDIDR:CUR",
    Name: "USDIDR",
    Close: 18435.2,
    YTDPercentualChange: 10.4301,
    YearlyPercentualChange: 10.6488,
    Date: "2026-12-03T05:52:38",
  },
];

function fetchPalsu(gagal = false): typeof fetch {
  return (async (masukan: string | URL | Request) => {
    if (gagal) throw new Error("jaringan uji mati");
    const url = decodeURIComponent(String(masukan));
    let data: unknown = [];
    if (url.includes("/historical/")) data = RIWAYAT;
    else if (url.includes("/forecast/")) data = PROYEKSI;
    else if (url.includes("/markets/commodity")) data = KOMODITAS;
    else if (url.includes("/markets/currency")) data = MATA_UANG;
    else if (url.includes("/markets/index")) data = [];
    else if (url.includes("/country/indonesia")) data = SNAPSHOT;
    return { ok: true, status: 200, json: async () => data } as unknown as Response;
  }) as typeof fetch;
}

const SEGEL = {
  skema: "ar.evidence/1",
  canonical: '{"uji":true}',
  sha256: "a".repeat(64),
};

function opsiUji(gagal = false, tersimpan: unknown[] = []) {
  return {
    fetchImpl: fetchPalsu(gagal),
    jedaMs: 0,
    simpanRecordFn: (async (m: unknown) => {
      tersimpan.push(m);
      return { ...SEGEL, isi: {} };
    }) as any,
    bacaRecordFn: (async () => null) as any,
  };
}

let dirCache: string;
const kunciLama = process.env.TRADING_ECONOMICS_KEY;

beforeEach(async () => {
  dirCache = await mkdtemp(join(tmpdir(), "konteks-makro-"));
  process.env.KONTEKS_CACHE_DIR = dirCache;
  process.env.TRADING_ECONOMICS_KEY = "uji:uji";
});

afterEach(async () => {
  await rm(dirCache, { recursive: true, force: true });
  if (kunciLama === undefined) delete process.env.TRADING_ECONOMICS_KEY;
  else process.env.TRADING_ECONOMICS_KEY = kunciLama;
});

// ---------------------------------------------------------------------------
// 1–5: parser & perilaku sumber (tanpa DB)
// ---------------------------------------------------------------------------

describe("S11 makro — parser TE", () => {
  test("1. parse snapshot: nilai terkini, tanggal rilis, satuan, sumber", async () => {
    const hasil = await createAmbilMakro(opsiUji())({ paksaSegar: true });
    const inflasi = hasil.indikator.find((i) => i.kode === "inflasi")!;
    expect(hasil.indikator).toHaveLength(INDIKATOR.length);
    expect(inflasi.nilai_terkini).toBe(3.01);
    expect(inflasi.tanggal_rilis).toBe("2026-11-30T00:00:00");
    expect(inflasi.satuan).toBe("%");
    expect(inflasi.sumber).toBe("Statistics Indonesia");
    expect(inflasi.nilai_sebelumnya).toBe(3.23);
  });

  test("2. parse riwayat: urut naik, duplikat tanggal dibuang, jendela 5 tahun", async () => {
    const hasil = await createAmbilMakro(opsiUji())({ paksaSegar: true });
    const inflasi = hasil.indikator.find((i) => i.kode === "inflasi")!;
    expect(inflasi.riwayat.length).toBe(RIWAYAT.length);
    const tanggal = inflasi.riwayat.map((r) => r.tanggal);
    expect(tanggal).toEqual([...tanggal].sort((a, b) => Date.parse(a) - Date.parse(b)));
    expect(inflasi.riwayat[0]!.tanggal).toBe("2021-01-31T00:00:00");
    expect(inflasi.riwayat.at(-1)!.nilai).toBe(3.01);
  });

  test("3. parse proyeksi: q1..q4 + YearEnd, label wajib, diperbarui_pada", async () => {
    const hasil = await createAmbilMakro(opsiUji())({ paksaSegar: true });
    const p = hasil.indikator.find((i) => i.kode === "inflasi")!.proyeksi;
    expect(p.tersedia).toBe(true);
    expect(p.label).toBe(LABEL_PROYEKSI);
    // 4 kuartal + YearEnd (2027-12-31) = 5 titik.
    expect(p.titik).toHaveLength(5);
    expect(p.titik.slice(0, 4).map((t) => t.nilai)).toEqual([3.0, 2.4, 2.6, 2.2]);
    expect(p.titik.map((t) => t.jenis)).toContain("tahun_akhir");
    expect(p.titik.at(-1)).toMatchObject({ nilai: 3.0, jenis: "tahun_akhir" });
    expect(p.diperbarui_pada).toBe("2026-09-25T09:01:00");
    expect(p.tahun_akhir).toBe(2027);
  });

  test("4. parse pasar: USD/IDR, Brent, WTI + %YTD", async () => {
    const hasil = await createAmbilMakro(opsiUji())({ paksaSegar: true });
    const usd = hasil.pasar.find((p) => p.kode === "usd_idr")!;
    const brent = hasil.pasar.find((p) => p.kode === "brent")!;
    const wti = hasil.pasar.find((p) => p.kode === "wti")!;
    expect(usd.nilai).toBe(18435.2);
    expect(usd.perubahan_ytd_persen).toBe(10.4301);
    expect(brent.nilai).toBe(94.4774);
    expect(brent.perubahan_ytd_persen).toBe(55.2628);
    expect(wti.nilai).toBe(86.4892);
    expect(wti.perubahan_ytd_persen).toBe(50.6256);
  });

  test("5. TE gagal → graceful: tidak melempar, 200 + keterbatasan wajib", async () => {
    const hasil: HasilMakro = await createAmbilMakro(opsiUji(true))({ paksaSegar: true });
    expect(hasil.indikator).toHaveLength(INDIKATOR.length);
    expect(hasil.indikator.every((i) => i.nilai_terkini === null)).toBe(true);
    expect(hasil.pasar.every((p) => p.nilai === null)).toBe(true);
    expect(hasil.keterbatasan).toContain(KETERBATASAN_KALENDER);
    expect(hasil.keterbatasan).toContain(LABEL_PROYEKSI);
    expect(hasil.keterbatasan.some((k) => k.includes("tidak dapat diambil"))).toBe(true);
  });

  test("5b. tanpa kunci API → graceful, bukan 500", async () => {
    delete process.env.TRADING_ECONOMICS_KEY;
    const hasil = await createAmbilMakro(opsiUji())({ paksaSegar: true });
    expect(hasil.indikator).toHaveLength(0);
    expect(hasil.keterbatasan.some((k) => k.includes("TRADING_ECONOMICS_KEY"))).toBe(true);
    expect(hasil.keterbatasan).toContain(LABEL_PROYEKSI);
  });
});

// ---------------------------------------------------------------------------
// 6: asumsi CRUD + endpoint (DB tes)
// ---------------------------------------------------------------------------

describe("S11 makro — asumsi & endpoint", () => {
  beforeEach(async () => {
    await applySchema();
    await testDb.query("TRUNCATE konteks_asumsi");
  });

  test("6. asumsi CRUD: simpan, baca, upsert, validasi angka", async () => {
    const awal = await simpanAsumsi(
      [
        { indikator_kode: "inflasi", tahun: 2027, nilai: 2.5 },
        { indikator_kode: "pertumbuhan_pdb", tahun: 2027, nilai: 5.2 },
      ],
      7,
    );
    expect(awal).toHaveLength(2);
    expect(awal[0]).toMatchObject({ indikator_kode: "inflasi", tahun: 2027, nilai: 2.5 });

    // Upsert baris yang sama → nilai berubah, bukan duplikat.
    await simpanAsumsi({ indikator_kode: "inflasi", tahun: 2027, nilai: 2.9 }, 9);
    const semua = await bacaAsumsi();
    expect(semua).toHaveLength(2);
    expect(semua.find((a) => a.indikator_kode === "inflasi")!.nilai).toBe(2.9);
    expect(semua.find((a) => a.indikator_kode === "inflasi")!.diperbarui_oleh).toBe(9);

    // Validasi: angka bukan bilangan, tahun ngawur, kode tak dikenal.
    expect(() => validasiAsumsi({ indikator_kode: "inflasi", tahun: 2027, nilai: "abc" })).toThrow(
      ValidasiAsumsi,
    );
    expect(() => validasiAsumsi({ indikator_kode: "inflasi", tahun: 1990, nilai: 2 })).toThrow(
      ValidasiAsumsi,
    );
    expect(() => validasiAsumsi({ indikator_kode: "ngawur", tahun: 2027, nilai: 2 })).toThrow(
      ValidasiAsumsi,
    );
  });

  test("6b. endpoint GET /konteks/makro (login, no-store) & PUT asumsi (admin)", async () => {
    const hasilMakro: HasilMakro = {
      sumber: "Trading Economics — indikator makro & pasar",
      diambil_pada: "2026-12-03T00:00:00.000Z",
      indikator: [],
      pasar: [],
      asumsi: [],
      keterbatasan: [KETERBATASAN_KALENDER, LABEL_PROYEKSI],
      bukti: { skema: "ar.evidence/1", sha256: "b".repeat(64) },
    };

    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.session = { userId: 1, isAdmin: (req.headers["x-uji-admin"] as string) === "1" };
      next();
    });
    app.use(
      "/api",
      createKonteksRoutes(
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        (async () => hasilMakro) as any,
      ),
    );

    const get = await request(app).get("/api/konteks/makro");
    expect(get.status).toBe(200);
    expect(get.headers["cache-control"]).toBe("no-store");
    expect(get.body.keterbatasan).toContain(KETERBATASAN_KALENDER);
    expect(Array.isArray(get.body.asumsi)).toBe(true);

    const ditolak = await request(app)
      .put("/api/konteks/makro/asumsi")
      .send({ indikator_kode: "inflasi", tahun: 2027, nilai: 2.5 });
    expect(ditolak.status).toBe(403);

    const invalid = await request(app)
      .put("/api/konteks/makro/asumsi")
      .set("x-uji-admin", "1")
      .send({ indikator_kode: "inflasi", tahun: 2027, nilai: "bukan-angka" });
    expect(invalid.status).toBe(400);

    const ok = await request(app)
      .put("/api/konteks/makro/asumsi")
      .set("x-uji-admin", "1")
      .send({ asumsi: [{ indikator_kode: "inflasi", tahun: 2027, nilai: 2.5 }] });
    expect(ok.status).toBe(200);
    expect(ok.body.asumsi[0]).toMatchObject({ indikator_kode: "inflasi", nilai: 2.5 });
  });

  test("6c. evidence disegel sekali per penyegaran cache (subject_kind konteks.makro)", async () => {
    await testDb.query("DELETE FROM evidence_records WHERE subject_kind = $1", [
      SUBJECT_KIND_MAKRO,
    ]);
    // Pakai penyegelan DB sungguhan (tanpa seam).
    const ambil = createAmbilMakro({ fetchImpl: fetchPalsu(), jedaMs: 0 });
    const pertama = await ambil({ paksaSegar: true });
    const kedua = await ambil({ paksaSegar: false }); // cache → tidak menulis record baru

    const r = await testDb.query<{ n: number }>(
      `SELECT count(*)::int AS n
         FROM evidence_records WHERE subject_kind = $1`,
      [SUBJECT_KIND_MAKRO],
    );
    expect(r.rows[0]!.n).toBe(1);
    expect(pertama.bukti.skema).toBe("ar.evidence/1");
    expect(pertama.bukti.sha256).toHaveLength(64);
    expect(kedua.bukti.sha256).toBe(pertama.bukti.sha256);
    expect(kedua.bukti.sha256).not.toBe("");

    const rec = await testDb.query<{ authority: string; limitations: string[] }>(
      `SELECT authority, limitations FROM evidence_records WHERE subject_kind = $1`,
      [SUBJECT_KIND_MAKRO],
    );
    expect(rec.rows[0]!.authority).toBe("derived");
    expect(rec.rows[0]!.limitations).toContain(KETERBATASAN_KALENDER);
  });
});
