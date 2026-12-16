import { Prisma } from '@prisma/client';
import { prisma } from '../prisma';
import { addDays, DAY_MS, ds, startOfWeek } from '../utils';
import { customerBalances, supplierBalances } from './ledger';
import {
  ageBucket,
  ageDays,
  buildReport,
  c,
  dayLabel,
  endOfDate,
  monthLabel,
  ReportResult,
  Row,
  sumBy,
} from './reportUtils';

async function loadSalesBase(fromDate: Date, toDate: Date) {
  const range = { gte: fromDate, lte: endOfDate(toDate) };
  const [invoices, returns] = await Promise.all([
    prisma.sale.findMany({
      where: { date: range, status: { not: 'CANCELLED' } },
      include: {
        customer: { select: { id: true, name: true, code: true, mobile: true } },
        items: {
          include: {
            product: { select: { id: true, fruitName: true, variety: true, sellingUnit: true } },
            lots: { select: { cost: true, restoredCost: true } },
          },
        },
        payments: { include: { payment: { select: { method: true, source: true } } } },
      },
      orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
    }),
    prisma.saleReturn.findMany({ where: { date: range }, select: { date: true, totalAmount: true, cogsReversed: true } }),
  ]);
  return { invoices, returns };
}

type SalesBase = Awaited<ReturnType<typeof loadSalesBase>>;

function buildPeriodRows(base: SalesBase, keyFn: (dateStr: string) => string) {
  const map = new Map<
    string,
    { key: string; invoices: number; grossSales: number; discounts: number; netSales: number; origCogs: number; returns: number; cogsRestored: number }
  >();
  const touch = (key: string) => {
    if (!map.has(key)) map.set(key, { key, invoices: 0, grossSales: 0, discounts: 0, netSales: 0, origCogs: 0, returns: 0, cogsRestored: 0 });
    return map.get(key)!;
  };
  for (const inv of base.invoices) {
    const row = touch(keyFn(ds(inv.date)));
    row.invoices += 1;
    row.grossSales += inv.subtotal;
    row.discounts += inv.discountTotal;
    row.netSales += inv.netSales;
    row.origCogs += sumBy(inv.items, (i) => sumBy(i.lots, (l) => l.cost));
  }
  for (const ret of base.returns) {
    const row = touch(keyFn(ds(ret.date)));
    row.returns += ret.totalAmount;
    row.cogsRestored += ret.cogsReversed;
  }
  return [...map.values()]
    .sort((a, b) => a.key.localeCompare(b.key))
    .map((r) => {
      const cogs = Math.max(0, r.origCogs - r.cogsRestored);
      const netRevenue = r.netSales - r.returns;
      return {
        key: r.key,
        invoices: r.invoices,
        grossSales: r.grossSales,
        discounts: r.discounts,
        netSales: r.netSales,
        returns: r.returns,
        netRevenue,
        cogs,
        grossProfit: netRevenue - cogs,
      };
    });
}

const PERIOD_COLUMNS = [
  c('invoices', 'Invoices', 'number'),
  c('grossSales', 'Gross Sales', 'money'),
  c('discounts', 'Discounts', 'money'),
  c('netSales', 'Invoice Net Sales', 'money'),
  c('returns', 'Returns / Credit Notes', 'money'),
  c('netRevenue', 'Net Revenue', 'money'),
  c('cogs', 'COGS', 'money'),
  c('grossProfit', 'Gross Profit', 'money'),
];
const PERIOD_TOTALS = ['invoices', 'grossSales', 'discounts', 'netSales', 'returns', 'netRevenue', 'cogs', 'grossProfit'];

export async function buildSalesReport(type: string, fromDate: Date, toDate: Date, query: Record<string, unknown>): Promise<ReportResult> {
  const from = ds(fromDate);
  const to = ds(toDate);

  if (type === 'daily_sales' || type === 'weekly_sales' || type === 'monthly_sales') {
    const base = await loadSalesBase(fromDate, toDate);
    if (type === 'daily_sales') {
      const rows = buildPeriodRows(base, (s) => s).map((r) => ({ ...r, date: r.key, label: dayLabel(r.key) }));
      return buildReport({ type, title: 'Daily Sales', columns: [c('date', 'Date', 'date'), c('label', 'Day'), ...PERIOD_COLUMNS], rows, totals: PERIOD_TOTALS, from, to, dateFiltered: true });
    }
    if (type === 'weekly_sales') {
      const rows = buildPeriodRows(base, (s) => startOfWeek(s)).map((r) => ({ ...r, weekStarting: r.key, weekEnding: addDays(r.key, 6) }));
      return buildReport({ type, title: 'Weekly Sales', columns: [c('weekStarting', 'Week Starting', 'date'), c('weekEnding', 'Week Ending', 'date'), ...PERIOD_COLUMNS], rows, totals: PERIOD_TOTALS, from, to, dateFiltered: true });
    }
    const rows = buildPeriodRows(base, (s) => s.slice(0, 7)).map((r) => ({ ...r, month: r.key, label: monthLabel(r.key) }));
    return buildReport({ type, title: 'Monthly Sales', columns: [c('month', 'Month'), c('label', 'Period'), ...PERIOD_COLUMNS], rows, totals: PERIOD_TOTALS, from, to, dateFiltered: true });
  }

  if (type === 'product_sales') {
    const base = await loadSalesBase(fromDate, toDate);
    const map = new Map<string, Row & { product: string; unit: string; quantity: number; weightKg: number; grossSales: number; discounts: number; netSales: number; cogs: number }>();
    for (const inv of base.invoices) {
      for (const item of inv.items) {
        const key = item.productId;
        if (!map.has(key)) {
          map.set(key, {
            product: item.product.variety ? `${item.product.fruitName} - ${item.product.variety}` : item.product.fruitName,
            unit: item.product.sellingUnit,
            quantity: 0,
            weightKg: 0,
            grossSales: 0,
            discounts: 0,
            netSales: 0,
            cogs: 0,
          });
        }
        const row = map.get(key)!;
        row.quantity += Number(item.quantity);
        row.weightKg += Number(item.weightKg);
        row.grossSales = Number(row.grossSales) + item.grossAmount;
        row.discounts = Number(row.discounts) + item.discount + item.invoiceDiscountShare;
        row.netSales = Number(row.netSales) + item.netAmount;
        row.cogs = Number(row.cogs) + item.cogs;
      }
    }
    const rows = [...map.values()].map((r) => {
      const net = Number(r.netSales);
      const cogs = Number(r.cogs);
      return {
        ...r,
        quantity: Math.round(Number(r.quantity) * 1000) / 1000,
        weightKg: Math.round(Number(r.weightKg) * 1000) / 1000,
        grossProfit: net - cogs,
        marginPct: net > 0 ? Math.round(((net - cogs) / net) * 10000) / 100 : 0,
      };
    });
    return buildReport({
      type,
      title: 'Product-wise Sales',
      columns: [
        c('product', 'Product'),
        c('unit', 'Unit'),
        c('quantity', 'Quantity', 'number'),
        c('weightKg', 'Weight (KG)', 'weight'),
        c('grossSales', 'Gross Sales', 'money'),
        c('discounts', 'Discounts', 'money'),
        c('netSales', 'Net Sales', 'money'),
        c('cogs', 'COGS', 'money'),
        c('grossProfit', 'Gross Profit', 'money'),
        c('marginPct', 'Margin %', 'percent'),
      ],
      rows,
      totals: ['quantity', 'weightKg', 'grossSales', 'discounts', 'netSales', 'cogs', 'grossProfit'],
      note: 'COGS uses current FIFO item cost after any restocked returns. Net sales is after all discounts.',
      from,
      to,
      dateFiltered: true,
    });
  }

  if (type === 'customer_sales') {
    const [base, balances] = await Promise.all([loadSalesBase(fromDate, toDate), customerBalances(prisma)]);
    const map = new Map<string, Row & { customer: string; code: string; mobile: string; invoices: number; grossSales: number; discounts: number; netSales: number; returns: number; cogs: number }>();
    for (const inv of base.invoices) {
      const key = inv.customerId;
      if (!map.has(key)) {
        map.set(key, { customer: inv.customer.name, code: inv.customer.code, mobile: inv.customer.mobile, invoices: 0, grossSales: 0, discounts: 0, netSales: 0, returns: 0, cogs: 0 });
      }
      const row = map.get(key)!;
      row.invoices = Number(row.invoices) + 1;
      row.grossSales = Number(row.grossSales) + inv.subtotal;
      row.discounts = Number(row.discounts) + inv.discountTotal;
      row.netSales = Number(row.netSales) + inv.netSales;
      row.returns = Number(row.returns) + inv.creditAmount;
      row.cogs = Number(row.cogs) + inv.cogs;
    }
    const rows = [...map.entries()].map(([id, r]) => {
      const netRevenue = Number(r.netSales) - Number(r.returns);
      return { ...r, netRevenue, grossProfit: netRevenue - Number(r.cogs), balance: balances.get(id) || 0 };
    });
    return buildReport({
      type,
      title: 'Customer-wise Sales',
      columns: [
        c('code', 'Code'),
        c('customer', 'Customer'),
        c('mobile', 'Mobile'),
        c('invoices', 'Invoices', 'number'),
        c('grossSales', 'Gross Sales', 'money'),
        c('discounts', 'Discounts', 'money'),
        c('netSales', 'Net Sales', 'money'),
        c('returns', 'Credit Notes', 'money'),
        c('netRevenue', 'Net Revenue', 'money'),
        c('cogs', 'COGS', 'money'),
        c('grossProfit', 'Gross Profit', 'money'),
        c('balance', 'Current Balance', 'money'),
      ],
      rows,
      totals: ['invoices', 'grossSales', 'discounts', 'netSales', 'returns', 'netRevenue', 'cogs', 'grossProfit'],
      note: 'Current Balance is the live customer ledger balance: positive means receivable, negative means advance.',
      from,
      to,
      dateFiltered: true,
    });
  }

  if (type === 'invoice_sales') {
    const base = await loadSalesBase(fromDate, toDate);
    const rows: Row[] = base.invoices.map((inv) => {
      const methods: string[] = [];
      for (const alloc of inv.payments) {
        if (alloc.payment.source === 'BILLING') methods.push(`${alloc.payment.method} ${(alloc.amount / 100).toFixed(2)}`);
      }
      if (inv.posCredit > 0) methods.push(`CREDIT ${(inv.posCredit / 100).toFixed(2)}`);
      return {
        invoiceNo: inv.invoiceNo,
        date: ds(inv.date),
        customer: inv.customer.name,
        status: inv.status,
        grossSales: inv.subtotal,
        discounts: inv.discountTotal,
        netSales: inv.netSales,
        returns: inv.creditAmount,
        cogs: inv.cogs,
        grossProfit: inv.netSales - inv.creditAmount - inv.cogs,
        paidAmount: inv.paidAmount,
        balanceDue: inv.balanceDue,
        paymentSplit: methods.join(', '),
        source: inv.source,
      };
    });
    return buildReport({
      type,
      title: 'Invoice-wise Sales',
      columns: [
        c('invoiceNo', 'Invoice No'),
        c('date', 'Date', 'date'),
        c('customer', 'Customer'),
        c('status', 'Status'),
        c('grossSales', 'Gross', 'money'),
        c('discounts', 'Discount', 'money'),
        c('netSales', 'Net Sales', 'money'),
        c('returns', 'Credit Notes', 'money'),
        c('cogs', 'COGS', 'money'),
        c('grossProfit', 'Gross Profit', 'money'),
        c('paidAmount', 'Paid', 'money'),
        c('balanceDue', 'Balance Due', 'money'),
        c('paymentSplit', 'Billing Split'),
        c('source', 'Source'),
      ],
      rows,
      totals: ['grossSales', 'discounts', 'netSales', 'returns', 'cogs', 'grossProfit', 'paidAmount', 'balanceDue'],
      from,
      to,
      dateFiltered: true,
    });
  }

  // payment_method_sales
  const base = await loadSalesBase(fromDate, toDate);
  const totals: Record<string, number> = { CASH: 0, UPI: 0, BANK: 0, CREDIT: 0 };
  for (const inv of base.invoices) {
    for (const alloc of inv.payments) {
      if (alloc.payment.source === 'BILLING') totals[alloc.payment.method] += alloc.amount;
    }
    totals.CREDIT += inv.posCredit;
  }
  const grand = Object.values(totals).reduce((a, b) => a + b, 0);
  const rows: Row[] = [
    { method: 'CASH', label: 'Cash', amount: totals.CASH, percent: grand > 0 ? Math.round((totals.CASH / grand) * 10000) / 100 : 0 },
    { method: 'UPI', label: 'UPI', amount: totals.UPI, percent: grand > 0 ? Math.round((totals.UPI / grand) * 10000) / 100 : 0 },
    { method: 'BANK', label: 'Bank Transfer', amount: totals.BANK, percent: grand > 0 ? Math.round((totals.BANK / grand) * 10000) / 100 : 0 },
    { method: 'CREDIT', label: 'Credit (unpaid at billing)', amount: totals.CREDIT, percent: grand > 0 ? Math.round((totals.CREDIT / grand) * 10000) / 100 : 0 },
  ];
  return buildReport({
    type,
    title: 'Payment Method Sales Breakdown',
    columns: [c('label', 'Payment Method'), c('amount', 'Amount', 'money'), c('percent', 'Share %', 'percent')],
    rows,
    totals: ['amount', 'percent'],
    note: 'Billing-time split for invoices dated in the period. Cancelled invoices are excluded. Later collections are shown in the Cash/UPI/Bank summaries.',
    from,
    to,
    dateFiltered: true,
  });
}

export async function buildPurchaseReport(type: string, fromDate: Date, toDate: Date): Promise<ReportResult> {
  const from = ds(fromDate);
  const to = ds(toDate);
  const range = { gte: fromDate, lte: endOfDate(toDate) };

  if (type === 'daily_purchases' || type === 'monthly_purchases') {
    const purchases = await prisma.purchase.findMany({
      where: { purchaseDate: range },
      orderBy: [{ purchaseDate: 'asc' }, { createdAt: 'asc' }],
    });
    const map = new Map<string, { key: string; purchases: number; subtotal: number; charges: number; total: number; paid: number; balance: number }>();
    const keyFn = type === 'daily_purchases' ? (s: string) => s : (s: string) => s.slice(0, 7);
    for (const p of purchases) {
      const key = keyFn(ds(p.purchaseDate));
      if (!map.has(key)) map.set(key, { key, purchases: 0, subtotal: 0, charges: 0, total: 0, paid: 0, balance: 0 });
      const row = map.get(key)!;
      row.purchases += 1;
      row.subtotal += p.subtotal;
      row.charges += p.transportCharges + p.loadingCharges + p.unloadingCharges + p.otherCharges;
      row.total += p.totalAmount;
      row.paid += p.paidAmount;
      row.balance = row.total - row.paid;
    }
    const rows: Row[] = [...map.values()]
      .sort((a, b) => a.key.localeCompare(b.key))
      .map((r) => (type === 'daily_purchases' ? { ...r, date: r.key, label: dayLabel(r.key) } : { ...r, month: r.key, label: monthLabel(r.key) }));
    return buildReport({
      type,
      title: type === 'daily_purchases' ? 'Daily Purchases' : 'Monthly Purchases',
      columns:
        type === 'daily_purchases'
          ? [c('date', 'Date', 'date'), c('label', 'Day'), c('purchases', 'Purchases', 'number'), c('subtotal', 'Goods Value', 'money'), c('charges', 'Direct Charges', 'money'), c('total', 'Total Purchases', 'money'), c('paid', 'Paid', 'money'), c('balance', 'Balance', 'money')]
          : [c('month', 'Month'), c('label', 'Period'), c('purchases', 'Purchases', 'number'), c('subtotal', 'Goods Value', 'money'), c('charges', 'Direct Charges', 'money'), c('total', 'Total Purchases', 'money'), c('paid', 'Paid', 'money'), c('balance', 'Balance', 'money')],
      rows,
      totals: ['purchases', 'subtotal', 'charges', 'total', 'paid', 'balance'],
      note: 'Paid includes amounts paid at purchase and later allocated supplier payments.',
      from,
      to,
      dateFiltered: true,
    });
  }

  if (type === 'supplier_purchases') {
    const [purchases, balances] = await Promise.all([
      prisma.purchase.findMany({ where: { purchaseDate: range }, include: { supplier: { select: { id: true, name: true, code: true, mobile: true } } } }),
      supplierBalances(prisma),
    ]);
    const map = new Map<string, Row & { supplier: string; code: string; mobile: string; purchases: number; goodsValue: number; charges: number; totalPurchases: number; paidAgainst: number }>();
    for (const p of purchases) {
      if (!map.has(p.supplierId)) {
        map.set(p.supplierId, { supplier: p.supplier.name, code: p.supplier.code, mobile: p.supplier.mobile, purchases: 0, goodsValue: 0, charges: 0, totalPurchases: 0, paidAgainst: 0 });
      }
      const row = map.get(p.supplierId)!;
      row.purchases = Number(row.purchases) + 1;
      row.goodsValue = Number(row.goodsValue) + p.subtotal;
      row.charges = Number(row.charges) + p.transportCharges + p.loadingCharges + p.unloadingCharges + p.otherCharges;
      row.totalPurchases = Number(row.totalPurchases) + p.totalAmount;
      row.paidAgainst = Number(row.paidAgainst) + p.paidAmount;
    }
    const rows: Row[] = [...map.entries()].map(([id, r]) => {
      const balance = balances.get(id) || 0;
      return { ...r, purchaseBalance: Number(r.totalPurchases) - Number(r.paidAgainst), outstanding: Math.max(0, balance), advance: Math.max(0, -balance) };
    });
    return buildReport({
      type,
      title: 'Supplier-wise Purchases',
      columns: [
        c('code', 'Code'), c('supplier', 'Supplier'), c('mobile', 'Mobile'), c('purchases', 'Purchases', 'number'),
        c('goodsValue', 'Goods Value', 'money'), c('charges', 'Direct Charges', 'money'), c('totalPurchases', 'Total Purchases', 'money'),
        c('paidAgainst', 'Paid Against Purchases', 'money'), c('purchaseBalance', 'Purchase Balance', 'money'),
        c('outstanding', 'Current Outstanding', 'money'), c('advance', 'Advance with Supplier', 'money'),
      ],
      rows,
      totals: ['purchases', 'goodsValue', 'charges', 'totalPurchases', 'paidAgainst', 'purchaseBalance', 'outstanding', 'advance'],
      from,
      to,
      dateFiltered: true,
    });
  }

  // product_purchases
  const items = await prisma.purchaseItem.findMany({
    where: { purchase: { purchaseDate: range } },
    include: { product: { select: { id: true, fruitName: true, variety: true } } },
  });
  const map = new Map<string, Row & { product: string; purchases: number; quantity: number; weightKg: number; purchaseValue: number; allocatedCharges: number; landedCost: number }>();
  for (const item of items) {
    if (!map.has(item.productId)) {
      map.set(item.productId, {
        product: item.product.variety ? `${item.product.fruitName} - ${item.product.variety}` : item.product.fruitName,
        purchases: 0, quantity: 0, weightKg: 0, purchaseValue: 0, allocatedCharges: 0, landedCost: 0,
      });
    }
    const row = map.get(item.productId)!;
    row.purchases = Number(row.purchases) + 1;
    row.quantity = Number(row.quantity) + Number(item.quantity);
    row.weightKg = Number(row.weightKg) + Number(item.weightKg);
    row.purchaseValue = Number(row.purchaseValue) + item.amount;
    row.allocatedCharges = Number(row.allocatedCharges) + item.allocatedCharges;
    row.landedCost = Number(row.landedCost) + item.landedCost;
  }
  const rows: Row[] = [...map.values()].map((r) => ({
    ...r,
    quantity: Math.round(Number(r.quantity) * 1000) / 1000,
    weightKg: Math.round(Number(r.weightKg) * 1000) / 1000,
    avgCostPerKg: Number(r.weightKg) > 0 ? Math.round((Number(r.landedCost) / Number(r.weightKg)) * 100) / 100 : 0,
  }));
  return buildReport({
    type,
    title: 'Product-wise Purchases',
    columns: [
      c('product', 'Product'), c('purchases', 'Purchase Lines', 'number'), c('quantity', 'Quantity', 'number'), c('weightKg', 'Actual Weight (KG)', 'weight'),
      c('purchaseValue', 'Purchase Value', 'money'), c('allocatedCharges', 'Allocated Direct Charges', 'money'),
      c('landedCost', 'Landed Cost', 'money'), c('avgCostPerKg', 'Avg Cost / KG', 'money'),
    ],
    rows,
    totals: ['purchases', 'quantity', 'weightKg', 'purchaseValue', 'allocatedCharges', 'landedCost'],
    note: 'Direct charges are allocated to purchase items in proportion to item purchase value.',
    from,
    to,
    dateFiltered: true,
  });
}

export async function buildReceivableReport(type: string, fromDate: Date, toDate: Date, query: Record<string, unknown>): Promise<ReportResult> {
  const from = ds(fromDate);
  const to = ds(toDate);
  const today = new Date();

  if (type === 'customer_outstanding') {
    const [customers, balances] = await Promise.all([
      prisma.customer.findMany({ orderBy: { name: 'asc' } }),
      customerBalances(prisma),
    ]);
    const pending = await prisma.sale.findMany({
      where: { status: { in: ['POSTED', 'PARTIALLY_RETURNED'] }, balanceDue: { gt: 0 } },
      select: { customerId: true, balanceDue: true },
    });
    const pendingMap = new Map<string, { count: number; due: number }>();
    for (const p of pending) {
      const cur = pendingMap.get(p.customerId) || { count: 0, due: 0 };
      cur.count += 1;
      cur.due += p.balanceDue;
      pendingMap.set(p.customerId, cur);
    }
    const rows: Row[] = customers
      .map((cu) => {
        const balance = balances.get(cu.id) || 0;
        const p = pendingMap.get(cu.id) || { count: 0, due: 0 };
        return {
          code: cu.code, customer: cu.name, mobile: cu.mobile, active: cu.active ? 'Active' : 'Inactive',
          creditLimit: cu.creditLimit, pendingInvoices: p.count, invoiceDue: p.due,
          outstanding: Math.max(0, balance), advance: Math.max(0, -balance), netBalance: balance,
        };
      })
      .filter((r) => r.netBalance !== 0);
    return buildReport({
      type,
      title: 'Customer Outstanding',
      columns: [c('code', 'Code'), c('customer', 'Customer'), c('mobile', 'Mobile'), c('active', 'Status'), c('creditLimit', 'Credit Limit', 'money'), c('pendingInvoices', 'Pending Invoices', 'number'), c('invoiceDue', 'Pending Invoice Due', 'money'), c('outstanding', 'Outstanding', 'money'), c('advance', 'Advance / Credit', 'money'), c('netBalance', 'Net Balance', 'money')],
      rows,
      totals: ['creditLimit', 'pendingInvoices', 'invoiceDue', 'outstanding', 'advance', 'netBalance'],
      note: 'Outstanding and advances are shown separately. Net balance = outstanding - advance.',
      from, to, dateFiltered: false,
    });
  }

  if (type === 'customer_ageing') {
    const invoices = await prisma.sale.findMany({
      where: { status: { in: ['POSTED', 'PARTIALLY_RETURNED'] }, balanceDue: { gt: 0 } },
      include: { customer: { select: { id: true, name: true, code: true, mobile: true } } },
    });
    const map = new Map<string, Row & { customer: string; code: string; mobile: string; d0_15: number; d16_30: number; d31_60: number; d60plus: number }>();
    for (const inv of invoices) {
      if (!map.has(inv.customerId)) {
        map.set(inv.customerId, { customer: inv.customer.name, code: inv.customer.code, mobile: inv.customer.mobile, d0_15: 0, d16_30: 0, d31_60: 0, d60plus: 0 });
      }
      const row = map.get(inv.customerId)!;
      const bucket = ageBucket(ageDays(inv.date, today));
      row[bucket] = Number(row[bucket]) + inv.balanceDue;
    }
    const rows: Row[] = [...map.values()].map((r) => ({ ...r, total: Number(r.d0_15) + Number(r.d16_30) + Number(r.d31_60) + Number(r.d60plus) }));
    return buildReport({
      type,
      title: 'Customer Ageing',
      columns: [c('code', 'Code'), c('customer', 'Customer'), c('mobile', 'Mobile'), c('d0_15', '0-15 Days', 'money'), c('d16_30', '16-30 Days', 'money'), c('d31_60', '31-60 Days', 'money'), c('d60plus', '60+ Days', 'money'), c('total', 'Total Due', 'money')],
      rows,
      totals: ['d0_15', 'd16_30', 'd31_60', 'd60plus', 'total'],
      note: 'Age is calculated from the invoice date to today on each unpaid invoice balance.',
      from, to, dateFiltered: false,
    });
  }

  if (type === 'customer_ledger') {
    const customerId = String(query.customerId || '');
    const customer = customerId ? await prisma.customer.findUnique({ where: { id: customerId } }) : null;
    if (!customer) {
      return buildReport({
        type, title: 'Customer Ledger',
        columns: [c('date', 'Date', 'date'), c('refNo', 'Reference'), c('type', 'Type'), c('description', 'Description'), c('debit', 'Debit', 'money'), c('credit', 'Credit', 'money'), c('balance', 'Balance', 'money')],
        rows: [], from, to, dateFiltered: false, note: 'Select a customer to view the ledger.',
      });
    }
    const led = await (await import('./ledger')).customerLedgerWithRunning(prisma, customer.id);
    const rows: Row[] = [];
    if (led.opening !== 0) {
      rows.push({ date: '', refNo: '', type: 'OPENING', description: 'Opening balance brought forward', debit: led.opening > 0 ? led.opening : 0, credit: led.opening < 0 ? -led.opening : 0, balance: led.opening });
    }
    for (const r of led.rows) rows.push({ date: r.date, refNo: r.refNo || '', type: r.type, description: r.description, debit: r.debit, credit: r.credit, balance: r.balance });
    return buildReport({
      type, title: `Customer Ledger - ${customer.name} (${customer.code})`,
      columns: [c('date', 'Date', 'date'), c('refNo', 'Reference'), c('type', 'Type'), c('description', 'Description'), c('debit', 'Debit', 'money'), c('credit', 'Credit', 'money'), c('balance', 'Balance', 'money')],
      rows, totals: ['debit', 'credit'], from, to, dateFiltered: false,
      note: 'Positive balance = customer owes you. Negative balance = customer advance / credit.',
    });
  }

  if (type === 'pending_invoices') {
    const invoices = await prisma.sale.findMany({
      where: { status: { in: ['POSTED', 'PARTIALLY_RETURNED'] }, balanceDue: { gt: 0 } },
      include: { customer: { select: { name: true, mobile: true } } },
      orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
    });
    const rows: Row[] = invoices.map((inv) => ({
      invoiceNo: inv.invoiceNo, date: ds(inv.date), customer: inv.customer.name, mobile: inv.customer.mobile,
      netSales: inv.netSales, paidAmount: inv.paidAmount, creditAmount: inv.creditAmount, balanceDue: inv.balanceDue,
      ageDays: ageDays(inv.date, today), status: inv.status,
    }));
    return buildReport({
      type, title: 'Pending Invoices',
      columns: [c('invoiceNo', 'Invoice No'), c('date', 'Date', 'date'), c('customer', 'Customer'), c('mobile', 'Mobile'), c('netSales', 'Invoice Total', 'money'), c('paidAmount', 'Paid', 'money'), c('creditAmount', 'Credit Notes', 'money'), c('balanceDue', 'Balance Due', 'money'), c('ageDays', 'Age (Days)', 'number'), c('status', 'Status')],
      rows, totals: ['netSales', 'paidAmount', 'creditAmount', 'balanceDue'], from, to, dateFiltered: false,
    });
  }

  // unapplied_payments
  const payments = await prisma.customerPayment.findMany({
    where: { unappliedAmount: { gt: 0 } },
    include: { customer: { select: { name: true, code: true } } },
    orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
  });
  const rows: Row[] = payments.map((p) => ({
    date: ds(p.date), receiptNo: p.paymentNo, customer: p.customer.name, code: p.customer.code, method: p.method,
    amount: p.amount, applied: p.amount - p.unappliedAmount, unapplied: p.unappliedAmount, reference: p.reference,
  }));
  return buildReport({
    type, title: 'Customer Advance / Unapplied Payments',
    columns: [c('date', 'Date', 'date'), c('receiptNo', 'Receipt No'), c('customer', 'Customer'), c('code', 'Code'), c('method', 'Method'), c('amount', 'Amount Received', 'money'), c('applied', 'Applied', 'money'), c('unapplied', 'Unapplied', 'money'), c('reference', 'Reference')],
    rows, totals: ['amount', 'applied', 'unapplied'], from, to, dateFiltered: false,
    note: 'Unapplied amounts are customer advances. They are not sales revenue.',
  });
}

export async function buildPayableReport(type: string, fromDate: Date, toDate: Date, query: Record<string, unknown>): Promise<ReportResult> {
  const from = ds(fromDate);
  const to = ds(toDate);
  const today = new Date();

  if (type === 'supplier_outstanding') {
    const [suppliers, balances, purchases] = await Promise.all([
      prisma.supplier.findMany({ orderBy: { name: 'asc' } }),
      supplierBalances(prisma),
      prisma.purchase.findMany({ select: { supplierId: true, totalAmount: true, paidAmount: true } }),
    ]);
    const purchaseMap = new Map<string, { count: number; total: number; paid: number; pending: number }>();
    for (const p of purchases) {
      const cur = purchaseMap.get(p.supplierId) || { count: 0, total: 0, paid: 0, pending: 0 };
      cur.count += 1;
      cur.total += p.totalAmount;
      cur.paid += p.paidAmount;
      if (p.totalAmount - p.paidAmount > 0) cur.pending += 1;
      purchaseMap.set(p.supplierId, cur);
    }
    const rows: Row[] = suppliers
      .map((s) => {
        const balance = balances.get(s.id) || 0;
        const pm = purchaseMap.get(s.id) || { count: 0, total: 0, paid: 0, pending: 0 };
        return {
          code: s.code, supplier: s.name, mobile: s.mobile, active: s.active ? 'Active' : 'Inactive', purchases: pm.count,
          pendingPurchases: pm.pending, totalPurchases: pm.total, paidAgainst: pm.paid, outstanding: Math.max(0, balance),
          advance: Math.max(0, -balance), netBalance: balance,
        };
      })
      .filter((r) => r.netBalance !== 0 || r.pendingPurchases > 0);
    return buildReport({
      type, title: 'Supplier Outstanding',
      columns: [c('code', 'Code'), c('supplier', 'Supplier'), c('mobile', 'Mobile'), c('active', 'Status'), c('purchases', 'Purchases', 'number'), c('pendingPurchases', 'Pending', 'number'), c('totalPurchases', 'Total Purchases', 'money'), c('paidAgainst', 'Paid', 'money'), c('outstanding', 'Outstanding', 'money'), c('advance', 'Advance with Supplier', 'money'), c('netBalance', 'Net Balance', 'money')],
      rows, totals: ['purchases', 'pendingPurchases', 'totalPurchases', 'paidAgainst', 'outstanding', 'advance', 'netBalance'], from, to, dateFiltered: false,
    });
  }

  if (type === 'supplier_ageing') {
    const purchases = await prisma.purchase.findMany({
      where: { paidAmount: { lt: prisma.purchase.fields.totalAmount } },
      include: { supplier: { select: { name: true, code: true, mobile: true } } },
    });
    const map = new Map<string, Row & { supplier: string; code: string; mobile: string; d0_15: number; d16_30: number; d31_60: number; d60plus: number }>();
    for (const p of purchases) {
      const due = p.totalAmount - p.paidAmount;
      if (due <= 0) continue;
      if (!map.has(p.supplierId)) map.set(p.supplierId, { supplier: p.supplier.name, code: p.supplier.code, mobile: p.supplier.mobile, d0_15: 0, d16_30: 0, d31_60: 0, d60plus: 0 });
      const row = map.get(p.supplierId)!;
      const bucket = ageBucket(ageDays(p.purchaseDate, today));
      row[bucket] = Number(row[bucket]) + due;
    }
    const rows: Row[] = [...map.values()].map((r) => ({ ...r, total: Number(r.d0_15) + Number(r.d16_30) + Number(r.d31_60) + Number(r.d60plus) }));
    return buildReport({
      type, title: 'Supplier Ageing',
      columns: [c('code', 'Code'), c('supplier', 'Supplier'), c('mobile', 'Mobile'), c('d0_15', '0-15 Days', 'money'), c('d16_30', '16-30 Days', 'money'), c('d31_60', '31-60 Days', 'money'), c('d60plus', '60+ Days', 'money'), c('total', 'Total Payable', 'money')],
      rows, totals: ['d0_15', 'd16_30', 'd31_60', 'd60plus', 'total'], from, to, dateFiltered: false,
    });
  }

  if (type === 'supplier_ledger') {
    const supplierId = String(query.supplierId || '');
    const supplier = supplierId ? await prisma.supplier.findUnique({ where: { id: supplierId } }) : null;
    const columns = [c('date', 'Date', 'date'), c('refNo', 'Reference'), c('type', 'Type'), c('description', 'Description'), c('debit', 'Debit', 'money'), c('credit', 'Credit', 'money'), c('balance', 'Balance', 'money')];
    if (!supplier) return buildReport({ type, title: 'Supplier Ledger', columns, rows: [], from, to, dateFiltered: false, note: 'Select a supplier to view the ledger.' });
    const led = await (await import('./ledger')).supplierLedgerWithRunning(prisma, supplier.id);
    const rows: Row[] = [];
    if (led.opening !== 0) rows.push({ date: '', refNo: '', type: 'OPENING', description: 'Opening balance brought forward', debit: led.opening < 0 ? -led.opening : 0, credit: led.opening > 0 ? led.opening : 0, balance: led.opening });
    for (const r of led.rows) rows.push({ date: r.date, refNo: r.refNo || '', type: r.type, description: r.description, debit: r.debit, credit: r.credit, balance: r.balance });
    return buildReport({
      type, title: `Supplier Ledger - ${supplier.name} (${supplier.code})`, columns, rows, totals: ['debit', 'credit'], from, to, dateFiltered: false,
      note: 'Positive balance = amount payable to supplier. Negative balance = supplier advance.',
    });
  }

  // supplier_advance
  const payments = await prisma.supplierPayment.findMany({
    where: { unappliedAmount: { gt: 0 } },
    include: { supplier: { select: { name: true, code: true } } },
    orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
  });
  const rows: Row[] = payments.map((p) => ({
    date: ds(p.date), paymentNo: p.paymentNo, supplier: p.supplier.name, code: p.supplier.code, method: p.method,
    amount: p.amount, applied: p.amount - p.unappliedAmount, unapplied: p.unappliedAmount, reference: p.reference,
  }));
  return buildReport({
    type, title: 'Supplier Advance Payments',
    columns: [c('date', 'Date', 'date'), c('paymentNo', 'Payment No'), c('supplier', 'Supplier'), c('code', 'Code'), c('method', 'Method'), c('amount', 'Amount Paid', 'money'), c('applied', 'Allocated', 'money'), c('unapplied', 'Unallocated Advance', 'money'), c('reference', 'Reference')],
    rows, totals: ['amount', 'applied', 'unapplied'], from, to, dateFiltered: false,
    note: 'Supplier advances stay separate until allocated to specific purchase invoices.',
  });
}

export { DAY_MS, Prisma };
