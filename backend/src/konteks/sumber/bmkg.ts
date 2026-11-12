/**
 * Sumber bahaya resmi (BMKG) untuk fitur Konteks Situasi — S1.
 *
 * Sumber lapisan ini **wajib resmi/publik**. Yang dipakai:
 *  - Gempa terkini: `data.bmkg.go.id/DataMKG/TEWS/autogempa.json` (kejadian terakhir)
 *    + `.../gempaterkini.json` (daftar terkini). Terverifikasi dapat dijangkau.
 *  - Peringatan cuaca: DigitalForecast BMKG (XML data terbuka). Berkas per provinsi
 *    saat ini mengalihkan (HTTP 301) dari server ini → pada runtime keterbatasan
 *    akan terisi; URL dapat ditimpa lewat `KONTEKS_BMKG_CUACA_URL`.
 *
 * Yang disembunyikan di dalam modul ini: URL & bentuk mentah BMKG, normalisasi
 * magnitudo/koordinat, TTL, penanganan galat jaringan, dan lokasi folder cache.
 *
 * `ambilBahaya` **tidak pernah melempar** ke pemanggil: kegagalan sumber dilaporkan
 * lewat `keterbatasan` dengan `butir` sebagian/kosong.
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
const URL_GEMPA_AUTO = "https://data.bmkg.go.id/DataMKG/TEWS/autogempa.json";
const URL_GEMPA_TERKINI = "https://data.bmkg.go.id/DataMKG/TEWS/gempaterkini.json";
const URL_CUACA_BAWAAN =
  "https://data.bmkg.go.id/DataMKG/MEWS/DigitalForecast/DigitalForecast-Indonesia.xml";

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
// Normalisasi peringatan cuaca (DigitalForecast BMKG, XML)
// ---------------------------------------------------------------------------

/**
 * Ambil parameter `<parameter id="warning">` di dalam tiap `<area>` DigitalForecast.
 * Skema sesuai data terbuka BMKG (lihat catatan modul: endpoint provinsi saat ini
 * mengalihkan 301 dari server ini; fungsi ini diuji dengan berkas yang disuntik).
 */
function normalisasiPeringatanCuaca(xml: string): ButirBahaya[] {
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
          id: `cuaca-${idArea || wilayah || "tanpa-area"}-${urutan}`,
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
    const resp = await fetchImpl(url, { headers: { accept: "application/json" } });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return resp.json();
  }

  async function ambilTeks(url: string): Promise<string> {
    const resp = await fetchImpl(url, { headers: { accept: "application/xml,text/xml,*/*" } });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return resp.text();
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

    // 3) Peringatan cuaca aktif.
    try {
      const teks = await ambilTeks(urlCuaca);
      // fetch mengikuti redirect: berkas DigitalForecast yang sudah bergeser
      // mengembalikan 200 berisi HTML beranda, bukan XML. Tolak agar tidak
      // dilaporkan keliru sebagai "tidak ada peringatan aktif".
      if (!/<forecast\b/i.test(teks) && !/<area\b/i.test(teks)) {
        throw new Error("respons bukan berkas DigitalForecast XML (endpoint bergeser/tidak tersedia)");
      }
      const cuaca = normalisasiPeringatanCuaca(teks);
      butir.push(...cuaca);
      adaSukses = true;
      if (cuaca.length === 0) {
        keterbatasan.push("peringatan cuaca BMKG: tidak ada peringatan aktif yang terdeteksi");
      }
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
