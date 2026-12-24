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

describe('theme guard', () => {
  it('uses no legacy color token anywhere in src/client', () => {
    const legacy = /--color-(?:border-control|nav-active|on-nav-active|accent-pay|accent-pay-pressed|on-accent-pay)\b/;
    expect(filesMatching(legacy)).toEqual([]);
  });

  it('has no raw hex color in components except print-only output', () => {
    const hex = /#[0-9A-Fa-f]{6}(?:[0-9A-Fa-f]{2})?\b|\[#[0-9A-Fa-f]{3}\]/;
    // Both files emit standalone printed pages (QR sticker, browser-print receipt), not themed UI.
    const printOnly = ['src/client/features/admin/TableQrPage.tsx', 'src/client/lib/hardware/androidBridge.ts'];
    expect(filesMatching(hex, { ext: ['.tsx', '.ts'], allow: printOnly })).toEqual([]);
  });

  it('paints the demo logo terracotta instead of green', () => {
    const svg = readFileSync(resolve(root, 'public/demo/logo-rindang.svg'), 'utf8');
    expect(svg).toContain('#A94A28');
    expect(svg).not.toContain('#065F46');
  });
});
