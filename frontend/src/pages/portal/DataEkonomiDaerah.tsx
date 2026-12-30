/**
 * Data Ekonomi Daerah — halaman Portal PMP (Varian C).
 *
 * Menampilkan indikator ekonomi daerah dari BPS (tabel ekonomi_daerah di MIH):
 *   PDRB, PDRB per kapita, IPM, Kemiskinan (P0), Penduduk
 *
 * Sifat: READ-ONLY. Hanya membaca endpoint /api/ekonomi-bps/*.
 * Design system MIH: token warna (blue-900/slate), Inter, radius 22px.
 */
import { useEffect, useMemo, useState } from "react";
import { bacaPetaGeoJSON, pathProvinsi, type Provinsi } from "../../lib/geoindonesia";

type Indikator =
  | "pdrb_triwulanan_adhb" | "pdrb_triwulanan_adhk" | "pdrb_tahunan_prov"
  | "kemiskinan_p0_prov" | "kemiskinan_p0_kab" | "gini_rasio_prov"
  | "tpt_prov" | "tpt_kab"
  | "ipm_prov" | "ipm_kab"
  | "inflasi_yoy_prov" | "penduduk_prov" | "kepadatan_prov";

/** BUG 1: indikator berdata TAHUNAN (quarter_id = 0) — toggle dipaksa Tahunan */
const INDIKATOR_TAHUNAN = new Set([
  "tpt_prov", "tpt_kab", "kemiskinan_p0_prov", "kemiskinan_p0_kab",
  "ipm_prov", "ipm_kab", "gini_rasio_prov", "kepadatan_prov",
  "penduduk_prov", "pdrb_tahunan_prov",
]);

/** indikator yang tidak punya rincian kabupaten/kota */
const HANYA_PROVINSI = new Set([
  "pdrb_tahunan_prov", "pdrb_tahunan_adhk_prov",
  "gini_rasio_prov", "kepadatan_prov", "penduduk_prov",
]);

const LABEL: Record<string, string> = {
  pdrb_triwulanan_adhb: "PDRB (harga berlaku)",
  pdrb_triwulanan_adhk: "PDRB (harga konstan)",
  pdrb_tahunan_prov: "PDRB Tahunan (harga berlaku)",
  kemiskinan_p0_prov: "Kemiskinan (P0)",
  kemiskinan_p0_kab: "Kemiskinan (P0)",
  gini_rasio_prov: "Gini Rasio",
  tpt_prov: "Tingkat Pengangguran Terbuka",
  tpt_kab: "Tingkat Pengangguran Terbuka",
  ipm_prov: "Indeks Pembangunan Manusia",
  ipm_kab: "Indeks Pembangunan Manusia (seri 1996–2013)",
  inflasi_yoy_prov: "Inflasi (YoY)",
  penduduk_prov: "Jumlah Penduduk",
  kepadatan_prov: "Kepadatan Penduduk",
};

const SATUAN: Record<string, string> = {
  pdrb_berlaku: "Miliar Rp",
  ipm: "Indeks",
  kemiskinan_p0: "%",
  penduduk: "Jiwa",
};

/** format angka gaya Indonesia */
function fmt(n: number | null | undefined, desimal = 2): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—";
  return n.toLocaleString("id-ID", { minimumFractionDigits: desimal, maximumFractionDigits: desimal });
}
function fmtRingkas(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—";
  if (Math.abs(n) >= 1_000_000) return `${(n / 1_000_000).toLocaleString("id-ID", { maximumFractionDigits: 2 })} jt`;
  if (Math.abs(n) >= 1_000) return `${(n / 1_000).toLocaleString("id-ID", { maximumFractionDigits: 1 })} rb`;
  return fmt(n, 2);
}

interface RincianWilayah {
  kode_wilayah: string;
  nama_wilayah: string;
  nama_tampil?: string;
  provinsi: string | null;
  utama: { indikator: string; nilai: number | null; satuan: string | null; periode: string; tahun_data: number | null }[];
  total_pdrb: { nilai: number | null; periode: string; satuan: string | null } | null;
  sektor: { kategori: string; nilai: number | null; satuan: string | null; periode: string }[];
}

interface BarisPerbandingan {
  kode_wilayah: string; nama_wilayah: string; nama_tampil?: string; jenis?: string;
  nilai: number | null; satuan: string | null; periode: string; tahun_data: number | null;
}

function ProfilLengkapLama({ data, namaWilayah }: { data: any; namaWilayah: string }) {
  const ind = (data?.indikator ?? []).filter((x: any) => x && x.value !== null && x.value !== undefined);
  return (
    <div className="mt-5 rounded-[22px] border border-slate-200 bg-white p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-extrabold text-slate-600">Profil Lengkap — {namaWilayah}</h2>
        <span className="text-[11px] font-semibold text-slate-400">semua indikator tersedia · peringkat nasional</span>
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {ind.map((x: any, i: number) => (
          <div key={i} className="rounded-2xl border border-slate-200 px-4 py-3">
            <p className="text-[10px] font-extrabold uppercase tracking-wide text-slate-500">{String(x.label)}</p>
            <p className="mt-1 text-lg font-extrabold leading-tight text-blue-950">
              {Number(x.value).toLocaleString("id-ID", { maximumFractionDigits: 2 })}
            </p>
            <p className="text-[11px] font-semibold text-slate-500">{String(x.unit ?? "")}</p>
            <p className="mt-1 text-[10.5px] font-bold text-slate-400">
              {x.rank_nasional ? `#${x.rank_nasional} dari ${x.total_provinsi} provinsi · ${x.year}` : `Nasional · ${x.year}`}
            </p>
          </div>
        ))}
      </div>
    </div>
  );
}

function Top5SektorLama({ data }: { data: any }) {
  const top5 = (data?.top5_sektor ?? data?.sektor ?? []).slice(0, 5);
  if (!top5.length) return null;
  const maksTop = Math.max(...top5.map((s: any) => Number(s.value) || 0), 1);
  const total = Number(data?.total_pdrb) || 0;
  return (
    <div className="mt-5 rounded-[22px] border border-slate-200 bg-white p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-extrabold text-slate-600">Top 5 Sektor PDRB (lapangan usaha)</h2>
        <span className="text-[11px] font-semibold text-slate-400">angka triwulanan berjalan</span>
      </div>
      <div className="space-y-2">
        {top5.map((s: any, i: number) => {
          const v = Number(s.value);
          const pct = (v / maksTop) * 100;
          const porsi = total > 0 ? (v / total) * 100 : 0;
          return (
            <div key={i}>
              <div className="mb-1 flex items-center justify-between text-[11.5px]">
                <span className="font-semibold text-slate-700">{String(s.label)}</span>
                <span className="font-bold text-slate-600">
                  {v.toLocaleString("id-ID", { maximumFractionDigits: 2 })}
                  <span className="ml-2 font-semibold text-slate-400">{porsi.toFixed(1)}%</span>
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                <div className="h-full rounded-full bg-blue-600" style={{ width: `${pct}%` }} />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}


export default function DataEkonomiDaerah() {
  const [indikator, setIndikator] = useState<Indikator>("pdrb_triwulanan_adhb");
  const [sektor, setSektor] = useState("2022");
  const [daftarSektor, setDaftarSektor] = useState<{ sector_id: number; code: string; label: string }[]>([]);
  const [ringkasanProv, setRingkasanProv] = useState<any>(null);
  const [provinsi, setProvinsi] = useState("Jawa Tengah");
  const [level, setLevel] = useState<"indonesia" | "provinsi">("indonesia");
  const [agregatProvinsi, setAgregatProvinsi] = useState<{
    provinsi: string; kode: string; nilai: number | null;
    tahun_data?: number | null; periode?: string;
  }[]>([]);
  // peta nama provinsi (menurut peta) → kode BPS, untuk kueri ke endpoint
  const [petaProvinsi, setPetaProvinsi] = useState<Record<string, string>>({});
  // nilai NASIONAL (kode 9999) — dipakai badge & garis tren (BUKAN peta/ranking)
  const [benchmark, setBenchmark] = useState<{
    nilai: number | null; satuan: string; periode: string;
    garis_tren: boolean; label?: string;
  } | null>(null);
  // mode periode: triwulanan (default) atau tahunan
  /* auto-drill-down: indikator provinsi → kab/kota saat provinsi diklik */
  const VAR_KAB: Record<string, string> = {
    pdrb_triwulanan_adhb: "pdrb_triwulanan_adhb_kab",
    pdrb_triwulanan_adhk: "pdrb_triwulanan_adhk_kab",
    kemiskinan_p0_prov: "kemiskinan_p0_kab",
    tpt_prov: "tpt_kab",
    ipm_prov: "ipm_kab",
  };
  const indikatorEfektif =
    level === "provinsi" && VAR_KAB[indikator] ? VAR_KAB[indikator] : indikator;

  const [mode, setMode] = useState<"triwulanan" | "tahunan">("triwulanan");
  // BUG 4: label sektor dari bps_sectors (mis. 2022 → "TOTAL PDRB")
  const [labelSektor, setLabelSektor] = useState<string | null>(null);
  const [perbandingan, setPerbandingan] = useState<BarisPerbandingan[]>([]);
  const [memuat, setMemuat] = useState(true);
  const [galat, setGalat] = useState("");
  const [sorot, setSorot] = useState<string | null>(null);   // wilayah terpilih (klik)
  const [hover, setHover] = useState<string | null>(null);    // wilayah di-hover di peta
  const [detail, setDetail] = useState<RincianWilayah | null>(null);
  const [memuatDetail, setMemuatDetail] = useState(false);

  /* ── agregat per provinsi (peta Indonesia) ── */
  useEffect(() => {
    const kat = indikator.startsWith("pdrb_") && sektor ? `&kategori=${encodeURIComponent(sektor)}` : "";
    fetch(`/api/ekonomi-bps/provinsi?indikator=${indikatorEfektif}${kat}`)
      .then((r) => r.json())
      .then((d) => {
        // urutkan menurun secara numerik (jangan andalkan urutan dari server)
        const arr = (d.data ?? []) as {
          kode_wilayah: string; nama_wilayah: string; nilai: number | null;
          tahun_data?: number | null; periode?: string;
        }[];
        // simpan peta nama → kode agar klik peta dapat diterjemahkan ke kode BPS
        const map: Record<string, string> = {};
        for (const x of arr) map[kunciPeta(x.nama_wilayah)] = x.kode_wilayah;
        setPetaProvinsi((lama) => ({ ...lama, ...map }));
        setAgregatProvinsi(
          arr.map((x) => ({
            provinsi: x.nama_wilayah, kode: x.kode_wilayah, nilai: x.nilai,
            tahun_data: x.tahun_data ?? null, periode: x.periode ?? "",
          })).sort((a, b) => (b.nilai ?? -Infinity) - (a.nilai ?? -Infinity)),
        );
      })
      .catch(() => setAgregatProvinsi([]));
  }, [indikator, sektor]);

  /* ── BUG 4: label sektor (2022 → "TOTAL PDRB") ── */
  useEffect(() => {
    if (!indikator.startsWith("pdrb_") || !sektor) { setLabelSektor(null); return; }
    fetch(`/api/ekonomi-bps/sektor-label?kategori=${encodeURIComponent(sektor)}`)
      .then((r) => r.json())
      .then((d) => setLabelSektor(d.label ?? null))
      .catch(() => setLabelSektor(null));
  }, [indikator, sektor]);

  /* ── BUG 1: indikator tahunan → otomatis mode Tahunan ── */
  useEffect(() => {
    if (INDIKATOR_TAHUNAN.has(indikator)) setMode("tahunan");
  }, [indikator]);

  /* ── nilai nasional (benchmark) ── */
  useEffect(() => {
    const kat = indikator.startsWith("pdrb_") && sektor ? `&kategori=${encodeURIComponent(sektor)}` : "";
    fetch(`/api/ekonomi-bps/benchmark?indikator=${indikatorEfektif}&mode=${mode}${kat}`)
      .then((r) => r.json())
      .then((d) => setBenchmark(d.nasional ?? null))
      .catch(() => setBenchmark(null));
    }, [indikator, sektor, mode]);

  /* ── deret waktu (tren) — default INDONESIA, ikut wilayah yang diklik ── */
  const [tren, setTren] = useState<{ periode: string; nilai: number | null }[]>([]);
  useEffect(() => {
    const kodeWilayah = level === "provinsi"
      ? (petaProvinsi[kunciPeta(provinsi)] ?? "9999")
      : "9999";
    const kat = indikator.startsWith("pdrb_") && sektor ? `&kategori=${encodeURIComponent(sektor)}` : "";
    fetch(`/api/ekonomi-bps/tren?kode=${kodeWilayah}&indikator=${indikatorEfektif}&mode=${mode}${kat}`)
      .then((r) => r.json())
      .then((d) => setTren(d.titik ?? []))
      .catch(() => setTren([]));
  }, [indikator, sektor, mode, level, provinsi, petaProvinsi]);

  /* ── daftar sektor (khusus PDRB) ── */
  useEffect(() => {
    if (!indikator.startsWith("pdrb_")) { setDaftarSektor([]); setSektor(""); return; }
    fetch(`/api/ekonomi-bps/kategori?indikator=${indikatorEfektif}`)
      .then((r) => r.json())
      .then((d) => {
        const daftar = (d.kategori ?? []) as { sector_id: number; code: string; label: string }[];
        setDaftarSektor(daftar);
        setSektor((s) => (daftar.some((x) => String(x.sector_id) === s)
          ? s
          : String(daftar.find((x) => x.code === "TOTAL")?.sector_id ?? daftar[0]?.sector_id ?? "")));
      })
      .catch(() => setDaftarSektor([]));
  }, [indikator]);

  /* ── wilayah + perbandingan ── */
  useEffect(() => {
    let batal = false;
    setMemuat(true);
    setGalat("");
    const kat = indikator.startsWith("pdrb_") && sektor ? `&kategori=${encodeURIComponent(sektor)}` : "";
    // kode dari petaProvinsi berbentuk 4 digit ("6500"); endpoint memakai
    // province_code 2 digit ("65") → potong 2 digit pertama
    const kodePenuh = petaProvinsi[kunciPeta(provinsi)] ?? provinsi;
    const kodeProv = /^\d{4}$/.test(kodePenuh) ? kodePenuh.slice(0, 2) : kodePenuh;
    fetch(`/api/ekonomi-bps/perbandingan?indikator=${indikatorEfektif}&provinsi=${encodeURIComponent(kodeProv)}${kat}`)
      .then((r) => r.json())
      .then((d) => { if (!batal) setPerbandingan(d.data ?? []); })
      .catch((e) => { if (!batal) setGalat(String(e)); })
      .finally(() => { if (!batal) setMemuat(false); });
    return () => { batal = true; };
  }, [indikator, provinsi, sektor, petaProvinsi]);

  /* ── rincian wilayah terpilih (klik peta / baris tabel) ── */
  useEffect(() => {
    if (!sorot) { setDetail(null); return; }
    const baris = perbandingan.find(
      (r) => kunciPeta(r.nama_tampil ?? r.nama_wilayah) === kunciPeta(sorot),
    );
    if (!baris) { setDetail(null); return; }
    let batal = false;
    setMemuatDetail(true);
    fetch(`/api/ekonomi-bps/rincian?kode=${baris.kode_wilayah}`)
      .then((r) => r.json())
      .then((d) => { if (!batal) setDetail(d); })
      .catch(() => { if (!batal) setDetail(null); })
      .finally(() => { if (!batal) setMemuatDetail(false); });
    return () => { batal = true; };
  }, [sorot, perbandingan]);

  /* ── kode wilayah aktif (untuk panel AI & detail provinsi) ── */
  const kodeProvinsiAktif = useMemo(
    () => (petaProvinsi[kunciPeta(provinsi)] ?? "").slice(0, 4),
    [petaProvinsi, provinsi],
  );
  const kodeAktif = level === "indonesia" ? "9999" : kodeProvinsiAktif;
  /* ambil profil lengkap wilayah (untuk Baris 2 & Rincian Wilayah) */
  useEffect(() => {
    let batal = false;
    fetch(`/api/ekonomi-bps/provinsi/${kodeAktif || "9999"}/ringkasan?indikator=${indikatorEfektif}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (!batal) setRingkasanProv(d); })
      .catch(() => { if (!batal) setRingkasanProv(null); });
    return () => { batal = true; };
  }, [kodeAktif, indikatorEfektif]);

  /* ── data yang ditampilkan tabel (dipakai ringkas, KPI, bar & peta) ── */
  const sumber = useMemo(() => {
    // level Indonesia → ringkasan antar provinsi; level provinsi → antar kabupaten
    return level === "indonesia"
      ? agregatProvinsi.map((x) => ({
          nama_wilayah: x.provinsi,
          nama_tampil: x.provinsi,
          nilai: x.nilai,
          kode_wilayah: x.kode,
          tahun_data: x.tahun_data ?? null,
          periode: x.periode ?? "",
        }))
      : perbandingan.map((x) => ({
          nama_wilayah: x.nama_wilayah,
          nama_tampil: x.nama_tampil,
          nilai: x.nilai,
          kode_wilayah: x.kode_wilayah,
          tahun_data: x.tahun_data ?? null,
          periode: x.periode ?? "",
        }));
  }, [level, agregatProvinsi, perbandingan]);

  /* ── nilai kunci (dari sumber) ── */
  const ringkas = useMemo(() => {
    const nilai = sumber.map((x) => x.nilai).filter((v): v is number => v !== null);
    if (!nilai.length) return null;
    return {
      tertinggi: sumber[0],
      terendah: sumber[sumber.length - 1],
      rata: nilai.reduce((a, b) => a + b, 0) / nilai.length,
      jumlah: nilai.length,
    };
  }, [perbandingan, agregatProvinsi, level]);

  // nilai maksimum dari data yang BENAR-BENAR ditampilkan tabel (sumber),
  // supaya bar baris #1 = 100% dan baris lain proporsional.
  const nilaiMaks = useMemo(() => {
    const arr = sumber.map((x) => x.nilai ?? 0).filter((v) => Number.isFinite(v) && v > 0);
    return arr.length ? Math.max(...arr) : 0;
  }, [sumber]);

  // peta: level Indonesia → agregat provinsi; level provinsi → nilai kabupaten
  const nilaiPeta = useMemo(() => {
    const m: Record<string, number> = {};
    if (level === "indonesia") {
      for (const r of agregatProvinsi) {
        if (r.nilai === null || r.nilai === undefined) continue;
        const alias = ALIAS_PROVINSI_SEMUA[r.provinsi.toLowerCase().trim()];
        m[kunciPeta(r.provinsi)] = r.nilai;              // nama BPS
        if (alias) m[kunciPeta(alias)] = r.nilai;        // nama GeoJSON
      }
      return m;
    }
    for (const r of perbandingan) {
      if (r.nilai !== null) m[kunciPeta(r.nama_tampil ?? r.nama_wilayah)] = r.nilai;
    }
    return m;
  }, [level, agregatProvinsi, perbandingan]);

  return (
    <div className="mx-auto max-w-[1800px] px-4 py-8 pb-20 sm:px-6 lg:px-8">
      {/* judul + filter */}
      <div className="flex flex-wrap items-end justify-between gap-4 pb-4">
        <div>
          <p className="text-[10px] font-extrabold uppercase tracking-widest text-blue-900">Dashboard</p>
          <h1 className="mt-0.5 text-2xl font-extrabold tracking-tight text-slate-900">Data Ekonomi Daerah</h1>
          <p className="mt-0.5 text-[13px] leading-snug text-slate-600">
            Indikator ekonomi daerah bersumber dari Badan Pusat Statistik.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select value={indikator} onChange={(e) => setIndikator(e.target.value as Indikator)}
            className="h-10 w-full rounded-full border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50 sm:w-56">
            <optgroup label="PDRB — provinsi & kabupaten/kota">
              <option value="pdrb_triwulanan_adhb">PDRB (harga berlaku) — Triwulanan</option>
              <option value="pdrb_triwulanan_adhk">PDRB (harga konstan) — Triwulanan</option>
              <option value="pdrb_tahunan_prov">PDRB (harga berlaku) — Tahunan</option>
            </optgroup>
            <optgroup label="Kemiskinan">
              <option value="kemiskinan_p0_prov">Kemiskinan (P0)</option>
              <option value="gini_rasio_prov">Gini Rasio</option>
            </optgroup>
            <optgroup label="Ketenagakerjaan">
              <option value="tpt_prov">Tingkat Pengangguran Terbuka (TPT)</option>
            </optgroup>
            <optgroup label="IPM">
              <option value="ipm_prov">Indeks Pembangunan Manusia (IPM)</option>
            </optgroup>
            <optgroup label="Lainnya">
              <option value="inflasi_yoy_prov">Inflasi (YoY)</option>
              <option value="penduduk_prov">Jumlah Penduduk</option>
              <option value="kepadatan_prov">Kepadatan Penduduk</option>
            </optgroup>
          </select>
          {indikator.startsWith("pdrb_") && daftarSektor.length > 0 && (
            <select value={sektor} onChange={(e) => setSektor(e.target.value)}
              className="h-10 w-full rounded-full border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50 sm:w-72">
              {daftarSektor.map((s) => (
                <option key={s.sector_id} value={String(s.sector_id)}>Sektor: {s.label}</option>
              ))}
            </select>
          )}
          {/* toggle periode: triwulanan / tahunan */}
          <div className="flex h-10 items-center rounded-full border border-slate-300 bg-white p-1">
            {(["triwulanan", "tahunan"] as const).map((m) => (
              <button key={m} onClick={() => setMode(m)}
                className={`h-8 rounded-full px-4 text-sm font-bold capitalize transition-colors ${
                  mode === m ? "bg-blue-900 text-white" : "text-slate-600 hover:bg-slate-50"
                }`}>
                {m}
              </button>
            ))}
          </div>
          {/* Provinsi TIDAK memakai dropdown — dipilih dengan klik di peta
              (Indonesia → klik provinsi → kabupaten). */}
          {level === "provinsi" && (
            <span className="flex h-10 items-center gap-2 rounded-full border border-blue-200 bg-blue-50 px-4 text-sm font-bold text-blue-900">
              {provinsi}
              <button onClick={() => { setLevel("indonesia"); setSorot(null); }}
                className="text-blue-700 hover:text-blue-900" title="Kembali ke Indonesia">
                ✕
              </button>
            </span>
          )}
        </div>
      </div>

      {/* kartu kunci */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kartu label={`${LABEL[indikator]} — tertinggi`} nilai={ringkas?.tertinggi?.nama_tampil ?? ringkas?.tertinggi?.nama_wilayah ?? "—"}
          nilai2={ringkas?.tertinggi ? fmt(ringkas.tertinggi.nilai) : "—"} satuan={SATUAN[indikator]} />
        <Kartu label="Rata-rata" nilai={fmtRingkas(ringkas?.rata)} satuan={SATUAN[indikator]} />
        <Kartu label={`${LABEL[indikator]} — terendah`} nilai={ringkas?.terendah?.nama_tampil ?? ringkas?.terendah?.nama_wilayah ?? "—"}
          nilai2={ringkas?.terendah ? fmt(ringkas.terendah.nilai) : "—"} satuan={SATUAN[indikator]} />
        <Kartu label={level === "indonesia" ? "Provinsi berdata" : "Wilayah berdata"}
          nilai={String(ringkas?.jumlah ?? 0)}
          satuan={level === "indonesia" ? "provinsi" : "kabupaten/kota"} />
      </div>

      {/* tata letak 2 kolom: kiri = peta + rincian, kanan = tabel (scroll sendiri) */}
      <div className="mt-4 grid gap-5 lg:grid-cols-[1.5fr_1fr]">
        {/* ── kolom kiri ── */}
        <div className="space-y-5">
      {/* peta */}
      <div className="rounded-[22px] border border-slate-200 bg-white p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-extrabold text-slate-600">
            Sebaran {LABEL[indikator]}
            {indikator.startsWith("pdrb_") && sektor
              ? ` — ${labelSektor ?? sektor}`
              : ""}
            {level === "indonesia" ? " — Indonesia (klik provinsi)" : ` — ${provinsi}`}
          </h2>
          <div className="flex items-center gap-2">
            {/* badge benchmark nasional (kode 9999) — terpisah dari peta/ranking */}
            {benchmark?.nilai !== null && benchmark?.nilai !== undefined && (
              <span
                title={`Nilai nasional (benchmark) — ${benchmark.periode}`}
                className="inline-flex items-center gap-1.5 rounded-full border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-bold text-blue-900">
                <span className="text-[10px] font-extrabold uppercase tracking-wider text-blue-700">
                  {benchmark.label ?? "Nasional"}
                </span>
                <span className="tabular-nums">
                  {fmt(benchmark.nilai)} {benchmark.satuan === "Persen" ? "%" : benchmark.satuan === "Indeks" ? "" : ""}
                </span>
                {benchmark.periode && (
                  <span className="text-[10px] font-semibold text-blue-700/80">· {benchmark.periode}</span>
                )}
              </span>
            )}
            {level === "provinsi" && (
              <button onClick={() => { setLevel("indonesia"); setSorot(null); }}
                className="rounded-full border border-slate-300 px-3 py-1.5 text-xs font-bold text-slate-600 hover:bg-slate-50">
                ← Kembali ke Indonesia
              </button>
            )}
          </div>
        </div>
        <div className="overflow-hidden rounded-2xl bg-slate-50">
          {indikatorEfektif === "ipm_kab" && (
            <div className="mb-2 flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11.5px] font-medium text-amber-800">
              <span>ℹ️</span>
              <span>Data kab/kota IPM menggunakan seri lama BPS (1996–2013)</span>
            </div>
          )}
          <PetaSebaran
            provinsi={provinsi}
            nilai={nilaiPeta}
            terpilih={sorot}
            onPilih={setSorot}
            onHover={setHover}
            mode={perbandingan.length > 0 ? level : "indonesia"}
            onKlikProvinsi={(nama) => {
              // nama dari peta bisa berbeda dari nama BPS → samakan dulu
              const keBps = ALIAS_BPS[nama.toLowerCase().trim()] ?? nama;
              setProvinsi(keBps);
              setLevel("provinsi");
              setSorot(null);
            }}
          />
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-3 text-[11.5px] font-semibold text-slate-500">
          <span className="flex items-center gap-2">
            Rendah
            <span className="flex h-2.5 overflow-hidden rounded-full">
              {["#dbeafe", "#bfdbfe", "#93c5fd", "#60a5fa", "#3b82f6", "#2563eb", "#1d4ed8", "#1e3a8a"].map((w) => (
                <i key={w} className="h-2.5 w-4" style={{ background: w }} />
              ))}
            </span>
            Tinggi
          </span>
          <span className="text-slate-400">·</span>
          <span>Klik wilayah untuk menyorot barisnya di tabel</span>
          {sorot && (
            <button onClick={() => setSorot(null)}
              className="rounded-full border border-slate-300 px-3 py-0.5 text-slate-600 hover:bg-slate-50">
              Hapus sorotan: {sorot} ✕
            </button>
          )}
        </div>
      </div>

      {/* rincian wilayah terpilih (Cara A) */}
      {sorot && (
        <div className="rounded-[22px] border border-slate-200 bg-white p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-[11px] font-extrabold uppercase tracking-widest text-blue-900">Rincian wilayah</p>
              <h2 className="mt-1 text-xl font-extrabold tracking-tight text-blue-950">
                {detail?.nama_tampil ?? detail?.nama_wilayah ?? sorot}
              </h2>
              <p className="text-xs font-semibold text-slate-500">
                {detail?.provinsi ?? provinsi}
                {detail?.total_pdrb?.periode ? ` · data ${detail.total_pdrb.periode}` : ""}
              </p>
            </div>
            <button onClick={() => setSorot(null)}
              className="rounded-full border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-50">
              Tutup
            </button>
          </div>

          {memuatDetail && <p className="text-sm text-slate-500">Memuat rincian…</p>}

          {detail && (
            <>
              {/* kartu indikator utama */}
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                {detail.utama.map((u) => (
                  <div key={u.indikator} className="rounded-2xl bg-slate-50 p-4">
                    <p className="text-[10.5px] font-extrabold uppercase tracking-wide text-slate-500">
                      {LABEL[u.indikator] ?? u.indikator}
                    </p>
                    <p className="mt-1.5 text-xl font-extrabold tracking-tight text-blue-950">
                      {u.indikator === "penduduk" ? fmt(u.nilai, 0) : fmt(u.nilai)}
                    </p>
                    <p className="text-[11px] font-semibold text-slate-500">
                      {u.satuan ?? ""}{u.tahun_data ? ` · ${u.tahun_data}` : ""}
                    </p>
                  </div>
                ))}
              </div>

              {/* tabel sektor PDRB */}
              {detail.sektor.length > 0 && (
                <div className="mt-5">
                  <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
                    <h3 className="text-sm font-extrabold text-slate-600">
                      PDRB menurut lapangan usaha
                    </h3>
                    {detail.total_pdrb && (
                      <p className="text-xs font-semibold text-slate-500">
                        Total PDRB: <span className="font-extrabold text-blue-950">
                          {fmt(detail.total_pdrb.nilai)} {detail.total_pdrb.satuan ?? ""}
                        </span> · {detail.total_pdrb.periode}
                      </p>
                    )}
                  </div>
                  <div className="max-h-[340px] overflow-auto">
                    <table className="w-full border-collapse text-sm">
                      <thead className="sticky top-0 bg-white">
                        <tr>
                          <th className="border-b-2 border-slate-200 px-3 py-2 text-left text-[11px] font-extrabold uppercase tracking-wide text-slate-500">Lapangan Usaha</th>
                          <th className="border-b-2 border-slate-200 px-3 py-2 text-right text-[11px] font-extrabold uppercase tracking-wide text-slate-500">Nilai</th>
                          <th className="border-b-2 border-slate-200 px-3 py-2 text-left text-[11px] font-extrabold uppercase tracking-wide text-slate-500">Porsi</th>
                        </tr>
                      </thead>
                      <tbody>
                        {detail.sektor.map((s) => {
                          const maks = Math.max(...detail.sektor.map((x) => x.nilai ?? 0), 1);
                          return (
                            <tr key={s.kategori}>
                              <td className="border-b border-slate-100 px-3 py-2 font-semibold text-slate-800">{s.kategori}</td>
                              <td className="border-b border-slate-100 px-3 py-2 text-right font-semibold tabular-nums text-slate-900">
                                {fmt(s.nilai)}
                              </td>
                              <td className="border-b border-slate-100 px-3 py-2">
                                <div className="h-1.5 w-full min-w-[60px] rounded-full bg-blue-100">
                                  <div className="h-1.5 rounded-full bg-blue-800"
                                    style={{ width: `${Math.min(100, ((s.nilai ?? 0) / maks) * 100)}%` }} />
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  <p className="mt-3 text-[11.5px] text-slate-500">
                    Satuan: {detail.sektor[0]?.satuan ?? "Miliar Rupiah"} · {detail.sektor[0]?.periode ?? ""}
                  </p>
                </div>
              )}
            </>
          )}
        </div>
      )}

        </div>

        {/* ── kolom kanan: tabel perbandingan ── */}
        <div className="rounded-[22px] border border-slate-200 bg-white p-5">
        <h2 className="mb-4 text-sm font-extrabold text-slate-600">
          {level === "indonesia"
            ? `Ringkasan antar provinsi — ${LABEL[indikator]}`
            : `Perbandingan kabupaten/kota — ${LABEL[indikator]}`}
          {indikator.startsWith("pdrb_") && sektor
            ? ` · ${labelSektor ?? "TOTAL PDRB"}`
            : ""}
        </h2>
        {galat && <p className="mb-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-600">{galat}</p>}
        {memuat ? (
          <p className="text-sm text-slate-500">Memuat data…</p>
        ) : level === "provinsi" && (HANYA_PROVINSI.has(indikator) || perbandingan.length === 0) ? (
          <div className="rounded-[18px] border border-blue-200 bg-blue-50 p-4">
            <p className="text-[13px] font-bold text-blue-950">
              Data kabupaten/kota tidak tersedia untuk {LABEL[indikator]}
            </p>
            <p className="mt-1.5 text-[12.5px] leading-relaxed text-blue-900">
              Indikator ini hanya tersedia pada tingkat provinsi (sumber BPS).
              Profil lengkap <strong className="font-semibold">{rapikanNama(provinsi)}</strong> —
              termasuk PDRB, kemiskinan, TPT, gini, IPM, inflasi, penduduk, dan kepadatan
              beserta peringkat nasional — ditampilkan di panel bawah.
            </p>
            <button onClick={() => { setLevel("indonesia"); setSorot(null); }}
              className="mt-3 rounded-full border border-blue-300 bg-white px-3.5 py-1.5 text-xs font-bold text-blue-900 transition hover:bg-blue-100">
              ← Kembali ke peta Indonesia
            </button>
          </div>
        ) : (level === "indonesia" ? agregatProvinsi : perbandingan).length === 0 ? (
          <p className="text-sm text-slate-500">
            {level === "indonesia"
              ? "Belum ada data. Pengambilan otomatis berjalan setiap bulan."
              : `Belum ada data untuk ${provinsi}. Pengambilan otomatis berjalan setiap bulan.`}
          </p>
        ) : (
          <div className="max-h-[420px] overflow-auto lg:max-h-[calc(100vh-330px)]">
            <table className="w-full border-collapse text-sm">
              <thead className="sticky top-0 bg-white">
                <tr>
                  <th className="border-b-2 border-slate-200 px-3 py-2 text-left text-[11px] font-extrabold uppercase tracking-wide text-slate-500">#</th>
                  <th className="border-b-2 border-slate-200 px-3 py-2 text-left text-[11px] font-extrabold uppercase tracking-wide text-slate-500">{level === "indonesia" ? "Provinsi" : "Kabupaten/Kota"}</th>
                  <th className="border-b-2 border-slate-200 px-3 py-2 text-right text-[11px] font-extrabold uppercase tracking-wide text-slate-500">{LABEL[indikator]}</th>
                  <th className="border-b-2 border-slate-200 px-3 py-2 text-left text-[11px] font-extrabold uppercase tracking-wide text-slate-500">Perbandingan</th>
                  <th className="border-b-2 border-slate-200 px-3 py-2 text-left text-[11px] font-extrabold uppercase tracking-wide text-slate-500">Tahun</th>
                </tr>
              </thead>
              <tbody>
                {(level === "indonesia"
                  ? agregatProvinsi.map((x) => ({
                      kode_wilayah: x.provinsi, nama_wilayah: x.provinsi, nama_tampil: x.provinsi,
                      nilai: x.nilai, satuan: null,
                      periode: x.periode ?? "", tahun_data: x.tahun_data ?? null,
                    }))
                  : perbandingan
                ).map((r, i) => (
                  <tr key={r.kode_wilayah}
                    onClick={() => {
                      if (level !== "indonesia") return;
                      const nm = r.nama_tampil ?? r.nama_wilayah;
                      if (nm) {
                        setProvinsi(nm);
                        setLevel("provinsi");
                      }
                    }}
                    className={`${
                      sedangDisorot(r, sorot, hover)
                        ? "bg-blue-100 shadow-[inset_4px_0_0_0_#1e3a8a]"
                        : ""
                    } ${level === "indonesia" ? "cursor-pointer hover:bg-slate-50" : ""}`}>
                    <td className="border-b border-slate-100 px-3 py-2 font-bold text-slate-400">{i + 1}</td>
                    <td className={`border-b border-slate-100 px-3 py-2 ${
                      sedangDisorot(r, sorot, hover) ? "font-extrabold text-blue-950" : "font-semibold text-slate-800"
                    }`}>{rapikanNama(r.nama_tampil ?? r.nama_wilayah)}</td>
                    <td className="border-b border-slate-100 px-3 py-2 text-right font-semibold tabular-nums text-slate-900">{fmt(r.nilai)}</td>
                    <td className="border-b border-slate-100 px-3 py-2">
                      <div className="h-1.5 w-full max-w-[140px] overflow-hidden rounded-full bg-blue-100">
                        <div className="h-1.5 rounded-full bg-blue-800"
                          style={{ width: `${Math.min(100, ((r.nilai ?? 0) / nilaiMaks) * 100)}%` }} />
                      </div>
                    </td>
                    <td className="border-b border-slate-100 px-3 py-2 text-slate-500">
                      {r.periode
                        ? r.periode
                            .replace(/Triwulan III/i, "TW III")
                            .replace(/Triwulan II/i, "TW II")
                            .replace(/Triwulan I\b/i, "TW I")
                            .replace(/\s*-\s*/g, " ")
                            .trim()
                        : (r.tahun_data ?? "")}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-4 flex items-start gap-2 text-[11.5px] leading-relaxed text-slate-500">
          <span>ℹ️</span>
          <span>
            Sumber: Badan Pusat Statistik · data disalin berkala · angka tahun berjalan bersifat sementara
            dan dapat direvisi BPS.
          </span>
        </p>
        </div>
      </div>

      {/* ═══ BAGIAN 2: grid bawah — kiri grafik tren, kanan Ringkasan AI ═══ */}
      {/* ══ BARIS 2 — Profil Lengkap Wilayah (full width) ══ */}
      <ProfilLengkapLama data={ringkasanProv} namaWilayah={level === "indonesia" ? "Indonesia" : rapikanNama(String(provinsi))} />

      {/* ══ BARIS 3 — Ringkasan AI + Chat (kiri) | Rincian Wilayah (kanan) ══ */}
      <div className="mt-5 grid gap-5 lg:grid-cols-[1.5fr_1fr]">
        {/* ── kiri: Ringkasan AI + Chat ── */}
        <PanelRingkasanAI
          regionKode={kodeAktif}
          regionNama={level === "provinsi" ? rapikanNama(provinsi) : "Indonesia"}
          indikator={indikator}
          sektor={sektor}
          mode={mode}
        />
        {/* ── kanan: Rincian Wilayah (Top 5 Sektor) ── */}
        <Top5SektorLama data={ringkasanProv} />
      </div>

      {/* ══ BARIS 4 — Grafik Tren (full width) ══ */}
      <div className="mt-5">
        <div className="rounded-[22px] border border-slate-200 bg-white p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-extrabold text-slate-600">
              Tren {LABEL[indikator]} — {level === "provinsi" ? rapikanNama(provinsi) : "Indonesia"}
              <span className="ml-2 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-slate-500">
                {mode}
              </span>
            </h2>
            {benchmark?.garis_tren && benchmark.nilai !== null && (
              <span className="text-[11px] font-semibold text-slate-500">
                ┈ garis putus-putus = nasional ({fmt(benchmark.nilai)})
              </span>
            )}
          </div>
          <GrafikTren titik={tren} benchmark={benchmark} />
        </div>
      </div>

      {/* ═══ BAGIAN 3: Panel Detail Lengkap Provinsi (muncul saat provinsi diklik) ═══ */}
      {level === "provinsi" && provinsi && (
        <PanelDetailProvinsi kode={kodeProvinsiAktif} nama={rapikanNama(provinsi)} />
      )}
    </div>
  );
}

/** baris tabel disorot bila wilayahnya dipilih (klik) atau di-hover di peta */
/** Render markdown ringan (heading, bold, bullet) untuk panel AI. */
function renderMarkdown(teks: string) {
  const baris = teks.split(/\r?\n/);
  const keluar: React.ReactNode[] = [];
  let daftar: string[] = [];
  const tutupDaftar = (kunci: string) => {
    if (!daftar.length) return;
    keluar.push(
      <ul key={kunci} className="my-1.5 list-disc space-y-1 pl-5 text-slate-700">
        {daftar.map((t, i) => (
          <li key={i} dangerouslySetInnerHTML={{ __html: tebal(t) }} />
        ))}
      </ul>,
    );
    daftar = [];
  };
  const tebal = (t: string) =>
    t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/\*\*(.+?)\*\*/g, "<strong class=\"font-semibold text-slate-900\">$1</strong>")
      .replace(/`(.+?)`/g, '<code class="rounded bg-slate-100 px-1 py-0.5 text-[12px]">$1</code>');
  baris.forEach((b, i) => {
    const t = b.trim();
    const kunci = `md-${i}`;
    if (!t) { tutupDaftar(kunci); return; }
    const judul = t.match(/^(#{1,6})\s+(.*)$/);
    if (judul) {
      tutupDaftar(kunci);
      const tingkat = judul[1].length;
      const kelas = tingkat <= 2
        ? "mt-3 mb-1 text-[13px] font-semibold text-slate-900"
        : "mt-2.5 mb-1 text-[12px] font-semibold text-slate-800";
      keluar.push(<p key={kunci} className={kelas} dangerouslySetInnerHTML={{ __html: tebal(judul[2]) }} />);
      return;
    }
    const butir = t.match(/^[-*+]\s+(.*)$/);
    if (butir) { daftar.push(butir[1]); return; }
    tutupDaftar(kunci);
    keluar.push(<p key={kunci} className="my-1.5 text-slate-700" dangerouslySetInnerHTML={{ __html: tebal(t) }} />);
  });
  tutupDaftar("md-akhir");
  return keluar;
}

function sedangDisorot(baris: BarisPerbandingan, terpilih: string | null, hover: string | null): boolean {
  const a = kunciPeta(baris.nama_tampil ?? baris.nama_wilayah);
  return (!!terpilih && kunciPeta(terpilih) === a) ||
         (!!hover && kunciPeta(hover) === a);
}

/* ── komponen kecil ── */
function Kartu({ label, nilai, nilai2, satuan }: { label: string; nilai: string; nilai2?: string; satuan: string }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white px-4 py-3">
      <p className="text-[10px] font-extrabold uppercase tracking-wide text-slate-500">{label}</p>
      <p className="mt-1 text-lg font-extrabold leading-tight tracking-tight text-blue-950">{nilai2 ?? nilai}</p>
      {nilai2 && <p className="text-[11px] font-semibold text-slate-600">{nilai}</p>}
      <p className="text-[11px] font-semibold text-slate-500">{satuan}</p>
    </div>
  );
}

/** alias nama provinsi: BPS memakai nama resmi, GeoJSON memakai nama ringkas */
/** nama peta (GeoJSON) → nama BPS. Dipakai saat provinsi DIKLIK di peta,
 *  supaya kueri data memakai nama yang tersimpan di database. */
const ALIAS_BPS: Record<string, string> = {
  "mahakam hulu": "Mahakam Ulu",
  "jakarta raya": "DKI Jakarta",
  "yogyakarta": "DI Yogyakarta",
  "bangka belitung": "Kepulauan Bangka Belitung",
  "bangkabelitung": "Kepulauan Bangka Belitung",
};

/**
 * ALIAS nama provinsi: nama di DB (kiri) → nama di peta GeoJSON (kanan).
 * Dipakai karena penamaan tidak seragam antara BPS dan berkas peta.
 * Kunci sudah dinormalkan lewat kunciPeta() (huruf kecil, tanpa tanda baca).
 */
/** Rapikan nama wilayah untuk TAMPILAN (tanpa mengubah kunci pencocokan peta). */
function rapikanNama(n: string): string {
  if (!n) return n;
  return n
    .replace(/^Daerah Istimewa Yogyakarta$/i, "DI Yogyakarta")
    .replace(/^Dki\b/, "DKI")
    .replace(/^Di\b/, "DI");
}

const ALIAS_PROVINSI_SEMUA: Record<string, string> = {
  "dki jakarta": "DKI Jakarta",
  "daerah khusus ibukota jakarta": "DKI Jakarta",
  "di yogyakarta": "Daerah Istimewa Yogyakarta",
  "daerah istimewa yogyakarta": "Daerah Istimewa Yogyakarta",
  "kepulauan bangka belitung": "Kepulauan Bangka Belitung",
  "kep bangka belitung": "Kepulauan Bangka Belitung",
  "kepulauan riau": "Kepulauan Riau",
  "kep riau": "Kepulauan Riau",
  "papua barat": "Papua Barat",
  "papua barat daya": "Papua Barat Daya",
  // GeoJSON menulis "Mahakam Hulu", BPS menulis "Mahakam Ulu"
  "mahakam ulu": "Mahakam Hulu",
  "mahakam hulu": "Mahakam Hulu",
};

const ALIAS_PROVINSI: Record<string, string> = {
  "dki jakarta": "jakarta raya",
  "di yogyakarta": "yogyakarta",
  "daerah khusus ibukota jakarta": "jakarta raya",
  "daerah istimewa yogyakarta": "yogyakarta",
  "kepulauan bangka belitung": "bangka belitung",
  "kepulauan riau": "kepulauan riau",
  "nusa tenggara barat": "nusa tenggara barat",
  "nusa tenggara timur": "nusa tenggara timur",
};

/** cari provinsi di data peta, dengan alias bila nama berbeda */
function cariProvinsiPeta(daftar: Provinsi[], nama: string): Provinsi | undefined {
  const k = kunciPeta(nama);
  const alias = ALIAS_PROVINSI[nama.toLowerCase().trim()];
  return daftar.find((x) => {
    const kx = kunciPeta(x.nama);
    return kx === k || (alias && kx === kunciPeta(alias));
  });
}

/** peta choropleth kabupaten — SVG, tanpa dependensi baru.
 *  Warna mengikuti nilai indikator; wilayah dapat diklik untuk disorot. */
/** grafik tren sederhana (line chart SVG) — token MIH, tanpa dependensi baru */
function GrafikTren({
  titik, benchmark,
}: {
  titik: { periode: string; nilai: number | null }[];
  benchmark: { nilai: number | null; garis_tren: boolean } | null;
}) {
  const ada = titik.filter((t) => t.nilai !== null) as { periode: string; nilai: number }[];
  if (ada.length < 2) {
    return <p className="text-sm text-slate-500">Data tren belum cukup untuk digambarkan.</p>;
  }
  // BUG 3: padding kiri cukup untuk angka panjang (mis. 1.234.567,89)
  const L = 1040, T = 240, PAD = { k: 96, ka: 62, a: 18, b: 38 };
  const nilai = ada.map((t) => t.nilai);
  const garisNasional = benchmark?.garis_tren && benchmark.nilai !== null ? benchmark.nilai : null;
  const min = Math.min(...nilai, ...(garisNasional !== null ? [garisNasional] : []));
  const maks = Math.max(...nilai, ...(garisNasional !== null ? [garisNasional] : []));
  const rentang = maks - min || 1;
  const x = (i: number) => PAD.k + (i * (L - PAD.k - PAD.ka)) / (ada.length - 1);
  const y = (v: number) => T - PAD.b - ((v - min) / rentang) * (T - PAD.a - PAD.b);
  const garis = ada.map((t, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(t.nilai).toFixed(1)}`).join(" ");
  const yNasional = garisNasional !== null ? y(garisNasional) : null;

  return (
    <svg viewBox={`0 0 ${L} ${T}`} style={{ width: "100%", height: "auto" }} role="img">
      {/* garis bantu */}
      {[0, 0.25, 0.5, 0.75, 1].map((f) => {
        const v = min + f * rentang;
        return (
          <g key={f}>
            <line x1={PAD.k} x2={L - PAD.ka} y1={y(v)} y2={y(v)}
              stroke="#e2e8f0" strokeWidth={1} />
            <text x={PAD.k - 6} y={y(v) + 4} textAnchor="end"
              className="fill-slate-400" style={{ fontSize: 11 }}>{fmt(v)}</text>
          </g>
        );
      })}
      {/* garis nasional (hanya indikator rasio/persen) */}
      {yNasional !== null && (
        <line x1={PAD.k} x2={L - PAD.ka} y1={yNasional} y2={yNasional}
          stroke="#94a3b8" strokeWidth={1.5} strokeDasharray="6 5" />
      )}
      {/* garis data */}
      <path d={garis} fill="none" stroke="#1e3a8a" strokeWidth={2.5}
        strokeLinejoin="round" strokeLinecap="round" />
      {ada.map((t, i) => (
        <circle key={i} cx={x(i)} cy={y(t.nilai)} r={3.5} fill="#1e3a8a">
          <title>{`${t.periode}: ${fmt(t.nilai)}`}</title>
        </circle>
      ))}
      {/* label sumbu-x (dipangkas agar tidak bertumpuk) */}
      {ada.map((t, i) => {
        const langkah = Math.ceil(ada.length / 8);
        if (i % langkah !== 0 && i !== ada.length - 1) return null;
        return (
          <text key={i} x={x(i)} y={T - 10} textAnchor="middle"
            className="fill-slate-500" style={{ fontSize: 11 }}>{t.periode}</text>
        );
      })}
    </svg>
  );
}

function PetaSebaran({
  provinsi, nilai, terpilih, onPilih, onHover, mode, onKlikProvinsi,
}: {
  provinsi: string;
  nilai: Record<string, number>;
  terpilih: string | null;
  onPilih: (nama: string | null) => void;
  onHover: (nama: string | null) => void;
  mode: "indonesia" | "provinsi";
  onKlikProvinsi: (nama: string) => void;
}) {
  const [prov, setProv] = useState<Provinsi[]>([]);
  const [kab, setKab] = useState<{
    nama: string; d: string; luas: number;
    bbox: [number, number, number, number];   // [lonMin, latMin, lonMax, latMax]
    pusat: [number, number];                  // titik tengah bbox
  }[]>([]);
  const [pesan, setPesan] = useState("Memuat peta…");
  const [hoverNama, setHoverNama] = useState<string | null>(null);

  // batas provinsi (untuk menentukan cakupan & bingkai)
  useEffect(() => {
    fetch("/geo/provinsi-38.geojson")
      .then((r) => r.json())
      .then((d) => setProv(bacaPetaGeoJSON(d)))
      .catch(() => setProv([]));
  }, []);

  // batas kabupaten (berkas sudah diringkas)
  useEffect(() => {
    fetch("/geo/kabupaten-id.geojson")
      .then((r) => r.json())
      .then((d) => {
        const fitur = (d.features ?? []) as { properties?: { nama?: string }; geometry?: unknown }[];
        setKab(fitur.map((f) => {
          const g = f.geometry as GeometriKab;
          const bb = bboxGeometri(g);
          return {
            nama: String(f.properties?.nama ?? ""),
            d: jalurGeometri(g),
            luas: luasGeometri(g),
            bbox: bb,
            pusat: [(bb[0] + bb[2]) / 2, (bb[1] + bb[3]) / 2] as [number, number],
          };
        }));
      })
      .catch(() => setPesan("Peta tidak dapat dimuat"));
  }, []);

  // urutkan: wilayah BESAR dulu, KECIL terakhir → wilayah kecil berada di atas
  // sehingga tidak tertutup tetangganya (mis. Kota Salatiga di dalam Kab. Semarang)
  const kabUrut = useMemo(() => [...kab].sort((a, b) => b.luas - a.luas), [kab]);

  /* mode Indonesia: bingkai = seluruh Indonesia */
  const bingkaiIndonesia = { x0: 94, y0: -11, x1: 141, y1: 6 };

  // Kepulauan Seribu memanjang jauh ke utara → bikin peta DKI mengecil.
  // Default: disembunyikan dari framing; bisa dimunculkan lewat toggle.
  const [lihatSeribu, setLihatSeribu] = useState(false);

  const hasil = useMemo(() => {
    if (mode === "indonesia") {
      return { kotak: bingkaiIndonesia, pad: 0 };
    }
    if (!prov.length || !kab.length) return null;
    const p = cariProvinsiPeta(prov, provinsi);
    if (!p) return null;
    // bbox = gabungan cincin provinsi + semua kabupaten/kota di dalamnya.
    // Penting: ada kabupaten berupa pulau jauh dari daratan induk
    // (mis. Kepulauan Seribu di utara Jakarta) yang jika tidak disertakan
    // akan berada di luar tampilan peta.
    let kotak = p.cincin.flat().reduce(
      (a, [lon, lat]) => ({
        x0: Math.min(a.x0, lon), x1: Math.max(a.x1, lon),
        y0: Math.min(a.y0, lat), y1: Math.max(a.y1, lat),
      }),
      { x0: 1e9, y0: 1e9, x1: -1e9, y1: -1e9 },
    );
    // ikutkan kabupaten yang MEMANG ADA DATANYA di provinsi ini (paling tepat).
    // Penting untuk wilayah berupa pulau jauh dari daratan induk
    // (mis. Kepulauan Seribu): uji geometri (titik tengah / irisan bbox)
    // tidak dapat mengenalinya karena bbox-nya di luar polygon provinsi.
    for (const k of kab) {
      if (!(kunciPeta(k.nama) in nilai)) continue;
      // Kepulauan Seribu: jangan ikut membingkai peta kecuali diminta,
      // supaya 5 kota daratan Jakarta tampil besar.
      if (!lihatSeribu && kunciPeta(k.nama) === "kepulauanseribu") continue;
      kotak = {
        x0: Math.min(kotak.x0, k.bbox[0]), x1: Math.max(kotak.x1, k.bbox[2]),
        y0: Math.min(kotak.y0, k.bbox[1]), y1: Math.max(kotak.y1, k.bbox[3]),
      };
    }
    const pad = Math.max(kotak.x1 - kotak.x0, kotak.y1 - kotak.y0) * 0.10;
    return { kotak, pad };
  }, [prov, kab, provinsi, mode, nilai, lihatSeribu]);

  if (!hasil) {
    return <p className="p-10 text-center text-sm text-slate-500">{pesan}</p>;
  }

  const { kotak, pad } = hasil;
  const vx = proyeksiX(kotak.x0 - pad);
  const vy = proyeksiY(kotak.y1 + pad);
  const vw = proyeksiX(kotak.x1 + pad) - vx;
  const vh = proyeksiY(kotak.y0 - pad) - vy;

  const nilaiAda = Object.values(nilai).filter((v) => Number.isFinite(v));
  // array nilai TERURUT → dasar pewarnaan KUNTIL (persentil).
  // Kuantil dipakai (bukan linear min-max) agar gradasi tetap merata
  // meski ada outlier ekstrem seperti DKI Jakarta / Jawa Timur.
  // NILAI UNIK (bukan semua entri — entri bisa berisi duplikat dari alias),
  // supaya pembagian bucket kuantil benar-benar rata 8 tingkat.
  const urutNilai = [...new Set(nilaiAda)].sort((a, b) => a - b);
  const nNilai = urutNilai.length;

  /* mode Indonesia: gambar batas PROVINSI */
  if (mode === "indonesia") {
    return (
      <svg viewBox={`${vx} ${vy} ${vw} ${vh}`}
        className="mx-auto block"
        style={{
          width: vw >= vh ? "100%" : "auto",
          height: vw >= vh ? "auto" : "min(600px, 70vh)",
          maxWidth: "100%",
        }}>
        {prov.map((p, i) => {
          const v = nilai[kunciPeta(p.nama)];
          let isi = "#f1f5f9";
          if (Number.isFinite(v)) {
            // KUNTIL: posisi relatif di array nilai unik terurut →
            // tiap tingkat terisi merata (bukan linear min-max yang
            // membuat mayoritas wilayah nyaris tak berwarna).
            let tingkat = 4;
            if (nNilai > 1) {
              const pos = urutNilai.indexOf(v as number);
              const p2 = pos < 0 ? nNilai / 2 : pos;
              tingkat = Math.min(
                SKALA_BIRU.length - 1,
                Math.floor((p2 * SKALA_BIRU.length) / nNilai),
              );
            }
            isi = SKALA_BIRU[Math.max(0, tingkat)];
          }
          // POLISH 2: provinsi terpilih diberi biru aktif + garis tegas;
          // provinsi lain diredupkan agar fokus jelas (mode fallback).
          const iniTerpilih = !!terpilih && kunciPeta(terpilih) === kunciPeta(p.nama);
          const adaFokus = !!terpilih;
          if (iniTerpilih) isi = "#2563eb";
          else if (adaFokus) isi = Number.isFinite(v) ? "#e2e8f0" : "#f1f5f9";
          return (
            <path key={`${p.nama}-${i}`} d={pathProvinsi(p)}
              fill={isi}
              stroke={iniTerpilih ? "#1e3a8a" : "#fff"}
              strokeWidth={iniTerpilih ? 2.5 : 1}
              vectorEffect="non-scaling-stroke"
              className="cursor-pointer transition-[fill] hover:opacity-80"
              onClick={() => onKlikProvinsi(p.nama)}>
              <title>{p.nama}{Number.isFinite(v) ? ` — ${fmt(v as number)}` : " — belum ada data"}</title>
            </path>
          );
        })}
      </svg>
    );
  }

  return (
    <div className="relative">
      {String(provinsi).startsWith("31") &&
        kab.some((k) => kunciPeta(k.nama) === "kepulauanseribu") && (
        <button
          type="button"
          onClick={() => setLihatSeribu((s) => !s)}
          className="absolute right-2 top-2 z-10 rounded-full border border-slate-300 bg-white/95 px-3 py-1 text-[11px] font-medium text-slate-700 shadow-sm hover:bg-slate-50"
        >
          {lihatSeribu ? "Sembunyikan Kep. Seribu" : "Lihat Kep. Seribu"}
        </button>
      )}
    <svg viewBox={`${vx} ${vy} ${vw} ${vh}`}
      className="mx-auto block"
      style={{
        width: vw >= vh ? "100%" : "auto",
        height: vw >= vh ? "auto" : "min(600px, 70vh)",
        maxWidth: "100%",
      }}>
      {kabUrut.map((k, i) => {
        const v = nilai[kunciPeta(k.nama)];
        const aktif = terpilih && kunciPeta(terpilih) === kunciPeta(k.nama);
        // warna: makin tinggi makin gelap (skala biru, token MIH).
        // Memakai PERINGKAT (bukan nilai absolut) supaya kontras merata —
        // nilai absolut membuat wilayah bernilai kecil nyaris tak berwarna
        // ketika ada satu wilayah yang jauh lebih besar (mis. DKI Jakarta).
        let isi = "#f1f5f9";                       // tanpa data
        if (Number.isFinite(v)) {
          // KUNTIL: posisi relatif nilai di dalam array terurut.
          // floor(pos/n * jumlah_tingkat) → setiap tingkat terisi merata.
          let tingkat = 4;                       // default bila hanya 1 nilai
          if (nNilai > 1) {
            const pos = urutNilai.indexOf(v as number);
            const p = pos < 0 ? nNilai / 2 : pos;
            tingkat = Math.min(
              SKALA_BIRU.length - 1,
              Math.floor((p * SKALA_BIRU.length) / nNilai),
            );
          }
          isi = SKALA_BIRU[Math.max(0, tingkat)];
        }
        const diHover = hoverNama && kunciPeta(hoverNama) === kunciPeta(k.nama);
        return (
          <path key={`${k.nama}-${i}`} d={k.d}
            fill={aktif ? "#1e3a8a" : isi}
            stroke={aktif ? "#0f172a" : diHover ? "#1d4ed8" : "#ffffff"}
            strokeWidth={aktif ? 2 : diHover ? 2 : 1}
            vectorEffect="non-scaling-stroke"
            className="cursor-pointer transition-[fill,stroke]"
            onClick={() => onPilih(aktif ? null : k.nama)}
            onMouseEnter={() => { setHoverNama(k.nama); onHover(k.nama); }}
            onMouseLeave={() => { setHoverNama(null); onHover(null); }}>
            <title>{k.nama}{Number.isFinite(v) ? ` — ${fmt(v)}` : " — belum ada data"}</title>
          </path>
        );
      })}
    </svg>
    </div>
  );
}

/* skala warna biru (token MIH: blue-100 → blue-900) */
const SKALA_BIRU = ["#dbeafe", "#bfdbfe", "#93c5fd", "#60a5fa", "#3b82f6", "#2563eb", "#1d4ed8", "#1e3a8a"];

/* proyeksi Web Mercator (sama dengan lib geoindonesia MIH) */
const BINGKAI = { lonMin: 94, lonMax: 141, latMin: -11, latMax: 6 };
const LEBAR_PETA = 960;
function merc(lat: number) { return Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 180 / 2)); }
const Y_ATAS = merc(BINGKAI.latMax), Y_BAWAH = merc(BINGKAI.latMin);
const DERAJAT = BINGKAI.lonMax - BINGKAI.lonMin;
const TINGGI_PETA = Math.round((LEBAR_PETA * (Y_ATAS - Y_BAWAH)) / ((DERAJAT * Math.PI) / 180));
function proyeksiX(lon: number) { return ((lon - BINGKAI.lonMin) / DERAJAT) * LEBAR_PETA; }
function proyeksiY(lat: number) { return ((Y_ATAS - merc(lat)) / (Y_ATAS - Y_BAWAH)) * TINGGI_PETA; }

/** luas perkiraan geometri (shoelace) — dipakai mengurutkan render */
/** bbox geometri → [lonMin, latMin, lonMax, latMax] */
function bboxGeometri(g: GeometriKab): [number, number, number, number] {
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  if (!g || !g.coordinates) return [x0, y0, x1, y1];
  const poli = g.type === "Polygon"
    ? [g.coordinates as number[][][]]
    : (g.coordinates as number[][][][]);
  for (const p of poli) for (const ring of p) for (const [lon, lat] of ring) {
    if (lon < x0) x0 = lon;
    if (lon > x1) x1 = lon;
    if (lat < y0) y0 = lat;
    if (lat > y1) y1 = lat;
  }
  return [x0, y0, x1, y1];
}

function luasGeometri(g: GeometriKab): number {
  if (!g || !g.coordinates) return 0;
  const poli = g.type === "Polygon"
    ? [g.coordinates as number[][][]]
    : (g.coordinates as number[][][][]);
  let total = 0;
  for (const p of poli) for (const ring of p) {
    let s = 0;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      s += (ring[j][0] * ring[i][1]) - (ring[i][0] * ring[j][1]);
    }
    total += Math.abs(s / 2);
  }
  return total;
}

type GeometriKab = { type: string; coordinates: number[][][] | number[][][][] };
function jalurGeometri(g: GeometriKab): string {
  if (!g || !g.coordinates) return "";
  const poli = g.type === "Polygon" ? [g.coordinates as number[][][]] : (g.coordinates as number[][][][]);
  let d = "";
  for (const p of poli) for (const ring of p) {
    ring.forEach(([lon, lat], i) => {
      const x = proyeksiX(lon), y = proyeksiY(lat);
      d += (i ? "L" : "M") + x.toFixed(1) + " " + y.toFixed(1);
    });
    d += "Z";
  }
  return d;
}

/** kunci pencocokan nama antara data BPS dan batas peta.
 *  GeoJSON memakai "Kota Semarang" & "Semarang" (kabupaten tanpa awalan),
 *  sedangkan data BPS polos ("Semarang" untuk keduanya).
 *  Maka: awalan "Kota" DIPERTAHANKAN, awalan "Kab." DIBUANG. */
function kunciPeta(s: string): string {
  return s.toLowerCase()
    .replace(/^kabupaten\s+/i, "")
    .replace(/^kab\.\s*/i, "")
    .replace(/[^a-z0-9]/g, "");     // buang tanda baca DAN spasi
}                                   // ('Gunung Kidul' = 'Gunungkidul')

/* ═══════════════════════════════════════════════════════════════════════
   BAGIAN 4 — Panel Ringkasan AI (angka nyata dari PostgreSQL, cache 24 jam)
   ═══════════════════════════════════════════════════════════════════════ */
function PanelRingkasanAI({
  regionKode, regionNama, indikator, sektor, mode,
}: {
  regionKode: string; regionNama: string; indikator: string; sektor: string; mode: string;
}) {
  const [teks, setTeks] = useState("");
  const [memuat, setMemuat] = useState(true);
  const [meta, setMeta] = useState<{ sumber?: string; cached?: boolean; data_fetched_at?: string }>({});
  const [galat, setGalat] = useState("");

  const ambil = (refresh = false) => {
    setMemuat(true); setGalat("");
    fetch("/api/ekonomi-bps/ai-summary", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        region_code: regionKode, indicator: indikator,
        sector_id: Number(sektor) || 2022, mode, refresh,
      }),
    })
      .then((r) => r.json())
      .then((d) => {
        setTeks(d.ringkasan ?? "");
        setMeta({ sumber: d.sumber, cached: d.cached, data_fetched_at: d.data_fetched_at });
        if (d.galat) setGalat(String(d.galat));
      })
      .catch((e) => setGalat(String(e)))
      .finally(() => setMemuat(false));
  };

  useEffect(() => { ambil(false); /* eslint-disable-next-line */ }, [regionKode, indikator, sektor, mode]);

  const tglSync = meta.data_fetched_at ? new Date(meta.data_fetched_at).toLocaleDateString("id-ID") : "—";

  return (
    <div className="flex flex-col rounded-[22px] border border-slate-200 bg-white p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-extrabold text-slate-600">
          Ringkasan AI — {regionNama}
          {meta.cached && (
            <span className="ml-2 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold uppercase text-slate-500">
              tersimpan
            </span>
          )}
        </h2>
        <button onClick={() => ambil(true)} disabled={memuat}
          className="rounded-full border border-slate-200 px-2.5 py-1 text-[11px] font-bold text-slate-600 transition hover:bg-slate-50 disabled:opacity-50">
          ⟳ Buat Ulang
        </button>
      </div>

      {memuat ? (
        <div className="space-y-2">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-4 animate-pulse rounded bg-slate-100"
              style={{ width: `${90 - i * 12}%` }} />
          ))}
          <p className="pt-1 text-[11px] text-slate-400">Menyusun ringkasan dari data BPS…</p>
        </div>
      ) : galat ? (
        <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-700">{galat}</p>
      ) : (
        <div className="max-h-[420px] flex-1 overflow-y-auto text-[13px] leading-relaxed text-slate-700">
          {renderMarkdown(teks)}
        </div>
      )}

      <div className="mt-4 border-t border-slate-100 pt-3">
        <p className="text-[10.5px] leading-relaxed text-slate-400">
          Disusun dari data BPS (sync: {tglSync}) · Hanya untuk analisis pendukung.
        </p>
        <ChatAi
          regionKode={regionKode}
          regionNama={regionNama}
          indikator={indikator}
          sectorId={Number(sektor) || 2022}
          mode={mode}
        />
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════════
   BAGIAN 3 — Panel Detail Lengkap Provinsi (semua indikator + Top 5 sektor)
   ═══════════════════════════════════════════════════════════════════════ */
function PanelDetailProvinsi({ kode, nama }: { kode: string; nama: string }) {
  const [d, setD] = useState<{
    nama?: string; indikator?: Record<string, unknown>[]; top5_sektor?: Record<string, unknown>[];
    total_pdrb?: number | null;
  } | null>(null);
  const [memuat, setMemuat] = useState(true);

  useEffect(() => {
    if (!kode) return;
    setMemuat(true);
    fetch(`/api/ekonomi-bps/provinsi/${kode}/ringkasan`)
      .then((r) => r.json())
      .then(setD)
      .catch(() => setD(null))
      .finally(() => setMemuat(false));
  }, [kode]);

  if (!kode) return null;

  const ind = (d?.indikator ?? []) as Record<string, unknown>[];
  const top5 = (d?.top5_sektor ?? []) as Record<string, unknown>[];
  const total = Number(d?.total_pdrb ?? 0);
  const maksTop = top5.length ? Math.max(...top5.map((x) => Number(x.value))) : 0;

  return (
    <div className="mt-5 rounded-[22px] border border-slate-200 bg-white p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-extrabold text-slate-600">
          Profil Lengkap — {rapikanNama(String(d?.nama ?? nama))}
        </h2>
        <span className="text-[11px] font-semibold text-slate-400">
          semua indikator tersedia · peringkat nasional
        </span>
      </div>

      {memuat ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
            <div key={i} className="h-20 animate-pulse rounded-2xl bg-slate-100" />
          ))}
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {ind.map((x, i) => (
              <div key={i} className="rounded-2xl border border-slate-200 px-4 py-3">
                <p className="text-[10px] font-extrabold uppercase tracking-wide text-slate-500">
                  {String(x.label)}
                </p>
                <p className="mt-1 text-lg font-extrabold leading-tight text-blue-950">
                  {Number(x.value).toLocaleString("id-ID", { maximumFractionDigits: 2 })}
                </p>
                <p className="text-[11px] font-semibold text-slate-500">{String(x.unit)}</p>
                <p className="mt-1 text-[10.5px] font-bold text-slate-400">
                  #{String(x.rank_nasional)} dari {String(x.total_provinsi)} provinsi · {String(x.year)}
                </p>
              </div>
            ))}
          </div>

          {false && (
            <div className="mt-5">
              <h3 className="mb-2 text-[12px] font-extrabold uppercase tracking-wide text-slate-500">
                Top 5 Sektor PDRB (lapangan usaha)
              </h3>
              <div className="space-y-2">
                {top5.map((s, i) => {
                  const v = Number(s.value);
                  const pct = maksTop > 0 ? (v / maksTop) * 100 : 0;
                  const porsi = total > 0 ? (v / total) * 100 : 0;
                  return (
                    <div key={i}>
                      <div className="mb-1 flex items-center justify-between text-[11.5px]">
                        <span className="font-semibold text-slate-700">{String(s.label)}</span>
                        <span className="font-bold text-slate-600">
                          {v.toLocaleString("id-ID", { maximumFractionDigits: 2 })}
                          <span className="ml-2 font-semibold text-slate-400">{porsi.toFixed(1)}%</span>
                        </span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                        <div className="h-full rounded-full bg-blue-600" style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════════
   BAGIAN 3 — Chat tanya-lanjut AI (publik, khusus data BPS)
   ═══════════════════════════════════════════════════════════════════════ */
function ChatAi({
  regionKode, regionNama, indikator, sectorId, mode,
}: { regionKode: string; regionNama: string; indikator: string; sectorId: number; mode: string }) {
  const [pesan, setPesan] = useState("");
  const [kirim, setKirim] = useState(false);
  const [riwayat, setRiwayat] = useState<{ role: string; content: string }[]>([]);
  const [galat, setGalat] = useState<string | null>(null);

  const contoh = [
    "Sektor apa yang paling dominan?",
    regionKode === "9999"
      ? "Provinsi mana yang paling tinggi?"
      : "Bandingkan dengan rata-rata nasional",
    "Bagaimana tren 4 periode terakhir?",
  ];

  async function tanya(teks: string) {
    const t = teks.trim();
    if (!t || kirim) return;
    if (t.length > 500) { setGalat("Pertanyaan maksimal 500 karakter."); return; }
    setGalat(null);
    setKirim(true);
    setPesan("");
    const baru = [...riwayat, { role: "user", content: t }];
    setRiwayat(baru);
    try {
      const r = await fetch("/api/ekonomi-bps/ai-chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          region_code: regionKode, region_nama: regionNama, indicator: indikator,
          sector_id: sectorId, mode, message: t, history: riwayat.slice(-6),
        }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d?.galat ?? `HTTP ${r.status}`);
      setRiwayat([...baru, { role: "assistant", content: String(d.jawaban ?? "") }]);
    } catch (e) {
      setGalat((e as Error).message);
    } finally {
      setKirim(false);
    }
  }

  return (
    <div className="mt-3 border-t border-slate-100 pt-3">
      <div className="mb-2 flex flex-wrap gap-1.5">
        {contoh.map((c) => (
          <button key={c} type="button" onClick={() => tanya(c)} disabled={kirim}
            className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-medium text-slate-700 transition hover:bg-blue-50 hover:border-blue-200 hover:text-blue-700 disabled:opacity-50">
            {c}
          </button>
        ))}
      </div>

      {riwayat.length > 0 && (
        <div className="mb-2 max-h-[260px] space-y-2 overflow-y-auto">
          {riwayat.map((m, i) => (
            <div key={i}
              className={m.role === "user"
                ? "rounded-xl bg-blue-50 px-3 py-2 text-[12px] text-blue-900"
                : "rounded-xl bg-slate-50 px-3 py-2 text-[12.5px] leading-relaxed text-slate-700"}>
              {m.role === "user" ? m.content : renderMarkdown(m.content)}
            </div>
          ))}
          {kirim && <p className="text-[11px] text-slate-400">Menjawab dari data BPS…</p>}
        </div>
      )}

      {galat && <p className="mb-2 rounded-xl bg-amber-50 p-2 text-[11.5px] text-amber-700">{galat}</p>}

      <div className="flex gap-2">
        <input
          value={pesan}
          onChange={(e) => setPesan(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") tanya(pesan); }}
          maxLength={500}
          placeholder="Tanya tentang data BPS wilayah ini…"
          className="min-w-0 flex-1 rounded-xl border border-slate-200 px-3 py-2 text-[12.5px] outline-none focus:border-blue-400"
        />
        <button type="button" onClick={() => tanya(pesan)} disabled={kirim || !pesan.trim()}
          style={{ color: "#ffffff" }}
          className="rounded-xl bg-blue-950 px-3.5 py-2 text-[12px] font-semibold transition hover:bg-blue-900 disabled:opacity-50">
          Tanya
        </button>
      </div>

      <p className="mt-2 text-[10.5px] leading-relaxed text-slate-400">
        AI hanya menjawab berdasarkan data BPS yang tersimpan di dashboard ini.
      </p>
    </div>
  );
}
