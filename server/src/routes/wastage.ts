import { Router } from 'express';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { prisma } from '../prisma';
import { asyncHandler, businessToday, d, rangeFilter, resolveRange, startOfMonth } from '../utils';
import { dateStr, optionalText, validate } from '../validate';
import { requireRole } from '../auth';
import { createWastage } from '../services/stockOps';

const router = Router();

function dayRange(from: string, to: string) {
  return { gte: d(from), lte: new Date(d(to).getTime() + 86400000 - 1) };
}

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const range = resolveRange(req.query, 'month');
    const where: Prisma.WastageWhereInput = { date: rangeFilter(range) };
    if (typeof req.query.productId === 'string' && req.query.productId) where.productId = req.query.productId;
    const today = businessToday();
    const [items, rangeAgg, todayAgg, monthAgg] = await Promise.all([
      prisma.wastage.findMany({
        where,
        include: {
          product: { select: { id: true, fruitName: true, variety: true, code: true } },
          lot: { select: { id: true, lotNo: true, unit: true, costPerKg: true } },
          createdBy: { select: { id: true, name: true } },
        },
        orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
        take: 1000,
      }),
      prisma.wastage.aggregate({ where, _sum: { cost: true, weightKg: true }, _count: true }),
      prisma.wastage.aggregate({ where: { date: dayRange(today, today) }, _sum: { cost: true, weightKg: true } }),
      prisma.wastage.aggregate({ where: { date: dayRange(startOfMonth(today), today) }, _sum: { cost: true, weightKg: true } }),
    ]);
    res.json({
      items,
      range,
      summary: {
        rangeCost: rangeAgg._sum.cost || 0,
        rangeWeightKg: Number(rangeAgg._sum.weightKg || 0),
        rangeCount: rangeAgg._count,
        todayCost: todayAgg._sum.cost || 0,
        todayWeightKg: Number(todayAgg._sum.weightKg || 0),
        monthCost: monthAgg._sum.cost || 0,
        monthWeightKg: Number(monthAgg._sum.weightKg || 0),
      },
    });
  }),
);

const createSchema = z.object({
  productId: z.string().min(1, 'Select a product.'),
  lotId: z.string().min(1, 'Select an inventory lot.'),
  weightKg: z.number().positive('Wasted weight must be greater than zero.').max(1_000_000_000),
  reason: z.enum(['ROTTEN', 'DAMAGED', 'SPOILAGE', 'HANDLING', 'OTHER']),
  date: dateStr,
  notes: optionalText(1000),
});

router.post(
  '/',
  requireRole('OWNER', 'STOCK'),
  asyncHandler(async (req, res) => {
    const input = validate(createSchema, req.body);
    res.status(201).json(await createWastage(input, req.user!.id));
  }),
);

export default router;
