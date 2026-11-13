/**
 * Jalankan digest Konteks Situasi dengan SUMBER NYATA (BMKG + RSS kurasi),
 * TANPA menulis evidence ke DB (segel = stub). Tujuan: melihat keluaran nyata.
 */
import { createSusunDigest } from "../src/konteks/digest";

const susun = createSusunDigest({
  segel: async () => ({ skema: "ar.evidence/1", sha256: "(stub: DB tidak disentuh)" }),
});

const hasil = await susun();
console.log(JSON.stringify(hasil, null, 2));
