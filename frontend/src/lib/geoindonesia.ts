/**
 * Geometri untuk peta Konteks Situasi — tanpa dependensi baru.
 *
 * Berkas ini SENGAJA murni (tanpa React, tanpa akses `window`) supaya:
 *  - dapat dirender di server (renderToStaticMarkup) tanpa efek samping;
 *  - dapat diuji langsung oleh `bun test`;
 *  - dapat dipakai skrip verifikasi (`scripts/verifikasi-penanda-peta.ts`)
 *    untuk mencetak jumlah penanda dari data nyata hasil backend.
 *
 * Proyeksi: **Web Mercator** (EPSG:3857) dipotong ke bingkai Indonesia
 * (94°–141° BT, 11° LS–6° LU). Alasannya praktis: latar ubin OSM opsional
 * memakai ubin Mercator, sehingga garis wilayah, penanda, dan ubin berada di
 * satu sistem koordinat yang sama (tidak ada penanda "meleset" dari pulaunya).
 * Pada rentang lintang Indonesia bedanya dengan ekuirektangular kecil (~1%).
 */

export const BINGKAI = {
  lonMin: 94,
  lonMax: 141,
  latMin: -11,
  latMax: 6,
} as const;

export const LEBAR = 960;

function mercatorY(lat: number): number {
  return Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 180 / 2));
}

const Y_ATAS = mercatorY(BINGKAI.latMax);
const Y_BAWAH = mercatorY(BINGKAI.latMin);
const DERAJAT_LON = ((BINGKAI.lonMax - BINGKAI.lonMin) * Math.PI) / 180;

/**
 * Tinggi kanvas SVG yang membuat 1 satuan x = 1 satuan y (tanpa distorsi).
 * Selalu positif: `Y_ATAS > Y_BAWAH` karena makin ke selatan, y Mercator makin
 * kecil.
 */
export const TINGGI = Math.round((LEBAR * (Y_ATAS - Y_BAWAH)) / DERAJAT_LON);

/** lon/lat (WGS84) → koordinat kanvas SVG (0,0 = sudut barat laut). */
export function proyeksi(lon: number, lat: number): { x: number; y: number } {
  const x = ((lon - BINGKAI.lonMin) / (BINGKAI.lonMax - BINGKAI.lonMin)) * LEBAR;
  const y = ((Y_ATAS - mercatorY(lat)) / (Y_ATAS - Y_BAWAH)) * TINGGI;
  return { x, y };
}

/* ------------------------------------------------------------------ */
/* Garis wilayah (GeoJSON provinsi yang di-vendor)                      */
/* ------------------------------------------------------------------ */

export interface Provinsi {
  nama: string;
  pusat: [number, number] | null;
  /** cincin[poligon][titik] = [lon, lat] */
  cincin: number[][][];
}

/** Bentuk minimal data bahaya yang dibutuhkan pemetaan. */
export interface ButirBahayaMin {
  id: string;
  jenis: string;
  waktu: string;
  wilayah: string;
  keterangan: string;
  magnitudo?: number;
  koordinat?: { lat: number; lon: number };
}

/** Bentuk minimal data penerbangan (ADS-B) yang dibutuhkan pemetaan. */
export interface PesawatMin {
  hex: string;
  callsign: string | null;
  lat: number;
  lon: number;
  alt_ft: number | null;
  kecepatan_kt: number | null;
  /** Arah/heading dalam derajat. Tidak ada di API saat ini; dipakai bila ada. */
  arah?: number | null;
}

function angka(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/** Baca GeoJSON hasil `scripts/ringkas-geojson-indonesia.py` menjadi struktur ringan. */
export function bacaPetaGeoJSON(data: unknown): Provinsi[] {
  const fitur = (data as { features?: unknown[] } | null)?.features;
  if (!Array.isArray(fitur)) return [];
  const hasil: Provinsi[] = [];
  for (const f of fitur) {
    const feat = f as {
      properties?: { nama?: unknown; pusat?: unknown };
      geometry?: { coordinates?: unknown };
    };
    // dukung dua bentuk properti: {nama} (geoBoundaries) dan {PROVINSI} (BPS/kemendagri)
    const p = feat.properties as { nama?: unknown; PROVINSI?: unknown } | undefined;
    const nama = typeof p?.nama === "string" && p.nama ? p.nama
      : typeof p?.PROVINSI === "string" && p.PROVINSI ? p.PROVINSI
      : null;
    if (!nama) continue;
    const poligon = feat.geometry?.coordinates;
    if (!Array.isArray(poligon)) continue;
    const cincin: number[][][] = [];
    for (const poly of poligon) {
      const luar = (poly as number[][][] | undefined)?.[0];
      if (!Array.isArray(luar)) continue;
      const ring: number[][] = [];
      for (const titik of luar) {
        const lon = angka((titik as number[])?.[0]);
        const lat = angka((titik as number[])?.[1]);
        if (lon === null || lat === null) continue;
        ring.push([lon, lat]);
      }
      if (ring.length >= 3) cincin.push(ring);
    }
    if (cincin.length === 0) continue;
    const pusatMentah = feat.properties?.pusat;
    const plon = angka((pusatMentah as number[] | undefined)?.[0]);
    const plat = angka((pusatMentah as number[] | undefined)?.[1]);
    hasil.push({ nama, pusat: plon !== null && plat !== null ? [plon, plat] : null, cincin });
  }
  return hasil;
}

/** Satu string `d` SVG untuk seluruh poligon satu provinsi. */
export function pathProvinsi(provinsi: Provinsi): string {
  const potong: string[] = [];
  for (const ring of provinsi.cincin) {
    for (let i = 0; i < ring.length; i++) {
      const { x, y } = proyeksi(ring[i]![0]!, ring[i]![1]!);
      potong.push(`${i === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`);
    }
    potong.push("Z");
  }
  return potong.join(" ");
}

export function pathSeluruhProvinsi(daftar: Provinsi[]): string {
  return daftar.map(pathProvinsi).join(" ");
}

/** Label pulau besar — posisi ditulis tangan agar enak dibaca (bukan centroid). */
export const PULAU_UTAMA: Array<{ nama: string; lon: number; lat: number }> = [
  { nama: "Sumatera", lon: 100.3, lat: -1.2 },
  { nama: "Kalimantan", lon: 114.0, lat: 0.6 },
  { nama: "Jawa", lon: 110.0, lat: -7.55 },
  { nama: "Sulawesi", lon: 120.6, lat: -1.9 },
  { nama: "Papua", lon: 137.8, lat: -4.6 },
  { nama: "Nusa Tenggara", lon: 121.6, lat: -9.1 },
  { nama: "Maluku", lon: 128.3, lat: -3.3 },
];

/* ------------------------------------------------------------------ */
/* Pencocokan nama wilayah → provinsi (untuk penempatan penanda cuaca)  */
/* ------------------------------------------------------------------ */

/** Padanan nama yang dipakai BMKG vs nama provinsi di berkas garis wilayah. */
const PADANAN: Record<string, string> = {
  "dki jakarta": "Jakarta Raya",
  jakarta: "Jakarta Raya",
  "di yogyakarta": "Yogyakarta",
  "daerah istimewa yogyakarta": "Yogyakarta",
  ntb: "Nusa Tenggara Barat",
  ntt: "Nusa Tenggara Timur",
  kepri: "Kepulauan Riau",
  babel: "Bangka-Belitung",
  sumut: "Sumatera Utara",
  sumbar: "Sumatera Barat",
  sumsel: "Sumatera Selatan",
  kalbar: "Kalimantan Barat",
  kalteng: "Kalimantan Tengah",
  kalsel: "Kalimantan Selatan",
  kaltim: "Kalimantan Timur",
  kaltara: "Kalimantan Utara",
  sulsel: "Sulawesi Selatan",
  sulbar: "Sulawesi Barat",
  sulteng: "Sulawesi Tengah",
  sultra: "Sulawesi Tenggara",
  sulut: "Sulawesi Utara",
  malut: "Maluku Utara",
  papbar: "Papua Barat",
  jabar: "Jawa Barat",
  jateng: "Jawa Tengah",
  jatim: "Jawa Timur",
};

function normalisasi(teks: string): string {
  return teks
    .toLowerCase()
    .replace(/\b(provinsi|prov\.?|daerah istimewa|daerah khusus ibukota)\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * Cari provinsi untuk sebuah nama wilayah. Urutan: padanan → sama persis →
 * nama provinsi termuat di nama wilayah ("Cilacap, Jawa Tengah") → terbalik.
 */
export function cocokkanProvinsi(wilayah: string, daftar: Provinsi[]): Provinsi | null {
  const bersih = normalisasi(wilayah);
  if (!bersih) return null;
  const padanan = PADANAN[bersih];
  if (padanan) {
    const cocok = daftar.find((p) => normalisasi(p.nama) === normalisasi(padanan));
    if (cocok) return cocok;
  }
  for (const p of daftar) {
    if (normalisasi(p.nama) === bersih) return p;
  }
  for (const p of daftar) {
    const nama = normalisasi(p.nama);
    if (nama && (bersih.includes(nama) || nama.includes(bersih))) return p;
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Penanda peta                                                        */
/* ------------------------------------------------------------------ */

export type LapisanPeta = "gempa" | "cuaca" | "pesawat";

export interface PenandaPeta {
  id: string;
  lapisan: LapisanPeta;
  /** Koordinat kanvas SVG. */
  x: number;
  y: number;
  r: number;
  /** Kelas warna (design system) — hanya dipakai untuk makna data, bukan hiasan. */
  kelas: string;
  /** Baris pertama panel keterangan. */
  judul: string;
  /** Rincian: wilayah, waktu, magnitudo/kecepatan, catatan. */
  baris: string[];
  /** Arah (derajat) bila sumber menyertakannya — dipakai memutar ikon. */
  arah?: number;
}

/** Warna kelas menurut magnitudo (makna data: makin besar makin mengkhawatirkan). */
export function kelasMagnitudo(m: number): string {
  if (m >= 6) return "text-red-600";
  if (m >= 5) return "text-amber-500";
  return "text-blue-700";
}

/** Radius sebagai fungsi magnitudo (ukuran = magnitudo). */
export function radiusMagnitudo(m: number): number {
  return 3 + Math.max(0, m) * 1.5;
}

/**
 * Penanda berada di luar bingkai peta? Penanda seperti ini tetap dibuat (agar
 * jumlahnya jujur dilaporkan), tetapi tidak terlihat di kanvas — karena itu
 * jumlahnya disebut di catatan bawah peta.
 */
export function diLuarBingkai(p: PenandaPeta): boolean {
  return p.x < 0 || p.x > LEBAR || p.y < 0 || p.y > TINGGI;
}

export function penandaGempa(butir: ButirBahayaMin[]): PenandaPeta[] {
  const hasil: PenandaPeta[] = [];
  for (const b of butir) {
    if (b.jenis !== "gempa") continue;
    const lat = angka(b.koordinat?.lat);
    const lon = angka(b.koordinat?.lon);
    if (lat === null || lon === null) continue;
    const { x, y } = proyeksi(lon, lat);
    const m = angka(b.magnitudo);
    const baris = [
      `wilayah: ${b.wilayah || "(tidak disebutkan)"}`,
      m === null ? "magnitudo: tidak disebutkan" : `magnitudo: M ${m}`,
      `waktu: ${b.waktu}`,
      b.keterangan ? `keterangan: ${b.keterangan}` : "",
      `koordinat: ${lat.toFixed(3)}, ${lon.toFixed(3)}`,
    ].filter(Boolean);
    hasil.push({
      id: b.id,
      lapisan: "gempa",
      x,
      y,
      r: radiusMagnitudo(m ?? 0),
      kelas: kelasMagnitudo(m ?? 0),
      judul: m === null ? `Gempa · ${b.wilayah}` : `Gempa M ${m} · ${b.wilayah}`,
      baris,
    });
  }
  return hasil;
}

export interface HasilPenandaCuaca {
  penanda: PenandaPeta[];
  /** Wilayah yang tidak dapat ditempatkan (nama tidak cocok dengan provinsi). */
  takDitempatkan: ButirBahayaMin[];
}

/**
 * Peringatan cuaca BMKG **tidak membawa koordinat**, jadi penanda ditempatkan di
 * pusat provinsi hasil pencocokan nama wilayah. Ini perkiraan dan disebut apa
 * adanya di panel & baris keterbatasan; wilayah yang tak cocok tidak dipaksa
 * dipetakan, melainkan dilaporkan sebagai `takDitempatkan`.
 */
export function penandaCuaca(butir: ButirBahayaMin[], daftar: Provinsi[]): HasilPenandaCuaca {
  const penanda: PenandaPeta[] = [];
  const takDitempatkan: ButirBahayaMin[] = [];
  const dipakai = new Set<string>();
  for (const b of butir) {
    if (b.jenis !== "peringatan_cuaca") continue;
    const prov = cocokkanProvinsi(b.wilayah, daftar);
    if (!prov || !prov.pusat) {
      takDitempatkan.push(b);
      continue;
    }
    // Satu penanda per provinsi: ambil peringatan pertama, sisanya dihitung.
    if (dipakai.has(prov.nama)) continue;
    dipakai.add(prov.nama);
    const { x, y } = proyeksi(prov.pusat[0], prov.pusat[1]);
    const jumlahProvinsi = butir.filter(
      (z) => z.jenis === "peringatan_cuaca" && cocokkanProvinsi(z.wilayah, daftar)?.nama === prov.nama,
    ).length;
    penanda.push({
      id: `cuaca-${prov.nama}`,
      lapisan: "cuaca",
      x,
      y,
      r: 6,
      kelas: "text-slate-600",
      judul: `Peringatan cuaca · ${prov.nama}`,
      baris: [
        `wilayah: ${b.wilayah}`,
        `jumlah peringatan: ${jumlahProvinsi}`,
        `waktu: ${b.waktu}`,
        b.keterangan ? `keterangan: ${b.keterangan}` : "",
        "posisi: perkiraan (pusat provinsi) — sumber tidak menyertakan koordinat",
      ].filter(Boolean),
    });
  }
  return { penanda, takDitempatkan };
}

export function penandaPesawat(pesawat: PesawatMin[]): PenandaPeta[] {
  const hasil: PenandaPeta[] = [];
  for (const p of pesawat) {
    const lat = angka(p.lat);
    const lon = angka(p.lon);
    if (lat === null || lon === null) continue;
    if (lon < BINGKAI.lonMin || lon > BINGKAI.lonMax || lat < BINGKAI.latMin || lat > BINGKAI.latMax) {
      continue; // di luar bingkai peta — jangan digambar di tepi seolah-olah di dalam
    }
    const { x, y } = proyeksi(lon, lat);
    const arah = angka(p.arah ?? null);
    hasil.push({
      id: p.hex,
      lapisan: "pesawat",
      x,
      y,
      r: 2.6,
      kelas: "text-blue-900",
      judul: p.callsign ?? p.hex.toUpperCase(),
      baris: [
        `hex: ${p.hex.toUpperCase()}`,
        p.alt_ft === null ? "ketinggian: tidak disebutkan" : `ketinggian: ${p.alt_ft} ft`,
        p.kecepatan_kt === null ? "kecepatan: tidak disebutkan" : `kecepatan: ${p.kecepatan_kt} kt`,
        arah === null ? "arah: tidak disertakan sumber" : `arah: ${Math.round(arah)}°`,
        `posisi: ${lat.toFixed(3)}, ${lon.toFixed(3)}`,
      ],
      ...(arah === null ? {} : { arah }),
    });
  }
  return hasil;
}

/* ------------------------------------------------------------------ */
/* Ubin OSM opsional (progresif)                                       */
/* ------------------------------------------------------------------ */

export interface UbinPeta {
  url: string;
  kiri: number;
  atas: number;
  lebar: number;
  tinggi: number;
}

function lonKeUbinX(lon: number, zoom: number): number {
  return ((lon + 180) / 360) * 2 ** zoom;
}
function latKeUbinY(lat: number, zoom: number): number {
  const r = (lat * Math.PI) / 180;
  return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** zoom;
}
function ubinXKeLon(x: number, zoom: number): number {
  return (x / 2 ** zoom) * 360 - 180;
}
function ubinYKeLat(y: number, zoom: number): number {
  const n = Math.PI - (2 * Math.PI * y) / 2 ** zoom;
  return (180 / Math.PI) * Math.atan(Math.sinh(n));
}

/**
 * Ubin OSM yang menutupi bingkai peta pada `zoom` tertentu, sudah diproyeksikan
 * ke koordinat kanvas. Dipakai sebagai latar OPSIONAL: kegagalan memuat ubin
 * tidak boleh merusak peta (lihat `PetaKonteks`).
 */
export function ubinOsm(zoom = 5, bingkai: typeof BINGKAI = BINGKAI): UbinPeta[] {
  const x0 = Math.floor(lonKeUbinX(bingkai.lonMin, zoom));
  const x1 = Math.floor(lonKeUbinX(bingkai.lonMax, zoom));
  const y0 = Math.floor(latKeUbinY(bingkai.latMax, zoom));
  const y1 = Math.floor(latKeUbinY(bingkai.latMin, zoom));
  const hasil: UbinPeta[] = [];
  for (let x = x0; x <= x1; x++) {
    for (let y = y0; y <= y1; y++) {
      const kiriAtas = proyeksi(ubinXKeLon(x, zoom), ubinYKeLat(y, zoom));
      const kananBawah = proyeksi(ubinXKeLon(x + 1, zoom), ubinYKeLat(y + 1, zoom));
      hasil.push({
        url: `https://tile.openstreetmap.org/${zoom}/${x}/${y}.png`,
        kiri: Math.round(kiriAtas.x),
        atas: Math.round(kiriAtas.y),
        lebar: Math.round(kananBawah.x - kiriAtas.x),
        tinggi: Math.round(kananBawah.y - kiriAtas.y),
      });
    }
  }
  return hasil;
}
