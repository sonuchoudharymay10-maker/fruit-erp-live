import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api, ApiError } from './api';
import { offlineDb, setCached, type OutboxItem } from './db';
import { useAuth } from './auth';

interface SyncContextValue {
  online: boolean;
  syncing: boolean;
  items: OutboxItem[];
  unsyncedCount: number;
  pendingWeightByProduct: Record<string, number>;
  panelOpen: boolean;
  setPanelOpen: (open: boolean) => void;
  syncNow: () => Promise<void>;
  retryItem: (id: string) => Promise<void>;
  removeItem: (id: string) => Promise<void>;
  enqueueSale: (payload: Record<string, unknown>) => Promise<string>;
  refreshOfflineCache: () => Promise<void>;
  refreshOutbox: () => Promise<void>;
}

const SyncContext = createContext<SyncContextValue | null>(null);

export function newClientTxnId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return `sale-${crypto.randomUUID()}`;
  return `sale-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

export function SyncProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const [online, setOnline] = useState<boolean>(() => (typeof navigator === 'undefined' ? true : navigator.onLine));
  const [syncing, setSyncing] = useState(false);
  const [items, setItems] = useState<OutboxItem[]>([]);
  const [panelOpen, setPanelOpen] = useState(false);
  const syncingRef = useRef(false);

  const refreshOutbox = useCallback(async () => {
    try {
      const all = await offlineDb.outbox.orderBy('createdAt').reverse().limit(100).toArray();
      setItems(all);
    } catch {
      setItems([]);
    }
  }, []);

  const refreshOfflineCache = useCallback(async () => {
    if (!navigator.onLine) return;
    const requests: [string, string][] = [
      ['settings', '/settings'],
      ['customers', '/customers?active=true'],
      ['products', '/products?active=true'],
      ['suppliers', '/suppliers?active=true'],
    ];
    await Promise.allSettled(
      requests.map(async ([key, path]) => {
        const data = await api.get(path);
        await setCached(key, data);
      }),
    );
  }, []);

  const syncOutbox = useCallback(async () => {
    if (syncingRef.current || !navigator.onLine) return;
    syncingRef.current = true;
    setSyncing(true);
    let synced = 0;
    try {
      let pending: OutboxItem[] = [];
      try {
        pending = await offlineDb.outbox.where('status').anyOf('PENDING', 'FAILED', 'SYNCING').sortBy('createdAt');
      } catch {
        pending = [];
      }
      for (const item of pending) {
        if (!navigator.onLine) break;
        await offlineDb.outbox.update(item.id, { status: 'SYNCING', attempts: item.attempts + 1, updatedAt: Date.now(), error: undefined });
        await refreshOutbox();
        try {
          const result = await api.post<{ sale: { id: string; invoiceNo: string }; idempotent: boolean }>('/sales', item.payload);
          await offlineDb.outbox.update(item.id, {
            status: 'SYNCED',
            invoiceNo: result.sale.invoiceNo,
            invoiceId: result.sale.id,
            error: undefined,
            errorCode: undefined,
            details: undefined,
            updatedAt: Date.now(),
          });
          synced += 1;
        } catch (error) {
          const err = error instanceof ApiError ? error : new ApiError(500, 'Sync failed.');
          if (err.status === 0) {
            await offlineDb.outbox.update(item.id, { status: 'PENDING', error: err.message, updatedAt: Date.now() });
            break;
          }
          if (err.status === 401) {
            await offlineDb.outbox.update(item.id, { status: 'FAILED', error: 'Session expired. Log in again, then retry this invoice.', updatedAt: Date.now() });
            break;
          }
          await offlineDb.outbox.update(item.id, {
            status: err.status === 409 ? 'CONFLICT' : 'FAILED',
            error: err.message,
            errorCode: err.code,
            details: err.details,
            updatedAt: Date.now(),
          });
        }
        await refreshOutbox();
      }
    } finally {
      syncingRef.current = false;
      setSyncing(false);
      await refreshOutbox();
      if (synced > 0) {
        await refreshOfflineCache();
        window.dispatchEvent(new CustomEvent('fruit:sync', { detail: { synced } }));
      }
    }
  }, [refreshOfflineCache, refreshOutbox]);

  const enqueueSale = useCallback(
    async (payload: Record<string, unknown>) => {
      const id = String(payload.clientTxnId || newClientTxnId());
      const now = Date.now();
      await offlineDb.outbox.put({
        id,
        payload: { ...payload, clientTxnId: id, source: 'OFFLINE' },
        createdAt: now,
        updatedAt: now,
        status: 'PENDING',
        attempts: 0,
      });
      await refreshOutbox();
      if (navigator.onLine) void syncOutbox();
      return id;
    },
    [refreshOutbox, syncOutbox],
  );

  const retryItem = useCallback(
    async (id: string) => {
      await offlineDb.outbox.update(id, { status: 'PENDING', error: undefined, errorCode: undefined, updatedAt: Date.now() });
      await refreshOutbox();
      await syncOutbox();
    },
    [refreshOutbox, syncOutbox],
  );

  const removeItem = useCallback(
    async (id: string) => {
      const item = await offlineDb.outbox.get(id);
      if (item?.status === 'SYNCING') return;
      await offlineDb.outbox.delete(id);
      await refreshOutbox();
    },
    [refreshOutbox],
  );

  useEffect(() => {
    void refreshOutbox();
    const onOnline = () => {
      setOnline(true);
      void syncOutbox();
    };
    const onOffline = () => setOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [refreshOutbox, syncOutbox]);

  useEffect(() => {
    if (!user) return;
    void refreshOfflineCache();
    if (navigator.onLine) void syncOutbox();
    const timer = window.setInterval(() => {
      void syncOutbox();
    }, 20000);
    const cacheTimer = window.setInterval(() => {
      void refreshOfflineCache();
    }, 5 * 60 * 1000);
    return () => {
      window.clearInterval(timer);
      window.clearInterval(cacheTimer);
    };
  }, [user, refreshOfflineCache, syncOutbox]);

  const pendingWeightByProduct = useMemo(() => {
    const map: Record<string, number> = {};
    for (const item of items) {
      if (item.status !== 'PENDING' && item.status !== 'SYNCING') continue;
      const saleItems = (item.payload as { items?: { productId?: string; weightKg?: number }[] }).items || [];
      for (const si of saleItems) {
        if (!si.productId) continue;
        map[si.productId] = (map[si.productId] || 0) + (Number(si.weightKg) || 0);
      }
    }
    return map;
  }, [items]);

  const unsyncedCount = useMemo(() => items.filter((i) => i.status !== 'SYNCED').length, [items]);

  const value = useMemo<SyncContextValue>(
    () => ({
      online,
      syncing,
      items,
      unsyncedCount,
      pendingWeightByProduct,
      panelOpen,
      setPanelOpen,
      syncNow: syncOutbox,
      retryItem,
      removeItem,
      enqueueSale,
      refreshOfflineCache,
      refreshOutbox,
    }),
    [online, syncing, items, unsyncedCount, pendingWeightByProduct, panelOpen, syncOutbox, retryItem, removeItem, enqueueSale, refreshOfflineCache, refreshOutbox],
  );

  return <SyncContext.Provider value={value}>{children}</SyncContext.Provider>;
}

export function useSync(): SyncContextValue {
  const ctx = useContext(SyncContext);
  if (!ctx) throw new Error('useSync must be used inside SyncProvider');
  return ctx;
}
