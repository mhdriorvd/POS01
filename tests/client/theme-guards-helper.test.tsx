import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { expectNoBorderedControls } from './helpers/themeGuards';

describe('expectNoBorderedControls', () => {
  it('fails on a button that carries a control, legacy control or destructive border', () => {
    for (const border of ['border-input', 'border-control', 'destructive']) {
      const { container, unmount } = render(
        <button type="button" className={`border border-[var(--color-${border})]`}>
          Save
        </button>,
      );
      expect(() => expectNoBorderedControls(container), border).toThrow(/Save/);
      unmount();
    }
  });

  it('fails on a control with a hard-coded hex color, and on a role="tab" with a border', () => {
    const { container } = render(
      <div>
        <a href="/x" className="bg-[#1C1917]/50">Scrim link</a>
        <div role="tab" className="border border-[var(--color-border-input)]">Tab</div>
      </div>,
    );
    expect(() => expectNoBorderedControls(container)).toThrow(/Scrim link/);
    expect(() => expectNoBorderedControls(container)).toThrow(/Tab/);
  });

  it('passes on a bordered input, a warning border, a transparent selection border and a plain button', () => {
    const { container } = render(
      <div>
        <input aria-label="Search" className="border border-[var(--color-border-input)]" />
        <button type="button" className="border border-[var(--color-warning-border)]">Offline</button>
        <button type="button" className="border-2 border-transparent bg-[var(--color-surface-subtle)]">Pick</button>
        <button type="button" className="bg-[var(--color-ink)]">Go</button>
      </div>,
    );
    expect(() => expectNoBorderedControls(container)).not.toThrow();
  });
});
