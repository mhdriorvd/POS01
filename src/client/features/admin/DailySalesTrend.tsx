import { useId, useLayoutEffect, useRef, useState } from 'react';
import { Table } from '@phosphor-icons/react';
import { Button } from '../../components/ui/Button';
import type { DailyBucketDto } from '../../lib/api';
import { formatRupiah } from '../../lib/format';
import { formatDateRange, formatDateSlug, formatDayLabel } from './reportDates';

export interface DailySalesTrendProps {
  /** One bucket per day of the range, in date order; days without orders are present as 0. */
  buckets: DailyBucketDto[];
  from: string;
  to: string;
}

const TITLE = 'Total paid per day';
const NOTE = 'Includes service charge and PB1 tax. Refunds are not subtracted.';

/** The longest range the trend draws; beyond it the points would be thinner than a pixel line. */
export const MAX_TREND_DAYS = 366;
const TOO_LONG_MESSAGE = `The daily trend shows ranges up to ${MAX_TREND_DAYS} days. Pick a shorter range.`;

/** Least space between two x labels, in px, so neighbouring labels never touch. */
const MIN_LABEL_SPACING = 60;

const CHART_PADDING_LEFT = 96;
const CHART_PADDING_RIGHT = 24;
const CHART_PADDING_TOP = 24;
const CHART_PADDING_BOTTOM = 38;
const PLOT_HEIGHT = 168;
/** Narrower than this the chart scrolls sideways instead of squeezing its labels. */
const MIN_CHART_WIDTH = 480;
/** The width used until the card has been measured (and where nothing can measure it). */
const UNMEASURED_CHART_WIDTH = 720;

/** `1 Des`: the day and month of a slug, without the year. */
function formatDayMonth(slug: string): string {
  return formatDateSlug(slug).replace(/\s\d{4}$/, '');
}

function formatAveragePerOrder(bucket: DailyBucketDto): string {
  return bucket.orderCount > 0 ? formatRupiah(Math.round(bucket.totalRp / bucket.orderCount)) : '-';
}

/**
 * Which days get an x label. Every `step`-th day keeps a long range readable.
 * The first and the last day are always named; a label too close to the last one is dropped.
 */
function labelledIndexes(count: number, step: number): Set<number> {
  const indexes = new Set<number>();
  for (let i = 0; i < count; i += step) {
    if (count - 1 - i >= step) indexes.add(i);
  }
  if (count > 0) indexes.add(count - 1);
  return indexes;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

/** The width of the box `ref` points at, kept up to date while the card is resized. */
function useMeasuredWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return undefined;
    const measure = () => setWidth(element.clientWidth);
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return { ref, width };
}

const CARD_CLASS =
  'rounded-[var(--radius-lg)] bg-[var(--color-surface)] p-5 shadow-[var(--shadow-card)]';
const TITLE_CLASS = 'text-title font-bold text-[var(--color-text-primary)]';

export function DailySalesTrend({ buckets, from, to }: DailySalesTrendProps) {
  if (buckets.length > MAX_TREND_DAYS) {
    return (
      <figure className={CARD_CLASS}>
        <figcaption className={TITLE_CLASS}>{TITLE}</figcaption>
        <p className="mt-3 text-body text-[var(--color-text-secondary)]">{TOO_LONG_MESSAGE}</p>
      </figure>
    );
  }
  return <TrendChart buckets={buckets} from={from} to={to} />;
}

function TrendChart({ buckets, from, to }: DailySalesTrendProps) {
  const [showTable, setShowTable] = useState(false);
  const tableId = useId();
  const { ref: chartBoxRef, width: boxWidth } = useMeasuredWidth<HTMLDivElement>();

  const count = buckets.length;
  const maxTotalRp = buckets.reduce((max, bucket) => Math.max(max, bucket.totalRp), 0);
  const totalRp = buckets.reduce((sum, bucket) => sum + bucket.totalRp, 0);
  const bestBucket =
    maxTotalRp > 0 ? buckets.reduce((best, bucket) => (bucket.totalRp > best.totalRp ? bucket : best)) : null;

  // The chart is drawn at 1:1, as wide as its card, so the 13px labels keep their size on any
  // screen. Only a card narrower than the minimum scrolls sideways.
  const chartWidth = Math.max(MIN_CHART_WIDTH, boxWidth || UNMEASURED_CHART_WIDTH);
  const chartHeight = CHART_PADDING_TOP + PLOT_HEIGHT + CHART_PADDING_BOTTOM;
  const baselineY = CHART_PADDING_TOP + PLOT_HEIGHT;
  const plotWidth = chartWidth - CHART_PADDING_LEFT - CHART_PADDING_RIGHT;

  // As many labels as fit: a wide card names more days than a narrow one
  const maxLabels = Math.max(2, Math.floor(plotWidth / MIN_LABEL_SPACING));
  const labelStep = Math.max(1, Math.ceil(count / maxLabels));
  const labelled = labelledIndexes(count, labelStep);

  const points = buckets.map((bucket, index) => ({
    bucket,
    x: round1(CHART_PADDING_LEFT + ((index + 0.5) * plotWidth) / count),
    y:
      maxTotalRp > 0
        ? round1(baselineY - (Math.max(0, bucket.totalRp) / maxTotalRp) * PLOT_HEIGHT)
        : baselineY,
  }));
  const pointRadius = count > 120 ? 2 : count > 31 ? 3 : 4;

  const rangeText = formatDateRange(from, to);
  const chartLabel = bestBucket
    ? `${TITLE}. ${rangeText}. ${formatRupiah(totalRp)} in total. Best day: ${formatDayLabel(bestBucket.date)}, ${formatRupiah(bestBucket.totalRp)}.`
    : `${TITLE}. ${rangeText}. No paid orders in this range.`;

  return (
    <figure className={CARD_CLASS}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <figcaption className={TITLE_CLASS}>{TITLE}</figcaption>
          <p className="mt-0.5 text-body text-[var(--color-text-secondary)]">{NOTE}</p>
        </div>
        <Button
          variant="secondary"
          aria-expanded={showTable}
          aria-controls={tableId}
          onClick={() => setShowTable((prev) => !prev)}
        >
          <Table size={18} weight="regular" aria-hidden="true" />
          <span>{showTable ? 'Hide table' : 'Show table'}</span>
        </Button>
      </div>

      <div ref={chartBoxRef} className="mt-4 overflow-x-auto">
        <svg
          role="img"
          aria-label={chartLabel}
          width={chartWidth}
          height={chartHeight}
          viewBox={`0 0 ${chartWidth} ${chartHeight}`}
          className="block max-w-none"
        >
          <line
            x1={CHART_PADDING_LEFT}
            y1={baselineY}
            x2={chartWidth - CHART_PADDING_RIGHT}
            y2={baselineY}
            className="stroke-[var(--color-border-input)]"
            strokeWidth="1.5"
          />
          <line
            x1={CHART_PADDING_LEFT}
            y1={CHART_PADDING_TOP}
            x2={CHART_PADDING_LEFT}
            y2={baselineY}
            className="stroke-[var(--color-border-input)]"
            strokeWidth="1.5"
          />
          <text
            x={CHART_PADDING_LEFT - 8}
            y={CHART_PADDING_TOP + 5}
            textAnchor="end"
            className="fill-[var(--color-text-secondary)]"
            fontSize="13"
          >
            {formatRupiah(maxTotalRp)}
          </text>
          <text
            x={CHART_PADDING_LEFT - 8}
            y={baselineY + 4}
            textAnchor="end"
            className="fill-[var(--color-text-secondary)]"
            fontSize="13"
          >
            {formatRupiah(0)}
          </text>
          <polyline
            points={points.map((point) => `${point.x},${point.y}`).join(' ')}
            fill="none"
            strokeWidth="2"
            strokeLinejoin="round"
            strokeLinecap="round"
            className="stroke-[var(--color-ink)]"
          />
          {points.map((point, index) => (
            <g key={point.bucket.date}>
              <circle
                cx={point.x}
                cy={point.y}
                r={pointRadius}
                className="fill-[var(--color-ink)]"
              />
              {labelled.has(index) ? (
                <text
                  x={point.x}
                  y={baselineY + 24}
                  textAnchor="middle"
                  className="fill-[var(--color-text-secondary)]"
                  fontSize="13"
                >
                  {formatDayMonth(point.bucket.date)}
                </text>
              ) : null}
            </g>
          ))}
        </svg>
      </div>

      <div id={tableId} className={showTable ? 'mt-4 overflow-x-auto' : 'sr-only'}>
        <table className="w-full min-w-[420px] border-collapse text-left text-body">
          <caption className="sr-only">Data table {TITLE}</caption>
          <thead>
            <tr className="border-b border-[var(--color-border-divider)] text-meta font-semibold text-[var(--color-text-secondary)]">
              <th scope="col" className="px-3 py-2.5">Date</th>
              <th scope="col" className="px-3 py-2.5 text-right">Orders</th>
              <th scope="col" className="px-3 py-2.5 text-right">Total paid</th>
              <th scope="col" className="px-3 py-2.5 text-right">Average paid per order</th>
            </tr>
          </thead>
          <tbody>
            {buckets.map((bucket) => (
              <tr
                key={bucket.date}
                className="border-b border-[var(--color-border-divider)] last:border-b-0"
              >
                <td className="px-3 py-2.5 font-semibold text-[var(--color-text-primary)] tabular-nums">
                  {formatDayLabel(bucket.date)}
                </td>
                <td className="px-3 py-2.5 text-right font-semibold text-[var(--color-text-primary)] tabular-nums">
                  {bucket.orderCount}
                </td>
                <td className="px-3 py-2.5 text-right text-[var(--color-text-primary)] tabular-nums">
                  {formatRupiah(bucket.totalRp)}
                </td>
                <td className="px-3 py-2.5 text-right text-[var(--color-text-primary)] tabular-nums">
                  {formatAveragePerOrder(bucket)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </figure>
  );
}
