import { useEffect, useState } from 'react';
import { HandCoins, PlusCircle, Truck } from 'lucide-react';
import { api, qs } from '../lib/api';
import { Badge, Button, Card, EmptyState, ErrorBox, Field, Input, LoadingBlock, Modal, PageHeader, Select, Textarea, useFetch, useToast } from '../components/ui';
import { errorMessage, firstOfMonth, formatDate, money, num, paiseToRupees, rupeesToPaise, todayStr } from '../lib/format';

type AnyRec = Record<string, any>;

export default function SupplierPayments() {
  const { push } = useToast();
  const [from, setFrom] = useState(firstOfMonth());
  const [to, setTo] = useState(todayStr());
  const [tick, setTick] = useState(0);
  const suppliersFetch = useFetch<AnyRec[]>('/suppliers?active=true');
  const paymentsFetch = useFetch<AnyRec[]>(`/supplier-payments${qs({ from, to })}`, tick);
  const suppliers = suppliersFetch.data || [];

  const [supplierId, setSupplierId] = useState('');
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

  const selectedSupplier = suppliers.find((s) => s.id === supplierId);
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
      const detail = await api.get<AnyRec>(`/suppliers/${id}`);
      setPending((detail.pendingPurchases || []).map((p: AnyRec) => ({ ...p, outstanding: num(p.totalAmount) - num(p.paidAmount) })));
    } catch (err) {
      push(errorMessage(err), 'error');
    } finally {
      setPendingLoading(false);
    }
  };

  useEffect(() => {
    if (supplierId) void loadPending(supplierId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supplierId]);

  const autoAllocate = () => {
    let left = amountPaise;
    const next: Record<string, string> = {};
    for (const p of [...pending].sort((a, b) => String(a.purchaseDate).localeCompare(String(b.purchaseDate)))) {
      if (left <= 0) break;
      const take = Math.min(left, p.outstanding);
      next[p.id] = paiseToRupees(take);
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
    if (!supplierId) return push('Select a supplier.', 'error');
    if (amountPaise <= 0) return push('Enter the amount paid.', 'error');
    if (allocatedPaise > amountPaise) return push('Allocated amount cannot exceed the amount paid.', 'error');
    const allocations = Object.entries(allocs).map(([purchaseId, v]) => ({ purchaseId, amount: Math.max(0, rupeesToPaise(v)) })).filter((a) => a.amount > 0);
    for (const a of allocations) {
      const p = pending.find((x) => x.id === a.purchaseId);
      if (p && a.amount > p.outstanding) return push(`Allocation for ${p.purchaseNo} exceeds its outstanding amount.`, 'error');
    }
    setSaving(true);
    try {
      const payment = await api.post<AnyRec>('/supplier-payments', {
        supplierId, date, amount: amountPaise, method, reference: reference.trim(), notes: notes.trim(), allocations,
      });
      push(`Payment ${payment.paymentNo} saved. ${unappliedPaise > 0 ? `${money(unappliedPaise)} kept as advance with supplier.` : ''}`);
      resetForm();
      setTick((n) => n + 1);
      await loadPending(supplierId);
      suppliersFetch.reload();
    } catch (err) {
      push(errorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const payments = paymentsFetch.data || [];
  const totalPaid = payments.reduce((s, p) => s + num(p.amount), 0);
  const totalUnapplied = payments.reduce((s, p) => s + num(p.unappliedAmount), 0);

  return (
    <div>
      <PageHeader title="Supplier Payments" subtitle="Record payments to suppliers against purchases. Unallocated money is kept as an advance with the supplier." />

      <Card className="mb-5" title="New supplier payment" subtitle="Select a supplier, enter the amount paid, then allocate it to outstanding purchases or leave it as an advance.">
        <div className="space-y-4 p-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
            <Field label="Supplier" className="lg:col-span-2">
              <Select value={supplierId} onChange={(e) => { setSupplierId(e.target.value); setAllocs({}); }}>
                <option value="">Select supplier…</option>
                {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}{s.mobile ? ` (${s.mobile})` : ''}</option>)}
              </Select>
              {selectedSupplier && (
                <div className="mt-1.5 text-[11px]">
                  {selectedSupplier.payable > 0 && <span className="font-semibold text-rose-600">Payable {money(selectedSupplier.payable)}</span>}
                  {selectedSupplier.advance > 0 && <span className="font-semibold text-emerald-600">Existing advance {money(selectedSupplier.advance)}</span>}
                  {selectedSupplier.payable === 0 && selectedSupplier.advance === 0 && <span className="text-slate-500">Nothing pending</span>}
                </div>
              )}
            </Field>
            <Field label="Payment date"><Input type="date" value={date} max={todayStr()} onChange={(e) => setDate(e.target.value)} /></Field>
            <Field label="Amount paid ₹"><Input type="number" min="0" step="0.01" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" /></Field>
            <Field label="Method">
              <Select value={method} onChange={(e) => setMethod(e.target.value as 'CASH' | 'UPI' | 'BANK')}>
                <option value="CASH">Cash</option><option value="UPI">UPI</option><option value="BANK">Bank Transfer</option>
              </Select>
            </Field>
            <Field label="Transaction reference"><Input value={reference} onChange={(e) => setReference(e.target.value)} placeholder="UTR / cheque no (optional)" /></Field>
          </div>

          {supplierId && (
            <div>
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">Outstanding purchases</h3>
                <div className="flex items-center gap-2">
                  <Button variant="secondary" size="sm" onClick={autoAllocate} disabled={pending.length === 0 || amountPaise <= 0}>Auto-allocate oldest first</Button>
                  <Button variant="ghost" size="sm" onClick={() => setAllocs({})}>Clear allocation</Button>
                </div>
              </div>
              {pendingLoading ? <LoadingBlock label="Loading purchases…" /> : pending.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-300 px-4 py-5 text-center text-sm text-slate-500">No outstanding purchases. The full amount will be saved as an advance.</div>
              ) : (
                <div className="table-wrap rounded-xl border border-slate-200">
                  <table className="table min-w-[760px]">
                    <thead><tr><th>Purchase</th><th>Date</th><th className="text-right">Purchase Total</th><th className="text-right">Already Paid</th><th className="text-right">Outstanding</th><th className="w-44">Allocate ₹</th></tr></thead>
                    <tbody>
                      {pending.map((p) => (
                        <tr key={p.id}>
                          <td className="font-semibold text-slate-800">{p.purchaseNo}{p.supplierInvoiceNo ? <div className="text-[11px] font-normal text-slate-400">Bill: {p.supplierInvoiceNo}</div> : null}</td>
                          <td>{formatDate(p.purchaseDate)}</td>
                          <td className="text-right">{money(p.totalAmount)}</td>
                          <td className="text-right">{money(p.paidAmount)}</td>
                          <td className="text-right font-semibold text-amber-700">{money(p.outstanding)}</td>
                          <td><Input type="number" min="0" max={paiseToRupees(p.outstanding)} step="0.01" inputMode="decimal" value={allocs[p.id] || ''} placeholder="0.00" onChange={(e) => setAllocs((prev) => ({ ...prev, [p.id]: e.target.value }))} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 lg:grid-cols-[1fr_320px]">
            <Field label="Notes (optional)"><Textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Cheque details, bank name, remarks…" /></Field>
            <div className="rounded-xl bg-slate-50 p-3.5 text-sm">
              <div className="flex justify-between py-0.5"><span className="text-slate-500">Amount paid</span><span className="font-semibold">{money(amountPaise)}</span></div>
              <div className="flex justify-between py-0.5"><span className="text-slate-500">Allocated to purchases</span><span className="font-semibold">{money(allocatedPaise)}</span></div>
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
        subtitle={`${payments.length} payments · paid ${money(totalPaid)} · unapplied advances ${money(totalUnapplied)}`}
        actions={
          <div className="flex flex-wrap items-end gap-2">
            <Input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} className="w-auto" />
            <span className="pb-2 text-xs text-slate-400">to</span>
            <Input type="date" value={to} min={from} max={todayStr()} onChange={(e) => setTo(e.target.value)} className="w-auto" />
          </div>
        }
      >
        {paymentsFetch.error && !paymentsFetch.data && <div className="p-4"><ErrorBox message={paymentsFetch.error} onRetry={paymentsFetch.reload} /></div>}
        {paymentsFetch.loading && !paymentsFetch.data ? <LoadingBlock /> : payments.length === 0 ? (
          <EmptyState title="No supplier payments in this period" message="Record a payment above or change the date range." icon={<Truck className="h-5 w-5" />} />
        ) : (
          <div className="table-wrap">
            <table className="table min-w-[980px]">
              <thead><tr><th>Payment</th><th>Supplier</th><th>Method</th><th>Reference</th><th className="text-right">Amount</th><th className="text-right">Applied</th><th className="text-right">Advance</th><th>Allocated to</th><th></th></tr></thead>
              <tbody>
                {payments.map((p) => {
                  const allocations = (p.allocations || []).map((a: AnyRec) => `${a.purchase?.purchaseNo} (${money(a.amount)})`);
                  return (
                    <tr key={p.id}>
                      <td><div className="font-semibold text-slate-800">{p.paymentNo}</div><div className="text-[11px] text-slate-400">{formatDate(p.date)} · {p.createdBy?.name || '—'}</div></td>
                      <td>{p.supplier?.name}<div className="text-[11px] text-slate-400">{p.supplier?.code}</div></td>
                      <td><Badge tone={p.method === 'CASH' ? 'green' : p.method === 'UPI' ? 'blue' : 'violet'}>{p.method}</Badge>{p.source === 'PURCHASE' && <div className="mt-1 text-[10px] text-slate-400">At purchase</div>}</td>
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
          onDone={(msg) => { setAllocatePayment(null); push(msg); setTick((n) => n + 1); if (supplierId === allocatePayment.supplierId) void loadPending(supplierId); suppliersFetch.reload(); }}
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
        const detail = await api.get<AnyRec>(`/suppliers/${payment.supplierId}`);
        setPending((detail.pendingPurchases || []).map((p: AnyRec) => ({ ...p, outstanding: num(p.totalAmount) - num(p.paidAmount) })).filter((p: AnyRec) => p.outstanding > 0));
      } catch (err) {
        push(errorMessage(err), 'error');
      } finally {
        setLoading(false);
      }
    })();
  }, [payment.supplierId, push]);

  const maxAdvance = num(payment.unappliedAmount);
  const allocated = Object.values(allocs).reduce((s, v) => s + Math.max(0, rupeesToPaise(v)), 0);
  const left = maxAdvance - allocated;

  const auto = () => {
    let remaining = maxAdvance;
    const next: Record<string, string> = {};
    for (const p of [...pending].sort((a, b) => String(a.purchaseDate).localeCompare(String(b.purchaseDate)))) {
      if (remaining <= 0) break;
      const take = Math.min(remaining, p.outstanding);
      next[p.id] = paiseToRupees(take);
      remaining -= take;
    }
    setAllocs(next);
  };

  const save = async () => {
    if (allocated <= 0) return push('Enter an allocation amount.', 'error');
    if (allocated > maxAdvance) return push('Allocation exceeds the unapplied advance.', 'error');
    const allocations = Object.entries(allocs).map(([purchaseId, v]) => ({ purchaseId, amount: rupeesToPaise(v) })).filter((a) => a.amount > 0);
    for (const a of allocations) {
      const p = pending.find((x) => x.id === a.purchaseId);
      if (p && a.amount > p.outstanding) return push(`Allocation for ${p.purchaseNo} exceeds its outstanding amount.`, 'error');
    }
    setSaving(true);
    try {
      await api.post(`/supplier-payments/${payment.id}/allocate`, { allocations });
      onDone(`Advance allocated to ${allocations.length} purchase(s).`);
    } catch (err) {
      push(errorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={`Allocate advance ${payment.paymentNo}`}
      subtitle={`${payment.supplier?.name} · unapplied ${money(payment.unappliedAmount)}`}
      size="lg"
      footer={<><span className={`mr-auto text-xs font-semibold ${left < 0 ? 'text-rose-600' : 'text-slate-500'}`}>Remaining advance after allocation: {money(Math.abs(left))}</span><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={saving} onClick={() => void save()}>Allocate payment</Button></>}
    >
      {loading ? <LoadingBlock /> : pending.length === 0 ? (
        <EmptyState title="No outstanding purchases" message="This supplier has no unpaid purchase to allocate the advance to." icon={<HandCoins className="h-5 w-5" />} />
      ) : (
        <>
          <div className="mb-3 flex justify-end"><Button variant="secondary" size="sm" onClick={auto}>Auto-allocate oldest first</Button></div>
          <div className="table-wrap rounded-xl border border-slate-200">
            <table className="table min-w-[620px]">
              <thead><tr><th>Purchase</th><th>Date</th><th className="text-right">Outstanding</th><th className="w-40">Allocate ₹</th></tr></thead>
              <tbody>
                {pending.map((p) => (
                  <tr key={p.id}>
                    <td className="font-semibold">{p.purchaseNo}</td><td>{formatDate(p.purchaseDate)}</td><td className="text-right font-semibold text-amber-700">{money(p.outstanding)}</td>
                    <td><Input type="number" min="0" max={paiseToRupees(p.outstanding)} step="0.01" value={allocs[p.id] || ''} placeholder="0.00" onChange={(e) => setAllocs((prev) => ({ ...prev, [p.id]: e.target.value }))} /></td>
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
