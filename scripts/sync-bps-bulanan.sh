#!/bin/bash
# Sinkronisasi data ekonomi daerah dari Web API BPS LANGSUNG ke PostgreSQL (MIH).
# Dijadwalkan BULANAN (tanggal 5 pukul 02.00 WIB) — setelah BPS menerbitkan
# rilis bulanan/triwulanan.
#
# Keluarannya RINGKAS: hanya melapor bila ada kegagalan (pola watchdog).
set -u

export HTTP_PROXY=http://proxy.bappenas.go.id:8080
export HTTPS_PROXY=$HTTP_PROXY
export NO_PROXY=localhost,127.0.0.1

LOG=/tmp/sync-bps-$(date +%Y%m%d).log
PY=/home/hrmaulana/.venv-ui/bin/python
SKRIP=/home/hrmaulana/.hermes/scripts/sync-bps-langsung.py

# pastikan berkas skrip ada (salin dari repo bila belum)
if [ ! -f "$SKRIP" ]; then
  echo "SKRIP HILANG: $SKRIP"
  exit 1
fi

# Tahun berjalan (ID BPS = tahun - 1900). Ambil tahun ini & sebelumnya
# agar data yang baru direvisi ikut tersegarkan.
TH_INI=$(( $(date +%Y) - 1900 ))
TH_LALU=$(( TH_INI - 1 ))
TH="$TH_LALU;$TH_INI"

{
  echo "=== Sinkronisasi BPS bulanan — $(date '+%Y-%m-%d %H:%M:%S %Z') ==="
  echo "tahun: $TH"

  # 1) PDRB triwulanan: provinsi + kabupaten, ADHB + ADHK
  "$PY" "$SKRIP" --var all --th "$TH" --turth "" 2>&1

  # 2) indikator non-sektor: inflasi, kemiskinan P0, TPT, IPM
  "$PY" "$SKRIP" --var all --th "$TH" --turth "" --non-sektor 2>&1

} > "$LOG" 2>&1

GAGAL=$(grep -c "✗" "$LOG" 2>/dev/null | head -1)
NILAI=$(grep -c "✓ tersimpan" "$LOG" 2>/dev/null | head -1)
GAGAL=${GAGAL:-0}; NILAI=${NILAI:-0}

if [ "$GAGAL" -gt 0 ]; then
  echo "⚠️ Sinkronisasi data ekonomi BPS: $GAGAL kegagalan"
  echo ""
  grep "✗" "$LOG" | head -10
  echo ""
  echo "Log lengkap: $LOG"
  exit 0
fi

if [ "$NILAI" -eq 0 ]; then
  echo "⚠️ Sinkronisasi data ekonomi BPS: tidak ada data tersimpan"
  echo "Log: $LOG"
  exit 1
fi

# sukses → diam (watchdog)
exit 0
