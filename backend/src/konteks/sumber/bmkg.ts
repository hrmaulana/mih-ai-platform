/**
 * Sumber bahaya resmi (BMKG) untuk fitur Konteks Situasi — S1 (diperbaiki di S8).
 *
 * Sumber lapisan ini **wajib resmi/publik**. Yang dipakai:
 *  - Gempa terkini: `data.bmkg.go.id/DataMKG/TEWS/autogempa.json` (kejadian terakhir)
 *    + `.../gempaterkini.json` (daftar terkini). Terverifikasi dapat dijangkau.
 *  - Peringatan cuaca: **Nowcasting BMKG**
 *    (`www.bmkg.go.id/peringatan-dini/curah-hujan/nowcasting`).
 *
 * **Diagnosa S8 (uji jaringan nyata 2026-11-13).** Endpoint DigitalForecast XML
 * lama (`data.bmkg.go.id/DataMKG/MEWS/DigitalForecast/DigitalForecast-Indonesia.xml`)
 * sudah **MATI**: ia menjawab `HTTP 301 → https://data.bmkg.go.id/` dan badan
 * akhirnya adalah HTML beranda (26.034 byte), bukan XML. Mengikuti pengalihan
 * karena itu justru memberi halaman beranda. Pengganti resmi yang benar-benar
 * hidup adalah halaman Nowcasting BMKG, yang menyisipkan muatan JSON
 * (`<script id="__NUXT_DATA__">`, format *devalue*) berisi daftar provinsi
 * dengan peringatan dini aktif; tiap halaman provinsi memuat `description`
 * panjang (isyarat ekstrem seperti "lebat"/"angin kencang").
 *
 * Modul tetap menerima bentuk XML DigitalForecast (bila suatu saat hidup lagi
 * atau bila URL ditimpa lewat `KONTEKS_BMKG_CUACA_URL`).
 *
 * Yang disembunyikan di dalam modul ini: URL & bentuk mentah BMKG, normalisasi
 * magnitudo/koordinat/waktu-zona, TTL, penanganan galat jaringan, dan lokasi
 * folder cache.
 *
 * `ambilBahaya` **tidak pernah melempar** ke pemanggil: kegagalan sumber
 * dilaporkan lewat `keterbatasan` dengan `butir` sebagian/kosong.
 */
import { bacaCache, tulisCache } from "../cache";

export interface ButirBahaya {
  id: string;
  jenis: "gempa" | "peringatan_cuaca";
  /** ISO 8601 */
  waktu: string;
  wilayah: string;
  keterangan: string;
  magnitudo?: number;
  koordinat?: { lat: number; lon: number };
}

export interface HasilBahaya {
  /** Label untuk UI, mis. "BMKG — gempa terkini" */
  sumber: string;
  /** ISO 8601 — waktu data benar-benar diambil dari sumber */
  diambil_pada: string;
  butir: ButirBahaya[];
  /** Diisi bila sumber tidak lengkap / tidak dapat dijangkau */
  keterbatasan: string[];
}

/** Kunci entri cache berkas untuk hasil gabungan lapisan bahaya. */
export const KUNCI_CACHE_BAHAYA = "bmkg-bahaya";

const TTL_BAWAAN_DETIK = 24 * 60 * 60; // 24 jam
const TIMEOUT_MS = 20_000;
const URL_GEMPA_AUTO = "https://data.bmkg.go.id/DataMKG/TEWS/autogempa.json";
const URL_GEMPA_TERKINI = "https://data.bmkg.go.id/DataMKG/TEWS/gempaterkini.json";

/** URL bawaan peringatan cuaca — halaman Nowcasting BMKG (sumber hidup sejak S8). */
const URL_CUACA_BAWAAN =
  "https://www.bmkg.go.id/peringatan-dini/curah-hujan/nowcasting";

/**
 * Endpoint DigitalForecast XML lama. Terbukti **MATI** pada uji jaringan nyata
 * 2026-11-13: seluruh berkas per provinsi menjawab `HTTP 301` ke beranda
 * (`https://data.bmkg.go.id/`) yang badannya HTML, bukan XML. Diekspor sebagai
 * rujukan agar tidak dipakai lagi tanpa sadar.
 */
export const URL_CUACA_XML_MATI =
  "https://data.bmkg.go.id/DataMKG/MEWS/DigitalForecast/DigitalForecast-Indonesia.xml";

/** Batas panjang keterangan peringatan cuaca (isi BMKG bisa sangat panjang). */
const PANJANG_KETERANGAN = 800;
/** Batas jumlah halaman detail provinsi yang diambil per penyegaran. */
const MAKS_HALAMAN_PROVINSI = 25;

export interface OpsiSumberBahaya {
  /** Fungsi fetch yang dapat disuntik (tes deterministik, tanpa jaringan nyata). */
  fetchImpl?: typeof fetch;
  ttlDetik?: number;
  /** Timpa URL peringatan cuaca (mis. bila ada sumber resmi lain yang hidup). */
  urlCuaca?: string;
}

// ---------------------------------------------------------------------------
// Normalisasi gempa
// ---------------------------------------------------------------------------

function nomorSehat(nilai: unknown): number | undefined {
  const n = Number(String(nilai ?? "").replace(",", "."));
  return Number.isFinite(n) ? n : undefined;
}

/** "4.15,97.49" → { lat, lon } */
function parseKoordinat(koord: unknown): { lat: number; lon: number } | undefined {
  const cocok = String(koord ?? "").match(/(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/);
  if (!cocok) return undefined;
  const lat = nomorSehat(cocok[1]);
  const lon = nomorSehat(cocok[2]);
  if (lat === undefined || lon === undefined) return undefined;
  return { lat, lon };
}

function butirGempa(gempa: Record<string, unknown>): ButirBahaya {
  const waktuMentah = String(gempa.DateTime ?? "");
  const waktu = Number.isFinite(Date.parse(waktuMentah)) ? waktuMentah : new Date().toISOString();
  const magnitudo = nomorSehat(gempa.Magnitude);
  const keterangan = [
    magnitudo !== undefined ? `Magnitudo ${magnitudo}` : "",
    gempa.Kedalaman ? `kedalaman ${String(gempa.Kedalaman)}` : "",
    gempa.Potensi ? String(gempa.Potensi) : "",
  ]
    .filter(Boolean)
    .join(" · ");

  return {
    id: `gempa-${gempa.DateTime ?? gempa.Tanggal ?? waktu}-${gempa.Coordinates ?? ""}`,
    jenis: "gempa",
    waktu,
    wilayah: String(gempa.Wilayah ?? "").trim(),
    keterangan,
    magnitudo,
    koordinat: parseKoordinat(gempa.Coordinates),
  };
}

/** Terima `{ Infogempa: { gempa: objek | array } }` — autogempa.json & gempaterkini.json. */
function normalisasiGempa(mentah: unknown): ButirBahaya[] {
  const gempa = (mentah as { Infogempa?: { gempa?: unknown } } | null)?.Infogempa?.gempa;
  if (!gempa) return [];
  const daftar = Array.isArray(gempa) ? gempa : [gempa];
  return daftar
    .filter((g): g is Record<string, unknown> => !!g && typeof g === "object")
    .map(butirGempa);
}

// ---------------------------------------------------------------------------
// Normalisasi peringatan cuaca — bentuk lama: DigitalForecast BMKG (XML)
// ---------------------------------------------------------------------------

/**
 * Ambil parameter `<parameter id="warning">` di dalam tiap `<area>` DigitalForecast.
 * Bentuk ini **tidak lagi hidup** (lihat catatan modul); dipertahankan untuk URL
 * yang ditimpa / bila endpoint pulih, dan tetap diuji dengan fixture.
 */
function normalisasiPeringatanCuacaXml(xml: string): ButirBahaya[] {
  const butir: ButirBahaya[] = [];
  const areaRe = /<area\b([^>]*)>([\s\S]*?)<\/area>/gi;
  let area: RegExpExecArray | null;
  let urutan = 0;

  while ((area = areaRe.exec(xml)) !== null) {
    const atributArea = area[1];
    const isiArea = area[2];
    const wilayah =
      atributArea.match(/\bdescription="([^"]*)"/i)?.[1]?.trim() ??
      atributArea.match(/\bid="([^"]*)"/i)?.[1]?.trim() ??
      "";
    const idArea = atributArea.match(/\bid="([^"]*)"/i)?.[1]?.trim() ?? "";

    const warningRe = /<parameter\b[^>]*\bid="warning"[^>]*>([\s\S]*?)<\/parameter>/gi;
    let warning: RegExpExecArray | null;
    while ((warning = warningRe.exec(isiArea)) !== null) {
      const blok = warning[1];
      const waktu = blok.match(/\bdatetime="([^"]*)"/i)?.[1] ?? "";
      const nilaiRe = /<value\b[^>]*>([\s\S]*?)<\/value>/gi;
      let nilai: RegExpExecArray | null;
      while ((nilai = nilaiRe.exec(blok)) !== null) {
        const teks = nilai[1].replace(/<[^>]*>/g, "").trim();
        if (!teks) continue;
        urutan++;
        butir.push({
          id: `cuaca-xml-${idArea || wilayah || "tanpa-area"}-${urutan}`,
          jenis: "peringatan_cuaca",
          waktu: Number.isFinite(Date.parse(waktu)) ? waktu : new Date().toISOString(),
          wilayah: wilayah,
          keterangan: teks,
        });
      }
    }
  }
  return butir;
}

// ---------------------------------------------------------------------------
// Normalisasi peringatan cuaca — bentuk hidup: halaman Nowcasting BMKG
// ---------------------------------------------------------------------------

/**
 * Penyelesai rujukan indeks format *devalue* yang dipakai Nuxt pada
 * `<script id="__NUXT_DATA__">`: nilai berupa angka = indeks ke larik akar.
 */
function buatResolusi(akar: unknown): (nilai: unknown) => unknown {
  const arr = Array.isArray(akar) ? (akar as unknown[]) : [];
  const memo = new Map<number, unknown>();
  const resolusi = (nilai: unknown): unknown => {
    if (typeof nilai === "number" && Number.isInteger(nilai) && nilai >= 0 && nilai < arr.length) {
      if (memo.has(nilai)) return memo.get(nilai);
      memo.set(nilai, null); // penjaga siklus
      const v = resolusi(arr[nilai]);
      memo.set(nilai, v);
      return v;
    }
    if (Array.isArray(nilai)) return nilai.map(resolusi);
    if (nilai && typeof nilai === "object") {
      const o: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(nilai as Record<string, unknown>)) o[k] = resolusi(v);
      return o;
    }
    return nilai;
  };
  return resolusi;
}

/** Ambil muatan JSON `__NUXT_DATA__` dari HTML halaman Nowcasting. */
function ambilPayloadNuxt(html: string): unknown | null {
  const m = html.match(/<script[^>]*\bid="__NUXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i);
  if (!m) return null;
  try {
    return JSON.parse(m[1]) as unknown;
  } catch {
    return null;
  }
}

const ZONA_WAKTU: Record<string, string> = { WIB: "+07:00", WITA: "+08:00", WIT: "+09:00" };

/** "2026-11-13T20:02:00" + "WIB" → ISO 8601 UTC. */
function waktuDariLokal(lokal: unknown, zona: unknown): string {
  const teks = typeof lokal === "string" ? lokal.trim() : "";
  const offset = ZONA_WAKTU[String(zona ?? "").trim().toUpperCase()] ?? "+07:00";
  const punyaZona = /(?:z|[+-]\d{2}:?\d{2})$/i.test(teks);
  const t = Date.parse(teks ? (punyaZona ? teks : `${teks}${offset}`) : "");
  return Number.isFinite(t) ? new Date(t).toISOString() : new Date().toISOString();
}

interface PeringatanMentah {
  wilayah: string;
  keterangan: string;
  waktu: string;
  /** true bila keterangan berasal dari `description`/`text` halaman detail. */
  detail: boolean;
}

/**
 * Kumpulkan objek peringatan dari muatan devalue: objek yang memuat `headline`
 * dan `issued_local_datetime` (halaman index memuat wilayah+tanggal; halaman
 * provinsi memuat tambahan `description`/`text`).
 */
function kumpulkanPeringatan(payload: unknown): PeringatanMentah[] {
  if (!Array.isArray(payload)) return [];
  const resolusi = buatResolusi(payload);
  const hasil: PeringatanMentah[] = [];
  for (const item of payload as unknown[]) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const o = item as Record<string, unknown>;
    if (!("headline" in o) || !("issued_local_datetime" in o)) continue;
    const headline = resolusi(o.headline);
    const issued = resolusi(o.issued_local_datetime);
    if (typeof headline !== "string" || typeof issued !== "string" || !headline.trim()) continue;
    const panjang = "description" in o ? resolusi(o.description) : "text" in o ? resolusi(o.text) : null;
    const wilayah =
      headline.replace(/^peringatan\s+dini\s+cuaca\s+/i, "").trim() || headline.trim();
    const keterangan = (typeof panjang === "string" && panjang.trim() ? panjang : headline).trim();
    hasil.push({
      wilayah,
      keterangan: keterangan.slice(0, PANJANG_KETERANGAN),
      waktu: waktuDariLokal(issued, resolusi(o.time_zone)),
      detail: keterangan !== headline.trim(),
    });
  }
  return hasil;
}

/** Tautan halaman detail provinsi yang tercantum di halaman index Nowcasting. */
function tautanProvinsi(html: string, basis: string): string[] {
  const set = new Set<string>();
  const re = /href="([^"]*\/peringatan-dini\/curah-hujan\/nowcasting\/\d+[^"]*)"/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    try {
      set.add(new URL(m[1], basis).toString());
    } catch {
      // tautan relatif rusak — abaikan, bukan kegagalan sumber
    }
  }
  return [...set];
}

// ---------------------------------------------------------------------------
// Pabrik sumber (dependency injection untuk tes)
// ---------------------------------------------------------------------------

function pesanGalat(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export function createSumberBahaya(opsi: OpsiSumberBahaya = {}) {
  const fetchImpl = opsi.fetchImpl ?? globalThis.fetch;
  const ttlDetik = opsi.ttlDetik ?? TTL_BAWAAN_DETIK;
  const urlCuaca = opsi.urlCuaca ?? process.env.KONTEKS_BMKG_CUACA_URL ?? URL_CUACA_BAWAAN;

  async function ambilJson(url: string): Promise<unknown> {
    const resp = await fetchImpl(url, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return resp.json();
  }

  async function ambilTeks(url: string): Promise<string> {
    const resp = await fetchImpl(url, {
      headers: { accept: "application/xml,text/xml,text/html,*/*" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return resp.text();
  }

  /**
   * Ambil peringatan dari halaman index Nowcasting: baca daftar provinsi aktif,
   * lalu buka halaman detail tiap provinsi untuk memperoleh `description`
   * (keterangan panjang). Bila halaman detail gagal dibaca, dipakai headline.
   */
  async function ambilPeringatanNowcasting(
    html: string,
    basis: string,
  ): Promise<{ butir: PeringatanMentah[]; catatan: string[] }> {
    const catatan: string[] = [];
    const dariIndex = kumpulkanPeringatan(ambilPayloadNuxt(html));
    const tautan = tautanProvinsi(html, basis).slice(0, MAKS_HALAMAN_PROVINSI);

    let gagal = 0;
    const hasilHalaman = await Promise.all(
      tautan.map(async (u) => {
        try {
          const halaman = await ambilTeks(u);
          return kumpulkanPeringatan(ambilPayloadNuxt(halaman));
        } catch {
          gagal++;
          return [] as PeringatanMentah[];
        }
      }),
    );

    // Satu provinsi = satu peringatan aktif (paling baru); keterangan halaman
    // detail (description panjang) menang atas headline index.
    const peta = new Map<string, PeringatanMentah>();
    const tambah = (p: PeringatanMentah) => {
      const k = p.wilayah.toLowerCase();
      const ada = peta.get(k);
      if (
        !ada ||
        (p.detail && !ada.detail) ||
        (p.detail === ada.detail && Date.parse(p.waktu) > Date.parse(ada.waktu))
      ) {
        peta.set(k, p);
      }
    };
    for (const p of dariIndex) tambah(p);
    for (const daftar of hasilHalaman) for (const p of daftar) tambah(p);

    if (tautan.length === 0 && dariIndex.length > 0) {
      catatan.push(
        "peringatan cuaca BMKG (nowcasting): halaman index tidak memuat tautan detail provinsi — dipakai headline index",
      );
    }
    if (gagal > 0) {
      catatan.push(
        `peringatan cuaca BMKG (nowcasting): ${gagal} dari ${tautan.length} halaman detail provinsi gagal dibaca (dipakai headline index bila ada)`,
      );
    }
    return { butir: [...peta.values()], catatan };
  }

  async function ambilBahaya(opsiPanggil: { paksaSegar?: boolean } = {}): Promise<HasilBahaya> {
    // 1) Cache — dipakai bila masih segar dan tidak dipaksa segar.
    if (!opsiPanggil.paksaSegar) {
      const tersimpan = await bacaCache(KUNCI_CACHE_BAHAYA);
      if (tersimpan) return tersimpan.isi as HasilBahaya;
    }

    const keterbatasan: string[] = [];
    const butir: ButirBahaya[] = [];
    let adaSukses = false;

    // 2) Gempa (dua endpoint digabung, dedupe lewat id).
    try {
      const hasil: ButirBahaya[] = [];
      const galatBagian: string[] = [];
      for (const url of [URL_GEMPA_AUTO, URL_GEMPA_TERKINI]) {
        try {
          hasil.push(...normalisasiGempa(await ambilJson(url)));
        } catch (err) {
          galatBagian.push(pesanGalat(err));
        }
      }
      if (hasil.length === 0 && galatBagian.length === 2) {
        throw new Error(galatBagian.join("; "));
      }
      if (galatBagian.length > 0) {
        keterbatasan.push(`sebagian sumber gempa BMKG gagal: ${galatBagian.join("; ")}`);
      }
      const unik = new Map<string, ButirBahaya>();
      for (const b of hasil) unik.set(b.id, b);
      butir.push(...unik.values());
      adaSukses = true;
    } catch (err) {
      keterbatasan.push(`gempa BMKG tidak dapat diambil: ${pesanGalat(err)}`);
    }

    // 3) Peringatan cuaca aktif — dua bentuk: XML DigitalForecast (lama) atau
    //    halaman Nowcasting (hidup). Respons HTML beranda BUKAN salah satu.
    try {
      const teks = await ambilTeks(urlCuaca);
      if (/<forecast\b/i.test(teks) && /<area\b/i.test(teks)) {
        const cuaca = normalisasiPeringatanCuacaXml(teks);
        butir.push(...cuaca);
        if (cuaca.length === 0) {
          keterbatasan.push(
            "peringatan cuaca BMKG (DigitalForecast XML): tidak ada peringatan aktif yang terdeteksi",
          );
        }
      } else if (/id="__NUXT_DATA__"/i.test(teks)) {
        const { butir: cuaca, catatan } = await ambilPeringatanNowcasting(teks, urlCuaca);
        keterbatasan.push(...catatan);
        for (const p of cuaca) {
          butir.push({
            id: `cuaca-${p.wilayah.toLowerCase().replace(/\s+/g, "-")}-${p.waktu}`,
            jenis: "peringatan_cuaca",
            waktu: p.waktu,
            wilayah: p.wilayah,
            keterangan: p.keterangan,
          });
        }
        if (cuaca.length === 0) {
          keterbatasan.push(
            "peringatan cuaca BMKG (nowcasting): tidak ada peringatan aktif yang terdeteksi",
          );
        }
      } else {
        throw new Error(
          "respons bukan berkas DigitalForecast XML maupun halaman Nowcasting BMKG (endpoint bergeser)",
        );
      }
      adaSukses = true;
    } catch (err) {
      keterbatasan.push(`peringatan cuaca BMKG tidak dapat diambil: ${pesanGalat(err)}`);
    }

    // Urutkan terbaru dulu agar butir konsisten antar panggilan.
    butir.sort((a, b) => Date.parse(b.waktu) - Date.parse(a.waktu));

    const hasilBahaya: HasilBahaya = {
      sumber: "BMKG — gempa terkini & peringatan cuaca",
      diambil_pada: new Date().toISOString(),
      butir,
      keterbatasan,
    };

    // 4) Simpan hanya bila setidaknya satu sumber berhasil — jangan kunci
    //    kegagalan total di cache selama 24 jam.
    if (adaSukses) {
      await tulisCache(KUNCI_CACHE_BAHAYA, hasilBahaya, ttlDetik);
    }
    return hasilBahaya;
  }

  return { ambilBahaya };
}

/** Instans bawaan (memakai `globalThis.fetch`) untuk dipakai route produksi. */
export const ambilBahaya = (opsi?: { paksaSegar?: boolean }): Promise<HasilBahaya> =>
  sumberBawaan.ambilBahaya(opsi);

const sumberBawaan = createSumberBahaya();
