import { NextFunction, Request, Response } from 'express';
import { createHash, randomBytes } from 'crypto';
import { Role } from '@prisma/client';
import { prisma } from './prisma';
import { env } from './env';
import { ApiError } from './utils';

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: Role;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
      sessionId?: string;
    }
  }
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function cookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: process.env.COOKIE_SECURE === 'true',
    path: '/',
    maxAge: env.sessionHours * 60 * 60 * 1000,
  };
}

export async function createSession(userId: string, req: Request, res: Response) {
  const token = randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + env.sessionHours * 60 * 60 * 1000);
  await prisma.session.create({
    data: {
      tokenHash: hashToken(token),
      userId,
      expiresAt,
      ip: req.ip || null,
      userAgent: (req.headers['user-agent'] || '').slice(0, 300),
    },
  });
  res.cookie(env.cookieName, token, cookieOptions());
  return { token, expiresAt };
}

export function readSessionToken(req: Request): string | null {
  const cookieToken = req.cookies?.[env.cookieName];
  if (typeof cookieToken === 'string' && cookieToken.length > 0) return cookieToken;
  const header = req.headers.authorization;
  if (typeof header === 'string' && header.startsWith('Bearer ')) return header.slice(7).trim();
  return null;
}

export function clearSessionCookie(res: Response) {
  res.clearCookie(env.cookieName, { httpOnly: true, sameSite: 'lax', secure: process.env.COOKIE_SECURE === 'true', path: '/' });
}

export async function requireAuth(req: Request, _res: Response, next: NextFunction) {
  try {
    const token = readSessionToken(req);
    if (!token) throw new ApiError(401, 'Please log in to continue.', 'UNAUTHENTICATED');
    const session = await prisma.session.findUnique({
      where: { tokenHash: hashToken(token) },
      include: { user: { select: { id: true, name: true, email: true, role: true, active: true } } },
    });
    if (!session || session.expiresAt.getTime() <= Date.now() || !session.user.active) {
      throw new ApiError(401, 'Your session has expired. Please log in again.', 'SESSION_EXPIRED');
    }
    req.user = { id: session.user.id, name: session.user.name, email: session.user.email, role: session.user.role };
    req.sessionId = session.id;
    next();
  } catch (error) {
    next(error);
  }
}

export function requireRole(...roles: Role[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) return next(new ApiError(401, 'Please log in to continue.', 'UNAUTHENTICATED'));
    if (!roles.includes(req.user.role)) {
      return next(new ApiError(403, 'You do not have permission for this action.', 'FORBIDDEN'));
    }
    next();
  };
}
