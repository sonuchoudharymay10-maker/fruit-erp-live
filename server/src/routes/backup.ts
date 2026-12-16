import fs from 'fs';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../prisma';
import { ApiError, asyncHandler } from '../utils';
import { validate } from '../validate';
import { requireRole } from '../auth';
import { createBackup, restoreBackup, backupPath } from '../services/backup';

const router = Router();
router.use(requireRole('OWNER'));

router.get(
  '/',
  asyncHandler(async (_req, res) => {
    const logs = await prisma.backupLog.findMany({
      orderBy: { createdAt: 'desc' },
      take: 100,
      include: { createdBy: { select: { id: true, name: true } } },
    });
    res.json(
      logs.map((l) => ({
        ...l,
        available: fs.existsSync(backupPath(l.filename)),
        downloadUrl: `/api/backup/${l.id}/download`,
      })),
    );
  }),
);

router.post(
  '/',
  asyncHandler(async (req, res) => {
    const log = await createBackup('MANUAL', req.user!.id);
    res.status(201).json({ ...log, downloadUrl: `/api/backup/${log.id}/download` });
  }),
);

router.get(
  '/:id/download',
  asyncHandler(async (req, res) => {
    const log = await prisma.backupLog.findUnique({ where: { id: Number(req.params.id) } });
    if (!log) throw new ApiError(404, 'Backup not found.');
    const file = backupPath(log.filename);
    if (!fs.existsSync(file)) throw new ApiError(404, 'Backup file is missing from disk.');
    res.download(file, log.filename);
  }),
);

const restoreSchema = z.union([
  z.object({ backup: z.unknown(), confirm: z.literal('RESTORE') }),
  z.object({ backupId: z.union([z.number().int().positive(), z.string().min(1)]), confirm: z.literal('RESTORE') }),
]);

router.post(
  '/restore',
  asyncHandler(async (req, res) => {
    const input = validate(restoreSchema, req.body);
    const result = await restoreBackup(input, req.user!.id);
    res.json(result);
  }),
);

export default router;
