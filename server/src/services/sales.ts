import { PaymentMethod, Prisma, Unit } from '@prisma/client';
import { prisma } from '../prisma';
import { ApiError, allocateProportional, d, dec, EPSILON, roundInt } from '../utils';
import { writeAudit } from './audit';
import { addCustomerLedger, getCustomerBalance } from './ledger';
import { consumeFromLot, fifoLots, lockActiveLotsForProducts } from './inventory';
import { getSettings, nextDocNo } from './settings';
import {
  lockSaleRows,
  p3,
  saleDetailInclude,
  SaleDetail,
} from './saleCommon';

export interface SaleItemInput {
  productId: string;
  quantity: number;
  unit: Unit;
  weightKg: number;
  rate: number;
  rateUnit?: Unit;
  discount?: number;
}

export interface SalePaymentInput {
  method: 'CASH' | 'UPI' | 'BANK';
  amount: number;
}

export interface CreateSaleInput {
  customerId: string;
  date: string;
  items: SaleItemInput[];
  invoiceDiscount?: number;
  notes?: string;
  payments?: SalePaymentInput[];
  clientTxnId?: string | null;
  source?: 'ONLINE' | 'OFFLINE';
}

export interface CreateSaleResult {
  sale: SaleDetail;
  idempotent: boolean;
}

interface PreparedItem {
  productId: string;
  productName: string;
  quantity: Prisma.Decimal;
  unit: Unit;
  weightKg: Prisma.Decimal;
  rate: number;
  rateUnit: Unit;
  grossAmount: number;
  discount: number;
  netBeforeInvoiceDiscount: number;
  invoiceDiscountShare: number;
  netAmount: number;
}

function prepareSaleItems(
  input: CreateSaleInput,
  productMap: Map<string, { id: string; fruitName: string; variety: string; active: boolean }>,
): PreparedItem[] {
  return input.items.map((item) => {
    const product = productMap.get(item.productId);
    if (!product) throw new ApiError(400, 'A selected product does not exist.');
    if (!product.active) throw new ApiError(400, `${product.fruitName} is inactive and cannot be sold.`);
    const label = product.variety ? `${product.fruitName} - ${product.variety}` : product.fruitName;

    const quantity = p3(item.quantity);
    if (quantity.lte(0)) throw new ApiError(400, `Quantity for ${label} must be greater than zero.`);
    if (!Number.isFinite(item.weightKg)) throw new ApiError(400, `Actual weight is required for ${label}.`);

    let weightKg: Prisma.Decimal;
    if (item.unit === 'KG') {
      if (p3(item.weightKg).minus(quantity).abs().gt(EPSILON)) {
        throw new ApiError(400, `For KG items, actual weight must equal quantity (${label}).`);
      }
      weightKg = quantity;
    } else {
      weightKg = p3(item.weightKg);
      if (weightKg.lte(0)) throw new ApiError(400, `Enter the actual weight in KG for ${label}.`);
    }

    const rate = roundInt(item.rate);
    if (rate <= 0) throw new ApiError(400, `Rate for ${label} must be greater than zero.`);
    const rateUnit = item.rateUnit || item.unit;
    const basis = rateUnit === item.unit ? quantity : weightKg;
    const grossAmount = roundInt(basis.mul(rate));
    const discount = roundInt(item.discount || 0);
    if (discount < 0) throw new ApiError(400, 'Discount cannot be negative.');
    if (discount > grossAmount) throw new ApiError(400, `Discount for ${label} cannot exceed its amount.`);

    return {
      productId: product.id,
      productName: label,
      quantity,
      unit: item.unit,
      weightKg,
      rate,
      rateUnit,
      grossAmount,
      discount,
      netBeforeInvoiceDiscount: grossAmount - discount,
      invoiceDiscountShare: 0,
      netAmount: grossAmount - discount,
    };
  });
}

export async function createSale(input: CreateSaleInput, userId: string): Promise<CreateSaleResult> {
  try {
    return await prisma.$transaction(
      async (tx) => {
        // Idempotent replay for offline or retried requests.
        if (input.clientTxnId) {
          const existing = await tx.sale.findUnique({
            where: { clientTxnId: input.clientTxnId },
            include: saleDetailInclude,
          });
          if (existing) {
            await tx.syncLog.create({
              data: {
                clientTxnId: input.clientTxnId,
                userId,
                status: 'DUPLICATE',
                invoiceId: existing.id,
                invoiceNo: existing.invoiceNo,
                message: 'Duplicate client transaction detected. Existing invoice returned.',
              },
            });
            return { sale: existing, idempotent: true };
          }
        }

        if (!input.items || input.items.length === 0) throw new ApiError(400, 'Add at least one item to the invoice.');
        const date = d(input.date);
        const productIds = [...new Set(input.items.map((i) => i.productId))];
        const products = await tx.product.findMany({ where: { id: { in: productIds } } });
        const prepared = prepareSaleItems(input, new Map(products.map((p) => [p.id, p])));

        const subtotal = prepared.reduce((s, i) => s + i.grossAmount, 0);
        const itemDiscount = prepared.reduce((s, i) => s + i.discount, 0);
        const baseNet = prepared.reduce((s, i) => s + i.netBeforeInvoiceDiscount, 0);
        const invoiceDiscount = roundInt(input.invoiceDiscount || 0);
        if (invoiceDiscount < 0) throw new ApiError(400, 'Invoice discount cannot be negative.');
        if (invoiceDiscount > baseNet) throw new ApiError(400, 'Invoice discount cannot exceed the invoice value.');

        const shares = allocateProportional(invoiceDiscount, prepared.map((p) => p.netBeforeInvoiceDiscount));
        prepared.forEach((p, idx) => {
          p.invoiceDiscountShare = shares[idx];
          p.netAmount = p.netBeforeInvoiceDiscount - shares[idx];
        });
        const netSales = baseNet - invoiceDiscount;
        if (netSales <= 0) throw new ApiError(400, 'Invoice total must be greater than zero.');
        if (netSales > 2_000_000_000 || subtotal > 2_000_000_000) throw new ApiError(400, 'Invoice amount is too large. Check quantity and rate.');

        const paymentComponents = (input.payments || []).filter((p) => (p.amount || 0) > 0);
        for (const p of paymentComponents) {
          if (!['CASH', 'UPI', 'BANK'].includes(p.method)) throw new ApiError(400, 'Invalid payment method.');
          if (!Number.isInteger(p.amount) || p.amount <= 0) throw new ApiError(400, 'Payment amount must be positive.');
        }
        const posPaid = paymentComponents.reduce((s, p) => s + p.amount, 0);
        if (posPaid > netSales) throw new ApiError(400, 'Amount received cannot be more than the invoice total.');
        const posCredit = netSales - posPaid;

        const customer = await tx.customer.findUnique({ where: { id: input.customerId } });
        if (!customer) throw new ApiError(400, 'Select a valid customer.');
        if (!customer.active) throw new ApiError(400, `${customer.name} is inactive. Activate it before billing.`);

        const settings = await getSettings(tx);
        if (settings.enforceCreditLimit && posCredit > 0) {
          const balance = await getCustomerBalance(tx, customer.id);
          const availableCredit = customer.creditLimit - balance;
          if (posCredit > availableCredit) {
            throw new ApiError(
              400,
              `Credit limit exceeded for ${customer.name}. Available credit ₹${(Math.max(0, availableCredit) / 100).toFixed(2)}, credit portion ₹${(posCredit / 100).toFixed(2)}.`,
              'CREDIT_LIMIT',
            );
          }
        }

        // Lock candidate lots in deterministic product order before checking availability.
        await lockActiveLotsForProducts(tx, productIds);

        // Check stock for every item before creating any rows, so a stock conflict leaves no partial invoice.
        for (const item of prepared) {
          const lots = await fifoLots(tx, item.productId);
          const available = lots.reduce((sum, lot) => sum.plus(dec(lot.remainingWeightKg)), new Prisma.Decimal(0));
          if (available.plus(EPSILON).lt(item.weightKg)) {
            throw new ApiError(
              409,
              `Insufficient stock for ${item.productName}. Available ${available.toFixed(3)} KG, required ${item.weightKg.toFixed(3)} KG.`,
              'STOCK_CONFLICT',
              {
                productId: item.productId,
                productName: item.productName,
                availableKg: available.toNumber(),
                requiredKg: item.weightKg.toNumber(),
                shortages: [
                  {
                    productId: item.productId,
                    productName: item.productName,
                    availableKg: available.toNumber(),
                    requiredKg: item.weightKg.toNumber(),
                  },
                ],
              },
            );
          }
        }

        const invoiceNo = await nextDocNo(tx, 'invoice', date);

        // GST is displayed as included in item rates. It changes the tax breakup, not the invoice total.
        const gstRate = settings.gstEnabled ? dec(settings.gstRate) : new Prisma.Decimal(0);
        const taxAmount = gstRate.gt(0)
          ? netSales - roundInt(dec(netSales).mul(100).div(dec(100).plus(gstRate)))
          : 0;

        const sale = await tx.sale.create({
          data: {
            invoiceNo,
            customerId: customer.id,
            date,
            subtotal,
            itemDiscount,
            invoiceDiscount,
            discountTotal: itemDiscount + invoiceDiscount,
            netSales,
            cogs: 0,
            taxRate: gstRate,
            taxAmount,
            posPaid,
            posCredit,
            paidAmount: posPaid,
            creditAmount: 0,
            balanceDue: posCredit,
            notes: input.notes || '',
            status: 'POSTED',
            source: input.source === 'OFFLINE' ? 'OFFLINE' : 'ONLINE',
            clientTxnId: input.clientTxnId || null,
            createdById: userId,
          },
        });

        let totalCogs = 0;
        for (const item of prepared) {
          const saleItem = await tx.saleItem.create({
            data: {
              saleId: sale.id,
              productId: item.productId,
              quantity: item.quantity,
              unit: item.unit,
              weightKg: item.weightKg,
              rate: item.rate,
              rateUnit: item.rateUnit,
              grossAmount: item.grossAmount,
              discount: item.discount,
              invoiceDiscountShare: item.invoiceDiscountShare,
              netAmount: item.netAmount,
              cogs: 0,
            },
          });

          const lots = await fifoLots(tx, item.productId);
          const available = lots.reduce((sum, lot) => sum.plus(dec(lot.remainingWeightKg)), new Prisma.Decimal(0));
          if (available.plus(EPSILON).lt(item.weightKg)) {
            throw new ApiError(
              409,
              `Insufficient stock for ${item.productName}. Available ${available.toFixed(3)} KG, required ${item.weightKg.toFixed(3)} KG.`,
              'STOCK_CONFLICT',
              {
                productId: item.productId,
                productName: item.productName,
                availableKg: available.toNumber(),
                requiredKg: item.weightKg.toNumber(),
                shortages: [
                  {
                    productId: item.productId,
                    productName: item.productName,
                    availableKg: available.toNumber(),
                    requiredKg: item.weightKg.toNumber(),
                  },
                ],
              },
            );
          }

          let need = item.weightKg;
          let itemCogs = 0;
          for (const lot of lots) {
            if (need.lte(EPSILON)) break;
            const lotRemaining = dec(lot.remainingWeightKg);
            if (lotRemaining.lte(EPSILON)) continue;
            const take = Prisma.Decimal.min(need, lotRemaining);
            const consumed = await consumeFromLot(tx, {
              lotId: lot.id,
              weightKg: take.toNumber(),
              movementType: 'SALE_OUT',
              date,
              userId,
              referenceType: 'SALE',
              referenceId: sale.id,
              referenceNo: invoiceNo,
              reason: `Sale ${invoiceNo}`,
            });
            await tx.saleItemLot.create({
              data: { saleItemId: saleItem.id, lotId: consumed.lotId, weightKg: consumed.weightKg, cost: consumed.cost },
            });
            itemCogs += consumed.cost;
            need = need.minus(consumed.weightKg);
          }
          if (need.gt(EPSILON)) {
            throw new ApiError(409, `Stock changed while billing ${item.productName}. Please retry.`, 'STOCK_CONFLICT');
          }
          await tx.saleItem.update({ where: { id: saleItem.id }, data: { cogs: itemCogs } });
          totalCogs += itemCogs;
        }
        await tx.sale.update({ where: { id: sale.id }, data: { cogs: totalCogs } });

        await addCustomerLedger(tx, {
          customerId: customer.id,
          date,
          type: 'SALE',
          refType: 'SALE',
          refId: sale.id,
          refNo: invoiceNo,
          description: `Sales invoice ${invoiceNo}`,
          debit: netSales,
          createdById: userId,
        });

        for (const component of paymentComponents) {
          const paymentNo = await nextDocNo(tx, 'receipt', date);
          const payment = await tx.customerPayment.create({
            data: {
              paymentNo,
              customerId: customer.id,
              date,
              amount: component.amount,
              method: component.method as PaymentMethod,
              reference: '',
              notes: `Received with invoice ${invoiceNo}`,
              unappliedAmount: 0,
              source: 'BILLING',
              createdById: userId,
              allocations: { create: { invoiceId: sale.id, amount: component.amount } },
            },
          });
          await addCustomerLedger(tx, {
            customerId: customer.id,
            date,
            type: 'CUST_PAYMENT',
            refType: 'CUSTOMER_PAYMENT',
            refId: payment.id,
            refNo: paymentNo,
            description: `Receipt ${paymentNo} against ${invoiceNo} (${component.method})`,
            credit: component.amount,
            createdById: userId,
          });
        }
        await tx.sale.update({ where: { id: sale.id }, data: { paidAmount: posPaid, balanceDue: posCredit } });

        if (input.clientTxnId) {
          await tx.syncLog.create({
            data: {
              clientTxnId: input.clientTxnId,
              userId,
              status: 'SUCCESS',
              invoiceId: sale.id,
              invoiceNo,
              message: 'Offline invoice synced successfully.',
            },
          });
        }
        await writeAudit(tx, userId, 'SALE_CREATE', 'Sale', sale.id, invoiceNo, {
          customer: customer.name,
          netSales,
          cogs: totalCogs,
          paid: posPaid,
          credit: posCredit,
          source: input.source || 'ONLINE',
        });

        const full = await tx.sale.findUniqueOrThrow({ where: { id: sale.id }, include: saleDetailInclude });
        return { sale: full, idempotent: false };
      },
      { timeout: 30000 },
    );
  } catch (error) {
    if (input.clientTxnId && error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      const existing = await prisma.sale.findUnique({
        where: { clientTxnId: input.clientTxnId },
        include: saleDetailInclude,
      });
      if (existing) {
        await prisma.syncLog.create({
          data: {
            clientTxnId: input.clientTxnId,
            userId,
            status: 'DUPLICATE',
            invoiceId: existing.id,
            invoiceNo: existing.invoiceNo,
            message: 'Concurrent duplicate sync detected. Existing invoice returned.',
          },
        });
        return { sale: existing, idempotent: true };
      }
    }
    throw error;
  }
}

export async function cancelSale(invoiceId: string, reason: string, userId: string): Promise<SaleDetail> {
  if (!reason || !reason.trim()) throw new ApiError(400, 'Cancellation reason is required.');
  return prisma.$transaction(
    async (tx) => {
      await lockSaleRows(tx, [invoiceId]);
      const pre = await tx.sale.findUnique({
        where: { id: invoiceId },
        include: { items: { include: { lots: true } }, returns: true },
      });
      if (!pre) throw new ApiError(404, 'Invoice not found.');
      if (pre.status === 'CANCELLED') throw new ApiError(409, 'This invoice is already cancelled.');
      if (pre.returns.length > 0) {
        throw new ApiError(
          409,
          'Invoices with processed returns cannot be cancelled. Keep the invoice and use credit notes for returns.',
          'HAS_RETURNS',
        );
      }

      const sale = await tx.sale.findUniqueOrThrow({
        where: { id: invoiceId },
        include: { customer: true, items: { include: { lots: true } } },
      });
      const { addToLot, lockLotsByIds } = await import('./inventory');
      const { unapplyInvoicePayments } = await import('./saleCommon');
      await lockLotsByIds(tx, sale.items.flatMap((item) => item.lots.map((l) => l.lotId)));

      let restoredCogs = 0;
      for (const item of sale.items) {
        for (const alloc of item.lots) {
          const capWeight = dec(alloc.weightKg).minus(dec(alloc.restoredWeightKg));
          if (capWeight.lte(EPSILON)) continue;
          const capCost = alloc.cost - alloc.restoredCost;
          await addToLot(tx, {
            lotId: alloc.lotId,
            weightKg: capWeight.toNumber(),
            cost: capCost,
            movementType: 'SALE_CANCEL_IN',
            date: sale.date,
            userId,
            referenceType: 'SALE_CANCEL',
            referenceId: sale.id,
            referenceNo: sale.invoiceNo,
            reason: `Invoice ${sale.invoiceNo} cancelled`,
            notes: reason.trim(),
          });
          await tx.saleItemLot.update({
            where: { id: alloc.id },
            data: { restoredWeightKg: { increment: capWeight }, restoredCost: { increment: capCost } },
          });
          restoredCogs += capCost;
        }
      }

      // All applied payments become unapplied customer credit. Nothing is deleted.
      const unapplied = await unapplyInvoicePayments(tx, sale.id, sale.paidAmount, `Invoice ${sale.invoiceNo} cancelled`);
      if (unapplied < sale.paidAmount) {
        throw new ApiError(409, 'Could not reverse all payments on this invoice. Please retry.');
      }

      await addCustomerLedger(tx, {
        customerId: sale.customerId,
        date: sale.date,
        type: 'SALE_CANCEL',
        refType: 'SALE',
        refId: sale.id,
        refNo: sale.invoiceNo,
        description: `Invoice ${sale.invoiceNo} cancelled - ${reason.trim()}`,
        credit: sale.netSales,
        createdById: userId,
      });

      await tx.sale.update({
        where: { id: sale.id },
        data: {
          status: 'CANCELLED',
          paidAmount: 0,
          creditAmount: 0,
          balanceDue: 0,
          cogs: 0,
          cancelledAt: new Date(),
          cancelledById: userId,
          cancelReason: reason.trim(),
        },
      });

      await writeAudit(tx, userId, 'SALE_CANCEL', 'Sale', sale.id, sale.invoiceNo, {
        customer: sale.customer.name,
        netSales: sale.netSales,
        cogsReversed: restoredCogs,
        paymentsUnapplied: unapplied,
        reason: reason.trim(),
      });

      return tx.sale.findUniqueOrThrow({ where: { id: sale.id }, include: saleDetailInclude });
    },
    { timeout: 30000 },
  );
}
