// Adds the demo data-admin account to a database seeded before that role existed.
// Run once: npx tsx --env-file=.env prisma/add-data-admin.ts
import { hashPassword } from '../src/lib/auth.ts';
import { prisma } from '../src/db.ts';

const org = await prisma.organization.findFirstOrThrow({ orderBy: { id: 'asc' } });
await prisma.user.upsert({
  where: { email: 'data@iwaa.test' },
  update: {},
  create: { name: 'أ. ريم أبو شمالة', email: 'data@iwaa.test', passwordHash: await hashPassword('Iwaa@2026'), role: 'DATA_ADMIN', orgId: org.id },
});
console.log('data@iwaa.test ready');
await prisma.$disconnect();
