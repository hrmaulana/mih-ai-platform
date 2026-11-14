/**
 * Label provenance: "sumber · waktu ambil".
 *
 * Dipisah ke berkas sendiri supaya peta (`components/konteks/PetaKonteks`) dan
 * halaman (`pages/KonteksSituasi`) memakai satu komponen yang sama tanpa
 * impor melingkar.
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
    <p className="text-[11px] text-slate-500">
      <span className="font-semibold text-slate-600">sumber</span>:{" "}
      <span className="text-slate-600">{sumber}</span>
      <span aria-hidden> · </span>
      <span className="font-semibold text-slate-600">{labelWaktu}</span>:{" "}
      <time dateTime={waktu} className="text-slate-600">
        {waktu}
      </time>
    </p>
  );
}
