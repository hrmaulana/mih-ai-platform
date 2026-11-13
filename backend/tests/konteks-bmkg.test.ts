/**
 * Tes S1 — pengambil sumber resmi BMKG + cache berkas.
 *
 * Semua panggilan jaringan **disuntik** (`fetchImpl`) → deterministik, tanpa
 * jaringan nyata. Setiap tes memakai folder cache sementara sendiri.
 */
import { afterEach, beforeEach, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import express from "express";
import request from "supertest";
import { bacaCache, bersihkanKedaluwarsa, tulisCache } from "../src/konteks/cache";
import {
  createSumberBahaya,
  KUNCI_CACHE_BAHAYA,
  URL_CUACA_XML_MATI,
  type HasilBahaya,
} from "../src/konteks/sumber/bmkg";
import { createKonteksRoutes } from "../src/routes/konteks";

/** Fixture ASLI (dipotong) — lihat berkas di tests/fixtures/. */
const FIX = (nama: string) =>
  readFileSync(new URL(`./fixtures/${nama}`, import.meta.url), "utf8");

const FIX_NOWCASTING_INDEX = FIX("bmkg-nowcasting-index-asli.html");
const FIX_NOWCASTING_ACEH = FIX("bmkg-nowcasting-aceh-asli.html");
const FIX_DIGITALFORECAST_BERANDA = FIX("bmkg-digitalforecast-beranda-asli.html");

// ---------------------------------------------------------------------------
// Fixture BMKG (bentuk asli: autogempa.json / gempaterkini.json / DigitalForecast XML)
// ---------------------------------------------------------------------------
const GEMPA_AUTO = {
  Infogempa: {
    gempa: {
      Tanggal: "10 Nov 2026",
      Jam: "06:05:21 WIB",
      DateTime: "2026-11-10T23:05:21+00:00",
      Coordinates: "-6.20,106.80",
      Magnitude: "4.3",
      Kedalaman: "10 km",
      Wilayah: "23 km timur laut Kab. Gayo Lues",
      Potensi: "Tidak berpotensi tsunami",
    },
  },
};

const GEMPA_TERKINI = {
  Infogempa: {
    gempa: [
      {
        Tanggal: "10 Nov 2026",
        DateTime: "2026-11-10T15:51:37+00:00",
        Coordinates: "-0.93,128.60",
        Magnitude: "5.1",
        Kedalaman: "10 km",
        Wilayah: "116 km TimurLaut Halmahera Selatan",
        Potensi: "Tidak berpotensi tsunami",
      },
    ],
  },
};

const CUACA_XML =
  `<forecast><area id="501292" description="Kota Adm. Jakarta Pusat">` +
  `<parameter id="warning" description="Warning">` +
  `<timerange datetime="2026-11-12T06:00:00+07:00">` +
  `<value unit="">Hujan lebat disertai kilat/petir dan angin kencang</value>` +
  `</timerange></parameter></area></forecast>`;

interface BalasanPalsu {
  ok?: boolean;
  status?: number;
  json?: unknown;
  text?: string;
}

function fetchPalsu(peta: (url: string) => BalasanPalsu) {
  const dipanggil: string[] = [];
  const fn = (async (url: unknown) => {
    dipanggil.push(String(url));
    const b = peta(String(url));
    return {
      ok: b.ok ?? true,
      status: b.status ?? 200,
      json: async () => b.json,
      text: async () => b.text ?? "",
    } as unknown as Response;
  }) as unknown as typeof fetch;
  return { fn, dipanggil };
}

const balasanSukses = (url: string): BalasanPalsu => {
  if (url.includes("autogempa")) return { json: GEMPA_AUTO };
  if (url.includes("gempaterkini")) return { json: GEMPA_TERKINI };
  if (url.includes("DigitalForecast")) return { text: CUACA_XML };
  // Sumber peringatan cuaca hidup (S8): halaman Nowcasting.
  if (url.endsWith("/curah-hujan/nowcasting")) return { text: FIX_NOWCASTING_INDEX };
  if (url.endsWith("/curah-hujan/nowcasting/11")) return { text: FIX_NOWCASTING_ACEH };
  return { ok: false, status: 404 };
};

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "konteks-"));
  process.env.KONTEKS_CACHE_DIR = dir;
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
  delete process.env.KONTEKS_CACHE_DIR;
});

// --- 1 ---------------------------------------------------------------------
test("1. normalisasi gempa: magnitudo & koordinat terbaca, jenis = gempa", async () => {
  const { fn } = fetchPalsu(balasanSukses);
  const sumber = createSumberBahaya({ fetchImpl: fn });

  const hasil = await sumber.ambilBahaya({ paksaSegar: true });

  const gempa = hasil.butir.find((b) => b.magnitudo === 4.3);
  expect(gempa).toBeDefined();
  expect(gempa!.jenis).toBe("gempa");
  expect(gempa!.koordinat).toEqual({ lat: -6.2, lon: 106.8 });
  expect(gempa!.wilayah).toContain("Gayo Lues");
  expect(hasil.diambil_pada).toBeTruthy();
});

// --- 2 ---------------------------------------------------------------------
test("2. normalisasi peringatan cuaca: jenis = peringatan_cuaca, wilayah terisi", async () => {
  const { fn } = fetchPalsu((url) =>
    url.includes("DigitalForecast") ? { text: CUACA_XML } : { ok: false, status: 500 },
  );
  const sumber = createSumberBahaya({ fetchImpl: fn, urlCuaca: URL_CUACA_XML_MATI });

  const hasil = await sumber.ambilBahaya({ paksaSegar: true });

  const cuaca = hasil.butir.find((b) => b.jenis === "peringatan_cuaca");
  expect(cuaca).toBeDefined();
  expect(cuaca!.wilayah.length).toBeGreaterThan(0);
  expect(cuaca!.keterangan).toContain("Hujan lebat");
});

// --- 3 ---------------------------------------------------------------------
test("3. cache hit: panggilan kedua di dalam TTL tidak memanggil fetch lagi", async () => {
  const { fn, dipanggil } = fetchPalsu(balasanSukses);
  const sumber = createSumberBahaya({ fetchImpl: fn });

  const pertama = await sumber.ambilBahaya();
  const jumlahSetelahPertama = dipanggil.length;
  expect(jumlahSetelahPertama).toBeGreaterThan(0);

  const kedua = await sumber.ambilBahaya();

  // fetch TIDAK dipanggil lagi: jumlah panggilan tetap, waktu ambil sama.
  expect(dipanggil.length).toBe(jumlahSetelahPertama);
  expect(kedua.diambil_pada).toBe(pertama.diambil_pada);
  expect(kedua.butir.length).toBe(pertama.butir.length);
});

// --- 4 ---------------------------------------------------------------------
test("4. TTL kedaluwarsa: berkas lama dihapus & fetch dipanggil lagi", async () => {
  const kedaluwarsa = {
    sumber: "LAMA",
    diambil_pada: new Date().toISOString(),
    butir: [],
    keterbatasan: [],
  };
  await tulisCache(KUNCI_CACHE_BAHAYA, kedaluwarsa, -1);
  expect(await bersihkanKedaluwarsa()).toBe(1); // terhapus & dilaporkan
  expect(await bacaCache(KUNCI_CACHE_BAHAYA)).toBeNull();

  await tulisCache(KUNCI_CACHE_BAHAYA, kedaluwarsa, -1);
  const { fn, dipanggil } = fetchPalsu(balasanSukses);
  const sumber = createSumberBahaya({ fetchImpl: fn });

  const hasil = await sumber.ambilBahaya();

  expect(dipanggil.length).toBeGreaterThan(0); // fetch dipanggil lagi
  expect(hasil.sumber).not.toBe("LAMA");
  const berkas = (await readdir(dir)).filter((f) => f.endsWith(".json"));
  expect(berkas.length).toBe(1); // berkas lama tergantikan, bukan menumpuk
  const baruu = await bacaCache(KUNCI_CACHE_BAHAYA);
  expect((baruu!.isi as HasilBahaya).sumber).not.toBe("LAMA");
});

// --- 5 ---------------------------------------------------------------------
test("5. sumber gagal: endpoint 200 + butir kosong + keterbatasan terisi", async () => {
  const fetchGagal = (async () => {
    throw new Error("jaringan mati");
  }) as unknown as typeof fetch;
  const ambil = createSumberBahaya({ fetchImpl: fetchGagal }).ambilBahaya;

  // App minimal: hanya memasang route Konteks dan sesi login palsu,
  // supaya tidak perlu DB pada tes seam ini.
  const app = express();
  app.use(express.json());
  app.use((req: any, _res: any, next: any) => {
    req.session = { userId: "uji" };
    next();
  });
  app.use("/api", createKonteksRoutes(ambil));

  const res = await request(app).get("/api/konteks/bahaya");

  expect(res.status).toBe(200);
  expect(res.body.butir).toEqual([]);
  expect(Array.isArray(res.body.keterbatasan)).toBe(true);
  expect(res.body.keterbatasan.length).toBeGreaterThan(0);
  expect(res.body.keterbatasan.join(" ")).toContain("jaringan mati");
  expect(res.body.diambil_pada).toBeTruthy();
  expect(res.body.sumber).toContain("BMKG");
});

// --- 6 ---------------------------------------------------------------------
test("6. paksaSegar: memaksa pengambilan ulang meski cache masih segar", async () => {
  const { fn, dipanggil } = fetchPalsu(balasanSukses);
  const sumber = createSumberBahaya({ fetchImpl: fn });

  await sumber.ambilBahaya();
  const jumlahSetelahPertama = dipanggil.length;

  const hasil = await sumber.ambilBahaya({ paksaSegar: true });

  expect(dipanggil.length).toBeGreaterThan(jumlahSetelahPertama);
  expect(hasil.butir.length).toBeGreaterThan(0);
});

// --- 7 (S8) ----------------------------------------------------------------
test("7. XML DigitalForecast bergeser (atribut area hanya id): wilayah jatuh ke id, butir tetap terbaca", async () => {
  // Bentuk XML yang "namanya bergeser": `<area>` tanpa atribut description dan
  // `<value>` tanpa unit — parser tidak boleh menghasilkan butir kosong.
  const xmlBergeser =
    `<forecast><area id="501292">` +
    `<parameter id="warning"><timerange datetime="2026-11-12T09:00:00+07:00">` +
    `<value>Hujan sedang hingga lebat disertai angin kencang</value>` +
    `</timerange></parameter></area></forecast>`;
  const { fn } = fetchPalsu((url) =>
    url.includes("DigitalForecast") ? { text: xmlBergeser } : { ok: false, status: 404 },
  );
  const sumber = createSumberBahaya({ fetchImpl: fn, urlCuaca: URL_CUACA_XML_MATI });

  const hasil = await sumber.ambilBahaya({ paksaSegar: true });

  const cuaca = hasil.butir.filter((b) => b.jenis === "peringatan_cuaca");
  expect(cuaca.length).toBe(1);
  expect(cuaca[0]!.wilayah).toBe("501292"); // jatuh ke id area
  expect(cuaca[0]!.keterangan).toContain("angin kencang");
  expect(Number.isFinite(Date.parse(cuaca[0]!.waktu))).toBe(true);
});

// --- 8 (S8) ----------------------------------------------------------------
test("8. halaman Nowcasting ASLI (fixture): peringatan cuaca terbaca dari __NUXT_DATA__", async () => {
  const { fn } = fetchPalsu(balasanSukses);
  const sumber = createSumberBahaya({ fetchImpl: fn });

  const hasil = await sumber.ambilBahaya({ paksaSegar: true });

  const cuaca = hasil.butir.filter((b) => b.jenis === "peringatan_cuaca");
  // Fixture indeks asli memuat 18 provinsi dengan peringatan dini aktif.
  expect(cuaca.length).toBe(18);

  // Halaman detail provinsi (Aceh) memberi keterangan panjang yang memuat
  // isyarat ekstrem — bukan sekadar headline.
  const aceh = cuaca.find((b) => b.wilayah === "Aceh");
  expect(aceh).toBeDefined();
  expect(aceh!.keterangan).toContain("lebat");
  expect(aceh!.keterangan).toContain("kencang");
  expect(aceh!.keterangan.length).toBeGreaterThan(100);
  expect(Number.isFinite(Date.parse(aceh!.waktu))).toBe(true);

  // Setiap butir punya wilayah & keterangan; id unik.
  for (const b of cuaca) {
    expect(b.wilayah.length).toBeGreaterThan(0);
    expect(b.keterangan.length).toBeGreaterThan(0);
  }
  expect(new Set(cuaca.map((b) => b.id)).size).toBe(cuaca.length);

  const ket = hasil.keterbatasan.join(" ");
  expect(ket).not.toContain("tidak dapat diambil");
  // 17 dari 18 halaman detail tidak punya fixture → dilaporkan jujur, bukan disembunyikan.
  expect(ket).toContain("halaman detail provinsi gagal dibaca");

  // Waktu zona: "2026-11-13T21:30:00" WIB → 14:30Z.
  expect(aceh!.waktu).toContain("T14:30:00");
});

// --- 9 (S8) ----------------------------------------------------------------
test("9. badan beranda HTML (target 301 endpoint XML yang mati) ditolak: keterbatasan terisi, tanpa butir palsu", async () => {
  const { fn } = fetchPalsu((url) =>
    url.includes("DigitalForecast") ? { text: FIX_DIGITALFORECAST_BERANDA } : { ok: false, status: 500 },
  );
  const sumber = createSumberBahaya({ fetchImpl: fn, urlCuaca: URL_CUACA_XML_MATI });

  const hasil = await sumber.ambilBahaya({ paksaSegar: true });

  expect(hasil.butir.filter((b) => b.jenis === "peringatan_cuaca")).toEqual([]);
  const ket = hasil.keterbatasan.join(" ");
  expect(ket).toContain("bukan berkas DigitalForecast XML maupun halaman Nowcasting BMKG");
});
