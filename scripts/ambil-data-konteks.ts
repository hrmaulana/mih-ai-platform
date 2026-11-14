/**
 * Ambil data Konteks Situasi LANGSUNG dari modul sumber backend (tanpa HTTP,
 * tanpa sesi login) dan tulis ke berkas JSON — dipakai oleh
 * `scripts/uji-peta-konteks.sh` untuk memverifikasi peta dengan data nyata.
 *
 * Dijalankan di dalam container backend:
 *   docker exec -w /app/backend mih-backend-1 bun run /tmp/ambil-data-konteks.ts <dir-keluar>
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { ambilBahaya } from "./src/konteks/sumber/bmkg";
import { ambilBerita } from "./src/konteks/berita/feed";
import { ambilPenerbangan } from "./src/konteks/penerbangan/adsb";
import { hitungRingkasan } from "./src/konteks/ringkasan";

const dirKeluar = process.argv[2] ?? "/tmp/mih-nyata";
mkdirSync(dirKeluar, { recursive: true });

const [bahaya, berita, penerbangan, ringkasan] = await Promise.all([
  ambilBahaya(),
  ambilBerita(),
  ambilPenerbangan(),
  hitungRingkasan(),
]);

for (const [nama, isi] of Object.entries({ bahaya, berita, penerbangan, ringkasan })) {
  writeFileSync(`${dirKeluar}/nyata-${nama}.json`, JSON.stringify(isi, null, 2));
}

const gempa = bahaya.butir.filter((b) => b.jenis === "gempa");
console.log(
  `keluar → ${dirKeluar}/nyata-*.json · butir bahaya ${bahaya.butir.length} (gempa ${gempa.length}, koordinat ${gempa.filter((b) => b.koordinat).length}) · berita ${berita.butir.length} · pesawat ${penerbangan.pesawat.length}`,
);
process.exit(0);
