/** Rebuilds the civil registry from the camps' families plus families outside the camps. Run: npx tsx --env-file=.env prisma/civil.ts */
import { prisma } from '../src/db.ts';
import { rebuildCivilRegistry } from '../src/services/civil.ts';

const n = await rebuildCivilRegistry();
console.log(`civil registry: ${n} people`);
await prisma.$disconnect();
