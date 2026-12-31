import { formatPct, type FinancialSummaryDto } from '../../lib/api';
import { formatRupiah } from '../../lib/format';

/**
 * What the list reads. Both the Daily summary's own subset type and the full report summary
 * satisfy it; the refund fields are optional because the Daily summary may not carry them.
 */
export type ProfitLossSummary = Pick<
  FinancialSummaryDto,
  | 'grossSalesRp'
  | 'discountRp'
  | 'ojolCommissionRp'
  | 'netSalesRp'
  | 'serviceChargeRp'
  | 'taxRp'
  | 'totalCogsRp'
  | 'grossProfitRp'
  | 'grossMarginPct'
> &
  Partial<Pick<FinancialSummaryDto, 'refundsRp' | 'refundedNetSubtotalRp'>>;

export interface ProfitLossListProps {
  summary: ProfitLossSummary;
}

interface LedgerRowProps {
  label: string;
  value: string;
  /** Colour of the value. Primary text unless a row, such as refunds, says otherwise. */
  valueClassName?: string;
}

function LedgerRow({ label, value, valueClassName }: LedgerRowProps) {
  return (
    <div className="flex items-center justify-between gap-4">
      <dt className="min-w-0 text-[var(--color-text-secondary)]">{label}</dt>
      <dd
        className={`shrink-0 whitespace-nowrap font-semibold tabular-nums ${valueClassName ?? 'text-[var(--color-text-primary)]'}`}
      >
        {value}
      </dd>
    </div>
  );
}

/**
 * A deduction: shown with a minus sign, or as Rp0 when there is none. An amount below zero is a
 * reversal (cost of goods restocked by a refund, for one) and shows without a sign, so the rows
 * still add up to net sales and gross profit.
 */
function deduction(amountRp: number): string {
  return formatRupiah(-amountRp);
}

/**
 * The profit and loss ledger shared by the Daily summary and the Reports finance tab.
 * Net sales and cost of goods lead to gross profit. Service charge and PB1 tax are money the
 * customer pays on top of the bill, so they sit in their own group after the profit line.
 */
export function ProfitLossList({ summary }: ProfitLossListProps) {
  // The refunds row follows the refunded subtotal, or the cash refunds when the subtotal is unknown
  const refundedSubtotalRp = summary.refundedNetSubtotalRp ?? summary.refundsRp ?? 0;
  const cashRefundsRp = summary.refundsRp ?? 0;
  const showCashRefundNote = cashRefundsRp > 0 && cashRefundsRp !== refundedSubtotalRp;

  return (
    <div className="mt-4">
      <dl className="space-y-2.5 text-lead">
        <LedgerRow label="Gross sales" value={formatRupiah(summary.grossSalesRp)} />
        <LedgerRow label="Discount" value={deduction(summary.discountRp)} />
        {refundedSubtotalRp > 0 ? (
          <LedgerRow
            label="Refunds (subtotal)"
            value={formatRupiah(-refundedSubtotalRp)}
            valueClassName="text-[var(--color-destructive-text)]"
          />
        ) : null}
        <LedgerRow
          label="Estimated delivery app commission"
          value={deduction(summary.ojolCommissionRp)}
        />
        <div className="flex items-center justify-between gap-4 border-t border-[var(--color-border-divider)] pt-2.5">
          <dt className="font-bold text-[var(--color-text-primary)]">Net sales</dt>
          <dd className="font-bold text-[var(--color-text-primary)] tabular-nums">
            {formatRupiah(summary.netSalesRp)}
          </dd>
        </div>
        <LedgerRow
          label="Cost of goods (at time of sale)"
          value={deduction(summary.totalCogsRp)}
        />
        {/* Label block on the left, figure on the right, on one baseline; only a phone wraps them */}
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-t border-dashed border-[var(--color-border-divider)] pt-3 sm:flex-nowrap">
          <dt className="min-w-0">
            <span className="block text-lead font-extrabold text-[var(--color-text-primary)]">
              Gross profit
            </span>
            <span className="text-meta font-normal text-[var(--color-text-secondary)] tabular-nums">
              Gross margin {formatPct(summary.grossMarginPct)}
            </span>
          </dt>
          <dd className="shrink-0 text-heading font-extrabold whitespace-nowrap text-[var(--color-text-primary)] tabular-nums">
            {formatRupiah(summary.grossProfitRp)}
          </dd>
        </div>
      </dl>

      <div className="mt-5 border-t border-[var(--color-border-divider)] pt-3">
        <h3 className="text-meta font-semibold text-[var(--color-text-secondary)]">
          Added on top of the bill (not part of profit)
        </h3>
        <dl className="mt-2 space-y-1.5 text-meta text-[var(--color-text-secondary)]">
          <div className="flex items-center justify-between gap-4">
            <dt>Service charge</dt>
            <dd className="font-semibold tabular-nums">{formatRupiah(summary.serviceChargeRp)}</dd>
          </div>
          <div className="flex items-center justify-between gap-4">
            <dt>PB1 tax</dt>
            <dd className="font-semibold tabular-nums">{formatRupiah(summary.taxRp)}</dd>
          </div>
        </dl>
      </div>

      {showCashRefundNote ? (
        <dl className="mt-3 border-t border-[var(--color-border-divider)] pt-2.5 text-meta">
          <div className="flex items-center justify-between gap-4">
            <dt className="text-[var(--color-text-secondary)]">
              Total cash refunded (incl. service &amp; PB1)
            </dt>
            <dd className="font-semibold text-[var(--color-destructive-text)] tabular-nums">
              {formatRupiah(cashRefundsRp)}
            </dd>
          </div>
        </dl>
      ) : null}
    </div>
  );
}
