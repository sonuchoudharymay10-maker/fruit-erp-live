import { Prisma } from '@prisma/client';
import { Db } from '../prisma';
import { ApiError, dec, EPSILON, roundInt } from '../utils';

const P = Prisma.Decimal;

function p3(value: Prisma.Decimal | number | string): Prisma.Decimal {
  return new P(value.toString()).toDecimalPlaces(3, P.ROUND_HALF_UP);
}

/** Remaining package quantity is derived from weight. Remaining weight is always authoritative. */
export function deriveRemainingQty(
  originalQty: Prisma.Decimal | number,
  originalWeightKg: Prisma.Decimal | number,
  remainingWeightKg: Prisma.Decimal | number,
): Prisma.Decimal {
  const oq = dec(originalQty);
  const ow = dec(originalWeightKg);
  const rw = dec(remainingWeightKg);
  if (ow.lte(0) || rw.lte(0)) return p3(0);
  return p3(oq.mul(rw).div(ow));
}

export interface ConsumeParams {
  lotId: string;
  weightKg: number;
  movementType: 'SALE_OUT' | 'WASTAGE_OUT' | 'ADJUSTMENT_OUT';
  date: Date;
  userId: string;
  referenceType?: string;
  referenceId?: string;
  referenceNo?: string;
  reason?: string;
  notes?: string;
}

export interface ConsumeResult {
  lotId: string;
  lotNo: string;
  productId: string;
  unit: string;
  weightKg: number;
  cost: number;
  quantity: number;
  remainingWeightKg: number;
  remainingCost: number;
  status: string;
  movementId: number;
}

/**
 * Deducts actual weight from one lot at that lot's landed cost.
 * Callers must lock lots (SELECT ... FOR UPDATE) before calling inside a transaction.
 */
export async function consumeFromLot(tx: Db, params: ConsumeParams): Promise<ConsumeResult> {
  const lot = await tx.inventoryLot.findUnique({ where: { id: params.lotId } });
  if (!lot) throw new ApiError(404, 'Inventory lot not found.');
  if (lot.status !== 'ACTIVE' || dec(lot.remainingWeightKg).lte(0)) {
    throw new ApiError(409, `Lot ${lot.lotNo} has no available stock.`, 'INSUFFICIENT_STOCK', {
      lotId: lot.id,
      lotNo: lot.lotNo,
    });
  }

  const wanted = p3(params.weightKg);
  if (wanted.lte(0)) throw new ApiError(400, 'Weight must be greater than zero.');

  const available = dec(lot.remainingWeightKg);
  if (wanted.gt(available.plus(EPSILON))) {
    throw new ApiError(
      409,
      `Insufficient stock in lot ${lot.lotNo}. Available ${available.toFixed(3)} KG, requested ${wanted.toFixed(3)} KG.`,
      'INSUFFICIENT_STOCK',
      { lotId: lot.id, lotNo: lot.lotNo, availableKg: available.toNumber(), requestedKg: wanted.toNumber() },
    );
  }

  // Close the lot when the difference is only rounding dust (<= 0.0005 KG).
  const closesLot = wanted.gte(available.minus(EPSILON));
  const consumeWeight = closesLot ? available : wanted;
  const remainingWeight = closesLot ? p3(0) : p3(available.minus(consumeWeight));

  let cost: number;
  if (closesLot) {
    cost = lot.remainingCost;
  } else {
    cost = Math.min(lot.remainingCost, roundInt(consumeWeight.mul(dec(lot.costPerKg))));
  }
  const remainingCost = lot.remainingCost - cost;
  const remainingQty = deriveRemainingQty(lot.originalQty, lot.originalWeightKg, remainingWeight);
  const status = remainingWeight.lte(0) ? 'EXHAUSTED' : 'ACTIVE';

  await tx.inventoryLot.update({
    where: { id: lot.id },
    data: {
      remainingWeightKg: remainingWeight,
      remainingQty,
      remainingCost,
      status,
    },
  });

  const qtyDelta = p3(dec(lot.originalQty).mul(consumeWeight).div(dec(lot.originalWeightKg))).neg();

  const movement = await tx.stockMovement.create({
    data: {
      productId: lot.productId,
      lotId: lot.id,
      type: params.movementType,
      quantity: qtyDelta,
      unit: lot.unit,
      weightKg: consumeWeight.neg(),
      costImpact: -cost,
      date: params.date,
      userId: params.userId,
      referenceType: params.referenceType || null,
      referenceId: params.referenceId || null,
      referenceNo: params.referenceNo || null,
      reason: params.reason || '',
      notes: params.notes || '',
    },
  });

  return {
    lotId: lot.id,
    lotNo: lot.lotNo,
    productId: lot.productId,
    unit: lot.unit,
    weightKg: consumeWeight.toNumber(),
    cost,
    quantity: qtyDelta.toNumber(),
    remainingWeightKg: remainingWeight.toNumber(),
    remainingCost,
    status,
    movementId: movement.id,
  };
}

export interface AddToLotParams {
  lotId: string;
  weightKg: number;
  cost: number;
  movementType: 'PURCHASE_IN' | 'SALE_RETURN_IN' | 'ADJUSTMENT_IN' | 'SALE_CANCEL_IN';
  date: Date;
  userId: string;
  referenceType?: string;
  referenceId?: string;
  referenceNo?: string;
  reason?: string;
  notes?: string;
}

export interface AddToLotResult {
  lotId: string;
  lotNo: string;
  productId: string;
  unit: string;
  weightKg: number;
  cost: number;
  quantity: number;
  remainingWeightKg: number;
  remainingCost: number;
  movementId: number;
}

/**
 * Adds actual weight and its cost back to an existing lot. Used for returns, cancellation reversal
 * and positive physical-stock corrections. Lots are locked by callers before invoking this.
 */
export async function addToLot(tx: Db, params: AddToLotParams): Promise<AddToLotResult> {
  const lot = await tx.inventoryLot.findUnique({ where: { id: params.lotId } });
  if (!lot) throw new ApiError(404, 'Inventory lot not found.');
  const addWeight = p3(params.weightKg);
  if (addWeight.lte(0)) throw new ApiError(400, 'Restock weight must be greater than zero.');
  const addCost = Math.max(0, roundInt(params.cost));

  const newWeight = p3(dec(lot.remainingWeightKg).plus(addWeight));
  const newCost = lot.remainingCost + addCost;
  const newQty = deriveRemainingQty(lot.originalQty, lot.originalWeightKg, newWeight);
  const qtyDelta = p3(dec(lot.originalQty).mul(addWeight).div(dec(lot.originalWeightKg)));

  await tx.inventoryLot.update({
    where: { id: lot.id },
    data: {
      remainingWeightKg: newWeight,
      remainingQty: newQty,
      remainingCost: newCost,
      status: 'ACTIVE',
    },
  });

  const movement = await tx.stockMovement.create({
    data: {
      productId: lot.productId,
      lotId: lot.id,
      type: params.movementType,
      quantity: qtyDelta,
      unit: lot.unit,
      weightKg: addWeight,
      costImpact: addCost,
      date: params.date,
      userId: params.userId,
      referenceType: params.referenceType || null,
      referenceId: params.referenceId || null,
      referenceNo: params.referenceNo || null,
      reason: params.reason || '',
      notes: params.notes || '',
    },
  });

  return {
    lotId: lot.id,
    lotNo: lot.lotNo,
    productId: lot.productId,
    unit: lot.unit,
    weightKg: addWeight.toNumber(),
    cost: addCost,
    quantity: qtyDelta.toNumber(),
    remainingWeightKg: newWeight.toNumber(),
    remainingCost: newCost,
    movementId: movement.id,
  };
}

/**
 * Lock active lots for the given products in a deterministic order to prevent overselling and deadlocks.
 * Must be called inside an interactive transaction.
 */
export async function lockActiveLotsForProducts(tx: Prisma.TransactionClient, productIds: string[]): Promise<void> {
  const ids = [...new Set(productIds)].sort();
  if (ids.length === 0) return;
  await tx.$queryRaw(
    Prisma.sql`SELECT "id" FROM "InventoryLot"
      WHERE "productId" IN (${Prisma.join(ids)})
        AND "status"::text = 'ACTIVE'
        AND "remainingWeightKg" > 0
      ORDER BY "productId", "purchaseDate", "createdAt", "id"
      FOR UPDATE`,
  );
}

export async function lockLot(tx: Prisma.TransactionClient, lotId: string): Promise<void> {
  await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "InventoryLot" WHERE "id" = ${lotId} FOR UPDATE`);
}

/** Locks specific lots in id order (used for restoring stock). */
export async function lockLotsByIds(tx: Prisma.TransactionClient, lotIds: string[]): Promise<void> {
  const ids = [...new Set(lotIds)].sort();
  if (ids.length === 0) return;
  await tx.$queryRaw(
    Prisma.sql`SELECT "id" FROM "InventoryLot" WHERE "id" IN (${Prisma.join(ids)}) ORDER BY "id" FOR UPDATE`,
  );
}

/** FIFO lots for a product. Remaining weight is the only consumption measure. */
export async function fifoLots(tx: Db, productId: string) {
  return tx.inventoryLot.findMany({
    where: { productId, status: 'ACTIVE', remainingWeightKg: { gt: 0 } },
    orderBy: [{ purchaseDate: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
  });
}

export function lowerBoundZero(value: number): number {
  return value > 0 ? value : 0;
}
