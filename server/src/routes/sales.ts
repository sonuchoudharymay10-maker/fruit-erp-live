import { Router } from 'express';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { prisma } from '../prisma';
import { ApiError, asyncHandler, d, isDateString, rangeFilter, resolveRange } from '../utils';
import { dateStr, methodEnum, nonNegInt, optionalText, positiveInt, unitEnum, validate } from '../validate';
import { requireRole } from '../auth';
import { cancelSale, createSale } from '../services/sales';
import { createSaleReturn } from '../services/salesReturns';
import { getSaleDetail } from '../services/saleCommon';

const router = Router();

const saleItemSchema = z.object({
  productId: z.string().min(1),
  quantity: z.number().positive().max(1_000_000_000),
  unit: unitEnum,
  weightKg: z.number().positive().max(1_000_000_000),
  rate: positiveInt,
  rateUnit: unitEnum.optional(),
  discount: nonNegInt.optional(),
});

const createSaleSchema = z.object({
  customerId: z.string().min(1, 'Select a customer.'),
  date: dateStr,
  items: z.array(saleItemSchema).min(1, 'Add at least one item.').max(200),
  invoiceDiscount: nonNegInt.optional(),
  notes: optionalText(1000),
  payments: z
    .array(z.object({ method: methodEnum, amount: positiveInt }))
    .max(10)
    .optional(),
  clientTxnId: z.string().trim().min(8).max(100).nullable().optional(),
  source: z.enum(['ONLINE', 'OFFLINE']).optional(),
});

const returnSchema = z.object({
  date: dateStr,
  reason: z.string().trim().min(1, 'Return reason is required.').max(300),
  notes: optionalText(1000),
  settlement: z.enum(['CREDIT', 'REFUND']),
  refundMethod: methodEnum.optional(),
  requestId: z.string().trim().min(8).max(100).optional(),
  items: z
    .array(
      z.object({
        saleItemId: z.string().min(1),
        weightKg: z.number().positive().max(1_000_000_000),
        quantity: z.number().positive().max(1_000_000_000).optional(),
        restockWeightKg: z.number().min(0).max(1_000_000_000),
      }),
    )
    .min(1, 'Select at least one item to return.'),
});

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const where: Prisma.SaleWhereInput = {};
    const from = typeof req.query.from === 'string' && isDateString(req.query.from) ? req.query.from : null;
    const to = typeof req.query.to === 'string' && isDateString(req.query.to) ? req.query.to : null;
    if (from || to) where.date = rangeFilter(resolveRange({ from: from || to || undefined, to: to || from || undefined }));
    if (typeof req.query.customerId === 'string' && req.query.customerId) where.customerId = req.query.customerId;
    if (typeof req.query.status === 'string' && ['POSTED', 'PARTIALLY_RETURNED', 'RETURNED', 'CANCELLED'].includes(req.query.status)) {
      where.status = req.query.status as Prisma.EnumInvoiceStatusFilter;
    }
    const search = String(req.query.search || '').trim();
    if (search) {
      where.OR = [
        { invoiceNo: { contains: search, mode: 'insensitive' } },
        { customer: { name: { contains: search, mode: 'insensitive' } } },
        { customer: { mobile: { contains: search, mode: 'insensitive' } } },
      ];
    }
    const sales = await prisma.sale.findMany({
      where,
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
      take: 1000,
      include: {
        customer: { select: { id: true, name: true, code: true, mobile: true } },
        createdBy: { select: { id: true, name: true } },
        items: { select: { id: true, quantity: true, unit: true, weightKg: true, netAmount: true, product: { select: { fruitName: true, variety: true } } } },
        _count: { select: { returns: true } },
      },
    });
    res.json(sales);
  }),
);

router.post(
  '/',
  requireRole('OWNER', 'BILLING'),
  asyncHandler(async (req, res) => {
    const input = validate(createSaleSchema, req.body);
    try {
      const result = await createSale(
        { ...input, payments: input.payments?.map((p) => ({ method: p.method, amount: p.amount })) },
        req.user!.id,
      );
      res.status(result.idempotent ? 200 : 201).json({ sale: result.sale, idempotent: result.idempotent });
    } catch (error) {
      if (input.clientTxnId) {
        const apiError = error instanceof ApiError ? error : null;
        const isConflict = apiError?.code === 'STOCK_CONFLICT' || apiError?.code === 'CREDIT_LIMIT';
        await prisma.syncLog
          .create({
            data: {
              clientTxnId: input.clientTxnId,
              userId: req.user!.id,
              status: isConflict ? 'CONFLICT' : 'ERROR',
              errorCode: apiError?.code || 'ERROR',
              message: apiError?.message || 'Invoice could not be synced.',
            },
          })
          .catch(() => undefined);
      }
      throw error;
    }
  }),
);

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const sale = await getSaleDetail(prisma, req.params.id);
    if (!sale) throw new ApiError(404, 'Invoice not found.');
    res.json(sale);
  }),
);

router.post(
  '/:id/cancel',
  requireRole('OWNER'),
  asyncHandler(async (req, res) => {
    const reason = String(req.body?.reason || '').trim();
    if (!reason) throw new ApiError(400, 'Cancellation reason is required.');
    const sale = await cancelSale(req.params.id, reason, req.user!.id);
    res.json(sale);
  }),
);

router.post(
  '/:id/returns',
  requireRole('OWNER', 'BILLING'),
  asyncHandler(async (req, res) => {
    const input = validate(returnSchema, req.body);
    const saleReturn = await createSaleReturn(req.params.id, input, req.user!.id);
    res.status(201).json(saleReturn);
  }),
);

export default router;
