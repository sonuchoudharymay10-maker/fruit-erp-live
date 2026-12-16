import { useEffect, useState } from 'react';
import { Image as ImageIcon, Save, Trash2 } from 'lucide-react';
import { api } from '../lib/api';
import { Button, Card, ErrorBox, Field, Input, LoadingBlock, PageHeader, SectionTabs, Textarea, useFetch, useToast } from '../components/ui';
import { errorMessage, num } from '../lib/format';
import { useAuth } from '../lib/auth';
import { useSync } from '../lib/sync';

type AnyRec = Record<string, any>;
type Tab = 'business' | 'tax' | 'docs' | 'operations';

export default function Settings() {
  const { user } = useAuth();
  const { push } = useToast();
  const { refreshOfflineCache } = useSync();
  const isOwner = user?.role === 'OWNER';
  const { data, loading, error, reload } = useFetch<AnyRec>('/settings');
  const [tab, setTab] = useState<Tab>('business');
  const [form, setForm] = useState<AnyRec | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (data) setForm({ ...data, gstRate: String(num(data.gstRate)), stockAlertThresholdKg: String(num(data.stockAlertThresholdKg)), backupIntervalHours: String(data.backupIntervalHours ?? 24), backupKeepCount: String(data.backupKeepCount ?? 14) });
  }, [data]);

  const set = (key: string, value: unknown) => setForm((prev: AnyRec | null) => (prev ? { ...prev, [key]: value } : prev));

  const save = async () => {
    if (!form) return;
    if (!String(form.businessName || '').trim()) return push('Business name is required.', 'error');
    const gstRate = Number(form.gstRate);
    if (!(gstRate >= 0 && gstRate <= 100)) return push('GST rate must be between 0 and 100.', 'error');
    setSaving(true);
    try {
      const payload: AnyRec = {
        businessName: String(form.businessName).trim(), address: String(form.address || '').trim(), phone: String(form.phone || '').trim(), email: String(form.email || '').trim(),
        logoDataUrl: form.logoDataUrl || '', gstEnabled: Boolean(form.gstEnabled), gstin: String(form.gstin || '').trim(), gstRate, invoiceTaxDisplay: Boolean(form.invoiceTaxDisplay),
        invoiceFooter: String(form.invoiceFooter || '').trim(), stockAlertThresholdKg: Math.max(0, Number(form.stockAlertThresholdKg) || 0),
        enforceCreditLimit: Boolean(form.enforceCreditLimit), backupEnabled: Boolean(form.backupEnabled),
        backupIntervalHours: Math.max(1, Math.round(Number(form.backupIntervalHours) || 24)), backupKeepCount: Math.max(1, Math.round(Number(form.backupKeepCount) || 14)),
      };
      for (const key of ['invoiceNumberFormat', 'purchaseNumberFormat', 'receiptNumberFormat', 'paymentNumberFormat', 'returnNumberFormat', 'refundNumberFormat', 'expenseNumberFormat', 'wastageNumberFormat', 'adjustmentNumberFormat', 'lotNumberFormat']) {
        payload[key] = String(form[key] || '').trim();
      }
      const updated = await api.put<AnyRec>('/settings', payload);
      setForm({ ...updated, gstRate: String(num(updated.gstRate)), stockAlertThresholdKg: String(num(updated.stockAlertThresholdKg)), backupIntervalHours: String(updated.backupIntervalHours ?? 24), backupKeepCount: String(updated.backupKeepCount ?? 14) });
      push('Settings saved.');
      void refreshOfflineCache();
    } catch (err) {
      push(errorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const onLogo = (file: File | null) => {
    if (!file) return;
    if (file.size > 900 * 1024) return push('Logo is too large. Use an image under 900 KB.', 'error');
    if (!['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'].includes(file.type)) return push('Logo must be PNG, JPG, WebP or SVG.', 'error');
    const reader = new FileReader();
    reader.onload = () => set('logoDataUrl', String(reader.result || ''));
    reader.onerror = () => push('Could not read the logo file.', 'error');
    reader.readAsDataURL(file);
  };

  const formats: { key: string; label: string; hint: string }[] = [
    { key: 'invoiceNumberFormat', label: 'Sales invoice number', hint: 'Default INV-{FY}-{SEQ:4}' },
    { key: 'purchaseNumberFormat', label: 'Purchase number', hint: 'Default PUR-{FY}-{SEQ:4}' },
    { key: 'receiptNumberFormat', label: 'Customer receipt number', hint: 'Default RCP-{FY}-{SEQ:4}' },
    { key: 'paymentNumberFormat', label: 'Supplier payment number', hint: 'Default PAY-{FY}-{SEQ:4}' },
    { key: 'returnNumberFormat', label: 'Credit note number', hint: 'Default CN-{FY}-{SEQ:4}' },
    { key: 'refundNumberFormat', label: 'Refund number', hint: 'Default REF-{FY}-{SEQ:4}' },
    { key: 'expenseNumberFormat', label: 'Expense number', hint: 'Default EXP-{FY}-{SEQ:4}' },
    { key: 'wastageNumberFormat', label: 'Wastage number', hint: 'Default WST-{FY}-{SEQ:4}' },
    { key: 'adjustmentNumberFormat', label: 'Stock adjustment number', hint: 'Default ADJ-{FY}-{SEQ:4}' },
    { key: 'lotNumberFormat', label: 'Inventory lot number', hint: 'Default LOT-{FY}-{SEQ:4}' },
  ];

  if (loading && !form) return <div><PageHeader title="Settings" subtitle="Business profile, GST, document numbering, alerts and backups." /><LoadingBlock /></div>;
  if (error && !form) return <div><PageHeader title="Settings" subtitle="Business profile, GST, document numbering, alerts and backups." /><ErrorBox message={error} onRetry={reload} /></div>;
  if (!form) return null;

  return (
    <div>
      <PageHeader
        title="Settings"
        subtitle="Business profile, GST, invoice footer, document number formats, stock alerts, credit limit and backup schedule."
        actions={isOwner && <Button loading={saving} onClick={() => void save()}><Save className="h-4 w-4" /> Save settings</Button>}
      />
      {!isOwner && <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">Only the Owner can change settings. You can view the current values here.</div>}

      <div className="mb-4">
        <SectionTabs tabs={[{ value: 'business', label: 'Business Profile' }, { value: 'tax', label: 'GST / Tax' }, { value: 'docs', label: 'Invoice & Document Numbers' }, { value: 'operations', label: 'Alerts & Backups' }]} value={tab} onChange={setTab} />
      </div>

      <div className={isOwner ? '' : 'pointer-events-none opacity-70'}>
        {tab === 'business' && (
          <Card title="Business profile" subtitle="Shown on invoices, PDFs and printed statements.">
            <div className="grid grid-cols-1 gap-4 p-4 lg:grid-cols-[220px_minmax(0,1fr)]">
              <div>
                <div className="label">Logo (optional)</div>
                <div className="flex h-36 w-36 items-center justify-center overflow-hidden rounded-2xl border border-dashed border-slate-300 bg-slate-50">
                  {form.logoDataUrl ? <img src={form.logoDataUrl} alt="Business logo" className="h-full w-full object-contain p-2" /> : <ImageIcon className="h-8 w-8 text-slate-300" />}
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50">
                    Upload logo<input type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" className="hidden" onChange={(e) => onLogo(e.target.files?.[0] || null)} />
                  </label>
                  {form.logoDataUrl && <Button variant="ghost" size="sm" onClick={() => set('logoDataUrl', '')}><Trash2 className="h-3.5 w-3.5" /> Remove</Button>}
                </div>
                <p className="mt-1.5 text-[11px] text-slate-500">PNG, JPG, WebP or SVG. Under 900 KB.</p>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field label="Business name" className="sm:col-span-2"><Input value={form.businessName || ''} onChange={(e) => set('businessName', e.target.value)} /></Field>
                <Field label="Phone"><Input value={form.phone || ''} onChange={(e) => set('phone', e.target.value)} /></Field>
                <Field label="Email"><Input value={form.email || ''} onChange={(e) => set('email', e.target.value)} /></Field>
                <Field label="Address" className="sm:col-span-2"><Textarea value={form.address || ''} onChange={(e) => set('address', e.target.value)} /></Field>
                <Field label="Invoice footer text" className="sm:col-span-2" hint="Shown at the bottom of printed invoices and PDFs."><Textarea value={form.invoiceFooter || ''} onChange={(e) => set('invoiceFooter', e.target.value)} /></Field>
              </div>
            </div>
          </Card>
        )}

        {tab === 'tax' && (
          <Card title="GST / Tax settings" subtitle="GST is disabled by default with rate 0%. Enable it only when you are ready to show a tax breakup on invoices.">
            <div className="space-y-4 p-4">
              <label className="flex items-start gap-3 rounded-xl border border-slate-200 p-3.5">
                <input type="checkbox" checked={Boolean(form.gstEnabled)} onChange={(e) => set('gstEnabled', e.target.checked)} className="mt-0.5 h-4 w-4 rounded border-slate-300" />
                <span><span className="block text-sm font-semibold text-slate-800">Enable GST on invoices</span><span className="block text-[11px] leading-relaxed text-slate-500">When disabled, no GSTIN or tax breakup is shown even if a rate is saved.</span></span>
              </label>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field label="GSTIN"><Input value={form.gstin || ''} onChange={(e) => set('gstin', e.target.value)} placeholder="15-character GSTIN" disabled={!form.gstEnabled} /></Field>
                <Field label="GST rate %" hint="A single rate applied to items. For example 0, 5, 12 or 18."><Input type="number" min="0" max="100" step="0.01" value={form.gstRate} onChange={(e) => set('gstRate', e.target.value)} disabled={!form.gstEnabled} /></Field>
              </div>
              <label className="flex items-start gap-3 rounded-xl border border-slate-200 p-3.5">
                <input type="checkbox" checked={Boolean(form.invoiceTaxDisplay)} onChange={(e) => set('invoiceTaxDisplay', e.target.checked)} className="mt-0.5 h-4 w-4 rounded border-slate-300" disabled={!form.gstEnabled} />
                <span><span className="block text-sm font-semibold text-slate-800">Show tax breakup on invoice</span><span className="block text-[11px] leading-relaxed text-slate-500">Rates are treated as GST-inclusive: the tax is split out of the item total for display only. Invoice totals do not change.</span></span>
              </label>
              <div className="rounded-xl border border-sky-100 bg-sky-50 px-3.5 py-3 text-[11px] leading-relaxed text-sky-900">
                <strong>How GST works here:</strong> GST is included in your selling rates. Enabling GST and setting a rate splits the existing net sales into taxable value + GST amount on invoices and reports. It never increases the amount billed to the customer. Toggle it off or set the rate to 0 at any time.
              </div>
            </div>
          </Card>
        )}

        {tab === 'docs' && (
          <Card title="Document number formats" subtitle="Tokens: {FY} (Indian financial year Apr–Mar), {YYYY}, {YY}, {MM}, {DD}, {SEQ} or {SEQ:n}. Every format must contain a sequence token. Sequences reset when the format or FY changes.">
            <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 xl:grid-cols-3">
              {formats.map((f) => (
                <Field key={f.key} label={f.label} hint={f.hint}><Input value={form[f.key] || ''} onChange={(e) => set(f.key, e.target.value)} className="font-mono text-xs" /></Field>
              ))}
            </div>
            <div className="border-t border-slate-100 px-4 py-3 text-[11px] text-slate-500">Allowed characters: letters, numbers, -, _, /, {'{'} and {'}'}. Example: INV-{'{FY}'}-{'{SEQ:4}'} gives INV-2026-27-0201. Changing a format starts a new sequence for that document type and year, so old and new numbers never collide.</div>
          </Card>
        )}

        {tab === 'operations' && (
          <div className="space-y-4">
            <Card title="Stock alerts & credit control">
              <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2">
                <Field label="Global low-stock threshold KG" hint="Used for products that do not have their own minimum stock. A product is low stock when active, threshold > 0, and stock is below the threshold (product minimum if set, else this global value)."><Input type="number" min="0" step="0.001" value={form.stockAlertThresholdKg} onChange={(e) => set('stockAlertThresholdKg', e.target.value)} /></Field>
                <label className="flex items-start gap-3 rounded-xl border border-slate-200 p-3.5">
                  <input type="checkbox" checked={Boolean(form.enforceCreditLimit)} onChange={(e) => set('enforceCreditLimit', e.target.checked)} className="mt-0.5 h-4 w-4 rounded border-slate-300" />
                  <span><span className="block text-sm font-semibold text-slate-800">Enforce customer credit limit</span><span className="block text-[11px] leading-relaxed text-slate-500">When on, the server blocks a credit invoice that takes a customer's outstanding above their credit limit (customers with limit 0 have no limit).</span></span>
                </label>
              </div>
            </Card>
            <Card title="Automatic backup schedule" subtitle="Logical JSON backups are stored on the server under the backups folder. Manual backups are available on the Backup & Restore page.">
              <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-3">
                <label className="flex items-start gap-3 rounded-xl border border-slate-200 p-3.5 sm:col-span-3">
                  <input type="checkbox" checked={Boolean(form.backupEnabled)} onChange={(e) => set('backupEnabled', e.target.checked)} className="mt-0.5 h-4 w-4 rounded border-slate-300" />
                  <span><span className="block text-sm font-semibold text-slate-800">Enable scheduled backups</span><span className="block text-[11px] leading-relaxed text-slate-500">The server checks every 30 minutes and creates a backup when the interval has passed.</span></span>
                </label>
                <Field label="Backup every (hours)" hint="1 to 168 hours."><Input type="number" min="1" max="168" value={form.backupIntervalHours} onChange={(e) => set('backupIntervalHours', e.target.value)} disabled={!form.backupEnabled} /></Field>
                <Field label="Keep latest backups" hint="Older backups are pruned automatically."><Input type="number" min="1" max="90" value={form.backupKeepCount} onChange={(e) => set('backupKeepCount', e.target.value)} disabled={!form.backupEnabled} /></Field>
                <div className="rounded-xl bg-slate-50 p-3 text-[11px] leading-relaxed text-slate-500">Backups include business tables and password hashes, and exclude login sessions and log files. Store downloaded backups safely — they contain customer and financial data.</div>
              </div>
            </Card>
          </div>
        )}
      </div>

      {isOwner && (
        <div className="mt-4 flex justify-end"><Button loading={saving} onClick={() => void save()}><Save className="h-4 w-4" /> Save settings</Button></div>
      )}
    </div>
  );
}
