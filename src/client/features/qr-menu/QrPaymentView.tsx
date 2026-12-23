import { useEffect, useId, useRef, useState, type ChangeEvent } from 'react';
import {
  ArrowLeft,
  Check,
  Clock,
  Copy,
  DownloadSimple,
  Flask,
  Trash,
  UploadSimple,
  WarningCircle,
} from '@phosphor-icons/react';
import { Button } from '../../components/ui/Button';
import { formatRupiah } from '../../lib/format';

const ALLOWED_PROOF_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const MAX_PROOF_DATA_URL_LENGTH = 2_000_000;
const MAX_PROOF_RAW_BYTES = Math.floor((MAX_PROOF_DATA_URL_LENGTH * 3) / 4);
const WARNING_THRESHOLD_SEC = 180;

export interface QrPaymentViewProps {
  orderNumber: string;
  tableLabel: string | null;
  totalRp: number;
  expiresAt: string | null;
  staticQrisUrl: string | null;
  demoPaymentEnabled: boolean;
  existingProofUrl?: string | null;
  submitting: boolean;
  errorMessage: string;
  onMarkPaid: (proofDataUrl: string | null) => void;
  onSimulateDemoPay: () => void;
  onBackToMenu: () => void;
}

function getRemainingSeconds(expiresAt: string | null, nowMs: number): number | null {
  if (!expiresAt) return null;
  const trimmed = expiresAt.trim();
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(trimmed)
    ? `${trimmed.replace(' ', 'T')}Z`
    : trimmed;
  const targetMs = Date.parse(normalized);
  if (!Number.isFinite(targetMs)) return null;
  return Math.max(0, Math.floor((targetMs - nowMs) / 1000));
}

function formatCountdown(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Gagal membaca berkas gambar.'));
      }
    };
    reader.onerror = () => reject(new Error('Gagal membaca berkas gambar.'));
    reader.readAsDataURL(file);
  });
}

async function copyTextSafe(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback to execCommand below
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.left = '-9999px';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export function QrPaymentView({
  orderNumber,
  tableLabel,
  totalRp,
  expiresAt,
  staticQrisUrl,
  demoPaymentEnabled,
  existingProofUrl = null,
  submitting,
  errorMessage,
  onMarkPaid,
  onSimulateDemoPay,
  onBackToMenu,
}: QrPaymentViewProps) {
  const fileInputId = useId();
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState('');
  const [proofDataUrl, setProofDataUrl] = useState<string | null>(existingProofUrl);
  const [proofError, setProofError] = useState('');
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setProofDataUrl(existingProofUrl ?? null);
  }, [existingProofUrl]);

  useEffect(() => {
    if (!expiresAt) return;
    const timer = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, [expiresAt]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const remainingSec = getRemainingSeconds(expiresAt, nowMs);
  const isExpired = remainingSec !== null && remainingSec <= 0;
  const isLowTime =
    remainingSec !== null && remainingSec > 0 && remainingSec <= WARNING_THRESHOLD_SEC;

  const exactNominal = String(Math.round(totalRp));
  const downloadFileName = `qris-${orderNumber.replace(/[^A-Za-z0-9_-]/g, '') || 'pesanan'}.png`;

  const handleCopyNominal = async () => {
    setCopyError('');
    const ok = await copyTextSafe(exactNominal);
    if (!ok) {
      setCopyError('Nominal gagal disalin otomatis. Silakan ketik nominal secara manual.');
      return;
    }
    setCopied(true);
    if (copyTimerRef.current !== null) {
      clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = setTimeout(() => {
      setCopied(false);
    }, 3000);
  };

  const handleProofChange = async (event: ChangeEvent<HTMLInputElement>) => {
    setProofError('');
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    if (!ALLOWED_PROOF_TYPES.has(file.type)) {
      setProofError('Format file harus PNG, JPG, atau WEBP.');
      return;
    }

    if (file.size > MAX_PROOF_RAW_BYTES) {
      setProofError(
        'Ukuran foto terlalu besar. Gunakan foto dengan ukuran maksimal 1,5 MB.',
      );
      return;
    }

    try {
      const dataUrl = await readFileAsDataUrl(file);
      if (dataUrl.length > MAX_PROOF_DATA_URL_LENGTH) {
        setProofError(
          'Ukuran foto terlalu besar. Gunakan foto dengan ukuran maksimal 1,5 MB.',
        );
        return;
      }
      setProofDataUrl(dataUrl);
    } catch {
      setProofError('Foto bukti transfer gagal dibaca. Silakan pilih file lain.');
    }
  };

  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="mx-auto w-full max-w-xl px-4 py-5 pb-[max(24px,env(safe-area-inset-bottom))]"
    >
      <header className="mb-4 flex items-center justify-between gap-3 border-b border-[var(--color-border-divider)] pb-3">
        <div className="space-y-1">
          <h1 className="text-[1.375rem] font-extrabold tracking-tight text-[var(--color-text-primary)]">
            Pembayaran pesanan
          </h1>
          <div className="flex flex-wrap items-center gap-2 text-[0.875rem]">
            <span className="font-mono-code font-bold text-[var(--color-text-primary)]">
              {orderNumber}
            </span>
            {tableLabel ? (
              <span className="rounded-[var(--radius-xs)] border border-[var(--color-border-control)] bg-[var(--color-surface-subtle)] px-2 py-0.5 font-semibold text-[var(--color-text-primary)]">
                {tableLabel}
              </span>
            ) : null}
          </div>
        </div>

        {remainingSec !== null ? (
          <div
            role="status"
            aria-live="polite"
            className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-[var(--radius-pill)] border px-3 py-1.5 text-[0.875rem] font-bold tabular-nums ${
              isExpired
                ? 'border-[var(--color-destructive)] bg-[var(--color-destructive-bg)] text-[var(--color-destructive-text)]'
                : isLowTime
                  ? 'border-[var(--color-warning-border)] bg-[var(--color-warning-bg)] text-[var(--color-warning-text)]'
                  : 'border-[var(--color-border-control)] bg-[var(--color-surface)] text-[var(--color-text-primary)]'
            }`}
          >
            <Clock size={16} weight="fill" aria-hidden="true" />
            <span>{isExpired ? 'Waktu habis' : formatCountdown(remainingSec)}</span>
          </div>
        ) : null}
      </header>

      <div className="space-y-4">
        {isExpired ? (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-[var(--radius-md)] border border-[var(--color-destructive)] bg-[var(--color-destructive-bg)] p-4 text-[0.875rem] text-[var(--color-destructive-text)]"
          >
            <WarningCircle size={20} weight="fill" aria-hidden="true" className="mt-0.5 shrink-0" />
            <div className="space-y-1">
              <p className="font-bold">Waktu pembayaran sudah habis (15 menit).</p>
              <p className="text-[var(--color-text-primary)]">
                Kembali ke daftar menu untuk membuat pesanan baru.
              </p>
            </div>
          </div>
        ) : null}

        <section className="rounded-[var(--radius-lg)] border border-[var(--color-border-control)] bg-[var(--color-surface)] p-4 text-center">
          <h2 className="text-[0.9375rem] font-bold text-[var(--color-text-primary)]">
            Pindai QRIS untuk membayar
          </h2>
          {staticQrisUrl ? (
            <div className="mt-3 space-y-3">
              <img
                src={staticQrisUrl}
                alt={`Kode QRIS pembayaran ${orderNumber}`}
                width={280}
                height={280}
                fetchPriority="high"
                className="mx-auto aspect-square w-full max-w-[280px] rounded-[var(--radius-sm)] border border-[var(--color-border-divider)] bg-[var(--color-surface)] object-contain p-2"
              />
              <a
                href={staticQrisUrl}
                download={downloadFileName}
                className="pressable inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[var(--radius-md)] border border-[var(--color-border-control)] bg-[var(--color-surface)] px-4 py-2 text-[0.875rem] font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]"
              >
                <DownloadSimple size={18} weight="bold" aria-hidden="true" />
                <span>Simpan gambar QR</span>
              </a>
            </div>
          ) : (
            <div className="mt-3 rounded-[var(--radius-md)] border border-[var(--color-warning-border)] bg-[var(--color-warning-bg)] p-4 text-left text-[0.875rem] text-[var(--color-warning-text)]">
              <p className="font-bold">Gambar QRIS belum tersedia</p>
              <p className="mt-1 text-[var(--color-text-primary)]">
                Pemilik kafe belum mengunggah kode QRIS statis. Silakan bayar langsung di kasir dengan menyebutkan nomor pesanan {orderNumber}.
              </p>
            </div>
          )}
        </section>

        <section className="rounded-[var(--radius-md)] border border-[var(--color-border-control)] bg-[var(--color-surface-receipt)] p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-[0.8125rem] font-semibold text-[var(--color-text-secondary)]">
                Total bayar tepat
              </p>
              <p className="text-[1.75rem] font-extrabold leading-tight tabular-nums text-[var(--color-text-primary)]">
                {formatRupiah(totalRp)}
              </p>
            </div>
            <Button
              variant="secondary"
              onClick={() => void handleCopyNominal()}
              className="min-h-[44px]"
            >
              {copied ? (
                <Check size={18} weight="bold" aria-hidden="true" className="text-[var(--color-accent-pay)]" />
              ) : (
                <Copy size={18} weight="regular" aria-hidden="true" />
              )}
              <span>{copied ? 'Nominal tersalin' : 'Salin nominal'}</span>
            </Button>
          </div>
          {copied ? (
            <p
              role="status"
              aria-live="polite"
              className="mt-2 text-[0.8125rem] font-semibold text-[var(--color-status-online-text)]"
            >
              Nominal {exactNominal} siap ditempel di aplikasi pembayaran.
            </p>
          ) : null}
          {copyError ? (
            <p role="alert" className="mt-2 text-[0.8125rem] font-medium text-[var(--color-destructive-text)]">
              {copyError}
            </p>
          ) : null}
        </section>

        <section className="rounded-[var(--radius-md)] border border-[var(--color-border-control)] bg-[var(--color-surface)] p-4">
          <div className="space-y-2">
            <label
              htmlFor={fileInputId}
              className="block text-[0.875rem] font-bold text-[var(--color-text-primary)]"
            >
              Bukti transfer (opsional)
            </label>
            <p className="text-[0.8125rem] text-[var(--color-text-secondary)]">
              Unggah tangkapan layar pembayaran agar kasir lebih cepat memverifikasi.
            </p>
            <input
              id={fileInputId}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={(e) => void handleProofChange(e)}
              disabled={submitting || isExpired}
              onFocus={(e) => {
                e.currentTarget.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
              }}
              className="block min-h-[44px] w-full rounded-[var(--radius-md)] border border-[var(--color-border-control)] bg-[var(--color-surface-receipt)] px-3 py-2 text-[0.875rem] text-[var(--color-text-primary)] file:mr-3 file:min-h-[32px] file:rounded-[var(--radius-sm)] file:border-0 file:bg-[var(--color-nav-active)] file:px-3 file:text-[0.8125rem] file:font-semibold file:text-[var(--color-on-nav-active)] disabled:opacity-60"
            />
            {proofError ? (
              <p
                role="alert"
                className="inline-flex items-center gap-1.5 text-[0.8125rem] font-medium text-[var(--color-destructive-text)]"
              >
                <WarningCircle size={16} weight="fill" aria-hidden="true" />
                <span>{proofError}</span>
              </p>
            ) : null}
            {proofDataUrl ? (
              <div className="mt-2 flex items-start gap-3 rounded-[var(--radius-sm)] border border-[var(--color-border-divider)] bg-[var(--color-surface-receipt)] p-2.5">
                <img
                  src={proofDataUrl}
                  alt="Pratinjau bukti transfer"
                  width={96}
                  height={96}
                  className="h-24 w-24 shrink-0 rounded-[var(--radius-sm)] border border-[var(--color-border-divider)] object-cover"
                />
                <div className="flex flex-1 flex-col items-start gap-2">
                  <span className="inline-flex items-center gap-1 text-[0.8125rem] font-semibold text-[var(--color-status-online-text)]">
                    <UploadSimple size={15} weight="bold" aria-hidden="true" />
                    Bukti siap dikirim
                  </span>
                  <Button
                    variant="danger"
                    onClick={() => setProofDataUrl(null)}
                    disabled={submitting}
                    className="min-h-[44px]"
                  >
                    <Trash size={16} weight="regular" aria-hidden="true" />
                    <span>Hapus foto</span>
                  </Button>
                </div>
              </div>
            ) : null}
          </div>
        </section>

        {errorMessage ? (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-[var(--radius-md)] border border-[var(--color-destructive)] bg-[var(--color-destructive-bg)] p-3.5 text-[0.875rem] font-medium text-[var(--color-destructive-text)]"
          >
            <WarningCircle size={18} weight="fill" aria-hidden="true" className="mt-0.5 shrink-0" />
            <span>{errorMessage}</span>
          </div>
        ) : null}

        <div className="flex flex-col gap-2.5 pt-1">
          <Button
            variant="primary"
            size="lg"
            fullWidth
            disabled={submitting || isExpired}
            onClick={() => onMarkPaid(proofDataUrl)}
          >
            <span>{submitting ? 'Mengirim konfirmasi...' : 'Saya sudah bayar'}</span>
          </Button>

          {demoPaymentEnabled ? (
            <Button
              variant="secondary"
              fullWidth
              disabled={submitting || isExpired}
              onClick={onSimulateDemoPay}
            >
              <Flask size={18} weight="bold" aria-hidden="true" />
              <span>Simulasi bayar (Demo)</span>
            </Button>
          ) : null}

          <Button
            variant="ghost"
            fullWidth
            disabled={submitting}
            onClick={onBackToMenu}
          >
            <ArrowLeft size={18} weight="regular" aria-hidden="true" />
            <span>Kembali ke menu</span>
          </Button>
        </div>
      </div>
    </main>
  );
}
