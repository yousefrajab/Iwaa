/** Adds demo supervisors (heads over several camp managers). Run: npx tsx --env-file=.env prisma/upgrade-supervisors.ts */
import { prisma } from '../src/db.ts';
import { hashPassword } from '../src/lib/auth.ts';

const camps = await prisma.camp.findMany({ orderBy: { id: 'asc' } });
const groups = [
  { name: 'م. هاني الكرد (مشرف مخيمات الشمال)', email: 'sup@iwaa.test', from: 0, to: 4 },
  { name: 'م. دعاء أبو سمرة (مشرفة مخيمات الجنوب)', email: 'sup2@iwaa.test', from: 4, to: 8 },
];
for (const g of groups) {
  const mine = camps.slice(g.from, g.to);
  const u = (await prisma.user.findUnique({ where: { email: g.email } })) ?? (await prisma.user.create({ data: { name: g.name, email: g.email, role: 'SUPERVISOR', passwordHash: await hashPassword('Iwaa@2026') } }));
  await prisma.userCamp.deleteMany({ where: { userId: u.id } });
  await prisma.userCamp.createMany({ data: mine.map((c) => ({ userId: u.id, campId: c.id })) });
  console.log(g.email, mine.map((c) => c.name).join('، '));
}
await prisma.$disconnect();
