import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowsClockwise,
  CashRegister,
  ShieldCheck,
  SignOut,
  SpeakerHigh,
  SpeakerSimpleSlash,
  WarningCircle,
  WifiHigh,
  WifiSlash,
} from '@phosphor-icons/react';
import { Button } from '../../components/ui/Button';
import { StateView } from '../../components/ui/StateView';
import {
  kdsApi,
  settingsApi,
  type KdsQueueStatusFilter,
  type KdsStationFilter,
  type KdsTicketViewDto,
  type PublicUserDto,
} from '../../lib/api';
import { useChimePreference } from '../../lib/chime';
import {
  androidBridge,
  type AndroidHardwareBridge,
} from '../../lib/hardware/androidBridge';
import { PrintErrorToast } from '../../lib/hardware/PrintErrorToast';
import {
  createPrintQueue,
  enqueueKdsRelayTicketPrint,
  loadDevicePrinterConfig,
  type PrinterConfig,
  type PrintJobFailure,
} from '../../lib/hardware/printQueue';
import { kdsTicketViewToPrintData } from '../../lib/hardware/receiptFormat';
import { useRealtime } from '../../lib/useRealtime';
import { KdsTicketCard } from './KdsTicketCard';

type KdsTabId = 'ALL' | 'BAR' | 'KITCHEN' | 'READY';

interface KdsTabConfig {
  id: KdsTabId;
  label: string;
  station: KdsStationFilter;
  status: KdsQueueStatusFilter;
}

const KDS_TABS: readonly KdsTabConfig[] = [
  { id: 'ALL', label: 'Semua', station: 'ALL', status: 'ACTIVE' },
  { id: 'BAR', label: 'Bar Minuman', station: 'BAR', status: 'ACTIVE' },
  { id: 'KITCHEN', label: 'Dapur Makanan', station: 'KITCHEN', status: 'ACTIVE' },
  { id: 'READY', label: 'Selesai', station: 'ALL', status: 'READY' },
];

function getDefaultTab(role: PublicUserDto['role']): KdsTabId {
  if (role === 'BARISTA') return 'BAR';
  if (role === 'KITCHEN') return 'KITCHEN';
  return 'ALL';
}

export interface KdsPageProps {
  currentUser: PublicUserDto;
  outletName?: string;
  onLogout: () => void;
  hardwareBridge?: AndroidHardwareBridge;
  printerConfig?: PrinterConfig;
}

export function KdsPage({
  currentUser,
  outletName = '',
  onLogout,
  hardwareBridge,
  printerConfig,
}: KdsPageProps) {
  const [activeTab, setActiveTab] = useState<KdsTabId>(() => getDefaultTab(currentUser.role));
  const [tickets, setTickets] = useState<KdsTicketViewDto[]>([]);
  const [slaWarnMinutes, setSlaWarnMinutes] = useState(10);
  const [slaCriticalMinutes, setSlaCriticalMinutes] = useState(15);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyTicketId, setBusyTicketId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const activeBridge = hardwareBridge ?? androidBridge;
  const [loadedPrinterConfig, setLoadedPrinterConfig] = useState<PrinterConfig>(() =>
    printerConfig ?? loadDevicePrinterConfig(),
  );
  useEffect(() => {
    if (printerConfig) {
      setLoadedPrinterConfig(printerConfig);
    }
  }, [printerConfig]);
  const activePrinterConfig = printerConfig ?? loadedPrinterConfig;
  const activePrinterConfigRef = useRef<PrinterConfig>(activePrinterConfig);
  activePrinterConfigRef.current = activePrinterConfig;

  const printQueue = useMemo(() => createPrintQueue(activeBridge), [activeBridge]);
  const [failedPrintJobs, setFailedPrintJobs] = useState<PrintJobFailure[]>([]);
  useEffect(() => {
    setFailedPrintJobs(printQueue.getFailedJobs());
    return printQueue.subscribe(() => {
      setFailedPrintJobs(printQueue.getFailedJobs());
    });
  }, [printQueue]);

  const printedRelayTicketIdsRef = useRef<Set<string>>(new Set());
  const initializedRelayRef = useRef(false);
  const pendingRelayPrintRef = useRef(false);

  const chime = useChimePreference();
  const chimePlayRef = useRef(chime.play);
  chimePlayRef.current = chime.play;

  const isMountedRef = useRef(true);
  const reqSeqRef = useRef(0);
  const prevConnectedRef = useRef(false);

  const tabConfig = KDS_TABS.find((t) => t.id === activeTab) ?? KDS_TABS[0];

  useEffect(() => {
    isMountedRef.current = true;
    document.title = 'Layar Dapur dan Bar | POS01';
    if (!printerConfig) {
      void settingsApi
        .getSettings()
        .then((res) => {
          if (isMountedRef.current) {
            setLoadedPrinterConfig(loadDevicePrinterConfig(res.outlet.printerConfig));
          }
        })
        .catch(() => undefined);
    }
    return () => {
      isMountedRef.current = false;
    };
  }, [printerConfig]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 15_000);
    return () => window.clearInterval(timer);
  }, []);

  const loadTickets = useCallback(
    async (opts?: { silent?: boolean }) => {
      const seq = ++reqSeqRef.current;
      if (!opts?.silent) {
        setLoading(true);
      }
      setError(null);

      try {
        const res = await kdsApi.listTickets({
          station: tabConfig.station,
          status: tabConfig.status,
        });
        if (!isMountedRef.current || seq !== reqSeqRef.current) return;
        setTickets(res.tickets);
        setSlaWarnMinutes(res.slaWarnMinutes);
        setSlaCriticalMinutes(res.slaCriticalMinutes);

        if (activeBridge.isNativeAndroid() && tabConfig.status === 'ACTIVE') {
          if (pendingRelayPrintRef.current) {
            pendingRelayPrintRef.current = false;
            initializedRelayRef.current = true;
            for (const ticket of res.tickets) {
              if (ticket.status === 'READY') continue;
              void enqueueKdsRelayTicketPrint(
                printQueue,
                activePrinterConfigRef.current,
                kdsTicketViewToPrintData(ticket),
                printedRelayTicketIdsRef.current,
              );
            }
          } else if (!initializedRelayRef.current) {
            initializedRelayRef.current = true;
            for (const ticket of res.tickets) {
              printedRelayTicketIdsRef.current.add(ticket.id);
            }
          }
        }
      } catch {
        if (!isMountedRef.current || seq !== reqSeqRef.current) return;
        setError(
          'Sambungan real-time terputus. Cek Wi-Fi kafe atau gunakan tiket printer cadangan.',
        );
      } finally {
        if (isMountedRef.current && seq === reqSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [activeBridge, printQueue, tabConfig.station, tabConfig.status],
  );

  useEffect(() => {
    void loadTickets();
  }, [loadTickets]);

  const loadTicketsRef = useRef(loadTickets);
  loadTicketsRef.current = loadTickets;

  const { connected } = useRealtime('/api/events?channel=kds', {
    'kds.ticket.created': () => {
      chimePlayRef.current();
      pendingRelayPrintRef.current = true;
      void loadTickets({ silent: true });
    },
    'kds.ticket.updated': () => {
      void loadTickets({ silent: true });
    },
    'order.updated': () => {
      void loadTickets({ silent: true });
    },
  });

  useEffect(() => {
    if (connected && !prevConnectedRef.current) {
      void loadTickets({ silent: true });
    }
    prevConnectedRef.current = connected;
  }, [connected, loadTickets]);

  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void loadTickets({ silent: true });
      }
    };
    const handleOnline = () => {
      void loadTickets({ silent: true });
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('online', handleOnline);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('online', handleOnline);
    };
  }, [loadTickets]);

  const handleAdvance = useCallback(
    async (ticketId: string, nextStatus: 'PREPARING' | 'READY') => {
      if (busyTicketId !== null) return;
      setActionError(null);
      setBusyTicketId(ticketId);
      try {
        await kdsApi.updateTicketStatus(ticketId, nextStatus);
        await loadTicketsRef.current({ silent: true });
      } catch (err) {
        if (isMountedRef.current) {
          setActionError(
            err instanceof Error
              ? err.message
              : 'Gagal memperbarui status tiket. Coba lagi.',
          );
        }
      } finally {
        if (isMountedRef.current) {
          setBusyTicketId(null);
        }
      }
    },
    [busyTicketId],
  );

  const handleUndo = useCallback(
    async (ticketId: string) => {
      if (busyTicketId !== null) return;
      setActionError(null);
      setBusyTicketId(ticketId);
      try {
        await kdsApi.undoTicket(ticketId);
        await loadTicketsRef.current({ silent: true });
      } catch (err) {
        if (isMountedRef.current) {
          setActionError(
            err instanceof Error
              ? err.message
              : 'Gagal mengembalikan tiket ke antrean. Coba lagi.',
          );
        }
      } finally {
        if (isMountedRef.current) {
          setBusyTicketId(null);
        }
      }
    },
    [busyTicketId],
  );

  const canOpenPos = currentUser.role === 'OWNER' || currentUser.role === 'CASHIER';
  const isOwner = currentUser.role === 'OWNER';

  return (
    <div className="flex min-h-screen flex-col bg-[var(--color-canvas)]">
      <a href="#main-content" className="skip-link">
        Lewati ke antrean dapur
      </a>

      <header className="sticky top-0 z-20 border-b border-[var(--color-border-divider)] bg-[var(--color-surface)] px-4 py-3">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="truncate text-[1.25rem] font-extrabold leading-tight tracking-tight text-[var(--color-text-primary)]">
              Layar Dapur dan Bar
            </h1>
            <p className="truncate text-[0.8125rem] text-[var(--color-text-secondary)]">
              {outletName.trim() ? `${outletName.trim()} • ` : ''}
              {currentUser.name}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span
              role="status"
              aria-live="polite"
              className={`inline-flex min-h-[48px] items-center gap-1.5 rounded-full px-3 text-[0.8125rem] font-semibold ${
                connected
                  ? 'bg-[var(--color-status-online-bg)] text-[var(--color-status-online-text)]'
                  : 'border border-[var(--color-warning-border)] bg-[var(--color-warning-bg)] text-[var(--color-warning-text)]'
              }`}
            >
              {connected ? (
                <>
                  <span
                    aria-hidden="true"
                    className="h-2.5 w-2.5 shrink-0 rounded-full bg-[var(--color-status-online-dot)]"
                  />
                  <WifiHigh size={16} weight="bold" aria-hidden="true" />
                  <span>Tersambung</span>
                </>
              ) : (
                <>
                  <WifiSlash size={16} weight="bold" aria-hidden="true" />
                  <span>Menyambung ulang...</span>
                </>
              )}
            </span>

            <button
              type="button"
              aria-pressed={chime.muted}
              aria-label={
                chime.muted ? 'Aktifkan bunyi notifikasi' : 'Bisukan bunyi notifikasi'
              }
              onClick={chime.toggleMuted}
              className={`pressable inline-flex min-h-[48px] min-w-[48px] items-center justify-center rounded-[var(--radius-md)] border ${
                chime.muted
                  ? 'border-[var(--color-border-control)] bg-[var(--color-surface-subtle)] text-[var(--color-text-secondary)]'
                  : 'border-[var(--color-border-control)] bg-[var(--color-surface)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]'
              }`}
            >
              {chime.muted ? (
                <SpeakerSimpleSlash size={20} weight="regular" aria-hidden="true" />
              ) : (
                <SpeakerHigh size={20} weight="regular" aria-hidden="true" />
              )}
            </button>

            <Button
              variant="secondary"
              disabled={loading}
              onClick={() => void loadTickets()}
            >
              <ArrowsClockwise size={18} weight="regular" aria-hidden="true" />
              <span>Muat ulang</span>
            </Button>

            {canOpenPos ? (
              <Link
                to="/pos"
                className="pressable inline-flex min-h-[48px] items-center gap-2 rounded-[var(--radius-md)] border border-[var(--color-border-control)] bg-[var(--color-surface)] px-3.5 text-[0.875rem] font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]"
              >
                <CashRegister size={18} weight="regular" aria-hidden="true" />
                <span>Kasir</span>
              </Link>
            ) : null}

            {isOwner ? (
              <Link
                to="/admin/inventory"
                className="pressable inline-flex min-h-[48px] items-center gap-2 rounded-[var(--radius-md)] border border-[var(--color-border-control)] bg-[var(--color-surface)] px-3.5 text-[0.875rem] font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]"
              >
                <ShieldCheck size={18} weight="regular" aria-hidden="true" />
                <span>Admin</span>
              </Link>
            ) : null}

            <Button variant="danger" onClick={onLogout}>
              <SignOut size={18} weight="regular" aria-hidden="true" />
              <span>Keluar</span>
            </Button>
          </div>
        </div>
      </header>

      <main
        id="main-content"
        tabIndex={-1}
        className="mx-auto flex w-full max-w-[1600px] flex-1 flex-col gap-4 px-4 py-4 pb-[calc(20px+env(safe-area-inset-bottom))]"
      >
        <div
          role="tablist"
          aria-label="Filter stasiun KDS"
          className="flex flex-wrap gap-2 rounded-[var(--radius-md)] bg-[var(--color-surface-subtle)] p-1.5"
        >
          {KDS_TABS.map((tab) => {
            const isActive = tab.id === activeTab;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => {
                  setActionError(null);
                  setActiveTab(tab.id);
                }}
                className={`pressable min-h-[48px] flex-1 basis-[140px] rounded-[var(--radius-sm)] px-4 text-[0.875rem] font-bold whitespace-nowrap ${
                  isActive
                    ? 'bg-[var(--color-nav-active)] text-[var(--color-on-nav-active)]'
                    : 'text-[var(--color-text-primary)] hover:bg-[var(--color-surface)]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {actionError ? (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-[var(--radius-md)] border border-[var(--color-destructive)] bg-[var(--color-destructive-bg)] px-4 py-3 text-[0.875rem] font-medium text-[var(--color-destructive-text)]"
          >
            <WarningCircle
              size={20}
              weight="fill"
              aria-hidden="true"
              className="mt-0.5 shrink-0"
            />
            <p>{actionError}</p>
          </div>
        ) : null}

        {error && tickets.length > 0 ? (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--color-destructive)] bg-[var(--color-destructive-bg)] px-4 py-3 text-[0.875rem] font-medium text-[var(--color-destructive-text)]"
          >
            <div className="flex items-center gap-2">
              <WarningCircle size={20} weight="fill" aria-hidden="true" className="shrink-0" />
              <span>{error}</span>
            </div>
            <Button variant="secondary" onClick={() => void loadTickets()}>
              Muat ulang
            </Button>
          </div>
        ) : null}

        {loading && tickets.length === 0 ? (
          <StateView status="loading" title="Menyinkronkan antrean dapur..." />
        ) : error && tickets.length === 0 ? (
          <StateView
            status="error"
            title={error}
            actionLabel="Muat ulang"
            onAction={() => void loadTickets()}
          />
        ) : tickets.length === 0 ? (
          <StateView
            status="empty"
            title={`Semua pesanan di stasiun ${tabConfig.label} sudah selesai.`}
            description="Pesanan baru dari Kasir maupun QR meja akan langsung muncul di layar ini."
          />
        ) : (
          <section
            aria-label={`Antrean ${tabConfig.label}`}
            className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4"
          >
            {tickets.map((ticket) => (
              <KdsTicketCard
                key={ticket.id}
                ticket={ticket}
                slaWarnMinutes={slaWarnMinutes}
                slaCriticalMinutes={slaCriticalMinutes}
                nowMs={nowMs}
                busy={busyTicketId === ticket.id}
                onAdvance={(id, nextStatus) => void handleAdvance(id, nextStatus)}
                onUndo={(id) => void handleUndo(id)}
              />
            ))}
          </section>
        )}
      </main>

      <PrintErrorToast
        failedJobs={failedPrintJobs}
        onRetry={(jobId) => {
          void printQueue.retryJob(jobId);
        }}
        onDismiss={(jobId) => {
          printQueue.dismissFailedJob(jobId);
        }}
      />
    </div>
  );
}

export default KdsPage;
