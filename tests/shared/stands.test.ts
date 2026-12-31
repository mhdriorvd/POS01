import { describe, expect, it } from 'vitest';
import {
  DEFAULT_STAND_COUNT,
  MAX_STAND_COUNT,
  MIN_STAND_COUNT,
  STAND_COUNT_MESSAGE,
  standLabel,
  standLabelSql,
} from '../../src/shared/stands';

describe('number stands helper', () => {
  it('exposes the stand count limits and the default', () => {
    expect(MIN_STAND_COUNT).toBe(1);
    expect(MAX_STAND_COUNT).toBe(99);
    expect(DEFAULT_STAND_COUNT).toBe(30);
  });

  it('words the stand count error once, for the server and the settings form', () => {
    expect(STAND_COUNT_MESSAGE).toBe('Number stands must be a whole number from 1 to 99.');
  });

  it('labels a stand number as "Stand N"', () => {
    expect(standLabel(12)).toBe('Stand 12');
    expect(standLabel(1)).toBe('Stand 1');
  });

  it('builds the SQL expression that labels a stand on an order alias', () => {
    expect(standLabelSql('o')).toBe(
      "CASE WHEN o.stand_number IS NOT NULL THEN 'Stand ' || o.stand_number END",
    );
    expect(standLabelSql('ord')).toBe(
      "CASE WHEN ord.stand_number IS NOT NULL THEN 'Stand ' || ord.stand_number END",
    );
  });
});
