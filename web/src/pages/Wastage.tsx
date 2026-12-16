import { useMemo, useState } from 'react';
import { Plus, Search, Trash2 } from 'lucide-react';
import { api, qs } from '../lib/api';
import { Badge, Button, Card, EmptyState, ErrorBox, Field, Input, LoadingBlock, Modal, PageHeader, Select, Textarea, useFetch, useToast } from '../components/ui';
import { WASTAGE_LABELS, WASTAGE_REASONS, errorMessage, firstOfMonth, formatDate, money, num, todayStr } from '../lib/format';
import { useAuth } from '../lib/auth';

type AnyRec = Record<string, any>;

export default function Wastage() {
  const { user } = useAuth();
  const { push } = useToast();
  const canCreate = ['OWNER', 'STOCK'].includes(user?.role || '');
  const [from, setFrom] = useState(firstOfMonth());
  const [to, setTo] = useState(todayStr());
  const [productId, setProductId] = useState('');
  const [tick, setTick] = useState(0);
  const { data, loading, error, reload } = useFetch<{ items: AnyRec[]; summary: AnyRec }>(`/wastage${qs({ from, to, productId: productId || undefined })}`, tick);
  const lotsFetch = useFetch<AnyRec[]>('/inventory/lots?onlyAvailable=true');

  const [open, setOpen] = useState(false);
  const [formProduct, setFormProduct] = useState('');
  const [lotId, setLotId] = useState('');
  const [weightKg, setWeightKg] = useState('');
  const [reason, setReason] = useState('ROTTEN');
  const [date, setDate] = useState(todayStr());
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const lots = lotsFetch.data || [];
  const formProducts = useMemo(() => {
    const map = new Map<string, AnyRec>();
    for (const l of lots) if (l.product) map.set(l.productId, l.product);
    return [...map.values()];
  }, [lots]);
  const filterProducts = formProducts;
  const lotsForProduct = lots.filter((l) => l.productId === formProduct);
  const selectedLot = lots.find((l) => l.id === lotId);

  const openForm = () => { setFormProduct(''); setLotId(''); setWeightKg(''); setReason('ROTTEN'); setDate(todayStr()); setNotes(''); setOpen(true); };

  const save = async () => {
    if (!formProduct) return push('Select a product.', 'error');
    if (!lotId) return push('Select the inventory lot to deduct from.', 'error');
    const w = Number(weightKg);
    if (!(w > 0)) return push('Enter wasted weight in KG.', 'error');
    if (selectedLot && w > num(selectedLot.remainingWeightKg) + 0.0005) return push(`Lot ${selectedLot.lotNo} has only ${num(selectedLot.remainingWeightKg).toFixed(3)} KG remaining.`, 'error');
    setSaving(true);
    try {
      const wRec = await api.post<AnyRec>('/wastage', { productId: formProduct, lotId, weightKg: w, reason, date, notes: notes.trim() });
      push(`Wastage ${wRec.wastageNo || ''} recorded for ${money(wRec.cost)} cost.`);
      setOpen(false);
      setTick((n) => n + 1);
      lotsFetch.reload();
    } catch (err) {
      push(errorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const items = data?.items || [];
  const summary = data?.summary;
  return (
    <div>
      <PageHeader title="Wastage" subtitle="Record rotten, damaged or spoiled fruit. Wastage reduces stock from a specific FIFO lot at its actual cost and is deducted from profit." actions={canCreate && <Button onClick={openForm}><Plus className="h-4 w-4" /> Record wastage</Button>} />

      {summary && (
        <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat label="Wastage cost (selected range)" value={money(summary.rangeCost)} tone="text-rose-600" />
          <Stat label="Weight (selected range)" value={`${num(summary.rangeWeightKg).toFixed(3)} KG`} />
          <Stat label="Today" value={`${money(summary.todayCost)} · ${num(summary.todayWeightKg).toFixed(2)} KG`} />
          <Stat label="This month" value={`${money(summary.monthCost)} · ${num(summary.monthWeightKg).toFixed(2)} KG`} tone="text-amber-700" />
        </div>
      )}

      <Card className="mb-4">
        <div className="flex flex-wrap items-end gap-3 p-3">
          <Field label="From"><Input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></Field>
          <Field label="To"><Input type="date" value={to} min={from} max={todayStr()} onChange={(e) => setTo(e.target.value)} /></Field>
          <Field label="Product" className="min-w-[200px]">
            <Select value={productId} onChange={(e) => setProductId(e.target.value)}>
              <option value="">All products</option>
              {filterProducts.map((p) => <option key={p.id} value={p.id}>{p.fruitName}{p.variety ? ` - ${p.variety}` : ''}</option>)}
            </Select>
          </Field>
          <Button variant="ghost" onClick={() => { setFrom(firstOfMonth()); setTo(todayStr()); setProductId(''); }}>Reset</Button>
        </div>
      </Card>

      {error && !data && <ErrorBox message={error} onRetry={reload} />}
      <Card>
        {loading && !data ? <LoadingBlock /> : items.length === 0 ? (
          <EmptyState title="No wastage recorded" message="No wastage entries in this period. Record wastage to reduce stock and track losses." icon={<Trash2 className="h-5 w-5" />} />
        ) : (
          <div className="table-wrap">
            <table className="table min-w-[960px]">
              <thead><tr><th>Wastage No</th><th>Date</th><th>Product / Lot</th><th className="text-right">Weight KG</th><th>Reason</th><th className="text-right">Cost Lost</th><th>Notes</th><th>Recorded By</th></tr></thead>
              <tbody>
                {items.map((w) => (
                  <tr key={w.id}>
                    <td className="font-mono text-xs font-semibold text-slate-700">{w.wastageNo}</td>
                    <td className="whitespace-nowrap">{formatDate(w.date)}</td>
                    <td><div className="font-medium text-slate-800">{w.product?.fruitName}{w.product?.variety ? ` - ${w.product.variety}` : ''}</div><div className="font-mono text-[11px] text-slate-400">{w.lot?.lotNo || '—'}</div></td>
                    <td className="text-right font-semibold text-rose-600">{num(w.weightKg).toFixed(3)}</td>
                    <td><Badge tone="amber">{WASTAGE_LABELS[w.reason] || w.reason}</Badge></td>
                    <td className="text-right font-semibold">{money(w.cost)}</td>
                    <td className="max-w-[220px] text-xs text-slate-500">{w.notes || '—'}</td>
                    <td className="text-xs">{w.createdBy?.name || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal open={open} onClose={() => setOpen(false)} title="Record wastage" subtitle="Wastage is taken from the selected lot at that lot's actual FIFO cost per KG." footer={<><Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button><Button loading={saving} onClick={() => void save()}>Record wastage</Button></>}>
        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Product">
              <Select value={formProduct} onChange={(e) => { setFormProduct(e.target.value); setLotId(''); }}>
                <option value="">Select product…</option>
                {formProducts.map((p) => <option key={p.id} value={p.id}>{p.fruitName}{p.variety ? ` - ${p.variety}` : ''}</option>)}
              </Select>
            </Field>
            <Field label="Inventory lot">
              <Select value={lotId} onChange={(e) => setLotId(e.target.value)} disabled={!formProduct}>
                <option value="">{formProduct ? 'Select lot…' : 'Select product first'}</option>
                {lotsForProduct.map((l) => <option key={l.id} value={l.id}>{l.lotNo} · {num(l.remainingWeightKg).toFixed(3)} KG · {money(num(l.costPerKg))}/KG</option>)}
              </Select>
            </Field>
            <Field label="Wasted weight KG" hint={selectedLot ? `Available in lot: ${num(selectedLot.remainingWeightKg).toFixed(3)} KG` : undefined}>
              <Input type="number" min="0" step="0.001" value={weightKg} onChange={(e) => setWeightKg(e.target.value)} placeholder="0.000" />
            </Field>
            <Field label="Date"><Input type="date" value={date} max={todayStr()} onChange={(e) => setDate(e.target.value)} /></Field>
            <Field label="Reason" className="sm:col-span-2">
              <Select value={reason} onChange={(e) => setReason(e.target.value)}>{WASTAGE_REASONS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}</Select>
            </Field>
            <Field label="Notes (optional)" className="sm:col-span-2"><Textarea value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
          </div>
          {selectedLot && Number(weightKg) > 0 && (
            <div className="rounded-xl bg-rose-50 px-3 py-2 text-xs text-rose-800">Estimated cost lost: <strong>{money(Math.round(Number(weightKg) * num(selectedLot.costPerKg)))}</strong> (calculated exactly when saved)</div>
          )}
          <p className="text-[11px] leading-relaxed text-slate-500">Wastage reduces stock and inventory value. It is shown separately in Profit &amp; Loss, and does not create a supplier or customer ledger entry.</p>
        </div>
      </Modal>
    </div>
  );
}

function Stat({ label, value, tone = 'text-slate-900' }: { label: string; value: string; tone?: string }) {
  return <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">{label}</div><div className={`mt-1 text-lg font-extrabold ${tone}`}>{value}</div></div>;
}
