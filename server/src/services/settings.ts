import { Db, Prisma } from '../prisma';

export const SETTINGS_ID = 1;

export const DEFAULT_FORMATS = {
  invoiceNumberFormat: 'INV-{FY}-{SEQ:4}',
  purchaseNumberFormat: 'PUR-{FY}-{SEQ:4}',
  receiptNumberFormat: 'RCP-{FY}-{SEQ:4}',
  paymentNumberFormat: 'PAY-{FY}-{SEQ:4}',
  returnNumberFormat: 'CN-{FY}-{SEQ:4}',
  refundNumberFormat: 'REF-{FY}-{SEQ:4}',
  expenseNumberFormat: 'EXP-{FY}-{SEQ:4}',
  wastageNumberFormat: 'WST-{FY}-{SEQ:4}',
  adjustmentNumberFormat: 'ADJ-{FY}-{SEQ:4}',
  lotNumberFormat: 'LOT-{FY}-{SEQ:4}',
} as const;

type SettingsRecord = Prisma.SettingsGetPayload<Record<string, never>>;

export async function getSettings(db: Db): Promise<SettingsRecord> {
  const existing = await db.settings.findUnique({ where: { id: SETTINGS_ID } });
  if (existing) return existing;
  return db.settings.create({ data: { id: SETTINGS_ID } });
}

export type DocType =
  | 'invoice'
  | 'purchase'
  | 'receipt'
  | 'payment'
  | 'return'
  | 'refund'
  | 'expense'
  | 'wastage'
  | 'adjustment'
  | 'lot';

const SETTING_FIELD: Record<DocType, keyof SettingsRecord> = {
  invoice: 'invoiceNumberFormat',
  purchase: 'purchaseNumberFormat',
  receipt: 'receiptNumberFormat',
  payment: 'paymentNumberFormat',
  return: 'returnNumberFormat',
  refund: 'refundNumberFormat',
  expense: 'expenseNumberFormat',
  wastage: 'wastageNumberFormat',
  adjustment: 'adjustmentNumberFormat',
  lot: 'lotNumberFormat',
};

export function formatDocNo(format: string, seq: number, date: Date): string {
  const yyyy = date.getUTCFullYear();
  const mm = String(date.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(date.getUTCDate()).padStart(2, '0');
  const yy = String(yyyy % 100).padStart(2, '0');
  return format
    .replace(/\{FY\}/g, fyLabel(date))
    .replace(/\{YYYY\}/g, String(yyyy))
    .replace(/\{YY\}/g, yy)
    .replace(/\{MM\}/g, mm)
    .replace(/\{DD\}/g, dd)
    .replace(/\{SEQ(?::(\d{1,2}))?\}/g, (_m, width?: string) => {
      const w = width ? Math.min(12, Math.max(1, Number(width))) : 4;
      return String(seq).padStart(w, '0');
    });
}

function fyLabel(date: Date): string {
  const y = date.getUTCFullYear();
  const m = date.getUTCMonth();
  const start = m >= 3 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

/**
 * Atomically increments a document sequence inside the caller's transaction.
 * Formats containing {FY} reset each Indian financial year (April-March).
 */
export async function nextDocNo(db: Db, doc: DocType, date: Date): Promise<string> {
  const settings = await getSettings(db);
  const format = String(settings[SETTING_FIELD[doc]] || DEFAULT_FORMATS[SETTING_FIELD[doc] as keyof typeof DEFAULT_FORMATS]);
  return nextNoWithFormat(db, doc, format, date);
}

export async function nextNoWithFormat(db: Db, doc: string, format: string, date: Date): Promise<string> {
  if (!/\{SEQ(?::\d{1,2})?\}/.test(format)) {
    throw new Error(`Document number format for ${doc} must contain {SEQ} or {SEQ:n}`);
  }
  const period = format.includes('{FY}') ? fyLabel(date) : 'ALL';
  const key = `${doc}:${format}:${period}`;
  const rows = await db.$queryRaw<{ value: number }[]>`
    INSERT INTO "Sequence" ("key", "value") VALUES (${key}, 1)
    ON CONFLICT ("key") DO UPDATE SET "value" = "Sequence"."value" + 1
    RETURNING "value"
  `;
  return formatDocNo(format, rows[0].value, date);
}

export function isAllowedFormat(format: string): boolean {
  return (
    typeof format === 'string' &&
    format.length >= 4 &&
    format.length <= 60 &&
    /\{SEQ(?::\d{1,2})?\}/.test(format) &&
    /^[A-Za-z0-9_\-/{}.]+$/.test(format)
  );
}
