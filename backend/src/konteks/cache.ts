/**
 * Cache berkas ber-TTL untuk fitur Konteks Situasi.
 *
 * Folder cache diambil dari env `KONTEKS_CACHE_DIR` (bawaan `./data/konteks`).
 * Env dibaca **saat panggilan**, bukan saat impor, supaya tes dapat
 * mengarahkannya ke folder sementara.
 *
 * Bentuk satu entri di disk:
 *   { diambil_pada, kedaluwarsa_pada, isi }
 * TTL disimpan sebagai `kedaluwarsa_pada` sehingga pembaca (`bacaCache`) tidak
 * perlu tahu nilai TTL-nya lagi.
 */
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

interface EntriCache {
  diambil_pada: string;
  kedaluwarsa_pada: string;
  isi: unknown;
}

function dirCache(): string {
  return resolve(process.env.KONTEKS_CACHE_DIR ?? "./data/konteks");
}

/** Nama entri dibersihkan agar tidak bisa keluar dari folder cache. */
function berkasEntri(nama: string): string {
  const aman = nama.replace(/[^a-zA-Z0-9._-]/g, "_");
  return join(dirCache(), `${aman}.json`);
}

/**
 * Baca entri cache. Mengembalikan `null` bila belum ada, rusak, atau sudah
 * lewat TTL. Entri yang kedaluwarsa (atau rusak) **dihapus** dari disk.
 */
export async function bacaCache(
  nama: string,
): Promise<{ isi: unknown; diambil_pada: string } | null> {
  const berkas = berkasEntri(nama);
  let mentah: string;
  try {
    mentah = await readFile(berkas, "utf8");
  } catch {
    return null; // belum ada
  }

  let entri: EntriCache;
  try {
    entri = JSON.parse(mentah) as EntriCache;
  } catch {
    await rm(berkas, { force: true }).catch(() => {});
    return null; // rusak → buang
  }

  const kedaluwarsa = Date.parse(entri?.kedaluwarsa_pada ?? "");
  if (!entri?.diambil_pada || !Number.isFinite(kedaluwarsa) || Date.now() >= kedaluwarsa) {
    await rm(berkas, { force: true }).catch(() => {});
    return null; // lewat TTL → buang
  }

  return { isi: entri.isi, diambil_pada: entri.diambil_pada };
}

/** Tulis entri cache dengan TTL (detik). `diambil_pada` = sekarang (UTC ISO). */
export async function tulisCache(nama: string, isi: unknown, ttlDetik: number): Promise<void> {
  await mkdir(dirCache(), { recursive: true });
  const sekarang = Date.now();
  const entri: EntriCache = {
    diambil_pada: new Date(sekarang).toISOString(),
    kedaluwarsa_pada: new Date(sekarang + ttlDetik * 1000).toISOString(),
    isi,
  };
  await writeFile(berkasEntri(nama), JSON.stringify(entri), "utf8");
}

/** Hapus semua berkas cache yang sudah lewat TTL. Mengembalikan jumlah yang dihapus. */
export async function bersihkanKedaluwarsa(): Promise<number> {
  const dir = dirCache();
  let berkasList: string[];
  try {
    berkasList = await readdir(dir);
  } catch {
    return 0; // folder belum ada
  }

  const sekarang = Date.now();
  let jumlah = 0;
  for (const nama of berkasList) {
    if (!nama.endsWith(".json")) continue;
    const berkas = join(dir, nama);
    try {
      const entri = JSON.parse(await readFile(berkas, "utf8")) as EntriCache;
      const kedaluwarsa = Date.parse(entri?.kedaluwarsa_pada ?? "");
      if (!Number.isFinite(kedaluwarsa) || sekarang >= kedaluwarsa) {
        await rm(berkas, { force: true });
        jumlah++;
      }
    } catch {
      await rm(berkas, { force: true }).catch(() => {});
      jumlah++;
    }
  }
  return jumlah;
}
