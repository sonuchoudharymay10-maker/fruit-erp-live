import { Prisma } from '@prisma/client';
import Decimal from 'decimal.js';
import { env } from './env';

Decimal.set({ rounding: Decimal.ROUND_HALF_UP, precision: 28 });

export const DAY_MS = 24 * 60 * 60 * 1000;
export const EPSILON = new Decimal('0.0005');

export class ApiError extends Error {
  status: number;
  code?: string;
  details?: unknown;

  constructor(status: number, message: string, code?: string, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function dec(value: Prisma.Decimal | number | string | null | undefined): Decimal {
  if (value === null || value === undefined) return new Decimal(0);
  return new Decimal(value.toString());
}

export function roundInt(value: Decimal | number | string): number {
  return dec(value).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber();
}

export function round3(value: Decimal | number | string): Decimal {
  return dec(value).toDecimalPlaces(3, Decimal.ROUND_HALF_UP);
}

export function round6(value: Decimal | number | string): Decimal {
  return dec(value).toDecimalPlaces(6, Decimal.ROUND_HALF_UP);
}

export function num(value: Prisma.Decimal | number | string | null | undefined): number {
  if (value === null || value === undefined) return 0;
  return Number(value.toString());
}

/** Business calendar date (YYYY-MM-DD) in the configured timezone. */
export function businessToday(): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: env.timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const get = (type: string) => parts.find((p) => p.type === type)?.value || '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export function isDateString(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime())) return false;
  return d.toISOString().slice(0, 10) === value;
}

/** Calendar dates are stored at UTC midnight so a business date never shifts. */
export function d(value: string): Date {
  if (!isDateString(value)) throw new ApiError(400, `Invalid date: ${value}. Use YYYY-MM-DD.`);
  return new Date(`${value}T00:00:00.000Z`);
}

export function ds(value: Date | string): string {
  if (typeof value === 'string') return value.slice(0, 10);
  return value.toISOString().slice(0, 10);
}

export function addDays(value: string, days: number): string {
  const dt = new Date(`${value}T00:00:00.000Z`);
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

export function startOfMonth(value: string): string {
  return `${value.slice(0, 7)}-01`;
}

export function startOfWeek(value: string): string {
  // Monday as the first day of the week.
  const dt = new Date(`${value}T00:00:00.000Z`);
  const day = dt.getUTCDay(); // 0 = Sunday
  const diff = day === 0 ? -6 : 1 - day;
  dt.setUTCDate(dt.getUTCDate() + diff);
  return dt.toISOString().slice(0, 10);
}

export function startOfYear(value: string): string {
  return `${value.slice(0, 4)}-01-01`;
}

export interface DateRange {
  from: string;
  to: string;
  fromDate: Date;
  toDate: Date;
}

export function makeRange(from: string, to: string): DateRange {
  if (!isDateString(from) || !isDateString(to)) {
    throw new ApiError(400, 'Invalid date range. Use YYYY-MM-DD.');
  }
  if (from > to) throw new ApiError(400, 'The start date must be before the end date.');
  return { from, to, fromDate: d(from), toDate: d(to) };
}

export function resolveRange(query: Record<string, unknown>, fallback = 'month'): DateRange {
  const today = businessToday();
  const fromRaw = query.from;
  const toRaw = query.to;

  if (fromRaw || toRaw) {
    const from = typeof fromRaw === 'string' && isDateString(fromRaw) ? fromRaw : today;
    const to = typeof toRaw === 'string' && isDateString(toRaw) ? toRaw : today;
    return makeRange(from, to);
  }

  const preset = String(query.preset || fallback);
  switch (preset) {
    case 'today':
      return makeRange(today, today);
    case 'yesterday': {
      const y = addDays(today, -1);
      return makeRange(y, y);
    }
    case 'week':
      return makeRange(startOfWeek(today), today);
    case 'month':
      return makeRange(startOfMonth(today), today);
    case 'year':
      return makeRange(startOfYear(today), today);
    case 'last30':
      return makeRange(addDays(today, -29), today);
    case 'all':
      return makeRange('2000-01-01', today);
    default:
      return makeRange(startOfMonth(today), today);
  }
}

export function rangeFilter(range: DateRange): { gte: Date; lte: Date } {
  return { gte: range.fromDate, lte: new Date(range.toDate.getTime() + DAY_MS - 1) };
}

export function fyLabel(date: Date): string {
  const y = date.getUTCFullYear();
  const m = date.getUTCMonth();
  const start = m >= 3 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

export function monthKey(value: string): string {
  return value.slice(0, 7);
}

export function isValidTime(value: unknown): value is string {
  return typeof value === 'string' && /^\d{2}:\d{2}$/.test(value);
}

/** Convert a quantity represented in a purchase/sale unit to KG, only when a verified conversion exists. */
export function unitWeightFromConversion(
  unit: string,
  quantity: number,
  conversions: { unit: string; kgPerUnit: Prisma.Decimal | number; verified: boolean }[],
): number | null {
  if (unit === 'KG') return quantity;
  const conversion = conversions.find((c) => c.unit === unit && c.verified);
  if (!conversion) return null;
  return dec(quantity).mul(dec(conversion.kgPerUnit)).toDecimalPlaces(3, Decimal.ROUND_HALF_UP).toNumber();
}

export function groupSum<T>(items: T[], key: (item: T) => string, value: (item: T) => number): Map<string, number> {
  const map = new Map<string, number>();
  for (const item of items) {
    const k = key(item);
    map.set(k, (map.get(k) || 0) + value(item));
  }
  return map;
}

export function roundPct(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Splits an integer amount proportionally to integer weights using the largest-remainder method.
 * The returned integers always add up to exactly `total`.
 */
export function allocateProportional(total: number, weights: number[]): number[] {
  if (weights.length === 0) return [];
  if (total === 0) return weights.map(() => 0);
  const totalWeight = weights.reduce((a, b) => a + b, 0);
  if (totalWeight <= 0) throw new ApiError(400, 'Cannot allocate an amount across zero values.');
  const parts = weights.map((weight, index) => {
    const exact = new Decimal(total).mul(weight).div(totalWeight);
    const base = exact.floor().toNumber();
    return { index, base, remainder: exact.minus(base).toNumber() };
  });
  let left = total - parts.reduce((a, p) => a + p.base, 0);
  const order = [...parts].sort((a, b) => b.remainder - a.remainder || a.index - b.index);
  for (let i = 0; i < order.length && left > 0; i += 1) {
    order[i].base += 1;
    left -= 1;
  }
  const result = new Array<number>(weights.length).fill(0);
  for (const part of parts) result[part.index] = part.base;
  return result;
}

export function asyncHandler(
  fn: (req: import('express').Request, res: import('express').Response, next: import('express').NextFunction) => Promise<unknown>,
) {
  return (req: import('express').Request, res: import('express').Response, next: import('express').NextFunction) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

export const ROLE_LABELS: Record<string, string> = {
  OWNER: 'Owner / Admin',
  BILLING: 'Billing Staff',
  STOCK: 'Stock Manager',
  COLLECTION: 'Collection Staff',
  ACCOUNTANT: 'Accountant',
};

export const UNIT_LABELS: Record<string, string> = {
  KG: 'KG',
  PETI: 'Peti',
  BOX: 'Box',
  PIECE: 'Piece',
};

export const METHOD_LABELS: Record<string, string> = {
  CASH: 'Cash',
  UPI: 'UPI',
  BANK: 'Bank Transfer',
  CREDIT: 'Credit',
};

export const MOVEMENT_LABELS: Record<string, string> = {
  PURCHASE_IN: 'Purchase In',
  SALE_OUT: 'Sale Out',
  SALE_RETURN_IN: 'Sale Return In',
  WASTAGE_OUT: 'Wastage Out',
  ADJUSTMENT_IN: 'Adjustment In',
  ADJUSTMENT_OUT: 'Adjustment Out',
  SALE_CANCEL_IN: 'Sale Cancellation In',
};

export function serializeDecimalFields<T extends Record<string, unknown>>(obj: T): T {
  // Prisma Decimal serializes to string in JSON automatically. Kept as a hook for future custom formatting.
  return obj;
}
