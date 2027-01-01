import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle, Clock, WarningCircle } from '@phosphor-icons/react';
import type {
  CategorySalesDto,
  ProductPerformanceItemDto,
  ShiftSummaryDto,
  VoidRefundEntryDto,
} from '../../lib/api';
import { countLabel, formatRupiah } from '../../lib/format';
import { groupCategories } from './categoryGroups';
import { DonutChart, type DonutSlice } from './DonutChart';
import { paymentMethodLabel } from './PaymentMethodsCard';
import { formatWibTime } from './reportDates';

const CARD_CLASS =
  'rounded-[var(--radius-lg)] bg-[var(--color-surface)] p-5 shadow-[var(--shadow-card)]';
const CARD_TITLE_CLASS = 'text-title font-bold text-[var(--color-text-primary)]';
const LINK_BUTTON_CLASS =
  'pressable inline-flex min-h-[48px] items-center justify-center gap-2 rounded-[var(--radius-md)] bg-[var(--color-surface-subtle)] px-4 text-body font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle-hover)]';

/** How many menus the best-seller card lists. */
export const BEST_SELLER_COUNT = 5;

/** `14.05` for a stored UTC timestamp (`YYYY-MM-DD HH:MM:SS` or ISO), in WIB. */
export function formatStoredWibTime(stored: string): string {
  const trimmed = stored.trim();
  const iso = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(trimmed)
    ? `${trimmed.replace(' ', 'T')}Z`
    : trimmed;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? stored : formatWibTime(ms);
}

/** The menus that sold the most, by quantity and then by sales. Menus with nothing left sold drop out. */
export function pickBestSellers(
  items: ProductPerformanceItemDto[],
  count = BEST_SELLER_COUNT,
): ProductPerformanceItemDto[] {
  return items
    .filter((item) => item.qtySold > 0)
    .sort(
      (a, b) =>
        b.qtySold - a.qtySold ||
        b.grossSalesRp - a.grossSalesRp ||
        a.productName.localeCompare(b.productName),
    )
    .slice(0, count);
}

function CardMessage({ tone, children }: { tone: 'ok' | 'error' | 'muted'; children: string }) {
  if (tone === 'muted') {
    return <p className="mt-4 text-body text-[var(--color-text-secondary)]">{children}</p>;
  }
  const Icon = tone === 'ok' ? CheckCircle : WarningCircle;
  return (
    <div className="mt-4 flex items-center gap-2.5 rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface-receipt)] p-4 text-body text-[var(--color-text-primary)]">
      <Icon
        size={20}
        weight="fill"
        aria-hidden="true"
        className={[
          'shrink-0',
          tone === 'ok'
            ? 'text-[var(--color-status-online-dot)]'
            : 'text-[var(--color-warning-text)]',
        ].join(' ')}
      />
      <span>{children}</span>
    </div>
  );
}

export interface BestSellersCardProps {
  /** `null` when the menu figures could not be loaded. */
  items: ProductPerformanceItemDto[] | null;
  date: string;
  isToday: boolean;
  dayLabel: string;
  className?: string;
}

/** The five menus that sold the most on the day. */
export function BestSellersCard({ items, date, isToday, dayLabel, className }: BestSellersCardProps) {
  const best = items ? pickBestSellers(items) : [];
  return (
    <section
      aria-labelledby="heading-daily-best-sellers"
      className={[CARD_CLASS, className].filter(Boolean).join(' ')}
    >
      <h2 id="heading-daily-best-sellers" className={CARD_TITLE_CLASS}>
        {isToday ? 'Best sellers today' : `Best sellers on ${dayLabel}`}
      </h2>
      <p className="mt-0.5 text-body text-[var(--color-text-secondary)]">
        Top {BEST_SELLER_COUNT} menus by quantity sold.
      </p>

      {items === null ? (
        <CardMessage tone="error">Couldn&apos;t load the menu figures. Reload to try again.</CardMessage>
      ) : best.length === 0 ? (
        <CardMessage tone="muted">
          {isToday ? 'No menu sold yet today.' : `No menu sold on ${dayLabel}.`}
        </CardMessage>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[300px] border-collapse text-left text-body">
            <caption className="sr-only">Best sellers</caption>
            <thead>
              <tr className="border-b border-[var(--color-border-divider)] text-meta font-semibold text-[var(--color-text-secondary)]">
                <th scope="col" className="w-8 px-2 py-2 text-right">
                  <span className="sr-only">Rank</span>
                </th>
                <th scope="col" className="px-2 py-2">Menu</th>
                <th scope="col" className="px-2 py-2 text-right">Sold</th>
                <th scope="col" className="px-2 py-2 text-right">Sales</th>
              </tr>
            </thead>
            <tbody>
              {best.map((item, index) => (
                <tr
                  key={item.productId ?? `custom-${item.productName}`}
                  className="border-b border-[var(--color-border-divider)] last:border-b-0"
                >
                  <td className="px-2 py-2.5 text-right text-[var(--color-text-secondary)] tabular-nums">
                    {index + 1}
                  </td>
                  <td className="px-2 py-2.5 font-semibold text-[var(--color-text-primary)]">
                    {item.productName}
                  </td>
                  <td className="px-2 py-2.5 text-right tabular-nums">{item.qtySold}</td>
                  <td className="px-2 py-2.5 text-right font-semibold tabular-nums">
                    {formatRupiah(item.grossSalesRp)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Link
        to={`/admin/reports?tab=products&from=${date}&to=${date}`}
        className={`${LINK_BUTTON_CLASS} mt-4`}
      >
        See all menu performance
      </Link>
    </section>
  );
}

export interface VoidsRefundsCardProps {
  /** Newest first. `null` when the list could not be loaded. */
  entries: VoidRefundEntryDto[] | null;
  isToday: boolean;
  dayLabel: string;
}

/** Every paid order taken back on the day, with the reason and who approved it. */
export function VoidsRefundsCard({ entries, isToday, dayLabel }: VoidsRefundsCardProps) {
  const totalRp = (entries ?? []).reduce((sum, entry) => sum + entry.amountRp, 0);
  return (
    <section aria-labelledby="heading-daily-voids" className={CARD_CLASS}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="heading-daily-voids" className={CARD_TITLE_CLASS}>
            {isToday ? 'Voids and refunds today' : `Voids and refunds on ${dayLabel}`}
          </h2>
          <p className="mt-0.5 text-body text-[var(--color-text-secondary)]">
            Paid orders taken back with the owner PIN.
          </p>
        </div>
        {entries && entries.length > 0 ? (
          <span className="inline-flex items-center gap-1.5 rounded-[var(--radius-pill)] bg-[var(--color-warning-bg)] px-3 py-1.5 text-meta font-bold text-[var(--color-warning-text)] tabular-nums">
            <WarningCircle size={16} weight="fill" aria-hidden="true" />
            <span>
              {countLabel(entries.length, 'order')}, {formatRupiah(totalRp)} paid back
            </span>
          </span>
        ) : null}
      </div>

      {entries === null ? (
        <CardMessage tone="error">
          Couldn&apos;t load the voids and refunds. Reload to try again.
        </CardMessage>
      ) : entries.length === 0 ? (
        <CardMessage tone="ok">
          {isToday ? 'No voids or refunds today.' : `No voids or refunds on ${dayLabel}.`}
        </CardMessage>
      ) : (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[760px] border-collapse text-left text-body">
            <caption className="sr-only">Voids and refunds</caption>
            <thead>
              <tr className="border-b border-[var(--color-border-divider)] whitespace-nowrap text-meta font-semibold text-[var(--color-text-secondary)]">
                <th scope="col" className="px-3 py-2">Time</th>
                <th scope="col" className="px-3 py-2">Order</th>
                <th scope="col" className="px-3 py-2">Reason</th>
                <th scope="col" className="px-3 py-2 text-right">Paid back</th>
                <th scope="col" className="px-3 py-2">Via</th>
                <th scope="col" className="px-3 py-2">Stock</th>
                <th scope="col" className="px-3 py-2">Approved by</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((entry) => (
                <tr
                  key={entry.orderId}
                  className="border-b border-[var(--color-border-divider)] align-top last:border-b-0"
                >
                  <td className="px-3 py-2.5 tabular-nums">{formatStoredWibTime(entry.at)}</td>
                  <td className="px-3 py-2.5">
                    <p className="font-mono-code font-semibold text-[var(--color-text-primary)]">
                      {entry.orderNumber}
                    </p>
                    <p className="whitespace-nowrap text-meta text-[var(--color-text-secondary)]">
                      {entry.kind === 'VOID' ? 'Void (Rp0 order)' : 'Refund'}
                    </p>
                  </td>
                  <td className="px-3 py-2.5 text-[var(--color-text-primary)]">
                    {entry.reason || '-'}
                  </td>
                  <td className="px-3 py-2.5 text-right font-semibold tabular-nums">
                    {formatRupiah(entry.amountRp)}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5">
                    {entry.refundMethod ? paymentMethodLabel(entry.refundMethod) : '-'}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5">
                    {entry.restockDecision === 'RESTOCK' ? 'Back to stock' : 'Wasted'}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5">{entry.approvedByName ?? '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function ShiftRow({ label, value, strong }: { label: string; value: ReactNode; strong?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <dt
        className={
          strong
            ? 'font-bold text-[var(--color-text-primary)]'
            : 'text-[var(--color-text-secondary)]'
        }
      >
        {label}
      </dt>
      <dd className="font-semibold text-[var(--color-text-primary)] tabular-nums">{value}</dd>
    </div>
  );
}

/** The cash count result of a closed shift: matches, short or over, in words and colour. */
export function renderShiftVariance(varianceRp: number) {
  if (varianceRp === 0) {
    return (
      <span className="inline-flex items-center gap-1.5 font-bold text-[var(--color-status-online-text)] tabular-nums">
        <CheckCircle size={18} weight="fill" aria-hidden="true" />
        <span>Matches (Rp0)</span>
      </span>
    );
  }
  if (varianceRp < 0) {
    return (
      <span className="inline-flex items-center gap-1.5 font-bold text-[var(--color-destructive-text)] tabular-nums">
        <WarningCircle size={18} weight="fill" aria-hidden="true" />
        <span>Short {formatRupiah(Math.abs(varianceRp))}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 font-bold text-[var(--color-warning-text)] tabular-nums">
      <WarningCircle size={18} weight="fill" aria-hidden="true" />
      <span>Over {formatRupiah(varianceRp)}</span>
    </span>
  );
}

export interface DayShiftsListProps {
  /** The shifts opened on the day, newest first. */
  shifts: ShiftSummaryDto[];
  dayLabel: string;
  historyHref: string;
}

/** The cashier shifts opened on a past day, each with its cash count. */
export function DayShiftsList({ shifts, dayLabel, historyHref }: DayShiftsListProps) {
  return (
    <div className="mt-4 space-y-4">
      {shifts.length === 0 ? (
        <p className="text-body text-[var(--color-text-secondary)]">
          No cashier shift was opened on {dayLabel}.
        </p>
      ) : (
        <ul className="space-y-4">
          {shifts.map((shift) => {
            const isOpen = shift.status === 'OPEN';
            const opened = formatStoredWibTime(shift.openedAt);
            const closed = shift.closedAt ? formatStoredWibTime(shift.closedAt) : null;
            return (
              <li
                key={shift.id}
                className="rounded-[var(--radius-md)] border border-[var(--color-border-divider)] p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-semibold text-[var(--color-text-primary)]">
                    {shift.openedByName ?? 'Cashier'}
                  </p>
                  <span
                    className={[
                      'inline-flex items-center gap-1.5 rounded-[var(--radius-pill)] px-3 py-1 text-meta font-bold',
                      isOpen
                        ? 'bg-[var(--color-status-online-bg)] text-[var(--color-status-online-text)]'
                        : 'bg-[var(--color-surface-subtle)] text-[var(--color-text-primary)]',
                    ].join(' ')}
                  >
                    {isOpen ? (
                      <Clock size={14} weight="fill" aria-hidden="true" />
                    ) : (
                      <CheckCircle size={14} weight="fill" aria-hidden="true" />
                    )}
                    <span>{isOpen ? 'Still open' : 'Closed'}</span>
                  </span>
                </div>
                <dl className="mt-3 space-y-2 text-body">
                  <ShiftRow
                    label="Hours"
                    value={closed ? `${opened} to ${closed}` : `From ${opened}`}
                  />
                  <ShiftRow label="Expected cash" value={formatRupiah(shift.expectedCashRp)} />
                  {isOpen ? null : (
                    <>
                      <ShiftRow
                        label="Counted cash"
                        value={formatRupiah(shift.actualCashRp ?? 0)}
                      />
                      <ShiftRow
                        label="Difference"
                        value={renderShiftVariance(shift.varianceRp ?? 0)}
                        strong
                      />
                    </>
                  )}
                </dl>
                {shift.notes ? (
                  <p className="mt-2 text-meta text-[var(--color-text-secondary)]">
                    Note: {shift.notes}
                  </p>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      <Link to={historyHref} className={LINK_BUTTON_CLASS}>
        See shift history
      </Link>
    </div>
  );
}

export interface MenuSalesDonutCardProps {
  categories: CategorySalesDto[];
  /** The day compared with. `null` when it could not be loaded; the legend then has no change column. */
  previousCategories: CategorySalesDto[] | null;
  isToday: boolean;
  dayLabel: string;
  className?: string;
}

/** The day's item sales split by menu category: the five largest and Other. */
export function MenuSalesDonutCard({
  categories,
  previousCategories,
  isToday,
  dayLabel,
  className,
}: MenuSalesDonutCardProps) {
  const groups = groupCategories(categories, previousCategories);
  const slices: DonutSlice[] = groups.map((group) => ({
    key: group.key,
    label: group.label,
    valueRp: group.currentRp,
    previousRp: group.previousRp ?? undefined,
    color: group.color,
  }));
  return (
    <section
      aria-labelledby="heading-daily-menu-sales"
      className={['min-w-0', CARD_CLASS, className].filter(Boolean).join(' ')}
    >
      <h2 id="heading-daily-menu-sales" className={CARD_TITLE_CLASS}>
        {isToday ? 'Menu sold today' : `Menu sold on ${dayLabel}`}
      </h2>
      <p className="mt-0.5 text-body text-[var(--color-text-secondary)]">
        Item sales by menu category, before discounts.
      </p>
      <div className="mt-4">
        <DonutChart
          ariaTitle="Menu sold by category"
          centerLabel="Item sales"
          slices={slices}
          showPrevious={previousCategories !== null && slices.length > 0}
          stacked
        />
      </div>
    </section>
  );
}
