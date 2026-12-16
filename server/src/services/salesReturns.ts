import { InvoiceStatus, PaymentMethod, Prisma, ReturnSettlement, Unit } from '@prisma/client';
import { prisma } from '../prisma';
import { ApiError, d, dec, EPSILON, roundInt } from '../utils';
import { writeAudit } from './audit';
import { addCustomerLedger } from './ledger';
import { addToLot, lockLotsByIds } from './inventory';
import { nextDocNo } from './settings';
import { consumeUnappliedCustomerPayments, lockSaleRows, p3, unapplyInvoicePayments } from './saleCommon';

export interface SaleReturnItemInput {
  saleItemId: string;
  weightKg: number;
  quantity?: number;
  restockWeightKg: number;
}

export interface SaleReturnInput {
  date: string;
  reason: string;
  notes?: string;
  settlement: 'CREDIT' | 'REFUND';
  refundMethod?: 'CASH' | 'UPI' | 'BANK';
  requestId?: string;
  items: SaleReturnItemInput[];
}

export const saleReturnDetailInclude = {
  customer: true,
  invoice: { select: { id: true, invoiceNo: true, date: true, netSales: true, status: true, customerId: true } },
  createdBy: { select: { id: true, name: true } },
  items: { include: { product: true } },
  refund: true,
} satisfies Prisma.SaleReturnInclude;

export async function createSaleReturn(invoiceId: string, input: SaleReturnInput, userId: string) {
  if (!input.items || input.items.length === 0) throw new ApiError(400, 'Select at least one item to return.');
  if (!input.reason || !input.reason.trim()) throw new ApiError(400, 'Return reason is required.');
  if (!['CREDIT', 'REFUND'].includes(input.settlement)) throw new ApiError(400, 'Invalid return settlement type.');
  const date = d(input.date);

  return prisma.$transaction(
    async (tx) => {
      // Idempotent return submission: the same requestId never processes twice.
      if (input.requestId) {
        const existing = await tx.saleReturn.findUnique({
          where: { requestId: input.requestId },
          include: saleReturnDetailInclude,
        });
        if (existing) return existing;
      }

      await lockSaleRows(tx, [invoiceId]);
      const pre = await tx.sale.findUnique({
        where: { id: invoiceId },
        include: { items: { include: { lots: true } }, returns: true },
      });
      if (!pre) throw new ApiError(404, 'Invoice not found.');
      if (pre.status === 'CANCELLED') throw new ApiError(409, 'A cancelled invoice cannot be returned.');
      if (pre.status === 'RETURNED') throw new ApiError(409, 'This invoice is already fully returned.');
      await lockLotsByIds(tx, pre.items.flatMap((item) => item.lots.map((l) => l.lotId)));

      const invoice = await tx.sale.findUniqueOrThrow({
        where: { id: invoiceId },
        include: {
          customer: true,
          items: { include: { lots: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] } } },
        },
      });
      if (invoice.status === 'CANCELLED') throw new ApiError(409, 'A cancelled invoice cannot be returned.');
      if (invoice.status === 'RETURNED') throw new ApiError(409, 'This invoice is already fully returned.');

      const itemMap = new Map(invoice.items.map((i) => [i.id, i]));
      const returnedByItem = new Map(
        invoice.items.map((i) => [i.id, { weight: dec(i.returnedWeightKg), amount: i.returnedAmount }]),
      );
      const seen = new Set<string>();

      interface ComputedReturnItem {
        saleItemId: string;
        productId: string;
        quantity: Prisma.Decimal;
        unit: Unit;
        weightKg: Prisma.Decimal;
        amount: number;
        restockWeightKg: Prisma.Decimal;
        damagedWeightKg: Prisma.Decimal;
        cogsRestored: number;
        movementIds: number[];
      }
      const computed: ComputedReturnItem[] = [];

      for (const reqItem of input.items) {
        if (seen.has(reqItem.saleItemId)) throw new ApiError(400, 'The same invoice item is listed twice in this return.');
        seen.add(reqItem.saleItemId);
        const item = itemMap.get(reqItem.saleItemId);
        if (!item) throw new ApiError(400, 'A return item does not belong to this invoice.');

        const weight = p3(reqItem.weightKg);
        const restock = p3(reqItem.restockWeightKg || 0);
        if (weight.lte(0)) throw new ApiError(400, 'Returned weight must be greater than zero.');
        if (restock.lt(0) || restock.gt(weight.plus(EPSILON))) {
          throw new ApiError(400, 'Restock weight must be between zero and the returned weight.');
        }

        const prev = returnedByItem.get(item.id)!;
        const remainingWeight = dec(item.weightKg).minus(prev.weight);
        if (remainingWeight.lte(EPSILON)) throw new ApiError(400, 'This item is already fully returned.');
        if (weight.gt(remainingWeight.plus(EPSILON))) {
          throw new ApiError(409, `Returned weight exceeds the returnable weight. Returnable: ${remainingWeight.toFixed(3)} KG.`);
        }
        const actualWeight = weight.gt(remainingWeight) ? p3(remainingWeight) : weight;

        // Value is proportional to weight, after all discounts. Final return takes the exact remaining value.
        const remainingValue = item.netAmount - prev.amount;
        const fullReturn = actualWeight.gte(remainingWeight.minus(EPSILON));
        let amount = fullReturn ? remainingValue : roundInt(dec(item.netAmount).mul(actualWeight).div(item.weightKg));
        amount = Math.max(0, Math.min(amount, remainingValue));
        if (amount <= 0) throw new ApiError(400, 'Return value is zero. Check the invoice amounts.');

        const quantity = item.unit === 'KG' ? actualWeight : p3(dec(item.quantity).mul(actualWeight).div(item.weightKg));

        // Restock only accepted goods, into the exact FIFO lots consumed by this sale item.
        let restockLeft = restock.gt(actualWeight) ? actualWeight : restock;
        const actualRestock = restockLeft;
        let cogsRestored = 0;
        const movementIds: number[] = [];
        for (const alloc of item.lots) {
          if (restockLeft.lte(EPSILON)) break;
          const capWeight = dec(alloc.weightKg).minus(dec(alloc.restoredWeightKg));
          if (capWeight.lte(EPSILON)) continue;
          const capCost = alloc.cost - alloc.restoredCost;
          const takeW = Prisma.Decimal.min(restockLeft, capWeight);
          const closes = takeW.gte(capWeight.minus(EPSILON));
          const takeWActual = closes ? p3(capWeight) : p3(takeW);
          const takeCost = closes ? capCost : Math.min(capCost, roundInt(dec(capCost).mul(takeWActual).div(capWeight)));

          const added = await addToLot(tx, {
            lotId: alloc.lotId,
            weightKg: takeWActual.toNumber(),
            cost: takeCost,
            movementType: 'SALE_RETURN_IN',
            date,
            userId,
            referenceType: 'SALE_RETURN',
            reason: `Return against ${invoice.invoiceNo}`,
            notes: input.reason,
          });
          movementIds.push(added.movementId);
          await tx.saleItemLot.update({
            where: { id: alloc.id },
            data: { restoredWeightKg: { increment: takeWActual }, restoredCost: { increment: takeCost } },
          });
          cogsRestored += takeCost;
          restockLeft = restockLeft.minus(takeWActual);
        }
        if (restockLeft.gt(EPSILON)) throw new ApiError(409, 'Could not restock the returned goods. Please try again.');

        computed.push({
          saleItemId: item.id,
          productId: item.productId,
          quantity,
          unit: item.unit,
          weightKg: actualWeight,
          amount,
          restockWeightKg: actualRestock,
          damagedWeightKg: p3(actualWeight.minus(actualRestock)),
          cogsRestored,
          movementIds,
        });
        returnedByItem.set(item.id, { weight: prev.weight.plus(actualWeight), amount: prev.amount + amount });
      }

      const totalAmount = computed.reduce((s, i) => s + i.amount, 0);
      const totalCogsRestored = computed.reduce((s, i) => s + i.cogsRestored, 0);
      const allReturned = invoice.items.every((item) => {
        const r = returnedByItem.get(item.id)!;
        return r.weight.gte(dec(item.weightKg).minus(EPSILON));
      });

      const returnNo = await nextDocNo(tx, 'return', date);
      const saleReturn = await tx.saleReturn.create({
        data: {
          returnNo,
          invoiceId: invoice.id,
          customerId: invoice.customerId,
          date,
          reason: input.reason.trim(),
          notes: input.notes || '',
          settlement: input.settlement as ReturnSettlement,
          refundMethod: input.refundMethod ? (input.refundMethod as PaymentMethod) : null,
          totalAmount,
          cogsReversed: totalCogsRestored,
          requestId: input.requestId || null,
          createdById: userId,
          items: {
            create: computed.map((c) => ({
              saleItemId: c.saleItemId,
              productId: c.productId,
              quantity: c.quantity,
              unit: c.unit,
              weightKg: c.weightKg,
              restockWeightKg: c.restockWeightKg,
              damagedWeightKg: c.damagedWeightKg,
              amount: c.amount,
            })),
          },
        },
      });

      for (const c of computed) {
        await tx.saleItem.update({
          where: { id: c.saleItemId },
          data: {
            returnedWeightKg: { increment: c.weightKg },
            returnedAmount: { increment: c.amount },
            cogs: { decrement: c.cogsRestored },
          },
        });
        if (c.movementIds.length > 0) {
          await tx.stockMovement.updateMany({
            where: { id: { in: c.movementIds } },
            data: { referenceId: saleReturn.id, referenceNo: returnNo },
          });
        }
      }

      const newCredit = invoice.creditAmount + totalAmount;
      const newCogs = Math.max(0, invoice.cogs - totalCogsRestored);
      let newPaid = invoice.paidAmount;
      let excess = newPaid + newCredit - invoice.netSales;

      // If the credit note makes the invoice overpaid, unapply the excess back to customer credit.
      if (excess > 0) {
        const unapplied = await unapplyInvoicePayments(tx, invoice.id, excess, `Return ${returnNo}`);
        newPaid -= unapplied;
        excess = Math.max(0, newPaid + newCredit - invoice.netSales);
      }

      let refundAmount = 0;
      if (input.settlement === 'REFUND') {
        if (excess <= 0) {
          throw new ApiError(
            400,
            'No paid amount is available to refund on this invoice. Use "Credit note" to create a customer credit instead.',
            'NO_REFUNDABLE_AMOUNT',
          );
        }
        if (!input.refundMethod || !['CASH', 'UPI', 'BANK'].includes(input.refundMethod)) {
          throw new ApiError(400, 'Select a refund method.');
        }
        refundAmount = excess;
        const refundNo = await nextDocNo(tx, 'refund', date);
        await tx.refund.create({
          data: {
            refundNo,
            customerId: invoice.customerId,
            saleReturnId: saleReturn.id,
            invoiceId: invoice.id,
            amount: refundAmount,
            method: input.refundMethod as PaymentMethod,
            date,
            notes: `Refund for return ${returnNo} against ${invoice.invoiceNo}`,
            createdById: userId,
          },
        });
        await consumeUnappliedCustomerPayments(tx, invoice.customerId, refundAmount);
        await addCustomerLedger(tx, {
          customerId: invoice.customerId,
          date,
          type: 'REFUND',
          refType: 'REFUND',
          refId: saleReturn.id,
          refNo: refundNo,
          description: `Refund (${input.refundMethod}) for return ${returnNo} against ${invoice.invoiceNo}`,
          debit: refundAmount,
          createdById: userId,
        });
      }

      await addCustomerLedger(tx, {
        customerId: invoice.customerId,
        date,
        type: 'SALE_RETURN',
        refType: 'SALE_RETURN',
        refId: saleReturn.id,
        refNo: returnNo,
        description: `Credit note ${returnNo} against ${invoice.invoiceNo} - ${input.reason.trim()}`,
        credit: totalAmount,
        createdById: userId,
      });

      const newStatus: InvoiceStatus = allReturned ? 'RETURNED' : 'PARTIALLY_RETURNED';
      await tx.sale.update({
        where: { id: invoice.id },
        data: {
          creditAmount: newCredit,
          cogs: newCogs,
          paidAmount: newPaid,
          balanceDue: Math.max(0, invoice.netSales - newPaid - newCredit),
          status: newStatus,
        },
      });

      await writeAudit(tx, userId, 'SALE_RETURN', 'SaleReturn', saleReturn.id, returnNo, {
        invoiceNo: invoice.invoiceNo,
        customer: invoice.customer.name,
        totalAmount,
        cogsReversed: totalCogsRestored,
        settlement: input.settlement,
        refundAmount,
        items: computed.map((c) => ({
          productId: c.productId,
          weightKg: c.weightKg.toNumber(),
          restockWeightKg: c.restockWeightKg.toNumber(),
          damagedWeightKg: c.damagedWeightKg.toNumber(),
          amount: c.amount,
        })),
      });

      return tx.saleReturn.findUniqueOrThrow({ where: { id: saleReturn.id }, include: saleReturnDetailInclude });
    },
    { timeout: 30000 },
  );
}
