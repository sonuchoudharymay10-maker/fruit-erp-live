import { useMemo, useState } from 'react';
import { Package, Pencil, Plus, Search } from 'lucide-react';
import { api, qs } from '../lib/api';
import { Badge, Button, Card, EmptyState, ErrorBox, Field, Input, LoadingBlock, Modal, PageHeader, useFetch, useToast } from '../components/ui';
import { UNIT_LABELS, UNITS, errorMessage, money, num, paiseToRupees, rupeesToPaise } from '../lib/format';
import { useAuth } from '../lib/auth';
import { useSync } from '../lib/sync';

type AnyRec = Record<string, any>;
interface RateRow { unit: string; rate: string; }
interface ConvRow { unit: string; kgPerUnit: string; verified: boolean; note: string; }
interface ProductForm {
  fruitName: string; variety: string; category: string; purchaseUnit: string; sellingUnit: string;
  defaultPurchaseRate: string; defaultSellingRate: string; minStockKg: string; active: boolean;
  unitRates: RateRow[]; unitConversions: ConvRow[];
}
const emptyForm: ProductForm = {
  fruitName: '', variety: '', category: 'Fruit', purchaseUnit: 'KG', sellingUnit: 'KG',
  defaultPurchaseRate: '', defaultSellingRate: '', minStockKg: '', active: true, unitRates: [], unitConversions: [],
};

export default function Products() {
  const { user } = useAuth();
  const { push } = useToast();
  const { refreshOfflineCache } = useSync();
  const canEdit = ['OWNER', 'STOCK'].includes(user?.role || '');
  const [search, setSearch] = useState('');
  const [applied, setApplied] = useState('');
  const [tick, setTick] = useState(0);
  const [activeFilter, setActiveFilter] = useState('all');
  const { data, loading, error, reload } = useFetch<AnyRec[]>(`/products${qs({ search: applied || undefined, active: activeFilter })}`, tick);

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<AnyRec | null>(null);
  const [form, setForm] = useState<ProductForm>(emptyForm);
  const [saving, setSaving] = useState(false);

  const openCreate = () => { setEditing(null); setForm(emptyForm); setFormOpen(true); };
  const openEdit = (p: AnyRec) => {
    setEditing(p);
    setForm({
      fruitName: p.fruitName || '', variety: p.variety || '', category: p.category || 'Fruit', purchaseUnit: p.purchaseUnit || 'KG', sellingUnit: p.sellingUnit || 'KG',
      defaultPurchaseRate: paiseToRupees(p.defaultPurchaseRate), defaultSellingRate: paiseToRupees(p.defaultSellingRate), minStockKg: String(num(p.minStockKg)), active: p.active,
      unitRates: (p.unitRates || []).map((r: AnyRec) => ({ unit: r.unit, rate: paiseToRupees(r.rate) })),
      unitConversions: (p.unitConversions || []).map((c: AnyRec) => ({ unit: c.unit, kgPerUnit: String(num(c.kgPerUnit)), verified: Boolean(c.verified), note: c.note || '' })),
    });
    setFormOpen(true);
  };

  const save = async () => {
    if (form.fruitName.trim().length < 2) return push('Fruit name is required.', 'error');
    const rateUnits = form.unitRates.filter((r) => r.rate !== '' && Number(r.rate) >= 0);
    if (new Set(rateUnits.map((r) => r.unit)).size !== rateUnits.length) return push('Each unit can have only one selling rate.', 'error');
    const convs = form.unitConversions.filter((c) => c.kgPerUnit !== '' && Number(c.kgPerUnit) > 0);
    if (convs.some((c) => c.unit === 'KG')) return push('KG is the base unit. Do not add a conversion rule for KG.', 'error');
    if (new Set(convs.map((c) => c.unit)).size !== convs.length) return push('Each unit can have only one conversion rule.', 'error');
    setSaving(true);
    try {
      const payload = {
        fruitName: form.fruitName.trim(), variety: form.variety.trim(), category: form.category.trim() || 'Fruit',
        purchaseUnit: form.purchaseUnit, sellingUnit: form.sellingUnit,
        defaultPurchaseRate: Math.max(0, rupeesToPaise(form.defaultPurchaseRate)),
        defaultSellingRate: Math.max(0, rupeesToPaise(form.defaultSellingRate)),
        minStockKg: Math.max(0, Number(form.minStockKg) || 0), active: form.active,
        unitRates: rateUnits.map((r) => ({ unit: r.unit, rate: rupeesToPaise(r.rate) })),
        unitConversions: convs.map((c) => ({ unit: c.unit, kgPerUnit: Number(c.kgPerUnit), verified: c.verified, note: c.note.trim() })),
      };
      if (editing) {
        await api.patch(`/products/${editing.id}`, payload);
        push('Product updated.');
      } else {
        await api.post('/products', payload);
        push('Product added.');
      }
      setFormOpen(false);
      reload();
      setTick((n) => n + 1);
      void refreshOfflineCache();
    } catch (err) {
      push(errorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const rows = data || [];
  const stats = useMemo(() => ({ total: rows.length, low: rows.filter((p) => p.lowStock).length, inactive: rows.filter((p) => !p.active).length }), [rows]);

  return (
    <div>
      <PageHeader title="Products" subtitle="Fruit products, units, selling rates, package weight conversions and minimum stock thresholds. Stock quantity is always kept in KG." actions={canEdit && <Button onClick={openCreate}><Plus className="h-4 w-4" /> Add product</Button>} />

      <Card className="mb-4">
        <div className="flex flex-wrap items-end gap-3 p-3">
          <label className="block min-w-[220px] flex-1">
            <span className="label">Search products</span>
            <div className="flex gap-2">
              <Input value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && setApplied(search.trim())} placeholder="Name, variety, code or category" />
              <Button variant="secondary" onClick={() => setApplied(search.trim())}><Search className="h-4 w-4" /></Button>
            </div>
          </label>
          <Field label="Status">
            <select className="input" value={activeFilter} onChange={(e) => setActiveFilter(e.target.value)}>
              <option value="all">All products</option><option value="true">Active only</option><option value="false">Inactive only</option>
            </select>
          </Field>
          <Button variant="ghost" onClick={() => { setSearch(''); setApplied(''); setActiveFilter('all'); }}>Reset</Button>
          <div className="ml-auto flex gap-2 pb-2 text-xs text-slate-500"><span>{stats.total} products</span><span className="text-amber-700">{stats.low} low stock</span><span>{stats.inactive} inactive</span></div>
        </div>
      </Card>

      {error && !data && <ErrorBox message={error} onRetry={reload} />}
      <Card>
        {loading && !data ? <LoadingBlock /> : rows.length === 0 ? (
          <EmptyState title="No products found" message="Add a product or change the filters." icon={<Package className="h-5 w-5" />} />
        ) : (
          <div className="table-wrap">
            <table className="table min-w-[1050px]">
              <thead><tr><th>Code</th><th>Product</th><th>Purchase / Selling Unit</th><th className="text-right">Purchase Rate</th><th className="text-right">Selling Rate</th><th className="text-right">Stock KG</th><th className="text-right">Stock Value</th><th className="text-right">Min Stock KG</th><th>Status</th><th></th></tr></thead>
              <tbody>
                {rows.map((p) => (
                  <tr key={p.id}>
                    <td className="font-mono text-xs font-semibold text-slate-500">{p.code}</td>
                    <td>
                      <div className="font-semibold text-slate-800">{p.fruitName}{p.variety ? ` - ${p.variety}` : ''}</div>
                      <div className="text-[11px] text-slate-400">{p.category}{p.lowStock && <span className="ml-1.5 font-semibold text-rose-600">Low stock</span>}</div>
                    </td>
                    <td>{UNIT_LABELS[p.purchaseUnit]} / {UNIT_LABELS[p.sellingUnit]}</td>
                    <td className="text-right">{money(p.defaultPurchaseRate)}</td>
                    <td className="text-right font-semibold">{money(p.defaultSellingRate)}<span className="text-[10px] font-normal text-slate-400">/{UNIT_LABELS[p.sellingUnit]}</span>
                      {(p.unitRates || []).length > 0 && <div className="text-[10px] text-slate-400">{(p.unitRates || []).map((r: AnyRec) => `${UNIT_LABELS[r.unit]} ${money(r.rate)}`).join(' · ')}</div>}
                    </td>
                    <td className={`text-right font-semibold ${p.lowStock ? 'text-rose-600' : 'text-slate-800'}`}>{num(p.stockWeightKg).toFixed(2)}</td>
                    <td className="text-right">{money(p.stockValue)}</td>
                    <td className="text-right">{num(p.minStockKg).toFixed(2)}</td>
                    <td><Badge tone={p.active ? 'green' : 'slate'}>{p.active ? 'Active' : 'Inactive'}</Badge></td>
                    <td className="text-right">{canEdit && <Button variant="ghost" size="sm" onClick={() => openEdit(p)}><Pencil className="h-3.5 w-3.5" /> Edit</Button>}</td>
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
        title={editing ? `Edit ${editing.fruitName}${editing.variety ? ` - ${editing.variety}` : ''}` : 'Add product'}
        subtitle="Stock is tracked in KG through FIFO lots. Unit rates are used for quick billing. Package conversions without verified weight are not used automatically."
        size="lg"
        footer={<><Button variant="secondary" onClick={() => setFormOpen(false)}>Cancel</Button><Button loading={saving} onClick={() => void save()}>{editing ? 'Save changes' : 'Add product'}</Button></>}
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <Field label="Fruit name"><Input value={form.fruitName} onChange={(e) => setForm({ ...form, fruitName: e.target.value })} placeholder="Apple, Mango, Banana…" /></Field>
            <Field label="Variety / grade"><Input value={form.variety} onChange={(e) => setForm({ ...form, variety: e.target.value })} placeholder="Shimla, Kesar, Robusta…" /></Field>
            <Field label="Category"><Input value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} /></Field>
            <Field label="Purchase unit"><select className="input" value={form.purchaseUnit} onChange={(e) => setForm({ ...form, purchaseUnit: e.target.value })}>{UNITS.map((u) => <option key={u} value={u}>{UNIT_LABELS[u]}</option>)}</select></Field>
            <Field label="Selling unit"><select className="input" value={form.sellingUnit} onChange={(e) => setForm({ ...form, sellingUnit: e.target.value })}>{UNITS.map((u) => <option key={u} value={u}>{UNIT_LABELS[u]}</option>)}</select></Field>
            <Field label="Minimum stock KG (low-stock alert)"><Input type="number" min="0" step="0.001" value={form.minStockKg} onChange={(e) => setForm({ ...form, minStockKg: e.target.value })} placeholder="0" /></Field>
            <Field label="Default purchase rate ₹"><Input type="number" min="0" step="0.01" value={form.defaultPurchaseRate} onChange={(e) => setForm({ ...form, defaultPurchaseRate: e.target.value })} /></Field>
            <Field label="Default selling rate ₹" hint={`Per ${UNIT_LABELS[form.sellingUnit] || form.sellingUnit}`}><Input type="number" min="0" step="0.01" value={form.defaultSellingRate} onChange={(e) => setForm({ ...form, defaultSellingRate: e.target.value })} /></Field>
            <Field label="Status">
              <select className="input" value={form.active ? 'true' : 'false'} onChange={(e) => setForm({ ...form, active: e.target.value === 'true' })}><option value="true">Active</option><option value="false">Inactive (hidden from billing)</option></select>
            </Field>
          </div>

          <div className="rounded-xl border border-slate-200 p-3">
            <div className="mb-2 flex items-center justify-between"><div><div className="text-xs font-bold uppercase tracking-wider text-slate-500">Selling rates for other units</div><div className="text-[11px] text-slate-400">Optional. Used when the billing unit is changed, for example Box or Peti.</div></div><Button variant="secondary" size="sm" onClick={() => setForm({ ...form, unitRates: [...form.unitRates, { unit: 'BOX', rate: '' }] })}><Plus className="h-3.5 w-3.5" /> Add rate</Button></div>
            <div className="space-y-2">
              {form.unitRates.map((r, i) => (
                <div key={i} className="flex items-end gap-2">
                  <label className="block w-32"><span className="label">Unit</span><select className="input" value={r.unit} onChange={(e) => setForm({ ...form, unitRates: form.unitRates.map((x, j) => (j === i ? { ...x, unit: e.target.value } : x)) })}>{UNITS.map((u) => <option key={u} value={u}>{UNIT_LABELS[u]}</option>)}</select></label>
                  <label className="block flex-1"><span className="label">Rate ₹ per unit</span><Input type="number" min="0" step="0.01" value={r.rate} onChange={(e) => setForm({ ...form, unitRates: form.unitRates.map((x, j) => (j === i ? { ...x, rate: e.target.value } : x)) })} /></label>
                  <button onClick={() => setForm({ ...form, unitRates: form.unitRates.filter((_, j) => j !== i) })} className="mb-1 rounded-lg px-2.5 py-2 text-xs font-semibold text-rose-600 hover:bg-rose-50">Remove</button>
                </div>
              ))}
              {form.unitRates.length === 0 && <div className="text-[11px] text-slate-400">No separate unit rates. Only the default selling rate applies.</div>}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 p-3">
            <div className="mb-2 flex items-center justify-between"><div><div className="text-xs font-bold uppercase tracking-wider text-slate-500">Package weight conversions</div><div className="text-[11px] text-slate-400">Actual KG per BOX / PETI / PIECE. Mark “Verified” only after weighing; only verified conversions auto-fill weight.</div></div><Button variant="secondary" size="sm" onClick={() => setForm({ ...form, unitConversions: [...form.unitConversions, { unit: 'BOX', kgPerUnit: '', verified: false, note: '' }] })}><Plus className="h-3.5 w-3.5" /> Add conversion</Button></div>
            <div className="space-y-2">
              {form.unitConversions.map((c, i) => (
                <div key={i} className="grid grid-cols-2 items-end gap-2 sm:grid-cols-12">
                  <label className="col-span-1 block sm:col-span-2"><span className="label">Unit</span><select className="input" value={c.unit} onChange={(e) => setForm({ ...form, unitConversions: form.unitConversions.map((x, j) => (j === i ? { ...x, unit: e.target.value } : x)) })}>{UNITS.filter((u) => u !== 'KG').map((u) => <option key={u} value={u}>{UNIT_LABELS[u]}</option>)}</select></label>
                  <label className="col-span-1 block sm:col-span-3"><span className="label">KG per unit</span><Input type="number" min="0" step="0.001" value={c.kgPerUnit} onChange={(e) => setForm({ ...form, unitConversions: form.unitConversions.map((x, j) => (j === i ? { ...x, kgPerUnit: e.target.value } : x)) })} /></label>
                  <label className="col-span-1 block sm:col-span-3"><span className="label">Note</span><Input value={c.note} onChange={(e) => setForm({ ...form, unitConversions: form.unitConversions.map((x, j) => (j === i ? { ...x, note: e.target.value } : x)) })} placeholder="Optional" /></label>
                  <label className="col-span-1 flex items-center gap-1.5 pb-2 text-xs font-medium text-slate-600 sm:col-span-2"><input type="checkbox" checked={c.verified} onChange={(e) => setForm({ ...form, unitConversions: form.unitConversions.map((x, j) => (j === i ? { ...x, verified: e.target.checked } : x)) })} className="h-4 w-4 rounded border-slate-300" /> Verified</label>
                  <button onClick={() => setForm({ ...form, unitConversions: form.unitConversions.filter((_, j) => j !== i) })} className="col-span-2 rounded-lg px-2.5 py-2 text-xs font-semibold text-rose-600 hover:bg-rose-50 sm:col-span-2">Remove</button>
                </div>
              ))}
              {form.unitConversions.length === 0 && <div className="text-[11px] text-slate-400">No conversions. When billing in BOX / PETI / PIECE, staff must enter the actual weight.</div>}
            </div>
          </div>
        </div>
      </Modal>
    </div>
  );
}
