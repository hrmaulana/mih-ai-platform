import express, { type NextFunction, type Request, type Response } from "express";
import { loadSession } from "./middleware/sessionAuth";
import askRoutes from "./routes/ask";
import authRoutes from "./routes/auth";
import contentRoutes from "./routes/content";
import adminRoutes from "./routes/admin";
import metricsRoutes from "./routes/metrics";
import chatRoutes from "./routes/chat";
import documentsRoutes from "./routes/documents";
import skillsRoutes from "./routes/skills";
import earlyWarningRoutes from "./routes/early-warning";
import pantauBeritaRoutes from "./routes/pantau-berita";
import feedbackRoutes from "./routes/feedback";
import layananRoutes, { layananAdminRouter } from "./routes/layanan";
import { ekonomiRoutes } from "./routes/ekonomi";
import { ekonomiBpsRoutes } from "./routes/ekonomi-bps";
import {
  createKonteksRoutes,
  type AmbilBahayaFn,
  type AmbilBeritaFn,
  type AmbilMakroFn,
  type HitungRingkasanFn,
  type KirimDigestFn,
  type SusunDigestFn,
} from "./routes/konteks";
import type { LoginRateLimitOptions } from "./lib/loginRateLimit";

export function createApp(
  opts: {
    loginRateLimit?: LoginRateLimitOptions;
    ambilBahaya?: AmbilBahayaFn;
    hitungRingkasan?: HitungRingkasanFn;
    ambilBerita?: AmbilBeritaFn;
    susunDigest?: SusunDigestFn;
    kirimDigest?: KirimDigestFn;
    ambilMakro?: AmbilMakroFn;
  } = {},
) {
  const app = express();
  app.use(express.json({ limit: "1mb" }));
  app.use(loadSession);
  app.use("/api", askRoutes);
  app.use("/api", authRoutes(opts.loginRateLimit));
  app.use("/api", contentRoutes);
  app.use("/api", chatRoutes);
  app.use("/api", documentsRoutes);
  app.use("/api", skillsRoutes);
  app.use("/api", earlyWarningRoutes);
  app.use("/api", pantauBeritaRoutes);
  app.use("/api", feedbackRoutes);
  app.use("/api", layananRoutes);
  // Data Ekonomi Daerah — read-only, data publik dari BPS
  // (prefix /api/ekonomi agar rutenya menjadi /api/ekonomi/status, dst.)
  app.use("/api/ekonomi", ekonomiRoutes);
  // Data Ekonomi Daerah — sumber Web API BPS langsung (baca basis data)
  app.use("/api/ekonomi-bps", ekonomiBpsRoutes);
  app.use(
    "/api",
    createKonteksRoutes(
      opts.ambilBahaya,
      opts.hitungRingkasan,
      opts.ambilBerita,
      undefined,
      opts.susunDigest,
      opts.kirimDigest,
      opts.ambilMakro,
    ),
  );
  app.use("/api/admin", adminRoutes);
  app.use("/api/admin", metricsRoutes);
  app.use("/api/admin", layananAdminRouter);
  app.get("/health", (_req, res) => res.json({ ok: true }));
  // Express 5 meneruskan error dari handler async ke middleware berikut
  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    console.error(err);
    const status =
      err.status ??
      err.statusCode ??
      (err.name === "MulterError" && err.code === "LIMIT_FILE_SIZE" ? 413 : 500);
    res.status(status).json({ error: "internal server error" });
  });
  return app;
}
