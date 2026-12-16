import { Router } from 'express';
import { prisma } from '../prisma';
import { asyncHandler, resolveRange } from '../utils';
import { computeFinancials, getStockSummary } from '../services/accounting';

const router = Router();

router.get(
  '/summary',
  asyncHandler(async (req, res) => {
    const range = resolveRange(req.query, 'month');
    const [financials, stock] = await Promise.all([
      computeFinancials(prisma, range.fromDate, range.toDate),
      getStockSummary(prisma),
    ]);
    res.json({
      ...financials,
      stock: {
        lowStock: stock.filter((s) => s.lowStock),
        totals: {
          weightKg: Math.round(stock.reduce((s, p) => s + p.stockWeightKg, 0) * 1000) / 1000,
          value: stock.reduce((s, p) => s + p.stockValue, 0),
        },
      },
    });
  }),
);

export default router;
