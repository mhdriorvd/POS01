import { useEffect, useId, useState, type RefObject } from 'react';
import { Clock, Warning, WarningCircle } from '@phosphor-icons/react';
import { Button } from '../../components/ui/Button';
import type { ActiveOrderSummaryDto } from '../../lib/api';
import { completeActionLabel, readyAgoLabel, stationStatusLabel } from './activeOrders';
import { PosDrawer } from './PosDrawer';

const MS_PER_MINUTE = 60_000;

export interface ReadyOrdersDrawerProps {
  open: boolean;
  onClose: () => void;
  triggerRef: RefObject<HTMLButtonElement | null>;
  ready: ActiveOrderSummaryDto[];
  inKitchen: ActiveOrderSummaryDto[];
  /** True while the device is offline: the lists are the last update and nothing can be completed. */
  offline: boolean;
  completingIds: ReadonlySet<string>;
  errorById: ReadonlyMap<string, string>;
  onComplete: (order: ActiveOrderSummaryDto) => void;
}

const ROW_CLASS =
  'space-y-3 rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface)] p-4';

const ORDER_NUMBER_CLASS =
  'font-mono-code text-[1.125rem] font-extrabold text-[var(--color-text-primary)] tabular-nums';

function stationChipClass(status: ActiveOrderSummaryDto['stations'][number]['status']): string {
  if (status === 'READY') {
    return 'border border-[var(--color-status-online-dot)] bg-[var(--color-status-online-bg)] text-[var(--color-status-online-text)]';
  }
  if (status === 'PREPARING') {
    return 'border border-[var(--color-warning-border)] bg-[var(--color-warning-bg)] text-[var(--color-warning-text)]';
  }
  return 'border border-[var(--color-border-divider)] bg-[var(--color-surface)] text-[var(--color-text-primary)]';
}

function EmptyText({ children }: { children: string }) {
  return (
    <p className="rounded-[var(--radius-md)] bg-[var(--color-surface-subtle)] px-4 py-5 text-center text-[0.875rem] text-[var(--color-text-secondary)]">
      {children}
    </p>
  );
}

export function ReadyOrdersDrawer({
  open,
  onClose,
  triggerRef,
  ready,
  inKitchen,
  offline,
  completingIds,
  errorById,
  onComplete,
}: ReadyOrdersDrawerProps) {
  const readyHeadingId = useId();
  const kitchenHeadingId = useId();
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  // "Ready 4 min" moves forward once a minute, and only while someone can see it.
  useEffect(() => {
    if (!open) return;
    setNowMs(Date.now());
    const timer = window.setInterval(() => setNowMs(Date.now()), MS_PER_MINUTE);
    return () => window.clearInterval(timer);
  }, [open]);

  return (
    <PosDrawer
      open={open}
      ariaLabel="Ready orders"
      closeAriaLabel="Close ready orders"
      onClose={onClose}
      triggerRef={triggerRef}
      widthClass="w-[460px] max-w-[94vw]"
      headerContent={
        <h2 className="min-w-0 flex-1 truncate text-[1.125rem] font-bold text-[var(--color-text-primary)]">
          Ready orders
        </h2>
      }
    >
      <div className="flex flex-col gap-6 p-4">
        {offline ? (
          <div
            role="status"
            className="flex items-start gap-2.5 rounded-[var(--radius-md)] border border-[var(--color-warning-border)] bg-[var(--color-warning-bg)] px-3.5 py-3 text-[0.875rem] font-medium text-[var(--color-warning-text)]"
          >
            <Warning size={20} weight="fill" aria-hidden="true" className="mt-0.5 shrink-0" />
            <p>Offline. Showing the last update.</p>
          </div>
        ) : null}

        <section aria-labelledby={readyHeadingId} className="space-y-3">
          <h3
            id={readyHeadingId}
            className="text-[1rem] font-bold text-[var(--color-text-primary)]"
          >
            Ready
          </h3>
          {ready.length === 0 ? (
            <EmptyText>
              No orders are ready. They show up here when the kitchen and bar finish them.
            </EmptyText>
          ) : (
            <div className="space-y-3">
              {ready.map((order) => {
                const error = errorById.get(order.id);
                return (
                  <article key={order.id} className={ROW_CLASS}>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className={ORDER_NUMBER_CLASS}>{order.orderNumber}</p>
                        <p className="text-[0.875rem] font-semibold text-[var(--color-text-primary)]">
                          {order.locationLabel}
                        </p>
                      </div>
                      {order.readyAt ? (
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--color-surface-subtle)] px-2.5 py-1 text-[0.8125rem] font-semibold text-[var(--color-text-primary)] tabular-nums">
                          <Clock size={14} weight="regular" aria-hidden="true" />
                          <span>{readyAgoLabel(order.readyAt, nowMs)}</span>
                        </span>
                      ) : null}
                    </div>

                    <Button
                      variant="primary"
                      fullWidth
                      disabled={offline || completingIds.has(order.id)}
                      onClick={() => onComplete(order)}
                    >
                      {completeActionLabel(order.orderType)}
                    </Button>

                    {error ? (
                      <div
                        role="alert"
                        className="flex items-start gap-2 rounded-[var(--radius-md)] border border-[var(--color-destructive)] bg-[var(--color-destructive-bg)] px-3 py-2.5 text-[0.875rem] font-medium text-[var(--color-destructive-text)]"
                      >
                        <WarningCircle
                          size={18}
                          weight="fill"
                          aria-hidden="true"
                          className="mt-0.5 shrink-0"
                        />
                        <p>{error}</p>
                      </div>
                    ) : null}
                  </article>
                );
              })}
            </div>
          )}
        </section>

        <section aria-labelledby={kitchenHeadingId} className="space-y-3">
          <h3
            id={kitchenHeadingId}
            className="text-[1rem] font-bold text-[var(--color-text-primary)]"
          >
            In the kitchen
          </h3>
          {inKitchen.length === 0 ? (
            <EmptyText>Nothing is being made right now.</EmptyText>
          ) : (
            <div className="space-y-3">
              {inKitchen.map((order) => (
                <article key={order.id} className={ROW_CLASS}>
                  <div className="min-w-0">
                    <p className={ORDER_NUMBER_CLASS}>{order.orderNumber}</p>
                    <p className="text-[0.875rem] font-semibold text-[var(--color-text-primary)]">
                      {order.locationLabel}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {order.stations.map((entry) => (
                      <span
                        key={entry.station}
                        className={`inline-flex items-center rounded-[var(--radius-xs)] px-2 py-0.5 text-[0.8125rem] font-semibold ${stationChipClass(entry.status)}`}
                      >
                        {stationStatusLabel(entry)}
                      </span>
                    ))}
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
      </div>
    </PosDrawer>
  );
}
