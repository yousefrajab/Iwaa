import { prisma } from '../db.ts';
import { config } from '../config.ts';

/**
 * The family portal's Telegram bot (free Bot API, long polling — no public URL needed). A family connects by opening
 * the link/QR a staff member gives them in person; after that it receives notices and sign-in codes there.
 * With no TELEGRAM_BOT_TOKEN everything here is a safe no-op.
 */
const TOKEN = config.TELEGRAM_BOT_TOKEN;
export const tgEnabled = !!TOKEN;
export const botUsername = () => config.TELEGRAM_BOT_USERNAME ?? null;
const api = (method: string, body: unknown, signal?: AbortSignal) =>
  fetch(`https://api.telegram.org/bot${TOKEN}/${method}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal }).then((r) => r.json() as Promise<{ ok: boolean; result?: unknown; description?: string }>);

/** Sends a message to a Telegram chat; false when the bot is off or Telegram refused (e.g. the user blocked it). */
export async function tgSend(chatId: string, text: string): Promise<boolean> {
  if (!tgEnabled) return false;
  try { return (await api('sendMessage', { chat_id: chatId, text, parse_mode: 'HTML', disable_web_page_preview: true })).ok; } catch { return false; }
}
export const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Tells every family (optionally only one section's) of a camp that has Telegram connected. Returns how many got it. */
export async function tgBroadcast(campId: number, text: string, sectionId?: number | null) {
  if (!tgEnabled) return 0;
  const hh = await prisma.household.findMany({ where: { campId, telegramChatId: { not: null }, portalLocked: false, ...(sectionId ? { sectionId } : {}) }, select: { telegramChatId: true } });
  let sent = 0;
  for (const h of hh) { if (await tgSend(h.telegramChatId!, text)) sent++; await new Promise((r) => setTimeout(r, 40)); }
  return sent;
}

async function onMessage(chatId: string, text: string) {
  const m = text.match(/^\/start(?:\s+(\S+))?/);
  if (!m) { await tgSend(chatId, 'أهلًا بك في بوت <b>إيواء</b>. لربط حسابك اطلب من مسؤول المخيم رمز الربط (QR) وافتحه.'); return; }
  const code = m[1];
  if (!code) { await tgSend(chatId, 'أهلًا بك في بوت <b>إيواء</b>. لربط أسرتك اطلب من مسؤول المخيم رمز الربط (QR) وافتحه من جوالك.'); return; }
  const link = await prisma.portalLink.findUnique({ where: { code } });
  if (!link || link.usedAt || link.expiresAt < new Date()) { await tgSend(chatId, 'رمز الربط غير صالح أو انتهت صلاحيته. اطلب رمزًا جديدًا من مسؤول المخيم.'); return; }
  const h = await prisma.household.findUnique({ where: { id: link.householdId }, select: { id: true, headName: true } });
  if (!h) return;
  await prisma.$transaction([
    prisma.portalLink.update({ where: { id: link.id }, data: { usedAt: new Date() } }),
    prisma.household.update({ where: { id: h.id }, data: { telegramChatId: chatId, telegramLinkedAt: new Date() } }),
  ]);
  await tgSend(chatId, `تم ربط أسرة <b>${esc(h.headName)}</b> ✓\nستصلك هنا إعلانات المخيم، ومواعيد الاستلام، ورمز الدخول إلى بوابة الأسرة.`);
}

/** Long-polls Telegram for messages (only when a token is set). */
export function startBot() {
  if (!tgEnabled) return () => {};
  let offset = 0, alive = true;
  const ctl = new AbortController();
  (async () => {
    while (alive) {
      try {
        const r = await api('getUpdates', { offset, timeout: 25, allowed_updates: ['message'] }, ctl.signal);
        for (const u of (r.result ?? []) as { update_id: number; message?: { chat: { id: number; type: string }; text?: string } }[]) {
          offset = u.update_id + 1;
          if (u.message?.chat.type === 'private' && u.message.text) await onMessage(String(u.message.chat.id), u.message.text).catch((e) => console.error('bot', e));
        }
      } catch { if (alive) await new Promise((r) => setTimeout(r, 5000)); }
    }
  })();
  console.log('Telegram bot polling');
  return () => { alive = false; ctl.abort(); };
}
