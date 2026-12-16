import express, { NextFunction, Request, Response } from 'express';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import fs from 'fs';
import path from 'path';
import { ZodError } from 'zod';
import { Prisma } from '@prisma/client';
import { env } from './env';
import { prisma } from './prisma';
import { ApiError } from './utils';
import { requireAuth } from './auth';
import { runScheduledBackupIfDue } from './services/backup';

import authRoutes from './routes/auth';
import userRoutes from './routes/users';
import settingsRoutes from './routes/settings';
import customerRoutes from './routes/customers';
import supplierRoutes from './routes/suppliers';
import productRoutes from './routes/products';
import saleRoutes from './routes/sales';
import paymentRoutes from './routes/payments';
import purchaseRoutes from './routes/purchases';
import supplierPaymentRoutes from './routes/supplierPayments';
import inventoryRoutes from './routes/inventory';
import wastageRoutes from './routes/wastage';
import expenseRoutes from './routes/expenses';
import accountingRoutes from './routes/accounting';
import dashboardRoutes from './routes/dashboard';
import reportRoutes from './routes/reports';
import backupRoutes from './routes/backup';
import auditRoutes from './routes/audit';
import syncRoutes from './routes/sync';

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  next();
});

app.use(
  cors({
    origin(origin, callback) {
      if (!origin || env.appOrigins.includes(origin)) return callback(null, true);
      return callback(null, false);
    },
    credentials: true,
  }),
);
app.use(express.json({ limit: '50mb' }));
app.use(cookieParser());

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5000,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Too many requests. Please wait a moment and try again.', code: 'RATE_LIMITED' },
});
app.use('/api', apiLimiter);

app.get('/api/health', async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ ok: true, service: 'FRUIT ERP API', time: new Date().toISOString() });
  } catch {
    res.status(503).json({ ok: false, error: 'Database is not reachable.' });
  }
});

app.use('/api/auth', authRoutes);
app.use('/api/users', requireAuth, userRoutes);
app.use('/api/settings', requireAuth, settingsRoutes);
app.use('/api/customers', requireAuth, customerRoutes);
app.use('/api/suppliers', requireAuth, supplierRoutes);
app.use('/api/products', requireAuth, productRoutes);
app.use('/api/sales', requireAuth, saleRoutes);
app.use('/api/payments', requireAuth, paymentRoutes);
app.use('/api/purchases', requireAuth, purchaseRoutes);
app.use('/api/supplier-payments', requireAuth, supplierPaymentRoutes);
app.use('/api/inventory', requireAuth, inventoryRoutes);
app.use('/api/wastage', requireAuth, wastageRoutes);
app.use('/api/expenses', requireAuth, expenseRoutes);
app.use('/api/accounting', requireAuth, accountingRoutes);
app.use('/api/dashboard', requireAuth, dashboardRoutes);
app.use('/api/reports', requireAuth, reportRoutes);
app.use('/api/backup', requireAuth, backupRoutes);
app.use('/api/audit', requireAuth, auditRoutes);
app.use('/api/sync', requireAuth, syncRoutes);

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API route not found.' });
});

// Serve the production web build from the same origin as the API.
if (fs.existsSync(env.webDistDir)) {
  app.use(express.static(env.webDistDir, { index: false, maxAge: '1h' }));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api')) return next();
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(path.join(env.webDistDir, 'index.html'));
  });
}

// Central error handler. Internal details are logged, not sent to clients.
app.use((error: unknown, req: Request, res: Response, _next: NextFunction) => {
  if (res.headersSent) return;
  if (error instanceof ApiError) {
    res.status(error.status).json({ error: error.message, code: error.code, details: error.details });
    return;
  }
  if (error instanceof ZodError) {
    res.status(400).json({ error: error.issues[0]?.message || 'Invalid request data.', code: 'VALIDATION' });
    return;
  }
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === 'P2002') {
      res.status(409).json({ error: 'A record with this unique value already exists.', code: 'DUPLICATE' });
      return;
    }
    if (error.code === 'P2025') {
      res.status(404).json({ error: 'Record not found.', code: 'NOT_FOUND' });
      return;
    }
    if (error.code === 'P2003') {
      res.status(409).json({ error: 'This record is linked to other records and cannot be changed that way.', code: 'RELATION_CONFLICT' });
      return;
    }
    console.error('[prisma]', req.method, req.originalUrl, error.code, error.message);
    res.status(400).json({ error: 'The database could not process this request.', code: error.code });
    return;
  }
  const anyError = error as { type?: string; status?: number; message?: string };
  if (anyError?.type === 'entity.too.large' || anyError?.status === 413) {
    res.status(413).json({ error: 'Request is too large. Backup uploads must be under 50 MB.', code: 'TOO_LARGE' });
    return;
  }
  if (anyError instanceof SyntaxError && 'body' in anyError) {
    res.status(400).json({ error: 'Request body is not valid JSON.', code: 'BAD_JSON' });
    return;
  }
  console.error('[error]', req.method, req.originalUrl, error);
  res.status(500).json({ error: 'Something went wrong on the server. Please try again.', code: 'INTERNAL' });
});

const server = app.listen(env.port, env.host, () => {
  const shownHost = env.host === '0.0.0.0' ? 'localhost' : env.host;
  console.log(`FRUIT ERP API listening on http://${shownHost}:${env.port} (${env.nodeEnv})`);
  if (fs.existsSync(env.webDistDir)) console.log(`Web app: http://${shownHost}:${env.port}`);
  else console.log('Web build not found yet. Run "npm run build" to serve the app from this server.');
  runScheduledBackupIfDue().catch((error) => console.error('[backup] scheduled backup failed:', error));
});

const backupTimer = setInterval(() => {
  runScheduledBackupIfDue().catch((error) => console.error('[backup] scheduled backup failed:', error));
}, 30 * 60 * 1000);
backupTimer.unref();

function shutdown() {
  server.close(() => {
    prisma.$disconnect().finally(() => process.exit(0));
  });
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

export default app;
