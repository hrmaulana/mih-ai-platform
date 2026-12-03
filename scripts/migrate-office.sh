#!/usr/bin/env bash
# Terapkan migrasi DB office secara idempoten ke stack produksi (mih).
#
# DIPISAH dari scripts/deploy.sh dengan sengaja:
#   tests/test_office_deployment.py menegaskan deploy.sh TIDAK boleh menyentuh DB
#   langsung ("migrations are a separate reviewed backup-gated action").
#   Skrip ini adalah aksi terpisah yang dipanggil eksplisit oleh workflow,
#   mengikuti pola scripts/migrate-009-010-office.sh.
#
# Pemakaian:
#   bash scripts/migrate-office.sh            # preflight (baca-saja, daftar saja)
#   bash scripts/migrate-office.sh --apply    # terapkan
#
# Sifat: idempoten. Objek yang sudah ada diabaikan (ON_ERROR_STOP=0 + klasifikasi
# "already exists"). Galat lain (sintaks/izin) MENGGAGALKAN dengan exit != 0.
set -euo pipefail

DEPLOY_DIR=/home/hrmaulana/mih
MODE=${1:---preflight}
[[ "$MODE" == --preflight || "$MODE" == --apply ]] || { echo "usage: $0 [--apply]" >&2; exit 2; }

fail() { printf 'Migrasi office ditolak: %s\n' "$1" >&2; exit 1; }

[[ "$(hostname -s)" == keuanganpmp ]] || fail "host salah (harus keuanganpmp)"
cd "$DEPLOY_DIR"
[[ "$(pwd -P)" == "$DEPLOY_DIR" ]] || fail "direktori deploy adalah symlink"

COMPOSE=(docker compose -p mih --env-file .env.prod -f docker-compose.prod.yml -f docker-compose.office.yml)

mapfile -t MIGRASI < <(find "$DEPLOY_DIR/db/migrations" -maxdepth 1 -type f -name '*.sql' | sort)
[[ ${#MIGRASI[@]} -gt 0 ]] || fail "berkas migrasi tidak ditemukan"

echo "Migrasi ditemukan: ${#MIGRASI[@]} berkas"

if [[ "$MODE" == --preflight ]]; then
  for mig in "${MIGRASI[@]}"; do echo "  - $(basename "$mig")"; done
  echo "Preflight migrasi OK; tidak ada perubahan diterapkan (pakai --apply)."
  exit 0
fi

[[ "${MIH_OFFICE_DEPLOY_ENABLED:-false}" == true ]] || fail "gerbang deploy office tertutup"

# Serialisasi: jangan berjalan bersamaan dengan deploy/migrasi lain di host ini.
exec 9>"/home/hrmaulana/.mih-office-migrate.lock"
flock -n 9 || fail "migrasi/deploy lain sedang berjalan"

mig_berkas=0; mig_sudah=0; mig_lain=0
for mig in "${MIGRASI[@]}"; do
  mig_log=$(mktemp)
  mig_rc=0
  "${COMPOSE[@]}" exec -T db psql -X -q -v ON_ERROR_STOP=0 -U mih -d mih -f - \
    <"$mig" >/dev/null 2>"$mig_log" || mig_rc=$?
  if [[ $mig_rc -ne 0 && ! -s "$mig_log" ]]; then
    rm -f "$mig_log"
    fail "migrasi $(basename "$mig") tidak dapat dijalankan (container db/psql tidak tersedia)"
  fi
  mig_berkas=$((mig_berkas + 1))
  while IFS= read -r baris; do
    [[ "$baris" == *"ERROR:"* ]] || continue
    if [[ "$baris" =~ already\ exists || "$baris" =~ is\ already\ of\ type || "$baris" =~ already\ defined ]]; then
      mig_sudah=$((mig_sudah + 1))
    else
      mig_lain=$((mig_lain + 1))
      printf 'MIGRASI GALAT [%s] %s\n' "$(basename "$mig")" "$baris" >&2
    fi
  done <"$mig_log"
  rm -f "$mig_log"
done

printf 'Migrasi DB: %d berkas diterapkan, %d galat "already exists" (diabaikan), %d galat lain\n' \
  "$mig_berkas" "$mig_sudah" "$mig_lain"
[[ $mig_lain -eq 0 ]] || fail "ada galat migrasi selain 'already exists'"
