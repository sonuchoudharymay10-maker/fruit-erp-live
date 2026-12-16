import Dexie, { type Table } from 'dexie';

export type OutboxStatus = 'PENDING' | 'SYNCING' | 'FAILED' | 'CONFLICT' | 'SYNCED';

export interface OutboxItem {
  id: string;
  payload: Record<string, unknown>;
  createdAt: number;
  updatedAt: number;
  status: OutboxStatus;
  error?: string;
  errorCode?: string;
  details?: unknown;
  invoiceNo?: string;
  invoiceId?: string;
  attempts: number;
}

export interface CacheRow {
  key: string;
  value: unknown;
  updatedAt: number;
}

class FruitErpDB extends Dexie {
  cache!: Table<CacheRow, string>;
  outbox!: Table<OutboxItem, string>;

  constructor() {
    super('fruit_erp_offline');
    this.version(1).stores({
      cache: 'key',
      outbox: 'id, status, createdAt',
    });
  }
}

export const offlineDb = new FruitErpDB();

export async function getCached<T>(key: string): Promise<T | null> {
  try {
    const row = await offlineDb.cache.get(key);
    return row ? (row.value as T) : null;
  } catch {
    return null;
  }
}

export async function setCached(key: string, value: unknown): Promise<void> {
  try {
    await offlineDb.cache.put({ key, value, updatedAt: Date.now() });
  } catch {
    // IndexedDB can be unavailable in private browsing. Online flows still work.
  }
}
