import { Router } from 'express';
import { prisma } from '../prisma';
import { asyncHandler } from '../utils';

const router = Router();

router.get(
  '/logs',
  asyncHandler(async (req, res) => {
    const take = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
    const logs = await prisma.syncLog.findMany({
      orderBy: { id: 'desc' },
      take,
      include: { user: { select: { id: true, name: true } } },
    });
    res.json(logs);
  }),
);

export default router;
