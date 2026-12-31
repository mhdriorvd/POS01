import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const root = process.cwd();
const clientDir = resolve(root, 'src/client');

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : [full];
  });
}

const clientFiles = walk(clientDir).map((full) => ({
  path: relative(root, full).split('\\').join('/'),
  ext: full.slice(full.lastIndexOf('.')),
}));

/** Repo-relative paths (forward slashes) of src/client files whose text matches `re`. */
function filesMatching(re: RegExp, opts: { ext?: string[]; allow?: string[] } = {}): string[] {
  const ext = opts.ext ?? ['.ts', '.tsx', '.css'];
  const allow = opts.allow ?? [];
  return clientFiles
    .filter((file) => ext.includes(file.ext) && !allow.includes(file.path))
    .filter((file) => re.test(readFileSync(resolve(root, file.path), 'utf8')))
    .map((file) => file.path);
}

const PALETTE_NAMES =
  'slate|gray|zinc|neutral|stone|taupe|mauve|mist|olive|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose';

/** A Tailwind color utility on a named palette color: `bg-white`, `text-stone-500/70`, `ring-offset-white`. */
const NAMED_PALETTE_CLASS = new RegExp(
  '(?<![\\w-])(?:bg|text|border(?:-[trblxyse])?|ring(?:-offset)?|fill|stroke|outline|divide|from|via|to|shadow|accent|caret|decoration|placeholder)' +
    `-(?:white|black|(?:${PALETTE_NAMES})-\\d{2,3})(?![\\w-])`,
);

describe('theme guard', () => {
  it('uses no legacy color token anywhere in src/client', () => {
    const legacy = /--color-(?:border-control|nav-active|on-nav-active|accent-pay|accent-pay-pressed|on-accent-pay)\b/;
    expect(filesMatching(legacy)).toEqual([]);
  });

  it('has no raw hex color in components except print-only output', () => {
    const hex = /#[0-9A-Fa-f]{6}(?:[0-9A-Fa-f]{2})?\b|\[#[0-9A-Fa-f]{3}\]/;
    // Both files emit standalone printed pages (QR sticker sheet, browser-print receipt), not themed UI.
    const printOnly = ['src/client/features/admin/tableStickers.ts', 'src/client/lib/hardware/androidBridge.ts'];
    expect(filesMatching(hex, { ext: ['.tsx', '.ts'], allow: printOnly })).toEqual([]);
  });

  it('uses no Tailwind named palette color class (white, black, slate-500, ...)', () => {
    // Variant prefixes (hover:, focus-visible:) and /opacity suffixes still match: the class
    // token only has to start after whitespace, a quote, a colon or `!`, and end before more name.
    const named = NAMED_PALETTE_CLASS;
    // The QR preview in the table-QR dialog keeps a literal bg-white: a scannable code needs pure
    // white whatever the theme surface becomes, so it is not a themed surface.
    const literalWhite = ['src/client/features/admin/TableQrPage.tsx'];
    expect(filesMatching(named, { ext: ['.tsx', '.ts'], allow: literalWhite })).toEqual([]);
  });

  it('recognizes named palette classes with variants and opacity, and ignores token classes', () => {
    for (const cls of [
      'text-white',
      'bg-black/50',
      'hover:bg-white',
      'focus-visible:ring-red-600',
      'md:hover:text-stone-500/70',
      'border-t-gray-200',
      'ring-offset-white',
      '!bg-slate-900',
      'from-amber-100',
    ]) {
      expect(NAMED_PALETTE_CLASS.test(`className="p-2 ${cls} m-1"`), cls).toBe(true);
    }
    for (const cls of [
      'bg-[var(--color-surface)]',
      'text-[var(--color-on-ink)]',
      'border-transparent',
      'text-current',
      'shadow-[var(--shadow-card)]',
      'ring-2',
      'text-center',
      'border-2',
      'bg-whiteout',
    ]) {
      expect(NAMED_PALETTE_CLASS.test(`className="p-2 ${cls} m-1"`), cls).toBe(false);
    }
  });

  it('uses the pale text token only on the cashier screen', () => {
    // Spec §9 decision 12: item counts, the shift line, placeholders and small captions on the
    // cashier screen. Admin, KDS and the guest QR menu never use it.
    const cashierOnly = [
      'src/client/styles/tokens.css',
      'src/client/features/pos/CatalogPanel.tsx',
      'src/client/features/pos/PosTopBar.tsx',
      'src/client/features/pos/CartPanel.tsx',
      'src/client/features/pos/PaymentMethodTiles.tsx',
    ];
    const users = filesMatching(/--color-text-muted/);
    expect(users).toContain('src/client/styles/tokens.css');
    expect(users.filter((path) => !cashierOnly.includes(path))).toEqual([]);
  });

  it('keeps no terracotta or cream value anywhere in src/client', () => {
    // Part 1 palette values and the ink shadow tint; the white and brown palette replaced them all.
    const oldPalette =
      /#A94A28|#8C3B1F|#F6F1EB|#F7E4DA|#EDE5DC|#FBF8F4|#2B201B|#E3D8CC|#8C7D74|#E6DDD3|#6A5C54|#9A8B81|#47382F|43,\s*32,\s*27/i;
    expect(filesMatching(oldPalette)).toEqual([]);
  });

  it('ships the Azhariv wordmark in espresso, named for screen readers', () => {
    const svg = readFileSync(resolve(root, 'public/brand/azhariv-logo-kata-espresso.svg'), 'utf8');
    expect(svg).toContain('<title>Azhariv Coffee</title>');
    expect(svg).toContain('#2A1A14');
    expect(svg).not.toContain('#A94A28');
  });
});
