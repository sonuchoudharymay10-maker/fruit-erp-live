import { Router } from 'express';
import bcrypt from 'bcryptjs';
import rateLimit from 'express-rate-limit';
import { prisma } from '../prisma';
import { asyncHandler, ApiError } from '../utils';
import { validate } from '../validate';
import { z } from 'zod';
import {
  clearSessionCookie,
  createSession,
  hashToken,
  readSessionToken,
  requireAuth,
} from '../auth';
import { writeAudit } from '../services/audit';
import { env } from '../env';

const router = Router();

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 12,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Too many login attempts. Please wait 15 minutes and try again.', code: 'RATE_LIMITED' },
});

const loginSchema = z.object({
  email: z.string().trim().email('Enter a valid email address.'),
  password: z.string().min(1, 'Password is required.').max(200),
});

router.post(
  '/login',
  loginLimiter,
  asyncHandler(async (req, res) => {
    const input = validate(loginSchema, req.body);
    const email = input.email.toLowerCase();
    const user = await prisma.user.findUnique({ where: { email } });
    const valid = user ? await bcrypt.compare(input.password, user.passwordHash) : false;
    if (!user || !valid) throw new ApiError(401, 'Invalid email or password.', 'INVALID_CREDENTIALS');
    if (!user.active) throw new ApiError(403, 'This account is inactive. Contact the owner.', 'ACCOUNT_INACTIVE');

    // Clean up expired sessions while logging in.
    await prisma.session.deleteMany({ where: { expiresAt: { lt: new Date() } } }).catch(() => undefined);
    const { expiresAt } = await createSession(user.id, req, res);
    await writeAudit(prisma, user.id, 'LOGIN', 'User', user.id, user.email, { ip: req.ip || null });

    res.json({
      user: { id: user.id, name: user.name, email: user.email, role: user.role },
      expiresAt,
      serverTime: new Date().toISOString(),
      businessTimezone: env.timezone,
    });
  }),
);

router.post(
  '/logout',
  asyncHandler(async (req, res) => {
    const token = readSessionToken(req);
    if (token) {
      const session = await prisma.session.findUnique({ where: { tokenHash: hashToken(token) } });
      if (session) {
        await prisma.session.deleteMany({ where: { id: session.id } });
        await writeAudit(prisma, session.userId, 'LOGOUT', 'User', session.userId);
      }
    }
    clearSessionCookie(res);
    res.json({ ok: true });
  }),
);

router.get(
  '/me',
  requireAuth,
  asyncHandler(async (req, res) => {
    const token = readSessionToken(req);
    const session = token
      ? await prisma.session.findUnique({ where: { tokenHash: hashToken(token) }, select: { expiresAt: true } })
      : null;
    res.json({ user: req.user, expiresAt: session?.expiresAt, serverTime: new Date().toISOString() });
  }),
);

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Current password is required.'),
  newPassword: z
    .string()
    .min(8, 'New password must be at least 8 characters.')
    .max(200)
    .regex(/[A-Za-z]/, 'New password must contain a letter.')
    .regex(/[0-9]/, 'New password must contain a number.'),
});

router.post(
  '/change-password',
  requireAuth,
  asyncHandler(async (req, res) => {
    const input = validate(changePasswordSchema, req.body);
    const user = await prisma.user.findUniqueOrThrow({ where: { id: req.user!.id } });
    const valid = await bcrypt.compare(input.currentPassword, user.passwordHash);
    if (!valid) throw new ApiError(400, 'Current password is not correct.', 'INVALID_PASSWORD');
    if (input.currentPassword === input.newPassword) throw new ApiError(400, 'New password must be different from the current password.');
    const passwordHash = await bcrypt.hash(input.newPassword, 12);
    await prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: user.id }, data: { passwordHash } });
      await tx.session.deleteMany({ where: { userId: user.id, id: { not: req.sessionId } } });
      await writeAudit(tx, user.id, 'PASSWORD_CHANGE', 'User', user.id, user.email, { otherSessionsRevoked: true });
    });
    res.json({ ok: true, message: 'Password changed. Other sessions were signed out.' });
  }),
);

export default router;
