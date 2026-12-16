import { ExpenseCategory, Prisma, WastageReason } from '@prisma/client';
import { prisma } from '../prisma';
import { ApiError, d, dec, EPSILON, roundInt } from '../utils';
import { writeAudit } from './audit';
import { addToLot, consumeFromLot, lockLot } from './inventory';
import { nextDocNo } from './settings';
import { p3 } from './saleCommon';

const WASTAGE_REASONS = ['ROTTEN', 'DAMAGED', 'SPOILAGE', 'HANDLING', 'OTHER'];

export interface WastageInput {
  productId: string;
  lotId: string;
  weightKg: number;
  reason: string;
  date: string;
  notes?: string;
}

export async function createWastage(input: WastageInput, userId: string) {
  if (!WASTAGE_REASONS.includes(input.reason)) throw new ApiError(400, 'Select a valid wastage reason.');
  const weight = p3(input.weightKg);
  if (weight.lte(0)) throw new ApiError(400, 'Wasted weight must be greater than zero.');
  const date = d(input.date);

  return prisma.$transaction(async (tx) => {
    await lockLot(tx, input.lotId);
    const lot = await tx.inventoryLot.findUnique({ where: { id: input.lotId }, include: { product: true } });
    if (!lot) throw new ApiError(404, 'Inventory lot not found.');
    if (lot.productId !== input.productId) throw new ApiError(400, 'The selected lot does not belong to the selected product.');
    if (lot.status !== 'ACTIVE') throw new ApiError(409, `Lot ${lot.lotNo} is already exhausted.`);

    const wastageNo = await nextDocNo(tx, 'wastage', date);
    const consumed = await consumeFromLot(tx, {
      lotId: lot.id,
      weightKg: weight.toNumber(),
      movementType: 'WASTAGE_OUT',
      date,
      userId,
      referenceType: 'WASTAGE',
      referenceNo: wastageNo,
      reason: `Wastage: ${input.reason}`,
      notes: input.notes || '',
    });

    const wastage = await tx.wastage.create({
      data: {
        wastageNo,
        productId: lot.productId,
        lotId: lot.id,
        weightKg: consumed.weightKg,
        quantity: p3(Math.abs(consumed.quantity)),
        unit: lot.unit,
        reason: input.reason as WastageReason,
        notes: input.notes || '',
        date,
        cost: consumed.cost,
        createdById: userId,
      },
    });
    await tx.stockMovement.update({ where: { id: consumed.movementId }, data: { referenceId: wastage.id } });

    await writeAudit(tx, userId, 'WASTAGE_CREATE', 'Wastage', wastage.id, wastageNo, {
      product: lot.product.fruitName,
      lotNo: lot.lotNo,
      weightKg: consumed.weightKg,
      cost: consumed.cost,
      reason: input.reason,
    });

    return tx.wastage.findUniqueOrThrow({
      where: { id: wastage.id },
      include: { product: true, lot: { select: { lotNo: true, unit: true } }, createdBy: { select: { id: true, name: true } } },
    });
  });
}

export interface AdjustmentRequestInput {
  lotId: string;
  countedWeightKg: number;
  reason: string;
  date: string;
}

export async function requestAdjustment(input: AdjustmentRequestInput, userId: string) {
  if (!input.reason || !input.reason.trim()) throw new ApiError(400, 'Enter a reason for the stock adjustment.');
  const counted = p3(input.countedWeightKg);
  if (counted.lt(0)) throw new ApiError(400, 'Counted weight cannot be negative.');
  const date = d(input.date);

  return prisma.$transaction(async (tx) => {
    await lockLot(tx, input.lotId);
    const lot = await tx.inventoryLot.findUnique({ where: { id: input.lotId }, include: { product: true } });
    if (!lot) throw new ApiError(404, 'Inventory lot not found.');
    const system = dec(lot.remainingWeightKg);
    const diff = counted.minus(system);
    const estimatedCost = diff.lt(0)
      ? -Math.min(lot.remainingCost, roundInt(diff.abs().mul(dec(lot.costPerKg))))
      : roundInt(diff.mul(dec(lot.costPerKg)));

    const adjustmentNo = await nextDocNo(tx, 'adjustment', date);
    const adjustment = await tx.stockAdjustment.create({
      data: {
        adjustmentNo,
        lotId: lot.id,
        productId: lot.productId,
        systemWeightKg: system,
        countedWeightKg: counted,
        differenceKg: diff,
        costImpact: estimatedCost,
        reason: input.reason.trim(),
        status: 'PENDING',
        requestedById: userId,
        date,
      },
    });

    await writeAudit(tx, userId, 'ADJUSTMENT_REQUEST', 'StockAdjustment', adjustment.id, adjustmentNo, {
      product: lot.product.fruitName,
      lotNo: lot.lotNo,
      systemWeightKg: system.toNumber(),
      countedWeightKg: counted.toNumber(),
      differenceKg: diff.toNumber(),
      reason: input.reason.trim(),
    });

    return tx.stockAdjustment.findUniqueOrThrow({
      where: { id: adjustment.id },
      include: { product: true, lot: { select: { lotNo: true, unit: true } }, requestedBy: { select: { id: true, name: true } } },
    });
  });
}

const adjustmentInclude = {
  product: true,
  lot: { select: { id: true, lotNo: true, unit: true, remainingWeightKg: true, costPerKg: true } },
  requestedBy: { select: { id: true, name: true } },
  approvedBy: { select: { id: true, name: true } },
} satisfies Prisma.StockAdjustmentInclude;

export async function approveAdjustment(id: string, note: string, userId: string) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "StockAdjustment" WHERE "id" = ${id} FOR UPDATE`);
    const adj = await tx.stockAdjustment.findUnique({ where: { id }, include: { product: true, lot: true } });
    if (!adj) throw new ApiError(404, 'Stock adjustment not found.');
    if (adj.status !== 'PENDING') throw new ApiError(409, `This adjustment is already ${adj.status.toLowerCase()}.`);

    await lockLot(tx, adj.lotId);
    const lot = await tx.inventoryLot.findUniqueOrThrow({ where: { id: adj.lotId } });
    const current = dec(lot.remainingWeightKg);
    const counted = dec(adj.countedWeightKg);
    const delta = counted.minus(current);
    let costImpact = 0;

    if (delta.abs().lte(EPSILON)) {
      // No stock difference against the current lot balance.
      costImpact = 0;
    } else if (delta.lt(0)) {
      const consumed = await consumeFromLot(tx, {
        lotId: lot.id,
        weightKg: delta.abs().toNumber(),
        movementType: 'ADJUSTMENT_OUT',
        date: adj.date,
        userId,
        referenceType: 'ADJUSTMENT',
        referenceId: adj.id,
        referenceNo: adj.adjustmentNo,
        reason: `Stock adjustment: ${adj.reason}`,
        notes: note || '',
      });
      costImpact = -consumed.cost;
    } else {
      const addCost = roundInt(delta.mul(dec(lot.costPerKg)));
      const added = await addToLot(tx, {
        lotId: lot.id,
        weightKg: delta.toNumber(),
        cost: addCost,
        movementType: 'ADJUSTMENT_IN',
        date: adj.date,
        userId,
        referenceType: 'ADJUSTMENT',
        referenceId: adj.id,
        referenceNo: adj.adjustmentNo,
        reason: `Stock adjustment: ${adj.reason}`,
        notes: note || '',
      });
      costImpact = added.cost;
    }

    await tx.stockAdjustment.update({
      where: { id: adj.id },
      data: {
        systemWeightKg: current,
        differenceKg: delta,
        costImpact,
        status: 'APPROVED',
        approvedById: userId,
        approvedAt: new Date(),
        reviewNote: note || '',
      },
    });

    await writeAudit(tx, userId, 'ADJUSTMENT_APPROVE', 'StockAdjustment', adj.id, adj.adjustmentNo, {
      product: adj.product.fruitName,
      lotNo: lot.lotNo,
      systemBeforeKg: current.toNumber(),
      countedKg: counted.toNumber(),
      approvedDifferenceKg: delta.toNumber(),
      costImpact,
      note: note || '',
    });

    return tx.stockAdjustment.findUniqueOrThrow({ where: { id: adj.id }, include: adjustmentInclude });
  });
}

export async function rejectAdjustment(id: string, note: string, userId: string) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "StockAdjustment" WHERE "id" = ${id} FOR UPDATE`);
    const adj = await tx.stockAdjustment.findUnique({ where: { id } });
    if (!adj) throw new ApiError(404, 'Stock adjustment not found.');
    if (adj.status !== 'PENDING') throw new ApiError(409, `This adjustment is already ${adj.status.toLowerCase()}.`);
    await tx.stockAdjustment.update({
      where: { id: adj.id },
      data: { status: 'REJECTED', approvedById: userId, approvedAt: new Date(), reviewNote: note || '' },
    });
    await writeAudit(tx, userId, 'ADJUSTMENT_REJECT', 'StockAdjustment', adj.id, adj.adjustmentNo, {
      countedKg: adj.countedWeightKg.toNumber(),
      note: note || '',
    });
    return tx.stockAdjustment.findUniqueOrThrow({ where: { id: adj.id }, include: adjustmentInclude });
  });
}

export const EXPENSE_CATEGORIES = [
  'RENT',
  'SALARIES',
  'ELECTRICITY',
  'FUEL',
  'MAINTENANCE',
  'PACKAGING',
  'PHONE_INTERNET',
  'OTHER',
];

export interface ExpenseInput {
  date: string;
  category: string;
  description: string;
  amount: number;
  method: 'CASH' | 'UPI' | 'BANK';
  reference?: string;
  notes?: string;
}

export async function createExpense(input: ExpenseInput, userId: string) {
  if (!EXPENSE_CATEGORIES.includes(input.category)) throw new ApiError(400, 'Select a valid expense category.');
  if (!input.description || !input.description.trim()) throw new ApiError(400, 'Expense description is required.');
  if (!['CASH', 'UPI', 'BANK'].includes(input.method)) throw new ApiError(400, 'Select a valid payment method.');
  const amount = roundInt(input.amount);
  if (amount <= 0) throw new ApiError(400, 'Expense amount must be greater than zero.');
  const date = d(input.date);

  return prisma.$transaction(async (tx) => {
    const expenseNo = await nextDocNo(tx, 'expense', date);
    const expense = await tx.expense.create({
      data: {
        expenseNo,
        date,
        category: input.category as ExpenseCategory,
        description: input.description.trim(),
        amount,
        method: input.method as 'CASH' | 'UPI' | 'BANK',
        reference: input.reference || '',
        notes: input.notes || '',
        createdById: userId,
      },
    });
    await writeAudit(tx, userId, 'EXPENSE_CREATE', 'Expense', expense.id, expenseNo, {
      category: input.category,
      description: expense.description,
      amount,
      method: input.method,
    });
    return tx.expense.findUniqueOrThrow({
      where: { id: expense.id },
      include: { createdBy: { select: { id: true, name: true } } },
    });
  });
}

export async function updateExpense(id: string, input: Partial<ExpenseInput>, userId: string) {
  return prisma.$transaction(async (tx) => {
    const existing = await tx.expense.findUnique({ where: { id } });
    if (!existing) throw new ApiError(404, 'Expense not found.');
    if (existing.voided) throw new ApiError(409, 'A voided expense cannot be edited.');

    const data: Prisma.ExpenseUpdateInput = {};
    if (input.date !== undefined) data.date = d(input.date);
    if (input.category !== undefined) {
      if (!EXPENSE_CATEGORIES.includes(input.category)) throw new ApiError(400, 'Select a valid expense category.');
      data.category = input.category as ExpenseCategory;
    }
    if (input.description !== undefined) {
      if (!input.description.trim()) throw new ApiError(400, 'Expense description is required.');
      data.description = input.description.trim();
    }
    if (input.amount !== undefined) {
      const amount = roundInt(input.amount);
      if (amount <= 0) throw new ApiError(400, 'Expense amount must be greater than zero.');
      data.amount = amount;
    }
    if (input.method !== undefined) {
      if (!['CASH', 'UPI', 'BANK'].includes(input.method)) throw new ApiError(400, 'Select a valid payment method.');
      data.method = input.method;
    }
    if (input.reference !== undefined) data.reference = input.reference;
    if (input.notes !== undefined) data.notes = input.notes;

    const updated = await tx.expense.update({ where: { id }, data });
    await writeAudit(tx, userId, 'EXPENSE_UPDATE', 'Expense', id, existing.expenseNo, {
      before: {
        date: existing.date.toISOString().slice(0, 10),
        category: existing.category,
        description: existing.description,
        amount: existing.amount,
        method: existing.method,
      },
      after: {
        date: updated.date.toISOString().slice(0, 10),
        category: updated.category,
        description: updated.description,
        amount: updated.amount,
        method: updated.method,
      },
    });
    return tx.expense.findUniqueOrThrow({
      where: { id },
      include: { createdBy: { select: { id: true, name: true } } },
    });
  });
}

export async function voidExpense(id: string, reason: string, userId: string) {
  if (!reason || !reason.trim()) throw new ApiError(400, 'Enter a reason for voiding this expense.');
  return prisma.$transaction(async (tx) => {
    const existing = await tx.expense.findUnique({ where: { id } });
    if (!existing) throw new ApiError(404, 'Expense not found.');
    if (existing.voided) throw new ApiError(409, 'This expense is already voided.');
    const updated = await tx.expense.update({
      where: { id },
      data: { voided: true, voidReason: reason.trim() },
    });
    await writeAudit(tx, userId, 'EXPENSE_VOID', 'Expense', id, existing.expenseNo, {
      amount: existing.amount,
      description: existing.description,
      reason: reason.trim(),
    });
    return updated;
  });
}

export { WASTAGE_REASONS };
