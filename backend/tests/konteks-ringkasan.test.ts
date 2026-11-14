/**
 * Tes S2 — angka ringkasan konteks + penyegelan evidence per penyegaran cache.
 *
 * Sumber bahaya **disuntik** (`createHitungRingkasan({ ambilBahaya })`) →
 * deterministik, tanpa jaringan nyata. Penyegelan memakai DB tes (`mih_test`)
 * dengan tabel `evidence_records` dari migrasi tambah-saja 015.
 */
import { beforeAll, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import express from "express";
import request from "supertest";
import { applySchema, testDb } from "./helpers";
import { segelRecord } from "../src/evidence/records";
import {
  createHitungRingkasan,
  SUBJECT_KIND_RINGKASAN,
  type RingkasanKonteks,
} from "../src/konteks/ringkasan";
import { createKonteksRoutes } from "../src/routes/konteks";
import type { ButirBahaya, HasilBahaya } from "../src/konteks/sumber/bmkg";

// ---------------------------------------------------------------------------
// Fixture (waktu relatif ke "sekarang" agar jendela 24 jam stabil)
// ---------------------------------------------------------------------------
const jamLalu = (n: number) => new Date(Date.now() - n * 60 * 60 * 1000).toISOString();

const gempa = (id: string, magnitudo: number, jam: number): ButirBahaya => ({
  id,
  jenis: "gempa",
  waktu: jamLalu(jam),
  wilayah: `Wilayah ${id}`,
  keterangan: `Magnitudo ${magnitudo}`,
  magnitudo,
  koordinat: { lat: -6.2, lon: 106.8 },
});

const cuaca = (id: string, jam: number, wilayah: string, keterangan: string): ButirBahaya => ({
  id,
  jenis: "peringatan_cuaca",
  waktu: jamLalu(jam),
  wilayah,
  keterangan,
});

// g52 & g60 masuk hitungan; g43 di bawah ambang; g55lama lebih tua dari 24 jam.
const FIXTURE: ButirBahaya[] = [
  gempa("g52", 5.2, 1),
  gempa("g60", 6.0, 5),
  gempa("g43", 4.3, 2),
  gempa("g55lama", 5.5, 30),
  cuaca("c1", 0.5, "Kota Adm. Jakarta Pusat", "Hujan lebat disertai kilat/petir"),
  cuaca("c2", 3, "Kab. Bogor", "Angin kencang"),
];

function bahaya(
  butir: ButirBahaya[],
  opsi: { diambil_pada: string; keterbatasan?: string[] },
): HasilBahaya {
  return {
    sumber: "BMKG — gempa terkini & peringatan cuaca",
    diambil_pada: opsi.diambil_pada,
    butir,
    keterbatasan: opsi.keterbatasan ?? [],
  };
}

const jumlahRecord = async (subjectKey: string): Promise<number> => {
  const r = await testDb.query<{ n: number }>(
    "SELECT count(*)::int AS n FROM evidence_records WHERE subject_kind = $1 AND subject_key = $2",
    [SUBJECT_KIND_RINGKASAN, subjectKey],
  );
  return r.rows[0]!.n;
};

const jumlahKonteks = async (): Promise<number> => {
  const r = await testDb.query<{ n: number }>(
    "SELECT count(*)::int AS n FROM evidence_records WHERE subject_kind = $1",
    [SUBJECT_KIND_RINGKASAN],
  );
  return r.rows[0]!.n;
};

let urut = 0;
const kunciUnik = (label: string) => `${label}-${Date.now()}-${urut++}`;

beforeAll(async () => {
  await applySchema();
  // Migrasi tambah-saja 015 (tabel evidence_records) tidak ada di init.sql.
  await testDb.query(readFileSync(new URL("../../db/migrations/015_konteks_evidence.sql", import.meta.url), "utf8"));
});

// --- 1 ---------------------------------------------------------------------
test("1. hitung dari fixture cache: gempa M>=5 & peringatan aktif sesuai data uji", async () => {
  const kunci = kunciUnik("uji-t1");
  const hitung = createHitungRingkasan({
    ambilBahaya: async () =>
      bahaya(FIXTURE, { diambil_pada: kunci, keterbatasan: ["peringatan cuaca BMKG: tidak ada peringatan aktif yang terdeteksi"] }),
  });

  const r = await hitung();

  expect(r.gempa_m5_24jam).toBe(2); // g52 + g60
  expect(r.peringatan_aktif).toBe(2); // c1 + c2
  expect(r.terbaru).toEqual({
    wilayah: "Kota Adm. Jakarta Pusat",
    keterangan: "Hujan lebat disertai kilat/petir",
    waktu: FIXTURE.find((b) => b.id === "c1")!.waktu,
  });
  expect(typeof r.dihitung_pada).toBe("string");
  // keterbatasan sumber diteruskan apa adanya (tidak dihapus) + batas hitungan.
  expect(r.keterbatasan).toContain(
    "peringatan cuaca BMKG: tidak ada peringatan aktif yang terdeteksi",
  );
  expect(r.keterbatasan.length).toBeGreaterThan(1);
  expect(r.bukti.skema).toBe("ar.evidence/1");
  expect(r.bukti.sha256).toHaveLength(64);
});

// --- 2 ---------------------------------------------------------------------
test("2. ambang M>=5: M4.3 tidak dihitung, M5.2 dihitung", async () => {
  const kunci = kunciUnik("uji-t2");
  const hitung = createHitungRingkasan({
    ambilBahaya: async () => bahaya([gempa("a", 4.3, 1), gempa("b", 5.2, 1)], { diambil_pada: kunci }),
  });

  const r = await hitung();
  expect(r.gempa_m5_24jam).toBe(1);
});

// --- 3 ---------------------------------------------------------------------
test("3. jendela 24 jam: gempa lebih tua dari 24 jam tidak dihitung", async () => {
  const kunci = kunciUnik("uji-t3");
  const hitung = createHitungRingkasan({
    ambilBahaya: async () => bahaya([gempa("lama", 6.1, 30), gempa("baru", 5.4, 2)], { diambil_pada: kunci }),
  });

  const r = await hitung();
  expect(r.gempa_m5_24jam).toBe(1);
});

// --- 4 ---------------------------------------------------------------------
test("4. 3× panggilan dalam satu siklus cache → jumlah baris evidence_records naik tepat 1", async () => {
  const kunci = kunciUnik("uji-t4");
  const subjectKey = `bmkg-bahaya@${kunci}`;
  const hitung = createHitungRingkasan({
    ambilBahaya: async () => bahaya(FIXTURE, { diambil_pada: kunci }),
  });

  expect(await jumlahRecord(subjectKey)).toBe(0);
  const sebelum = await jumlahKonteks();

  const a = await hitung();
  const b = await hitung();
  const c = await hitung();

  expect(await jumlahRecord(subjectKey)).toBe(1); // tepat 1 record untuk 3 panggilan
  expect(await jumlahKonteks()).toBe(sebelum + 1);
  expect(b.bukti.sha256).toBe(a.bukti.sha256);
  expect(c.bukti.sha256).toBe(a.bukti.sha256);
});

// --- 5 ---------------------------------------------------------------------
test("5. penyegaran dipaksa → jumlah baris naik tepat 1 lagi", async () => {
  const kunci1 = kunciUnik("uji-t5a");
  const kunci2 = kunciUnik("uji-t5b");
  const hitung = createHitungRingkasan({
    ambilBahaya: async (o) => bahaya(FIXTURE, { diambil_pada: o?.paksaSegar ? kunci2 : kunci1 }),
  });

  await hitung(); // siklus 1 → +1
  await hitung(); // masih siklus 1 → +0
  expect(await jumlahRecord(`bmkg-bahaya@${kunci1}`)).toBe(1);

  const sebelum = await jumlahKonteks();
  await hitung({ paksa: true }); // paksa segar → siklus baru

  expect(await jumlahRecord(`bmkg-bahaya@${kunci2}`)).toBe(1);
  expect(await jumlahKonteks()).toBe(sebelum + 1);
});

// --- 6 ---------------------------------------------------------------------
test("6. bukti konsisten: sha256 sama bila isi sama, berubah bila angka berubah", async () => {
  const kunci = kunciUnik("uji-t6");
  const hitung = createHitungRingkasan({
    ambilBahaya: async () => bahaya(FIXTURE, { diambil_pada: kunci }),
  });

  // Isi sama (satu siklus) → sha256 sama.
  const a = await hitung();
  const b = await hitung();
  expect(a.bukti.sha256).toBe(b.bukti.sha256);

  // Angka berubah → sha256 berubah (segel sensitif terhadap angka).
  const dasar = {
    subjectKind: SUBJECT_KIND_RINGKASAN,
    subjectKey: kunci,
    authority: "derived" as const,
    coverage: "complete" as const,
    provenance: [],
  };
  const s1 = segelRecord({
    ...dasar,
    subjectValue: { gempa_m5_24jam: 1, peringatan_aktif: 0, terbaru: null, keterbatasan: [] },
  });
  const s2 = segelRecord({
    ...dasar,
    subjectValue: { gempa_m5_24jam: 2, peringatan_aktif: 0, terbaru: null, keterbatasan: [] },
  });
  expect(s2.tersegel.sha256).not.toBe(s1.tersegel.sha256);

  // Siklus lain dengan angka berbeda → sha256 berbeda.
  const hitungLain = createHitungRingkasan({
    ambilBahaya: async () =>
      bahaya([...FIXTURE, gempa("g70", 7.0, 1)], { diambil_pada: kunciUnik("uji-t6b") }),
  });
  const c = await hitungLain();
  expect(c.bukti.sha256).not.toBe(a.bukti.sha256);
});

// --- 7 (endpoint / kriteria penerimaan) -------------------------------------
test("7. GET /api/konteks/ringkasan mengembalikan angka, keterbatasan, dan bukti.sha256", async () => {
  const hitung = createHitungRingkasan({
    ambilBahaya: async () => bahaya(FIXTURE, { diambil_pada: kunciUnik("uji-t7") }),
  });

  const app = express();
  app.use(express.json());
  app.use((req: any, _res: any, next: any) => {
    req.session = { userId: "uji" };
    next();
  });
  app.use("/api", createKonteksRoutes(undefined, hitung as any));

  const res = await request(app).get("/api/konteks/ringkasan");

  expect(res.status).toBe(200);
  expect(res.headers["cache-control"]).toBe("no-store");
  const body = res.body as RingkasanKonteks;
  expect(body.gempa_m5_24jam).toBe(2);
  expect(body.peringatan_aktif).toBe(2);
  expect(Array.isArray(body.keterbatasan)).toBe(true);
  expect(body.bukti.sha256).toHaveLength(64);

  // Tanpa sesi → 401.
  const appTanpaSesi = express();
  appTanpaSesi.use(express.json());
  appTanpaSesi.use("/api", createKonteksRoutes(undefined, hitung as any));
  const res401 = await request(appTanpaSesi).get("/api/konteks/ringkasan");
  expect(res401.status).toBe(401);
});
