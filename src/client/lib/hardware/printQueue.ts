import {
  buildCustomerReceiptEscPos,
  buildStationTicketEscPos,
  uint8ToBase64,
  type PaperWidthMm,
  type ReceiptPrintData,
  type StationTicketPrintData,
} from '../../../shared/escpos';
import type { AndroidHardwareBridge } from './androidBridge';

export type StationRelayMode = 'POS' | 'KDS';

export interface PrinterEndpointConfig {
  enabled: boolean;
  macAddress: string;
  name: string;
}

export interface StationPrinterEndpointConfig extends PrinterEndpointConfig {
  relayMode: StationRelayMode;
}

export interface PrinterConfig {
  paperWidth: PaperWidthMm;
  receipt: PrinterEndpointConfig;
  bar: StationPrinterEndpointConfig;
  kitchen: StationPrinterEndpointConfig;
}

export const PRINTER_CONFIG_STORAGE_KEY = 'pos01_printer_config_v1';

export const DEFAULT_PRINTER_CONFIG: PrinterConfig = {
  paperWidth: 58,
  receipt: { enabled: true, macAddress: '', name: '' },
  bar: { enabled: true, macAddress: '', name: '', relayMode: 'POS' },
  kitchen: { enabled: true, macAddress: '', name: '', relayMode: 'POS' },
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeEndpoint(
  nested: unknown,
  flatEnabled: unknown,
  fallbackEnabled: boolean,
): PrinterEndpointConfig {
  const obj = isRecord(nested) ? nested : null;
  const enabled =
    typeof obj?.enabled === 'boolean'
      ? obj.enabled
      : typeof flatEnabled === 'boolean'
        ? flatEnabled
        : fallbackEnabled;
  const macAddress = typeof obj?.macAddress === 'string' ? obj.macAddress.trim() : '';
  const name = typeof obj?.name === 'string' ? obj.name.trim() : '';
  return { enabled, macAddress, name };
}

function normalizeStationEndpoint(
  nested: unknown,
  flatEnabled: unknown,
  fallbackEnabled: boolean,
): StationPrinterEndpointConfig {
  const base = normalizeEndpoint(nested, flatEnabled, fallbackEnabled);
  const obj = isRecord(nested) ? nested : null;
  const relayMode: StationRelayMode = obj?.relayMode === 'KDS' ? 'KDS' : 'POS';
  return { ...base, relayMode };
}

export function normalizePrinterConfig(raw: unknown): PrinterConfig {
  const obj = isRecord(raw) ? raw : {};
  const paperWidth: PaperWidthMm = obj.paperWidth === 80 ? 80 : 58;
  return {
    paperWidth,
    receipt: normalizeEndpoint(
      obj.receipt,
      obj.receiptEnabled,
      DEFAULT_PRINTER_CONFIG.receipt.enabled,
    ),
    bar: normalizeStationEndpoint(
      obj.bar,
      obj.barEnabled,
      DEFAULT_PRINTER_CONFIG.bar.enabled,
    ),
    kitchen: normalizeStationEndpoint(
      obj.kitchen,
      obj.kitchenEnabled,
      DEFAULT_PRINTER_CONFIG.kitchen.enabled,
    ),
  };
}

export function loadDevicePrinterConfig(serverConfig?: unknown): PrinterConfig {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const saved = window.localStorage.getItem(PRINTER_CONFIG_STORAGE_KEY);
      if (saved) {
        const parsed: unknown = JSON.parse(saved);
        return normalizePrinterConfig(parsed);
      }
    }
  } catch {
    // Abaikan kegagalan localStorage pada mode privat
  }
  return normalizePrinterConfig(serverConfig);
}

export function saveDevicePrinterConfig(config: PrinterConfig): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(
        PRINTER_CONFIG_STORAGE_KEY,
        JSON.stringify(normalizePrinterConfig(config)),
      );
    }
  } catch {
    // Abaikan kegagalan localStorage pada mode privat
  }
}

export type PrintJobTarget = 'RECEIPT' | 'BAR' | 'KITCHEN' | 'TEST';

export interface EnqueuePrintJobInput {
  label: string;
  macAddress: string;
  base64Bytes: string;
  target?: PrintJobTarget;
  orderNumber?: string;
  ticketId?: string;
}

export interface PrintJobFailure {
  jobId: string;
  label: string;
  macAddress: string;
  base64Bytes: string;
  target?: PrintJobTarget;
  orderNumber?: string;
  ticketId?: string;
  error: string;
  failedAt: string;
  attempts: number;
}

export interface PrintQueue {
  enqueue(job: EnqueuePrintJobInput): Promise<string>;
  drain(): Promise<void>;
  retryJob(jobId: string): Promise<boolean>;
  dismissFailedJob(jobId: string): void;
  dismissAllFailedJobs(): void;
  getFailedJobs(): PrintJobFailure[];
  getPendingCount(): number;
  subscribe(listener: () => void): () => void;
}

function getPrintErrorMessage(err: unknown): string {
  if (err instanceof Error && err.message.trim().length > 0) {
    return err.message.trim();
  }
  if (typeof err === 'string' && err.trim().length > 0) {
    return err.trim();
  }
  return 'The Bluetooth printer disconnected.';
}

export function createPrintQueue(
  bridge: Pick<AndroidHardwareBridge, 'printEscPosRaw'>,
  onErrorToast?: (failure: PrintJobFailure) => void,
): PrintQueue {
  let seq = 0;
  let pendingCount = 0;
  const macChains = new Map<string, Promise<void>>();
  const failedJobs = new Map<string, PrintJobFailure>();
  const listeners = new Set<() => void>();

  const notify = (): void => {
    for (const listener of listeners) {
      try {
        listener();
      } catch {
        // Jangan biarkan error listener menghentikan antrean cetak
      }
    }
  };

  const scheduleOnMac = (
    job: {
      jobId: string;
      label: string;
      macAddress: string;
      base64Bytes: string;
      target?: PrintJobTarget;
      orderNumber?: string;
      ticketId?: string;
      attempts: number;
    },
  ): Promise<boolean> => {
    const macKey = job.macAddress.trim().toUpperCase();
    const prevChain = macChains.get(macKey) ?? Promise.resolve();
    pendingCount += 1;
    notify();

    let succeeded = false;
    const nextChain = prevChain
      .catch(() => undefined)
      .then(async () => {
        try {
          await bridge.printEscPosRaw(job.macAddress, job.base64Bytes);
          succeeded = true;
          failedJobs.delete(job.jobId);
        } catch (err) {
          const failure: PrintJobFailure = {
            jobId: job.jobId,
            label: job.label,
            macAddress: job.macAddress,
            base64Bytes: job.base64Bytes,
            target: job.target,
            orderNumber: job.orderNumber,
            ticketId: job.ticketId,
            error: getPrintErrorMessage(err),
            failedAt: new Date().toISOString(),
            attempts: job.attempts,
          };
          failedJobs.set(job.jobId, failure);
          try {
            onErrorToast?.(failure);
          } catch {
            // Abaikan error callback toast
          }
        } finally {
          pendingCount = Math.max(0, pendingCount - 1);
          if (macChains.get(macKey) === nextChain) {
            macChains.delete(macKey);
          }
          notify();
        }
      });

    macChains.set(macKey, nextChain);
    return nextChain.then(() => succeeded);
  };

  return {
    enqueue(job: EnqueuePrintJobInput): Promise<string> {
      seq += 1;
      const jobId = `print-${seq}-${Date.now()}`;
      void scheduleOnMac({
        jobId,
        label: job.label,
        macAddress: job.macAddress,
        base64Bytes: job.base64Bytes,
        target: job.target,
        orderNumber: job.orderNumber,
        ticketId: job.ticketId,
        attempts: 1,
      });
      return Promise.resolve(jobId);
    },

    async drain(): Promise<void> {
      while (macChains.size > 0) {
        const currentChains = Array.from(macChains.values());
        await Promise.allSettled(currentChains);
      }
    },

    retryJob(jobId: string): Promise<boolean> {
      const existing = failedJobs.get(jobId);
      if (!existing) {
        return Promise.resolve(false);
      }
      failedJobs.delete(jobId);
      return scheduleOnMac({
        jobId: existing.jobId,
        label: existing.label,
        macAddress: existing.macAddress,
        base64Bytes: existing.base64Bytes,
        target: existing.target,
        orderNumber: existing.orderNumber,
        ticketId: existing.ticketId,
        attempts: existing.attempts + 1,
      });
    },

    dismissFailedJob(jobId: string): void {
      if (failedJobs.delete(jobId)) {
        notify();
      }
    },

    dismissAllFailedJobs(): void {
      if (failedJobs.size > 0) {
        failedJobs.clear();
        notify();
      }
    },

    getFailedJobs(): PrintJobFailure[] {
      return Array.from(failedJobs.values());
    },

    getPendingCount(): number {
      return pendingCount;
    },

    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

const MAX_SEEN_RELAY_TICKETS = 500;

function recordSeenTicketId(set: Set<string>, ticketId: string): void {
  set.add(ticketId);
  while (set.size > MAX_SEEN_RELAY_TICKETS) {
    const oldest = set.values().next().value;
    if (typeof oldest === 'string') {
      set.delete(oldest);
    } else {
      break;
    }
  }
}

export async function enqueuePosPaidOrderPrint(
  queue: PrintQueue,
  config: PrinterConfig,
  receiptData: ReceiptPrintData,
  stationTickets: StationTicketPrintData[],
): Promise<string[]> {
  const jobIds: string[] = [];

  if (config.receipt.enabled && config.receipt.macAddress.trim()) {
    const receiptBytes = buildCustomerReceiptEscPos(receiptData, config.paperWidth);
    const id = await queue.enqueue({
      label: `Receipt ${receiptData.orderNumber}`,
      macAddress: config.receipt.macAddress.trim(),
      base64Bytes: uint8ToBase64(receiptBytes),
      target: 'RECEIPT',
      orderNumber: receiptData.orderNumber,
    });
    jobIds.push(id);
  }

  for (const ticket of stationTickets) {
    const endpoint = ticket.station === 'BAR' ? config.bar : config.kitchen;
    if (!endpoint.enabled || endpoint.relayMode === 'KDS' || !endpoint.macAddress.trim()) {
      continue;
    }
    const stationLabel = ticket.station === 'BAR' ? 'Bar' : 'Kitchen';
    const ticketBytes = buildStationTicketEscPos(ticket, config.paperWidth);
    const id = await queue.enqueue({
      label: `${stationLabel} ticket ${ticket.orderNumber}`,
      macAddress: endpoint.macAddress.trim(),
      base64Bytes: uint8ToBase64(ticketBytes),
      target: ticket.station,
      orderNumber: ticket.orderNumber,
    });
    jobIds.push(id);
  }

  return jobIds;
}

export async function enqueueKdsRelayTicketPrint(
  queue: PrintQueue,
  config: PrinterConfig,
  ticket: StationTicketPrintData & { id: string },
  printedTicketIds?: Set<string>,
): Promise<string | null> {
  const endpoint = ticket.station === 'BAR' ? config.bar : config.kitchen;
  if (!endpoint.enabled || endpoint.relayMode !== 'KDS' || !endpoint.macAddress.trim()) {
    return null;
  }
  if (printedTicketIds?.has(ticket.id)) {
    return null;
  }
  if (printedTicketIds) {
    recordSeenTicketId(printedTicketIds, ticket.id);
  }

  const stationLabel = ticket.station === 'BAR' ? 'Bar' : 'Kitchen';
  const ticketBytes = buildStationTicketEscPos(ticket, config.paperWidth);
  return queue.enqueue({
    label: `${stationLabel} ticket ${ticket.orderNumber}`,
    macAddress: endpoint.macAddress.trim(),
    base64Bytes: uint8ToBase64(ticketBytes),
    target: ticket.station,
    orderNumber: ticket.orderNumber,
    ticketId: ticket.id,
  });
}
