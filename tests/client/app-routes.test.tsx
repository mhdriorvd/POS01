import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../../src/client/App';
import { setUnauthorizedHandler } from '../../src/client/lib/api';

const originalFetch = globalThis.fetch;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function mockFetch() {
  const fetchMock = vi.fn((input: RequestInfo | URL) => {
    const url = String(input);
    if (url.startsWith('/api/auth/me')) {
      return Promise.resolve(
        jsonResponse({ error: 'Sesi tidak ditemukan.', code: 'UNAUTHORIZED' }, 401),
      );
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
