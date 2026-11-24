/**
 * Restores a backup made by the platform.
 *   npx tsx --env-file=.env scripts/restore.ts <stamp> [--into <database>] [--photos]
 * Without --into the dump is loaded into «<database>_restore» (a safe copy to inspect); to replace the live database
 * pass its own name explicitly. --photos also copies the saved photos back to apps/api/uploads/photos.
 */
import { spawn } from 'node:child_process';
import { createReadStream, existsSync } from 'node:fs';
import { cp, mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createGunzip } from 'node:zlib';
import { pipeline } from 'node:stream/promises';
import { BACKUP_DIR, dbConfig, findBin } from '../src/services/backup.ts';

const [stamp, ...rest] = process.argv.slice(2);
if (!stamp) { console.error('usage: restore.ts <stamp> [--into <database>] [--photos]'); process.exit(1); }
const c = dbConfig();
const into = rest.includes('--into') ? rest[rest.indexOf('--into') + 1]! : `${c.db}_restore`;
const file = join(BACKUP_DIR, stamp, 'db.sql.gz');
if (!existsSync(file)) { console.error(`no such backup: ${file}`); process.exit(1); }
const run = (args: string[]) => new Promise<void>((ok, no) => { const p = spawn(findBin('mysql'), ['--host', c.host, '--port', c.port, '--user', c.user, ...args], { env: { ...process.env, MYSQL_PWD: c.password }, stdio: ['pipe', 'inherit', 'inherit'] }); p.on('close', (code) => (code === 0 ? ok() : no(new Error(`mysql exited ${code}`)))); p.stdin.end(); });
await run(['-e', `CREATE DATABASE IF NOT EXISTS \`${into}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`]);
const mysql = spawn(findBin('mysql'), ['--host', c.host, '--port', c.port, '--user', c.user, '--default-character-set=utf8mb4', into], { env: { ...process.env, MYSQL_PWD: c.password }, stdio: ['pipe', 'inherit', 'inherit'] });
const done = new Promise<number>((ok) => mysql.on('close', (code) => ok(code ?? 1)));
await pipeline(createReadStream(file), createGunzip(), mysql.stdin);
if ((await done) !== 0) { console.error('restore failed'); process.exit(1); }
console.log(`restored ${stamp} into database "${into}"`);
if (rest.includes('--photos') && existsSync(join(BACKUP_DIR, stamp, 'photos'))) {
  const dest = resolve(import.meta.dirname, '../uploads/photos');
  await mkdir(dest, { recursive: true });
  await cp(join(BACKUP_DIR, stamp, 'photos'), dest, { recursive: true });
  console.log('photos restored');
}
