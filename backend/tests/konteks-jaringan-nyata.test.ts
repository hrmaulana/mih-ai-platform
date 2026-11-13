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
 *  3) setiap feed media pada feed.json balas HTTP 200.
 */
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { daftarFeed, parseFeed } from "../src/konteks/berita/feed";
import { createSumberBahaya } from "../src/konteks/sumber/bmkg";

const AKTIF = process.env.KONTEKS_UJI_JARINGAN === "1";
const TIMEOUT = 45_000;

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
