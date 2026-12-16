import { useEffect, useState } from 'react';
import { Eye, FileDown, Pencil, Plus, Search, Users } from 'lucide-react';
import { api } from '../lib/api';
import { qs } from '../lib/api';
import { Badge, Button, Card, EmptyState, ErrorBox, Field, Input, LoadingBlock, Modal, PageHeader, SectionTabs, StatusBadge, Textarea, useFetch, useToast } from '../components/ui';
import { exportCsv, exportExcel, exportPdf, printTable, type ExportColumn } from '../lib/export';
import { errorMessage, formatDate, formatDateTime, ledgerType, money, paiseToRupees, rupeesToPaise } from '../lib/format';
import { useAuth } from '../lib/auth';

type Customer = Record<string, any>;
type Tab = 'ledger' | 'invoices' | 'payments' | 'returns';

const emptyForm = { name: '', mobile: '', address: '', creditLimit: '', openingBalance: '', notes: '', active: true };

export default function Customers() {
  const { can, user } = useAuth();
  const { push } = useToast();
  const [search, setSearch] = useState('');
  const [applied, setApplied] = useState('');
  const [tick, setTick] = useState(0);
  const { data, loading, error, reload } = useFetch<Customer[]>(`/customers${qs({ search: applied || undefined, active: 'all' })}`, tick);

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Customer | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);

  const [detailId, setDetailId] = useState<string | null>(null);
  const [detail, setDetail] = useState<any | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [tab, setTab] = useState<Tab>('ledger');

  const canEdit = can('customers') && ['OWNER', 'BILLING'].includes(user?.role || '');

  const openCreate = () => {
    setEditing(null);
    setForm(emptyForm);
    setFormOpen(true);
  };
  const openEdit = (c: Customer) => {
    setEditing(c);
    setForm({ name: c.name, mobile: c.mobile || '', address: c.address || '', creditLimit: paiseToRupees(c.creditLimit), openingBalance: paiseToRupees(c.openingBalance), notes: c.notes || '', active: c.active });
    setFormOpen(true);
  };

  const save = async () => {
    if (form.name.trim().length < 2) return push('Customer name is required.', 'error');
    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        name: form.name.trim(),
        mobile: form.mobile.trim(),
        address: form.address.trim(),
        notes: form.notes.trim(),
        creditLimit: Math.max(0, rupeesToPaise(form.creditLimit)),
        openingBalance: rupeesToPaise(form.openingBalance),
      };
      if (editing) {
        payload.active = form.active;
        await api.patch(`/customers/${editing.id}`, payload);
        push('Customer updated.');
      } else {
        await api.post('/customers', payload);
        push('Customer added.');
      }
      setFormOpen(false);
      reload();
      setTick((n) => n + 1);
    } catch (err) {
      push(errorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const openDetail = async (id: string) => {
    setDetailId(id);
    setDetail(null);
    setTab('ledger');
    setDetailLoading(true);
    try {
      setDetail(await api.get<any>(`/customers/${id}`));
    } catch (err) {
      push(errorMessage(err), 'error');
      setDetailId(null);
    } finally {
      setDetailLoading(false);
    }
  };

  const refreshDetail = async () => {
    if (!detailId) return;
    try {
      setDetail(await api.get<any>(`/customers/${detailId}`));
      reload();
    } catch (err) {
      push(errorMessage(err), 'error');
    }
  };

  const statementRows = (d: any) => {
    const rows: Record<string, unknown>[] = [];
    if (d.ledger.opening !== 0) rows.push({ date: '', refNo: '', type: 'OPENING', description: 'Opening balance brought forward', debit: d.ledger.opening > 0 ? d.ledger.opening : 0, credit: d.ledger.opening < 0 ? -d.ledger.opening : 0, balance: d.ledger.opening });
    for (const r of d.ledger.rows) rows.push({ date: r.date, refNo: r.refNo || '', type: ledgerType(r.type), description: r.description, debit: r.debit, credit: r.credit, balance: r.balance });
    return rows;
  };
  const statementCols: ExportColumn[] = [
    { key: 'date', label: 'Date', type: 'date' }, { key: 'refNo', label: 'Reference' }, { key: 'type', label: 'Type' }, { key: 'description', label: 'Description' },
    { key: 'debit', label: 'Debit', type: 'money' }, { key: 'credit', label: 'Credit', type: 'money' }, { key: 'balance', label: 'Balance', type: 'money' },
  ];
  const exportStatement = (format: 'pdf' | 'excel' | 'csv' | 'print', d: any) => {
    const rows = statementRows(d);
    const name = `statement-${d.customer.code}-${d.customer.name}`;
    const title = `Customer Statement - ${d.customer.name} (${d.customer.code})`;
    const subtitle = `Current balance: ${money(d.balance)} · Positive = customer owes · Negative = advance`;
    const totals = { debit: rows.reduce((s, r) => s + Number(r.debit), 0), credit: rows.reduce((s, r) => s + Number(r.credit), 0) };
    if (format === 'pdf') exportPdf(name, title, subtitle, statementCols, rows, totals);
    if (format === 'excel') exportExcel(name, title, statementCols, rows, totals);
    if (format === 'csv') exportCsv(name, statementCols, rows);
    if (format === 'print') printTable(title, subtitle, statementCols, rows, totals);
  };

  return (
    <div>
      <PageHeader
        title="Customers"
        subtitle="Customer master, credit limits, outstanding balance, advances, ledgers and statements."
        actions={canEdit && <Button onClick={openCreate}><Plus className="h-4 w-4" /> Add customer</Button>}
      />
      <Card className="mb-4">
        <div className="flex flex-wrap items-end gap-3 p-3">
          <label className="block min-w-[220px] flex-1">
            <span className="label">Search customers</span>
            <div className="flex gap-2">
              <Input value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && setApplied(search.trim())} placeholder="Name, code or mobile" />
              <Button variant="secondary" onClick={() => setApplied(search.trim())}><Search className="h-4 w-4" /></Button>
            </div>
          </label>
          <Button variant="ghost" onClick={() => { setSearch(''); setApplied(''); }}>Clear</Button>
          <span className="ml-auto text-xs text-slate-500">{data?.length ?? 0} customer(s)</span>
        </div>
      </Card>

      {error && !data && <ErrorBox message={error} onRetry={reload} />}
      <Card>
        {loading && !data ? (
          <LoadingBlock />
        ) : (data || []).length === 0 ? (
          <EmptyState title="No customers found" message="Add your first customer or clear the search." icon={<Users className="h-5 w-5" />} />
        ) : (
          <div className="table-wrap">
            <table className="table min-w-[900px]">
              <thead><tr><th>Code</th><th>Customer</th><th>Mobile</th><th className="text-right">Credit Limit</th><th className="text-right">Outstanding</th><th className="text-right">Advance</th><th>Status</th><th></th></tr></thead>
              <tbody>
                {(data || []).map((c) => (
                  <tr key={c.id}>
                    <td className="font-mono text-xs font-semibold text-slate-500">{c.code}</td>
                    <td><div className="font-semibold text-slate-800">{c.name}</div><div className="max-w-[240px] truncate text-[11px] text-slate-400">{c.address || c.notes || '—'}</div></td>
                    <td>{c.mobile || '—'}</td>
                    <td className="text-right">{c.creditLimit > 0 ? money(c.creditLimit) : '—'}</td>
                    <td className={`text-right font-semibold ${c.receivable > 0 ? 'text-rose-600' : 'text-slate-400'}`}>{money(c.receivable)}</td>
                    <td className={`text-right font-semibold ${c.advance > 0 ? 'text-emerald-600' : 'text-slate-400'}`}>{money(c.advance)}</td>
                    <td><Badge tone={c.active ? 'green' : 'slate'}>{c.active ? 'Active' : 'Inactive'}</Badge></td>
                    <td className="text-right whitespace-nowrap">
                      <Button variant="ghost" size="sm" onClick={() => void openDetail(c.id)}><Eye className="h-3.5 w-3.5" /> View</Button>
                      {canEdit && <Button variant="ghost" size="sm" onClick={() => openEdit(c)}><Pencil className="h-3.5 w-3.5" /> Edit</Button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editing ? `Edit ${editing.name}` : 'Add customer'}
        subtitle="Customers with financial history are never deleted. Use Active/Inactive to stop new billing."
        footer={<><Button variant="secondary" onClick={() => setFormOpen(false)}>Cancel</Button><Button loading={saving} onClick={() => void save()}>{editing ? 'Save changes' : 'Add customer'}</Button></>}
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Customer name" className="sm:col-span-2"><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Business or person name" /></Field>
          <Field label="Mobile number"><Input value={form.mobile} onChange={(e) => setForm({ ...form, mobile: e.target.value })} placeholder="10-digit mobile" /></Field>
          <Field label="Credit limit ₹" hint="0 = no limit set. Used when credit-limit enforcement is enabled in Settings."><Input type="number" min="0" step="0.01" value={form.creditLimit} onChange={(e) => setForm({ ...form, creditLimit: e.target.value })} /></Field>
          <Field label="Opening balance ₹" hint="Positive = customer owes you. Negative = customer advance. Revisions are posted as ledger adjustments."><Input type="number" step="0.01" value={form.openingBalance} onChange={(e) => setForm({ ...form, openingBalance: e.target.value })} /></Field>
          <Field label="Status">
            <select className="input" value={form.active ? 'true' : 'false'} onChange={(e) => setForm({ ...form, active: e.target.value === 'true' })} disabled={!editing}>
              <option value="true">Active</option><option value="false">Inactive</option>
            </select>
          </Field>
          <Field label="Address" className="sm:col-span-2"><Textarea value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} /></Field>
          <Field label="Notes" className="sm:col-span-2"><Textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
        </div>
      </Modal>

      <Modal
        open={Boolean(detailId)}
        onClose={() => { setDetailId(null); setDetail(null); }}
        title={detail ? `${detail.customer.name} · ${detail.customer.code}` : 'Customer details'}
        subtitle={detail ? `${detail.customer.mobile || 'No mobile'} · ${detail.customer.address || 'No address'}` : ''}
        size="xl"
        footer={<Button variant="secondary" onClick={() => { setDetailId(null); setDetail(null); }}>Close</Button>}
      >
        {detailLoading && <LoadingBlock />}
        {detail && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <MiniBox label="Outstanding" value={money(detail.receivable)} tone={detail.receivable > 0 ? 'text-rose-600' : 'text-slate-400'} />
              <MiniBox label="Advance / Credit" value={money(detail.advance)} tone={detail.advance > 0 ? 'text-emerald-600' : 'text-slate-400'} />
              <MiniBox label="Credit Limit" value={detail.customer.creditLimit > 0 ? money(detail.customer.creditLimit) : 'Not set'} tone="text-slate-800" />
              <MiniBox label="Pending Invoices" value={`${detail.stats.pendingCount} · ${money(detail.pendingInvoices.reduce((s: number, i: any) => s + i.balanceDue, 0))}`} tone="text-amber-700" />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <SectionTabs
                tabs={[
                  { value: 'ledger', label: 'Ledger', count: detail.ledger.rows.length },
                  { value: 'invoices', label: 'Invoices', count: detail.invoices.length },
                  { value: 'payments', label: 'Payments', count: detail.payments.length },
                  { value: 'returns', label: 'Returns', count: detail.returns.length },
                ]}
                value={tab}
                onChange={setTab}
              />
              <div className="flex flex-wrap gap-1.5">
                <Button variant="secondary" size="sm" onClick={() => exportStatement('pdf', detail)}><FileDown className="h-3.5 w-3.5" /> Statement PDF</Button>
                <Button variant="ghost" size="sm" onClick={() => exportStatement('excel', detail)}>Excel</Button>
                <Button variant="ghost" size="sm" onClick={() => exportStatement('csv', detail)}>CSV</Button>
                <Button variant="ghost" size="sm" onClick={() => exportStatement('print', detail)}>Print</Button>
              </div>
            </div>

            {tab === 'ledger' && (
              <div className="table-wrap rounded-xl border border-slate-200">
                <table className="table min-w-[760px]">
                  <thead><tr><th>Date</th><th>Reference</th><th>Type</th><th>Description</th><th className="text-right">Debit</th><th className="text-right">Credit</th><th className="text-right">Balance</th></tr></thead>
                  <tbody>
                    {detail.ledger.opening !== 0 && (
                      <tr className="bg-slate-50/70"><td>—</td><td>—</td><td>Opening</td><td>Opening balance brought forward</td><td className="text-right">{detail.ledger.opening > 0 ? money(detail.ledger.opening) : '—'}</td><td className="text-right">{detail.ledger.opening < 0 ? money(-detail.ledger.opening) : '—'}</td><td className="text-right font-semibold">{money(detail.ledger.opening)}</td></tr>
                    )}
                    {detail.ledger.rows.map((r: any) => (
                      <tr key={r.id}>
                        <td className="whitespace-nowrap">{formatDate(r.date)}</td><td className="font-mono text-xs">{r.refNo || '—'}</td><td><Badge tone={r.type === 'SALE' ? 'blue' : r.type === 'SALE_RETURN' || r.type === 'REFUND' ? 'amber' : 'green'}>{ledgerType(r.type)}</Badge></td>
                        <td className="min-w-[220px] text-xs">{r.description}</td><td className="text-right">{r.debit ? money(r.debit) : '—'}</td><td className="text-right">{r.credit ? money(r.credit) : '—'}</td><td className="text-right font-semibold">{money(r.balance)}</td>
                      </tr>
                    ))}
                    {detail.ledger.rows.length === 0 && <tr><td colSpan={7} className="py-8 text-center text-slate-400">No ledger entries yet.</td></tr>}
                  </tbody>
                </table>
                <div className="border-t border-slate-200 bg-slate-50 px-3 py-2 text-right text-xs text-slate-500">Closing balance <strong className="ml-2 text-sm text-slate-900">{money(detail.balance)}</strong> {detail.balance > 0 ? '(receivable)' : detail.balance < 0 ? '(advance)' : ''}</div>
              </div>
            )}

            {tab === 'invoices' && (
              <div className="table-wrap rounded-xl border border-slate-200">
                <table className="table min-w-[720px]">
                  <thead><tr><th>Invoice</th><th>Date</th><th className="text-right">Net Sales</th><th className="text-right">Paid</th><th className="text-right">Credit Notes</th><th className="text-right">Balance</th><th>Status</th></tr></thead>
                  <tbody>
                    {detail.invoices.map((i: any) => (
                      <tr key={i.id}><td className="font-semibold">{i.invoiceNo}</td><td>{formatDate(i.date)}</td><td className="text-right">{money(i.netSales)}</td><td className="text-right">{money(i.paidAmount)}</td><td className="text-right">{money(i.creditAmount)}</td><td className="text-right font-semibold">{money(i.balanceDue)}</td><td><StatusBadge status={i.status} /></td></tr>
                    ))}
                    {detail.invoices.length === 0 && <tr><td colSpan={7} className="py-8 text-center text-slate-400">No invoices for this customer.</td></tr>}
                  </tbody>
                </table>
              </div>
            )}

            {tab === 'payments' && (
              <div className="table-wrap rounded-xl border border-slate-200">
                <table className="table min-w-[680px]">
                  <thead><tr><th>Receipt</th><th>Date</th><th>Method</th><th>Reference</th><th className="text-right">Amount</th><th className="text-right">Unapplied / Advance</th></tr></thead>
                  <tbody>
                    {detail.payments.map((p: any) => (
                      <tr key={p.id}><td className="font-semibold">{p.paymentNo}</td><td>{formatDate(p.date)}</td><td><Badge tone={p.method === 'CASH' ? 'green' : p.method === 'UPI' ? 'blue' : 'violet'}>{p.method}</Badge></td><td>{p.reference || p.notes || '—'}</td><td className="text-right font-semibold">{money(p.amount)}</td><td className="text-right">{p.unappliedAmount > 0 ? <span className="font-semibold text-emerald-700">{money(p.unappliedAmount)}</span> : '—'}</td></tr>
                    ))}
                    {detail.payments.length === 0 && <tr><td colSpan={6} className="py-8 text-center text-slate-400">No payments recorded.</td></tr>}
                  </tbody>
                </table>
              </div>
            )}

            {tab === 'returns' && (
              <div className="space-y-2">
                {detail.returns.map((r: any) => (
                  <div key={r.id} className="rounded-xl border border-amber-200 bg-amber-50/50 px-3.5 py-3 text-sm">
                    <div className="flex flex-wrap justify-between gap-2"><span className="font-semibold text-slate-800">{r.returnNo} · {formatDate(r.date)}</span><span className="font-bold text-amber-800">{money(r.totalAmount)}</span></div>
                    <div className="mt-1 text-xs text-slate-600">{r.reason} · {(r.items || []).map((it: any) => `${it.product?.fruitName || ''} ${Number(it.weightKg).toFixed(3)} kg`).join(', ')}</div>
                    <div className="mt-1 text-[11px] text-slate-500">{r.refund ? `Refunded ${money(r.refund.amount)} via ${r.refund.method} (${r.refund.refundNo})` : 'Credit note adjusted against customer balance'}</div>
                  </div>
                ))}
                {detail.returns.length === 0 && <EmptyState title="No returns" message="Sales returns and credit notes will appear here." />}
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}

function MiniBox({ label, value, tone }: { label: string; value: string; tone: string }) {
  return <div className="rounded-xl border border-slate-200 bg-slate-50/60 px-3 py-2.5"><div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">{label}</div><div className={`mt-0.5 truncate text-base font-bold ${tone}`}>{value}</div></div>;
}
