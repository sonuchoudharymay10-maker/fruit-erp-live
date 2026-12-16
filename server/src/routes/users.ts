import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { Role } from '@prisma/client';
import { prisma } from '../prisma';
import { asyncHandler, ApiError } from '../utils';
import { validate } from '../validate';
import { requireRole } from '../auth';
import { writeAudit } from '../services/audit';

const router = Router();
router.use(requireRole('OWNER'));

const roleEnum = z.enum(['OWNER', 'BILLING', 'STOCK', 'COLLECTION', 'ACCOUNTANT']);
const passwordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters.')
  .max(200)
  .regex(/[A-Za-z]/, 'Password must contain a letter.')
  .regex(/[0-9]/, 'Password must contain a number.');

const safeUser = { id: true, name: true, email: true, role: true, active: true, createdAt: true, updatedAt: true };

router.get(
  '/',
  asyncHandler(async (_req, res) => {
    const users = await prisma.user.findMany({ select: safeUser, orderBy: [{ active: 'desc' }, { name: 'asc' }] });
    res.json(users);
  }),
);

const createSchema = z.object({
  name: z.string().trim().min(2, 'Name is required.').max(100),
  email: z.string().trim().email('Enter a valid email address.').max(150),
  password: passwordSchema,
  role: roleEnum,
});

router.post(
  '/',
  asyncHandler(async (req, res) => {
    const input = validate(createSchema, req.body);
    const email = input.email.toLowerCase();
    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing) throw new ApiError(409, `A user with email ${email} already exists.`);
    const passwordHash = await bcrypt.hash(input.password, 12);
    const user = await prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: { name: input.name, email, passwordHash, role: input.role as Role, active: true },
        select: safeUser,
      });
      await writeAudit(tx, req.user!.id, 'USER_CREATE', 'User', created.id, created.email, {
        name: created.name,
        role: created.role,
      });
      return created;
    });
    res.status(201).json(user);
  }),
);

const updateSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  role: roleEnum.optional(),
  active: z.boolean().optional(),
  password: passwordSchema.optional(),
});

router.patch(
  '/:id',
  asyncHandler(async (req, res) => {
    const input = validate(updateSchema, req.body);
    const target = await prisma.user.findUnique({ where: { id: req.params.id } });
    if (!target) throw new ApiError(404, 'User not found.');
    if (target.id === req.user!.id && input.active === false) {
      throw new ApiError(400, 'You cannot deactivate your own account.');
    }
    const demotingOwner =
      target.role === 'OWNER' && target.active && ((input.role !== undefined && input.role !== 'OWNER') || input.active === false);
    if (demotingOwner) {
      const activeOwners = await prisma.user.count({ where: { role: 'OWNER', active: true } });
      if (activeOwners <= 1) throw new ApiError(400, 'At least one active Owner account is required.');
    }

    const data: Record<string, unknown> = {};
    const changed: string[] = [];
    if (input.name !== undefined) {
      data.name = input.name;
      changed.push('name');
    }
    if (input.role !== undefined) {
      data.role = input.role;
      changed.push('role');
    }
    if (input.active !== undefined) {
      data.active = input.active;
      changed.push('active');
    }
    if (input.password !== undefined) {
      data.passwordHash = await bcrypt.hash(input.password, 12);
      changed.push('password');
    }
    if (changed.length === 0) throw new ApiError(400, 'No changes were provided.');

    const updated = await prisma.$transaction(async (tx) => {
      const user = await tx.user.update({ where: { id: target.id }, data, select: safeUser });
      if (input.active === false || input.password !== undefined) {
        await tx.session.deleteMany({ where: { userId: target.id, ...(target.id === req.user!.id ? { id: { not: req.sessionId } } : {}) } });
      }
      await writeAudit(tx, req.user!.id, 'USER_UPDATE', 'User', target.id, target.email, {
        changed,
        before: { name: target.name, role: target.role, active: target.active },
        after: { name: user.name, role: user.role, active: user.active },
      });
      return user;
    });
    res.json(updated);
  }),
);

export default router;
