import { spawn } from 'node:child_process';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { cp, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createGunzip, createGzip } from 'node:zlib';
import { pipeline } from 'node:stream/promises';

/**
 * Backups: a compressed dump of the whole database plus a copy of the uploaded photos, written to apps/api/backups/<date_time>/.
 * It runs by itself once a day (default 03:00), keeps the last 14 days plus one per week for 8 weeks, and every dump is verified
 * (it must end with mysqldump's «Dump completed» line) before it counts. Restoring is done with scripts/restore.ts.
 */
export const BACKUP_DIR = resolve(process.env.BACKUP_DIR ?? join(import.meta.dirname, '../../backups'));
const UPLOADS = resolve(import.meta.dirname, '../../uploads');
const KEEP_DAYS = Number(process.env.BACKUP_KEEP_DAYS ?? 14);
const KEEP_WEEKS = Number(process.env.BACKUP_KEEP_WEEKS ?? 8);
const HOUR = Number(process.env.BACKUP_HOUR ?? 3);

export type Manifest = { stamp: string; kind: 'auto' | 'manual'; createdAt: string; ok: boolean; error?: string; dbBytes: number; photos: number; photoBytes: number; seconds: number };

export function dbConfig() {
  const u = new URL(process.env.DATABASE_URL ?? '');
  return { host: u.hostname, port: u.port || '3306', user: decodeURIComponent(u.username), password: decodeURIComponent(u.password), db: u.pathname.replace(/^\//, '') };
}

/** The MySQL/MariaDB client programs: an explicit path from the environment, XAMPP's, or whatever is on the PATH. */
export function findBin(name: 'mysqldump' | 'mysql') {
  const exe = process.platform === 'win32' ? `${name}.exe` : name;
  const env = process.env[name === 'mysqldump' ? 'MYSQLDUMP_PATH' : 'MYSQL_PATH'];
  const candidates = [env, `C:\\xampp\\mysql\\bin\\${exe}`, `/usr/bin/${name}`, `/usr/local/bin/${name}`].filter((x): x is string => !!x);
  return candidates.find((c) => existsSync(c)) ?? name;
}

const stampOf = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}_${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}`;
let running = false;

async function dirSize(dir: string): Promise<{ files: number; bytes: number }> {
  let files = 0, bytes = 0;
  for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    if (e.isDirectory()) { const s = await dirSize(join(dir, e.name)); files += s.files; bytes += s.bytes; } else { files++; bytes += (await stat(join(dir, e.name))).size; }
  }
  return { files, bytes };
}

/** True when the gzip file really ends with mysqldump's completion marker (a cut-off dump never does). */
async function verifyDump(file: string) {
  let tail = '';
  await pipeline(createReadStream(file), createGunzip(), async function (src) { for await (const c of src) tail = (tail + c.toString('utf8')).slice(-400); });
  return /Dump completed/.test(tail);
}

export async function runBackup(kind: 'auto' | 'manual' = 'manual'): Promise<Manifest> {
  if (running) throw new Error('نسخ احتياطي آخر قيد التنفيذ.');
  running = true;
  const t0 = Date.now();
  const stamp = stampOf();
  const dir = join(BACKUP_DIR, stamp);
  const m: Manifest = { stamp, kind, createdAt: new Date().toISOString(), ok: false, dbBytes: 0, photos: 0, photoBytes: 0, seconds: 0 };
  try {
    await mkdir(dir, { recursive: true });
    const c = dbConfig();
    const file = join(dir, 'db.sql.gz');
    const dump = spawn(findBin('mysqldump'), ['--host', c.host, '--port', c.port, '--user', c.user, '--single-transaction', '--routines', '--triggers', '--no-tablespaces', '--default-character-set=utf8mb4', c.db], { env: { ...process.env, MYSQL_PWD: c.password } });
    let err = '';
    dump.stderr.on('data', (d) => { err += d.toString(); });
    const exited = new Promise<number>((ok) => dump.on('close', (code) => ok(code ?? 1)));
    await pipeline(dump.stdout, createGzip({ level: 9 }), createWriteStream(file));
    if ((await exited) !== 0) throw new Error(`mysqldump فشل: ${err.slice(0, 300)}`);
    if (!(await verifyDump(file))) throw new Error('النسخة غير مكتملة (لم تنتهِ بعلامة اكتمال النسخ).');
    m.dbBytes = (await stat(file)).size;
    if (existsSync(join(UPLOADS, 'photos'))) {
      await cp(join(UPLOADS, 'photos'), join(dir, 'photos'), { recursive: true });
      const s = await dirSize(join(dir, 'photos')); m.photos = s.files; m.photoBytes = s.bytes;
    }
    m.ok = true;
  } catch (e) {
    m.error = (e as Error).message;
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  } finally {
    m.seconds = Math.round((Date.now() - t0) / 100) / 10;
    running = false;
  }
  if (m.ok) { await writeFile(join(BACKUP_DIR, stamp, 'manifest.json'), JSON.stringify(m, null, 2)); await prune().catch(() => {}); }
  return m;
}

export async function listBackups(): Promise<Manifest[]> {
  const out: Manifest[] = [];
  for (const e of await readdir(BACKUP_DIR, { withFileTypes: true }).catch(() => [])) {
    if (!e.isDirectory()) continue;
    try { out.push(JSON.parse(await readFile(join(BACKUP_DIR, e.name, 'manifest.json'), 'utf8')) as Manifest); } catch { /* not a finished backup */ }
  }
  return out.sort((a, b) => b.stamp.localeCompare(a.stamp));
}

/** Keeps every backup of the last KEEP_DAYS days, plus the newest of each of the last KEEP_WEEKS weeks. */
async function prune() {
  const all = await listBackups();
  const now = Date.now();
  const keep = new Set<string>();
  const weeks = new Map<string, string>();
  for (const b of all) {
    const age = (now - new Date(b.createdAt).getTime()) / 86400000;
    if (age <= KEEP_DAYS) keep.add(b.stamp);
    else if (age <= KEEP_WEEKS * 7) { const w = String(Math.floor(age / 7)); if (!weeks.has(w)) weeks.set(w, b.stamp); }
  }
  for (const s of weeks.values()) keep.add(s);
  if (all[0]) keep.add(all[0].stamp);
  for (const b of all) if (!keep.has(b.stamp)) await rm(join(BACKUP_DIR, b.stamp), { recursive: true, force: true });
}

/** Checks every half hour; runs the day's automatic backup once, after the configured hour. */
export function startBackupScheduler() {
  if (process.env.BACKUP_ENABLED === 'false') return () => {};
  const tick = async () => {
    const now = new Date();
    if (now.getHours() < HOUR) return;
    const today = stampOf(now).slice(0, 10);
    if ((await listBackups()).some((b) => b.stamp.startsWith(today) && b.ok)) return;
    const m = await runBackup('auto');
    console.log(m.ok ? `backup ok ${m.stamp} (${m.seconds}s)` : `backup FAILED: ${m.error}`);
  };
  void tick();
  const t = setInterval(() => void tick().catch((e) => console.error('backup', e)), 30 * 60_000);
  return () => clearInterval(t);
}

export const backupStatus = async () => {
  const list = await listBackups();
  return { enabled: process.env.BACKUP_ENABLED !== 'false', hour: HOUR, keepDays: KEEP_DAYS, keepWeeks: KEEP_WEEKS, dir: BACKUP_DIR, running, backups: list.slice(0, 60) };
};
