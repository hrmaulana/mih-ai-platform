/**
 * Tes render S11 — "Konteks Makro & Asumsi" (Material Design 3).
 * Memakai tampilan murni (tanpa jaringan) agar tabel asumsi vs kenyataan,
 * grafik tren + proyeksi putus-putus, pasar, dan keterbatasan terbukti.
 */
import { describe, expect, it } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import {
  BagianMakro,
  GrafikIndikator,
  hitungDeviasi,
  potongRiwayat,
  type KonteksMakro,
} from "../src/components/konteks/MakroAsumsi";

const riwayat = [
  { tanggal: "2021-01-31T00:00:00", nilai: 1.55 },
  { tanggal: "2022-09-30T00:00:00", nilai: 5.95 },
  { tanggal: "2023-06-30T00:00:00", nilai: 3.52 },
  { tanggal: "2024-12-31T00:00:00", nilai: 1.57 },
  { tanggal: "2025-03-31T00:00:00", nilai: 1.65 },
  { tanggal: "2026-11-30T00:00:00", nilai: 3.01 },
];

const makro: KonteksMakro = {
  sumber: "Trading Economics — indikator makro & pasar",
  diambil_pada: "2026-12-03T06:00:00.000Z",
  indikator: [
    {
      kode: "inflasi",
      label: "Inflasi (YoY)",
      kategori: "Inflation Rate",
      satuan: "%",
      nilai_terkini: 3.01,
      tanggal_rilis: "2026-11-30T00:00:00",
      nilai_sebelumnya: 3.23,
      sumber: "Statistics Indonesia",
      sumber_url: "https://www.bps.go.id/",
      frekuensi: "Monthly",
      riwayat,
      proyeksi: {
        tersedia: true,
        label: "proyeksi TE, bukan target pemerintah",
        diperbarui_pada: "2026-09-25T09:01:00",
        tahun_akhir: 2027,
        titik: [
          { tanggal: "2026-12-31T00:00:00", nilai: 3.0, jenis: "kuartal" },
          { tanggal: "2027-03-31T00:00:00", nilai: 2.4, jenis: "kuartal" },
          { tanggal: "2027-06-30T00:00:00", nilai: 2.6, jenis: "kuartal" },
          { tanggal: "2027-09-30T00:00:00", nilai: 2.2, jenis: "kuartal" },
          { tanggal: "2027-12-31T00:00:00", nilai: 3.0, jenis: "tahun_akhir" },
        ],
      },
    },
    {
      kode: "pertumbuhan_pdb",
      label: "Pertumbuhan PDB (YoY)",
      kategori: "GDP Annual Growth Rate",
      satuan: "%",
      nilai_terkini: 5.47,
      tanggal_rilis: "2026-09-30T00:00:00",
      nilai_sebelumnya: 5.29,
      sumber: "Statistics Indonesia",
      sumber_url: "https://www.bps.go.id/",
      frekuensi: "Quarterly",
      riwayat,
      proyeksi: {
        tersedia: false,
        label: "proyeksi TE, bukan target pemerintah",
        diperbarui_pada: null,
        tahun_akhir: null,
        titik: [],
      },
    },
  ],
  pasar: [
    {
      kode: "usd_idr",
      label: "USD/IDR",
      nilai: 18435.2,
      satuan: "IDR per USD",
      perubahan_ytd_persen: 10.4301,
      tanggal: "2026-12-03T05:52:38",
      simbol: "USDIDR:CUR",
    },
    {
      kode: "brent",
      label: "Brent",
      nilai: 94.4774,
      satuan: "USD/barel",
      perubahan_ytd_persen: 55.2628,
      tanggal: "2026-12-03T05:52:27",
      simbol: "CO1:COM",
    },
    {
      kode: "wti",
      label: "WTI",
      nilai: 86.4892,
      satuan: "USD/barel",
      perubahan_ytd_persen: 50.6256,
      tanggal: "2026-12-03T05:52:24",
      simbol: "CL1:COM",
    },
  ],
  asumsi: [
    {
      indikator_kode: "inflasi",
      tahun: 2027,
      nilai: 2.5,
      diperbarui_oleh: 1,
      diperbarui_pada: "2026-12-01T00:00:00.000Z",
    },
    {
      indikator_kode: "pertumbuhan_pdb",
      tahun: 2027,
      nilai: 5.2,
      diperbarui_oleh: 1,
      diperbarui_pada: "2026-12-01T00:00:00.000Z",
    },
  ],
  keterbatasan: [
    "kalender rilis data tidak tersedia pada paket API ini",
    "proyeksi TE, bukan target pemerintah",
  ],
  bukti: { skema: "ar.evidence/1", sha256: "d".repeat(64) },
};

const render = (node: React.ReactElement) =>
  renderToStaticMarkup(<MemoryRouter>{node}</MemoryRouter>);

describe("BagianMakro (S11, Material Design 3)", () => {
  it("1. tabel asumsi vs kenyataan: label, asumsi, terkini, deviasi berarah, caption", () => {
    const html = render(<BagianMakro makro={makro} onSimpanAsumsi={async () => {}} />);
    expect(html).toContain("Konteks Makro &amp; Asumsi");
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain("Inflasi (YoY)");
    expect(html).toContain("asumsi 2027");
    expect(html).toContain("3,01");
    // Deviasi 2,5 − 3,01 = −0,51 dengan ikon arah turun.
    expect(html).toContain("−0,51");
    expect(html).toContain("▼");
    expect(html).toContain('data-arah="turun"');
    expect(html).toContain('aria-label="Asumsi vs kenyataan indikator makro"');
    expect(html).toContain("deviasi = asumsi − terkini");
    expect(html).toContain("2026-11-30");
    expect(hitungDeviasi(2.5, 3.01)).toBe(-0.51);
  });

  it("2. grafik SVG: tren solid, proyeksi putus-putus berlabel, legenda, titik terakhir", () => {
    const indikator = makro.indikator[0]!;
    const html = render(<GrafikIndikator indikator={indikator} rentang={5} />);
    expect(html).toContain('class="makro-chart"');
    expect(html).toContain('class="garis-tren"');
    expect(html).toContain('class="garis-proyeksi"');
    expect(html).toContain('class="titik-terakhir"');
    expect(html).toContain("proyeksi TE, bukan target pemerintah");
    expect(html).toContain("tren aktual");
    // Sumbu + satuan (rentang 5 tahun: 2022–2027 termasuk proyeksi).
    expect(html).toContain("2022");
    expect(html).toContain("2027");
    expect(potongRiwayat(riwayat, 5)).toHaveLength(5);
  });

  it("3. pasar (USD/IDR, Brent, WTI) + %YTD, chip sumber, satu baris keterbatasan", () => {
    const html = render(<BagianMakro makro={makro} />);
    expect(html).toContain("USD/IDR");
    expect(html).toContain("18.435,2");
    expect(html).toContain("+10,43%");
    expect(html).toContain("Brent");
    expect(html).toContain("94,48");
    expect(html).toContain("WTI");
    expect(html).toContain("86,49");
    expect(html).toContain("2026-12-03");
    expect(html).toContain("kalender rilis data tidak tersedia pada paket API ini");
    expect(html).toContain("proyeksi TE, bukan target pemerintah");
    // Tanpa onSimpanAsumsi (pengguna non-admin) input tidak dirender.
    expect(html).not.toContain("tekan Enter / klik di luar untuk menyimpan");
  });
});
