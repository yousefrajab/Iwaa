/** Runs one backup now: npm run backup */
import { runBackup } from '../src/services/backup.ts';
const m = await runBackup('manual');
console.log(m.ok ? `backup ok: ${m.stamp} — database ${(m.dbBytes / 1e6).toFixed(1)} MB, ${m.photos} photos, ${m.seconds}s` : `backup FAILED: ${m.error}`);
process.exit(m.ok ? 0 : 1);
