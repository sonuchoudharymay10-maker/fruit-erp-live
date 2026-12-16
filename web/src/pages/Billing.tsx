import { useEffect, useMemo, useState } from 'react';
import { CloudOff, Plus, Save, Trash2, Wifi } from 'lucide-react';
import clsx from 'clsx';
import { api, ApiError } from '../lib/api';
import { getCached, setCached } from '../lib/db';
import { useFetch, Button, Card, Field, Input, Modal, PageHeader, Spinner, Textarea, useToast } from '../components/ui';
import InvoiceView from '../components/InvoiceView';
import { newClientTxnId, useSync } from '../lib/sync';
import { UNIT_LABELS, UNITS, dateOffset, errorMessage, formatDate, money, num, paiseToRupees, rupeesToPaise, todayStr } from '../lib/format';

interface BillCustomer {
  id: string;
  name: string;
  code: string;
  mobile: string;
  balance: number;
  creditLimit: number;
  advance: number;
}
interface BillProduct {
  id: string;
  fruitName: string;
  variety: string;
  code: string;
  sellingUnit: string;
  defaultSellingRate: number;
  stockWeightKg: number;
  lowStock: boolean;
  unitRates: { unit: string; rate: number }[];
  unitConversions: { unit: string; kgPerUnit: number | string; verified: boolean }[];
}
interface BillRow {
  key: string;
  productId: string;
  quantity: string;
  unit: string;
  weightKg: string;
  rate: string;
  rateUnit: string;
  discount: string;
}

function blankRow(): BillRow {
  return { key: Math.random().toString(36).slice(2), productId: '', quantity: '1', unit: 'KG', weightKg: '1', rate: '', rateUnit: 'KG', discount: '' };
}
function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}
function rateFor(p: BillProduct, unit: string): number {
  const found = p.unitRates?.find((r) => r.unit === unit);
  if (found) return found.rate;
  if (unit === p.sellingUnit) return p.defaultSellingRate;
  const kg = p.unitRates?.find((r) => r.unit === 'KG');
  return kg?.rate || p.defaultSellingRate;
}
function conversionFor(p: BillProduct, unit: string): number | null {
  if (unit === 'KG') return 1;
  const c = p.unitConversions?.find((x) => x.unit === unit && x.verified);
  return c ? num(c.kgPerUnit) : null;
}

export default function Billing() {
  const { online, enqueueSale, pendingWeightByProduct, refreshOfflineCache } = useSync();
  const { push } = useToast();
  const [cache, setCache] = useState<{ customers: BillCustomer[]; products: BillProduct[]; settings: any }>({ customers: [], products: [], settings: null });
  const [refreshKey, setRefreshKey] = useState(0);
  const customersFetch = useFetch<BillCustomer[]>(online ? '/customers?active=true' : null, refreshKey);
  const productsFetch = useFetch<BillProduct[]>(online ? '/products?active=true' : null, refreshKey);
  const settingsFetch = useFetch<any>(online ? '/settings' : null, refreshKey);
  const [customerQuery, setCustomerQuery] = useState('');
  const [customerId, setCustomerId] = useState('');
  const [date, setDate] = useState(todayStr());
  const [rows, setRows] = useState<BillRow[]>([blankRow()]);
  const [invoiceDiscount, setInvoiceDiscount] = useState('');
  const [pay, setPay] = useState({ CASH: '', UPI: '', BANK: '' });
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [previewSale, setPreviewSale] = useState<any | null>(null);

  useEffect(() => {
    let active = true;
    (async () => {
      const [c, p, s] = await Promise.all([getCached<BillCustomer[]>('customers'), getCached<BillProduct[]>('products'), getCached<any>('settings')]);
      if (active) setCache({ customers: c || [], products: p || [], settings: s || null });
    })();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (customersFetch.data) {
      setCache((prev) => ({ ...prev, customers: customersFetch.data! }));
      void setCached('customers', customersFetch.data);
    }
  }, [customersFetch.data]);
  useEffect(() => {
    if (productsFetch.data) {
      setCache((prev) => ({ ...prev, products: productsFetch.data! }));
      void setCached('products', productsFetch.data);
    }
  }, [productsFetch.data]);
  useEffect(() => {
    if (settingsFetch.data) {
      setCache((prev) => ({ ...prev, settings: settingsFetch.data }));
      void setCached('settings', settingsFetch.data);
    }
  }, [settingsFetch.data]);

  useEffect(() => {
    const onSync = () => {
      setRefreshKey((n) => n + 1);
      void refreshOfflineCache();
    };
    window.addEventListener('fruit:sync', onSync);
    return () => window.removeEventListener('fruit:sync', onSync);
  }, [refreshOfflineCache]);

  const customers = customersFetch.data ?? cache.customers;
  const products = productsFetch.data ?? cache.products;
  const settings = settingsFetch.data ?? cache.settings;
  const customer = customers.find((c) => c.id === customerId) || null;
  const productMap = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const customerLabels = useMemo(() => new Map(customers.map((c) => [`${c.name}${c.mobile ? ` (${c.mobile})` : ''}`, c.id])), [customers]);

  const updateRow = (key: string, patch: Partial<BillRow>) => setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  const chooseProduct = (row: BillRow, productId: string) => {
    const p = productMap.get(productId);
    if (!p) return updateRow(row.key, { productId, rate: '' });
    const unit = p.sellingUnit;
    const qty = Number(row.quantity) > 0 ? row.quantity : '1';
    const conv = conversionFor(p, unit);
    const weightKg = unit === 'KG' ? qty : conv ? String(round3(Number(qty) * conv)) : row.weightKg;
    updateRow(row.key, { productId, unit, rateUnit: unit, rate: (rateFor(p, unit) / 100).toFixed(2), weightKg });
  };

  const changeQty = (row: BillRow, value: string) => {
    const p = productMap.get(row.productId);
    let weightKg = row.weightKg;
    if (p) {
      if (row.unit === 'KG') weightKg = value;
      else {
        const conv = conversionFor(p, row.unit);
        if (conv) weightKg = String(round3((Number(value) || 0) * conv));
      }
    }
    updateRow(row.key, { quantity: value, weightKg });
  };

  const changeUnit = (row: BillRow, unit: string) => {
    const p = productMap.get(row.productId);
    if (!p) return updateRow(row.key, { unit, rateUnit: unit });
    const conv = conversionFor(p, unit);
    const weightKg = unit === 'KG' ? row.quantity : conv ? String(round3((Number(row.quantity) || 0) * conv)) : '';
    updateRow(row.key, { unit, rateUnit: unit, weightKg, rate: (rateFor(p, unit) / 100).toFixed(2) });
  };

  const changeRateUnit = (row: BillRow, rateUnit: string) => {
    const p = productMap.get(row.productId);
    if (!p) return updateRow(row.key, { rateUnit });
    updateRow(row.key, { rateUnit, rate: (rateFor(p, rateUnit) / 100).toFixed(2) });
  };

  const computedRows = useMemo(
    () =>
      rows.map((row) => {
        const p = productMap.get(row.productId);
        const qty = Number(row.quantity) || 0;
        const weight = row.unit === 'KG' ? qty : Number(row.weightKg) || 0;
        const rate = rupeesToPaise(row.rate);
        const basis = row.rateUnit === row.unit ? qty : weight;
        const gross = Math.round(basis * rate);
        const disc = Math.max(0, rupeesToPaise(row.discount));
        return { row, product: p, gross, discount: Math.min(disc, Math.max(0, gross)), net: Math.max(0, gross - Math.min(disc, Math.max(0, gross))), weight };
      }),
    [rows, productMap],
  );

  const subtotal = computedRows.reduce((s, r) => s + r.gross, 0);
  const itemDiscount = computedRows.reduce((s, r) => s + r.discount, 0);
  const baseNet = subtotal - itemDiscount;
  const invDiscount = Math.min(Math.max(0, rupeesToPaise(invoiceDiscount)), baseNet);
  const netSales = baseNet - invDiscount;
  const paid = (['CASH', 'UPI', 'BANK'] as const).reduce((s, m) => s + Math.max(0, rupeesToPaise(pay[m])), 0);
  const credit = netSales - paid;

  const payFull = (method: 'CASH' | 'UPI' | 'BANK') => {
    const others = (['CASH', 'UPI', 'BANK'] as const).filter((m) => m !== method).reduce((s, m) => s + Math.max(0, rupeesToPaise(pay[m])), 0);
    const amount = Math.max(0, netSales - others);
    setPay((prev) => ({ ...prev, [method]: amount > 0 ? paiseToRupees(amount) : '' }));
  };

  const resetBill = () => {
    setRows([blankRow()]);
    setInvoiceDiscount('');
    setPay({ CASH: '', UPI: '', BANK: '' });
    setNotes('');
    setDate(todayStr());
    setCustomerId('');
    setCustomerQuery('');
  };

  const submit = async () => {
    if (!customer) return push('Select a customer before saving the invoice.', 'error');
    const items = [];
    for (const c of computedRows) {
      if (!c.product) return push('Select a product on every item row, or remove the empty row.', 'error');
      const quantity = Number(c.row.quantity);
      if (!(quantity > 0)) return push(`Enter a valid quantity for ${c.product.fruitName}.`, 'error');
      if (c.row.unit === 'KG' && Math.abs(Number(c.row.weightKg) - quantity) > 0.001) {
        return push(`For KG items, weight must equal quantity (${c.product.fruitName}).`, 'error');
      }
      if (!(c.weight > 0)) return push(`Enter the actual weight in KG for ${c.product.fruitName}.`, 'error');
      if (rupeesToPaise(c.row.rate) <= 0) return push(`Enter a selling rate for ${c.product.fruitName}.`, 'error');
      if (rupeesToPaise(c.row.discount) > c.gross) return push(`Item discount cannot exceed the amount for ${c.product.fruitName}.`, 'error');
      items.push({
        productId: c.product.id,
        quantity,
        unit: c.row.unit,
        weightKg: c.row.unit === 'KG' ? quantity : Number(c.row.weightKg),
        rate: rupeesToPaise(c.row.rate),
        rateUnit: c.row.rateUnit,
        discount: rupeesToPaise(c.row.discount),
      });
    }
    if (items.length === 0) return push('Add at least one product to the invoice.', 'error');
    if (netSales <= 0) return push('Invoice total must be greater than zero.', 'error');
    if (paid > netSales) return push('Amount received cannot be more than the invoice total. Reduce a payment field.', 'error');

    const payload = {
      customerId: customer.id,
      date,
      items,
      invoiceDiscount: invDiscount,
      notes: notes.trim(),
      payments: (['CASH', 'UPI', 'BANK'] as const).filter((m) => rupeesToPaise(pay[m]) > 0).map((m) => ({ method: m, amount: rupeesToPaise(pay[m]) })),
      clientTxnId: newClientTxnId(),
      source: 'ONLINE' as 'ONLINE' | 'OFFLINE',
    };

    setSaving(true);
    try {
      if (!navigator.onLine) {
        await enqueueSale({ ...payload, source: 'OFFLINE' });
        push('Saved offline on this device. It will sync automatically when internet returns.', 'info');
        resetBill();
        return;
      }
      try {
        const result = await api.post<{ sale: any; idempotent: boolean }>('/sales', payload);
        setPreviewSale(result.sale);
        push(`Invoice ${result.sale.invoiceNo} saved.`);
        resetBill();
        setRefreshKey((n) => n + 1);
        void refreshOfflineCache();
      } catch (error) {
        if (error instanceof ApiError && error.status === 0) {
          await enqueueSale({ ...payload, source: 'OFFLINE' });
          push('Server unreachable. Invoice saved offline and queued for sync.', 'info');
          resetBill();
          return;
        }
        throw error;
      }
    } catch (error) {
      push(errorMessage(error), 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <PageHeader
        title="Billing / New Sale"
        subtitle="Create a wholesale invoice with actual weight, split payments and FIFO stock deduction."
        actions={
          <div className={clsx('flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold', online ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-800')}>
            {online ? <Wifi className="h-4 w-4" /> : <CloudOff className="h-4 w-4" />}
            {online ? 'Online billing' : 'Offline billing — saved on this device'}
          </div>
        }
      />

      {!online && (
        <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs leading-relaxed text-amber-900">
          <strong>Offline mode:</strong> customer, product and stock data come from the last synced snapshot. Available stock shown below subtracts this device's pending bills. The server checks actual FIFO lots when the bill syncs; if another device sold the same stock first, the bill is flagged as a stock conflict and is not posted.
        </div>
      )}

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="space-y-4">
          <Card title="Customer & invoice details">
            <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-3">
              <Field label="Customer (search by name or mobile)" className="sm:col-span-2">
                <Input
                  list="billing-customer-list"
                  value={customerQuery}
                  placeholder="Type customer name or mobile…"
                  onChange={(e) => {
                    const value = e.target.value;
                    setCustomerQuery(value);
                    const id = customerLabels.get(value);
                    if (id) setCustomerId(id);
                    else if (!value) setCustomerId('');
                  }}
                />
                <datalist id="billing-customer-list">
                  {customers.map((c) => (
                    <option key={c.id} value={`${c.name}${c.mobile ? ` (${c.mobile})` : ''}`} />
                  ))}
                </datalist>
                {customer ? (
                  <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[11px]">
                    <span className="font-semibold text-slate-600">{customer.code}</span>
                    {customer.balance > 0 && <span className="text-rose-600">Outstanding {money(customer.balance)}</span>}
                    {customer.balance < 0 && <span className="text-emerald-600">Advance {money(-customer.balance)}</span>}
                    {customer.balance === 0 && <span className="text-slate-500">No pending balance</span>}
                    {customer.creditLimit > 0 && <span className="text-slate-500">Credit limit {money(customer.creditLimit)}</span>}
                  </div>
                ) : (
                  <div className="mt-1.5 text-[11px] text-slate-500">{customers.length} active customers loaded{customers.length === 0 ? ' — connect online once to cache customers.' : '.'}</div>
                )}
              </Field>
              <Field label="Invoice date">
                <Input type="date" value={date} max={todayStr()} onChange={(e) => setDate(e.target.value || todayStr())} />
              </Field>
            </div>
          </Card>

          <Card
            title="Invoice items"
            subtitle="Stock is deducted by actual KG using FIFO lots. For BOX / PETI / PIECE, enter or confirm the real weight."
            actions={<Button variant="secondary" size="sm" onClick={() => setRows((prev) => [...prev, blankRow()])}><Plus className="h-3.5 w-3.5" /> Add item</Button>}
          >
            <div className="space-y-3 p-3 sm:p-4">
              {computedRows.length === 0 && <div className="rounded-xl border border-dashed border-slate-300 px-4 py-8 text-center text-sm text-slate-500">No items yet. Click “Add item” to start billing.</div>}
              {computedRows.map(({ row, product, net, weight }, idx) => {
                const baseStock = product ? num(product.stockWeightKg) : 0;
                const pending = product ? pendingWeightByProduct[product.id] || 0 : 0;
                const available = Math.max(0, baseStock - pending);
                const insufficient = product ? weight > available + 0.0005 : false;
                return (
                  <div key={row.key} className="rounded-2xl border border-slate-200 bg-slate-50/40 p-3">
                    <div className="mb-2 flex items-center justify-between">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Item {idx + 1}</span>
                      <button onClick={() => setRows((prev) => prev.filter((r) => r.key !== row.key))} className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-rose-600 hover:bg-rose-50">
                        <Trash2 className="h-3.5 w-3.5" /> Remove
                      </button>
                    </div>
                    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 xl:grid-cols-8">
                      <label className="col-span-2 block sm:col-span-4 xl:col-span-2">
                        <span className="label">Product</span>
                        <select className="input" value={row.productId} onChange={(e) => chooseProduct(row, e.target.value)}>
                          <option value="">Select product…</option>
                          {products.map((p) => (
                            <option key={p.id} value={p.id}>{p.fruitName}{p.variety ? ` - ${p.variety}` : ''}</option>
                          ))}
                        </select>
                        {product && (
                          <span className={clsx('mt-1 block text-[11px]', insufficient ? 'font-semibold text-rose-600' : 'text-slate-500')}>
                            {online ? 'Stock' : 'Offline est.'}: {available.toFixed(2)} KG available{pending > 0 ? ` (after ${pending.toFixed(2)} KG pending)` : ''}{insufficient ? ' — not enough for this line' : ''}
                          </span>
                        )}
                      </label>
                      <label className="block">
                        <span className="label">Qty</span>
                        <Input type="number" min="0" step="0.001" inputMode="decimal" value={row.quantity} onChange={(e) => changeQty(row, e.target.value)} />
                      </label>
                      <label className="block">
                        <span className="label">Unit</span>
                        <select className="input" value={row.unit} onChange={(e) => changeUnit(row, e.target.value)}>
                          {UNITS.map((u) => <option key={u} value={u}>{UNIT_LABELS[u]}</option>)}
                        </select>
                      </label>
                      <label className="block">
                        <span className="label">Actual KG</span>
                        <Input type="number" min="0" step="0.001" inputMode="decimal" value={row.weightKg} disabled={row.unit === 'KG'} onChange={(e) => updateRow(row.key, { weightKg: e.target.value })} className={row.unit === 'KG' ? 'bg-slate-100' : ''} />
                      </label>
                      <label className="block">
                        <span className="label">Rate ₹</span>
                        <Input type="number" min="0" step="0.01" inputMode="decimal" value={row.rate} onChange={(e) => updateRow(row.key, { rate: e.target.value })} />
                      </label>
                      <label className="block">
                        <span className="label">Rate per</span>
                        <select className="input" value={row.rateUnit} onChange={(e) => changeRateUnit(row, e.target.value)}>
                          {UNITS.map((u) => <option key={u} value={u}>{UNIT_LABELS[u]}</option>)}
                        </select>
                      </label>
                      <label className="block">
                        <span className="label">Discount ₹</span>
                        <Input type="number" min="0" step="0.01" inputMode="decimal" value={row.discount} placeholder="0" onChange={(e) => updateRow(row.key, { discount: e.target.value })} />
                      </label>
                    </div>
                    <div className="mt-2 flex items-center justify-between border-t border-dashed border-slate-200 pt-2 text-xs">
                      <span className="text-slate-500">
                        {row.unit !== 'KG' && product && !conversionFor(product, row.unit) ? 'No verified conversion. Actual weight is required.' : 'Amount after item discount'}
                      </span>
                      <span className="text-sm font-bold text-slate-900">{money(net)}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </Card>
        </div>

        <div className="xl:sticky xl:top-20 xl:self-start">
          <Card title="Bill summary">
            <div className="space-y-3 p-4">
              <div className="space-y-1.5 text-sm">
                <SummaryRow label="Subtotal" value={money(subtotal)} />
                <SummaryRow label="Item discounts" value={`- ${money(itemDiscount)}`} />
                <Field label="Invoice discount ₹">
                  <Input type="number" min="0" step="0.01" inputMode="decimal" value={invoiceDiscount} placeholder="0.00" onChange={(e) => setInvoiceDiscount(e.target.value)} />
                </Field>
                <div className="mt-2 flex items-center justify-between rounded-xl bg-brand-50 px-3 py-2.5 text-base font-extrabold text-brand-900">
                  <span>Net sales</span><span>{money(netSales)}</span>
                </div>
              </div>

              <div>
                <div className="mb-2 flex items-center justify-between">
                  <span className="label mb-0">Payment split</span>
                  <div className="flex gap-1">
                    <button onClick={() => payFull('CASH')} className="rounded-lg bg-emerald-50 px-2 py-1 text-[10px] font-semibold text-emerald-700 hover:bg-emerald-100">Cash full</button>
                    <button onClick={() => payFull('UPI')} className="rounded-lg bg-sky-50 px-2 py-1 text-[10px] font-semibold text-sky-700 hover:bg-sky-100">UPI full</button>
                    <button onClick={() => setPay({ CASH: '', UPI: '', BANK: '' })} className="rounded-lg bg-slate-100 px-2 py-1 text-[10px] font-semibold text-slate-600 hover:bg-slate-200">Clear</button>
                  </div>
                </div>
                <div className="space-y-2">
                  {(['CASH', 'UPI', 'BANK'] as const).map((m) => (
                    <label key={m} className="flex items-center gap-2">
                      <span className="w-20 shrink-0 text-xs font-medium text-slate-600">{m === 'BANK' ? 'Bank' : m === 'CASH' ? 'Cash' : 'UPI'}</span>
                      <Input type="number" min="0" step="0.01" inputMode="decimal" value={pay[m]} placeholder="0.00" onChange={(e) => setPay((prev) => ({ ...prev, [m]: e.target.value }))} />
                    </label>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5 border-t border-slate-100 pt-3 text-sm">
                <SummaryRow label="Amount received" value={money(paid)} />
                <div className={clsx('flex items-center justify-between rounded-xl px-3 py-2.5 font-bold', credit > 0 ? 'bg-amber-50 text-amber-800' : credit < 0 ? 'bg-rose-50 text-rose-700' : 'bg-emerald-50 text-emerald-800')}>
                  <span>{credit >= 0 ? 'Credit (balance due)' : 'Excess received'}</span>
                  <span>{money(Math.abs(credit))}</span>
                </div>
                {settings?.enforceCreditLimit && credit > 0 && customer && (
                  <p className="text-[11px] text-amber-700">Credit limit is enforced. Available credit: {money(Math.max(0, customer.creditLimit - Math.max(0, customer.balance)))}.</p>
                )}
              </div>

              <Field label="Notes (optional)">
                <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Delivery note, vehicle number, packing details…" />
              </Field>

              <Button className="w-full py-2.5" loading={saving} onClick={() => void submit()}>
                {online ? <Save className="h-4 w-4" /> : <CloudOff className="h-4 w-4" />}
                {online ? 'Save invoice' : 'Save offline invoice'}
              </Button>
              <button onClick={resetBill} className="w-full rounded-xl px-3 py-2 text-xs font-semibold text-slate-500 hover:bg-slate-100">Clear bill</button>
              <p className="text-center text-[10px] leading-relaxed text-slate-400">Invoice number is assigned by the server. Offline bills sync automatically and never post twice.</p>
            </div>
          </Card>
        </div>
      </div>

      <Modal
        open={Boolean(previewSale)}
        onClose={() => setPreviewSale(null)}
        title={previewSale ? `Invoice ${previewSale.invoiceNo} saved` : 'Invoice'}
        subtitle={previewSale ? `${formatDate(previewSale.date)} · ${previewSale.customer?.name}` : ''}
        size="xl"
        footer={
          <>
            <Button variant="secondary" onClick={() => setPreviewSale(null)}>Close</Button>
            <Button onClick={() => { setPreviewSale(null); resetBill(); }}><Plus className="h-4 w-4" /> New sale</Button>
          </>
        }
      >
        {previewSale && <InvoiceView sale={previewSale} settings={settings} />}
      </Modal>
    </div>
  );
}

function SummaryRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between text-slate-600">
      <span>{label}</span><span className="font-semibold text-slate-800">{value}</span>
    </div>
  );
}
