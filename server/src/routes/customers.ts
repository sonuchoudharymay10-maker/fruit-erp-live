import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../prisma';
import { asyncHandler, ApiError, businessToday, d, isDateString } from '../utils';
import { validate } from '../validate';
import { requireRole } from '../auth';
import { writeAudit } from '../services/audit';
import { addCustomerLedger, customerBalances, customerLedgerWithRunning, getCustomerBalance } from '../services/ledger';
import { nextNoWithFormat } from '../services/settings';

const router = Router();

const baseSchema = z.object({
  name: z.string().trim().min(2, 'Customer name is required.').max(120),
  mobile: z.string().trim().max(30).optional(),
  address: z.string().trim().max(500).optional(),
  notes: z.string().trim().max(1000).optional(),
  creditLimit: z.number().int().min(0).max(1_000_000_000_000).optional(),
  openingBalance: z.number().int().min(-1_000_000_000_000).max(1_000_000_000_000).optional(),
});
const createSchema = baseSchema;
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
    const [customers, balances] = await Promise.all([
      prisma.customer.findMany({ where, orderBy: [{ active: 'desc' }, { name: 'asc' }] }),
      customerBalances(prisma),
    ]);
    res.json(
      customers.map((c) => {
        const balance = balances.get(c.id) || 0;
        return { ...c, balance, receivable: Math.max(0, balance), advance: Math.max(0, -balance) };
      }),
    );
  }),
);

router.post(
  '/',
  requireRole('OWNER', 'BILLING'),
  asyncHandler(async (req, res) => {
    const input = validate(createSchema, req.body);
    const created = await prisma.$transaction(async (tx) => {
      const code = await nextNoWithFormat(tx, 'customer', 'CUS-{SEQ:4}', new Date());
      const opening = input.openingBalance || 0;
      const customer = await tx.customer.create({
        data: {
          code,
          name: input.name,
          mobile: input.mobile || '',
          address: input.address || '',
          notes: input.notes || '',
          creditLimit: input.creditLimit || 0,
          openingBalance: opening,
        },
      });
      if (opening !== 0) {
        await addCustomerLedger(tx, {
          customerId: customer.id,
          date: d(businessToday()),
          type: 'OPENING',
          refType: 'OPENING',
          description: 'Opening balance',
          debit: opening > 0 ? opening : 0,
          credit: opening < 0 ? -opening : 0,
          createdById: req.user!.id,
        });
      }
      await writeAudit(tx, req.user!.id, 'CUSTOMER_CREATE', 'Customer', customer.id, customer.code, {
        name: customer.name,
        openingBalance: opening,
        creditLimit: customer.creditLimit,
      });
      return customer;
    });
    res.status(201).json({ ...created, balance: await getCustomerBalance(prisma, created.id) });
  }),
);

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const customer = await prisma.customer.findUnique({ where: { id: req.params.id } });
    if (!customer) throw new ApiError(404, 'Customer not found.');
    const [ledger, invoices, payments, returns, balance] = await Promise.all([
      customerLedgerWithRunning(prisma, customer.id),
      prisma.sale.findMany({
        where: { customerId: customer.id },
        orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
        select: {
          id: true,
          invoiceNo: true,
          date: true,
          netSales: true,
          paidAmount: true,
          creditAmount: true,
          balanceDue: true,
          status: true,
          cogs: true,
        },
      }),
      prisma.customerPayment.findMany({
        where: { customerId: customer.id },
        orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
        include: { allocations: { include: { invoice: { select: { invoiceNo: true } } } } },
      }),
      prisma.saleReturn.findMany({
        where: { customerId: customer.id },
        orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
        include: { items: { include: { product: true } }, refund: true },
      }),
      getCustomerBalance(prisma, customer.id),
    ]);
    const pendingInvoices = invoices.filter((i) => i.balanceDue > 0 && ['POSTED', 'PARTIALLY_RETURNED'].includes(i.status));
    res.json({
      customer,
      balance,
      receivable: Math.max(0, balance),
      advance: Math.max(0, -balance),
      ledger,
      invoices,
      pendingInvoices,
      payments,
      returns,
      stats: {
        invoiceCount: invoices.filter((i) => i.status !== 'CANCELLED').length,
        totalSales: invoices.filter((i) => i.status !== 'CANCELLED').reduce((s, i) => s + i.netSales - i.creditAmount, 0),
        totalPaid: payments.reduce((s, p) => s + p.amount, 0),
        pendingCount: pendingInvoices.length,
        lastInvoiceDate: invoices[0]?.date || null,
      },
    });
  }),
);

router.get(
  '/:id/ledger',
  asyncHandler(async (req, res) => {
    const customer = await prisma.customer.findUnique({ where: { id: req.params.id } });
    if (!customer) throw new ApiError(404, 'Customer not found.');
    const from = typeof req.query.from === 'string' && isDateString(req.query.from) ? d(req.query.from) : undefined;
    const to = typeof req.query.to === 'string' && isDateString(req.query.to) ? d(req.query.to) : undefined;
    const ledger = await customerLedgerWithRunning(prisma, customer.id, from, to);
    res.json({ customer, ...ledger });
  }),
);

router.patch(
  '/:id',
  requireRole('OWNER', 'BILLING'),
  asyncHandler(async (req, res) => {
    const input = validate(updateSchema, req.body);
    const existing = await prisma.customer.findUnique({ where: { id: req.params.id } });
    if (!existing) throw new ApiError(404, 'Customer not found.');

    const updated = await prisma.$transaction(async (tx) => {
      const data: Record<string, unknown> = {};
      if (input.name !== undefined) data.name = input.name;
      if (input.mobile !== undefined) data.mobile = input.mobile;
      if (input.address !== undefined) data.address = input.address;
      if (input.notes !== undefined) data.notes = input.notes;
      if (input.creditLimit !== undefined) data.creditLimit = input.creditLimit;
      if (input.active !== undefined) data.active = input.active;

      // Opening balance revisions are posted as adjustments. Old ledger entries are never overwritten.
      if (input.openingBalance !== undefined && input.openingBalance !== existing.openingBalance) {
        const delta = input.openingBalance - existing.openingBalance;
        await addCustomerLedger(tx, {
          customerId: existing.id,
          date: d(businessToday()),
          type: 'ADJUSTMENT',
          refType: 'OPENING_ADJUSTMENT',
          description: `Opening balance revised from ₹${(existing.openingBalance / 100).toFixed(2)} to ₹${(input.openingBalance / 100).toFixed(2)}`,
          debit: delta > 0 ? delta : 0,
          credit: delta < 0 ? -delta : 0,
          createdById: req.user!.id,
        });
        data.openingBalance = input.openingBalance;
      }

      const customer = await tx.customer.update({ where: { id: existing.id }, data });
      await writeAudit(tx, req.user!.id, 'CUSTOMER_UPDATE', 'Customer', customer.id, customer.code, {
        changed: Object.keys(data),
        before: { name: existing.name, mobile: existing.mobile, active: existing.active, creditLimit: existing.creditLimit },
        after: { name: customer.name, mobile: customer.mobile, active: customer.active, creditLimit: customer.creditLimit },
      });
      return customer;
    });
    res.json({ ...updated, balance: await getCustomerBalance(prisma, updated.id) });
  }),
);

export default router;
