/** One printed QR sticker: the table's name, area and code, and its QR drawing as svg text. */
export interface StickerInput {
  label: string;
  area: string;
  code: string;
  svgText: string;
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function stickerHtml({ label, area, code, svgText }: StickerInput): string {
  const svgDataUri = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgText)}`;
  return `  <div class="sticker">
    <p class="label">${escapeHtml(label)}</p>
    <p class="meta">Area: ${escapeHtml(area || 'Main')}</p>
    <img src="${svgDataUri}" alt="QR code for ${escapeHtml(label)}" />
    <p class="hint">Scan to see the menu and order</p>
    <p class="code">${escapeHtml(code)}</p>
  </div>`;
}

/**
 * A complete print page for the QR stickers: one `.sticker` per input, two to a row, and the
 * browser's print dialog opens as soon as it loads. A sticker is never split across two pages.
 * This is its own standalone page, so its colors are plain hex and not the app's theme tokens.
 */
export function buildStickerSheetHtml(stickers: StickerInput[], title: string): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(title)}</title>
  <style>
    body { font-family: 'Plus Jakarta Sans', system-ui, sans-serif; margin: 0; padding: 32px; color: #1C1917; }
    .sheet { display: grid; grid-template-columns: repeat(2, 320px); gap: 24px; justify-content: center; }
    .sheet.single { grid-template-columns: 320px; }
    .sticker { break-inside: avoid; border: 2px solid #1C1917; border-radius: 16px; padding: 28px; text-align: center; width: 320px; box-sizing: border-box; }
    .label { font-size: 28px; font-weight: 800; margin: 0 0 4px; }
    .meta { font-size: 14px; color: #57534E; margin: 0 0 18px; }
    img { width: 240px; height: 240px; display: block; margin: 0 auto 16px; }
    .hint { font-size: 14px; font-weight: 600; margin: 0; }
    .code { font-family: 'IBM Plex Mono', monospace; font-size: 13px; color: #57534E; margin-top: 8px; }
    @media print { body { padding: 0; } }
  </style>
</head>
<body>
<div class="sheet${stickers.length === 1 ? ' single' : ''}">
${stickers.map(stickerHtml).join('\n')}
</div>
  <script>window.onload = function() { window.print(); };</script>
</body>
</html>`;
}
