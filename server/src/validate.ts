import { z } from 'zod';
import { ApiError, isDateString } from './utils';

export function validate<T extends z.ZodTypeAny>(schema: T, data: unknown): z.infer<T> {
  const result = schema.safeParse(data);
  if (!result.success) {
    const issues = result.error.issues.map((i) => ({
      path: i.path.join('.'),
      message: i.message,
    }));
    const first = issues[0];
    throw new ApiError(400, first ? `${first.path ? `${first.path}: ` : ''}${first.message}` : 'Invalid request data.', 'VALIDATION', issues);
  }
  return result.data;
}

export const dateStr = z.string().refine((v) => isDateString(v), 'Use a valid date in YYYY-MM-DD format.');
export const unitEnum = z.enum(['KG', 'PETI', 'BOX', 'PIECE']);
export const methodEnum = z.enum(['CASH', 'UPI', 'BANK']);
export const nonNegInt = z.number().int().min(0).max(1_000_000_000_000);
export const positiveInt = z.number().int().min(1).max(1_000_000_000_000);
export const optionalText = (max = 500) => z.string().trim().max(max).optional();
