import { ArrowDown, ArrowUp } from '@phosphor-icons/react';
import { formatRupiah } from '../../lib/format';
import { CHART_PREVIOUS_COLOR } from './chartColors';
import { useChartTooltip } from './chartTooltip';
import { CHANGE_COLOR, chartChange } from './reportChange';
import { useMeasuredWidth } from './useMeasuredWidth';

export interface PairedBarRow {
  key: string;
  label: string;
  currentRp: number;
  /** The same row in the previous period; `null` when there is no previous period to compare with. */
  previousRp: number | null;
}

export interface PairedBarChartProps {
  /** Names the chart for screen readers, e.g. `Payment methods`. */
  ariaTitle: string;
  /** Rows in the order to draw them, e.g. largest first. */
  rows: PairedBarRow[];
  /** What the ink bar stands for, e.g. `22 Des - 28 Des`. */
  currentLabel: string;
  /** What the grey bar stands for, e.g. `15 Des - 21 Des`. */
  previousLabel: string;
  /** Shown instead of the chart when there are no rows. */
  emptyMessage?: string;
}

const EMPTY_MESSAGE = 'No sales in this date range.';

/** Each row is a comfortable target for a finger and for the pointer. */
const ROW_HEIGHT = 48;
const CURRENT_BAR_HEIGHT = 14;
const PREVIOUS_BAR_HEIGHT = 10;
const BAR_GAP = 3;
const BARS_TOP = Math.round(
  (ROW_HEIGHT - (CURRENT_BAR_HEIGHT + BAR_GAP + PREVIOUS_BAR_HEIGHT)) / 2,
);
const PREVIOUS_BARS_TOP = BARS_TOP + CURRENT_BAR_HEIGHT + BAR_GAP;
const ROW_CENTER = ROW_HEIGHT / 2;
/** Added to the centre of a line to get the baseline of 13px text on it. */
const TEXT_BASELINE_OFFSET = 4.5;

/** Narrower than this the chart scrolls sideways instead of squeezing its bars. */
const MIN_CHART_WIDTH = 520;
/** The width used until the card has been measured (and where nothing can measure it). */
const UNMEASURED_CHART_WIDTH = 720;

// Text cannot be measured before it is drawn, so column widths come from these per-character widths
// of the 13px font: regular for labels, bold for values.
const LABEL_CHAR_WIDTH = 7.4;
const VALUE_CHAR_WIDTH = 8;
const LABEL_PADDING = 16;
const MIN_LABEL_WIDTH = 72;
const MAX_LABEL_WIDTH = 200;
/** Between the end of a bar and its value. */
const VALUE_GAP = 8;
/** The arrow, then the signed text. */
const ICON_SIZE = 14;
const ICON_SLOT = 18;
const CHANGE_COLUMN_WIDTH = 88;
const MIN_BARS_WIDTH = 40;

function ellipsize(label: string, maxChars: number): string {
  return label.length > maxChars ? `${label.slice(0, Math.max(1, maxChars - 1)).trimEnd()}\u2026` : label;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function rowTooltipText(row: PairedBarRow, currentLabel: string, previousLabel: string): string {
  const lines = [row.label, `${currentLabel}: ${formatRupiah(row.currentRp)}`];
  if (row.previousRp !== null) {
    lines.push(`${previousLabel}: ${formatRupiah(row.previousRp)}`);
    const change = chartChange(row.currentRp, row.previousRp);
    if (change.text !== '-') lines.push(change.text);
  }
  return lines.join('\n');
}

/**
 * Two horizontal bars per row: the current period in ink on top, the previous one in grey below,
 * with the current value after the ink bar and the change in a column on the right. Both bars of all
 * rows share one scale.
 */
export function PairedBarChart(props: PairedBarChartProps) {
  if (props.rows.length === 0) {
    return (
      <p className="text-body text-[var(--color-text-secondary)]">
        {props.emptyMessage ?? EMPTY_MESSAGE}
      </p>
    );
  }
  return <Bars {...props} />;
}

function Bars({ ariaTitle, rows, currentLabel, previousLabel }: PairedBarChartProps) {
  const { ref: chartBoxRef, width: boxWidth } = useMeasuredWidth<HTMLDivElement>();
  const { containerRef, tooltip, markProps } = useChartTooltip<HTMLDivElement>();

  const chartWidth = Math.max(MIN_CHART_WIDTH, boxWidth || UNMEASURED_CHART_WIDTH);
  const chartHeight = rows.length * ROW_HEIGHT;

  const longestLabel = Math.max(...rows.map((row) => row.label.length));
  const labelWidth = Math.min(
    MAX_LABEL_WIDTH,
    Math.max(MIN_LABEL_WIDTH, Math.ceil(longestLabel * LABEL_CHAR_WIDTH) + LABEL_PADDING),
  );
  const maxLabelChars = Math.floor((labelWidth - LABEL_PADDING) / LABEL_CHAR_WIDTH);

  // The longest ink bar still has room for its value before the change column
  const longestValue = Math.max(...rows.map((row) => formatRupiah(row.currentRp).length));
  const valueRoom = Math.ceil(longestValue * VALUE_CHAR_WIDTH) + VALUE_GAP;
  const changeX = chartWidth - CHANGE_COLUMN_WIDTH;
  const barsWidth = Math.max(MIN_BARS_WIDTH, changeX - labelWidth - valueRoom - VALUE_GAP);

  const maxRp = Math.max(0, ...rows.flatMap((row) => [row.currentRp, row.previousRp ?? 0]));
  /** A value above 0 is at least 2px wide so it stays visible; 0 and below have no bar. */
  const barWidth = (valueRp: number) =>
    valueRp > 0 && maxRp > 0 ? Math.max(2, round1((valueRp / maxRp) * barsWidth)) : 0;

  const summary = rows
    .map(
      (row) =>
        `${row.label} ${formatRupiah(row.currentRp)}` +
        (row.previousRp !== null ? `, previous ${formatRupiah(row.previousRp)}` : ''),
    )
    .join('. ');

  return (
    <div ref={containerRef} className="relative">
      <ul className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-meta text-[var(--color-text-secondary)]">
        <li className="inline-flex items-center gap-1.5">
          <span aria-hidden="true" className="size-2.5 rounded-[3px] bg-[var(--color-ink)]" />
          <span>{currentLabel}</span>
        </li>
        <li className="inline-flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="size-2.5 rounded-[3px]"
            style={{ backgroundColor: CHART_PREVIOUS_COLOR }}
          />
          <span>{previousLabel}</span>
        </li>
      </ul>

      <div ref={chartBoxRef} className="overflow-x-auto">
        <svg
          role="img"
          aria-label={`${ariaTitle}. ${summary}.`}
          width={chartWidth}
          height={chartHeight}
          viewBox={`0 0 ${chartWidth} ${chartHeight}`}
          className="block max-w-none"
        >
          {rows.map((row, index) => {
            const change =
              row.previousRp === null ? null : chartChange(row.currentRp, row.previousRp);
            const currentWidth = barWidth(row.currentRp);
            return (
              <g
                key={row.key}
                transform={`translate(0 ${index * ROW_HEIGHT})`}
                className="group"
                {...markProps(rowTooltipText(row, currentLabel, previousLabel))}
              >
                <rect
                  data-part="row-hit"
                  width={chartWidth}
                  height={ROW_HEIGHT}
                  rx={8}
                  className="fill-transparent group-hover:fill-[var(--color-surface-subtle)]"
                />
                <text
                  data-part="label"
                  x={0}
                  y={ROW_CENTER + TEXT_BASELINE_OFFSET}
                  className="fill-[var(--color-text-primary)]"
                  fontSize="13"
                >
                  {ellipsize(row.label, maxLabelChars)}
                </text>
                <rect
                  data-part="current-bar"
                  x={labelWidth}
                  y={BARS_TOP}
                  width={currentWidth}
                  height={CURRENT_BAR_HEIGHT}
                  rx={4}
                  className="fill-[var(--color-ink)]"
                />
                {row.previousRp !== null ? (
                  <rect
                    data-part="previous-bar"
                    x={labelWidth}
                    y={PREVIOUS_BARS_TOP}
                    width={barWidth(row.previousRp)}
                    height={PREVIOUS_BAR_HEIGHT}
                    rx={3}
                    fill={CHART_PREVIOUS_COLOR}
                  />
                ) : null}
                <text
                  data-part="value"
                  x={labelWidth + currentWidth + VALUE_GAP}
                  y={BARS_TOP + CURRENT_BAR_HEIGHT / 2 + TEXT_BASELINE_OFFSET}
                  className="fill-[var(--color-text-primary)]"
                  fontSize="13"
                  fontWeight="700"
                >
                  {formatRupiah(row.currentRp)}
                </text>
                {change ? (
                  <g data-part="change" className={CHANGE_COLOR[change.kind]}>
                    {change.kind === 'up' ? (
                      <ArrowUp
                        x={changeX}
                        y={ROW_CENTER - ICON_SIZE / 2}
                        size={ICON_SIZE}
                        weight="bold"
                        aria-hidden="true"
                      />
                    ) : null}
                    {change.kind === 'down' ? (
                      <ArrowDown
                        x={changeX}
                        y={ROW_CENTER - ICON_SIZE / 2}
                        size={ICON_SIZE}
                        weight="bold"
                        aria-hidden="true"
                      />
                    ) : null}
                    <text
                      x={changeX + ICON_SLOT}
                      y={ROW_CENTER + TEXT_BASELINE_OFFSET}
                      className="fill-current"
                      fontSize="13"
                      fontWeight="600"
                    >
                      {change.text}
                    </text>
                  </g>
                ) : null}
              </g>
            );
          })}
        </svg>
      </div>
      {tooltip}
    </div>
  );
}
