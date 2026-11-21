import * as webpush from 'web-push';
import { prisma } from '../db.ts';
import { publishTo } from '../lib/events.ts';

const PUBLIC = process.env.VAPID_PUBLIC_KEY ?? '';
const PRIVATE = process.env.VAPID_PRIVATE_KEY ?? '';
export const pushEnabled = !!(PUBLIC && PRIVATE);
if (pushEnabled) webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:admin@iwaa.test', PUBLIC, PRIVATE);
export const vapidPublicKey = () => PUBLIC;

type Note = { kind: 'household' | 'import' | 'message' | 'delivery' | 'system' | 'user'; title: string; body: string; link?: string | null };

/**
 * Tells people something: stores it (the bell), pops it up live in every open tab, and pushes it to their
 * phones and computers so it arrives even with the site closed. Failures never break the caller.
 */
export async function notify(userIds: Iterable<number>, note: Note, opts: { store?: boolean } = {}) {
  const ids = [...new Set(userIds)];
  if (!ids.length) return;
  try {
    const at = new Date();
    if (opts.store !== false) {
      for (const userId of ids) {
        const n = await prisma.notification.create({ data: { userId, kind: note.kind, title: note.title, body: note.body, link: note.link ?? null } });
        publishTo([userId], { type: 'notification', id: n.id, kind: n.kind, title: n.title, body: n.body, link: n.link, at: at.toISOString() });
      }
    }
    if (!pushEnabled) return;
    const subs = await prisma.pushSubscription.findMany({ where: { userId: { in: ids } } });
    const payload = JSON.stringify({ title: note.title, body: note.body, link: note.link ?? '/', kind: note.kind, tag: `${note.kind}-${note.link ?? ''}` });
    await Promise.all(subs.map(async (s) => {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 3600 });
      } catch (e) {
        // The browser unsubscribed or the subscription expired: forget it.
        if ([404, 410].includes((e as { statusCode?: number }).statusCode ?? 0)) await prisma.pushSubscription.delete({ where: { id: s.id } }).catch(() => {});
      }
    }));
  } catch (e) { console.error('notify failed', e); }
}

/** The people responsible for a camp: its manager(s), its organization's admins, and the platform admins. */
export async function campStaff(campId: number, exceptUserId?: number) {
  const camp = await prisma.camp.findUnique({ where: { id: campId }, select: { orgId: true } });
  if (!camp) return [];
  const users = await prisma.user.findMany({
    where: { active: true, OR: [{ role: 'CAMP_MANAGER', campId }, { role: 'ORG_ADMIN', orgId: camp.orgId }, { role: 'PLATFORM_ADMIN' }] },
    select: { id: true },
  });
  return users.map((u) => u.id).filter((id) => id !== exceptUserId);
}
