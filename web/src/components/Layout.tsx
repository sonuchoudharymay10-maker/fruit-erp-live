import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import clsx from 'clsx';
import {
  AlertTriangle,
  ArrowLeftRight,
  BarChart3,
  BookOpen,
  Boxes,
  CloudOff,
  DatabaseBackup,
  FileText,
  HandCoins,
  LayoutDashboard,
  Leaf,
  LogOut,
  Menu,
  Package,
  Receipt,
  ReceiptText,
  RefreshCw,
  Settings as SettingsIcon,
  ShoppingCart,
  Trash2,
  Truck,
  UserCog,
  Users,
  Wallet,
  Wifi,
  WifiOff,
  X,
  KeyRound,
} from 'lucide-react';
import { api } from '../lib/api';
import { ROLE_LABELS, errorMessage, formatDateTime, money } from '../lib/format';
import { useAuth } from '../lib/auth';
import { useSync } from '../lib/sync';
import { Badge, Button, Field, Input, Modal, StatusBadge, useFetch, useToast } from './ui';

interface NavItem {
  to: string;
  label: string;
  icon: typeof LayoutDashboard;
  area: string;
  end?: boolean;
}
interface NavSection {
  label: string;
  items: NavItem[];
}

const NAV: NavSection[] = [
  {
    label: 'Overview',
    items: [
      { to: '/', label: 'Dashboard', icon: LayoutDashboard, area: 'dashboard', end: true },
      { to: '/billing', label: 'Billing / New Sale', icon: ReceiptText, area: 'billing' },
      { to: '/invoices', label: 'Invoice History', icon: FileText, area: 'invoices' },
    ],
  },
  {
    label: 'Customers & Suppliers',
    items: [
      { to: '/customers', label: 'Customers', icon: Users, area: 'customers' },
      { to: '/customer-payments', label: 'Customer Payments', icon: Wallet, area: 'customerPayments' },
      { to: '/suppliers', label: 'Suppliers', icon: Truck, area: 'suppliers' },
      { to: '/supplier-payments', label: 'Supplier Payments', icon: HandCoins, area: 'supplierPayments' },
    ],
  },
  {
    label: 'Purchases & Stock',
    items: [
      { to: '/purchases', label: 'Purchases', icon: ShoppingCart, area: 'purchases' },
      { to: '/products', label: 'Products', icon: Package, area: 'products' },
      { to: '/inventory', label: 'Inventory', icon: Boxes, area: 'inventory' },
      { to: '/stock-movements', label: 'Stock Movements', icon: ArrowLeftRight, area: 'movements' },
      { to: '/wastage', label: 'Wastage', icon: Trash2, area: 'wastage' },
    ],
  },
  {
    label: 'Finance',
    items: [
      { to: '/expenses', label: 'Expenses', icon: Receipt, area: 'expenses' },
      { to: '/accounting', label: 'Accounting', icon: BookOpen, area: 'accounting' },
      { to: '/reports', label: 'Reports', icon: BarChart3, area: 'reports' },
    ],
  },
  {
    label: 'System',
    items: [
      { to: '/staff', label: 'Staff & Users', icon: UserCog, area: 'staff' },
      { to: '/settings', label: 'Settings', icon: SettingsIcon, area: 'settings' },
      { to: '/backup', label: 'Backup & Restore', icon: DatabaseBackup, area: 'backup' },
    ],
  },
];

const TITLES: Record<string, string> = {
  '/': 'Dashboard',
  '/billing': 'Billing / New Sale',
  '/invoices': 'Invoice History',
  '/customers': 'Customers',
  '/customer-payments': 'Customer Payments',
  '/suppliers': 'Suppliers',
  '/supplier-payments': 'Supplier Payments',
  '/purchases': 'Purchases',
  '/products': 'Products',
  '/inventory': 'Inventory',
  '/stock-movements': 'Stock Movements',
  '/wastage': 'Wastage',
  '/expenses': 'Expenses',
  '/accounting': 'Accounting',
  '/reports': 'Reports',
  '/staff': 'Staff & Users',
  '/settings': 'Settings',
  '/backup': 'Backup & Restore',
};

type SettingsShape = Record<string, any>;

export default function Layout() {
  const { user, logout, can } = useAuth();
  const { online, syncing, items, unsyncedCount, panelOpen, setPanelOpen, syncNow, retryItem, removeItem } = useSync();
  const { push } = useToast();
  const location = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [pwdOpen, setPwdOpen] = useState(false);
  const [pwd, setPwd] = useState({ current: '', next: '', confirm: '' });
  const [pwdLoading, setPwdLoading] = useState(false);
  const settingsFetch = useFetch<SettingsShape>('/settings');
  const settings = settingsFetch.data;

  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname]);

  const submitPassword = async () => {
    if (!pwd.current || !pwd.next) return push('Fill all password fields.', 'error');
    if (pwd.next !== pwd.confirm) return push('New password and confirmation do not match.', 'error');
    setPwdLoading(true);
    try {
      await api.post('/auth/change-password', { currentPassword: pwd.current, newPassword: pwd.next });
      push('Password changed. Other sessions were signed out.');
      setPwdOpen(false);
      setPwd({ current: '', next: '', confirm: '' });
    } catch (error) {
      push(errorMessage(error), 'error');
    } finally {
      setPwdLoading(false);
    }
  };

  const sidebar = (
    <div className="flex h-full flex-col bg-brand-900 text-brand-50">
      <div className="flex items-center gap-3 px-5 pb-4 pt-5">
        {settings?.logoDataUrl ? (
          <img src={settings.logoDataUrl} alt="Logo" className="h-10 w-10 rounded-xl bg-white object-contain p-1" />
        ) : (
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-600 text-white shadow-inner">
            <Leaf className="h-5 w-5" />
          </div>
        )}
        <div className="min-w-0 flex-1">
          <div className="text-lg font-extrabold tracking-wide text-white">FRUIT</div>
          <div className="truncate text-[11px] font-medium text-brand-200">{settings?.businessName || 'Wholesale ERP'}</div>
        </div>
        <button onClick={() => setMobileOpen(false)} className="rounded-lg p-1.5 text-brand-200 hover:bg-white/10 lg:hidden" aria-label="Close menu">
          <X className="h-5 w-5" />
        </button>
      </div>
      <nav className="no-scrollbar flex-1 overflow-y-auto px-3 pb-3">
        {NAV.map((section) => {
          const visible = section.items.filter((item) => can(item.area));
          if (visible.length === 0) return null;
          return (
            <div key={section.label} className="mb-3">
              <p className="px-3 pb-1.5 pt-3 text-[10px] font-bold uppercase tracking-[0.14em] text-brand-300/70">{section.label}</p>
              <div className="space-y-0.5">
                {visible.map((item) => {
                  const Icon = item.icon;
                  return (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      end={item.end}
                      className={({ isActive }) =>
                        clsx(
                          'flex items-center gap-3 rounded-xl px-3 py-2.5 text-[13px] font-medium transition',
                          isActive ? 'bg-brand-600 text-white shadow-sm' : 'text-brand-100/80 hover:bg-white/10 hover:text-white',
                        )
                      }
                    >
                      <Icon className="h-[18px] w-[18px] shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </NavLink>
                  );
                })}
              </div>
            </div>
          );
        })}
      </nav>
      <div className="border-t border-white/10 p-3">
        <div className="mb-2 flex items-center gap-2.5 rounded-xl bg-white/5 px-3 py-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-500 text-xs font-bold text-white">
            {(user?.name || 'U').slice(0, 1).toUpperCase()}
          </div>
          <div className="min-w-0 flex-1">
            <div className="truncate text-xs font-semibold text-white">{user?.name}</div>
            <div className="truncate text-[10px] text-brand-200">{ROLE_LABELS[user?.role || ''] || user?.role}</div>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <button onClick={() => setPwdOpen(true)} className="flex items-center justify-center gap-1.5 rounded-lg bg-white/5 px-2 py-2 text-[11px] font-medium text-brand-100 hover:bg-white/10">
            <KeyRound className="h-3.5 w-3.5" /> Password
          </button>
          <button onClick={() => void logout()} className="flex items-center justify-center gap-1.5 rounded-lg bg-white/5 px-2 py-2 text-[11px] font-medium text-brand-100 hover:bg-rose-500/30">
            <LogOut className="h-3.5 w-3.5" /> Logout
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen">
      {/* Desktop sidebar */}
      <aside className="no-print fixed inset-y-0 left-0 z-40 hidden w-64 lg:block">{sidebar}</aside>
      {/* Mobile sidebar */}
      {mobileOpen && (
        <div className="no-print fixed inset-0 z-50 lg:hidden">
          <div className="absolute inset-0 bg-slate-900/50" onClick={() => setMobileOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-[270px] max-w-[84vw] shadow-2xl">{sidebar}</aside>
        </div>
      )}

      <div className="lg:pl-64">
        <header className="no-print sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-slate-200/80 bg-white/90 px-3 backdrop-blur sm:px-5">
          <button onClick={() => setMobileOpen(true)} className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 lg:hidden" aria-label="Open menu">
            <Menu className="h-5 w-5" />
          </button>
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-bold text-slate-800 sm:text-base">{TITLES[location.pathname] || 'FRUIT ERP'}</div>
          </div>
          <div className="flex items-center gap-1.5 sm:gap-2">
            <span
              className={clsx(
                'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold',
                online ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-800',
              )}
              title={online ? 'Connected to the server' : 'Offline. Invoices are saved on this device and will sync when internet returns.'}
            >
              {online ? <Wifi className="h-3.5 w-3.5" /> : <WifiOff className="h-3.5 w-3.5" />}
              <span className="hidden sm:inline">{online ? 'Online' : 'Offline'}</span>
            </span>
            <button
              onClick={() => setPanelOpen(true)}
              className={clsx(
                'inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-semibold transition',
                unsyncedCount > 0 ? 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50',
              )}
              title="Offline billing queue"
            >
              {online ? <RefreshCw className={clsx('h-3.5 w-3.5', syncing && 'animate-spin')} /> : <CloudOff className="h-3.5 w-3.5" />}
              <span className="hidden sm:inline">Sync</span>
              <span className={clsx('rounded-full px-1.5 py-0.5 text-[10px] font-bold', unsyncedCount > 0 ? 'bg-amber-200 text-amber-900' : 'bg-slate-100 text-slate-600')}>{unsyncedCount}</span>
            </button>
            <div className="hidden items-center gap-2 pl-1 md:flex">
              <div className="text-right">
                <div className="max-w-[140px] truncate text-xs font-semibold text-slate-700">{user?.name}</div>
                <div className="text-[10px] text-slate-400">{ROLE_LABELS[user?.role || ''] || user?.role}</div>
              </div>
            </div>
          </div>
        </header>
        <main className="mx-auto w-full max-w-[1500px] p-3 sm:p-5 lg:p-6">
          <Outlet />
        </main>
      </div>

      <SyncPanel open={panelOpen} onClose={() => setPanelOpen(false)} online={online} syncing={syncing} items={items} onSync={() => void syncNow()} onRetry={(id) => void retryItem(id)} onRemove={(id) => void removeItem(id)} />

      <Modal
        open={pwdOpen}
        onClose={() => setPwdOpen(false)}
        title="Change password"
        subtitle="Other signed-in devices will be logged out."
        footer={
          <>
            <Button variant="secondary" onClick={() => setPwdOpen(false)}>Cancel</Button>
            <Button loading={pwdLoading} onClick={() => void submitPassword()}>Update password</Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="Current password">
            <Input type="password" value={pwd.current} onChange={(e) => setPwd({ ...pwd, current: e.target.value })} autoComplete="current-password" />
          </Field>
          <Field label="New password" hint="At least 8 characters with a letter and a number.">
            <Input type="password" value={pwd.next} onChange={(e) => setPwd({ ...pwd, next: e.target.value })} autoComplete="new-password" />
          </Field>
          <Field label="Confirm new password">
            <Input type="password" value={pwd.confirm} onChange={(e) => setPwd({ ...pwd, confirm: e.target.value })} autoComplete="new-password" />
          </Field>
        </div>
      </Modal>
    </div>
  );
}

function SyncPanel({ open, onClose, online, syncing, items, onSync, onRetry, onRemove }: { open: boolean; onClose: () => void; online: boolean; syncing: boolean; items: ReturnType<typeof useSync>['items']; onSync: () => void; onRetry: (id: string) => void; onRemove: (id: string) => void }) {
  const visible = items.slice(0, 40);
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Offline billing & sync"
      subtitle="Invoices created without internet are stored on this device and sent automatically."
      size="lg"
      footer={
        <>
          <span className="mr-auto text-xs text-slate-500">{items.filter((i) => i.status !== 'SYNCED').length} not synced · {items.filter((i) => i.status === 'SYNCED').length} synced</span>
          <Button variant="secondary" onClick={onClose}>Close</Button>
          <Button onClick={onSync} loading={syncing} disabled={!online}>
            <RefreshCw className="h-3.5 w-3.5" /> Sync now
          </Button>
        </>
      }
    >
      <div className="mb-4 flex items-start gap-2 rounded-xl border border-sky-200 bg-sky-50 px-3 py-2.5 text-xs leading-relaxed text-sky-900">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
        <div>
          <strong>How offline stock works:</strong> the billing screen uses a cached stock snapshot minus this device's pending invoices. The server checks the real FIFO lots when the invoice syncs. If another device already sold the same stock, the invoice is flagged as a <strong>stock conflict</strong> and is never posted with negative stock. Edit the quantity in a new bill or remove the conflicted queue item after checking your stock.
        </div>
      </div>
      {visible.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 px-4 py-8 text-center text-sm text-slate-500">
          No offline invoices yet. Sales made while offline will appear here with their sync status.
        </div>
      ) : (
        <div className="space-y-2">
          {visible.map((item) => {
            const payload = item.payload as { items?: { quantity?: number; rate?: number }[]; customerId?: string; date?: string; payments?: { amount?: number }[] };
            const itemCount = payload.items?.length || 0;
            const received = (payload.payments || []).reduce((s, p) => s + Number(p.amount || 0), 0);
            const canRemove = item.status !== 'SYNCING' && item.status !== 'SYNCED';
            const canRetry = ['PENDING', 'FAILED', 'CONFLICT'].includes(item.status);
            return (
              <div key={item.id} className="rounded-xl border border-slate-200 bg-white p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-slate-800">{item.invoiceNo || `Offline sale · ${item.id.slice(0, 12)}…`}</span>
                      <Badge tone={item.status === 'SYNCED' ? 'green' : item.status === 'PENDING' || item.status === 'SYNCING' ? 'amber' : item.status === 'CONFLICT' ? 'red' : 'red'}>
                        {item.status === 'PENDING' ? 'Waiting to sync' : item.status === 'SYNCING' ? 'Syncing…' : item.status === 'SYNCED' ? 'Synced' : item.status === 'CONFLICT' ? 'Stock / credit conflict' : 'Failed'}
                      </Badge>
                    </div>
                    <div className="mt-1 text-[11px] text-slate-500">
                      Created {formatDateTime(new Date(item.createdAt))} · {itemCount} item{itemCount === 1 ? '' : 's'} · amount received {money(received)} · attempts {item.attempts}{payload.date ? ` · bill date ${payload.date}` : ''}
                    </div>
                    {item.error && (
                      <div className={clsx('mt-2 rounded-lg px-2.5 py-2 text-xs', item.status === 'CONFLICT' ? 'bg-rose-50 text-rose-700' : 'bg-amber-50 text-amber-800')}>
                        {item.error}
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    {canRetry && (
                      <Button variant="secondary" size="sm" onClick={() => onRetry(item.id)} disabled={!online}>
                        <RefreshCw className="h-3 w-3" /> Retry
                      </Button>
                    )}
                    {canRemove && (
                      <Button variant="ghost" size="sm" onClick={() => onRemove(item.id)} className="text-rose-600 hover:bg-rose-50">
                        <Trash2 className="h-3.5 w-3.5" /> Remove
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </Modal>
  );
}
