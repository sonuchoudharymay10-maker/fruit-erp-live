import { useState } from 'react';
import { BookOpen, Download, FileDown, Search, ShieldCheck } from 'lucide-react';
import { api, qs } from '../lib/api';
import { Badge, Button, Card, EmptyState, ErrorBox, Field, Input, LoadingBlock, PageHeader, SectionTabs, useFetch, useToast } from '../components/ui';
import { exportCsv, exportExcel, exportPdf, printTable, type ExportColumn } from '../lib/export';
import { dateOffset, errorMessage, firstOfMonth, formatDate, formatDateTime, money, num, todayStr } from '../lib/format';

type AnyRec = Record<string, any>;
type Tab = 'pnl' | 'cash' | 'position' | 'audit';

export default function Accounting() {
  const { push } = useToast();
  const [from, setFrom] = useState(firstOfMonth());
  const [to, setTo] = useState(todayStr());
  const [tick, setTick] = useState(0);
  const [tab, setTab] = useState<Tab>('pnl');
  const [auditSearch, setAuditSearch] = useState('');
  const [auditApplied, setAuditApplied] = useState('');
  const [auditTick, setAuditTick] = useState(0);
  const [exportOpen, setExportOpen] = useState(false);

  const { data, loading, error, reload } = useFetch<AnyRec>(`/accounting/summary${qs({ from, to })}`, tick);
  const auditFetch = useFetch<AnyRec[]>(`/audit${qs({ limit: 200, search: auditApplied || undefined })}`, auditTick);
  const s = data?.sales;
  const cf = data?.cashFlow;
  const pos = data?.position;

  const exportPnl = (format: 'pdf' | 'excel' | 'csv' | 'print') => {
    if (!s) return;
    const rows = [
      { line: 'Gross sales (before discounts)', amount: s.grossSales }, { line: 'Less: discounts (item + invoice)', amount: -s.discounts },
      { line: 'Invoice net sales', amount: s.invoiceNetSales }, { line: 'Less: sales returns / credit notes', amount: -s.returns },
      { line: 'Net revenue', amount: s.netRevenue }, { line: 'Less: cost of goods sold (FIFO)', amount: -s.cogs },
      { line: 'Gross profit', amount: s.grossProfit }, { line: 'Less: operating expenses', amount: -s.operatingExpenses },
      { line: 'Less: wastage', amount: -s.wastageCost }, { line: 'Less: approved stock adjustment losses', amount: -s.adjustmentLoss },
      { line: 'Net operating profit', amount: s.netOperatingProfit },
    ];
    const cols: ExportColumn[] = [{ key: 'line', label: 'Profit & Loss line', type: 'text' }, { key: 'amount', label: 'Amount', type: 'money', align: 'right' }];
    const title = 'Profit & Loss Statement';
    const subtitle = `${formatDate(from)} to ${formatDate(to)} · Gross margin ${num(s.grossMarginPct).toFixed(1)}% · Net margin ${num(s.netMarginPct).toFixed(1)}%`;
    const totals = { amount: s.netOperatingProfit };
    if (format === 'pdf') exportPdf('profit-and-loss', title, subtitle, cols, rows, totals);
    if (format === 'excel') exportExcel('profit-and-loss', title, cols, rows, totals);
    if (format === 'csv') exportCsv('profit-and-loss', cols, rows);
    if (format === 'print') printTable(title, subtitle, cols, rows, totals);
    setExportOpen(false);
  };

  return (
    <div>
      <PageHeader
        title="Accounting"
        subtitle="Profit & loss, cash flow by payment method, balances and audit trail — all calculated from posted transactions."
        actions={
          <div className="relative">
            <Button variant="secondary" onClick={() => setExportOpen((v) => !v)} disabled={!s}><Download className="h-4 w-4" /> Export P&amp;L</Button>
            {exportOpen && (
              <div className="absolute right-0 z-20 mt-1.5 w-40 overflow-hidden rounded-xl border border-slate-200 bg-white p-1 shadow-lg">
                {(['pdf', 'excel', 'csv', 'print'] as const).map((f) => (
                  <button key={f} onClick={() => exportPnl(f)} className="block w-full rounded-lg px-3 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50">{f === 'pdf' ? 'Download PDF' : f === 'excel' ? 'Download Excel' : f === 'csv' ? 'Download CSV' : 'Print'}</button>
                ))}
              </div>
            )}
          </div>
        }
      />

      <Card className="mb-4">
        <div className="flex flex-wrap items-end gap-3 p-3">
          <Field label="From"><Input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></Field>
          <Field label="To"><Input type="date" value={to} min={from} max={todayStr()} onChange={(e) => setTo(e.target.value)} /></Field>
          <Button variant="ghost" size="sm" onClick={() => { setFrom(firstOfMonth()); setTo(todayStr()); }}>This month</Button>
          <Button variant="ghost" size="sm" onClick={() => { const first = `${from.slice(0, 7)}-01`; const prevEnd = dateOffset(-1, first); setFrom(`${prevEnd.slice(0, 7)}-01`); setTo(prevEnd); }}>Previous month</Button>
          <Button variant="ghost" size="sm" onClick={() => { setFrom(`${to.slice(0, 4)}-01-01`); }}>This year to date</Button>
        </div>
      </Card>

      <div className="mb-4"><SectionTabs tabs={[{ value: 'pnl', label: 'Profit & Loss' }, { value: 'cash', label: 'Cash Flow' }, { value: 'position', label: 'Position' }, { value: 'audit', label: 'Audit Trail' }]} value={tab} onChange={setTab} /></div>

      {tab !== 'audit' && (
        <>
          {error && !data && <ErrorBox message={error} onRetry={reload} />}
          {loading && !data && <LoadingBlock />}
          {s && cf && pos && (
            <>
              {tab === 'pnl' && (
                <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
                  <Card title="Profit & Loss Statement" subtitle={`${formatDate(from)} to ${formatDate(to)}`}>
                    <div className="table-wrap">
                      <table className="table min-w-[520px]">
                        <tbody>
                          <PnlRow label="Gross sales (before discounts)" value={money(s.grossSales)} />
                          <PnlRow label="Less: discounts (item + invoice)" value={`− ${money(s.discounts)}`} muted />
                          <PnlRow label="Invoice net sales" value={money(s.invoiceNetSales)} bold />
                          <PnlRow label="Less: sales returns / credit notes" value={`− ${money(s.returns)}`} muted />
                          <PnlRow label="Net revenue" value={money(s.netRevenue)} bold strong />
                          <PnlRow label="Less: cost of goods sold (FIFO)" value={`− ${money(s.cogs)}`} muted />
                          <PnlRow label="Gross profit" value={money(s.grossProfit)} bold strong />
                          <PnlRow label="Less: operating expenses" value={`− ${money(s.operatingExpenses)}`} muted />
                          <PnlRow label="Less: wastage" value={`− ${money(s.wastageCost)}`} muted />
                          <PnlRow label="Less: approved stock adjustment losses" value={`− ${money(s.adjustmentLoss)}`} muted />
                          <PnlRow label="Net operating profit" value={money(s.netOperatingProfit)} bold strong />
                        </tbody>
                      </table>
                    </div>
                    <div className="border-t border-slate-100 px-4 py-3 text-[11px] leading-relaxed text-slate-500">
                      Net revenue = invoice net sales dated in the period − credit notes dated in the period. COGS = original FIFO cost of invoices dated in the period − cost restored by returns. Landed purchase costs sit inside inventory and COGS and are never repeated as operating expenses. Wastage and approved negative stock-adjustment losses are shown separately.
                    </div>
                  </Card>
                  <div className="space-y-3">
                    <Metric label="Net revenue" value={money(s.netRevenue)} />
                    <Metric label="Gross profit" value={money(s.grossProfit)} sub={`Margin ${num(s.grossMarginPct).toFixed(1)}%`} tone="text-emerald-700" />
                    <Metric label="Net operating profit" value={money(s.netOperatingProfit)} sub={`Margin ${num(s.netMarginPct).toFixed(1)}%`} tone={s.netOperatingProfit >= 0 ? 'text-emerald-700' : 'text-rose-600'} />
                    <div className="rounded-2xl border border-slate-200 bg-white p-4 text-xs text-slate-500 shadow-sm">Invoices in period: <strong className="text-slate-800">{s.invoiceCount}</strong> · Total operating costs: <strong className="text-slate-800">{money(s.totalOperatingCosts)}</strong></div>
                  </div>
                </div>
              )}

              {tab === 'cash' && (
                <div className="space-y-4">
                  <Card title="Cash Flow by Payment Method" subtitle="Inflows are customer collections received. Outflows are supplier payments, operating expenses and customer refunds — actual money movement, not accrual profit.">
                    <div className="table-wrap">
                      <table className="table min-w-[680px]">
                        <thead><tr><th>Method</th><th className="text-right">Inflows (Collections)</th><th className="text-right">Outflows (Payments, Expenses, Refunds)</th><th className="text-right">Net Cash Flow</th></tr></thead>
                        <tbody>
                          {(['CASH', 'UPI', 'BANK'] as const).map((m) => (
                            <tr key={m}>
                              <td><Badge tone={m === 'CASH' ? 'green' : m === 'UPI' ? 'blue' : 'violet'}>{m === 'BANK' ? 'Bank Transfer' : m}</Badge></td>
                              <td className="text-right font-semibold text-emerald-700">{money(cf[m].inflows)}</td>
                              <td className="text-right font-semibold text-rose-600">{money(cf[m].outflows)}</td>
                              <td className={`text-right font-bold ${cf[m].net >= 0 ? 'text-slate-900' : 'text-rose-600'}`}>{money(cf[m].net)}</td>
                            </tr>
                          ))}
                        </tbody>
                        <tfoot>
                          <tr className="bg-slate-50 font-bold">
                            <td>Total</td>
                            <td className="text-right text-emerald-700">{money(cf.CASH.inflows + cf.UPI.inflows + cf.BANK.inflows)}</td>
                            <td className="text-right text-rose-600">{money(cf.CASH.outflows + cf.UPI.outflows + cf.BANK.outflows)}</td>
                            <td className="text-right">{money(cf.CASH.net + cf.UPI.net + cf.BANK.net)}</td>
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                  </Card>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <Metric label="Total inflows" value={money(cf.CASH.inflows + cf.UPI.inflows + cf.BANK.inflows)} tone="text-emerald-700" />
                    <Metric label="Total outflows" value={money(cf.CASH.outflows + cf.UPI.outflows + cf.BANK.outflows)} tone="text-rose-600" />
                    <Metric label="Net cash movement" value={money(cf.CASH.net + cf.UPI.net + cf.BANK.net)} tone={cf.CASH.net + cf.UPI.net + cf.BANK.net >= 0 ? 'text-slate-900' : 'text-rose-600'} />
                  </div>
                </div>
              )}

              {tab === 'position' && (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    <Metric label="Customer receivables (owed to us)" value={money(pos.receivables)} tone="text-rose-600" />
                    <Metric label="Customer advances (we owe customers)" value={money(pos.customerAdvances)} tone="text-emerald-700" />
                    <Metric label="Supplier payables (we owe suppliers)" value={money(pos.payables)} tone="text-amber-700" />
                    <Metric label="Supplier advances (supplier owes us)" value={money(pos.supplierAdvances)} tone="text-emerald-700" />
                    <Metric label="Inventory value at FIFO cost" value={money(pos.inventoryValue)} sub={`${num(pos.inventoryWeightKg).toFixed(2)} KG in stock`} />
                    <Metric label="Low stock products" value={String(pos.lowStockCount)} tone={pos.lowStockCount > 0 ? 'text-rose-600' : 'text-emerald-700'} />
                  </div>
                  {(data.stock?.lowStock || []).length > 0 && (
                    <Card title="Low stock alert" subtitle={`Threshold is the product minimum stock, or the global alert threshold from Settings when no minimum is set.`}>
                      <div className="table-wrap">
                        <table className="table min-w-[520px]">
                          <thead><tr><th>Product</th><th className="text-right">Current KG</th><th className="text-right">Threshold KG</th><th className="text-right">Shortfall KG</th></tr></thead>
                          <tbody>
                            {(data.stock.lowStock || []).map((p: AnyRec) => (
                              <tr key={p.productId || p.code}><td className="font-medium text-slate-800">{p.fruitName}{p.variety ? ` - ${p.variety}` : ''}</td><td className="text-right font-semibold text-rose-600">{num(p.stockWeightKg).toFixed(3)}</td><td className="text-right">{num(p.thresholdKg).toFixed(3)}</td><td className="text-right">{Math.max(0, num(p.thresholdKg) - num(p.stockWeightKg)).toFixed(3)}</td></tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </Card>
                  )}
                </div>
              )}
            </>
          )}
        </>
      )}

      {tab === 'audit' && (
        <Card title="Audit Trail" subtitle="Every sensitive action is logged with user, time and details. Ask your accountant or Owner to review entries here.">
          <div className="flex flex-wrap items-end gap-2 border-b border-slate-100 p-3">
            <Field label="Search audit log" className="min-w-[240px] flex-1"><Input value={auditSearch} onChange={(e) => setAuditSearch(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && setAuditApplied(auditSearch.trim())} placeholder="Action, reference, entity or user" /></Field>
            <Button variant="secondary" onClick={() => setAuditApplied(auditSearch.trim())}><Search className="h-4 w-4" /> Search</Button>
            <Button variant="ghost" onClick={() => { setAuditSearch(''); setAuditApplied(''); setAuditTick((n) => n + 1); }}>Clear</Button>
          </div>
          {auditFetch.error && !auditFetch.data && <div className="p-4"><ErrorBox message={auditFetch.error} onRetry={auditFetch.reload} /></div>}
          {auditFetch.loading && !auditFetch.data ? <LoadingBlock /> : (auditFetch.data || []).length === 0 ? (
            <EmptyState title="No audit entries" message="No audit entries match your search." icon={<ShieldCheck className="h-5 w-5" />} />
          ) : (
            <div className="table-wrap">
              <table className="table min-w-[980px]">
                <thead><tr><th>Time</th><th>User</th><th>Action</th><th>Entity / Reference</th><th>Details</th></tr></thead>
                <tbody>
                  {(auditFetch.data || []).map((a) => (
                    <tr key={a.id}>
                      <td className="whitespace-nowrap text-xs">{formatDateTime(a.createdAt)}</td>
                      <td><div className="text-xs font-semibold text-slate-800">{a.user?.name || 'System'}</div><div className="text-[11px] text-slate-400">{a.user?.role || ''}</div></td>
                      <td><Badge tone="slate">{a.action}</Badge></td>
                      <td className="text-xs"><span className="font-medium text-slate-700">{a.entity || '—'}</span>{a.reference ? <div className="font-mono text-[11px] text-slate-400">{a.reference}</div> : null}</td>
                      <td className="max-w-[360px] break-words text-[11px] text-slate-500">{a.details ? JSON.stringify(a.details) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}

function PnlRow({ label, value, bold, muted, strong }: { label: string; value: string; bold?: boolean; muted?: boolean; strong?: boolean }) {
  return (
    <tr className={strong ? 'bg-brand-50/50' : ''}>
      <td className={`${bold ? 'font-bold text-slate-900' : muted ? 'pl-5 text-slate-500' : 'text-slate-700'}`}>{label}</td>
      <td className={`text-right whitespace-nowrap ${bold ? 'font-bold text-slate-900' : muted ? 'text-slate-500' : 'font-medium text-slate-800'}`}>{value}</td>
    </tr>
  );
}

function Metric({ label, value, sub, tone = 'text-slate-900' }: { label: string; value: string; sub?: string; tone?: string }) {
  return <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">{label}</div><div className={`mt-1 text-xl font-extrabold ${tone}`}>{value}</div>{sub && <div className="mt-0.5 text-[11px] text-slate-500">{sub}</div>}</div>;
}
