import { PaymentMethod } from '@prisma/client';
import { prisma } from '../prisma';
import { DAY_MS, ds } from '../utils';
import { buildSalesReport } from './reportsSales';
import { buildReport, c, dayLabel, endOfDate, ReportResult, Row } from './reportUtils';

function eachDay(fromDate: Date, toDate: Date): string[] {
  const days: string[] = [];
  for (let t = fromDate.getTime(); t <= toDate.getTime(); t += DAY_MS) days.push(new Date(t).toISOString().slice(0, 10));
  return days;
}

export async function buildAccountsReport(type: string, fromDate: Date, toDate: Date): Promise<ReportResult> {
  const from = ds(fromDate);
  const to = ds(toDate);
  const range = { gte: fromDate, lte: endOfDate(toDate) };

  if (type === 'gross_profit') {
    const daily = await buildSalesReport('daily_sales', fromDate, toDate, {});
    const rows: Row[] = daily.rows.map((r) => {
      const netRevenue = Number(r.netRevenue);
      const grossProfit = Number(r.grossProfit);
      return {
        date: r.date, label: r.label, invoices: r.invoices, netRevenue, cogs: r.cogs, grossProfit,
        grossMarginPct: netRevenue > 0 ? Math.round((grossProfit / netRevenue) * 10000) / 100 : 0,
      };
    });
    return buildReport({
      type, title: 'Gross Profit',
      columns: [c('date', 'Date', 'date'), c('label', 'Day'), c('invoices', 'Invoices', 'number'), c('netRevenue', 'Net Revenue', 'money'), c('cogs', 'COGS', 'money'), c('grossProfit', 'Gross Profit', 'money'), c('grossMarginPct', 'Gross Margin %', 'percent')],
      rows, totals: ['invoices', 'netRevenue', 'cogs', 'grossProfit'], from, to, dateFiltered: true,
      note: 'Net revenue is invoice net sales less credit notes dated in the period. COGS is original FIFO cost less cost restored by returns in the period.',
    });
  }

  if (type === 'net_profit') {
    const [dailySales, expenses, wastages, adjustments] = await Promise.all([
      buildSalesReport('daily_sales', fromDate, toDate, {}),
      prisma.expense.findMany({ where: { date: range, voided: false }, select: { date: true, amount: true } }),
      prisma.wastage.findMany({ where: { date: range }, select: { date: true, cost: true } }),
      prisma.stockAdjustment.findMany({ where: { date: range, status: 'APPROVED', costImpact: { lt: 0 } }, select: { date: true, costImpact: true } }),
    ]);
    const salesMap = new Map(dailySales.rows.map((r) => [String(r.date), r]));
    const expMap = new Map<string, number>();
    const wasMap = new Map<string, number>();
    const adjMap = new Map<string, number>();
    for (const e of expenses) expMap.set(ds(e.date), (expMap.get(ds(e.date)) || 0) + e.amount);
    for (const w of wastages) wasMap.set(ds(w.date), (wasMap.get(ds(w.date)) || 0) + w.cost);
    for (const a of adjustments) adjMap.set(ds(a.date), (adjMap.get(ds(a.date)) || 0) + Math.abs(a.costImpact));
    const rows: Row[] = eachDay(fromDate, toDate).map((day) => {
      const s = salesMap.get(day);
      const netRevenue = Number(s?.netRevenue || 0);
      const cogs = Number(s?.cogs || 0);
      const grossProfit = netRevenue - cogs;
      const opex = expMap.get(day) || 0;
      const wastage = wasMap.get(day) || 0;
      const adj = adjMap.get(day) || 0;
      return {
        date: day, label: dayLabel(day), netRevenue, cogs, grossProfit, operatingExpenses: opex,
        wastageCost: wastage, adjustmentLoss: adj, netOperatingProfit: grossProfit - opex - wastage - adj,
      };
    });
    return buildReport({
      type, title: 'Net Operating Profit',
      columns: [c('date', 'Date', 'date'), c('label', 'Day'), c('netRevenue', 'Net Revenue', 'money'), c('cogs', 'COGS', 'money'), c('grossProfit', 'Gross Profit', 'money'), c('operatingExpenses', 'Operating Expenses', 'money'), c('wastageCost', 'Wastage Cost', 'money'), c('adjustmentLoss', 'Stock Adjustment Loss', 'money'), c('netOperatingProfit', 'Net Operating Profit', 'money')],
      rows, totals: ['netRevenue', 'cogs', 'grossProfit', 'operatingExpenses', 'wastageCost', 'adjustmentLoss', 'netOperatingProfit'], from, to, dateFiltered: true,
      note: 'Net operating profit = gross profit - operating expenses - wastage cost - approved stock adjustment losses. Landed purchase costs are already inside COGS.',
    });
  }

  if (type === 'cogs_report') {
    const invoices = await prisma.sale.findMany({
      where: { date: range, status: { not: 'CANCELLED' } },
      include: { customer: { select: { name: true } } },
      orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
    });
    const rows: Row[] = invoices.map((inv) => ({
      date: ds(inv.date), invoiceNo: inv.invoiceNo, customer: inv.customer.name, status: inv.status,
      netSales: inv.netSales, returns: inv.creditAmount, cogs: inv.cogs, grossProfit: inv.netSales - inv.creditAmount - inv.cogs,
    }));
    return buildReport({
      type, title: 'Cost of Goods Sold (Invoice-wise)',
      columns: [c('date', 'Date', 'date'), c('invoiceNo', 'Invoice No'), c('customer', 'Customer'), c('status', 'Status'), c('netSales', 'Net Sales', 'money'), c('returns', 'Credit Notes', 'money'), c('cogs', 'COGS (FIFO)', 'money'), c('grossProfit', 'Gross Profit', 'money')],
      rows, totals: ['netSales', 'returns', 'cogs', 'grossProfit'], from, to, dateFiltered: true,
      note: 'COGS is the actual FIFO lot cost remaining against each invoice. Cost of restocked returns is removed from COGS.',
    });
  }

  if (type === 'operating_expenses') {
    const expenses = await prisma.expense.findMany({
      where: { date: range, voided: false },
      include: { createdBy: { select: { name: true } } },
      orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
    });
    const rows: Row[] = expenses.map((e) => ({
      date: ds(e.date), expenseNo: e.expenseNo, category: e.category, description: e.description,
      method: e.method, reference: e.reference, amount: e.amount, user: e.createdBy.name,
    }));
    return buildReport({
      type, title: 'Operating Expenses',
      columns: [c('date', 'Date', 'date'), c('expenseNo', 'Expense No'), c('category', 'Category'), c('description', 'Description'), c('method', 'Method'), c('reference', 'Reference'), c('amount', 'Amount', 'money'), c('user', 'Recorded By')],
      rows, totals: ['amount'], from, to, dateFiltered: true,
      note: 'Direct purchase charges (transport, loading, unloading) are part of inventory landed cost and are not operating expenses.',
    });
  }

  // cash_summary / upi_summary / bank_summary
  const method: PaymentMethod = type === 'cash_summary' ? 'CASH' : type === 'upi_summary' ? 'UPI' : 'BANK';
  const [customerPayments, supplierPayments, expenses, refunds] = await Promise.all([
    prisma.customerPayment.groupBy({ by: ['date'], where: { date: range, method }, _sum: { amount: true } }),
    prisma.supplierPayment.groupBy({ by: ['date'], where: { date: range, method }, _sum: { amount: true } }),
    prisma.expense.groupBy({ by: ['date'], where: { date: range, method, voided: false }, _sum: { amount: true } }),
    prisma.refund.groupBy({ by: ['date'], where: { date: range, method }, _sum: { amount: true } }),
  ]);
  const inMap = new Map(customerPayments.map((r) => [ds(r.date), r._sum.amount || 0]));
  const outMap = new Map<string, number>();
  for (const r of supplierPayments) outMap.set(ds(r.date), (outMap.get(ds(r.date)) || 0) + (r._sum.amount || 0));
  for (const r of expenses) outMap.set(ds(r.date), (outMap.get(ds(r.date)) || 0) + (r._sum.amount || 0));
  for (const r of refunds) outMap.set(ds(r.date), (outMap.get(ds(r.date)) || 0) + (r._sum.amount || 0));
  const days = eachDay(fromDate, toDate).filter((day) => inMap.has(day) || outMap.has(day));
  const rows: Row[] = days.map((day) => {
    const inflows = inMap.get(day) || 0;
    const outflows = outMap.get(day) || 0;
    return { date: day, label: dayLabel(day), inflows, outflows, net: inflows - outflows };
  });
  const label = method === 'CASH' ? 'Cash' : method === 'UPI' ? 'UPI' : 'Bank';
  return buildReport({
    type, title: `${label} Summary`,
    columns: [c('date', 'Date', 'date'), c('label', 'Day'), c('inflows', `Customer Receipts (${label})`, 'money'), c('outflows', `Supplier Payments + Expenses + Refunds (${label})`, 'money'), c('net', 'Net Flow', 'money')],
    rows, totals: ['inflows', 'outflows', 'net'], from, to, dateFiltered: true,
    note: `Shows actual ${label.toLowerCase()} receipts and payments in the period. It is a flow summary, not a bank reconciliation. Opening balances are not tracked.`,
  });
}
