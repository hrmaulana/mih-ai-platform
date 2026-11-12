import { describe, it, expect } from "bun:test";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import {
  KonteksSituasiView,
  type KonteksBahaya,
  type KonteksRingkasan,
} from "../src/pages/KonteksSituasi";

/**
 * Tes render S3 Konteks Situasi — memakai tampilan murni `KonteksSituasiView`
 * (tanpa jaringan) agar kasus label sumber, keterbatasan, keadaan gagal, dan
 * bukti sha256 dapat dibuktikan secara deterministik.
 */

const SHA256 = "9f2a1c4b7e8d0a3f5c6b9e2d1a4f7c8b0e3d6a9f2c5b8e1d4a7f0c3b6e9d2a5f";

const bahaya: KonteksBahaya = {
  sumber: "BMKG — gempa terkini & peringatan cuaca",
  diambil_pada: "2026-11-12T05:07:00.000Z",
  butir: [
    {
      id: "gempa-1",
      jenis: "gempa",
      waktu: "2026-11-12T04:55:00.000Z",
      wilayah: "Barat Daya Sumur, Banten",
      keterangan: "Magnitudo 5.4 · kedalaman 10 km · tidak berpotensi tsunami",
      magnitudo: 5.4,
      koordinat: { lat: -6.5, lon: 105.2 },
    },
    {
      id: "cuaca-1",
      jenis: "peringatan_cuaca",
      waktu: "2026-11-12T04:00:00.000Z",
      wilayah: "Jawa Barat",
      keterangan: "Hujan lebat disertai angin kencang",
    },
  ],
  keterbatasan: ["peringatan cuaca BMKG: hanya sebagian wilayah terdeteksi"],
};

const ringkasan: KonteksRingkasan = {
  dihitung_pada: "2026-11-12T05:08:00.000Z",
  gempa_m5_24jam: 3,
  peringatan_aktif: 2,
  terbaru: {
    wilayah: "Barat Daya Sumur, Banten",
    keterangan: "Magnitudo 5.4 · kedalaman 10 km",
    waktu: "2026-11-12T04:55:00.000Z",
  },
  keterbatasan: [
    "gempa hanya dihitung bila magnitudo >= 5",
    "sebaran gempa per provinsi belum dihitung",
  ],
  bukti: { skema: "ar.evidence/1", sha256: SHA256 },
};

function render(node: ReactElement) {
  return renderToStaticMarkup(<MemoryRouter>{node}</MemoryRouter>);
}

describe("KonteksSituasiView (S3 konteks situasi)", () => {
  it("1. Angka ringkasan dirender apa adanya", () => {
    const html = render(
      <KonteksSituasiView bahaya={bahaya} ringkasan={ringkasan} />,
    );
    // gempa_m5_24jam === 3 dan peringatan_aktif === 2 tampil sebagai angka.
    expect(html).toContain(">3<");
    expect(html).toContain(">2<");
    expect(html).toContain("gempa M ≥ 5 (24 jam)");
    expect(html).toContain("peringatan aktif");
  });

  it("2. Label sumber & waktu ambil muncul untuk blok bahaya", () => {
    const html = render(
      <KonteksSituasiView bahaya={bahaya} ringkasan={ringkasan} />,
    );
    expect(html.toLowerCase()).toContain("sumber");
    expect(html.toLowerCase()).toContain("waktu ambil");
    // Nilai dari API (`sumber` & `diambil_pada`) benar-benar tampil.
    expect(html).toContain("BMKG — gempa terkini &amp; peringatan cuaca");
    expect(html).toContain("2026-11-12T05:07:00.000Z");
  });

  it("3. Keterbatasan dari API tampil di layar", () => {
    const html = render(
      <KonteksSituasiView bahaya={bahaya} ringkasan={ringkasan} />,
    );
    expect(html).toContain("keterbatasan");
    expect(html).toContain("gempa hanya dihitung bila magnitudo &gt;= 5");
    expect(html).toContain(
      "peringatan cuaca BMKG: hanya sebagian wilayah terdeteksi",
    );
  });

  it("4. Keadaan sumber gagal: butir kosong + keterbatasan → panel data terakhir", () => {
    const gagal: KonteksBahaya = {
      sumber: "BMKG — gempa terkini & peringatan cuaca",
      diambil_pada: "2026-11-12T05:07:00.000Z",
      butir: [],
      keterbatasan: ["gempa BMKG tidak dapat diambil: HTTP 503"],
    };
    const html = render(
      <KonteksSituasiView bahaya={gagal} ringkasan={ringkasan} />,
    );
    expect(html.toLowerCase()).toContain("data terakhir");
    expect(html).toContain("gempa BMKG tidak dapat diambil: HTTP 503");
    // Halaman tidak kosong: peta & blok bahaya tetap dirender.
    expect(html).toContain("Peta bahaya");
  });

  it("5. Bukti tampil: potongan sha256 (>= 8 karakter) terlihat", () => {
    const html = render(
      <KonteksSituasiView bahaya={bahaya} ringkasan={ringkasan} />,
    );
    expect(html).toContain("bukti.sha256");
    expect(html).toContain("ar.evidence/1");
    const potongan = SHA256.slice(0, 8);
    expect(html).toContain(potongan);
    // Panjang potongan yang ditampilkan memenuhi ambang >= 8 karakter.
    expect(SHA256.slice(0, 16).length).toBeGreaterThanOrEqual(8);
    expect(html).toContain(SHA256.slice(0, 16));
  });
});
