import type { ReactNode } from 'react';
import { Download, MessageCircle, Printer } from 'lucide-react';
import { Badge, Button, StatusBadge, useToast } from './ui';
import { UNIT_LABELS, errorMessage, formatDate, money, num } from '../lib/format';
import { activePayments, downloadInvoicePdf, printInvoice, shareInvoiceWhatsApp } from '../lib/invoice';

export default function InvoiceView({ sale, settings, actions }: { sale: any; settings: any; actions?: ReactNode }) {
  const { push } = useToast();
  const payments = activePayments(sale);
  const returns = sale.returns || [];
  const bizName = settings?.businessName || 'FRUIT Wholesale';

  const whatsapp = async () => {
    try {
      const mode = await shareInvoiceWhatsApp(sale, settings);
      push(mode === 'shared' ? 'Invoice shared.' : 'PDF downloaded. Attach it in the WhatsApp window.', 'info');
    } catch (error) {
      push(errorMessage(error), 'error');
    }
  };

  return (
    <div>
      <div className="no-print mb-3 flex flex-wrap items-center gap-2">
        <Button variant="secondary" size="sm" onClick={() => printInvoice(sale, settings)}>
          <Printer className="h-3.5 w-3.5" /> Print
        </Button>
        <Button variant="secondary" size="sm" onClick={() => downloadInvoicePdf(sale, settings)}>
          <Download className="h-3.5 w-3.5" /> Download PDF
        </Button>
        <Button variant="secondary" size="sm" onClick={() => void whatsapp()}>
          <MessageCircle className="h-3.5 w-3.5" /> WhatsApp
        </Button>
        {actions && <div className="ml-auto flex flex-wrap gap-2">{actions}</div>}
      </div>

      {sale.status === 'CANCELLED' && (
        <div className="mb-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs text-rose-700">
          <strong>Cancelled invoice.</strong> Reason: {sale.cancelReason || '—'} · {sale.cancelledBy?.name || '—'} · {sale.cancelledAt ? formatDate(sale.cancelledAt) : ''}. Stock and customer balance were reversed. This invoice is kept for audit.
        </div>
      )}

      <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b-2 border-brand-900 pb-4">
          <div className="flex items-start gap-3">
            {settings?.logoDataUrl && <img src={settings.logoDataUrl} alt="Logo" className="h-12 w-12 rounded-xl object-contain" />}
            <div>
              <h3 className="text-lg font-extrabold text-brand-900">{bizName}</h3>
              {settings?.address && <p className="max-w-xs text-[11px] leading-relaxed text-slate-500">{settings.address}</p>}
              <p className="text-[11px] text-slate-500">{settings?.phone}{settings?.phone && settings?.email ? ' · ' : ''}{settings?.email}</p>
              {settings?.gstEnabled && settings?.gstin && <p className="text-[11px] text-slate-500">GSTIN: {settings.gstin}</p>}
            </div>
          </div>
          <div className="sm:text-right">
            <div className="text-lg font-extrabold tracking-widest text-brand-900">{sale.status === 'CANCELLED' ? 'CANCELLED INVOICE' : 'TAX INVOICE'}</div>
            <div className="mt-1 text-sm font-bold text-slate-800">{sale.invoiceNo}</div>
            <div className="text-xs text-slate-500">{formatDate(sale.date)}</div>
            <div className="mt-1"><StatusBadge status={sale.status} /></div>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap justify-between gap-4 text-sm">
          <div>
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Bill to</div>
            <div className="font-bold text-slate-900">{sale.customer?.name}</div>
            <div className="text-xs text-slate-500">{sale.customer?.code}{sale.customer?.mobile ? ` · ${sale.customer.mobile}` : ''}</div>
            {sale.customer?.address && <div className="max-w-xs text-xs text-slate-500">{sale.customer.address}</div>}
          </div>
          <div className="text-xs text-slate-500 sm:text-right">
            <div>Created by: <span className="font-medium text-slate-700">{sale.createdBy?.name || '—'}</span></div>
            <div>Source: <span className="font-medium text-slate-700">{sale.source === 'OFFLINE' ? 'Offline billing (synced)' : 'Online'}</span></div>
            {sale.clientTxnId && <div className="max-w-[220px] truncate">Ref: {sale.clientTxnId}</div>}
          </div>
        </div>

        <div className="table-wrap mt-4">
          <table className="table min-w-[620px]">
            <thead>
              <tr><th>#</th><th>Item</th><th className="text-right">Qty</th><th>Unit</th><th className="text-right">Weight (KG)</th><th className="text-right">Rate</th><th className="text-right">Discount</th><th className="text-right">Amount</th></tr>
            </thead>
            <tbody>
              {(sale.items || []).map((item: any, idx: number) => (
                <tr key={item.id}>
                  <td className="text-slate-400">{idx + 1}</td>
                  <td>
                    <div className="font-semibold text-slate-800">{item.product?.fruitName}{item.product?.variety ? ` - ${item.product.variety}` : ''}</div>
                    {item.lots?.length > 0 && (
                      <div className="mt-0.5 text-[10px] text-slate-400">FIFO lots: {item.lots.map((l: any) => `${l.lot?.lotNo} (${num(l.weightKg).toFixed(3)} kg)`).join(', ')}</div>
                    )}
                  </td>
                  <td className="text-right">{num(item.quantity).toFixed(3).replace(/\.?0+$/, '')}</td>
                  <td>{UNIT_LABELS[item.unit] || item.unit}</td>
                  <td className="text-right">{num(item.weightKg).toFixed(3)}</td>
                  <td className="text-right whitespace-nowrap">{money(item.rate)} <span className="text-[10px] text-slate-400">/{UNIT_LABELS[item.rateUnit] || item.rateUnit}</span></td>
                  <td className="text-right">{num(item.discount) + num(item.invoiceDiscountShare) > 0 ? money(num(item.discount) + num(item.invoiceDiscountShare)) : '—'}</td>
                  <td className="text-right font-semibold">{money(item.netAmount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="mt-4 flex flex-col gap-4 sm:flex-row sm:justify-between">
          <div className="max-w-md space-y-2 text-xs text-slate-500">
            {sale.notes && <div><span className="font-semibold text-slate-600">Notes:</span> {sale.notes}</div>}
            {payments.length > 0 && (
              <div>
                <div className="font-semibold text-slate-600">Payments applied</div>
                {payments.map((p: any) => (
                  <div key={`${p.paymentNo}-${p.method}-${p.amount}`} className="flex flex-wrap gap-x-2">
                    <span className="font-mono">{p.paymentNo}</span><span>{p.method}</span><span>{formatDate(p.date)}</span><span className="font-semibold text-slate-700">{money(p.amount)}</span>
                  </div>
                ))}
              </div>
            )}
            {settings?.gstEnabled && num(sale.taxAmount) > 0 && (
              <div>GST included @ {num(sale.taxRate)}%: <strong>{money(sale.taxAmount)}</strong> (taxable value {money(num(sale.netSales) - num(sale.taxAmount))})</div>
            )}
          </div>
          <div className="w-full space-y-1.5 text-sm sm:w-72">
            <SummaryLine label="Subtotal" value={money(sale.subtotal)} />
            <SummaryLine label="Item discount" value={`- ${money(sale.itemDiscount)}`} />
            <SummaryLine label="Invoice discount" value={`- ${money(sale.invoiceDiscount)}`} />
            <SummaryLine label="Net sales" value={money(sale.netSales)} bold />
            {num(sale.creditAmount) > 0 && <SummaryLine label="Credit notes / returns" value={`- ${money(sale.creditAmount)}`} />}
            <SummaryLine label="Payments applied" value={money(sale.paidAmount)} />
            <div className="flex justify-between border-t border-slate-200 pt-2 text-base font-extrabold text-brand-900">
              <span>Balance due</span><span>{money(sale.balanceDue)}</span>
            </div>
            {sale.status !== 'CANCELLED' && sale.paidAmount > 0 && (
              <div className="text-right text-[10px] text-slate-400">FIFO COGS {money(sale.cogs)} · Gross profit {money(num(sale.netSales) - num(sale.creditAmount) - num(sale.cogs))}</div>
            )}
          </div>
        </div>

        {returns.length > 0 && (
          <div className="mt-5 rounded-xl border border-amber-200 bg-amber-50/60 p-3">
            <div className="mb-2 text-xs font-bold uppercase tracking-wider text-amber-800">Credit notes / returns</div>
            <div className="space-y-2">
              {returns.map((r: any) => (
                <div key={r.id} className="rounded-lg bg-white/70 px-3 py-2 text-xs text-slate-700">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold">{r.returnNo} · {formatDate(r.date)} · {r.reason}</span>
                    <span className="font-bold text-amber-800">{money(r.totalAmount)}</span>
                  </div>
                  <div className="mt-1 text-[11px] text-slate-500">
                    {(r.items || []).map((it: any, idx: number) => `${it.product?.fruitName || ''} ${num(it.weightKg).toFixed(3)} kg (restocked ${num(it.restockWeightKg).toFixed(3)}, damaged ${num(it.damagedWeightKg).toFixed(3)})`).join(' · ')}
                    {r.refund ? ` · Refund ${money(r.refund.amount)} via ${r.refund.method} (${r.refund.refundNo})` : ' · Customer credit'}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
        <div className="mt-5 border-t border-slate-200 pt-3 text-[11px] leading-relaxed text-slate-400">
          {settings?.invoiceFooter || 'Thank you for your business.'}
          <Badge tone="slate" className="ml-2">Computer generated</Badge>
        </div>
      </div>
    </div>
  );
}

function SummaryLine({ label, value, bold }: { label: string; value: string; bold?: boolean }) {
  return (
    <div className={`flex justify-between border-b border-dashed border-slate-200 pb-1.5 ${bold ? 'font-bold text-slate-900' : 'text-slate-600'}`}>
      <span>{label}</span><span>{value}</span>
    </div>
  );
}
