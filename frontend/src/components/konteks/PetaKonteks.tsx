import { useEffect, useMemo, useState } from "react";
import {
  BINGKAI,
  LEBAR,
  TINGGI,
  PULAU_UTAMA,
  diLuarBingkai,
  penandaCuaca,
  penandaGempa,
  penandaPesawat,
  pathSeluruhProvinsi,
  proyeksi,
  ubinOsm,
  type ButirBahayaMin,
  type LapisanPeta,
  type PenandaPeta,
  type PesawatMin,
  type Provinsi,
} from "../../lib/geoindonesia";
import { Provenans } from "./Provenans";

/**
 * Peta Indonesia (SVG, tanpa pustaka peta) untuk halaman Konteks Situasi.
 *
 * - Garis wilayah = GeoJSON provinsi yang di-vendor di `public/geo/`
 *   (dibuat oleh `scripts/ringkas-geojson-indonesia.py`). Berkas lokal, jadi
 *   peta tetap utuh tanpa jaringan.
 * - Penanda: gempa (ukuran = magnitudo, warna = kelas magnitudo), peringatan
 *   cuaca (belah ketupat di pusat provinsi — sumber tidak memberi koordinat),
 *   penerbangan (titik kecil; diputar bila sumber menyertakan arah).
 * - Saklar lapisan: segmented button M3 (aria-pressed) — mematikan lapisan
 *   benar-benar menghapus penandanya.
 * - Latar ubin OSM OPSIONAL & progresif: dinyalakan manual, dan bila gagal
 *   dimuat peta garis wilayah tetap terbaca (tidak ada layar kosong).
 *
 * Tampilan mengikuti Material Design 3 dengan token yang sudah ada di
 * `frontend/src/index.css` (surface/on-surface/outline/primary) — tanpa warna
 * hex baru dan tanpa dependensi tambahan.
 */

const JUDUL_LAPISAN: Record<LapisanPeta, string> = {
  gempa: "gempa",
  cuaca: "peringatan cuaca",
  pesawat: "penerbangan",
};

/** Tooltip teks untuk saklar lapisan (atribut title = tooltip bawaan). */
const TIPS_LAPISAN: Record<LapisanPeta, string> = {
  gempa: "Tampilkan/sembunyikan penanda gempa berkoordinat",
  cuaca: "Tampilkan/sembunyikan penanda peringatan cuaca (pusat provinsi)",
  pesawat: "Tampilkan/sembunyikan penanda penerbangan sipil",
};

function SaklarLapisan({
  lapisan,
  aktif,
  jumlah,
  onPutar,
}: {
  lapisan: LapisanPeta;
  aktif: boolean;
  jumlah: number;
  onPutar: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onPutar}
      aria-pressed={aktif}
      title={TIPS_LAPISAN[lapisan]}
      className="m3-segment"
    >
      <span
        aria-hidden
        className={`inline-block h-2 w-2 rounded-full ${
          aktif ? "bg-blue-900" : "bg-slate-300"
        }`}
      />
      {JUDUL_LAPISAN[lapisan]}
      <span className="m3-num font-normal">{jumlah}</span>
    </button>
  );
}

export interface PetaKonteksProps {
  butir: ButirBahayaMin[];
  pesawat: PesawatMin[];
  provinsi: Provinsi[];
  memuatGaris: boolean;
  galatGaris?: string | null;
  /** Label sumber data bahaya (diteruskan dari API apa adanya). */
  sumber?: string;
  /** Waktu pengambilan data bahaya (dari API apa adanya). */
  diambilPada?: string;
}

export function PetaKonteks({
  butir,
  pesawat,
  provinsi,
  memuatGaris,
  galatGaris = null,
  sumber,
  diambilPada,
}: PetaKonteksProps) {
  const [lapisan, setLapisan] = useState<Record<LapisanPeta, boolean>>({
    gempa: true,
    cuaca: true,
    pesawat: true,
  });
  const [terpilih, setTerpilih] = useState<PenandaPeta | null>(null);
  const [ubinAktif, setUbinAktif] = useState(false);
  const [ubinGagal, setUbinGagal] = useState(false);
  const [ubinTermuat, setUbinTermuat] = useState(0);

  const gempa = useMemo(() => penandaGempa(butir), [butir]);
  const cuaca = useMemo(() => penandaCuaca(butir, provinsi), [butir, provinsi]);
  const pesawatPenanda = useMemo(() => penandaPesawat(pesawat), [pesawat]);
  const pesisir = useMemo(() => pathSeluruhProvinsi(provinsi), [provinsi]);
  const ubin = useMemo(() => (ubinAktif && !ubinGagal ? ubinOsm(5) : []), [ubinAktif, ubinGagal]);

  // Ubin OSM opsional: bila tak satu pun ubin termuat dalam 8 detik (jaringan
  // memblokir/menggantung, tanpa memicu onError), lapisan dianggap gagal dan
  // peta garis wilayah tetap dipakai — tidak ada penantian tanpa akhir.
  useEffect(() => {
    if (!ubinAktif || ubinGagal) return;
    const t = setTimeout(() => {
      if (ubinTermuat === 0) setUbinGagal(true);
    }, 8000);
    return () => clearTimeout(t);
  }, [ubinAktif, ubinGagal, ubinTermuat]);

  const terlihat: PenandaPeta[] = [
    ...(lapisan.gempa ? gempa : []),
    ...(lapisan.cuaca ? cuaca.penanda : []),
    ...(lapisan.pesawat ? pesawatPenanda : []),
  ];

  // Seleksi hanya berlaku bila lapisannya masih hidup — dihitung saat render
  // (bukan lewat efek) supaya mematikan lapisan langsung menyembunyikan
  // panel keterangannya juga.
  const terpilihAktif = terpilih && lapisan[terpilih.lapisan] ? terpilih : null;

  const jumlah: Record<LapisanPeta, number> = {
    gempa: gempa.length,
    cuaca: cuaca.penanda.length,
    pesawat: pesawatPenanda.length,
  };

  const adaData = terlihat.length > 0;
  const diLuar = terlihat.filter(diLuarBingkai).length;

  const catatanKosong: string[] = [];
  if (gempa.length === 0) catatanKosong.push("gempa berkoordinat: 0");
  if (cuaca.penanda.length === 0) catatanKosong.push("peringatan cuaca: 0");
  if (pesawatPenanda.length === 0) catatanKosong.push("penerbangan: 0");

  return (
    <section className="m3-map-card" aria-labelledby="peta-bahaya-judul">
      <header className="m3-card-head">
        <div>
          <h2 className="m3-title" id="peta-bahaya-judul">
            Peta bahaya
          </h2>
          <p className="m3-meta">
            proyeksi Web Mercator · {BINGKAI.lonMin}°–{BINGKAI.lonMax}° BT ·{" "}
            {Math.abs(BINGKAI.latMin)}° LS–{BINGKAI.latMax}° LU
          </p>
        </div>
        {sumber && diambilPada && <Provenans sumber={sumber} waktu={diambilPada} />}
      </header>

      {/* Saklar lapisan (segmented button M3) + legenda */}
      <div className="m3-map-controls">
        <div className="m3-segmented" role="group" aria-label="saklar lapisan peta">
          {(["gempa", "cuaca", "pesawat"] as LapisanPeta[]).map((l) => (
            <SaklarLapisan
              key={l}
              lapisan={l}
              aktif={lapisan[l]}
              jumlah={jumlah[l]}
              onPutar={() => setLapisan((lama) => ({ ...lama, [l]: !lama[l] }))}
            />
          ))}
          <button
            type="button"
            onClick={() => {
              setUbinGagal(false);
              setUbinTermuat(0);
              setUbinAktif((lama) => !lama);
            }}
            aria-pressed={ubinAktif && !ubinGagal}
            title="Latar peta jalan OpenStreetMap (opsional, dimuat dari jaringan)"
            className="m3-segment"
          >
            latar OSM
            {ubinGagal && <span className="font-normal">(gagal)</span>}
          </button>
        </div>

        <ul className="m3-legend">
          <li>
            <span aria-hidden className="inline-block h-2.5 w-2.5 rounded-full bg-blue-700" />
            gempa M &lt; 5
          </li>
          <li>
            <span aria-hidden className="inline-block h-2.5 w-2.5 rounded-full bg-amber-500" />
            gempa M 5–5,9
          </li>
          <li>
            <span aria-hidden className="inline-block h-2.5 w-2.5 rounded-full bg-red-600" />
            gempa M ≥ 6
          </li>
          <li>
            <span aria-hidden className="inline-block h-2.5 w-2.5 rotate-45 bg-slate-600" />
            peringatan cuaca
          </li>
          <li>
            <span aria-hidden className="inline-block h-2 w-2 rounded-full bg-blue-900" />
            penerbangan
          </li>
        </ul>
      </div>

      {/* Kanvas peta */}
      <div className="m3-map-frame">
        <svg
          viewBox={`0 0 ${LEBAR} ${TINGGI}`}
          className="m3-map-svg"
          role="img"
          aria-label="Peta Indonesia dengan penanda gempa, peringatan cuaca, dan penerbangan"
        >
          <title>Peta bahaya Indonesia</title>
          <desc>
            Garis pantai dan batas provinsi Indonesia dengan penanda gempa, peringatan cuaca, dan
            penerbangan sipil. Penanda dapat difokus dengan Tab lalu dibuka dengan Enter.
          </desc>

          <rect x={0} y={0} width={LEBAR} height={TINGGI} className="fill-slate-50" />

          {/* Latar ubin OSM — opsional, progresif, tidak pernah menggagalkan peta. */}
          {ubin.map((u) => (
            <image
              key={u.url}
              href={u.url}
              x={u.kiri}
              y={u.atas}
              width={u.lebar}
              height={u.tinggi}
              opacity={0.55}
              preserveAspectRatio="none"
              onLoad={() => setUbinTermuat((n) => n + 1)}
              onError={() => setUbinGagal(true)}
            />
          ))}

          {/* Daratan & garis batas (provinsi) */}
          <path d={pesisir} className="fill-slate-300 stroke-slate-500" strokeWidth={0.6} />

          {/* Label pulau besar */}
          {PULAU_UTAMA.map((p) => {
            const { x, y } = proyeksi(p.lon, p.lat);
            return (
              <text
                key={p.nama}
                x={x}
                y={y}
                textAnchor="middle"
                className="fill-slate-600 text-[11px] font-semibold"
              >
                {p.nama}
              </text>
            );
          })}

          {/* Penanda lapisan aktif */}
          {terlihat.map((p) => (
            <g
              key={`${p.lapisan}-${p.id}`}
              role="button"
              tabIndex={0}
              aria-label={p.judul}
              className={`m3-map-marker ${p.kelas}`}
              onClick={() => setTerpilih(p)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  setTerpilih(p);
                }
              }}
            >
              <title>{p.judul}</title>
              {p.lapisan === "cuaca" ? (
                <rect
                  x={p.x - p.r / 1.6}
                  y={p.y - p.r / 1.6}
                  width={p.r * 1.25}
                  height={p.r * 1.25}
                  transform={`rotate(45 ${p.x} ${p.y})`}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={1.6}
                />
              ) : p.lapisan === "pesawat" ? (
                <g transform={p.arah === undefined ? undefined : `rotate(${p.arah} ${p.x} ${p.y})`}>
                  <path
                    d={`M${p.x + 3.4} ${p.y} L${p.x - 2.4} ${p.y - 2.2} L${p.x - 1.2} ${p.y} L${p.x - 2.4} ${p.y + 2.2} Z`}
                    fill="currentColor"
                  />
                </g>
              ) : (
                <circle
                  cx={p.x}
                  cy={p.y}
                  r={p.r}
                  fill="currentColor"
                  fillOpacity={0.72}
                  stroke="currentColor"
                  strokeWidth={1}
                />
              )}
              {/* Cincin fokus untuk penanda yang sedang dibuka panelnya. */}
              {terpilihAktif && terpilihAktif.lapisan === p.lapisan && terpilihAktif.id === p.id && (
                <circle
                  cx={p.x}
                  cy={p.y}
                  r={p.r + 4}
                  fill="none"
                  className="stroke-blue-900"
                  strokeWidth={1.4}
                />
              )}
            </g>
          ))}

          {/* Kejujuran: peta tidak pernah dibiarkan kosong tanpa penjelasan. */}
          {!adaData && (
            <g>
              <rect
                x={LEBAR / 2 - 150}
                y={TINGGI / 2 - 26}
                width={300}
                height={52}
                rx={8}
                className="fill-white stroke-slate-300"
              />
              <text
                x={LEBAR / 2}
                y={TINGGI / 2 - 6}
                textAnchor="middle"
                className="fill-slate-700 text-[13px] font-bold"
              >
                tidak ada data aktif
              </text>
              <text
                x={LEBAR / 2}
                y={TINGGI / 2 + 12}
                textAnchor="middle"
                className="fill-slate-500 text-[11px]"
              >
                {catatanKosong.join(" · ")}
              </text>
            </g>
          )}
          {memuatGaris && provinsi.length === 0 && (
            <text x={12} y={TINGGI - 12} className="fill-slate-500 text-[11px]">
              memuat garis wilayah…
            </text>
          )}
        </svg>
      </div>

      {/* Panel keterangan penanda terpilih */}
      <div className="m3-map-foot">
        {terpilihAktif ? (
          <div className="m3-detail" role="status">
            <div className="m3-row-top">
              <p className="m3-title">{terpilihAktif.judul}</p>
              <button
                type="button"
                onClick={() => setTerpilih(null)}
                aria-label="tutup rincian penanda"
                className="m3-btn m3-btn-slim"
              >
                tutup
              </button>
            </div>
            <ul className="m3-list" style={{ marginTop: 8 }}>
              {terpilihAktif.baris.map((b, i) => (
                <li key={i} className="m3-body" style={{ padding: 0, borderTop: 0 }}>
                  {b}
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <p className="m3-meta">
            Klik penanda pada peta untuk membuka rinciannya (wilayah, waktu, magnitudo/keterangan).
          </p>
        )}

        <p className="m3-meta" style={{ marginTop: 8 }}>
          Garis wilayah: GeoJSON provinsi disederhanakan (berkas lokal).{" "}
          {provinsi.length === 0
            ? "Penanda peringatan cuaca belum dapat ditempatkan karena garis wilayah belum dimuat."
            : `Penanda peringatan cuaca ditempatkan di pusat provinsi karena sumber tidak menyertakan koordinat — ${cuaca.penanda.length} ditempatkan${
                cuaca.takDitempatkan.length > 0
                  ? `, ${cuaca.takDitempatkan.length} wilayah tidak dapat ditempatkan (nama tidak cocok: ${cuaca.takDitempatkan
                      .slice(0, 3)
                      .map((b) => b.wilayah)
                      .join(", ")}${cuaca.takDitempatkan.length > 3 ? ", …" : ""})`
                  : ""
              }.`}
          {galatGaris ? ` Garis wilayah: ${galatGaris}.` : ""}
          {diLuar > 0
            ? ` ${diLuar} penanda berada di luar bingkai peta (94°–141° BT) sehingga tidak terlihat di kanvas.`
            : ""}
          {ubinGagal ? " Latar ubin OSM gagal dimuat; peta garis wilayah tetap utuh." : ""}
        </p>
      </div>
    </section>
  );
}

export default PetaKonteks;
