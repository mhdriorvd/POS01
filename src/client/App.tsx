import { useCallback, useEffect, useState } from 'react';
import {
  BrowserRouter,
  Link,
  Navigate,
  Outlet,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from 'react-router-dom';
import { StateView } from './components/ui/StateView';
import { AdminShell } from './features/admin/AdminShell';
import { CouponSettingsPage } from './features/admin/CouponSettingsPage';
import { InventoryBatchPage } from './features/admin/InventoryBatchPage';
import { MenuRecipePage } from './features/admin/MenuRecipePage';
import { TableQrPage } from './features/admin/TableQrPage';
import { LoginPage } from './features/auth/LoginPage';
import { KdsPage } from './features/kds/KdsPage';
import { PosPage } from './features/pos/PosPage';
import { QrMenuPage } from './features/qr-menu/QrMenuPage';
import {
  ApiError,
  authApi,
  setUnauthorizedHandler,
  settingsApi,
  type PublicUserDto,
} from './lib/api';

function RoutePlaceholder({
  docTitle,
  title,
  description,
  showLoginLink = false,
}: {
  docTitle: string;
  title: string;
  description: string;
  showLoginLink?: boolean;
}) {
  useEffect(() => {
    document.title = docTitle;
  }, [docTitle]);

  return (
    <div className="mx-auto flex min-h-screen max-w-3xl flex-col px-4 py-8">
      <header className="mb-6 border-b border-[var(--color-border-divider)] pb-4">
        <h1 className="text-[1.375rem] font-extrabold tracking-tight text-[var(--color-text-primary)]">
          {title}
        </h1>
        <p className="mt-1 text-[0.875rem] text-[var(--color-text-secondary)]">
          Sistem kasir kedai kopi POS01
        </p>
      </header>
      <main id="main-content" tabIndex={-1} className="flex-1 space-y-4">
        <StateView status="empty" title={title} description={description} />
        {showLoginLink ? (
          <div className="flex justify-center">
            <Link
              to="/login"
              className="pressable inline-flex min-h-[48px] items-center justify-center rounded-[var(--radius-md)] border border-[var(--color-border-control)] bg-[var(--color-surface)] px-5 text-[0.875rem] font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]"
            >
              Masuk ke Panel Admin
            </Link>
          </div>
        ) : null}
      </main>
    </div>
  );
}

function ReportsPlaceholder() {
  useEffect(() => {
    document.title = 'Laporan | POS01';
  }, []);

  return (
    <div className="space-y-6">
      <header className="border-b border-[var(--color-border-divider)] pb-4">
        <h1 className="text-[1.5rem] font-extrabold tracking-tight text-[var(--color-text-primary)]">
          Ringkasan Laporan
        </h1>
        <p className="mt-1 text-[0.875rem] text-[var(--color-text-secondary)]">
          Segera tersedia: Laporan omzet bersih, komisi ojol, HPP, dan selisih shift kasir.
        </p>
      </header>
      <StateView
        status="empty"
        title="Modul laporan belum diaktifkan."
        description="Gunakan menu Stok & Bahan atau Menu & Resep untuk menyiapkan data HPP sambil menunggu modul laporan tersedia."
      />
      <div>
        <Link
          to="/admin/inventory"
          className="pressable inline-flex min-h-[48px] items-center justify-center rounded-[var(--radius-md)] border border-[var(--color-border-control)] bg-[var(--color-surface)] px-4 text-[0.875rem] font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]"
        >
          Kembali ke Stok & Bahan
        </Link>
      </div>
    </div>
  );
}

export function PosGuard({
  user,
  checking,
  authError,
  outletName,
  onRetry,
  onUserSwitched,
  onLogout,
}: {
  user: PublicUserDto | null;
  checking: boolean;
  authError: string;
  outletName: string;
  onRetry: () => void;
  onUserSwitched: (nextUser: PublicUserDto) => void;
  onLogout: () => void;
}) {
  const location = useLocation();

  useEffect(() => {
    if (checking) {
      document.title = 'Memeriksa sesi | POS01';
    } else if (authError) {
      document.title = 'Gagal memeriksa sesi | POS01';
    } else if (user && user.role !== 'OWNER' && user.role !== 'CASHIER') {
      document.title = 'Akses ditolak | POS01';
    }
  }, [checking, authError, user]);

  if (checking) {
    return (
      <main
        id="main-content"
        tabIndex={-1}
        className="mx-auto flex min-h-screen max-w-xl items-center justify-center px-4"
      >
        <div className="w-full">
          <StateView status="loading" title="Memeriksa sesi masuk..." />
        </div>
      </main>
    );
  }

  if (authError) {
    return (
      <main
        id="main-content"
        tabIndex={-1}
        className="mx-auto flex min-h-screen max-w-xl items-center justify-center px-4"
      >
        <div className="w-full">
          <StateView
            status="error"
            title="Sesi kasir gagal diperiksa."
            description={authError}
            actionLabel="Coba lagi"
            onAction={onRetry}
          />
        </div>
      </main>
    );
  }

  if (!user) {
    return <Navigate to="/login" state={{ from: location.pathname }} replace />;
  }

  if (user.role !== 'OWNER' && user.role !== 'CASHIER') {
    return (
      <main
        id="main-content"
        tabIndex={-1}
        className="mx-auto flex min-h-screen max-w-xl items-center justify-center px-4"
      >
        <div className="w-full space-y-4">
          <StateView
            status="error"
            title="Akses khusus Kasir dan Pemilik kafe."
            description={`Akun ${user.name} tidak memiliki izin untuk membuka layar kasir.`}
            actionLabel="Keluar"
            onAction={onLogout}
          />
        </div>
      </main>
    );
  }

  return (
    <PosPage
      currentUser={user}
      outletName={outletName}
      onUserSwitched={onUserSwitched}
      onLogout={onLogout}
    />
  );
}

export function KdsGuard({
  user,
  checking,
  authError,
  outletName,
  onRetry,
  onLogout,
}: {
  user: PublicUserDto | null;
  checking: boolean;
  authError: string;
  outletName: string;
  onRetry: () => void;
  onLogout: () => void;
}) {
  const location = useLocation();

  useEffect(() => {
    if (checking) {
      document.title = 'Memeriksa sesi | POS01';
    } else if (authError) {
      document.title = 'Gagal memeriksa sesi | POS01';
    } else if (
      user &&
      user.role !== 'OWNER' &&
      user.role !== 'CASHIER' &&
      user.role !== 'BARISTA' &&
      user.role !== 'KITCHEN'
    ) {
      document.title = 'Akses ditolak | POS01';
    }
  }, [checking, authError, user]);

  if (checking) {
    return (
      <main
        id="main-content"
        tabIndex={-1}
        className="mx-auto flex min-h-screen max-w-xl items-center justify-center px-4"
      >
        <div className="w-full">
          <StateView status="loading" title="Memeriksa sesi masuk..." />
        </div>
      </main>
    );
  }

  if (authError) {
    return (
      <main
        id="main-content"
        tabIndex={-1}
        className="mx-auto flex min-h-screen max-w-xl items-center justify-center px-4"
      >
        <div className="w-full">
          <StateView
            status="error"
            title="Sesi KDS gagal diperiksa."
            description={authError}
            actionLabel="Coba lagi"
            onAction={onRetry}
          />
        </div>
      </main>
    );
  }

  if (!user) {
    return <Navigate to="/login" state={{ from: location.pathname }} replace />;
  }

  if (
    user.role !== 'OWNER' &&
    user.role !== 'CASHIER' &&
    user.role !== 'BARISTA' &&
    user.role !== 'KITCHEN'
  ) {
    return (
      <main
        id="main-content"
        tabIndex={-1}
        className="mx-auto flex min-h-screen max-w-xl items-center justify-center px-4"
      >
        <div className="w-full space-y-4">
          <StateView
            status="error"
            title="Akses khusus tim operasional kafe."
            description={`Akun ${user.name} tidak memiliki izin untuk membuka layar dapur dan bar.`}
            actionLabel="Keluar"
            onAction={onLogout}
          />
        </div>
      </main>
    );
  }

  return <KdsPage currentUser={user} outletName={outletName} onLogout={onLogout} />;
}

function AdminGuard({
  user,
  checking,
  authError,
  outletName,
  onRetry,
  onLogout,
}: {
  user: PublicUserDto | null;
  checking: boolean;
  authError: string;
  outletName: string;
  onRetry: () => void;
  onLogout: () => void;
}) {
  const location = useLocation();

  useEffect(() => {
    if (checking) {
      document.title = 'Memeriksa sesi | POS01';
    } else if (authError) {
      document.title = 'Gagal memeriksa sesi | POS01';
    } else if (user && user.role !== 'OWNER') {
      document.title = 'Akses ditolak | POS01';
    }
  }, [checking, authError, user]);

  if (checking) {
    return (
      <main
        id="main-content"
        tabIndex={-1}
        className="mx-auto flex min-h-screen max-w-xl items-center justify-center px-4"
      >
        <div className="w-full">
          <StateView status="loading" title="Memeriksa sesi masuk..." />
        </div>
      </main>
    );
  }

  if (authError) {
    return (
      <main
        id="main-content"
        tabIndex={-1}
        className="mx-auto flex min-h-screen max-w-xl items-center justify-center px-4"
      >
        <div className="w-full">
          <StateView
            status="error"
            title="Sesi admin gagal diperiksa."
            description={authError}
            actionLabel="Coba lagi"
            onAction={onRetry}
          />
        </div>
      </main>
    );
  }

  if (!user) {
    return <Navigate to="/login" state={{ from: location.pathname }} replace />;
  }

  if (user.role !== 'OWNER') {
    return (
      <main
        id="main-content"
        tabIndex={-1}
        className="mx-auto flex min-h-screen max-w-xl items-center justify-center px-4"
      >
        <div className="w-full space-y-4">
          <StateView
            status="error"
            title="Akses khusus Pemilik kafe."
            description={`Akun ${user.name} tidak memiliki izin untuk membuka panel admin.`}
            actionLabel="Keluar"
            onAction={onLogout}
          />
        </div>
      </main>
    );
  }

  return (
    <AdminShell outletName={outletName} userName={user.name} onLogout={onLogout}>
      <Outlet />
    </AdminShell>
  );
}

function AppRoutes() {
  const navigate = useNavigate();
  const [user, setUser] = useState<PublicUserDto | null>(null);
  const [outletName, setOutletName] = useState('');
  const [checking, setChecking] = useState(true);
  const [authError, setAuthError] = useState('');

  const loadSession = useCallback(async () => {
    setChecking(true);
    setAuthError('');
    try {
      const meRes = await authApi.me();
      setUser(meRes.user);
      try {
        const settingsRes = await settingsApi.getSettings();
        setOutletName(settingsRes.outlet.name);
      } catch {
        setOutletName('');
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setUser(null);
      } else {
        setAuthError(
          err instanceof ApiError
            ? err.message
            : 'Koneksi ke server terputus saat memeriksa sesi.',
        );
      }
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setUser(null);
      setOutletName('');
      setAuthError('');
      navigate('/login', { replace: true });
    });
    return () => {
      setUnauthorizedHandler(null);
    };
  }, [navigate]);

  useEffect(() => {
    void loadSession();
  }, [loadSession]);

  const handleLoginSuccess = useCallback(async (loggedInUser: PublicUserDto) => {
    setUser(loggedInUser);
    setAuthError('');
    setChecking(false);
    try {
      const settingsRes = await settingsApi.getSettings();
      setOutletName(settingsRes.outlet.name);
    } catch {
      setOutletName('');
    }
  }, []);

  const handleLogout = useCallback(async () => {
    try {
      await authApi.logout();
    } catch {
      // Tetap bersihkan state lokal agar pengguna keluar ke layar masuk
    } finally {
      setUser(null);
      setOutletName('');
      navigate('/login', { replace: true });
    }
  }, [navigate]);

  return (
    <Routes>
      <Route path="/" element={<Navigate to="/admin/inventory" replace />} />
      <Route
        path="/login"
        element={<LoginPage onLoginSuccess={(u) => void handleLoginSuccess(u)} />}
      />
      <Route
        path="/pos"
        element={
          <PosGuard
            user={user}
            checking={checking}
            authError={authError}
            outletName={outletName}
            onRetry={() => void loadSession()}
            onUserSwitched={setUser}
            onLogout={() => void handleLogout()}
          />
        }
      />
      <Route path="/m/:tableCode" element={<QrMenuPage />} />
      <Route
        path="/kds"
        element={
          <KdsGuard
            user={user}
            checking={checking}
            authError={authError}
            outletName={outletName}
            onRetry={() => void loadSession()}
            onLogout={() => void handleLogout()}
          />
        }
      />
      <Route
        path="/admin"
        element={
          <AdminGuard
            user={user}
            checking={checking}
            authError={authError}
            outletName={outletName}
            onRetry={() => void loadSession()}
            onLogout={() => void handleLogout()}
          />
        }
      >
        <Route index element={<Navigate to="/admin/inventory" replace />} />
        <Route path="inventory" element={<InventoryBatchPage />} />
        <Route path="menu" element={<MenuRecipePage />} />
        <Route path="tables" element={<TableQrPage />} />
        <Route
          path="settings"
          element={<CouponSettingsPage onOutletNameChange={setOutletName} />}
        />
        <Route path="reports" element={<ReportsPlaceholder />} />
      </Route>
      <Route
        path="*"
        element={
          <RoutePlaceholder
            docTitle="Halaman tidak ditemukan | POS01"
            title="Halaman tidak ditemukan"
            description="Periksa kembali alamat rute yang dibuka."
            showLoginLink
          />
        }
      />
    </Routes>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <AppRoutes />
    </BrowserRouter>
  );
}
