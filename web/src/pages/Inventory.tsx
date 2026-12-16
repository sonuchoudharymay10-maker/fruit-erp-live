import { useEffect, useState } from 'react';
import { Check, ClipboardCheck, Layers, Plus, Search, X } from 'lucide-react';
import { api, qs } from '../lib/api';
import { Badge, Button, Card, EmptyState, ErrorBox, Field, Input, LoadingBlock, Modal, PageHeader, SectionTabs, StatusBadge, Textarea, useFetch, useToast } from '../components/ui';
import { formatDate, formatDateTime, errorMessage, money, num, todayStr } from '../lib/format';
import { useAuth } from '../lib/auth';

type AnyRec = Record<string, any>;
type Tab = 'stock' | 'lots' | 'adjustments';

export default function Inventory() {
  const { user } = useAuth();
  const { push } = useToast();
  const canRequest = ['OWNER', 'STOCK'].includes(user?.role || '');
  const isOwner = user?.role === 'OWNER';
  const [tab, setTab] = useState<Tab>('stock');
  const [search, setSearch] = useState('');
  const [applied, setApplied] = useState('');
  const [showExhausted, setShowExhausted] = useState(false);
  const [tick, setTick] = useState(0);

  const invFetch = useFetch<{ products: AnyRec[]; totals: AnyRec }>(`/inventory${qs({ search: applied || undefined })}`, tick);
  const lotsFetch = useFetch<AnyRec[]>(`/inventory/lots${qs({ search: applied || undefined, ...(showExhausted ? { status: 'all' } : { onlyAvailable: 'true' }) })}`, tick);
  const adjFetch = useFetch<AnyRec[]>('/inventory/adjustments', tick);

  const [reqOpen, setReqOpen] = useState(false);
  const [lotId, setLotId] = useState('');
  const [counted, setCounted] = useState('');
  const [reason, setReason] = useState('');
  const [date, setDate] = useState(todayStr());
  const [saving, setSaving] = useState(false);
  const [review, setReview] = useState<{ adj: AnyRec; action: 'approve' | 'reject' } | null>(null);
  const [note, setNote] = useState('');
  const [reviewing, setReviewing] = useState(false);

  const reloadAll = () => setTick((n) => n + 1);
  const products = invFetch.data?.products || [];
  const totals = invFetch.data?.totals;
  const lots = lotsFetch.data || [];
  const availableLots = lots.filter((l) => num(l.remainingWeightKg) > 0 && l.status === 'ACTIVE');
  const adjustments = adjFetch.data || [];
  const selectedLot = availableLots.find((l) => l.id === lotId);

  useEffect(() => {
    if (counted === '' && selectedLot && reqOpen) setCounted(num(selectedLot.remainingWeightKg).toFixed(3));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lotId]);

  const submitRequest = async () => {
    if (!lotId) return push('Select an inventory lot.', 'error');
    const countedNum = Number(counted);
    if (counted === '' || !(countedNum >= 0)) return push('Enter the counted weight in KG.', 'error');
    if (reason.trim().length < 2) return push('Enter a reason for the adjustment.', 'error');
    setSaving(true);
    try {
      const adj = await api.post<AnyRec>('/inventory/adjustments', { lotId, countedWeightKg: countedNum, reason: reason.trim(), date });
      push(`Adjustment ${adj.adjustmentNo} requested. It needs Owner approval before stock changes.`);
      setReqOpen(false); setLotId(''); setCounted(''); setReason(''); setDate(todayStr());
      reloadAll();
    } catch (err) {
      push(errorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const submitReview = async () => {
    if (!review) return;
    if (review.action === 'reject' && !note.trim()) return push('Enter a reason for rejection.', 'error');
    setReviewing(true);
    try {
      await api.post(`/inventory/adjustments/${review.adj.id}/${review.action}`, { note: note.trim() });
      push(`Adjustment ${review.adj.adjustmentNo} ${review.action === 'approve' ? 'approved and applied to stock.' : 'rejected.'}`);
      setReview(null); setNote('');
      reloadAll();
    } catch (err) {
      push(errorMessage(err), 'error');
    } finally {
      setReviewing(false);
    }
  };

  return (
    <div>
      <PageHeader
        title="Inventory"
        subtitle="Live stock by product, FIFO lots and physical-count adjustments. Stock never goes negative. Adjustment requests change stock only after Owner approval."
        actions={canRequest && <Button onClick={() => { setLotId(''); setCounted(''); setReason(''); setDate(todayStr()); setReqOpen(true); }}><Plus className="h-4 w-4" /> Request stock adjustment</Button>}
      />

      {totals && (
        <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat label="Total stock" value={`${num(totals.stockWeightKg).toFixed(2)} KG`} />
          <Stat label="Stock value (FIFO cost)" value={money(totals.stockValue)} />
          <Stat label="Low stock products" value={`${totals.lowStockCount} of ${totals.productCount}`} tone={totals.lowStockCount > 0 ? 'text-rose-600' : 'text-emerald-700'} />
          <Stat label="Pending adjustments" value={String(adjustments.filter((a) => a.status === 'PENDING').length)} tone={adjustments.some((a) => a.status === 'PENDING') ? 'text-amber-700' : 'text-slate-800'} />
        </div>
      )}

      <Card className="mb-4">
        <div className="flex flex-wrap items-end gap-3 p-3">
          <label className="block min-w-[220px] flex-1">
            <span className="label">Search</span>
            <div className="flex gap-2">
              <Input value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && setApplied(search.trim())} placeholder="Product, lot no, purchase or supplier" />
              <Button variant="secondary" onClick={() => setApplied(search.trim())}><Search className="h-4 w-4" /></Button>
            </div>
          </label>
          {tab === 'lots' && (
            <label className="flex items-center gap-2 pb-2 text-xs font-medium text-slate-600"><input type="checkbox" checked={showExhausted} onChange={(e) => setShowExhausted(e.target.checked)} className="h-4 w-4 rounded border-slate-300" /> Show exhausted lots</label>
          )}
          <Button variant="ghost" onClick={() => { setSearch(''); setApplied(''); }}>Clear</Button>
        </div>
      </Card>

      <div className="mb-3">
        <SectionTabs tabs={[{ value: 'stock', label: 'Stock summary', count: products.length }, { value: 'lots', label: 'FIFO lots', count: lots.length }, { value: 'adjustments', label: 'Stock adjustments', count: adjustments.length }]} value={tab} onChange={setTab} />
      </div>

      {tab === 'stock' && (
        <Card>
          {invFetch.error && !invFetch.data && <div className="p-4"><ErrorBox message={invFetch.error} onRetry={invFetch.reload} /></div>}
          {invFetch.loading && !invFetch.data ? <LoadingBlock /> : products.length === 0 ? <EmptyState title="No stock records" message="Add products and record purchases to build stock." icon={<Layers className="h-5 w-5" />} /> : (
            <div className="table-wrap">
              <table className="table min-w-[900px]">
                <thead><tr><th>Product</th><th className="text-right">Current Stock KG</th><th className="text-right">Min Stock KG</th><th className="text-right">Avg Cost / KG</th><th className="text-right">Stock Value</th><th>Status</th></tr></thead>
                <tbody>
                  {products.map((p) => (
                    <tr key={p.productId || p.id}>
                      <td><div className="font-semibold text-slate-800">{p.fruitName}{p.variety ? ` - ${p.variety}` : ''}</div><div className="text-[11px] text-slate-400">{p.code}</div></td>
                      <td className={`text-right font-semibold ${p.lowStock ? 'text-rose-600' : 'text-slate-800'}`}>{num(p.stockWeightKg).toFixed(3)}</td>
                      <td className="text-right">{num(p.thresholdKg ?? p.minStockKg).toFixed(3)}</td>
                      <td className="text-right">{num(p.stockWeightKg) > 0 ? money(Math.round((num(p.stockValue) / num(p.stockWeightKg)) * 100) / 100) : '—'}</td>
                      <td className="text-right font-semibold">{money(p.stockValue)}</td>
                      <td>{p.lowStock ? <Badge tone="red">Low stock</Badge> : <Badge tone="green">OK</Badge>}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot><tr className="bg-slate-50 font-bold"><td>Total</td><td className="text-right">{num(totals?.stockWeightKg).toFixed(3)} KG</td><td></td><td></td><td className="text-right">{money(totals?.stockValue)}</td><td></td></tr></tfoot>
              </table>
            </div>
          )}
        </Card>
      )}

      {tab === 'lots' && (
        <Card>
          {lotsFetch.error && !lotsFetch.data && <div className="p-4"><ErrorBox message={lotsFetch.error} onRetry={lotsFetch.reload} /></div>}
          {lotsFetch.loading && !lotsFetch.data ? <LoadingBlock /> : lots.length === 0 ? <EmptyState title="No lots found" message="Purchase entries create FIFO lots. Try clearing the search or show exhausted lots." icon={<Layers className="h-5 w-5" />} /> : (
            <div className="table-wrap">
              <table className="table min-w-[1100px]">
                <thead><tr><th>Lot No</th><th>Product</th><th>Purchase / Supplier</th><th>Purchase Date</th><th className="text-right">Original KG</th><th className="text-right">Remaining KG</th><th className="text-right">Cost / KG</th><th className="text-right">Remaining Cost</th><th>Status</th></tr></thead>
                <tbody>
                  {lots.map((l) => (
                    <tr key={l.id}>
                      <td className="font-mono text-xs font-bold text-slate-700">{l.lotNo}</td>
                      <td><div className="font-semibold text-slate-800">{l.product?.fruitName}{l.product?.variety ? ` - ${l.product.variety}` : ''}</div><div className="text-[11px] text-slate-400">{l.product?.code}</div></td>
                      <td><div className="text-xs font-medium text-slate-700">{l.purchase?.purchaseNo || '—'}</div><div className="text-[11px] text-slate-400">{l.supplier?.name || '—'}{l.purchase?.supplierInvoiceNo ? ` · Bill ${l.purchase.supplierInvoiceNo}` : ''}</div></td>
                      <td className="whitespace-nowrap">{formatDate(l.purchaseDate)}</td>
                      <td className="text-right">{num(l.originalWeightKg).toFixed(3)}</td>
                      <td className={`text-right font-semibold ${num(l.remainingWeightKg) <= 0 ? 'text-slate-400' : 'text-slate-800'}`}>{num(l.remainingWeightKg).toFixed(3)}</td>
                      <td className="text-right">{money(num(l.costPerKg))}</td>
                      <td className="text-right font-semibold">{money(l.remainingCost)}</td>
                      <td><Badge tone={l.status === 'ACTIVE' ? 'green' : 'slate'}>{l.status === 'ACTIVE' ? 'Active' : 'Exhausted'}</Badge></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="border-t border-slate-100 px-4 py-2.5 text-[11px] text-slate-500">FIFO: the oldest active lot (by purchase date, then creation order) is consumed first. Sales, wastage and approved adjustments reduce the lot balance.</div>
        </Card>
      )}

      {tab === 'adjustments' && (
        <Card>
          {adjFetch.error && !adjFetch.data && <div className="p-4"><ErrorBox message={adjFetch.error} onRetry={adjFetch.reload} /></div>}
          {adjFetch.loading && !adjFetch.data ? <LoadingBlock /> : adjustments.length === 0 ? <EmptyState title="No stock adjustments" message="Physical count differences can be requested here. Only the Owner can approve or reject them." icon={<ClipboardCheck className="h-5 w-5" />} /> : (
            <div className="table-wrap">
              <table className="table min-w-[1150px]">
                <thead><tr><th>Adjustment</th><th>Product / Lot</th><th className="text-right">System KG</th><th className="text-right">Counted KG</th><th className="text-right">Difference KG</th><th className="text-right">Cost Impact</th><th>Reason</th><th>Status</th><th>Requested / Reviewed</th><th></th></tr></thead>
                <tbody>
                  {adjustments.map((a) => (
                    <tr key={a.id}>
                      <td><div className="font-semibold text-slate-800">{a.adjustmentNo}</div><div className="text-[11px] text-slate-400">{formatDate(a.date)}</div></td>
                      <td><div className="font-medium text-slate-800">{a.product?.fruitName}{a.product?.variety ? ` - ${a.product.variety}` : ''}</div><div className="font-mono text-[11px] text-slate-400">{a.lot?.lotNo}</div></td>
                      <td className="text-right">{num(a.systemWeightKg).toFixed(3)}</td>
                      <td className="text-right">{num(a.countedWeightKg).toFixed(3)}</td>
                      <td className={`text-right font-semibold ${num(a.differenceKg) < 0 ? 'text-rose-600' : num(a.differenceKg) > 0 ? 'text-emerald-700' : 'text-slate-500'}`}>{num(a.differenceKg) > 0 ? '+' : ''}{num(a.differenceKg).toFixed(3)}</td>
                      <td className="text-right">{a.status === 'APPROVED' ? money(a.costImpact) : <span className="text-slate-400">Est. {money(a.costImpact)}</span>}</td>
                      <td className="max-w-[220px] text-xs">{a.reason}{a.reviewNote ? <div className="text-[11px] text-slate-400">Note: {a.reviewNote}</div> : null}</td>
                      <td><StatusBadge status={a.status} /></td>
                      <td className="text-[11px] text-slate-500"><div>{a.requestedBy?.name || '—'}</div>{a.approvedBy && <div>{a.approvedBy.name} · {a.approvedAt ? formatDateTime(a.approvedAt) : ''}</div>}</td>
                      <td className="text-right whitespace-nowrap">
                        {isOwner && a.status === 'PENDING' && (
                          <>
                            <Button variant="ghost" size="sm" onClick={() => { setReview({ adj: a, action: 'approve' }); setNote(''); }}><Check className="h-3.5 w-3.5 text-emerald-600" /> Approve</Button>
                            <Button variant="ghost" size="sm" onClick={() => { setReview({ adj: a, action: 'reject' }); setNote(''); }}><X className="h-3.5 w-3.5 text-rose-600" /> Reject</Button>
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
      )}

      <Modal
        open={reqOpen}
        onClose={() => setReqOpen(false)}
        title="Request stock adjustment"
        subtitle="This creates a PENDING request. Stock and cost change only after the Owner approves it."
        footer={<><Button variant="secondary" onClick={() => setReqOpen(false)}>Cancel</Button><Button loading={saving} onClick={() => void submitRequest()}>Submit request</Button></>}
      >
        <div className="space-y-3">
          <Field label="Inventory lot">
            <select className="input" value={lotId} onChange={(e) => { setLotId(e.target.value); const l = availableLots.find((x) => x.id === e.target.value); setCounted(l ? num(l.remainingWeightKg).toFixed(3) : ''); }}>
              <option value="">Select lot…</option>
              {availableLots.map((l) => <option key={l.id} value={l.id}>{l.lotNo} · {l.product?.fruitName}{l.product?.variety ? ` - ${l.product.variety}` : ''} · system {num(l.remainingWeightKg).toFixed(3)} KG</option>)}
            </select>
          </Field>
          {selectedLot && <div className="rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-600">System weight: <strong>{num(selectedLot.remainingWeightKg).toFixed(3)} KG</strong> · cost per KG {money(num(selectedLot.costPerKg))} · purchase {selectedLot.purchase?.purchaseNo || '—'}</div>}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Counted weight KG"><Input type="number" min="0" step="0.001" value={counted} onChange={(e) => setCounted(e.target.value)} /></Field>
            <Field label="Adjustment date"><Input type="date" value={date} max={todayStr()} onChange={(e) => setDate(e.target.value)} /></Field>
          </div>
          <Field label="Reason"><Textarea value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Example: physical count short by 2.5 KG due to handling loss" /></Field>
          <p className="text-[11px] leading-relaxed text-slate-500">If counted weight is lower, the difference is removed from this lot at its FIFO cost. If higher, the difference is added at the lot's cost per KG. Only the Owner can approve or reject the request.</p>
        </div>
      </Modal>

      <Modal
        open={Boolean(review)}
        onClose={() => setReview(null)}
        title={review ? `${review.action === 'approve' ? 'Approve' : 'Reject'} ${review.adj.adjustmentNo}` : ''}
        subtitle={review ? `${review.adj.product?.fruitName || ''} · lot ${review.adj.lot?.lotNo || ''} · system ${num(review.adj.systemWeightKg).toFixed(3)} KG → counted ${num(review.adj.countedWeightKg).toFixed(3)} KG` : ''}
        size="sm"
        footer={<><Button variant="secondary" onClick={() => setReview(null)}>Cancel</Button><Button variant={review?.action === 'reject' ? 'danger' : 'primary'} loading={reviewing} onClick={() => void submitReview()}>{review?.action === 'approve' ? 'Approve & apply to stock' : 'Reject request'}</Button></>}
      >
        <Field label={review?.action === 'approve' ? 'Review note (optional)' : 'Rejection reason'} hint={review?.action === 'approve' ? 'When approved, the lot is re-locked and the difference is applied against its current weight.' : 'Required for audit.'}>
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </Modal>
    </div>
  );
}

function Stat({ label, value, tone = 'text-slate-900' }: { label: string; value: string; tone?: string }) {
  return <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">{label}</div><div className={`mt-1 text-xl font-extrabold ${tone}`}>{value}</div></div>;
}
