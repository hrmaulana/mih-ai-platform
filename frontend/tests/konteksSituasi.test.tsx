import { describe, it, expect } from "bun:test";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import {
  KonteksSituasiView,
  LapisanPenerbangan,
  LapisanDigest,
  type KonteksBahaya,
  type KonteksRingkasan,
  type KonteksPenerbangan,
  type KonteksDigest,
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

/* ------------------------------------------------------------------ */
/* S5 — lapisan penerbangan sipil + penanda kapal belum aktif          */
/* ------------------------------------------------------------------ */

const penerbangan: KonteksPenerbangan = {
  sumber: "ADS-B komunitas (adsb.lol) — penerbangan sipil",
  diambil_pada: "2026-11-12T05:09:00.000Z",
  jumlah: 1,
  disaring: 1,
  pesawat: [
    {
      hex: "8a0001",
      callsign: "GIA123",
      lat: -6.1,
      lon: 106.9,
      alt_ft: 35000,
      kecepatan_kt: 450.5,
    },
  ],
  keterbatasan: [
    "saringan sipil: 1 pesawat militer/state dibuang",
    "cakupan penerima sukarela, bukan sensor resmi",
    "penyaringan tidak sempurna",
  ],
};

describe("LapisanPenerbangan (S5 penerbangan sipil)", () => {
  it("1. lapisan penerbangan: jumlah, disaring, dan daftar pesawat dirender", () => {
    const html = render(<LapisanPenerbangan penerbangan={penerbangan} />);
    expect(html).toContain("Penerbangan sipil");
    expect(html).toContain("GIA123");
    expect(html).toContain("disaring (militer/state): 1");
    expect(html).toContain("2026-11-12T05:09:00.000Z");
    // Keterbatasan wajib dari API ikut tampil.
    expect(html).toContain("cakupan penerima sukarela, bukan sensor resmi");
    expect(html).toContain("penyaringan tidak sempurna");
  });

  it("2. penanda 'kapal: belum aktif' tampil (tanpa data penerbangan sekalipun)", () => {
    const lengkap = render(<LapisanPenerbangan penerbangan={penerbangan} />);
    expect(lengkap).toContain("kapal: belum aktif");
    expect(lengkap.toLowerCase()).toContain("aisstream");

    // Halaman tetap menampilkan penanda saat data penerbangan belum ada.
    const kosong = render(<LapisanPenerbangan penerbangan={null} />);
    expect(kosong).toContain("kapal: belum aktif");

    // Melalui view halaman (prop penerbangan opsional).
    const halaman = render(
      <KonteksSituasiView bahaya={bahaya} ringkasan={ringkasan} penerbangan={penerbangan} />,
    );
    expect(halaman).toContain("kapal: belum aktif");
    expect(halaman).toContain("Penerbangan sipil");
  });
});

/* ------------------------------------------------------------------ */
/* S6 — digest berambang + tombol manual                                */
/* ------------------------------------------------------------------ */

const digestTerpenuhi: KonteksDigest = {
  dibuat_pada: "2026-11-12T05:10:00.000Z",
  ambang_terpenuhi: true,
  alasan_ambang: ["gempa M>=5: 1 butir dalam 24 jam", "lonjakan berita (>=5/24 jam): 5 artikel topik bahaya"],
  butir: [
    {
      jenis: "gempa",
      judul: "Gempa M5.6 — Barat Daya Sumur, Banten",
      ringkasan: "Gempa dangkal magnitudo 5,6 tercatat di barat daya Sumur.",
      sumber: "BMKG — gempa terkini & peringatan cuaca",
      waktu: "2026-11-12T04:55:00.000Z",
    },
  ],
  keterbatasan: ["hanya 5 butir terbaru yang disertakan & diringkas LLM"],
  bukti: { skema: "ar.evidence/1", sha256: SHA256 },
};

describe("LapisanDigest (S6 digest berambang)", () => {
  it("1. ambang terpenuhi: status, butir+ringkasan, bukti, tombol 'Susun sekarang' dirender", () => {
    const html = render(<LapisanDigest digest={digestTerpenuhi} />);
    expect(html).toContain("Digest situasi");
    expect(html).toContain("Ambang terpenuhi");
    expect(html).toContain("Gempa M5.6");
    expect(html).toContain("Gempa dangkal magnitudo 5,6");
    expect(html).toContain("ar.evidence/1");
    expect(html).toContain(SHA256.slice(0, 16));
    expect(html).toContain("Susun sekarang");
  });

  it("2. di bawah ambang: 'tidak dikirim' + tanpa butir; ringkasan kosong ditandai jujur", () => {
    const bawah: KonteksDigest = {
      ...digestTerpenuhi,
      ambang_terpenuhi: false,
      butir: [
        {
          jenis: "gempa",
          judul: "Gempa M4.1 — X",
          ringkasan: null,
          sumber: "BMKG",
          waktu: "2026-11-12T04:00:00.000Z",
        },
      ],
    };
    const html = render(<LapisanDigest digest={bawah} kirim={null} />);
    expect(html).toContain("Di bawah ambang — digest tidak dikirim");
    expect(html).toContain("ringkasan belum tersedia");

    const kosong = render(<LapisanDigest digest={{ ...bawah, butir: [] }} />);
    expect(kosong).toContain("Tidak ada butir digest pada siklus ini");
  });

  it("3. hasil kirim manual ditampilkan apa adanya (terkirim / tidak)", () => {
    const terkirim = render(
      <LapisanDigest
        digest={digestTerpenuhi}
        kirim={{ terkirim: true, kanal: "https://kanal-pelaporan-mih.example/digest", alasan: "terkirim" }}
      />,
    );
    expect(terkirim).toContain("terkirim ke https://kanal-pelaporan-mih.example/digest");

    const gagal = render(
      <LapisanDigest
        digest={digestTerpenuhi}
        kirim={{ terkirim: false, kanal: "", alasan: "ambang tidak terpenuhi — digest tidak dikirim" }}
      />,
    );
    expect(gagal).toContain("tidak terkirim: ambang tidak terpenuhi");
  });
});
