/**
 * `npm run share` — opens the site on the internet for free through a temporary link, while it runs on this PC:
 *   1. checks the API is running (npm run dev:api),
 *   2. builds the web app (the API serves it, so one address serves the whole site),
 *   3. opens a free Cloudflare quick tunnel and prints the public https link.
 * The link works while this window stays open and changes every time. Ctrl+C stops it.
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';

const PORT = Number(process.env.PORT) || 4100;
const cloudflared = ['C:\Program Files (x86)\cloudflared\cloudflared.exe', 'C:\Program Files\cloudflared\cloudflared.exe'].find((p) => existsSync(p)) ?? 'cloudflared';
let tunnel;
const stop = () => { tunnel?.kill(); process.exit(0); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);

const up = await fetch(`http://localhost:${PORT}/api/v1/health`).then((r) => r.ok).catch(() => false);
if (!up) {
  console.error(`\n✋ الخادم غير شغّال. افتح نافذة أخرى وشغّل:  npm run dev:api\n`);
  process.exit(1);
}

console.log('\n① بناء الموقع (حوالي 20 ثانية)…');
const build = spawnSync('npm', ['run', 'build', '-w', 'web'], { stdio: 'inherit', shell: true });
if (build.status !== 0) process.exit(build.status ?? 1);

console.log('\n② فتح الرابط المؤقت عبر Cloudflare…');
tunnel = spawn(cloudflared, ['tunnel', '--no-autoupdate', '--url', `http://localhost:${PORT}`], { stdio: ['ignore', 'pipe', 'pipe'] });
tunnel.on('error', () => { console.error('\n✋ لم أجد cloudflared. ثبّته بالأمر:  winget install Cloudflare.cloudflared\n'); process.exit(1); });
let shown = false;
const watch = (chunk) => {
  const url = String(chunk).match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/)?.[0];
  if (url && !shown) {
    shown = true;
    try { writeFileSync('field-link.txt', `${url}\n`); } catch { /* the link is also printed below */ }
    console.log(`\n✅ إيواء على الإنترنت الآن:\n\n   ${url}\n\nافتحه من أي جهاز (قد يحتاج الرابط دقيقة ليعمل أول مرة).\nاترك هذه النافذة مفتوحة؛ Ctrl+C للإيقاف. الرابط يتغيّر في كل مرة.\n`);
  }
};
tunnel.stdout.on('data', watch);
tunnel.stderr.on('data', watch);
tunnel.on('exit', (code) => { console.error(`توقف cloudflared (${code}).`); process.exit(code ?? 0); });
