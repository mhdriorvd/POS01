import { describe, expect, it } from 'vitest';
import { buildStickerSheetHtml } from '../../src/client/features/admin/tableStickers';

const SVG = '<svg xmlns="http://www.w3.org/2000/svg"></svg>';

describe('buildStickerSheetHtml', () => {
  it('makes one sticker per input and prints on load', () => {
    const html = buildStickerSheetHtml(
      [
        { label: 'Meja 01', area: 'Indoor', code: 'T01', svgText: SVG },
        { label: 'Meja 02', area: 'Outdoor', code: 'T02', svgText: SVG },
      ],
      'QR stickers',
    );

    expect(html.match(/class="sticker"/g)).toHaveLength(2);
    expect(html).toContain('<title>QR stickers</title>');
    expect(html).toContain('Area: Indoor');
    expect(html).toContain('Scan to see the menu and order');
    expect(html).toContain('window.print()');
  });

  it('keeps a sticker whole across pages and lays them out in two columns', () => {
    const html = buildStickerSheetHtml(
      [{ label: 'Meja 01', area: 'Indoor', code: 'T01', svgText: SVG }],
      'QR stickers',
    );

    expect(html).toMatch(/\.sticker\s*\{[^}]*break-inside:\s*avoid;/);
    expect(html).toMatch(/grid-template-columns:\s*repeat\(2,/);
  });

  it('escapes every text field, so a label cannot add markup', () => {
    const html = buildStickerSheetHtml(
      [{ label: '<b>&', area: '<i>"x"', code: "<u>'c'", svgText: SVG }],
      '<script>alert(1)</script>',
    );

    expect(html).toContain('&lt;b&gt;&amp;');
    expect(html).not.toContain('<b>&');
    expect(html).not.toContain('<i>');
    expect(html).not.toContain('<u>');
    expect(html).toContain('<title>&lt;script&gt;alert(1)&lt;/script&gt;</title>');
  });

  it('embeds the QR as an encoded data URI instead of raw svg markup', () => {
    const html = buildStickerSheetHtml(
      [{ label: 'Meja 01', area: '', code: 'T01', svgText: SVG }],
      'QR stickers',
    );

    expect(html).toContain(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(SVG)}`);
    expect(html).toContain('Area: Main');
  });
});
