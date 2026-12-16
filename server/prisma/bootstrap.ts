// Creates the first Owner account and empty business settings for a new deployment.
// It never creates demo users or demo business data. Safe to run on every deploy.
import 'dotenv/config';
import { PrismaClient, Role } from '@prisma/client';
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

async function main() {
  const email = (process.env.OWNER_EMAIL || '').trim().toLowerCase();
  const password = process.env.OWNER_PASSWORD || '';
  const name = (process.env.OWNER_NAME || 'Owner').trim() || 'Owner';
  const businessName = (process.env.BUSINESS_NAME || 'FRUIT Wholesale').trim() || 'FRUIT Wholesale';

  if (!email || !password) {
    throw new Error('Set OWNER_EMAIL and OWNER_PASSWORD to create the first Owner account.');
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('OWNER_EMAIL must be a valid email address.');
  }
  if (password.length < 8 || !/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
    throw new Error('OWNER_PASSWORD must be at least 8 characters and contain a letter and a number.');
  }

  const existingOwner = await prisma.user.findFirst({ where: { role: Role.OWNER } });
  if (existingOwner) {
    console.log(`Owner account already exists (${existingOwner.email}). Bootstrap skipped.`);
    return;
  }

  const emailTaken = await prisma.user.findUnique({ where: { email } });
  if (emailTaken) {
    throw new Error(`The email ${email} already belongs to another user. Use a different OWNER_EMAIL.`);
  }

  await prisma.settings.upsert({
    where: { id: 1 },
    update: {},
    create: {
      id: 1,
      businessName,
      backupEnabled: true,
      backupIntervalHours: 24,
      backupKeepCount: 14,
    },
  });

  const passwordHash = await bcrypt.hash(password, 12);
  const owner = await prisma.user.create({
    data: { name, email, passwordHash, role: Role.OWNER },
  });

  await prisma.auditLog.create({
    data: {
      userId: owner.id,
      action: 'CREATE_OWNER',
      entity: 'User',
      entityId: owner.id,
      reference: email,
      details: { bootstrap: true },
    },
  });

  console.log(`Owner account created for ${email}.`);
}

main()
  .catch((error) => {
    console.error('Owner bootstrap failed:', error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
