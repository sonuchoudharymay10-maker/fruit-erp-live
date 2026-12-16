import { Router } from 'express';
import { prisma } from '../prisma';
import { addDays, asyncHandler, d, DAY_MS, ds, resolveRange } from '../utils';
import { computeFinancials, getStockSummary } from '../services/accounting';

const router = Router();
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function labelDay(dateStr: string): string {
  const dt = new Date(`${dateStr}T00:00:00.000Z`);
  return `${String(dt.getUTCDate()).padStart(2, '0')} ${MONTHS[dt.getUTCMonth()]}`;
}

function monthOffset(monthKey: string, offset: number): string {
  const dt = new Date(`${monthKey}-01T00:00:00.000Z`);
  dt.setUTCMonth(dt.getUTCMonth() + offset);
  return dt.toISOString().slice(0, 7);
}

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const range = resolveRange(req.query, 'today');
    const fromDate = range.fromDate;
    const toDate = range.toDate;
    const end = new Date(toDate.getTime() + DAY_MS - 1);
    const rangeFilter = { gte: fromDate, lte: end };

    const trendFrom = addDays(range.to, -13);
    const trendStart = d(trendFrom);
    const months = Array.from({ length: 12 }, (_, i) => monthOffset(range.to.slice(0, 7), i - 11));
    const monthStart = d(`${months[0]}-01`);

    const [
      financials,
      salesInRange,
      billingAllocs,
      collectionsInRange,
      purchasesInRange,
      stock,
      trendSales,
      trendCollections,
      trendPurchases,
      monthlyInvoices,
      dailyFinancials,
      recentInvoices,
      recentPurchases,
      recentPayments,
    ] = await Promise.all([
      computeFinancials(prisma, fromDate, toDate),
      prisma.sale.findMany({
        where: { date: rangeFilter, status: { not: 'CANCELLED' } },
        select: { netSales: true, posPaid: true, posCredit: true, creditAmount: true },
      }),
      prisma.paymentAllocation.findMany({
        where: {
          payment: { source: 'BILLING', date: rangeFilter },
          invoice: { date: rangeFilter, status: { not: 'CANCELLED' } },
        },
        select: { amount: true, payment: { select: { method: true } } },
      }),
      prisma.customerPayment.aggregate({ where: { date: rangeFilter }, _sum: { amount: true }, _count: true }),
      prisma.purchase.aggregate({ where: { purchaseDate: rangeFilter }, _sum: { totalAmount: true }, _count: true }),
      getStockSummary(prisma),
      prisma.sale.findMany({
        where: { date: { gte: trendStart, lte: end }, status: { not: 'CANCELLED' } },
        select: { date: true, netSales: true },
      }),
      prisma.customerPayment.findMany({
        where: { date: { gte: trendStart, lte: end } },
        select: { date: true, amount: true },
      }),
      prisma.purchase.findMany({
        where: { purchaseDate: { gte: trendStart, lte: end } },
        select: { purchaseDate: true, totalAmount: true },
      }),
      prisma.sale.findMany({
        where: { date: { gte: monthStart, lte: end }, status: { not: 'CANCELLED' } },
        select: { date: true, netSales: true },
      }),
      Promise.all(
        Array.from({ length: 14 }, (_, i) => {
          const day = addDays(range.to, i - 13);
          return computeFinancials(prisma, d(day), d(day)).then((f) => ({ day, f }));
        }),
      ),
      prisma.sale.findMany({
        where: { date: rangeFilter },
        orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
        take: 6,
        include: { customer: { select: { name: true } } },
      }),
      prisma.purchase.findMany({
        where: { purchaseDate: rangeFilter },
        orderBy: [{ purchaseDate: 'desc' }, { createdAt: 'desc' }],
        take: 6,
        include: { supplier: { select: { name: true } } },
      }),
      prisma.customerPayment.findMany({
        where: { date: rangeFilter },
        orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
        take: 6,
        include: { customer: { select: { name: true } } },
      }),
    ]);

    const sales = salesInRange.reduce((s, x) => s + x.netSales, 0);
    const creditSales = salesInRange.reduce((s, x) => s + x.posCredit, 0);
    const methodTotals: Record<string, number> = { CASH: 0, UPI: 0, BANK: 0 };
    for (const a of billingAllocs) methodTotals[a.payment.method] = (methodTotals[a.payment.method] || 0) + a.amount;

    const dayMap = new Map<string, { label: string; sales: number; collections: number; purchases: number }>();
    for (let i = 13; i >= 0; i -= 1) {
      const day = addDays(range.to, -i);
      dayMap.set(day, { label: labelDay(day), sales: 0, collections: 0, purchases: 0 });
    }
    for (const s of trendSales) {
      const key = ds(s.date);
      const row = dayMap.get(key);
      if (row) row.sales += s.netSales;
    }
    for (const c of trendCollections) {
      const row = dayMap.get(ds(c.date));
      if (row) row.collections += c.amount;
    }
    for (const p of trendPurchases) {
      const row = dayMap.get(ds(p.purchaseDate));
      if (row) row.purchases += p.totalAmount;
    }
    const dailySeries = [...dayMap.entries()].map(([date, v]) => ({ date, ...v }));

    const monthMap = new Map<string, number>(months.map((m) => [m, 0]));
    for (const s of monthlyInvoices) {
      const key = ds(s.date).slice(0, 7);
      if (monthMap.has(key)) monthMap.set(key, (monthMap.get(key) || 0) + s.netSales);
    }
    const monthlySeries = months.map((m) => ({
      month: m,
      label: `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(2, 4)}`,
      sales: monthMap.get(m) || 0,
    }));

    const profitTrend = dailyFinancials.map(({ day, f }) => ({
      date: day,
      label: labelDay(day),
      revenue: f.sales.netRevenue,
      grossProfit: f.sales.grossProfit,
      netProfit: f.sales.netOperatingProfit,
    }));

    const financial = financials.sales;
    res.json({
      range,
      today: ds(new Date()),
      summary: {
        sales,
        cashSales: methodTotals.CASH,
        upiSales: methodTotals.UPI,
        bankSales: methodTotals.BANK,
        creditSales,
        collections: collectionsInRange._sum.amount || 0,
        collectionCount: collectionsInRange._count,
        purchases: purchasesInRange._sum.totalAmount || 0,
        purchaseCount: purchasesInRange._count,
        customerOutstanding: financials.position.receivables,
        customerAdvances: financials.position.customerAdvances,
        supplierOutstanding: financials.position.payables,
        supplierAdvances: financials.position.supplierAdvances,
        inventoryWeightKg: financials.position.inventoryWeightKg,
        inventoryValue: financials.position.inventoryValue,
        lowStockCount: financials.position.lowStockCount,
        wastageCost: financial.wastageCost,
        expenses: financial.operatingExpenses,
        returns: financial.returns,
        grossProfit: financial.grossProfit,
        grossMarginPct: financial.grossMarginPct,
        netOperatingProfit: financial.netOperatingProfit,
        netMarginPct: financial.netMarginPct,
      },
      charts: {
        daily: dailySeries,
        monthly: monthlySeries,
        purchases: dailySeries.map((x) => ({ date: x.date, label: x.label, purchases: x.purchases })),
        profit: profitTrend,
        paymentMethods: [
          { name: 'Cash', value: financials.cashFlow.CASH.inflows },
          { name: 'UPI', value: financials.cashFlow.UPI.inflows },
          { name: 'Bank', value: financials.cashFlow.BANK.inflows },
        ],
      },
      lists: {
        recentInvoices,
        recentPurchases,
        recentPayments,
        lowStock: stock
          .filter((s) => s.lowStock)
          .sort((a, b) => a.stockWeightKg - a.thresholdKg - (b.stockWeightKg - b.thresholdKg))
          .slice(0, 8),
      },
    });
  }),
);

export default router;
