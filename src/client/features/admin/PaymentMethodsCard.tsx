import { useId, useState } from 'react';
import { Table } from '@phosphor-icons/react';
import { Button } from '../../components/ui/Button';
import type { FinancialSummaryDto } from '../../lib/api';
import { formatRupiah } from '../../lib/format';
import { PairedBarChart, type PairedBarRow } from './PairedBarChart';
import { formatShare } from './reportChange';
import type { PaymentMethod } from '../../../shared/types';

export const PAYMENT_METHOD_ORDER: { key: PaymentMethod; label: string }[] = [
  { key: 'CASH', label: 'Cash' },
  { key: 'QRIS_POS', label: 'Cashier QRIS' },
  { key: 'QRIS_TABLE', label: 'Table QRIS' },
  { key: 'CARD', label: 'Debit/credit card' },
  { key: 'TRANSFER', label: 'Bank transfer' },
  { key: 'GOFOOD_SETTLEMENT', label: 'GoFood settlement' },
  { key: 'GRABFOOD_SETTLEMENT', label: 'GrabFood settlement' },
  { key: 'SHOPEEFOOD_SETTLEMENT', label: 'ShopeeFood settlement' },
];

/** The label of a payment method, e.g. `Cashier QRIS`. */
export function paymentMethodLabel(method: PaymentMethod): string {
  return PAYMENT_METHOD_ORDER.find((pm) => pm.key === method)?.label ?? method;
}

/** The "Show table" button of a chart card. The table it reveals is the element with `controlsId`. */
export function TableToggle({
  expanded,
  controlsId,
  onToggle,
}: {
  expanded: boolean;
  controlsId: string;
  onToggle: () => void;
}) {
  return (
    <Button
      variant="secondary"
      aria-expanded={expanded}
      aria-controls={controlsId}
      onClick={onToggle}
    >
      <Table size={18} weight="regular" aria-hidden="true" />
      <span>{expanded ? 'Hide table' : 'Show table'}</span>
    </Button>
  );
}

function PaymentMethodTable({ summary }: { summary: FinancialSummaryDto }) {
  // Shares are of the money that came in, so a method with a net refund does not shrink the others
  const positiveTotalRp = PAYMENT_METHOD_ORDER.reduce(
    (sum, pm) => sum + Math.max(0, summary.byPaymentMethod[pm.key] ?? 0),
    0,
  );

  return (
    <div className="mt-4 overflow-x-auto">
      <table className="w-full min-w-[420px] border-collapse text-left text-body">
        <caption className="sr-only">Data table Payment methods</caption>
        <thead>
          <tr className="border-b border-[var(--color-border-divider)] text-meta font-semibold text-[var(--color-text-secondary)]">
            <th scope="col" className="px-3 py-2">Payment method</th>
            <th scope="col" className="px-3 py-2 text-right">Payments</th>
            <th scope="col" className="px-3 py-2 text-right">Share</th>
            <th scope="col" className="px-3 py-2 text-right">Net amount</th>
          </tr>
        </thead>
        <tbody>
          {PAYMENT_METHOD_ORDER.map((pm) => {
            const amountRp = summary.byPaymentMethod[pm.key] ?? 0;
            const paymentCount = summary.paymentMethodCounts[pm.key] ?? 0;
            return (
              <tr
                key={pm.key}
                className={[
                  'border-b border-[var(--color-border-divider)] last:border-b-0',
                  paymentCount === 0
                    ? 'text-[var(--color-text-secondary)]'
                    : 'text-[var(--color-text-primary)]',
                ].join(' ')}
              >
                <td className="px-3 py-2.5 font-semibold">{pm.label}</td>
                <td className="px-3 py-2.5 text-right tabular-nums">{paymentCount}</td>
                <td className="px-3 py-2.5 text-right tabular-nums">
                  {/* No share for a method with nothing paid in, or only refunds */}
                  {amountRp > 0 ? formatShare(amountRp, positiveTotalRp) : '-'}
                </td>
                <td className="px-3 py-2.5 text-right font-semibold tabular-nums">
                  {formatRupiah(amountRp)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export interface PaymentMethodsCardProps {
  summary: FinancialSummaryDto;
  /** The period compared with. `null` when it could not be loaded, and then nothing is compared. */
  previousSummary: FinancialSummaryDto | null;
  /** What the ink bars stand for, e.g. `This period (22 Des 2026 to 28 Des 2026)`. */
  currentLabel: string;
  previousLabel: string;
  className?: string;
  /** Unique per page, for the heading the card is labelled by. */
  headingId?: string;
  /** Shown instead of the chart when no method has money in either period. */
  emptyMessage?: string;
}

/** Money in per payment method, this period against the previous one, with a table view. */
export function PaymentMethodsCard({
  summary,
  previousSummary,
  currentLabel,
  previousLabel,
  className,
  headingId = 'heading-report-payments',
  emptyMessage,
}: PaymentMethodsCardProps) {
  const [showTable, setShowTable] = useState(false);
  const tableId = useId();
  // Largest first. A method with nothing in either period has no row; the table below keeps all 8.
  const rows: PairedBarRow[] = PAYMENT_METHOD_ORDER.map((method) => ({
    key: method.key,
    label: method.label,
    currentRp: summary.byPaymentMethod[method.key] ?? 0,
    previousRp: previousSummary ? (previousSummary.byPaymentMethod[method.key] ?? 0) : null,
  }))
    .filter((row) => row.currentRp !== 0 || (row.previousRp ?? 0) !== 0)
    .sort((a, b) => b.currentRp - a.currentRp);

  return (
    <section
      aria-labelledby={headingId}
      className={[
        'rounded-[var(--radius-lg)] bg-[var(--color-surface)] p-5 shadow-[var(--shadow-card)]',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id={headingId} className="text-title font-bold text-[var(--color-text-primary)]">
          Payment methods
        </h2>
        <TableToggle
          expanded={showTable}
          controlsId={tableId}
          onToggle={() => setShowTable((prev) => !prev)}
        />
      </div>
      <div className="mt-4">
        <PairedBarChart
          ariaTitle="Payment methods"
          rows={rows}
          currentLabel={currentLabel}
          previousLabel={previousLabel}
          emptyMessage={emptyMessage}
        />
      </div>
      {/* Closed, the table stays in the page for screen readers */}
      <div id={tableId} className={showTable ? undefined : 'sr-only'}>
        <PaymentMethodTable summary={summary} />
      </div>
    </section>
  );
}
