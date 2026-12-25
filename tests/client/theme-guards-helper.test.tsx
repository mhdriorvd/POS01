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

  it('exempts buttons drawn as text fields', () => {
    const field = render(
      <button type="button" data-input-field className="border border-[var(--color-border-input)]">
        Choose table
      </button>,
    );
    expect(() => expectNoBorderedControls(field.container)).not.toThrow();
    field.unmount();

    const plain = render(
      <button type="button" className="border border-[var(--color-border-input)]">
        Choose table
      </button>,
    );
    expect(() => expectNoBorderedControls(plain.container)).toThrow(/Choose table/);
    plain.unmount();

    // The exemption covers the input border only: a text field still never hard-codes a hex color.
    const hex = render(
      <button type="button" data-input-field className="bg-[#FFFFFF]">
        Name
      </button>,
    );
    expect(() => expectNoBorderedControls(hex.container)).toThrow(/Name/);
    hex.unmount();

    // Nor does it excuse the legacy control or destructive outlines.
    const legacy = render(
      <button type="button" data-input-field className="border border-[var(--color-border-control)]">
        Legacy
      </button>,
    );
    expect(() => expectNoBorderedControls(legacy.container)).toThrow(/Legacy/);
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
