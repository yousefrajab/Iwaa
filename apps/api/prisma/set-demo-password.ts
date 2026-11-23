/**
 * Sets one new password for EVERY account (use before showing the demo on a public link, so the well-known
 * demo password stops working). Run: npx tsx --env-file=.env prisma/set-demo-password.ts "NewPassword123"
 */
import { prisma } from '../src/db.ts';
import { hashPassword } from '../src/lib/auth.ts';

const pw = process.argv[2];
if (!pw || pw.length < 10) { console.error('Give a password of at least 10 characters.'); process.exit(1); }
const hash = await hashPassword(pw);
const r = await prisma.user.updateMany({ data: { passwordHash: hash } });
console.log(`Updated ${r.count} accounts.`);
await prisma.$disconnect();
