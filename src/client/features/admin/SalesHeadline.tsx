import { ArrowDown, ArrowUp } from '@phosphor-icons/react';
import { formatRupiah } from '../../lib/format';
import { formatChangePct, periodChange, type ChangeKind } from './reportChange';

export interface SalesHeadlineFigures {
  netSalesRp: number;
  orderCount: number;
}

export interface SalesHeadlineProps {
  current: SalesHeadlineFigures;
  /**
   * Figures of the day (or range) to compare with, and how to name it, e.g. `Rab, 30 Des 2026`.
   * `emptyText` replaces the default `No sales on ${label}`. With `previousCaption`, each card also
   * shows what the previous figure was, e.g. `Previous period: Rp100.000`.
   */
  previous?: {
    figures: SalesHeadlineFigures;
    label: string;
    emptyText?: string;
    previousCaption?: string;
  } | null;
}

const countFormat = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 });

function averagePerOrderRp({ netSalesRp, orderCount }: SalesHeadlineFigures): number {
  return orderCount > 0 ? Math.round(netSalesRp / orderCount) : 0;
}

interface Change {
  kind: ChangeKind;
  text: string;
}

/**
 * One change line. A previous value of 0 (or less, which only a refund-heavy day gives) has no
 * meaningful percentage, so it says so in words instead of printing Infinity or NaN.
 */
function describeChange(
  current: number,
  previous: number,
  label: string,
  emptyText: string | undefined,
): Change {
  const change = periodChange(current, previous);
  switch (change.kind) {
    case 'none':
      return { kind: 'none', text: emptyText ?? `No sales on ${label}` };
    case 'same':
      return { kind: 'same', text: `Same as ${label}` };
    default:
      return { kind: change.kind, text: `${formatChangePct(change)} vs ${label}` };
  }
}

const CHANGE_COLOR: Record<ChangeKind, string> = {
  up: 'text-[var(--color-status-online-text)]',
  down: 'text-[var(--color-destructive-text)]',
  same: 'text-[var(--color-text-secondary)]',
  none: 'text-[var(--color-text-secondary)]',
};

function ChangeLine({ change }: { change: Change }) {
  return (
    <dd
      className={`mt-1 inline-flex items-center gap-1.5 text-meta font-semibold tabular-nums ${CHANGE_COLOR[change.kind]}`}
    >
      {change.kind === 'up' ? <ArrowUp size={14} weight="bold" aria-hidden="true" /> : null}
      {change.kind === 'down' ? <ArrowDown size={14} weight="bold" aria-hidden="true" /> : null}
      <span>{change.text}</span>
    </dd>
  );
}

/**
 * The three numbers an owner looks at first: net sales, paid orders and the average per order.
 * With `previous`, each carries how it moved against that day.
 */
export function SalesHeadline({ current, previous }: SalesHeadlineProps) {
  const figures = [
    {
      name: 'Net sales',
      format: formatRupiah,
      now: current.netSalesRp,
      before: previous?.figures.netSalesRp,
    },
    {
      name: 'Paid orders',
      format: (count: number) => countFormat.format(count),
      now: current.orderCount,
      before: previous?.figures.orderCount,
    },
    {
      name: 'Average per order',
      format: formatRupiah,
      now: averagePerOrderRp(current),
      before: previous ? averagePerOrderRp(previous.figures) : undefined,
    },
  ];

  return (
    <section aria-label="Sales headline">
      <dl className="flex flex-wrap gap-3">
        {figures.map((figure) => (
          <div
            key={figure.name}
            className="min-w-[12rem] flex-1 rounded-[var(--radius-lg)] bg-[var(--color-surface)] p-5 shadow-[var(--shadow-card)]"
          >
            <dt className="text-body text-[var(--color-text-secondary)]">{figure.name}</dt>
            <dd className="mt-1 text-heading font-extrabold text-[var(--color-text-primary)] tabular-nums">
              {figure.format(figure.now)}
            </dd>
            {previous && figure.before !== undefined ? (
              <>
                <ChangeLine
                  change={describeChange(
                    figure.now,
                    figure.before,
                    previous.label,
                    previous.emptyText,
                  )}
                />
                {previous.previousCaption ? (
                  <dd className="mt-0.5 text-meta text-[var(--color-text-secondary)] tabular-nums">
                    {`${previous.previousCaption}: ${figure.format(figure.before)}`}
                  </dd>
                ) : null}
              </>
            ) : null}
          </div>
        ))}
      </dl>
    </section>
  );
}
