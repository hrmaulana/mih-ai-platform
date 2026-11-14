import { pool } from "../db";
import { kanonik, pastikanKanonik, sha256Hex, type Json } from "./canonical";

export interface MasukanRecord {
  subjectKind: string;
  subjectKey: string;
  subjectValue: Json;
  authority: "observed" | "derived" | "inferred";
  coverage: "complete" | "partial" | "unknown";
  provenance: Json[];
  limitations?: string[];
  unknowns?: string[];
}

export interface Tersegel {
  skema: string;
  canonical: string;
  sha256: string;
}

/** Susun record + hitung segelnya (tanpa menyentuh DB). */
export function segelRecord(m: MasukanRecord): { isi: Json; tersegel: Tersegel } {
  const isi = {
    authority: m.authority,
    coverage: m.coverage,
    limitations: [...(m.limitations ?? [])].sort(),
    provenance: m.provenance,
    subject: { key: m.subjectKey, kind: m.subjectKind, value: m.subjectValue },
    unknowns: [...(m.unknowns ?? [])].sort(),
  } as Json;
  const canonical = kanonik(isi);
  return { isi, tersegel: { skema: "ar.evidence/1", canonical, sha256: sha256Hex(canonical) } };
}

/** Verifikasi: tolak berkas non-kanonik, lalu cocokkan sha256. */
export function verifikasiRecord(
  isi: Json,
  sha256: string,
  canonicalDiberikan?: string
): { valid: boolean; alasan?: string } {
  const canonical = kanonik(isi);
  if (canonicalDiberikan !== undefined) {
    try {
      pastikanKanonik(canonicalDiberikan);
    } catch (e: any) {
      return { valid: false, alasan: e.message };
    }
    if (canonicalDiberikan !== canonical) {
      return { valid: false, alasan: "kanonik tidak konsisten" };
    }
  }
  if (sha256Hex(canonical) !== sha256) {
    return { valid: false, alasan: "sha256 tidak cocok — record berubah" };
  }
  return { valid: true };
}

const SQL = `INSERT INTO evidence_records
  (subject_kind, subject_key, subject_value, authority, coverage, provenance,
   limitations, unknowns, skema, record_canonical, record_sha256)
  VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
  ON CONFLICT (subject_kind, subject_key) DO UPDATE SET
   kapan = now(), subject_value = $3, authority = $4, coverage = $5,
   provenance = $6, limitations = $7, unknowns = $8,
   record_canonical = $10, record_sha256 = $11`;

export async function simpanRecord(m: MasukanRecord): Promise<Tersegel & { isi: Json }> {
  const { tersegel, isi } = segelRecord(m);
  await pool.query(SQL, [
    m.subjectKind,
    m.subjectKey,
    JSON.stringify(m.subjectValue),
    m.authority,
    m.coverage,
    JSON.stringify(m.provenance),
    m.limitations ?? [],
    m.unknowns ?? [],
    tersegel.skema,
    tersegel.canonical,
    tersegel.sha256,
  ]);
  return { ...tersegel, isi };
}

export interface RecordTersimpan {
  skema: string;
  sha256: string;
  canonical: string;
}

/**
 * Baca record segel yang sudah ada untuk satu (subject_kind, subject_key).
 * Dipakai agar pemanggilan berulang dalam satu siklus cache **tidak menulis
 * record** sama sekali (bukan sekadar upsert).
 */
export async function bacaRecord(
  subjectKind: string,
  subjectKey: string
): Promise<RecordTersimpan | null> {
  const hasil = await pool.query<{ skema: string; record_sha256: string; record_canonical: string }>(
    `SELECT skema, record_sha256, record_canonical FROM evidence_records
     WHERE subject_kind = $1 AND subject_key = $2`,
    [subjectKind, subjectKey]
  );
  const baris = hasil.rows[0];
  if (!baris) return null;
  return { skema: baris.skema, sha256: baris.record_sha256, canonical: baris.record_canonical };
}
