/**
 * Imports a families file from the command line (same checks and steps as the site's import page), as an existing
 * platform admin — for a first load of a camp's data.
 *
 *   npm run import:file -w @iwaa/api -- "C:\path\file.xlsx" [--as admin@example.org]
 *
 */
import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { prisma } from '../src/db.ts';
import type { SessionUser } from '../src/lib/auth.ts';
import { runImport } from '../src/routes/importer.ts';

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith('--') && args[args.indexOf(a) - 1] !== '--as');
const asEmail = args.includes('--as') ? args[args.indexOf('--as') + 1] : undefined;
if (!file) { console.error('اكتب مسار الملف: npm run import:file -w @iwaa/api -- "C:\path\file.xlsx"'); process.exit(1); }

const u = await prisma.user.findFirst({ where: { role: 'PLATFORM_ADMIN', active: true, ...(asEmail ? { email: asEmail.toLowerCase() } : {}) }, orderBy: { id: 'asc' }, include: { supervised: { select: { campId: true } } } });
if (!u) { console.error('لا يوجد مدير منصة فعّال' + (asEmail ? ` بالبريد ${asEmail}` : '') + '.'); process.exit(1); }
const user: SessionUser = { id: u.id, name: u.name, email: u.email, role: u.role, orgId: u.orgId, campId: u.campId, campIds: u.supervised.map((x) => x.campId) };
const body = { fileName: basename(file), data: (await readFile(file)).toString('base64'), mode: 'skip' as const };

console.log(`الاستيراد باسم: ${u.name} (${u.email})`);
const r = await runImport(user, body);
console.log(JSON.stringify(r, null, 2));
await prisma.$disconnect();
process.exit(0); // notifications keep timers open otherwise
