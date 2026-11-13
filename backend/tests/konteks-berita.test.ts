/**
 * Tes S4 — news wire Konteks Situasi: parser RSS 2.0 & Atom minimal, daftar feed
 * sebagai data, dedup lintas feed, kategori kanal resmi, klasifikasi topik, feed
 * gagal (tetap 200), dan reader bersih tanpa penembus paywall.
 *
 * Semua pengambilan jaringan **disuntik** (`fetchImpl`) → deterministik, tanpa
 * jaringan nyata. Setiap tes memakai folder cache sementara sendiri.
 */
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import express from "express";
import request from "supertest";
import {
  createAmbilBerita,
  daftarFeed,
  type FeedTerdaftar,
  type HasilBerita,
} from "../src/konteks/berita/feed";
import { createKonteksRoutes } from "../src/routes/konteks";

// ---------------------------------------------------------------------------
// Fixture (bukan jaringan nyata)
// ---------------------------------------------------------------------------

const FEED_MEDIA: FeedTerdaftar = {
  nama: "Media Uji",
  url: "https://media-uji.example/rss",
  kategori: "media",
};
const FEED_RESMI: FeedTerdaftar = {
  nama: "Kanal Uji",
  url: "https://kanal-uji.example/feed",
  kategori: "kanal_resmi",
};
const FEED_GAGAL: FeedTerdaftar = {
  nama: "Feed Mati",
  url: "https://mati-uji.example/rss",
  kategori: "media",
};

const RSS_MEDIA = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>Media Uji</title>
    <link>https://media-uji.example/</link>
    <item>
      <title>Gempa M5,2 guncang Aceh</title>
      <link>https://media-uji.example/artikel/gempa-aceh</link>
      <guid isPermaLink="false">media-uji-1</guid>
      <pubDate>Mon, 10 Nov 2026 03:00:00 GMT</pubDate>
      <description><![CDATA[<p>Gempa berkekuatan 5,2 mengguncang Aceh dan tidak berpotensi tsunami.</p>]]></description>
    </item>
    <item>
      <title>Banjir rendam Jakarta Utara</title>
      <link>https://media-uji.example/artikel/banjir-jakut</link>
      <guid isPermaLink="false">media-uji-2</guid>
      <pubDate>Mon, 10 Nov 2026 02:00:00 GMT</pubDate>
      <description>Genangan setinggi satu meter dilaporkan di beberapa kelurahan.</description>
    </item>
  </channel>
</rss>`;

const ATOM_RESMI = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Kanal Uji</title>
  <id>tag:kanal-uji.example,2026</id>
  <entry>
    <title>Pemerintah tetapkan kebijakan baru</title>
    <id>tag:kanal-uji.example,2026:berita-1</id>
    <link rel="alternate" href="https://kanal-uji.example/berita/kebijakan-baru"/>
    <updated>2026-11-10T05:00:00Z</updated>
    <summary>Kementerian menetapkan kebijakan baru untuk mempercepat layanan publik.</summary>
  </entry>
</feed>`;

const HTML_ARTIKEL = `<html><head><title>Artikel uji</title></head><body>
  <article>
    <p>Isi penuh artikel uji ini cukup panjang sehingga melewati ambang minimum
    yang dipakai reader bersih untuk memutuskan bahwa isi penuh memang tersedia
    dan bukan halaman kosong atau halaman penghalang.</p>
    <p>Paragraf kedua menambah panjang teks bersih agar pemeriksaan ambang
    terpenuhi tanpa keraguan pada lingkungan uji ini.</p>
  </article>
</body></html>`;

interface Balasan {
  ok?: boolean;
  status?: number;
  text?: string;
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
      text: async () => b.text ?? "",
    } as unknown as Response;
  }) as unknown as typeof fetch;
  return { fn, dipanggil };
}

/** Peta bawaan: dua feed sehat + halaman artikel uji. */
const petaSehat = (url: string): Balasan => {
  if (url === FEED_MEDIA.url) return { text: RSS_MEDIA };
  if (url === FEED_RESMI.url) return { text: ATOM_RESMI };
  if (url.startsWith("https://media-uji.example/artikel/")) return { text: HTML_ARTIKEL };
  if (url.startsWith("https://kanal-uji.example/berita/")) return { text: HTML_ARTIKEL };
  return { ok: false, status: 404 };
};

const RSS_DENGAN_DUPLIKAT = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel><title>Kanal Uji</title>
  <item>
    <title>gempa m5,2 guncang aceh</title>
    <link>https://media-uji.example/artikel/gempa-aceh</link>
    <guid isPermaLink="false">media-uji-1</guid>
    <pubDate>Mon, 10 Nov 2026 03:00:00 GMT</pubDate>
    <description>Gempa berkekuatan 5,2 mengguncang Aceh.</description>
  </item>
</channel></rss>`;

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "berita-"));
  process.env.KONTEKS_CACHE_DIR = dir;
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
  delete process.env.KONTEKS_CACHE_DIR;
});

// --- 1 ---------------------------------------------------------------------
test("1. parsing RSS 2.0: judul/tautan/tanggal terbaca dari fixture", async () => {
  const { fn } = fetchPalsu(petaSehat);
  const { ambilBerita } = createAmbilBerita({
    fetchImpl: fn,
    daftarFeed: [FEED_MEDIA, FEED_RESMI],
    maksReader: 0, // tes ini hanya soal parsing feed
  });

  const hasil = await ambilBerita({ paksaSegar: true });

  const gempa = hasil.butir.find((b) => b.judul === "Gempa M5,2 guncang Aceh");
  expect(gempa).toBeDefined();
  expect(gempa!.tautan).toBe("https://media-uji.example/artikel/gempa-aceh");
  expect(gempa!.terbit_pada).toBe(new Date("Mon, 10 Nov 2026 03:00:00 GMT").toISOString());
  expect(gempa!.ringkasan).toContain("Gempa berkekuatan 5,2");
  expect(gempa!.sumber).toBe("Media Uji");
  expect(hasil.diambil_pada).toBeTruthy();

  // Batasan parser minimal WAJIB muncul di keterbatasan.
  expect(hasil.keterbatasan.join(" ")).toContain(
    "parser minimal buatan sendiri: hanya RSS 2.0 & Atom dasar",
  );
});

// --- 2 ---------------------------------------------------------------------
test("2. parsing Atom dasar: id & judul terbaca", async () => {
  const { fn } = fetchPalsu(petaSehat);
  const { ambilBerita } = createAmbilBerita({
    fetchImpl: fn,
    daftarFeed: [FEED_RESMI],
    maksReader: 0,
  });

  const hasil = await ambilBerita({ paksaSegar: true });

  const entry = hasil.butir.find((b) => b.judul === "Pemerintah tetapkan kebijakan baru");
  expect(entry).toBeDefined();
  expect(entry!.id).toContain("kanal-uji.example");
  expect(entry!.tautan).toBe("https://kanal-uji.example/berita/kebijakan-baru");
  expect(entry!.terbit_pada).toBe(new Date("2026-11-10T05:00:00Z").toISOString());
});

// --- 3 ---------------------------------------------------------------------
test("3. dedup lintas feed: item identik dari dua feed → satu butir", async () => {
  const { fn } = fetchPalsu((url) => {
    if (url === FEED_MEDIA.url) return { text: RSS_MEDIA };
    if (url === FEED_RESMI.url) return { text: RSS_DENGAN_DUPLIKAT };
    return { ok: false, status: 404 };
  });
  const { ambilBerita } = createAmbilBerita({
    fetchImpl: fn,
    daftarFeed: [FEED_MEDIA, FEED_RESMI],
    maksReader: 0,
  });

  const hasil = await ambilBerita({ paksaSegar: true });

  // "Gempa M5,2 guncang Aceh" muncul di kedua feed (guid & judul ternormalisasi sama)
  // sementara "Banjir rendam Jakarta Utara" hanya di satu feed → total 2 butir.
  expect(hasil.butir.length).toBe(2);
  const gempa = hasil.butir.filter((b) => /gempa/i.test(b.judul));
  expect(gempa.length).toBe(1);
  expect(new Set(hasil.butir.map((b) => b.id)).size).toBe(hasil.butir.length);
  expect(hasil.keterbatasan.join(" ")).toContain("dedup");
});

// --- 4 ---------------------------------------------------------------------
test("4. kategori kanal resmi: feed resmi → kategori kanal_resmi; daftar feed = data", async () => {
  // Daftar feed bawaan dibaca dari berkas data (feed.json), bukan dari kode.
  const bawa = daftarFeed();
  expect(bawa.length).toBeGreaterThanOrEqual(10);
  expect(bawa.some((f) => f.kategori === "kanal_resmi")).toBe(true);
  expect(bawa.some((f) => f.kategori === "media")).toBe(true);

  const { fn } = fetchPalsu(petaSehat);
  const { ambilBerita } = createAmbilBerita({
    fetchImpl: fn,
    daftarFeed: [FEED_RESMI], // daftar disuntik: sumber berubah tanpa mengubah kode
    maksReader: 0,
  });

  const hasil = await ambilBerita({ paksaSegar: true });

  expect(hasil.butir.length).toBeGreaterThan(0);
  expect(hasil.butir.every((b) => b.kategori === "kanal_resmi")).toBe(true);
  expect(hasil.butir[0]!.sumber).toBe("Kanal Uji");
});

// --- 5 ---------------------------------------------------------------------
test("5. klasifikasi topik: kata kunci gempa/banjir → topik bahaya", async () => {
  const rss = `<?xml version="1.0"?><rss version="2.0"><channel><title>Uji</title>
    <item><title>Gempa susulan terasa di Palu</title><link>https://media-uji.example/a/1</link>
      <guid>g1</guid><pubDate>Tue, 11 Nov 2026 01:00:00 GMT</pubDate><description>warga berhamburan</description></item>
    <item><title>Banjir merendam jalan utama Kalimantan</title><link>https://media-uji.example/a/2</link>
      <guid>g2</guid><pubDate>Tue, 11 Nov 2026 02:00:00 GMT</pubDate><description>akses warga terganggu</description></item>
    <item><title>Inflasi bulan ini turun tipis</title><link>https://media-uji.example/a/3</link>
      <guid>g3</guid><pubDate>Tue, 11 Nov 2026 03:00:00 GMT</pubDate><description>harga pangan melandai</description></item>
  </channel></rss>`;
  const { fn } = fetchPalsu((url) => (url === FEED_MEDIA.url ? { text: rss } : { ok: false, status: 404 }));
  const { ambilBerita } = createAmbilBerita({ fetchImpl: fn, daftarFeed: [FEED_MEDIA], maksReader: 0 });

  const hasil = await ambilBerita({ paksaSegar: true });
  const topik = (judul: string) => hasil.butir.find((b) => b.judul === judul)?.topik;

  expect(topik("Gempa susulan terasa di Palu")).toBe("bahaya");
  expect(topik("Banjir merendam jalan utama Kalimantan")).toBe("bahaya");
  expect(topik("Inflasi bulan ini turun tipis")).toBe("ekonomi");
});

// --- 6 ---------------------------------------------------------------------
test("6. feed gagal: feed lain tetap tampil + keterbatasan terisi (bukan 500)", async () => {
  const { fn } = fetchPalsu((url) => {
    if (url === FEED_GAGAL.url) return { galat: "jaringan mati" };
    return petaSehat(url);
  });
  const { ambilBerita } = createAmbilBerita({
    fetchImpl: fn,
    daftarFeed: [FEED_MEDIA, FEED_GAGAL, FEED_RESMI],
    maksReader: 0,
  });

  // Lewat endpoint: app minimal + sesi login palsu (tanpa DB pada tes seam ini).
  const app = express();
  app.use(express.json());
  app.use((req: any, _res: any, next: any) => {
    req.session = { userId: "uji" };
    next();
  });
  app.use("/api", createKonteksRoutes(undefined, undefined, ambilBerita));

  const res = await request(app).get("/api/konteks/berita?paksaSegar=true");

  expect(res.status).toBe(200); // bukan 500
  expect(res.headers["cache-control"]).toBe("no-store");
  // Antarmuka persis dokumen slice: hanya tiga kunci.
  expect(Object.keys(res.body).sort()).toEqual(["butir", "diambil_pada", "keterbatasan"]);
  const body = res.body as HasilBerita;
  expect(body.butir.length).toBeGreaterThan(0); // feed sehat tetap tampil
  expect(body.diambil_pada).toBeTruthy();
  const ket = body.keterbatasan.join(" ");
  expect(ket).toContain("Feed Mati");
  expect(ket).toContain("jaringan mati");
});

// --- 7 ---------------------------------------------------------------------
test("7. reader tanpa penembus paywall: respons diblokir → pakai ringkasan feed + keterbatasan", async () => {
  const rss = `<?xml version="1.0"?><rss version="2.0"><channel><title>Media Uji</title>
    <item><title>Artikel terkunci</title><link>https://media-uji.example/artikel/terkunci</link>
      <guid>r1</guid><pubDate>Tue, 11 Nov 2026 04:00:00 GMT</pubDate>
      <description>Ringkasan dari feed untuk artikel terkunci.</description></item>
    <item><title>Artikel di luar daftar</title><link>https://pihak-ketiga.example/proxy?url=x</link>
      <guid>r2</guid><pubDate>Tue, 11 Nov 2026 05:00:00 GMT</pubDate>
      <description>Ringkasan kedua.</description></item>
  </channel></rss>`;
  const { fn, dipanggil } = fetchPalsu((url) => {
    if (url === FEED_MEDIA.url) return { text: rss };
    // Halaman asli diblokir (paywall/bot-wall) — TIDAK boleh diakali.
    return { ok: false, status: 403 };
  });
  const { ambilBerita } = createAmbilBerita({ fetchImpl: fn, daftarFeed: [FEED_MEDIA] });

  const hasil = await ambilBerita({ paksaSegar: true });

  const terkunci = hasil.butir.find((b) => b.judul === "Artikel terkunci");
  expect(terkunci).toBeDefined();
  // Isi penuh diblokir → pakai ringkasan feed apa adanya.
  expect(terkunci!.ringkasan).toBe("Ringkasan dari feed untuk artikel terkunci.");

  const ket = hasil.keterbatasan.join(" ");
  expect(ket).toContain("reader bersih");
  expect(ket).toContain("diblokir (HTTP 403)");
  expect(ket).toContain("tanpa layanan penembus paywall");

  // Tidak ada panggilan ke host di luar daftar feed terkurasi (tanpa proxy/CORS pihak ketiga).
  expect(dipanggil.some((u) => u.includes("pihak-ketiga.example"))).toBe(false);
  expect(dipanggil.every((u) => u.includes("media-uji.example"))).toBe(true);
  expect(ket).toContain("di luar daftar feed terkurasi");
});

// --- 8 (S8) -----------------------------------------------------------------
/**
 * Daftar kanal resmi yang **berbukti hidup** pada uji jaringan nyata 2026-11-13
 * (lihat catatan_verifikasi & dikeluarkan di feed.json). Uji ini MENGUNCI daftar
 * supaya feed yang mati tidak masuk lagi diam-diam; keaktifan sesungguhnya
 * diperiksa di berkas terpisah `tests/konteks-jaringan-nyata.test.ts`
 * (dijalankan hanya bila KONTEKS_UJI_JARINGAN=1, tidak memblokir CI).
 */
const KANAL_RESMI_TERVERIFIKASI = new Set([
  "https://setkab.go.id/category/berita/feed/",
  "https://www.kemhan.go.id/feed/",
  "https://www.bulog.co.id/feed/",
]);

const HOST_KANAL_MATI = ["bmkg.go.id/berita", "menlhk.go.id", "bnpb.go.id", "komdigi.go.id"];

test("8. kanal resmi hanya yang terbukti hidup; feed mati BMKG/KLHK/BNPB/Komdigi tidak kembali", () => {
  const bawa = daftarFeed();
  const resmi = bawa.filter((f) => f.kategori === "kanal_resmi");
  const media = bawa.filter((f) => f.kategori === "media");

  expect(media.length).toBe(10); // seluruh entri media terbukti 200 dengan badan XML
  expect(resmi.length).toBeGreaterThan(0);
  // Hanya feed yang terbukti 200 application/rss+xml dengan <item> yang boleh ada.
  for (const f of resmi) {
    expect(KANAL_RESMI_TERVERIFIKASI.has(f.url)).toBe(true);
  }
  // Kanal resmi tidak boleh memakai halaman web biasa (bukan feed).
  expect(resmi.every((f) => !f.url.includes("/berita/?"))).toBe(true);

  // Host yang terbukti mati tidak boleh muncul sebagai sumber.
  const semua = JSON.stringify(bawa);
  for (const host of HOST_KANAL_MATI) expect(semua).not.toContain(host);
});
