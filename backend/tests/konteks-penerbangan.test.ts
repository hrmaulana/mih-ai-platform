/**
 * Tes S5 — lapisan penerbangan sipil (ADS-B) Konteks Situasi.
 *
 * Semua pengambilan jaringan **disuntik** (`fetchImpl`) → deterministik, tanpa
 * jaringan nyata. Setiap tes memakai folder cache sementara sendiri.
 *
 * Enam tes (sesuai dokumen slice):
 *  1. saring militer; 2. sipil lolos utuh; 3. `disaring` sesuai;
 *  4. sumber gagal → 200; 5. TTL 60 dtk (cache hit); 6. keterbatasan wajib.
 */
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import express from "express";
import request from "supertest";
import {
  createAmbilPenerbangan,
  type HasilPenerbangan,
} from "../src/konteks/penerbangan/adsb";
import { createKonteksRoutes } from "../src/routes/konteks";

// ---------------------------------------------------------------------------
// Fixture berbentuk respons mentah sumber komunitas (bukan jaringan nyata)
// ---------------------------------------------------------------------------

const TITIK = [{ lat: -6.2, lon: 106.8, radius: 250 }];

interface Ac {
  hex: string;
  flight?: string;
  lat: number;
  lon: number;
  alt_baro?: number | string;
  gs?: number;
}

/** 2 sipil (satu di darat) + 2 militer/state (RCH & SAM). */
const AC_BAWAAN: Ac[] = [
  { hex: "8A0001", flight: "GIA123 ", lat: -6.1, lon: 106.9, alt_baro: 35000, gs: 450.5 },
  { hex: "8A0002", flight: "LNI456", lat: -7.2, lon: 112.7, alt_baro: "ground", gs: 12 },
  { hex: "AE0101", flight: "RCH123", lat: -6.3, lon: 106.7, alt_baro: 28000, gs: 410 },
  { hex: "AE0102", flight: "SAM28000", lat: -6.4, lon: 106.6, alt_baro: 14000, gs: 320 },
];

interface Balasan {
  ok?: boolean;
  status?: number;
  json?: unknown;
  galat?: string;
}

function fetchPalsu(peta: (url: string) => Balasan) {
  const dipanggil: string[] = [];
  const fn = (async (url: unknown) => {
    const u = String(url);
    dipanggil.push(u);
    const b = peta(u);
    if (b.galat) throw new Error(b.galat);
    return {
      ok: b.ok ?? true,
      status: b.status ?? 200,
      json: async () => b.json ?? {},
    } as unknown as Response;
  }) as unknown as typeof fetch;
  return { fn, dipanggil };
}

/** Peta bawaan: satu titik cakupan → daftar ac uji. */
const petaSehat = (ac: Ac[] = AC_BAWAAN): ((url: string) => Balasan) => {
  return (url: string) => {
    if (/api\.adsb\.lol\/v2\/point\//.test(url)) return { json: { ac, total: ac.length } };
    return { ok: false, status: 404 };
  };
};

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "penerbangan-"));
  process.env.KONTEKS_CACHE_DIR = dir;
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
  delete process.env.KONTEKS_CACHE_DIR;
});

// --- 1 ---------------------------------------------------------------------
test("1. saring militer: callsign militer/state (RCH123, SAM28000) dibuang", async () => {
  const { fn } = fetchPalsu(petaSehat());
  const { ambilPenerbangan } = createAmbilPenerbangan({ fetchImpl: fn, titikCakupan: TITIK });

  const hasil = await ambilPenerbangan({ paksaSegar: true });

  // Pesawat militer TIDAK boleh lolos ke daftar sipil.
  const hexSipil = hasil.pesawat.map((p) => p.hex);
  expect(hexSipil).not.toContain("ae0101"); // RCH123
  expect(hexSipil).not.toContain("ae0102"); // SAM28000
  expect(hasil.pesawat.some((p) => p.callsign === "RCH123")).toBe(false);
  expect(hasil.pesawat.some((p) => p.callsign === "SAM28000")).toBe(false);
});

// --- 2 ---------------------------------------------------------------------
test("2. sipil lolos utuh: field pesawat sipil diteruskan apa adanya", async () => {
  const { fn } = fetchPalsu(petaSehat());
  const { ambilPenerbangan } = createAmbilPenerbangan({ fetchImpl: fn, titikCakupan: TITIK });

  const hasil = await ambilPenerbangan({ paksaSegar: true });

  const garuda = hasil.pesawat.find((p) => p.hex === "8a0001");
  expect(garuda).toBeDefined();
  expect(garuda!.callsign).toBe("GIA123"); // spasi dipangkas, huruf besar
  expect(garuda!.lat).toBe(-6.1);
  expect(garuda!.lon).toBe(106.9);
  expect(garuda!.alt_ft).toBe(35000);
  expect(garuda!.kecepatan_kt).toBe(450.5);

  // alt_baro "ground" → alt_ft null (bukan angka palsu).
  const darat = hasil.pesawat.find((p) => p.hex === "8a0002");
  expect(darat).toBeDefined();
  expect(darat!.alt_ft).toBeNull();
  expect(darat!.kecepatan_kt).toBe(12);
});

// --- 3 ---------------------------------------------------------------------
test("3. disaring sesuai: jumlah dibuang = jumlah entri militer pada fixture", async () => {
  const { fn } = fetchPalsu(petaSehat());
  const { ambilPenerbangan } = createAmbilPenerbangan({ fetchImpl: fn, titikCakupan: TITIK });

  const hasil = await ambilPenerbangan({ paksaSegar: true });

  // Fixture: 2 militer dibuang, 2 sipil lolos.
  expect(hasil.disaring).toBe(2);
  expect(hasil.jumlah).toBe(2);
  expect(hasil.jumlah).toBe(hasil.pesawat.length);
  expect(hasil.keterbatasan.join(" ")).toContain("2 pesawat militer/state dibuang");
});

// --- 4 ---------------------------------------------------------------------
test("4. sumber gagal: modul & endpoint → 200 + keterbatasan (bukan 500)", async () => {
  // (a) Modul: seluruh titik cakupan gagal → tidak melempar.
  const { fn } = fetchPalsu(() => ({ galat: "jaringan mati" }));
  const { ambilPenerbangan } = createAmbilPenerbangan({ fetchImpl: fn, titikCakupan: TITIK });

  const hasil = await ambilPenerbangan({ paksaSegar: true });
  expect(hasil.pesawat).toEqual([]);
  expect(hasil.jumlah).toBe(0);
  expect(hasil.keterbatasan.join(" ")).toContain("sumber penerbangan tidak dapat diambil");

  // (b) Endpoint: sumber gagal → HTTP 200 + keterbatasan, bukan 500.
  const app = express();
  app.use(express.json());
  app.use((req: any, _res: any, next: any) => {
    req.session = { userId: "uji" };
    next();
  });
  app.use("/api", createKonteksRoutes(undefined, undefined, undefined, ambilPenerbangan));

  const res = await request(app).get("/api/konteks/penerbangan?paksaSegar=true");

  expect(res.status).toBe(200); // bukan 500
  expect(res.headers["cache-control"]).toBe("no-store");
  const body = res.body as HasilPenerbangan;
  expect(body.pesawat).toEqual([]);
  expect(body.keterbatasan.join(" ")).toContain("sumber penerbangan tidak dapat diambil");
});

// --- 5 ---------------------------------------------------------------------
test("5. TTL 60 detik: panggilan kedua (tanpa paksaSegar) memakai cache — fetch hanya sekali", async () => {
  const { fn, dipanggil } = fetchPalsu(petaSehat());
  const { ambilPenerbangan } = createAmbilPenerbangan({ fetchImpl: fn, titikCakupan: TITIK });

  const pertama = await ambilPenerbangan({ paksaSegar: true });
  const setelahAmbil = dipanggil.length;
  expect(setelahAmbil).toBeGreaterThan(0);

  const kedua = await ambilPenerbangan(); // tanpa paksaSegar → cache 60 dtk
  expect(dipanggil.length).toBe(setelahAmbil); // tidak ada fetch baru
  expect(kedua.diambil_pada).toBe(pertama.diambil_pada); // isi cache, bukan ambil baru
  expect(kedua.pesawat.length).toBe(pertama.pesawat.length);

  // paksaSegar=true menembus cache → fetch lagi.
  await ambilPenerbangan({ paksaSegar: true });
  expect(dipanggil.length).toBeGreaterThan(setelahAmbil);
});

// --- 6 ---------------------------------------------------------------------
test("6. keterbatasan wajib: 'cakupan penerima sukarela, bukan sensor resmi' + 'penyaringan tidak sempurna'", async () => {
  const { fn } = fetchPalsu(petaSehat());
  const { ambilPenerbangan } = createAmbilPenerbangan({ fetchImpl: fn, titikCakupan: TITIK });

  const hasil = await ambilPenerbangan({ paksaSegar: true });
  const ket = hasil.keterbatasan.join(" ");
  expect(ket).toContain("cakupan penerima sukarela, bukan sensor resmi");
  expect(ket).toContain("penyaringan tidak sempurna");

  // Wajib tetap ada walaupun sumber gagal total.
  const { fn: fnGagal } = fetchPalsu(() => ({ galat: "mati" }));
  const { ambilPenerbangan: ambilGagal } = createAmbilPenerbangan({
    fetchImpl: fnGagal,
    titikCakupan: TITIK,
  });
  const gagal = await ambilGagal({ paksaSegar: true });
  const ketGagal = gagal.keterbatasan.join(" ");
  expect(ketGagal).toContain("cakupan penerima sukarela, bukan sensor resmi");
  expect(ketGagal).toContain("penyaringan tidak sempurna");
});
