import { Router } from 'express';
import { Prisma } from '@prisma/client';
import { prisma } from '../prisma';
import { asyncHandler } from '../utils';
import { requireRole } from '../auth';

const router = Router();
router.use(requireRole('OWNER', 'ACCOUNTANT'));

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const take = Math.min(500, Math.max(1, Number(req.query.limit) || 150));
    const where: Prisma.AuditLogWhereInput = {};
    const search = String(req.query.search || '').trim();
    if (search) {
      where.OR = [
        { action: { contains: search, mode: 'insensitive' } },
        { reference: { contains: search, mode: 'insensitive' } },
        { entity: { contains: search, mode: 'insensitive' } },
        { user: { name: { contains: search, mode: 'insensitive' } } },
      ];
    }
    if (typeof req.query.action === 'string' && req.query.action) where.action = { startsWith: req.query.action };
    const logs = await prisma.auditLog.findMany({
      where,
      orderBy: { id: 'desc' },
      take,
      include: { user: { select: { id: true, name: true, email: true, role: true } } },
    });
    res.json(logs);
  }),
);

export default router;
