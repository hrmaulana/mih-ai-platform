import { useEffect, useState } from "react";
import { PetaKonteks } from "../components/konteks/PetaKonteks";
import { usePetaIndonesia } from "../components/konteks/usePetaIndonesia";
import { Provenans } from "../components/konteks/Provenans";
import { BagianMakro, type KonteksMakro } from "../components/konteks/MakroAsumsi";
import type { Provinsi } from "../lib/geoindonesia";

/**
 * Konteks Situasi — peta Indonesia sungguhan + tata letak dashboard operasional.
 *
 * Tata letak (permintaan pengguna: "layoutnya berantakan, pusing membacanya"):
 *  - kepala halaman tegas: judul + baris chip ringkasan, tiap chip membawa
 *    "sumber · waktu ambil";
 *  - badan: **peta dominan** (8 dari 12 kolom di desktop) + kolom kanan sempit
 *    berisi Berita dan Digest;
 *  - di bawah peta: satu baris keterbatasan bergaya tenang (bukan kotak
 *    peringatan besar) + catatan bukti;
 *  - satu warna aksen (blue-900); warna lain hanya untuk memaknai data
 *    (kelas magnitudo gempa) sesuai permintaan slice;
 *  - responsif: di layar sempit peta di atas, panel menumpuk di bawah.
 *
 * Semua label "sumber · waktu ambil" diambil apa adanya dari respons API;
 * keterbatasan dari API tidak pernah disembunyikan.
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

/* S5 — lapisan penerbangan sipil (ADS-B). */
export interface Pesawat {
  hex: string;
  callsign: string | null;
  lat: number;
  lon: number;
  alt_ft: number | null;
  kecepatan_kt: number | null;
  /** Arah (derajat) — API ADS-B saat ini TIDAK menyertakannya; dipakai bila ada. */
  arah?: number | null;
}

export interface KonteksPenerbangan {
  sumber: string;
  diambil_pada: string;
  jumlah: number;
  disaring: number;
  pesawat: Pesawat[];
  keterbatasan: string[];
}

/* S4 — news wire (kanal resmi dipisah dari media). */
export interface ArtikelBerita {
  id: string;
  judul: string;
  tautan: string;
  sumber: string;
  kategori: "kanal_resmi" | "media";
  topik: string;
  terbit_pada: string | null;
  ringkasan: string | null;
}

export interface HasilBerita {
  diambil_pada: string;
  butir: ArtikelBerita[];
  keterbatasan: string[];
}

/* S6 — digest berambang + tombol manual. */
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

/* Warna & ukuran penanda — satu sumber kebenaran ada di lib peta. */
export { kelasMagnitudo, radiusMagnitudo } from "../lib/geoindonesia";

/* ------------------------------------------------------------------ */
/* Label provenance: "sumber · waktu ambil" — dipakai bersama peta      */
/* ------------------------------------------------------------------ */

export { Provenans } from "../components/konteks/Provenans";

/* ------------------------------------------------------------------ */
/* Keterbatasan — diteruskan apa adanya dari API, gaya tenang           */
/* ------------------------------------------------------------------ */

export function Keterbatasan({ daftar, rapat = false }: { daftar: string[]; rapat?: boolean }) {
  if (daftar.length === 0) return null;
  return (
    <div className={rapat ? undefined : "mt-3"}>
      <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
        keterbatasan
      </p>
      <ul className="mt-1 space-y-0.5">
        {daftar.map((k, i) => (
          <li key={i} className="text-xs leading-relaxed text-slate-500">
            <span aria-hidden className="text-slate-300">
              —{" "}
            </span>
            {k}
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Keadaan sumber gagal — pemberitahuan tenang, bukan kotak besar       */
/* ------------------------------------------------------------------ */

export function PanelDataTerakhir({ sebab }: { sebab: string[] }) {
  return (
    <div
      role="status"
      className="rounded-md border border-slate-200 bg-white px-4 py-3"
    >
      <h3 className="text-sm font-bold text-slate-900">
        data terakhir · sumber tidak dapat dijangkau
      </h3>
      <p className="mt-1 text-xs text-slate-500">
        Halaman tidak menampilkan data baru. Angka dan keterangan di bawah berasal dari data
        terakhir yang tersedia sampai sumber kembali hidup.
      </p>
      <Keterbatasan daftar={sebab} rapat />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Chip ringkasan (kepala halaman)                                     */
/* ------------------------------------------------------------------ */

function Chip({
  label,
  nilai,
  sumber,
  waktu,
}: {
  label: string;
  nilai: number | string;
  sumber: string;
  waktu: string;
}) {
  return (
    <div className="rounded-md border border-slate-200 bg-white px-4 py-3">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{label}</p>
      <p className="mt-1 text-2xl font-extrabold leading-none text-blue-900">{nilai}</p>
      <p className="mt-1.5 text-[11px] leading-snug text-slate-500">
        <span className="font-semibold text-slate-600">sumber</span>: {sumber}
        <span aria-hidden> · </span>
        <span className="font-semibold text-slate-600">waktu ambil</span>:{" "}
        <time dateTime={waktu}>{waktu}</time>
      </p>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Panel Berita (kanal resmi vs media)                                 */
/* ------------------------------------------------------------------ */

const LABEL_SUMBER_WIRE = "news wire (feed RSS terkurasi)";

/** Potong teks panjang (keterangan BMKG sering berupa paragraf panjang) agar
 *  baris ringkas tetap tenang dibaca. Teks asli tidak diubah — hanya tampilan. */
function potong(teks: string, maks: number): string {
  return teks.length > maks ? `${teks.slice(0, maks - 1).trimEnd()}…` : teks;
}

function ItemBerita({ artikel }: { artikel: ArtikelBerita }) {
  const waktu = artikel.terbit_pada ?? "waktu terbit tidak disebutkan";
  return (
    <li className="border-t border-slate-100 py-2 first:border-t-0 first:pt-0">
      {artikel.tautan ? (
        <a
          href={artikel.tautan}
          target="_blank"
          rel="noreferrer"
          className="text-sm font-semibold leading-snug text-blue-900 hover:underline"
        >
          {artikel.judul}
        </a>
      ) : (
        <span className="text-sm font-semibold leading-snug text-slate-800">{artikel.judul}</span>
      )}
      <p className="mt-0.5 text-[11px] text-slate-500">
        {artikel.sumber} · <time dateTime={artikel.terbit_pada ?? undefined}>{waktu}</time>
        {artikel.topik && artikel.topik !== "lain" ? ` · topik: ${artikel.topik}` : ""}
      </p>
    </li>
  );
}

function KelompokBerita({ judul, daftar }: { judul: string; daftar: ArtikelBerita[] }) {
  return (
    <section className="mt-3 first:mt-0">
      <h3 className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
        {judul} <span className="font-normal text-slate-400">({daftar.length})</span>
      </h3>
      {daftar.length === 0 ? (
        <p className="mt-1 text-xs text-slate-500">tidak ada butir</p>
      ) : (
        // Daftar digulir di dalam panel (bukan memanjangkan halaman) supaya
        // kolom kanan tetap ringkas dan seimbang dengan peta.
        <ul className="mt-1 max-h-72 overflow-auto pr-1">
          {daftar.map((a) => (
            <ItemBerita key={a.id} artikel={a} />
          ))}
        </ul>
      )}
    </section>
  );
}

export function PanelBerita({ berita }: { berita: HasilBerita | null }) {
  const butir = berita?.butir ?? [];
  const kanalResmi = butir.filter((a) => a.kategori === "kanal_resmi");
  const media = butir.filter((a) => a.kategori === "media");
  const BATAS_PER_KELOMPOK = 6;

  return (
    <section className="rounded-md border border-slate-200 bg-white px-4 py-3">
      <header>
        <h2 className="text-base font-bold text-slate-900">Berita</h2>
        {berita ? (
          <Provenans sumber={LABEL_SUMBER_WIRE} waktu={berita.diambil_pada} />
        ) : (
          <p className="text-[11px] text-slate-500">memuat…</p>
        )}
      </header>

      {berita && butir.length === 0 && (
        <p className="mt-2 text-xs text-slate-500">
          tidak ada berita aktif pada respons terakhir.
        </p>
      )}

      {berita && butir.length > 0 && (
        <>
          <KelompokBerita judul="Kanal resmi" daftar={kanalResmi.slice(0, BATAS_PER_KELOMPOK)} />
          <KelompokBerita judul="Media" daftar={media.slice(0, BATAS_PER_KELOMPOK)} />
          {butir.length > 2 * BATAS_PER_KELOMPOK && (
            <p className="mt-2 text-[11px] text-slate-500">
              menampilkan {Math.min(butir.length, 2 * BATAS_PER_KELOMPOK)} dari {butir.length} butir
              terbaru.
            </p>
          )}
        </>
      )}

      {berita && <Keterbatasan daftar={berita.keterbatasan} />}
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* S5 — Lapisan penerbangan sipil (ADS-B) + penanda kapal belum aktif   */
/* ------------------------------------------------------------------ */

function formatAngka(nilai: number | null, satuan: string): string {
  return nilai === null ? "—" : `${nilai} ${satuan}`;
}

export function LapisanPenerbangan({
  penerbangan,
}: {
  penerbangan: KonteksPenerbangan | null;
}) {
  return (
    <section className="rounded-md border border-slate-200 bg-white px-4 py-3">
      <header className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="text-base font-bold text-slate-900">Penerbangan sipil</h2>
        {penerbangan && (
          <Provenans sumber={penerbangan.sumber} waktu={penerbangan.diambil_pada} />
        )}
      </header>

      {penerbangan && (
        <>
          {penerbangan.pesawat.length === 0 && penerbangan.jumlah === 0 && (
            <PanelDataTerakhir sebab={penerbangan.keterbatasan} />
          )}
          {penerbangan.pesawat.length === 0 && penerbangan.jumlah > 0 && (
            <p className="mt-2 text-xs text-slate-500">
              daftar pesawat tidak disertakan pada respons ini, meskipun jumlahnya {penerbangan.jumlah}.
            </p>
          )}

          <div className="mt-2 flex flex-wrap items-baseline gap-x-8 gap-y-1">
            <p>
              <span className="text-2xl font-extrabold leading-none text-blue-900">
                {penerbangan.jumlah}
              </span>{" "}
              <span className="text-xs text-slate-500">pesawat sipil terpantau</span>
            </p>
            <p className="text-xs text-slate-500">
              disaring (militer/state): {penerbangan.disaring}
            </p>
          </div>

          {penerbangan.pesawat.length > 0 && (
            <ul className="mt-2 grid gap-x-6 sm:grid-cols-2">
              {penerbangan.pesawat.slice(0, 12).map((p) => (
                <li
                  key={p.hex}
                  className="flex items-baseline justify-between gap-3 border-t border-slate-100 py-1.5"
                >
                  <span className="font-mono text-xs font-semibold text-slate-800">
                    {p.callsign ?? p.hex.toUpperCase()}
                  </span>
                  <span className="shrink-0 text-[11px] text-slate-500">
                    {formatAngka(p.alt_ft, "ft")} · {formatAngka(p.kecepatan_kt, "kt")}
                  </span>
                </li>
              ))}
            </ul>
          )}

          {penerbangan.pesawat.length > 12 && (
            <p className="mt-1 text-[11px] text-slate-500">
              daftar dipotong: 12 dari {penerbangan.pesawat.length} pesawat ditampilkan.
            </p>
          )}

          <Keterbatasan daftar={penerbangan.keterbatasan} />
        </>
      )}

      {/* Penanda jujur: lapisan kapal (AIS) belum aktif. */}
      <p className="mt-2 text-xs text-slate-500">
        <span className="font-semibold text-slate-600">kapal: belum aktif</span> — lapisan lalu
        lintas kapal (AIS) belum aktif; menunggu kunci AISStream.
      </p>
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
    <section className="rounded-md border border-slate-200 bg-white px-4 py-3">
      <header className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2">
        <div>
          <h2 className="text-base font-bold text-slate-900">Digest situasi</h2>
          {digest && (
            <Provenans
              sumber="digest konteks"
              waktu={digest.dibuat_pada}
              labelWaktu="disusun pada"
            />
          )}
        </div>
        <button
          type="button"
          onClick={onKirim}
          disabled={mengirim}
          className="rounded-md border border-slate-300 bg-white px-3 py-1 text-xs font-semibold text-slate-700 transition-colors hover:border-blue-900 hover:text-blue-900 disabled:opacity-50"
        >
          {mengirim ? "Menyusun…" : "Susun sekarang"}
        </button>
      </header>

      {!digest ? (
        <p className="mt-2 text-xs text-slate-500">Digest belum disusun.</p>
      ) : (
        <>
          <p className="mt-2 text-xs font-semibold text-slate-800">
            {digest.ambang_terpenuhi
              ? "Ambang terpenuhi — digest dikirim ke kanal pelaporan MIH"
              : "Di bawah ambang — digest tidak dikirim"}
          </p>
          <ul className="mt-1 space-y-0.5">
            {digest.alasan_ambang.map((a, i) => (
              <li key={i} className="text-[11px] text-slate-500">
                <span aria-hidden className="text-slate-300">
                  —{" "}
                </span>
                {a}
              </li>
            ))}
          </ul>

          {digest.butir.length === 0 ? (
            <p className="mt-2 text-xs text-slate-500">Tidak ada butir digest pada siklus ini.</p>
          ) : (
            <ul className="mt-2">
              {digest.butir.map((b, i) => (
                <li key={i} className="border-t border-slate-100 py-2 first:border-t-0 first:pt-0">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-sm font-semibold leading-snug text-slate-800">
                      {b.judul}
                    </span>
                    <span className="shrink-0 rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-semibold text-slate-500">
                      {b.jenis}
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs leading-relaxed text-slate-600">
                    {b.ringkasan
                      ? potong(b.ringkasan, 400)
                      : "ringkasan belum tersedia (LLM tidak menjawab)"}
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    sumber: {b.sumber} · <time dateTime={b.waktu}>{b.waktu}</time>
                  </p>
                </li>
              ))}
            </ul>
          )}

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

          <Keterbatasan daftar={digest.keterbatasan} />

          <p className="mt-2 text-[11px] text-slate-500">
            bukti.sha256:{" "}
            <span className="font-mono text-slate-600" title={digest.bukti.sha256}>
              {digest.bukti.sha256.slice(0, 16)}…
            </span>{" "}
            · skema: <span className="font-mono text-slate-600">{digest.bukti.skema}</span>
          </p>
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
  berita = null,
  provinsi = [],
  memuatGaris = false,
  galatGaris = null,
  penerbangan = null,
  digest = null,
  makro = null,
  onSimpanAsumsiMakro,
  hasilKirim = null,
  mengirimDigest = false,
  onKirimDigest,
  galat = [],
}: {
  bahaya: KonteksBahaya | null;
  ringkasan: KonteksRingkasan | null;
  berita?: HasilBerita | null;
  provinsi?: Provinsi[];
  memuatGaris?: boolean;
  galatGaris?: string | null;
  penerbangan?: KonteksPenerbangan | null;
  digest?: KonteksDigest | null;
  makro?: KonteksMakro | null;
  onSimpanAsumsiMakro?: (kode: string, tahun: number, nilai: number) => Promise<void>;
  hasilKirim?: HasilKirimDigest | null;
  mengirimDigest?: boolean;
  onKirimDigest?: () => void;
  galat?: string[];
}) {
  const butir = bahaya?.butir ?? [];
  const sumberGagal = butir.length === 0 && (bahaya?.keterbatasan.length ?? 0) > 0;
  const keterbatasanGabungan = [
    ...(bahaya?.keterbatasan ?? []),
    ...(ringkasan?.keterbatasan ?? []),
  ];

  return (
    <div className="pb-16">
      {/* ---- Kepala halaman: judul + chip ringkasan ---- */}
      <header className="mb-8 border-b border-slate-200 pb-6">
        <p className="text-xs font-bold uppercase tracking-wide text-blue-900">Konteks Situasi</p>
        <h1 className="mt-1 text-3xl font-extrabold leading-tight text-slate-900">
          Peta bahaya Indonesia &amp; angka ringkasan
        </h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-slate-500">
          Gempa, peringatan cuaca, penerbangan sipil, dan news wire dari sumber resmi. Setiap blok
          data membawa label sumber dan waktu ambil apa adanya.
        </p>

        <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Chip
            label="peringatan aktif"
            nilai={ringkasan ? ringkasan.peringatan_aktif : "—"}
            sumber={ringkasan?.sumber ?? bahaya?.sumber ?? "—"}
            waktu={ringkasan?.diambil_pada ?? "—"}
          />
          <Chip
            label="gempa M ≥ 5 (24 jam)"
            nilai={ringkasan ? ringkasan.gempa_m5_24jam : "—"}
            sumber={ringkasan?.sumber ?? bahaya?.sumber ?? "—"}
            waktu={ringkasan?.diambil_pada ?? "—"}
          />
          <Chip
            label="penerbangan aktif"
            nilai={penerbangan ? penerbangan.jumlah : "—"}
            sumber={penerbangan?.sumber ?? "—"}
            waktu={penerbangan?.diambil_pada ?? "—"}
          />
          <Chip
            label="feed berita"
            nilai={berita ? berita.butir.length : "—"}
            sumber={LABEL_SUMBER_WIRE}
            waktu={berita?.diambil_pada ?? "—"}
          />
        </div>

        {ringkasan?.terbaru && (
          <p className="mt-4 text-xs leading-relaxed text-slate-600">
            <span className="font-semibold text-slate-600">terbaru</span>:{" "}
            {ringkasan.terbaru.wilayah} — {potong(ringkasan.terbaru.keterangan, 220)}{" "}
            <span aria-hidden>·</span>{" "}
            <time dateTime={ringkasan.terbaru.waktu} className="text-slate-500">
              {ringkasan.terbaru.waktu}
            </time>
          </p>
        )}
      </header>

      {galat.length > 0 && (
        <div className="mb-6 rounded-md border border-slate-200 bg-white px-4 py-3">
          <p className="text-sm font-semibold text-slate-800">
            Sebagian permintaan ke server gagal
          </p>
          <ul className="mt-1 space-y-0.5">
            {galat.map((g, i) => (
              <li key={i} className="text-xs text-slate-500">
                <span aria-hidden className="text-slate-300">
                  —{" "}
                </span>
                {g}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* ---- Badan: peta dominan + kolom kanan sempit ---- */}
      <div className="grid gap-6 lg:grid-cols-12">
        <div className="space-y-6 lg:col-span-8">
          {sumberGagal && <PanelDataTerakhir sebab={bahaya!.keterbatasan} />}

          <PetaKonteks
            butir={butir}
            pesawat={penerbangan?.pesawat ?? []}
            provinsi={provinsi}
            memuatGaris={memuatGaris}
            galatGaris={galatGaris}
            sumber={bahaya?.sumber}
            diambilPada={bahaya?.diambil_pada}
          />

          {/* Baris keterbatasan tenang + catatan bukti */}
          <section className="rounded-md border border-slate-200 bg-white px-4 py-3">
            <Keterbatasan daftar={keterbatasanGabungan} rapat />
            {!bahaya && !ringkasan ? (
              <p className="text-xs text-slate-500">Memuat konteks situasi…</p>
            ) : null}
            {ringkasan && (
              <p className="mt-2 text-[11px] text-slate-500">
                <span className="font-semibold text-slate-600">bukti</span> · skema:{" "}
                <span className="font-mono text-slate-600">{ringkasan.bukti.skema}</span> ·
                bukti.sha256:{" "}
                <span className="font-mono text-slate-600" title={ringkasan.bukti.sha256}>
                  {ringkasan.bukti.sha256.slice(0, 16)}…
                </span>{" "}
                · dihitung pada{" "}
                <time dateTime={ringkasan.dihitung_pada} className="text-slate-600">
                  {ringkasan.dihitung_pada}
                </time>
              </p>
            )}
          </section>

          <LapisanPenerbangan penerbangan={penerbangan} />
        </div>

        <div className="space-y-6 lg:col-span-4">
          <PanelBerita berita={berita} />
          <LapisanDigest
            digest={digest}
            kirim={hasilKirim}
            mengirim={mengirimDigest}
            onKirim={onKirimDigest}
          />
        </div>
      </div>

      {/* S11 — blok penuh di bawah peta/berita, terlipat secara bawaan. */}
      <div className="mt-6">
        <BagianMakro makro={makro} onSimpanAsumsi={onSimpanAsumsiMakro} />
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Halaman: ambil semua endpoint, teruskan apa adanya                    */
/* ------------------------------------------------------------------ */

async function ambilJson<T>(jalur: string): Promise<T> {
  const res = await fetch(jalur, { credentials: "same-origin" });
  if (!res.ok) throw new Error(`${jalur}: HTTP ${res.status}`);
  return (await res.json()) as T;
}

export default function KonteksSituasi() {
  const [bahaya, setBahaya] = useState<KonteksBahaya | null>(null);
  const [ringkasan, setRingkasan] = useState<KonteksRingkasan | null>(null);
  const [berita, setBerita] = useState<HasilBerita | null>(null);
  const [penerbangan, setPenerbangan] = useState<KonteksPenerbangan | null>(null);
  const [digest, setDigest] = useState<KonteksDigest | null>(null);
  const [makro, setMakro] = useState<KonteksMakro | null>(null);
  const [hasilKirim, setHasilKirim] = useState<HasilKirimDigest | null>(null);
  const [mengirimDigest, setMengirimDigest] = useState(false);
  const [galat, setGalat] = useState<string[]>([]);
  const [memuat, setMemuat] = useState(true);
  const peta = usePetaIndonesia();

  useEffect(() => {
    let batal = false;
    Promise.allSettled([
      ambilJson<KonteksBahaya>("/api/konteks/bahaya"),
      ambilJson<KonteksRingkasan>("/api/konteks/ringkasan"),
      ambilJson<HasilBerita>("/api/konteks/berita"),
      ambilJson<KonteksPenerbangan>("/api/konteks/penerbangan"),
      ambilJson<KonteksDigest>("/api/konteks/digest"),
      ambilJson<KonteksMakro>("/api/konteks/makro"),
    ])
      .then(([b, r, n, p, d, m]) => {
        if (batal) return;
        const pesan: string[] = [];
        if (b.status === "fulfilled") setBahaya(b.value);
        else pesan.push(`bahaya: ${b.reason instanceof Error ? b.reason.message : String(b.reason)}`);
        if (r.status === "fulfilled") setRingkasan(r.value);
        else pesan.push(`ringkasan: ${r.reason instanceof Error ? r.reason.message : String(r.reason)}`);
        if (n.status === "fulfilled") setBerita(n.value);
        else pesan.push(`berita: ${n.reason instanceof Error ? n.reason.message : String(n.reason)}`);
        if (p.status === "fulfilled") setPenerbangan(p.value);
        else pesan.push(`penerbangan: ${p.reason instanceof Error ? p.reason.message : String(p.reason)}`);
        if (d.status === "fulfilled") setDigest(d.value);
        else pesan.push(`digest: ${d.reason instanceof Error ? d.reason.message : String(d.reason)}`);
        if (m.status === "fulfilled") setMakro(m.value);
        else pesan.push(`makro: ${m.reason instanceof Error ? m.reason.message : String(m.reason)}`);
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

  /** Simpan asumsi makro (PUT, khusus admin); galat diteruskan ke baris tabel. */
  async function simpanAsumsiMakro(kode: string, tahun: number, nilai: number) {
    const res = await fetch("/api/konteks/makro/asumsi", {
      method: "PUT",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ asumsi: [{ indikator_kode: kode, tahun, nilai }] }),
    });
    const badan = (await res.json().catch(() => ({}))) as {
      asumsi?: KonteksMakro["asumsi"];
      error?: string;
    };
    if (!res.ok) throw new Error(badan.error ?? `HTTP ${res.status}`);
    if (badan.asumsi) setMakro((lama) => (lama ? { ...lama, asumsi: badan.asumsi! } : lama));
  }

  if (memuat && !bahaya && !ringkasan && !berita && !penerbangan) {
    return <p className="text-sm text-slate-500">Memuat konteks situasi…</p>;
  }

  return (
    <KonteksSituasiView
      bahaya={bahaya}
      ringkasan={ringkasan}
      berita={berita}
      provinsi={peta.provinsi}
      memuatGaris={peta.memuat}
      galatGaris={peta.galat}
      penerbangan={penerbangan}
      digest={digest}
      makro={makro}
      onSimpanAsumsiMakro={simpanAsumsiMakro}
      hasilKirim={hasilKirim}
      mengirimDigest={mengirimDigest}
      onKirimDigest={kirimDigestSekarang}
      galat={galat}
    />
  );
}
