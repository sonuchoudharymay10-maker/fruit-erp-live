import { Router } from 'express';
import { asyncHandler, ApiError, resolveRange } from '../utils';
import { requireRole } from '../auth';
import { ReportResult } from '../services/reportUtils';
import {
  buildPayableReport,
  buildPurchaseReport,
  buildReceivableReport,
  buildSalesReport,
} from '../services/reportsSales';
import { buildInventoryReport } from '../services/reportsStock';
import { buildAccountsReport } from '../services/reportsAccounts';

const router = Router();
router.use(requireRole('OWNER', 'ACCOUNTANT'));

export const REPORT_IDS = [
  'daily_sales', 'weekly_sales', 'monthly_sales', 'product_sales', 'customer_sales', 'invoice_sales', 'payment_method_sales',
  'daily_purchases', 'monthly_purchases', 'supplier_purchases', 'product_purchases',
  'customer_outstanding', 'customer_ageing', 'customer_ledger', 'pending_invoices', 'unapplied_payments',
  'supplier_outstanding', 'supplier_ageing', 'supplier_ledger', 'supplier_advance',
  'current_stock', 'lot_stock', 'stock_valuation', 'low_stock', 'stock_movements', 'wastage_report',
  'gross_profit', 'net_profit', 'cogs_report', 'operating_expenses', 'cash_summary', 'upi_summary', 'bank_summary',
] as const;

export async function buildReportById(type: string, query: Record<string, unknown>): Promise<ReportResult> {
  if (!(REPORT_IDS as readonly string[]).includes(type)) throw new ApiError(404, `Unknown report: ${type}`);
  const range = resolveRange(query, 'month');
  const q = query as Record<string, unknown>;

  let report: ReportResult;
  if (['daily_sales', 'weekly_sales', 'monthly_sales', 'product_sales', 'customer_sales', 'invoice_sales', 'payment_method_sales'].includes(type)) {
    report = await buildSalesReport(type, range.fromDate, range.toDate, q);
  } else if (['daily_purchases', 'monthly_purchases', 'supplier_purchases', 'product_purchases'].includes(type)) {
    report = await buildPurchaseReport(type, range.fromDate, range.toDate);
  } else if (['customer_outstanding', 'customer_ageing', 'customer_ledger', 'pending_invoices', 'unapplied_payments'].includes(type)) {
    report = await buildReceivableReport(type, range.fromDate, range.toDate, q);
  } else if (['supplier_outstanding', 'supplier_ageing', 'supplier_ledger', 'supplier_advance'].includes(type)) {
    report = await buildPayableReport(type, range.fromDate, range.toDate, q);
  } else if (['current_stock', 'lot_stock', 'stock_valuation', 'low_stock', 'stock_movements', 'wastage_report'].includes(type)) {
    report = await buildInventoryReport(type, range.fromDate, range.toDate);
  } else {
    report = await buildAccountsReport(type, range.fromDate, range.toDate);
  }

  // Generic search and sorting over returned rows.
  const search = String(query.search || '').trim().toLowerCase();
  let rows = report.rows;
  if (search) {
    rows = rows.filter((row) =>
      Object.values(row).some((value) => value !== null && value !== undefined && String(value).toLowerCase().includes(search)),
    );
  }
  const sort = typeof query.sort === 'string' ? query.sort : '';
  if (sort && report.columns.some((col) => col.key === sort)) {
    const dir = query.order === 'desc' ? -1 : 1;
    rows = [...rows].sort((a, b) => {
      const av = a[sort];
      const bv = b[sort];
      if (typeof av === 'number' && typeof bv === 'number') return (av - bv) * dir;
      return String(av ?? '').localeCompare(String(bv ?? '')) * dir;
    });
  }
  return { ...report, rows };
}

router.get(
  '/:type',
  asyncHandler(async (req, res) => {
    res.json(await buildReportById(req.params.type, req.query as Record<string, unknown>));
  }),
);

export default router;
