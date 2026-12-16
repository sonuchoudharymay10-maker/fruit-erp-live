import { useMemo, useState } from 'react';
import { Eye, Plus, Search, Trash2, Truck } from 'lucide-react';
import clsx from 'clsx';
import { api, qs } from '../lib/api';
import { Badge, Button, Card, EmptyState, ErrorBox, Field, Input, LoadingBlock, Modal, PageHeader, Select, Textarea, useFetch, useToast } from '../components/ui';
import { UNIT_LABELS, UNITS, firstOfMonth, formatDate, money, num, paiseToRupees, rupeesToPaise, todayStr, errorMessage } from '../lib/format';
import { useAuth } from '../lib/auth';

type AnyRec = Record<string, any>;
interface PItem { key: string; productId: string; quantity: string; unit: string; weightKg: string; rate: string; rateUnit: string; }
const blankItem = (): PItem => ({ key: Math.random().toString(36).slice(2), productId: '', quantity: '1', unit: 'KG', weightKg: '1', rate: '', rateUnit: 'KG' });
const round3 = (n: number) => Math.round(n * 1000) / 1000;

function convFor(p: AnyRec | undefined, unit: string): number | null {
  if (!p) return null;
  if (unit === 'KG') return 1;
  const c = (p.unitConversions || []).find((x: AnyRec) => x.unit === unit && x.verified);
  return c ? num(c.kgPerUnit) : null;
}

export default function Purchases() {
  const { user } = useAuth();
  const { push } = useToast();
  const canEdit = ['OWNER', 'STOCK'].includes(user?.role || '');
  const [from, setFrom] = useState(firstOfMonth());
  const [to, setTo] = useState(todayStr());
  const [search, setSearch] = useState('');
  const [applied, setApplied] = useState('');
  const [tick, setTick] = useState(0);
  const listUrl = `/purchases${qs({ from, to, search: applied || undefined })}`;
  const { data, loading, error, reload } = useFetch<AnyRec[]>(listUrl, tick);
  const suppliersFetch = useFetch<AnyRec[]>('/suppliers?active=true');
  const productsFetch = useFetch<AnyRec[]>('/products?active=true');

  const [formOpen, setFormOpen] = useState(false);
  const [supplierId, setSupplierId] = useState('');
  const [supplierInvoiceNo, setSupplierInvoiceNo] = useState('');
  const [purchaseDate, setPurchaseDate] = useState(todayStr());
  const [items, setItems] = useState<PItem[]>([blankItem()]);
  const [transport, setTransport] = useState('');
  const [loadingCharges, setLoadingCharges] = useState('');
  const [unloadingCharges, setUnloadingCharges] = useState('');
  const [otherCharges, setOtherCharges] = useState('');
  const [paidAmount, setPaidAmount] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<'CASH' | 'UPI' | 'BANK' | 'CREDIT'>('CASH');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const [detailId, setDetailId] = useState<string | null>(null);
  const [detail, setDetail] = useState<AnyRec | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const suppliers = suppliersFetch.data || [];
  const products = productsFetch.data || [];
  const productMap = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);

  const resetForm = () => {
    setSupplierId(''); setSupplierInvoiceNo(''); setPurchaseDate(todayStr()); setItems([blankItem()]);
    setTransport(''); setLoadingCharges(''); setUnloadingCharges(''); setOtherCharges('');
    setPaidAmount(''); setPaymentMethod('CASH'); setNotes('');
  };
  const openForm = () => { resetForm(); setFormOpen(true); };

  const updateItem = (key: string, patch: Partial<PItem>) => setItems((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const chooseProduct = (row: PItem, productId: string) => {
    const p = productMap.get(productId);
    if (!p) return updateItem(row.key, { productId, rate: '' });
    const unit = p.purchaseUnit || 'KG';
    const conv = convFor(p, unit);
    const qty = row.quantity || '1';
    updateItem(row.key, {
      productId, unit, rateUnit: unit, rate: (num(p.defaultPurchaseRate) / 100).toFixed(2),
      weightKg: unit === 'KG' ? qty : conv ? String(round3((Number(qty) || 0) * conv)) : row.weightKg,
    });
  };
  const changeQty = (row: PItem, value: string) => {
    let weightKg = row.weightKg;
    if (row.unit === 'KG') weightKg = value;
    else { const conv = convFor(productMap.get(row.productId), row.unit); if (conv) weightKg = String(round3((Number(value) || 0) * conv)); }
    updateItem(row.key, { quantity: value, weightKg });
  };
  const changeUnit = (row: PItem, unit: string) => {
    const p = productMap.get(row.productId);
    const conv = convFor(p, unit);
    updateItem(row.key, { unit, rateUnit: unit, weightKg: unit === 'KG' ? row.quantity : conv ? String(round3((Number(row.quantity) || 0) * conv)) : '' });
  };

  const computed = useMemo(() => items.map((row) => {
    const qty = Number(row.quantity) || 0;
    const weight = row.unit === 'KG' ? qty : Number(row.weightKg) || 0;
    const rate = rupeesToPaise(row.rate);
    const basis = row.rateUnit === row.unit ? qty : weight;
    return { row, product: productMap.get(row.productId), weight, amount: Math.round(basis * rate) };
  }), [items, productMap]);
  const itemsSubtotal = computed.reduce((s, c) => s + c.amount, 0);
  const charges = [transport, loadingCharges, unloadingCharges, otherCharges].reduce((s, v) => s + Math.max(0, rupeesToPaise(v)), 0);
  const total = itemsSubtotal + charges;
  const paid = Math.max(0, rupeesToPaise(paidAmount));
  const outstanding = total - paid;

  const save = async () => {
    if (!supplierId) return push('Select a supplier.', 'error');
    const payloadItems: AnyRec[] = [];
    for (const c of computed) {
      if (!c.product) return push('Select a product on every row, or remove the empty row.', 'error');
      const quantity = Number(c.row.quantity);
      if (!(quantity > 0)) return push(`Enter quantity for ${c.product.fruitName}.`, 'error');
      if (!(c.weight > 0)) return push(`Enter weight in KG for ${c.product.fruitName}.`, 'error');
      if (rupeesToPaise(c.row.rate) <= 0) return push(`Enter purchase rate for ${c.product.fruitName}.`, 'error');
      payloadItems.push({ productId: c.product.id, quantity, unit: c.row.unit, weightKg: c.weight, rate: rupeesToPaise(c.row.rate), rateUnit: c.row.rateUnit });
    }
    if (payloadItems.length === 0) return push('Add at least one product.', 'error');
    if (paid > total) return push('Paid amount cannot exceed the total purchase cost.', 'error');
    if (paid > 0 && paymentMethod === 'CREDIT') return push('Choose Cash, UPI or Bank for a part payment.', 'error');
    setSaving(true);
    try {
      const created = await api.post<AnyRec>('/purchases', {
        supplierId, supplierInvoiceNo: supplierInvoiceNo.trim() || undefined, purchaseDate, items: payloadItems,
        transportCharges: Math.max(0, rupeesToPaise(transport)), loadingCharges: Math.max(0, rupeesToPaise(loadingCharges)),
        unloadingCharges: Math.max(0, rupeesToPaise(unloadingCharges)), otherCharges: Math.max(0, rupeesToPaise(otherCharges)),
        paidAmount: paid, paymentMethod: paid > 0 ? paymentMethod : 'CREDIT', notes: notes.trim() || undefined,
      });
      push(`Purchase ${created.purchaseNo} saved. Stock lots and landed costs were created.`);
      setFormOpen(false);
      resetForm();
      setTick((n) => n + 1);
      if (created.id) void openDetail(created.id);
    } catch (err) {
      push(errorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const openDetail = async (id: string) => {
    setDetailId(id); setDetail(null); setDetailLoading(true);
    try { setDetail(await api.get<AnyRec>(`/purchases/${id}`)); }
    catch (err) { push(errorMessage(err), 'error'); setDetailId(null); }
    finally { setDetailLoading(false); }
  };

  const rows = data || [];
  return (
    <div>
      <PageHeader title="Purchases" subtitle="Record supplier purchases. Transport, loading, unloading and other direct charges are allocated to items in proportion to purchase value." actions={canEdit && <Button onClick={openForm}><Plus className="h-4 w-4" /> New purchase</Button>} />

      <Card className="mb-4">
        <div className="grid grid-cols-1 gap-3 p-3 sm:grid-cols-2 lg:grid-cols-5 lg:items-end">
          <Field label="From"><Input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></Field>
          <Field label="To"><Input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></Field>
          <Field label="Search" className="lg:col-span-2">
            <div className="flex gap-2">
              <Input value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && setApplied(search.trim())} placeholder="Purchase no, bill no or supplier" />
              <Button variant="secondary" onClick={() => setApplied(search.trim())}><Search className="h-4 w-4" /></Button>
            </div>
          </Field>
          <Button variant="ghost" onClick={() => { setFrom(firstOfMonth()); setTo(todayStr()); setSearch(''); setApplied(''); }}>Reset filters</Button>
        </div>
      </Card>

      {error && !data && <ErrorBox message={error} onRetry={reload} />}
      <Card>
        {loading && !data ? <LoadingBlock /> : rows.length === 0 ? (
          <EmptyState title="No purchases found" message="Record a new purchase or change the date range." icon={<Truck className="h-5 w-5" />} />
        ) : (
          <div className="table-wrap">
            <table className="table min-w-[980px]">
              <thead><tr><th>Purchase</th><th>Supplier</th><th>Items</th><th className="text-right">Total Cost</th><th className="text-right">Paid</th><th className="text-right">Outstanding</th><th></th></tr></thead>
              <tbody>
                {rows.map((p) => (
                  <tr key={p.id} className="cursor-pointer" onClick={() => void openDetail(p.id)}>
                    <td><div className="font-bold text-slate-800">{p.purchaseNo}</div><div className="text-[11px] text-slate-400">{formatDate(p.purchaseDate)}{p.supplierInvoiceNo ? ` · Bill ${p.supplierInvoiceNo}` : ''}</div></td>
                    <td><div className="font-medium text-slate-800">{p.supplier?.name}</div><div className="text-[11px] text-slate-400">{p.supplier?.code} · {p.createdBy?.name || '—'}</div></td>
                    <td className="max-w-[260px] text-xs text-slate-500">{(p.items || []).map((it: AnyRec) => `${it.product?.fruitName}${it.product?.variety ? ` (${it.product.variety})` : ''} · ${num(it.weightKg).toFixed(2)} kg`).join(', ')}</td>
                    <td className="text-right font-semibold">{money(p.totalAmount)}</td>
                    <td className="text-right">{money(p.paidAmount)}</td>
                    <td className={`text-right font-semibold ${p.totalAmount - p.paidAmount > 0 ? 'text-amber-700' : 'text-slate-400'}`}>{money(p.totalAmount - p.paidAmount)}</td>
                    <td className="text-right"><Button variant="ghost" size="sm" onClick={(e) => { e.stopPropagation(); void openDetail(p.id); }}><Eye className="h-3.5 w-3.5" /> View</Button></td>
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
        title="New purchase"
        subtitle="Purchase items become new FIFO lots. Landed cost per KG = (item amount + share of direct charges) ÷ actual KG."
        size="xl"
        footer={<><Button variant="secondary" onClick={() => setFormOpen(false)}>Cancel</Button><Button loading={saving} onClick={() => void save()}>Save purchase</Button></>}
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Supplier" className="lg:col-span-2">
              <Select value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
                <option value="">Select supplier…</option>
                {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </Select>
            </Field>
            <Field label="Supplier invoice / bill no"><Input value={supplierInvoiceNo} onChange={(e) => setSupplierInvoiceNo(e.target.value)} placeholder="Optional" /></Field>
            <Field label="Purchase date"><Input type="date" value={purchaseDate} max={todayStr()} onChange={(e) => setPurchaseDate(e.target.value)} /></Field>
          </div>

          <div>
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-500">Items</span>
              <Button variant="secondary" size="sm" onClick={() => setItems((prev) => [...prev, blankItem()])}><Plus className="h-3.5 w-3.5" /> Add item</Button>
            </div>
            <div className="space-y-2.5">
              {computed.map(({ row, product, weight, amount }, idx) => (
                <div key={row.key} className="rounded-2xl border border-slate-200 bg-slate-50/40 p-3">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Item {idx + 1}</span>
                    <button onClick={() => setItems((prev) => prev.filter((r) => r.key !== row.key))} className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-rose-600 hover:bg-rose-50"><Trash2 className="h-3.5 w-3.5" /> Remove</button>
                  </div>
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 xl:grid-cols-8">
                    <label className="col-span-2 sm:col-span-4 xl:col-span-2">
                      <span className="label">Product</span>
                      <select className="input" value={row.productId} onChange={(e) => chooseProduct(row, e.target.value)}>
                        <option value="">Select product…</option>
                        {products.map((p) => <option key={p.id} value={p.id}>{p.fruitName}{p.variety ? ` - ${p.variety}` : ''}</option>)}
                      </select>
                      {product && <span className="mt-1 block text-[11px] text-slate-500">Current stock: {num(product.stockWeightKg).toFixed(2)} KG</span>}
                    </label>
                    <label className="block"><span className="label">Qty</span><Input type="number" min="0" step="0.001" value={row.quantity} onChange={(e) => changeQty(row, e.target.value)} /></label>
                    <label className="block"><span className="label">Unit</span>
                      <select className="input" value={row.unit} onChange={(e) => changeUnit(row, e.target.value)}>{UNITS.map((u) => <option key={u} value={u}>{UNIT_LABELS[u]}</option>)}</select>
                    </label>
                    <label className="block"><span className="label">Actual KG</span><Input type="number" min="0" step="0.001" value={row.weightKg} disabled={row.unit === 'KG'} onChange={(e) => updateItem(row.key, { weightKg: e.target.value })} className={row.unit === 'KG' ? 'bg-slate-100' : ''} /></label>
                    <label className="block"><span className="label">Rate ₹</span><Input type="number" min="0" step="0.01" value={row.rate} onChange={(e) => updateItem(row.key, { rate: e.target.value })} /></label>
                    <label className="block"><span className="label">Rate per</span>
                      <select className="input" value={row.rateUnit} onChange={(e) => updateItem(row.key, { rateUnit: e.target.value })}>{UNITS.map((u) => <option key={u} value={u}>{UNIT_LABELS[u]}</option>)}</select>
                    </label>
                    <div className="col-span-2 flex items-end justify-between sm:col-span-4 xl:col-span-1 xl:flex-col xl:items-end xl:justify-end">
                      <span className="text-[11px] text-slate-500">Line amount</span>
                      <span className="text-sm font-bold text-slate-900">{money(amount)}</span>
                    </div>
                  </div>
                  {row.unit !== 'KG' && product && !convFor(product, row.unit) && <p className="mt-1.5 text-[11px] text-amber-700">No verified conversion for {UNIT_LABELS[row.unit]}. Enter the actual weight in KG.</p>}
                  <div className="mt-1 text-right text-[10px] text-slate-400">Weight used for costing: {weight.toFixed(3)} KG</div>
                </div>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div>
              <div className="label">Direct purchase charges ₹</div>
              <div className="grid grid-cols-2 gap-2.5">
                <Field label="Transport"><Input type="number" min="0" step="0.01" value={transport} placeholder="0.00" onChange={(e) => setTransport(e.target.value)} /></Field>
                <Field label="Loading"><Input type="number" min="0" step="0.01" value={loadingCharges} placeholder="0.00" onChange={(e) => setLoadingCharges(e.target.value)} /></Field>
                <Field label="Unloading"><Input type="number" min="0" step="0.01" value={unloadingCharges} placeholder="0.00" onChange={(e) => setUnloadingCharges(e.target.value)} /></Field>
                <Field label="Other charges"><Input type="number" min="0" step="0.01" value={otherCharges} placeholder="0.00" onChange={(e) => setOtherCharges(e.target.value)} /></Field>
              </div>
              <p className="mt-1 text-[11px] text-slate-500">These charges increase inventory cost and are not posted as operating expenses again.</p>
            </div>
            <div className="space-y-2.5">
              <div className="grid grid-cols-2 gap-2.5">
                <Field label="Paid now ₹"><Input type="number" min="0" step="0.01" value={paidAmount} placeholder="0.00" onChange={(e) => setPaidAmount(e.target.value)} /></Field>
                <Field label="Payment method">
                  <Select value={paid > 0 ? paymentMethod : 'CREDIT'} onChange={(e) => setPaymentMethod(e.target.value as 'CASH' | 'UPI' | 'BANK' | 'CREDIT')}>
                    <option value="CREDIT">Credit (pay later)</option><option value="CASH">Cash</option><option value="UPI">UPI</option><option value="BANK">Bank Transfer</option>
                  </Select>
                </Field>
              </div>
              <div className="rounded-xl bg-slate-50 p-3 text-sm">
                <div className="flex justify-between py-0.5"><span className="text-slate-500">Items subtotal</span><span>{money(itemsSubtotal)}</span></div>
                <div className="flex justify-between py-0.5"><span className="text-slate-500">Direct charges</span><span>{money(charges)}</span></div>
                <div className="mt-1 flex justify-between border-t border-slate-200 pt-1.5 font-bold text-slate-900"><span>Total purchase cost</span><span>{money(total)}</span></div>
                <div className="flex justify-between py-0.5"><span className="text-slate-500">Paid now</span><span>{money(paid)}</span></div>
                <div className={clsx('mt-1 flex justify-between rounded-lg px-2.5 py-1.5 font-bold', outstanding < 0 ? 'bg-rose-50 text-rose-700' : outstanding > 0 ? 'bg-amber-50 text-amber-800' : 'bg-emerald-50 text-emerald-800')}>
                  <span>{outstanding < 0 ? 'Overpaid' : 'Credit / payable'}</span><span>{money(Math.abs(outstanding))}</span>
                </div>
              </div>
            </div>
          </div>
          <Field label="Notes (optional)"><Textarea value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
        </div>
      </Modal>

      <Modal open={Boolean(detailId)} onClose={() => { setDetailId(null); setDetail(null); }} title={detail ? `Purchase ${detail.purchaseNo}` : 'Purchase details'} subtitle={detail ? `${formatDate(detail.purchaseDate)} · ${detail.supplier?.name}` : ''} size="xl" footer={<Button variant="secondary" onClick={() => { setDetailId(null); setDetail(null); }}>Close</Button>}>
        {detailLoading && <LoadingBlock />}
        {detail && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/60 p-3.5 text-sm">
              <div>
                <div className="font-bold text-slate-900">{detail.supplier?.name} <span className="text-xs font-normal text-slate-400">({detail.supplier?.code})</span></div>
                <div className="text-xs text-slate-500">Supplier bill: {detail.supplierInvoiceNo || '—'} · Recorded by {detail.createdBy?.name || '—'}</div>
                {detail.notes && <div className="mt-1 max-w-lg text-xs text-slate-500">Notes: {detail.notes}</div>}
              </div>
              <div className="text-right">
                <div className="text-xs text-slate-500">Total cost</div>
                <div className="text-xl font-extrabold text-brand-900">{money(detail.totalAmount)}</div>
                <div className="mt-1 text-xs">Paid {money(detail.paidAmount)} · <span className={num(detail.totalAmount) - num(detail.paidAmount) > 0 ? 'font-semibold text-amber-700' : 'text-emerald-700'}>{num(detail.totalAmount) - num(detail.paidAmount) > 0 ? `Outstanding ${money(num(detail.totalAmount) - num(detail.paidAmount))}` : 'Fully paid'}</span></div>
              </div>
            </div>

            <div className="table-wrap rounded-xl border border-slate-200">
              <table className="table min-w-[900px]">
                <thead><tr><th>Item</th><th>Lot</th><th className="text-right">Qty</th><th className="text-right">Weight KG</th><th className="text-right">Rate</th><th className="text-right">Amount</th><th className="text-right">Charge Share</th><th className="text-right">Landed Cost</th><th className="text-right">Cost / KG</th></tr></thead>
                <tbody>
                  {(detail.items || []).map((it: AnyRec) => (
                    <tr key={it.id}>
                      <td className="font-semibold text-slate-800">{it.product?.fruitName}{it.product?.variety ? ` - ${it.product.variety}` : ''}</td>
                      <td><div className="font-mono text-[11px] text-slate-500">{it.lot?.lotNo || '—'}</div><div className="text-[10px] text-slate-400">Remaining {num(it.lot?.remainingWeightKg).toFixed(3)} KG</div></td>
                      <td className="text-right">{num(it.quantity).toFixed(3).replace(/\.?0+$/, '')} {UNIT_LABELS[it.unit]}</td>
                      <td className="text-right">{num(it.weightKg).toFixed(3)}</td>
                      <td className="text-right whitespace-nowrap">{money(it.rate)}/{UNIT_LABELS[it.rateUnit]}</td>
                      <td className="text-right">{money(it.amount)}</td>
                      <td className="text-right">{money(it.allocatedCharges)}</td>
                      <td className="text-right font-semibold">{money(it.landedCost)}</td>
                      <td className="text-right">{money(num(it.costPerKg))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex flex-col gap-4 sm:flex-row sm:justify-between">
              <div className="text-xs text-slate-500">
                <div className="mb-1 font-bold uppercase tracking-wider text-slate-400">Payments</div>
                {(detail.payments || []).length === 0 && <div>No payment recorded yet. Outstanding is shown as supplier payable.</div>}
                {(detail.payments || []).map((p: AnyRec) => (
                  <div key={p.id || p.payment?.id} className="flex flex-wrap gap-x-2"><span className="font-mono">{p.payment?.paymentNo}</span><span>{p.payment?.method}</span><span>{p.payment?.date ? formatDate(p.payment.date) : ''}</span><span className="font-semibold text-slate-700">{money(p.amount)}</span></div>
                ))}
              </div>
              <div className="w-full space-y-1 text-sm sm:w-72">
                <Row label="Items subtotal" value={money(detail.subtotal)} />
                <Row label="Transport" value={money(detail.transportCharges)} />
                <Row label="Loading" value={money(detail.loadingCharges)} />
                <Row label="Unloading" value={money(detail.unloadingCharges)} />
                <Row label="Other charges" value={money(detail.otherCharges)} />
                <div className="flex justify-between border-t border-slate-200 pt-2 text-base font-extrabold text-brand-900"><span>Total purchase cost</span><span>{money(detail.totalAmount)}</span></div>
              </div>
            </div>
            <div><Badge tone="slate">FIFO inventory lots were created from these items</Badge></div>
          </div>
        )}
      </Modal>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return <div className="flex justify-between text-slate-600"><span>{label}</span><span className="font-semibold text-slate-800">{value}</span></div>;
}
