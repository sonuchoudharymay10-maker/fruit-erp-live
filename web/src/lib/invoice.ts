import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { METHOD_LABELS, UNIT_LABELS, formatDate, money, num } from './format';

type AnyRecord = Record<string, any>;

function esc(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function rs(paise: number): string {
  return money(paise).replace('₹', 'Rs. ');
}

export function activePayments(sale: AnyRecord): { paymentNo: string; method: string; date: string; amount: number; reference: string; source: string }[] {
  return (sale.payments || [])
    .map((alloc: AnyRecord) => ({
      paymentNo: alloc.payment?.paymentNo || '',
      method: alloc.payment?.method || '',
      date: alloc.payment?.date || sale.date,
      amount: Math.max(0, num(alloc.amount) - num(alloc.reversedAmount)),
      reference: alloc.payment?.reference || '',
      source: alloc.payment?.source || '',
    }))
    .filter((p: { amount: number }) => p.amount > 0);
}

export function invoiceBusiness(sale: AnyRecord, settings: AnyRecord | null): { name: string; address: string; phone: string; email: string; gstin: string; footer: string } {
  return {
    name: settings?.businessName || 'FRUIT Wholesale',
    address: settings?.address || '',
    phone: settings?.phone || '',
    email: settings?.email || '',
    gstin: settings?.gstEnabled ? settings?.gstin || '' : '',
    footer: settings?.invoiceFooter || 'Thank you for your business.',
  };
}

export function buildInvoiceHtml(sale: AnyRecord, settings: AnyRecord | null): string {
  const biz = invoiceBusiness(sale, settings);
  const payments = activePayments(sale);
  const rows = (sale.items || [])
    .map((item: AnyRecord, idx: number) => {
      const name = `${item.product?.fruitName || ''}${item.product?.variety ? ` - ${item.product.variety}` : ''}`;
      const discount = num(item.discount) + num(item.invoiceDiscountShare);
      return `<tr>
        <td>${idx + 1}</td><td><strong>${esc(name)}</strong></td><td class="r">${num(item.quantity).toFixed(3).replace(/\.?0+$/, '')}</td>
        <td>${esc(UNIT_LABELS[item.unit] || item.unit)}</td><td class="r">${num(item.weightKg).toFixed(3)}</td>
        <td class="r">${esc(rs(num(item.rate)))}</td><td class="r">${discount ? esc(rs(discount)) : '-'}</td><td class="r">${esc(rs(num(item.netAmount)))}</td>
      </tr>`;
    })
    .join('');
  const logo = settings?.logoDataUrl ? `<img src="${esc(settings.logoDataUrl)}" alt="Logo" class="logo" />` : '';
  const taxLine =
    settings?.gstEnabled && num(sale.taxAmount) > 0
      ? `<div class="muted">GST included @ ${num(sale.taxRate)}%: ${esc(rs(num(sale.taxAmount)))} (taxable value ${esc(rs(num(sale.netSales) - num(sale.taxAmount)))})</div>`
      : '';
  const payRows = payments.length
    ? `<div class="pay"><strong>Payments applied:</strong> ${payments.map((p) => `${esc(METHOD_LABELS[p.method] || p.method)} ${esc(rs(p.amount))} (${esc(p.paymentNo)})`).join(' · ')}</div>`
    : '';
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(sale.invoiceNo)} - ${esc(biz.name)}</title><style>
    *{box-sizing:border-box}body{font-family:"Segoe UI",Arial,sans-serif;color:#0f172a;margin:0;padding:28px;font-size:12px;line-height:1.45}
    .head{display:flex;justify-content:space-between;gap:20px;border-bottom:3px solid #0f3d2e;padding-bottom:14px}
    .brand{display:flex;gap:12px;align-items:flex-start}.logo{max-height:62px;max-width:150px;object-fit:contain}
    h1{font-size:60px;font-size:21px;margin:0;color:#0f3d2e} .muted{color:#64748b;font-size:11px}
    .inv-title{font-size:19px;font-weight:800;letter-spacing:.08em;color:#0f3d2e;text-align:right}
    .meta{display:flex;justify-content:space-between;gap:20px;margin:16px 0}
    .box{background:#f4f8f5;border:1px solid #dbe7df;border-radius:10px;padding:10px 12px;min-width:230px}
    table{width:100%;border-collapse:collapse;margin-top:12px}th{background:#0f3d2e;color:#fff;text-align:left;padding:7px 8px;font-size:10px;text-transform:uppercase;letter-spacing:.04em}
    td{padding:7px 8px;border-bottom:1px solid #e2e8f0;vertical-align:top}.r{text-align:right;white-space:nowrap}
    .totals{display:flex;justify-content:space-between;gap:24px;margin-top:14px;align-items:flex-start}
    .notes{flex:1;font-size:11px;color:#475569}.summary{width:290px}.summary .line{display:flex;justify-content:space-between;padding:4px 0;border-bottom:1px dashed #cbd5e1}
    .summary .grand{font-size:15px;font-weight:800;color:#0f3d2e;border-bottom:none;padding-top:8px}.summary .due{font-weight:700;color:#b91c1c}
    .pay{margin-top:10px;font-size:11px;color:#334155}.footer{margin-top:22px;border-top:1px solid #cbd5e1;padding-top:10px;font-size:10px;color:#64748b}
    .cancel{display:inline-block;margin-top:8px;border:2px solid #b91c1c;color:#b91c1c;font-weight:800;padding:4px 10px;border-radius:6px;transform:rotate(-2deg)}
    @page{size:A4;margin:10mm}@media print{body{padding:0}.no-print{display:none}}
  </style></head><body>
    <div class="head">
      <div class="brand">${logo}<div><h1>${esc(biz.name)}</h1><div class="muted">${esc(biz.address)}</div><div class="muted">${biz.phone ? `Phone: ${esc(biz.phone)}` : ''}${biz.email ? ` · ${esc(biz.email)}` : ''}</div>${biz.gstin ? `<div class="muted">GSTIN: ${esc(biz.gstin)}</div>` : ''}</div></div>
      <div><div class="inv-title">TAX INVOICE</div><div class="muted" style="text-align:right;margin-top:5px">Original for recipient</div></div>
    </div>
    <div class="meta">
      <div class="box"><div class="muted">BILL TO</div><strong>${esc(sale.customer?.name || '')}</strong><div>${esc(sale.customer?.code || '')}</div><div>${esc(sale.customer?.mobile || '')}</div><div>${esc(sale.customer?.address || '')}</div></div>
      <div class="box" style="min-width:250px"><div><strong>Invoice No:</strong> ${esc(sale.invoiceNo)}</div><div><strong>Invoice Date:</strong> ${esc(formatDate(sale.date))}</div><div><strong>Status:</strong> ${esc(sale.status)}</div>${sale.source === 'OFFLINE' ? '<div><strong>Source:</strong> Offline billing (synced)</div>' : ''}</div>
    </div>
    ${sale.status === 'CANCELLED' ? `<div class="cancel">CANCELLED — ${esc(sale.cancelReason || '')}</div>` : ''}
    <table><thead><tr><th>#</th><th>Item</th><th class="r">Qty</th><th>Unit</th><th class="r">Weight (KG)</th><th class="r">Rate</th><th class="r">Discount</th><th class="r">Amount</th></tr></thead>
    <tbody>${rows}</tbody></table>
    <div class="totals">
      <div class="notes">
        ${sale.notes ? `<div><strong>Notes:</strong> ${esc(sale.notes)}</div>` : ''}
        ${payRows}
        ${taxLine}
        <div style="margin-top:8px" class="muted">Actual weight is recorded for every lot. Goods checked and accepted in good condition.</div>
      </div>
      <div class="summary">
        <div class="line"><span>Subtotal</span><span>${esc(rs(num(sale.subtotal)))}</span></div>
        <div class="line"><span>Item Discount</span><span>- ${esc(rs(num(sale.itemDiscount)))}</span></div>
        <div class="line"><span>Invoice Discount</span><span>- ${esc(rs(num(sale.invoiceDiscount)))}</span></div>
        <div class="line grand"><span>Net Sales</span><span>${esc(rs(num(sale.netSales)))}</span></div>
        ${num(sale.creditAmount) > 0 ? `<div class="line"><span>Credit Notes / Returns</span><span>- ${esc(rs(num(sale.creditAmount)))}</span></div>` : ''}
        <div class="line"><span>Payments Applied</span><span>${esc(rs(num(sale.paidAmount)))}</span></div>
        <div class="line due"><span>Balance Due</span><span>${esc(rs(num(sale.balanceDue)))}</span></div>
      </div>
    </div>
    <div class="footer">${esc(biz.footer)}<br/>This is a computer-generated invoice from FRUIT ERP.</div>
  </body></html>`;
}

export function printInvoice(sale: AnyRecord, settings: AnyRecord | null): void {
  const win = window.open('', '_blank', 'width=900,height=1000');
  if (!win) {
    window.alert('Please allow pop-ups for this site to print invoices.');
    return;
  }
  win.document.write(buildInvoiceHtml(sale, settings));
  win.document.close();
  win.focus();
  window.setTimeout(() => win.print(), 350);
}

export function buildInvoicePdf(sale: AnyRecord, settings: AnyRecord | null): jsPDF {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  const biz = invoiceBusiness(sale, settings);
  const payments = activePayments(sale);

  doc.setFillColor(15, 61, 46);
  doc.rect(0, 0, pageW, 78, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(17);
  doc.text(biz.name, 36, 33);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  if (biz.address) doc.text(biz.address.slice(0, 95), 36, 47);
  doc.text([biz.phone ? `Phone: ${biz.phone}` : '', biz.email, biz.gstin ? `GSTIN: ${biz.gstin}` : ''].filter(Boolean).join('  |  ').slice(0, 110), 36, 60);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text(sale.status === 'CANCELLED' ? 'CANCELLED INVOICE' : 'TAX INVOICE', pageW - 36, 36, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(`Invoice No: ${sale.invoiceNo}`, pageW - 36, 52, { align: 'right' });
  doc.text(`Date: ${formatDate(sale.date)}`, pageW - 36, 64, { align: 'right' });

  doc.setTextColor(30, 41, 59);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.text('BILL TO', 36, 100);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.text(String(sale.customer?.name || ''), 36, 114);
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.text(`${sale.customer?.code || ''}${sale.customer?.mobile ? `  |  ${sale.customer.mobile}` : ''}`, 36, 127);
  if (sale.customer?.address) doc.text(String(sale.customer.address).slice(0, 90), 36, 139);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(30, 41, 59);
  doc.text(`Status: ${sale.status}${sale.source === 'OFFLINE' ? '  |  Offline billing synced' : ''}`, pageW - 36, 114, { align: 'right' });

  const body = (sale.items || []).map((item: AnyRecord, idx: number) => [
    String(idx + 1),
    `${item.product?.fruitName || ''}${item.product?.variety ? ` - ${item.product.variety}` : ''}`,
    num(item.quantity).toFixed(3).replace(/\.?0+$/, ''),
    UNIT_LABELS[item.unit] || item.unit,
    num(item.weightKg).toFixed(3),
    rs(num(item.rate)),
    num(item.discount) + num(item.invoiceDiscountShare) > 0 ? rs(num(item.discount) + num(item.invoiceDiscountShare)) : '-',
    rs(num(item.netAmount)),
  ]);
  autoTable(doc, {
    head: [['#', 'Item', 'Qty', 'Unit', 'Weight (KG)', 'Rate', 'Discount', 'Amount']],
    body,
    startY: 154,
    margin: { left: 36, right: 36, bottom: 50 },
    styles: { fontSize: 8, cellPadding: 5, textColor: [30, 41, 59] },
    headStyles: { fillColor: [22, 129, 82], textColor: 255, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [246, 250, 247] },
    columnStyles: { 0: { cellWidth: 20 }, 2: { halign: 'right' }, 4: { halign: 'right' }, 5: { halign: 'right' }, 6: { halign: 'right' }, 7: { halign: 'right' } },
  });
  const table = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable;
  let y = (table?.finalY || 200) + 18;

  const totals: [string, string, boolean?][] = [
    ['Subtotal', rs(num(sale.subtotal))],
    ['Item Discount', `- ${rs(num(sale.itemDiscount))}`],
    ['Invoice Discount', `- ${rs(num(sale.invoiceDiscount))}`],
    ['Net Sales', rs(num(sale.netSales)), true],
  ];
  if (num(sale.creditAmount) > 0) totals.push(['Credit Notes / Returns', `- ${rs(num(sale.creditAmount))}`]);
  totals.push(['Payments Applied', rs(num(sale.paidAmount))], ['Balance Due', rs(num(sale.balanceDue)), true]);

  doc.setFontSize(9);
  let ty = y;
  const leftX = pageW - 255;
  const rightX = pageW - 36;
  for (const [label, value, bold] of totals) {
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.setTextColor(30, 41, 59);
    doc.text(label, leftX, ty);
    doc.text(value, rightX, ty, { align: 'right' });
    doc.setDrawColor(226, 232, 240);
    doc.line(leftX, ty + 4, rightX, ty + 4);
    ty += 16;
  }

  // Left-side notes and payment details.
  doc.setFontSize(8);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(71, 85, 105);
  let ly = y;
  if (sale.notes) {
    doc.text(doc.splitTextToSize(`Notes: ${sale.notes}`, pageW - 340), 36, ly);
    ly += 22;
  }
  if (payments.length > 0) {
    doc.setFont('helvetica', 'bold');
    doc.text('Payments applied to this invoice:', 36, ly);
    ly += 13;
    doc.setFont('helvetica', 'normal');
    for (const p of payments) {
      doc.text(`${p.paymentNo}  ${METHOD_LABELS[p.method] || p.method}  ${formatDate(p.date)}  -  ${rs(p.amount)}`, 36, ly);
      ly += 12;
    }
  }
  if (settings?.gstEnabled && num(sale.taxAmount) > 0) {
    doc.text(`GST included @ ${num(sale.taxRate)}%: ${rs(num(sale.taxAmount))} (taxable value ${rs(num(sale.netSales) - num(sale.taxAmount))})`, 36, ly);
    ly += 12;
  }

  const footerY = Math.max(ty, ly) + 24;
  doc.setDrawColor(203, 213, 225);
  doc.line(36, footerY, pageW - 36, footerY);
  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text(doc.splitTextToSize(biz.footer, pageW - 72), 36, footerY + 14);
  doc.text('Computer-generated invoice - FRUIT ERP', 36, footerY + 38);
  doc.text(`Printed ${new Date().toLocaleString('en-IN')}`, pageW - 36, footerY + 38, { align: 'right' });
  return doc;
}

export function downloadInvoicePdf(sale: AnyRecord, settings: AnyRecord | null): void {
  buildInvoicePdf(sale, settings).save(`${sale.invoiceNo}.pdf`);
}

export async function shareInvoiceWhatsApp(sale: AnyRecord, settings: AnyRecord | null): Promise<'shared' | 'downloaded'> {
  const doc = buildInvoicePdf(sale, settings);
  const filename = `${sale.invoiceNo}.pdf`;
  const blob = doc.output('blob');
  const summary = `Invoice ${sale.invoiceNo} dated ${formatDate(sale.date)} from ${invoiceBusiness(sale, settings).name}. Net amount: ${money(num(sale.netSales))}. Balance due: ${money(num(sale.balanceDue))}.`;

  try {
    const file = new File([blob], filename, { type: 'application/pdf' });
    const nav = navigator as Navigator & { canShare?: (data: unknown) => boolean };
    if (nav.share && nav.canShare && nav.canShare({ files: [file] })) {
      await nav.share({ files: [file], title: `Invoice ${sale.invoiceNo}`, text: summary });
      return 'shared';
    }
  } catch {
    // If native sharing is cancelled or unavailable, fall back to download + WhatsApp Web.
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);

  const digits = String(sale.customer?.mobile || '').replace(/\D/g, '');
  const phone = digits.length === 10 ? `91${digits}` : digits.length > 10 ? digits : '';
  const text = `${summary}\nThe PDF invoice (${filename}) has been downloaded. Please attach it here.`;
  window.open(`https://wa.me/${phone}?text=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer');
  return 'downloaded';
}
