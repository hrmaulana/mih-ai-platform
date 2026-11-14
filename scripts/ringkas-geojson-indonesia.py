#!/usr/bin/env python3
"""Ringkas GeoJSON provinsi Indonesia (sumber: superpikar/indonesia-geojson,
turunan GADM/geoBoundaries) menjadi berkas ringan untuk di-vendor ke
`frontend/public/geo/indonesia-provinsi.geojson`.

- Douglas-Peucker (toleransi derajat) untuk menyederhanakan garis pantai.
- Poligon sangat kecil (pulau-pulau kecil tanpa peran) dibuang.
- Koordinat dibulatkan ke 3 desimal (~110 m).
- Ditambahkan `pusat` = titik berat poligon terbesar tiap provinsi (dipakai
  untuk menempatkan penanda peringatan cuaca yang tidak membawa koordinat).

Skrip ini dijalankan sekali; hasilnya di-commit sebagai data (bukan di runtime).
"""
import json
import math
import sys


def luas_ring(ring):
    s = 0.0
    for i in range(len(ring) - 1):
        x1, y1 = ring[i]
        x2, y2 = ring[i + 1]
        s += x1 * y2 - x2 * y1
    return abs(s) / 2.0


def titik_berat(ring):
    """Centroid poligon (bukan rata-rata verteks) supaya tidak 'lari ke laut'."""
    a = 0.0
    cx = 0.0
    cy = 0.0
    for i in range(len(ring) - 1):
        x1, y1 = ring[i]
        x2, y2 = ring[i + 1]
        cr = x1 * y2 - x2 * y1
        a += cr
        cx += (x1 + x2) * cr
        cy += (y1 + y2) * cr
    if a == 0:
        return ring[0]
    a *= 0.5
    return [cx / (6 * a), cy / (6 * a)]


def jarak_titik_garis(p, a, b):
    px, py = p
    ax, ay = a
    bx, by = b
    dx, dy = bx - ax, by - ay
    if dx == 0 and dy == 0:
        return math.hypot(px - ax, py - ay)
    t = ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)
    t = max(0.0, min(1.0, t))
    return math.hypot(px - (ax + t * dx), py - (ay + t * dy))


def rdp(points, tol):
    if len(points) < 3:
        return points
    dmax = 0.0
    idx = 0
    for i in range(1, len(points) - 1):
        d = jarak_titik_garis(points[i], points[0], points[-1])
        if d > dmax:
            dmax, idx = d, i
    if dmax > tol:
        kiri = rdp(points[: idx + 1], tol)
        kanan = rdp(points[idx:], tol)
        return kiri[:-1] + kanan
    return [points[0], points[-1]]


def bbox_area(ring):
    xs = [p[0] for p in ring]
    ys = [p[1] for p in ring]
    return (max(xs) - min(xs)) * (max(ys) - min(ys))


def main(sumber, tujuan, tol=0.03, min_area=0.02):
    with open(sumber) as f:
        data = json.load(f)

    fitur_keluar = []
    stat = {"poligon_masuk": 0, "poligon_keluar": 0, "titik_masuk": 0, "titik_keluar": 0}
    for f in data["features"]:
        nama = f["properties"].get("state") or f["properties"].get("PROVINSI")
        if not nama:
            continue
        poligon_keluar = []
        terbesar = None
        terbesar_luas = -1.0
        for poly in f["geometry"]["coordinates"]:
            ring = poly[0]
            stat["poligon_masuk"] += 1
            stat["titik_masuk"] += len(ring)
            if bbox_area(ring) < min_area:
                continue
            ring = [[round(p[0], 4), round(p[1], 4)] for p in ring]
            ring = rdp(ring, tol)
            if len(ring) < 4:
                continue
            if ring[0] != ring[-1]:
                ring.append(ring[0])
            ring = [[round(p[0], 3), round(p[1], 3)] for p in ring]
            poligon_keluar.append([ring])  # lubang diabaikan (danau kecil)
            stat["poligon_keluar"] += 1
            stat["titik_keluar"] += len(ring)
            l = luas_ring(ring)
            if l > terbesar_luas:
                terbesar_luas = l
                terbesar = ring
        if not poligon_keluar:
            continue
        pusat = titik_berat(terbesar)
        fitur_keluar.append(
            {
                "type": "Feature",
                "properties": {
                    "nama": nama,
                    "kelompok": f["properties"].get("slug", ""),
                    "pusat": [round(pusat[0], 3), round(pusat[1], 3)],
                },
                "geometry": {"type": "MultiPolygon", "coordinates": poligon_keluar},
            }
        )

    keluar = {
        "type": "FeatureCollection",
        "metadata": {
            "sumber": "GeoJSON provinsi Indonesia (superpikar/indonesia-geojson, turunan GADM) — disederhanakan RDP tol=%.3f, poligon < %.3f deg^2 dibuang, koordinat 3 desimal" % (tol, min_area),
            "proyeksi": "EPSG:4326 (lon,lat)",
        },
        "features": fitur_keluar,
    }
    with open(tujuan, "w") as f:
        json.dump(keluar, f, separators=(",", ":"))
    import os

    print("provinsi:", len(fitur_keluar))
    print(stat)
    print("ukuran berkas: %.1f KB" % (os.path.getsize(tujuan) / 1024))
    print("nama:", ", ".join(sorted(f["properties"]["nama"] for f in fitur_keluar)))


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
