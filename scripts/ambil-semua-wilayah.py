#!/usr/bin/env python3
"""Ambil daftar SELURUH kabupaten/kota Indonesia dari BPS (via MCP), simpan per provinsi."""
import json, urllib.request, os, time, sys

KUNCI = []
for n in ("MCP_TRANSROUTER_API_KEY", "MCP_TRANSROUTER_API_KEY_2", "MCP_TRANSROUTER_API_KEY_3"):
    v = os.environ.get(n, "").strip()
    if v:
        KUNCI.append(v)
if not KUNCI:
    for line in open("/home/hrmaulana/.hermes/.env"):
        if line.strip().startswith("MCP_TRANSROUTER_API_KEY"):
            KUNCI.append(line.split("=", 1)[1].strip())
URL = "https://model.transdisiplin.org/mcp"
IDX = [0]

def rpc(tool, **kw):
    while True:
        b = {"jsonrpc": "2.0", "id": 1, "method": "tools/call",
             "params": {"name": tool, "arguments": kw}}
        r = urllib.request.Request(URL, data=json.dumps(b).encode(),
            headers={"Content-Type": "application/json",
                     "Accept": "application/json, text/event-stream",
                     "Authorization": "Bearer " + KUNCI[IDX[0]]}, method="POST")
        with urllib.request.urlopen(r, timeout=120) as x:
            raw = x.read().decode()
            if raw.startswith("event:") or "\ndata:" in raw:
                for ln in raw.splitlines():
                    if ln.startswith("data:"):
                        d = json.loads(ln[5:].strip()); break
            else:
                d = json.loads(raw)
        t = "".join(c.get("text", "") for c in d.get("result", {}).get("content", []))
        if "batas harian" in t.lower() and IDX[0] + 1 < len(KUNCI):
            IDX[0] += 1
            print(f"    ↻ pindah kunci #{IDX[0] + 1}")
            continue
        try:
            return json.loads(t)
        except Exception:
            return t

# nama provinsi (kode BPS 2 digit)
PROVINSI = {
 "11":"Aceh","12":"Sumatera Utara","13":"Sumatera Barat","14":"Riau","15":"Jambi",
 "16":"Sumatera Selatan","17":"Bengkulu","18":"Lampung","19":"Kepulauan Bangka Belitung",
 "21":"Kepulauan Riau","31":"DKI Jakarta","32":"Jawa Barat","33":"Jawa Tengah",
 "34":"DI Yogyakarta","35":"Jawa Timur","36":"Banten","51":"Bali","52":"Nusa Tenggara Barat",
 "53":"Nusa Tenggara Timur","61":"Kalimantan Barat","62":"Kalimantan Tengah",
 "63":"Kalimantan Selatan","64":"Kalimantan Timur","65":"Kalimantan Utara",
 "71":"Sulawesi Utara","72":"Sulawesi Tengah","73":"Sulawesi Selatan","74":"Sulawesi Tenggara",
 "75":"Gorontalo","76":"Sulawesi Barat","81":"Maluku","82":"Maluku Utara",
 "91":"Papua","92":"Papua Barat","93":"Papua Selatan","94":"Papua Tengah",
 "95":"Papua Pegunungan","96":"Papua Barat Daya",
}

print("mengambil daftar domain dari BPS…")
d = rpc("bps_list_domains")
baris = []
if isinstance(d, list) and len(d) > 1:
    baris = d[1]
elif isinstance(d, dict):
    x = d.get("data") or []
    if isinstance(x, list) and len(x) > 1 and isinstance(x[1], list):
        baris = x[1]
    elif isinstance(x, list):
        baris = x
print(f"  total domain: {len(baris)}")

# kelompokkan kabupaten/kota (4 digit) per provinsi
per_prov = {}
for x in baris:
    kd = str(x.get("domain_id") or x.get("kode") or "").strip()
    nm = str(x.get("domain_name") or x.get("nama") or "").strip()
    if len(kd) == 4 and kd[:2] in PROVINSI:
        per_prov.setdefault(kd[:2], []).append({"kode": kd, "nama": nm})

tulis = 0
for kode, w in sorted(per_prov.items()):
    nama = PROVINSI[kode]
    w = sorted(w, key=lambda z: z["kode"])
    p = f"/home/hrmaulana/.hermes/scripts/wilayah-{kode}.json"
    json.dump({"provinsi": nama, "wilayah": w}, open(p, "w"), ensure_ascii=False, indent=1)
    tulis += 1
    print(f"  ✓ {kode} {nama:28s} {len(w):3d} wilayah")

total = sum(len(v) for v in per_prov.values())
print(f"\n✓ {tulis} provinsi · {total} kabupaten/kota tersimpan")
