import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../prisma';
import { asyncHandler, ApiError, businessToday, d, isDateString } from '../utils';
import { validate } from '../validate';
import { requireRole } from '../auth';
import { writeAudit } from '../services/audit';
import { addSupplierLedger, getSupplierBalance, supplierBalances, supplierLedgerWithRunning } from '../services/ledger';
import { nextNoWithFormat } from '../services/settings';

const router = Router();

const baseSchema = z.object({
  name: z.string().trim().min(2, 'Supplier name is required.').max(120),
  mobile: z.string().trim().max(30).optional(),
  address: z.string().trim().max(500).optional(),
  notes: z.string().trim().max(1000).optional(),
  openingBalance: z.number().int().min(-1_000_000_000_000).max(1_000_000_000_000).optional(),
});
const updateSchema = baseSchema.partial().extend({ active: z.boolean().optional() });

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const search = String(req.query.search || '').trim();
    const activeParam = String(req.query.active || 'all');
    const where: Record<string, unknown> = {};
    if (activeParam === 'true') where.active = true;
    if (activeParam === 'false') where.active = false;
    if (search) {
      where.OR = [
        { name: { contains: search, mode: 'insensitive' } },
        { code: { contains: search, mode: 'insensitive' } },
        { mobile: { contains: search, mode: 'insensitive' } },
      ];
    }
    const [suppliers, balances] = await Promise.all([
      prisma.supplier.findMany({ where, orderBy: [{ active: 'desc' }, { name: 'asc' }] }),
      supplierBalances(prisma),
    ]);
    res.json(
      suppliers.map((s) => {
        const balance = balances.get(s.id) || 0;
        return { ...s, balance, payable: Math.max(0, balance), advance: Math.max(0, -balance) };
      }),
    );
  }),
);

router.post(
  '/',
  requireRole('OWNER', 'STOCK'),
  asyncHandler(async (req, res) => {
    const input = validate(baseSchema, req.body);
    const created = await prisma.$transaction(async (tx) => {
      const code = await nextNoWithFormat(tx, 'supplier', 'SUP-{SEQ:4}', new Date());
      const opening = input.openingBalance || 0;
      const supplier = await tx.supplier.create({
        data: {
          code,
          name: input.name,
          mobile: input.mobile || '',
          address: input.address || '',
          notes: input.notes || '',
          openingBalance: opening,
        },
      });
      if (opening !== 0) {
        await addSupplierLedger(tx, {
          supplierId: supplier.id,
          date: d(businessToday()),
          type: 'OPENING',
          refType: 'OPENING',
          description: 'Opening balance',
          // Positive opening means we owe the supplier (credit); negative means supplier advance (debit).
          debit: opening < 0 ? -opening : 0,
          credit: opening > 0 ? opening : 0,
          createdById: req.user!.id,
        });
      }
      await writeAudit(tx, req.user!.id, 'SUPPLIER_CREATE', 'Supplier', supplier.id, supplier.code, {
        name: supplier.name,
        openingBalance: opening,
      });
      return supplier;
    });
    res.status(201).json({ ...created, balance: await getSupplierBalance(prisma, created.id) });
  }),
);

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const supplier = await prisma.supplier.findUnique({ where: { id: req.params.id } });
    if (!supplier) throw new ApiError(404, 'Supplier not found.');
    const [ledger, purchases, payments, balance] = await Promise.all([
      supplierLedgerWithRunning(prisma, supplier.id),
      prisma.purchase.findMany({
        where: { supplierId: supplier.id },
        orderBy: [{ purchaseDate: 'desc' }, { createdAt: 'desc' }],
        select: {
          id: true,
          purchaseNo: true,
          supplierInvoiceNo: true,
          purchaseDate: true,
          totalAmount: true,
          paidAmount: true,
          subtotal: true,
          transportCharges: true,
          loadingCharges: true,
          unloadingCharges: true,
          otherCharges: true,
        },
      }),
      prisma.supplierPayment.findMany({
        where: { supplierId: supplier.id },
        orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
        include: { allocations: { include: { purchase: { select: { purchaseNo: true } } } } },
      }),
      getSupplierBalance(prisma, supplier.id),
    ]);
    const pendingPurchases = purchases.filter((p) => p.totalAmount - p.paidAmount > 0);
    res.json({
      supplier,
      balance,
      payable: Math.max(0, balance),
      advance: Math.max(0, -balance),
      ledger,
      purchases,
      pendingPurchases,
      payments,
      stats: {
        purchaseCount: purchases.length,
        totalPurchases: purchases.reduce((s, p) => s + p.totalAmount, 0),
        totalPaid: payments.reduce((s, p) => s + p.amount, 0),
        pendingCount: pendingPurchases.length,
        lastPurchaseDate: purchases[0]?.purchaseDate || null,
      },
    });
  }),
);

router.get(
  '/:id/ledger',
  asyncHandler(async (req, res) => {
    const supplier = await prisma.supplier.findUnique({ where: { id: req.params.id } });
    if (!supplier) throw new ApiError(404, 'Supplier not found.');
    const from = typeof req.query.from === 'string' && isDateString(req.query.from) ? d(req.query.from) : undefined;
    const to = typeof req.query.to === 'string' && isDateString(req.query.to) ? d(req.query.to) : undefined;
    res.json({ supplier, ...(await supplierLedgerWithRunning(prisma, supplier.id, from, to)) });
  }),
);

router.patch(
  '/:id',
  requireRole('OWNER', 'STOCK'),
  asyncHandler(async (req, res) => {
    const input = validate(updateSchema, req.body);
    const existing = await prisma.supplier.findUnique({ where: { id: req.params.id } });
    if (!existing) throw new ApiError(404, 'Supplier not found.');

    const updated = await prisma.$transaction(async (tx) => {
      const data: Record<string, unknown> = {};
      if (input.name !== undefined) data.name = input.name;
      if (input.mobile !== undefined) data.mobile = input.mobile;
      if (input.address !== undefined) data.address = input.address;
      if (input.notes !== undefined) data.notes = input.notes;
      if (input.active !== undefined) data.active = input.active;
      if (input.openingBalance !== undefined && input.openingBalance !== existing.openingBalance) {
        const delta = input.openingBalance - existing.openingBalance;
        await addSupplierLedger(tx, {
          supplierId: existing.id,
          date: d(businessToday()),
          type: 'ADJUSTMENT',
          refType: 'OPENING_ADJUSTMENT',
          description: `Opening balance revised from ₹${(existing.openingBalance / 100).toFixed(2)} to ₹${(input.openingBalance / 100).toFixed(2)}`,
          debit: delta < 0 ? -delta : 0,
          credit: delta > 0 ? delta : 0,
          createdById: req.user!.id,
        });
        data.openingBalance = input.openingBalance;
      }
      const supplier = await tx.supplier.update({ where: { id: existing.id }, data });
      await writeAudit(tx, req.user!.id, 'SUPPLIER_UPDATE', 'Supplier', supplier.id, supplier.code, {
        changed: Object.keys(data),
        before: { name: existing.name, mobile: existing.mobile, active: existing.active },
        after: { name: supplier.name, mobile: supplier.mobile, active: supplier.active },
      });
      return supplier;
    });
    res.json({ ...updated, balance: await getSupplierBalance(prisma, updated.id) });
  }),
);

export default router;
