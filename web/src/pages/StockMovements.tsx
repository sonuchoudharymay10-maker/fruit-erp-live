import { useState } from 'react';
import { ArrowLeftRight, Search } from 'lucide-react';
import { qs } from '../lib/api';
import { Badge, Button, Card, EmptyState, ErrorBox, Field, Input, LoadingBlock, PageHeader, Select, useFetch } from '../components/ui';
import { MOVEMENT_LABELS, UNIT_LABELS, firstOfMonth, formatDate, money, num, todayStr } from '../lib/format';

type AnyRec = Record<string, any>;

const TONES: Record<string, 'green' | 'blue' | 'amber' | 'red' | 'violet' | 'slate'> = {
  PURCHASE_IN: 'green', SALE_OUT: 'blue', SALE_RETURN_IN: 'amber', WASTAGE_OUT: 'red',
  ADJUSTMENT_IN: 'violet', ADJUSTMENT_OUT: 'violet', SALE_CANCEL_IN: 'green',
};

export default function StockMovements() {
  const [from, setFrom] = useState(firstOfMonth());
  const [to, setTo] = useState(todayStr());
  const [productId, setProductId] = useState('');
  const [type, setType] = useState('');
  const [search, setSearch] = useState('');
  const [applied, setApplied] = useState('');
  const [tick, setTick] = useState(0);
  const productsFetch = useFetch<AnyRec[]>('/products?active=all');
  const { data, loading, error, reload } = useFetch<AnyRec[]>(`/inventory/movements${qs({ from, to, productId: productId || undefined, type: type || undefined, search: applied || undefined })}`, tick);
  const rows = data || [];

  const totals = rows.reduce((acc, m) => {
    const w = num(m.weightKg);
    if (m.type === 'PURCHASE_IN' || m.type === 'SALE_RETURN_IN' || m.type === 'ADJUSTMENT_IN' || m.type === 'SALE_CANCEL_IN') acc.inKg += w;
    else acc.outKg += w;
    acc.cost += num(m.costImpact);
    return acc;
  }, { inKg: 0, outKg: 0, cost: 0 });

  return (
    <div>
      <PageHeader title="Stock Movements" subtitle="Complete lot-level stock ledger: every purchase in, sale out, sales return in, wastage, cancellation and adjustment is recorded with weight and cost impact." />

      <Card className="mb-4">
        <div className="grid grid-cols-1 gap-3 p-3 sm:grid-cols-2 lg:grid-cols-6 lg:items-end">
          <Field label="From"><Input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></Field>
          <Field label="To"><Input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></Field>
          <Field label="Product">
            <Select value={productId} onChange={(e) => setProductId(e.target.value)}>
              <option value="">All products</option>
              {(productsFetch.data || []).map((p) => <option key={p.id} value={p.id}>{p.fruitName}{p.variety ? ` - ${p.variety}` : ''}</option>)}
            </Select>
          </Field>
          <Field label="Movement type">
            <Select value={type} onChange={(e) => setType(e.target.value)}>
              <option value="">All types</option>
              {Object.entries(MOVEMENT_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </Select>
          </Field>
          <Field label="Search" className="lg:col-span-2">
            <div className="flex gap-2">
              <Input value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && setApplied(search.trim())} placeholder="Reference no, reason, lot or product" />
              <Button variant="secondary" onClick={() => setApplied(search.trim())}><Search className="h-4 w-4" /></Button>
            </div>
          </Field>
          <div className="lg:col-span-6"><Button variant="ghost" size="sm" onClick={() => { setFrom(firstOfMonth()); setTo(todayStr()); setProductId(''); setType(''); setSearch(''); setApplied(''); setTick((n) => n + 1); }}>Reset filters</Button></div>
        </div>
      </Card>

      {rows.length > 0 && (
        <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Box label="Total IN" value={`${totals.inKg.toFixed(3)} KG`} tone="text-emerald-700" />
          <Box label="Total OUT" value={`${totals.outKg.toFixed(3)} KG`} tone="text-rose-600" />
          <Box label="Net cost impact" value={money(totals.cost)} tone="text-slate-900" />
        </div>
      )}

      {error && !data && <ErrorBox message={error} onRetry={reload} />}
      <Card>
        {loading && !data ? <LoadingBlock /> : rows.length === 0 ? (
          <EmptyState title="No stock movements" message="Change the period or filters. Purchases, sales, returns and wastage create movements automatically." icon={<ArrowLeftRight className="h-5 w-5" />} />
        ) : (
          <div className="table-wrap">
            <table className="table min-w-[1120px]">
              <thead><tr><th>Date / Ref</th><th>Product</th><th>Lot</th><th>Type</th><th className="text-right">Qty</th><th className="text-right">Weight KG</th><th className="text-right">Cost Impact</th><th>Reference</th><th>Reason / Notes</th><th>User</th></tr></thead>
              <tbody>
                {rows.map((m) => {
                  const inbound = ['PURCHASE_IN', 'SALE_RETURN_IN', 'ADJUSTMENT_IN', 'SALE_CANCEL_IN'].includes(m.type);
                  return (
                    <tr key={m.id}>
                      <td><div className="font-mono text-xs font-semibold text-slate-700">{m.movementNo}</div><div className="text-[11px] text-slate-400">{formatDate(m.date)}</div></td>
                      <td><div className="font-medium text-slate-800">{m.product?.fruitName}{m.product?.variety ? ` - ${m.product.variety}` : ''}</div><div className="text-[11px] text-slate-400">{m.product?.code}</div></td>
                      <td className="font-mono text-[11px] text-slate-500">{m.lot?.lotNo || '—'}</td>
                      <td><Badge tone={TONES[m.type] || 'slate'}>{MOVEMENT_LABELS[m.type] || m.type}</Badge></td>
                      <td className="text-right whitespace-nowrap">{num(m.quantity).toFixed(3).replace(/\.?0+$/, '')} {UNIT_LABELS[m.unit] || m.unit}</td>
                      <td className={`text-right font-semibold ${inbound ? 'text-emerald-700' : 'text-rose-600'}`}>{inbound ? '+' : '−'}{num(m.weightKg).toFixed(3)}</td>
                      <td className="text-right">{m.costImpact ? money(m.costImpact) : '—'}</td>
                      <td className="text-xs">{m.referenceNo || '—'}</td>
                      <td className="max-w-[260px] text-xs text-slate-500">{m.reason || '—'}{m.notes ? <div className="text-[11px] text-slate-400">{m.notes}</div> : null}</td>
                      <td className="text-xs">{m.user?.name || '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

function Box({ label, value, tone }: { label: string; value: string; tone: string }) {
  return <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">{label}</div><div className={`mt-1 text-xl font-extrabold ${tone}`}>{value}</div></div>;
}
