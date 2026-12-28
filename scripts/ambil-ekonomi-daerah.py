#!/usr/bin/env python3
"""
Pengambil data ekonomi daerah dari BPS → tabel ekonomi_daerah (MIH).

Dipakai untuk: mengisi tabel cache indikator ekonomi daerah.
Sifat   : idempoten (ON CONFLICT DO UPDATE), bisa dilanjutkan, aman diulang.
Sumber  : MCP trans.router (endpoint BPS).

Contoh:
  python3 ambil-ekonomi-daerah.py --provinsi 33            # Jawa Tengah
  python3 ambil-ekonomi-daerah.py --provinsi 33 --dry-run  # tanpa menulis
"""
import json, urllib.request, os, sys, time, subprocess, argparse, datetime

MCP = "https://model.transdisiplin.org/mcp"
DB = "mih-db-1"

# indikator: (nama, var BPS, satuan, periode/tahun default)
INDIKATOR = [
    ("pdrb_berlaku",  "2776", "Miliar Rupiah", "126"),   # 2026
    ("pdrb_konstan",  "2775", "Miliar Rupiah", "126"),   # 2026
    ("ipm",           "413",  "Indeks",        "124"),   # 2024 (metode baru)
    ("kemiskinan_p0", "621",  "Persen",        "126"),   # 2026
    ("penduduk",      "2790", "Jiwa",          "126"),   # 2026
]
# kategori PDRB (turvar) → label
PDRB_SEKTOR = {
    "2005": "A Pertanian, Kehutanan dan Perikanan",
    "2006": "B Pertambangan dan Penggalian",
    "2007": "C Industri Pengolahan",
    "2008": "D Pengadaan Listrik dan Gas",
    "2009": "E Pengadaan Air, Pengelolaan Sampah, Limbah dan Daur Ulang",
    "2010": "F Konstruksi",
    "2011": "G Perdagangan Besar dan Eceran, Reparasi Mobil dan Sepeda Motor",
    "2012": "H Transportasi dan Pergudangan",
    "2013": "I Penyediaan Akomodasi dan Makan Minum",
    "2014": "J Informasi dan Komunikasi",
    "2015": "K Jasa Keuangan dan Asuransi",
    "2016": "L Real Estate",
    "2017": "M,N Jasa Perusahaan",
    "2018": "O Administrasi Pemerintahan, Pertahanan dan Jaminan Sosial Wajib",
    "2019": "P Jasa Pendidikan",
    "2020": "Q Jasa Kesehatan dan Kegiatan Sosial",
    "2021": "R,S,T,U Jasa Lainnya",
    "2022": "TOTAL PDRB",
}

def env_keys():
    """Muat SEMUA kunci MCP (mendukung beberapa akun → kuota harian berganda)."""
    kunci = []
    for nama in ("MCP_TRANSROUTER_API_KEY", "MCP_TRANSROUTER_API_KEY_2",
                 "MCP_TRANSROUTER_API_KEY_3", "MCP_TRANSROUTER_API_KEY_4",
                 "MCP_TRANSROUTER_API_KEY_5", "MCP_TRANSROUTER_API_KEY_6",
                 "MCP_TRANSROUTER_API_KEY_7", "MCP_TRANSROUTER_API_KEY_8"):
        v = os.environ.get(nama, "").strip()
        if v:
            kunci.append(v)
    if not kunci:
        p = "/home/hrmaulana/.hermes/.env"
        if os.path.exists(p):
            isi = {}
            for line in open(p):
                if "=" in line and line.strip().startswith("MCP_TRANSROUTER_API_KEY"):
                    n, v = line.split("=", 1)
                    isi[n.strip()] = v.strip().strip('"').strip("'")
            for nama in sorted(isi):
                kunci.append(isi[nama])
    if not kunci:
        sys.exit("✗ Tidak ada kunci MCP_TRANSROUTER_API_KEY")
    return kunci

KEYS = env_keys()
KEY_IDX = [0]          # indeks kunci aktif (list agar bisa diubah di fungsi)

# mode paralel: proses ini hanya memakai SATU kunci (indeks dari MCP_HANYA_KUNCI)
_hanya = os.environ.get("MCP_HANYA_KUNCI", "").strip()
if _hanya.isdigit():
    _i = int(_hanya)
    if 0 <= _i < len(KEYS):
        KEYS = [KEYS[_i]]

def key_aktif():
    return KEYS[KEY_IDX[0]]

def kunci_berikut():
    """Pindah ke kunci berikutnya; True kalau masih ada kunci lain."""
    if KEY_IDX[0] + 1 < len(KEYS):
        KEY_IDX[0] += 1
        print(f"    ↻ batas harian kunci #{KEY_IDX[0]} tercapai → pindah ke kunci #{KEY_IDX[0] + 1}")
        return True
    return False

def mcp(tool, **kw):
    """Panggil tool MCP dengan penanganan batas harian + retry HTTP 429 dari BPS.

    - "batas harian" (kuota akun)  → pindah ke kunci berikutnya
    - "HTTP 429" (rate limit BPS)  → tunggu (backoff), lalu ulangi request yang sama
    """
    tunggu_429 = 10         # detik awal saat BPS membalas 429
    for _percobaan in range(10):   # sampai 10 percobaan (429 BPS bisa membandel)
      while True:
        b = {"jsonrpc": "2.0", "id": 1, "method": "tools/call",
             "params": {"name": tool, "arguments": kw}}
        r = urllib.request.Request(MCP, data=json.dumps(b).encode(),
            headers={"Content-Type": "application/json",
                     "Accept": "application/json, text/event-stream",
                     "Authorization": "Bearer " + key_aktif()}, method="POST")
        try:
            with urllib.request.urlopen(r, timeout=90) as x:
                raw = x.read().decode()
                if raw.startswith("event:") or "\ndata:" in raw:
                    for ln in raw.splitlines():
                        if ln.startswith("data:"):
                            d = json.loads(ln[5:].strip()); break
                else:
                    d = json.loads(raw)
        except Exception as e:
            return {"status": "Error", "message": f"{type(e).__name__}: {str(e)[:150]}"}
        t = "".join(c.get("text", "") for c in d.get("result", {}).get("content", []))
        # deteksi batas harian → pindah kunci lalu ulangi
        if "batas harian" in t.lower() and kunci_berikut():
            continue
        # deteksi rate limit BPS → tunggu, lalu coba ulang request yang sama
        if "429" in t or "too many requests" in t.lower():
            time.sleep(tunggu_429)
            tunggu_429 = min(tunggu_429 * 2, 120)     # 10 → 20 → 40 → 80 → 120 detik
            break                                      # keluar dari while, ulangi for
        try:
            return json.loads(t)
        except Exception:
            return t
    return {"status": "Error", "message": "BPS 429 berulang (rate limit)"}

def psql(sql):
    r = subprocess.run(["docker", "exec", "-i", DB, "psql", "-v", "ON_ERROR_STOP=1",
                        "-U", "mih", "-d", "mih", "-t", "-A", "-c", sql],
                       capture_output=True, text=True)
    if r.returncode != 0:
        raise RuntimeError(r.stderr[:300])
    return r.stdout.strip()

def sql_escape(s):
    return str(s).replace("'", "''")

def daftar_kabupaten(provinsi):
    """ambil daftar kabupaten/kota dari MCP (bps_list_domains type=kab)"""
    out = []
    for page in range(1, 30):
        d = mcp("bps_list_domains", type="kab", page=str(page), per_page="100")
        dd = d.get("data") if isinstance(d, dict) else None
        rows = dd[1] if (isinstance(dd, list) and len(dd) > 1) else []
        meta = dd[0] if (isinstance(dd, list) and dd) else {}
        if not rows:
            break
        for r in rows:
            if isinstance(r, dict) and str(r.get("domain_id", "")).startswith(provinsi):
                out.append((str(r["domain_id"]), r.get("domain_name", "")))
        if page >= meta.get("pages", 1):
            break
        time.sleep(1)
    return out

def cocokkan_kunci(dc, kode, var, turvar, th, turth):
    """Kunci BPS = {kode}{var}{turvar}{th}{turth} dengan padding TIDAK seragam
    (mis. turvar '2005' 4 digit, '23' 2 digit). Coba semua padding yang wajar."""
    for pad_tv in (4, 3, 2, 1):
        for pad_tt in (2, 1):
            k = f"{kode}{var}{str(turvar).zfill(pad_tv)}{th}{str(turth).zfill(pad_tt)}"
            if k in dc:
                return dc[k]
    # fallback: cocokkan berdasarkan akhiran (th+turth) bila turvar tunggal
    for k, v in dc.items():
        if k.startswith(f"{kode}{var}") and k.endswith(f"{th}{str(turth).zfill(1)}"):
            return v
    return None

def ambil_indikator(kode, indikator, var, th):
    """ambil data satu indikator untuk satu wilayah → list baris"""
    d = mcp("bps_get_data", var=var, vervar=kode, th=th)
    if not (isinstance(d, dict) and d.get("status") == "OK"):
        raise RuntimeError(str(d)[:180])
    dc = d.get("datacontent", {})
    if isinstance(dc, list):
        dc = dict(dc) if dc and isinstance(dc[0], list) else {}
    if not isinstance(dc, dict):
        dc = {}

    turvar_list = [(str(x.get("val")), str(x.get("label"))) for x in d.get("turvar", [])]
    turth_list = [(str(x.get("val")), str(x.get("label"))) for x in d.get("turtahun", [])]
    tahun = str((d.get("tahun") or [{}])[0].get("label", ""))

    baris = []
    if indikator in ("pdrb_berlaku", "pdrb_konstan"):
        for tv, tlbl in turvar_list:
            kategori = PDRB_SEKTOR.get(tv, tlbl or tv)
            for tt, tlbl_th in turth_list:
                if tt not in ("31", "32", "33", "34"):     # hanya triwulan
                    continue
                v = cocokkan_kunci(dc, kode, var, tv, th, tt)
                if v is None:
                    continue
                baris.append((kategori, f"{tahun}-{tlbl_th}", float(v), tahun))
    elif indikator == "penduduk":
        # ambil baris TOTAL saja (label 'TOTAL' atau val '23'); kalau tak ada → nilai terbesar
        total = None
        for tv, tlbl in turvar_list:
            if tlbl.upper() == "TOTAL" or tv == "23":
                total = (tv, tlbl); break
        kandidat = [total] if total else turvar_list
        for tv, tlbl in kandidat:
            v = cocokkan_kunci(dc, kode, var, tv, th, "0")
            if v is None:
                for tt, _ in (turth_list or [("0", "")]):
                    v = cocokkan_kunci(dc, kode, var, tv, th, tt)
                    if v is not None: break
            if v is not None:
                baris.append(("", tahun, float(v), tahun))
                break
    else:
        # indikator tunggal (ipm, kemiskinan_p0)
        for tv, _ in (turvar_list or [("0", "")]):
            v = cocokkan_kunci(dc, kode, var, tv, th, "0")
            if v is None:
                for tt, _ in (turth_list or [("0", "")]):
                    v = cocokkan_kunci(dc, kode, var, tv, th, tt)
                    if v is not None: break
            if v is not None:
                baris.append(("", tahun, float(v), tahun))
                break
        # kalau masih kosong, ambil nilai pertama apa pun
        if not baris and dc:
            baris.append(("", tahun, float(list(dc.values())[0]), tahun))
    return baris

def simpan(kode, nama, provinsi, indikator, satuan, baris):
    if not baris:
        return 0
    nilai = ",".join(
        f"('{sql_escape(kode)}','{sql_escape(nama)}','{sql_escape(provinsi)}','{indikator}',"
        f"'{sql_escape(kat)}','{sql_escape(per)}',{val},'{sql_escape(satuan)}',{th})"
        for kat, per, val, th in baris)
    sql = f"""
      INSERT INTO ekonomi_daerah
        (kode_wilayah, nama_wilayah, provinsi, indikator, kategori, periode, nilai, satuan, tahun_data)
      VALUES {nilai}
      ON CONFLICT (kode_wilayah, indikator, kategori, periode)
      DO UPDATE SET nilai=EXCLUDED.nilai, satuan=EXCLUDED.satuan,
                    tahun_data=EXCLUDED.tahun_data, nama_wilayah=EXCLUDED.nama_wilayah,
                    provinsi=EXCLUDED.provinsi, diambil_pada=now();
    """
    psql(sql)
    return len(baris)

def catat_meta(kode, nama, indikator, periode, status, n, galat=""):
    psql(f"""
      INSERT INTO ekonomi_ambil_meta (kode_wilayah, nama_wilayah, indikator, periode, status, jumlah_baris, pesan_galat)
      VALUES ('{sql_escape(kode)}','{sql_escape(nama)}','{indikator}','{sql_escape(periode)}',
              '{status}',{n},'{sql_escape(galat)}')
      ON CONFLICT (kode_wilayah, indikator, COALESCE(periode,''))
      DO UPDATE SET status=EXCLUDED.status, jumlah_baris=EXCLUDED.jumlah_baris,
                    pesan_galat=EXCLUDED.pesan_galat, diambil_pada=now();
    """)

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--provinsi", default="33", help="kode provinsi (33=Jawa Tengah)")
    ap.add_argument("--nama-provinsi", default="Jawa Tengah")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--kode", default="", help="batasi ke satu kode wilayah (untuk uji)")
    ap.add_argument("--jeda", type=float, default=3.0, help="jeda antar request (detik)")
    a = ap.parse_args()

    kab = daftar_kabupaten(a.provinsi)
    if a.kode:
        kab = [x for x in kab if x[0] == a.kode]
    print(f"=== {a.nama_provinsi} ({a.provinsi}): {len(kab)} kabupaten/kota ===")
    if a.dry_run:
        for k, n in kab:
            print(f"  {k} {n}")
        print("(dry-run: tidak menulis)")
        return

    total_ok = total_baris = total_gagal = 0
    t0 = time.time()
    for i, (kode, nama) in enumerate(kab, 1):
        print(f"\n[{i}/{len(kab)}] {kode} {nama}")
        for indikator, var, satuan, th in INDIKATOR:
            try:
                baris = ambil_indikator(kode, indikator, var, th)
                n = simpan(kode, nama, a.nama_provinsi, indikator, satuan, baris)
                catat_meta(kode, nama, indikator, "", "ok", n)
                print(f"    ✓ {indikator:14s} {n:>3} baris")
                total_ok += 1; total_baris += n
            except Exception as e:
                catat_meta(kode, nama, indikator, "", "gagal", 0, str(e)[:200])
                print(f"    ✗ {indikator:14s} {str(e)[:90]}")
                total_gagal += 1
            time.sleep(a.jeda)
    dt = time.time() - t0
    print(f"\n=== SELESAI ===")
    print(f"  berhasil: {total_ok} | gagal: {total_gagal} | baris tersimpan: {total_baris}")
    print(f"  waktu: {dt/60:.1f} menit")

if __name__ == "__main__":
    main()
