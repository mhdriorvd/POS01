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

  it('sits under the header on stacked screens, and bottom-left from lg', () => {
    render(<UpdateNotice />);
    act(() => markUpdateReady(vi.fn()));

    const classes = screen.getByRole('status').className.split(/\s+/);
    // Below lg the cashier screen is one column: Pay and the Total row are full-width rows at the
    // page bottom, so the notice never goes there. It floats top-right, 328px down, under the
    // tallest header measured (the admin dashboard one, 321px at 390px wide). From lg up Pay is
    // bottom-right and the notice stays bottom-left.
    expect(classes).toContain('right-4');
    expect(classes).toContain('top-[calc(328px+env(safe-area-inset-top))]');
    expect(classes.filter((name) => name.startsWith('bottom-'))).toEqual([]);
    expect(classes).toContain('lg:left-4');
    expect(classes).toContain('lg:right-auto');
    expect(classes).toContain('lg:top-auto');
    expect(classes).toContain('lg:bottom-[calc(16px+env(safe-area-inset-bottom))]');
  });

  it('shows the notice on mount when the update was already waiting', () => {
    markUpdateReady(vi.fn());

    render(<UpdateNotice />);

    expect(screen.getByRole('status')).toHaveTextContent('New version ready');
  });
});
