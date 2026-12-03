/**
 * UJI JARINGAN NYATA — S8 Konteks Situasi (perbaikan sumber setelah uji 2026-11-13).
 *
 * **Berkas ini TIDAK berjalan pada suite biasa/CI.** Seluruh tes di sini
 * dilewati (skip) kecuali variabel lingkungan `KONTEKS_UJI_JARINGAN=1` diset,
 * sehingga `bun test` biasa tidak menyentuh jaringan dan tidak memblokir CI.
 *
 * Menjalankan di server di belakang proxy (host MIH):
 *   cd /home/hrmaulana/mih/backend
 *   KONTEKS_UJI_JARINGAN=1 \
 *   HTTP_PROXY=http://proxy.bappenas.go.id:8080 \
 *   HTTPS_PROXY=http://proxy.bappenas.go.id:8080 \
 *   NO_PROXY=localhost,127.0.0.1 \
 *   bun test tests/konteks-jaringan-nyata.test.ts
 *
 * Yang dibuktikan di sini (bukan di fixture):
 *  1) sumber peringatan cuaca BMKG benar-benar terambil dari sumber hidup
 *     (halaman Nowcasting) — bukan "tidak dapat diambil";
 *  2) setiap feed kanal_resmi pada feed.json balas HTTP 200 dan menghasilkan butir;
 *  3) setiap feed media pada feed.json balas HTTP 200;
 *  4) setiap feed media pada feed.json balas HTTP 200;
 *  5) (S9) ringkasan digest benar-benar TERISI lewat OpenRouter ber-akuntansi
 *     biaya (`lib/news-llm`) saat kunci & konfigurasi biaya tersedia. Bila
 *     kunci/konfigurasi tidak ada di lingkungan, tes 5 melewati diri dengan
 *     pesan jelas (bukan gagal palsu).
 */
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { daftarFeed, parseFeed } from "../src/konteks/berita/feed";
import { createSumberBahaya } from "../src/konteks/sumber/bmkg";
import { createSusunDigest } from "../src/konteks/digest";
import { createNewsLLM } from "../src/lib/news-llm";

const AKTIF = process.env.KONTEKS_UJI_JARINGAN === "1";
const TIMEOUT = 45_000;

/** Kunci env yang WAJIB ada agar ringkasan OpenRouter hidup (nama saja). */
const KUNCI_NEWS = [
  "OPENROUTER_API_KEY",
  "NEWS_OPENROUTER_MODEL",
  "NEWS_USD_IDR_RATE",
  "NEWS_MAX_INPUT_TOKENS",
  "NEWS_MAX_OUTPUT_TOKENS",
  "NEWS_INPUT_USD_PER_MILLION",
  "NEWS_OUTPUT_USD_PER_MILLION",
  "NEWS_COST_MARGIN",
  "NEWS_MAX_RETRIES",
  "NEWS_TIMEOUT_MS",
];
const KUNCI_HILANG = KUNCI_NEWS.filter((k) => !process.env[k]?.trim());
const RINGKAS_SIAP = KUNCI_HILANG.length === 0;
if (AKTIF && !RINGKAS_SIAP) {
  console.log(
    `[jaringan] DILEWATI tes 5 (ringkasan OpenRouter): env belum lengkap → wajib ada: ${KUNCI_HILANG.join(", ")}`,
  );
}

const HEADER_FEED = {
  accept: "application/rss+xml, application/atom+xml, application/xml, text/xml, */*",
  "user-agent": "MIH-KonteksSituasi/1.0 (+uji jaringan nyata S8)",
};

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "jaringan-"));
  process.env.KONTEKS_CACHE_DIR = dir;
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
  delete process.env.KONTEKS_CACHE_DIR;
});

// --- 1 ----------------------------------------------------------------------
test.skipIf(!AKTIF)(
  "1. halaman Nowcasting BMKG balas 200 dan memuat muatan peringatan (__NUXT_DATA__)",
  async () => {
    const resp = await fetch("https://www.bmkg.go.id/peringatan-dini/curah-hujan/nowcasting", {
      headers: { accept: "text/html" },
      signal: AbortSignal.timeout(TIMEOUT),
    });
    console.log(`[jaringan] nowcasting → HTTP ${resp.status}`);
    expect(resp.status).toBe(200);
    const teks = await resp.text();
    expect(teks).toContain('id="__NUXT_DATA__"');
  },
);

// --- 2 ----------------------------------------------------------------------
test.skipIf(!AKTIF)(
  "2. peringatan cuaca BMKG terambil dari jaringan nyata (bukan 'tidak dapat diambil')",
  async () => {
    const sumber = createSumberBahaya();
    const hasil = await sumber.ambilBahaya({ paksaSegar: true });
    const ket = hasil.keterbatasan.join(" | ");
    const cuaca = hasil.butir.filter((b) => b.jenis === "peringatan_cuaca");

    console.log(
      `[jaringan] peringatan_cuaca=${cuaca.length}; contoh=${
        cuaca[0] ? `${cuaca[0].wilayah} @ ${cuaca[0].waktu}` : "-"
      }`,
    );
    console.log(`[jaringan] keterbatasan=${ket}`);

    // Inti perbaikan S8: pengambilan TIDAK boleh gagal lagi.
    expect(ket).not.toContain("peringatan cuaca BMKG tidak dapat diambil");

    for (const b of cuaca) {
      expect(b.wilayah.length).toBeGreaterThan(0);
      expect(b.keterangan.length).toBeGreaterThan(0);
      expect(Number.isFinite(Date.parse(b.waktu))).toBe(true);
    }

    // Bila BMKG memang sedang tidak punya peringatan aktif, itu harus dinyatakan
    // eksplisit — bukan dilaporkan sebagai kegagalan sumber.
    if (cuaca.length === 0) {
      expect(ket).toContain("tidak ada peringatan aktif yang terdeteksi");
      console.log("[jaringan] CATATAN: BMKG sedang tidak punya peringatan dini aktif.");
    } else {
      expect(cuaca.length).toBeGreaterThan(0);
    }
  },
  120_000,
);

// --- 3 ----------------------------------------------------------------------
test.skipIf(!AKTIF)(
  "3. setiap kanal resmi di feed.json balas HTTP 200 dan menghasilkan butir",
  async () => {
    const resmi = daftarFeed().filter((f) => f.kategori === "kanal_resmi");
    expect(resmi.length).toBeGreaterThan(0);

    const baris: string[] = [];
    for (const f of resmi) {
      let status = 0;
      let butir = 0;
      let catatan = "";
      try {
        const resp = await fetch(f.url, {
          headers: HEADER_FEED,
          signal: AbortSignal.timeout(TIMEOUT),
        });
        status = resp.status;
        if (resp.ok) butir = parseFeed(await resp.text()).length;
      } catch (err) {
        catatan = err instanceof Error ? err.message : String(err);
      }
      baris.push(`HTTP ${status} | butir=${butir} | ${f.nama} | ${f.url}${catatan ? ` | ${catatan}` : ""}`);
    }
    console.log("[jaringan] kanal resmi:\n  " + baris.join("\n  "));

    for (const b of baris) expect(b.startsWith("HTTP 200")).toBe(true);
    for (const b of baris) expect(/butir=[1-9]/.test(b)).toBe(true);
  },
  180_000,
);

// --- 4 ----------------------------------------------------------------------
test.skipIf(!AKTIF)(
  "4. setiap feed media di feed.json balas HTTP 200",
  async () => {
    const media = daftarFeed().filter((f) => f.kategori === "media");
    expect(media.length).toBeGreaterThan(0);

    const baris: string[] = [];
    for (const f of media) {
      let status = 0;
      let butir = 0;
      let catatan = "";
      try {
        const resp = await fetch(f.url, {
          headers: HEADER_FEED,
          signal: AbortSignal.timeout(TIMEOUT),
        });
        status = resp.status;
        if (resp.ok) butir = parseFeed(await resp.text()).length;
      } catch (err) {
        catatan = err instanceof Error ? err.message : String(err);
      }
      baris.push(`HTTP ${status} | butir=${butir} | ${f.nama} | ${f.url}${catatan ? ` | ${catatan}` : ""}`);
    }
    console.log("[jaringan] media:\n  " + baris.join("\n  "));

    for (const b of baris) expect(b.startsWith("HTTP 200")).toBe(true);
  },
  180_000,
);

// --- 5 ----------------------------------------------------------------------
/**
 * S9 — bukti bahwa ringkasan digest benar-benar TERISI lewat OpenRouter
 * ber-akuntansi biaya (`lib/news-llm`) di jaringan nyata.
 *
 * Ledger anggaran & penyegelan evidence disuntik (palsu/lewat) supaya uji ini
 * TIDAK menulis ke tabel `news_budget_*`/`evidence_records` produksi; yang
 * benar-benar nyata adalah panggilan HTTP ke openrouter.ai + kunci produksi.
 */
test.skipIf(!AKTIF || !RINGKAS_SIAP)(
  "5. ringkasan digest benar-benar terisi lewat OpenRouter (news-llm) saat kunci tersedia",
  async () => {
    const kunci = `jaringan-${Date.now()}`;
    const ledger: string[] = [];
    const klienRingkas = createNewsLLM({
      env: process.env,
      db: {
        query: async (sql: string) => {
          ledger.push(sql.includes("news_budget_reserve") ? "reserve" : "finish");
          return sql.includes("news_budget_reserve")
            ? { rows: [{ accepted: true }] }
            : { rows: [{ settled: true }] };
        },
      },
      // fetch bawaan = global fetch (menghormati HTTP_PROXY/HTTPS_PROXY).
    });

    const susun = createSusunDigest({
      ambilBahaya: async () => ({
        sumber: "BMKG — uji jaringan S9",
        diambil_pada: kunci,
        keterbatasan: [],
        butir: [
          {
            id: "j1",
            jenis: "gempa",
            waktu: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
            wilayah: "Kab. Cianjur",
            keterangan: "Magnitudo 6.1, kedalaman 10 km",
            magnitudo: 6.1,
            koordinat: { lat: -6.8, lon: 107.1 },
          },
        ],
      }),
      ambilBerita: async () => ({ diambil_pada: kunci, butir: [], keterbatasan: [] }),
      ambilTitikPanas: async () => ({
        sumber: "Titik panas (uji jaringan S9)",
        diambil_pada: kunci,
        butir: [],
        keterbatasan: [],
      }),
      klienRingkas,
      llmAktif: true, // uji jaringan ini memang menguji jalur LLM (bawaan produksi MATI)
      segel: async () => ({ skema: "ar.evidence/1", sha256: "0".repeat(64) }),
    });

    const hasil = await susun();
    const ringkasan = hasil.butir[0]?.ringkasan ?? null;

    console.log(`[jaringan] ringkasan OpenRouter = ${ringkasan ?? "(null)"}`);
    console.log(`[jaringan] keterbatasan = ${hasil.keterbatasan.join(" | ")}`);
    console.log(`[jaringan] ledger = ${ledger.join(",")}`);

    // Inti pembuktian: ringkasan benar-benar terisi dari OpenRouter.
    expect(hasil.butir).toHaveLength(1);
    expect(ringkasan).not.toBeNull();
    expect(typeof ringkasan).toBe("string");
    expect(ringkasan!.length).toBeGreaterThan(10);
    expect(hasil.keterbatasan.some((k) => k.includes("ringkasan LLM gagal"))).toBe(false);
    // Akuntansi biaya jalan: reserve lalu settle satu kali untuk satu butir.
    expect(ledger).toEqual(["reserve", "finish"]);
  },
  120_000,
);
