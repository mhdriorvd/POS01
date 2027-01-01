import { useId, useState } from 'react';
import { Table } from '@phosphor-icons/react';
import { Button } from '../../components/ui/Button';
import type { DailyBucketDto } from '../../lib/api';
import { formatRupiah } from '../../lib/format';
import { CHART_PREVIOUS_COLOR } from './chartColors';
import { useChartTooltip } from './chartTooltip';
import { chartChange } from './reportChange';
import { formatDateRange, formatDateSlug, formatDayLabel } from './reportDates';
import { useMeasuredWidth } from './useMeasuredWidth';

export interface DailySalesTrendProps {
  /** One bucket per day of the range, in date order; days without orders are present as 0. */
  buckets: DailyBucketDto[];
  from: string;
  to: string;
  /**
   * The period to compare with, drawn as a dashed line. Its days are lined up with `buckets` by
   * index (first day with first day); days beyond the current range are ignored and days it lacks
   * are left out. `null`, or a period without days, draws the trend alone.
   */
  previous?: { buckets: DailyBucketDto[]; from: string; to: string } | null;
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

/** What a day's hover column says: the day, and the same day of the previous period with the change. */
function dayTooltipText(bucket: DailyBucketDto, previousBucket: DailyBucketDto | undefined): string {
  const lines = [`${formatDayLabel(bucket.date)}: ${formatRupiah(bucket.totalRp)}`];
  if (previousBucket) {
    let line = `${formatDayLabel(previousBucket.date)}: ${formatRupiah(previousBucket.totalRp)}`;
    const change = chartChange(bucket.totalRp, previousBucket.totalRp);
    if (change.text !== '-') line += ` (${change.text})`;
    lines.push(line);
  }
  return lines.join('\n');
}

const CARD_CLASS =
  'rounded-[var(--radius-lg)] bg-[var(--color-surface)] p-5 shadow-[var(--shadow-card)]';
const TITLE_CLASS = 'text-title font-bold text-[var(--color-text-primary)]';

export function DailySalesTrend({ buckets, from, to, previous }: DailySalesTrendProps) {
  if (buckets.length > MAX_TREND_DAYS) {
    return (
      <figure className={CARD_CLASS}>
        <figcaption className={TITLE_CLASS}>{TITLE}</figcaption>
        <p className="mt-3 text-body text-[var(--color-text-secondary)]">{TOO_LONG_MESSAGE}</p>
      </figure>
    );
  }
  return <TrendChart buckets={buckets} from={from} to={to} previous={previous} />;
}

function TrendChart({ buckets, from, to, previous }: DailySalesTrendProps) {
  const [showTable, setShowTable] = useState(false);
  const tableId = useId();
  const { ref: chartBoxRef, width: boxWidth } = useMeasuredWidth<HTMLDivElement>();
  const { containerRef, tooltip, markProps } = useChartTooltip<HTMLDivElement>();

  const count = buckets.length;
  // Only the days that line up with a current day are compared
  const previousBuckets = previous ? previous.buckets.slice(0, count) : [];
  const comparing = previous != null && previousBuckets.length > 0;
  const currentMaxRp = buckets.reduce((max, bucket) => Math.max(max, bucket.totalRp), 0);
  // Both lines share one scale, so the axis reaches the higher of the two series
  const maxTotalRp = previousBuckets.reduce((max, bucket) => Math.max(max, bucket.totalRp), currentMaxRp);
  const totalRp = buckets.reduce((sum, bucket) => sum + bucket.totalRp, 0);
  const previousTotalRp = previousBuckets.reduce((sum, bucket) => sum + bucket.totalRp, 0);
  const bestBucket =
    currentMaxRp > 0 ? buckets.reduce((best, bucket) => (bucket.totalRp > best.totalRp ? bucket : best)) : null;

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

  const pointX = (index: number) => round1(CHART_PADDING_LEFT + ((index + 0.5) * plotWidth) / count);
  const pointY = (valueRp: number) =>
    maxTotalRp > 0 ? round1(baselineY - (Math.max(0, valueRp) / maxTotalRp) * PLOT_HEIGHT) : baselineY;
  const points = buckets.map((bucket, index) => ({
    bucket,
    x: pointX(index),
    y: pointY(bucket.totalRp),
  }));
  const previousPoints = previousBuckets.map((bucket, index) => ({
    bucket,
    x: pointX(index),
    y: pointY(bucket.totalRp),
  }));
  const pointRadius = count > 120 ? 2 : count > 31 ? 3 : 4;

  // One hover column per day. Each is its whole day slot, so the columns tile the plot edge to edge:
  // at least 48px wide while the range is short enough for that, narrower on a long range, but never
  // with a gap, and never overlapping a neighbour (which would point at the wrong day).
  const columnEdge = (index: number) => round1(CHART_PADDING_LEFT + (index * plotWidth) / count);
  const columns = buckets.map((bucket, index) => ({
    bucket,
    x: columnEdge(index),
    width: round1(columnEdge(index + 1) - columnEdge(index)),
    text: dayTooltipText(bucket, previousBuckets[index]),
  }));

  const rangeText = formatDateRange(from, to);
  const chartLabel =
    (bestBucket
      ? `${TITLE}. ${rangeText}. ${formatRupiah(totalRp)} in total. Best day: ${formatDayLabel(bestBucket.date)}, ${formatRupiah(bestBucket.totalRp)}.`
      : `${TITLE}. ${rangeText}. No paid orders in this range.`) +
    (comparing
      ? ` Previous period: ${formatDateRange(previous.from, previous.to)}, ${formatRupiah(previousTotalRp)} in total.`
      : '');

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

      <div ref={containerRef} className="relative mt-4">
        {comparing ? (
          <ul className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-meta text-[var(--color-text-secondary)]">
            <li className="inline-flex items-center gap-2">
              <span aria-hidden="true" className="h-0.5 w-5 bg-[var(--color-ink)]" />
              <span>{`This period (${rangeText})`}</span>
            </li>
            <li className="inline-flex items-center gap-2">
              <span
                aria-hidden="true"
                className="h-0.5 w-5"
                style={{
                  backgroundImage: `repeating-linear-gradient(to right, ${CHART_PREVIOUS_COLOR} 0 6px, transparent 6px 11px)`,
                }}
              />
              <span>{`Previous period (${formatDateRange(previous.from, previous.to)})`}</span>
            </li>
          </ul>
        ) : null}

        <div ref={chartBoxRef} className="overflow-x-auto">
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
            {comparing ? (
              <>
                <polyline
                  data-part="previous-line"
                  points={previousPoints.map((point) => `${point.x},${point.y}`).join(' ')}
                  fill="none"
                  stroke={CHART_PREVIOUS_COLOR}
                  strokeWidth="2"
                  strokeDasharray="6 5"
                  strokeLinejoin="round"
                />
                {previousPoints.map((point) => (
                  <circle
                    key={point.bucket.date}
                    data-part="previous-point"
                    cx={point.x}
                    cy={point.y}
                    r={pointRadius}
                    stroke={CHART_PREVIOUS_COLOR}
                    strokeWidth="2"
                    className="fill-[var(--color-surface)]"
                  />
                ))}
              </>
            ) : null}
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
            {comparing
              ? columns.map((column) => (
                  <g
                    key={column.bucket.date}
                    data-part="day-column"
                    className="group"
                    {...markProps(column.text)}
                  >
                    <rect
                      x={column.x}
                      y={0}
                      width={column.width}
                      height={chartHeight}
                      className="fill-transparent"
                    />
                    <line
                      x1={round1(column.x + column.width / 2)}
                      y1={CHART_PADDING_TOP}
                      x2={round1(column.x + column.width / 2)}
                      y2={baselineY}
                      strokeWidth="1.5"
                      className="stroke-transparent group-hover:stroke-[var(--color-border-input)] group-focus-visible:stroke-[var(--color-border-input)]"
                    />
                  </g>
                ))
              : null}
          </svg>
        </div>
        {tooltip}
      </div>

      <div id={tableId} className={showTable ? 'mt-4 overflow-x-auto' : 'sr-only'}>
        <table
          className={`w-full border-collapse text-left text-body ${comparing ? 'min-w-[620px]' : 'min-w-[420px]'}`}
        >
          <caption className="sr-only">Data table {TITLE}</caption>
          <thead>
            <tr className="border-b border-[var(--color-border-divider)] text-meta font-semibold text-[var(--color-text-secondary)]">
              <th scope="col" className="px-3 py-2.5">Date</th>
              <th scope="col" className="px-3 py-2.5 text-right">Orders</th>
              <th scope="col" className="px-3 py-2.5 text-right">Total paid</th>
              <th scope="col" className="px-3 py-2.5 text-right">Average paid per order</th>
              {comparing ? <th scope="col" className="px-3 py-2.5 text-right">Previous period</th> : null}
            </tr>
          </thead>
          <tbody>
            {buckets.map((bucket, index) => (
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
                {comparing ? (
                  <td className="px-3 py-2.5 text-right text-[var(--color-text-primary)] tabular-nums">
                    {previousBuckets[index]
                      ? `${formatDayLabel(previousBuckets[index].date)}: ${formatRupiah(previousBuckets[index].totalRp)}`
                      : '-'}
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </figure>
  );
}
