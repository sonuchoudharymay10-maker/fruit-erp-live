import { Router } from 'express';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { prisma } from '../prisma';
import { asyncHandler, rangeFilter, resolveRange } from '../utils';
import { dateStr, validate } from '../validate';
import { requireRole } from '../auth';
import { getStockSummary } from '../services/accounting';
import { approveAdjustment, rejectAdjustment, requestAdjustment } from '../services/stockOps';

const router = Router();

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const search = String(req.query.search || '').trim().toLowerCase();
    const products = (await getStockSummary(prisma)).filter((p) => {
      if (!search) return true;
      return `${p.fruitName} ${p.variety} ${p.code}`.toLowerCase().includes(search);
    });
    const totals = {
      stockWeightKg: Math.round(products.reduce((s, p) => s + p.stockWeightKg, 0) * 1000) / 1000,
      stockValue: products.reduce((s, p) => s + p.stockValue, 0),
      lowStockCount: products.filter((p) => p.lowStock).length,
      productCount: products.length,
    };
    res.json({ products, totals });
  }),
);

router.get(
  '/lots',
  asyncHandler(async (req, res) => {
    const where: Prisma.InventoryLotWhereInput = {};
    if (typeof req.query.productId === 'string' && req.query.productId) where.productId = req.query.productId;
    if (req.query.status !== 'all') where.remainingWeightKg = { gt: 0 };
    if (req.query.onlyAvailable === 'true') {
      where.status = 'ACTIVE';
      where.remainingWeightKg = { gt: 0 };
    }
    const search = String(req.query.search || '').trim();
    if (search) {
      where.OR = [
        { lotNo: { contains: search, mode: 'insensitive' } },
        { product: { fruitName: { contains: search, mode: 'insensitive' } } },
        { supplier: { name: { contains: search, mode: 'insensitive' } } },
        { purchase: { purchaseNo: { contains: search, mode: 'insensitive' } } },
      ];
    }
    const lots = await prisma.inventoryLot.findMany({
      where,
      include: {
        product: { select: { id: true, fruitName: true, variety: true, code: true } },
        supplier: { select: { id: true, name: true } },
        purchase: { select: { id: true, purchaseNo: true, supplierInvoiceNo: true } },
      },
      orderBy: [{ purchaseDate: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      take: 1000,
    });
    res.json(lots);
  }),
);

router.get(
  '/movements',
  asyncHandler(async (req, res) => {
    const range = resolveRange(req.query, 'month');
    const where: Prisma.StockMovementWhereInput = { date: rangeFilter(range) };
    if (typeof req.query.productId === 'string' && req.query.productId) where.productId = req.query.productId;
    if (typeof req.query.lotId === 'string' && req.query.lotId) where.lotId = req.query.lotId;
    if (typeof req.query.type === 'string' && req.query.type) where.type = req.query.type as Prisma.EnumMovementTypeFilter;
    const search = String(req.query.search || '').trim();
    if (search) {
      where.OR = [
        { referenceNo: { contains: search, mode: 'insensitive' } },
        { reason: { contains: search, mode: 'insensitive' } },
        { product: { fruitName: { contains: search, mode: 'insensitive' } } },
        { lot: { lotNo: { contains: search, mode: 'insensitive' } } },
      ];
    }
    const movements = await prisma.stockMovement.findMany({
      where,
      include: {
        product: { select: { id: true, fruitName: true, variety: true, code: true } },
        lot: { select: { id: true, lotNo: true } },
        user: { select: { id: true, name: true } },
      },
      orderBy: [{ date: 'desc' }, { id: 'desc' }],
      take: 2000,
    });
    res.json(movements.map((m) => ({ ...m, movementNo: `SM-${String(m.id).padStart(6, '0')}` })));
  }),
);

const adjustmentInclude = {
  product: { select: { id: true, fruitName: true, variety: true, code: true } },
  lot: { select: { id: true, lotNo: true, unit: true, remainingWeightKg: true, costPerKg: true } },
  requestedBy: { select: { id: true, name: true } },
  approvedBy: { select: { id: true, name: true } },
};

router.get(
  '/adjustments',
  asyncHandler(async (req, res) => {
    const where: Prisma.StockAdjustmentWhereInput = {};
    if (typeof req.query.status === 'string' && ['PENDING', 'APPROVED', 'REJECTED'].includes(req.query.status)) {
      where.status = req.query.status as Prisma.EnumAdjustmentStatusFilter;
    }
    const adjustments = await prisma.stockAdjustment.findMany({
      where,
      include: adjustmentInclude,
      orderBy: [{ createdAt: 'desc' }],
      take: 500,
    });
    res.json(adjustments);
  }),
);

const requestSchema = z.object({
  lotId: z.string().min(1, 'Select an inventory lot.'),
  countedWeightKg: z.number().min(0).max(1_000_000_000),
  reason: z.string().trim().min(2, 'Enter a reason for the adjustment.').max(300),
  date: dateStr,
});

router.post(
  '/adjustments',
  requireRole('OWNER', 'STOCK'),
  asyncHandler(async (req, res) => {
    const input = validate(requestSchema, req.body);
    res.status(201).json(await requestAdjustment(input, req.user!.id));
  }),
);

router.post(
  '/adjustments/:id/approve',
  requireRole('OWNER'),
  asyncHandler(async (req, res) => {
    const note = String(req.body?.note || '').trim().slice(0, 500);
    res.json(await approveAdjustment(req.params.id, note, req.user!.id));
  }),
);

router.post(
  '/adjustments/:id/reject',
  requireRole('OWNER'),
  asyncHandler(async (req, res) => {
    const note = String(req.body?.note || '').trim().slice(0, 500);
    res.json(await rejectAdjustment(req.params.id, note, req.user!.id));
  }),
);

export default router;
