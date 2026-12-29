#!/usr/bin/env python3
"""
Sinkronisasi data ekonomi dari Web API BPS LANGSUNG → PostgreSQL (MIH).

PARSER v2 — sesuai hasil verifikasi: 8 var (286, 543, 2824, 2207, 7, 192, 621, 141)
100% tersedia di BPS TANPA mengirim filter turvar/turth.

Cara kerja:
  1. GET /v1/api/list/model/data/domain/0000/var/{var_id}/th/{th_id}/key/{key}
     TANPA parameter turvar/turth.
  2. Loop kombinasi json.vervar × json.turvar × json.tahun × json.turtahun
     langsung dari respons. Kunci datacontent = {vervar}{var}{turvar}{tahun}{turtahun}
     (untuk var tanpa rincian, BPS mengembalikan val=0 dan angka 0 itu ikut ke key).
  3. Nama wilayah: tag HTML dibuang (mis. "<b>ACEH</b>" pada var 2824, 7, 621).
  4. Tampilan/total: pilih turvar & turth yang benar per indikator (lihat PILIH).
  5. Baris total provinsi (kode berakhiran "00") dipisahkan agar tidak
     mengacaukan rata-rata & skala warna peta.

Sifat: IDEMPOTEN (UPSERT). Kunci API dari ~/.bps-api-key / BPS_API_KEY.
"""

import argparse
import json
import os
import re
import sys
import time
import urllib.request
from datetime import datetime, timezone

BASIS = "https://webapi.bps.go.id"
DOMAIN_PUSAT = "0000"
TIMEOUT = 120
JEDA = 0.8

# ── Katalog indikator ─────────────────────────────────────────────────────
# pilih: turvar & turth yang dipakai untuk tampilan/total
#   None = pakai yang pertama tersedia
KATALOG = {
    # PDRB triwulanan (rincian 17 lapangan usaha)
    "pdrb_triwulanan_adhb": dict(
        var=2268, level="prov", kategori="pdrb", satuan="Miliar Rupiah",
        label="PDRB Triwulanan ADHB (17 Lapangan Usaha)", pilih_turvar=None),
    "pdrb_triwulanan_adhk": dict(
        var=2267, level="prov", kategori="pdrb", satuan="Miliar Rupiah",
        label="PDRB Triwulanan ADHK 2010 (17 Lapangan Usaha)", pilih_turvar=None),
    "pdrb_triwulanan_adhb_kab": dict(
        var=2776, level="kab", kategori="pdrb", satuan="Miliar Rupiah",
        label="PDRB Triwulanan ADHB Kab/Kota", pilih_turvar=None),
    "pdrb_triwulanan_adhk_kab": dict(
        var=2775, level="kab", kategori="pdrb", satuan="Miliar Rupiah",
        label="PDRB Triwulanan ADHK 2010 Kab/Kota", pilih_turvar=None),

    # 8 var hasil verifikasi — TANPA filter turvar/turth
    "pdrb_tahunan_prov": dict(
        var=286, level="prov", kategori="pdrb", satuan="Miliar Rupiah",
        label="PDRB Tahunan ADHB (Provinsi)",
        # turvar 530 = ADHB, 531 = ADHK; turth 0 = total tahunan
        pilih_turvar=[530], pilih_turth=[0]),
    "pdrb_tahunan_adhk_prov": dict(
        var=286, level="prov", kategori="pdrb", satuan="Miliar Rupiah",
        label="PDRB Tahunan ADHK (Provinsi)",
        pilih_turvar=[531], pilih_turth=[0]),
    "tpt_prov": dict(
        var=543, level="prov", kategori="ketenagakerjaan", satuan="Persen",
        label="Tingkat Pengangguran Terbuka (Provinsi)",
        pilih_turvar=[0], pilih_turth=[189, 190]),
    "tpt_kab": dict(
        var=2824, level="kab", kategori="ketenagakerjaan", satuan="Persen",
        label="Tingkat Pengangguran Terbuka (Kab/Kota)",
        pilih_turvar=[585], pilih_turth=[0], buang_total=True),
    "ipm_prov": dict(
        var=2207, level="prov", kategori="ipm", satuan="Indeks",
        label="Indeks Pembangunan Manusia (Provinsi)",
        pilih_turvar=[0], pilih_turth=[0]),
    "ipm_kab": dict(
        var=7, level="kab", kategori="ipm", satuan="Indeks",
        label="Indeks Pembangunan Manusia (Kab/Kota)",
        pilih_turvar=[0], pilih_turth=[0], buang_total=True),
    "kemiskinan_p0_prov": dict(
        var=192, level="prov", kategori="kemiskinan", satuan="Persen",
        label="Persentase Penduduk Miskin (P0) — Provinsi",
        pilih_turvar=[434], pilih_turth=[61, 62]),
    "kemiskinan_p0_kab": dict(
        var=621, level="kab", kategori="kemiskinan", satuan="Persen",
        label="Persentase Penduduk Miskin (P0) — Kab/Kota",
        pilih_turvar=[0], pilih_turth=[0], buang_total=True),
    "kepadatan_prov": dict(
        var=141, level="prov", kategori="kependudukan", satuan="Jiwa/km²",
        label="Kepadatan Penduduk (Provinsi)",
        pilih_turvar=[0], pilih_turth=[0]),

    # tambahan
    "inflasi_yoy_prov": dict(
        var=2263, level="prov", kategori="inflasi", satuan="Persen",
        label="Inflasi Year-on-Year (Provinsi)", pilih_turvar=[0]),
    "inflasi_yoy_kab": dict(
        var=2249, level="kab", kategori="inflasi", satuan="Persen",
        label="Inflasi Year-on-Year (Kab/Kota)", pilih_turvar=[0], buang_total=True),
    "gini_rasio_prov": dict(
        var=98, level="prov", kategori="kemiskinan", satuan="Indeks",
        label="Gini Rasio (Provinsi)", pilih_turvar=None),
    "penduduk_prov": dict(
        var=2781, level="prov", kategori="kependudukan", satuan="Jiwa",
        label="Jumlah Penduduk (Provinsi)",
        # terverifikasi: turvar 583 Laki-Laki / 584 Perempuan / 585 Jumlah, turth 0
        pilih_turvar=[585], pilih_turth=[0]),
}

# 17 lapangan usaha + TOTAL (turvar BPS)
SEKTOR = [
    (2005, "A", "Pertanian, Kehutanan dan Perikanan"),
    (2006, "B", "Pertambangan dan Penggalian"),
    (2007, "C", "Industri Pengolahan"),
    (2008, "D", "Pengadaan Listrik dan Gas"),
    (2009, "E", "Pengadaan Air, Pengelolaan Sampah, Limbah dan Daur Ulang"),
    (2010, "F", "Konstruksi"),
    (2011, "G", "Perdagangan Besar dan Eceran, Reparasi Mobil dan Sepeda Motor"),
    (2012, "H", "Transportasi dan Pergudangan"),
    (2013, "I", "Penyediaan Akomodasi dan Makan Minum"),
    (2014, "J", "Informasi dan Komunikasi"),
    (2015, "K", "Jasa Keuangan dan Asuransi"),
    (2016, "L", "Real Estate"),
    (2017, "M,N", "Jasa Perusahaan"),
    (2018, "O", "Administrasi Pemerintahan, Pertahanan dan Jaminan Sosial Wajib"),
    (2019, "P", "Jasa Pendidikan"),
    (2020, "Q", "Jasa Kesehatan dan Kegiatan Sosial"),
    (2021, "R,S,T,U", "Jasa Lainnya"),
    (2022, "TOTAL", "TOTAL PDRB"),
]

TRIWULAN = {0: "Tahunan", 31: "Triwulan I", 32: "Triwulan II",
            33: "Triwulan III", 34: "Triwulan IV", 35: "Tahunan"}
BULAN = {1: "Januari", 2: "Februari", 3: "Maret", 4: "April", 5: "Mei", 6: "Juni",
         7: "Juli", 8: "Agustus", 9: "September", 10: "Oktober", 11: "November",
         12: "Desember"}


# nama provinsi BPS → nama pada berkas peta (provinsi-38.geojson)
# supaya pencocokan peta tidak bergantung pada string mentah
NAMA_PROV_PETA = {
    "DI YOGYAKARTA": "Daerah Istimewa Yogyakarta",
    "D.I. YOGYAKARTA": "Daerah Istimewa Yogyakarta",
    "KEP. RIAU": "Kepulauan Riau",
    "KEPULAUAN RIAU": "Kepulauan Riau",
    "KEP. BANGKA BELITUNG": "Kepulauan Bangka Belitung",
    "KEPULAUAN BANGKA BELITUNG": "Kepulauan Bangka Belitung",
    "DKI JAKARTA": "DKI Jakarta",
    "PAPUA BARAT DAYA": "Papua Barat Daya",
}


def samakan_nama_prov(nama: str, kode: str) -> str:
    """samakan nama provinsi dengan berkas peta (kode 4 digit berakhiran 00)."""
    if len(kode) == 4 and kode.endswith("00"):
        return NAMA_PROV_PETA.get(nama.upper().strip(), nama)
    return nama


def bersih_nama(nama: str) -> str:
    """
    Bersihkan label wilayah BPS:
      • buang tag HTML (mis. '<b>ACEH</b>')
      • buang prefix jenis wilayah: 'PROV ', 'PROVINSI ', 'KAB ', 'KABUPATEN ', 'KOTA '
      • rapikan spasi & ubah ke Title Case agar cocok dengan peta
    """
    t = re.sub(r"<[^>]*>", "", nama or "")
    t = re.sub(r"\s+", " ", t).strip()
    t = re.sub(r"^(PROVINSI|PROV|KABUPATEN|KAB|KODYA|KOTA)\s+", "", t, flags=re.I)
    t = re.sub(r"\s+(PROVINSI|PROV)$", "", t, flags=re.I)
    # Title Case: 'DKI JAKARTA' → 'DKI Jakarta', 'JAWA TENGAH' → 'Jawa Tengah'
    if t.isupper():
        t = t.title()
    # perbaiki singkatan yang rusak oleh title(): 'Dki' → 'DKI', 'Di ' → 'DI '
    t = re.sub(r"\bDki\b", "DKI", t)
    t = re.sub(r"\bDi\b", "DI", t)
    return t.strip()


def kunci_api() -> str:
    k = os.environ.get("BPS_API_KEY", "").strip()
    if k:
        return k
    for p in (os.path.expanduser("~/.bps-api-key"), "/home/hrmaulana/.bps-api-key"):
        if os.path.exists(p):
            v = open(p).read().strip()
            if v:
                return v
    sys.exit("Kunci API BPS tidak ditemukan (BPS_API_KEY / ~/.bps-api-key)")


def ambil(jalur: str) -> dict:
    req = urllib.request.Request(f"{BASIS}{jalur}",
                                 headers={"User-Agent": "MIH-BPS-Sync/2.0"})
    with urllib.request.urlopen(req, timeout=TIMEOUT) as r:
        return json.loads(r.read().decode())


def hit(kunci: str, var: int, th: str) -> dict:
    """POIN 1: hit TANPA filter turvar/turth."""
    d = ambil(f"/v1/api/list/model/data/domain/{DOMAIN_PUSAT}/var/{var}/th/{th}/key/{kunci}")
    if d.get("status") != "OK":
        raise RuntimeError(f"BPS status={d.get('status')}")
    if d.get("data-availability") != "available":
        raise RuntimeError(f"data-availability={d.get('data-availability')}")
    return d


def daftar(blok) -> list:
    """ubah blok vervar/turvar/tahun/turtahun → [{val, label}] dengan val=str."""
    out = []
    for x in blok or []:
        if not isinstance(x, dict):
            continue
        v = x.get("val")
        if v is None:
            continue
        out.append({"val": str(v), "label": bersih_nama(x.get("label") or "")})
    return out


def urai(d: dict, var: int) -> list:
    """
    POIN 2: loop kombinasi vervar × turvar × tahun × turtahun langsung dari
    respons, lalu bentuk kunci datacontent = {vervar}{var}{turvar}{tahun}{turtahun}.
    """
    dc = d.get("datacontent") or {}
    if not dc:
        return []
    var_s = str(var)
    vervar = daftar(d.get("vervar"))
    turvar = daftar(d.get("turvar"))
    tahun = daftar(d.get("tahun"))
    turtahun = daftar(d.get("turtahun"))

    # bila blok rincian kosong → BPS memakai val "0" di dalam kunci
    if not turvar:
        turvar = [{"val": "0", "label": ""}]
    if not turtahun:
        turtahun = [{"val": "0", "label": ""}]

    hasil = []
    for v in vervar:
        for tv in turvar:
            for th in tahun:
                for tt in turtahun:
                    k = f"{v['val']}{var_s}{tv['val']}{th['val']}{tt['val']}"
                    nilai = dc.get(k)
                    if nilai is None:
                        continue
                    try:
                        angka = float(nilai)
                    except (TypeError, ValueError):
                        continue
                    try:
                        thn = 1900 + int(th["val"])
                    except ValueError:
                        thn = int(th["val"]) if th["val"].isdigit() else 0
                    try:
                        ttn = int(tt["val"])
                    except ValueError:
                        ttn = 0
                    try:
                        tvn = int(tv["val"])
                    except ValueError:
                        tvn = 0
                    nw = normalisasi_wilayah(v["val"], v["label"])
                    if not nw["nasional"]:
                        nw["name"] = samakan_nama_prov(nw["name"], nw["code"])
                    # kode sah: 2 digit, 4 digit, atau 9999 (nasional)
                    if not (nw["code"].isdigit() and
                            (len(nw["code"]) in (2, 4) or nw["code"] == "9999")):
                        continue          # kode tidak sah (mis. '100') → buang
                    # total nasional (9999) TETAP disimpan sebagai BENCHMARK;
                    # backend yang memisahkannya dari peta/ranking/KPI
                    hasil.append({
                        "region_code": "9999" if nw["nasional"] else nw["code"],
                        "nama_wilayah": "INDONESIA" if nw["nasional"] else nw["name"],
                        "province_code": nw["province_code"],
                        "baris_prov": nw["baris_prov"],
                        "nasional": nw["nasional"],
                        "turvar": tvn,
                        "sector_id": tvn,
                        "year": thn,
                        "quarter_id": ttn,
                        "value": angka,
                    })
    return hasil


def normalisasi_wilayah(val, label) -> dict:
    """
    Normalisasi kode & nama wilayah BPS (arahan: normalizeRegion).

    Masalah yang diselesaikan:
      • panjang kode tidak konsisten — var 2268 pakai 2 digit (11, 64),
        var 286/192/543/2207/141 pakai 4 digit (1100, 6400)
      • baris total nasional (9999 / INDONESIA) ikut masuk
      • baris provinsi (kode berakhiran 00) ikut di tabel kab/kota
      • label mengandung tag HTML (<b>ACEH</b>), kapital/spasi tidak seragam

    Hasil: code SELALU 4 digit ('11' → '1100') sehingga bisa langsung
    di-JOIN ke peta maupun tabel lain.
    """
    raw = str(val).strip()
    nama = bersih_nama(label)
    nasional = raw == "9999" or nama.upper() == "INDONESIA"
    if raw.isdigit() and len(raw) == 2:
        code = raw + "00"
    else:
        code = raw
    prov = code[:2]
    baris_prov = (not nasional) and code.endswith("00") and len(code) == 4
    return {"code": code, "province_code": prov, "name": nama,
            "nasional": nasional, "baris_prov": baris_prov}


def baris_agregat(region_code: str, nama: str) -> bool:
    """
    baris agregat yang TIDAK boleh masuk peta/ranking/KPI:
      - total nasional: kode '9999' atau label 'INDONESIA'
      - total provinsi pada tabel kab/kota: kode berakhiran '00' (mis. 1100 ACEH)
    """
    kode = (region_code or "").strip()
    nm = (nama or "").strip().upper()
    if kode == "9999" or nm == "INDONESIA":
        return True
    if len(kode) == 4 and kode.endswith("00"):
        return True
    return False


def jenis_level(kode: str) -> str:
    """provinsi: 2/4 digit berakhiran '00' · nasional: 9999 · lainnya: kab."""
    if kode == "9999":
        return "nasional"
    return "prov" if len(kode) == 2 or kode.endswith("00") else "kab"


# ── basis data ────────────────────────────────────────────────────────────
def _deteksi_host_db() -> str:
    """Cari IP container DB otomatis (IP berubah setelah container dibuat ulang)."""
    import subprocess
    for nama in ("mih-db-1", "mih-dev-db"):
        try:
            out = subprocess.run(
                ["docker", "inspect", nama, "--format",
                 "{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}"],
                capture_output=True, text=True, timeout=10)
            ip = (out.stdout or "").strip()
            if ip:
                return ip
        except Exception:
            continue
    return "127.0.0.1"


def sambung():
    import psycopg2
    return psycopg2.connect(
        host=os.environ.get("MIH_DB_HOST") or _deteksi_host_db(),
        port=int(os.environ.get("MIH_DB_PORT", "5432")),
        dbname=os.environ.get("MIH_DB_NAME", "mih"),
        user=os.environ.get("MIH_DB_USER", "mih"),
        password=os.environ.get("MIH_DB_PASS", "mih"),
        connect_timeout=15)


def simpan_master(cur, wilayah: list) -> int:
    """
    Simpan wilayah. PENTING: nama hanya diperbarui bila level-nya SAMA —
    supaya var dengan kode tidak standar (mis. inflasi kab memakai 1-3 digit)
    tidak menimpa nama provinsi yang sudah benar.
    """
    n = 0
    for w in wilayah:
        kode = w["region_code"]
        lvl = jenis_level(kode)
        cur.execute(
            """INSERT INTO bps_regions (code, province_code, name, level)
               VALUES (%s, %s, %s, %s)
               ON CONFLICT (code) DO UPDATE
                 SET name = CASE WHEN bps_regions.level = EXCLUDED.level
                                 THEN EXCLUDED.name ELSE bps_regions.name END,
                     level = CASE WHEN bps_regions.level = 'prov' THEN 'prov'
                                  ELSE EXCLUDED.level END,
                     province_code = bps_regions.province_code,
                     updated_at = NOW()""",
            (kode, w.get("province_code", kode[:2]), w["nama_wilayah"], lvl))
        n += 1
    return n


def simpan_sektor(cur):
    for sid, kode, label in SEKTOR:
        cur.execute(
            """INSERT INTO bps_sectors (sector_id, code, label, urut)
               VALUES (%s, %s, %s, %s)
               ON CONFLICT (sector_id) DO UPDATE
                 SET code = EXCLUDED.code, label = EXCLUDED.label, urut = EXCLUDED.urut""",
            (sid, kode, label, sid))
    cur.execute("INSERT INTO bps_sectors (sector_id, code, label, urut) "
                "VALUES (0, '', 'Bukan sektor', 0) ON CONFLICT (sector_id) DO NOTHING")


def simpan_metrik(cur, kode: str, c: dict):
    cur.execute(
        """INSERT INTO bps_metrics (var_id, kategori, kode, label, satuan, price_base, level)
           VALUES (%s, %s, %s, %s, %s, %s, %s)
           ON CONFLICT (var_id) DO UPDATE
             SET kategori = EXCLUDED.kategori, kode = EXCLUDED.kode,
                 label = EXCLUDED.label, satuan = EXCLUDED.satuan, level = EXCLUDED.level""",
        (c["var"], c["kategori"], kode, c["label"], c["satuan"], None, c["level"]))


def simpan_nilai(cur, var: int, baris: list) -> int:
    n = 0
    for b in baris:
        cur.execute(
            """INSERT INTO bps_values (var_id, region_code, sector_id, year, quarter_id, value)
               VALUES (%s, %s, %s, %s, %s, %s)
               ON CONFLICT (var_id, region_code, sector_id, year, quarter_id)
               DO UPDATE SET value = EXCLUDED.value, fetched_at = NOW()""",
            (var, b["region_code"], b["sector_id"], b["year"], b["quarter_id"], b["value"]))
        n += 1
    return n


def catat(cur, var, level, status, baris, pesan, mulai):
    cur.execute(
        """INSERT INTO bps_sync_runs (var_id, level, status, rows_upserted, pesan,
                                      started_at, finished_at)
           VALUES (%s, %s, %s, %s, %s, %s, NOW())""",
        (var, level, status, baris, pesan, mulai))


def pilih_baris(baris: list, c: dict) -> list:
    """
    POIN 4: pilih turvar & turth untuk tampilan/total.
    Bila pilih_turvar/pilih_turth tidak diset → pakai semua (rincian lengkap).
    """
    tv = c.get("pilih_turvar")
    tt = c.get("pilih_turth")
    out = baris
    if tv is not None:
        out = [b for b in out if b["turvar"] in tv]
    if tt is not None:
        out = [b for b in out if b["quarter_id"] in tt]
    return out


def main():
    ap = argparse.ArgumentParser(description="Sinkronisasi BPS → PostgreSQL (parser v2)")
    ap.add_argument("--var", default="all", help="kode indikator atau 'all'")
    ap.add_argument("--th", default="126", help="ID tahun; boleh '124;125;126'")
    ap.add_argument("--kering", action="store_true", help="uji tanpa menyimpan")
    ap.add_argument("--rincian", action="store_true",
                    help="pakai SEMUA turvar (rincian lengkap), bukan hanya pilihan tampilan")
    a = ap.parse_args()

    kunci = kunci_api()
    daftar_ind = list(KATALOG.items()) if a.var == "all" else [(a.var, KATALOG[a.var])]

    print("=== Sinkronisasi BPS → PostgreSQL (parser v2) ===")
    print(f"  indikator: {', '.join(k for k, _ in daftar_ind)}")
    print(f"  tahun    : {a.th}")
    print(f"  mode     : {'UJI' if a.kering else 'SIMPAN'}"
          f"{' + rincian lengkap' if a.rincian else ''}")
    print()

    cur = conn = None
    if not a.kering:
        conn = sambung()
        cur = conn.cursor()

    ringkas = []
    for kode, c in daftar_ind:
        var = int(c["var"])
        mulai = datetime.now(timezone.utc)
        try:
            d = hit(kunci, var, a.th)
            semua = urai(d, var)
            if not semua:
                raise RuntimeError("tidak ada nilai pada respons")

            # PERBAIKAN 1: baris agregat (9999 INDONESIA / kode berakhiran '00')
            # disimpan sebagai referensi saja — TIDAK masuk peta/ranking/KPI
            # baris provinsi (kode xx00) HANYA ikut pada indikator level provinsi;
            # pada tabel kab/kota baris itu dibuang (agregat)
            # nasional (9999) selalu dipisah — dipakai badge & garis tren
            nasional = [b for b in semua if b.get("nasional")]
            tanpa_nas = [b for b in semua if not b.get("nasional")]
            if c["level"] == "kab":
                inti = [b for b in tanpa_nas if not b["baris_prov"]]
                agregat = [b for b in tanpa_nas if b["baris_prov"]]
            else:
                inti = tanpa_nas
                agregat = []
            if nasional:
                print(f"      · {len(nasional)} baris NASIONAL disimpan sebagai benchmark")
            if agregat:
                print(f"      · {len(agregat)} baris agregat dipisahkan "
                      f"(mis. {agregat[0]['region_code']} {agregat[0]['nama_wilayah']})")

            # POIN 4: pilih turvar/turth untuk tampilan
            if not a.rincian:
                inti = pilih_baris(inti, c)

            n_wil = len({b["region_code"] for b in inti})
            n_th = len({b["year"] for b in inti})
            print(f"  [{kode}] var={var} → {len(semua)} nilai mentah · "
                  f"{len(inti)} dipakai · {n_wil} wilayah · {n_th} tahun")

            if not a.kering:
                simpan_sektor(cur)
                simpan_metrik(cur, kode, c)
                simpan_master(cur, inti + nasional)
                n = simpan_nilai(cur, var, inti + nasional)
                catat(cur, var, c["level"], "ok", n, None, mulai)
                conn.commit()
                print(f"      ✓ tersimpan: {n} baris")
            ringkas.append((kode, n_wil, len(inti)))
        except Exception as e:
            pesan = f"{type(e).__name__}: {str(e)[:150]}"
            print(f"      ✗ {pesan}")
            if not a.kering:
                conn.rollback()
                catat(cur, var, c["level"], "gagal", 0, pesan, mulai)
                conn.commit()
            ringkas.append((kode, 0, 0))
        time.sleep(JEDA)

    if cur:
        cur.close()
        conn.close()

    print()
    print("=== RINGKASAN ===")
    for kode, nw, nb in ringkas:
        print(f"  {kode:26s} {nw:>4} wilayah {nb:>8} nilai")


if __name__ == "__main__":
    main()
