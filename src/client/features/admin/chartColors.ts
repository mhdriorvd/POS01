// Colour tokens for the report charts (defined in styles/tokens.css). Components take their colours
// from here, so a chart never holds a raw hex and a series keeps the same colour in every chart.

/** The categorical slots, in fixed order: the first series takes slot 1, the second slot 2, and so on. */
export const CHART_SERIES_COLORS: readonly string[] = [
  'var(--color-chart-1)',
  'var(--color-chart-2)',
  'var(--color-chart-3)',
  'var(--color-chart-4)',
  'var(--color-chart-5)',
  'var(--color-chart-6)',
];

/** The previous period in a comparison; "this period" uses `--color-ink`. */
export const CHART_PREVIOUS_COLOR = 'var(--color-chart-previous)';

/** The grouped remainder ("Other") when a chart folds the smallest series together. */
export const CHART_OTHER_COLOR = 'var(--color-chart-other)';
