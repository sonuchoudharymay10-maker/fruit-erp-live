import { Db } from '../prisma';
import { dec, roundInt } from '../utils';

export interface CustomerLedgerInput {
  customerId: string;
  date: Date;
  type: string;
  refType?: string;
  refId?: string;
  refNo?: string;
  description: string;
  debit?: number;
  credit?: number;
  createdById?: string;
}

export interface SupplierLedgerInput {
  supplierId: string;
  date: Date;
  type: string;
  refType?: string;
  refId?: string;
  refNo?: string;
  description: string;
  debit?: number;
  credit?: number;
  createdById?: string;
}

export async function addCustomerLedger(db: Db, input: CustomerLedgerInput) {
  return db.customerLedgerEntry.create({
    data: {
      customerId: input.customerId,
      date: input.date,
      type: input.type,
      refType: input.refType || null,
      refId: input.refId || null,
      refNo: input.refNo || null,
      description: input.description,
      debit: roundInt(input.debit || 0),
      credit: roundInt(input.credit || 0),
      createdById: input.createdById || null,
    },
  });
}

export async function addSupplierLedger(db: Db, input: SupplierLedgerInput) {
  return db.supplierLedgerEntry.create({
    data: {
      supplierId: input.supplierId,
      date: input.date,
      type: input.type,
      refType: input.refType || null,
      refId: input.refId || null,
      refNo: input.refNo || null,
      description: input.description,
      debit: roundInt(input.debit || 0),
      credit: roundInt(input.credit || 0),
      createdById: input.createdById || null,
    },
  });
}

/** Positive = customer owes us. Negative = customer has an advance / credit balance. */
export async function getCustomerBalance(db: Db, customerId: string): Promise<number> {
  const agg = await db.customerLedgerEntry.aggregate({
    where: { customerId },
    _sum: { debit: true, credit: true },
  });
  return (agg._sum.debit || 0) - (agg._sum.credit || 0);
}

/** Positive = we owe the supplier. Negative = supplier has an advance with us. */
export async function getSupplierBalance(db: Db, supplierId: string): Promise<number> {
  const agg = await db.supplierLedgerEntry.aggregate({
    where: { supplierId },
    _sum: { debit: true, credit: true },
  });
  return (agg._sum.credit || 0) - (agg._sum.debit || 0);
}

export async function customerBalances(db: Db): Promise<Map<string, number>> {
  const rows = await db.customerLedgerEntry.groupBy({
    by: ['customerId'],
    _sum: { debit: true, credit: true },
  });
  return new Map(rows.map((r) => [r.customerId, (r._sum.debit || 0) - (r._sum.credit || 0)]));
}

export async function supplierBalances(db: Db): Promise<Map<string, number>> {
  const rows = await db.supplierLedgerEntry.groupBy({
    by: ['supplierId'],
    _sum: { debit: true, credit: true },
  });
  return new Map(rows.map((r) => [r.supplierId, (r._sum.credit || 0) - (r._sum.debit || 0)]));
}

export interface RunningLedgerRow {
  id: number;
  date: string;
  type: string;
  refNo: string | null;
  description: string;
  debit: number;
  credit: number;
  balance: number;
}

export async function customerLedgerWithRunning(db: Db, customerId: string, fromDate?: Date, toDate?: Date) {
  const all = await db.customerLedgerEntry.findMany({
    where: { customerId },
    orderBy: [{ date: 'asc' }, { id: 'asc' }],
  });
  const fromStr = fromDate ? fromDate.toISOString().slice(0, 10) : null;
  const toStr = toDate ? toDate.toISOString().slice(0, 10) : null;
  let balance = 0;
  let opening = 0;
  const rows: RunningLedgerRow[] = [];
  for (const entry of all) {
    const dateStr = entry.date.toISOString().slice(0, 10);
    if (fromStr && dateStr < fromStr) {
      balance += entry.debit - entry.credit;
      opening = balance;
      continue;
    }
    if (toStr && dateStr > toStr) continue;
    balance += entry.debit - entry.credit;
    rows.push({
      id: entry.id,
      date: dateStr,
      type: entry.type,
      refNo: entry.refNo,
      description: entry.description,
      debit: entry.debit,
      credit: entry.credit,
      balance,
    });
  }
  return { opening, closing: balance, rows };
}

export async function supplierLedgerWithRunning(db: Db, supplierId: string, fromDate?: Date, toDate?: Date) {
  const all = await db.supplierLedgerEntry.findMany({
    where: { supplierId },
    orderBy: [{ date: 'asc' }, { id: 'asc' }],
  });
  const fromStr = fromDate ? fromDate.toISOString().slice(0, 10) : null;
  const toStr = toDate ? toDate.toISOString().slice(0, 10) : null;
  let balance = 0;
  let opening = 0;
  const rows: RunningLedgerRow[] = [];
  for (const entry of all) {
    const dateStr = entry.date.toISOString().slice(0, 10);
    const signed = entry.credit - entry.debit;
    if (fromStr && dateStr < fromStr) {
      balance += signed;
      opening = balance;
      continue;
    }
    if (toStr && dateStr > toStr) continue;
    balance += signed;
    rows.push({
      id: entry.id,
      date: dateStr,
      type: entry.type,
      refNo: entry.refNo,
      description: entry.description,
      debit: entry.debit,
      credit: entry.credit,
      balance,
    });
  }
  return { opening, closing: balance, rows };
}

/** Used for credit limit checks. */
export async function customerExposure(db: Db, customerId: string): Promise<number> {
  const balance = await getCustomerBalance(db, customerId);
  return Math.max(0, balance);
}

export function moneyStr(minor: number): string {
  return dec(minor).div(100).toFixed(2);
}
