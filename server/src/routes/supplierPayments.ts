import { Router } from 'express';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { prisma } from '../prisma';
import { asyncHandler, isDateString, rangeFilter, resolveRange } from '../utils';
import { dateStr, methodEnum, optionalText, positiveInt, validate } from '../validate';
import { requireRole } from '../auth';
import { allocateSupplierPayment, createSupplierPayment, supplierPaymentInclude } from '../services/supplierPayments';

const router = Router();

const allocationSchema = z.object({ purchaseId: z.string().min(1), amount: positiveInt });
const createSchema = z.object({
  supplierId: z.string().min(1, 'Select a supplier.'),
  date: dateStr,
  amount: positiveInt,
  method: methodEnum,
  reference: optionalText(120),
  notes: optionalText(1000),
  allocations: z.array(allocationSchema).max(200).optional(),
});
const allocateSchema = z.object({ allocations: z.array(allocationSchema).min(1, 'Add at least one allocation.').max(200) });

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const where: Prisma.SupplierPaymentWhereInput = {};
    const from = typeof req.query.from === 'string' && isDateString(req.query.from) ? req.query.from : null;
    const to = typeof req.query.to === 'string' && isDateString(req.query.to) ? req.query.to : null;
    if (from || to) where.date = rangeFilter(resolveRange({ from: from || to || undefined, to: to || from || undefined }));
    if (typeof req.query.supplierId === 'string' && req.query.supplierId) where.supplierId = req.query.supplierId;
    if (req.query.unapplied === 'true') where.unappliedAmount = { gt: 0 };
    const search = String(req.query.search || '').trim();
    if (search) {
      where.OR = [
        { paymentNo: { contains: search, mode: 'insensitive' } },
        { reference: { contains: search, mode: 'insensitive' } },
        { supplier: { name: { contains: search, mode: 'insensitive' } } },
      ];
    }
    const payments = await prisma.supplierPayment.findMany({
      where,
      include: supplierPaymentInclude,
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
      take: 1000,
    });
    res.json(payments);
  }),
);

router.post(
  '/',
  requireRole('OWNER', 'STOCK', 'ACCOUNTANT'),
  asyncHandler(async (req, res) => {
    const input = validate(createSchema, req.body);
    const payment = await createSupplierPayment(input, req.user!.id);
    res.status(201).json(payment);
  }),
);

router.post(
  '/:id/allocate',
  requireRole('OWNER', 'STOCK', 'ACCOUNTANT'),
  asyncHandler(async (req, res) => {
    const input = validate(allocateSchema, req.body);
    const payment = await allocateSupplierPayment(req.params.id, input.allocations, req.user!.id);
    res.json(payment);
  }),
);

export default router;
