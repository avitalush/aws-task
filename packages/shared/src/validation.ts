// Pure CSV row validation. DESIGN.md section 5. No I/O, no logging.

export const REQUIRED_COLUMNS = ['date', 'description', 'category', 'amount', 'currency'] as const;

export type ColumnName = (typeof REQUIRED_COLUMNS)[number];

export type RowErrorCode =
  | 'INVALID_DATE'
  | 'UNSUPPORTED_CURRENCY'
  | 'INVALID_AMOUNT'
  | 'WRONG_COLUMN_COUNT';

export interface HeaderColumns {
  /** Number of columns in the header; every row must have the same number. */
  count: number;
  index: Record<ColumnName, number>;
}

export type HeaderResult =
  | { ok: true; columns: HeaderColumns }
  | { ok: false; code: 'MISSING_COLUMNS'; missing: ColumnName[] };

export interface ValidRow {
  date: string;
  description: string;
  category: string;
  /** Integer minor units (agorot / cents) in the row's own currency. May be negative (refund). */
  amountMinor: number;
  currency: string;
}

export type RowResult =
  | { ok: true; row: ValidRow }
  | { ok: false; line: number; code: RowErrorCode };

export const BASE_CURRENCY = 'ILS';
export const UNCATEGORIZED = 'Uncategorized';

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
// Optional minus, digits (optionally with thousands separators), up to 2 decimals.
const AMOUNT = /^(-)?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?$/;

export function parseHeader(fields: string[]): HeaderResult {
  const names = fields.map((f, i) => {
    const name = i === 0 ? f.replace(/^\uFEFF/, '') : f;
    return name.trim().toLowerCase();
  });
  const index = {} as Record<ColumnName, number>;
  const missing: ColumnName[] = [];
  for (const column of REQUIRED_COLUMNS) {
    const position = names.indexOf(column);
    if (position === -1) missing.push(column);
    else index[column] = position;
  }
  if (missing.length > 0) return { ok: false, code: 'MISSING_COLUMNS', missing };
  return { ok: true, columns: { count: fields.length, index } };
}

export function isEmptyLine(fields: string[]): boolean {
  return fields.every((f) => f.trim() === '');
}

/** Returns the date unchanged if it is a real ISO calendar date, otherwise null. */
function parseDate(value: string): string | null {
  const match = ISO_DATE.exec(value);
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  const real =
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  return real ? value : null;
}

/** Returns integer minor units, or null if the amount is invalid. No floats are used. */
function parseAmountMinor(value: string): number | null {
  const match = AMOUNT.exec(value);
  if (!match) return null;
  const [, sign, whole = '', fraction = ''] = match;
  const minor = Number(whole.replaceAll(',', '') + fraction.padEnd(2, '0'));
  if (!Number.isSafeInteger(minor)) return null;
  if (minor === 0) return 0; // avoid -0
  return sign ? -minor : minor;
}

function normalizeCategory(value: string): string {
  const category = value.trim().toLowerCase();
  if (category === '') return UNCATEGORIZED;
  return category.charAt(0).toUpperCase() + category.slice(1);
}

/**
 * Validates one non-empty row. `line` is the 1-based line number in the file (header is line 1).
 * `rates` maps foreign currency codes to ILS; ILS itself needs no rate.
 */
export function validateRow(
  fields: string[],
  line: number,
  columns: HeaderColumns,
  rates: Readonly<Record<string, number>>,
): RowResult {
  const reject = (code: RowErrorCode): RowResult => ({ ok: false, line, code });

  if (fields.length !== columns.count) return reject('WRONG_COLUMN_COUNT');

  const get = (name: ColumnName) => (fields[columns.index[name]] ?? '').trim();

  const date = parseDate(get('date'));
  if (date === null) return reject('INVALID_DATE');

  const amountMinor = parseAmountMinor(get('amount'));
  if (amountMinor === null) return reject('INVALID_AMOUNT');

  const currency = get('currency').toUpperCase();
  const supported = currency === BASE_CURRENCY || Object.hasOwn(rates, currency);
  if (!supported) return reject('UNSUPPORTED_CURRENCY');

  return {
    ok: true,
    row: {
      date,
      description: get('description'),
      category: normalizeCategory(get('category')),
      amountMinor,
      currency,
    },
  };
}
