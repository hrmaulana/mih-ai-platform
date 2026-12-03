import { mkdirSync, writeFileSync } from "node:fs";
import { ambilBahaya } from "../src/konteks/sumber/bmkg";
import { ambilBerita } from "../src/konteks/berita/feed";
import { ambilPenerbangan } from "../src/konteks/penerbangan/adsb";

const dir = "/repo/.pratinjau";
mkdirSync(dir, { recursive: true });

const tulis = (nama: string, isi: unknown) => {
  writeFileSync(`${dir}/${nama}.json`, JSON.stringify(isi));
  console.log(nama, "ok");
};

tulis("bahaya", await ambilBahaya({ paksaSegar: true }));
tulis("berita", await ambilBerita({ paksaSegar: true }));
try {
  tulis("penerbangan", await ambilPenerbangan({ paksaSegar: true }));
} catch (e) {
  console.log("penerbangan gagal:", String(e).slice(0, 80));
}
console.log("selesai");
