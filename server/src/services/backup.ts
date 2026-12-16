import fs from 'fs';
import path from 'path';
import { prisma, Prisma } from '../prisma';
import { env } from '../env';
import { ApiError } from '../utils';
import { writeAudit } from './audit';
import { getSettings } from './settings';

const BACKUP_FORMAT = 'fruit-erp-backup';
const BACKUP_VERSION = 1;

const TABLES = [
  'User', 'Settings', 'Sequence', 'Customer', 'Supplier', 'Product', 'ProductUnitRate', 'ProductUnitConversion',
  'Purchase', 'PurchaseItem', 'InventoryLot', 'Sale', 'SaleItem', 'SaleItemLot', 'StockMovement', 'Wastage',
  'CustomerPayment', 'PaymentAllocation', 'CustomerLedgerEntry', 'SaleReturn', 'SaleReturnItem', 'Refund',
  'SupplierPayment', 'SupplierPaymentAllocation', 'SupplierLedgerEntry', 'Expense', 'StockAdjustment', 'AuditLog',
] as const;

type TableName = (typeof TABLES)[number];
type BackupData = { format: string; version: number; exportedAt: string; app: string; tables: Record<TableName, Record<string, unknown>[]> };

function tableModel(name: TableName) {
  const map: Record<TableName, keyof Prisma.TransactionClient> = {
    User: 'user', Settings: 'settings', Sequence: 'sequence', Customer: 'customer', Supplier: 'supplier', Product: 'product',
    ProductUnitRate: 'productUnitRate', ProductUnitConversion: 'productUnitConversion', Purchase: 'purchase', PurchaseItem: 'purchaseItem',
    InventoryLot: 'inventoryLot', Sale: 'sale', SaleItem: 'saleItem', SaleItemLot: 'saleItemLot', StockMovement: 'stockMovement',
    Wastage: 'wastage', CustomerPayment: 'customerPayment', PaymentAllocation: 'paymentAllocation', CustomerLedgerEntry: 'customerLedgerEntry',
    SaleReturn: 'saleReturn', SaleReturnItem: 'saleReturnItem', Refund: 'refund', SupplierPayment: 'supplierPayment',
    SupplierPaymentAllocation: 'supplierPaymentAllocation', SupplierLedgerEntry: 'supplierLedgerEntry', Expense: 'expense',
    StockAdjustment: 'stockAdjustment', AuditLog: 'auditLog',
  };
  return map[name] as string;
}

export async function collectBackupData(): Promise<BackupData> {
  const tables = {} as Record<TableName, Record<string, unknown>[]>;
  for (const name of TABLES) {
    const delegate = (prisma as unknown as Record<string, { findMany: (args?: unknown) => Promise<Record<string, unknown>[]> }>)[tableModel(name)];
    tables[name] = await delegate.findMany();
  }
  return { format: BACKUP_FORMAT, version: BACKUP_VERSION, exportedAt: new Date().toISOString(), app: 'FRUIT ERP', tables };
}

export function backupFilename(date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `fruit-backup-${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}.json`;
}

export function backupPath(filename: string): string {
  const safe = path.basename(filename);
  return path.join(env.backupsDir, safe);
}

export async function createBackup(type: 'MANUAL' | 'SCHEDULED', userId?: string | null) {
  fs.mkdirSync(env.backupsDir, { recursive: true });
  const data = await collectBackupData();
  const filename = backupFilename();
  const json = JSON.stringify(data);
  fs.writeFileSync(backupPath(filename), json, 'utf8');
  const log = await prisma.backupLog.create({
    data: { filename, sizeBytes: Buffer.byteLength(json, 'utf8'), type, status: 'COMPLETED', createdById: userId || null },
  });
  if (userId) {
    await writeAudit(prisma, userId, 'BACKUP_CREATE', 'Backup', String(log.id), filename, { sizeBytes: log.sizeBytes, type });
  }
  return log;
}

export async function pruneBackups(keep: number) {
  const logs = await prisma.backupLog.findMany({ orderBy: { createdAt: 'desc' } });
  const remove = logs.slice(Math.max(1, keep));
  for (const log of remove) {
    const file = backupPath(log.filename);
    try {
      if (fs.existsSync(file)) fs.unlinkSync(file);
    } catch {
      // Ignore file removal errors so pruning does not break scheduled backups.
    }
    await prisma.backupLog.delete({ where: { id: log.id } }).catch(() => undefined);
  }
}

export async function runScheduledBackupIfDue(): Promise<void> {
  const settings = await getSettings(prisma);
  if (!settings.backupEnabled) return;
  const last = await prisma.backupLog.findFirst({ orderBy: { createdAt: 'desc' } });
  const intervalMs = settings.backupIntervalHours * 60 * 60 * 1000;
  if (last && Date.now() - last.createdAt.getTime() < intervalMs) return;
  await createBackup('SCHEDULED', null);
  await pruneBackups(settings.backupKeepCount);
}

export async function restoreBackup(input: { backup?: unknown; backupId?: number | string }, userId: string) {
  let parsed: BackupData;
  if (input.backup) {
    parsed = input.backup as BackupData;
  } else if (input.backupId) {
    const log = await prisma.backupLog.findUnique({ where: { id: Number(input.backupId) } });
    if (!log) throw new ApiError(404, 'Backup file record not found.');
    const file = backupPath(log.filename);
    if (!fs.existsSync(file)) throw new ApiError(404, 'Backup file is missing from disk.');
    parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  } else {
    throw new ApiError(400, 'Provide a backup file or a saved backup.');
  }

  if (!parsed || parsed.format !== BACKUP_FORMAT || parsed.version !== BACKUP_VERSION || !parsed.tables) {
    throw new ApiError(400, 'This file is not a valid FRUIT ERP backup (version 1).');
  }
  for (const name of TABLES) {
    if (!Array.isArray(parsed.tables[name])) throw new ApiError(400, `Backup is missing table: ${name}`);
  }
  if (!parsed.tables.User.some((u) => u.role === 'OWNER' || u.role === 'ADMIN')) {
    throw new ApiError(400, 'Backup does not contain an Owner account. Restore cancelled.');
  }

  // Make a safety backup of the current data before replacing it.
  const safety = await createBackup('SCHEDULED', userId);

  const counts: Record<string, number> = {};
  await prisma.$transaction(
    async (tx) => {
      await tx.session.deleteMany();
      for (const name of [...TABLES].reverse()) {
        const delegate = (tx as unknown as Record<string, { deleteMany: () => Promise<unknown> }>)[tableModel(name)];
        await delegate.deleteMany();
      }
      for (const name of TABLES) {
        const rows = parsed.tables[name];
        counts[name] = rows.length;
        if (rows.length === 0) continue;
        const delegate = (tx as unknown as Record<string, { createMany: (args: unknown) => Promise<unknown> }>)[tableModel(name)];
        // Insert in chunks to keep parameter counts safe.
        for (let i = 0; i < rows.length; i += 500) {
          await delegate.createMany({ data: rows.slice(i, i + 500) });
        }
      }
      // Reset serial sequences for tables with auto-increment ids.
      for (const table of ['StockMovement', 'CustomerLedgerEntry', 'SupplierLedgerEntry', 'AuditLog', 'BackupLog', 'SyncLog']) {
        await tx.$executeRawUnsafe(
          `SELECT setval(pg_get_serial_sequence('"${table}"', 'id'), COALESCE((SELECT MAX("id") FROM "${table}"), 1), (SELECT COUNT(*) > 0 FROM "${table}"))`,
        );
      }
    },
    { timeout: 120000 },
  );

  return { ok: true, counts, safetyBackup: safety.filename, requiresLogin: true };
}
