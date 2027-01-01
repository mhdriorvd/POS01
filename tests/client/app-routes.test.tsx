import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { AppRoutes, RoleHome } from '../../src/client/App';
import type { PosPageProps } from '../../src/client/features/pos/PosPage';
import { setUnauthorizedHandler, type PublicUserDto, type ShiftDto } from '../../src/client/lib/api';
import { cacheCatalogSnapshot, clearOfflineDb } from '../../src/client/lib/offlineDb';
import {
  readOfflineSession,
  saveOfflineSession,
  usableOfflineSession,
} from '../../src/client/lib/offlineSession';
import type { Role } from '../../src/shared/types';

// The role screens are heavy and fetch their own data; these tests only care where the
// router lands, so each one is swapped for a marker. The offline cashier tests switch the
// real cashier screen back on.
const posScreen = vi.hoisted(() => ({
  real: false,
  /** The person the marker's "Test switch cashier" button switches to, as a PIN switch would. */
  switchTo: null as PublicUserDto | null,
}));
vi.mock('../../src/client/features/pos/PosPage', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/client/features/pos/PosPage')>();
  return {
    ...actual,
    PosPage: (props: PosPageProps) =>
      posScreen.real ? (
        <actual.PosPage {...props} />
      ) : (
        <div>
          Cashier screen
          <button type="button" onClick={props.onLogout}>
            Test sign out
          </button>
          <button
            type="button"
            onClick={() => {
              if (posScreen.switchTo) props.onUserSwitched?.(posScreen.switchTo);
            }}
          >
            Test switch cashier
          </button>
        </div>
      ),
  };
});
vi.mock('../../src/client/features/kds/KdsPage', () => ({
  KdsPage: () => <div>Kitchen and bar screen</div>,
}));
vi.mock('../../src/client/features/admin/InventoryBatchPage', () => ({
  InventoryBatchPage: () => <div>Stock screen</div>,
}));
// The update notice keeps its waiting update in a module, so here it is a marker: the component
// itself is covered in update-notice.test.tsx, and these tests only ask where it is mounted.
vi.mock('../../src/client/components/UpdateNotice', () => ({
  UpdateNotice: () => <div data-testid="update-notice" />,
}));

const originalFetch = globalThis.fetch;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeUser(role: Role): PublicUserDto {
  return {
    id: `u-${role.toLowerCase()}`,
    outlet_id: 'out-1',
    name: `Test ${role.toLowerCase()}`,
    email: `${role.toLowerCase()}@kafe.id`,
    role,
    is_active: true,
    has_pin: true,
    created_at: '2026-12-23T00:00:00.000Z',
    updated_at: '2026-12-23T00:00:00.000Z',
  };
}

interface MockReply {
  status: number;
  body: unknown;
}

const SIGNED_OUT: MockReply = {
  status: 401,
  body: { error: 'Sesi tidak ditemukan.', code: 'UNAUTHORIZED' },
};

function signedInAs(role: Role): MockReply {
  return { status: 200, body: { user: makeUser(role) } };
}

function mockFetch(replies: { me?: () => MockReply; login?: MockReply } = {}) {
  const fetchMock = vi.fn((input: RequestInfo | URL) => {
    const url = String(input);
    if (url.startsWith('/api/auth/me')) {
      const me = replies.me ? replies.me() : SIGNED_OUT;
      return Promise.resolve(jsonResponse(me.body, me.status));
    }
    if (url.startsWith('/api/auth/login') && replies.login) {
      return Promise.resolve(jsonResponse(replies.login.body, replies.login.status));
    }
    if (url.startsWith('/api/auth/branding')) {
      return Promise.resolve(jsonResponse({ branding: null }));
    }
    return Promise.resolve(jsonResponse({ error: 'Tidak ditemukan.', code: 'NOT_FOUND' }, 404));
  });
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

function calledUrls(fetchMock: ReturnType<typeof mockFetch>): string[] {
  return fetchMock.mock.calls.map(([input]) => String(input));
}

function CurrentPath() {
  return <div data-testid="current-path">{useLocation().pathname}</div>;
}

function renderAt(entry: string | { pathname: string; state?: unknown }) {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <AppRoutes />
      <CurrentPath />
    </MemoryRouter>,
  );
}

beforeEach(async () => {
  posScreen.real = false;
  posScreen.switchTo = null;
  await clearOfflineDb();
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  setUnauthorizedHandler(null);
  localStorage.clear();
  // The document head is shared between tests, so a manifest link must not leak into the next one.
  document.querySelectorAll('link[rel="manifest"]').forEach((link) => link.remove());
  vi.restoreAllMocks();
});

describe('AppRoutes staff session check', () => {
  it('skips the staff session check on the guest QR menu route', async () => {
    const fetchMock = mockFetch();
    render(
      <MemoryRouter initialEntries={['/m/a01?t=tok-abc']}>
        <AppRoutes />
      </MemoryRouter>,
    );

    // The QR page loads its own public data; wait for that request to go out.
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(calledUrls(fetchMock).some((url) => url.startsWith('/api/auth/me'))).toBe(false);
  });

  it('still checks the staff session once on staff routes and sends a signed-out user to login', async () => {
    const fetchMock = mockFetch();
    render(
      <MemoryRouter initialEntries={['/admin']}>
        <AppRoutes />
      </MemoryRouter>,
    );

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Sign in to your account' }),
    ).toBeInTheDocument();
    expect(calledUrls(fetchMock).filter((url) => url.startsWith('/api/auth/me'))).toHaveLength(1);
  });
});

describe('AppRoutes manifest link', () => {
  it('gives a customer opening the QR menu directly no manifest link', async () => {
    const fetchMock = mockFetch();
    renderAt('/m/a01?t=tok');

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(document.querySelector('link[rel="manifest"]')).toBeNull();
  });

  it('links the manifest on the staff sign-in page', async () => {
    mockFetch();
    renderAt('/login');

    await screen.findByRole('heading', { level: 1, name: 'Sign in to your account' });
    expect(document.querySelectorAll('link[rel="manifest"]')).toHaveLength(1);
  });

  it('drops the manifest link when the route moves from a staff page to the QR menu', async () => {
    mockFetch();
    function GoToMenu() {
      const navigate = useNavigate();
      return (
        <button type="button" onClick={() => navigate('/m/a01?t=tok')}>
          Test open menu
        </button>
      );
    }
    render(
      <MemoryRouter initialEntries={['/login']}>
        <AppRoutes />
        <GoToMenu />
      </MemoryRouter>,
    );

    await screen.findByRole('heading', { level: 1, name: 'Sign in to your account' });
    expect(document.querySelectorAll('link[rel="manifest"]')).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: 'Test open menu' }));

    await waitFor(() => expect(document.querySelector('link[rel="manifest"]')).toBeNull());
  });
});

describe('AppRoutes update notice', () => {
  it('mounts the notice once on a staff page', async () => {
    mockFetch();
    renderAt('/login');

    await screen.findByRole('heading', { level: 1, name: 'Sign in to your account' });
    expect(screen.getAllByTestId('update-notice')).toHaveLength(1);
  });

  it('puts the notice ahead of the page in the document, so a stacked screen shows it as a top bar', async () => {
    mockFetch();
    renderAt('/login');

    const heading = await screen.findByRole('heading', { level: 1, name: 'Sign in to your account' });
    const notice = screen.getByTestId('update-notice');
    expect(notice.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('leaves the guest QR menu without the notice', async () => {
    const fetchMock = mockFetch();
    renderAt('/m/a01?t=tok');

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(screen.queryByTestId('update-notice')).not.toBeInTheDocument();
  });
});

describe('AppRoutes role landing', () => {
  it('sends a signed-out visitor at / to the sign-in page', async () => {
    mockFetch();
    renderAt('/');

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Sign in to your account' }),
    ).toBeInTheDocument();
    expect(screen.getByTestId('current-path')).toHaveTextContent('/login');
  });

  it('shows the session check while / waits for the server', async () => {
    mockFetch({ me: () => signedInAs('CASHIER') });
    renderAt('/');

    expect(screen.getByText('Checking your session...')).toBeInTheDocument();
    expect(await screen.findByText('Cashier screen')).toBeInTheDocument();
  });

  it.each([
    ['KITCHEN', '/kds', 'Kitchen and bar screen'],
    ['BARISTA', '/kds', 'Kitchen and bar screen'],
    ['CASHIER', '/pos', 'Cashier screen'],
    ['OWNER', '/admin/inventory', 'Stock screen'],
  ] as const)('opens the %s screen from /', async (role, path, marker) => {
    mockFetch({ me: () => signedInAs(role) });
    renderAt('/');

    expect(await screen.findByText(marker)).toBeInTheDocument();
    expect(screen.getByTestId('current-path')).toHaveTextContent(path);
  });

  it('offers a retry when / cannot reach the session check, then opens the role screen', async () => {
    let online = false;
    mockFetch({
      me: () =>
        online
          ? signedInAs('CASHIER')
          : { status: 500, body: { error: 'Server error.', code: 'INTERNAL' } },
    });
    renderAt('/');

    expect(await screen.findByText("Couldn't check your session.")).toBeInTheDocument();
    expect(screen.getByTestId('current-path')).toHaveTextContent('/');

    online = true;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('Cashier screen')).toBeInTheDocument();
    expect(screen.getByTestId('current-path')).toHaveTextContent('/pos');
  });

  async function signInFrom(role: Role, from: string) {
    const loginUser = makeUser(role);
    mockFetch({
      login: {
        status: 200,
        body: { token: 'tok', expiresAt: '2026-12-24T00:00:00.000Z', user: loginUser },
      },
    });
    renderAt({ pathname: '/login', state: { from } });

    // Let the signed-out session check settle first so it cannot land after the sign-in.
    await screen.findByRole('heading', { level: 1, name: 'Sign in to your account' });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    fireEvent.change(screen.getByLabelText(/Email/i), { target: { value: loginUser.email } });
    fireEvent.change(screen.getByLabelText(/Password/i), { target: { value: 'rahasia123' } });
    fireEvent.click(screen.getByRole('button', { name: /Sign in/i }));
  }

  it('lands a barista sent to sign-in from /admin/reports on /kds, not on access denied', async () => {
    await signInFrom('BARISTA', '/admin/reports');

    expect(await screen.findByText('Kitchen and bar screen')).toBeInTheDocument();
    expect(screen.getByTestId('current-path')).toHaveTextContent('/kds');
    expect(screen.queryByText(/Only the cafe owner/)).not.toBeInTheDocument();
  });

  it('lands an owner who signs in from /kds on /kds', async () => {
    await signInFrom('OWNER', '/kds');

    expect(await screen.findByText('Kitchen and bar screen')).toBeInTheDocument();
    expect(screen.getByTestId('current-path')).toHaveTextContent('/kds');
  });

  it('lands a cashier who signs in with no usable from on /pos', async () => {
    await signInFrom('CASHIER', 'https://evil.example/admin');

    expect(await screen.findByText('Cashier screen')).toBeInTheDocument();
    expect(screen.getByTestId('current-path')).toHaveTextContent('/pos');
  });
});

describe('RoleHome with an offline session', () => {
  it('opens the cashier screen instead of the session error when a usable snapshot exists', () => {
    render(
      <MemoryRouter initialEntries={['/']}>
        <RoleHome
          user={null}
          checking={false}
          authError="Lost the connection to the server while checking your session."
          offlineUser={makeUser('CASHIER')}
          onRetry={vi.fn()}
        />
        <CurrentPath />
      </MemoryRouter>,
    );

    expect(screen.getByTestId('current-path')).toHaveTextContent('/pos');
  });
});

describe('cashier cold start offline', () => {
  const HOUR_MS = 60 * 60 * 1000;

  function makeShift(status: ShiftDto['status'] = 'OPEN'): ShiftDto {
    return {
      id: 'shift-1',
      outletId: 'out-1',
      openedByUserId: 'u-cashier',
      closedByUserId: null,
      openingCashRp: 100000,
      expectedCashRp: 100000,
      actualCashRp: null,
      varianceRp: null,
      notes: '',
      status,
      openedAt: '2026-12-31T23:00:00.000Z',
      closedAt: null,
    };
  }

  /**
   * The snapshot a cashier leaves behind: signed in, with the shift open. `shiftSavedAt` is when
   * the server last confirmed that shift.
   */
  function seedSnapshot(
    options: { role?: Role; status?: ShiftDto['status']; shiftSavedAt?: number } = {},
  ) {
    saveOfflineSession(
      {
        user: makeUser(options.role ?? 'CASHIER'),
        outletName: 'Kopi Uji',
        activeShift: makeShift(options.status),
      },
      options.shiftSavedAt,
    );
  }

  /** Every request fails the way a fetch with no network does. */
  function mockNetworkDown() {
    const fetchMock = vi.fn(() => Promise.reject(new TypeError('Failed to fetch')));
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    return fetchMock;
  }

  /** The real cashier screen, with the menu it cached the last time it was online. */
  async function useRealCashierScreen() {
    posScreen.real = true;
    await cacheCatalogSnapshot({
      categories: [
        {
          id: 'c1',
          outletId: 'out-1',
          name: 'Kopi',
          sortOrder: 1,
          isActive: true,
          createdAt: '2026-12-23T00:00:00.000Z',
        },
      ],
      products: [],
      deliveryChannels: [],
      taxRules: [],
    });
  }

  function meCalls(fetchMock: { mock: { calls: unknown[][] } }): number {
    return fetchMock.mock.calls.filter(([input]) => String(input).startsWith('/api/auth/me')).length;
  }

  it('opens the cashier screen offline at /pos from a usable snapshot', async () => {
    await useRealCashierScreen();
    seedSnapshot();
    mockNetworkDown();
    renderAt('/pos');

    const pill = await screen.findByRole('button', { name: /^Offline \(/ });
    expect(pill).toHaveTextContent(/^Offline/);
    expect(screen.getByRole('button', { name: 'Profile (Test cashier)' })).toBeInTheDocument();
    expect(screen.queryByText("Couldn't check the cashier session.")).not.toBeInTheDocument();
  });

  it('sends the installed app opened at / offline to the cashier screen', async () => {
    await useRealCashierScreen();
    seedSnapshot();
    mockNetworkDown();
    renderAt('/');

    expect(await screen.findByRole('button', { name: /^Offline \(/ })).toBeInTheDocument();
    expect(screen.getByTestId('current-path')).toHaveTextContent('/pos');
    expect(screen.queryByText("Couldn't check your session.")).not.toBeInTheDocument();
  });

  it('opens the cashier screen from the snapshot when the session check gets a 503', async () => {
    await useRealCashierScreen();
    seedSnapshot();
    globalThis.fetch = vi.fn(() =>
      Promise.resolve(jsonResponse({ error: 'Unavailable.', code: 'UNAVAILABLE' }, 503)),
    ) as unknown as typeof fetch;
    renderAt('/pos');

    expect(await screen.findByRole('button', { name: /^Offline \(/ })).toBeInTheDocument();
    expect(screen.queryByText("Couldn't check the cashier session.")).not.toBeInTheDocument();
  });

  it('sends a 401 to sign-in and clears the snapshot', async () => {
    seedSnapshot();
    mockFetch();
    renderAt('/pos');

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Sign in to your account' }),
    ).toBeInTheDocument();
    expect(readOfflineSession()).toBeNull();
    expect(screen.queryByText('Cashier screen')).not.toBeInTheDocument();
  });

  it('shows the session error when the snapshot is 25 hours old', async () => {
    seedSnapshot({ shiftSavedAt: Date.now() - 25 * HOUR_MS });
    mockNetworkDown();
    renderAt('/pos');

    expect(await screen.findByText("Couldn't check the cashier session.")).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(screen.queryByText('Cashier screen')).not.toBeInTheDocument();
  });

  it('shows the session error when the snapshot was renewed but the shift was last seen 25 hours ago', async () => {
    seedSnapshot({ shiftSavedAt: Date.now() - 25 * HOUR_MS });
    // A later sign-in or session check on the same tablet saves the user again, not the shift.
    saveOfflineSession({ user: makeUser('CASHIER'), outletName: 'Kopi Uji' });
    mockNetworkDown();
    renderAt('/pos');

    expect(await screen.findByText("Couldn't check the cashier session.")).toBeInTheDocument();
    expect(screen.queryByText('Cashier screen')).not.toBeInTheDocument();
  });

  it('shows the session error when the saved shift is closed', async () => {
    seedSnapshot({ status: 'CLOSED' });
    mockNetworkDown();
    renderAt('/pos');

    expect(await screen.findByText("Couldn't check the cashier session.")).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(screen.queryByText('Cashier screen')).not.toBeInTheDocument();
  });

  it.each([
    ['/kds', "Couldn't check the KDS session."],
    ['/admin', "Couldn't check the admin session."],
  ])('keeps the session error at %s with a usable snapshot', async (path, title) => {
    seedSnapshot({ role: 'OWNER' });
    mockNetworkDown();
    renderAt(path);

    expect(await screen.findByText(title)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(screen.getByTestId('current-path')).toHaveTextContent(path);
  });

  it('checks the session again when the connection comes back and signs out on a 401', async () => {
    seedSnapshot();
    let reply: 'down' | 'signed-out' = 'down';
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      if (reply === 'down') return Promise.reject(new TypeError('Failed to fetch'));
      const url = String(input);
      if (url.startsWith('/api/auth/me')) {
        return Promise.resolve(jsonResponse(SIGNED_OUT.body, SIGNED_OUT.status));
      }
      return Promise.resolve(jsonResponse({ branding: null }));
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    renderAt('/pos');

    expect(await screen.findByText('Cashier screen')).toBeInTheDocument();
    expect(meCalls(fetchMock)).toBe(1);

    reply = 'signed-out';
    await act(async () => {
      window.dispatchEvent(new Event('online'));
    });

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Sign in to your account' }),
    ).toBeInTheDocument();
    expect(meCalls(fetchMock)).toBe(2);
    expect(readOfflineSession()).toBeNull();
  });

  it('keeps the cashier screen up while the connection comes back and the session holds', async () => {
    seedSnapshot({ shiftSavedAt: Date.now() - HOUR_MS });
    let reply: 'down' | 'signed-in' = 'down';
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      if (reply === 'down') return Promise.reject(new TypeError('Failed to fetch'));
      const url = String(input);
      if (url.startsWith('/api/auth/me')) {
        return Promise.resolve(jsonResponse({ user: makeUser('CASHIER') }));
      }
      return Promise.resolve(jsonResponse({ error: 'Tidak ditemukan.', code: 'NOT_FOUND' }, 404));
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const shiftSeenBefore = readOfflineSession()!.shiftSavedAt;
    renderAt('/pos');

    expect(await screen.findByText('Cashier screen')).toBeInTheDocument();

    reply = 'signed-in';
    await act(async () => {
      window.dispatchEvent(new Event('online'));
    });

    await waitFor(() => expect(meCalls(fetchMock)).toBe(2));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    // The re-check runs quietly: the cashier screen never gives way to "Checking your session...".
    expect(screen.queryByText('Checking your session...')).not.toBeInTheDocument();
    expect(screen.getByText('Cashier screen')).toBeInTheDocument();
    expect(readOfflineSession()?.activeShift?.status).toBe('OPEN');
    // Only the cashier screen's own shift check renews the shift time, not a session check.
    expect(readOfflineSession()?.shiftSavedAt).toBe(shiftSeenBefore);
  });

  it('keeps the cashier screen up when the connection comes back but the server is still out of reach', async () => {
    seedSnapshot({ shiftSavedAt: Date.now() - 23 * HOUR_MS });
    const fetchMock = mockNetworkDown();
    renderAt('/pos');

    const cashierScreen = await screen.findByText('Cashier screen');
    expect(meCalls(fetchMock)).toBe(1);

    // The shift check ages past 24 hours while the screen is open, then the tablet joins a
    // Wi-Fi network with no internet: the re-check fails again.
    saveOfflineSession({ activeShift: makeShift() }, Date.now() - 25 * HOUR_MS);
    expect(usableOfflineSession()).toBeNull();
    await act(async () => {
      window.dispatchEvent(new Event('online'));
    });
    await waitFor(() => expect(meCalls(fetchMock)).toBe(2));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    // The same screen stays mounted, so an order in progress is not lost.
    expect(screen.getByText('Cashier screen')).toBe(cashierScreen);
    expect(screen.queryByText("Couldn't check the cashier session.")).not.toBeInTheDocument();
  });

  it('replaces the snapshot when a second cashier signs in, and clears it on sign out', async () => {
    const first = makeUser('CASHIER');
    const second: PublicUserDto = {
      ...makeUser('CASHIER'),
      id: 'u-cashier-b',
      name: 'Second cashier',
    };
    seedSnapshot();
    expect(readOfflineSession()?.user.id).toBe(first.id);

    mockFetch({
      me: () => ({ status: 200, body: { user: first } }),
      login: {
        status: 200,
        body: { token: 'tok', expiresAt: '2027-01-02T00:00:00.000Z', user: second },
      },
    });
    renderAt('/login');

    await screen.findByRole('heading', { level: 1, name: 'Sign in to your account' });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    fireEvent.change(screen.getByLabelText(/Email/i), { target: { value: 'b@kafe.id' } });
    fireEvent.change(screen.getByLabelText(/Password/i), { target: { value: 'rahasia123' } });
    fireEvent.click(screen.getByRole('button', { name: /Sign in/i }));

    expect(await screen.findByText('Cashier screen')).toBeInTheDocument();
    const snapshot = readOfflineSession();
    expect(snapshot?.user.id).toBe(second.id);
    // The first cashier's shift does not carry over to the second person.
    expect(snapshot?.activeShift).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Test sign out' }));

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Sign in to your account' }),
    ).toBeInTheDocument();
    expect(readOfflineSession()).toBeNull();
  });

  it('keeps the open shift in the snapshot when the cashier switches by PIN', async () => {
    const second: PublicUserDto = {
      ...makeUser('CASHIER'),
      id: 'u-cashier-b',
      name: 'Second cashier',
    };
    const shiftSeenAt = Date.now() - 3 * HOUR_MS;
    seedSnapshot({ shiftSavedAt: shiftSeenAt });
    mockFetch({ me: () => signedInAs('CASHIER') });
    renderAt('/pos');

    expect(await screen.findByText('Cashier screen')).toBeInTheDocument();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    // Switch cashier keeps the outlet's one drawer shift open, so the snapshot keeps it too.
    posScreen.switchTo = second;
    fireEvent.click(screen.getByRole('button', { name: 'Test switch cashier' }));

    const snapshot = readOfflineSession();
    expect(snapshot?.user.id).toBe(second.id);
    expect(snapshot?.activeShift?.id).toBe('shift-1');
    expect(snapshot?.activeShift?.status).toBe('OPEN');
    expect(snapshot?.outletName).toBe('Kopi Uji');
    // The switch does not re-check the shift, so the shift keeps its old time.
    expect(snapshot?.shiftSavedAt).toBe(shiftSeenAt);
    expect(usableOfflineSession()?.user.id).toBe(second.id);
  });
});
