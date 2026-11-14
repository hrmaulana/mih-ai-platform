import { describe, it, expect } from "bun:test";
import { readFileSync } from "node:fs";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { PetaKonteks } from "../src/components/konteks/PetaKonteks";
import { KonteksSituasiView } from "../src/pages/KonteksSituasi";
import {
  BINGKAI,
  LEBAR,
  TINGGI,
  bacaPetaGeoJSON,
  cocokkanProvinsi,
  diLuarBingkai,
  kelasMagnitudo,
  penandaCuaca,
  penandaGempa,
  penandaPesawat,
  pathSeluruhProvinsi,
  proyeksi,
  radiusMagnitudo,
  type ButirBahayaMin,
  type Provinsi,
} from "../src/lib/geoindonesia";

/**
 * Uji peta Konteks Situasi: garis wilayah yang benar-benar ada di berkas yang
 * di-vendor, proyeksi, penempatan penanda, saklar lapisan, keadaan kosong, serta
 * kerangka tata letak baru (chip ringkasan + peta dominan + kolom panel).
 *
 * Berkas garis wilayah dibaca dari `public/geo/indonesia-provinsi.geojson`
 * (berkas nyata yang dikirim ke browser), bukan data buatan tes.
 */

const provinsi: Provinsi[] = bacaPetaGeoJSON(
  JSON.parse(readFileSync("public/geo/indonesia-provinsi.geojson", "utf8")),
);

function render(node: ReactElement) {
  return renderToStaticMarkup(<MemoryRouter>{node}</MemoryRouter>);
}

describe("garis wilayah Indonesia (berkas yang di-vendor)", () => {
  it("1. memuat >= 30 provinsi dengan ribuan titik garis pantai", () => {
    expect(provinsi.length).toBeGreaterThanOrEqual(30);
    const titik = provinsi.reduce((n, p) => n + p.cincin.reduce((m, r) => m + r.length, 0), 0);
    expect(titik).toBeGreaterThan(2000);
    // Nama provinsi besar benar-benar ada sebagai properti (untuk pelabelan &
    // penempatan penanda cuaca).
    for (const nama of ["Sumatera Utara", "Jawa Tengah", "Papua", "Sulawesi Selatan", "Maluku"]) {
      expect(provinsi.some((p) => p.nama === nama)).toBe(true);
    }
  });

  it("2. seluruh titik garis wilayah jatuh di dalam kanvas (proyeksi konsisten)", () => {
    expect(TINGGI).toBeGreaterThan(0);
    let diLuar = 0;
    // Toleransi 0,5 px: koordinat berkas dibulatkan ke 3 desimal, sehingga
    // titik paling timur Papua (~141,003° BT) bisa kurang dari 1 px di luar tepi.
    const toleransi = 0.5;
    for (const p of provinsi) {
      for (const ring of p.cincin) {
        for (const [lon, lat] of ring) {
          const { x, y } = proyeksi(lon, lat);
          if (x < -toleransi || x > LEBAR + toleransi || y < -toleransi || y > TINGGI + toleransi) {
            diLuar++;
          }
        }
      }
    }
    expect(diLuar).toBe(0);
    // Sudut bingkai terpetakan ke sudut kanvas: barat laut di (0,0).
    expect(proyeksi(BINGKAI.lonMin, BINGKAI.latMax)).toEqual({ x: 0, y: 0 });
    const tenggara = proyeksi(BINGKAI.lonMax, BINGKAI.latMin);
    expect(tenggara.x).toBeCloseTo(LEBAR, 5);
    expect(tenggara.y).toBeCloseTo(TINGGI, 5);
    // Pulau Indonesia bagian timur (Papua) benar-benar di kanan peta.
    expect(proyeksi(138, -4).x).toBeGreaterThan(LEBAR * 0.85);
    expect(pathSeluruhProvinsi(provinsi).startsWith("M")).toBe(true);
  });

  it("3. nama wilayah BMKG dipetakan ke provinsi (termasuk padanan umum)", () => {
    const cari = (nama: string) => cocokkanProvinsi(nama, provinsi)?.nama ?? null;
    expect(cari("Jawa Tengah")).toBe("Jawa Tengah");
    expect(cari("DKI Jakarta")).toBe("Jakarta Raya");
    expect(cari("DI Yogyakarta")).toBe("Yogyakarta");
    expect(cari("Barat Daya Sumur, Banten")).toBe("Banten");
    expect(cari("Provinsi Papua Barat")).toBe("Papua Barat");
    expect(cari("Wilayah Tak Dikenal Sama Sekali")).toBeNull();
  });
});

describe("penanda peta (gempa / cuaca / penerbangan)", () => {
  const butir: ButirBahayaMin[] = [
    {
      id: "gempa-kuat",
      jenis: "gempa",
      waktu: "2026-11-12T04:55:00.000Z",
      wilayah: "Pusat gempa di laut 24 km selatan Enggano",
      keterangan: "Magnitudo 6.2 · kedalaman 24 km",
      magnitudo: 6.2,
      koordinat: { lat: -5.56, lon: 102.24 },
    },
    {
      id: "gempa-sedang",
      jenis: "gempa",
      waktu: "2026-11-12T03:00:00.000Z",
      wilayah: "Pantai Selatan Jawa",
      keterangan: "Magnitudo 4.1",
      magnitudo: 4.1,
      koordinat: { lat: -8.2, lon: 110.1 },
    },
    {
      id: "gempa-tanpa-koordinat",
      jenis: "gempa",
      waktu: "2026-11-12T02:00:00.000Z",
      wilayah: "Tidak ada koordinat",
      keterangan: "tanpa koordinat",
    },
    {
      id: "cuaca-jateng",
      jenis: "peringatan_cuaca",
      waktu: "2026-11-14T18:00:00.000Z",
      wilayah: "Jawa Tengah",
      keterangan: "Hujan lebat disertai angin kencang",
    },
    {
      id: "cuaca-jateng-2",
      jenis: "peringatan_cuaca",
      waktu: "2026-11-14T19:00:00.000Z",
      wilayah: "Jawa Tengah",
      keterangan: "Peringatan lanjutan",
    },
    {
      id: "cuaca-aneh",
      jenis: "peringatan_cuaca",
      waktu: "2026-11-14T20:00:00.000Z",
      wilayah: "Samudra Hindia Selatan",
      keterangan: "nama wilayah tidak cocok provinsi",
    },
  ];

  it("1. gempa: hanya yang berkoordinat diplot, ukuran & warna mengikuti magnitudo", () => {
    const gempa = penandaGempa(butir);
    expect(gempa.length).toBe(2); // butir tanpa koordinat tidak dipaksa dipetakan
    expect(gempa.map((g) => g.id)).toEqual(["gempa-kuat", "gempa-sedang"]);
    expect(gempa[0]!.r).toBeGreaterThan(gempa[1]!.r);
    expect(gempa[0]!.kelas).toBe("text-red-600"); // M >= 6
    expect(gempa[1]!.kelas).toBe("text-blue-700"); // M < 5
    expect(kelasMagnitudo(5.4)).toBe("text-amber-500");
    expect(radiusMagnitudo(6.2)).toBeGreaterThan(radiusMagnitudo(4.1));
    // Rincian panel keterangan memuat wilayah, waktu, dan magnitudo apa adanya.
    const baris = gempa[0]!.baris.join(" | ");
    expect(baris).toContain("magnitudo: M 6.2");
    expect(baris).toContain("2026-11-12T04:55:00.000Z");
    expect(baris).toContain("koordinat: -5.560, 102.240");
    expect(gempa.every((g) => !diLuarBingkai(g))).toBe(true);
  });

  it("2. cuaca: satu penanda per provinsi di pusat provinsi; wilayah tak cocok dilaporkan", () => {
    const cuaca = penandaCuaca(butir, provinsi);
    expect(cuaca.penanda.length).toBe(1); // dua peringatan Jawa Tengah → satu penanda
    expect(cuaca.penanda[0]!.judul).toContain("Jawa Tengah");
    expect(cuaca.penanda[0]!.baris.join(" ")).toContain("jumlah peringatan: 2");
    expect(cuaca.penanda[0]!.baris.join(" ")).toContain("posisi: perkiraan (pusat provinsi)");
    expect(cuaca.takDitempatkan.map((b) => b.id)).toEqual(["cuaca-aneh"]);

    // Penanda berada tepat di pusat provinsi pada kanvas.
    const jateng = provinsi.find((p) => p.nama === "Jawa Tengah")!;
    const harapan = proyeksi(jateng.pusat![0], jateng.pusat![1]);
    expect(cuaca.penanda[0]!.x).toBeCloseTo(harapan.x, 6);
    expect(cuaca.penanda[0]!.y).toBeCloseTo(harapan.y, 6);
  });

  it("3. penerbangan: titik di luar bingkai dibuang, rotasi hanya bila ada arah", () => {
    const pesawat = [
      { hex: "8a0001", callsign: "GIA123", lat: -6.1, lon: 106.9, alt_ft: 35000, kecepatan_kt: 450 },
      { hex: "8a0002", callsign: null, lat: -6.2, lon: 106.8, alt_ft: null, kecepatan_kt: null },
      { hex: "8a0003", callsign: "LUAR", lat: 22.0, lon: 60.0, alt_ft: 30000, kecepatan_kt: 400 },
      { hex: "8a0004", callsign: "ARAH", lat: -7.0, lon: 110.0, alt_ft: 30000, kecepatan_kt: 400, arah: 275 },
    ];
    const penanda = penandaPesawat(pesawat);
    expect(penanda.map((p) => p.id)).toEqual(["8a0001", "8a0002", "8a0004"]);
    expect(penanda[0]!.judul).toBe("GIA123");
    expect(penanda[1]!.judul).toBe("8A0002"); // fallback hex huruf besar
    expect(penanda[0]!.baris.join(" ")).toContain("ketinggian: 35000 ft");
    expect(penanda[1]!.baris.join(" ")).toContain("kecepatan: tidak disebutkan");
    expect(penanda[0]!.arah).toBeUndefined();
    expect(penanda[2]!.arah).toBe(275);
  });
});

describe("PetaKonteks (render tanpa jaringan)", () => {
  const kosong = { provinsi: [], memuatGaris: false };

  it("1. menampilkan saklar tiga lapisan, legenda, dan label pulau besar", () => {
    const html = render(
      <PetaKonteks
        butir={[
          {
            id: "g1",
            jenis: "gempa",
            waktu: "2026-11-12T04:55:00.000Z",
            wilayah: "Pantai Selatan Jawa",
            keterangan: "Magnitudo 4.1",
            magnitudo: 4.1,
            koordinat: { lat: -8.2, lon: 110.1 },
          },
        ]}
        pesawat={[
          { hex: "8a0001", callsign: "GIA123", lat: -6.1, lon: 106.9, alt_ft: 35000, kecepatan_kt: 450 },
        ]}
        {...kosong}
        provinsi={provinsi}
        sumber="BMKG"
        diambilPada="2026-11-12T05:07:00.000Z"
      />,
    );
    expect(html).toContain("Peta bahaya");
    // Saklar lapisan (aria-pressed) dan legenda kelas magnitudo.
    expect(html).toContain('aria-label="saklar lapisan peta"');
    expect(html).toContain("gempa M &lt; 5");
    expect(html).toContain("gempa M 5–5,9");
    expect(html).toContain("gempa M ≥ 6");
    expect(html).toContain("peringatan cuaca");
    expect(html).toContain("penerbangan");
    // Label pulau besar supaya wilayah jelas.
    for (const pulau of ["Sumatera", "Jawa", "Kalimantan", "Sulawesi", "Papua"]) {
      expect(html).toContain(`>${pulau}<`);
    }
    // Penanda gempa & penerbangan punya label keterangan yang bisa diklik.
    expect(html).toContain('aria-label="Gempa M 4.1 · Pantai Selatan Jawa"');
    expect(html).toContain('aria-label="GIA123"');
    // Provenans bahaya diteruskan apa adanya.
    expect(html).toContain("BMKG");
    expect(html).toContain("2026-11-12T05:07:00.000Z");
    // Garis wilayah tergambar (path berisi, bukan peta kosong).
    expect(html).toMatch(/<path d="M\d/);
  });

  it("2. data kosong → peta menuliskan 'tidak ada data aktif', bukan peta tanpa penjelasan", () => {
    const html = render(<PetaKonteks butir={[]} pesawat={[]} {...kosong} />);
    expect(html).toContain("tidak ada data aktif");
    expect(html).toContain("gempa berkoordinat: 0");
  });

  it("3. lapisan yang datanya kosong tidak menghasilkan penanda jenis itu", () => {
    const hanyaGempa = render(
      <PetaKonteks
        butir={[
          {
            id: "g1",
            jenis: "gempa",
            waktu: "2026-11-12T04:55:00.000Z",
            wilayah: "Pantai Selatan Jawa",
            keterangan: "Magnitudo 4.1",
            magnitudo: 4.1,
            koordinat: { lat: -8.2, lon: 110.1 },
          },
        ]}
        pesawat={[]}
        {...kosong}
      />,
    );
    expect(hanyaGempa).toContain('aria-label="Gempa M 4.1 · Pantai Selatan Jawa"');
    expect(hanyaGempa).not.toContain("aria-label=\"GIA123\"");
    // Tanpa garis wilayah, catatan jujur muncul dan tidak ada klaim penempatan cuaca.
    expect(hanyaGempa).toContain("garis wilayah belum dimuat");
  });
});

describe("tata letak Konteks Situasi (dashboard operasional)", () => {
  const bahaya = {
    sumber: "BMKG — gempa terkini & peringatan cuaca",
    diambil_pada: "2026-11-12T05:07:00.000Z",
    butir: [
      {
        id: "g1",
        jenis: "gempa" as const,
        waktu: "2026-11-12T04:55:00.000Z",
        wilayah: "Pantai Selatan Jawa",
        keterangan: "Magnitudo 5.4 · kedalaman 10 km",
        magnitudo: 5.4,
        koordinat: { lat: -8.2, lon: 110.1 },
      },
    ],
    keterbatasan: ["peringatan cuaca BMKG: hanya sebagian wilayah terdeteksi"],
  };
  const ringkasan = {
    dihitung_pada: "2026-11-12T05:08:00.000Z",
    sumber: "BMKG — gempa terkini & peringatan cuaca",
    diambil_pada: "2026-11-12T05:07:00.000Z",
    gempa_m5_24jam: 3,
    peringatan_aktif: 2,
    terbaru: {
      wilayah: "Pantai Selatan Jawa",
      keterangan: "Magnitudo 5.4 · kedalaman 10 km",
      waktu: "2026-11-12T04:55:00.000Z",
    },
    keterbatasan: ["gempa hanya dihitung bila magnitudo >= 5"],
    bukti: { skema: "ar.evidence/1", sha256: "9f2a1c4b7e8d0a3f5c6b9e2d1a4f7c8b0e3d6a9f2c5b8e1d4a7f0c3b6e9d2a5f" },
  };
  const berita = {
    diambil_pada: "2026-11-12T05:06:00.000Z",
    butir: [
      {
        id: "resmi-1",
        judul: "BMKG: peringatan dini cuaca ekstrem",
        tautan: "https://example.go.id/peringatan",
        sumber: "BMKG (Kanal Resmi)",
        kategori: "kanal_resmi" as const,
        topik: "bahaya",
        terbit_pada: "2026-11-12T04:30:00.000Z",
        ringkasan: null,
      },
      {
        id: "media-1",
        judul: "Banjir merendam jalan nasional",
        tautan: "https://example.com/banjir",
        sumber: "Republika",
        kategori: "media" as const,
        topik: "bahaya",
        terbit_pada: null,
        ringkasan: null,
      },
    ],
    keterbatasan: ["parser minimal buatan sendiri: hanya RSS 2.0 & Atom dasar"],
  };

  it("1. kepala halaman: chip ringkasan dengan sumber dan waktu ambil, peta dominan, kolom panel", () => {
    const html = render(
      <KonteksSituasiView
        bahaya={bahaya}
        ringkasan={ringkasan}
        berita={berita}
        provinsi={provinsi}
        penerbangan={{
          sumber: "ADS-B komunitas (adsb.lol) — penerbangan sipil",
          diambil_pada: "2026-11-12T05:09:00.000Z",
          jumlah: 20,
          disaring: 1,
          pesawat: [],
          keterbatasan: [],
        }}
      />,
    );
    // Chip: label + angka + provenance per chip.
    for (const label of ["peringatan aktif", "gempa M ≥ 5 (24 jam)", "penerbangan aktif", "feed berita"]) {
      expect(html).toContain(label);
    }
    expect(html.match(/waktu ambil/g)?.length ?? 0).toBeGreaterThanOrEqual(4);
    expect(html).toContain(">3<");
    expect(html).toContain(">2<");
    expect(html).toContain(">20<");
    // Peta dominan (8 kolom) & kolom kanan (4 kolom).
    expect(html).toContain("lg:col-span-8");
    expect(html).toContain("lg:col-span-4");
    // Panel kanan: Berita (dikelompokkan) + Digest.
    expect(html).toContain("Kanal resmi");
    expect(html).toContain("Media");
    expect(html).toContain("BMKG: peringatan dini cuaca ekstrem");
    expect(html).toContain("Digest situasi");
    expect(html).toContain("Susun sekarang");
    // Berita tanpa tanggal terbit ditandai jujur, bukan tanggal palsu.
    expect(html).toContain("waktu terbit tidak disebutkan");
    // Satu baris keterbatasan bergaya tenang (tanpa kotak peringatan amber).
    expect(html).toContain("keterbatasan");
    expect(html).not.toContain("border-amber");
    // Responsif: peta di atas, panel menumpuk di bawah pada layar sempit.
    expect(html).toContain("lg:grid-cols-12");
  });

  it("2. tanpa data berita → panel Berita jujur (tidak dikarang)", () => {
    const html = render(<KonteksSituasiView bahaya={bahaya} ringkasan={ringkasan} berita={null} />);
    expect(html).toContain("memuat…");
    expect(html).toContain('>—<'); // chip kosong tidak mengarang angka
  });
});
