import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { UpdateNotice } from '../../src/client/components/UpdateNotice';
import { markUpdateReady } from '../../src/client/lib/pwa';
import { expectNoBorderedControls } from './helpers/themeGuards';

// The update-ready state lives in the module, so it carries from one test to the next: the test
// that needs "no update yet" has to stay first in this file.
describe('UpdateNotice', () => {
  it('shows nothing until an update is ready, then offers a Reload button', () => {
    const { container } = render(<UpdateNotice />);
    expect(container).toBeEmptyDOMElement();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();

    act(() => markUpdateReady(vi.fn()));

    const notice = screen.getByRole('status');
    expect(notice).toHaveTextContent('New version ready');
    expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument();
    expectNoBorderedControls(container);
  });

  it('applies the update once, and only when the person presses Reload', async () => {
    const apply = vi.fn();
    render(<UpdateNotice />);
    act(() => markUpdateReady(apply));

    expect(screen.getByRole('status')).toHaveTextContent('New version ready');
    expect(apply).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole('button', { name: 'Reload' }));

    expect(apply).toHaveBeenCalledTimes(1);
  });

  it('never reloads by itself while an update is waiting', () => {
    vi.useFakeTimers();
    try {
      const apply = vi.fn();
      render(<UpdateNotice />);
      act(() => markUpdateReady(apply));

      act(() => {
        vi.advanceTimersByTime(10 * 60 * 1000);
        document.dispatchEvent(new Event('visibilitychange'));
        window.dispatchEvent(new Event('focus'));
      });

      expect(screen.getByRole('status')).toHaveTextContent('New version ready');
      expect(apply).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('is a full-width bar in the page flow below lg, and a fixed card clear of the admin sidebar from lg', () => {
    render(<UpdateNotice />);
    act(() => markUpdateReady(vi.fn()));

    const classes = screen.getByRole('status').className.split(/\s+/);
    const belowLg = classes.filter((name) => !name.includes(':'));
    const fromLg = classes.filter((name) => name.startsWith('lg:'));

    // Below lg the screens stack, so the notice is an ordinary block above the page: no position,
    // offset or z-index at all. It pushes the page down and can never cover a header, the Total
    // row or Pay.
    expect(belowLg).toContain('w-full');
    expect(belowLg).not.toContain('fixed');
    expect(belowLg).not.toContain('absolute');
    expect(belowLg).not.toContain('sticky');
    expect(belowLg.filter((name) => /^(?:z|top|right|bottom|left|inset)-/.test(name))).toEqual([]);

    // From lg up it floats bottom-left, 280px in: the admin sidebar is at most 264px wide.
    expect(fromLg).toEqual(
      expect.arrayContaining([
        'lg:fixed',
        'lg:z-50',
        'lg:w-auto',
        'lg:left-[280px]',
        'lg:bottom-[calc(16px+env(safe-area-inset-bottom))]',
      ]),
    );
    expect(screen.getAllByRole('button', { name: 'Reload' })).toHaveLength(1);
  });

  it('shows the notice on mount when the update was already waiting', () => {
    markUpdateReady(vi.fn());

    render(<UpdateNotice />);

    expect(screen.getByRole('status')).toHaveTextContent('New version ready');
  });
});
