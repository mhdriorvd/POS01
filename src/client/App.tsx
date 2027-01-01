import { useCallback, useEffect, useRef, useState } from 'react';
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
import { DailyDecisionDashboard } from './features/admin/DailyDecisionDashboard';
import { InventoryBatchPage } from './features/admin/InventoryBatchPage';
import { MenuRecipePage } from './features/admin/MenuRecipePage';
import { ReportsPage } from './features/admin/ReportsPage';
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
import { roleHomePath } from './lib/roleHome';
import { APP_NAME, pageTitle } from '../shared/brand';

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
        <h1 className="text-heading font-extrabold tracking-tight text-[var(--color-text-primary)]">
          {title}
        </h1>
        <p className="mt-1 text-body text-[var(--color-text-secondary)]">
          {APP_NAME} point of sale
        </p>
      </header>
      <main id="main-content" tabIndex={-1} className="flex-1 space-y-4">
        <StateView status="empty" title={title} description={description} />
        {showLoginLink ? (
          <div className="flex justify-center">
            <Link
              to="/login"
              className="pressable inline-flex min-h-[48px] items-center justify-center rounded-[var(--radius-md)] bg-[var(--color-surface-subtle)] px-5 text-body font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle-hover)]"
            >
              Sign in to the admin panel
            </Link>
          </div>
        ) : null}
      </main>
    </div>
  );
}

/**
 * The `/` route: sends a signed-in person to their own screen and everyone else to sign-in.
 * `offlineUser` is the saved cashier session used when the server cannot be reached.
 */
export function RoleHome({
  user,
  checking,
  authError,
  offlineUser,
  onRetry,
}: {
  user: PublicUserDto | null;
  checking: boolean;
  authError: string;
  offlineUser: PublicUserDto | null;
  onRetry: () => void;
}) {
  useEffect(() => {
    if (checking) {
      document.title = pageTitle('Checking session');
    } else if (authError && !offlineUser) {
      document.title = pageTitle('Session check failed');
    }
  }, [checking, authError, offlineUser]);

  if (checking) {
    return (
      <main
        id="main-content"
        tabIndex={-1}
        className="mx-auto flex min-h-screen max-w-xl items-center justify-center px-4"
      >
        <div className="w-full">
          <StateView status="loading" title="Checking your session..." />
        </div>
      </main>
    );
  }

  if (authError) {
    if (offlineUser) {
      return <Navigate to="/pos" replace />;
    }
    return (
      <main
        id="main-content"
        tabIndex={-1}
        className="mx-auto flex min-h-screen max-w-xl items-center justify-center px-4"
      >
        <div className="w-full">
          <StateView
            status="error"
            title="Couldn't check your session."
            description={authError}
            actionLabel="Try again"
            onAction={onRetry}
          />
        </div>
      </main>
    );
  }

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  return <Navigate to={roleHomePath(user.role)} replace />;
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
      document.title = pageTitle('Checking session');
    } else if (authError) {
      document.title = pageTitle('Session check failed');
    } else if (user && user.role !== 'OWNER' && user.role !== 'CASHIER') {
      document.title = pageTitle('Access denied');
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
          <StateView status="loading" title="Checking your session..." />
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
            title="Couldn't check the cashier session."
            description={authError}
            actionLabel="Try again"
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
            title="Only cashiers and the cafe owner can open this screen."
            description={`${user.name} doesn't have access to the cashier screen.`}
            actionLabel="Sign out"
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
      document.title = pageTitle('Checking session');
    } else if (authError) {
      document.title = pageTitle('Session check failed');
    } else if (
      user &&
      user.role !== 'OWNER' &&
      user.role !== 'CASHIER' &&
      user.role !== 'BARISTA' &&
      user.role !== 'KITCHEN'
    ) {
      document.title = pageTitle('Access denied');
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
          <StateView status="loading" title="Checking your session..." />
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
            title="Couldn't check the KDS session."
            description={authError}
            actionLabel="Try again"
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
            title="Only the cafe operations team can open this screen."
            description={`${user.name} doesn't have access to the kitchen and bar screen.`}
            actionLabel="Sign out"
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
      document.title = pageTitle('Checking session');
    } else if (authError) {
      document.title = pageTitle('Session check failed');
    } else if (user && user.role !== 'OWNER') {
      document.title = pageTitle('Access denied');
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
          <StateView status="loading" title="Checking your session..." />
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
            title="Couldn't check the admin session."
            description={authError}
            actionLabel="Try again"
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
            title="Only the cafe owner can open this screen."
            description={`${user.name} doesn't have access to the admin panel.`}
            actionLabel="Sign out"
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

export function AppRoutes() {
  const navigate = useNavigate();
  const location = useLocation();
  // Guest QR menu (/m/...) never uses a staff session, so checking it there
  // only produces a 401 in the customer's browser console.
  const isGuestRoute = location.pathname.startsWith('/m/');
  const sessionCheckedRef = useRef(false);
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
            : 'Lost the connection to the server while checking your session.',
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
    if (isGuestRoute || sessionCheckedRef.current) {
      return;
    }
    sessionCheckedRef.current = true;
    void loadSession();
  }, [isGuestRoute, loadSession]);

  const handleLoginSuccess = useCallback(async (loggedInUser: PublicUserDto) => {
    sessionCheckedRef.current = true;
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
      <Route
        path="/"
        element={
          <RoleHome
            user={user}
            checking={checking}
            authError={authError}
            offlineUser={null}
            onRetry={() => void loadSession()}
          />
        }
      />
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
        <Route index element={<DailyDecisionDashboard />} />
        <Route path="inventory" element={<InventoryBatchPage />} />
        <Route path="menu" element={<MenuRecipePage />} />
        <Route path="tables" element={<TableQrPage />} />
        <Route
          path="settings"
          element={<CouponSettingsPage onOutletNameChange={setOutletName} />}
        />
        <Route path="reports" element={<ReportsPage />} />
      </Route>
      <Route
        path="*"
        element={
          <RoutePlaceholder
            docTitle={pageTitle('Page not found')}
            title="Page not found"
            description="Check the address you opened."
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
