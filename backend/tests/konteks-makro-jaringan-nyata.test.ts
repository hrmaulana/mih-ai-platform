/**
 * UJI JARINGAN NYATA — S11 Konteks Makro (Trading Economics).
 *
 * **Tidak berjalan pada suite biasa/CI.** Dilewati kecuali `KONTEKS_UJI_JARINGAN=1`
 * dan `TRADING_ECONOMICS_KEY` tersedia. Membuktikan angka nyata benar-benar
 * terambil (bukan fixture), tanpa menyentuh DB (evidence disuntik).
 *
 *   KONTEKS_UJI_JARINGAN=1 \
 *   HTTP_PROXY=http://proxy.bappenas.go.id:8080 \
 *   HTTPS_PROXY=$HTTP_PROXY NO_PROXY=localhost,127.0.0.1 \
 *   bun test tests/konteks-makro-jaringan-nyata.test.ts
 */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAmbilMakro } from "../src/konteks/makro/te";

const AKTIF = process.env.KONTEKS_UJI_JARINGAN === "1";
const ADA_KUNCI = !!process.env.TRADING_ECONOMICS_KEY?.trim();
const TIMEOUT = 90_000;

let dirCache: string;
const kunciCacheLama = process.env.KONTEKS_CACHE_DIR;

beforeAll(async () => {
  if (!AKTIF) return;
  dirCache = await mkdtemp(join(tmpdir(), "konteks-makro-jaringan-"));
  process.env.KONTEKS_CACHE_DIR = dirCache;
});

afterAll(async () => {
  if (!AKTIF) return;
  if (kunciCacheLama === undefined) delete process.env.KONTEKS_CACHE_DIR;
  else process.env.KONTEKS_CACHE_DIR = kunciCacheLama;
  await rm(dirCache, { recursive: true, force: true }).catch(() => {});
});

test.skipIf(!AKTIF || !ADA_KUNCI)(
  "jaringan nyata: indikator, riwayat, proyeksi, dan pasar TE terambil",
  async () => {
    const ambil = createAmbilMakro({
      // Tanpa DB: penyegelan disuntik agar tes ini murni membuktikan sumber.
      simpanRecordFn: (async () => ({
        skema: "ar.evidence/1",
        canonical: "{}",
        sha256: "c".repeat(64),
        isi: {},
      })) as any,
      bacaRecordFn: (async () => null) as any,
    });

    const hasil = await ambil({ paksaSegar: true });

    expect(hasil.keterbatasan).toContain("kalender rilis data tidak tersedia pada paket API ini");
    expect(hasil.keterbatasan).toContain("proyeksi TE, bukan target pemerintah");

    const inflasi = hasil.indikator.find((i) => i.kode === "inflasi")!;
    const pdb = hasil.indikator.find((i) => i.kode === "pertumbuhan_pdb")!;
    const usd = hasil.pasar.find((p) => p.kode === "usd_idr")!;
    const brent = hasil.pasar.find((p) => p.kode === "brent")!;

    console.log(
      `[jaringan S11] inflasi=${inflasi.nilai_terkini} (${inflasi.tanggal_rilis}) · ` +
        `PDB=${pdb.nilai_terkini} · USD/IDR=${usd.nilai} · Brent=${brent.nilai} · ` +
        `riwayat=${inflasi.riwayat.length} titik · proyeksi=${inflasi.proyeksi.titik.length} titik`,
    );

    expect(inflasi.nilai_terkini).not.toBeNull();
    expect(Number.isFinite(inflasi.nilai_terkini!)).toBe(true);
    expect(inflasi.riwayat.length).toBeGreaterThan(10);
    expect(inflasi.proyeksi.titik.length).toBeGreaterThan(0);
    expect(inflasi.proyeksi.label).toBe("proyeksi TE, bukan target pemerintah");
    expect(usd.nilai).not.toBeNull();
    expect(usd.nilai!).toBeGreaterThan(1000);
    expect(brent.nilai).not.toBeNull();
    expect(brent.nilai!).toBeGreaterThan(0);
    expect(usd.perubahan_ytd_persen).not.toBeNull();
  },
  TIMEOUT,
);
