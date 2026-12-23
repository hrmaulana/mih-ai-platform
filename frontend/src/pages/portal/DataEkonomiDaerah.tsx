/**
 * Data Ekonomi Daerah — halaman Portal PMP (Varian C).
 *
 * Menampilkan indikator ekonomi daerah dari BPS (tabel ekonomi_daerah di MIH):
 *   PDRB, PDRB per kapita, IPM, Kemiskinan (P0), Penduduk
 *
 * Sifat: READ-ONLY. Hanya membaca endpoint /api/ekonomi/*.
 * Design system MIH: token warna (blue-900/slate), Inter, radius 22px.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { BINGKAI, LEBAR, bacaPetaGeoJSON, pathProvinsi, type Provinsi } from "../../lib/geoindonesia";

type Indikator = "pdrb_berlaku" | "ipm" | "kemiskinan_p0" | "penduduk";

const LABEL: Record<string, string> = {
  pdrb_berlaku: "PDRB (harga berlaku)",
  pdrb_konstan: "PDRB (harga konstan)",
  ipm: "Indeks Pembangunan Manusia",
  kemiskinan_p0: "Kemiskinan (P0)",
  penduduk: "Jumlah Penduduk",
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
  return fmt(n, 0);
}

interface BarisPerbandingan {
  kode_wilayah: string; nama_wilayah: string; nilai: number | null;
  satuan: string | null; periode: string; tahun_data: number | null;
}

export default function DataEkonomiDaerah() {
  const [indikator, setIndikator] = useState<Indikator>("ipm");
  const [provinsi, setProvinsi] = useState("Jawa Tengah");
  const [daftarProvinsi, setDaftarProvinsi] = useState<string[]>([]);
  const [perbandingan, setPerbandingan] = useState<BarisPerbandingan[]>([]);
  const [status, setStatus] = useState<{ nama: string; baris: number; wilayah: number; terakhir_diambil: string | null }[]>([]);
  const [memuat, setMemuat] = useState(true);
  const [galat, setGalat] = useState("");
  const [sorot, setSorot] = useState<string | null>(null);

  /* ── status ketersediaan data ── */
  useEffect(() => {
    fetch("/api/ekonomi/status")
      .then((r) => r.json())
      .then((d) => setStatus(d.indikator ?? []))
      .catch(() => setStatus([]));
  }, []);

  /* ── wilayah + perbandingan ── */
  useEffect(() => {
    let batal = false;
    setMemuat(true);
    setGalat("");
    fetch("/api/ekonomi/wilayah")
      .then((r) => r.json())
      .then((d) => {
        if (batal) return;
        const set = new Set<string>();
        for (const w of d.wilayah ?? []) if (w.provinsi) set.add(w.provinsi);
        setDaftarProvinsi([...set].sort());
      })
      .catch(() => {});
    fetch(`/api/ekonomi/perbandingan?indikator=${indikator}&provinsi=${encodeURIComponent(provinsi)}`)
      .then((r) => r.json())
      .then((d) => { if (!batal) setPerbandingan(d.data ?? []); })
      .catch((e) => { if (!batal) setGalat(String(e)); })
      .finally(() => { if (!batal) setMemuat(false); });
    return () => { batal = true; };
  }, [indikator, provinsi]);

  /* ── nilai kunci (dari perbandingan) ── */
  const ringkas = useMemo(() => {
    const nilai = perbandingan.map((x) => x.nilai).filter((v): v is number => v !== null);
    if (!nilai.length) return null;
    return {
      tertinggi: perbandingan[0],
      terendah: perbandingan[perbandingan.length - 1],
      rata: nilai.reduce((a, b) => a + b, 0) / nilai.length,
      jumlah: nilai.length,
    };
  }, [perbandingan]);

  const nilaiMaks = perbandingan.length ? Math.max(...perbandingan.map((x) => x.nilai ?? 0)) : 1;

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 pb-20 sm:px-6 lg:px-8">
      {/* judul + filter */}
      <div className="flex flex-wrap items-end justify-between gap-4 pb-5">
        <div>
          <p className="text-xs font-extrabold uppercase tracking-widest text-blue-900">Dashboard</p>
          <h1 className="mt-1 text-3xl font-extrabold tracking-tight text-slate-900">Data Ekonomi Daerah</h1>
          <p className="mt-1 max-w-2xl text-sm leading-relaxed text-slate-600">
            Indikator ekonomi daerah bersumber dari Badan Pusat Statistik. BPS tetap menjadi sumber resmi;
            data di sini adalah salinan yang diperbarui berkala.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <select value={indikator} onChange={(e) => setIndikator(e.target.value as Indikator)}
            className="rounded-full border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">
            <option value="pdrb_berlaku">Indikator: PDRB</option>
            <option value="ipm">Indikator: IPM</option>
            <option value="kemiskinan_p0">Indikator: Kemiskinan (P0)</option>
            <option value="penduduk">Indikator: Jumlah Penduduk</option>
          </select>
          <select value={provinsi} onChange={(e) => setProvinsi(e.target.value)}
            className="rounded-full border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">
            {(daftarProvinsi.length ? daftarProvinsi : ["Jawa Tengah"]).map((p) => (
              <option key={p} value={p}>{p}</option>
            ))}
          </select>
        </div>
      </div>

      {/* kartu kunci */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Kartu label={`${LABEL[indikator]} — tertinggi`} nilai={ringkas?.tertinggi?.nama_wilayah ?? "—"}
          nilai2={ringkas?.tertinggi ? fmt(ringkas.tertinggi.nilai) : "—"} satuan={SATUAN[indikator]} />
        <Kartu label="Rata-rata" nilai={fmtRingkas(ringkas?.rata)} satuan={SATUAN[indikator]} />
        <Kartu label={`${LABEL[indikator]} — terendah`} nilai={ringkas?.terendah?.nama_wilayah ?? "—"}
          nilai2={ringkas?.terendah ? fmt(ringkas.terendah.nilai) : "—"} satuan={SATUAN[indikator]} />
        <Kartu label="Wilayah berdata" nilai={String(ringkas?.jumlah ?? 0)} satuan="kabupaten/kota" />
      </div>

      {/* peta + tabel */}
      <div className="mt-6 grid gap-6 lg:grid-cols-[1.55fr_1fr]">
        {/* peta */}
        <div className="rounded-[22px] border border-slate-200 bg-white p-5">
          <h2 className="mb-3 text-sm font-extrabold text-slate-600">
            Sebaran {LABEL[indikator]} — {provinsi}
          </h2>
          <div className="overflow-hidden rounded-2xl bg-slate-50">
            <PetaSebaran provinsi={provinsi} />
          </div>
          <p className="mt-3 flex items-start gap-2 text-[11.5px] leading-relaxed text-slate-500">
            <span>ℹ️</span>
            <span>
              Peta menampilkan batas wilayah. Warna per wilayah mengikuti nilai indikator pada tabel
              (arahkan kursor ke wilayah untuk melihat nama).
            </span>
          </p>
        </div>

        {/* tren + ringkas */}
        <div className="space-y-6">
          <div className="rounded-[22px] border border-slate-200 bg-white p-5">
            <h2 className="mb-3 text-sm font-extrabold text-slate-600">Ketersediaan data</h2>
            {status.length === 0 ? (
              <p className="text-sm text-slate-500">Belum ada data tersimpan.</p>
            ) : (
              <ul className="space-y-2">
                {status.map((s) => (
                  <li key={s.nama} className="flex items-center justify-between text-sm">
                    <span className="font-semibold text-slate-700">{LABEL[s.nama] ?? s.nama}</span>
                    <span className="text-slate-500">{s.wilayah} wilayah · {fmt(s.baris, 0)} baris</span>
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-3 text-[11.5px] leading-relaxed text-slate-500">
              Pengambilan berjalan otomatis setiap hari pukul 02.00 WIB sampai seluruh wilayah lengkap.
            </p>
          </div>
        </div>
      </div>

      {/* tabel perbandingan */}
      <div className="mt-6 rounded-[22px] border border-slate-200 bg-white p-5">
        <h2 className="mb-4 text-sm font-extrabold text-slate-600">
          Perbandingan kabupaten/kota — {LABEL[indikator]}
        </h2>
        {galat && <p className="mb-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-600">{galat}</p>}
        {memuat ? (
          <p className="text-sm text-slate-500">Memuat data…</p>
        ) : perbandingan.length === 0 ? (
          <p className="text-sm text-slate-500">
            Belum ada data untuk {provinsi}. Pengambilan otomatis berjalan setiap hari.
          </p>
        ) : (
          <div className="max-h-[460px] overflow-auto">
            <table className="w-full border-collapse text-sm">
              <thead className="sticky top-0 bg-white">
                <tr>
                  <th className="border-b-2 border-slate-200 px-3 py-2 text-left text-[11px] font-extrabold uppercase tracking-wide text-slate-500">#</th>
                  <th className="border-b-2 border-slate-200 px-3 py-2 text-left text-[11px] font-extrabold uppercase tracking-wide text-slate-500">Kabupaten/Kota</th>
                  <th className="border-b-2 border-slate-200 px-3 py-2 text-right text-[11px] font-extrabold uppercase tracking-wide text-slate-500">{SATUAN[indikator]}</th>
                  <th className="border-b-2 border-slate-200 px-3 py-2 text-left text-[11px] font-extrabold uppercase tracking-wide text-slate-500">Perbandingan</th>
                  <th className="border-b-2 border-slate-200 px-3 py-2 text-left text-[11px] font-extrabold uppercase tracking-wide text-slate-500">Tahun</th>
                </tr>
              </thead>
              <tbody>
                {perbandingan.map((r, i) => (
                  <tr key={r.kode_wilayah}
                    onMouseEnter={() => setSorot(r.nama_wilayah)}
                    onMouseLeave={() => setSorot(null)}
                    className={sorot === r.nama_wilayah ? "bg-blue-50" : ""}>
                    <td className="border-b border-slate-100 px-3 py-2 font-bold text-slate-400">{i + 1}</td>
                    <td className="border-b border-slate-100 px-3 py-2 font-semibold text-slate-800">{r.nama_wilayah}</td>
                    <td className="border-b border-slate-100 px-3 py-2 text-right font-semibold tabular-nums text-slate-900">{fmt(r.nilai)}</td>
                    <td className="border-b border-slate-100 px-3 py-2">
                      <div className="h-1.5 w-full min-w-[60px] rounded-full bg-blue-100">
                        <div className="h-1.5 rounded-full bg-blue-800"
                          style={{ width: `${((r.nilai ?? 0) / nilaiMaks) * 100}%` }} />
                      </div>
                    </td>
                    <td className="border-b border-slate-100 px-3 py-2 text-slate-500">{r.tahun_data ?? r.periode}</td>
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
  );
}

/* ── komponen kecil ── */
function Kartu({ label, nilai, nilai2, satuan }: { label: string; nilai: string; nilai2?: string; satuan: string }) {
  return (
    <div className="rounded-[22px] border border-slate-200 bg-white p-5">
      <p className="text-[11px] font-extrabold uppercase tracking-wide text-slate-500">{label}</p>
      <p className="mt-2 text-2xl font-extrabold tracking-tight text-blue-950">{nilai2 ?? nilai}</p>
      {nilai2 && <p className="mt-1 text-xs font-semibold text-slate-600">{nilai}</p>}
      <p className="mt-1 text-xs font-semibold text-slate-500">{satuan}</p>
    </div>
  );
}

/** peta batas provinsi — SVG, tanpa dependensi baru (memakai lib geoindonesia MIH) */
function PetaSebaran({ provinsi }: { provinsi: string }) {
  const ref = useRef<SVGSVGElement>(null);
  const [daftar, setDaftar] = useState<Provinsi[]>([]);

  useEffect(() => {
    fetch("/geo/indonesia-provinsi.geojson")
      .then((r) => r.json())
      .then((d) => setDaftar(bacaPetaGeoJSON(d)))
      .catch(() => setDaftar([]));
  }, []);

  const TINGGI = Math.round((LEBAR * (Math.log(Math.tan(Math.PI / 4 + (BINGKAI.latMax * Math.PI) / 180 / 2)) -
    Math.log(Math.tan(Math.PI / 4 + (BINGKAI.latMin * Math.PI) / 180 / 2)))) /
    (((BINGKAI.lonMax - BINGKAI.lonMin) * Math.PI) / 180));

  if (!daftar.length) return <p className="p-6 text-center text-sm text-slate-500">Memuat peta…</p>;

  return (
    <svg ref={ref} viewBox={`0 0 ${LEBAR} ${TINGGI}`} className="block w-full">
      {daftar.map((p, i) => {
        const aktif = provinsi && p.nama.toLowerCase() === provinsi.toLowerCase();
        return (
          <path key={`${p.nama}-${i}`} d={pathProvinsi(p)}
            className={aktif ? "fill-blue-800" : "fill-blue-100"}
            stroke="#fff" strokeWidth={0.7}>
            <title>{p.nama}</title>
          </path>
        );
      })}
    </svg>
  );
}
