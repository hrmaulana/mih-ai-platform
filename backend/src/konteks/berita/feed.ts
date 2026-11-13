/**
 * S4 Konteks Situasi — news wire.
 *
 * Yang dikerjakan modul ini:
 *  - membaca **daftar feed terkurasi** dari berkas data (`feed.json`, DATA bukan kode)
 *    dengan kategori `kanal_resmi` (kanal resmi pemerintah) dipisah dari `media`;
 *    daftar ini **hanya boleh memuat feed yang terbukti hidup** (HTTP 200 dengan
 *    butir) — feed yang mati dikeluarkan & dicatat di `feed.json`, dan keaktifan
 *    nyatanya diperiksa `tests/konteks-jaringan-nyata.test.ts` (dijalankan
 *    terpisah lewat `KONTEKS_UJI_JARINGAN=1`, tidak memblokir CI);
 *  - **parser RSS 2.0 & Atom minimal buatan sendiri** (tanpa dependensi baru) —
 *    karena itu kemampuannya terbatas dan batasannya **selalu** masuk `keterbatasan`;
 *  - **dedup lintas feed** memakai id stabil (guid/id/link ternormalisasi) + judul
 *    ternormalisasi, sehingga item sama dari dua feed menjadi satu butir;
 *  - **klasifikasi topik** berbasis kata kunci (bahaya/ekonomi/infrastruktur/
 *    pemerintahan/lain);
 *  - **reader bersih tanpa layanan penembus paywall/bot-wall**: isi artikel diambil
 *    langsung dari host daftar feed terkurasi, tag dibuang, disimpan sebagai teks.
 *    Bila isi penuh diblokir/tidak tersedia → **tidak** mengakali: dipakai
 *    ringkasan feed + catatan di `keterbatasan`.
 *
 * `ambilBerita` **tidak pernah melempar**: satu feed gagal hanya menambah
 * `keterbatasan`; feed lain tetap tampil.
 *
 * Batas reader: artikel hanya boleh diambil bila host-nya termasuk host pada
 * daftar feed terkurasi (allowlist). Tidak ada jalan ke proxy/CORS pihak ketiga.
 */
import { readFileSync } from "node:fs";
import { bacaCache, tulisCache } from "../cache";

// ---------------------------------------------------------------------------
// Antarmuka yang ditetapkan dokumen slice (harus persis ini)
// ---------------------------------------------------------------------------

export interface ArtikelBerita {
  id: string; // kunci dedup stabil
  judul: string;
  tautan: string;
  sumber: string; // nama media/kanal
  kategori: "kanal_resmi" | "media";
  topik: "bahaya" | "ekonomi" | "infrastruktur" | "pemerintahan" | "lain";
  terbit_pada: string | null;
  ringkasan: string | null;
}

export interface HasilBerita {
  diambil_pada: string;
  butir: ArtikelBerita[];
  keterbatasan: string[];
}

// ---------------------------------------------------------------------------
// Daftar feed sebagai data
// ---------------------------------------------------------------------------

export type KategoriFeed = ArtikelBerita["kategori"];

export interface FeedTerdaftar {
  nama: string;
  url: string;
  kategori: KategoriFeed;
}

const BERKAS_FEED = new URL("./feed.json", import.meta.url);

/**
 * Baca daftar feed dari berkas data. Dibaca **saat panggilan** (bukan saat impor)
 * sehingga menyunting `feed.json` langsung mengubah sumber tanpa menyentuh kode.
 * Baris tak lengkap/berkategori tak dikenal dibuang (tidak melempar).
 */
export function daftarFeed(): FeedTerdaftar[] {
  const mentah = JSON.parse(readFileSync(BERKAS_FEED, "utf8")) as {
    feed?: Array<{ nama?: unknown; url?: unknown; kategori?: unknown }>;
  };
  const daftar = Array.isArray(mentah.feed) ? mentah.feed : [];
  const hasil: FeedTerdaftar[] = [];
  for (const f of daftar) {
    const nama = typeof f?.nama === "string" ? f.nama.trim() : "";
    const url = typeof f?.url === "string" ? f.url.trim() : "";
    const kategori = f?.kategori;
    if (!nama || !url) continue;
    if (kategori !== "kanal_resmi" && kategori !== "media") continue;
    hasil.push({ nama, url, kategori });
  }
  return hasil;
}

// ---------------------------------------------------------------------------
// Parser RSS 2.0 / Atom minimal buatan sendiri
// ---------------------------------------------------------------------------

/** Batasan parser — mengikat, wajib selalu ada di `keterbatasan`. */
const BATAS_PARSER =
  "parser minimal buatan sendiri: hanya RSS 2.0 & Atom dasar (tanpa RSS 1.0/RDF, namespace lanjutan, XML rusak, atau penggabungan feed)";

/** Batasan reader — mengikat: tidak ada penembus paywall. */
const BATAS_READER =
  "reader bersih tanpa layanan penembus paywall/bot-wall; bila isi penuh diblokir, dipakai ringkasan feed";

const KUNCI_CACHE_BERITA = "berita-feed";
const TTL_BAWAAN_DETIK = 15 * 60; // 15 menit
const MAKS_ITEM_PER_FEED = 12;
const MAKS_BUTIR = 60;
const MAKS_READER = 15; // batas jumlah artikel yang diambil penuh per penyegaran
const PANJANG_RINGKASAN = 400;
const PANJANG_ISI_PENUH = 1500;
const AMBANG_ISI_PENUH = 200;
const TIMEOUT_MS = 15_000;

function pesanGalat(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Buka CDATA, dekode entitas dasar, buang tag, rapikan spasi. */
function bersihkanTeks(mentah: string): string {
  return mentah
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&#x2F;/gi, "/")
    .replace(/&#(\d+);/g, (_m, d: string) => String.fromCodePoint(Number(d)))
    .replace(/\s+/g, " ")
    .trim();
}

/** Ambil seluruh blok `<tag ...>...</tag>` (dalam, tanpa tag pembungkus). */
function potongBlok(xml: string, tag: string): string[] {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, "gi");
  const hasil: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) hasil.push(m[1]);
  return hasil;
}

/** Isi teks tag pertama di dalam sebuah blok (CDATA & entitas didekode). */
function isiTag(blok: string, tag: string): string | null {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, "i");
  const m = re.exec(blok);
  if (!m) return null;
  const teks = bersihkanTeks(m[1]);
  return teks.length > 0 ? teks : null;
}

/** Atom: tautan dari `<link href>` (utamakan rel="alternate"). */
function tautanAtom(blok: string): string | null {
  const re = /<link\b([^>]*?)\/?>/gi;
  let kandidat: string | null = null;
  let m: RegExpExecArray | null;
  while ((m = re.exec(blok)) !== null) {
    const attr = m[1];
    const href = attr.match(/\bhref="([^"]*)"/i)?.[1]?.trim();
    if (!href) continue;
    const rel = attr.match(/\brel="([^"]*)"/i)?.[1]?.toLowerCase();
    if (rel === "alternate") return href;
    if (!rel && !kandidat) kandidat = href;
  }
  return kandidat;
}

function waktuISO(mentah: string | null): string | null {
  if (!mentah) return null;
  const t = Date.parse(mentah);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

interface ButirFeed {
  id: string;
  judul: string;
  tautan: string;
  terbit_pada: string | null;
  ringkasan: string | null;
}

/** Parser RSS 2.0 minimal: `<item>` → guid/link/title/pubDate/description. */
export function parseRSS2(xml: string): ButirFeed[] {
  const butir: ButirFeed[] = [];
  for (const blok of potongBlok(xml, "item")) {
    const judul = isiTag(blok, "title") ?? "(tanpa judul)";
    const tautan = isiTag(blok, "link") ?? "";
    const guid = isiTag(blok, "guid");
    const deskripsi = isiTag(blok, "description");
    if (!tautan && !guid) continue;
    butir.push({
      id: guid ?? tautan,
      judul,
      tautan,
      terbit_pada: waktuISO(isiTag(blok, "pubDate") ?? isiTag(blok, "dc:date")),
      ringkasan: deskripsi,
    });
  }
  return butir;
}

/** Parser Atom dasar: `<entry>` → id/title/link/published|updated/summary|content. */
export function parseAtom(xml: string): ButirFeed[] {
  const butir: ButirFeed[] = [];
  for (const blok of potongBlok(xml, "entry")) {
    const judul = isiTag(blok, "title") ?? "(tanpa judul)";
    const tautan = tautanAtom(blok) ?? "";
    const id = isiTag(blok, "id");
    if (!tautan && !id) continue;
    butir.push({
      id: id ?? tautan,
      judul,
      tautan,
      terbit_pada: waktuISO(isiTag(blok, "published") ?? isiTag(blok, "updated")),
      ringkasan: isiTag(blok, "summary") ?? isiTag(blok, "content"),
    });
  }
  return butir;
}

/** Deteksi varian lalu parse. Ini batas kemampuan parser (RSS 2.0 & Atom saja). */
export function parseFeed(xml: string): ButirFeed[] {
  if (/<entry\b/i.test(xml)) return parseAtom(xml);
  if (/<item\b/i.test(xml)) return parseRSS2(xml);
  return [];
}

// ---------------------------------------------------------------------------
// Dedup & klasifikasi topik
// ---------------------------------------------------------------------------

/** Normalisasi id stabil: tanpa fragmen, tanpa garis miring akhir, huruf kecil. */
function normalisasiId(mentah: string): string {
  return mentah.trim().toLowerCase().replace(/#.*$/, "").replace(/\/+$/, "");
}

/** Normalisasi judul: hanya huruf/angka, spasi tunggal. */
function normalisasiJudul(mentah: string): string {
  return mentah
    .toLowerCase()
    .replace(/[^a-z0-9À-ÿ]+/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const KATA_KUNCI: Array<{ topik: ArtikelBerita["topik"]; kata: string[] }> = [
  {
    topik: "bahaya",
    kata: [
      "gempa", "banjir", "banjir bandang", "longsor", "tanah longsor", "tsunami", "erupsi",
      "letusan", "gunung meletus", "cuaca ekstrem", "angin kencang", "puting beliung",
      "karhutla", "kebakaran hutan", "kekeringan", "abrasi", "rob", "gelombang tinggi",
      "peringatan dini", "siaga darurat", "evakuasi", "korban jiwa", "bmkg", "bnpb",
    ],
  },
  {
    topik: "ekonomi",
    kata: [
      "ekonomi", "inflasi", "deflasi", "harga", "rupiah", "kurs", "pajak", "ekspor", "impor",
      "investasi", "apbn", "anggaran", "bank", "ihsg", "saham", "umkm", "subsidi", "bbm",
      "pertumbuhan ekonomi", "produk domestik bruto", "pdb", "daya beli", "pasar",
    ],
  },
  {
    topik: "infrastruktur",
    kata: [
      "infrastruktur", "jalan", "jembatan", "tol", "pelabuhan", "bandara", "kereta",
      "mrt", "lrt", "bendungan", "irigasi", "proyek", "konstruksi", "gedung", "listrik",
      "jaringan", "pembangkit", "jalan nasional", "terminal", "rel",
    ],
  },
  {
    topik: "pemerintahan",
    kata: [
      "presiden", "wakil presiden", "menteri", "kementerian", "dpr", "dprd", "pemerintah",
      "pemprov", "kebijakan", "regulasi", "undang-undang", "peraturan", "pemilu", "gubernur",
      "bupati", "walikota", "asn", "rapat terbatas", "setkab", "instruksi presiden",
    ],
  },
];

/** Klasifikasi topik berbasis kata kunci (urutan prioritas: bahaya lebih dulu). */
export function klasifikasiTopik(judul: string, ringkasan: string | null): ArtikelBerita["topik"] {
  const teks = ` ${(judul + " " + (ringkasan ?? "")).toLowerCase()} `;
  for (const { topik, kata } of KATA_KUNCI) {
    if (kata.some((k) => teks.includes(k))) return topik;
  }
  return "lain";
}

// ---------------------------------------------------------------------------
// Pabrik (dependency injection untuk tes — tanpa jaringan nyata)
// ---------------------------------------------------------------------------

export interface OpsiBerita {
  /** Fungsi fetch yang dapat disuntik (tes deterministik). */
  fetchImpl?: typeof fetch;
  /** Daftar feed pengganti (bawaan: berkas data `feed.json`). */
  daftarFeed?: FeedTerdaftar[];
  ttlDetik?: number;
  maksItemPerFeed?: number;
  /** Batas jumlah artikel yang diambil penuh oleh reader. */
  maksReader?: number;
}

function hostDari(url: string): string | null {
  try {
    return new URL(url).host.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * Domain dasar = dua label terakhir (mis. `rss.tempo.co` → `tempo.co`).
 * Dipakai untuk mengizinkan halaman artikel di subdomain media yang sama
 * (mis. `nasional.tempo.co`) tanpa membuka pintu ke host pihak ketiga lain.
 */
function domainDasar(host: string): string {
  const label = host.toLowerCase().split(".").filter(Boolean);
  return label.length <= 2 ? label.join(".") : label.slice(-2).join(".");
}

export function createAmbilBerita(opsi: OpsiBerita = {}) {
  const fetchImpl = opsi.fetchImpl ?? globalThis.fetch;
  const ttlDetik = opsi.ttlDetik ?? TTL_BAWAAN_DETIK;
  const maksItemPerFeed = opsi.maksItemPerFeed ?? MAKS_ITEM_PER_FEED;
  const maksReader = opsi.maksReader ?? MAKS_READER;

  async function ambilBerita(opsiPanggil: { paksaSegar?: boolean } = {}): Promise<HasilBerita> {
    // 1) Cache berkas — bila masih segar dan tidak dipaksa segar.
    if (!opsiPanggil.paksaSegar) {
      const tersimpan = await bacaCache(KUNCI_CACHE_BERITA);
      if (tersimpan) return tersimpan.isi as HasilBerita;
    }

    const feed = opsi.daftarFeed ?? daftarFeed();
    const keterbatasan: string[] = [BATAS_PARSER];
    const terkumpul: Array<{ butir: ButirFeed; feed: FeedTerdaftar }> = [];
    let adaSukses = false;

    // 2) Ambil & parse tiap feed. Satu feed gagal tidak menghentikan yang lain.
    for (const f of feed) {
      try {
        const resp = await fetchImpl(f.url, {
          headers: { accept: "application/rss+xml, application/atom+xml, application/xml, text/xml, */*" },
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const xml = await resp.text();
        const butir = parseFeed(xml).slice(0, maksItemPerFeed);
        if (butir.length === 0) {
          keterbatasan.push(`feed ${f.nama} tidak menghasilkan butir (format tak dikenali/parser minimal)`);
          adaSukses = true; // feed terjangkau walau tak ada butir
          continue;
        }
        for (const b of butir) terkumpul.push({ butir: b, feed: f });
        adaSukses = true;
      } catch (err) {
        keterbatasan.push(`feed ${f.nama} gagal: ${pesanGalat(err)}`);
      }
    }

    // 3) Dedup lintas feed: kunci id stabil (guid/link ternormalisasi) + judul ternormalisasi.
    const lewatId = new Map<string, number>();
    const lewatJudul = new Map<string, number>();
    const unik: ButirFeed[] = [];
    const sumberUnik: FeedTerdaftar[] = [];
    let jumlahDuplikat = 0;

    for (const { butir, feed: f } of terkumpul) {
      const kid = normalisasiId(butir.id || butir.tautan);
      const kjudul = normalisasiJudul(butir.judul);
      if ((kid && lewatId.has(kid)) || (kjudul && lewatJudul.has(kjudul))) {
        jumlahDuplikat++;
        continue;
      }
      if (kid) lewatId.set(kid, unik.length);
      if (kjudul) lewatJudul.set(kjudul, unik.length);
      unik.push(butir);
      sumberUnik.push(f);
    }

    // 4) Susun butir (kategori + topik), lalu urutkan terbaru dulu (tanpa tanggal di akhir).
    const butir: ArtikelBerita[] = unik.map((b, i) => {
      const ringkasanFeed = b.ringkasan ? b.ringkasan.slice(0, PANJANG_RINGKASAN) : null;
      return {
        id: normalisasiId(b.id || b.tautan),
        judul: b.judul.trim(),
        tautan: b.tautan.trim(),
        sumber: sumberUnik[i]!.nama,
        kategori: sumberUnik[i]!.kategori,
        topik: klasifikasiTopik(b.judul, ringkasanFeed),
        terbit_pada: b.terbit_pada,
        ringkasan: ringkasanFeed,
      };
    });

    butir.sort((a, b) => {
      const wa = a.terbit_pada ? Date.parse(a.terbit_pada) : 0;
      const wb = b.terbit_pada ? Date.parse(b.terbit_pada) : 0;
      return wb - wa;
    });
    const jumlahSebelumPotong = butir.length;
    if (butir.length > MAKS_BUTIR) {
      butir.length = MAKS_BUTIR;
      keterbatasan.push(
        `butir dipotong ke ${MAKS_BUTIR} terbaru (${jumlahSebelumPotong} butir unik terkumpul)`,
      );
    }

    // 5) Reader bersih — hanya untuk domain daftar feed terkurasi (allowlist),
    //    tanpa layanan pihak ketiga, tanpa penembus paywall.
    const domainDiizinkan = new Set(
      feed.map((f) => hostDari(f.url)).filter((h): h is string => !!h).map(domainDasar),
    );

    const sasaran = butir.slice(0, Math.min(maksReader, butir.length));
    const hasilBaca = await Promise.all(
      sasaran.map(async (a) => {
        const host = hostDari(a.tautan);
        if (!host || !domainDiizinkan.has(domainDasar(host))) {
          return { a, catatan: `host di luar daftar feed terkurasi ditolak (${host ?? "tak diketahui"})` };
        }
        try {
          const resp = await fetchImpl(a.tautan, {
            headers: {
              accept: "text/html,application/xhtml+xml",
              "user-agent": "MIH-KonteksSituasi/1.0 (+reader bersih; tanpa penembus paywall)",
            },
            signal: AbortSignal.timeout(TIMEOUT_MS),
          });
          if (!resp.ok) return { a, catatan: `isi penuh diblokir (HTTP ${resp.status})` };
          const teks = bersihkanTeks(await resp.text());
          if (teks.length < AMBANG_ISI_PENUH) return { a, catatan: "isi penuh tidak tersedia" };
          a.ringkasan = teks.slice(0, PANJANG_ISI_PENUH);
          return { a, catatan: null };
        } catch (err) {
          return { a, catatan: `pengambilan isi gagal: ${pesanGalat(err)}` };
        }
      }),
    );

    const catatanReader: string[] = [];
    for (const { catatan } of hasilBaca) {
      if (catatan && !catatanReader.includes(catatan)) catatanReader.push(catatan);
    }
    const pakaiRingkasan = hasilBaca.filter((h) => h.catatan).length;
    if (pakaiRingkasan > 0) {
      keterbatasan.push(
        `reader bersih: ${pakaiRingkasan} dari ${sasaran.length} butir memakai ringkasan feed karena isi penuh diblokir/tidak tersedia (${catatanReader.join("; ")})`,
      );
    }
    if (butir.length > sasaran.length) {
      keterbatasan.push(
        `reader dijalankan untuk ${sasaran.length} butir teratas; sisanya memakai ringkasan feed`,
      );
    }
    if (jumlahDuplikat > 0) {
      keterbatasan.push(`dedup: ${jumlahDuplikat} butir duplikat lintas feed dibuang`);
    }
    if (feed.length === 0) {
      keterbatasan.push("daftar feed kosong: tidak ada sumber berita");
    }

    const hasil: HasilBerita = {
      diambil_pada: new Date().toISOString(),
      butir,
      keterbatasan: [...keterbatasan, BATAS_READER],
    };

    // Simpan hanya bila ada feed yang terjangkau — jangan kunci kegagalan total.
    if (adaSukses) {
      await tulisCache(KUNCI_CACHE_BERITA, hasil, ttlDetik);
    }
    return hasil;
  }

  return { ambilBerita };
}

/** Instans bawaan (memakai `globalThis.fetch`) untuk route produksi. */
const beritaBawaan = createAmbilBerita();

export const ambilBerita = (opsi?: { paksaSegar?: boolean }): Promise<HasilBerita> =>
  beritaBawaan.ambilBerita(opsi);
