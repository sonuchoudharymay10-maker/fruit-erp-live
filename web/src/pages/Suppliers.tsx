import { useEffect, useState } from 'react';
import { Eye, FileDown, Pencil, Plus, Search, Truck } from 'lucide-react';
import { api, qs } from '../lib/api';
import { Badge, Button, Card, EmptyState, ErrorBox, Field, Input, LoadingBlock, Modal, PageHeader, SectionTabs, Textarea, useFetch, useToast } from '../components/ui';
import { exportCsv, exportExcel, exportPdf, printTable, type ExportColumn } from '../lib/export';
import { errorMessage, formatDate, ledgerType, money, num, paiseToRupees, rupeesToPaise } from '../lib/format';
import { useAuth } from '../lib/auth';

type Supplier = Record<string, any>;
type Tab = 'ledger' | 'purchases' | 'payments';
const emptyForm = { name: '', mobile: '', address: '', openingBalance: '', notes: '', active: true };

export default function Suppliers() {
  const { user } = useAuth();
  const { push } = useToast();
  const [search, setSearch] = useState('');
  const [applied, setApplied] = useState('');
  const [tick, setTick] = useState(0);
  const { data, loading, error, reload } = useFetch<Supplier[]>(`/suppliers${qs({ search: applied || undefined, active: 'all' })}`, tick);

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Supplier | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);

  const [detailId, setDetailId] = useState<string | null>(null);
  const [detail, setDetail] = useState<any | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [tab, setTab] = useState<Tab>('ledger');
  const canEdit = ['OWNER', 'STOCK'].includes(user?.role || '');

  const openCreate = () => { setEditing(null); setForm(emptyForm); setFormOpen(true); };
  const openEdit = (s: Supplier) => {
    setEditing(s);
    setForm({ name: s.name, mobile: s.mobile || '', address: s.address || '', openingBalance: paiseToRupees(s.openingBalance), notes: s.notes || '', active: s.active });
    setFormOpen(true);
  };

  const save = async () => {
    if (form.name.trim().length < 2) return push('Supplier name is required.', 'error');
    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        name: form.name.trim(), mobile: form.mobile.trim(), address: form.address.trim(), notes: form.notes.trim(),
        openingBalance: rupeesToPaise(form.openingBalance),
      };
      if (editing) {
        payload.active = form.active;
        await api.patch(`/suppliers/${editing.id}`, payload);
        push('Supplier updated.');
      } else {
        await api.post('/suppliers', payload);
        push('Supplier added.');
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
      setDetail(await api.get<any>(`/suppliers/${id}`));
    } catch (err) {
      push(errorMessage(err), 'error');
      setDetailId(null);
    } finally {
      setDetailLoading(false);
    }
  };

  const statementRows = (d: any) => {
    const rows: Record<string, unknown>[] = [];
    if (d.ledger.opening !== 0) rows.push({ date: '', refNo: '', type: 'Opening', description: 'Opening balance brought forward', debit: d.ledger.opening < 0 ? -d.ledger.opening : 0, credit: d.ledger.opening > 0 ? d.ledger.opening : 0, balance: d.ledger.opening });
    for (const r of d.ledger.rows) rows.push({ date: r.date, refNo: r.refNo || '', type: ledgerType(r.type), description: r.description, debit: r.debit, credit: r.credit, balance: r.balance });
    return rows;
  };
  const statementCols: ExportColumn[] = [
    { key: 'date', label: 'Date', type: 'date' }, { key: 'refNo', label: 'Reference' }, { key: 'type', label: 'Type' }, { key: 'description', label: 'Description' },
    { key: 'debit', label: 'Paid / Debit', type: 'money' }, { key: 'credit', label: 'Purchase / Credit', type: 'money' }, { key: 'balance', label: 'Payable Balance', type: 'money' },
  ];
  const exportStatement = (format: 'pdf' | 'excel' | 'csv' | 'print', d: any) => {
    const rows = statementRows(d);
    const name = `supplier-statement-${d.supplier.code}`;
    const title = `Supplier Statement - ${d.supplier.name} (${d.supplier.code})`;
    const subtitle = `Current payable: ${money(d.payable)} · Advance with supplier: ${money(d.advance)}`;
    const totals = { debit: rows.reduce((s, r) => s + Number(r.debit), 0), credit: rows.reduce((s, r) => s + Number(r.credit), 0) };
    if (format === 'pdf') exportPdf(name, title, subtitle, statementCols, rows, totals);
    if (format === 'excel') exportExcel(name, title, statementCols, rows, totals);
    if (format === 'csv') exportCsv(name, statementCols, rows);
    if (format === 'print') printTable(title, subtitle, statementCols, rows, totals);
  };

  return (
    <div>
      <PageHeader title="Suppliers" subtitle="Supplier master, payables, advances, purchase history and supplier ledger." actions={canEdit && <Button onClick={openCreate}><Plus className="h-4 w-4" /> Add supplier</Button>} />
      <Card className="mb-4">
        <div className="flex flex-wrap items-end gap-3 p-3">
          <label className="block min-w-[220px] flex-1">
            <span className="label">Search suppliers</span>
            <div className="flex gap-2">
              <Input value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && setApplied(search.trim())} placeholder="Name, code or mobile" />
              <Button variant="secondary" onClick={() => setApplied(search.trim())}><Search className="h-4 w-4" /></Button>
            </div>
          </label>
          <Button variant="ghost" onClick={() => { setSearch(''); setApplied(''); }}>Clear</Button>
          <span className="ml-auto text-xs text-slate-500">{data?.length ?? 0} supplier(s)</span>
        </div>
      </Card>

      {error && !data && <ErrorBox message={error} onRetry={reload} />}
      <Card>
        {loading && !data ? <LoadingBlock /> : (data || []).length === 0 ? (
          <EmptyState title="No suppliers found" message="Add your first supplier or clear the search." icon={<Truck className="h-5 w-5" />} />
        ) : (
          <div className="table-wrap">
            <table className="table min-w-[860px]">
              <thead><tr><th>Code</th><th>Supplier</th><th>Mobile</th><th className="text-right">Payable</th><th className="text-right">Advance</th><th>Status</th><th></th></tr></thead>
              <tbody>
                {(data || []).map((s) => (
                  <tr key={s.id}>
                    <td className="font-mono text-xs font-semibold text-slate-500">{s.code}</td>
                    <td><div className="font-semibold text-slate-800">{s.name}</div><div className="max-w-[260px] truncate text-[11px] text-slate-400">{s.address || s.notes || '—'}</div></td>
                    <td>{s.mobile || '—'}</td>
                    <td className={`text-right font-semibold ${s.payable > 0 ? 'text-rose-600' : 'text-slate-400'}`}>{money(s.payable)}</td>
                    <td className={`text-right font-semibold ${s.advance > 0 ? 'text-emerald-600' : 'text-slate-400'}`}>{money(s.advance)}</td>
                    <td><Badge tone={s.active ? 'green' : 'slate'}>{s.active ? 'Active' : 'Inactive'}</Badge></td>
                    <td className="text-right whitespace-nowrap">
                      <Button variant="ghost" size="sm" onClick={() => void openDetail(s.id)}><Eye className="h-3.5 w-3.5" /> View</Button>
                      {canEdit && <Button variant="ghost" size="sm" onClick={() => openEdit(s)}><Pencil className="h-3.5 w-3.5" /> Edit</Button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal open={formOpen} onClose={() => setFormOpen(false)} title={editing ? `Edit ${editing.name}` : 'Add supplier'} subtitle="Suppliers with purchase history are kept for audit. Set Inactive instead of deleting."
        footer={<><Button variant="secondary" onClick={() => setFormOpen(false)}>Cancel</Button><Button loading={saving} onClick={() => void save()}>{editing ? 'Save changes' : 'Add supplier'}</Button></>}>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Supplier name" className="sm:col-span-2"><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
          <Field label="Mobile number"><Input value={form.mobile} onChange={(e) => setForm({ ...form, mobile: e.target.value })} /></Field>
          <Field label="Opening payable ₹" hint="Positive = you owe the supplier. Negative = advance paid to supplier."><Input type="number" step="0.01" value={form.openingBalance} onChange={(e) => setForm({ ...form, openingBalance: e.target.value })} /></Field>
          <Field label="Status">
            <select className="input" value={form.active ? 'true' : 'false'} onChange={(e) => setForm({ ...form, active: e.target.value === 'true' })} disabled={!editing}>
              <option value="true">Active</option><option value="false">Inactive</option>
            </select>
          </Field>
          <Field label="Address" className="sm:col-span-2"><Textarea value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} /></Field>
          <Field label="Notes" className="sm:col-span-2"><Textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
        </div>
      </Modal>

      <Modal open={Boolean(detailId)} onClose={() => { setDetailId(null); setDetail(null); }} title={detail ? `${detail.supplier.name} · ${detail.supplier.code}` : 'Supplier details'} subtitle={detail ? `${detail.supplier.mobile || 'No mobile'} · ${detail.supplier.address || 'No address'}` : ''} size="xl"
        footer={<Button variant="secondary" onClick={() => { setDetailId(null); setDetail(null); }}>Close</Button>}>
        {detailLoading && <LoadingBlock />}
        {detail && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <MiniBox label="Payable to supplier" value={money(detail.payable)} tone={detail.payable > 0 ? 'text-rose-600' : 'text-slate-400'} />
              <MiniBox label="Advance with supplier" value={money(detail.advance)} tone={detail.advance > 0 ? 'text-emerald-600' : 'text-slate-400'} />
              <MiniBox label="Total purchases" value={money(detail.stats.totalPurchases)} tone="text-slate-800" />
              <MiniBox label="Pending purchases" value={`${detail.stats.pendingCount} · ${money(detail.pendingPurchases.reduce((s: number, p: any) => s + (p.totalAmount - p.paidAmount), 0))}`} tone="text-amber-700" />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <SectionTabs tabs={[{ value: 'ledger', label: 'Ledger', count: detail.ledger.rows.length }, { value: 'purchases', label: 'Purchases', count: detail.purchases.length }, { value: 'payments', label: 'Payments', count: detail.payments.length }]} value={tab} onChange={setTab} />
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
                  <thead><tr><th>Date</th><th>Reference</th><th>Type</th><th>Description</th><th className="text-right">Debit (Paid)</th><th className="text-right">Credit (Purchase)</th><th className="text-right">Payable Balance</th></tr></thead>
                  <tbody>
                    {detail.ledger.opening !== 0 && (
                      <tr className="bg-slate-50/70"><td>—</td><td>—</td><td>Opening</td><td>Opening balance brought forward</td><td className="text-right">{detail.ledger.opening < 0 ? money(-detail.ledger.opening) : '—'}</td><td className="text-right">{detail.ledger.opening > 0 ? money(detail.ledger.opening) : '—'}</td><td className="text-right font-semibold">{money(detail.ledger.opening)}</td></tr>
                    )}
                    {detail.ledger.rows.map((r: any) => (
                      <tr key={r.id}>
                        <td className="whitespace-nowrap">{formatDate(r.date)}</td><td className="font-mono text-xs">{r.refNo || '—'}</td><td><Badge tone={r.type === 'PURCHASE' ? 'blue' : r.type === 'SUPPLIER_PAYMENT' ? 'green' : 'slate'}>{ledgerType(r.type)}</Badge></td>
                        <td className="min-w-[220px] text-xs">{r.description}</td><td className="text-right">{r.debit ? money(r.debit) : '—'}</td><td className="text-right">{r.credit ? money(r.credit) : '—'}</td><td className="text-right font-semibold">{money(r.balance)}</td>
                      </tr>
                    ))}
                    {detail.ledger.rows.length === 0 && <tr><td colSpan={7} className="py-8 text-center text-slate-400">No ledger entries yet.</td></tr>}
                  </tbody>
                </table>
                <div className="border-t border-slate-200 bg-slate-50 px-3 py-2 text-right text-xs text-slate-500">Closing payable <strong className="ml-2 text-sm text-slate-900">{money(detail.payable)}</strong> {detail.advance > 0 ? `· Advance ${money(detail.advance)}` : ''}</div>
              </div>
            )}

            {tab === 'purchases' && (
              <div className="table-wrap rounded-xl border border-slate-200">
                <table className="table min-w-[760px]">
                  <thead><tr><th>Purchase</th><th>Supplier Invoice</th><th>Date</th><th className="text-right">Total</th><th className="text-right">Paid</th><th className="text-right">Outstanding</th></tr></thead>
                  <tbody>
                    {detail.purchases.map((p: any) => (
                      <tr key={p.id}><td className="font-semibold">{p.purchaseNo}</td><td>{p.supplierInvoiceNo || '—'}</td><td>{formatDate(p.purchaseDate)}</td><td className="text-right">{money(p.totalAmount)}</td><td className="text-right">{money(p.paidAmount)}</td><td className={`text-right font-semibold ${p.totalAmount - p.paidAmount > 0 ? 'text-amber-700' : 'text-slate-400'}`}>{money(p.totalAmount - p.paidAmount)}</td></tr>
                    ))}
                    {detail.purchases.length === 0 && <tr><td colSpan={6} className="py-8 text-center text-slate-400">No purchases from this supplier.</td></tr>}
                  </tbody>
                </table>
              </div>
            )}

            {tab === 'payments' && (
              <div className="table-wrap rounded-xl border border-slate-200">
                <table className="table min-w-[680px]">
                  <thead><tr><th>Payment</th><th>Date</th><th>Method</th><th>Reference</th><th className="text-right">Amount</th><th className="text-right">Unapplied / Advance</th></tr></thead>
                  <tbody>
                    {detail.payments.map((p: any) => (
                      <tr key={p.id}><td className="font-semibold">{p.paymentNo}</td><td>{formatDate(p.date)}</td><td><Badge tone={p.method === 'CASH' ? 'green' : p.method === 'UPI' ? 'blue' : 'violet'}>{p.method}</Badge></td><td>{p.reference || p.notes || '—'}</td><td className="text-right font-semibold">{money(p.amount)}</td><td className="text-right">{p.unappliedAmount > 0 ? <span className="font-semibold text-emerald-700">{money(p.unappliedAmount)}</span> : '—'}</td></tr>
                    ))}
                    {detail.payments.length === 0 && <tr><td colSpan={6} className="py-8 text-center text-slate-400">No payments made.</td></tr>}
                  </tbody>
                </table>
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
