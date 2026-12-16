import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Banknote,
  Boxes,
  CreditCard,
  IndianRupee,
  Landmark,
  Receipt,
  RefreshCw,
  ShoppingCart,
  Smartphone,
  Trash2,
  TrendingDown,
  TrendingUp,
  Users,
  Wallet,
} from 'lucide-react';
import { useFetch, Button, Card, ErrorBox, LoadingBlock, PageHeader, StatCard, StatusBadge, Badge, EmptyState } from '../components/ui';
import { formatDate, money, moneyCompact, moneyRound, num, todayStr, dateOffset } from '../lib/format';
import { useSync } from '../lib/sync';

type Preset = 'today' | 'yesterday' | 'week' | 'month' | 'custom';
type Dash = Record<string, any>;

const PRESETS: { value: Preset; label: string }[] = [
  { value: 'today', label: 'Today' },
  { value: 'yesterday', label: 'Yesterday' },
  { value: 'week', label: 'This week' },
  { value: 'month', label: 'This month' },
  { value: 'custom', label: 'Custom range' },
];

const PIE_COLORS = ['#168152', '#3b82f6', '#f59e0b'];

function chartMoney(value: number): string {
  return moneyCompact(value);
}

export default function Dashboard() {
  const { items } = useSync();
  const [preset, setPreset] = useState<Preset>('today');
  const [from, setFrom] = useState(dateOffset(-6));
  const [to, setTo] = useState(todayStr());
  const [tick, setTick] = useState(0);
  const url = useMemo(() => {
    if (preset === 'custom') return `/dashboard?from=${from}&to=${to}`;
    return `/dashboard?preset=${preset}`;
  }, [preset, from, to]);
  const { data, loading, error, reload } = useFetch<Dash>(url, tick);

  useEffect(() => {
    const onSync = () => {
      reload();
      setTick((n) => n + 1);
    };
    window.addEventListener('fruit:sync', onSync);
    return () => window.removeEventListener('fruit:sync', onSync);
  }, [reload]);

  const s = data?.summary || {};
  const charts = data?.charts || {};
  const lists = data?.lists || {};
  const rangeLabel = preset === 'custom' ? `${formatDate(from)} – ${formatDate(to)}` : PRESETS.find((p) => p.value === preset)?.label;

  return (
    <div>
      <PageHeader
        title="Business Dashboard"
        subtitle={
          <>
            Figures for <strong className="text-slate-700">{rangeLabel}</strong> from posted invoices, payments and stock records. Outstanding and inventory values are current.
          </>
        }
        actions={
          <Button variant="secondary" onClick={() => setTick((n) => n + 1)}>
            <RefreshCw className="h-4 w-4" /> Refresh
          </Button>
        }
      />

      <div className="card mb-5 flex flex-wrap items-end gap-3 p-3">
        <div className="no-scrollbar flex gap-1 overflow-x-auto rounded-xl bg-slate-100 p-1">
          {PRESETS.map((p) => (
            <button
              key={p.value}
              onClick={() => setPreset(p.value)}
              className={`whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold transition ${preset === p.value ? 'bg-white text-brand-800 shadow-sm' : 'text-slate-500 hover:text-slate-800'}`}
            >
              {p.label}
            </button>
          ))}
        </div>
        {preset === 'custom' && (
          <div className="flex flex-wrap items-end gap-2">
            <label className="block">
              <span className="label">From</span>
              <input type="date" className="input" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
            </label>
            <label className="block">
              <span className="label">To</span>
              <input type="date" className="input" value={to} min={from} max={todayStr()} onChange={(e) => setTo(e.target.value)} />
            </label>
          </div>
        )}
        {items.some((i) => i.status !== 'SYNCED') && (
          <span className="ml-auto text-xs font-medium text-amber-700">{items.filter((i) => i.status !== 'SYNCED').length} offline invoice(s) waiting to sync. They are not included until synced.</span>
        )}
      </div>

      {error && !data && <ErrorBox message={error} onRetry={reload} />}
      {loading && !data && <LoadingBlock label="Loading real business figures…" />}

      {data && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            <StatCard label="Sales (Net)" value={moneyRound(s.sales)} hint={`${s.returns ? `After credit notes in period: ${money(s.returns)}` : 'Invoices net of discounts'}`} icon={<IndianRupee className="h-5 w-5" />} />
            <StatCard label="Collections" value={moneyRound(s.collections)} hint={`${s.collectionCount || 0} receipts (includes old dues)`} icon={<Wallet className="h-5 w-5" />} tone="blue" />
            <StatCard label="Purchases" value={moneyRound(s.purchases)} hint={`${s.purchaseCount || 0} purchase invoices`} icon={<ShoppingCart className="h-5 w-5" />} tone="violet" />
            <StatCard label="Available Stock" value={moneyRound(s.inventoryValue)} hint={`${num(s.inventoryWeightKg).toFixed(2)} KG in open lots`} icon={<Boxes className="h-5 w-5" />} tone="amber" />
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <div className="card flex items-center gap-4 bg-gradient-to-br from-brand-800 to-brand-600 p-4 text-white">
              <div className="rounded-xl bg-white/15 p-3"><TrendingUp className="h-6 w-6" /></div>
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-brand-100">Gross Profit</p>
                <p className="text-2xl font-extrabold">{moneyRound(s.grossProfit)}</p>
                <p className="text-[11px] text-brand-100/90">Net sales − FIFO COGS · {num(s.grossMarginPct).toFixed(1)}% margin</p>
              </div>
            </div>
            <div className="card flex items-center gap-4 p-4">
              <div className="rounded-xl bg-emerald-50 p-3 text-emerald-700"><TrendingUp className="h-6 w-6" /></div>
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Net Operating Profit</p>
                <p className="text-2xl font-extrabold text-slate-900">{moneyRound(s.netOperatingProfit)}</p>
                <p className="text-[11px] text-slate-500">After expenses, wastage & stock losses · {num(s.netMarginPct).toFixed(1)}%</p>
              </div>
            </div>
            <div className="card flex items-center gap-4 p-4">
              <div className="rounded-xl bg-rose-50 p-3 text-rose-600"><AlertTriangle className="h-6 w-6" /></div>
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Low Stock Alerts</p>
                <p className="text-2xl font-extrabold text-slate-900">{s.lowStockCount || 0} <span className="text-sm font-medium text-slate-500">products</span></p>
                <p className="text-[11px] text-slate-500">Below minimum stock threshold</p>
              </div>
            </div>
          </div>

          <Card title="Sales breakdown" subtitle="Payments received at billing. Credit is revenue not yet collected.">
            <div className="grid grid-cols-2 gap-3 p-4 sm:grid-cols-3 lg:grid-cols-6">
              <MiniStat icon={<Banknote className="h-4 w-4" />} label="Cash Sales" value={moneyRound(s.cashSales)} tone="green" />
              <MiniStat icon={<Smartphone className="h-4 w-4" />} label="UPI Sales" value={moneyRound(s.upiSales)} tone="blue" />
              <MiniStat icon={<Landmark className="h-4 w-4" />} label="Bank Sales" value={moneyRound(s.bankSales)} tone="violet" />
              <MiniStat icon={<CreditCard className="h-4 w-4" />} label="Credit Sales" value={moneyRound(s.creditSales)} tone="amber" />
              <MiniStat icon={<Trash2 className="h-4 w-4" />} label="Wastage Cost" value={moneyRound(s.wastageCost)} tone="red" />
              <MiniStat icon={<Receipt className="h-4 w-4" />} label="Operating Expenses" value={moneyRound(s.expenses)} tone="slate" />
            </div>
          </Card>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
            <Card title="Sales, collections & purchases" subtitle="Last 14 days" className="xl:col-span-2">
              <div className="h-[290px] p-3">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={charts.daily || []} margin={{ top: 8, right: 10, left: 0, bottom: 0 }}>
                    <defs>
                      <linearGradient id="gSales" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#168152" stopOpacity={0.28} /><stop offset="100%" stopColor="#168152" stopOpacity={0} /></linearGradient>
                      <linearGradient id="gColl" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#3b82f6" stopOpacity={0.2} /><stop offset="100%" stopColor="#3b82f6" stopOpacity={0} /></linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} tickLine={false} axisLine={false} />
                    <YAxis tickFormatter={(v) => chartMoney(Number(v))} tick={{ fontSize: 11, fill: '#64748b' }} tickLine={false} axisLine={false} width={62} />
                    <Tooltip formatter={(value) => money(Number(value))} contentStyle={{ borderRadius: 12, border: '1px solid #e2e8f0', fontSize: 12 }} />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    <Area type="monotone" dataKey="sales" name="Sales" stroke="#168152" strokeWidth={2.2} fill="url(#gSales)" />
                    <Area type="monotone" dataKey="collections" name="Collections" stroke="#3b82f6" strokeWidth={2} fill="url(#gColl)" />
                    <Line type="monotone" dataKey="purchases" name="Purchases" stroke="#f59e0b" strokeWidth={2} dot={false} />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </Card>

            <Card title="Collections by payment method" subtitle="Money received in selected period">
              <div className="h-[290px] p-3">
                {(charts.paymentMethods || []).every((x: any) => !x.value) ? (
                  <EmptyState title="No collections in this period" message="Customer receipts will appear here by Cash, UPI and Bank." icon={<Wallet className="h-5 w-5" />} />
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie data={charts.paymentMethods} dataKey="value" nameKey="name" innerRadius={62} outerRadius={95} paddingAngle={3}>
                        {(charts.paymentMethods || []).map((_: any, idx: number) => <Cell key={idx} fill={PIE_COLORS[idx % PIE_COLORS.length]} />)}
                      </Pie>
                      <Tooltip formatter={(value) => money(Number(value))} contentStyle={{ borderRadius: 12, border: '1px solid #e2e8f0', fontSize: 12 }} />
                      <Legend wrapperStyle={{ fontSize: 12 }} />
                    </PieChart>
                  </ResponsiveContainer>
                )}
              </div>
            </Card>
          </div>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <Card title="Monthly sales" subtitle="Last 12 months (invoice net sales)">
              <div className="h-[260px] p-3">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={charts.monthly || []} margin={{ top: 8, right: 10, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} tickLine={false} axisLine={false} />
                    <YAxis tickFormatter={(v) => chartMoney(Number(v))} tick={{ fontSize: 11, fill: '#64748b' }} tickLine={false} axisLine={false} width={62} />
                    <Tooltip formatter={(value) => money(Number(value))} contentStyle={{ borderRadius: 12, border: '1px solid #e2e8f0', fontSize: 12 }} />
                    <Bar dataKey="sales" name="Sales" fill="#168152" radius={[6, 6, 0, 0]} maxBarSize={34} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>
            <Card title="Profit trend" subtitle="Daily gross profit vs net operating profit (last 14 days)">
              <div className="h-[260px] p-3">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={charts.profit || []} margin={{ top: 8, right: 10, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} tickLine={false} axisLine={false} />
                    <YAxis tickFormatter={(v) => chartMoney(Number(v))} tick={{ fontSize: 11, fill: '#64748b' }} tickLine={false} axisLine={false} width={62} />
                    <Tooltip formatter={(value) => money(Number(value))} contentStyle={{ borderRadius: 12, border: '1px solid #e2e8f0', fontSize: 12 }} />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    <Line type="monotone" dataKey="grossProfit" name="Gross Profit" stroke="#22a065" strokeWidth={2.2} dot={false} />
                    <Line type="monotone" dataKey="netProfit" name="Net Operating Profit" stroke="#0f3d2e" strokeWidth={2.2} dot={false} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </Card>
          </div>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <Card title="Recent invoices" actions={<Link to="/invoices" className="text-xs font-semibold text-brand-700 hover:underline">View all</Link>}>
              <div className="table-wrap">
                <table className="table min-w-[520px]">
                  <thead><tr><th>Invoice</th><th>Customer</th><th className="text-right">Amount</th><th>Status</th></tr></thead>
                  <tbody>
                    {(lists.recentInvoices || []).length === 0 && <tr><td colSpan={4} className="py-6 text-center text-slate-400">No invoices in this period.</td></tr>}
                    {(lists.recentInvoices || []).map((inv: any) => (
                      <tr key={inv.id}>
                        <td><div className="font-semibold text-slate-800">{inv.invoiceNo}</div><div className="text-[11px] text-slate-400">{formatDate(inv.date)}</div></td>
                        <td>{inv.customer?.name}</td>
                        <td className="text-right font-semibold">{money(inv.netSales)}<div className="text-[11px] font-normal text-slate-400">{inv.balanceDue > 0 ? `Due ${money(inv.balanceDue)}` : 'Paid'}</div></td>
                        <td><StatusBadge status={inv.status} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>

            <Card title="Low stock alerts" actions={<Link to="/inventory" className="text-xs font-semibold text-brand-700 hover:underline">Open inventory</Link>}>
              {(lists.lowStock || []).length === 0 ? (
                <EmptyState title="Stock levels are healthy" message="No active product is below its minimum stock threshold." icon={<Boxes className="h-5 w-5" />} />
              ) : (
                <div className="divide-y divide-slate-100">
                  {(lists.lowStock || []).map((p: any) => (
                    <div key={p.productId} className="flex items-center gap-3 px-4 py-2.5">
                      <div className="rounded-lg bg-amber-50 p-2 text-amber-600"><AlertTriangle className="h-4 w-4" /></div>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-semibold text-slate-800">{p.fruitName}{p.variety ? ` - ${p.variety}` : ''}</div>
                        <div className="text-[11px] text-slate-500">{num(p.stockWeightKg).toFixed(2)} KG left · minimum {num(p.thresholdKg).toFixed(1)} KG</div>
                      </div>
                      <Badge tone="amber">Short {Math.max(0, num(p.thresholdKg) - num(p.stockWeightKg)).toFixed(1)} KG</Badge>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <Card title="Recent purchases" actions={<Link to="/purchases" className="text-xs font-semibold text-brand-700 hover:underline">View all</Link>}>
              <div className="table-wrap">
                <table className="table min-w-[480px]">
                  <thead><tr><th>Purchase</th><th>Supplier</th><th className="text-right">Total</th><th className="text-right">Balance</th></tr></thead>
                  <tbody>
                    {(lists.recentPurchases || []).length === 0 && <tr><td colSpan={4} className="py-6 text-center text-slate-400">No purchases in this period.</td></tr>}
                    {(lists.recentPurchases || []).map((p: any) => (
                      <tr key={p.id}>
                        <td><div className="font-semibold text-slate-800">{p.purchaseNo}</div><div className="text-[11px] text-slate-400">{formatDate(p.purchaseDate)}</div></td>
                        <td>{p.supplier?.name}</td>
                        <td className="text-right font-semibold">{money(p.totalAmount)}</td>
                        <td className="text-right">{money(p.totalAmount - p.paidAmount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
            <Card title="Recent customer payments" actions={<Link to="/customer-payments" className="text-xs font-semibold text-brand-700 hover:underline">View all</Link>}>
              <div className="table-wrap">
                <table className="table min-w-[480px]">
                  <thead><tr><th>Receipt</th><th>Customer</th><th>Method</th><th className="text-right">Amount</th></tr></thead>
                  <tbody>
                    {(lists.recentPayments || []).length === 0 && <tr><td colSpan={4} className="py-6 text-center text-slate-400">No collections in this period.</td></tr>}
                    {(lists.recentPayments || []).map((p: any) => (
                      <tr key={p.id}>
                        <td><div className="font-semibold text-slate-800">{p.paymentNo}</div><div className="text-[11px] text-slate-400">{formatDate(p.date)}</div></td>
                        <td>{p.customer?.name}</td>
                        <td><Badge tone={p.method === 'CASH' ? 'green' : p.method === 'UPI' ? 'blue' : 'violet'}>{p.method}</Badge></td>
                        <td className="text-right font-semibold">{money(p.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          </div>

          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <StatCard label="Customer Outstanding" value={moneyRound(s.customerOutstanding)} hint={`Advances held: ${money(s.customerAdvances)}`} icon={<Users className="h-5 w-5" />} tone="amber" />
            <StatCard label="Supplier Outstanding" value={moneyRound(s.supplierOutstanding)} hint={`Advances paid: ${money(s.supplierAdvances)}`} icon={<ArrowUpRight className="h-5 w-5" />} tone="red" />
            <StatCard label="Inventory Quantity" value={`${num(s.inventoryWeightKg).toFixed(2)} KG`} hint={`Valued at ${money(s.inventoryValue)}`} icon={<Boxes className="h-5 w-5" />} tone="blue" />
            <StatCard label="Credit Notes / Returns" value={moneyRound(s.returns)} hint="Returns dated in this period" icon={<ArrowDownRight className="h-5 w-5" />} tone="violet" />
          </div>
        </div>
      )}
    </div>
  );
}

function MiniStat({ icon, label, value, tone }: { icon: ReactNode; label: string; value: string; tone: 'green' | 'blue' | 'violet' | 'amber' | 'red' | 'slate' }) {
  const bg: Record<string, string> = {
    green: 'bg-emerald-50 text-emerald-700',
    blue: 'bg-sky-50 text-sky-700',
    violet: 'bg-violet-50 text-violet-700',
    amber: 'bg-amber-50 text-amber-700',
    red: 'bg-rose-50 text-rose-700',
    slate: 'bg-slate-100 text-slate-600',
  };
  return (
    <div className="flex items-center gap-2.5 rounded-xl border border-slate-100 bg-slate-50/50 px-3 py-2.5">
      <div className={`rounded-lg p-2 ${bg[tone]}`}>{icon}</div>
      <div className="min-w-0">
        <div className="truncate text-[10px] font-semibold uppercase tracking-wider text-slate-500">{label}</div>
        <div className="truncate text-sm font-bold text-slate-900">{value}</div>
      </div>
    </div>
  );
}
