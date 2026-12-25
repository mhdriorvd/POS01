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

describe('Terracotta & Cream tokens (spec §6.1, §6.2)', () => {
  it('defines the palette values from spec §6.1', () => {
    // Sanity anchors: a wrong luminance formula fails here before the palette checks run.
    expect(contrastRatio('#FFFFFF', '#A94A28').toFixed(2)).toBe('5.68');
    expect(contrastRatio('#2B201B', '#F6F1EB').toFixed(2)).toBe('14.11');

    const expected = {
      '--color-canvas': '#F6F1EB', '--color-surface': '#FFFFFF', '--color-surface-receipt': '#FBF8F4',
      '--color-surface-subtle': '#EDE5DC', '--color-surface-subtle-hover': '#E3D8CC', '--color-surface-active': '#F7E4DA',
      '--color-border-input': '#8C7D74', '--color-border-divider': '#E6DDD3',
      '--color-text-primary': '#2B201B', '--color-text-secondary': '#6A5C54',
      '--color-ink': '#2B201B', '--color-on-ink': '#FFFFFF', '--color-ink-hover': '#47382F',
      '--color-focus-ring': '#2B201B', '--color-scrim-solid': '#2B201B',
      '--color-accent': '#A94A28', '--color-accent-pressed': '#8C3B1F', '--color-on-accent': '#FFFFFF',
      '--color-status-online-bg': '#ECFDF5', '--color-status-online-text': '#065F46', '--color-status-online-dot': '#047857',
      '--color-warning-bg': '#FEF3C7', '--color-warning-text': '#92400E', '--color-warning-border': '#92400E',
      '--color-destructive': '#BE123C', '--color-destructive-text': '#BE123C',
      '--color-destructive-bg': '#FFF1F2', '--color-destructive-bg-hover': '#FFE4E6',
    };
    for (const [name, hex] of Object.entries(expected)) expect(resolveToken(tokens, name), name).toBe(hex);
    expect(resolveToken(tokens, '--color-overlay').replace(/\s/g, '')).toBe('rgba(43,32,27,0.5)');
  });

  it('keeps every text pair at 4.5:1 or more', () => {
    const pairs: Array<[string, string]> = [
      ['--color-text-primary', '--color-canvas'], ['--color-text-primary', '--color-surface-subtle-hover'],
      ['--color-text-primary', '--color-surface-active'], ['--color-on-ink', '--color-ink'], ['--color-on-ink', '--color-ink-hover'],
      ['--color-on-ink', '--color-scrim-solid'],
      ['--color-text-secondary', '--color-surface'], ['--color-text-secondary', '--color-canvas'],
      ['--color-text-secondary', '--color-surface-subtle'], ['--color-text-secondary', '--color-surface-active'],
      ['--color-text-secondary', '--color-surface-subtle-hover'],
      ['--color-on-accent', '--color-accent'], ['--color-on-accent', '--color-accent-pressed'],
      ['--color-accent', '--color-canvas'], ['--color-accent', '--color-surface-active'],
      ['--color-status-online-text', '--color-status-online-bg'], ['--color-warning-text', '--color-canvas'],
      ['--color-warning-text', '--color-warning-bg'], ['--color-destructive', '--color-surface'],
      ['--color-destructive-text', '--color-destructive-bg'], ['--color-destructive-text', '--color-destructive-bg-hover'],
    ];
    for (const [fg, bg] of pairs) expect(contrastRatio(resolveToken(tokens, fg), resolveToken(tokens, bg)), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
  });

  it('keeps input borders and status markers at 3:1 or more', () => {
    const pairs: Array<[string, string]> = [
      ['--color-border-input', '--color-surface'], ['--color-border-input', '--color-canvas'],
      ['--color-border-input', '--color-surface-subtle'], ['--color-border-input', '--color-surface-receipt'],
      ['--color-accent', '--color-surface-subtle'], ['--color-focus-ring', '--color-canvas'],
      ['--color-status-online-dot', '--color-surface'], ['--color-status-online-dot', '--color-status-online-bg'],
      ['--color-warning-border', '--color-surface'], ['--color-ink', '--color-surface-active'],
    ];
    for (const [fg, bg] of pairs) expect(contrastRatio(resolveToken(tokens, fg), resolveToken(tokens, bg)), `${fg} vs ${bg}`).toBeGreaterThanOrEqual(3);
  });

  it('defines the pale text token as a documented exception', () => {
    expect(resolveToken(tokens, '--color-text-muted')).toBe('#9A8B81');
    // Intentionally below 4.5:1 (spec §9 decision 12): supplementary text only. The floor keeps it
    // from drifting paler by accident, the ceiling keeps it from being "fixed" into the body text.
    const onCanvas = contrastRatio('#9A8B81', resolveToken(tokens, '--color-canvas'));
    expect(onCanvas).toBeGreaterThanOrEqual(2.5);
    expect(onCanvas).toBeLessThan(4.5);
  });

  it('defines the elevation and radius tokens from spec §6.2', () => {
    const squash = (v: string) => v.replace(/\s/g, '');
    expect(squash(resolveToken(tokens, '--shadow-card'))).toBe('01px2pxrgba(43,32,27,.06),04px14pxrgba(43,32,27,.05)');
    expect(squash(resolveToken(tokens, '--shadow-raised'))).toBe('01px3pxrgba(43,32,27,.12)');
    expect(resolveToken(tokens, '--radius-thumb')).toBe('10px');
    expect(resolveToken(tokens, '--radius-md')).toBe('12px');
    expect(resolveToken(tokens, '--radius-lg')).toBe('16px');
  });

  it('no longer declares any of the six legacy color names', () => {
    const legacy = [
      '--color-border-control', '--color-nav-active', '--color-on-nav-active',
      '--color-accent-pay', '--color-accent-pay-pressed', '--color-on-accent-pay',
    ];
    expect(Object.keys(tokens).filter((name) => legacy.includes(name))).toEqual([]);
  });
});
