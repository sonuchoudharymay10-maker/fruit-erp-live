import { Router } from 'express';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { prisma } from '../prisma';
import { asyncHandler, businessToday, d, rangeFilter, resolveRange, startOfMonth, startOfYear } from '../utils';
import { dateStr, methodEnum, optionalText, positiveInt, validate } from '../validate';
import { requireRole } from '../auth';
import { EXPENSE_CATEGORIES, createExpense, updateExpense, voidExpense } from '../services/stockOps';

const router = Router();

const categoryEnum = z.enum(['RENT', 'SALARIES', 'ELECTRICITY', 'FUEL', 'MAINTENANCE', 'PACKAGING', 'PHONE_INTERNET', 'OTHER']);
const createSchema = z.object({
  date: dateStr,
  category: categoryEnum,
  description: z.string().trim().min(2, 'Description is required.').max(300),
  amount: positiveInt,
  method: methodEnum,
  reference: optionalText(120),
  notes: optionalText(1000),
});
const updateSchema = createSchema.partial();

function dayRange(from: string, to: string) {
  return { gte: d(from), lte: new Date(d(to).getTime() + 86400000 - 1) };
}

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const range = resolveRange(req.query, 'month');
    const where: Prisma.ExpenseWhereInput = { date: rangeFilter(range), voided: false };
    if (typeof req.query.category === 'string' && req.query.category) where.category = req.query.category as Prisma.EnumExpenseCategoryFilter;
    const today = businessToday();
    const [items, rangeAgg, todayAgg, monthAgg, yearAgg, byCategory] = await Promise.all([
      prisma.expense.findMany({
        where: { date: rangeFilter(range) },
        include: { createdBy: { select: { id: true, name: true } } },
        orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
        take: 1000,
      }),
      prisma.expense.aggregate({ where, _sum: { amount: true }, _count: true }),
      prisma.expense.aggregate({ where: { date: dayRange(today, today), voided: false }, _sum: { amount: true } }),
      prisma.expense.aggregate({ where: { date: dayRange(startOfMonth(today), today), voided: false }, _sum: { amount: true } }),
      prisma.expense.aggregate({ where: { date: dayRange(startOfYear(today), today), voided: false }, _sum: { amount: true } }),
      prisma.expense.groupBy({ by: ['category'], where, _sum: { amount: true } }),
    ]);
    const categoryTotals: Record<string, number> = {};
    for (const c of EXPENSE_CATEGORIES) categoryTotals[c] = 0;
    for (const row of byCategory) categoryTotals[row.category] = row._sum.amount || 0;
    res.json({
      items,
      range,
      summary: {
        rangeTotal: rangeAgg._sum.amount || 0,
        rangeCount: rangeAgg._count,
        todayTotal: todayAgg._sum.amount || 0,
        monthTotal: monthAgg._sum.amount || 0,
        yearTotal: yearAgg._sum.amount || 0,
        categoryTotals,
      },
    });
  }),
);

router.post(
  '/',
  requireRole('OWNER', 'ACCOUNTANT'),
  asyncHandler(async (req, res) => {
    const input = validate(createSchema, req.body);
    res.status(201).json(await createExpense(input, req.user!.id));
  }),
);

router.patch(
  '/:id',
  requireRole('OWNER', 'ACCOUNTANT'),
  asyncHandler(async (req, res) => {
    const input = validate(updateSchema, req.body);
    res.json(await updateExpense(req.params.id, input, req.user!.id));
  }),
);

router.delete(
  '/:id',
  requireRole('OWNER', 'ACCOUNTANT'),
  asyncHandler(async (req, res) => {
    const reason = String(req.body?.reason || req.query.reason || '').trim();
    res.json(await voidExpense(req.params.id, reason, req.user!.id));
  }),
);

export default router;
