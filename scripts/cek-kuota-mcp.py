#!/usr/bin/env python3
"""Cek sisa kuota tiap kunci MCP (uji dengan permintaan data nyata)."""
import json, os, urllib.request

KUNCI = []
for suf in ("", "_2", "_3", "_4", "_5", "_6", "_7", "_8"):
    v = os.environ.get("MCP_TRANSROUTER_API_KEY" + suf, "").strip()
    if v:
        KUNCI.append((suf or "_1", v))
if not KUNCI:
    for line in open("/home/hrmaulana/.hermes/.env"):
        if line.strip().startswith("MCP_TRANSROUTER_API_KEY"):
            n, v = line.split("=", 1)
            KUNCI.append((n.replace("MCP_TRANSROUTER_API_KEY", "").strip() or "_1", v.strip()))

URL = "https://model.transdisiplin.org/mcp"

def uji(k, domain="1219", var="413"):
    """permintaan data nyata (bukan sekadar daftar)"""
    b = {"jsonrpc": "2.0", "id": 1, "method": "tools/call",
         "params": {"name": "bps_get_data",
                    "arguments": {"var": var, "vervar": "1219", "th": "124"}}}
    r = urllib.request.Request(URL, data=json.dumps(b).encode(),
        headers={"Content-Type": "application/json",
                 "Accept": "application/json, text/event-stream",
                 "Authorization": "Bearer " + k}, method="POST")
    with urllib.request.urlopen(r, timeout=90) as x:
        raw = x.read().decode()
        if raw.startswith("event:") or "\ndata:" in raw:
            for ln in raw.splitlines():
                if ln.startswith("data:"):
                    d = json.loads(ln[5:].strip()); break
        else:
            d = json.loads(raw)
    t = "".join(c.get("text", "") for c in d.get("result", {}).get("content", []))
    if "batas harian" in t.lower():
        return "HABIS", t[:60]
    if "429" in t:
        return "429 (rate limit BPS)", t[:60]
    if '"status"' in t or "datacontent" in t:
        return "ADA ✓", t[:70]
    return "respons lain", t[:70]

ada = 0
for nama, k in KUNCI:
    try:
        st, cuplik = uji(k)
    except Exception as e:
        st, cuplik = "ERROR", f"{type(e).__name__}: {str(e)[:50]}"
    if "ADA" in st:
        ada += 1
    print(f"  kunci {nama:>4s} → {st}")
print()
print(f"  kunci masih punya kuota: {ada} dari {len(KUNCI)}")
print(f"  perkiraan kuota tersisa: {ada * 200} permintaan")
