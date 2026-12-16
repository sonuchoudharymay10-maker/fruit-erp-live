import { DAY_MS, ds } from '../utils';

export type Row = Record<string, unknown>;
export type ColType = 'text' | 'money' | 'number' | 'weight' | 'date' | 'percent';

export interface ReportColumn {
  key: string;
  label: string;
  type?: ColType;
  align?: 'left' | 'right' | 'center';
}

export interface ReportResult {
  type: string;
  title: string;
  columns: ReportColumn[];
  rows: Row[];
  totals?: Record<string, number>;
  note?: string;
  meta: { from: string; to: string; dateFiltered: boolean; generatedAt: string };
}

export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function c(key: string, label: string, type: ColType = 'text'): ReportColumn {
  return { key, label, type, align: ['money', 'number', 'weight', 'percent'].includes(type) ? 'right' : 'left' };
}

export function endOfDate(date: Date): Date {
  return new Date(date.getTime() + DAY_MS - 1);
}

export function dayLabel(value: string): string {
  const dt = new Date(`${value}T00:00:00.000Z`);
  return `${String(dt.getUTCDate()).padStart(2, '0')} ${MONTHS[dt.getUTCMonth()]} ${dt.getUTCFullYear()}`;
}

export function monthLabel(month: string): string {
  return `${MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;
}

export function sumBy<T>(items: T[], fn: (item: T) => number): number {
  return items.reduce((s, item) => s + fn(item), 0);
}

export function sumColumns(rows: Row[], keys: string[]): Record<string, number> {
  const totals: Record<string, number> = {};
  for (const key of keys) totals[key] = 0;
  for (const row of rows) {
    for (const key of keys) {
      const value = row[key];
      if (typeof value === 'number' && Number.isFinite(value)) totals[key] += value;
    }
  }
  return totals;
}

export function buildReport(input: {
  type: string;
  title: string;
  columns: ReportColumn[];
  rows: Row[];
  totals?: string[];
  note?: string;
  from: string;
  to: string;
  dateFiltered: boolean;
}): ReportResult {
  return {
    type: input.type,
    title: input.title,
    columns: input.columns,
    rows: input.rows,
    totals: input.totals ? sumColumns(input.rows, input.totals) : undefined,
    note: input.note,
    meta: { from: input.from, to: input.to, dateFiltered: input.dateFiltered, generatedAt: new Date().toISOString() },
  };
}

export function ageDays(invoiceDate: Date | string, today = new Date()): number {
  const dstr = typeof invoiceDate === 'string' ? invoiceDate.slice(0, 10) : ds(invoiceDate);
  const diff = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()) - new Date(`${dstr}T00:00:00.000Z`).getTime();
  return Math.max(0, Math.floor(diff / DAY_MS));
}

export function ageBucket(days: number): 'd0_15' | 'd16_30' | 'd31_60' | 'd60plus' {
  if (days <= 15) return 'd0_15';
  if (days <= 30) return 'd16_30';
  if (days <= 60) return 'd31_60';
  return 'd60plus';
}
