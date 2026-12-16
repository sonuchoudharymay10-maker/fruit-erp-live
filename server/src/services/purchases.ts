import { PaymentMethod, Prisma, Unit } from '@prisma/client';
import { prisma } from '../prisma';
import { ApiError, allocateProportional, d, dec, EPSILON, roundInt, round6 } from '../utils';
import { writeAudit } from './audit';
import { addSupplierLedger } from './ledger';
import { nextDocNo } from './settings';
import { p3 } from './saleCommon';

export interface PurchaseItemInput {
  productId: string;
  quantity: number;
  unit: Unit;
  weightKg: number;
  rate: number;
  rateUnit?: Unit;
}

export interface CreatePurchaseInput {
  supplierId: string;
  supplierInvoiceNo?: string;
  purchaseDate: string;
  items: PurchaseItemInput[];
  transportCharges?: number;
  loadingCharges?: number;
  unloadingCharges?: number;
  otherCharges?: number;
  paidAmount?: number;
  paymentMethod?: 'CASH' | 'UPI' | 'BANK' | 'CREDIT';
  notes?: string;
}

export const purchaseDetailInclude = {
  supplier: true,
  createdBy: { select: { id: true, name: true } },
  items: { include: { product: true, lot: true }, orderBy: { id: 'asc' as const } },
  payments: { include: { payment: true } },
} satisfies Prisma.PurchaseInclude;

export async function getPurchaseDetail(db: Prisma.TransactionClient | typeof prisma, id: string) {
  return db.purchase.findUnique({ where: { id }, include: purchaseDetailInclude });
}

/**
 * Creates a purchase, its lots, and supplier liability/payment entries atomically.
 * Shared direct costs (transport, loading, unloading, other) are allocated to items
 * in proportion to item purchase value using largest-remainder integer paise allocation.
 */
export async function createPurchase(input: CreatePurchaseInput, userId: string) {
  if (!input.items || input.items.length === 0) throw new ApiError(400, 'Add at least one product to the purchase.');
  const date = d(input.purchaseDate);
  const transport = roundInt(input.transportCharges || 0);
  const loading = roundInt(input.loadingCharges || 0);
  const unloading = roundInt(input.unloadingCharges || 0);
  const other = roundInt(input.otherCharges || 0);
  for (const [label, value] of [['Transport', transport], ['Loading', loading], ['Unloading', unloading], ['Other', other]] as const) {
    if (value < 0) throw new ApiError(400, `${label} charges cannot be negative.`);
  }

  return prisma.$transaction(
    async (tx) => {
      const supplier = await tx.supplier.findUnique({ where: { id: input.supplierId } });
      if (!supplier) throw new ApiError(400, 'Select a valid supplier.');
      if (!supplier.active) throw new ApiError(400, `${supplier.name} is inactive and cannot receive purchases.`);

      const productIds = [...new Set(input.items.map((i) => i.productId))];
      const products = await tx.product.findMany({ where: { id: { in: productIds } } });
      const productMap = new Map(products.map((p) => [p.id, p]));

      const prepared = input.items.map((item) => {
        const product = productMap.get(item.productId);
        if (!product) throw new ApiError(400, 'A selected product does not exist.');
        if (!product.active) throw new ApiError(400, `${product.fruitName} is inactive and cannot be purchased.`);
        const label = product.variety ? `${product.fruitName} - ${product.variety}` : product.fruitName;

        const quantity = p3(item.quantity);
        if (quantity.lte(0)) throw new ApiError(400, `Quantity for ${label} must be greater than zero.`);
        if (!Number.isFinite(item.weightKg)) throw new ApiError(400, `Actual weight is required for ${label}.`);

        let weightKg: Prisma.Decimal;
        if (item.unit === 'KG') {
          if (p3(item.weightKg).minus(quantity).abs().gt(EPSILON)) {
            throw new ApiError(400, `For KG purchases, actual weight must equal quantity (${label}).`);
          }
          weightKg = quantity;
        } else {
          weightKg = p3(item.weightKg);
          if (weightKg.lte(0)) throw new ApiError(400, `Enter the actual total weight in KG for ${label}. Do not use an assumed box weight.`);
        }

        const rate = roundInt(item.rate);
        if (rate <= 0) throw new ApiError(400, `Purchase rate for ${label} must be greater than zero.`);
        const rateUnit = item.rateUnit || item.unit;
        const basis = rateUnit === item.unit ? quantity : weightKg;
        const amount = roundInt(basis.mul(rate));
        if (amount <= 0) throw new ApiError(400, `Purchase amount for ${label} must be greater than zero.`);

        return { productId: product.id, productName: label, quantity, unit: item.unit, weightKg, rate, rateUnit, amount };
      });

      const subtotal = prepared.reduce((s, i) => s + i.amount, 0);
      const totalCharges = transport + loading + unloading + other;
      const totalAmount = subtotal + totalCharges;
      if (totalAmount <= 0) throw new ApiError(400, 'Purchase total must be greater than zero.');

      const paidAmount = roundInt(input.paidAmount || 0);
      if (paidAmount < 0) throw new ApiError(400, 'Paid amount cannot be negative.');
      if (paidAmount > totalAmount) {
        throw new ApiError(400, 'Paid amount cannot exceed the purchase total. Record an advance through Supplier Payments.');
      }
      const method = input.paymentMethod || 'CREDIT';
      if (paidAmount > 0 && !['CASH', 'UPI', 'BANK'].includes(method)) {
        throw new ApiError(400, 'Select Cash, UPI or Bank Transfer when an amount is paid at purchase.');
      }
      if (paidAmount === 0 && method !== 'CREDIT' && !['CASH', 'UPI', 'BANK'].includes(method)) {
        throw new ApiError(400, 'Invalid payment method.');
      }

      const chargeShares = allocateProportional(totalCharges, prepared.map((i) => i.amount));
      const withLanded = prepared.map((item, idx) => {
        const allocatedCharges = chargeShares[idx];
        const landedCost = item.amount + allocatedCharges;
        const costPerKg = round6(dec(landedCost).div(item.weightKg));
        return { ...item, allocatedCharges, landedCost, costPerKg };
      });

      const purchaseNo = await nextDocNo(tx, 'purchase', date);
      const purchase = await tx.purchase.create({
        data: {
          purchaseNo,
          supplierId: supplier.id,
          supplierInvoiceNo: input.supplierInvoiceNo || '',
          purchaseDate: date,
          subtotal,
          transportCharges: transport,
          loadingCharges: loading,
          unloadingCharges: unloading,
          otherCharges: other,
          totalAmount,
          paidAmount,
          paymentMethod: paidAmount > 0 ? (method as PaymentMethod) : null,
          notes: input.notes || '',
          createdById: userId,
        },
      });

      for (const item of withLanded) {
        const purchaseItem = await tx.purchaseItem.create({
          data: {
            purchaseId: purchase.id,
            productId: item.productId,
            quantity: item.quantity,
            unit: item.unit,
            weightKg: item.weightKg,
            rate: item.rate,
            rateUnit: item.rateUnit,
            amount: item.amount,
            allocatedCharges: item.allocatedCharges,
            landedCost: item.landedCost,
            costPerKg: item.costPerKg,
          },
        });
        const lotNo = await nextDocNo(tx, 'lot', date);
        const lot = await tx.inventoryLot.create({
          data: {
            lotNo,
            productId: item.productId,
            supplierId: supplier.id,
            purchaseId: purchase.id,
            purchaseItemId: purchaseItem.id,
            purchaseDate: date,
            boxes: item.quantity,
            unit: item.unit,
            originalWeightKg: item.weightKg,
            remainingWeightKg: item.weightKg,
            originalQty: item.quantity,
            remainingQty: item.quantity,
            totalLandedCost: item.landedCost,
            costPerKg: item.costPerKg,
            remainingCost: item.landedCost,
            status: 'ACTIVE',
          },
        });
        await tx.stockMovement.create({
          data: {
            productId: item.productId,
            lotId: lot.id,
            type: 'PURCHASE_IN',
            quantity: item.quantity,
            unit: item.unit,
            weightKg: item.weightKg,
            costImpact: item.landedCost,
            date,
            userId,
            referenceType: 'PURCHASE',
            referenceId: purchase.id,
            referenceNo: purchaseNo,
            reason: input.supplierInvoiceNo ? `Purchase ${purchaseNo} (Supplier bill ${input.supplierInvoiceNo})` : `Purchase ${purchaseNo}`,
          },
        });
      }

      await addSupplierLedger(tx, {
        supplierId: supplier.id,
        date,
        type: 'PURCHASE',
        refType: 'PURCHASE',
        refId: purchase.id,
        refNo: purchaseNo,
        description: `Purchase ${purchaseNo}${input.supplierInvoiceNo ? ` (Supplier bill ${input.supplierInvoiceNo})` : ''}`,
        credit: totalAmount,
        createdById: userId,
      });

      if (paidAmount > 0) {
        const paymentNo = await nextDocNo(tx, 'payment', date);
        const payment = await tx.supplierPayment.create({
          data: {
            paymentNo,
            supplierId: supplier.id,
            date,
            amount: paidAmount,
            method: method as PaymentMethod,
            reference: '',
            notes: `Paid with purchase ${purchaseNo}`,
            unappliedAmount: 0,
            source: 'PURCHASE',
            createdById: userId,
            allocations: { create: { purchaseId: purchase.id, amount: paidAmount } },
          },
        });
        await addSupplierLedger(tx, {
          supplierId: supplier.id,
          date,
          type: 'SUPPLIER_PAYMENT',
          refType: 'SUPPLIER_PAYMENT',
          refId: payment.id,
          refNo: paymentNo,
          description: `Payment ${paymentNo} against ${purchaseNo} (${method})`,
          debit: paidAmount,
          createdById: userId,
        });
      }

      await writeAudit(tx, userId, 'PURCHASE_CREATE', 'Purchase', purchase.id, purchaseNo, {
        supplier: supplier.name,
        subtotal,
        charges: totalCharges,
        totalAmount,
        paidAtPurchase: paidAmount,
        items: withLanded.map((i) => ({
          productId: i.productId,
          quantity: i.quantity.toNumber(),
          unit: i.unit,
          weightKg: i.weightKg.toNumber(),
          amount: i.amount,
          allocatedCharges: i.allocatedCharges,
          landedCost: i.landedCost,
          costPerKg: i.costPerKg.toNumber(),
        })),
      });

      return tx.purchase.findUniqueOrThrow({ where: { id: purchase.id }, include: purchaseDetailInclude });
    },
    { timeout: 30000 },
  );
}
