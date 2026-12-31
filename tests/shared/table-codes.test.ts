import { describe, expect, it } from 'vitest';
import {
  formatTableCode,
  nextTableCodeNumber,
  suggestTableCodePrefix,
  tableCodeNumber,
} from '../../src/shared/tableCodes';

describe('table code prefix from the area name', () => {
  it('takes three letters from one word', () => {
    expect(suggestTableCodePrefix('Indoor', [])).toBe('IND');
    expect(suggestTableCodePrefix('Teras', [])).toBe('TER');
    expect(suggestTableCodePrefix('Outdoor', [])).toBe('OUT');
  });

  it('drops digits, marks and accents, and ignores letter case', () => {
    expect(suggestTableCodePrefix('Lantai 2', [])).toBe('LAN');
    expect(suggestTableCodePrefix('  lantai-3  ', [])).toBe('LAN');
    expect(suggestTableCodePrefix('Cafe\u0301 Bar', [])).toBe('CAB');
    expect(suggestTableCodePrefix('\u00c9tage', [])).toBe('ETA');
  });

  it('leaves one letter for each later word', () => {
    expect(suggestTableCodePrefix('Teras Atas', [])).toBe('TEA');
    expect(suggestTableCodePrefix('Area VIP Lantai', [])).toBe('AVL');
    expect(suggestTableCodePrefix('Ruang Rapat Besar Lantai', [])).toBe('RRB');
  });

  it('pads a short name with X', () => {
    expect(suggestTableCodePrefix('Lt', [])).toBe('LTX');
    expect(suggestTableCodePrefix('A', [])).toBe('AXX');
    expect(suggestTableCodePrefix('A B', [])).toBe('ABX');
  });

  it('uses TBL when the name has no letters', () => {
    expect(suggestTableCodePrefix('', [])).toBe('TBL');
    expect(suggestTableCodePrefix('2', [])).toBe('TBL');
    expect(suggestTableCodePrefix('- 12 -', [])).toBe('TBL');
  });

  it('changes the last letter when the prefix is taken, then the one before it', () => {
    expect(suggestTableCodePrefix('Indoor', ['IND'])).toBe('INA');
    expect(suggestTableCodePrefix('Indoor', ['IND', 'INA'])).toBe('INB');
    expect(suggestTableCodePrefix('Terang', ['TER'])).toBe('TEA');
    // A taken list is read in any letter case, and with stray spaces.
    expect(suggestTableCodePrefix('Indoor', [' ind '])).toBe('INA');

    const everyLastLetter = Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ', (letter) => `IN${letter}`);
    expect(suggestTableCodePrefix('Indoor', ['IND', ...everyLastLetter])).toBe('IAD');
  });

  it('always gives three letters A to Z, even when nearly every prefix is taken', () => {
    const taken = new Set<string>();
    for (let i = 0; i < 300; i += 1) {
      const prefix = suggestTableCodePrefix('Indoor', taken);
      expect(prefix).toMatch(/^[A-Z]{3}$/);
      expect(taken.has(prefix)).toBe(false);
      taken.add(prefix);
    }
    expect(taken.size).toBe(300);
  });
});

describe('table code format', () => {
  it('joins the prefix and a two digit number with a hyphen', () => {
    expect(formatTableCode('IND', 1)).toBe('IND-01');
    expect(formatTableCode('IND', 9)).toBe('IND-09');
    expect(formatTableCode('TER', 10)).toBe('TER-10');
    expect(formatTableCode('IND', 99)).toBe('IND-99');
  });

  it('keeps counting past 99 with as many digits as the number needs', () => {
    expect(formatTableCode('IND', 100)).toBe('IND-100');
    expect(formatTableCode('IND', 1234)).toBe('IND-1234');
  });

  it('reads the number back from a code of that prefix', () => {
    expect(tableCodeNumber('IND-01', 'IND')).toBe(1);
    expect(tableCodeNumber('IND-17', 'IND')).toBe(17);
    expect(tableCodeNumber('IND-100', 'IND')).toBe(100);
    expect(tableCodeNumber('ind-05', 'IND')).toBe(5);
    expect(tableCodeNumber('TER-02', 'IND')).toBeNull();
    expect(tableCodeNumber('INDX-02', 'IND')).toBeNull();
    expect(tableCodeNumber('IND-', 'IND')).toBeNull();
    expect(tableCodeNumber('IND-1a', 'IND')).toBeNull();
    expect(tableCodeNumber('a01', 'IND')).toBeNull();
  });

  it('numbers a new table after the highest number ever used with the prefix', () => {
    expect(nextTableCodeNumber('IND', [])).toBe(1);
    expect(nextTableCodeNumber('IND', ['IND-01', 'IND-02'])).toBe(3);
    // Gaps are not filled: IND-02 may have been deleted.
    expect(nextTableCodeNumber('IND', ['IND-01', 'IND-03'])).toBe(4);
    // Other prefixes and old codes do not count.
    expect(nextTableCodeNumber('IND', ['TER-09', 'a01', 'meja-5', 'IND-02'])).toBe(3);
    expect(nextTableCodeNumber('IND', ['IND-99'])).toBe(100);
    expect(nextTableCodeNumber('IND', ['IND-100'])).toBe(101);
  });
});
