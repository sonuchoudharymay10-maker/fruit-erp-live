import { PaymentMethod, Prisma } from '@prisma/client';
import { prisma } from '../prisma';
import { ApiError, d, roundInt } from '../utils';
import { writeAudit } from './audit';
import { addSupplierLedger } from './ledger';
import { nextDocNo } from './settings';
import { assertPaymentMethod } from './saleCommon';

export interface SupplierAllocationInput {
  purchaseId: string;
  amount: number;
}

export interface SupplierPaymentInput {
  supplierId: string;
  date: string;
  amount: number;
  method: 'CASH' | 'UPI' | 'BANK';
  reference?: string;
  notes?: string;
  allocations?: SupplierAllocationInput[];
}

export const supplierPaymentInclude = {
  supplier: true,
  createdBy: { select: { id: true, name: true } },
  allocations: { include: { purchase: { select: { id: true, purchaseNo: true, purchaseDate: true, totalAmount: true, paidAmount: true } } } },
} satisfies Prisma.SupplierPaymentInclude;

async function lockPurchaseRows(tx: Prisma.TransactionClient, ids: string[]) {
  const unique = [...new Set(ids)].sort();
  if (unique.length === 0) return;
  await tx.$queryRaw(
    Prisma.sql`SELECT "id" FROM "Purchase" WHERE "id" IN (${Prisma.join(unique)}) ORDER BY "id" FOR UPDATE`,
  );
}

function aggregate(allocations: SupplierAllocationInput[] | undefined): Map<string, number> {
  const map = new Map<string, number>();
  for (const a of allocations || []) {
    if (!a.purchaseId) continue;
    const amt = roundInt(a.amount || 0);
    if (amt <= 0) continue;
    map.set(a.purchaseId, (map.get(a.purchaseId) || 0) + amt);
  }
  return map;
}

async function validatePurchaseAllocations(
  tx: Prisma.TransactionClient,
  supplierId: string,
  requested: Map<string, number>,
) {
  await lockPurchaseRows(tx, [...requested.keys()]);
  for (const [purchaseId, allocAmount] of requested) {
    const purchase = await tx.purchase.findUnique({ where: { id: purchaseId } });
    if (!purchase) throw new ApiError(400, 'A purchase in the allocation list does not exist.');
    if (purchase.supplierId !== supplierId) throw new ApiError(400, 'A purchase does not belong to the selected supplier.');
    const outstanding = purchase.totalAmount - purchase.paidAmount;
    if (allocAmount > outstanding) {
      throw new ApiError(
        400,
        `Allocation for purchase ${purchase.purchaseNo} exceeds its outstanding amount of ₹${(outstanding / 100).toFixed(2)}.`,
      );
    }
  }
}

export async function createSupplierPayment(input: SupplierPaymentInput, userId: string) {
  if (!input.supplierId) throw new ApiError(400, 'Select a supplier.');
  const amount = roundInt(input.amount);
  if (amount <= 0) throw new ApiError(400, 'Payment amount must be greater than zero.');
  assertPaymentMethod(input.method);
  const date = d(input.date);
  const requested = aggregate(input.allocations);
  const requestedTotal = [...requested.values()].reduce((a, b) => a + b, 0);
  if (requestedTotal > amount) throw new ApiError(400, 'Allocated amount cannot exceed the amount paid.');

  return prisma.$transaction(async (tx) => {
    const supplier = await tx.supplier.findUnique({ where: { id: input.supplierId } });
    if (!supplier) throw new ApiError(400, 'Supplier not found.');

    await validatePurchaseAllocations(tx, supplier.id, requested);

    const paymentNo = await nextDocNo(tx, 'payment', date);
    const payment = await tx.supplierPayment.create({
      data: {
        paymentNo,
        supplierId: supplier.id,
        date,
        amount,
        method: input.method as PaymentMethod,
        reference: input.reference || '',
        notes: input.notes || '',
        unappliedAmount: amount - requestedTotal,
        source: 'PAYMENT',
        createdById: userId,
      },
    });

    for (const [purchaseId, allocAmount] of requested) {
      await tx.supplierPaymentAllocation.create({ data: { paymentId: payment.id, purchaseId, amount: allocAmount } });
      await tx.purchase.update({ where: { id: purchaseId }, data: { paidAmount: { increment: allocAmount } } });
    }

    await addSupplierLedger(tx, {
      supplierId: supplier.id,
      date,
      type: 'SUPPLIER_PAYMENT',
      refType: 'SUPPLIER_PAYMENT',
      refId: payment.id,
      refNo: paymentNo,
      description: `Payment made (${input.method})${input.reference ? ` - ${input.reference}` : ''}`,
      debit: amount,
      createdById: userId,
    });

    await writeAudit(tx, userId, 'SUPPLIER_PAYMENT_CREATE', 'SupplierPayment', payment.id, paymentNo, {
      supplier: supplier.name,
      amount,
      method: input.method,
      allocated: requestedTotal,
      unapplied: amount - requestedTotal,
    });
    if (requestedTotal > 0) {
      await writeAudit(tx, userId, 'SUPPLIER_PAYMENT_ALLOCATE', 'SupplierPayment', payment.id, paymentNo, {
        allocated: requestedTotal,
        allocations: [...requested.entries()].map(([purchaseId, amount]) => ({ purchaseId, amount })),
      });
    }

    return tx.supplierPayment.findUniqueOrThrow({ where: { id: payment.id }, include: supplierPaymentInclude });
  });
}

export async function allocateSupplierPayment(
  paymentId: string,
  allocations: SupplierAllocationInput[],
  userId: string,
) {
  const requested = aggregate(allocations);
  const requestedTotal = [...requested.values()].reduce((a, b) => a + b, 0);
  if (requestedTotal <= 0) throw new ApiError(400, 'Enter an allocation amount greater than zero.');

  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "SupplierPayment" WHERE "id" = ${paymentId} FOR UPDATE`);
    const payment = await tx.supplierPayment.findUnique({ where: { id: paymentId }, include: { supplier: true } });
    if (!payment) throw new ApiError(404, 'Supplier payment not found.');
    if (requestedTotal > payment.unappliedAmount) {
      throw new ApiError(400, `Allocation exceeds the unapplied amount of ₹${(payment.unappliedAmount / 100).toFixed(2)}.`);
    }

    await validatePurchaseAllocations(tx, payment.supplierId, requested);

    await tx.supplierPayment.update({
      where: { id: payment.id },
      data: { unappliedAmount: { decrement: requestedTotal } },
    });
    for (const [purchaseId, allocAmount] of requested) {
      await tx.supplierPaymentAllocation.create({ data: { paymentId: payment.id, purchaseId, amount: allocAmount } });
      await tx.purchase.update({ where: { id: purchaseId }, data: { paidAmount: { increment: allocAmount } } });
    }

    await writeAudit(tx, userId, 'SUPPLIER_PAYMENT_ALLOCATE', 'SupplierPayment', payment.id, payment.paymentNo, {
      allocated: requestedTotal,
      unappliedBefore: payment.unappliedAmount,
      allocations: [...requested.entries()].map(([purchaseId, amount]) => ({ purchaseId, amount })),
    });

    return tx.supplierPayment.findUniqueOrThrow({ where: { id: payment.id }, include: supplierPaymentInclude });
  });
}
