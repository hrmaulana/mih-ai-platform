/**
 * S2 Konteks Situasi — angka ringkasan dari cache S1, disegel sebagai evidence
 * **sekali per penyegaran cache**.
 *
 * Disembunyikan di dalam modul ini: asal angka (cache S1 via `ambilBahaya`),
 * aturan ambang M>=5, jendela 24 jam, skema penyegelan (`ar.evidence/1` lewat
 * modul `evidence/`), nama tabel, dan kapan record ditulis.
 *
 * Aturan penyegelan: satu **kunci penyegaran** per siklus cache, mengikuti
 * `diambil_pada` sumber. Selama sumber belum tersegar ulang, pemanggilan
 * berulang **tidak** menulis record baru — record yang sudah ada dibaca ulang.
 */
import { simpanRecord, bacaRecord } from "../evidence/records";
import { ambilBahaya as ambilBahayaBawaan, type ButirBahaya, type HasilBahaya } from "./sumber/bmkg";

export interface RingkasanKonteks {
  dihitung_pada: string; // ISO 8601
  sumber: string;        // provenance: label sumber (dari S1)
  diambil_pada: string;  // provenance: waktu data sumber diambil (dari S1)
  gempa_m5_24jam: number; // gempa M>=5 dalam 24 jam terakhir
  peringatan_aktif: number; // jumlah peringatan cuaca aktif
  terbaru: { wilayah: string; keterangan: string; waktu: string } | null;
  keterbatasan: string[]; // diwarisi dari sumber + batasan hitungan
  bukti: { skema: string; sha256: string };
}

/** subject_kind record evidence untuk ringkasan konteks. */
export const SUBJECT_KIND_RINGKASAN = "konteks.ringkasan";

const AMBANG_MAGNITUDO = 5;
const JENDELA_JAM = 24;

/** Batasan hitungan kita sendiri (bukan dari sumber) — ikut diteruskan apa adanya. */
const BATAS_HITUNGAN = [
  `gempa hanya dihitung bila magnitudo >= ${AMBANG_MAGNITUDO}`,
  `jendela hitungan ${JENDELA_JAM} jam diukur terhadap waktu hitung`,
  "hanya butir terbaru yang diringkas; daftar lengkap tidak disegel",
];

/** Hal yang memang belum diketahui dari ringkasan ini. */
const UNKNOWNS = ["sebaran gempa per provinsi belum dihitung"];

export interface OpsiHitung {
  /** Seam tes: sumber bahaya dapat disuntik (bawaan: cache BMKG S1). */
  ambilBahaya?: (opsi?: { paksaSegar?: boolean }) => Promise<HasilBahaya>;
}

function hitung(gempa: ButirBahaya[], peringatan: ButirBahaya[], butir: ButirBahaya[]) {
  const terurut = [...butir].sort((a, b) => Date.parse(b.waktu) - Date.parse(a.waktu));
  const t = terurut[0];
  return {
    gempa_m5_24jam: gempa.length,
    peringatan_aktif: peringatan.length,
    terbaru: t ? { wilayah: t.wilayah, keterangan: t.keterangan, waktu: t.waktu } : null,
  };
}

/**
 * Pabrik `hitungRingkasan` dengan sumber yang dapat disuntik (pola sama dengan
 * `createSumberBahaya` di S1). Antarmuka yang dipakai produksi tetap
 * `hitungRingkasan(opsi?: { paksa?: boolean })`.
 */
export function createHitungRingkasan(opsi: OpsiHitung = {}) {
  const ambil = opsi.ambilBahaya ?? ambilBahayaBawaan;

  return async function hitungRingkasan(opsiPanggil: { paksa?: boolean } = {}): Promise<RingkasanKonteks> {
    const hasil = await ambil({ paksaSegar: opsiPanggil.paksa });
    const dihitung_pada = new Date().toISOString();

    const batas = Date.now() - JENDELA_JAM * 60 * 60 * 1000;
    const gempa = hasil.butir.filter(
      (b) =>
        b.jenis === "gempa" &&
        (b.magnitudo ?? 0) >= AMBANG_MAGNITUDO &&
        Number.isFinite(Date.parse(b.waktu)) &&
        Date.parse(b.waktu) >= batas
    );
    const peringatan = hasil.butir.filter((b) => b.jenis === "peringatan_cuaca");

    const angka = hitung(gempa, peringatan, hasil.butir);

    // `keterbatasan` dari sumber diteruskan apa adanya (tidak dihapus) + batas hitungan.
    const keterbatasan = [...hasil.keterbatasan, ...BATAS_HITUNGAN];

    // Kunci penyegaran: satu per siklus cache (mengikuti `diambil_pada` sumber).
    const subjectKey = `bmkg-bahaya@${hasil.diambil_pada}`;

    // Bila siklus cache ini sudah disegel → jangan menulis record baru.
    const tersimpan = await bacaRecord(SUBJECT_KIND_RINGKASAN, subjectKey);
    if (tersimpan) {
      return {
        dihitung_pada,
        sumber: hasil.sumber,
        diambil_pada: hasil.diambil_pada,
        ...angka,
        keterbatasan,
        bukti: { skema: tersimpan.skema, sha256: tersimpan.sha256 },
      };
    }

    const tersegel = await simpanRecord({
      subjectKind: SUBJECT_KIND_RINGKASAN,
      subjectKey,
      subjectValue: {
        gempa_m5_24jam: angka.gempa_m5_24jam,
        peringatan_aktif: angka.peringatan_aktif,
        terbaru: angka.terbaru,
        keterbatasan,
      },
      authority: "derived",
      coverage: keterbatasan.length > 0 ? "partial" : "complete",
      provenance: [{ sumber: hasil.sumber, diambil_pada: hasil.diambil_pada, jenis: "sumber_bahaya" }],
      limitations: keterbatasan,
      unknowns: UNKNOWNS,
    });

    return {
      dihitung_pada,
      sumber: hasil.sumber,
      diambil_pada: hasil.diambil_pada,
      ...angka,
      keterbatasan,
      bukti: { skema: tersegel.skema, sha256: tersegel.sha256 },
    };
  };
}

/** Instans bawaan (memakai cache S1 & modul evidence) untuk route produksi. */
const hitungRingkasanBawaan = createHitungRingkasan();

export const hitungRingkasan = (opsi?: { paksa?: boolean }): Promise<RingkasanKonteks> =>
  hitungRingkasanBawaan(opsi);
