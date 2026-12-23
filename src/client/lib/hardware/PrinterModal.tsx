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
  receipt: 'Printer Struk Kasir',
  bar: 'Printer Bar Minuman',
  kitchen: 'Printer Dapur Makanan',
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
        text: 'Pemindaian printer Bluetooth hanya tersedia di aplikasi Android native.',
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
            ? `Ditemukan ${list.length} printer Bluetooth terpasang.`
            : 'Belum ada printer Bluetooth yang di-pair di pengaturan Android.',
      });
    } catch (err) {
      setStatusMessage({
        kind: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Gagal membaca daftar printer Bluetooth terpasang.',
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
        text: 'Tes cetak Bluetooth memerlukan aplikasi Android native.',
      });
      return;
    }
    const mac = draft.receipt.macAddress.trim();
    if (!mac) {
      setStatusMessage({
        kind: 'error',
        text: 'Isi atau pilih alamat MAC printer struk kasir terlebih dahulu.',
      });
      return;
    }
    const bytes = buildCustomerReceiptEscPos(
      {
        outletName: outletName || 'POS01',
        orderNumber: 'TES-CETAK',
        timestampLabel: new Date().toLocaleString('id-ID'),
        items: [{ name: 'Tes Printer Thermal', qty: 1, lineTotalRp: 0 }],
        subtotalRp: 0,
        totalRp: 0,
        payments: [{ label: 'Tes', amountRp: 0 }],
        footerText: `Lebar kertas ${draft.paperWidth}mm OK`,
      },
      draft.paperWidth,
    );
    await printQueue.enqueue({
      label: 'Tes cetak kasir',
      macAddress: mac,
      base64Bytes: uint8ToBase64(bytes),
      target: 'TEST',
    });
    setStatusMessage({
      kind: 'ok',
      text: 'Perintah tes cetak dikirim ke antrean printer.',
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
          text: 'Mode kios layar penuh diaktifkan.',
        });
      } else {
        await bridge.disableKioskMode();
        setStatusMessage({
          kind: 'ok',
          text: 'Mode kios dinonaktifkan.',
        });
      }
    } catch (err) {
      setStatusMessage({
        kind: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Gagal mengubah status mode kios Android.',
      });
    } finally {
      setKioskBusy(false);
    }
  };

  const handleSave = () => {
    onSaveConfig(draft);
    setStatusMessage({
      kind: 'ok',
      text: 'Pengaturan printer perangkat ini tersimpan.',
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
            <span>Aktif</span>
          </label>
        </div>

        {pairedPrinters.length > 0 ? (
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor={`printer-select-${key}`}
              className="text-[0.8125rem] font-semibold text-[var(--color-text-secondary)]"
            >
              Pilih printer terpasang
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
              <option value="">Pilih dari daftar Bluetooth</option>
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
            label="Nama printer"
            value={endpoint.name}
            onChange={(event) =>
              setDraft((prev) => ({
                ...prev,
                [key]: { ...prev[key], name: event.target.value },
              }))
            }
            placeholder="Contoh: RPP02N Kasir"
          />
          <LabeledInput
            id={`printer-mac-${key}`}
            label="Alamat MAC Bluetooth"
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
              Mode kirim tiket
            </span>
            <div className="flex flex-wrap gap-2">
              {(['POS', 'KDS'] as const).map((mode) => {
                const active = relayMode === mode;
                const label =
                  mode === 'POS' ? 'Dari Kasir (POS)' : 'Relay Tablet KDS';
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
              Gunakan Relay Tablet KDS jika jarak printer lebih dari 10 meter dari kasir.
            </p>
          </div>
        ) : null}
      </section>
    );
  };

  return (
    <Modal
      open={open}
      title="Pengaturan printer Bluetooth"
      onClose={onClose}
      maxWidthClass="max-w-2xl"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Tutup
          </Button>
          {stationsOnly ? null : (
            <Button variant="secondary" onClick={() => void handleTestPrint()}>
              <Printer size={18} weight="regular" aria-hidden="true" />
              <span>Tes cetak kasir</span>
            </Button>
          )}
          <Button variant="primary" onClick={handleSave}>
            Simpan pengaturan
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
              Browser desktop tidak terhubung ke jembatan Bluetooth Android native.
              Pengaturan tetap dapat disimpan, dan cetak ulang struk dari modal transaksi
              menggunakan pratinjau browser manual.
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
              Lebar kertas thermal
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
            <span>{scanning ? 'Memindai...' : 'Cari printer terpasang'}</span>
          </Button>
        </div>

        {stationsOnly ? (
          <p className="text-[0.875rem] text-[var(--color-text-secondary)]">
            Tablet KDS ini hanya mencetak tiket Bar dan Dapur. Pilih printer yang dekat dengan
            tablet ini, lalu pilih Relay Tablet KDS. Atur stasiun yang sama ke Relay Tablet KDS
            juga di tablet kasir agar tiket tidak tercetak dua kali.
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
              Mode kios tablet Android
            </h3>
          </div>
          <p className="text-[0.8125rem] text-[var(--color-text-secondary)]">
            Mengunci layar ke aplikasi POS01 dan menyembunyikan bilah navigasi Android.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              disabled={!isNative || kioskBusy}
              onClick={() => void handleKioskAction(true)}
            >
              Aktifkan mode kios
            </Button>
            <Button
              variant="secondary"
              disabled={!isNative || kioskBusy}
              onClick={() => void handleKioskAction(false)}
            >
              Matikan mode kios
            </Button>
          </div>
        </section>

        {failedJobs.length > 0 ? (
          <section className="space-y-3 rounded-[var(--radius-md)] border border-[var(--color-destructive)] bg-[var(--color-destructive-bg)] p-4">
            <h3 className="text-[0.9375rem] font-bold text-[var(--color-destructive-text)]">
              Antrean cetak gagal ({failedJobs.length})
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
                      <span>Coba cetak ulang</span>
                    </Button>
                    <button
                      type="button"
                      aria-label={`Hapus antrean gagal ${job.label}`}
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
