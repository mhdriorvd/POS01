import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const css = readFileSync(resolve(process.cwd(), 'src/client/styles/tokens.css'), 'utf8');

/** name -> raw value of every `--token: value;` declaration; the last declaration wins. */
function parseTokens(source: string): Record<string, string> {
  const withoutComments = source.replace(/\/\*[\s\S]*?\*\//g, '');
  const tokens: Record<string, string> = {};
  for (const match of withoutComments.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
    tokens[match[1]] = match[2].trim();
  }
  return tokens;
}

/** Follows `var(--x)` chains. Hex values come back uppercase, anything else as written. */
function resolveToken(tokens: Record<string, string>, name: string): string {
  const seen = new Set<string>();
  let current = name;
  for (;;) {
    if (seen.has(current)) throw new Error(`Circular token reference at ${current}`);
    seen.add(current);
    const value = tokens[current];
    if (value === undefined) throw new Error(`Token ${current} is not defined (resolving ${name})`);
    const ref = /^var\(\s*(--[\w-]+)\s*\)$/.exec(value);
    if (ref) {
      current = ref[1];
      continue;
    }
    return /^#[0-9a-f]{3,8}$/i.test(value) ? value.toUpperCase() : value;
  }
}

function luminance(hex: string): number {
  const m = /^#([0-9A-F]{6})$/i.exec(hex);
  if (!m) throw new Error(`Expected a 6-digit hex color, got ${hex}`);
  const [r, g, b] = [0, 2, 4].map((i) => {
    const channel = parseInt(m[1].slice(i, i + 2), 16) / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2.x contrast ratio between two hex colors. */
function contrastRatio(hexA: string, hexB: string): number {
  const [hi, lo] = [luminance(hexA), luminance(hexB)].sort((a, b) => b - a);
  return (hi + 0.05) / (lo + 0.05);
}

const tokens = parseTokens(css);

describe('White & Brown tokens (owner decision 2026-12-25)', () => {
  it('defines the palette values', () => {
    // Sanity anchors: a wrong luminance formula fails here before the palette checks run.
    expect(contrastRatio('#FFFFFF', '#6F4A33').toFixed(2)).toBe('7.77');
    expect(contrastRatio('#241B16', '#F5F5F4').toFixed(2)).toBe('15.48');

    const expected = {
      '--color-canvas': '#F5F5F4', '--color-surface': '#FFFFFF', '--color-surface-receipt': '#FAFAF9',
      '--color-surface-subtle': '#EFEDEB', '--color-surface-subtle-hover': '#E5E2DF', '--color-surface-active': '#F3ECE7',
      '--color-border-input': '#8A827D', '--color-border-divider': '#E7E5E4',
      '--color-text-primary': '#241B16', '--color-text-secondary': '#5E554F',
      '--color-ink': '#6F4A33', '--color-on-ink': '#FFFFFF', '--color-ink-hover': '#5A3B28',
      '--color-focus-ring': '#241B16', '--color-scrim-solid': '#241B16',
      '--color-accent': '#6F4A33', '--color-accent-pressed': '#573826', '--color-on-accent': '#FFFFFF',
      '--color-status-online-bg': '#ECFDF5', '--color-status-online-text': '#065F46', '--color-status-online-dot': '#047857',
      '--color-warning-bg': '#FEF3C7', '--color-warning-text': '#92400E', '--color-warning-border': '#92400E',
      '--color-destructive': '#BE123C', '--color-destructive-text': '#BE123C',
      '--color-destructive-bg': '#FFF1F2', '--color-destructive-bg-hover': '#FFE4E6',
    };
    for (const [name, hex] of Object.entries(expected)) expect(resolveToken(tokens, name), name).toBe(hex);
    expect(resolveToken(tokens, '--color-overlay').replace(/\s/g, '')).toBe('rgba(36,27,22,0.5)');
  });

  it('is white and brown: a light neutral page, white panels, brown buttons', () => {
    expect(resolveToken(tokens, '--color-canvas')).toBe('#F5F5F4');
    expect(resolveToken(tokens, '--color-surface')).toBe('#FFFFFF');
    expect(resolveToken(tokens, '--color-ink')).toBe('#6F4A33');
    expect(resolveToken(tokens, '--color-accent')).toBe('#6F4A33');
    // White panels must stand out from the page, but only softly: the panel is not a stark box.
    const panelOnPage = contrastRatio('#FFFFFF', resolveToken(tokens, '--color-canvas'));
    expect(panelOnPage).toBeGreaterThan(1.05);
    expect(panelOnPage).toBeLessThan(1.3);
  });

  it('keeps every text pair at 4.5:1 or more', () => {
    const pairs: Array<[string, string]> = [];
    // Body text on every surface a cashier reads it on.
    for (const fg of ['--color-text-primary', '--color-text-secondary']) {
      for (const bg of [
        '--color-surface', '--color-canvas', '--color-surface-subtle', '--color-surface-subtle-hover',
        '--color-surface-active', '--color-surface-receipt',
      ]) pairs.push([fg, bg]);
    }
    // Labels on the brown buttons, resting and hovered or pressed.
    for (const fg of ['--color-on-ink', '--color-on-accent']) {
      for (const bg of ['--color-ink', '--color-ink-hover', '--color-accent', '--color-accent-pressed', '--color-scrim-solid']) {
        pairs.push([fg, bg]);
      }
    }
    // Brown text (active nav label, active segment) on the page, the selected tint and the soft fill.
    pairs.push(
      ['--color-accent', '--color-surface'], ['--color-accent', '--color-canvas'],
      ['--color-accent', '--color-surface-active'], ['--color-accent', '--color-surface-subtle'],
      ['--color-status-online-text', '--color-status-online-bg'], ['--color-warning-text', '--color-canvas'],
      ['--color-warning-text', '--color-warning-bg'], ['--color-destructive', '--color-surface'],
      ['--color-destructive', '--color-canvas'],
      ['--color-destructive-text', '--color-destructive-bg'], ['--color-destructive-text', '--color-destructive-bg-hover'],
    );
    for (const [fg, bg] of pairs) expect(contrastRatio(resolveToken(tokens, fg), resolveToken(tokens, bg)), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
  });

  it('keeps input borders, the accent indicator, the focus ring and status markers at 3:1 or more', () => {
    const pairs: Array<[string, string]> = [
      ['--color-border-input', '--color-surface'], ['--color-border-input', '--color-canvas'],
      ['--color-border-input', '--color-surface-subtle'], ['--color-border-input', '--color-surface-receipt'],
      ['--color-accent', '--color-surface'], ['--color-accent', '--color-surface-active'],
      ['--color-accent', '--color-surface-subtle'], ['--color-ink', '--color-surface-active'],
      ['--color-focus-ring', '--color-surface'], ['--color-focus-ring', '--color-canvas'],
      ['--color-status-online-dot', '--color-surface'], ['--color-status-online-dot', '--color-status-online-bg'],
      ['--color-warning-border', '--color-surface'], ['--color-warning-border', '--color-canvas'],
    ];
    for (const [fg, bg] of pairs) expect(contrastRatio(resolveToken(tokens, fg), resolveToken(tokens, bg)), `${fg} vs ${bg}`).toBeGreaterThanOrEqual(3);
  });

  it('keeps white text on a category photo tile at 4.5:1 even over a pure white photo', () => {
    // The overlay is the dark ink at a fixed alpha over the photo. The worst photo pixel is white,
    // so composite the overlay over #FFFFFF and check the tile name (on-ink white) against it.
    const raw = resolveToken(tokens, '--color-overlay-photo').replace(/\s/g, '');
    const m = /^rgba\((\d+),(\d+),(\d+),(0?\.\d+|1)\)$/.exec(raw);
    expect(m, raw).not.toBeNull();
    const [r, g, b, a] = [Number(m![1]), Number(m![2]), Number(m![3]), Number(m![4])];
    expect([r, g, b]).toEqual([36, 27, 22]);
    const over = (channel: number) => Math.round(channel * a + 255 * (1 - a));
    const hex = `#${[r, g, b].map((channel) => over(channel).toString(16).padStart(2, '0')).join('')}`.toUpperCase();
    expect(contrastRatio(resolveToken(tokens, '--color-on-ink'), hex)).toBeGreaterThanOrEqual(4.5);
  });

  it('defines the pale text token as a documented exception', () => {
    expect(resolveToken(tokens, '--color-text-muted')).toBe('#968D87');
    // Intentionally below 4.5:1 (spec §9 decision 12): supplementary text only. The floor keeps it
    // from drifting paler by accident, the ceiling keeps it from being "fixed" into the body text.
    const onCanvas = contrastRatio('#968D87', resolveToken(tokens, '--color-canvas'));
    expect(onCanvas).toBeGreaterThanOrEqual(2.5);
    expect(onCanvas).toBeLessThan(4.5);
  });

  it('defines the elevation and radius tokens', () => {
    const squash = (v: string) => v.replace(/\s/g, '');
    expect(squash(resolveToken(tokens, '--shadow-card'))).toBe('01px2pxrgba(36,27,22,.06),04px14pxrgba(36,27,22,.05)');
    expect(squash(resolveToken(tokens, '--shadow-raised'))).toBe('01px3pxrgba(36,27,22,.12)');
    expect(squash(resolveToken(tokens, '--shadow-sticky'))).toBe('0-2px8pxrgba(36,27,22,0.08)');
    expect(squash(resolveToken(tokens, '--shadow-modal'))).toBe('012px32pxrgba(36,27,22,0.18)');
    // The cart thumbnail left the Bill lines (redesign Task 20), and its radius token with it.
    expect(tokens['--radius-thumb']).toBeUndefined();
    expect(resolveToken(tokens, '--radius-md')).toBe('12px');
    expect(resolveToken(tokens, '--radius-lg')).toBe('16px');
  });

  it('keeps no terracotta or cream value in the token sheet', () => {
    const old = /#A94A28|#8C3B1F|#F6F1EB|#F7E4DA|#EDE5DC|#FBF8F4|#2B201B|#E3D8CC|#8C7D74|#E6DDD3|#6A5C54|#9A8B81|#47382F|43,\s*32,\s*27|43,32,27/i;
    expect(old.test(css)).toBe(false);
  });

  it('no longer declares any of the six legacy color names', () => {
    const legacy = [
      '--color-border-control', '--color-nav-active', '--color-on-nav-active',
      '--color-accent-pay', '--color-accent-pay-pressed', '--color-on-accent-pay',
    ];
    expect(Object.keys(tokens).filter((name) => legacy.includes(name))).toEqual([]);
  });
});
