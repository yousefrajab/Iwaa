import { createApp } from './app.ts';
import { config } from './config.ts';
import { prisma } from './db.ts';
import { startLiveDemo } from './services/delivery.ts';
import { startBackupScheduler } from './services/backup.ts';
import { warmFuzzy } from './services/alerts.ts';
import { ensureDerivedRules, recomputeDerived, reseatApprox, runOnce } from './services/derived.ts';
import { startBot } from './services/telegram.ts';

const app = createApp();
const server = app.listen(config.PORT, () => console.log(`إيواء API on http://localhost:${config.PORT}/api/v1${config.LIVE_DEMO ? ' (live demo on)' : ''}`));
const stopDemo = config.LIVE_DEMO ? startLiveDemo() : () => {};
const stopBot = startBot();
const stopBackup = startBackupScheduler();
// Derived facts (nursing mothers, orphans): once for rules added since the data was entered, then daily as children grow older.
setTimeout(() => { void ensureDerivedRules().then((r) => { if (r) console.log('derived rules applied', r); }).catch((e) => console.error('derived rules failed', e)); }, 5_000);
const derivedTimer = setInterval(() => { void recomputeDerived().catch((e) => console.error('derived refresh failed', e)); }, 24 * 3600_000);
setTimeout(() => { void runOnce('tents-inside-outline-v1', () => reseatApprox()).then((r) => { if (r) console.log('tents re-seated inside outlines', r); }).catch((e) => console.error('re-seat failed', e)); }, 8_000);
setTimeout(warmFuzzy, 15_000); // prepares the similar-name scan so the alerts page opens instantly

async function shutdown() {
  stopDemo();
  stopBot();
  stopBackup();
  clearInterval(derivedTimer);
  server.close();
  await prisma.$disconnect();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
