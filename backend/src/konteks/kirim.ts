/**
 * S6 Konteks Situasi — pengiriman digest ke **kanal pelaporan MIH**.
 *
 * Aturan mengikat: digest dikirim **hanya bila ambang terpenuhi**
 * (`hasil.ambang_terpenuhi === true`). Bila tidak, fungsi ini **tidak
 * melakukan panggilan jaringan sama sekali**.
 *
 * Kanal pelaporan MIH belum punya modul khusus di repo ini; pola kirim yang
 * sudah ada adalah webhook n8n (`N8N_RAG_WEBHOOK_URL`). Karena itu kanal di
 * sini dikonfigurasi lewat env `KONTEKS_DIGEST_WEBHOOK_URL` (mis. alur n8n yang
 * meneruskan ke kanal Telegram MIH) dan dapat disuntik pada tes.
 */
import { config } from "../config";
import type { HasilDigest } from "./digest";

export interface HasilKirim {
  terkirim: boolean;
  /** Kanal tujuan yang dipakai (kosong bila tidak dikonfigurasi). */
  kanal: string;
  alasan: string;
}

export interface OpsiKirim {
  /** URL kanal pengganti (bawaan: `config.digestWebhookUrl`). */
  url?: string;
  /** Seam tes: fungsi fetch pengganti (tanpa jaringan nyata). */
  fetchImpl?: typeof fetch;
}

/** Teks ringkas digest — bentuk yang dikirim ke kanal pelaporan. */
export function teksDigest(hasil: HasilDigest): string {
  const baris: string[] = [];
  baris.push(`DIGEST KONTEKS SITUASI MIH — ${hasil.dibuat_pada}`);
  baris.push(`Ambang: ${hasil.ambang_terpenuhi ? "TERPENUHI" : "tidak terpenuhi"}`);
  if (hasil.alasan_ambang.length) baris.push(hasil.alasan_ambang.join("; "));
  for (const b of hasil.butir) {
    baris.push(
      `- [${b.jenis}] ${b.judul} (${b.sumber} · ${b.waktu})` +
        (b.ringkasan ? `\n  ${b.ringkasan}` : ""),
    );
  }
  if (hasil.keterbatasan.length) {
    baris.push(`Keterbatasan: ${hasil.keterbatasan.join("; ")}`);
  }
  baris.push(`Bukti: ${hasil.bukti.skema} ${hasil.bukti.sha256}`);
  return baris.join("\n");
}

export function createKirimDigest(opsi: OpsiKirim = {}) {
  return async function kirimDigest(hasil: HasilDigest): Promise<HasilKirim> {
    if (!hasil.ambang_terpenuhi) {
      return {
        terkirim: false,
        kanal: "",
        alasan: "ambang tidak terpenuhi — digest tidak dikirim",
      };
    }

    const url = opsi.url ?? config.digestWebhookUrl;
    if (!url) {
      return {
        terkirim: false,
        kanal: "",
        alasan:
          "kanal pelaporan MIH belum dikonfigurasi (KONTEKS_DIGEST_WEBHOOK_URL kosong)",
      };
    }

    const fetchImpl = opsi.fetchImpl ?? fetch;
    try {
      const resp = await fetchImpl(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ teks: teksDigest(hasil), digest: hasil }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!resp.ok) {
        return { terkirim: false, kanal: url, alasan: `kanal menolak: HTTP ${resp.status}` };
      }
      return { terkirim: true, kanal: url, alasan: "terkirim" };
    } catch (err) {
      return {
        terkirim: false,
        kanal: url,
        alasan: `pengiriman gagal: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  };
}

/** Instans bawaan untuk produksi. */
export const kirimDigest = createKirimDigest();
