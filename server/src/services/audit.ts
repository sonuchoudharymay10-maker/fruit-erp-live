import { Db, Prisma } from '../prisma';

export async function writeAudit(
  db: Db,
  userId: string | null | undefined,
  action: string,
  entity: string,
  entityId?: string | null,
  reference?: string | null,
  details?: Prisma.InputJsonValue | Record<string, unknown> | null,
): Promise<void> {
  await db.auditLog.create({
    data: {
      userId: userId || null,
      action,
      entity,
      entityId: entityId || null,
      reference: reference || null,
      details: (details === undefined || details === null ? undefined : (details as Prisma.InputJsonValue)),
    },
  });
}
