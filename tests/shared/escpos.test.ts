import { describe, it, expect } from 'vitest';
import {
  buildCustomerReceiptEscPos,
  buildStationTicketEscPos,
  uint8ToBase64,
} from '../../src/shared/escpos';

function stripControlBytesKeepNewlines(bytes: Uint8Array): string {
  const decoded = new TextDecoder('latin1').decode(bytes);
  return decoded.replace(/[\x00-\x09\x0b-\x1f\x7f]/g, '');
}

describe('ESC/POS 58mm & 80mm generator (RF-4.2)', () => {
  it('starts with ESC @, wraps lines within 32 chars on 58mm, sanitizes non-ASCII, and ends with cut command', () => {
    const bytes = buildCustomerReceiptEscPos(
      {
        outletName: 'Kafe POS01',
        orderNumber: '#001',
        timestampLabel: '23/12/2026 10:15',
        cashierName: 'Kasir 1',
        locationLabel: 'Meja 04',
        items: [
          {
            name: 'Es Kopi Susu Gula Aren Ukuran Besar',
            qty: 1,
            lineTotalRp: 32000,
            details: ['Oat Milk (+Rp5.000)'],
          },
        ],
        subtotalRp: 32000,
        discountRp: 0,
        serviceChargeRp: 1600,
        taxRp: 3360,
        totalRp: 36960,
        payments: [{ label: 'Tunai', amountRp: 50000 }],
        changeRp: 13040,
      },
      58,
    );

    expect(bytes[0]).toBe(0x1b);
    expect(bytes[1]).toBe(0x40);
    // Ends with partial cut command GS V B 0x00
    expect(Array.from(bytes.slice(-4))).toEqual([0x1d, 0x56, 0x42, 0x00]);

    const decoded = new TextDecoder('ascii').decode(bytes);
    expect(decoded).toContain('Rp36.960');
    expect(decoded).toContain('Rp13.040');

    // No printable text line exceeds 32 chars even with ESC/POS identifier bytes
    const lines = decoded.replace(/[\x00-\x09\x0b-\x1f\x7f]/g, '').split('\n');
    expect(Math.max(...lines.map((l) => l.length))).toBeLessThanOrEqual(32);
  });

  it('omits prices on Bar/Kitchen station tickets and includes [Paket] tag', () => {
    const bytes = buildStationTicketEscPos(
      {
        station: 'BAR',
        orderNumber: '#QR-042',
        locationLabel: 'Meja 04 (QR)',
        timestampLabel: '10:20',
        items: [
          {
            name: 'Es Kopi Susu',
            qty: 2,
            comboTag: 'Paket Hemat',
            details: ['Oat Milk', 'Less Ice'],
          },
        ],
      },
      58,
    );

    expect(bytes[0]).toBe(0x1b);
    expect(bytes[1]).toBe(0x40);
    expect(Array.from(bytes.slice(-4))).toEqual([0x1d, 0x56, 0x42, 0x00]);

    const decoded = new TextDecoder('ascii').decode(bytes);
    expect(decoded).toContain('BAR MINUMAN');
    expect(decoded).toContain('[Paket Hemat]');
    expect(decoded).toContain('2x Es Kopi Susu');
    expect(decoded).not.toContain('Rp');

    const lines = decoded.replace(/[\x00-\x09\x0b-\x1f\x7f]/g, '').split('\n');
    expect(Math.max(...lines.map((l) => l.length))).toBeLessThanOrEqual(32);
  });

  it('wraps lines cleanly up to 48 columns on 80mm paper', () => {
    const bytes = buildCustomerReceiptEscPos(
      {
        outletName: 'Kafe POS01 Cabang Utama Jakarta Selatan',
        outletAddress: 'Jl. Kemang Raya No. 88, Jakarta Selatan',
        outletPhone: '021-555-0199',
        orderNumber: '#080',
        timestampLabel: '23/12/2026 14:30 WIB',
        cashierName: 'Kasir Andi',
        locationLabel: 'Meja 12',
        items: [
          {
            name: 'Caramel Macchiato Iced Grande Extra Espresso Shot',
            qty: 2,
            lineTotalRp: 84000,
            details: ['Susu Oat Organik (+Rp10.000)', 'Kurangi Es'],
          },
        ],
        subtotalRp: 84000,
        discountRp: 0,
        serviceChargeRp: 0,
        taxRp: 8400,
        totalRp: 92400,
        payments: [{ label: 'QRIS Kasir', amountRp: 92400 }],
        changeRp: 0,
      },
      80,
    );

    const stripped = stripControlBytesKeepNewlines(bytes);
    const lines = stripped.split('\n');
    expect(Math.max(...lines.map((l) => l.length))).toBeLessThanOrEqual(48);
    expect(lines.some((l) => l === '-'.repeat(48))).toBe(true);
    expect(stripped).toContain('Rp84.000');
    expect(stripped).toContain('Rp92.400');
    expect(stripped).not.toContain('Diskon');
    expect(stripped).not.toContain('Layanan');
    expect(stripped).not.toContain('Kembalian');
  });

  it('sanitizes non-ASCII punctuation, diacritics, and emojis to pure 7-bit ASCII', () => {
    const bytes = buildCustomerReceiptEscPos(
      {
        outletName: 'Café “POS01” — Utama',
        orderNumber: '#002',
        timestampLabel: '23/12/2026 11:00',
        cashierName: 'René',
        locationLabel: 'Meja\u00A001',
        items: [
          {
            name: 'Crème Brûlée • Spesial…',
            qty: 1,
            lineTotalRp: 45000,
            details: ['‘Less Sugar’ – Hangat ☕'],
          },
        ],
        subtotalRp: 45000,
        totalRp: 45000,
        payments: [{ label: 'Tunai', amountRp: 45000 }],
        notes: 'Catatan: jangan pakai sedotan — terima kasih…',
      },
      58,
    );

    for (const byte of bytes) {
      expect(byte).toBeLessThanOrEqual(0x7e);
    }

    const decoded = new TextDecoder('ascii').decode(bytes);
    expect(decoded).toContain('Cafe "POS01" - Utama');
    expect(decoded).toContain('Rene');
    expect(decoded).toContain('Meja 01');
    expect(decoded).toContain('Creme Brulee - Spesial...');
    expect(decoded).toContain("'Less Sugar' - Hangat ?");
    expect(decoded).toContain('terima kasih...');
  });

  it('hard-splits ultra-long unspaced tokens cleanly within column limits', () => {
    const longSku = 'SKU_SUPER_PANJANG_TANPA_SPASI_1234567890ABCDEFGHIJKL';
    const bytes58 = buildCustomerReceiptEscPos(
      {
        outletName: 'OutletDenganNamaSangatPanjangSekaliTanpaSpasi SamaSekali',
        orderNumber: '#003',
        timestampLabel: '23/12/2026 12:00',
        items: [
          {
            name: longSku,
            qty: 1,
            lineTotalRp: 15000,
          },
        ],
        subtotalRp: 15000,
        totalRp: 15000,
        payments: [{ label: 'Tunai', amountRp: 15000 }],
      },
      58,
    );

    const lines58 = stripControlBytesKeepNewlines(bytes58).split('\n');
    expect(Math.max(...lines58.map((l) => l.length))).toBeLessThanOrEqual(32);

    const bytes80 = buildStationTicketEscPos(
      {
        station: 'KITCHEN',
        orderNumber: '#003',
        locationLabel: 'KODE_MEJA_SANGAT_PANJANG_TANPA_SPASI_0123456789ABCDEFGHIJKLMN',
        timestampLabel: '12:00',
        items: [{ name: longSku, qty: 1 }],
      },
      80,
    );

    const lines80 = stripControlBytesKeepNewlines(bytes80).split('\n');
    expect(Math.max(...lines80.map((l) => l.length))).toBeLessThanOrEqual(48);
  });

  it('renders discount, service charge, PB1 tax, multiple payments, change, and footer', () => {
    const bytes = buildCustomerReceiptEscPos(
      {
        outletName: 'Kafe POS01',
        outletAddress: 'Jl. Sudirman No. 10',
        outletPhone: '0812-3456-7890',
        orderNumber: '#015',
        timestampLabel: '23/12/2026 16:45',
        cashierName: 'Siti',
        locationLabel: 'GoFood #GF-882',
        customerName: 'Budi',
        items: [
          {
            name: 'Nasi Goreng Kampung',
            qty: 2,
            lineTotalRp: 70000,
            details: ['Pedas Sedang', 'Tambah Telur (+Rp5.000)'],
            note: 'Pisah sambal',
          },
        ],
        subtotalRp: 70000,
        discountRp: 10000,
        serviceChargeRp: 3000,
        taxRp: 6300,
        totalRp: 69300,
        payments: [
          { label: 'QRIS Kasir', amountRp: 50000 },
          { label: 'Tunai', amountRp: 20000 },
        ],
        changeRp: 700,
        footerText: 'Terima kasih sudah memesan!',
      },
      58,
    );

    const stripped = stripControlBytesKeepNewlines(bytes);
    expect(stripped).toContain('Subtotal');
    expect(stripped).toContain('Rp70.000');
    expect(stripped).toContain('Diskon');
    expect(stripped).toContain('-Rp10.000');
    expect(stripped).toContain('Layanan');
    expect(stripped).toContain('Rp3.000');
    expect(stripped).toContain('Pajak PB1');
    expect(stripped).toContain('Rp6.300');
    expect(stripped).toContain('Total');
    expect(stripped).toContain('Rp69.300');
    expect(stripped).toContain('QRIS Kasir');
    expect(stripped).toContain('Rp50.000');
    expect(stripped).toContain('Tunai');
    expect(stripped).toContain('Rp20.000');
    expect(stripped).toContain('Kembalian');
    expect(stripped).toContain('Rp700');
    expect(stripped).toContain('Terima kasih sudah memesan!');

    const lines = stripped.split('\n');
    expect(Math.max(...lines.map((l) => l.length))).toBeLessThanOrEqual(32);
  });

  it('builds KITCHEN station ticket with double-height order/location, single-bracketed [Paket], notes, and zero Rp', () => {
    const bytes = buildStationTicketEscPos(
      {
        station: 'KITCHEN',
        orderNumber: '#GF-882',
        locationLabel: 'GoFood #GF-882',
        timestampLabel: '12:05',
        customerName: 'Andi',
        orderNote: 'Kirim alat makan',
        items: [
          {
            name: 'Croissant Butter',
            qty: 1,
            comboTag: '[Paket Pagi]',
            details: ['Hangatkan 2 menit'],
            note: 'Jangan terlalu gosong',
          },
        ],
      },
      58,
    );

    // Contains GS ! (0x1D 0x21) double-height and reset (0x1D 0x21 0x00)
    let hasDoubleHeight = false;
    let hasSizeReset = false;
    for (let i = 0; i < bytes.length - 2; i += 1) {
      if (bytes[i] === 0x1d && bytes[i + 1] === 0x21 && bytes[i + 2] !== 0x00) {
        hasDoubleHeight = true;
      }
      if (bytes[i] === 0x1d && bytes[i + 1] === 0x21 && bytes[i + 2] === 0x00) {
        hasSizeReset = true;
      }
    }
    expect(hasDoubleHeight).toBe(true);
    expect(hasSizeReset).toBe(true);

    const decoded = new TextDecoder('ascii').decode(bytes);
    expect(decoded).toContain('DAPUR MAKANAN');
    expect(decoded).toContain('GoFood #GF-882');
    expect(decoded).toContain('[Paket Pagi]');
    expect(decoded).not.toContain('[[Paket Pagi]]');
    expect(decoded).toContain('1x Croissant Butter');
    expect(decoded).toContain('Hangatkan 2 menit');
    expect(decoded).toContain('Jangan terlalu gosong');
    expect(decoded).toContain('Kirim alat makan');
    expect(decoded).not.toContain('Rp');

    const lines = stripControlBytesKeepNewlines(bytes).split('\n');
    expect(Math.max(...lines.map((l) => l.length))).toBeLessThanOrEqual(32);
  });

  it('prints station ticket item lines (qty + name) in double height and resets to normal size after (PRD 4.3.3)', () => {
    const longName = 'Nasi Goreng Kampung Spesial Telur Mata Sapi Ekstra Pedas Level Lima';
    for (const paperWidth of [58, 80] as const) {
      const cols = paperWidth === 80 ? 48 : 32;
      const bytes = buildStationTicketEscPos(
        {
          station: 'KITCHEN',
          orderNumber: '#077',
          locationLabel: 'Meja 07',
          timestampLabel: '12:30',
          items: [
            { name: 'Es Kopi Susu', qty: 2, details: ['Less Ice'], note: 'Pisah gula' },
            { name: longName, qty: 1, comboTag: 'Paket Hemat' },
          ],
        },
        paperWidth,
      );

      const decoded = new TextDecoder('latin1').decode(bytes);
      const lines = decoded.split('\n');

      // The item line carries GS ! 0x01 (double height, normal width) and the reset GS ! 0x00 before LF
      const itemLine = lines.find((l) => l.includes('2x Es Kopi Susu'));
      expect(itemLine).toBeDefined();
      expect(itemLine).toContain('\x1d\x21\x01');
      expect(itemLine).toContain('\x1d\x21\x00');
      expect(itemLine!.indexOf('\x1d\x21\x01')).toBeLessThan(itemLine!.indexOf('2x Es Kopi Susu'));
      expect(itemLine!.lastIndexOf('\x1d\x21\x00')).toBeGreaterThan(
        itemLine!.indexOf('2x Es Kopi Susu'),
      );

      // Details, notes and combo badge stay at normal size (no double-height command on those lines)
      for (const marker of ['Less Ice', 'Pisah gula', '[Paket Hemat]']) {
        const line = lines.find((l) => l.includes(marker));
        expect(line).toBeDefined();
        expect(line).not.toContain('\x1d\x21\x01');
      }

      // A wrapped long item name keeps double height across all its lines, reset only after the last
      const longStart = lines.findIndex((l) => l.includes('1x Nasi Goreng'));
      expect(longStart).toBeGreaterThan(-1);
      expect(lines[longStart]).toContain('\x1d\x21\x01');
      let longEnd = longStart;
      while (!lines[longEnd].includes('\x1d\x21\x00')) {
        longEnd += 1;
      }
      expect(longEnd).toBeGreaterThan(longStart);
      const joinedLong = lines
        .slice(longStart, longEnd + 1)
        .join(' ')
        .replace(/\x1d\x21[\x00\x01]|\x1b\x45[\x00\x01]/g, '');
      expect(joinedLong.replace(/\s+/g, ' ')).toContain(`1x ${longName}`);
      for (const line of lines.slice(longStart + 1, longEnd + 1)) {
        expect(line).not.toContain('\x1d\x21\x01');
      }

      // Column widths still hold after stripping control bytes
      const stripped = decoded.replace(/[\x00-\x09\x0b-\x1f\x7f]/g, '').split('\n');
      expect(Math.max(...stripped.map((l) => l.length))).toBeLessThanOrEqual(cols);
    }
  });

  it('encodes Uint8Array to base64 accurately including large buffers', () => {
    expect(uint8ToBase64(new Uint8Array([]))).toBe('');
    expect(uint8ToBase64(new Uint8Array([0x1b, 0x40]))).toBe('G0A=');

    const receipt = buildCustomerReceiptEscPos(
      {
        outletName: 'Kafe POS01',
        orderNumber: '#009',
        timestampLabel: '23/12/2026 09:00',
        items: [{ name: 'Americano', qty: 1, lineTotalRp: 22000 }],
        subtotalRp: 22000,
        totalRp: 22000,
        payments: [{ label: 'Tunai', amountRp: 22000 }],
      },
      58,
    );
    const b64 = uint8ToBase64(receipt);
    const roundTrip = new Uint8Array(Buffer.from(b64, 'base64'));
    expect(roundTrip).toEqual(receipt);

    // Large buffer (> 100 KB) must not throw stack overflow
    const large = new Uint8Array(128 * 1024);
    for (let i = 0; i < large.length; i += 1) {
      large[i] = i & 0xff;
    }
    const largeB64 = uint8ToBase64(large);
    expect(new Uint8Array(Buffer.from(largeB64, 'base64'))).toEqual(large);
  });

  it('preserves every character when hard-splitting long unspaced tokens inside item.note and orderNote on 58mm', () => {
    const itemNoteToken = 'ITEMTOKEN_0123456789_ABCDEFGHIJ_KLMNOPQRSTUVWXYZ_END';
    const orderNoteToken = 'ORDERTOKEN_0123456789_ABCDEFGHIJ_KLMNOPQRSTUVWXYZ_DONE';

    const bytes = buildStationTicketEscPos(
      {
        station: 'BAR',
        orderNumber: '#099',
        locationLabel: 'Meja 09',
        timestampLabel: '15:00',
        orderNote: orderNoteToken,
        items: [
          {
            name: 'Matcha Latte',
            qty: 1,
            note: itemNoteToken,
          },
        ],
      },
      58,
    );

    const stripped = stripControlBytesKeepNewlines(bytes);
    const lines = stripped.split('\n');
    expect(Math.max(...lines.map((l) => l.length))).toBeLessThanOrEqual(32);

    // Reconstruct wrapped note lines (excluding prefix labels and whitespace) and verify zero characters dropped
    const joinedNoSpaces = stripped.replace(/\s+/g, '');
    expect(joinedNoSpaces).toContain(itemNoteToken);
    expect(joinedNoSpaces).toContain(orderNoteToken);
  });

  it('always starts with ESC @ and falls back to POS01 when outletName is whitespace-only or control-only', () => {
    for (const badName of ['   ', '\t\n\x07\x1b']) {
      const bytes = buildCustomerReceiptEscPos(
        {
          outletName: badName,
          outletAddress: 'Jl. Melati No. 1',
          orderNumber: '#100',
          timestampLabel: '23/12/2026 17:00',
          items: [{ name: 'Teh Tarik', qty: 1, lineTotalRp: 18000 }],
          subtotalRp: 18000,
          totalRp: 18000,
          payments: [{ label: 'Tunai', amountRp: 18000 }],
        },
        58,
      );

      expect(bytes[0]).toBe(0x1b);
      expect(bytes[1]).toBe(0x40);
      const stripped = stripControlBytesKeepNewlines(bytes);
      expect(stripped).toContain('POS01');
      expect(stripped).toContain('Jl. Melati No. 1');
      const lines = stripped.split('\n');
      expect(Math.max(...lines.map((l) => l.length))).toBeLessThanOrEqual(32);
    }
  });
});
