/**
 * S11 — "Konteks Makro & Asumsi" (Trading Economics), TERLIPAT di halaman
 * /konteks-situasi.
 *
 * Standar tampilan: Material Design 3, dipetakan ke token CSS yang sudah ada
 * (`frontend/src/index.css`): surface→--card, on-surface→--text,
 * outline→--border/--outline, primary→--primary, error→--danger. Tidak ada
 * nilai warna (hex) baru dan tanpa dependensi tambahan — grafik SVG ditulis
 * sendiri.
 *
 * Isi: (a) tabel asumsi vs kenyataan (asumsi bisa diedit inline, admin),
 * (b) grafik tren 5/10 tahun + proyeksi TE bergaris putus-putus dan berlabel,
 * (c) pasar USD/IDR · Brent · WTI dengan %YTD, (d) satu baris keterbatasan.
 */
import { useId, useMemo, useState } from "react";

export interface TitikNilai {
  tanggal: string;
  nilai: number;
}

export interface ProyeksiMakro {
  tersedia: boolean;
  label: string;
  diperbarui_pada: string | null;
  tahun_akhir: number | null;
  titik: Array<TitikNilai & { jenis: "kuartal" | "tahun_akhir" }>;
}

export interface IndikatorMakro {
  kode: string;
  label: string;
  kategori: string;
  satuan: string;
  nilai_terkini: number | null;
  tanggal_rilis: string | null;
  nilai_sebelumnya: number | null;
  sumber: string;
  sumber_url: string | null;
  frekuensi: string | null;
  riwayat: TitikNilai[];
  proyeksi: ProyeksiMakro;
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

export interface KonteksMakro {
  sumber: string;
  diambil_pada: string;
  indikator: IndikatorMakro[];
  pasar: PasarMakro[];
  asumsi: AsumsiMakro[];
  keterbatasan: string[];
  bukti: { skema: string; sha256: string };
}

export type SimpanAsumsi = (
  indikatorKode: string,
  tahun: number,
  nilai: number,
) => Promise<void>;

// ---------------------------------------------------------------------------
// Format angka (id-ID, tabular-nums di CSS)
// ---------------------------------------------------------------------------

const FORMAT = new Intl.NumberFormat("id-ID", {
  maximumFractionDigits: 2,
  minimumFractionDigits: 0,
});

export function formatAngka(nilai: number | null): string {
  if (nilai === null || !Number.isFinite(nilai)) return "—";
  return FORMAT.format(nilai).replace(/^-/, "−");
}

export function formatPersen(nilai: number | null): string {
  if (nilai === null || !Number.isFinite(nilai)) return "—";
  return `${nilai > 0 ? "+" : nilai < 0 ? "−" : ""}${FORMAT.format(Math.abs(nilai))}%`;
}

export function formatTanggal(iso: string | null): string {
  if (!iso) return "—";
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "—";
  return new Date(t).toISOString().slice(0, 10);
}

type Arah = "naik" | "turun" | "datar";

export function arahDeviasi(deviasi: number | null): Arah {
  if (deviasi === null || deviasi === 0) return "datar";
  return deviasi > 0 ? "naik" : "turun";
}

export function hitungDeviasi(asumsi: number | null, terkini: number | null): number | null {
  if (asumsi === null || terkini === null) return null;
  return Number((asumsi - terkini).toFixed(2));
}

// ---------------------------------------------------------------------------
// Grafik SVG tanpa dependensi
// ---------------------------------------------------------------------------

const LEBAR = 640;
const TINGGI = 220;
const PAD = { atas: 16, kanan: 16, bawah: 32, kiri: 48 };

interface TitikGrafik {
  x: number;
  y: number;
}

function skala(
  titik: Array<{ tanggal: string; nilai: number }>,
): { proyek: (t: { tanggal: string; nilai: number }) => TitikGrafik; minY: number; maxY: number; minT: number; maxT: number } | null {
  const sah = titik.filter(
    (t) => Number.isFinite(Date.parse(t.tanggal)) && Number.isFinite(t.nilai),
  );
  if (sah.length === 0) return null;
  const waktu = sah.map((t) => Date.parse(t.tanggal));
  const nilai = sah.map((t) => t.nilai);
  const minT = Math.min(...waktu);
  const maxT = Math.max(...waktu);
  let minY = Math.min(...nilai);
  let maxY = Math.max(...nilai);
  if (minY === maxY) {
    minY -= 1;
    maxY += 1;
  }
  const rentangY = maxY - minY;
  minY -= rentangY * 0.08;
  maxY += rentangY * 0.08;
  const lebarPlot = LEBAR - PAD.kiri - PAD.kanan;
  const tinggiPlot = TINGGI - PAD.atas - PAD.bawah;

  const proyek = (t: { tanggal: string; nilai: number }): TitikGrafik => {
    const tx = Date.parse(t.tanggal);
    const x = PAD.kiri + (maxT === minT ? lebarPlot / 2 : ((tx - minT) / (maxT - minT)) * lebarPlot);
    const y = PAD.atas + ((maxY - t.nilai) / (maxY - minY)) * tinggiPlot;
    return { x, y };
  };
  return { proyek, minY, maxY, minT, maxT };
}

const jalur = (titik: TitikGrafik[]): string =>
  titik.map((t, i) => `${i === 0 ? "M" : "L"}${t.x.toFixed(1)},${t.y.toFixed(1)}`).join(" ");

/** Riwayat dibatasi rentang tahun terakhir (5 atau 10). */
export function potongRiwayat(riwayat: TitikNilai[], tahun: number): TitikNilai[] {
  if (riwayat.length === 0) return [];
  const akhir = Math.max(...riwayat.map((r) => new Date(r.tanggal).getUTCFullYear()));
  const batas = akhir - tahun + 1;
  return riwayat.filter((r) => new Date(r.tanggal).getUTCFullYear() >= batas);
}

export function GrafikIndikator({
  indikator,
  rentang,
}: {
  indikator: IndikatorMakro;
  rentang: number;
}) {
  const riwayat = potongRiwayat(indikator.riwayat, rentang);
  const proyeksi = indikator.proyeksi.titik ?? [];
  const semua = [...riwayat, ...proyeksi];
  const skema = useMemo(() => skala(semua), [riwayat, proyeksi]);

  if (!skema) {
    return <p className="m3-body">tren belum tersedia untuk indikator ini.</p>;
  }

  const titikRiwayat = riwayat.map(skema.proyek);
  const titikProyeksiMentah = proyeksi.map(skema.proyek);
  const titikProyeksi =
    titikRiwayat.length > 0 && titikProyeksiMentah.length > 0
      ? [titikRiwayat[titikRiwayat.length - 1]!, ...titikProyeksiMentah]
      : titikProyeksiMentah;
  const terakhir = titikRiwayat[titikRiwayat.length - 1] ?? titikProyeksi[0] ?? null;

  const tickY = [skema.minY, (skema.minY + skema.maxY) / 2, skema.maxY];
  const tahunAwal = new Date(skema.minT).getUTCFullYear();
  const tahunAkhir = new Date(skema.maxT).getUTCFullYear();

  return (
    <figure style={{ margin: 0 }}>
      <svg
        className="makro-chart"
        viewBox={`0 0 ${LEBAR} ${TINGGI}`}
        role="img"
        aria-label={`Tren ${indikator.label} (${indikator.satuan}) ${rentang} tahun terakhir dan ${indikator.proyeksi.label}`}
      >
        {tickY.map((nilai, i) => {
          const y = skema.proyek({ tanggal: new Date(skema.minT).toISOString(), nilai }).y;
          return (
            <g key={i}>
              <line className="sumbu" x1={PAD.kiri} y1={y} x2={LEBAR - PAD.kanan} y2={y} />
              <text x={PAD.kiri - 8} y={y + 4} textAnchor="end">
                {formatAngka(Number(nilai.toFixed(2)))}
              </text>
            </g>
          );
        })}
        {/* Sumbu X: tahun awal–akhir + satuan */}
        <line
          className="sumbu"
          x1={PAD.kiri}
          y1={TINGGI - PAD.bawah}
          x2={LEBAR - PAD.kanan}
          y2={TINGGI - PAD.bawah}
        />
        <text x={PAD.kiri} y={TINGGI - 10} textAnchor="start">
          {tahunAwal}
        </text>
        <text x={LEBAR - PAD.kanan} y={TINGGI - 10} textAnchor="end">
          {tahunAkhir}
        </text>
        <text x={PAD.kiri - 8} y={PAD.atas - 4} textAnchor="end">
          {indikator.satuan}
        </text>

        {titikRiwayat.length > 1 && (
          <path className="garis-tren" d={jalur(titikRiwayat)} />
        )}
        {titikProyeksi.length > 1 && (
          <path className="garis-proyeksi" d={jalur(titikProyeksi)} />
        )}
        {terakhir && <circle className="titik-terakhir" cx={terakhir.x} cy={terakhir.y} r={4} />}
      </svg>
      <figcaption className="m3-body" style={{ marginTop: 8 }}>
        <span aria-hidden>— </span>tren aktual ·{" "}
        <span aria-hidden>┄ </span>
        {indikator.proyeksi.label}
        {indikator.proyeksi.diperbarui_pada
          ? ` · diperbarui ${formatTanggal(indikator.proyeksi.diperbarui_pada)}`
          : ""}
      </figcaption>
    </figure>
  );
}

// ---------------------------------------------------------------------------
// Baris tabel dengan input asumsi inline (text field outlined M3)
// ---------------------------------------------------------------------------

function BarisIndikator({
  indikator,
  asumsi,
  onSimpan,
}: {
  indikator: IndikatorMakro;
  asumsi: AsumsiMakro | null;
  onSimpan?: SimpanAsumsi;
}) {
  const id = useId();
  const tahun = asumsi?.tahun ?? new Date().getUTCFullYear();
  const [nilai, setNilai] = useState(asumsi ? String(asumsi.nilai) : "");
  const [sibuk, setSibuk] = useState(false);
  const [galat, setGalat] = useState<string | null>(null);

  const deviasi = hitungDeviasi(asumsi?.nilai ?? null, indikator.nilai_terkini);
  const arah = arahDeviasi(deviasi);

  async function simpan() {
    if (!onSimpan) return;
    const n = Number(nilai.replace(",", "."));
    if (!Number.isFinite(n)) {
      setGalat("nilai harus angka");
      return;
    }
    setSibuk(true);
    setGalat(null);
    try {
      await onSimpan(indikator.kode, tahun, n);
    } catch (err) {
      setGalat(err instanceof Error ? err.message : String(err));
    } finally {
      setSibuk(false);
    }
  }

  return (
    <tr>
      <th
        scope="row"
        style={{
          textTransform: "none",
          letterSpacing: 0,
          color: "var(--text)",
          fontSize: 14,
          lineHeight: "20px",
          fontWeight: 500,
        }}
      >
        <span style={{ display: "block", fontWeight: 500 }}>{indikator.label}</span>
        <span
          className="m3-body"
          style={{ display: "block", fontSize: 12, lineHeight: "16px", fontWeight: 400 }}
        >
          {indikator.satuan}
        </span>
      </th>
      <td className="makro-num">
        {onSimpan ? (
          <div style={{ minWidth: 128, textAlign: "left" }}>
            <span className="makro-field">
              <label htmlFor={`${id}-asumsi`}>asumsi {tahun}</label>
              <input
                id={`${id}-asumsi`}
                type="text"
                inputMode="decimal"
                value={nilai}
                aria-invalid={galat ? "true" : undefined}
                aria-describedby={`${id}-helper`}
                onChange={(e) => setNilai(e.target.value)}
                onBlur={simpan}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void simpan();
                }}
                disabled={sibuk}
              />
            </span>
            <p
              className={`makro-helper${galat ? " text-rose-700" : ""}`}
              id={`${id}-helper`}
              data-error={galat ? "true" : undefined}
            >
              {galat ?? "tekan Enter / klik di luar untuk menyimpan"}
            </p>
          </div>
        ) : (
          <span title={asumsi ? undefined : "asumsi belum diisi"}>
            {asumsi ? formatAngka(asumsi.nilai) : "belum diisi"}
          </span>
        )}
      </td>
      <td className="makro-num">{formatAngka(indikator.nilai_terkini)}</td>
      <td className="makro-num">
        {deviasi === null ? (
          <span className="m3-body">—</span>
        ) : (
          <span className="makro-dev" data-arah={arah}>
            <span aria-hidden>{arah === "naik" ? "▲" : arah === "turun" ? "▼" : "■"}</span>
            <span>{formatAngka(deviasi)}</span>
            <span className="sr-only">
              {arah === "naik" ? "di atas" : arah === "turun" ? "di bawah" : "sama dengan"} kenyataan
            </span>
          </span>
        )}
      </td>
      <td>{formatTanggal(indikator.tanggal_rilis)}</td>
      <td>
        {indikator.sumber_url ? (
          <a
            href={indikator.sumber_url}
            style={{ color: "var(--primary)", textDecoration: "underline" }}
            target="_blank"
            rel="noreferrer"
          >
            {indikator.sumber}
          </a>
        ) : (
          indikator.sumber
        )}
      </td>
    </tr>
  );
}

// ---------------------------------------------------------------------------
// Bagian utama
// ---------------------------------------------------------------------------

export function BagianMakro({
  makro,
  onSimpanAsumsi,
  terbukaAwal = false,
}: {
  makro: KonteksMakro | null;
  onSimpanAsumsi?: SimpanAsumsi;
  /** Untuk pratinjau/tes; produksi tetap terlipat (false). */
  terbukaAwal?: boolean;
}) {
  const [terbuka, setTerbuka] = useState(terbukaAwal);
  const [rentang, setRentang] = useState<5 | 10>(5);
  const idPanel = useId();

  const asumsiPerKode = useMemo(() => {
    const peta = new Map<string, AsumsiMakro>();
    for (const a of makro?.asumsi ?? []) {
      const ada = peta.get(a.indikator_kode);
      if (!ada || a.tahun > ada.tahun) peta.set(a.indikator_kode, a);
    }
    return peta;
  }, [makro?.asumsi]);

  return (
    <section className="makro" aria-label="Konteks Makro & Asumsi">
      <button
        type="button"
        className="makro-header"
        aria-expanded={terbuka}
        aria-controls={idPanel}
        onClick={() => setTerbuka((v) => !v)}
      >
        <span>
          <span className="makro-title" style={{ display: "block" }}>
            Konteks Makro &amp; Asumsi
          </span>
          <span className="makro-sub" style={{ display: "block" }}>
            Trading Economics · asumsi vs kenyataan, tren &amp; proyeksi
          </span>
        </span>
        <svg
          className="makro-chevron"
          data-open={terbuka ? "true" : "false"}
          width="20"
          height="20"
          viewBox="0 0 24 24"
          aria-hidden
        >
          <path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" strokeWidth="2" />
        </svg>
      </button>

      <div id={idPanel} className="makro-body" hidden={!terbuka}>
        {!makro ? (
          <p className="m3-body">Memuat konteks makro…</p>
        ) : (
          <>
            <header style={{ display: "grid", gap: 8 }}>
              <h2 className="m3-headline">Asumsi vs kenyataan</h2>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                <span className="m3-chip">
                  {makro.sumber} · {formatTanggal(makro.diambil_pada)}
                </span>
                {makro.bukti.sha256 && (
                  <span className="m3-chip" title={makro.bukti.sha256}>
                    bukti {makro.bukti.skema} · {makro.bukti.sha256.slice(0, 12)}…
                  </span>
                )}
              </div>
            </header>

            {makro.indikator.length === 0 ? (
              <p className="m3-body">Indikator makro belum tersedia dari sumber.</p>
            ) : (
              <div className="makro-scroll">
                <table className="makro-table" aria-label="Asumsi vs kenyataan indikator makro">
                  <caption className="m3-label">
                    asumsi diisi manual (APBN/rujukan) — deviasi = asumsi − terkini
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col">Indikator</th>
                      <th scope="col" className="makro-num">
                        Asumsi
                      </th>
                      <th scope="col" className="makro-num">
                        Terkini
                      </th>
                      <th scope="col" className="makro-num">
                        Deviasi
                      </th>
                      <th scope="col">Tanggal rilis</th>
                      <th scope="col">Sumber</th>
                    </tr>
                  </thead>
                  <tbody>
                    {makro.indikator.map((i) => (
                      <BarisIndikator
                        key={i.kode}
                        indikator={i}
                        asumsi={asumsiPerKode.get(i.kode) ?? null}
                        onSimpan={onSimpanAsumsi}
                      />
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <section aria-label="Tren dan proyeksi">
              <header
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  gap: 12,
                  alignItems: "center",
                  justifyContent: "space-between",
                  marginBottom: 12,
                }}
              >
                <h2 className="m3-title">Tren &amp; proyeksi TE</h2>
                <div className="makro-segmented" role="group" aria-label="Rentang tahun grafik">
                  {[5, 10].map((n) => (
                    <button
                      key={n}
                      type="button"
                      className="makro-seg"
                      aria-pressed={rentang === n}
                      onClick={() => setRentang(n as 5 | 10)}
                    >
                      {n} tahun
                    </button>
                  ))}
                </div>
              </header>

              <div style={{ display: "grid", gap: 24 }}>
                {makro.indikator.map((i) => (
                  <div key={i.kode}>
                    <h3 className="m3-title" style={{ marginBottom: 4 }}>
                      {i.label}{" "}
                      <span className="m3-body" style={{ fontWeight: 400 }}>
                        ({i.satuan})
                      </span>
                    </h3>
                    <GrafikIndikator indikator={i} rentang={rentang} />
                  </div>
                ))}
              </div>
            </section>

            <section aria-label="Pasar komoditas dan kurs">
              <h2 className="m3-title" style={{ marginBottom: 12 }}>
                Pasar
              </h2>
              <div className="makro-market">
                {makro.pasar.map((p) => {
                  const arah = arahDeviasi(p.perubahan_ytd_persen);
                  return (
                    <div className="makro-market-item" key={p.kode}>
                      <p className="m3-label">{p.label}</p>
                      <p className="m3-headline" style={{ marginTop: 4 }}>
                        {formatAngka(p.nilai)}
                      </p>
                      <p className="m3-body" style={{ marginTop: 4 }}>
                        <span className="makro-dev" data-arah={arah}>
                          <span aria-hidden>
                            {arah === "naik" ? "▲" : arah === "turun" ? "▼" : "■"}
                          </span>
                          {formatPersen(p.perubahan_ytd_persen)}
                        </span>{" "}
                        YTD · {p.satuan}
                      </p>
                      <p className="m3-body" style={{ marginTop: 4 }}>
                        per {formatTanggal(p.tanggal)}
                      </p>
                    </div>
                  );
                })}
              </div>
            </section>

            {makro.keterbatasan.length > 0 && (
              <p className="m3-body" role="note" aria-label="Keterbatasan data makro">
                <span className="m3-label">keterbatasan · </span>
                {makro.keterbatasan.join(" · ")}
              </p>
            )}
          </>
        )}
      </div>
    </section>
  );
}

export default BagianMakro;
