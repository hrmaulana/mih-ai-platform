import { useEffect, useState } from "react";
import { bacaPetaGeoJSON, type Provinsi } from "../../lib/geoindonesia";

/** Berkas garis wilayah yang di-vendor ke `public/geo/`. */
export const JALUR_GEO = "/geo/indonesia-provinsi.geojson";

/**
 * Muat garis wilayah provinsi Indonesia sekali per halaman.
 *
 * Gagal memuat ≠ peta kosong: pemanggil tetap menggambar laut, penanda, dan
 * legenda, lalu menyebut sebab kegagalannya (lihat `PetaKonteks`).
 */
export function usePetaIndonesia() {
  const [provinsi, setProvinsi] = useState<Provinsi[]>([]);
  const [memuat, setMemuat] = useState(true);
  const [galat, setGalat] = useState<string | null>(null);

  useEffect(() => {
    let batal = false;
    fetch(JALUR_GEO, { credentials: "same-origin" })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((data: unknown) => {
        if (batal) return;
        const daftar = bacaPetaGeoJSON(data);
        setProvinsi(daftar);
        if (daftar.length === 0) setGalat("berkas garis wilayah tidak berisi provinsi");
      })
      .catch((err: unknown) => {
        if (batal) return;
        setGalat(
          `garis wilayah tidak dapat dimuat: ${err instanceof Error ? err.message : String(err)}`,
        );
      })
      .finally(() => {
        if (!batal) setMemuat(false);
      });
    return () => {
      batal = true;
    };
  }, []);

  return { provinsi, memuat, galat };
}
