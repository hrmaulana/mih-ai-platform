import { lazy, Suspense, useEffect, useRef, useState } from "react";
import {
  Routes,
  Route,
  NavLink,
  Navigate,
  Link,
  Outlet,
  useLocation,
  useParams,
} from "react-router-dom";
import { api, type User } from "./api";
import Login from "./pages/Login";
import Playground from "./pages/Playground";
import Documents from "./pages/Documents";
import DocumentGraph from "./pages/DocumentGraph";
import Admin from "./pages/Admin";
import Metrics from "./pages/Metrics";

import PortalLayout from "./pages/portal/PortalLayout";
import PortalHome from "./pages/portal/PortalHome";
import PortalDeputy from "./pages/portal/PortalDeputy";
import PortalUnit from "./pages/portal/PortalUnit";
import { PortalNews, PortalNewsDetail } from "./pages/portal/PortalNews";
import {
  PortalPublication,
  PortalPublicationDetail,
} from "./pages/portal/PortalPublication";
import PortalLayanan from "./pages/portal/PortalLayanan";
import PortalDashboard from "./pages/portal/PortalDashboard";
import EarlyWarning from "./pages/portal/EarlyWarning";
import KonteksSituasi from "./pages/KonteksSituasi";
import DataEkonomiDaerah from "./pages/portal/DataEkonomiDaerah";
import RenstraPmp from "./pages/portal/RenstraPmp";
const RenstraDigital = lazy(() => import("./pages/portal/RenstraDigital"));
import { externalDashboards, portalImages } from "./data/portal";

const navClass = ({ isActive }: { isActive: boolean }) =>
  `text-[15px] font-bold transition-colors ${
    isActive ? "text-blue-900" : "text-slate-700 hover:text-blue-900"
  }`;

/* ===== Route wrapper untuk path params ===== */
function NewsDetailRoute() {
  const { slug } = useParams();
  return <PortalNewsDetail slug={slug!} />;
}
function PublicationDetailRoute() {
  const { slug } = useParams();
  return <PortalPublicationDetail slug={slug!} />;
}
function UnitRoute() {
  const { slug } = useParams();
  return <PortalUnit slug={slug!} />;
}
function LeaderRoute() {
  const { slug } = useParams();
  return <PortalUnit slug={slug!} mode="leader" />;
}
function LayananRoute() {
  return <PortalLayanan />;
}
function DashboardRoute() {
  const { slug } = useParams();
  return <PortalDashboard slug={slug!} />;
}

/* ===== Internal (logged-in) ===== */
function Topbar() {
  const today = new Date().toLocaleDateString("id-ID", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
  return (
    <div className="bg-blue-950 text-white">
      <div className="container flex min-h-[44px] items-center gap-[18px] text-sm">
        <span>{today}</span>
        <span aria-hidden className="h-[22px] w-px bg-white/20" />
        <span className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3.5 py-1">
          <strong>ID</strong> Indonesia
        </span>
        <span className="ml-auto hidden text-xs text-slate-300 md:block">
          Macro Intelligence Hub (MIH) Kedeputian PMP
        </span>
      </div>
    </div>
  );
}

/* Sticky white site header with wordmark + nav + user (mirrors template .site-header) */
function SiteHeader({ user, onLogout }: { user: User; onLogout: () => void }) {
  const [mobileOpen, setMobileOpen] = useState(false);

  const closeMobile = () => setMobileOpen(false);
  const dashboards = externalDashboards;

  return (
    <header className="sticky top-0 z-50 bg-white shadow-[0_1px_12px_rgba(15,23,42,0.08)]">
      <div className="container flex min-h-[80px] items-center justify-between gap-6">
        <Link to="/" className="flex items-center" onClick={closeMobile}>
          <img className="h-10 w-auto" src={portalImages.logoDark} alt="PMP Logo" />
        </Link>

        {/* Desktop nav */}
        <nav className="hidden items-center gap-7 lg:flex">
          <NavLink to="/playground" className={navClass} onClick={closeMobile}>
            Playground
          </NavLink>
          <NavLink to="/konteks-situasi" className={navClass} onClick={closeMobile}>
            Konteks Situasi
          </NavLink>
          <div className="group relative">
            <button className="text-[15px] font-bold text-slate-700 transition-colors hover:text-blue-900">
              Dokumen ▾
            </button>
            <div className="invisible absolute left-0 top-full z-50 w-56 rounded-lg border border-slate-200 bg-white py-2 opacity-0 shadow-lg transition-all group-hover:visible group-hover:opacity-100">
              <Link to="/documents" className="block px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-blue-50 hover:text-blue-900" onClick={closeMobile}>Daftar Dokumen</Link>
              <Link to="/documents/relasi" className="block px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-blue-50 hover:text-blue-900" onClick={closeMobile}>Relasi Dokumen</Link>
            </div>
          </div>
          {/* "Admin"/CMS sudah dipindah ke header portal (home), bukan di grup internal */}
            {user.is_admin && (
              <NavLink to="/admin/metrics" className={navClass} onClick={closeMobile}>
                Log Harian
              </NavLink>
            )}
          <div className="group relative">
            <button className="text-[15px] font-bold text-slate-700 transition-colors hover:text-blue-900">
              Dashboard ▾
            </button>
            <div className="invisible absolute left-0 top-full z-50 w-56 rounded-lg border border-slate-200 bg-white py-2 opacity-0 shadow-lg transition-all group-hover:visible group-hover:opacity-100">
              {dashboards.map((d) => (
                <Link key={d.slug} to={`/dashboard/${d.slug}`} className="block px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-blue-50 hover:text-blue-900" onClick={closeMobile}>{d.title}</Link>
              ))}
            </div>
          </div>
        </nav>

        {/* User info + toggle */}
        <div className="flex items-center gap-4">
          <span className="hidden text-sm font-semibold text-slate-600 sm:block">{user.name}</span>
          <button onClick={onLogout} className="hidden sm:inline-flex rounded-md border border-slate-200 bg-white px-4 py-2 text-sm font-extrabold text-slate-800 transition-colors hover:border-blue-900 hover:text-blue-900">Keluar</button>
          <button className="inline-flex items-center justify-center rounded-lg border border-slate-200 px-3 py-2 text-sm font-bold text-slate-700 lg:hidden" onClick={() => setMobileOpen((o) => !o)}>
            {mobileOpen ? "Tutup" : "Menu"}
          </button>
        </div>
      </div>

      {/* Mobile nav */}
      {mobileOpen && (
        <nav className="border-t border-slate-100 bg-white lg:hidden">
          <Link to="/playground" className="block border-b border-slate-100 px-4 py-3 font-bold text-slate-800" onClick={closeMobile}>Playground</Link>
          <Link to="/konteks-situasi" className="block border-b border-slate-100 px-4 py-3 font-bold text-slate-800" onClick={closeMobile}>Konteks Situasi</Link>
          <Link to="/documents" className="block border-b border-slate-100 px-4 py-3 font-bold text-slate-800" onClick={closeMobile}>Daftar Dokumen</Link>
          <Link to="/documents/relasi" className="block border-b border-slate-100 px-4 py-3 font-bold text-slate-800" onClick={closeMobile}>Relasi Dokumen</Link>

          {dashboards.map((d) => (
            <Link key={d.slug} to={`/dashboard/${d.slug}`} className="block border-b border-slate-100 px-4 py-3 font-bold text-slate-800" onClick={closeMobile}>{d.title}</Link>
          ))}
          <button onClick={() => { closeMobile(); onLogout(); }} className="block w-full px-4 py-3 text-left font-bold text-red-600">Keluar</button>
        </nav>
      )}
    </header>
  );
}

/* Blue-950 footer with Navigasi/Kontak columns (mirrors template .footer) */
function Footer() {
  return (
    <footer className="mt-20 bg-blue-950 text-white">
      <div className="container grid gap-9 py-14 lg:grid-cols-[1.4fr_1fr_1fr]">
        <div>
          <div className="flex items-center gap-3">
            <img src="/favicon.svg" alt="PMP Logo" className="h-11 w-auto" />
            <span className="text-lg font-extrabold">Kedeputian Makro</span>
          </div>
          <p className="mt-4 text-sm leading-relaxed text-slate-300">
            Platform internal kedeputian untuk menjawab pertanyaan atas dokumen
            perencanaan makro pembangunan, mengelola koleksi dokumen, serta
            memantau kinerja layanan.
          </p>
        </div>
        <div>
          <h3 className="text-base font-extrabold">Navigasi</h3>
          <div className="mt-4 grid gap-2.5 text-sm">
            <Link to="/playground" className="text-slate-300 hover:text-white">
              Playground
            </Link>
            <Link to="/documents" className="text-slate-300 hover:text-white">
              Dokumen
            </Link>
            <Link to="/admin" className="text-slate-300 hover:text-white">
              Admin
            </Link>
          </div>
        </div>
        <div>
          <h3 className="text-base font-extrabold">Kontak</h3>
          <div className="mt-4 grid gap-2.5 text-sm text-slate-300">
            <p>Kedeputian Bidang Perencanaan Makro Pembangunan, Bappenas</p>
            <p>Jalan Taman Suropati No. 2, Jakarta Pusat</p>
            <p>makro@bappenas.go.id</p>
          </div>
        </div>
      </div>
      <div className="border-t border-white/10">
        <div className="container flex flex-wrap justify-between gap-4 py-4 text-sm text-slate-300">
          <span>
            © {new Date().getFullYear()} Kedeputian Makro. All rights reserved.
          </span>
          <span>Developed by PMP</span>
        </div>
      </div>
    </footer>
  );
}

/* Layout aplikasi internal (Playground/Documents/Admin) */
function InternalLayout({
  user,
  onLogout,
}: {
  user: User;
  onLogout: () => void;
}) {
  return (
    <div className="min-h-screen">
      <Topbar />
      <SiteHeader user={user} onLogout={onLogout} />
      <main className="container pt-10">
        <Outlet />
      </main>
      <Footer />
    </div>
  );
}

/** Rute portal publik — dipakai saat belum login maupun sudah login
 *  (hanya elemen layout pembungkusnya yang berbeda). */
const portalRoutes = [
  <Route key="home" path="/" element={<PortalHome />} />,
  <Route key="berita" path="/berita" element={<PortalNews />} />,
  <Route key="berita-slug" path="/berita/:slug" element={<NewsDetailRoute />} />,
  <Route key="publikasi" path="/publikasi" element={<PortalPublication />} />,
  <Route
    key="publikasi-slug"
    path="/publikasi/:slug"
    element={<PublicationDetailRoute />}
  />,
  <Route key="profil-kedeputian" path="/profil/kedeputian" element={<PortalDeputy />} />,
  <Route key="profil-unit" path="/profil/unit/:slug" element={<UnitRoute />} />,
  <Route key="profil-pimpinan" path="/profil/pimpinan/:slug" element={<LeaderRoute />} />,
  // `:jenis` harus berupa param (bukan literal "jenis-layanan") supaya
  // PortalLayanan bisa membaca useParams().jenis.
  <Route key="layanan-detail" path="/layanan/:jenis/:slug" element={<LayananRoute />} />,
  <Route key="layanan" path="/layanan/:jenis" element={<LayananRoute />} />,
  <Route key="early-warning" path="/dashboard/early-warning" element={<EarlyWarning />} />,
  <Route key="konteks-situasi" path="/konteks-situasi" element={<KonteksSituasi />} />,
  <Route key="renstra-pmp" path="/renstra-pmp" element={<RenstraPmp />} />,
  <Route
    key="renstra-digital"
    path="/renstra-digital"
    element={
      <Suspense fallback={<div className="p-8">Memuat Renstra Digital…</div>}>
        <RenstraDigital />
      </Suspense>
    }
  />,
  // Data Ekonomi Daerah — halaman internal (bukan iframe), didaftarkan SEBELUM
  // wildcard /dashboard/:slug agar tidak tertangkap route dashboard eksternal.
  <Route key="data-ekonomi" path="/dashboard/data-ekonomi-daerah" element={<DataEkonomiDaerah />} />,
  <Route key="dashboard-slug" path="/dashboard/:slug" element={<DashboardRoute />} />,
];

/**
 * Scroll ke atas setiap pindah halaman.
 *
 * Pengecualian: perpindahan ANTAR-LAYANAN di halaman Layanan
 * (/layanan/jenis-layanan/<slug>) — di situ sidebar kiri tetap dan isi kanan
 * berganti di tempat, jadi halaman tidak boleh melompat ke atas.
 */
function ScrollToTop() {
  const { pathname } = useLocation();
  const sebelumnya = useRef(pathname);

  useEffect(() => {
    // cocok untuk halaman daftar (/layanan/jenis-layanan) maupun detail (/…/<slug>)
    const diJenisLayanan = (p: string) =>
      p === "/layanan/jenis-layanan" || p.startsWith("/layanan/jenis-layanan/");
    const gantiIsiSamping = diJenisLayanan(sebelumnya.current) && diJenisLayanan(pathname);

    if (!gantiIsiSamping) {
      window.scrollTo({ top: 0, left: 0, behavior: "auto" });
    }
    sebelumnya.current = pathname;
  }, [pathname]);

  return null;
}

export default function App() {
  /* ===Development By Pass Login === 
  const FRONTEND_ONLY = true;

  const MOCK_USER: User = {
    id: 1,
    name: "Admin Preview",
    email: "admin@localhost",
    unit_kerja: "Preview",
    is_admin: true,
  };

  const [user, setUser] = useState<User | null>(
    FRONTEND_ONLY ? MOCK_USER : null,
  );

  const [loading, setLoading] = useState(!FRONTEND_ONLY);

  useEffect(() => {
    if (FRONTEND_ONLY) return;

    api
      .me()
      .then((r) => setUser(r.user))
      .catch(() => setUser(null))
      .finally(() => setLoading(false));
  }, []);

  ==== Development By Pass Login === */

  /* ===Production=== */
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api
      .me()
      .then((r) => setUser(r.user))
      .catch(() => setUser(null))
      .finally(() => setLoading(false));
  }, []);

  /* ===== Production === */

  if (loading)
    return (
      <div className="flex h-screen items-center justify-center">Memuat…</div>
    );

  /* ===== Guest: landing publik + login ===== */
  if (!user) {
    return (
      <>
        <ScrollToTop />
        <Routes>
          <Route element={<PortalLayout />}>
            {portalRoutes}
          </Route>
          <Route path="/login" element={<Login onLogin={setUser} />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </>
    );
  }

  /* ===== User: internal app ===== */
  const handleLogout = () => api.logout().finally(() => setUser(null));

  return (
    <>
      <ScrollToTop />
      <Routes>
      {/* Landing page tetap tampil saat login — menu/tautan private ikut muncul.
          Dashboard route di sini agar halaman dashboard memakai chrome portal. */}
      <Route element={<PortalLayout user={user} onLogout={handleLogout} />}>
        {portalRoutes}
      </Route>

      {/* Aplikasi internal (dari header landing via "Agen AI") */}
      <Route element={<InternalLayout user={user} onLogout={handleLogout} />}>
        <Route path="/playground" element={<Playground />} />
        <Route path="/documents" element={<Documents />} />
        <Route path="/documents/relasi" element={<DocumentGraph />} />
        <Route
          path="/admin"
          element={user.is_admin ? <Admin /> : <Navigate to="/playground" />}
        />
          <Route
            path="/admin/metrics"
            element={user.is_admin ? <Metrics /> : <Navigate to="/playground" />}
          />
      </Route>

      <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </>
  );
}
