import { PaymentMethod, Prisma } from '@prisma/client';
import { prisma } from '../prisma';
import { ApiError, d, roundInt } from '../utils';
import { writeAudit } from './audit';
import { addCustomerLedger } from './ledger';
import { nextDocNo } from './settings';
import { aggregateAllocations, assertPaymentMethod, lockSaleRows } from './saleCommon';

export interface AllocationInput {
  invoiceId: string;
  amount: number;
}

export interface CustomerPaymentInput {
  customerId: string;
  date: string;
  amount: number;
  method: 'CASH' | 'UPI' | 'BANK';
  reference?: string;
  notes?: string;
  allocations?: AllocationInput[];
}

const paymentInclude = {
  customer: true,
  createdBy: { select: { id: true, name: true } },
  allocations: { include: { invoice: { select: { id: true, invoiceNo: true, date: true, balanceDue: true } } } },
} satisfies Prisma.CustomerPaymentInclude;

async function validateInvoiceAllocations(
  tx: Prisma.TransactionClient,
  customerId: string,
  requested: Map<string, number>,
) {
  await lockSaleRows(tx, [...requested.keys()]);
  for (const [invoiceId, allocAmount] of requested) {
    const invoice = await tx.sale.findUnique({ where: { id: invoiceId } });
    if (!invoice) throw new ApiError(400, 'An invoice in the allocation list does not exist.');
    if (invoice.customerId !== customerId) throw new ApiError(400, 'An invoice does not belong to the selected customer.');
    if (invoice.status === 'CANCELLED') throw new ApiError(400, `Invoice ${invoice.invoiceNo} is cancelled.`);
    if (allocAmount > invoice.balanceDue) {
      throw new ApiError(
        400,
        `Allocation for invoice ${invoice.invoiceNo} exceeds its balance due of ₹${(invoice.balanceDue / 100).toFixed(2)}.`,
      );
    }
  }
}

export async function createCustomerPayment(input: CustomerPaymentInput, userId: string) {
  if (!input.customerId) throw new ApiError(400, 'Select a customer.');
  const amount = roundInt(input.amount);
  if (amount <= 0) throw new ApiError(400, 'Payment amount must be greater than zero.');
  assertPaymentMethod(input.method);
  const date = d(input.date);
  const requested = aggregateAllocations(input.allocations);
  const requestedTotal = [...requested.values()].reduce((a, b) => a + b, 0);
  if (requestedTotal > amount) throw new ApiError(400, 'Allocated amount cannot exceed the amount received.');

  return prisma.$transaction(async (tx) => {
    const customer = await tx.customer.findUnique({ where: { id: input.customerId } });
    if (!customer) throw new ApiError(400, 'Customer not found.');

    await validateInvoiceAllocations(tx, customer.id, requested);

    const paymentNo = await nextDocNo(tx, 'receipt', date);
    const payment = await tx.customerPayment.create({
      data: {
        paymentNo,
        customerId: customer.id,
        date,
        amount,
        method: input.method as PaymentMethod,
        reference: input.reference || '',
        notes: input.notes || '',
        unappliedAmount: amount - requestedTotal,
        source: 'COLLECTION',
        createdById: userId,
      },
    });

    for (const [invoiceId, allocAmount] of requested) {
      await tx.paymentAllocation.create({ data: { paymentId: payment.id, invoiceId, amount: allocAmount } });
      await tx.sale.update({
        where: { id: invoiceId },
        data: { paidAmount: { increment: allocAmount }, balanceDue: { decrement: allocAmount } },
      });
    }

    await addCustomerLedger(tx, {
      customerId: customer.id,
      date,
      type: 'CUST_PAYMENT',
      refType: 'CUSTOMER_PAYMENT',
      refId: payment.id,
      refNo: paymentNo,
      description: `Payment received (${input.method})${input.reference ? ` - ${input.reference}` : ''}`,
      credit: amount,
      createdById: userId,
    });

    await writeAudit(tx, userId, 'PAYMENT_CREATE', 'CustomerPayment', payment.id, paymentNo, {
      customer: customer.name,
      amount,
      method: input.method,
      allocated: requestedTotal,
      unapplied: amount - requestedTotal,
    });
    if (requestedTotal > 0) {
      await writeAudit(tx, userId, 'PAYMENT_ALLOCATE', 'CustomerPayment', payment.id, paymentNo, {
        allocated: requestedTotal,
        allocations: [...requested.entries()].map(([invoiceId, amount]) => ({ invoiceId, amount })),
      });
    }

    return tx.customerPayment.findUniqueOrThrow({ where: { id: payment.id }, include: paymentInclude });
  });
}

export async function allocateCustomerPayment(paymentId: string, allocations: AllocationInput[], userId: string) {
  const requested = aggregateAllocations(allocations);
  const requestedTotal = [...requested.values()].reduce((a, b) => a + b, 0);
  if (requestedTotal <= 0) throw new ApiError(400, 'Enter an allocation amount greater than zero.');

  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "CustomerPayment" WHERE "id" = ${paymentId} FOR UPDATE`);
    const payment = await tx.customerPayment.findUnique({ where: { id: paymentId }, include: { customer: true } });
    if (!payment) throw new ApiError(404, 'Payment not found.');
    if (requestedTotal > payment.unappliedAmount) {
      throw new ApiError(400, `Allocation exceeds the unapplied amount of ₹${(payment.unappliedAmount / 100).toFixed(2)}.`);
    }

    await validateInvoiceAllocations(tx, payment.customerId, requested);

    await tx.customerPayment.update({
      where: { id: payment.id },
      data: { unappliedAmount: { decrement: requestedTotal } },
    });
    for (const [invoiceId, allocAmount] of requested) {
      await tx.paymentAllocation.create({ data: { paymentId: payment.id, invoiceId, amount: allocAmount } });
      await tx.sale.update({
        where: { id: invoiceId },
        data: { paidAmount: { increment: allocAmount }, balanceDue: { decrement: allocAmount } },
      });
    }

    await writeAudit(tx, userId, 'PAYMENT_ALLOCATE', 'CustomerPayment', payment.id, payment.paymentNo, {
      allocated: requestedTotal,
      unappliedBefore: payment.unappliedAmount,
      allocations: [...requested.entries()].map(([invoiceId, amount]) => ({ invoiceId, amount })),
    });

    return tx.customerPayment.findUniqueOrThrow({ where: { id: payment.id }, include: paymentInclude });
  });
}
