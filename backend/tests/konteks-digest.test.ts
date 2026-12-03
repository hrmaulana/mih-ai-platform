/**
 * Tes S6 — digest berambang Konteks Situasi.
 *
 * Semua sumber jaringan & **LLM disuntik** (tanpa jaringan nyata, tanpa panggilan
 * LLM nyata). Penyegelan memakai DB tes (`mih_test`) dengan tabel
 * `evidence_records` dari migrasi tambah-saja 015.
 *
 * Enam tes (sesuai dokumen slice):
 *  1. di bawah ambang → tidak dikirim (bukti tes; termasuk lewat jalur cron);
 *  2. gempa M>=5 memicu;
 *  3. titik panas baru memicu;
 *  4. LLM dipanggil maks 5x;
 *  5. LLM gagal → ringkasan null + keterbatasan (digest tetap tersusun);
 *  6. bukti sha256 tersegel.
 *
 * S9 (arah ringkasan ke OpenRouter ber-akuntansi biaya `lib/news-llm`):
 *  7. ringkasan terisi lewat OpenRouter (stub `createNewsLLM`) — 1 panggilan/
 *     butir, batas token keluaran dari news-llm, prompt memuat judul+keterangan;
 *  8. konfigurasi biaya OpenRouter belum lengkap → ringkasan null + keterbatasan;
 *  9. anggaran berita habis (stub) → ringkasan null + keterbatasan.
 *
 * Saklar `KONTEKS_RINGKASAN_LLM` (bawaan `'0'`):
 * 10. bawaan mati → stub LLM TIDAK dipanggil sama sekali, semua `ringkasan: null`,
 *     `keterbatasan` memuat kalimat eksplisit {@link KETERBATASAN_LLM_MATI}.
 */
import { beforeAll, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { applySchema, testDb } from "./helpers";
import {
  createSusunDigest,
  KETERBATASAN_LLM_MATI,
  SUBJECT_KIND_DIGEST,
  type ButirDigest,
  type HasilDigest,
} from "../src/konteks/digest";
import { createNewsLLM } from "../src/lib/news-llm";
import { createKirimDigest } from "../src/konteks/kirim";
import { mulaiCronDigest } from "../src/konteks/cron";
import { createAmbilTitikPanas } from "../src/konteks/sumber/titikPanas";
import type { ButirBahaya, HasilBahaya } from "../src/konteks/sumber/bmkg";
import type { ArtikelBerita, HasilBerita } from "../src/konteks/berita/feed";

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

const berita = (id: string, jam: number, topik: ArtikelBerita["topik"], judul = `Berita ${id}`): ArtikelBerita => ({
  id,
  judul,
  tautan: `https://media-uji.example/berita/${id}`,
  sumber: "Media Uji",
  kategori: "media",
  topik,
  terbit_pada: jamLalu(jam),
  ringkasan: null,
});

const bahaya = (butir: ButirBahaya[], diambil_pada: string): HasilBahaya => ({
  sumber: "BMKG — gempa terkini & peringatan cuaca",
  diambil_pada,
  butir,
  keterbatasan: [],
});

const beritaHasil = (butir: ArtikelBerita[], diambil_pada: string): HasilBerita => ({
  diambil_pada,
  butir,
  keterbatasan: [],
});

/** Tanpa feed → tidak ada lonjakan berita. */
const beritaKosong = (diambil_pada: string) => beritaHasil([], diambil_pada);

/** Sumber titik panas bawaan = kosong + keterbatasan; seam titik panas uji disuntik. */
const titikHasil = (
  butir: { id: string; waktu: string; wilayah: string }[],
  diambil_pada: string,
) => ({
  sumber: "Titik panas (uji)",
  diambil_pada,
  butir,
  keterbatasan: [],
});

let urut = 0;
const kunciUnik = (label: string) => `${label}-${Date.now()}-${urut++}`;

/** fetch palsu: mencatat panggilan, selalu membalas 200. */
function fetchPalsu() {
  const dipanggil: string[] = [];
  const fn = (async (url: unknown) => {
    dipanggil.push(String(url));
    return { ok: true, status: 200 } as unknown as Response;
  }) as unknown as typeof fetch;
  return { fn, dipanggil };
}

const URL_KANAL = "https://kanal-pelaporan-mih.example/digest";

beforeAll(async () => {
  await applySchema();
  // Migrasi tambah-saja 015 (tabel evidence_records) tidak ada di init.sql.
  await testDb.query(
    readFileSync(new URL("../../db/migrations/015_konteks_evidence.sql", import.meta.url), "utf8"),
  );
});

// --- 1 ---------------------------------------------------------------------
test("1. di bawah ambang → ambang_terpenuhi false & digest TIDAK terkirim (jalan langsung maupun lewat cron)", async () => {
  const kunci = kunciUnik("digest-t1");
  // Gempa M4.0 (di bawah ambang), 2 berita bahaya (< 5 → bukan lonjakan), tanpa peringatan/titik panas.
  let panggilanRingkas = 0;
  const susun = createSusunDigest({
    ambilBahaya: async () => bahaya([gempa("kecil", 4.0, 1)], kunci),
    ambilBerita: async () => beritaHasil([berita("b1", 1, "bahaya"), berita("b2", 2, "bahaya")], kunci),
    ambilTitikPanas: async () => titikHasil([], kunci),
    ringkas: async (b: ButirDigest) => {
      panggilanRingkas++;
      return `RINGKASAN:${b.judul}`;
    },
  });

  const hasil = await susun();

  expect(hasil.ambang_terpenuhi).toBe(false);
  expect(hasil.butir).toEqual([]);
  expect(panggilanRingkas).toBe(0); // di bawah ambang → LLM tidak dipanggil
  expect(hasil.keterbatasan.length).toBeGreaterThan(0);
  expect(hasil.bukti.skema).toBe("ar.evidence/1");
  expect(hasil.bukti.sha256).toHaveLength(64);
  // Setiap ambang dilaporkan alasannya.
  expect(hasil.alasan_ambang).toContain("gempa M>=5: tidak ada");
  expect(hasil.alasan_ambang).toContain("titik panas baru: tidak ada");

  // Jalur langsung (tombol manual / route) → TIDAK ada panggilan ke kanal.
  const { fn, dipanggil } = fetchPalsu();
  const kirim = createKirimDigest({ url: URL_KANAL, fetchImpl: fn });
  const hasilKirim = await kirim(hasil);
  expect(hasilKirim.terkirim).toBe(false);
  expect(hasilKirim.alasan).toContain("ambang tidak terpenuhi");
  expect(dipanggil).toHaveLength(0); // bukti: kanal tidak disentuh

  // Jalur cron harian → juga TIDAK dikirim.
  const cron = mulaiCronDigest({
    susun: async () => hasil,
    kirim,
    jam: 7,
    sekarang: () => new Date(),
    setTimeoutImpl: () => 0,
    clearTimeoutImpl: () => {},
    log: () => {},
  });
  const siklus = await cron.jalankanSekali();
  cron.stop();

  expect(siklus.kirim.terkirim).toBe(false);
  expect(dipanggil).toHaveLength(0);
});

// --- 2 ---------------------------------------------------------------------
test("2. gempa M>=5 memicu ambang → butir tersusun + diringkas LLM (1x per butir) + terkirim bila kanal siap", async () => {
  const kunci = kunciUnik("digest-t2");
  const dipanggilRingkas: string[] = [];
  const susun = createSusunDigest({
    ambilBahaya: async () =>
      bahaya(
        [
          gempa("g60", 6.0, 5),
          gempa("g52", 5.2, 1),
          gempa("g43", 4.3, 2),
          gempa("g55lama", 5.5, 30), // di luar jendela 24 jam
          cuaca("c1", 0.5, "Kota Adm. Jakarta Pusat", "Hujan lebat disertai kilat/petir"),
        ],
        kunci,
      ),
    ambilBerita: async () => beritaKosong(kunci),
    ambilTitikPanas: async () => titikHasil([], kunci),
    llmAktif: true, // tes ini menguji jalur LLM; bawaan produksi MATI
    ringkas: async (b: ButirDigest) => {
      dipanggilRingkas.push(b.judul);
      return `RINGKASAN:${b.judul}`;
    },
  });

  const hasil = await susun();

  expect(hasil.ambang_terpenuhi).toBe(true);
  expect(hasil.alasan_ambang.some((a) => a.startsWith("gempa M>=5: ") && !a.endsWith("tidak ada"))).toBe(true);
  expect(hasil.butir.length).toBe(3); // g60, g52, c1 (g43 & g55lama disaring)
  expect(hasil.butir.every((b) => b.ringkasan !== null)).toBe(true);
  // LLM dipanggil tepat 1x per butir terpilih.
  expect(dipanggilRingkas.length).toBe(hasil.butir.length);

  // Terkirim bila kanal dikonfigurasi & ambang terpenuhi.
  const { fn, dipanggil } = fetchPalsu();
  const kirim = createKirimDigest({ url: URL_KANAL, fetchImpl: fn });
  const hasilKirim = await kirim(hasil);
  expect(hasilKirim.terkirim).toBe(true);
  expect(dipanggil).toEqual([URL_KANAL]);
});

// --- 3 ---------------------------------------------------------------------
test("3. titik panas baru memicu ambang (dan tercatat sebagai butir jenis titik_panas)", async () => {
  const kunci = kunciUnik("digest-t3");
  const susun = createSusunDigest({
    ambilBahaya: async () => bahaya([], kunci),
    ambilBerita: async () => beritaKosong(kunci),
    ambilTitikPanas: async () =>
      titikHasil([{ id: "tp1", waktu: jamLalu(2), wilayah: "Kab. Pelalawan" }], kunci),
    ringkas: async (b: ButirDigest) => `RINGKASAN:${b.judul}`,
  });

  const hasil = await susun();

  expect(hasil.ambang_terpenuhi).toBe(true);
  expect(hasil.alasan_ambang).toContain("titik panas baru: 1 butir");
  const tp = hasil.butir.find((b) => b.jenis === "titik_panas");
  expect(tp).toBeDefined();
  expect(tp!.judul).toContain("Kab. Pelalawan");

  // Jujur: sumber titik panas *bawaan* (produksi) belum dipasang → kosong +
  // keterbatasan, bukan data karangan.
  const bawaan = await createAmbilTitikPanas()();
  expect(bawaan.butir).toEqual([]);
  expect(bawaan.keterbatasan.some((k) => k.includes("belum dipasang"))).toBe(true);
});

// --- 4 ---------------------------------------------------------------------
test("4. LLM dipanggil maks 5x walau kandidat butir lebih banyak", async () => {
  const kunci = kunciUnik("digest-t4");
  const banyak = Array.from({ length: 8 }, (_, i) => gempa(`g${i}`, 6.0, i + 1));
  let panggilan = 0;
  const susun = createSusunDigest({
    ambilBahaya: async () => bahaya(banyak, kunci),
    ambilBerita: async () => beritaKosong(kunci),
    ambilTitikPanas: async () => titikHasil([], kunci),
    llmAktif: true, // tes ini menguji jalur LLM; bawaan produksi MATI
    ringkas: async (b: ButirDigest) => {
      panggilan++;
      return `RINGKASAN:${b.judul}`;
    },
  });

  const hasil = await susun();

  expect(hasil.butir.length).toBe(5);
  expect(panggilan).toBe(5);
  expect(panggilan).toBeLessThanOrEqual(5);
  expect(hasil.keterbatasan.some((k) => k.includes("butir dipotong ke 5"))).toBe(true);
});

// --- 5 ---------------------------------------------------------------------
test("5. LLM gagal → ringkasan null + keterbatasan, digest tetap tersusun", async () => {
  const kunci = kunciUnik("digest-t5");
  let n = 0;
  const susun = createSusunDigest({
    ambilBahaya: async () => bahaya([gempa("g1", 6.2, 1), gempa("g2", 5.5, 3)], kunci),
    ambilBerita: async () => beritaKosong(kunci),
    ambilTitikPanas: async () => titikHasil([], kunci),
    llmAktif: true, // tes ini menguji jalur LLM; bawaan produksi MATI
    ringkas: async (b: ButirDigest) => {
      n++;
      if (n === 1) throw new Error("LLM tidak menjawab (uji)");
      return `RINGKASAN:${b.judul}`;
    },
  });

  const hasil = await susun();

  expect(hasil.ambang_terpenuhi).toBe(true);
  expect(hasil.butir.length).toBe(2);
  const gagal = hasil.butir.filter((b) => b.ringkasan === null);
  expect(gagal.length).toBe(1);
  expect(hasil.butir.filter((b) => b.ringkasan !== null).length).toBe(1);
  expect(hasil.keterbatasan.some((k) => k.includes("ringkasan LLM gagal"))).toBe(true);
  // Digest tetap disegel walau LLM gagal.
  expect(hasil.bukti.skema).toBe("ar.evidence/1");
  expect(hasil.bukti.sha256).toHaveLength(64);
});

// --- 6 ---------------------------------------------------------------------
test("6. bukti sha256 tersegel & stabil per siklus, tercatat di evidence_records", async () => {
  const kunci = kunciUnik("digest-t6");
  const susun = createSusunDigest({
    ambilBahaya: async () => bahaya([gempa("g1", 6.1, 1)], kunci),
    ambilBerita: async () => beritaKosong(kunci),
    ambilTitikPanas: async () => titikHasil([], kunci),
    ringkas: async (b: ButirDigest) => `RINGKASAN:${b.judul}`,
  });

  const a: HasilDigest = await susun();
  const b: HasilDigest = await susun();

  expect(a.bukti.skema).toBe("ar.evidence/1");
  expect(a.bukti.sha256).toHaveLength(64);
  // Siklus sama → sha256 sama (baca ulang record, tidak menulis baru).
  expect(b.bukti.sha256).toBe(a.bukti.sha256);

  const subjectKey = `digest@${kunci}|${kunci}|${kunci}`;
  const r = await testDb.query<{ n: number; record_sha256: string }>(
    "SELECT count(*)::int AS n, max(record_sha256) AS record_sha256 FROM evidence_records WHERE subject_kind = $1 AND subject_key = $2",
    [SUBJECT_KIND_DIGEST, subjectKey],
  );
  expect(r.rows[0]!.n).toBe(1);
  expect(r.rows[0]!.record_sha256).toBe(a.bukti.sha256);
});

// ---------------------------------------------------------------------------
// S9 — ringkasan lewat OpenRouter ber-akuntansi biaya (`lib/news-llm`)
// ---------------------------------------------------------------------------

/** Env biaya berita lengkap (nilai uji; produksi memakai kunci env yang sama). */
const ENV_NEWS = {
  OPENROUTER_API_KEY: "kunci-uji-tidak-nyata",
  NEWS_OPENROUTER_MODEL: "vendor/model-uji",
  NEWS_USD_IDR_RATE: "16000",
  NEWS_MAX_INPUT_TOKENS: "2048",
  NEWS_MAX_OUTPUT_TOKENS: "500",
  NEWS_INPUT_USD_PER_MILLION: "1",
  NEWS_OUTPUT_USD_PER_MILLION: "2",
  NEWS_COST_MARGIN: "1.2",
  NEWS_MAX_RETRIES: "0",
  NEWS_TIMEOUT_MS: "1000",
};

/** Ledger anggaran palsu: `accept` false = pagu habis (tanpa jaringan). */
function dbAnggaran(accept = true) {
  const panggilan: string[] = [];
  return {
    panggilan,
    query: async (sql: string) => {
      panggilan.push(sql.includes("news_budget_reserve") ? "reserve" : "finish");
      return sql.includes("news_budget_reserve")
        ? { rows: [{ accepted: accept }] }
        : { rows: [{ settled: true }] };
    },
  };
}

/** Balasan OpenRouter palsu (OpenAI-compatible). */
function balasOpenRouter(teks: string, cost = 0.0005) {
  return new Response(
    JSON.stringify({
      model: "vendor/model-uji",
      usage: { cost },
      choices: [{ message: { content: teks } }],
    }),
    { status: 200 },
  );
}

// --- 7 ---------------------------------------------------------------------
test("7. ringkasan terisi lewat OpenRouter (stub createNewsLLM): 1 panggilan per butir, prompt memuat judul+keterangan & batas token news-llm", async () => {
  const kunci = kunciUnik("digest-t7");
  const db = dbAnggaran();
  const urlTersentuh: string[] = [];
  const badan: any[] = [];

  const klienRingkas = createNewsLLM({
    env: ENV_NEWS,
    db,
    fetch: async (url, init) => {
      urlTersentuh.push(String(url));
      badan.push(JSON.parse(String(init.body)));
      const judul = badan[badan.length - 1].messages[1].content as string;
      return balasOpenRouter(
        JSON.stringify({ ringkasan: `Ringkasan OpenRouter untuk ${judul.match(/judul=([^;]+)/)![1]}` }),
      );
    },
  });

  const susun = createSusunDigest({
    ambilBahaya: async () =>
      bahaya(
        [
          gempa("g1", 6.0, 1),
          cuaca("c1", 2, "Kota Adm. Jakarta Pusat", "Hujan lebat disertai kilat/petir"),
        ],
        kunci,
      ),
    ambilBerita: async () => beritaKosong(kunci),
    ambilTitikPanas: async () => titikHasil([], kunci),
    klienRingkas,
    llmAktif: true, // tes ini menguji jalur LLM; bawaan produksi MATI
  });

  const hasil = await susun();

  expect(hasil.ambang_terpenuhi).toBe(true);
  expect(hasil.butir.length).toBe(2);
  // Ringkasan benar-benar terisi dari jalur OpenRouter (bukan null).
  expect(hasil.butir.every((b) => typeof b.ringkasan === "string" && b.ringkasan.length > 0)).toBe(true);
  expect(hasil.butir.some((b) => b.ringkasan!.startsWith("Ringkasan OpenRouter untuk"))).toBe(true);
  expect(hasil.keterbatasan.some((k) => k.includes("ringkasan LLM gagal"))).toBe(false);

  // Tepat 1 panggilan HTTP (OpenRouter) per butir, ke endpoint OpenRouter.
  expect(urlTersentuh).toHaveLength(hasil.butir.length);
  expect(urlTersentuh.every((u) => u === "https://openrouter.ai/api/v1/chat/completions")).toBe(true);

  // Prompt = judul + keterangan butir; batas token keluaran = bawaan news-llm.
  for (const b of badan) {
    expect(b.model).toBe(ENV_NEWS.NEWS_OPENROUTER_MODEL);
    expect(b.max_tokens).toBe(Number(ENV_NEWS.NEWS_MAX_OUTPUT_TOKENS));
    const isi = String(b.messages[1].content);
    expect(isi).toContain("judul=");
    expect(isi).toContain("keterangan=");
    expect(isi).toMatch(/keterangan=(Magnitudo 6|Hujan lebat)/);
  }

  // Akuntansi biaya ikut jalan: reserve + settle per butir.
  expect(db.panggilan.filter((p) => p === "reserve")).toHaveLength(hasil.butir.length);
  expect(db.panggilan.filter((p) => p === "finish")).toHaveLength(hasil.butir.length);
});

// --- 8 ---------------------------------------------------------------------
test("8. konfigurasi biaya OpenRouter belum lengkap → ringkasan null + keterbatasan, digest tetap tersusun & tersegel (tanpa jaringan)", async () => {
  const kunci = kunciUnik("digest-t8");
  const db = dbAnggaran();
  let jaringan = 0;
  const klienRingkas = createNewsLLM({
    env: {}, // kunci OpenRouter + pagu biaya belum lengkap
    db,
    fetch: async () => {
      jaringan++;
      throw new Error("tidak boleh menyentuh jaringan");
    },
  });

  const susun = createSusunDigest({
    ambilBahaya: async () => bahaya([gempa("g1", 6.2, 1), gempa("g2", 5.5, 3)], kunci),
    ambilBerita: async () => beritaKosong(kunci),
    ambilTitikPanas: async () => titikHasil([], kunci),
    klienRingkas,
    llmAktif: true, // tes ini menguji jalur LLM; bawaan produksi MATI
  });

  const hasil = await susun();

  expect(hasil.ambang_terpenuhi).toBe(true);
  expect(hasil.butir.length).toBe(2);
  expect(hasil.butir.every((b) => b.ringkasan === null)).toBe(true);
  expect(hasil.keterbatasan.some((k) => k.includes("ringkasan LLM gagal"))).toBe(true);
  expect(hasil.keterbatasan.some((k) => k.includes("Konfigurasi biaya berita belum lengkap"))).toBe(true);
  // Gagal secara aman: tidak ada HTTP & tidak ada tulis ledger.
  expect(jaringan).toBe(0);
  expect(db.panggilan).toHaveLength(0);
  // Digest tetap disegel.
  expect(hasil.bukti.skema).toBe("ar.evidence/1");
  expect(hasil.bukti.sha256).toHaveLength(64);
});

// --- 9 ---------------------------------------------------------------------
test("9. anggaran berita habis (stub) → ringkasan null + keterbatasan tanpa memanggil jaringan", async () => {
  const kunci = kunciUnik("digest-t9");
  const db = dbAnggaran(false); // reserve ditolak
  let jaringan = 0;
  const klienRingkas = createNewsLLM({
    env: ENV_NEWS,
    db,
    fetch: async () => {
      jaringan++;
      return balasOpenRouter('{"ringkasan":"tidak dipakai"}');
    },
  });

  const susun = createSusunDigest({
    ambilBahaya: async () => bahaya([gempa("g1", 6.4, 1)], kunci),
    ambilBerita: async () => beritaKosong(kunci),
    ambilTitikPanas: async () => titikHasil([], kunci),
    klienRingkas,
    llmAktif: true, // tes ini menguji jalur LLM; bawaan produksi MATI
  });

  const hasil = await susun();

  expect(hasil.butir.length).toBe(1);
  expect(hasil.butir[0]!.ringkasan).toBeNull();
  expect(hasil.keterbatasan.some((k) => k.includes("Anggaran berita habis"))).toBe(true);
  expect(jaringan).toBe(0); // pagu ditolak → nol permintaan ke OpenRouter
  expect(db.panggilan.filter((p) => p === "reserve")).toHaveLength(1);
  expect(db.panggilan.filter((p) => p === "finish")).toHaveLength(0);
});

// --- 10 --------------------------------------------------------------------
test("10. bawaan KONTEKS_RINGKASAN_LLM=0 → LLM TIDAK dipanggil, ringkasan null, keterbatasan eksplisit", async () => {
  const kunci = kunciUnik("digest-t10");
  const sebelumnya = process.env.KONTEKS_RINGKASAN_LLM;
  delete process.env.KONTEKS_RINGKASAN_LLM; // nilai bawaan: mati
  try {
    let panggilan = 0;
    const susun = createSusunDigest({
      ambilBahaya: async () => bahaya([gempa("g1", 6.3, 1), gempa("g2", 5.4, 2)], kunci),
      ambilBerita: async () => beritaKosong(kunci),
      ambilTitikPanas: async () => titikHasil([], kunci),
      // Kedua seam LLM harus TIDAK tersentuh saat saklar mati.
      ringkas: async () => {
        panggilan++;
        throw new Error("stub ringkas terpanggil padahal LLM dimatikan");
      },
      klienRingkas: {
        analyze: async () => {
          panggilan++;
          throw new Error("klien LLM terpanggil padahal LLM dimatikan");
        },
      },
    });

    const hasil = await susun();

    expect(hasil.ambang_terpenuhi).toBe(true);
    expect(hasil.butir.length).toBe(2);
    expect(panggilan).toBe(0); // bukti: nol panggilan LLM
    expect(hasil.butir.every((b) => b.ringkasan === null)).toBe(true);
    expect(hasil.keterbatasan).toContain(KETERBATASAN_LLM_MATI);
    expect(KETERBATASAN_LLM_MATI).toBe(
      "ringkasan LLM dinonaktifkan (kunci OpenRouter tidak tersedia)",
    );
    // Tidak ada galat LLM yang dilaporkan — memang tidak pernah dipanggil.
    expect(hasil.keterbatasan.some((k) => k.includes("ringkasan LLM gagal"))).toBe(false);
    // Digest tetap disegel walau tanpa ringkasan.
    expect(hasil.bukti.skema).toBe("ar.evidence/1");
    expect(hasil.bukti.sha256).toHaveLength(64);
  } finally {
    if (sebelumnya === undefined) delete process.env.KONTEKS_RINGKASAN_LLM;
    else process.env.KONTEKS_RINGKASAN_LLM = sebelumnya;
  }
});
