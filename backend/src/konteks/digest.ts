/**
 * S6 Konteks Situasi — digest berambang.
 *
 * Ambang **mengikat** (dari dokumen slice):
 *  - gempa **M≥5** (dalam jendela 24 jam),
 *  - peringatan cuaca ekstrem **aktif**,
 *  - titik panas **baru**,
 *  - lonjakan berita: **≥5 artikel topik bahaya dalam 24 jam**.
 * Bila tidak satu pun terpenuhi → `ambang_terpenuhi: false` dan digest
 * **tidak dikirim** (aturan kirim ditegakkan di `kirim.ts`).
 *
 * Aturan LLM: kata kunci (aturan di modul sumber, mis. `klasifikasiTopik`) yang
 * menyaring **seluruh** aliran; LLM **hanya** merangkum butir terpilih
 * (maks 5) memakai klien model penjawab MIH yang sudah ada (`services/llm`).
 * LLM gagal → digest tetap tersusun, `ringkasan: null`, sebabnya masuk
 * `keterbatasan`. Setiap butir paling banyak **1×** panggilan LLM.
 *
 * Penyegelan: satu record evidence (`ar.evidence/1`) per siklus sumber,
 * mengikuti pola `ringkasan.ts` (baca dulu; tulis hanya bila belum ada).
 */
import { bacaRecord, simpanRecord } from "../evidence/records";
import { generateAnswer } from "../services/llm";
import { ambilBahaya as ambilBahayaBawaan, type HasilBahaya } from "./sumber/bmkg";
import { ambilBerita as ambilBeritaBawaan, type HasilBerita } from "./berita/feed";
import {
  ambilTitikPanas as ambilTitikPanasBawaan,
  type HasilTitikPanas,
} from "./sumber/titikPanas";

// ---------------------------------------------------------------------------
// Antarmuka (persis dokumen slice)
// ---------------------------------------------------------------------------

export interface ButirDigest {
  jenis: string;
  judul: string;
  ringkasan: string | null;
  sumber: string;
  waktu: string;
}

export interface HasilDigest {
  dibuat_pada: string;
  ambang_terpenuhi: boolean;
  alasan_ambang: string[];
  butir: ButirDigest[];
  keterbatasan: string[];
  bukti: { skema: string; sha256: string };
}

/** subject_kind record evidence untuk digest konteks. */
export const SUBJECT_KIND_DIGEST = "konteks.digest";

// ---------------------------------------------------------------------------
// Ambang (mengikat)
// ---------------------------------------------------------------------------

const AMBANG_GEMPA = 5;
const JENDELA_JAM = 24;
const MIN_ARTIKEL_BAHAYA = 5;
/** Batas butir terpilih yang boleh diringkas LLM. */
export const MAKS_BUTIR_RINGKAS = 5;

/** Isyarat cuaca ekstrem pada keterangan peringatan BMKG (aturan, bukan LLM). */
const POLA_EKSTREM = [
  "ekstrem",
  "lebat",
  "sangat lebat",
  "kencang",
  "badai",
  "puting beliung",
  "gelombang tinggi",
  "banjir",
  "longsor",
];

const BATAS_HITUNGAN = [
  `gempa hanya memicu ambang bila magnitudo >= ${AMBANG_GEMPA}`,
  `peringatan dianggap aktif bila waktunya di dalam ${JENDELA_JAM} jam terakhir dan keterangannya memuat isyarat ekstrem`,
  `lonjakan berita memicu ambang bila >= ${MIN_ARTIKEL_BAHAYA} artikel topik bahaya dalam ${JENDELA_JAM} jam`,
  `hanya ${MAKS_BUTIR_RINGKAS} butir terbaru yang disertakan & diringkas LLM`,
];

const UNKNOWNS = [
  "daftar lengkap butir di luar 5 teratas tidak disegel",
  "titik panas belum punya sumber aktif sehingga ambangnya belum dapat memicu di produksi",
];

// ---------------------------------------------------------------------------
// Seam (dependency injection untuk tes — tanpa jaringan & tanpa LLM nyata)
// ---------------------------------------------------------------------------

export type AmbilBahayaFn = (opsi?: { paksaSegar?: boolean }) => Promise<HasilBahaya>;
export type AmbilBeritaDigestFn = (opsi?: { paksaSegar?: boolean }) => Promise<HasilBerita>;
export type AmbilTitikPanasFn = (opsi?: { paksaSegar?: boolean }) => Promise<HasilTitikPanas>;
export type RingkasFn = (butir: ButirDigest) => Promise<string>;

export interface OpsiDigest {
  ambilBahaya?: AmbilBahayaFn;
  ambilBerita?: AmbilBeritaDigestFn;
  ambilTitikPanas?: AmbilTitikPanasFn;
  /** Ringkas satu butir (bawaan: klien model penjawab MIH). */
  ringkas?: RingkasFn;
  /** Seam penyegelan evidence (bawaan: modul `evidence/records`). */
  segel?: (m: {
    subjectKind: string;
    subjectKey: string;
    subjectValue: unknown;
    authority: "observed" | "derived" | "inferred";
    coverage: "complete" | "partial" | "unknown";
    provenance: unknown[];
    limitations: string[];
    unknowns: string[];
  }) => Promise<{ skema: string; sha256: string }>;
}

/** Ringkas butir memakai klien model MIH yang sudah ada (bukan kunci/model baru). */
async function ringkasBawaan(butir: ButirDigest): Promise<string> {
  const teks = await generateAnswer(
    `Ringkas satu butir situasi berikut maksimal 2 kalimat, bahasa Indonesia, tanpa menambah fakta di luar data: jenis=${butir.jenis}; judul=${butir.judul}; sumber=${butir.sumber}; waktu=${butir.waktu}.`,
    butir.judul,
  );
  const bersih = (teks ?? "").trim();
  if (!bersih) throw new Error("LLM mengembalikan ringkasan kosong");
  return bersih;
}

async function segelBawaan(m: Parameters<NonNullable<OpsiDigest["segel"]>>[0]) {
  const tersimpan = await bacaRecord(m.subjectKind, m.subjectKey);
  if (tersimpan) return { skema: tersimpan.skema, sha256: tersimpan.sha256 };
  const tersegel = await simpanRecord(m as never);
  return { skema: tersegel.skema, sha256: tersegel.sha256 };
}

// ---------------------------------------------------------------------------
// Pabrik
// ---------------------------------------------------------------------------

function pesanGalat(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function dalamJendela(waktu: string, batas: number): boolean {
  const t = Date.parse(waktu);
  return Number.isFinite(t) && t >= batas;
}

function adalahEkstrem(keterangan: string): boolean {
  const teks = keterangan.toLowerCase();
  return POLA_EKSTREM.some((k) => teks.includes(k));
}

export function createSusunDigest(opsi: OpsiDigest = {}) {
  const ambilBahaya = opsi.ambilBahaya ?? ambilBahayaBawaan;
  const ambilBerita = opsi.ambilBerita ?? ambilBeritaBawaan;
  const ambilTitikPanas = opsi.ambilTitikPanas ?? ambilTitikPanasBawaan;
  const ringkas = opsi.ringkas ?? ringkasBawaan;
  const segel = opsi.segel ?? segelBawaan;

  return async function susunDigest(opsiPanggil: { paksa?: boolean } = {}): Promise<HasilDigest> {
    const dibuat_pada = new Date().toISOString();
    const keterbatasan: string[] = [];
    const paksaSegar = opsiPanggil.paksa;

    // 1) Ambil semua sumber (tidak ada yang boleh melempar ke pemanggil).
    const [bahaya, berita, panas] = await Promise.all([
      ambilBahaya({ paksaSegar }).catch((err) => {
        keterbatasan.push(`sumber bahaya tidak dapat diambil: ${pesanGalat(err)}`);
        return { sumber: "BMKG", diambil_pada: dibuat_pada, butir: [], keterbatasan: [] } as HasilBahaya;
      }),
      ambilBerita({ paksaSegar }).catch((err) => {
        keterbatasan.push(`news wire tidak dapat diambil: ${pesanGalat(err)}`);
        return { diambil_pada: dibuat_pada, butir: [], keterbatasan: [] } as HasilBerita;
      }),
      ambilTitikPanas({ paksaSegar }).catch((err) => {
        keterbatasan.push(`sumber titik panas tidak dapat diambil: ${pesanGalat(err)}`);
        return { sumber: "Titik panas", diambil_pada: dibuat_pada, butir: [], keterbatasan: [] } as HasilTitikPanas;
      }),
    ]);

    keterbatasan.push(...(bahaya.keterbatasan ?? []));
    keterbatasan.push(...(berita.keterbatasan ?? []));
    keterbatasan.push(...(panas.keterbatasan ?? []));
    keterbatasan.push(...BATAS_HITUNGAN);

    const batas = Date.now() - JENDELA_JAM * 60 * 60 * 1000;

    // 2) Hitung ambang.
    const gempa = bahaya.butir.filter(
      (b) =>
        b.jenis === "gempa" &&
        (b.magnitudo ?? 0) >= AMBANG_GEMPA &&
        dalamJendela(b.waktu, batas),
    );
    const peringatan = bahaya.butir.filter(
      (b) =>
        b.jenis === "peringatan_cuaca" &&
        dalamJendela(b.waktu, batas) &&
        adalahEkstrem(b.keterangan ?? ""),
    );
    const panasBaru = panas.butir.filter((t) => dalamJendela(t.waktu, batas));
    const beritaBahaya = berita.butir.filter(
      (a) => a.topik === "bahaya" && dalamJendela(a.terbit_pada ?? "", batas),
    );

    const lonjakanBerita = beritaBahaya.length >= MIN_ARTIKEL_BAHAYA;
    const ambang_terpenuhi =
      gempa.length > 0 || peringatan.length > 0 || panasBaru.length > 0 || lonjakanBerita;

    const alasan_ambang = [
      gempa.length > 0
        ? `gempa M>=${AMBANG_GEMPA}: ${gempa.length} butir dalam ${JENDELA_JAM} jam`
        : `gempa M>=${AMBANG_GEMPA}: tidak ada`,
      peringatan.length > 0
        ? `peringatan cuaca ekstrem aktif: ${peringatan.length} butir`
        : "peringatan cuaca ekstrem aktif: tidak ada",
      panasBaru.length > 0
        ? `titik panas baru: ${panasBaru.length} butir`
        : "titik panas baru: tidak ada",
      `lonjakan berita (>=${MIN_ARTIKEL_BAHAYA}/24 jam): ${beritaBahaya.length} artikel topik bahaya`,
    ];

    // 3) Kandidat butir (aturan, bukan LLM) → 5 terbaru.
    const kandidat: ButirDigest[] = [
      ...gempa.map((b) => ({
        jenis: "gempa",
        judul: `Gempa M${b.magnitudo} — ${b.wilayah}`,
        ringkasan: null,
        sumber: bahaya.sumber,
        waktu: b.waktu,
      })),
      ...peringatan.map((b) => ({
        jenis: "peringatan_cuaca",
        judul: `Peringatan cuaca ekstrem — ${b.wilayah}`,
        ringkasan: null,
        sumber: bahaya.sumber,
        waktu: b.waktu,
      })),
      ...panasBaru.map((t) => ({
        jenis: "titik_panas",
        judul: `Titik panas baru — ${t.wilayah}`,
        ringkasan: null,
        sumber: panas.sumber,
        waktu: t.waktu,
      })),
      ...beritaBahaya.map((a) => ({
        jenis: "berita",
        judul: a.judul,
        ringkasan: null,
        sumber: a.sumber,
        waktu: a.terbit_pada ?? berita.diambil_pada,
      })),
    ].sort((a, b) => Date.parse(b.waktu) - Date.parse(a.waktu));

    // Di bawah ambang: tidak ada butir digest dan LLM tidak dipanggil sama
    // sekali (kata kunci/aturan yang menyaring seluruh aliran).
    const butir = ambang_terpenuhi ? kandidat.slice(0, MAKS_BUTIR_RINGKAS) : [];
    if (!ambang_terpenuhi) {
      keterbatasan.push(
        `ambang tidak terpenuhi: tidak ada butir digest dan LLM tidak dipanggil (${kandidat.length} kandidat di bawah ambang)`,
      );
    } else if (kandidat.length > butir.length) {
      keterbatasan.push(
        `butir dipotong ke ${butir.length} terbaru dari ${kandidat.length} kandidat (sisa tidak disegel)`,
      );
    }

    // 4) LLM hanya merangkum butir terpilih (maks 5, 1× per butir).
    for (const b of butir) {
      try {
        b.ringkasan = await ringkas({ ...b });
      } catch (err) {
        b.ringkasan = null;
        keterbatasan.push(`ringkasan LLM gagal untuk "${b.judul}": ${pesanGalat(err)}`);
      }
    }

    // 5) Segel evidence — satu per siklus sumber (baca dulu; tulis bila belum ada).
    const subjectKey = `digest@${bahaya.diambil_pada}|${berita.diambil_pada}|${panas.diambil_pada}`;
    const bukti = await segel({
      subjectKind: SUBJECT_KIND_DIGEST,
      subjectKey,
      subjectValue: {
        ambang_terpenuhi,
        alasan_ambang,
        butir: butir.map((b) => ({
          jenis: b.jenis,
          judul: b.judul,
          ringkasan: b.ringkasan,
          sumber: b.sumber,
          waktu: b.waktu,
        })),
        keterbatasan,
      },
      authority: "derived",
      coverage: "partial",
      provenance: [
        { sumber: bahaya.sumber, diambil_pada: bahaya.diambil_pada, jenis: "sumber_bahaya" },
        { sumber: "news wire (daftar feed terkurasi)", diambil_pada: berita.diambil_pada, jenis: "sumber_berita" },
        { sumber: panas.sumber, diambil_pada: panas.diambil_pada, jenis: "sumber_titik_panas" },
      ],
      limitations: keterbatasan,
      unknowns: UNKNOWNS,
    });

    return { dibuat_pada, ambang_terpenuhi, alasan_ambang, butir, keterbatasan, bukti };
  };
}

/** Instans bawaan (produksi) untuk route & cron. */
const susunDigestBawaan = createSusunDigest();

export const susunDigest = (opsi?: { paksa?: boolean }): Promise<HasilDigest> =>
  susunDigestBawaan(opsi);
