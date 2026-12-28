import { Capacitor, registerPlugin } from '@capacitor/core';
import {
  formatRupiahAscii,
  getPaperColumns,
  sanitizeAscii,
  wrapText,
  type PaperWidthMm,
  type ReceiptPrintData,
} from '../../../shared/escpos';
import { APP_NAME } from '../../../shared/brand';

export interface PairedBluetoothPrinter {
  name: string;
  macAddress: string;
}

export interface PosHardwarePlugin {
  enableKioskMode(): Promise<void>;
  disableKioskMode(): Promise<void>;
  listPairedBluetoothPrinters(): Promise<{ printers: PairedBluetoothPrinter[] }>;
  printEscPosRaw(options: { macAddress: string; base64Bytes: string }): Promise<void>;
}

export const BLUETOOTH_UNAVAILABLE_CODE = 'BLUETOOTH_UNAVAILABLE';
export const KIOSK_UNAVAILABLE_CODE = 'KIOSK_UNAVAILABLE';
export const INVALID_PRINTER_MAC_CODE = 'INVALID_PRINTER_MAC';
export const EMPTY_PRINT_DATA_CODE = 'EMPTY_PRINT_DATA';
export const PRINTER_PAPER_OUT_CODE = 'PRINTER_PAPER_OUT';

export class HardwareBridgeError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'HardwareBridgeError';
    this.code = code;
  }
}

export interface AndroidHardwareBridge {
  isNativeAndroid(): boolean;
  enableKioskMode(): Promise<void>;
  disableKioskMode(): Promise<void>;
  listPairedBluetoothPrinters(): Promise<PairedBluetoothPrinter[]>;
  printEscPosRaw(macAddress: string, base64Bytes: string): Promise<void>;
}

export interface AndroidBridgeDeps {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
  plugin?: PosHardwarePlugin;
}

const nativePosHardwarePlugin = registerPlugin<PosHardwarePlugin>('PosHardware');

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatTwoColumnsPlain(left: string, right: string, maxCols: number): string[] {
  const cleanLeft = sanitizeAscii(left);
  const cleanRight = sanitizeAscii(right);
  if (cleanLeft.length + 1 + cleanRight.length <= maxCols) {
    return [`${cleanLeft}${' '.repeat(maxCols - cleanLeft.length - cleanRight.length)}${cleanRight}`];
  }
  const wrapped = wrapText(cleanLeft, maxCols);
  if (wrapped.length === 0) {
    return [cleanRight.slice(0, maxCols)];
  }
  const lastIdx = wrapped.length - 1;
  if (wrapped[lastIdx].length + 1 + cleanRight.length <= maxCols) {
    const gap = maxCols - wrapped[lastIdx].length - cleanRight.length;
    wrapped[lastIdx] = `${wrapped[lastIdx]}${' '.repeat(gap)}${cleanRight}`;
    return wrapped;
  }
  wrapped.push(
    cleanRight.length <= maxCols
      ? `${' '.repeat(maxCols - cleanRight.length)}${cleanRight}`
      : cleanRight,
  );
  return wrapped;
}

function formatReceiptPlainText(data: ReceiptPrintData, paperWidth: PaperWidthMm): string {
  const cols = getPaperColumns(paperWidth);
  const divider = '-'.repeat(cols);
  const lines: string[] = [];

  lines.push(...wrapText(data.outletName || APP_NAME, cols));
  if (data.outletAddress) lines.push(...wrapText(data.outletAddress, cols));
  if (data.outletPhone) lines.push(...wrapText(data.outletPhone, cols));
  lines.push(divider);
  lines.push(...wrapText(`Order   : ${data.orderNumber}`, cols));
  lines.push(...wrapText(`Time    : ${data.timestampLabel}`, cols));
  if (data.cashierName) lines.push(...wrapText(`Cashier : ${data.cashierName}`, cols));
  if (data.locationLabel) lines.push(...wrapText(`Location: ${data.locationLabel}`, cols));
  if (data.customerName) lines.push(...wrapText(`Guest   : ${data.customerName}`, cols));
  lines.push(divider);

  for (const item of data.items) {
    lines.push(...formatTwoColumnsPlain(`${item.qty}x ${item.name}`, formatRupiahAscii(item.lineTotalRp), cols));
    if (item.comboTag) lines.push(...wrapText(`  ${item.comboTag}`, cols));
    for (const detail of item.details ?? []) {
      lines.push(...wrapText(`  - ${detail}`, cols));
    }
    if (item.note) lines.push(...wrapText(`  Note: ${item.note}`, cols));
  }

  lines.push(divider);
  lines.push(...formatTwoColumnsPlain('Subtotal', formatRupiahAscii(data.subtotalRp), cols));
  if ((data.discountRp ?? 0) > 0) {
    lines.push(
      ...formatTwoColumnsPlain(
        data.discountLabel || 'Discount',
        formatRupiahAscii(-(data.discountRp ?? 0)),
        cols,
      ),
    );
  }
  if ((data.serviceChargeRp ?? 0) > 0) {
    lines.push(
      ...formatTwoColumnsPlain(
        data.serviceChargeLabel || 'Service',
        formatRupiahAscii(data.serviceChargeRp ?? 0),
        cols,
      ),
    );
  }
  if ((data.taxRp ?? 0) > 0) {
    lines.push(
      ...formatTwoColumnsPlain(
        data.taxLabel || 'PB1 tax',
        formatRupiahAscii(data.taxRp ?? 0),
        cols,
      ),
    );
  }
  lines.push(divider);
  lines.push(...formatTwoColumnsPlain('Total', formatRupiahAscii(data.totalRp), cols));
  lines.push(divider);
  for (const payment of data.payments) {
    lines.push(...formatTwoColumnsPlain(payment.label, formatRupiahAscii(payment.amountRp), cols));
  }
  if ((data.changeRp ?? 0) > 0) {
    lines.push(...formatTwoColumnsPlain('Change', formatRupiahAscii(data.changeRp ?? 0), cols));
  }
  if (data.notes) {
    lines.push(divider);
    lines.push(...wrapText(`Note: ${data.notes}`, cols));
  }
  lines.push('');
  lines.push(...wrapText(data.footerText ?? 'Thank you', cols));

  return lines.join('\n');
}

/**
 * Explicit user-initiated desktop web print preview fallback.
 * Never call automatically during checkout.
 */
export function openBrowserReceiptPrint(
  data: ReceiptPrintData,
  paperWidth: PaperWidthMm = 58,
): boolean {
  if (typeof window === 'undefined' || typeof window.open !== 'function') {
    return false;
  }

  try {
    const popup = window.open('', '_blank', 'width=380,height=640');
    if (!popup) return false;
    popup.opener = null;

    const escapedTitle = escapeHtml(`Receipt ${data.orderNumber}`);
    const escapedBody = escapeHtml(formatReceiptPlainText(data, paperWidth));
    const widthMm = paperWidth === 80 ? '80mm' : '58mm';

    popup.document.open();
    popup.document.write(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${escapedTitle}</title>
  <style>
    @page { size: ${widthMm} auto; margin: 4mm; }
    body { margin: 0; padding: 12px; font-family: monospace; font-size: 12px; color: #1C1917; background: #FFFFFF; }
    pre { margin: 0; white-space: pre-wrap; word-break: break-word; line-height: 1.35; }
  </style>
</head>
<body>
  <pre>${escapedBody}</pre>
</body>
</html>`);
    popup.document.close();
    popup.focus();
    popup.print();
    return true;
  } catch {
    return false;
  }
}

export function createAndroidBridge(deps: AndroidBridgeDeps = {}): AndroidHardwareBridge {
  const isNativePlatform = deps.isNativePlatform ?? (() => Capacitor.isNativePlatform());
  const getPlatform = deps.getPlatform ?? (() => Capacitor.getPlatform());
  const plugin = deps.plugin ?? nativePosHardwarePlugin;

  const isNativeAndroid = (): boolean => {
    try {
      return isNativePlatform() && getPlatform() === 'android';
    } catch {
      return false;
    }
  };

  return {
    isNativeAndroid,

    async enableKioskMode(): Promise<void> {
      if (!isNativeAndroid()) {
        throw new HardwareBridgeError(
          KIOSK_UNAVAILABLE_CODE,
          'Kiosk mode is only available in the native Android app.',
        );
      }
      await plugin.enableKioskMode();
    },

    async disableKioskMode(): Promise<void> {
      if (!isNativeAndroid()) {
        throw new HardwareBridgeError(
          KIOSK_UNAVAILABLE_CODE,
          'Kiosk mode is only available in the native Android app.',
        );
      }
      await plugin.disableKioskMode();
    },

    async listPairedBluetoothPrinters(): Promise<PairedBluetoothPrinter[]> {
      if (!isNativeAndroid()) {
        return [];
      }
      const res = await plugin.listPairedBluetoothPrinters();
      const rawList = Array.isArray(res?.printers) ? res.printers : [];
      return rawList
        .map((item) => ({
          name: typeof item?.name === 'string' && item.name.trim() ? item.name.trim() : 'Bluetooth printer',
          macAddress: typeof item?.macAddress === 'string' ? item.macAddress.trim() : '',
        }))
        .filter((item) => item.macAddress.length > 0);
    },

    async printEscPosRaw(macAddress: string, base64Bytes: string): Promise<void> {
      if (!isNativeAndroid()) {
        throw new HardwareBridgeError(
          BLUETOOTH_UNAVAILABLE_CODE,
          'Bluetooth printing needs the native Android app.',
        );
      }
      const normalizedMac = macAddress.trim();
      if (!normalizedMac) {
        throw new HardwareBridgeError(
          INVALID_PRINTER_MAC_CODE,
          "The printer's MAC address is empty.",
        );
      }
      if (!base64Bytes || !base64Bytes.trim()) {
        throw new HardwareBridgeError(
          EMPTY_PRINT_DATA_CODE,
          'The receipt is empty, so there is nothing to print.',
        );
      }
      await plugin.printEscPosRaw({
        macAddress: normalizedMac,
        base64Bytes,
      });
    },
  };
}

export const androidBridge: AndroidHardwareBridge = createAndroidBridge();
