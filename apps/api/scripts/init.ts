/**
 * Prepares a CLEAN installation: no demo data, no demo accounts. Creates the one platform-admin account
 * (everything else — camps, boundaries, users, families — is added from the site itself).
 *
 *   npm run fresh -- --name "اسم المدير" --email admin@example.org [--password "..."]
 *
 * The tables must already exist (`npm run db:push -w @iwaa/api`; `npm run fresh` does it for you).
 * Refuses to run when any user already exists, so it can never overwrite a live system.
 * Without --password a strong one is generated and printed once: change it after the first sign-in.
 */
import { randomInt } from 'node:crypto';
import { hashPassword } from '../src/lib/auth.ts';
import { prisma } from '../src/db.ts';

// Takes every word up to the next flag, so a multi-word name survives Windows/npm quoting.
const arg = (k: string) => {
  const i = process.argv.indexOf(`--${k}`);
  if (i < 0) return undefined;
  const words: string[] = [];
  for (const w of process.argv.slice(i + 1)) { if (w.startsWith('--')) break; words.push(w); }
  return words.join(' ') || undefined;
};
const name = arg('name') ?? process.env.ADMIN_NAME ?? 'مدير المنصة';
const email = (arg('email') ?? process.env.ADMIN_EMAIL ?? '').trim().toLowerCase();
let password = arg('password') ?? process.env.ADMIN_PASSWORD ?? '';

function fail(msg: string): never { console.error(`\n✗ ${msg}\n`); process.exit(1); }

if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) fail('أدخل بريد المدير: npm run fresh -- --email admin@example.org');
if (name.trim().length < 3) fail('اسم المدير يجب أن يكون 3 أحرف على الأقل.');
if (password && (password.length < 10 || password === 'Iwaa@2026')) fail('كلمة المرور يجب أن تكون 10 أحرف على الأقل وغير كلمة العرض التجريبية.');

const generated = !password;
if (generated) {
  const chars = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!@#$%';
  password = Array.from({ length: 16 }, () => chars[randomInt(chars.length)]).join('');
}

try {
  if ((await prisma.user.count()) > 0) fail('قاعدة البيانات تحتوي مستخدمين مسبقًا. هذا السكربت للتركيب النظيف فقط، ولن يغيّر نظامًا قائمًا.');
  if (!(await prisma.organization.count())) await prisma.organization.create({ data: { name: 'المنصة', short: 'إيو', color: '#0E9F75' } });
  const u = await prisma.user.create({ data: { name: name.trim(), email, role: 'PLATFORM_ADMIN', passwordHash: await hashPassword(password) } });
  await prisma.auditLog.create({ data: { userId: u.id, action: 'install', entity: 'user', entityId: u.id, data: { clean: true } } });
  console.log('\n✓ تم التركيب النظيف (بلا أي بيانات تجريبية).');
  console.log(`  البريد:       ${email}`);
  if (generated) console.log(`  كلمة المرور:  ${password}   ← احفظها الآن، لن تظهر مرة أخرى`);
  console.log('\n  الخطوات التالية من داخل الموقع: المخيمات ← إضافة مخيم ← رسم الحدود ← المستخدمون ← رفع بيانات الأسر.\n');
} catch (e) {
  fail(`تعذّر التركيب: ${(e as Error).message}`);
} finally {
  await prisma.$disconnect();
}
