import { prisma } from '../db.ts';
import { config } from '../config.ts';
import { esc, tgEnabled, tgSend } from './telegram.ts';

/**
 * Messaging families. One place decides how a message reaches a family:
 *   Telegram (free, when the family linked it) → WhatsApp (if configured) → SMS (if configured).
 * Providers (MSG_PROVIDER): «log» records the message without sending (safe default, and for testing), «twilio» sends SMS and WhatsApp
 * through Twilio, «http» posts {to, message, sender} as JSON to any SMS gateway. Every attempt is stored in OutboundMessage.
 */
export type Channel = 'SMS' | 'WHATSAPP' | 'TELEGRAM';
export type Kind = 'NOTICE' | 'CUSTOM' | 'POST';
export type Result = { channel: Channel | null; status: 'SENT' | 'FAILED' | 'DRY' | 'SKIPPED'; error?: string };

const live = () => (config.MSG_PROVIDER === 'twilio' ? !!(config.TWILIO_SID && config.TWILIO_TOKEN) : config.MSG_PROVIDER === 'http' ? !!config.SMS_HTTP_URL : false);
export const providerInfo = () => ({
  provider: config.MSG_PROVIDER, live: live(), sms: live() && (config.MSG_PROVIDER === 'http' || !!config.TWILIO_FROM), whatsapp: config.MSG_PROVIDER === 'twilio' && !!config.TWILIO_WHATSAPP_FROM && live(), telegram: tgEnabled,
});

/** 0599123456 → +970599123456 (the format SMS providers expect). */
export const e164 = (p: string | null | undefined) => { const d = (p ?? '').replace(/\D/g, ''); if (/^0\d{9}$/.test(d)) return `+970${d.slice(1)}`; if (/^970\d{9}$/.test(d) || /^972\d{9}$/.test(d)) return `+${d}`; return null; };

async function viaTwilio(to: string, text: string, whatsapp: boolean) {
  const from = whatsapp ? config.TWILIO_WHATSAPP_FROM : config.TWILIO_FROM;
  const body = new URLSearchParams({ To: whatsapp ? `whatsapp:${to}` : to, From: from!, Body: text });
  const r = await fetch(`${config.TWILIO_BASE}/2010-04-01/Accounts/${config.TWILIO_SID}/Messages.json`, { method: 'POST', headers: { Authorization: `Basic ${Buffer.from(`${config.TWILIO_SID}:${config.TWILIO_TOKEN}`).toString('base64')}`, 'Content-Type': 'application/x-www-form-urlencoded' }, body });
  if (!r.ok) throw new Error(`Twilio ${r.status}: ${(await r.text()).slice(0, 160)}`);
}
async function viaHttp(to: string, text: string) {
  const r = await fetch(config.SMS_HTTP_URL!, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(config.SMS_HTTP_TOKEN ? { Authorization: `Bearer ${config.SMS_HTTP_TOKEN}` } : {}) }, body: JSON.stringify({ to, message: text, sender: config.MSG_SENDER }) });
  if (!r.ok) throw new Error(`gateway ${r.status}: ${(await r.text()).slice(0, 160)}`);
}

/** Sends one SMS or WhatsApp text to a phone number and records it. */
export async function sendToPhone(o: { phone: string | null; text: string; channel: 'SMS' | 'WHATSAPP'; householdId?: number; kind: Kind; userId?: number; projectId?: number }): Promise<Result> {
  const to = e164(o.phone);
  const info = providerInfo();
  let status: Result['status'] = 'SENT', error: string | undefined;
  if (!to) { status = 'FAILED'; error = 'رقم الجوال غير صالح'; }
  else if (!info.live) status = 'DRY';
  else if (o.channel === 'WHATSAPP' && !info.whatsapp) { status = 'FAILED'; error = 'واتساب غير مضبوط عند المزوّد'; }
  else if (o.channel === 'SMS' && !info.sms) { status = 'FAILED'; error = 'الرسائل النصية غير مضبوطة عند المزوّد'; }
  else {
    try { if (config.MSG_PROVIDER === 'twilio') await viaTwilio(to, o.text, o.channel === 'WHATSAPP'); else await viaHttp(to, o.text); }
    catch (e) { status = 'FAILED'; error = (e as Error).message; }
  }
  await prisma.outboundMessage.create({ data: { householdId: o.householdId ?? null, phone: o.phone, channel: o.channel, kind: o.kind, body: o.text, status, provider: config.MSG_PROVIDER, error: error ?? null, projectId: o.projectId ?? null, createdById: o.userId ?? null } });
  return { channel: o.channel, status, error };
}

/** The best way to reach this family: Telegram if linked, else WhatsApp, else SMS. Respects «do not message». */
export async function sendToFamily(householdId: number, text: string, o: { kind: Kind; userId?: number; projectId?: number; prefer?: Channel }): Promise<Result> {
  const h = await prisma.household.findUnique({ where: { id: householdId }, select: { id: true, phone: true, telegramChatId: true, portalLocked: true, messagingOptOut: true } });
  if (!h) return { channel: null, status: 'FAILED', error: 'الأسرة غير موجودة' };
  if (h.messagingOptOut) {
    await prisma.outboundMessage.create({ data: { householdId, phone: h.phone, channel: 'SMS', kind: o.kind, body: text, status: 'SKIPPED', provider: config.MSG_PROVIDER, error: 'الأسرة طلبت عدم إرسال رسائل', projectId: o.projectId ?? null, createdById: o.userId ?? null } });
    return { channel: null, status: 'SKIPPED', error: 'الأسرة طلبت عدم إرسال رسائل' };
  }
  const info = providerInfo();
  const order: Channel[] = o.prefer ? [o.prefer] : ['TELEGRAM', 'WHATSAPP', 'SMS'];
  for (const ch of order) {
    if (ch === 'TELEGRAM') {
      if (!h.telegramChatId || !tgEnabled || h.portalLocked) continue;
      const ok = await tgSend(h.telegramChatId, esc(text));
      await prisma.outboundMessage.create({ data: { householdId, phone: h.phone, channel: 'TELEGRAM', kind: o.kind, body: text, status: ok ? 'SENT' : 'FAILED', provider: 'telegram', error: ok ? null : 'تعذّر الإرسال (قد يكون حظر البوت)', projectId: o.projectId ?? null, createdById: o.userId ?? null } });
      if (ok) return { channel: 'TELEGRAM', status: 'SENT' };
      continue;
    }
    // WhatsApp only when the provider really has it; a dry run (no provider) stands in for the SMS that would be sent.
    if (ch === 'WHATSAPP' && !info.whatsapp) continue;
    if (ch === 'SMS' && info.live && !info.sms) continue;
    return sendToPhone({ phone: h.phone, text, channel: ch as 'SMS' | 'WHATSAPP', householdId, kind: o.kind, userId: o.userId, projectId: o.projectId });
  }
  return { channel: null, status: 'FAILED', error: 'لا توجد وسيلة إرسال متاحة لهذه الأسرة' };
}
