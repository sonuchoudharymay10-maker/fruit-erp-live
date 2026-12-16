import * as XLSX from 'xlsx';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { formatDate, money, num, qty } from './format';

export interface ExportColumn {
  key: string;
  label: string;
  type?: string;
  align?: string;
}

export type ExportRow = Record<string, unknown>;

function isNumericType(type?: string): boolean {
  return type === 'money' || type === 'number' || type === 'weight' || type === 'percent';
}

function excelValue(value: unknown, type?: string): string | number {
  if (value === null || value === undefined) return '';
  if (type === 'money') return Math.round(Number(value) || 0) / 100;
  if (type === 'number' || type === 'weight' || type === 'percent') return Number(value) || 0;
  return String(value);
}

function displayValue(value: unknown, type?: string): string {
  if (value === null || value === undefined || value === '') return '';
  if (type === 'money') return money(Number(value));
  if (type === 'number') return qty(value);
  if (type === 'weight') return num(value).toFixed(3);
  if (type === 'percent') return `${num(value).toFixed(2)}%`;
  if (type === 'date') return formatDate(String(value));
  return String(value);
}

function pdfValue(value: unknown, type?: string): string {
  return displayValue(value, type).replace(/₹/g, 'Rs. ');
}

function safeName(name: string): string {
  return name.replace(/[^a-z0-9._-]+/gi, '-').replace(/^-+|-+$/g, '').toLowerCase() || 'report';
}

function csvCell(value: string): string {
  if (/[",\n]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}

export function exportCsv(filename: string, columns: ExportColumn[], rows: ExportRow[]): void {
  const header = columns.map((c) => csvCell(c.label)).join(',');
  const lines = rows.map((row) =>
    columns
      .map((col) => {
        const value = excelValue(row[col.key], col.type);
        return csvCell(isNumericType(col.type) && col.type !== 'date' ? String(value) : String(value));
      })
      .join(','),
  );
  const blob = new Blob([`\uFEFF${[header, ...lines].join('\r\n')}`], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeName(filename)}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function exportExcel(filename: string, title: string, columns: ExportColumn[], rows: ExportRow[], totals?: Record<string, number>): void {
  const aoa: (string | number)[][] = [columns.map((c) => c.label)];
  for (const row of rows) aoa.push(columns.map((col) => excelValue(row[col.key], col.type)));
  if (totals) {
    aoa.push(columns.map((col, idx) => (idx === 0 ? 'TOTAL' : totals[col.key] !== undefined ? excelValue(totals[col.key], col.type) : '')));
  }
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = columns.map((col) => ({ wch: Math.min(42, Math.max(12, col.label.length + 3, isNumericType(col.type) ? 15 : 18)) }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, (title || 'Report').replace(/[\\/?*[\]:]/g, '').slice(0, 31) || 'Report');
  XLSX.writeFile(wb, `${safeName(filename)}.xlsx`);
}

export function exportPdf(
  filename: string,
  title: string,
  subtitle: string,
  columns: ExportColumn[],
  rows: ExportRow[],
  totals?: Record<string, number>,
): void {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  doc.setFillColor(15, 61, 46);
  doc.rect(0, 0, pageW, 42, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(14);
  doc.setFont('helvetica', 'bold');
  doc.text(title, 30, 27);
  doc.setFontSize(8);
  doc.setFont('helvetica', 'normal');
  doc.text('FRUIT ERP', pageW - 30, 26, { align: 'right' });
  doc.setTextColor(71, 85, 105);
  doc.setFontSize(8.5);
  doc.text(subtitle, 30, 57);

  const body = rows.map((row) => columns.map((col) => pdfValue(row[col.key], col.type)));
  if (totals) body.push(columns.map((col, idx) => (idx === 0 ? 'TOTAL' : totals[col.key] !== undefined ? pdfValue(totals[col.key], col.type) : '')));

  autoTable(doc, {
    head: [columns.map((col) => col.label)],
    body,
    startY: 66,
    margin: { left: 24, right: 24, bottom: 34 },
    styles: { fontSize: 7, cellPadding: 4, overflow: 'linebreak', textColor: [51, 65, 85] },
    headStyles: { fillColor: [22, 129, 82], textColor: 255, fontSize: 7, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [246, 250, 247] },
    columnStyles: Object.fromEntries(columns.map((col, idx) => [idx, { halign: isNumericType(col.type) ? 'right' : 'left' }])),
    didParseCell: (data) => {
      if (totals && data.section === 'body' && data.row.index === body.length - 1) {
        data.cell.styles.fontStyle = 'bold';
        data.cell.styles.fillColor = [232, 245, 237];
      }
    },
  });

  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i += 1) {
    doc.setPage(i);
    doc.setFontSize(7);
    doc.setTextColor(120, 130, 145);
    doc.text(`Generated ${new Date().toLocaleString('en-IN')}`, 24, doc.internal.pageSize.getHeight() - 16);
    doc.text(`Page ${i} of ${pages}`, pageW - 24, doc.internal.pageSize.getHeight() - 16, { align: 'right' });
  }
  doc.save(`${safeName(filename)}.pdf`);
}

export function printTable(title: string, subtitle: string, columns: ExportColumn[], rows: ExportRow[], totals?: Record<string, number>): void {
  const win = window.open('', '_blank', 'width=1100,height=760');
  if (!win) {
    window.alert('Please allow pop-ups for this site to print reports.');
    return;
  }
  const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const head = columns.map((col) => `<th style="text-align:${isNumericType(col.type) ? 'right' : 'left'}">${esc(col.label)}</th>`).join('');
  const body = rows
    .map(
      (row) =>
        `<tr>${columns
          .map((col) => `<td style="text-align:${isNumericType(col.type) ? 'right' : 'left'}">${esc(displayValue(row[col.key], col.type))}</td>`)
          .join('')}</tr>`,
    )
    .join('');
  const foot = totals
    ? `<tfoot><tr>${columns
        .map((col, idx) => `<td style="text-align:${isNumericType(col.type) ? 'right' : 'left'}">${idx === 0 ? 'TOTAL' : totals[col.key] !== undefined ? esc(displayValue(totals[col.key], col.type)) : ''}</td>`)
        .join('')}</tr></tfoot>`
    : '';
  win.document.write(`<!doctype html><html><head><title>${esc(title)}</title><style>
    body{font-family:Segoe UI,Arial,sans-serif;color:#1e293b;margin:24px;font-size:11px}
    h1{font-size:18px;margin:0 0 4px;color:#0f3d2e} .sub{color:#64748b;margin-bottom:14px;font-size:11px}
    table{width:100%;border-collapse:collapse} th{background:#0f3d2e;color:#fff;padding:6px 7px;font-size:10px;text-transform:uppercase;letter-spacing:.03em}
    td{padding:5px 7px;border-bottom:1px solid #e2e8f0} tbody tr:nth-child(even){background:#f8fafc} tfoot td{font-weight:700;background:#ecfdf5;border-top:2px solid #0f3d2e}
    thead{display:table-header-group} tr{page-break-inside:avoid} @page{size:A4 landscape;margin:10mm}
  </style></head><body><h1>${esc(title)}</h1><div class="sub">${esc(subtitle)}</div><table><thead><tr>${head}</tr></thead><tbody>${body || `<tr><td colspan="${columns.length}" style="text-align:center;color:#94a3b8;padding:24px">No records</td></tr>`}</tbody>${foot}</table><script>window.onload=function(){setTimeout(function(){window.print();},250);};</script></body></html>`);
  win.document.close();
}
