/**
 * S6 Konteks Situasi — sumber **titik panas** (hotspot) untuk ambang digest.
 *
 * Catatan jujur: sumber titik panas (SiPongi/KLHK atau BMKG) **belum dipasang**
 * pada slice S1–S5 (S1 hanya gempa + peringatan cuaca BMKG). Modul ini
 * menyediakan **antarmuka + seam** yang sudah jadi, sehingga:
 *  - ambang "titik panas baru" di `digest.ts` dapat diuji & dihitung sekarang;
 *  - slice sumber berikutnya cukup mengganti `ambilTitikPanasBawaan` (atau
 *    menyuntik fungsi ini) tanpa mengubah `digest.ts`.
 *
 * Tanpa seam yang dapat disuntik, modul bawaan mengembalikan **daftar kosong**
 * disertai `keterbatasan` — bukan data karangan dan bukan panggilan jaringan
 * yang belum terverifikasi.
 */

export interface TitikPanas {
  id: string;
  /** ISO 8601 — waktu deteksi titik panas (dari sumber). */
  waktu: string;
  wilayah: string;
  koordinat?: { lat: number; lon: number };
  /** Tingkat keyakinan sumber (0..100) bila tersedia. */
  keyakinan?: number;
}

export interface HasilTitikPanas {
  sumber: string;
  /** ISO 8601 — waktu data benar-benar diambil. */
  diambil_pada: string;
  butir: TitikPanas[];
  keterbatasan: string[];
}

export const SUMBER_TITIK_PANAS = "Titik panas (SiPongi/KLHK) — belum aktif";

/** Batasan yang selalu ikut sampai slice sumber benar-benar dipasang. */
const BATAS_BELUM_AKTIF = [
  "sumber titik panas belum dipasang (S1–S5 hanya BMKG gempa + peringatan cuaca): ambang 'titik panas baru' belum dapat memicu di produksi",
  "titik panas dihitung sebagai 'baru' bila waktunya berada di dalam jendela 24 jam",
];

export interface OpsiSumberTitikPanas {
  /** Seam: sumber titik panas pengganti (dipakai produksi nanti & tes). */
  ambilBawaan?: (opsi?: { paksaSegar?: boolean }) => Promise<HasilTitikPanas>;
}

/** Sumber bawaan sementara: kosong + keterbatasan eksplisit (belum dipasang). */
async function ambilKosong(): Promise<HasilTitikPanas> {
  return {
    sumber: SUMBER_TITIK_PANAS,
    diambil_pada: new Date().toISOString(),
    butir: [],
    keterbatasan: [...BATAS_BELUM_AKTIF],
  };
}

export function createAmbilTitikPanas(opsi: OpsiSumberTitikPanas = {}) {
  const ambil = opsi.ambilBawaan ?? ambilKosong;

  return async function ambilTitikPanas(
    opsiPanggil: { paksaSegar?: boolean } = {},
  ): Promise<HasilTitikPanas> {
    try {
      const hasil = await ambil(opsiPanggil);
      return {
        sumber: hasil.sumber ?? SUMBER_TITIK_PANAS,
        diambil_pada: hasil.diambil_pada ?? new Date().toISOString(),
        butir: Array.isArray(hasil.butir) ? hasil.butir : [],
        keterbatasan: [...(hasil.keterbatasan ?? [])],
      };
    } catch (err) {
      return {
        sumber: SUMBER_TITIK_PANAS,
        diambil_pada: new Date().toISOString(),
        butir: [],
        keterbatasan: [
          `sumber titik panas tidak dapat diambil: ${err instanceof Error ? err.message : String(err)}`,
          ...BATAS_BELUM_AKTIF,
        ],
      };
    }
  };
}

/** Instans bawaan untuk produksi (seam dapat diganti saat slice sumber mendarat). */
export const ambilTitikPanas = createAmbilTitikPanas();
