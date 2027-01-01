// One-off: draws the installable app icons in public/pwa from the brand mark in public/brand.
// Run `node scripts/generate-pwa-icons.mjs` after the mark changes, then commit the PNGs.
// sharp is not a direct dependency (it comes with another package), so do not run this in CI.
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const mark = readFileSync(join(root, 'public', 'brand', 'azhariv-ikon-kecil-espresso.svg'));
const out = join(root, 'public', 'pwa');
const BACKGROUND = '#FFFFFF';

// `share` is how much of the canvas height the mark fills. A maskable icon keeps the mark
// inside the inner 60% so the OS can crop the corners to any shape without cutting it.
const icons = [
  { file: 'icon-192.png', size: 192, share: 0.8 },
  { file: 'icon-512.png', size: 512, share: 0.8 },
  { file: 'icon-maskable-512.png', size: 512, share: 0.6 },
  { file: 'apple-touch-icon-180.png', size: 180, share: 0.8 },
];

mkdirSync(out, { recursive: true });

for (const { file, size, share } of icons) {
  const height = Math.round(size * share);
  // The mark is taller than wide, so it scales by height and stays centered on the canvas.
  const markPng = await sharp(mark, { density: 600 })
    .resize({ height, fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer();
  const { width } = await sharp(markPng).metadata();
  await sharp({ create: { width: size, height: size, channels: 4, background: BACKGROUND } })
    .composite([
      {
        input: markPng,
        left: Math.round((size - width) / 2),
        top: Math.round((size - height) / 2),
      },
    ])
    .flatten({ background: BACKGROUND })
    .removeAlpha()
    .png()
    .toFile(join(out, file));
  console.log(`${file}: ${size}x${size}, mark ${width}x${height}`);
}
