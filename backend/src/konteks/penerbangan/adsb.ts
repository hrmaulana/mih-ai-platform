/**
 * S5 Konteks Situasi — lapisan penerbangan sipil dari sumber ADS-B komunitas.
 *
 * Sumber yang dipakai: **ADS-B komunitas tanpa kunci** (`api.adsb.lol`, jaringan
 * penerima sukarela). Tidak ada kunci API, tidak ada dependensi baru — hanya
 * `fetch` bawaan. Beberapa titik cakupan di Indonesia digabung (dedupe `hex`).
 *
 * Disembunyikan di dalam modul ini: URL & bentuk mentah respons, aturan saring
 * militer/state (daftar kode teleponi + polanya), nilai TTL, dan cara `disaring`
 * dihitung. Yang terlihat pemanggil hanya antarmuka `HasilPenerbangan`.
 *
 * Aturan sipil (Q1): pesawat dengan callsign militer/state **dibuang**; jumlah
 * yang dibuang dilaporkan pada `disaring`. Penyaringan **tidak sempurna** — itu
 * sebabnya batasan mengikat selalu ikut di `keterbatasan`.
 *
 * `ambilPenerbangan` **tidak pernah melempar**: kegagalan sumber dilaporkan lewat
 * `keterbatasan` (200 + keterbatasan), bukan galat/500.
 */
import { bacaCache, tulisCache } from "../cache";

// ---------------------------------------------------------------------------
// Antarmuka yang ditetapkan dokumen slice (harus persis ini)
// ---------------------------------------------------------------------------

export interface Pesawat {
  hex: string;
  callsign: string | null;
  lat: number;
  lon: number;
  alt_ft: number | null;
  kecepatan_kt: number | null;
}

export interface HasilPenerbangan {
  /** Label untuk UI, mis. "ADS-B komunitas (adsb.lol) — penerbangan sipil" */
  sumber: string;
  /** ISO 8601 — waktu data benar-benar diambil dari sumber */
  diambil_pada: string;
  jumlah: number;
  /** Jumlah pesawat yang dibuang oleh saringan sipil (militer/state) */
  disaring: number;
  pesawat: Pesawat[];
  keterbatasan: string[];
}

// ---------------------------------------------------------------------------
// Yang disembunyikan: URL sumber, titik cakupan, aturan saring, TTL
// ---------------------------------------------------------------------------

const KUNCI_CACHE_PENERBANGAN = "penerbangan-adsb";
const TTL_BAWAAN_DETIK = 60; // 60 detik (mengikat)
const LABEL_SUMBER = "ADS-B komunitas (adsb.lol) — penerbangan sipil";
const TIMEOUT_MS = 12_000;
const RADIUS_NM = 250; // batas endpoint komunitas

/** Titik cakupan (lat, lon, radius_nm) yang digabung untuk menutup Indonesia. */
const TITIK_CAKUPAN: Array<{ lat: number; lon: number; radius: number }> = [
  { lat: -6.2, lon: 106.8, radius: RADIUS_NM }, // Jakarta / Jawa barat
  { lat: -7.2, lon: 112.7, radius: RADIUS_NM }, // Surabaya / Jawa timur
  { lat: 3.6, lon: 98.7, radius: RADIUS_NM }, // Medan / Sumatra utara
  { lat: -2.9, lon: 104.8, radius: RADIUS_NM }, // Palembang / Sumatra selatan
  { lat: -1.3, lon: 116.8, radius: RADIUS_NM }, // Balikpapan / Kalimantan
  { lat: -5.1, lon: 119.4, radius: RADIUS_NM }, // Makassar / Sulawesi
  { lat: -8.7, lon: 115.2, radius: RADIUS_NM }, // Denpasar / Bali-Nusa
  { lat: -2.5, lon: 140.7, radius: RADIUS_NM }, // Jayapura / Papua
];

/**
 * Aturan saring militer/state (DISEMBUNYIKAN).
 *
 * Kode teleponi ICAO 3-huruf yang dipakai angkatan bersenjata / penerbangan
 * kenegaraan, diikuti nomor penerbangan (mis. `RCH123`, `SAM28000`, `TNI2201`).
 * Dipakai bersama daftar militer/state di atasnya untuk membuang pesawat sipil.
 * Aturan ini **sengaja longgar** — karenanya `keterbatasan` wajib menyebut
 * "penyaringan tidak sempurna".
 */
const POLA_MILITER_STATE =
  /^(?:RCH|RRR|IAM|GAF|BAF|NAF|HAF|PLF|CFC|ASY|SIV|NOW|SVF|DAF|FAF|HAWK|SPAR|SAM|EXEC|VENUS|GOV|CNV|NAVY|ARMY|USAF|RAAF|RNZAF|IAF|TNI|AIU|CASA)[\s-]?\d*$/;

/** Batasan mengikat — WAJIB selalu ada di `keterbatasan`. */
const BATAS_CAKUPAN = "cakupan penerima sukarela, bukan sensor resmi";
const BATAS_SARING = "penyaringan tidak sempurna";

// ---------------------------------------------------------------------------
// Normalisasi bentuk mentah (DISEMBUNYIKAN)
// ---------------------------------------------------------------------------

function angkaSehat(nilai: unknown): number | null {
  if (typeof nilai === "number" && Number.isFinite(nilai)) return nilai;
  return null;
}

function normalisasiPesawat(ac: Record<string, unknown>): Pesawat | null {
  const hex = typeof ac.hex === "string" ? ac.hex.trim().toLowerCase() : "";
  const lat = angkaSehat(ac.lat);
  const lon = angkaSehat(ac.lon);
  if (!hex || lat === null || lon === null) return null; // tanpa posisi → tak berguna
  const callsignMentah = typeof ac.flight === "string" ? ac.flight.trim() : "";
  const callsign = callsignMentah.length > 0 ? callsignMentah.toUpperCase() : null;
  // alt_baro bisa berupa angka atau string "ground" → hanya angka yang dipakai.
  const alt_ft = angkaSehat(ac.alt_baro);
  const kecepatan_kt = angkaSehat(ac.gs);
  return { hex, callsign, lat, lon, alt_ft, kecepatan_kt };
}

/** Apakah pesawat ini militer/state (harus dibuang)? (aturan disembunyikan) */
function pesawatMiliterState(callsign: string | null): boolean {
  if (!callsign) return false;
  return POLA_MILITER_STATE.test(callsign.replace(/\s+/g, ""));
}

function pesanGalat(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

// ---------------------------------------------------------------------------
// Pabrik (dependency injection untuk tes — tanpa jaringan nyata)
// ---------------------------------------------------------------------------

export interface OpsiPenerbangan {
  /** Fungsi fetch yang dapat disuntik (tes deterministik, tanpa jaringan nyata). */
  fetchImpl?: typeof fetch;
  ttlDetik?: number;
  /** Titik cakupan pengganti (tes). */
  titikCakupan?: Array<{ lat: number; lon: number; radius: number }>;
}

function urlTitik(t: { lat: number; lon: number; radius: number }): string {
  return `https://api.adsb.lol/v2/point/${t.lat}/${t.lon}/${t.radius}`;
}

export function createAmbilPenerbangan(opsi: OpsiPenerbangan = {}) {
  const fetchImpl = opsi.fetchImpl ?? globalThis.fetch;
  const ttlDetik = opsi.ttlDetik ?? TTL_BAWAAN_DETIK;
  const titikCakupan = opsi.titikCakupan ?? TITIK_CAKUPAN;

  async function ambilPenerbangan(
    opsiPanggil: { paksaSegar?: boolean } = {},
  ): Promise<HasilPenerbangan> {
    // 1) Cache berkas 60 detik — dipakai bila segar & tidak dipaksa segar.
    if (!opsiPanggil.paksaSegar) {
      const tersimpan = await bacaCache(KUNCI_CACHE_PENERBANGAN);
      if (tersimpan) return tersimpan.isi as HasilPenerbangan;
    }

    const keterbatasan: string[] = [];
    const mentah: Pesawat[] = [];
    const galatTitik: string[] = [];
    let adaSukses = false;

    // 2) Ambil tiap titik cakupan; satu titik gagal tidak menghentikan yang lain.
    for (const t of titikCakupan) {
      try {
        const resp = await fetchImpl(urlTitik(t), {
          headers: { accept: "application/json" },
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const json = (await resp.json()) as { ac?: unknown };
        const daftar = Array.isArray(json?.ac) ? json.ac : [];
        for (const item of daftar) {
          if (!item || typeof item !== "object") continue;
          const p = normalisasiPesawat(item as Record<string, unknown>);
          if (p) mentah.push(p);
        }
        adaSukses = true;
      } catch (err) {
        galatTitik.push(`${t.lat},${t.lon}: ${pesanGalat(err)}`);
      }
    }

    if (!adaSukses) {
      keterbatasan.push(`sumber penerbangan tidak dapat diambil: ${galatTitik.join("; ")}`);
    } else if (galatTitik.length > 0) {
      keterbatasan.push(
        `sebagian titik cakupan penerbangan gagal (${galatTitik.length}): ${galatTitik.join("; ")}`,
      );
    }

    // 3) Dedupe lintas titik cakupan (satu pesawat bisa terlihat dua penerima).
    const lewatHex = new Set<string>();
    const unik: Pesawat[] = [];
    for (const p of mentah) {
      if (lewatHex.has(p.hex)) continue;
      lewatHex.add(p.hex);
      unik.push(p);
    }

    // 4) Saringan sipil: buang militer/state, hitung yang dibuang di `disaring`.
    let disaring = 0;
    const pesawat: Pesawat[] = [];
    for (const p of unik) {
      if (pesawatMiliterState(p.callsign)) {
        disaring++;
        continue;
      }
      pesawat.push(p);
    }

    if (disaring > 0) {
      keterbatasan.push(`saringan sipil: ${disaring} pesawat militer/state dibuang`);
    }

    // Urutkan stabil (hex) agar konsisten antar panggilan.
    pesawat.sort((a, b) => a.hex.localeCompare(b.hex));

    const hasil: HasilPenerbangan = {
      sumber: LABEL_SUMBER,
      diambil_pada: new Date().toISOString(),
      jumlah: pesawat.length,
      disaring,
      pesawat,
      // Batasan mengikat SELALU ada, juga saat sumber gagal.
      keterbatasan: [...keterbatasan, BATAS_CAKUPAN, BATAS_SARING],
    };

    // Simpan hanya bila ada titik yang terjangkau — jangan kunci kegagalan total.
    if (adaSukses) {
      await tulisCache(KUNCI_CACHE_PENERBANGAN, hasil, ttlDetik);
    }
    return hasil;
  }

  return { ambilPenerbangan };
}

/** Instans bawaan (memakai `globalThis.fetch`) untuk route produksi. */
const penerbanganBawaan = createAmbilPenerbangan();

export const ambilPenerbangan = (opsi?: { paksaSegar?: boolean }): Promise<HasilPenerbangan> =>
  penerbanganBawaan.ambilPenerbangan(opsi);
