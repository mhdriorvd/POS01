import { ArrowDown, ArrowUp } from '@phosphor-icons/react';
import { formatPct } from '../../lib/api';
import { formatRupiah } from '../../lib/format';

export interface SalesHeadlineFigures {
  netSalesRp: number;
  orderCount: number;
}

export interface SalesHeadlineProps {
  current: SalesHeadlineFigures;
  /** Figures of the day (or range) to compare with, and how to name it, e.g. `Rab, 30 Des 2026`. */
  previous?: { figures: SalesHeadlineFigures; label: string } | null;
}

const countFormat = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 });

function averagePerOrderRp({ netSalesRp, orderCount }: SalesHeadlineFigures): number {
  return orderCount > 0 ? Math.round(netSalesRp / orderCount) : 0;
}

interface Change {
  kind: 'up' | 'down' | 'same' | 'none';
  text: string;
}

/**
 * One change line. A previous value of 0 (or less, which only a refund-heavy day gives) has no
 * meaningful percentage, so it says so in words instead of printing Infinity or NaN.
 */
function describeChange(current: number, previous: number, label: string): Change {
  if (!(previous > 0)) {
    return { kind: 'none', text: `No sales on ${label}` };
  }
  const pct = Math.round(((current - previous) / previous) * 100);
  if (pct === 0) {
    return { kind: 'same', text: `Same as ${label}` };
  }
  const sign = pct > 0 ? '+' : '-';
  return {
    kind: pct > 0 ? 'up' : 'down',
    text: `${sign}${formatPct(Math.abs(pct))} vs ${label}`,
  };
}

const CHANGE_COLOR: Record<Change['kind'], string> = {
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
      text: formatRupiah(current.netSalesRp),
      now: current.netSalesRp,
      before: previous?.figures.netSalesRp,
    },
    {
      name: 'Paid orders',
      text: countFormat.format(current.orderCount),
      now: current.orderCount,
      before: previous?.figures.orderCount,
    },
    {
      name: 'Average per order',
      text: formatRupiah(averagePerOrderRp(current)),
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
              {figure.text}
            </dd>
            {previous && figure.before !== undefined ? (
              <ChangeLine change={describeChange(figure.now, figure.before, previous.label)} />
            ) : null}
          </div>
        ))}
      </dl>
    </section>
  );
}
