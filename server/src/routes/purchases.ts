import { Router } from 'express';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { prisma } from '../prisma';
import { ApiError, asyncHandler, isDateString, rangeFilter, resolveRange } from '../utils';
import { dateStr, methodEnum, nonNegInt, optionalText, positiveInt, unitEnum, validate } from '../validate';
import { requireRole } from '../auth';
import { createPurchase, purchaseDetailInclude } from '../services/purchases';

const router = Router();

const purchaseItemSchema = z.object({
  productId: z.string().min(1),
  quantity: z.number().positive().max(1_000_000_000),
  unit: unitEnum,
  weightKg: z.number().positive().max(1_000_000_000),
  rate: positiveInt,
  rateUnit: unitEnum.optional(),
});

const createSchema = z.object({
  supplierId: z.string().min(1, 'Select a supplier.'),
  supplierInvoiceNo: optionalText(80),
  purchaseDate: dateStr,
  items: z.array(purchaseItemSchema).min(1, 'Add at least one product.').max(200),
  transportCharges: nonNegInt.optional(),
  loadingCharges: nonNegInt.optional(),
  unloadingCharges: nonNegInt.optional(),
  otherCharges: nonNegInt.optional(),
  paidAmount: nonNegInt.optional(),
  paymentMethod: z.enum(['CASH', 'UPI', 'BANK', 'CREDIT']).optional(),
  notes: optionalText(1000),
});

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const where: Prisma.PurchaseWhereInput = {};
    const from = typeof req.query.from === 'string' && isDateString(req.query.from) ? req.query.from : null;
    const to = typeof req.query.to === 'string' && isDateString(req.query.to) ? req.query.to : null;
    if (from || to) where.purchaseDate = rangeFilter(resolveRange({ from: from || to || undefined, to: to || from || undefined }));
    if (typeof req.query.supplierId === 'string' && req.query.supplierId) where.supplierId = req.query.supplierId;
    const search = String(req.query.search || '').trim();
    if (search) {
      where.OR = [
        { purchaseNo: { contains: search, mode: 'insensitive' } },
        { supplierInvoiceNo: { contains: search, mode: 'insensitive' } },
        { supplier: { name: { contains: search, mode: 'insensitive' } } },
      ];
    }
    const purchases = await prisma.purchase.findMany({
      where,
      orderBy: [{ purchaseDate: 'desc' }, { createdAt: 'desc' }],
      take: 1000,
      include: {
        supplier: { select: { id: true, name: true, code: true, mobile: true } },
        createdBy: { select: { id: true, name: true } },
        items: {
          select: {
            id: true,
            quantity: true,
            unit: true,
            weightKg: true,
            landedCost: true,
            product: { select: { fruitName: true, variety: true } },
          },
        },
      },
    });
    res.json(purchases);
  }),
);

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const purchase = await prisma.purchase.findUnique({ where: { id: req.params.id }, include: purchaseDetailInclude });
    if (!purchase) throw new ApiError(404, 'Purchase not found.');
    res.json(purchase);
  }),
);

router.post(
  '/',
  requireRole('OWNER', 'STOCK'),
  asyncHandler(async (req, res) => {
    const input = validate(createSchema, req.body);
    const purchase = await createPurchase(input, req.user!.id);
    res.status(201).json(purchase);
  }),
);

export default router;
