/**
 * Label provenance: "sumber · waktu ambil".
 *
 * Dipisah ke berkas sendiri supaya peta (`components/konteks/PetaKonteks`) dan
 * halaman (`pages/KonteksSituasi`) memakai satu komponen yang sama tanpa impor
 * melingkar.
 *
 * Gaya: label-small / meta M3 (12·16) dengan token warna yang ada —
 * bukan warna hex baru. Label "sumber" & "waktu ambil" tetap apa adanya
 * karena keduanya bagian dari janji keterbukaan data.
 */
export function Provenans({
  sumber,
  waktu,
  labelWaktu = "waktu ambil",
}: {
  sumber: string;
  waktu: string;
  labelWaktu?: string;
}) {
  return (
    <p className="m3-meta">
      <span className="font-medium">sumber</span>: <span>{sumber}</span>
      <span aria-hidden> · </span>
      <span className="font-medium">{labelWaktu}</span>:{" "}
      <time dateTime={waktu}>{waktu}</time>
    </p>
  );
}
