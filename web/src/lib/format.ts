export type MoneyInput = number | string | null | undefined;

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2 });
const inr0 = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 0, maximumFractionDigits: 0 });

/** paise -> "₹1,23,456.78" */
export function money(paise: MoneyInput): string {
  const value = Number(paise || 0) / 100;
  return inr.format(Number.isFinite(value) ? value : 0);
}

/** paise -> "₹1,23,457" for large KPI cards */
export function moneyRound(paise: MoneyInput): string {
  const value = Math.round(Number(paise || 0) / 100);
  return inr0.format(Number.isFinite(value) ? value : 0);
}

export function moneyCompact(paise: MoneyInput): string {
  const rupees = Number(paise || 0) / 100;
  const abs = Math.abs(rupees);
  if (abs >= 10000000) return `₹${(rupees / 10000000).toFixed(2)} Cr`;
  if (abs >= 100000) return `₹${(rupees / 100000).toFixed(2)} L`;
  if (abs >= 1000) return `₹${(rupees / 1000).toFixed(1)}K`;
  return inr0.format(rupees);
}

/** String/number rupees -> integer paise */
export function rupeesToPaise(value: string | number | null | undefined): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100);
}

/** paise -> plain rupee input string */
export function paiseToRupees(paise: MoneyInput): string {
  return (Number(paise || 0) / 100).toFixed(2);
}

export function num(value: unknown, fallback = 0): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export function qty(value: unknown): string {
  const n = Number(value || 0);
  return Number.isInteger(n) ? String(n) : n.toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
}

export function weightKg(value: unknown): string {
  return `${num(value).toFixed(3)} KG`;
}

export function pct(value: unknown): string {
  return `${num(value).toFixed(1)}%`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function todayStr(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function dateOffset(days: number, from = todayStr()): string {
  const d = new Date(`${from}T00:00:00`);
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function firstOfMonth(day = todayStr()): string {
  return `${day.slice(0, 7)}-01`;
}

export function firstOfYear(day = todayStr()): string {
  return `${day.slice(0, 4)}-01-01`;
}

export function formatDate(value: string | Date | null | undefined): string {
  if (!value) return '—';
  const s = typeof value === 'string' ? value.slice(0, 10) : value.toISOString().slice(0, 10);
  const [y, m, d] = s.split('-').map(Number);
  if (!y || !m || !d) return String(value);
  return `${String(d).padStart(2, '0')} ${MONTHS[m - 1]} ${y}`;
}

export function formatDateTime(value: string | Date | null | undefined): string {
  if (!value) return '—';
  const d = typeof value === 'string' ? new Date(value) : value;
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export const UNIT_LABELS: Record<string, string> = { KG: 'KG', PETI: 'Peti', BOX: 'Box', PIECE: 'Piece' };
export const UNITS = ['KG', 'PETI', 'BOX', 'PIECE'] as const;

export const ROLE_LABELS: Record<string, string> = {
  OWNER: 'Owner / Admin',
  BILLING: 'Billing Staff',
  STOCK: 'Stock Manager',
  COLLECTION: 'Collection Staff',
  ACCOUNTANT: 'Accountant',
};

export const ROLE_DESCRIPTIONS: Record<string, string> = {
  OWNER: 'Full access, reports, users, settings, backup and approvals.',
  BILLING: 'Create invoices, record customer payments and view permitted customer details.',
  STOCK: 'Manage products, purchases, inventory, wastage and stock adjustment requests.',
  COLLECTION: 'Record customer collections and view customer balances and payment history.',
  ACCOUNTANT: 'View financial reports, ledgers, expenses and accounting data. Export reports.',
};

export const METHOD_LABELS: Record<string, string> = { CASH: 'Cash', UPI: 'UPI', BANK: 'Bank Transfer', CREDIT: 'Credit' };
export const STATUS_LABELS: Record<string, string> = {
  POSTED: 'Posted',
  PARTIALLY_RETURNED: 'Partially Returned',
  RETURNED: 'Returned',
  CANCELLED: 'Cancelled',
  PENDING: 'Pending',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
};
export const EXPENSE_CATEGORIES: { value: string; label: string }[] = [
  { value: 'RENT', label: 'Rent' },
  { value: 'SALARIES', label: 'Salaries' },
  { value: 'ELECTRICITY', label: 'Electricity' },
  { value: 'FUEL', label: 'Fuel' },
  { value: 'MAINTENANCE', label: 'Maintenance' },
  { value: 'PACKAGING', label: 'Packaging' },
  { value: 'PHONE_INTERNET', label: 'Phone / Internet' },
  { value: 'OTHER', label: 'Other expenses' },
];
export const EXPENSE_LABELS: Record<string, string> = Object.fromEntries(EXPENSE_CATEGORIES.map((c) => [c.value, c.label]));
export const WASTAGE_REASONS: { value: string; label: string }[] = [
  { value: 'ROTTEN', label: 'Rotten fruit' },
  { value: 'DAMAGED', label: 'Damaged fruit' },
  { value: 'SPOILAGE', label: 'Spoilage' },
  { value: 'HANDLING', label: 'Handling damage' },
  { value: 'OTHER', label: 'Other' },
];
export const WASTAGE_LABELS: Record<string, string> = Object.fromEntries(WASTAGE_REASONS.map((c) => [c.value, c.label]));
export const MOVEMENT_LABELS: Record<string, string> = {
  PURCHASE_IN: 'Purchase In',
  SALE_OUT: 'Sale Out',
  SALE_RETURN_IN: 'Sale Return In',
  WASTAGE_OUT: 'Wastage Out',
  ADJUSTMENT_IN: 'Adjustment In',
  ADJUSTMENT_OUT: 'Adjustment Out',
  SALE_CANCEL_IN: 'Sale Cancellation In',
};
export const LEDGER_TYPE_LABELS: Record<string, string> = {
  OPENING: 'Opening',
  SALE: 'Sales Invoice',
  SALE_RETURN: 'Credit Note',
  SALE_CANCEL: 'Invoice Cancel',
  CUST_PAYMENT: 'Payment',
  REFUND: 'Refund',
  ADJUSTMENT: 'Adjustment',
  PURCHASE: 'Purchase',
  SUPPLIER_PAYMENT: 'Supplier Payment',
};

export function ledgerType(type: string): string {
  return LEDGER_TYPE_LABELS[type] || type || 'Entry';
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return 'Something went wrong.';
}
