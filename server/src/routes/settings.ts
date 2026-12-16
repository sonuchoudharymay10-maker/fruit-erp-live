import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../prisma';
import { asyncHandler, ApiError } from '../utils';
import { validate } from '../validate';
import { requireRole } from '../auth';
import { writeAudit } from '../services/audit';
import { getSettings, isAllowedFormat } from '../services/settings';

const router = Router();

const logoRule = z
  .string()
  .max(1_800_000, 'Logo is too large. Use an image under 1 MB.')
  .refine((v) => v === '' || /^data:image\/(png|jpe?g|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(v), 'Logo must be a PNG, JPG, WebP or SVG image.');

const formatRule = z.string().trim().refine(isAllowedFormat, 'Use a format like INV-{FY}-{SEQ:4}. It must contain {SEQ} or {SEQ:n} and only letters, numbers, - _ / { }.');

const schema = z.object({
  businessName: z.string().trim().min(1, 'Business name is required.').max(150).optional(),
  logoDataUrl: logoRule.nullable().optional(),
  address: z.string().trim().max(500).optional(),
  phone: z.string().trim().max(40).optional(),
  email: z.string().trim().max(150).refine((v) => v === '' || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), 'Enter a valid email address.').optional(),
  gstEnabled: z.boolean().optional(),
  gstin: z.string().trim().max(20).optional(),
  gstRate: z.number().min(0, 'GST rate cannot be negative.').max(100, 'GST rate cannot exceed 100%.').optional(),
  invoiceTaxDisplay: z.boolean().optional(),
  invoiceFooter: z.string().trim().max(500).optional(),
  invoiceNumberFormat: formatRule.optional(),
  purchaseNumberFormat: formatRule.optional(),
  receiptNumberFormat: formatRule.optional(),
  paymentNumberFormat: formatRule.optional(),
  returnNumberFormat: formatRule.optional(),
  refundNumberFormat: formatRule.optional(),
  expenseNumberFormat: formatRule.optional(),
  wastageNumberFormat: formatRule.optional(),
  adjustmentNumberFormat: formatRule.optional(),
  lotNumberFormat: formatRule.optional(),
  backupEnabled: z.boolean().optional(),
  backupIntervalHours: z.number().int().min(1).max(168).optional(),
  backupKeepCount: z.number().int().min(1).max(90).optional(),
  enforceCreditLimit: z.boolean().optional(),
  stockAlertThresholdKg: z.number().min(0).max(1_000_000).optional(),
});

router.get(
  '/',
  asyncHandler(async (_req, res) => {
    res.json(await getSettings(prisma));
  }),
);

router.put(
  '/',
  requireRole('OWNER'),
  asyncHandler(async (req, res) => {
    const input = validate(schema, req.body);
    const entries = Object.entries(input).filter(([, value]) => value !== undefined);
    if (entries.length === 0) throw new ApiError(400, 'No settings were provided.');
    const data: Record<string, unknown> = {};
    for (const [key, value] of entries) data[key] = value;
    if (input.logoDataUrl === '') data.logoDataUrl = null;

    const updated = await prisma.$transaction(async (tx) => {
      await getSettings(tx);
      const settings = await tx.settings.update({ where: { id: 1 }, data });
      await writeAudit(tx, req.user!.id, 'SETTINGS_UPDATE', 'Settings', '1', 'Business settings', {
        changed: entries.map(([key]) => key),
      });
      return settings;
    });
    res.json(updated);
  }),
);

export default router;
