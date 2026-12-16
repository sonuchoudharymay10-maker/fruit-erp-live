import { useEffect, useMemo, useState } from 'react';
import { HandCoins, PlusCircle, Wallet } from 'lucide-react';
import { api, qs } from '../lib/api';
import { Badge, Button, Card, EmptyState, ErrorBox, Field, Input, LoadingBlock, Modal, PageHeader, Select, Textarea, useFetch, useToast } from '../components/ui';
import { errorMessage, firstOfMonth, formatDate, money, num, paiseToRupees, rupeesToPaise, todayStr } from '../lib/format';
import { useSync } from '../lib/sync';

type AnyRec = Record<string, any>;

export default function CustomerPayments() {
  const { push } = useToast();
  const { refreshOfflineCache } = useSync();
  const [from, setFrom] = useState(firstOfMonth());
  const [to, setTo] = useState(todayStr());
  const [tick, setTick] = useState(0);
  const customersFetch = useFetch<AnyRec[]>('/customers?active=true');
  const paymentsFetch = useFetch<AnyRec[]>(`/payments${qs({ from, to })}`, tick);
  const customers = customersFetch.data || [];

  const [customerId, setCustomerId] = useState('');
  const [date, setDate] = useState(todayStr());
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<'CASH' | 'UPI' | 'BANK'>('CASH');
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const [pending, setPending] = useState<AnyRec[]>([]);
  const [pendingLoading, setPendingLoading] = useState(false);
  const [allocs, setAllocs] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [allocatePayment, setAllocatePayment] = useState<AnyRec | null>(null);

  const selectedCustomer = customers.find((c) => c.id === customerId);
  const amountPaise = Math.max(0, rupeesToPaise(amount));
  const allocatedPaise = Object.values(allocs).reduce((s, v) => s + Math.max(0, rupeesToPaise(v)), 0);
  const unappliedPaise = amountPaise - allocatedPaise;

  const loadPending = async (id: string) => {
    if (!id) {
      setPending([]);
      return;
    }
    setPendingLoading(true);
    try {
      const detail = await api.get<AnyRec>(`/customers/${id}`);
      setPending(detail.pendingInvoices || []);
    } catch (err) {
      push(errorMessage(err), 'error');
    } finally {
      setPendingLoading(false);
    }
  };

  useEffect(() => {
    if (customerId) void loadPending(customerId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customerId]);

  const autoAllocate = () => {
    let left = amountPaise;
    const next: Record<string, string> = {};
    const sorted = [...pending].sort((a, b) => String(a.date).localeCompare(String(b.date)));
    for (const inv of sorted) {
      if (left <= 0) break;
      const take = Math.min(left, num(inv.balanceDue));
      next[inv.id] = paiseToRupees(take);
      left -= take;
    }
    setAllocs(next);
  };

  const resetForm = () => {
    setAmount('');
    setReference('');
    setNotes('');
    setAllocs({});
    setDate(todayStr());
    setMethod('CASH');
  };

  const submit = async () => {
    if (!customerId) return push('Select a customer.', 'error');
    if (amountPaise <= 0) return push('Enter the amount received.', 'error');
    if (allocatedPaise > amountPaise) return push('Allocated amount cannot exceed the amount received.', 'error');
    const allocations = Object.entries(allocs)
      .map(([invoiceId, v]) => ({ invoiceId, amount: Math.max(0, rupeesToPaise(v)) }))
      .filter((a) => a.amount > 0);
    for (const a of allocations) {
      const inv = pending.find((p) => p.id === a.invoiceId);
      if (inv && a.amount > num(inv.balanceDue)) return push(`Allocation for ${inv.invoiceNo} exceeds its balance due.`, 'error');
    }
    setSaving(true);
    try {
      const payment = await api.post<AnyRec>('/payments', {
        customerId, date, amount: amountPaise, method, reference: reference.trim(), notes: notes.trim(), allocations,
      });
      push(`Receipt ${payment.paymentNo} saved. ${unappliedPaise > 0 ? `${money(unappliedPaise)} kept as customer advance.` : ''}`);
      resetForm();
      setTick((n) => n + 1);
      await loadPending(customerId);
      customersFetch.reload();
      void refreshOfflineCache();
    } catch (err) {
      push(errorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const payments = paymentsFetch.data || [];
  const totalReceived = payments.reduce((s, p) => s + num(p.amount), 0);
  const totalUnapplied = payments.reduce((s, p) => s + num(p.unappliedAmount), 0);

  return (
    <div>
      <PageHeader title="Customer Payments" subtitle="Record collections against one or more invoices. Unallocated money is kept as a customer advance, not sales revenue." />

      <Card className="mb-5" title="New collection" subtitle="Select a customer, enter the amount received, then allocate it to pending invoices or leave it as advance.">
        <div className="space-y-4 p-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
            <Field label="Customer" className="lg:col-span-2">
              <Select value={customerId} onChange={(e) => { setCustomerId(e.target.value); setAllocs({}); }}>
                <option value="">Select customer…</option>
                {customers.map((c) => <option key={c.id} value={c.id}>{c.name}{c.mobile ? ` (${c.mobile})` : ''}</option>)}
              </Select>
              {selectedCustomer && (
                <div className="mt-1.5 text-[11px]">
                  {selectedCustomer.receivable > 0 && <span className="font-semibold text-rose-600">Outstanding {money(selectedCustomer.receivable)}</span>}
                  {selectedCustomer.advance > 0 && <span className="font-semibold text-emerald-600">Existing advance {money(selectedCustomer.advance)}</span>}
                  {selectedCustomer.receivable === 0 && selectedCustomer.advance === 0 && <span className="text-slate-500">No pending balance</span>}
                </div>
              )}
            </Field>
            <Field label="Payment date"><Input type="date" value={date} max={todayStr()} onChange={(e) => setDate(e.target.value)} /></Field>
            <Field label="Amount received ₹"><Input type="number" min="0" step="0.01" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" /></Field>
            <Field label="Method">
              <Select value={method} onChange={(e) => setMethod(e.target.value as 'CASH' | 'UPI' | 'BANK')}>
                <option value="CASH">Cash</option><option value="UPI">UPI</option><option value="BANK">Bank Transfer</option>
              </Select>
            </Field>
            <Field label="Transaction reference"><Input value={reference} onChange={(e) => setReference(e.target.value)} placeholder="UTR / UPI ref (optional)" /></Field>
          </div>

          {customerId && (
            <div>
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">Pending invoices</h3>
                <div className="flex items-center gap-2">
                  <Button variant="secondary" size="sm" onClick={autoAllocate} disabled={pending.length === 0 || amountPaise <= 0}>Auto-allocate oldest first</Button>
                  <Button variant="ghost" size="sm" onClick={() => setAllocs({})}>Clear allocation</Button>
                </div>
              </div>
              {pendingLoading ? (
                <LoadingBlock label="Loading pending invoices…" />
              ) : pending.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-300 px-4 py-5 text-center text-sm text-slate-500">No pending invoices. The full amount will be saved as an advance.</div>
              ) : (
                <div className="table-wrap rounded-xl border border-slate-200">
                  <table className="table min-w-[760px]">
                    <thead><tr><th>Invoice</th><th>Date</th><th className="text-right">Invoice Total</th><th className="text-right">Already Paid</th><th className="text-right">Balance Due</th><th className="w-44">Allocate ₹</th></tr></thead>
                    <tbody>
                      {pending.map((inv) => (
                        <tr key={inv.id}>
                          <td className="font-semibold text-slate-800">{inv.invoiceNo}</td>
                          <td>{formatDate(inv.date)}</td>
                          <td className="text-right">{money(inv.netSales)}</td>
                          <td className="text-right">{money(inv.paidAmount + inv.creditAmount)}</td>
                          <td className="text-right font-semibold text-amber-700">{money(inv.balanceDue)}</td>
                          <td>
                            <Input type="number" min="0" max={paiseToRupees(inv.balanceDue)} step="0.01" inputMode="decimal" value={allocs[inv.id] || ''} placeholder="0.00"
                              onChange={(e) => setAllocs((prev) => ({ ...prev, [inv.id]: e.target.value }))} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 lg:grid-cols-[1fr_320px]">
            <Field label="Notes (optional)"><Textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Cheque details, collection person, remarks…" /></Field>
            <div className="rounded-xl bg-slate-50 p-3.5 text-sm">
              <div className="flex justify-between py-0.5"><span className="text-slate-500">Amount received</span><span className="font-semibold">{money(amountPaise)}</span></div>
              <div className="flex justify-between py-0.5"><span className="text-slate-500">Allocated to invoices</span><span className="font-semibold">{money(allocatedPaise)}</span></div>
              <div className={`mt-2 flex justify-between rounded-lg px-3 py-2 font-bold ${unappliedPaise < 0 ? 'bg-rose-50 text-rose-700' : 'bg-emerald-50 text-emerald-800'}`}>
                <span>{unappliedPaise < 0 ? 'Over-allocated' : 'Unapplied / advance'}</span><span>{money(Math.abs(unappliedPaise))}</span>
              </div>
              <Button className="mt-3 w-full" loading={saving} onClick={() => void submit()}><PlusCircle className="h-4 w-4" /> Save payment</Button>
            </div>
          </div>
        </div>
      </Card>

      <Card
        title="Payment history"
        subtitle={`${payments.length} receipts · received ${money(totalReceived)} · unapplied advances ${money(totalUnapplied)}`}
        actions={
          <div className="flex flex-wrap items-end gap-2">
            <Input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} className="w-auto" />
            <span className="pb-2 text-xs text-slate-400">to</span>
            <Input type="date" value={to} min={from} max={todayStr()} onChange={(e) => setTo(e.target.value)} className="w-auto" />
          </div>
        }
      >
        {paymentsFetch.error && !paymentsFetch.data && <div className="p-4"><ErrorBox message={paymentsFetch.error} onRetry={paymentsFetch.reload} /></div>}
        {paymentsFetch.loading && !paymentsFetch.data ? (
          <LoadingBlock />
        ) : payments.length === 0 ? (
          <EmptyState title="No payments in this period" message="Record a collection above or change the date range." icon={<Wallet className="h-5 w-5" />} />
        ) : (
          <div className="table-wrap">
            <table className="table min-w-[980px]">
              <thead><tr><th>Receipt</th><th>Customer</th><th>Method</th><th>Reference</th><th className="text-right">Amount</th><th className="text-right">Applied</th><th className="text-right">Advance</th><th>Allocated to</th><th></th></tr></thead>
              <tbody>
                {payments.map((p) => {
                  const allocations = (p.allocations || []).map((a: AnyRec) => `${a.invoice?.invoiceNo} (${money(num(a.amount) - num(a.reversedAmount))})`);
                  return (
                    <tr key={p.id}>
                      <td><div className="font-semibold text-slate-800">{p.paymentNo}</div><div className="text-[11px] text-slate-400">{formatDate(p.date)} · {p.createdBy?.name || '—'}</div></td>
                      <td>{p.customer?.name}<div className="text-[11px] text-slate-400">{p.customer?.code}</div></td>
                      <td><Badge tone={p.method === 'CASH' ? 'green' : p.method === 'UPI' ? 'blue' : 'violet'}>{p.method}</Badge>{p.source === 'BILLING' && <div className="mt-1 text-[10px] text-slate-400">At billing</div>}</td>
                      <td className="max-w-[160px] truncate text-xs">{p.reference || p.notes || '—'}</td>
                      <td className="text-right font-semibold">{money(p.amount)}</td>
                      <td className="text-right">{money(p.amount - p.unappliedAmount)}</td>
                      <td className="text-right">{p.unappliedAmount > 0 ? <span className="font-semibold text-emerald-700">{money(p.unappliedAmount)}</span> : '—'}</td>
                      <td className="max-w-[220px] text-xs text-slate-500">{allocations.length ? allocations.join(', ') : 'Advance / unapplied'}</td>
                      <td className="text-right">{p.unappliedAmount > 0 && <Button variant="secondary" size="sm" onClick={() => setAllocatePayment(p)}><HandCoins className="h-3.5 w-3.5" /> Allocate</Button>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {allocatePayment && (
        <AllocateModal
          payment={allocatePayment}
          onClose={() => setAllocatePayment(null)}
          onDone={(msg) => { setAllocatePayment(null); push(msg); setTick((n) => n + 1); if (customerId === allocatePayment.customerId) void loadPending(customerId); customersFetch.reload(); }}
        />
      )}
    </div>
  );
}

function AllocateModal({ payment, onClose, onDone }: { payment: AnyRec; onClose: () => void; onDone: (message: string) => void }) {
  const { push } = useToast();
  const [pending, setPending] = useState<AnyRec[]>([]);
  const [loading, setLoading] = useState(true);
  const [allocs, setAllocs] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const detail = await api.get<AnyRec>(`/customers/${payment.customerId}`);
        setPending((detail.pendingInvoices || []).filter((i: AnyRec) => i.balanceDue > 0));
      } catch (err) {
        push(errorMessage(err), 'error');
      } finally {
        setLoading(false);
      }
    })();
  }, [payment.customerId, push]);

  const maxAdvance = num(payment.unappliedAmount);
  const allocated = Object.values(allocs).reduce((s, v) => s + Math.max(0, rupeesToPaise(v)), 0);
  const left = maxAdvance - allocated;

  const auto = () => {
    let remaining = maxAdvance;
    const next: Record<string, string> = {};
    for (const inv of [...pending].sort((a, b) => String(a.date).localeCompare(String(b.date)))) {
      if (remaining <= 0) break;
      const take = Math.min(remaining, inv.balanceDue);
      next[inv.id] = paiseToRupees(take);
      remaining -= take;
    }
    setAllocs(next);
  };

  const save = async () => {
    if (allocated <= 0) return push('Enter an allocation amount.', 'error');
    if (allocated > maxAdvance) return push('Allocation exceeds the unapplied advance.', 'error');
    const allocations = Object.entries(allocs).map(([invoiceId, v]) => ({ invoiceId, amount: rupeesToPaise(v) })).filter((a) => a.amount > 0);
    for (const a of allocations) {
      const inv = pending.find((p) => p.id === a.invoiceId);
      if (inv && a.amount > inv.balanceDue) return push(`Allocation for ${inv.invoiceNo} exceeds its balance due.`, 'error');
    }
    setSaving(true);
    try {
      await api.post(`/payments/${payment.id}/allocate`, { allocations });
      onDone(`Advance allocated to ${allocations.length} invoice(s).`);
    } catch (err) {
      push(errorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const computedLeft = useMemo(() => left, [left]);

  return (
    <Modal
      open
      onClose={onClose}
      title={`Allocate advance ${payment.paymentNo}`}
      subtitle={`${payment.customer?.name} · unapplied ${money(payment.unappliedAmount)}`}
      size="lg"
      footer={<><span className={`mr-auto text-xs font-semibold ${computedLeft < 0 ? 'text-rose-600' : 'text-slate-500'}`}>Remaining advance after allocation: {money(Math.abs(computedLeft))}</span><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={saving} onClick={() => void save()}>Allocate payment</Button></>}
    >
      {loading ? (
        <LoadingBlock />
      ) : pending.length === 0 ? (
        <EmptyState title="No pending invoices" message="This customer has no unpaid invoice to allocate the advance to." icon={<HandCoins className="h-5 w-5" />} />
      ) : (
        <>
          <div className="mb-3 flex justify-end"><Button variant="secondary" size="sm" onClick={auto}>Auto-allocate oldest first</Button></div>
          <div className="table-wrap rounded-xl border border-slate-200">
            <table className="table min-w-[620px]">
              <thead><tr><th>Invoice</th><th>Date</th><th className="text-right">Balance Due</th><th className="w-40">Allocate ₹</th></tr></thead>
              <tbody>
                {pending.map((inv) => (
                  <tr key={inv.id}>
                    <td className="font-semibold">{inv.invoiceNo}</td><td>{formatDate(inv.date)}</td><td className="text-right font-semibold text-amber-700">{money(inv.balanceDue)}</td>
                    <td><Input type="number" min="0" max={paiseToRupees(inv.balanceDue)} step="0.01" value={allocs[inv.id] || ''} placeholder="0.00" onChange={(e) => setAllocs((prev) => ({ ...prev, [inv.id]: e.target.value }))} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Modal>
  );
}
