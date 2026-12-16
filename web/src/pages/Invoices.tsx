import { useEffect, useMemo, useState } from 'react';
import { Eye, FileText, Filter, RotateCcw, Search, XCircle } from 'lucide-react';
import { api } from '../lib/api';
import { qs } from '../lib/api';
import { getCached, setCached } from '../lib/db';
import { newClientTxnId, useSync } from '../lib/sync';
import { Badge, Button, Card, EmptyState, ErrorBox, Field, Input, LoadingBlock, Modal, PageHeader, Select, StatusBadge, Textarea, useFetch, useToast } from '../components/ui';
import InvoiceView from '../components/InvoiceView';
import { formatDate, money, num, paiseToRupees, todayStr, errorMessage, firstOfMonth } from '../lib/format';
import { useAuth } from '../lib/auth';

type InvoiceRow = Record<string, any>;

export default function Invoices() {
  const { can, user } = useAuth();
  const { push } = useToast();
  const { refreshOfflineCache } = useSync();
  const [from, setFrom] = useState(firstOfMonth());
  const [to, setTo] = useState(todayStr());
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [tick, setTick] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<any | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const settingsFetch = useFetch<any>('/settings');
  const [cachedSettings, setCachedSettings] = useState<any>(null);
  const [returnOpen, setReturnOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelLoading, setCancelLoading] = useState(false);

  const listUrl = `/sales${qs({ from, to, status: status || undefined, search: appliedSearch || undefined })}`;
  const { data, loading, error, reload } = useFetch<InvoiceRow[]>(listUrl, tick);
  const [cachedList, setCachedList] = useState<InvoiceRow[]>([]);

  useEffect(() => {
    void getCached<any>('settings').then((s) => s && setCachedSettings(s));
  }, []);
  useEffect(() => {
    if (settingsFetch.data) {
      setCachedSettings(settingsFetch.data);
      void setCached('settings', settingsFetch.data);
    }
  }, [settingsFetch.data]);
  useEffect(() => {
    if (data) setCachedList(data);
  }, [data]);
  useEffect(() => {
    const onSync = () => setTick((n) => n + 1);
    window.addEventListener('fruit:sync', onSync);
    return () => window.removeEventListener('fruit:sync', onSync);
  }, []);

  const settings = settingsFetch.data ?? cachedSettings;
  const rows = data ?? cachedList;

  const openDetail = async (id: string) => {
    setSelectedId(id);
    setDetail(null);
    setDetailError('');
    setDetailLoading(true);
    try {
      const sale = await api.get<any>(`/sales/${id}`);
      setDetail(sale);
    } catch (err) {
      setDetailError(errorMessage(err));
    } finally {
      setDetailLoading(false);
    }
  };

  const reloadDetail = async () => {
    if (!selectedId) return;
    try {
      const sale = await api.get<any>(`/sales/${selectedId}`);
      setDetail(sale);
    } catch (err) {
      push(errorMessage(err), 'error');
    }
  };

  const afterChange = (message: string) => {
    push(message);
    reload();
    setTick((n) => n + 1);
    void refreshOfflineCache();
  };

  return (
    <div>
      <PageHeader title="Invoice History" subtitle="Search invoices, print or download PDF, share on WhatsApp, record returns and cancel invoices with full reversal." />

      <Card className="mb-4">
        <div className="grid grid-cols-1 gap-3 p-3 sm:grid-cols-2 lg:grid-cols-6 lg:items-end">
          <Field label="From">
            <Input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
          </Field>
          <Field label="To">
            <Input type="date" value={to} min={from} max={todayStr()} onChange={(e) => setTo(e.target.value)} />
          </Field>
          <Field label="Status">
            <Select value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">All statuses</option>
              <option value="POSTED">Posted</option>
              <option value="PARTIALLY_RETURNED">Partially returned</option>
              <option value="RETURNED">Returned</option>
              <option value="CANCELLED">Cancelled</option>
            </Select>
          </Field>
          <Field label="Search" className="sm:col-span-2">
            <div className="flex gap-2">
              <Input value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && setAppliedSearch(search.trim())} placeholder="Invoice no, customer or mobile" />
              <Button variant="secondary" onClick={() => setAppliedSearch(search.trim())}><Search className="h-4 w-4" /></Button>
            </div>
          </Field>
          <div className="flex gap-2">
            <Button variant="secondary" onClick={() => { setFrom(firstOfMonth()); setTo(todayStr()); setStatus(''); setSearch(''); setAppliedSearch(''); }} className="flex-1"><Filter className="h-3.5 w-3.5" /> Reset</Button>
          </div>
        </div>
      </Card>

      {error && !data && <ErrorBox message={error} onRetry={reload} />}
      <Card>
        {loading && !data ? (
          <LoadingBlock />
        ) : rows.length === 0 ? (
          <EmptyState title="No invoices found" message="Change the date range or search text, or create a new bill." icon={<FileText className="h-5 w-5" />} />
        ) : (
          <div className="table-wrap">
            <table className="table min-w-[980px]">
              <thead>
                <tr><th>Invoice</th><th>Customer</th><th>Items</th><th className="text-right">Net Sales</th><th className="text-right">Paid</th><th className="text-right">Balance</th><th>Status</th><th></th></tr>
              </thead>
              <tbody>
                {rows.map((inv) => (
                  <tr key={inv.id} className="cursor-pointer" onClick={() => void openDetail(inv.id)}>
                    <td>
                      <div className="font-bold text-slate-800">{inv.invoiceNo}</div>
                      <div className="text-[11px] text-slate-400">{formatDate(inv.date)} · {inv.createdBy?.name || '—'}</div>
                    </td>
                    <td>
                      <div className="font-medium text-slate-800">{inv.customer?.name}</div>
                      <div className="text-[11px] text-slate-400">{inv.customer?.code}{inv.customer?.mobile ? ` · ${inv.customer.mobile}` : ''}</div>
                    </td>
                    <td>
                      <div className="max-w-[230px] text-xs text-slate-500">{(inv.items || []).map((it: any) => `${it.product?.fruitName}${it.product?.variety ? ` (${it.product.variety})` : ''}`).join(', ')}</div>
                      {inv.source === 'OFFLINE' && <Badge tone="violet" className="mt-1">Offline synced</Badge>}
                    </td>
                    <td className="text-right font-semibold">{money(inv.netSales)}</td>
                    <td className="text-right">{money(inv.paidAmount)}</td>
                    <td className="text-right font-semibold text-slate-800">{money(inv.balanceDue)}</td>
                    <td><StatusBadge status={inv.status} />{inv._count?.returns > 0 && <div className="mt-1 text-[10px] text-amber-700">{inv._count.returns} return(s)</div>}</td>
                    <td className="text-right"><Button variant="ghost" size="sm" onClick={(e) => { e.stopPropagation(); void openDetail(inv.id); }}><Eye className="h-3.5 w-3.5" /> View</Button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal open={Boolean(selectedId)} onClose={() => { setSelectedId(null); setDetail(null); setReturnOpen(false); setCancelOpen(false); }} title={detail ? `Invoice ${detail.invoiceNo}` : 'Invoice'} subtitle={detail ? `${formatDate(detail.date)} · ${detail.customer?.name}` : ''} size="xl" footer={<Button variant="secondary" onClick={() => { setSelectedId(null); setDetail(null); }}>Close</Button>}>
        {detailLoading && <LoadingBlock label="Loading invoice…" />}
        {detailError && <ErrorBox message={detailError} onRetry={() => selectedId && void openDetail(selectedId)} />}
        {detail && !detailLoading && (
          <InvoiceView
            sale={detail}
            settings={settings}
            actions={
              <>
                {can('billing') && ['POSTED', 'PARTIALLY_RETURNED'].includes(detail.status) && (
                  <Button variant="secondary" size="sm" onClick={() => setReturnOpen(true)}><RotateCcw className="h-3.5 w-3.5" /> Sales return</Button>
                )}
                {user?.role === 'OWNER' && detail.status !== 'CANCELLED' && (detail.returns || []).length === 0 && (
                  <Button variant="danger" size="sm" onClick={() => { setCancelReason(''); setCancelOpen(true); }}><XCircle className="h-3.5 w-3.5" /> Cancel invoice</Button>
                )}
              </>
            }
          />
        )}
      </Modal>

      {detail && (
        <>
          <ReturnModal
            open={returnOpen}
            sale={detail}
            onClose={() => setReturnOpen(false)}
            onDone={(message) => {
              setReturnOpen(false);
              afterChange(message);
              void reloadDetail();
            }}
          />
          <Modal
            open={cancelOpen}
            onClose={() => setCancelOpen(false)}
            title={`Cancel invoice ${detail.invoiceNo}?`}
            subtitle="This is only for Owner/Admin. The invoice is preserved, stock is restored, COGS and customer receivable are reversed, and applied payments become customer credit."
            size="sm"
            footer={
              <>
                <Button variant="secondary" onClick={() => setCancelOpen(false)}>Keep invoice</Button>
                <Button
                  variant="danger"
                  loading={cancelLoading}
                  onClick={async () => {
                    if (!cancelReason.trim()) return push('Enter a cancellation reason.', 'error');
                    setCancelLoading(true);
                    try {
                      await api.post(`/sales/${detail.id}/cancel`, { reason: cancelReason.trim() });
                      setCancelOpen(false);
                      afterChange(`Invoice ${detail.invoiceNo} cancelled. Stock and balances were reversed.`);
                      void reloadDetail();
                    } catch (err) {
                      push(errorMessage(err), 'error');
                    } finally {
                      setCancelLoading(false);
                    }
                  }}
                >
                  Cancel invoice & reverse
                </Button>
              </>
            }
          >
            <Field label="Cancellation reason" hint="Saved in the invoice, audit log and customer ledger.">
              <Textarea value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} placeholder="Example: Billing mistake, duplicate invoice, customer refused delivery…" />
            </Field>
          </Modal>
        </>
      )}
    </div>
  );
}

function ReturnModal({ open, sale, onClose, onDone }: { open: boolean; sale: any; onClose: () => void; onDone: (message: string) => void }) {
  const { push } = useToast();
  const [weights, setWeights] = useState<Record<string, { weight: string; restock: string }>>({});
  const [reason, setReason] = useState('');
  const [notes, setNotes] = useState('');
  const [settlement, setSettlement] = useState<'CREDIT' | 'REFUND'>('CREDIT');
  const [refundMethod, setRefundMethod] = useState<'CASH' | 'UPI' | 'BANK'>('CASH');
  const [date, setDate] = useState(todayStr());
  const [loading, setLoading] = useState(false);
  const requestId = useMemo(() => newClientTxnId(), [open, sale.id]);

  const items = sale.items || [];
  const estimate = items.reduce((sum: number, item: any) => {
    const w = Number(weights[item.id]?.weight || 0);
    const remaining = num(item.weightKg) - num(item.returnedWeightKg);
    if (w <= 0 || remaining <= 0) return sum;
    const value = Math.round((num(item.netAmount) * Math.min(w, remaining)) / num(item.weightKg));
    return sum + Math.min(value, num(item.netAmount) - num(item.returnedAmount));
  }, 0);
  const overpaidEstimate = num(sale.paidAmount) + num(sale.creditAmount) + estimate - num(sale.netSales);

  const submit = async () => {
    const payloadItems: any[] = [];
    for (const item of items) {
      const entry = weights[item.id];
      const w = Number(entry?.weight || 0);
      if (w <= 0) continue;
      const remaining = num(item.weightKg) - num(item.returnedWeightKg);
      if (w > remaining + 0.0005) return push(`Return weight for ${item.product?.fruitName} exceeds returnable ${remaining.toFixed(3)} KG.`, 'error');
      const restock = entry?.restock === '' || entry?.restock === undefined ? w : Number(entry.restock);
      if (restock < 0 || restock > w + 0.0005) return push('Restock weight must be between 0 and returned weight.', 'error');
      payloadItems.push({ saleItemId: item.id, weightKg: w, quantity: item.unit === 'KG' ? w : Math.round((num(item.quantity) * w / num(item.weightKg)) * 1000) / 1000, restockWeightKg: Math.max(0, restock) });
    }
    if (payloadItems.length === 0) return push('Enter returned weight for at least one item.', 'error');
    if (!reason.trim()) return push('Enter a return reason.', 'error');
    if (settlement === 'REFUND' && overpaidEstimate <= 0) return push('No paid amount is available to refund. Use Credit note instead.', 'error');
    setLoading(true);
    try {
      const result = await api.post<any>(`/sales/${sale.id}/returns`, { date, reason: reason.trim(), notes: notes.trim(), settlement, refundMethod: settlement === 'REFUND' ? refundMethod : undefined, requestId, items: payloadItems });
      onDone(`Credit note ${result.returnNo} created for ${money(result.totalAmount)}.`);
      setWeights({});
      setReason('');
      setNotes('');
      setSettlement('CREDIT');
    } catch (err) {
      push(errorMessage(err), 'error');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Sales return against ${sale.invoiceNo}`}
      subtitle="Returned goods are valued after discounts. Only the restocked weight goes back into the original FIFO lots."
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button loading={loading} onClick={() => void submit()}><RotateCcw className="h-4 w-4" /> Save return & credit note</Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="overflow-x-auto rounded-xl border border-slate-200">
          <table className="table min-w-[720px]">
            <thead><tr><th>Item</th><th className="text-right">Sold KG</th><th className="text-right">Returnable KG</th><th>Return KG</th><th>Restock KG</th><th className="text-right">Return value (est.)</th></tr></thead>
            <tbody>
              {items.map((item: any) => {
                const remaining = Math.max(0, num(item.weightKg) - num(item.returnedWeightKg));
                const entry = weights[item.id] || { weight: '', restock: '' };
                const w = Math.min(Number(entry.weight || 0), remaining);
                const value = w > 0 ? Math.min(num(item.netAmount) - num(item.returnedAmount), Math.round((num(item.netAmount) * w) / num(item.weightKg))) : 0;
                return (
                  <tr key={item.id}>
                    <td><div className="font-semibold text-slate-800">{item.product?.fruitName}{item.product?.variety ? ` - ${item.product.variety}` : ''}</div><div className="text-[11px] text-slate-400">{num(item.netAmount) > 0 ? `Net ${money(item.netAmount)}` : ''}</div></td>
                    <td className="text-right">{num(item.weightKg).toFixed(3)}</td>
                    <td className="text-right font-semibold">{remaining.toFixed(3)}</td>
                    <td>
                      <Input type="number" min="0" max={remaining} step="0.001" disabled={remaining <= 0} value={entry.weight} placeholder="0.000"
                        onChange={(e) => setWeights((prev) => ({ ...prev, [item.id]: { weight: e.target.value, restock: prev[item.id]?.restock && prev[item.id]?.restock !== prev[item.id]?.weight ? prev[item.id].restock : e.target.value } }))} className="min-w-[90px]" />
                    </td>
                    <td>
                      <Input type="number" min="0" max={entry.weight || 0} step="0.001" disabled={remaining <= 0 || !(Number(entry.weight) > 0)} value={entry.restock} placeholder="0.000"
                        onChange={(e) => setWeights((prev) => ({ ...prev, [item.id]: { weight: prev[item.id]?.weight || '', restock: e.target.value } }))} className="min-w-[90px]" />
                    </td>
                    <td className="text-right font-semibold">{money(value)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="text-[11px] leading-relaxed text-slate-500">Restock KG is the portion accepted back into sellable stock. Damaged KG = Return KG − Restock KG. Its cost stays in COGS as a loss.</p>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Return date"><Input type="date" value={date} min={sale.date?.slice(0, 10)} max={todayStr()} onChange={(e) => setDate(e.target.value)} /></Field>
          <Field label="Settlement">
            <Select value={settlement} onChange={(e) => setSettlement(e.target.value as 'CREDIT' | 'REFUND')}>
              <option value="CREDIT">Credit note (adjust against dues / customer advance)</option>
              <option value="REFUND">Cash / UPI / Bank refund of overpaid amount</option>
            </Select>
          </Field>
          {settlement === 'REFUND' && (
            <Field label="Refund method">
              <Select value={refundMethod} onChange={(e) => setRefundMethod(e.target.value as 'CASH' | 'UPI' | 'BANK')}>
                <option value="CASH">Cash</option><option value="UPI">UPI</option><option value="BANK">Bank Transfer</option>
              </Select>
            </Field>
          )}
          <Field label="Reason" className={settlement === 'REFUND' ? '' : 'sm:col-span-2'}>
            <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Quality issue, overripe, wrong item…" />
          </Field>
          <Field label="Notes (optional)" className="sm:col-span-2"><Textarea value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
        </div>

        <div className="grid grid-cols-1 gap-2 rounded-xl bg-slate-50 px-4 py-3 text-sm sm:grid-cols-3">
          <div><span className="text-xs text-slate-500">Estimated credit value</span><div className="font-bold text-slate-900">{money(estimate)}</div></div>
          <div><span className="text-xs text-slate-500">Overpayment created</span><div className="font-bold text-slate-900">{money(Math.max(0, overpaidEstimate))}</div></div>
          <div><span className="text-xs text-slate-500">Refund possible</span><div className="font-bold text-slate-900">{settlement === 'REFUND' ? money(Math.max(0, overpaidEstimate)) : '—'}</div></div>
        </div>
        <p className="text-[11px] text-slate-500">Duplicate protection: this form uses request ID <span className="font-mono">{requestId.slice(0, 18)}…</span>. Double clicking will not process the return twice.</p>
      </div>
    </Modal>
  );
}
