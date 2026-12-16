import { useEffect, useMemo, useState } from 'react';
import { BarChart3, Download, FileDown, Printer, Search } from 'lucide-react';
import { qs } from '../lib/api';
import { Button, Card, EmptyState, ErrorBox, Field, Input, LoadingBlock, PageHeader, Select, useFetch, useToast } from '../components/ui';
import { exportCsv, exportExcel, exportPdf, printTable, type ExportColumn } from '../lib/export';
import { dateOffset, firstOfMonth, formatDate, formatDateTime, money, num, qty, todayStr } from '../lib/format';

type AnyRec = Record<string, any>;
interface ReportResult {
  type: string; title: string; columns: AnyRec[]; rows: AnyRec[]; totals?: Record<string, number>; note?: string;
  meta: { from: string; to: string; dateFiltered: boolean; generatedAt: string };
}

const GROUPS: { name: string; reports: { id: string; label: string }[] }[] = [
  { name: 'Sales', reports: [
    { id: 'daily_sales', label: 'Daily Sales' }, { id: 'weekly_sales', label: 'Weekly Sales' }, { id: 'monthly_sales', label: 'Monthly Sales' },
    { id: 'product_sales', label: 'Product-wise Sales' }, { id: 'customer_sales', label: 'Customer-wise Sales' }, { id: 'invoice_sales', label: 'Invoice Register' }, { id: 'payment_method_sales', label: 'Payment Method Sales' },
  ] },
  { name: 'Purchases', reports: [
    { id: 'daily_purchases', label: 'Daily Purchases' }, { id: 'monthly_purchases', label: 'Monthly Purchases' }, { id: 'supplier_purchases', label: 'Supplier-wise Purchases' }, { id: 'product_purchases', label: 'Product-wise Purchases' },
  ] },
  { name: 'Receivables (Customers)', reports: [
    { id: 'customer_outstanding', label: 'Customer Outstanding' }, { id: 'customer_ageing', label: 'Customer Ageing' }, { id: 'customer_ledger', label: 'Customer Ledger' }, { id: 'pending_invoices', label: 'Pending Invoices' }, { id: 'unapplied_payments', label: 'Unapplied Advances' },
  ] },
  { name: 'Payables (Suppliers)', reports: [
    { id: 'supplier_outstanding', label: 'Supplier Outstanding' }, { id: 'supplier_ageing', label: 'Supplier Ageing' }, { id: 'supplier_ledger', label: 'Supplier Ledger' }, { id: 'supplier_advance', label: 'Supplier Advances' },
  ] },
  { name: 'Inventory', reports: [
    { id: 'current_stock', label: 'Current Stock' }, { id: 'lot_stock', label: 'Lot-wise Stock' }, { id: 'stock_valuation', label: 'Stock Valuation' }, { id: 'low_stock', label: 'Low Stock' }, { id: 'stock_movements', label: 'Stock Movements' }, { id: 'wastage_report', label: 'Wastage Report' },
  ] },
  { name: 'Accounts', reports: [
    { id: 'gross_profit', label: 'Gross Profit' }, { id: 'net_profit', label: 'Net Profit' }, { id: 'cogs_report', label: 'COGS Report' }, { id: 'operating_expenses', label: 'Operating Expenses' }, { id: 'cash_summary', label: 'Cash Summary' }, { id: 'upi_summary', label: 'UPI Summary' }, { id: 'bank_summary', label: 'Bank Summary' },
  ] },
];
const ALL = GROUPS.flatMap((g) => g.reports);

export default function Reports() {
  const { push } = useToast();
  const [type, setType] = useState('daily_sales');
  const [from, setFrom] = useState(firstOfMonth());
  const [to, setTo] = useState(todayStr());
  const [customerId, setCustomerId] = useState('');
  const [supplierId, setSupplierId] = useState('');
  const [search, setSearch] = useState('');
  const [applied, setApplied] = useState('');
  const [tick, setTick] = useState(0);

  const customersFetch = useFetch<AnyRec[]>('/customers?active=true');
  const suppliersFetch = useFetch<AnyRec[]>('/suppliers?active=true');
  const customers = customersFetch.data || [];
  const suppliers = suppliersFetch.data || [];
  const needsCustomer = type === 'customer_ledger';
  const needsSupplier = type === 'supplier_ledger';

  useEffect(() => {
    if (needsCustomer && !customerId && customers.length > 0) setCustomerId(customers[0].id);
  }, [needsCustomer, customerId, customers]);
  useEffect(() => {
    if (needsSupplier && !supplierId && suppliers.length > 0) setSupplierId(suppliers[0].id);
  }, [needsSupplier, supplierId, suppliers]);

  const url = useMemo(() => {
    if (needsCustomer && !customerId) return null;
    if (needsSupplier && !supplierId) return null;
    return `/reports/${type}${qs({ from: from || undefined, to: to || undefined, customerId: needsCustomer ? customerId : undefined, supplierId: needsSupplier ? supplierId : undefined, search: applied || undefined })}`;
  }, [type, from, to, customerId, supplierId, applied, needsCustomer, needsSupplier]);
  const { data: report, loading, error, reload } = useFetch<ReportResult>(url, tick);

  const setRange = (f: string, t: string) => { setFrom(f); setTo(t); setApplied(''); };

  const runExport = (format: 'pdf' | 'excel' | 'csv' | 'print') => {
    if (!report) return;
    const cols: ExportColumn[] = report.columns.map((c) => ({ key: c.key, label: c.label, type: c.type, align: c.align }));
    const subtitle = `${report.meta.dateFiltered ? `${formatDate(report.meta.from)} to ${formatDate(report.meta.to)} · ` : 'No date filter · '}${report.rows.length} row(s) · Generated ${formatDateTime(report.meta.generatedAt)}`;
    const filename = `${report.type}-${report.meta.from}-to-${report.meta.to}`;
    try {
      if (format === 'pdf') exportPdf(filename, report.title, subtitle, cols, report.rows, report.totals);
      if (format === 'excel') exportExcel(filename, report.title, cols, report.rows, report.totals);
      if (format === 'csv') exportCsv(filename, cols, report.rows);
      if (format === 'print') printTable(report.title, subtitle, cols, report.rows, report.totals);
    } catch {
      push('Could not export the report. Try again.', 'error');
    }
  };

  return (
    <div>
      <PageHeader title="Reports" subtitle="33 reports across sales, purchases, receivables, payables, stock and accounts. All figures come from posted database transactions." />

      <Card className="mb-4">
        <div className="space-y-3 p-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5 lg:items-end">
            <Field label="Report" className="lg:col-span-2">
              <Select value={type} onChange={(e) => { setType(e.target.value); setApplied(''); }}>
                {GROUPS.map((g) => (
                  <optgroup key={g.name} label={g.name}>{g.reports.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}</optgroup>
                ))}
              </Select>
            </Field>
            <Field label="From"><Input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} /></Field>
            <Field label="To"><Input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} /></Field>
            <Field label="Search in report">
              <div className="flex gap-2">
                <Input value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && setApplied(search.trim())} placeholder="Filter rows…" />
                <Button variant="secondary" onClick={() => setApplied(search.trim())}><Search className="h-4 w-4" /></Button>
              </div>
            </Field>
            {needsCustomer && (
              <Field label="Customer" className="lg:col-span-2">
                <Select value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
                  <option value="">Select customer…</option>
                  {customers.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.code})</option>)}
                </Select>
              </Field>
            )}
            {needsSupplier && (
              <Field label="Supplier" className="lg:col-span-2">
                <Select value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
                  <option value="">Select supplier…</option>
                  {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.code})</option>)}
                </Select>
              </Field>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">Quick range:</span>
            <Button variant="ghost" size="sm" onClick={() => setRange(todayStr(), todayStr())}>Today</Button>
            <Button variant="ghost" size="sm" onClick={() => setRange(dateOffset(-6), todayStr())}>Last 7 days</Button>
            <Button variant="ghost" size="sm" onClick={() => setRange(firstOfMonth(), todayStr())}>This month</Button>
            <Button variant="ghost" size="sm" onClick={() => { const prevEnd = dateOffset(-1, firstOfMonth()); setRange(`${prevEnd.slice(0, 7)}-01`, prevEnd); }}>Last month</Button>
            <Button variant="ghost" size="sm" onClick={() => setRange(`${todayStr().slice(0, 4)}-01-01`, todayStr())}>This year</Button>
            <Button variant="ghost" size="sm" onClick={() => { setFrom(''); setTo(''); }}>No date filter (where supported)</Button>
            <Button variant="ghost" size="sm" onClick={() => { setSearch(''); setApplied(''); setTick((n) => n + 1); }}>Refresh</Button>
          </div>
        </div>
      </Card>

      <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        {GROUPS.map((g) => (
          <div key={g.name} className="flex flex-wrap gap-1.5 rounded-xl border border-slate-200 bg-white p-2.5">
            <div className="w-full text-[10px] font-bold uppercase tracking-wider text-slate-400">{g.name}</div>
            {g.reports.map((r) => (
              <button key={r.id} onClick={() => { setType(r.id); setApplied(''); }} className={`rounded-lg px-2 py-1 text-[11px] font-medium transition ${type === r.id ? 'bg-brand-700 text-white' : 'bg-slate-100 text-slate-600 hover:bg-brand-50 hover:text-brand-800'}`}>{r.label}</button>
            ))}
          </div>
        ))}
      </div>

      {error && !report && <ErrorBox message={error} onRetry={reload} />}
      {loading && !report && <LoadingBlock label="Building report from posted transactions…" />}
      {report && (
        <Card>
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 px-4 py-3.5">
            <div>
              <h2 className="text-base font-extrabold text-slate-900">{report.title}</h2>
              <p className="mt-0.5 text-[11px] text-slate-500">
                {report.meta.dateFiltered ? `${formatDate(report.meta.from)} to ${formatDate(report.meta.to)}` : 'No date filter'} · {report.rows.length} row(s){applied ? ` · filtered by “${applied}”` : ''} · Generated {formatDateTime(report.meta.generatedAt)}
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <Button variant="secondary" size="sm" onClick={() => runExport('pdf')}><FileDown className="h-3.5 w-3.5" /> PDF</Button>
              <Button variant="secondary" size="sm" onClick={() => runExport('excel')}><Download className="h-3.5 w-3.5" /> Excel</Button>
              <Button variant="ghost" size="sm" onClick={() => runExport('csv')}>CSV</Button>
              <Button variant="ghost" size="sm" onClick={() => runExport('print')}><Printer className="h-3.5 w-3.5" /> Print</Button>
            </div>
          </div>
          {report.note && <div className="mx-4 mt-3 rounded-xl border border-sky-100 bg-sky-50 px-3 py-2 text-[11px] leading-relaxed text-sky-800">{report.note}</div>}
          {loading && <div className="px-4 pt-2 text-[11px] text-slate-400">Refreshing…</div>}
          {report.rows.length === 0 ? (
            <EmptyState title="No data for this report" message="No records match the selected period, filters or search text." icon={<BarChart3 className="h-5 w-5" />} />
          ) : (
            <div className="table-wrap p-0">
              <table className="table min-w-full">
                <thead>
                  <tr>
                    {report.columns.map((c) => (
                      <th key={c.key} className={['money', 'number', 'weight', 'percent'].includes(c.type) ? 'text-right' : c.align === 'right' ? 'text-right' : ''}>{c.label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {report.rows.map((row, i) => (
                    <tr key={i}>
                      {report.columns.map((c) => (
                        <td key={c.key} className={['money', 'number', 'weight', 'percent'].includes(c.type) ? 'text-right whitespace-nowrap' : 'align-top'}>
                          {formatCell(row[c.key], c.type, c.key)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
                {report.totals && Object.keys(report.totals).length > 0 && (
                  <tfoot>
                    <tr className="bg-brand-50/60 font-bold">
                      {report.columns.map((c, idx) => (
                        <td key={c.key} className={['money', 'number', 'weight', 'percent'].includes(c.type) ? 'text-right whitespace-nowrap' : ''}>
                          {idx === 0 ? 'TOTAL' : report.totals && report.totals[c.key] !== undefined ? formatCell(report.totals[c.key], c.type, c.key, true) : ''}
                        </td>
                      ))}
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}

function formatCell(value: unknown, type?: string, key?: string, isTotal = false): string {
  if (value === null || value === undefined || value === '') return '—';
  if (type === 'money') return money(Number(value));
  if (type === 'number') return qty(value);
  if (type === 'weight') return `${num(value).toFixed(3)} KG`;
  if (type === 'percent') return `${num(value).toFixed(2)}%`;
  if (type === 'date') return formatDate(String(value));
  const text = String(value);
  if (/^\d{4}-\d{2}-\d{2}T/.test(text)) return formatDateTime(text);
  return text;
}
