#!/usr/bin/env bash
# Uji peta Konteks Situasi dengan DATA NYATA dari backend yang sedang jalan.
#
#   bash scripts/uji-peta-konteks.sh
#
# Yang dilakukan:
#   1. memanggil modul sumber konteks di container `mih-backend-1` (tanpa HTTP/auth);
#   2. menghitung jumlah penanda tiap lapisan + mencetak contoh panel keterangan;
#   3. menulis pratinjau SVG (garis wilayah + penanda) ke /tmp/peta-pratinjau.svg.
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
DATA=$(mktemp -d)
trap 'rm -rf "$DATA"' EXIT

echo "=== 1/3 ambil data nyata dari container backend"
docker cp "$ROOT/scripts/ambil-data-konteks.ts" mih-backend-1:/app/backend/ambil-data-konteks.ts
docker exec -w /app/backend mih-backend-1 bun run ambil-data-konteks.ts /tmp/mih-nyata
docker exec mih-backend-1 rm -f /app/backend/ambil-data-konteks.ts
docker cp mih-backend-1:/tmp/mih-nyata/. "$DATA/"

echo
echo "=== 2/3 hitung penanda dari data nyata"
docker run --rm -v "$ROOT:/repo" -v "$DATA:/data" -w /repo mih-backend:latest \
  bun run scripts/verifikasi-penanda-peta.ts --data /data --svg /data/peta-pratinjau.svg

echo
echo "=== 3/3 pratinjau peta"
cp "$DATA/peta-pratinjau.svg" /tmp/peta-pratinjau.svg
echo "pratinjau SVG: /tmp/peta-pratinjau.svg ($(wc -c < /tmp/peta-pratinjau.svg) bita)"
