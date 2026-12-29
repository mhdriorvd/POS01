// Copies the receipt reader's files into public/tesseract so the app reads
// receipts with no internet connection (the APK and offline cashiers).
// Runs before `npm run dev` and `npm run build`.
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const modules = join(root, 'node_modules');
const out = join(root, 'public', 'tesseract');

rmSync(out, { recursive: true, force: true });

const copies = [[join(modules, 'tesseract.js', 'dist', 'worker.min.js'), join(out, 'worker.min.js')]];

// receiptOcr.ts starts the worker in LSTM-only mode (OEM 1), which loads only
// the *-lstm.wasm.js builds. Skipping the others keeps the APK ~14 MB smaller.
const coreDir = join(modules, 'tesseract.js-core');
for (const name of readdirSync(coreDir)) {
  if (name.endsWith('-lstm.wasm.js')) copies.push([join(coreDir, name), join(out, 'core', name)]);
}

for (const lang of ['ind', 'eng']) {
  copies.push([
    join(modules, '@tesseract.js-data', lang, '4.0.0_best_int', `${lang}.traineddata.gz`),
    join(out, 'lang', `${lang}.traineddata.gz`),
  ]);
}

for (const [from, to] of copies) {
  if (!existsSync(from)) {
    console.error(`copy-tesseract-assets: missing ${from}. Run npm install.`);
    process.exit(1);
  }
  mkdirSync(dirname(to), { recursive: true });
  copyFileSync(from, to);
}
console.log(`copy-tesseract-assets: ${copies.length} files in public/tesseract`);
