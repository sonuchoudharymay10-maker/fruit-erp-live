import { prisma } from '../prisma';
import { ds } from '../utils';
import { getStockSummary } from './accounting';
import { buildReport, c, endOfDate, ReportResult, Row } from './reportUtils';

export async function buildInventoryReport(type: string, fromDate: Date, toDate: Date): Promise<ReportResult> {
  const from = ds(fromDate);
  const to = ds(toDate);
  const range = { gte: fromDate, lte: endOfDate(toDate) };

  if (type === 'current_stock') {
    const stock = await getStockSummary(prisma);
    const rows: Row[] = stock.map((s) => ({
      product: s.variety ? `${s.fruitName} - ${s.variety}` : s.fruitName,
      code: s.code,
      unit: s.unit,
      stockWeightKg: s.stockWeightKg,
      thresholdKg: s.thresholdKg,
      stockValue: s.stockValue,
      status: !s.active ? 'INACTIVE' : s.lowStock ? 'LOW STOCK' : s.stockWeightKg <= 0 ? 'OUT OF STOCK' : 'OK',
    }));
    return buildReport({
      type, title: 'Current Stock',
      columns: [c('code', 'Code'), c('product', 'Product'), c('unit', 'Selling Unit'), c('stockWeightKg', 'Stock (KG)', 'weight'), c('thresholdKg', 'Minimum (KG)', 'weight'), c('stockValue', 'Stock Value', 'money'), c('status', 'Status')],
      rows, totals: ['stockWeightKg', 'stockValue'], from, to, dateFiltered: false,
      note: 'Stock is tracked by actual KG using FIFO lots. Value is the remaining landed cost of open lots.',
    });
  }

  if (type === 'lot_stock') {
    const lots = await prisma.inventoryLot.findMany({
      where: { remainingWeightKg: { gt: 0 } },
      include: {
        product: { select: { fruitName: true, variety: true, code: true } },
        supplier: { select: { name: true } },
        purchase: { select: { purchaseNo: true } },
      },
      orderBy: [{ productId: 'asc' }, { purchaseDate: 'asc' }, { createdAt: 'asc' }],
    });
    const rows: Row[] = lots.map((l) => ({
      lotNo: l.lotNo,
      product: l.product.variety ? `${l.product.fruitName} - ${l.product.variety}` : l.product.fruitName,
      supplier: l.supplier.name,
      purchaseNo: l.purchase.purchaseNo,
      purchaseDate: ds(l.purchaseDate),
      boxes: Number(l.boxes),
      unit: l.unit,
      originalWeightKg: Number(l.originalWeightKg),
      remainingWeightKg: Number(l.remainingWeightKg),
      costPerKg: Math.round(Number(l.costPerKg) * 100) / 100,
      remainingValue: l.remainingCost,
      status: l.status,
    }));
    return buildReport({
      type, title: 'Lot-wise Stock (FIFO order)',
      columns: [c('lotNo', 'Lot No'), c('product', 'Product'), c('supplier', 'Supplier'), c('purchaseNo', 'Purchase No'), c('purchaseDate', 'Purchase Date', 'date'), c('boxes', 'Qty / Boxes', 'number'), c('unit', 'Unit'), c('originalWeightKg', 'Original Weight (KG)', 'weight'), c('remainingWeightKg', 'Remaining Weight (KG)', 'weight'), c('costPerKg', 'Cost / KG', 'money'), c('remainingValue', 'Remaining Value', 'money'), c('status', 'Status')],
      rows, totals: ['boxes', 'originalWeightKg', 'remainingWeightKg', 'remainingValue'], from, to, dateFiltered: false,
      note: 'Cost / KG is the landed cost per KG. Oldest lots are consumed first.',
    });
  }

  if (type === 'stock_valuation') {
    const [grouped, products] = await Promise.all([
      prisma.inventoryLot.groupBy({ by: ['productId'], where: { remainingWeightKg: { gt: 0 } }, _sum: { remainingWeightKg: true, remainingCost: true }, _count: true }),
      prisma.product.findMany({ select: { id: true, code: true, fruitName: true, variety: true } }),
    ]);
    const productMap = new Map(products.map((p) => [p.id, p]));
    const totalValue = grouped.reduce((s, g) => s + (g._sum.remainingCost || 0), 0);
    const rows: Row[] = grouped
      .map((g) => {
        const p = productMap.get(g.productId);
        const weight = Number(g._sum.remainingWeightKg || 0);
        const value = g._sum.remainingCost || 0;
        return {
          product: p ? (p.variety ? `${p.fruitName} - ${p.variety}` : p.fruitName) : 'Unknown',
          code: p?.code || '',
          lots: g._count,
          weightKg: Math.round(weight * 1000) / 1000,
          avgCostPerKg: weight > 0 ? Math.round((value / weight) * 100) / 100 : 0,
          value,
          sharePct: totalValue > 0 ? Math.round((value / totalValue) * 10000) / 100 : 0,
        };
      })
      .sort((a, b) => Number(b.value) - Number(a.value));
    return buildReport({
      type, title: 'Stock Valuation',
      columns: [c('code', 'Code'), c('product', 'Product'), c('lots', 'Open Lots', 'number'), c('weightKg', 'Stock (KG)', 'weight'), c('avgCostPerKg', 'Avg Landed Cost / KG', 'money'), c('value', 'Stock Value', 'money'), c('sharePct', 'Share of Value %', 'percent')],
      rows, totals: ['lots', 'weightKg', 'value', 'sharePct'], from, to, dateFiltered: false,
      note: 'Inventory is valued at remaining FIFO landed cost, not at selling price.',
    });
  }

  if (type === 'low_stock') {
    const stock = (await getStockSummary(prisma)).filter((s) => s.lowStock);
    const rows: Row[] = stock
      .map((s) => ({
        code: s.code,
        product: s.variety ? `${s.fruitName} - ${s.variety}` : s.fruitName,
        stockWeightKg: s.stockWeightKg,
        thresholdKg: s.thresholdKg,
        shortfallKg: Math.round((s.thresholdKg - s.stockWeightKg) * 1000) / 1000,
        stockValue: s.stockValue,
      }))
      .sort((a, b) => b.shortfallKg - a.shortfallKg);
    return buildReport({
      type, title: 'Low Stock Products',
      columns: [c('code', 'Code'), c('product', 'Product'), c('stockWeightKg', 'Stock (KG)', 'weight'), c('thresholdKg', 'Minimum (KG)', 'weight'), c('shortfallKg', 'Shortfall (KG)', 'weight'), c('stockValue', 'Stock Value', 'money')],
      rows, totals: ['stockWeightKg', 'thresholdKg', 'shortfallKg', 'stockValue'], from, to, dateFiltered: false,
      note: 'A product is low stock when active stock weight is below its product threshold (or the global threshold when the product threshold is zero).',
    });
  }

  if (type === 'stock_movements') {
    const movements = await prisma.stockMovement.findMany({
      where: { date: range },
      include: { product: { select: { fruitName: true, variety: true } }, lot: { select: { lotNo: true } }, user: { select: { name: true } } },
      orderBy: [{ date: 'desc' }, { id: 'desc' }],
      take: 5000,
    });
    const rows: Row[] = movements.map((m) => ({
      date: ds(m.date),
      movementNo: `SM-${String(m.id).padStart(6, '0')}`,
      product: m.product.variety ? `${m.product.fruitName} - ${m.product.variety}` : m.product.fruitName,
      lotNo: m.lot?.lotNo || '',
      type: m.type,
      quantity: Number(m.quantity),
      unit: m.unit,
      weightKg: Number(m.weightKg),
      costImpact: m.costImpact,
      referenceNo: m.referenceNo || '',
      user: m.user.name,
      reason: m.reason,
    }));
    return buildReport({
      type, title: 'Stock Movements',
      columns: [c('date', 'Date', 'date'), c('movementNo', 'Movement ID'), c('product', 'Product'), c('lotNo', 'Lot No'), c('type', 'Type'), c('quantity', 'Qty', 'number'), c('unit', 'Unit'), c('weightKg', 'Weight (KG)', 'weight'), c('costImpact', 'Cost Impact', 'money'), c('referenceNo', 'Reference'), c('user', 'User'), c('reason', 'Reason / Notes')],
      rows, totals: ['weightKg', 'costImpact'], from, to, dateFiltered: true,
      note: 'Weight in is positive, weight out is negative. Every stock change creates a movement row.',
    });
  }

  const wastages = await prisma.wastage.findMany({
    where: { date: range },
    include: { product: { select: { fruitName: true, variety: true } }, lot: { select: { lotNo: true } }, createdBy: { select: { name: true } } },
    orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
  });
  const rows: Row[] = wastages.map((w) => ({
    date: ds(w.date), wastageNo: w.wastageNo,
    product: w.product.variety ? `${w.product.fruitName} - ${w.product.variety}` : w.product.fruitName,
    lotNo: w.lot.lotNo, weightKg: Number(w.weightKg), quantity: Number(w.quantity), unit: w.unit,
    reason: w.reason, cost: w.cost, notes: w.notes, user: w.createdBy.name,
  }));
  return buildReport({
    type, title: 'Wastage Report',
    columns: [c('date', 'Date', 'date'), c('wastageNo', 'Wastage No'), c('product', 'Product'), c('lotNo', 'Lot No'), c('weightKg', 'Weight (KG)', 'weight'), c('quantity', 'Qty', 'number'), c('unit', 'Unit'), c('reason', 'Reason'), c('cost', 'Cost', 'money'), c('notes', 'Notes'), c('user', 'Recorded By')],
    rows, totals: ['weightKg', 'quantity', 'cost'], from, to, dateFiltered: true,
  });
}
