import { useEffect, useState } from "react";

/**
 * S3 — Halaman Konteks Situasi.
 *
 * Peta bahaya (titik gempa memakai magnitudo sebagai ukuran + kelas warna;
 * penanda wilayah peringatan cuaca) plus panel angka ringkasan. Setiap blok
 * data membawa label **"sumber · waktu ambil"** yang diambil apa adanya dari
 * respons API (`sumber`, `diambil_pada` — dan `dihitung_pada` untuk blok
 * ringkasan yang tidak membawa `sumber` sendiri). Bila sumber tidak dapat
 * dijangkau (`butir` kosong + `keterbatasan` terisi) halaman menampilkan panel
 * **"data terakhir …"** beserta sebabnya, bukan layar kosong.
 *
 * Catatan jujur: MIH tidak memiliki pustaka peta apa pun di `package.json` dan
 * tidak ada dependensi baru yang boleh ditambahkan pada slice ini, maka "peta"
 * di sini adalah kanvas SVG tanpa ubin basemap: koordinat diproyeksikan secara
 * ekuirektangular ke rentang benua Indonesia (95°–141° BT, 6° LU–11° LS).
 */

export interface ButirBahaya {
  id: string;
  jenis: "gempa" | "peringatan_cuaca";
  waktu: string;
  wilayah: string;
  keterangan: string;
  magnitudo?: number;
  koordinat?: { lat: number; lon: number };
}

export interface KonteksBahaya {
  sumber: string;
  diambil_pada: string;
  butir: ButirBahaya[];
  keterbatasan: string[];
}

export interface KonteksRingkasan {
  dihitung_pada: string;
  sumber: string;
  diambil_pada: string;
  gempa_m5_24jam: number;
  peringatan_aktif: number;
  terbaru: { wilayah: string; keterangan: string; waktu: string } | null;
  keterbatasan: string[];
  bukti: { skema: string; sha256: string };
}

/* S5 — lapisan penerbangan sipil (ADS-B). Antarmuka persis dokumen slice. */
export interface Pesawat {
  hex: string;
  callsign: string | null;
  lat: number;
  lon: number;
  alt_ft: number | null;
  kecepatan_kt: number | null;
}

export interface KonteksPenerbangan {
  sumber: string;
  diambil_pada: string;
  jumlah: number;
  disaring: number;
  pesawat: Pesawat[];
  keterbatasan: string[];
}

/* S6 — digest berambang + tombol manual. Antarmuka persis dokumen slice. */
export interface ButirDigest {
  jenis: string;
  judul: string;
  ringkasan: string | null;
  sumber: string;
  waktu: string;
}

export interface KonteksDigest {
  dibuat_pada: string;
  ambang_terpenuhi: boolean;
  alasan_ambang: string[];
  butir: ButirDigest[];
  keterbatasan: string[];
  bukti: { skema: string; sha256: string };
}

export interface HasilKirimDigest {
  terkirim: boolean;
  kanal: string;
  alasan: string;
}

/* ------------------------------------------------------------------ */
/* Label provenance: "sumber · waktu ambil"                            */
/* ------------------------------------------------------------------ */

function Provenans({
  sumber,
  waktu,
  labelWaktu = "waktu ambil",
}: {
  sumber: string;
  waktu: string;
  labelWaktu?: string;
}) {
  return (
    <p className="mt-1 text-xs text-slate-500">
      <span className="font-semibold text-slate-600">sumber</span>:{" "}
      <span className="text-slate-700">{sumber}</span>
      <span aria-hidden> · </span>
      <span className="font-semibold text-slate-600">{labelWaktu}</span>:{" "}
      <time dateTime={waktu} className="text-slate-700">
        {waktu}
      </time>
    </p>
  );
}

/* ------------------------------------------------------------------ */
/* Keterbatasan — diteruskan apa adanya dari API, tidak disembunyikan   */
/* ------------------------------------------------------------------ */

export function Keterbatasan({ daftar }: { daftar: string[] }) {
  if (daftar.length === 0) return null;
  return (
    <div className="mt-3 rounded-md border border-amber-200 bg-amber-50 p-3">
      <p className="text-xs font-bold uppercase tracking-wide text-amber-700">
        keterbatasan
      </p>
      <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs text-amber-800">
        {daftar.map((k, i) => (
          <li key={i}>{k}</li>
        ))}
      </ul>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Keadaan sumber gagal — panel "data terakhir …"                       */
/* ------------------------------------------------------------------ */

export function PanelDataTerakhir({ sebab }: { sebab: string[] }) {
  return (
    <div
      role="status"
      className="mt-3 rounded-lg border border-amber-300 bg-amber-50 p-4"
    >
      <h3 className="text-sm font-bold text-amber-800">
        data terakhir · sumber tidak dapat dijangkau
      </h3>
      <p className="mt-1 text-xs text-amber-700">
        Halaman tidak menampilkan data baru. Angka dan keterangan di bawah
        berasal dari data terakhir yang tersedia sampai sumber kembali hidup.
      </p>
      {sebab.length > 0 && (
        <ul className="mt-2 list-disc space-y-0.5 pl-5 text-xs text-amber-800">
          {sebab.map((k, i) => (
            <li key={i}>{k}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Peta bahaya (SVG, tanpa dependensi)                                 */
/* ------------------------------------------------------------------ */

const LON_MIN = 95;
const LON_MAX = 141;
const LAT_MIN = -11;
const LAT_MAX = 6;
const PETA_W = 640;
const PETA_H = 360;

const px = (lon: number) => ((lon - LON_MIN) / (LON_MAX - LON_MIN)) * PETA_W;
const py = (lat: number) => ((LAT_MAX - lat) / (LAT_MAX - LAT_MIN)) * PETA_H;

/** Kelas warna (design system) bertingkat menurut magnitudo. */
export function kelasMagnitudo(m: number): string {
  if (m >= 6) return "text-red-600";
  if (m >= 5) return "text-amber-500";
  return "text-blue-700";
}

/** Radius titik sebagai fungsi magnitudo (ukuran = magnitudo). */
export function radiusMagnitudo(m: number): number {
  return 4 + Math.max(0, m) * 1.6;
}

function deretGrid(min: number, max: number, langkah: number): number[] {
  const hasil: number[] = [];
  for (let v = Math.ceil(min / langkah) * langkah; v <= max; v += langkah) hasil.push(v);
  return hasil;
}

export function PetaBahaya({ butir }: { butir: ButirBahaya[] }) {
  const titik = butir.filter(
    (b) => b.jenis === "gempa" && b.koordinat && Number.isFinite(b.koordinat.lat) && Number.isFinite(b.koordinat.lon),
  );

  return (
    <div className="rounded-lg border border-slate-200 bg-white p-4">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-bold text-slate-800">Peta bahaya</h3>
        <div className="flex items-center gap-3 text-[11px] text-slate-500">
          <span className="inline-flex items-center gap-1">
            <span aria-hidden className="inline-block h-2.5 w-2.5 rounded-full bg-blue-700" /> M &lt; 5
          </span>
          <span className="inline-flex items-center gap-1">
            <span aria-hidden className="inline-block h-2.5 w-2.5 rounded-full bg-amber-500" /> M 5–5,9
          </span>
          <span className="inline-flex items-center gap-1">
            <span aria-hidden className="inline-block h-2.5 w-2.5 rounded-full bg-red-600" /> M ≥ 6
          </span>
          <span className="inline-flex items-center gap-1">
            <span aria-hidden className="inline-block h-2.5 w-2.5 rotate-45 bg-slate-400" /> peringatan cuaca
          </span>
        </div>
      </div>

      <svg
        viewBox={`0 0 ${PETA_W} ${PETA_H}`}
        className="w-full rounded-md bg-slate-50"
        role="img"
        aria-label="Peta skematis: titik gempa dan wilayah peringatan cuaca"
      >
        {/* Kisi koordinat sebagai acuan (tanpa ubin basemap). */}
        {deretGrid(LON_MIN, LON_MAX, 5).map((lon) => (
          <line
            key={`lon-${lon}`}
            x1={px(lon)}
            y1={0}
            x2={px(lon)}
            y2={PETA_H}
            className="stroke-slate-200"
            strokeWidth={1}
          />
        ))}
        {deretGrid(LAT_MIN, LAT_MAX, 5).map((lat) => (
          <line
            key={`lat-${lat}`}
            x1={0}
            y1={py(lat)}
            x2={PETA_W}
            y2={py(lat)}
            className="stroke-slate-200"
            strokeWidth={1}
          />
        ))}
        <text x={8} y={16} className="fill-slate-400 text-[11px]">
          skematis · proyeksi ekuirektangular 95°–141° BT, 11° LS–6° LU
        </text>

        {/* Titik gempa: ukuran & warna menurut magnitudo. */}
        {titik.map((g) => {
          const m = g.magnitudo ?? 0;
          return (
            <g key={g.id} className={kelasMagnitudo(m)}>
              <circle
                cx={px(g.koordinat!.lon)}
                cy={py(g.koordinat!.lat)}
                r={radiusMagnitudo(m)}
                fill="currentColor"
                fillOpacity={0.75}
                stroke="currentColor"
                strokeWidth={1}
              >
                <title>{`M ${m} · ${g.wilayah}`}</title>
              </circle>
            </g>
          );
        })}
      </svg>

      <p className="mt-2 text-[11px] text-slate-400">
        Peta skematis tanpa ubin basemap; hanya butir yang membawa koordinat
        yang diplot.
      </p>
    </div>
  );
}

/** Penanda wilayah peringatan cuaca (BMKG DigitalForecast tidak membawa
 *  koordinat, jadi wilayah ditampilkan sebagai penanda daftar). */
export function PenandaWilayah({ butir }: { butir: ButirBahaya[] }) {
  const wilayah = Array.from(
    new Set(
      butir
        .filter((b) => b.jenis === "peringatan_cuaca")
        .map((b) => b.wilayah)
        .filter(Boolean),
    ),
  );
  if (wilayah.length === 0) return null;
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-4">
      <h3 className="text-sm font-bold text-slate-800">
        Penanda wilayah peringatan cuaca
      </h3>
      <p className="mt-1 text-xs text-slate-500">
        Sumber peringatan cuaca tidak menyertakan koordinat; wilayah ditampilkan
        sebagai penanda.
      </p>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {wilayah.map((w) => (
          <span
            key={w}
            className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-xs font-semibold text-slate-700"
          >
            <span aria-hidden className="inline-block h-2 w-2 rotate-45 bg-slate-400" />
            {w}
          </span>
        ))}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Kartu angka ringkasan                                                */
/* ------------------------------------------------------------------ */

function Angka({ label, nilai, sub }: { label: string; nilai: number; sub?: string }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-4">
      <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
        {label}
      </p>
      <p className="mt-1 text-3xl font-extrabold text-blue-900">{nilai}</p>
      {sub && <p className="mt-0.5 text-xs text-slate-500">{sub}</p>}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* S5 — Lapisan penerbangan sipil (ADS-B) + penanda kapal belum aktif  */
/* ------------------------------------------------------------------ */

function formatAngka(nilai: number | null, satuan: string): string {
  return nilai === null ? "—" : `${nilai} ${satuan}`;
}

export function LapisanPenerbangan({ penerbangan }: { penerbangan: KonteksPenerbangan | null }) {
  return (
    <section className="mb-6">
      <div className="mb-2">
        <h2 className="text-lg font-bold text-slate-900">Penerbangan sipil</h2>
        {penerbangan && (
          <Provenans sumber={penerbangan.sumber} waktu={penerbangan.diambil_pada} />
        )}
      </div>

      {penerbangan && (
        <>
          {penerbangan.pesawat.length === 0 && (
            <PanelDataTerakhir sebab={penerbangan.keterbatasan} />
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                pesawat sipil terpantau
              </p>
              <p className="mt-1 text-3xl font-extrabold text-blue-900">{penerbangan.jumlah}</p>
              <p className="mt-0.5 text-xs text-slate-500">
                disaring (militer/state): {penerbangan.disaring}
              </p>
            </div>

            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <h3 className="text-sm font-bold text-slate-800">Daftar pesawat sipil</h3>
              {penerbangan.pesawat.length === 0 ? (
                <p className="mt-1 text-xs text-slate-500">
                  Tidak ada pesawat sipil pada respons terakhir.
                </p>
              ) : (
                <ul className="mt-2 max-h-56 divide-y divide-slate-100 overflow-auto">
                  {penerbangan.pesawat.slice(0, 20).map((p) => (
                    <li key={p.hex} className="py-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-sm font-semibold text-slate-800">
                          {p.callsign ?? p.hex.toUpperCase()}
                        </span>
                        <span className="shrink-0 text-[11px] text-slate-400">
                          {formatAngka(p.alt_ft, "ft")} · {formatAngka(p.kecepatan_kt, "kt")}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-400">
                        {p.lat.toFixed(3)}, {p.lon.toFixed(3)}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          <Keterbatasan daftar={penerbangan.keterbatasan} />
        </>
      )}

      {/* Penanda jujur: lapisan kapal (AIS) belum aktif. */}
      <div className="mt-3 rounded-lg border border-dashed border-slate-300 bg-slate-50 p-3">
        <p className="text-sm font-semibold text-slate-700">kapal: belum aktif</p>
        <p className="mt-0.5 text-xs text-slate-500">
          Lapisan lalu lintas kapal (AIS) belum aktif; menunggu kunci AISStream.
        </p>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* S6 — lapisan digest berambang + tombol "Susun sekarang"              */
/* ------------------------------------------------------------------ */

export function LapisanDigest({
  digest,
  kirim = null,
  mengirim = false,
  onKirim,
}: {
  digest: KonteksDigest | null;
  kirim?: HasilKirimDigest | null;
  mengirim?: boolean;
  onKirim?: () => void;
}) {
  return (
    <section className="mt-8">
      <div className="mb-2 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="text-lg font-bold text-slate-900">Digest situasi</h2>
          {digest && <Provenans sumber="digest konteks" waktu={digest.dibuat_pada} labelWaktu="disusun pada" />}
        </div>
        <button
          type="button"
          onClick={onKirim}
          disabled={mengirim}
          className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
        >
          {mengirim ? "Menyusun…" : "Susun sekarang"}
        </button>
      </div>

      {!digest ? (
        <p className="text-sm text-slate-500">Digest belum disusun.</p>
      ) : (
        <>
          <div
            className={`rounded-lg border p-3 ${
              digest.ambang_terpenuhi
                ? "border-amber-200 bg-amber-50"
                : "border-slate-200 bg-slate-50"
            }`}
          >
            <p className="text-sm font-bold text-slate-800">
              {digest.ambang_terpenuhi
                ? "Ambang terpenuhi — digest dikirim ke kanal pelaporan MIH"
                : "Di bawah ambang — digest tidak dikirim"}
            </p>
            <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs text-slate-600">
              {digest.alasan_ambang.map((a, i) => (
                <li key={i}>{a}</li>
              ))}
            </ul>
          </div>

          {digest.butir.length === 0 ? (
            <p className="mt-3 text-xs text-slate-500">
              Tidak ada butir digest pada siklus ini.
            </p>
          ) : (
            <ul className="mt-3 divide-y divide-slate-100 rounded-lg border border-slate-200 bg-white">
              {digest.butir.map((b, i) => (
                <li key={i} className="p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-slate-800">{b.judul}</span>
                    <span className="shrink-0 rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-semibold text-slate-600">
                      {b.jenis}
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs text-slate-600">
                    {b.ringkasan ?? "ringkasan belum tersedia (LLM tidak menjawab)"}
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-400">
                    sumber: {b.sumber} · <time dateTime={b.waktu}>{b.waktu}</time>
                  </p>
                </li>
              ))}
            </ul>
          )}

          <Keterbatasan daftar={digest.keterbatasan} />

          <div className="mt-3 rounded-lg border border-slate-200 bg-white p-4">
            <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">bukti</p>
            <p className="mt-1 text-xs text-slate-600">
              skema: <span className="font-mono">{digest.bukti.skema}</span>
            </p>
            <p className="mt-0.5 text-xs text-slate-600">
              bukti.sha256:{" "}
              <span className="font-mono" title={digest.bukti.sha256}>
                {digest.bukti.sha256.slice(0, 16)}…
              </span>
            </p>
          </div>

          {kirim && (
            <p
              className={`mt-2 text-xs font-semibold ${
                kirim.terkirim ? "text-emerald-700" : "text-slate-600"
              }`}
            >
              {kirim.terkirim
                ? `terkirim ke ${kirim.kanal}`
                : `tidak terkirim: ${kirim.alasan}`}
            </p>
          )}
        </>
      )}
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Tampilan murni (dapat diuji tanpa jaringan)                          */
/* ------------------------------------------------------------------ */

export function KonteksSituasiView({
  bahaya,
  ringkasan,
  penerbangan = null,
  digest = null,
  hasilKirim = null,
  mengirimDigest = false,
  onKirimDigest,
  galat = [],
}: {
  bahaya: KonteksBahaya | null;
  ringkasan: KonteksRingkasan | null;
  penerbangan?: KonteksPenerbangan | null;
  digest?: KonteksDigest | null;
  hasilKirim?: HasilKirimDigest | null;
  mengirimDigest?: boolean;
  onKirimDigest?: () => void;
  galat?: string[];
}) {
  const butir = bahaya?.butir ?? [];
  const sumberGagal = butir.length === 0 && (bahaya?.keterbatasan.length ?? 0) > 0;

  return (
    <div className="pb-16">
      <header className="mb-6">
        <p className="text-xs font-bold uppercase tracking-wide text-amber-600">
          Konteks Situasi
        </p>
        <h1 className="text-2xl font-extrabold text-slate-900">
          Peta bahaya &amp; angka ringkasan
        </h1>
        <p className="mt-1 text-sm text-slate-500">
          Gempa terkini dan peringatan cuaca dari sumber resmi, disertai label
          sumber dan waktu ambil pada setiap blok data.
        </p>
      </header>

      {galat.length > 0 && (
        <div className="mb-6 rounded-lg border border-red-200 bg-red-50 p-4">
          <p className="text-sm font-bold text-red-700">
            Sebagian permintaan ke server gagal
          </p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs text-red-700">
            {galat.map((g, i) => (
              <li key={i}>{g}</li>
            ))}
          </ul>
        </div>
      )}

      {/* ---- Blok 1: bahaya (peta + butir) ---- */}
      <section className="mb-6">
        <div className="mb-2">
          <h2 className="text-lg font-bold text-slate-900">Bahaya terkini</h2>
          {bahaya && (
            <Provenans sumber={bahaya.sumber} waktu={bahaya.diambil_pada} />
          )}
        </div>

        {sumberGagal && <PanelDataTerakhir sebab={bahaya!.keterbatasan} />}

        {bahaya && (
          <>
            <div className="grid gap-4 lg:grid-cols-2">
              <PetaBahaya butir={butir} />
              <div className="flex flex-col gap-4">
                <PenandaWilayah butir={butir} />

                <div className="rounded-lg border border-slate-200 bg-white p-4">
                  <h3 className="text-sm font-bold text-slate-800">
                    Butir bahaya terbaru
                  </h3>
                  {butir.length === 0 ? (
                    <p className="mt-1 text-xs text-slate-500">
                      Tidak ada butir bahaya pada respons terakhir.
                    </p>
                  ) : (
                    <ul className="mt-2 divide-y divide-slate-100">
                      {butir.slice(0, 8).map((b) => (
                        <li key={b.id} className="py-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-sm font-semibold text-slate-800">
                              {b.wilayah || "(wilayah tidak disebutkan)"}
                            </span>
                            <span className="shrink-0 rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-semibold text-slate-600">
                              {b.jenis === "gempa" ? "gempa" : "peringatan cuaca"}
                            </span>
                          </div>
                          <p className="mt-0.5 text-xs text-slate-600">
                            {b.keterangan}
                          </p>
                          <time
                            dateTime={b.waktu}
                            className="mt-0.5 block text-[11px] text-slate-400"
                          >
                            {b.waktu}
                          </time>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </div>

            <Keterbatasan daftar={bahaya.keterbatasan} />
          </>
        )}
      </section>

      {/* ---- Blok 2: angka ringkasan ---- */}
      {ringkasan && (
        <section>
          <div className="mb-2">
            <h2 className="text-lg font-bold text-slate-900">Angka ringkasan</h2>
            <Provenans
              sumber={ringkasan.sumber}
              waktu={ringkasan.diambil_pada}
              labelWaktu="waktu ambil sumber"
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <Angka
              label="gempa M ≥ 5 (24 jam)"
              nilai={ringkasan.gempa_m5_24jam}
              sub="magnitudo ≥ 5 dalam 24 jam terakhir"
            />
            <Angka
              label="peringatan aktif"
              nilai={ringkasan.peringatan_aktif}
              sub="peringatan cuaca aktif"
            />
            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                terbaru
              </p>
              {ringkasan.terbaru ? (
                <>
                  <p className="mt-1 text-sm font-semibold text-slate-800">
                    {ringkasan.terbaru.wilayah}
                  </p>
                  <p className="text-xs text-slate-600">
                    {ringkasan.terbaru.keterangan}
                  </p>
                  <time
                    dateTime={ringkasan.terbaru.waktu}
                    className="mt-0.5 block text-[11px] text-slate-400"
                  >
                    {ringkasan.terbaru.waktu}
                  </time>
                </>
              ) : (
                <p className="mt-1 text-xs text-slate-500">
                  Belum ada butir terbaru.
                </p>
              )}
            </div>
          </div>

          <Keterbatasan daftar={ringkasan.keterbatasan} />

          <div className="mt-3 rounded-lg border border-slate-200 bg-white p-4">
            <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
              bukti
            </p>
            <p className="mt-1 text-xs text-slate-600">
              skema: <span className="font-mono">{ringkasan.bukti.skema}</span>
            </p>
            <p className="mt-0.5 text-xs text-slate-600">
              bukti.sha256:{" "}
              <span className="font-mono" title={ringkasan.bukti.sha256}>
                {ringkasan.bukti.sha256.slice(0, 16)}…
              </span>
            </p>
          </div>
        </section>
      )}

      {/* ---- Blok 3: lapisan penerbangan sipil + penanda kapal ---- */}
      <LapisanPenerbangan penerbangan={penerbangan} />

      {/* ---- Blok 4: digest berambang + tombol manual ---- */}
      <LapisanDigest
        digest={digest}
        kirim={hasilKirim}
        mengirim={mengirimDigest}
        onKirim={onKirimDigest}
      />

      {!bahaya && !ringkasan && galat.length === 0 && (
        <p className="text-sm text-slate-500">Memuat konteks situasi…</p>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Halaman: ambil kedua endpoint, teruskan apa adanya                    */
/* ------------------------------------------------------------------ */

async function ambilJson<T>(jalur: string): Promise<T> {
  const res = await fetch(jalur, { credentials: "same-origin" });
  if (!res.ok) throw new Error(`${jalur}: HTTP ${res.status}`);
  return (await res.json()) as T;
}

export default function KonteksSituasi() {
  const [bahaya, setBahaya] = useState<KonteksBahaya | null>(null);
  const [ringkasan, setRingkasan] = useState<KonteksRingkasan | null>(null);
  const [penerbangan, setPenerbangan] = useState<KonteksPenerbangan | null>(null);
  const [digest, setDigest] = useState<KonteksDigest | null>(null);
  const [hasilKirim, setHasilKirim] = useState<HasilKirimDigest | null>(null);
  const [mengirimDigest, setMengirimDigest] = useState(false);
  const [galat, setGalat] = useState<string[]>([]);
  const [memuat, setMemuat] = useState(true);

  useEffect(() => {
    let batal = false;
    Promise.allSettled([
      ambilJson<KonteksBahaya>("/api/konteks/bahaya"),
      ambilJson<KonteksRingkasan>("/api/konteks/ringkasan"),
      ambilJson<KonteksPenerbangan>("/api/konteks/penerbangan"),
      ambilJson<KonteksDigest>("/api/konteks/digest"),
    ])
      .then(([b, r, p, d]) => {
        if (batal) return;
        const pesan: string[] = [];
        if (b.status === "fulfilled") setBahaya(b.value);
        else pesan.push(`bahaya: ${b.reason instanceof Error ? b.reason.message : String(b.reason)}`);
        if (r.status === "fulfilled") setRingkasan(r.value);
        else pesan.push(`ringkasan: ${r.reason instanceof Error ? r.reason.message : String(r.reason)}`);
        if (p.status === "fulfilled") setPenerbangan(p.value);
        else pesan.push(`penerbangan: ${p.reason instanceof Error ? p.reason.message : String(p.reason)}`);
        if (d.status === "fulfilled") setDigest(d.value);
        else pesan.push(`digest: ${d.reason instanceof Error ? d.reason.message : String(d.reason)}`);
        setGalat(pesan);
      })
      .finally(() => {
        if (!batal) setMemuat(false);
      });
    return () => {
      batal = true;
    };
  }, []);

  /** Tombol manual: POST /api/konteks/digest/kirim → susun + kirim bila ambang terpenuhi. */
  async function kirimDigestSekarang() {
    setMengirimDigest(true);
    try {
      const res = await fetch("/api/konteks/digest/kirim", {
        method: "POST",
        credentials: "same-origin",
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as { hasil: KonteksDigest; kirim: HasilKirimDigest };
      setDigest(body.hasil);
      setHasilKirim(body.kirim);
    } catch (err) {
      setGalat((lama) => [
        ...lama,
        `kirim digest: ${err instanceof Error ? err.message : String(err)}`,
      ]);
    } finally {
      setMengirimDigest(false);
    }
  }

  if (memuat && !bahaya && !ringkasan && !penerbangan) {
    return <p className="text-sm text-slate-500">Memuat konteks situasi…</p>;
  }

  return (
    <KonteksSituasiView
      bahaya={bahaya}
      ringkasan={ringkasan}
      penerbangan={penerbangan}
      digest={digest}
      hasilKirim={hasilKirim}
      mengirimDigest={mengirimDigest}
      onKirimDigest={kirimDigestSekarang}
      galat={galat}
    />
  );
}
