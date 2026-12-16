import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api } from './api';

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: string;
}

interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  can: (area: string) => boolean;
}

const USER_CACHE_KEY = 'fruit_user';

const PERMISSIONS: Record<string, string[]> = {
  dashboard: ['OWNER', 'BILLING', 'STOCK', 'COLLECTION', 'ACCOUNTANT'],
  billing: ['OWNER', 'BILLING'],
  invoices: ['OWNER', 'BILLING', 'COLLECTION', 'ACCOUNTANT'],
  customers: ['OWNER', 'BILLING', 'COLLECTION', 'ACCOUNTANT'],
  customerPayments: ['OWNER', 'BILLING', 'COLLECTION'],
  suppliers: ['OWNER', 'STOCK', 'ACCOUNTANT'],
  supplierPayments: ['OWNER', 'STOCK', 'ACCOUNTANT'],
  purchases: ['OWNER', 'STOCK', 'ACCOUNTANT'],
  products: ['OWNER', 'STOCK', 'ACCOUNTANT', 'BILLING'],
  inventory: ['OWNER', 'STOCK', 'ACCOUNTANT', 'BILLING'],
  movements: ['OWNER', 'STOCK', 'ACCOUNTANT'],
  wastage: ['OWNER', 'STOCK', 'ACCOUNTANT'],
  expenses: ['OWNER', 'ACCOUNTANT'],
  accounting: ['OWNER', 'ACCOUNTANT'],
  reports: ['OWNER', 'ACCOUNTANT'],
  staff: ['OWNER'],
  settings: ['OWNER'],
  backup: ['OWNER'],
};

export function roleCan(role: string | undefined | null, area: string): boolean {
  if (!role) return false;
  return (PERMISSIONS[area] || []).includes(role);
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(() => {
    try {
      const raw = localStorage.getItem(USER_CACHE_KEY);
      return raw ? (JSON.parse(raw) as AuthUser) : null;
    } catch {
      return null;
    }
  });
  const [loading, setLoading] = useState(true);

  const clear = useCallback(() => {
    setUser(null);
    try {
      localStorage.removeItem(USER_CACHE_KEY);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const result = await api.get<{ user: AuthUser }>('/auth/me');
        if (cancelled) return;
        setUser(result.user);
        try {
          localStorage.setItem(USER_CACHE_KEY, JSON.stringify(result.user));
        } catch {
          // ignore
        }
      } catch (error) {
        if (cancelled) return;
        const status = (error as { status?: number }).status;
        // Offline reload: keep the cached profile for the offline screen. The server still verifies on sync.
        if (status !== 0) clear();
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    const onUnauthorized = () => clear();
    window.addEventListener('fruit:unauthorized', onUnauthorized);
    return () => {
      cancelled = true;
      window.removeEventListener('fruit:unauthorized', onUnauthorized);
    };
  }, [clear]);

  const login = useCallback(async (email: string, password: string) => {
    const result = await api.post<{ user: AuthUser }>('/auth/login', { email, password });
    setUser(result.user);
    try {
      localStorage.setItem(USER_CACHE_KEY, JSON.stringify(result.user));
    } catch {
      // ignore
    }
  }, []);

  const logout = useCallback(async () => {
    try {
      await api.post('/auth/logout');
    } catch {
      // Local logout still works when offline.
    }
    clear();
  }, [clear]);

  const value = useMemo<AuthContextValue>(
    () => ({ user, loading, login, logout, can: (area: string) => roleCan(user?.role, area) }),
    [user, loading, login, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
