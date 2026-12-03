/**
 * S11 Konteks Makro — indikator makro Indonesia & pasar dari Trading Economics.
 *
 * Sumber data (terbukti tersedia pada paket API yang dipakai):
 *  - snapshot  : /country/indonesia?c=&f=json          (LatestValue, Source, Unit, …)
 *  - riwayat   : /historical/country/indonesia/indicator/{kategori}?c=&f=json&d1=…
 *  - proyeksi  : /forecast/country/indonesia/indicator/{kategori}?c=&f=json
 *                (q1..q4 + q*_date, YearEnd, ForecastLastUpdate)
 *  - pasar     : /markets/commodity · /markets/currency · /markets/index
 *                (Close, YTDPercentualChange, …)
 *
 * **Kalender rilis data TIDAK tersedia pada paket API ini** (403) — tidak
 * disembunyikan; kalimat itu wajib ada di `keterbatasan`. Proyeksi TE juga
 * wajib berlabel "proyeksi TE, bukan target pemerintah".
 *
 * Kunci hanya dibaca di backend (`TRADING_ECONOMICS_KEY`), tidak pernah
 * diteruskan ke frontend. Cache: indikator 12 jam, pasar 1 jam (modul
 * `konteks/cache`). Angka disegel sebagai evidence **sekali per penyegaran
 * cache** lewat modul `evidence/` (`ar.evidence/1`).
 *
 * `ambilMakro` **tidak melempar** karena kegagalan sumber: kegagalan dilaporkan
 * di `keterbatasan` dengan data sebagian/kosong.
 */
import { bacaCache, tulisCache } from "../cache";
import {
  bacaRecord as bacaRecordBawaan,
  simpanRecord as simpanRecordBawaan,
  type Tersegel,
} from "../../evidence/records";
import type { Json } from "../../evidence/canonical";

export type KodeIndikator =
  | "inflasi"
  | "suku_bunga"
  | "pertumbuhan_pdb"
  | "pengangguran"
  | "defisit_anggaran"
  | "neraca_berjalan";

export interface KonfigIndikator {
  kode: KodeIndikator;
  label: string;
  /** `Category` pada snapshot TE. */
  kategori: string;
  satuan: string;
}

/** Indikator yang ditampilkan: asumsi vs kenyataan + tren + proyeksi. */
export const INDIKATOR: KonfigIndikator[] = [
  { kode: "inflasi", label: "Inflasi (YoY)", kategori: "Inflation Rate", satuan: "%" },
  { kode: "suku_bunga", label: "Suku bunga acuan", kategori: "Interest Rate", satuan: "%" },
  {
    kode: "pertumbuhan_pdb",
    label: "Pertumbuhan PDB (YoY)",
    kategori: "GDP Annual Growth Rate",
    satuan: "%",
  },
  { kode: "pengangguran", label: "Tingkat pengangguran", kategori: "Unemployment Rate", satuan: "%" },
  {
    kode: "defisit_anggaran",
    label: "Defisit anggaran (% PDB)",
    kategori: "Government Budget",
    satuan: "% PDB",
  },
  {
    kode: "neraca_berjalan",
    label: "Neraca berjalan (% PDB)",
    kategori: "Current Account to GDP",
    satuan: "% PDB",
  },
];

export const KODE_INDIKATOR: ReadonlySet<string> = new Set(INDIKATOR.map((i) => i.kode));

export interface TitikRiwayat {
  tanggal: string; // ISO 8601 (tanggal sumber)
  nilai: number;
}

export interface TitikProyeksi extends TitikRiwayat {
  jenis: "kuartal" | "tahun_akhir";
}

export interface ProyeksiIndikator {
  tersedia: boolean;
  /** Label wajib: proyeksi TE, bukan target pemerintah. */
  label: "proyeksi TE, bukan target pemerintah";
  diperbarui_pada: string | null;
  tahun_akhir: number | null;
  titik: TitikProyeksi[];
}

export interface IndikatorMakro {
  kode: KodeIndikator;
  label: string;
  kategori: string;
  satuan: string;
  nilai_terkini: number | null;
  tanggal_rilis: string | null;
  nilai_sebelumnya: number | null;
  sumber: string;
  sumber_url: string | null;
  frekuensi: string | null;
  riwayat: TitikRiwayat[];
  proyeksi: ProyeksiIndikator;
}

export interface PasarMakro {
  kode: "usd_idr" | "brent" | "wti";
  label: string;
  nilai: number | null;
  satuan: string;
  perubahan_ytd_persen: number | null;
  tanggal: string | null;
  simbol: string;
}

export interface AsumsiMakro {
  indikator_kode: string;
  tahun: number;
  nilai: number;
  diperbarui_oleh: number | null;
  diperbarui_pada: string;
}

export interface HasilMakro {
  sumber: string;
  diambil_pada: string;
  indikator: IndikatorMakro[];
  pasar: PasarMakro[];
  /**
   * Asumsi APBN/rujukan (dari tabel `konteks_asumsi`). Diisi oleh route agar
   * modul sumber tetap murni; modul mengembalikan array kosong.
   */
  asumsi: AsumsiMakro[];
  keterbatasan: string[];
  bukti: { skema: string; sha256: string };
}

/** subject_kind record evidence untuk ringkasan makro. */
export const SUBJECT_KIND_MAKRO = "konteks.makro";

/** Kalimat wajib: kalender rilis tidak ada di paket API. */
export const KETERBATASAN_KALENDER =
  "kalender rilis data tidak tersedia pada paket API ini";

/** Label wajib proyeksi. */
export const LABEL_PROYEKSI = "proyeksi TE, bukan target pemerintah" as const;

const TTL_INDIKATOR_DETIK = 12 * 60 * 60; // 12 jam
const TTL_PASAR_DETIK = 60 * 60; // 1 jam
const TIMEOUT_MS = 25_000;
const URL_DASAR = "https://api.tradingeconomics.com";
const TAHUN_RIWAYAT = 5;

export const KUNCI_CACHE_INDIKATOR = "te-makro-indikator";
export const KUNCI_CACHE_PASAR = "te-makro-pasar";

export interface OpsiMakro {
  /** Fungsi fetch yang dapat disuntik (tes deterministik, tanpa jaringan nyata). */
  fetchImpl?: typeof fetch;
  ttlIndikatorDetik?: number;
  ttlPasarDetik?: number;
  /** Jeda antar permintaan TE (ms); 0 pada tes dengan fetch palsu. */
  jedaMs?: number;
  /** Seam penyegelan evidence (tes murni tanpa DB). */
  simpanRecordFn?: typeof simpanRecordBawaan;
  bacaRecordFn?: typeof bacaRecordBawaan;
}

// ---------------------------------------------------------------------------
// Utilitas
// ---------------------------------------------------------------------------

function pesanGalat(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function angka(nilai: unknown): number | null {
  if (nilai === null || nilai === undefined || nilai === "") return null;
  const n = Number(nilai);
  return Number.isFinite(n) ? n : null;
}

function teks(nilai: unknown): string | null {
  return typeof nilai === "string" && nilai.trim() ? nilai.trim() : null;
}

function tanggalIso(nilai: unknown): string | null {
  const s = teks(nilai);
  if (!s) return null;
  return Number.isFinite(Date.parse(s)) ? s : null;
}

/** Awal jendela riwayat 5 tahun (1 Januari). */
function awalRiwayat(sekarang = new Date()): string {
  return `${sekarang.getUTCFullYear() - TAHUN_RIWAYAT}-01-01`;
}

const KUNCI_DIPERLUKAN = "TRADING_ECONOMICS_KEY";

// ---------------------------------------------------------------------------
// Parser (diekspor agar dapat diuji langsung)
// ---------------------------------------------------------------------------

/** Snapshot → peta Category → objek. */
export function parseSnapshot(mentah: unknown): Map<string, Record<string, unknown>> {
  const peta = new Map<string, Record<string, unknown>>();
  if (!Array.isArray(mentah)) return peta;
  for (const item of mentah) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    const kategori = teks(o.Category);
    if (kategori) peta.set(kategori, o);
  }
  return peta;
}

export function parseRiwayat(mentah: unknown): TitikRiwayat[] {
  if (!Array.isArray(mentah)) return [];
  const titik: TitikRiwayat[] = [];
  for (const item of mentah) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    const tanggal = tanggalIso(o.DateTime);
    const nilai = angka(o.Value);
    if (!tanggal || nilai === null) continue;
    titik.push({ tanggal, nilai });
  }
  titik.sort((a, b) => Date.parse(a.tanggal) - Date.parse(b.tanggal));
  // Buang duplikat tanggal (sumber kadang mengulang bulan yang sama).
  return titik.filter((t, i) => i === 0 || t.tanggal !== titik[i - 1]!.tanggal);
}

export interface ProyeksiMentah {
  diperbarui_pada: string | null;
  tahun_akhir: number | null;
  titik: TitikProyeksi[];
}

/** Proyeksi TE: q1..q4 (+ q*_date) dan YearEnd. */
export function parseProyeksi(mentah: unknown): ProyeksiMentah {
  const kosong: ProyeksiMentah = { diperbarui_pada: null, tahun_akhir: null, titik: [] };
  const baris = Array.isArray(mentah) ? mentah[0] : mentah;
  if (!baris || typeof baris !== "object") return kosong;
  const o = baris as Record<string, unknown>;

  const titik: TitikProyeksi[] = [];
  for (const n of [1, 2, 3, 4] as const) {
    const nilai = angka(o[`q${n}`]);
    const tanggal = tanggalIso(o[`q${n}_date`]);
    if (nilai === null || !tanggal) continue;
    titik.push({ tanggal, nilai, jenis: "kuartal" });
  }

  const tahunAkhirNilai = angka(o.YearEnd);
  let tahunAkhir: number | null = null;
  if (titik.length > 0) {
    const terakhir = new Date(titik[titik.length - 1]!.tanggal);
    tahunAkhir = terakhir.getUTCFullYear();
  }
  if (tahunAkhirNilai !== null && tahunAkhir !== null) {
    const tanggalAkhir = `${tahunAkhir}-12-31T00:00:00`;
    const sudahAda = titik.some(
      (t) => t.tanggal.slice(0, 10) === tanggalAkhir.slice(0, 10) && t.nilai === tahunAkhirNilai,
    );
    if (!sudahAda) titik.push({ tanggal: tanggalAkhir, nilai: tahunAkhirNilai, jenis: "tahun_akhir" });
  }

  return {
    diperbarui_pada: tanggalIso(o.ForecastLastUpdate),
    tahun_akhir: tahunAkhir,
    titik,
  };
}

interface BarisPasar {
  simbol: string;
  nama: string;
  nilai: number | null;
  ytd: number | null;
  tanggal: string | null;
}

export function parsePasar(
  komoditas: unknown,
  mataUang: unknown,
  indeks: unknown,
): Map<string, BarisPasar> {
  const peta = new Map<string, BarisPasar>();
  const semua = [komoditas, mataUang, indeks].flatMap((m) => (Array.isArray(m) ? m : []));
  for (const item of semua) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    const simbol = teks(o.Symbol);
    if (!simbol) continue;
    peta.set(simbol, {
      simbol,
      nama: teks(o.Name) ?? simbol,
      nilai: angka(o.Close),
      ytd: angka(o.YTDPercentualChange) ?? angka(o.YearlyPercentualChange),
      tanggal: tanggalIso(o.Date),
    });
  }
  return peta;
}

// ---------------------------------------------------------------------------
// Pabrik sumber (dependency injection untuk tes)
// ---------------------------------------------------------------------------

export function createAmbilMakro(opsi: OpsiMakro = {}) {
  const fetchImpl = opsi.fetchImpl ?? globalThis.fetch;
  const ttlIndikator = opsi.ttlIndikatorDetik ?? TTL_INDIKATOR_DETIK;
  const ttlPasar = opsi.ttlPasarDetik ?? TTL_PASAR_DETIK;
  const simpanRecordFn = opsi.simpanRecordFn ?? simpanRecordBawaan;
  const bacaRecordFn = opsi.bacaRecordFn ?? bacaRecordBawaan;
  const jedaMs = opsi.jedaMs ?? 250;

  // Trading Economics menolak (HTTP 409) bila terlalu banyak permintaan
  // bersamaan. Semua panggilan diserialkan dengan jeda kecil + retry.
  let rantai: Promise<unknown> = Promise.resolve();

  const tidur = (ms: number) => new Promise((r) => setTimeout(r, ms));

  async function ambilJsonSekali(url: string): Promise<unknown> {
    const resp = await fetchImpl(url, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!resp.ok) {
      const galat = new Error(`HTTP ${resp.status}`) as Error & { status?: number };
      galat.status = resp.status;
      throw galat;
    }
    return resp.json();
  }

  async function ambilJson(url: string): Promise<unknown> {
    const tugas = rantai.then(async () => {
      if (jedaMs > 0) await tidur(jedaMs);
      let galatTerakhir: unknown;
      for (let percobaan = 1; percobaan <= 3; percobaan++) {
        try {
          return await ambilJsonSekali(url);
        } catch (err) {
          galatTerakhir = err;
          const status = (err as { status?: number }).status;
          if (status !== 409 && status !== 429) throw err;
          if (percobaan < 3) await tidur(1000 * percobaan);
        }
      }
      throw galatTerakhir;
    });
    rantai = tugas.catch(() => {});
    return tugas;
  }

  function url(path: string, kunci: string): string {
    const pemisah = path.includes("?") ? "&" : "?";
    return `${URL_DASAR}${path}${pemisah}c=${encodeURIComponent(kunci)}&f=json`;
  }

  /** Ambil indikator: snapshot + riwayat 5 tahun + proyeksi per indikator. */
  async function ambilIndikator(kunci: string): Promise<{
    indikator: IndikatorMakro[];
    keterbatasan: string[];
  }> {
    const keterbatasan: string[] = [];
    let snapshot: Map<string, Record<string, unknown>> = new Map();

    try {
      snapshot = parseSnapshot(await ambilJson(url("/country/indonesia", kunci)));
      if (snapshot.size === 0) throw new Error("snapshot kosong / bentuk tidak dikenal");
    } catch (err) {
      keterbatasan.push(`snapshot indikator TE tidak dapat diambil: ${pesanGalat(err)}`);
    }

    const d1 = awalRiwayat();
    const indikator = await Promise.all(
      INDIKATOR.map(async (konfig): Promise<IndikatorMakro> => {
        const baris = snapshot.get(konfig.kategori);
        const dasar: IndikatorMakro = {
          kode: konfig.kode,
          label: konfig.label,
          kategori: konfig.kategori,
          satuan: konfig.satuan,
          nilai_terkini: angka(baris?.LatestValue),
          tanggal_rilis: tanggalIso(baris?.LatestValueDate),
          nilai_sebelumnya: angka(baris?.PreviousValue),
          sumber: teks(baris?.Source) ?? "Trading Economics",
          sumber_url: teks(baris?.SourceURL),
          frekuensi: teks(baris?.Frequency),
          riwayat: [],
          proyeksi: {
            tersedia: false,
            label: LABEL_PROYEKSI,
            diperbarui_pada: null,
            tahun_akhir: null,
            titik: [],
          },
        };

        if (!baris) {
          keterbatasan.push(`indikator ${konfig.label}: tidak ada pada snapshot TE`);
          return dasar;
        }

        const jalur = `/indicator/${encodeURIComponent(konfig.kategori.toLowerCase())}`;

        try {
          const riwayat = parseRiwayat(
            await ambilJson(`${url(`/historical/country/indonesia${jalur}`, kunci)}&d1=${d1}`),
          );
          dasar.riwayat = riwayat;
          if (riwayat.length === 0) {
            keterbatasan.push(`riwayat ${konfig.label}: kosong pada jendela ${TAHUN_RIWAYAT} tahun`);
          }
        } catch (err) {
          keterbatasan.push(`riwayat ${konfig.label} tidak dapat diambil: ${pesanGalat(err)}`);
        }

        try {
          const proyeksi = parseProyeksi(
            await ambilJson(url(`/forecast/country/indonesia${jalur}`, kunci)),
          );
          dasar.proyeksi = {
            tersedia: proyeksi.titik.length > 0,
            label: LABEL_PROYEKSI,
            diperbarui_pada: proyeksi.diperbarui_pada,
            tahun_akhir: proyeksi.tahun_akhir,
            titik: proyeksi.titik,
          };
          if (proyeksi.titik.length === 0) {
            keterbatasan.push(`proyeksi ${konfig.label}: TE tidak menyediakan angka`);
          }
        } catch (err) {
          keterbatasan.push(`proyeksi ${konfig.label} tidak dapat diambil: ${pesanGalat(err)}`);
        }

        return dasar;
      }),
    );

    return { indikator, keterbatasan };
  }

  /** Ambil pasar: Brent, WTI, USD/IDR + %YTD. */
  async function ambilPasar(kunci: string): Promise<{
    pasar: PasarMakro[];
    keterbatasan: string[];
  }> {
    const keterbatasan: string[] = [];
    let peta = new Map<string, BarisPasar>();
    try {
      const [komoditas, mataUang, indeks] = await Promise.all([
        ambilJson(url("/markets/commodity", kunci)),
        ambilJson(url("/markets/currency", kunci)),
        ambilJson(url("/markets/index", kunci)),
      ]);
      peta = parsePasar(komoditas, mataUang, indeks);
    } catch (err) {
      keterbatasan.push(`pasar TE tidak dapat diambil: ${pesanGalat(err)}`);
    }

    const daftar: Array<{
      kode: PasarMakro["kode"];
      label: string;
      satuan: string;
      kandidat: Array<{ simbol: string; nama?: string }>;
    }> = [
      {
        kode: "usd_idr",
        label: "USD/IDR",
        satuan: "IDR per USD",
        kandidat: [{ simbol: "USDIDR:CUR" }, { simbol: "USDIDR" }],
      },
      {
        kode: "brent",
        label: "Brent",
        satuan: "USD/barel",
        kandidat: [{ simbol: "CO1:COM", nama: "Brent" }],
      },
      {
        kode: "wti",
        label: "WTI",
        satuan: "USD/barel",
        kandidat: [{ simbol: "CL1:COM", nama: "Crude Oil" }],
      },
    ];

    const pasar = daftar.map((d): PasarMakro => {
      let baris = peta.get(d.kandidat[0]!.simbol);
      if (!baris) {
        const nama = d.kandidat.find((k) => k.nama)?.nama?.toLowerCase();
        if (nama) {
          baris = [...peta.values()].find((b) => b.nama.toLowerCase() === nama);
        }
      }
      if (!baris) {
        keterbatasan.push(`pasar ${d.label}: simbol tidak ditemukan pada respons TE`);
        return {
          kode: d.kode,
          label: d.label,
          satuan: d.satuan,
          nilai: null,
          perubahan_ytd_persen: null,
          tanggal: null,
          simbol: d.kandidat[0]!.simbol,
        };
      }
      return {
        kode: d.kode,
        label: d.label,
        satuan: d.satuan,
        nilai: baris.nilai,
        perubahan_ytd_persen: baris.ytd,
        tanggal: baris.tanggal,
        simbol: baris.simbol,
      };
    });

    return { pasar, keterbatasan };
  }

  return async function ambilMakro(opsiPanggil: { paksaSegar?: boolean } = {}): Promise<HasilMakro> {
    const kunci = process.env[KUNCI_DIPERLUKAN]?.trim() ?? "";
    const dasarKeterbatasan = [
      KETERBATASAN_KALENDER,
      LABEL_PROYEKSI,
      "angka TE dapat direvisi sumber tanpa pemberitahuan",
      "asumsi APBN/rujukan diisi manual pada halaman; bukan keluaran model",
    ];

    if (!kunci) {
      return {
        sumber: "Trading Economics — indikator makro & pasar",
        diambil_pada: new Date().toISOString(),
        indikator: [],
        pasar: [],
        asumsi: [],
        keterbatasan: [...dasarKeterbatasan, `${KUNCI_DIPERLUKAN} belum diset di backend`],
        bukti: { skema: "ar.evidence/1", sha256: "" },
      };
    }

    // 1) Cache indikator (12 jam) & pasar (1 jam), terpisah.
    let indikatorTersimpan = opsiPanggil.paksaSegar ? null : await bacaCache(KUNCI_CACHE_INDIKATOR);
    let pasarTersimpan = opsiPanggil.paksaSegar ? null : await bacaCache(KUNCI_CACHE_PASAR);

    let indikator: IndikatorMakro[];
    let pasar: PasarMakro[];
    let keterbatasanIndikator: string[];
    let keterbatasanPasar: string[];

    if (indikatorTersimpan) {
      const isi = indikatorTersimpan.isi as {
        indikator: IndikatorMakro[];
        keterbatasan: string[];
      };
      indikator = isi.indikator ?? [];
      keterbatasanIndikator = isi.keterbatasan ?? [];
    } else {
      const hasil = await ambilIndikator(kunci);
      indikator = hasil.indikator;
      keterbatasanIndikator = hasil.keterbatasan;
      indikatorTersimpan = { isi: hasil, diambil_pada: new Date().toISOString() };
      // Jangan mengunci kegagalan total di cache 12 jam.
      if (indikator.some((i) => i.nilai_terkini !== null)) {
        await tulisCache(
          KUNCI_CACHE_INDIKATOR,
          { indikator: hasil.indikator, keterbatasan: hasil.keterbatasan },
          ttlIndikator,
        );
        // Baca ulang agar `diambil_pada` sama persis dengan yang tersimpan di
        // disk — kunci penyegaran evidence harus stabil antar panggilan.
        const tersimpanBaru = await bacaCache(KUNCI_CACHE_INDIKATOR);
        indikatorTersimpan = tersimpanBaru ?? {
          isi: hasil,
          diambil_pada: new Date().toISOString(),
        };
      } else {
        indikatorTersimpan = null;
      }
    }

    if (pasarTersimpan) {
      const isi = pasarTersimpan.isi as { pasar: PasarMakro[]; keterbatasan: string[] };
      pasar = isi.pasar ?? [];
      keterbatasanPasar = isi.keterbatasan ?? [];
    } else {
      const hasil = await ambilPasar(kunci);
      pasar = hasil.pasar;
      keterbatasanPasar = hasil.keterbatasan;
      pasarTersimpan = { isi: hasil, diambil_pada: new Date().toISOString() };
      if (pasar.some((p) => p.nilai !== null)) {
        await tulisCache(
          KUNCI_CACHE_PASAR,
          { pasar: hasil.pasar, keterbatasan: hasil.keterbatasan },
          ttlPasar,
        );
        const tersimpanBaru = await bacaCache(KUNCI_CACHE_PASAR);
        pasarTersimpan = tersimpanBaru ?? { isi: hasil, diambil_pada: new Date().toISOString() };
      } else {
        pasarTersimpan = null;
      }
    }

    const waktu = [indikatorTersimpan?.diambil_pada, pasarTersimpan?.diambil_pada]
      .filter((x): x is string => !!x)
      .sort();
    const diambil_pada = waktu[waktu.length - 1] ?? new Date().toISOString();

    const keterbatasan = [
      ...dasarKeterbatasan,
      ...keterbatasanIndikator,
      ...keterbatasanPasar,
    ];

    // 2) Segel evidence sekali per penyegaran cache.
    const subjectKey = `te-makro@${diambil_pada}`;
    let bukti: { skema: string; sha256: string } = { skema: "ar.evidence/1", sha256: "" };
    try {
      const sudah = await bacaRecordFn(SUBJECT_KIND_MAKRO, subjectKey);
      if (sudah) {
        bukti = { skema: sudah.skema, sha256: sudah.sha256 };
      } else {
        const tersegel: Tersegel = await simpanRecordFn({
          subjectKind: SUBJECT_KIND_MAKRO,
          subjectKey,
          subjectValue: {
            indikator: indikator.map((i) => ({
              kode: i.kode,
              nilai_terkini: i.nilai_terkini,
              tanggal_rilis: i.tanggal_rilis,
              proyeksi_tahun_akhir: i.proyeksi.tahun_akhir,
              jumlah_riwayat: i.riwayat.length,
            })),
            pasar: pasar.map((p) => ({
              kode: p.kode,
              nilai: p.nilai,
              ytd_persen: p.perubahan_ytd_persen,
            })),
            keterbatasan,
          } as unknown as Json,
          authority: "derived",
          coverage:
            indikator.some((i) => i.nilai_terkini === null) || pasar.some((p) => p.nilai === null)
              ? "partial"
              : "complete",
          provenance: [
            {
              sumber: "Trading Economics",
              diambil_pada,
              jenis: "sumber_makro",
            },
          ],
          limitations: keterbatasan,
          unknowns: ["kalender rilis data tidak tersedia pada paket API ini"],
        });
        bukti = { skema: tersegel.skema, sha256: tersegel.sha256 };
      }
    } catch (err) {
      // Penyegelan gagal tidak boleh menjatuhkan endpoint; tandai jujur.
      keterbatasan.push(`penyegelan evidence makro gagal: ${pesanGalat(err)}`);
    }

    return {
      sumber: "Trading Economics — indikator makro & pasar",
      diambil_pada,
      indikator,
      pasar,
      asumsi: [],
      keterbatasan,
      bukti,
    };
  };
}

/** Instans bawaan (globalThis.fetch + evidence + cache standar). */
const ambilMakroBawaan = createAmbilMakro();

export const ambilMakro = (opsi?: { paksaSegar?: boolean }): Promise<HasilMakro> =>
  ambilMakroBawaan(opsi);
