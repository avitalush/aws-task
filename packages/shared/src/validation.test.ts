import { describe, expect, it } from 'vitest';
import { isEmptyLine, parseHeader, validateRow } from './validation.js';
import type { HeaderColumns, RowErrorCode } from './validation.js';

const RATES = { USD: 3.7, EUR: 4.0 };
const HEADER = ['date', 'description', 'category', 'amount', 'currency'];

function columnsOf(fields: string[]): HeaderColumns {
  const result = parseHeader(fields);
  if (!result.ok) throw new Error('bad test header');
  return result.columns;
}

const columns = columnsOf(HEADER);

describe('validateRow: rejected rows', () => {
  const cases: [string, string[], RowErrorCode][] = [
    ['month 13', ['2026-13-01', 'Lunch', 'Food', '10', 'ILS'], 'INVALID_DATE'],
    ['DD/MM/YYYY', ['15/11/2026', 'Lunch', 'Food', '10', 'ILS'], 'INVALID_DATE'],
    ['30 February', ['2026-02-30', 'Lunch', 'Food', '10', 'ILS'], 'INVALID_DATE'],
    ['29 February, not a leap year', ['2026-02-29', 'Lunch', 'Food', '10', 'ILS'], 'INVALID_DATE'],
    ['empty date', ['', 'Lunch', 'Food', '10', 'ILS'], 'INVALID_DATE'],
    ['GBP', ['2026-11-01', 'Lunch', 'Food', '10', 'GBP'], 'UNSUPPORTED_CURRENCY'],
    ['empty currency', ['2026-11-01', 'Lunch', 'Food', '10', ''], 'UNSUPPORTED_CURRENCY'],
    ['3 decimals', ['2026-11-01', 'Lunch', 'Food', '99.999', 'ILS'], 'INVALID_AMOUNT'],
    ['not a number', ['2026-11-01', 'Lunch', 'Food', 'abc', 'ILS'], 'INVALID_AMOUNT'],
    ['misplaced thousands separator', ['2026-11-01', 'Lunch', 'Food', '1,20', 'ILS'], 'INVALID_AMOUNT'],
    ['empty amount', ['2026-11-01', 'Lunch', 'Food', '', 'ILS'], 'INVALID_AMOUNT'],
    ['too few columns', ['2026-11-01', 'Lunch', 'Food', '10'], 'WRONG_COLUMN_COUNT'],
    ['too many columns', ['2026-11-01', 'Lunch', 'Food', '10', 'ILS', 'x'], 'WRONG_COLUMN_COUNT'],
  ];

  it.each(cases)('%s', (_name, fields, code) => {
    expect(validateRow(fields, 7, columns, RATES)).toEqual({ ok: false, line: 7, code });
  });
});

describe('validateRow: accepted rows', () => {
  const cases: [string, string[], Partial<{ amountMinor: number; currency: string; category: string }>][] = [
    ['thousands separator', ['2026-11-01', 'Flight', 'Travel', '1,200.50', 'ILS'], { amountMinor: 120050 }],
    ['one decimal', ['2026-11-01', 'Taxi', 'Travel', '12.5', 'ILS'], { amountMinor: 1250 }],
    ['no decimals', ['2026-11-01', 'Taxi', 'Travel', '12', 'ILS'], { amountMinor: 1200 }],
    ['lower-case currency', ['2026-11-01', 'Taxi', 'Travel', '10', 'ils'], { currency: 'ILS' }],
    ['trimmed category', ['2026-11-01', 'Taxi', ' Taxi ', '10', 'USD'], { category: 'Taxi', currency: 'USD' }],
    ['lower-case category', ['2026-11-01', 'Train', 'travel', '10', 'EUR'], { category: 'Travel' }],
    ['29 February, leap year', ['2024-02-29', 'Taxi', 'Travel', '10', 'ILS'], { amountMinor: 1000 }],
    ['refund', ['2026-11-01', 'Refund', 'Travel', '-12.00', 'ILS'], { amountMinor: -1200 }],
    ['negative zero', ['2026-11-01', 'Zero', 'Travel', '-0.00', 'ILS'], { amountMinor: 0 }],
    ['empty category', ['2026-11-01', 'Misc', '', '10', 'ILS'], { category: 'Uncategorized' }],
  ];

  it.each(cases)('%s', (_name, fields, expected) => {
    const result = validateRow(fields, 2, columns, RATES);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.row).toMatchObject(expected);
  });

  it('accepts identical rows (duplicates are not an error)', () => {
    const fields = ['2026-11-01', 'Lunch', 'Food', '10', 'ILS'];
    expect(validateRow(fields, 2, columns, RATES).ok).toBe(true);
    expect(validateRow(fields, 3, columns, RATES).ok).toBe(true);
  });

  it('respects column order from the header', () => {
    const reordered = columnsOf(['Currency', 'Amount', 'Category', 'Description', 'Date']);
    const result = validateRow(['usd', '5.25', 'food', 'Lunch', '2026-11-01'], 2, reordered, RATES);
    expect(result).toEqual({
      ok: true,
      row: { date: '2026-11-01', description: 'Lunch', category: 'Food', amountMinor: 525, currency: 'USD' },
    });
  });
});

describe('parseHeader', () => {
  it('tolerates BOM, case and spaces', () => {
    const result = parseHeader(['\uFEFFDate', ' Description ', 'CATEGORY', 'amount', ' Currency']);
    expect(result).toEqual({
      ok: true,
      columns: { count: 5, index: { date: 0, description: 1, category: 2, amount: 3, currency: 4 } },
    });
  });

  it('reports missing columns', () => {
    expect(parseHeader(['date', 'description', 'amount'])).toEqual({
      ok: false,
      code: 'MISSING_COLUMNS',
      missing: ['category', 'currency'],
    });
  });

  it('allows extra columns', () => {
    expect(parseHeader([...HEADER, 'notes']).ok).toBe(true);
  });
});

describe('isEmptyLine', () => {
  it.each([
    [[''], true],
    [['', '  ', ''], true],
    [['2026-11-01', '', '', '', ''], false],
  ])('%j -> %s', (fields, expected) => {
    expect(isEmptyLine(fields)).toBe(expected);
  });
});
