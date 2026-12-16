import { useEffect, useState } from 'react';
import { Ban, Pencil, Plus, ReceiptText } from 'lucide-react';
import { api, qs } from '../lib/api';
import { Badge, Button, Card, EmptyState, ErrorBox, Field, Input, LoadingBlock, Modal, PageHeader, Select, Textarea, useFetch, useToast } from '../components/ui';
import { EXPENSE_CATEGORIES, EXPENSE_LABELS, METHOD_LABELS, errorMessage, firstOfMonth, formatDate, money, num, paiseToRupees, rupeesToPaise, todayStr } from '../lib/format';
import { useAuth } from '../lib/auth';

type AnyRec = Record<string, any>;
const emptyForm = { date: todayStr(), category: 'RENT', description: '', amount: '', method: 'CASH', reference: '', notes: '' };

export default function Expenses() {
  const { user } = useAuth();
  const { push } = useToast();
  const canEdit = ['OWNER', 'ACCOUNTANT'].includes(user?.role || '');
  const [from, setFrom] = useState(firstOfMonth());
  const [to, setTo] = useState(todayStr());
  const [category, setCategory] = useState('');
  const [tick, setTick] = useState(0);
  const { data, loading, error, reload } = useFetch<{ items: AnyRec[]; summary: AnyRec }>(`/expenses${qs({ from, to, category: category || undefined })}`, tick);

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<AnyRec | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const [voiding, setVoiding] = useState<AnyRec | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [voidLoading, setVoidLoading] = useState(false);

  const openCreate = () => { setEditing(null); setForm({ ...emptyForm, date: todayStr() }); setFormOpen(true); };
  const openEdit = (e: AnyRec) => {
    setEditing(e);
    setForm({ date: String(e.date).slice(0, 10), category: e.category, description: e.description, amount: paiseToRupees(e.amount), method: e.method, reference: e.reference || '', notes: e.notes || '' });
    setFormOpen(true);
  };

  const save = async () => {
    if (rupeesToPaise(form.amount) <= 0) return push('Enter an expense amount greater than zero.', 'error');
    if (form.description.trim().length < 2) return push('Description is required.', 'error');
    setSaving(true);
    try {
      const payload = { date: form.date, category: form.category, description: form.description.trim(), amount: rupeesToPaise(form.amount), method: form.method, reference: form.reference.trim(), notes: form.notes.trim() };
      if (editing) { await api.patch(`/expenses/${editing.id}`, payload); push('Expense updated.'); }
      else { await api.post('/expenses', payload); push('Expense recorded.'); }
      setFormOpen(false);
      setTick((n) => n + 1);
    } catch (err) {
      push(errorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const confirmVoid = async () => {
    if (!voiding) return;
    if (!voidReason.trim()) return push('Enter a reason for voiding this expense.', 'error');
    setVoidLoading(true);
    try {
      await api.delete(`/expenses/${voiding.id}`, { reason: voidReason.trim() });
      push(`Expense ${voiding.expenseNo} voided.`);
      setVoiding(null); setVoidReason('');
      setTick((n) => n + 1);
    } catch (err) {
      push(errorMessage(err), 'error');
    } finally {
      setVoidLoading(false);
    }
  };

  const items = data?.items || [];
  const summary = data?.summary;

  return (
    <div>
      <PageHeader title="Expenses" subtitle="Operating expenses such as rent, salaries, electricity, fuel, maintenance and packaging. Voided expenses stay in history but are excluded from reports." actions={canEdit && <Button onClick={openCreate}><Plus className="h-4 w-4" /> Add expense</Button>} />

      {summary && (
        <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
          <Stat label="Selected period" value={money(summary.rangeTotal)} tone="text-rose-600" />
          <Stat label="Today" value={money(summary.todayTotal)} />
          <Stat label="This month" value={money(summary.monthTotal)} />
          <Stat label="This year" value={money(summary.yearTotal)} />
          <Stat label="Entries in period" value={String(summary.rangeCount)} />
        </div>
      )}

      <Card className="mb-4">
        <div className="grid grid-cols-1 gap-3 p-3 sm:grid-cols-2 lg:grid-cols-5 lg:items-end">
          <Field label="From"><Input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></Field>
          <Field label="To"><Input type="date" value={to} min={from} max={todayStr()} onChange={(e) => setTo(e.target.value)} /></Field>
          <Field label="Category">
            <Select value={category} onChange={(e) => setCategory(e.target.value)}>
              <option value="">All categories</option>
              {EXPENSE_CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
            </Select>
          </Field>
          <Button variant="ghost" onClick={() => { setFrom(firstOfMonth()); setTo(todayStr()); setCategory(''); }}>Reset filters</Button>
        </div>
      </Card>

      {error && !data && <ErrorBox message={error} onRetry={reload} />}
      <Card>
        {loading && !data ? <LoadingBlock /> : items.length === 0 ? (
          <EmptyState title="No expenses in this period" message="Record operating expenses here. They reduce net operating profit but are not part of COGS." icon={<ReceiptText className="h-5 w-5" />} />
        ) : (
          <div className="table-wrap">
            <table className="table min-w-[1020px]">
              <thead><tr><th>Expense No</th><th>Date</th><th>Category</th><th>Description</th><th>Method</th><th>Reference</th><th className="text-right">Amount</th><th>Recorded By</th><th></th></tr></thead>
              <tbody>
                {items.map((e) => (
                  <tr key={e.id} className={e.voided ? 'opacity-50' : ''}>
                    <td className="font-mono text-xs font-semibold text-slate-700">{e.expenseNo}</td>
                    <td className="whitespace-nowrap">{formatDate(e.date)}</td>
                    <td><Badge tone="slate">{EXPENSE_LABELS[e.category] || e.category}</Badge></td>
                    <td><div className="max-w-[280px] text-slate-800">{e.description}</div>{e.notes && <div className="max-w-[280px] truncate text-[11px] text-slate-400">{e.notes}</div>}{e.voided && <div className="text-[11px] font-semibold text-rose-600">VOIDED: {e.voidReason}</div>}</td>
                    <td>{METHOD_LABELS[e.method] || e.method}</td>
                    <td className="text-xs">{e.reference || '—'}</td>
                    <td className="text-right font-semibold">{money(e.amount)}</td>
                    <td className="text-xs">{e.createdBy?.name || '—'}</td>
                    <td className="text-right whitespace-nowrap">
                      {canEdit && !e.voided && (
                        <>
                          <Button variant="ghost" size="sm" onClick={() => openEdit(e)}><Pencil className="h-3.5 w-3.5" /> Edit</Button>
                          <Button variant="ghost" size="sm" onClick={() => { setVoiding(e); setVoidReason(''); }}><Ban className="h-3.5 w-3.5 text-rose-600" /> Void</Button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal open={formOpen} onClose={() => setFormOpen(false)} title={editing ? `Edit ${editing.expenseNo}` : 'Add expense'} subtitle="Operating expenses are recognised on their expense date. Editing or voiding writes an audit log." footer={<><Button variant="secondary" onClick={() => setFormOpen(false)}>Cancel</Button><Button loading={saving} onClick={() => void save()}>{editing ? 'Save changes' : 'Add expense'}</Button></>}>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Date"><Input type="date" value={form.date} max={todayStr()} onChange={(e) => setForm({ ...form, date: e.target.value })} /></Field>
          <Field label="Category"><Select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>{EXPENSE_CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</Select></Field>
          <Field label="Description" className="sm:col-span-2"><Input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="Example: Shop rent for December" /></Field>
          <Field label="Amount ₹"><Input type="number" min="0" step="0.01" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} /></Field>
          <Field label="Payment method"><Select value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value })}><option value="CASH">Cash</option><option value="UPI">UPI</option><option value="BANK">Bank Transfer</option></Select></Field>
          <Field label="Reference" className="sm:col-span-2"><Input value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} placeholder="Bill no, UTR, voucher no (optional)" /></Field>
          <Field label="Notes" className="sm:col-span-2"><Textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
        </div>
      </Modal>

      <Modal open={Boolean(voiding)} onClose={() => setVoiding(null)} title={voiding ? `Void ${voiding.expenseNo}?` : ''} subtitle={voiding ? `${voiding.description} · ${money(voiding.amount)}` : ''} size="sm" footer={<><Button variant="secondary" onClick={() => setVoiding(null)}>Keep expense</Button><Button variant="danger" loading={voidLoading} onClick={() => void confirmVoid()}>Void expense</Button></>}>
        <Field label="Reason for voiding" hint="The expense is kept with a void flag for audit and excluded from totals."><Textarea value={voidReason} onChange={(e) => setVoidReason(e.target.value)} /></Field>
      </Modal>
    </div>
  );
}

function Stat({ label, value, tone = 'text-slate-900' }: { label: string; value: string; tone?: string }) {
  return <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">{label}</div><div className={`mt-1 text-lg font-extrabold ${tone}`}>{value}</div></div>;
}
