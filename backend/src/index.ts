import { config } from "./config";
import { createApp } from "./app";
import { mulaiCronDigest } from "./konteks/cron";

const app = createApp();
app.listen(config.port, () => console.log(`backend listening on :${config.port}`));

// S6 Konteks Situasi — cron digest harian (mengirim ke kanal pelaporan MIH
// HANYA bila ambang terpenuhi). Aktif hanya bila KONTEKS_DIGEST_CRON=true.
if (config.digestCronAktif) {
  mulaiCronDigest();
  console.log(
    `cron digest konteks aktif — kirim harian pukul ${config.digestJam}:00 bila ambang terpenuhi`,
  );
}
