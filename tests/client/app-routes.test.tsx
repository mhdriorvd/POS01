import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { AppRoutes, RoleHome } from '../../src/client/App';
import { setUnauthorizedHandler, type PublicUserDto } from '../../src/client/lib/api';
import type { Role } from '../../src/shared/types';

// The role screens are heavy and fetch their own data; these tests only care where the
// router lands, so each one is swapped for a marker.
vi.mock('../../src/client/features/pos/PosPage', () => ({
  PosPage: () => <div>Cashier screen</div>,
}));
vi.mock('../../src/client/features/kds/KdsPage', () => ({
  KdsPage: () => <div>Kitchen and bar screen</div>,
}));
vi.mock('../../src/client/features/admin/InventoryBatchPage', () => ({
  InventoryBatchPage: () => <div>Stock screen</div>,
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

afterEach(() => {
  globalThis.fetch = originalFetch;
  setUnauthorizedHandler(null);
  localStorage.clear();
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
