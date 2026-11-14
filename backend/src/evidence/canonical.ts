import { createHash } from "node:crypto";

export type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

/** Urutkan kunci rekursif + tanpa spasi (RFC 8785 ringkas). */
export function kanonik(v: Json): string {
  if (v === null || typeof v === "boolean") return JSON.stringify(v);
  if (typeof v === "number") {
    if (!Number.isFinite(v)) throw new Error("angka tak terhingga tidak kanonik");
    return JSON.stringify(v);
  }
  if (typeof v === "string") return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(kanonik).join(",")}]`;
  const kunci = Object.keys(v).sort();
  return `{${kunci.map((k) => `${JSON.stringify(k)}:${kanonik((v as any)[k])}`).join(",")}}`;
}

export function sha256Hex(teks: string): string {
  return createHash("sha256").update(teks, "utf8").digest("hex");
}

/** Tolak berkas non-kanonik — jangan diperbaiki diam-diam. */
export function pastikanKanonik(teks: string): void {
  const obj = JSON.parse(teks) as Json;
  if (kanonik(obj) !== teks) throw new Error("berkas bukan JSON kanonik — ditolak");
}
