/** Adds sections, the oversight account and demo money/aid records where missing. Run: npx tsx --env-file=.env prisma/upgrade-camps.ts */
import { prisma } from '../src/db.ts';
import { seedCampOps } from '../src/services/demo-camps.ts';

console.log(await seedCampOps());
await prisma.$disconnect();
