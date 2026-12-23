/**
 * Pure ESC/POS 58mm (32-col) and 80mm (48-col) thermal receipt & station ticket byte generator.
 * Runtime-agnostic: zero client/DOM/Node-only imports.
 */

export type PaperWidthMm = 58 | 80;

export interface ReceiptPrintItem {
  name: string;
  qty: number;
  lineTotalRp: number;
  unitPriceRp?: number;
  details?: string[];
  note?: string;
  comboTag?: string | null;
}

export interface ReceiptPrintPayment {
  label: string;
  amountRp: number;
}

export interface ReceiptPrintData {
  outletName: string;
  outletAddress?: string;
  outletPhone?: string;
  orderNumber: string;
  timestampLabel: string;
  cashierName?: string;
  locationLabel?: string;
  customerName?: string;
  items: ReceiptPrintItem[];
  subtotalRp: number;
  discountRp?: number;
  discountLabel?: string;
  serviceChargeRp?: number;
  serviceChargeLabel?: string;
  taxRp?: number;
  taxLabel?: string;
  totalRp: number;
  payments: ReceiptPrintPayment[];
  changeRp?: number;
  notes?: string;
  footerText?: string;
}

export interface StationTicketItem {
  name: string;
  qty: number;
  comboTag?: string | null;
  details?: string[];
  note?: string;
}

export interface StationTicketPrintData {
  station: 'BAR' | 'KITCHEN';
  orderNumber: string;
  locationLabel: string;
  timestampLabel: string;
  customerName?: string;
  orderNote?: string;
  items: StationTicketItem[];
}

const ESC = 0x1b;
const GS = 0x1d;
const LF = 0x0a;

const CMD_INIT = [ESC, 0x40] as const; // ESC @
const CMD_ALIGN_LEFT = [ESC, 0x61, 0x00] as const; // ESC a 0
const CMD_ALIGN_CENTER = [ESC, 0x61, 0x01] as const; // ESC a 1
const CMD_BOLD_ON = [ESC, 0x45, 0x01] as const; // ESC E 1
const CMD_BOLD_OFF = [ESC, 0x45, 0x00] as const; // ESC E 0
const CMD_SIZE_NORMAL = [GS, 0x21, 0x00] as const; // GS ! 0x00
const CMD_SIZE_DOUBLE_HEIGHT = [GS, 0x21, 0x01] as const; // GS ! 0x01
const CMD_PARTIAL_CUT = [GS, 0x56, 0x42, 0x00] as const; // GS V B 0

const BASE64_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function getPaperColumns(paperWidth: PaperWidthMm): number {
  return paperWidth === 80 ? 48 : 32;
}

/**
 * Pure ASCII Rupiah formatter (e.g., Rp36.960, Rp0, -Rp1.000) without Intl/NBSP.
 */
export function formatRupiahAscii(amount: number): string {
  const safe = Number.isFinite(amount) ? Math.round(amount) : 0;
  if (Object.is(safe, -0) || safe === 0) {
    return 'Rp0';
  }
  const absDigits = String(Math.abs(safe)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return safe < 0 ? `-Rp${absDigits}` : `Rp${absDigits}`;
}

/**
 * Normalize non-ASCII punctuation, diacritics, and unsupported glyphs to 7-bit printable ASCII.
 */
export function sanitizeAscii(input: string): string {
  if (!input) return '';
  const replaced = input
    .replace(/[\u2018\u2019\u201A\u201B\u2032]/g, "'")
    .replace(/[\u201C\u201D\u201E\u201F\u2033]/g, '"')
    .replace(/[\u2022\u2023\u25E6\u2043\u00B7]/g, '-')
    .replace(/[\u2012\u2013\u2014\u2015\u2212]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\u00D7/g, 'x')
    .replace(/[\u00A0\u2000-\u200B\u202F\u205F\u3000]/g, ' ');

  const decomposed = replaced.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');

  let out = '';
  for (const ch of decomposed) {
    const cp = ch.codePointAt(0) ?? 0;
    if (cp === 0x09 || cp === 0x0a || cp === 0x0d) {
      out += ' ';
    } else if (cp < 0x20 || cp === 0x7f) {
      // Drop control characters
    } else if (cp <= 0x7e) {
      out += ch;
    } else {
      out += '?';
    }
  }
  return out.replace(/\s+/g, ' ').trim();
}

function splitAndSanitizeLines(input: string): string[] {
  return input
    .split(/\r?\n/)
    .map((line) => sanitizeAscii(line))
    .filter((line) => line.length > 0);
}

/**
 * Word-wrap sanitized ASCII text within `maxCols`, hard-splitting unspaced tokens > `maxCols`.
 */
export function wrapText(input: string, maxCols: number): string[] {
  const width = Math.max(1, Math.floor(maxCols));
  const clean = sanitizeAscii(input);
  if (!clean) return [];

  const words = clean.split(' ');
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    if (!word) continue;

    if (word.length > width) {
      if (current) {
        lines.push(current);
        current = '';
      }
      for (let i = 0; i < word.length; i += width) {
        const chunk = word.slice(i, i + width);
        if (chunk.length === width) {
          lines.push(chunk);
        } else {
          current = chunk;
        }
      }
      continue;
    }

    if (!current) {
      current = word;
    } else if (current.length + 1 + word.length <= width) {
      current += ` ${word}`;
    } else {
      lines.push(current);
      current = word;
    }
  }

  if (current) {
    lines.push(current);
  }
  return lines;
}

function wrapPrefixed(
  firstPrefix: string,
  nextPrefix: string,
  input: string,
  maxCols: number,
): string[] {
  const width = Math.max(1, Math.floor(maxCols));
  const clean = sanitizeAscii(input);
  if (!clean) return [];

  if (firstPrefix.length >= width || nextPrefix.length >= width) {
    return wrapText(`${firstPrefix}${clean}`, width);
  }

  const words = clean.split(' ');
  const lines: string[] = [];
  let activePrefix = firstPrefix;
  let current = '';
  let maxTextWidth = width - activePrefix.length;

  const flush = () => {
    if (current) {
      lines.push(`${activePrefix}${current}`);
      current = '';
      activePrefix = nextPrefix;
      maxTextWidth = width - activePrefix.length;
    }
  };

  for (const word of words) {
    if (!word) continue;

    if (word.length > maxTextWidth) {
      flush();
      let offset = 0;
      while (offset < word.length) {
        const step = maxTextWidth;
        const chunk = word.slice(offset, offset + step);
        offset += chunk.length;
        if (chunk.length === step) {
          lines.push(`${activePrefix}${chunk}`);
          activePrefix = nextPrefix;
          maxTextWidth = width - activePrefix.length;
        } else {
          current = chunk;
        }
      }
      continue;
    }

    if (!current) {
      current = word;
    } else if (current.length + 1 + word.length <= maxTextWidth) {
      current += ` ${word}`;
    } else {
      flush();
      current = word;
    }
  }

  flush();
  return lines;
}

function formatTwoColumns(left: string, right: string, maxCols: number): string[] {
  const width = Math.max(1, Math.floor(maxCols));
  const cleanLeft = sanitizeAscii(left);
  const cleanRight = sanitizeAscii(right);

  if (!cleanLeft) {
    if (cleanRight.length <= width) {
      return [`${' '.repeat(width - cleanRight.length)}${cleanRight}`];
    }
    return wrapText(cleanRight, width);
  }

  if (cleanRight.length > width) {
    return [...wrapText(cleanLeft, width), ...wrapText(cleanRight, width)];
  }

  if (cleanLeft.length + 1 + cleanRight.length <= width) {
    const gap = width - cleanLeft.length - cleanRight.length;
    return [`${cleanLeft}${' '.repeat(gap)}${cleanRight}`];
  }

  const wrappedLeft = wrapText(cleanLeft, width);
  if (wrappedLeft.length === 0) {
    return [`${' '.repeat(width - cleanRight.length)}${cleanRight}`];
  }

  const lastIdx = wrappedLeft.length - 1;
  const lastLine = wrappedLeft[lastIdx];
  if (lastLine.length + 1 + cleanRight.length <= width) {
    const gap = width - lastLine.length - cleanRight.length;
    wrappedLeft[lastIdx] = `${lastLine}${' '.repeat(gap)}${cleanRight}`;
    return wrappedLeft;
  }

  wrappedLeft.push(`${' '.repeat(width - cleanRight.length)}${cleanRight}`);
  return wrappedLeft;
}

function formatComboBadge(tag: string | null | undefined): string | null {
  if (!tag) return null;
  const clean = sanitizeAscii(tag);
  if (!clean) return null;
  return clean.startsWith('[') && clean.endsWith(']') ? clean : `[${clean}]`;
}

function normalizeQty(qty: number): number {
  const rounded = Number.isFinite(qty) ? Math.round(qty) : 1;
  return Math.max(1, rounded);
}

class EscPosByteWriter {
  private readonly bytes: number[] = [];

  pushCmd(cmd: readonly number[]): void {
    for (const b of cmd) {
      this.bytes.push(b);
    }
  }

  pushAscii(text: string): void {
    for (let i = 0; i < text.length; i += 1) {
      const code = text.charCodeAt(i);
      this.bytes.push(code >= 0x20 && code <= 0x7e ? code : 0x3f);
    }
  }

  pushLine(text = ''): void {
    if (text) {
      this.pushAscii(text);
    }
    this.bytes.push(LF);
  }

  pushLines(lines: string[]): void {
    for (const line of lines) {
      this.pushLine(line);
    }
  }

  toUint8Array(): Uint8Array {
    return new Uint8Array(this.bytes);
  }
}

function writeWrappedBlockWithCmds(
  writer: EscPosByteWriter,
  lines: string[],
  startCmds: readonly (readonly number[])[],
  endCmds: readonly (readonly number[])[],
): void {
  if (lines.length === 0) return;

  for (const cmd of startCmds) {
    writer.pushCmd(cmd);
  }

  for (let i = 0; i < lines.length; i += 1) {
    writer.pushAscii(lines[i]);
    if (i === lines.length - 1) {
      for (const cmd of endCmds) {
        writer.pushCmd(cmd);
      }
    }
    writer.pushCmd([LF]);
  }
}

export function buildCustomerReceiptEscPos(
  data: ReceiptPrintData,
  paperWidth: PaperWidthMm = 58,
): Uint8Array {
  const cols = getPaperColumns(paperWidth);
  const divider = '-'.repeat(cols);
  const writer = new EscPosByteWriter();
  writer.pushCmd(CMD_INIT);

  // Header lines reserve 5 bytes for inline ESC/POS control identifiers (@, a, E, E, a)
  // so that even after stripping control characters, every line stays <= cols.
  const headerWrapCols = Math.max(1, cols - 5);
  const safeOutletName = sanitizeAscii(data.outletName) || 'POS01';
  const outletLines = wrapText(safeOutletName, headerWrapCols);
  const addressLines = data.outletAddress
    ? splitAndSanitizeLines(data.outletAddress).flatMap((l) => wrapText(l, headerWrapCols))
    : [];
  const phoneLines = data.outletPhone ? wrapText(data.outletPhone, headerWrapCols) : [];

  const hasSubHeader = addressLines.length > 0 || phoneLines.length > 0;
  writeWrappedBlockWithCmds(
    writer,
    outletLines,
    [CMD_ALIGN_CENTER, CMD_BOLD_ON],
    hasSubHeader ? [CMD_BOLD_OFF] : [CMD_BOLD_OFF, CMD_ALIGN_LEFT],
  );

  if (hasSubHeader) {
    const subHeaderLines = [...addressLines, ...phoneLines];
    writeWrappedBlockWithCmds(writer, subHeaderLines, [], [CMD_ALIGN_LEFT]);
  }

  writer.pushLine(divider);

  // Order metadata
  writer.pushLines(wrapText(`No     : ${data.orderNumber}`, cols));
  writer.pushLines(wrapText(`Waktu  : ${data.timestampLabel}`, cols));
  if (data.cashierName) {
    writer.pushLines(wrapText(`Kasir  : ${data.cashierName}`, cols));
  }
  if (data.locationLabel) {
    writer.pushLines(wrapText(`Lokasi : ${data.locationLabel}`, cols));
  }
  if (data.customerName) {
    writer.pushLines(wrapText(`Tamu   : ${data.customerName}`, cols));
  }

  writer.pushLine(divider);

  // Items
  for (const item of data.items) {
    const qty = normalizeQty(item.qty);
    const itemTitle = `${qty}x ${sanitizeAscii(item.name)}`;
    writer.pushLines(formatTwoColumns(itemTitle, formatRupiahAscii(item.lineTotalRp), cols));

    const badge = formatComboBadge(item.comboTag);
    if (badge) {
      writer.pushLines(wrapPrefixed('  ', '  ', badge, cols));
    }

    if (item.details) {
      for (const detail of item.details) {
        writer.pushLines(wrapPrefixed('  - ', '    ', detail, cols));
      }
    }

    if (item.note) {
      writer.pushLines(wrapPrefixed('  Catatan: ', '    ', item.note, cols));
    }
  }

  writer.pushLine(divider);

  // Transparent totals breakdown
  writer.pushLines(formatTwoColumns('Subtotal', formatRupiahAscii(data.subtotalRp), cols));

  const discountRp = data.discountRp ?? 0;
  if (discountRp > 0) {
    writer.pushLines(
      formatTwoColumns(
        data.discountLabel || 'Diskon',
        formatRupiahAscii(-discountRp),
        cols,
      ),
    );
  }

  const serviceChargeRp = data.serviceChargeRp ?? 0;
  if (serviceChargeRp > 0) {
    writer.pushLines(
      formatTwoColumns(
        data.serviceChargeLabel || 'Layanan',
        formatRupiahAscii(serviceChargeRp),
        cols,
      ),
    );
  }

  const taxRp = data.taxRp ?? 0;
  if (taxRp > 0) {
    writer.pushLines(
      formatTwoColumns(data.taxLabel || 'Pajak PB1', formatRupiahAscii(taxRp), cols),
    );
  }

  writer.pushLine(divider);

  // Bold Total (reserve 2 chars for ESC E 1 / ESC E 0)
  const totalLines = formatTwoColumns(
    'Total',
    formatRupiahAscii(data.totalRp),
    Math.max(1, cols - 2),
  );
  writeWrappedBlockWithCmds(writer, totalLines, [CMD_BOLD_ON], [CMD_BOLD_OFF]);

  writer.pushLine(divider);

  // Payments & change
  for (const payment of data.payments) {
    writer.pushLines(
      formatTwoColumns(payment.label, formatRupiahAscii(payment.amountRp), cols),
    );
  }

  const changeRp = data.changeRp ?? 0;
  if (changeRp > 0) {
    writer.pushLines(formatTwoColumns('Kembalian', formatRupiahAscii(changeRp), cols));
  }

  if (data.notes) {
    const noteLines = splitAndSanitizeLines(data.notes).flatMap((l, idx) =>
      wrapPrefixed(idx === 0 ? 'Catatan: ' : '  ', '  ', l, cols),
    );
    if (noteLines.length > 0) {
      writer.pushLine(divider);
      writer.pushLines(noteLines);
    }
  }

  const footerSource = data.footerText !== undefined ? data.footerText : 'Terima kasih';
  const footerLines = splitAndSanitizeLines(footerSource).flatMap((l) =>
    wrapText(l, Math.max(1, cols - 2)),
  );
  if (footerLines.length > 0) {
    writer.pushLine('');
    writeWrappedBlockWithCmds(writer, footerLines, [CMD_ALIGN_CENTER], [CMD_ALIGN_LEFT]);
  }

  writer.pushLine('');
  writer.pushLine('');
  writer.pushLine('');
  writer.pushCmd(CMD_PARTIAL_CUT);

  return writer.toUint8Array();
}

export function buildStationTicketEscPos(
  data: StationTicketPrintData,
  paperWidth: PaperWidthMm = 58,
): Uint8Array {
  const cols = getPaperColumns(paperWidth);
  const divider = '-'.repeat(cols);
  const writer = new EscPosByteWriter();
  writer.pushCmd(CMD_INIT);

  const stationHeader =
    data.station === 'BAR'
      ? 'BAR MINUMAN'
      : data.station === 'KITCHEN'
        ? 'DAPUR MAKANAN'
        : sanitizeAscii(String(data.station)).toUpperCase() || 'STASIUN';

  // Reserve 5 chars for init/align/bold identifiers
  writeWrappedBlockWithCmds(
    writer,
    wrapText(stationHeader, Math.max(1, cols - 5)),
    [CMD_ALIGN_CENTER, CMD_BOLD_ON],
    [CMD_BOLD_OFF, CMD_ALIGN_LEFT],
  );

  writer.pushLine(divider);

  // Double-height order number & location label (reserve 4 chars for GS ! + ESC E)
  const doubleHeightCols = Math.max(1, cols - 4);
  writeWrappedBlockWithCmds(
    writer,
    wrapText(data.orderNumber, doubleHeightCols),
    [CMD_SIZE_DOUBLE_HEIGHT, CMD_BOLD_ON],
    [CMD_BOLD_OFF, CMD_SIZE_NORMAL],
  );
  writeWrappedBlockWithCmds(
    writer,
    wrapText(data.locationLabel, doubleHeightCols),
    [CMD_SIZE_DOUBLE_HEIGHT, CMD_BOLD_ON],
    [CMD_BOLD_OFF, CMD_SIZE_NORMAL],
  );

  writer.pushLines(wrapText(`Waktu: ${data.timestampLabel}`, cols));
  if (data.customerName) {
    writer.pushLines(wrapText(`Tamu : ${data.customerName}`, cols));
  }

  writer.pushLine(divider);

  for (const item of data.items) {
    const badge = formatComboBadge(item.comboTag);
    if (badge) {
      writer.pushLines(wrapText(badge, cols));
    }

    // PRD 4.3.3: item lines in large letters. Double height only (normal width) keeps the
    // 32/48 column count; reserve 4 chars for the GS ! + ESC E identifiers on the block edges.
    const qty = normalizeQty(item.qty);
    const itemHeading = wrapText(`${qty}x ${item.name}`, doubleHeightCols);
    writeWrappedBlockWithCmds(
      writer,
      itemHeading,
      [CMD_SIZE_DOUBLE_HEIGHT, CMD_BOLD_ON],
      [CMD_BOLD_OFF, CMD_SIZE_NORMAL],
    );

    if (item.details) {
      for (const detail of item.details) {
        writer.pushLines(wrapPrefixed('  - ', '    ', detail, cols));
      }
    }

    if (item.note) {
      writer.pushLines(wrapPrefixed('  Catatan: ', '    ', item.note, cols));
    }
  }

  if (data.orderNote) {
    const noteLines = splitAndSanitizeLines(data.orderNote).flatMap((l, idx) =>
      wrapPrefixed(idx === 0 ? 'Catatan Order: ' : '  ', '  ', l, cols),
    );
    if (noteLines.length > 0) {
      writer.pushLine(divider);
      writer.pushLines(noteLines);
    }
  }

  writer.pushLine('');
  writer.pushLine('');
  writer.pushLine('');
  writer.pushCmd(CMD_PARTIAL_CUT);

  return writer.toUint8Array();
}

/**
 * Pure RFC-4648 Base64 encoder for Uint8Array.
 * Safe in browser and Node without call-stack limits on large buffers.
 */
export function uint8ToBase64(bytes: Uint8Array): string {
  if (bytes.length === 0) return '';
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const hasB1 = i + 1 < bytes.length;
    const hasB2 = i + 2 < bytes.length;
    const b1 = hasB1 ? bytes[i + 1] : 0;
    const b2 = hasB2 ? bytes[i + 2] : 0;

    const triple = (b0 << 16) | (b1 << 8) | b2;
    chunks.push(
      BASE64_ALPHABET[(triple >> 18) & 0x3f] +
        BASE64_ALPHABET[(triple >> 12) & 0x3f] +
        (hasB1 ? BASE64_ALPHABET[(triple >> 6) & 0x3f] : '=') +
        (hasB2 ? BASE64_ALPHABET[triple & 0x3f] : '='),
    );
  }
  return chunks.join('');
}
