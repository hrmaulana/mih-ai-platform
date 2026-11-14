/**
 * S6 Konteks Situasi — cron digest harian.
 *
 * Menyusun digest lalu mengirimnya ke kanal pelaporan MIH **hanya bila ambang
 * terpenuhi** — aturan itu ditegakkan di `kirim.ts` (`kirimDigest` menolak
 * mengirim saat `ambang_terpenuhi === false`), sehingga cron tidak pernah
 * mengirim digest di bawah ambang.
 *
 * Tidak ada dependensi baru: penjadwalan memakai `setTimeout` bawaan (satu
 * timer, dijadwalkan ulang setiap hari). Diaktifkan lewat
 * `KONTEKS_DIGEST_CRON=true` dan jam kirim `KONTEKS_DIGEST_JAM` (bawaan 7).
 */
import { config } from "../config";
import { susunDigest, type HasilDigest } from "./digest";
import { kirimDigest, type HasilKirim } from "./kirim";

export interface OpsiCron {
  susun?: (opsi?: { paksa?: boolean }) => Promise<HasilDigest>;
  kirim?: (hasil: HasilDigest) => Promise<HasilKirim>;
  /** Jam kirim lokal (0–23), bawaan `config.digestJam`. */
  jam?: number;
  /** Seam tes: waktu sekarang & penjadwal. */
  sekarang?: () => Date;
  setTimeoutImpl?: (fn: () => void, ms: number) => unknown;
  clearTimeoutImpl?: (t: unknown) => void;
  /** Log terstruktur (bawaan: console.log). */
  log?: (pesan: string) => void;
}

export interface CronDigest {
  /** Hentikan penjadwalan. */
  stop: () => void;
  /** Jalankan satu siklus sekarang (dipakai tes & tombol manual terjadwal). */
  jalankanSekali: () => Promise<{ digest: HasilDigest; kirim: HasilKirim }>;
}

/** Milidetik sampai jam `jam` berikutnya (waktu lokal). */
export function msSampaiJam(sekarang: Date, jam: number): number {
  const berikut = new Date(sekarang);
  berikut.setHours(jam, 0, 0, 0);
  if (berikut.getTime() <= sekarang.getTime()) berikut.setDate(berikut.getDate() + 1);
  return berikut.getTime() - sekarang.getTime();
}

export function mulaiCronDigest(opsi: OpsiCron = {}): CronDigest {
  const susun = opsi.susun ?? susunDigest;
  const kirim = opsi.kirim ?? kirimDigest;
  const jam = opsi.jam ?? config.digestJam;
  const sekarang = opsi.sekarang ?? (() => new Date());
  const setTimeoutImpl =
    opsi.setTimeoutImpl ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const clearTimeoutImpl = opsi.clearTimeoutImpl ?? ((t: unknown) => clearTimeout(t as never));
  const log = opsi.log ?? ((p: string) => console.log(p));

  let timer: unknown = null;
  let berhenti = false;

  async function jalankanSekali() {
    const digest = await susun({ paksa: false });
    const kirim_hasil = await kirim(digest);
    return { digest, kirim: kirim_hasil };
  }

  async function siklus() {
    if (berhenti) return;
    try {
      const { digest, kirim: hasilKirim } = await jalankanSekali();
      log(
        `[cron digest] ambang_terpenuhi=${digest.ambang_terpenuhi} terkirim=${hasilKirim.terkirim} alasan="${hasilKirim.alasan}"`,
      );
    } catch (err) {
      log(`[cron digest] gagal menyusun/mengirim: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      if (!berhenti) {
        timer = setTimeoutImpl(siklus, msSampaiJam(sekarang(), jam));
      }
    }
  }

  // Jadwalkan siklus pertama pada jam kirim berikutnya.
  timer = setTimeoutImpl(siklus, msSampaiJam(sekarang(), jam));

  return {
    stop: () => {
      berhenti = true;
      if (timer) clearTimeoutImpl(timer);
      timer = null;
    },
    jalankanSekali,
  };
}
