/**
 * Route Konteks Situasi — S1: GET /api/konteks/bahaya · S2: GET /api/konteks/ringkasan
 * S4: GET /api/konteks/berita · S5: GET /api/konteks/penerbangan
 * S6: GET /api/konteks/digest · POST /api/konteks/digest/kirim (tombol manual)
 *
 * Mengembalikan hasil dari modul sumber/ringkasan apa adanya. Semua panggilan
 * ke sumber pihak ketiga dilakukan backend (P2) dan respons tidak di-cache publik.
 * Akses: semua pengguna login (`requireLogin`).
 */
import { Router } from "express";
import { requireLogin } from "../middleware/sessionAuth";
import { ambilBahaya as ambilBahayaBawaan, type HasilBahaya } from "../konteks/sumber/bmkg";
import {
  hitungRingkasan as hitungRingkasanBawaan,
  type RingkasanKonteks,
} from "../konteks/ringkasan";
import { ambilBerita as ambilBeritaBawaan, type HasilBerita } from "../konteks/berita/feed";
import {
  ambilPenerbangan as ambilPenerbanganBawaan,
  type HasilPenerbangan,
} from "../konteks/penerbangan/adsb";
import { susunDigest as susunDigestBawaan, type HasilDigest } from "../konteks/digest";
import { kirimDigest as kirimDigestBawaan, type HasilKirim } from "../konteks/kirim";

export type AmbilBahayaFn = (opsi?: { paksaSegar?: boolean }) => Promise<HasilBahaya>;
export type HitungRingkasanFn = (opsi?: { paksa?: boolean }) => Promise<RingkasanKonteks>;
export type AmbilBeritaFn = (opsi?: { paksaSegar?: boolean }) => Promise<HasilBerita>;
export type AmbilPenerbanganFn = (opsi?: { paksaSegar?: boolean }) => Promise<HasilPenerbangan>;
export type SusunDigestFn = (opsi?: { paksa?: boolean }) => Promise<HasilDigest>;
export type KirimDigestFn = (hasil: HasilDigest) => Promise<HasilKirim>;

export function createKonteksRoutes(
  ambil: AmbilBahayaFn = ambilBahayaBawaan,
  hitung: HitungRingkasanFn = hitungRingkasanBawaan,
  ambilBeritaFn: AmbilBeritaFn = ambilBeritaBawaan,
  ambilPenerbanganFn: AmbilPenerbanganFn = ambilPenerbanganBawaan,
  susunDigestFn: SusunDigestFn = susunDigestBawaan,
  kirimDigestFn: KirimDigestFn = kirimDigestBawaan
): Router {
  const router = Router();

  router.get("/konteks/bahaya", requireLogin, async (req, res) => {
    const paksaSegar = req.query.paksaSegar === "true" || req.query.paksaSegar === "1";
    res.setHeader("Cache-Control", "no-store");

    try {
      const hasil = await ambil({ paksaSegar });
      res.json(hasil);
    } catch (err) {
      // Modul sumber seharusnya tidak melempar; ini jaring pengaman agar
      // kegagalan sumber tetap berupa 200 + keterbatasan, bukan 500.
      res.json({
        sumber: "BMKG — gempa terkini & peringatan cuaca",
        diambil_pada: new Date().toISOString(),
        butir: [],
        keterbatasan: [
          `sumber bahaya tidak dapat diambil: ${err instanceof Error ? err.message : String(err)}`,
        ],
      } satisfies HasilBahaya);
    }
  });

  router.get("/konteks/ringkasan", requireLogin, async (req, res) => {
    const paksa = req.query.paksaSegar === "true" || req.query.paksaSegar === "1";
    res.setHeader("Cache-Control", "no-store");

    const ringkasan = await hitung({ paksa });
    res.json(ringkasan);
  });

  router.get("/konteks/berita", requireLogin, async (req, res) => {
    const paksaSegar = req.query.paksaSegar === "true" || req.query.paksaSegar === "1";
    res.setHeader("Cache-Control", "no-store");

    try {
      const hasil = await ambilBeritaFn({ paksaSegar });
      res.json(hasil);
    } catch (err) {
      // Modul berita seharusnya tidak melempar; jaring pengaman agar kegagalan
      // feed tetap berupa 200 + keterbatasan, bukan 500.
      res.json({
        diambil_pada: new Date().toISOString(),
        butir: [],
        keterbatasan: [
          `news wire tidak dapat diambil: ${err instanceof Error ? err.message : String(err)}`,
        ],
      } satisfies HasilBerita);
    }
  });

  router.get("/konteks/penerbangan", requireLogin, async (req, res) => {
    const paksaSegar = req.query.paksaSegar === "true" || req.query.paksaSegar === "1";
    res.setHeader("Cache-Control", "no-store");

    try {
      const hasil = await ambilPenerbanganFn({ paksaSegar });
      res.json(hasil);
    } catch (err) {
      // Modul penerbangan seharusnya tidak melempar; jaring pengaman agar
      // kegagalan sumber tetap berupa 200 + keterbatasan, bukan 500.
      res.json({
        sumber: "ADS-B komunitas (adsb.lol) — penerbangan sipil",
        diambil_pada: new Date().toISOString(),
        jumlah: 0,
        disaring: 0,
        pesawat: [],
        keterbatasan: [
          `sumber penerbangan tidak dapat diambil: ${err instanceof Error ? err.message : String(err)}`,
          "cakupan penerima sukarela, bukan sensor resmi",
          "penyaringan tidak sempurna",
        ],
      } satisfies HasilPenerbangan);
    }
  });

  router.get("/konteks/digest", requireLogin, async (req, res) => {
    const paksa = req.query.paksaSegar === "true" || req.query.paksaSegar === "1";
    res.setHeader("Cache-Control", "no-store");

    try {
      const hasil = await susunDigestFn({ paksa });
      res.json(hasil);
    } catch (err) {
      // Modul digest seharusnya tidak melempar (sumber dibungkus try/catch di
      // dalamnya); ini jaring pengaman agar kegagalan tetap 200 + keterbatasan.
      res.json({
        dibuat_pada: new Date().toISOString(),
        ambang_terpenuhi: false,
        alasan_ambang: [],
        butir: [],
        keterbatasan: [
          `digest tidak dapat disusun: ${err instanceof Error ? err.message : String(err)}`,
        ],
        bukti: { skema: "", sha256: "" },
      } satisfies HasilDigest);
    }
  });

  // Tombol manual "susun sekarang & kirim". Aturan mengikat tetap berlaku:
  // kirim HANYA bila ambang terpenuhi (ditegakkan oleh kirimDigestFn).
  router.post("/konteks/digest/kirim", requireLogin, async (req, res) => {
    const paksa = req.query.paksaSegar === "true" || req.query.paksaSegar === "1";
    res.setHeader("Cache-Control", "no-store");

    try {
      const hasil = await susunDigestFn({ paksa });
      const kirim = await kirimDigestFn(hasil);
      res.json({ hasil, kirim });
    } catch (err) {
      res.status(500).json({
        error: `digest tidak dapat disusun/dikirim: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  });

  return router;
}

export default createKonteksRoutes();
