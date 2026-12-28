#!/usr/bin/env python3
"""
Sinkronisasi data ekonomi dari Web API BPS LANGSUNG → PostgreSQL (MIH).

Mengikuti pola dokumentasi paket "API BPS":
  Scheduled Sync → PostgreSQL  (dashboard 100% membaca dari basis data)

Keunggulan vs perantara MCP:
  • 1 permintaan = SEMUA wilayah × SEMUA sektor (bukan 1 wilayah/permintaan)
  • tanpa kuota harian, tanpa pembatasan laju
  • mencakup 38 provinsi (termasuk provinsi hasil pemekaran Papua)

Sifat: IDEMPOTEN — aman dijalankan berulang (UPSERT, bukan hapus-lalu-isi).
Kunci API dibaca dari berkas ~/.bps-api-key atau variabel lingkungan BPS_API_KEY
(tidak pernah ditulis ke log maupun output).
"""

import argparse
import json
import os
import sys
import time
import urllib.parse
import urllib.request
from datetime import datetime, timezone

BASIS = "https://webapi.bps.go.id"
DOMAIN_PUSAT = "0000"          # domain "0000" = seluruh wilayah dalam satu permintaan
TIMEOUT = 120
JEDA = 1.0                     # jeda antar permintaan (sopan terhadap penyedia)

# ── Wilayah & sektor (dari katalog paket API BPS) ──────────────────────────
VARS = {
    "pdrb_triwulanan_adhb": dict(var=2268, level="prov", kategori="pdrb",
                                 label="PDRB Triwulanan ADHB (17 Lapangan Usaha)",
                                 satuan="Miliar Rupiah", price_base="adhb"),
    "pdrb_triwulanan_adhk": dict(var=2267, level="prov", kategori="pdrb",
                                 label="PDRB Triwulanan ADHK 2010 (17 Lapangan Usaha)",
                                 satuan="Miliar Rupiah", price_base="adhk"),
    "pdrb_triwulanan_adhb_kab": dict(var=2776, level="kab", kategori="pdrb",
                                     label="PDRB Triwulanan ADHB Kab/Kota (17 Lapangan Usaha)",
                                     satuan="Miliar Rupiah", price_base="adhb"),
    "pdrb_triwulanan_adhk_kab": dict(var=2775, level="kab", kategori="pdrb",
                                     label="PDRB Triwulanan ADHK 2010 Kab/Kota (17 Lapangan Usaha)",
                                     satuan="Miliar Rupiah", price_base="adhk"),
}

# indikator tambahan sesuai ketersediaan BPS (dicek dari daftar tahun)
VARS_TAMBAHAN = {
    # PDRB tahunan provinsi (2010-2025)
    "pdrb_tahunan_adhb_prov": dict(var=286, level="prov", kategori="pdrb",
                                   label="PDRB Tahunan ADHB (Provinsi)", satuan="Miliar Rupiah"),
    # Gini rasio provinsi (2002-2026)
    "gini_rasio_prov": dict(var=98, level="prov", kategori="kemiskinan",
                            label="Gini Rasio (Provinsi)", satuan="Indeks"),
    # inflasi bulanan (2024-2026)
    "inflasi_mtm_prov": dict(var=2262, level="prov", kategori="inflasi",
                             label="Inflasi Month-to-Month (Provinsi)", satuan="Persen"),
    "inflasi_yoy_kab": dict(var=2249, level="kab", kategori="inflasi",
                            label="Inflasi Year-on-Year (Kab/Kota)", satuan="Persen"),
    # ketenagakerjaan kabupaten (2017-2025)
    "tpt_kab": dict(var=2824, level="kab", kategori="ketenagakerjaan",
                    label="Tingkat Pengangguran Terbuka (Kab/Kota)", satuan="Persen"),
    # kependudukan provinsi
    "penduduk_prov": dict(var=2781, level="prov", kategori="kependudukan",
                          label="Jumlah Penduduk (Provinsi)", satuan="Jiwa"),
    "kepadatan_prov": dict(var=141, level="prov", kategori="kependudukan",
                           label="Kepadatan Penduduk (Provinsi)", satuan="Jiwa/km²"),
}

# indikator non-sektor (turvar 0) — dipakai pada tahap berikutnya
VARS_NONSEKTOR = {
    "inflasi_yoy_prov":  dict(var=2263, level="prov", kategori="inflasi",
                              label="Inflasi Year-on-Year (Provinsi)", satuan="Persen"),
    "kemiskinan_p0_prov": dict(var=192, level="prov", kategori="kemiskinan",
                               label="Persentase Penduduk Miskin (P0) — Provinsi", satuan="Persen"),
    "kemiskinan_p0_kab": dict(var=621, level="kab", kategori="kemiskinan",
                              label="Persentase Penduduk Miskin (P0) — Kab/Kota", satuan="Persen"),
    "tpt_prov":          dict(var=543, level="prov", kategori="ketenagakerjaan",
                              label="Tingkat Pengangguran Terbuka (TPT) — Provinsi", satuan="Persen"),
    "ipm_prov":          dict(var=2207, level="prov", kategori="ipm",
                              label="Indeks Pembangunan Manusia — Provinsi", satuan="Indeks"),
    "ipm_kab":           dict(var=7, level="kab", kategori="ipm",
                              label="Indeks Pembangunan Manusia — Kab/Kota", satuan="Indeks"),
}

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

# triwulan: 31=TW I, 32=TW II, 33=TW III, 34=TW IV, 35=Tahunan
TRIWULAN = {31: "Triwulan I", 32: "Triwulan II", 33: "Triwulan III",
            34: "Triwulan IV", 35: "Tahunan"}


def kunci_api() -> str:
    """Baca kunci API BPS dari berkas/lingkungan (tidak pernah ditampilkan)."""
    k = os.environ.get("BPS_API_KEY", "").strip()
    if k:
        return k
    for p in (os.path.expanduser("~/.bps-api-key"), "/home/hrmaulana/.bps-api-key"):
        if os.path.exists(p):
            v = open(p).read().strip()
            if v:
                return v
    sys.exit("Kunci API BPS tidak ditemukan (BPS_API_KEY / ~/.bps-api-key)")


def ambil(path_qs: str) -> dict:
    """Permintaan GET ke Web API BPS (kunci dikirim di path)."""
    url = f"{BASIS}{path_qs}"
    req = urllib.request.Request(url, headers={"User-Agent": "MIH-BPS-Sync/1.0"})
    with urllib.request.urlopen(req, timeout=TIMEOUT) as r:
        d = json.loads(r.read().decode())
    if d.get("status") != "OK" or d.get("data-availability") != "available":
        raise RuntimeError(f"BPS tidak mengembalikan data: status={d.get('status')} "
                           f"availability={d.get('data-availability')}")
    return d


def daftar_turvar(kunci: str, var: int) -> list:
    """daftar turvar (rincian kolom) yang tersedia untuk satu var."""
    jalur = f"/v1/api/list/model/turvar/domain/{DOMAIN_PUSAT}/key/{kunci}?var={var}&nopage=1"
    try:
        d = ambil(jalur)
    except Exception:
        return []
    data = d.get("data")
    if not (isinstance(data, list) and len(data) == 2):
        return []
    isi = data[1]
    if not isinstance(isi, list):
        return []
    out = []
    for x in isi:
        if isinstance(x, dict) and x.get("turvar_id") is not None:
            out.append(int(x["turvar_id"]))
    return out


def ambil_dinamis(kunci: str, var: int, th: str, turvar=None, turth=None) -> dict:
    """Ambil nilai dinamis: /v1/api/list/model/data/domain/0000/var/{var}/th/{th}/key/{key}"""
    qs = ""
    pasangan = []
    if turvar is not None:
        pasangan.append(f"turvar={turvar}")
    if turth is not None:
        pasangan.append(f"turth={turth}")
    if pasangan:
        qs = "?" + "&".join(pasangan)
    jalur = f"/v1/api/list/model/data/domain/{DOMAIN_PUSAT}/var/{var}/th/{th}/key/{kunci}{qs}"
    return ambil(jalur)


def baca_vervar(d: dict) -> list:
    """Daftar wilayah dari respons (vervar.val panjangnya TIDAK seragam)."""
    out = []
    for v in d.get("vervar") or []:
        val = str(v.get("val", "")).strip()
        if not val:
            continue
        out.append({"code": val, "name": bersih_nama(v.get("label") or "")})
    return out


def urai_datacontent(d: dict, var: int) -> list:
    """
    Urai datacontent dengan kunci gabungan TANPA pemisah:
        {vervar}{var}{turvar}{tahun}{turtahun}
    Panjang tiap bagian tidak seragam → cocokkan secara adaptif memakai
    daftar vervar/turvar/tahun/turtahun yang dikirim BPS.
    """
    dc = d.get("datacontent") or {}
    vervar = baca_vervar(d)
    turvar = [str(t.get("val", "")) for t in (d.get("turvar") or [])]
    tahun = [str(t.get("val", "")) for t in (d.get("tahun") or [])]
    turtahun = [str(t.get("val", "")) for t in (d.get("turtahun") or [])]
    var_s = str(var)

    # himpunan panjang tiap bagian (untuk pencocokan adaptif)
    set_ver = sorted({len(v["code"]) for v in vervar})
    set_tur = sorted({len(t) for t in turvar})
    set_th = sorted({len(t) for t in tahun})
    set_turth = sorted({len(t) for t in turtahun})
    nama = {v["code"]: v["name"] for v in vervar}

    hasil = []
    for kunci, nilai in dc.items():
        sisa = kunci
        cocok = None
        for lv in set_ver:
            for lt in set_tur:
                for lth in set_th:
                    for ltt in set_turth:
                        if lv + len(var_s) + lt + lth + ltt != len(kunci):
                            continue
                        c = kunci[:lv]
                        t = kunci[lv + len(var_s): lv + len(var_s) + lt]
                        thn = kunci[lv + len(var_s) + lt: lv + len(var_s) + lt + lth]
                        tt = kunci[lv + len(var_s) + lt + lth:]
                        if c in nama and (t in turvar or lt == 0) and thn in tahun and (tt in turtahun or ltt == 0):
                            cocok = (c, t, thn, tt)
                            break
                    if cocok:
                        break
                if cocok:
                    break
            if cocok:
                break
        if not cocok:
            continue
        c, t, thn, tt = cocok
        try:
            angka = float(nilai)
        except (TypeError, ValueError):
            continue
        hasil.append({
            "region_code": c,
            "nama_wilayah": nama.get(c, ""),
            "sector_id": int(t) if t else 0,
            "year": 1900 + int(thn),
            "quarter_id": int(tt) if tt else 0,
            "value": angka,
        })
    return hasil


def bersih_nama(nama: str) -> str:
    """buang tag HTML (BPS mengirim mis. '<b>JAWA TENGAH</b>') dan rapikan spasi."""
    import re as _re
    t = _re.sub(r"<[^>]*>", "", nama or "")
    return _re.sub(r"\s+", " ", t).strip()


def jenis_level(kode: str) -> str:
    """provinsi: 2 digit (mis. '64') atau 4 digit berakhiran '00' (mis. '6400')."""
    return "prov" if len(kode) == 2 or kode.endswith("00") else "kab"


def upsert_master(cur, wilayah: list) -> int:
    """Simpan wilayah (provinsi & kab/kota)."""
    n = 0
    for w in wilayah:
        kode = w["code"]
        cur.execute(
            """INSERT INTO bps_regions (code, province_code, name, level)
               VALUES (%s, %s, %s, %s)
               ON CONFLICT (code) DO UPDATE
                 SET name = EXCLUDED.name, level = EXCLUDED.level,
                     province_code = EXCLUDED.province_code, updated_at = NOW()""",
            (kode, kode[:2], w["name"], jenis_level(kode)))
        n += 1
    return n


def upsert_sektor(cur) -> int:
    for sid, kode, label in SEKTOR:
        cur.execute(
            """INSERT INTO bps_sectors (sector_id, code, label, urut)
               VALUES (%s, %s, %s, %s)
               ON CONFLICT (sector_id) DO UPDATE
                 SET code = EXCLUDED.code, label = EXCLUDED.label, urut = EXCLUDED.urut""",
            (sid, kode, label, sid))
    cur.execute("INSERT INTO bps_sectors (sector_id, code, label, urut) "
                "VALUES (0, '', 'Bukan sektor', 0) ON CONFLICT (sector_id) DO NOTHING")
    return len(SEKTOR) + 1


def upsert_metrik(cur, katalog: dict) -> int:
    n = 0
    for kode, c in katalog.items():
        cur.execute(
            """INSERT INTO bps_metrics (var_id, kategori, kode, label, satuan, price_base, level)
               VALUES (%s, %s, %s, %s, %s, %s, %s)
               ON CONFLICT (var_id) DO UPDATE
                 SET kategori = EXCLUDED.kategori, kode = EXCLUDED.kode,
                     label = EXCLUDED.label, satuan = EXCLUDED.satuan,
                     price_base = EXCLUDED.price_base, level = EXCLUDED.level""",
            (c["var"], c["kategori"], kode, c["label"], c["satuan"],
             c.get("price_base"), c["level"]))
        n += 1
    return n


def upsert_nilai(cur, var: int, baris: list) -> int:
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


def catat_run(cur, var, level, tahun, triwulan, status, baris, pesan, mulai):
    cur.execute(
        """INSERT INTO bps_sync_runs (var_id, level, tahun, triwulan, status,
                                      rows_upserted, pesan, started_at, finished_at)
           VALUES (%s, %s, %s, %s, %s, %s, %s, %s, NOW())""",
        (var, level, tahun, triwulan, status, baris, pesan, mulai))


def main():
    ap = argparse.ArgumentParser(description="Sinkronisasi data ekonomi BPS → PostgreSQL")
    ap.add_argument("--var", default="all", help="kode var (mis. pdrb_triwulanan_adhb) atau 'all'")
    ap.add_argument("--th", default="126", help="ID tahun BPS (126=2026); boleh '124:126'")
    ap.add_argument("--turth", default="33", help="ID triwulan (31-35); kosongkan untuk semua")
    ap.add_argument("--non-sektor", action="store_true", help="sertakan indikator non-sektor")
    ap.add_argument("--kering", action="store_true", help="uji tanpa menyimpan ke basis data")
    a = ap.parse_args()

    kunci = kunci_api()
    katalog = dict(VARS)
    if a.non_sektor:
        katalog.update(VARS_NONSEKTOR)
        katalog.update(VARS_TAMBAHAN)
    daftar = list(katalog.items()) if a.var == "all" else [(a.var, katalog[a.var])]

    print("=== Sinkronisasi BPS → PostgreSQL ===")
    print(f"  var     : {', '.join(k for k, _ in daftar)}")
    print(f"  tahun   : {a.th} | turth: {a.turth or 'semua'}")
    print(f"  mode    : {'UJI (tanpa simpan)' if a.kering else 'SIMPAN'}")
    print()

    # sambung basis data
    cur = None
    conn = None
    if not a.kering:
        import psycopg2
        conn = psycopg2.connect(
            host=os.environ.get("MIH_DB_HOST", "172.19.0.6"),
            port=int(os.environ.get("MIH_DB_PORT", "5432")),
            dbname=os.environ.get("MIH_DB_NAME", "mih"),
            user=os.environ.get("MIH_DB_USER", "mih"),
            password=os.environ.get("MIH_DB_PASS", "mih"),
            connect_timeout=15)
        cur = conn.cursor()

    ringkas = []
    for kode, c in daftar:
        var = int(c["var"])
        mulai = datetime.now(timezone.utc)
        try:
            d = ambil_dinamis(kunci, var, a.th,
                              turvar=None, turth=(a.turth or None))
            wilayah = baca_vervar(d)
            baris = urai_datacontent(d, var)

            # sebagian indikator (gini, TPT, IPM, kemiskinan, kepadatan)
            # memerlukan turvar; tanpa itu BPS mengembalikan 0 nilai.
            if not baris:
                for tv in daftar_turvar(kunci, var)[:3]:
                    d2 = ambil_dinamis(kunci, var, a.th, turvar=tv,
                                       turth=(a.turth or None))
                    b2 = urai_datacontent(d2, var)
                    if b2:
                        d, baris = d2, b2
                        wilayah = baca_vervar(d2) or wilayah
                        print(f"      · memakai turvar={tv}")
                        break
            print(f"  [{kode}] var={var} → {len(wilayah)} wilayah · {len(baris)} nilai")
            if not a.kering:
                upsert_sektor(cur)
                upsert_metrik(cur, {kode: c})
                upsert_master(cur, wilayah)
                n = upsert_nilai(cur, var, baris)
                th0 = baris[0]["year"] if baris else None
                tw0 = baris[0]["quarter_id"] if baris else None
                catat_run(cur, var, c["level"], th0, tw0, "ok", n, None, mulai)
                conn.commit()
                print(f"      ✓ tersimpan: {n} baris")
            ringkas.append((kode, len(wilayah), len(baris)))
        except Exception as e:
            pesan = f"{type(e).__name__}: {str(e)[:150]}"
            print(f"      ✗ {pesan}")
            if not a.kering:
                conn.rollback()
                catat_run(cur, var, c["level"], None, None, "gagal", 0, pesan, mulai)
                conn.commit()
            ringkas.append((kode, 0, 0))
        time.sleep(JEDA)

    if cur:
        cur.close()
        conn.close()

    print()
    print("=== RINGKASAN ===")
    for kode, nw, nb in ringkas:
        print(f"  {kode:28s} {nw:>4} wilayah {nb:>7} nilai")


if __name__ == "__main__":
    main()
