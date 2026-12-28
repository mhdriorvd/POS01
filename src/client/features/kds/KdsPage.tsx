import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowsClockwise,
  CashRegister,
  Printer,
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
  ApiError,
  kdsApi,
  ordersApi,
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
import { PrinterModal } from '../../lib/hardware/PrinterModal';
import {
  createPrintQueue,
  enqueueKdsRelayTicketPrint,
  loadDevicePrinterConfig,
  normalizePrinterConfig,
  saveDevicePrinterConfig,
  type PrinterConfig,
  type PrintJobFailure,
} from '../../lib/hardware/printQueue';
import { kdsTicketViewToPrintData } from '../../lib/hardware/receiptFormat';
import { useRealtime } from '../../lib/useRealtime';
import { completeErrorMessage } from '../pos/activeOrders';
import { KdsTicketCard } from './KdsTicketCard';
import { pageTitle } from '../../../shared/brand';

type KdsTabId = 'ALL' | 'BAR' | 'KITCHEN' | 'READY';

interface KdsTabConfig {
  id: KdsTabId;
  label: string;
  station: KdsStationFilter;
  status: KdsQueueStatusFilter;
}

const KDS_TABS: readonly KdsTabConfig[] = [
  { id: 'ALL', label: 'All', station: 'ALL', status: 'ACTIVE' },
  { id: 'BAR', label: 'Bar (drinks)', station: 'BAR', status: 'ACTIVE' },
  { id: 'KITCHEN', label: 'Kitchen (food)', station: 'KITCHEN', status: 'ACTIVE' },
  { id: 'READY', label: 'Done', station: 'ALL', status: 'READY' },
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

function isStationRelayEnabled(
  config: PrinterConfig,
  station: 'BAR' | 'KITCHEN',
): boolean {
  const endpoint = station === 'BAR' ? config.bar : config.kitchen;
  return (
    endpoint.enabled &&
    endpoint.relayMode === 'KDS' &&
    endpoint.macAddress.trim().length > 0
  );
}

const MAX_PENDING_RELAY_TICKETS = 200;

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
  // Completing closes the whole order, so every card of that order waits, not just the one tapped.
  const [completingOrderId, setCompletingOrderId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const activeBridge = hardwareBridge ?? androidBridge;
  const [loadedPrinterConfig, setLoadedPrinterConfig] = useState<PrinterConfig>(() =>
    printerConfig ?? loadDevicePrinterConfig(),
  );
  const activePrinterConfig = printerConfig ?? loadedPrinterConfig;
  const activePrinterConfigRef = useRef<PrinterConfig>(activePrinterConfig);
  activePrinterConfigRef.current = activePrinterConfig;
  const printerConfigLoadedRef = useRef<boolean>(Boolean(printerConfig));
  useEffect(() => {
    if (printerConfig) {
      setLoadedPrinterConfig(printerConfig);
      activePrinterConfigRef.current = printerConfig;
      printerConfigLoadedRef.current = true;
    }
  }, [printerConfig]);

  const [printerModalOpen, setPrinterModalOpen] = useState(false);
  const handleSavePrinterConfig = useCallback((next: PrinterConfig) => {
    // Same device config as the POS PrinterModal; relay picks it up without a reload
    saveDevicePrinterConfig(next);
    const normalized = normalizePrinterConfig(next);
    activePrinterConfigRef.current = normalized;
    printerConfigLoadedRef.current = true;
    setLoadedPrinterConfig(normalized);
  }, []);

  const printQueue = useMemo(() => createPrintQueue(activeBridge), [activeBridge]);
  const [failedPrintJobs, setFailedPrintJobs] = useState<PrintJobFailure[]>([]);
  useEffect(() => {
    setFailedPrintJobs(printQueue.getFailedJobs());
    return printQueue.subscribe(() => {
      setFailedPrintJobs(printQueue.getFailedJobs());
    });
  }, [printQueue]);

  const printedRelayTicketIdsRef = useRef<Set<string>>(new Set());
  const pendingRelayTicketIdsRef = useRef<Map<string, 'BAR' | 'KITCHEN' | null>>(
    new Map(),
  );
  const relayFetchInFlightRef = useRef(false);
  const relayFetchQueuedRef = useRef(false);

  const chime = useChimePreference();
  const chimePlayRef = useRef(chime.play);
  chimePlayRef.current = chime.play;

  const isMountedRef = useRef(true);
  const reqSeqRef = useRef(0);
  const prevConnectedRef = useRef(false);

  const tabConfig = KDS_TABS.find((t) => t.id === activeTab) ?? KDS_TABS[0];
  const tabConfigRef = useRef(tabConfig);
  tabConfigRef.current = tabConfig;

  const pruneDisabledPendingRelay = useCallback(() => {
    if (!printerConfigLoadedRef.current) return;
    const config = activePrinterConfigRef.current;
    for (const [ticketId, station] of pendingRelayTicketIdsRef.current.entries()) {
      if (station !== null && !isStationRelayEnabled(config, station)) {
        pendingRelayTicketIdsRef.current.delete(ticketId);
      }
    }
  }, []);

  const drainPendingRelayFromTickets = useCallback(
    (ticketList: KdsTicketViewDto[], requestSnapshotIds?: ReadonlySet<string>) => {
      if (
        !activeBridge.isNativeAndroid() ||
        !printerConfigLoadedRef.current ||
        pendingRelayTicketIdsRef.current.size === 0
      ) {
        return;
      }

      pruneDisabledPendingRelay();
      const config = activePrinterConfigRef.current;
      for (const ticket of ticketList) {
        if (!pendingRelayTicketIdsRef.current.has(ticket.id)) continue;
        pendingRelayTicketIdsRef.current.delete(ticket.id);
        if (ticket.status === 'READY') continue;
        void enqueueKdsRelayTicketPrint(
          printQueue,
          config,
          kdsTicketViewToPrintData(ticket),
          printedRelayTicketIdsRef.current,
        );
      }

      // Only IDs that were already pending (and in the queried station scope) when the request
      // started are confirmed absent by this response. IDs announced while it was in flight stay
      // pending for the queued refetch.
      if (requestSnapshotIds) {
        for (const ticketId of requestSnapshotIds) {
          pendingRelayTicketIdsRef.current.delete(ticketId);
        }
      }
    },
    [activeBridge, printQueue, pruneDisabledPendingRelay],
  );

  const fetchAndDrainRelayTickets = useCallback(
    async (stationHint?: 'ALL' | 'BAR' | 'KITCHEN') => {
      if (
        !activeBridge.isNativeAndroid() ||
        !printerConfigLoadedRef.current ||
        pendingRelayTicketIdsRef.current.size === 0
      ) {
        return;
      }

      pruneDisabledPendingRelay();
      if (pendingRelayTicketIdsRef.current.size === 0) return;

      if (relayFetchInFlightRef.current) {
        relayFetchQueuedRef.current = true;
        return;
      }

      let queryStation: 'ALL' | 'BAR' | 'KITCHEN' = stationHint ?? 'ALL';
      if (!stationHint) {
        const stations = new Set(pendingRelayTicketIdsRef.current.values());
        if (stations.size === 1) {
          const only = stations.values().next().value;
          queryStation = only === 'BAR' || only === 'KITCHEN' ? only : 'ALL';
        }
      }

      // Snapshot the pending IDs this request can resolve, taken before it is sent
      const requestSnapshotIds = new Set<string>();
      for (const [ticketId, station] of pendingRelayTicketIdsRef.current.entries()) {
        if (queryStation === 'ALL' || station === queryStation) {
          requestSnapshotIds.add(ticketId);
        }
      }

      relayFetchInFlightRef.current = true;
      try {
        const res = await kdsApi.listTickets({
          station: queryStation,
          status: 'ACTIVE',
        });
        if (!isMountedRef.current) return;
        drainPendingRelayFromTickets(res.tickets, requestSnapshotIds);
      } catch {
        // Biarkan pendingRelayTicketIdsRef tetap ada untuk dicoba saat penyegaran berikutnya
      } finally {
        relayFetchInFlightRef.current = false;
        if (
          relayFetchQueuedRef.current &&
          isMountedRef.current &&
          pendingRelayTicketIdsRef.current.size > 0
        ) {
          relayFetchQueuedRef.current = false;
          void fetchAndDrainRelayTickets();
        } else {
          relayFetchQueuedRef.current = false;
        }
      }
    },
    [activeBridge, drainPendingRelayFromTickets, pruneDisabledPendingRelay],
  );

  const fetchAndDrainRelayTicketsRef = useRef(fetchAndDrainRelayTickets);
  fetchAndDrainRelayTicketsRef.current = fetchAndDrainRelayTickets;

  useEffect(() => {
    isMountedRef.current = true;
    document.title = pageTitle('Kitchen & bar screen');
    let active = true;
    if (!printerConfig) {
      printerConfigLoadedRef.current = false;
      void settingsApi
        .getSettings()
        .then((res) => {
          if (!active || !isMountedRef.current) return;
          const resolved = loadDevicePrinterConfig(res.outlet.printerConfig);
          activePrinterConfigRef.current = resolved;
          printerConfigLoadedRef.current = true;
          setLoadedPrinterConfig(resolved);
          if (pendingRelayTicketIdsRef.current.size > 0) {
            void fetchAndDrainRelayTicketsRef.current();
          }
        })
        .catch(() => {
          if (!active || !isMountedRef.current) return;
          printerConfigLoadedRef.current = true;
          if (pendingRelayTicketIdsRef.current.size > 0) {
            void fetchAndDrainRelayTicketsRef.current();
          }
        });
    }
    return () => {
      active = false;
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

        if (
          activeBridge.isNativeAndroid() &&
          printerConfigLoadedRef.current &&
          pendingRelayTicketIdsRef.current.size > 0
        ) {
          if (tabConfig.status === 'ACTIVE') {
            drainPendingRelayFromTickets(res.tickets);
          }
          if (pendingRelayTicketIdsRef.current.size > 0) {
            void fetchAndDrainRelayTicketsRef.current();
          }
        }
      } catch {
        if (!isMountedRef.current || seq !== reqSeqRef.current) return;
        setError(
          'Lost the real-time connection. Check the cafe Wi-Fi or use the backup printer tickets.',
        );
      } finally {
        if (isMountedRef.current && seq === reqSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [activeBridge, drainPendingRelayFromTickets, tabConfig.station, tabConfig.status],
  );

  useEffect(() => {
    void loadTickets();
  }, [loadTickets]);

  const loadTicketsRef = useRef(loadTickets);
  loadTicketsRef.current = loadTickets;

  const { connected } = useRealtime('/api/events?channel=kds', {
    'kds.ticket.created': (data) => {
      chimePlayRef.current();
      const payload =
        typeof data === 'object' && data !== null
          ? (data as Record<string, unknown>)
          : null;
      const ticketId =
        payload && typeof payload.ticketId === 'string' && payload.ticketId.trim()
          ? payload.ticketId.trim()
          : null;
      const station =
        payload?.station === 'BAR' || payload?.station === 'KITCHEN'
          ? payload.station
          : null;

      if (
        activeBridge.isNativeAndroid() &&
        ticketId &&
        !printedRelayTicketIdsRef.current.has(ticketId)
      ) {
        const shouldQueue =
          !printerConfigLoadedRef.current ||
          station === null ||
          isStationRelayEnabled(activePrinterConfigRef.current, station);
        if (shouldQueue) {
          pendingRelayTicketIdsRef.current.set(ticketId, station);
          while (pendingRelayTicketIdsRef.current.size > MAX_PENDING_RELAY_TICKETS) {
            const oldestKey = pendingRelayTicketIdsRef.current.keys().next().value;
            if (typeof oldestKey === 'string') {
              pendingRelayTicketIdsRef.current.delete(oldestKey);
            } else {
              break;
            }
          }
          const currentTab = tabConfigRef.current;
          const matchesVisibleTab =
            currentTab.status === 'ACTIVE' &&
            (currentTab.station === 'ALL' ||
              (station !== null && currentTab.station === station));
          if (printerConfigLoadedRef.current && !matchesVisibleTab) {
            void fetchAndDrainRelayTicketsRef.current(station ?? 'ALL');
          }
        }
      }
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
              : "Couldn't update the ticket status. Try again.",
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
              : "Couldn't send the ticket back to the queue. Try again.",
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

  const handleComplete = useCallback(
    async (orderId: string) => {
      if (busyTicketId !== null || completingOrderId !== null) return;
      const ticket = tickets.find((t) => t.orderId === orderId);
      if (!ticket) return;
      setActionError(null);
      setCompletingOrderId(orderId);
      try {
        try {
          await ordersApi.complete(orderId);
        } catch (err) {
          // 409: the cashier or the other station got there first. The reload shows the result.
          if (!(err instanceof ApiError && err.status === 409)) throw err;
        }
        await loadTicketsRef.current({ silent: true });
      } catch {
        if (isMountedRef.current) {
          setActionError(completeErrorMessage(ticket));
        }
      } finally {
        if (isMountedRef.current) {
          setCompletingOrderId(null);
        }
      }
    },
    [busyTicketId, completingOrderId, tickets],
  );

  const canOpenPos = currentUser.role === 'OWNER' || currentUser.role === 'CASHIER';
  const isOwner = currentUser.role === 'OWNER';

  return (
    <div className="flex min-h-screen flex-col bg-[var(--color-canvas)]">
      <a href="#main-content" className="skip-link">
        Skip to kitchen queue
      </a>

      <header className="sticky top-0 z-20 border-b border-[var(--color-border-divider)] bg-[var(--color-surface)] px-4 py-3">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="truncate text-[1.25rem] font-extrabold leading-tight tracking-tight text-[var(--color-text-primary)]">
              Kitchen & bar screen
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
                  <span>Connected</span>
                </>
              ) : (
                <>
                  <WifiSlash size={16} weight="bold" aria-hidden="true" />
                  <span>Reconnecting...</span>
                </>
              )}
            </span>

            <button
              type="button"
              aria-pressed={chime.muted}
              aria-label={
                chime.muted ? 'Turn on notification sound' : 'Mute notification sound'
              }
              onClick={chime.toggleMuted}
              className={`pressable inline-flex min-h-[48px] min-w-[48px] items-center justify-center rounded-[var(--radius-md)] ${
                chime.muted
                  ? 'bg-[var(--color-surface-subtle)] text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-subtle-hover)]'
                  : 'bg-transparent text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]'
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
              aria-haspopup="dialog"
              onClick={() => setPrinterModalOpen(true)}
            >
              <Printer size={18} weight="regular" aria-hidden="true" />
              <span>Bluetooth printer</span>
            </Button>

            <Button
              variant="secondary"
              disabled={loading}
              onClick={() => void loadTickets()}
            >
              <ArrowsClockwise size={18} weight="regular" aria-hidden="true" />
              <span>Reload</span>
            </Button>

            {canOpenPos ? (
              <Link
                to="/pos"
                className="pressable inline-flex min-h-[48px] items-center gap-2 rounded-[var(--radius-md)] bg-[var(--color-surface-subtle)] px-3.5 text-[0.875rem] font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle-hover)]"
              >
                <CashRegister size={18} weight="regular" aria-hidden="true" />
                <span>Cashier</span>
              </Link>
            ) : null}

            {isOwner ? (
              <Link
                to="/admin/inventory"
                className="pressable inline-flex min-h-[48px] items-center gap-2 rounded-[var(--radius-md)] bg-[var(--color-surface-subtle)] px-3.5 text-[0.875rem] font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle-hover)]"
              >
                <ShieldCheck size={18} weight="regular" aria-hidden="true" />
                <span>Admin</span>
              </Link>
            ) : null}

            <Button variant="danger" onClick={onLogout}>
              <SignOut size={18} weight="regular" aria-hidden="true" />
              <span>Sign out</span>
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
          aria-label="KDS station filter"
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
                    ? 'bg-[var(--color-ink)] text-[var(--color-on-ink)]'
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
              Reload
            </Button>
          </div>
        ) : null}

        {loading && tickets.length === 0 ? (
          <StateView status="loading" title="Syncing the kitchen queue..." />
        ) : error && tickets.length === 0 ? (
          <StateView
            status="error"
            title={error}
            actionLabel="Reload"
            onAction={() => void loadTickets()}
          />
        ) : tickets.length === 0 ? (
          <StateView
            status="empty"
            title={`Every order at the ${tabConfig.label} station is done.`}
            description="New orders from the cashier and table QR show up here right away."
          />
        ) : (
          <section
            aria-label={`${tabConfig.label} queue`}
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
                completing={completingOrderId === ticket.orderId}
                onAdvance={(id, nextStatus) => void handleAdvance(id, nextStatus)}
                onUndo={(id) => void handleUndo(id)}
                onComplete={(orderId) => void handleComplete(orderId)}
              />
            ))}
          </section>
        )}
      </main>

      <PrinterModal
        mode="stations"
        open={printerModalOpen}
        onClose={() => setPrinterModalOpen(false)}
        bridge={activeBridge}
        printQueue={printQueue}
        config={activePrinterConfig}
        failedJobs={failedPrintJobs}
        outletName={outletName}
        onSaveConfig={handleSavePrinterConfig}
        onRetryJob={(jobId) => {
          void printQueue.retryJob(jobId);
        }}
        onDismissJob={(jobId) => {
          printQueue.dismissFailedJob(jobId);
        }}
      />

      <PrintErrorToast
        failedJobs={failedPrintJobs}
        onRetry={(jobId) => {
          void printQueue.retryJob(jobId);
        }}
        onDismiss={(jobId) => {
          printQueue.dismissFailedJob(jobId);
        }}
        onDismissAll={() => {
          printQueue.dismissAllFailedJobs();
        }}
      />
    </div>
  );
}

export default KdsPage;
