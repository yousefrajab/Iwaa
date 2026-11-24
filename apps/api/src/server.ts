import { createApp } from './app.ts';
import { config } from './config.ts';
import { prisma } from './db.ts';
import { startLiveDemo } from './services/delivery.ts';
import { startBackupScheduler } from './services/backup.ts';
import { warmFuzzy } from './services/alerts.ts';
import { startBot } from './services/telegram.ts';

const app = createApp();
const server = app.listen(config.PORT, () => console.log(`إيواء API on http://localhost:${config.PORT}/api/v1${config.LIVE_DEMO ? ' (live demo on)' : ''}`));
const stopDemo = config.LIVE_DEMO ? startLiveDemo() : () => {};
const stopBot = startBot();
const stopBackup = startBackupScheduler();
setTimeout(warmFuzzy, 15_000); // prepares the similar-name scan so the alerts page opens instantly

async function shutdown() {
  stopDemo();
  stopBot();
  stopBackup();
  server.close();
  await prisma.$disconnect();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
