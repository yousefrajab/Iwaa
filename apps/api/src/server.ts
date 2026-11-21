import { createApp } from './app.ts';
import { config } from './config.ts';
import { prisma } from './db.ts';
import { startLiveDemo } from './services/delivery.ts';

const app = createApp();
const server = app.listen(config.PORT, () => console.log(`إيواء API on http://localhost:${config.PORT}/api/v1${config.LIVE_DEMO ? ' (live demo on)' : ''}`));
const stopDemo = config.LIVE_DEMO ? startLiveDemo() : () => {};

async function shutdown() {
  stopDemo();
  server.close();
  await prisma.$disconnect();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
