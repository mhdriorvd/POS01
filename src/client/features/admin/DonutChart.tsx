import { ArrowDown, ArrowUp } from '@phosphor-icons/react';
import { formatRupiah } from '../../lib/format';
import { useChartTooltip } from './chartTooltip';
import { CHANGE_COLOR, chartChange, formatShare } from './reportChange';

export interface DonutSlice {
  key: string;
  label: string;
  /** Money in this slice. A slice of 0 or less keeps its legend row but has no arc. */
  valueRp: number;
  /** The same slice in the previous period; a slice with none counts as 0 there. */
  previousRp?: number;
  /** A colour token, e.g. one of `CHART_SERIES_COLORS`. */
  color: string;
}

export interface DonutChartProps {
  /** Names the chart for screen readers, e.g. `Sales by order type`. */
  ariaTitle: string;
  /** The small line above the total in the middle of the ring. */
  centerLabel: string;
  slices: DonutSlice[];
  /** Adds the `vs previous period` column to the legend. */
  showPrevious: boolean;
  /**
   * Puts the legend under the ring at every width. For a card too narrow to hold the ring and the
   * legend side by side, where the wrap would otherwise leave the legend squeezed beside the ring.
   */
  stacked?: boolean;
}

const EMPTY_MESSAGE = 'No sales in this date range.';

const SIZE = 180;
const CENTER = SIZE / 2;
/** The ring is 24px wide and leaves 2px around it for the surface line. */
const OUTER_RADIUS = 88;
const INNER_RADIUS = 64;
const FULL_TURN = Math.PI * 2;
/** The first slice starts at 12 o'clock. */
const START_ANGLE = -Math.PI / 2;

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function pointAt(angle: number, radius: number): string {
  return `${round2(CENTER + radius * Math.cos(angle))} ${round2(CENTER + radius * Math.sin(angle))}`;
}

/** One ring segment between two angles, as an outer arc out and an inner arc back. */
function segmentPath(start: number, end: number): string {
  if (end - start >= FULL_TURN - 1e-6) {
    // One slice takes the whole ring; a single arc cannot start and end on the same point, so the
    // ring is two circles of two half arcs each, and even-odd filling leaves the middle open
    const circle = (radius: number, sweep: 0 | 1) =>
      `M${CENTER + radius} ${CENTER}A${radius} ${radius} 0 1 ${sweep} ${CENTER - radius} ${CENTER}` +
      `A${radius} ${radius} 0 1 ${sweep} ${CENTER + radius} ${CENTER}Z`;
    return circle(OUTER_RADIUS, 1) + circle(INNER_RADIUS, 0);
  }
  const large = end - start > Math.PI ? 1 : 0;
  return (
    `M${pointAt(start, OUTER_RADIUS)}A${OUTER_RADIUS} ${OUTER_RADIUS} 0 ${large} 1 ${pointAt(end, OUTER_RADIUS)}` +
    `L${pointAt(end, INNER_RADIUS)}A${INNER_RADIUS} ${INNER_RADIUS} 0 ${large} 0 ${pointAt(start, INNER_RADIUS)}Z`
  );
}

/** The middle of the ring is 128px across, so a long total is set a size smaller. */
function totalFontSize(text: string): number {
  return text.length > 11 ? 14 : 16;
}

export function ChangeText({ current, previous }: { current: number; previous: number }) {
  const change = chartChange(current, previous);
  return (
    <span
      className={`inline-flex items-center justify-end gap-1 font-semibold ${CHANGE_COLOR[change.kind]}`}
    >
      {change.kind === 'up' ? <ArrowUp size={14} weight="bold" aria-hidden="true" /> : null}
      {change.kind === 'down' ? <ArrowDown size={14} weight="bold" aria-hidden="true" /> : null}
      <span>{change.text}</span>
    </span>
  );
}

const HEADER_CLASS = 'px-2 py-2 text-right font-semibold';

/**
 * A ring of shares with the total in the middle and a legend table beside it. The table carries the
 * numbers, so the colours never stand alone. Shares are of the positive amounts only, so a slice with
 * a net refund does not shrink the others.
 */
export function DonutChart({
  ariaTitle,
  centerLabel,
  slices,
  showPrevious,
  stacked = false,
}: DonutChartProps) {
  const { containerRef, tooltip, markProps } = useChartTooltip<HTMLDivElement>();

  const totalRp = slices.reduce((sum, slice) => sum + Math.max(0, slice.valueRp), 0);
  if (!(totalRp > 0)) {
    return <p className="text-body text-[var(--color-text-secondary)]">{EMPTY_MESSAGE}</p>;
  }

  const totalText = formatRupiah(totalRp);
  let angle = START_ANGLE;
  const segments = slices.flatMap((slice) => {
    if (!(slice.valueRp > 0)) return [];
    const sweep = (slice.valueRp / totalRp) * FULL_TURN;
    const segment = { slice, path: segmentPath(angle, angle + sweep) };
    angle += sweep;
    return [segment];
  });

  return (
    <div
      ref={containerRef}
      className={
        stacked
          ? 'relative flex flex-col items-center gap-5'
          : 'relative flex flex-wrap items-center gap-5'
      }
    >
      <svg
        role="img"
        aria-label={`${ariaTitle}. ${totalText} in total.`}
        width={SIZE}
        height={SIZE}
        viewBox={`0 0 ${SIZE} ${SIZE}`}
        className="block shrink-0"
      >
        {segments.map(({ slice, path }) => (
          <path
            key={slice.key}
            d={path}
            fill={slice.color}
            fillRule="evenodd"
            strokeWidth="2"
            strokeLinejoin="round"
            className="stroke-[var(--color-surface)]"
            {...markProps(
              `${slice.label}: ${formatRupiah(slice.valueRp)} (${formatShare(slice.valueRp, totalRp)})`,
            )}
          />
        ))}
        <text
          x={CENTER}
          y={CENTER - 6}
          textAnchor="middle"
          className="fill-[var(--color-text-secondary)]"
          fontSize="13"
        >
          {centerLabel}
        </text>
        <text
          x={CENTER}
          y={CENTER + 16}
          textAnchor="middle"
          className="fill-[var(--color-text-primary)]"
          fontSize={totalFontSize(totalText)}
          fontWeight="800"
        >
          {totalText}
        </text>
      </svg>

      {/* The table scrolls inside its own box when the card is narrower than its columns (a phone, or
          a tablet without the sidebar), so it never pushes past the card or the page */}
      <div
        className={
          stacked ? 'w-full overflow-x-auto' : 'min-w-[16rem] flex-1 overflow-x-auto'
        }
      >
        <table className="w-full border-collapse text-left text-meta tabular-nums">
          <caption className="sr-only">{ariaTitle}</caption>
          <thead>
            <tr className="border-b border-[var(--color-border-divider)] text-[var(--color-text-secondary)]">
              <th scope="col" className="px-2 py-2 font-semibold">
                <span className="sr-only">Name</span>
              </th>
              <th scope="col" className={HEADER_CLASS}>Amount</th>
              <th scope="col" className={HEADER_CLASS}>Share of sales</th>
              {showPrevious ? (
                <th scope="col" className={HEADER_CLASS}>vs previous period</th>
              ) : null}
            </tr>
          </thead>
          <tbody>
            {slices.map((slice) => (
              <tr
                key={slice.key}
                className="border-b border-[var(--color-border-divider)] last:border-b-0"
              >
                <td className="px-2 py-2.5 font-semibold text-[var(--color-text-primary)]">
                  <span className="inline-flex items-center gap-2">
                    <span
                      aria-hidden="true"
                      className="size-2.5 shrink-0 rounded-[3px]"
                      style={{ backgroundColor: slice.color }}
                    />
                    <span>{slice.label}</span>
                  </span>
                </td>
                <td className="px-2 py-2.5 text-right text-[var(--color-text-primary)]">
                  {formatRupiah(slice.valueRp)}
                </td>
                <td className="px-2 py-2.5 text-right text-[var(--color-text-primary)]">
                  {slice.valueRp > 0 ? formatShare(slice.valueRp, totalRp) : '-'}
                </td>
                {showPrevious ? (
                  <td className="px-2 py-2.5 text-right">
                    <ChangeText current={slice.valueRp} previous={slice.previousRp ?? 0} />
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {tooltip}
    </div>
  );
}
