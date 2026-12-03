#!/usr/bin/env python3
"""Pastikan setiap tabel yang dibuat migrasi juga ada di db/init.sql.

CI membangun skema dari db/init.sql saja (tes tidak menjalankan
db/migrations/*.sql). Tabel yang hanya lahir dari migrasi berarti: skema CI/dev
lebih sempit daripada produksi, dan tes bisa lulus sementara instalasi baru
kehilangan tabel. Pemeriksa ini menutup celah itu.

Exit 0 bila semua tabel migrasi ada di init.sql; exit 1 bila ada yang hilang
(daftar tercetak). Tanpa dependensi eksternal.
"""
from __future__ import annotations

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
INIT = ROOT / "db" / "init.sql"
MIGRATIONS = ROOT / "db" / "migrations"

# CREATE TABLE [IF NOT EXISTS] [ONLY] nama [(...)]
_POLA = re.compile(
    r"CREATE\s+(?:UNLOGGED\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:ONLY\s+)?"
    r"([A-Za-z_][A-Za-z0-9_$]*(?:\.[A-Za-z_][A-Za-z0-9_$]*)?)",
    re.IGNORECASE,
)


def tabel(path: Path) -> set[str]:
    """Nama tabel (tanpa skema, huruf kecil) yang dibuat di satu berkas .sql."""
    teks = path.read_text(encoding="utf-8")
    # Buang komentar baris agar '-- CREATE TABLE ...' tidak ikut terbaca.
    teks = re.sub(r"--[^\n]*", "", teks)
    hasil: set[str] = set()
    for m in _POLA.finditer(teks):
        nama = m.group(1)
        if nama.lower() in {"if", "exists"}:
            continue
        hasil.add(nama.split(".")[-1].lower())
    return hasil


def main() -> int:
    if not INIT.is_file():
        print(f"GAGAL: {INIT} tidak ditemukan", file=sys.stderr)
        return 2
    if not MIGRATIONS.is_dir():
        print(f"GAGAL: direktori {MIGRATIONS} tidak ditemukan", file=sys.stderr)
        return 2

    di_init = tabel(INIT)
    berkas = sorted(MIGRATIONS.glob("*.sql"))
    if not berkas:
        print(f"GAGAL: tidak ada migrasi di {MIGRATIONS}", file=sys.stderr)
        return 2

    hilang: dict[str, list[str]] = {}
    semua: set[str] = set()
    for f in berkas:
        for nama in sorted(tabel(f)):
            semua.add(nama)
            if nama not in di_init:
                hilang.setdefault(nama, []).append(f.name)

    print(
        f"cek-migrasi-init: {len(berkas)} berkas migrasi, "
        f"{len(semua)} tabel migrasi, {len(di_init)} tabel di db/init.sql"
    )
    if hilang:
        print(
            f"GAGAL: {len(hilang)} tabel dibuat migrasi tetapi TIDAK ada di db/init.sql "
            "(skema CI/dev akan kehilangan tabel ini):",
            file=sys.stderr,
        )
        for nama in sorted(hilang):
            print(f"  - {nama}  (dari {', '.join(hilang[nama])})", file=sys.stderr)
        print(
            "Tambahkan CREATE TABLE IF NOT EXISTS yang setara ke db/init.sql "
            "(lihat blok 'disalin dari migrasi ...' di sana).",
            file=sys.stderr,
        )
        return 1

    print("OK: semua tabel migrasi ada di db/init.sql")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
