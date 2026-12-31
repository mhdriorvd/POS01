/**
 * Number stands: a dine-in order at the cashier carries a stand number (the numbered card the
 * customer takes to a seat) instead of a table from the Tables list. The outlet owns how many
 * numbers exist (1..stand_count); the number lives on the order as orders.stand_number.
 */

/** The fewest numbers an outlet can have. */
export const MIN_STAND_COUNT = 1;
/** The most numbers an outlet can have; also the column CHECK limit for orders.stand_number. */
export const MAX_STAND_COUNT = 99;
/** How many numbers a new outlet starts with. */
export const DEFAULT_STAND_COUNT = 30;
/** The one error text for a stand count outside the limits; the server and the settings form both show it. */
export const STAND_COUNT_MESSAGE = `Number stands must be a whole number from ${MIN_STAND_COUNT} to ${MAX_STAND_COUNT}.`;

/** How a stand number reads on screen, receipts and tickets, for example "Stand 12". */
export function standLabel(n: number): string {
  return `Stand ${n}`;
}

/**
 * The same label as a SQL expression for an orders row, so reports and lists can read it in a query.
 * orderAlias is a trusted table alias from the calling query (never user input); NULL when the order
 * has no stand number.
 */
export function standLabelSql(orderAlias: string): string {
  return `CASE WHEN ${orderAlias}.stand_number IS NOT NULL THEN 'Stand ' || ${orderAlias}.stand_number END`;
}
