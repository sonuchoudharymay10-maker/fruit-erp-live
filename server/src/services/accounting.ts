import { Db, prisma } from '../prisma';
import { DAY_MS, dec, roundPct } from '../utils';
import { customerBalances, supplierBalances } from './ledger';
import { getSettings } from './settings';

export interface CashFlowRow {
  inflows: number;
  outflows: number;
  net: number;
}

export interface StockSummaryRow {
  productId: string;
  code: string;
  fruitName: string;
  variety: string;
  unit: string;
  stockWeightKg: number;
  stockValue: number;
  thresholdKg: number;
  minStockKg: number;
  lowStock: boolean;
  active: boolean;
}

function endOfDay(date: Date): Date {
  return new Date(date.getTime() + DAY_MS - 1);
}

export async function getStockSummary(db: Db): Promise<StockSummaryRow[]> {
  const [products, grouped, settings] = await Promise.all([
    db.product.findMany({ orderBy: [{ fruitName: 'asc' }, { variety: 'asc' }] }),
    db.inventoryLot.groupBy({
      by: ['productId'],
      _sum: { remainingWeightKg: true, remainingCost: true },
    }),
    getSettings(db),
  ]);
  const stockMap = new Map(
    grouped.map((g) => [
      g.productId,
      { weight: dec(g._sum.remainingWeightKg).toNumber(), value: g._sum.remainingCost || 0 },
    ]),
  );
  const globalThreshold = dec(settings.stockAlertThresholdKg).toNumber();
  return products.map((p) => {
    const stock = stockMap.get(p.id) || { weight: 0, value: 0 };
    const minStockKg = dec(p.minStockKg).toNumber();
    const thresholdKg = minStockKg > 0 ? minStockKg : globalThreshold;
    return {
      productId: p.id,
      code: p.code,
      fruitName: p.fruitName,
      variety: p.variety,
      unit: p.sellingUnit,
      stockWeightKg: Math.round(stock.weight * 1000) / 1000,
      stockValue: stock.value,
      thresholdKg,
      minStockKg,
      lowStock: p.active && thresholdKg > 0 && stock.weight < thresholdKg,
      active: p.active,
    };
  });
}

export interface FinancialSummary {
  from: string;
  to: string;
  sales: {
    invoiceCount: number;
    grossSales: number;
    discounts: number;
    invoiceNetSales: number;
    returns: number;
    netRevenue: number;
    cogs: number;
    grossProfit: number;
    grossMarginPct: number;
    operatingExpenses: number;
    wastageCost: number;
    adjustmentLoss: number;
    totalOperatingCosts: number;
    netOperatingProfit: number;
    netMarginPct: number;
  };
  cashFlow: {
    CASH: CashFlowRow;
    UPI: CashFlowRow;
    BANK: CashFlowRow;
  };
  position: {
    receivables: number;
    customerAdvances: number;
    payables: number;
    supplierAdvances: number;
    inventoryValue: number;
    inventoryWeightKg: number;
    lowStockCount: number;
  };
}

const METHODS = ['CASH', 'UPI', 'BANK'] as const;

/**
 * Period P&L:
 *   Net revenue   = invoice net sales (dated in period, not cancelled) - credit notes dated in period
 *   COGS          = original FIFO cost of invoices dated in period - cost restored by returns dated in period
 *   Gross profit  = net revenue - COGS
 *   Net op profit = gross profit - operating expenses - wastage - approved stock-adjustment losses
 * Landed purchase costs are inside inventory/COGS and are never repeated as operating expenses.
 */
export async function computeFinancials(db: Db, fromDate: Date, toDate: Date): Promise<FinancialSummary> {
  const from = fromDate.toISOString().slice(0, 10);
  const to = toDate.toISOString().slice(0, 10);
  const range = { gte: fromDate, lte: endOfDay(toDate) };

  const [
    sales,
    returns,
    cogsAgg,
    expenses,
    wastageAgg,
    adjustments,
    customerPayGroup,
    supplierPayGroup,
    expenseGroup,
    refundGroup,
    cBal,
    sBal,
    invAgg,
    stock,
  ] = await Promise.all([
    db.sale.findMany({
      where: { date: range, status: { not: 'CANCELLED' } },
      select: { subtotal: true, discountTotal: true, netSales: true },
    }),
    db.saleReturn.findMany({ where: { date: range }, select: { totalAmount: true, cogsReversed: true } }),
    db.saleItemLot.aggregate({
      _sum: { cost: true },
      where: { saleItem: { sale: { date: range, status: { not: 'CANCELLED' } } } },
    }),
    db.expense.aggregate({ _sum: { amount: true }, where: { date: range, voided: false } }),
    db.wastage.aggregate({ _sum: { cost: true }, where: { date: range } }),
    db.stockAdjustment.findMany({
      where: { date: range, status: 'APPROVED', costImpact: { lt: 0 } },
      select: { costImpact: true },
    }),
    db.customerPayment.groupBy({ by: ['method'], where: { date: range }, _sum: { amount: true } }),
    db.supplierPayment.groupBy({ by: ['method'], where: { date: range }, _sum: { amount: true } }),
    db.expense.groupBy({ by: ['method'], where: { date: range, voided: false }, _sum: { amount: true } }),
    db.refund.groupBy({ by: ['method'], where: { date: range }, _sum: { amount: true } }),
    customerBalances(db),
    supplierBalances(db),
    db.inventoryLot.aggregate({ _sum: { remainingWeightKg: true, remainingCost: true } }),
    getStockSummary(db),
  ]);

  const grossSales = sales.reduce((s, x) => s + x.subtotal, 0);
  const discounts = sales.reduce((s, x) => s + x.discountTotal, 0);
  const invoiceNetSales = sales.reduce((s, x) => s + x.netSales, 0);
  const returnsTotal = returns.reduce((s, x) => s + x.totalAmount, 0);
  const netRevenue = invoiceNetSales - returnsTotal;
  const cogsInvoiced = cogsAgg._sum.cost || 0;
  const cogsRestored = returns.reduce((s, x) => s + x.cogsReversed, 0);
  const cogs = Math.max(0, cogsInvoiced - cogsRestored);
  const grossProfit = netRevenue - cogs;
  const operatingExpenses = expenses._sum.amount || 0;
  const wastageCost = wastageAgg._sum.cost || 0;
  const adjustmentLoss = adjustments.reduce((s, x) => s + Math.abs(x.costImpact), 0);
  const totalOperatingCosts = operatingExpenses + wastageCost + adjustmentLoss;
  const netOperatingProfit = grossProfit - totalOperatingCosts;

  const mapByMethod = (rows: { method: string; _sum: { amount: number | null } }[]) =>
    new Map(rows.map((r) => [r.method, r._sum.amount || 0]));
  const cp = mapByMethod(customerPayGroup as { method: string; _sum: { amount: number | null } }[]);
  const sp = mapByMethod(supplierPayGroup as { method: string; _sum: { amount: number | null } }[]);
  const ex = mapByMethod(expenseGroup as { method: string; _sum: { amount: number | null } }[]);
  const rf = mapByMethod(refundGroup as { method: string; _sum: { amount: number | null } }[]);

  const cashFlow = {} as FinancialSummary['cashFlow'];
  for (const m of METHODS) {
    const inflows = cp.get(m) || 0;
    const outflows = (sp.get(m) || 0) + (ex.get(m) || 0) + (rf.get(m) || 0);
    cashFlow[m] = { inflows, outflows, net: inflows - outflows };
  }

  let receivables = 0;
  let customerAdvances = 0;
  for (const balance of cBal.values()) {
    if (balance > 0) receivables += balance;
    else customerAdvances += -balance;
  }
  let payables = 0;
  let supplierAdvances = 0;
  for (const balance of sBal.values()) {
    if (balance > 0) payables += balance;
    else supplierAdvances += -balance;
  }

  return {
    from,
    to,
    sales: {
      invoiceCount: sales.length,
      grossSales,
      discounts,
      invoiceNetSales,
      returns: returnsTotal,
      netRevenue,
      cogs,
      grossProfit,
      grossMarginPct: netRevenue > 0 ? roundPct((grossProfit / netRevenue) * 100) : 0,
      operatingExpenses,
      wastageCost,
      adjustmentLoss,
      totalOperatingCosts,
      netOperatingProfit,
      netMarginPct: netRevenue > 0 ? roundPct((netOperatingProfit / netRevenue) * 100) : 0,
    },
    cashFlow,
    position: {
      receivables,
      customerAdvances,
      payables,
      supplierAdvances,
      inventoryValue: invAgg._sum.remainingCost || 0,
      inventoryWeightKg: Math.round(dec(invAgg._sum.remainingWeightKg).toNumber() * 1000) / 1000,
      lowStockCount: stock.filter((s) => s.lowStock).length,
    },
  };
}

export async function computeFinancialsForRange(db: Db, range: { fromDate: Date; toDate: Date }) {
  return computeFinancials(db, range.fromDate, range.toDate);
}

export { prisma };
