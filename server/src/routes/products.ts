import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../prisma';
import { asyncHandler, ApiError } from '../utils';
import { nonNegInt, unitEnum, validate } from '../validate';
import { requireRole } from '../auth';
import { writeAudit } from '../services/audit';
import { nextNoWithFormat } from '../services/settings';
import { getStockSummary } from '../services/accounting';

const router = Router();

const unitRateSchema = z.object({ unit: unitEnum, rate: nonNegInt });
const conversionSchema = z.object({
  unit: unitEnum,
  kgPerUnit: z.number().positive('Conversion weight must be greater than zero.').max(100000),
  verified: z.boolean().optional(),
  note: z.string().trim().max(200).optional(),
});

const baseSchema = z.object({
  fruitName: z.string().trim().min(2, 'Fruit name is required.').max(100),
  variety: z.string().trim().max(100).optional(),
  category: z.string().trim().max(80).optional(),
  purchaseUnit: unitEnum.optional(),
  sellingUnit: unitEnum.optional(),
  defaultPurchaseRate: nonNegInt.optional(),
  defaultSellingRate: nonNegInt.optional(),
  minStockKg: z.number().min(0).max(1_000_000).optional(),
  active: z.boolean().optional(),
  unitRates: z.array(unitRateSchema).max(8).optional(),
  unitConversions: z.array(conversionSchema).max(8).optional(),
});

function checkUniqueUnits(input: { unitRates?: { unit: string }[]; unitConversions?: { unit: string }[] }) {
  const rateUnits = (input.unitRates || []).map((r) => r.unit);
  if (new Set(rateUnits).size !== rateUnits.length) throw new ApiError(400, 'Each unit can have only one selling rate.');
  const convUnits = (input.unitConversions || []).map((c) => c.unit);
  if (new Set(convUnits).size !== convUnits.length) throw new ApiError(400, 'Each unit can have only one conversion rule.');
  if (convUnits.includes('KG')) throw new ApiError(400, 'KG is already the base unit. Do not add a conversion for KG.');
}

const productInclude = {
  unitRates: { orderBy: { unit: 'asc' as const } },
  unitConversions: { orderBy: { unit: 'asc' as const } },
};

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
        { fruitName: { contains: search, mode: 'insensitive' } },
        { variety: { contains: search, mode: 'insensitive' } },
        { code: { contains: search, mode: 'insensitive' } },
        { category: { contains: search, mode: 'insensitive' } },
      ];
    }
    const [products, stock] = await Promise.all([
      prisma.product.findMany({ where, include: productInclude, orderBy: [{ active: 'desc' }, { fruitName: 'asc' }, { variety: 'asc' }] }),
      getStockSummary(prisma),
    ]);
    const stockMap = new Map(stock.map((s) => [s.productId, s]));
    res.json(
      products.map((p) => {
        const s = stockMap.get(p.id);
        return {
          ...p,
          stockWeightKg: s?.stockWeightKg || 0,
          stockValue: s?.stockValue || 0,
          thresholdKg: s?.thresholdKg || 0,
          lowStock: s?.lowStock || false,
        };
      }),
    );
  }),
);

router.post(
  '/',
  requireRole('OWNER', 'STOCK'),
  asyncHandler(async (req, res) => {
    const input = validate(baseSchema, req.body);
    checkUniqueUnits(input);
    const created = await prisma.$transaction(async (tx) => {
      const code = await nextNoWithFormat(tx, 'product', 'PRD-{SEQ:4}', new Date());
      const product = await tx.product.create({
        data: {
          code,
          fruitName: input.fruitName,
          variety: input.variety || '',
          category: input.category || 'Fruit',
          purchaseUnit: input.purchaseUnit || 'KG',
          sellingUnit: input.sellingUnit || 'KG',
          defaultPurchaseRate: input.defaultPurchaseRate || 0,
          defaultSellingRate: input.defaultSellingRate || 0,
          minStockKg: input.minStockKg || 0,
          active: input.active ?? true,
          unitRates: input.unitRates?.length ? { createMany: { data: input.unitRates } } : undefined,
          unitConversions: input.unitConversions?.length
            ? {
                createMany: {
                  data: input.unitConversions.map((c) => ({
                    unit: c.unit,
                    kgPerUnit: c.kgPerUnit,
                    verified: c.verified ?? false,
                    note: c.note || '',
                  })),
                },
              }
            : undefined,
        },
        include: productInclude,
      });
      await writeAudit(tx, req.user!.id, 'PRODUCT_CREATE', 'Product', product.id, product.code, {
        fruitName: product.fruitName,
        variety: product.variety,
        sellingUnit: product.sellingUnit,
        defaultSellingRate: product.defaultSellingRate,
      });
      return product;
    });
    res.status(201).json({ ...created, stockWeightKg: 0, stockValue: 0, lowStock: false });
  }),
);

router.patch(
  '/:id',
  requireRole('OWNER', 'STOCK'),
  asyncHandler(async (req, res) => {
    const input = validate(baseSchema.partial(), req.body);
    checkUniqueUnits(input);
    const existing = await prisma.product.findUnique({ where: { id: req.params.id } });
    if (!existing) throw new ApiError(404, 'Product not found.');

    const updated = await prisma.$transaction(async (tx) => {
      const data: Record<string, unknown> = {};
      for (const key of ['fruitName', 'variety', 'category', 'purchaseUnit', 'sellingUnit', 'defaultPurchaseRate', 'defaultSellingRate', 'minStockKg', 'active'] as const) {
        if (input[key] !== undefined) data[key] = input[key];
      }
      const product = await tx.product.update({ where: { id: existing.id }, data });
      if (input.unitRates !== undefined) {
        await tx.productUnitRate.deleteMany({ where: { productId: existing.id } });
        if (input.unitRates.length > 0) {
          await tx.productUnitRate.createMany({ data: input.unitRates.map((r) => ({ productId: existing.id, unit: r.unit, rate: r.rate })) });
        }
      }
      if (input.unitConversions !== undefined) {
        await tx.productUnitConversion.deleteMany({ where: { productId: existing.id } });
        if (input.unitConversions.length > 0) {
          await tx.productUnitConversion.createMany({
            data: input.unitConversions.map((c) => ({
              productId: existing.id,
              unit: c.unit,
              kgPerUnit: c.kgPerUnit,
              verified: c.verified ?? false,
              note: c.note || '',
            })),
          });
        }
      }
      await writeAudit(tx, req.user!.id, 'PRODUCT_UPDATE', 'Product', product.id, product.code, {
        changed: Object.keys(data).concat(input.unitRates !== undefined ? ['unitRates'] : [], input.unitConversions !== undefined ? ['unitConversions'] : []),
        before: { fruitName: existing.fruitName, variety: existing.variety, active: existing.active },
        after: { fruitName: product.fruitName, variety: product.variety, active: product.active },
      });
      return tx.product.findUniqueOrThrow({ where: { id: product.id }, include: productInclude });
    });
    const stock = (await getStockSummary(prisma)).find((s) => s.productId === updated.id);
    res.json({ ...updated, stockWeightKg: stock?.stockWeightKg || 0, stockValue: stock?.stockValue || 0, lowStock: stock?.lowStock || false });
  }),
);

export default router;
