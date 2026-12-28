import { CheckCircle, Clock, Warning } from '@phosphor-icons/react';
import type { KdsStatus, OrderStatus, OrderType } from '../../../shared/types';
import { Button } from '../../components/ui/Button';
import { completeActionLabel } from '../pos/activeOrders';

export interface KdsTicketCardItem {
  orderItemId?: string;
  name: string;
  qty: number;
  comboTag?: string | null;
  variants?: string[];
  variantsText?: string;
  note?: string;
}

export interface KdsTicketCardData {
  id: string;
  /** With `orderType` and `orderStatus`, lets a ready ticket close its order (Picked up / Served). */
  orderId?: string;
  orderType?: OrderType;
  orderStatus?: OrderStatus;
  orderNumber: string;
  source: 'POS' | 'QR';
  locationLabel: string;
  station: 'BAR' | 'KITCHEN';
  status: KdsStatus;
  createdAt: string;
  startedAt?: string | null;
  readyAt?: string | null;
  items: KdsTicketCardItem[];
}

export interface KdsTicketCardProps {
  ticket: KdsTicketCardData;
  slaWarnMinutes: number;
  slaCriticalMinutes: number;
  onAdvance: (ticketId: string, nextStatus: 'PREPARING' | 'READY') => void;
  onUndo?: (ticketId: string) => void;
  /** Mark the whole order picked up or served; sent with the ticket's order id. */
  onComplete?: (orderId: string) => void;
  busy?: boolean;
  /** The ticket's order is being completed: both buttons wait, whichever card was tapped. */
  completing?: boolean;
  nowMs?: number;
}

function parseTimestampMs(raw: string): number {
  const trimmed = raw.trim();
  const normalized = trimmed.includes('T') ? trimmed : trimmed.replace(' ', 'T');
  const withZone = /[zZ]|[+-]\d{2}:\d{2}$/.test(normalized) ? normalized : `${normalized}Z`;
  const parsed = Date.parse(withZone);
  return Number.isFinite(parsed) ? parsed : Date.now();
}

function formatComboBadge(tag: string | null | undefined): string | null {
  if (!tag) return null;
  const trimmed = tag.trim();
  if (!trimmed) return null;
  return trimmed.startsWith('[') && trimmed.endsWith(']') ? trimmed : `[${trimmed}]`;
}

export function KdsTicketCard({
  ticket,
  slaWarnMinutes,
  slaCriticalMinutes,
  onAdvance,
  onUndo,
  onComplete,
  busy = false,
  completing = false,
  nowMs,
}: KdsTicketCardProps) {
  const currentNow = nowMs !== undefined ? nowMs : Date.now();
  const createdMs = parseTimestampMs(ticket.createdAt);
  const elapsedMinutes = Math.max(0, Math.floor((currentNow - createdMs) / 60_000));

  const isReady = ticket.status === 'READY';
  const isCritical = !isReady && elapsedMinutes >= slaCriticalMinutes;
  const isWarning = !isReady && !isCritical && elapsedMinutes >= slaWarnMinutes;

  const cardBorderClass = isCritical
    ? 'border-2 border-[var(--color-destructive)]'
    : isWarning
      ? 'border-2 border-[var(--color-warning-border)]'
      : 'border-2 border-transparent';

  const headerBgClass = isCritical
    ? 'bg-[var(--color-destructive-bg)]'
    : isWarning
      ? 'bg-[var(--color-warning-bg)]'
      : isReady
        ? 'bg-[var(--color-status-online-bg)]'
        : 'bg-[var(--color-surface-receipt)]';

  const stationText = ticket.station === 'BAR' ? 'Bar (drinks)' : 'Kitchen (food)';
  const sourceText = ticket.source === 'QR' ? 'QR' : 'Cashier';

  // The order-level word exists only when the order knows its own type: Picked up or Served.
  const completeLabel = ticket.orderType ? completeActionLabel(ticket.orderType) : null;
  const orderReady = ticket.orderStatus === 'READY' && completeLabel !== null;
  const orderCompleted = ticket.orderStatus === 'COMPLETED' && completeLabel !== null;

  return (
    <article
      className={`flex flex-col overflow-hidden rounded-[var(--radius-lg)] bg-[var(--color-surface)] shadow-[var(--shadow-card)] ${cardBorderClass}`}
    >
      <div
        className={`space-y-2 border-b border-[var(--color-border-divider)] px-4 py-3 ${headerBgClass}`}
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <p className="font-mono-code text-[1.25rem] font-extrabold leading-tight tracking-tight text-[var(--color-text-primary)] tabular-nums">
            {ticket.orderNumber}
          </p>
          <span className="rounded-[var(--radius-xs)] border border-[var(--color-border-divider)] bg-[var(--color-surface)] px-2 py-0.5 text-[0.8125rem] font-bold text-[var(--color-text-primary)]">
            {stationText}
          </span>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[0.875rem] font-semibold text-[var(--color-text-primary)]">
            {ticket.locationLabel} • {sourceText}
          </p>

          {isReady ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--color-status-online-dot)] bg-[var(--color-status-online-bg)] px-2.5 py-0.5 text-[0.8125rem] font-bold text-[var(--color-status-online-text)] tabular-nums">
              <CheckCircle size={14} weight="fill" aria-hidden="true" />
              <span>Done • {elapsedMinutes} min</span>
            </span>
          ) : isCritical ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--color-destructive)] bg-[var(--color-surface)] px-2.5 py-0.5 text-[0.8125rem] font-bold text-[var(--color-destructive-text)] tabular-nums">
              <Warning size={14} weight="fill" aria-hidden="true" />
              <span>Overdue • {elapsedMinutes} min</span>
            </span>
          ) : isWarning ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--color-warning-border)] bg-[var(--color-surface)] px-2.5 py-0.5 text-[0.8125rem] font-bold text-[var(--color-warning-text)] tabular-nums">
              <Clock size={14} weight="fill" aria-hidden="true" />
              <span>Needs attention • {elapsedMinutes} min</span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--color-border-divider)] bg-[var(--color-surface)] px-2.5 py-0.5 text-[0.8125rem] font-semibold text-[var(--color-text-secondary)] tabular-nums">
              <Clock size={14} weight="regular" aria-hidden="true" />
              <span>{elapsedMinutes} min</span>
            </span>
          )}
        </div>
      </div>

      <ul className="flex-1 divide-y divide-[var(--color-border-divider)] px-4 py-2">
        {ticket.items.map((item, idx) => {
          const comboBadge = formatComboBadge(item.comboTag);
          const variantsText = item.variantsText?.trim() || item.variants?.join(', ') || '';
          const noteText = item.note?.trim() || '';
          const key = item.orderItemId || `${ticket.id}-${idx}`;

          return (
            <li key={key} className="space-y-1.5 py-2.5">
              <div className="flex items-start gap-2.5">
                <span className="min-w-[2.25rem] shrink-0 rounded-[var(--radius-xs)] bg-[var(--color-surface-subtle)] px-1.5 py-0.5 text-center text-[1.125rem] font-extrabold leading-tight text-[var(--color-text-primary)] tabular-nums">
                  {item.qty}x
                </span>
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="text-[1rem] font-bold leading-snug text-[var(--color-text-primary)]">
                    {item.name}
                  </p>
                  {comboBadge ? (
                    <span className="inline-block rounded-[var(--radius-xs)] border border-[var(--color-border-divider)] bg-[var(--color-surface-subtle)] px-1.5 py-0.5 text-[0.8125rem] font-bold text-[var(--color-text-primary)]">
                      {comboBadge}
                    </span>
                  ) : null}
                  {variantsText ? (
                    <p className="text-[0.875rem] font-bold text-[var(--color-text-secondary)]">
                      {variantsText}
                    </p>
                  ) : null}
                  {noteText ? (
                    <p className="inline-block rounded-[var(--radius-xs)] border border-[var(--color-warning-border)] bg-[var(--color-warning-bg)] px-2 py-0.5 text-[0.875rem] font-bold text-[var(--color-warning-text)]">
                      {noteText}
                    </p>
                  ) : null}
                </div>
              </div>
            </li>
          );
        })}
      </ul>

      <div className="border-t border-[var(--color-border-divider)] p-3">
        {ticket.status === 'QUEUED' ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => onAdvance(ticket.id, 'PREPARING')}
            className="pressable inline-flex min-h-[56px] w-full items-center justify-center gap-2 rounded-[var(--radius-md)] bg-[var(--color-ink)] px-5 py-3 text-[1.125rem] font-bold leading-tight text-[var(--color-on-ink)] hover:bg-[var(--color-ink-hover)] active:bg-[var(--color-ink)] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {busy ? 'Updating...' : 'Start making'}
          </button>
        ) : ticket.status === 'PREPARING' ? (
          <Button
            variant="primary"
            size="lg"
            fullWidth
            disabled={busy}
            onClick={() => onAdvance(ticket.id, 'READY')}
          >
            {busy ? 'Updating...' : 'Ready to serve'}
          </Button>
        ) : orderCompleted ? (
          <p className="flex min-h-[56px] items-center justify-center gap-2 text-[1.125rem] font-bold text-[var(--color-status-online-text)]">
            <CheckCircle size={20} weight="fill" aria-hidden="true" />
            <span>{completeLabel}</span>
          </p>
        ) : (
          <div className="flex flex-col gap-2">
            {orderReady ? (
              <Button
                variant="primary"
                size="lg"
                fullWidth
                disabled={busy || completing || !onComplete || !ticket.orderId}
                onClick={() => {
                  if (ticket.orderId) onComplete?.(ticket.orderId);
                }}
              >
                {completeLabel}
              </Button>
            ) : null}
            <Button
              variant="secondary"
              size="lg"
              fullWidth
              disabled={busy || completing || !onUndo}
              onClick={() => onUndo?.(ticket.id)}
            >
              {busy ? 'Sending back...' : 'Back to queue'}
            </Button>
          </div>
        )}
      </div>
    </article>
  );
}
