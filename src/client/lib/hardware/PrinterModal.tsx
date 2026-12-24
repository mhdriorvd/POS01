import { useEffect, useState } from 'react';
import {
  ArrowsClockwise,
  Bluetooth,
  CheckCircle,
  Printer,
  ShieldCheck,
  Trash,
  WarningCircle,
} from '@phosphor-icons/react';
import { buildCustomerReceiptEscPos, uint8ToBase64, type PaperWidthMm } from '../../../shared/escpos';
import { Button } from '../../components/ui/Button';
import { LabeledInput } from '../../components/ui/LabeledInput';
import { Modal } from '../../components/ui/Modal';
import type { AndroidHardwareBridge, PairedBluetoothPrinter } from './androidBridge';
import type {
  PrinterConfig,
  PrintJobFailure,
  PrintQueue,
  StationRelayMode,
} from './printQueue';

/**
 * `full`: cashier tablet (receipt + Bar + Dapur). `stations`: dedicated KDS relay tablet, only the
 * Bar and Dapur printers with their relay mode; the customer receipt is left untouched on save.
 */
export type PrinterModalMode = 'full' | 'stations';

export interface PrinterModalProps {
  open: boolean;
  onClose: () => void;
  bridge: AndroidHardwareBridge;
  printQueue: PrintQueue;
  config: PrinterConfig;
  failedJobs: PrintJobFailure[];
  outletName: string;
  onSaveConfig: (next: PrinterConfig) => void;
  onRetryJob: (jobId: string) => void;
  onDismissJob: (jobId: string) => void;
  mode?: PrinterModalMode;
}

type StationTargetKey = 'receipt' | 'bar' | 'kitchen';

const TARGET_TITLES: Record<StationTargetKey, string> = {
  receipt: 'Cashier receipt printer',
  bar: 'Bar (drinks) printer',
  kitchen: 'Kitchen (food) printer',
};

export function PrinterModal({
  open,
  onClose,
  bridge,
  printQueue,
  config,
  failedJobs,
  outletName,
  onSaveConfig,
  onRetryJob,
  onDismissJob,
  mode = 'full',
}: PrinterModalProps) {
  const isNative = bridge.isNativeAndroid();
  const stationsOnly = mode === 'stations';
  const [draft, setDraft] = useState<PrinterConfig>(config);
  const [pairedPrinters, setPairedPrinters] = useState<PairedBluetoothPrinter[]>([]);
  const [scanning, setScanning] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{
    kind: 'ok' | 'error';
    text: string;
  } | null>(null);
  const [kioskBusy, setKioskBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setDraft(config);
      setStatusMessage(null);
    }
  }, [open, config]);

  const handleScanPaired = async () => {
    if (!isNative) {
      setStatusMessage({
        kind: 'error',
        text: 'Bluetooth printer scanning is only available in the native Android app.',
      });
      return;
    }
    setScanning(true);
    setStatusMessage(null);
    try {
      const list = await bridge.listPairedBluetoothPrinters();
      setPairedPrinters(list);
      setStatusMessage({
        kind: 'ok',
        text:
          list.length > 0
            ? `Found ${list.length} paired Bluetooth printer${list.length === 1 ? '' : 's'}.`
            : 'No Bluetooth printers are paired in Android settings yet.',
      });
    } catch (err) {
      setStatusMessage({
        kind: 'error',
        text:
          err instanceof Error
            ? err.message
            : "Couldn't read the list of paired Bluetooth printers.",
      });
    } finally {
      setScanning(false);
    }
  };

  const handleSelectPaired = (key: StationTargetKey, macAddress: string) => {
    const matched = pairedPrinters.find((p) => p.macAddress === macAddress);
    setDraft((prev) => ({
      ...prev,
      [key]: {
        ...prev[key],
        macAddress,
        name: matched?.name ?? prev[key].name,
      },
    }));
  };

  const handleTestPrint = async () => {
    if (!isNative) {
      setStatusMessage({
        kind: 'error',
        text: 'Bluetooth test printing needs the native Android app.',
      });
      return;
    }
    const mac = draft.receipt.macAddress.trim();
    if (!mac) {
      setStatusMessage({
        kind: 'error',
        text: "Enter or choose the cashier receipt printer's MAC address first.",
      });
      return;
    }
    const bytes = buildCustomerReceiptEscPos(
      {
        outletName: outletName || 'POS01',
        orderNumber: 'TEST-PRINT',
        timestampLabel: new Date().toLocaleString('id-ID'),
        items: [{ name: 'Thermal printer test', qty: 1, lineTotalRp: 0 }],
        subtotalRp: 0,
        totalRp: 0,
        payments: [{ label: 'Test', amountRp: 0 }],
        footerText: `Paper width ${draft.paperWidth}mm OK`,
      },
      draft.paperWidth,
    );
    await printQueue.enqueue({
      label: 'Cashier test print',
      macAddress: mac,
      base64Bytes: uint8ToBase64(bytes),
      target: 'TEST',
    });
    setStatusMessage({
      kind: 'ok',
      text: 'Test print sent to the printer queue.',
    });
  };

  const handleKioskAction = async (enable: boolean) => {
    if (!isNative || kioskBusy) return;
    setKioskBusy(true);
    setStatusMessage(null);
    try {
      if (enable) {
        await bridge.enableKioskMode();
        setStatusMessage({
          kind: 'ok',
          text: 'Full-screen kiosk mode is on.',
        });
      } else {
        await bridge.disableKioskMode();
        setStatusMessage({
          kind: 'ok',
          text: 'Kiosk mode is off.',
        });
      }
    } catch (err) {
      setStatusMessage({
        kind: 'error',
        text:
          err instanceof Error
            ? err.message
            : "Couldn't change Android kiosk mode.",
      });
    } finally {
      setKioskBusy(false);
    }
  };

  const handleSave = () => {
    onSaveConfig(draft);
    setStatusMessage({
      kind: 'ok',
      text: 'Printer settings for this device are saved.',
    });
  };

  const renderEndpointSection = (key: StationTargetKey) => {
    const endpoint = draft[key];
    const isStation = key === 'bar' || key === 'kitchen';
    const relayMode: StationRelayMode = isStation ? draft[key].relayMode : 'POS';

    return (
      <section
        key={key}
        className="space-y-3 rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface-receipt)] p-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-[0.9375rem] font-bold text-[var(--color-text-primary)]">
            {TARGET_TITLES[key]}
          </h3>
          <label className="inline-flex min-h-[48px] items-center gap-2 text-[0.875rem] font-semibold text-[var(--color-text-primary)]">
            <input
              type="checkbox"
              checked={endpoint.enabled}
              onChange={(event) =>
                setDraft((prev) => ({
                  ...prev,
                  [key]: { ...prev[key], enabled: event.target.checked },
                }))
              }
              className="h-5 w-5 accent-[var(--color-accent-pay)]"
            />
            <span>Enabled</span>
          </label>
        </div>

        {pairedPrinters.length > 0 ? (
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor={`printer-select-${key}`}
              className="text-[0.8125rem] font-semibold text-[var(--color-text-secondary)]"
            >
              Choose a paired printer
            </label>
            <select
              id={`printer-select-${key}`}
              value={
                pairedPrinters.some((p) => p.macAddress === endpoint.macAddress)
                  ? endpoint.macAddress
                  : ''
              }
              onChange={(event) => {
                if (event.target.value) {
                  handleSelectPaired(key, event.target.value);
                }
              }}
              className="min-h-[48px] w-full rounded-[var(--radius-md)] border border-[var(--color-border-control)] bg-[var(--color-surface)] px-3 text-[0.875rem] font-medium text-[var(--color-text-primary)]"
            >
              <option value="">Choose from the Bluetooth list</option>
              {pairedPrinters.map((p) => (
                <option key={p.macAddress} value={p.macAddress}>
                  {p.name} ({p.macAddress})
                </option>
              ))}
            </select>
          </div>
        ) : null}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <LabeledInput
            id={`printer-name-${key}`}
            label="Printer name"
            value={endpoint.name}
            onChange={(event) =>
              setDraft((prev) => ({
                ...prev,
                [key]: { ...prev[key], name: event.target.value },
              }))
            }
            placeholder="Example: RPP02N Cashier"
          />
          <LabeledInput
            id={`printer-mac-${key}`}
            label="Bluetooth MAC address"
            value={endpoint.macAddress}
            onChange={(event) =>
              setDraft((prev) => ({
                ...prev,
                [key]: { ...prev[key], macAddress: event.target.value },
              }))
            }
            placeholder="AA:BB:CC:DD:EE:01"
          />
        </div>

        {isStation ? (
          <div className="flex flex-col gap-1.5">
            <span className="text-[0.8125rem] font-semibold text-[var(--color-text-secondary)]">
              Ticket routing
            </span>
            <div className="flex flex-wrap gap-2">
              {(['POS', 'KDS'] as const).map((mode) => {
                const active = relayMode === mode;
                const label =
                  mode === 'POS' ? 'From the cashier (POS)' : 'KDS tablet relay';
                return (
                  <button
                    key={mode}
                    type="button"
                    aria-pressed={active}
                    onClick={() =>
                      setDraft((prev) => ({
                        ...prev,
                        [key]: { ...prev[key], relayMode: mode },
                      }))
                    }
                    className={`pressable min-h-[48px] flex-1 basis-[150px] rounded-[var(--radius-md)] border px-3 text-[0.875rem] font-semibold ${
                      active
                        ? 'border-transparent bg-[var(--color-nav-active)] text-[var(--color-on-nav-active)]'
                        : 'border-[var(--color-border-control)] bg-[var(--color-surface)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
            <p className="text-[0.8125rem] text-[var(--color-text-secondary)]">
              Use the KDS tablet relay when the printer is more than 10 meters from the cashier.
            </p>
          </div>
        ) : null}
      </section>
    );
  };

  return (
    <Modal
      open={open}
      title="Bluetooth printer settings"
      onClose={onClose}
      maxWidthClass="max-w-2xl"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
          {stationsOnly ? null : (
            <Button variant="secondary" onClick={() => void handleTestPrint()}>
              <Printer size={18} weight="regular" aria-hidden="true" />
              <span>Test cashier printer</span>
            </Button>
          )}
          <Button variant="primary" onClick={handleSave}>
            Save settings
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {!isNative ? (
          <div
            role="status"
            className="flex items-start gap-2.5 rounded-[var(--radius-md)] border border-[var(--color-warning-border)] bg-[var(--color-warning-bg)] p-3 text-[0.875rem] font-medium text-[var(--color-warning-text)]"
          >
            <WarningCircle
              size={20}
              weight="fill"
              aria-hidden="true"
              className="mt-0.5 shrink-0"
            />
            <span>
              This desktop browser isn't connected to the native Android Bluetooth bridge. You can still save settings, and receipt reprints from the transaction dialog use the browser's print preview.
            </span>
          </div>
        ) : null}

        {statusMessage ? (
          <div
            role={statusMessage.kind === 'error' ? 'alert' : 'status'}
            className={`flex items-start gap-2 rounded-[var(--radius-md)] border p-3 text-[0.875rem] font-medium ${
              statusMessage.kind === 'error'
                ? 'border-[var(--color-destructive)] bg-[var(--color-destructive-bg)] text-[var(--color-destructive-text)]'
                : 'border-[var(--color-accent-pay)] bg-[var(--color-status-online-bg)] text-[var(--color-status-online-text)]'
            }`}
          >
            {statusMessage.kind === 'error' ? (
              <WarningCircle size={18} weight="fill" aria-hidden="true" className="mt-0.5 shrink-0" />
            ) : (
              <CheckCircle size={18} weight="fill" aria-hidden="true" className="mt-0.5 shrink-0" />
            )}
            <span>{statusMessage.text}</span>
          </div>
        ) : null}

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface)] p-4">
          <div className="space-y-1">
            <p className="text-[0.875rem] font-bold text-[var(--color-text-primary)]">
              Thermal paper width
            </p>
            <div className="flex gap-2">
              {([58, 80] as PaperWidthMm[]).map((width) => {
                const active = draft.paperWidth === width;
                return (
                  <button
                    key={width}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setDraft((prev) => ({ ...prev, paperWidth: width }))}
                    className={`pressable min-h-[48px] min-w-[96px] rounded-[var(--radius-md)] border px-3 text-[0.875rem] font-semibold tabular-nums ${
                      active
                        ? 'border-transparent bg-[var(--color-nav-active)] text-[var(--color-on-nav-active)]'
                        : 'border-[var(--color-border-control)] bg-[var(--color-surface)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]'
                    }`}
                  >
                    {width} mm
                  </button>
                );
              })}
            </div>
          </div>

          <Button
            variant="secondary"
            disabled={!isNative || scanning}
            onClick={() => void handleScanPaired()}
          >
            <Bluetooth size={18} weight="regular" aria-hidden="true" />
            <span>{scanning ? 'Scanning...' : 'Find paired printers'}</span>
          </Button>
        </div>

        {stationsOnly ? (
          <p className="text-[0.875rem] text-[var(--color-text-secondary)]">
            This KDS tablet prints only bar and kitchen tickets. Choose the printer closest to this tablet, then choose KDS tablet relay. Set the same station to KDS tablet relay on the cashier tablet too, so tickets don't print twice.
          </p>
        ) : (
          renderEndpointSection('receipt')
        )}
        {renderEndpointSection('bar')}
        {renderEndpointSection('kitchen')}

        <section className="space-y-3 rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface)] p-4">
          <div className="flex items-center gap-2">
            <ShieldCheck size={20} weight="regular" aria-hidden="true" />
            <h3 className="text-[0.9375rem] font-bold text-[var(--color-text-primary)]">
              Android tablet kiosk mode
            </h3>
          </div>
          <p className="text-[0.8125rem] text-[var(--color-text-secondary)]">
            Locks the screen to POS01 and hides the Android navigation bar.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              disabled={!isNative || kioskBusy}
              onClick={() => void handleKioskAction(true)}
            >
              Turn on kiosk mode
            </Button>
            <Button
              variant="secondary"
              disabled={!isNative || kioskBusy}
              onClick={() => void handleKioskAction(false)}
            >
              Turn off kiosk mode
            </Button>
          </div>
        </section>

        {failedJobs.length > 0 ? (
          <section className="space-y-3 rounded-[var(--radius-md)] border border-[var(--color-destructive)] bg-[var(--color-destructive-bg)] p-4">
            <h3 className="text-[0.9375rem] font-bold text-[var(--color-destructive-text)]">
              Failed print jobs ({failedJobs.length})
            </h3>
            <ul className="space-y-2">
              {failedJobs.map((job) => (
                <li
                  key={job.jobId}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-md)] border border-[var(--color-destructive)] bg-[var(--color-surface)] p-3"
                >
                  <div className="min-w-0">
                    <p className="text-[0.875rem] font-bold text-[var(--color-text-primary)]">
                      {job.label}
                    </p>
                    <p className="break-words text-[0.8125rem] text-[var(--color-destructive-text)]">
                      {job.error}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <Button variant="danger" onClick={() => onRetryJob(job.jobId)}>
                      <ArrowsClockwise size={16} weight="bold" aria-hidden="true" />
                      <span>Retry print</span>
                    </Button>
                    <button
                      type="button"
                      aria-label={`Remove failed print job ${job.label}`}
                      onClick={() => onDismissJob(job.jobId)}
                      className="pressable inline-flex min-h-[48px] min-w-[48px] items-center justify-center rounded-[var(--radius-md)] border border-[var(--color-border-control)] bg-[var(--color-surface)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]"
                    >
                      <Trash size={18} weight="regular" aria-hidden="true" />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </Modal>
  );
}
