#!/bin/bash
# Sinkronisasi data ekonomi daerah dari Web API BPS LANGSUNG → PostgreSQL (MIH).
# Dijadwalkan BULANAN (tanggal 5 pukul 02.00 WIB).
#
# Parser v2: hit TANPA filter turvar/turth, lalu loop kombinasi
# vervar × turvar × tahun × turtahun dari respons.
# Tiap indikator memakai th (tahun) terbitnya sendiri.
#
# Keluarannya RINGKAS: hanya melapor bila ada kegagalan (pola watchdog).
set -u

export HTTP_PROXY=http://proxy.bappenas.go.id:8080
export HTTPS_PROXY=$HTTP_PROXY
export NO_PROXY=localhost,127.0.0.1

LOG=/tmp/sync-bps-$(date +%Y%m%d).log
PY=/home/hrmaulana/.venv-ui/bin/python
S=/home/hrmaulana/.hermes/scripts/sync-bps-langsung.py

[ -f "$S" ] || { echo "SKRIP HILANG: $S"; exit 1; }

TH_INI=$(( $(date +%Y) - 1900 ))        # mis. 2026 → 126
TH_LALU=$(( TH_INI - 1 ))               # 2025 → 125

{
  echo "=== Sinkronisasi BPS bulanan — $(date '+%Y-%m-%d %H:%M:%S %Z') ==="

  # ── PDRB triwulanan: 3 tahun terakhir (provinsi) ──
  "$PY" "$S" --var pdrb_triwulanan_adhb --th "$((TH_INI-2));$TH_LALU;$TH_INI" --rincian 2>&1
  "$PY" "$S" --var pdrb_triwulanan_adhk --th "$((TH_INI-2));$TH_LALU;$TH_INI" --rincian 2>&1

  # ── PDRB triwulanan kabupaten: hanya tahun berjalan (batas BPS) ──
  "$PY" "$S" --var pdrb_triwulanan_adhb_kab --th "$TH_INI" --rincian 2>&1
  "$PY" "$S" --var pdrb_triwulanan_adhk_kab --th "$TH_INI" --rincian 2>&1

  # ── indikator provinsi: tahun ini & lalu ──
  for v in pdrb_tahunan_prov tpt_prov ipm_prov kemiskinan_p0_prov \
           gini_rasio_prov inflasi_yoy_prov penduduk_prov kepadatan_prov; do
    "$PY" "$S" --var "$v" --th "$TH_LALU;$TH_INI" 2>&1
  done

  # ── indikator kabupaten/kota ──
  for v in tpt_kab kemiskinan_p0_kab inflasi_yoy_kab; do
    "$PY" "$S" --var "$v" --th "$TH_LALU;$TH_INI" 2>&1
  done

  # ── IPM kab/kota: seri lama (berakhir 2013 = th 113) ──
  "$PY" "$S" --var ipm_kab --th "113" 2>&1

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

[ "$NILAI" -eq 0 ] && { echo "⚠️ Sinkronisasi BPS: tidak ada data tersimpan"; echo "Log: $LOG"; exit 1; }

# sukses → diam (watchdog)
exit 0
