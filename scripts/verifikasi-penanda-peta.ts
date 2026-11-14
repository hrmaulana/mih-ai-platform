/**
 * Verifikasi peta Konteks Situasi — mencetak jumlah penanda dari DATA NYATA.
 *
 * Cara pakai (dari akar repo, bun dari image backend):
 *
 *   # 1) ambil data nyata dari backend (di dalam container backend):
 *   docker cp mih-backend-1:/tmp/nyata-bahaya.json /tmp/
 *   ...
 *   # 2) jalankan skrip ini (--data = dir berisi berkas nyata-*.json)
 *   docker run --rm --network host -v "$PWD:/repo" -w /repo mih-backend:latest \
 *     bun run scripts/verifikasi-penanda-peta.ts
 *
 * Opsi: `--svg /tmp/peta.svg` menulis pratinjau SVG (garis wilayah + penanda)
 * dari data nyata, supaya hasil peta dapat dilihat mata, bukan hanya dihitung.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import {
  BINGKAI,
  LEBAR,
  TINGGI,
  bacaPetaGeoJSON,
  diLuarBingkai,
  penandaCuaca,
  penandaGempa,
  penandaPesawat,
  pathSeluruhProvinsi,
  proyeksi,
  PULAU_UTAMA,
  type ButirBahayaMin,
  type PesawatMin,
  type PenandaPeta,
  type Provinsi,
} from "../frontend/src/lib/geoindonesia";

const GEO = "frontend/public/geo/indonesia-provinsi.geojson";

function baca<T>(jalur: string): T | null {
  if (!existsSync(jalur)) return null;
  return JSON.parse(readFileSync(jalur, "utf8")) as T;
}

function hitungKelas(daftar: PenandaPeta[], kelas: string): number {
  return daftar.filter((p) => p.kelas === kelas).length;
}

const argv = process.argv.slice(2);
const ambilArg = (nama: string, bawaan: string): string => {
  const i = argv.indexOf(nama);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : bawaan;
};
const jalurSvg = ambilArg("--svg", "");
// Direktori berisi berkas hasil backend (`nyata-bahaya.json`, dst).
const dirData = ambilArg("--data", "/tmp").replace(/\/$/, "");

const provinsi: Provinsi[] = bacaPetaGeoJSON(JSON.parse(readFileSync(GEO, "utf8")));
const bahaya = baca<{ butir: ButirBahayaMin[]; sumber: string; diambil_pada: string }>(
  `${dirData}/nyata-bahaya.json`,
);
const penerbangan = baca<{ pesawat: PesawatMin[]; jumlah: number }>(`${dirData}/nyata-penerbangan.json`);

console.log("=== garis wilayah (vendor: %s)", GEO);
console.log("provinsi dimuat        :", provinsi.length);
console.log(
  "titik garis wilayah    :",
  provinsi.reduce((n, p) => n + p.cincin.reduce((m, r) => m + r.length, 0), 0),
);
console.log("kanvas SVG             :", `${LEBAR} x ${TINGGI}`);
console.log("bingkai                :", JSON.stringify(BINGKAI));

const butir = bahaya?.butir ?? [];
const gempa = penandaGempa(butir);
const cuaca = penandaCuaca(butir, provinsi);
const pesawat = penandaPesawat(penerbangan?.pesawat ?? []);

console.log("\n=== penanda dari data nyata (%s)", bahaya?.sumber ?? "berkas bahaya tidak ada");
console.log("butir bahaya           :", butir.length);
console.log(
  "  gempa apa adanya     :",
  butir.filter((b) => b.jenis === "gempa").length,
  "| berkoordinat & diplot:",
  gempa.length,
);
console.log(
  "  lapisan gempa        :",
  gempa.length,
  `(M<5: ${hitungKelas(gempa, "text-blue-700")}, M5-5,9: ${hitungKelas(gempa, "text-amber-500")}, M>=6: ${hitungKelas(gempa, "text-red-600")})`,
);
console.log(
  "  lapisan cuaca        :",
  `${cuaca.penanda.length} ditempatkan / ${butir.filter((b) => b.jenis === "peringatan_cuaca").length} butir peringatan`,
  cuaca.takDitempatkan.length > 0
    ? `| tak ditempatkan: ${cuaca.takDitempatkan.map((b) => b.wilayah).join(", ")}`
    : "| tak ditempatkan: 0",
);
console.log(
  "  lapisan penerbangan  :",
  `${pesawat.length} penanda dari ${penerbangan?.pesawat.length ?? 0} pesawat`,
);
console.log("total penanda digambar :", gempa.length + cuaca.penanda.length + pesawat.length);
const luar = [...gempa, ...cuaca.penanda, ...pesawat].filter(diLuarBingkai);
console.log(
  "di luar bingkai peta   :",
  luar.length,
  luar.length > 0 ? `(${luar.map((p) => p.judul.slice(0, 40)).join("; ")}) — tidak terlihat di kanvas` : "",
);

for (const [nama, daftar] of [
  ["gempa", gempa],
  ["cuaca", cuaca.penanda],
  ["penerbangan", pesawat],
] as Array<[string, PenandaPeta[]]>) {
  const contoh = daftar[0];
  if (!contoh) {
    console.log(`\ncontoh panel ${nama}: (tidak ada penanda)`);
    continue;
  }
  console.log(`\ncontoh panel ${nama}: ${contoh.judul}`);
  for (const b of contoh.baris) console.log("   ", b.slice(0, 140));
}

if (jalurSvg !== "") {
  const bagian: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${LEBAR} ${TINGGI}" width="${LEBAR}" height="${TINGGI}">`,
    `<rect width="${LEBAR}" height="${TINGGI}" fill="#eff6ff"/>`,
    `<path d="${pathSeluruhProvinsi(provinsi)}" fill="#cbd5e1" stroke="#64748b" stroke-width="0.6"/>`,
  ];
  for (const p of PULAU_UTAMA) {
    const { x, y } = proyeksi(p.lon, p.lat);
    bagian.push(
      `<text x="${x}" y="${y}" text-anchor="middle" font-size="11" fill="#475569" font-weight="600">${p.nama}</text>`,
    );
  }
  const warnaKelas: Record<string, string> = {
    "text-blue-700": "#1d4ed8",
    "text-amber-500": "#f59e0b",
    "text-red-600": "#dc2626",
    "text-slate-600": "#475569",
    "text-blue-900": "#1e3a8a",
  };
  for (const p of [...gempa, ...cuaca.penanda, ...pesawat]) {
    const w = warnaKelas[p.kelas] ?? "#1e3a8a";
    if (p.lapisan === "cuaca") {
      const s = p.r / 1.6;
      bagian.push(
        `<rect x="${p.x - s}" y="${p.y - s}" width="${p.r * 1.25}" height="${p.r * 1.25}" transform="rotate(45 ${p.x} ${p.y})" fill="none" stroke="${w}" stroke-width="1.6"/>`,
      );
    } else if (p.lapisan === "pesawat") {
      bagian.push(`<circle cx="${p.x}" cy="${p.y}" r="2.6" fill="${w}"/>`);
    } else {
      bagian.push(
        `<circle cx="${p.x}" cy="${p.y}" r="${p.r}" fill="${w}" fill-opacity="0.72" stroke="${w}"/>`,
      );
    }
  }
  bagian.push("</svg>");
  writeFileSync(jalurSvg, bagian.join("\n"));
  console.log(`\npratinjau SVG ditulis: ${jalurSvg}`);
}
