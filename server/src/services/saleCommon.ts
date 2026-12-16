import { Prisma } from '@prisma/client';
import { Db } from '../prisma';
import { ApiError } from '../utils';

const P = Prisma.Decimal;

export function p3(value: number | string | Prisma.Decimal): Prisma.Decimal {
  return new P(value.toString()).toDecimalPlaces(3, P.ROUND_HALF_UP);
}

export const saleDetailInclude = {
  customer: true,
  createdBy: { select: { id: true, name: true, role: true } },
  cancelledBy: { select: { id: true, name: true, role: true } },
  items: {
    include: {
      product: true,
      lots: {
        include: {
          lot: {
            select: {
              id: true,
              lotNo: true,
              unit: true,
              originalWeightKg: true,
              remainingWeightKg: true,
              costPerKg: true,
              purchaseDate: true,
            },
          },
        },
        orderBy: { createdAt: 'asc' as const },
      },
    },
    orderBy: { id: 'asc' as const },
  },
  payments: { include: { payment: true }, orderBy: { createdAt: 'asc' as const } },
  returns: {
    include: {
      items: { include: { product: true } },
      refund: true,
      createdBy: { select: { id: true, name: true } },
    },
    orderBy: { createdAt: 'asc' as const },
  },
  refunds: true,
} satisfies Prisma.SaleInclude;

export type SaleDetail = Prisma.SaleGetPayload<{ include: typeof saleDetailInclude }>;

export async function getSaleDetail(db: Db, id: string): Promise<SaleDetail | null> {
  return db.sale.findUnique({ where: { id }, include: saleDetailInclude });
}

export async function lockSaleRows(tx: Prisma.TransactionClient, ids: string[]): Promise<void> {
  const unique = [...new Set(ids)].sort();
  if (unique.length === 0) return;
  await tx.$queryRaw(
    Prisma.sql`SELECT "id" FROM "Sale" WHERE "id" IN (${Prisma.join(unique)}) ORDER BY "id" FOR UPDATE`,
  );
}

/** Reverses applied payment amounts on an invoice. Reversed parts are tracked; nothing is overwritten. */
export async function unapplyInvoicePayments(
  tx: Prisma.TransactionClient,
  invoiceId: string,
  amountToUnapply: number,
  reason: string,
): Promise<number> {
  let left = amountToUnapply;
  if (left <= 0) return 0;
  const allocations = await tx.paymentAllocation.findMany({
    where: { invoiceId },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  });
  let unapplied = 0;
  for (const alloc of allocations) {
    if (left <= 0) break;
    const active = alloc.amount - alloc.reversedAmount;
    if (active <= 0) continue;
    const take = Math.min(left, active);
    await tx.paymentAllocation.update({
      where: { id: alloc.id },
      data: { reversedAmount: alloc.reversedAmount + take, reversedAt: new Date(), reverseReason: reason },
    });
    await tx.customerPayment.update({
      where: { id: alloc.paymentId },
      data: { unappliedAmount: { increment: take } },
    });
    left -= take;
    unapplied += take;
  }
  return unapplied;
}

export async function consumeUnappliedCustomerPayments(
  tx: Prisma.TransactionClient,
  customerId: string,
  amount: number,
): Promise<void> {
  let left = amount;
  const payments = await tx.customerPayment.findMany({
    where: { customerId, unappliedAmount: { gt: 0 } },
    orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
  });
  for (const payment of payments) {
    if (left <= 0) break;
    const take = Math.min(left, payment.unappliedAmount);
    await tx.customerPayment.update({ where: { id: payment.id }, data: { unappliedAmount: { decrement: take } } });
    left -= take;
  }
}

export function aggregateAllocations(
  allocations: { invoiceId?: string; amount?: number }[] | undefined,
): Map<string, number> {
  const map = new Map<string, number>();
  for (const a of allocations || []) {
    if (!a.invoiceId) continue;
    const amt = Math.round(a.amount || 0);
    if (amt <= 0) continue;
    map.set(a.invoiceId, (map.get(a.invoiceId) || 0) + amt);
  }
  return map;
}

export function assertPaymentMethod(method: string): void {
  if (!['CASH', 'UPI', 'BANK'].includes(method)) throw new ApiError(400, 'Invalid payment method.');
}
