/**
 * Route Konteks Situasi — S1: GET /api/konteks/bahaya · S2: GET /api/konteks/ringkasan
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

export type AmbilBahayaFn = (opsi?: { paksaSegar?: boolean }) => Promise<HasilBahaya>;
export type HitungRingkasanFn = (opsi?: { paksa?: boolean }) => Promise<RingkasanKonteks>;

export function createKonteksRoutes(
  ambil: AmbilBahayaFn = ambilBahayaBawaan,
  hitung: HitungRingkasanFn = hitungRingkasanBawaan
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

  return router;
}

export default createKonteksRoutes();
