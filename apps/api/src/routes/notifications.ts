import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.ts';
import { scopedCampIds } from '../lib/auth.ts';
import { notify, pushEnabled, vapidPublicKey } from '../services/notify.ts';

export const notificationsRouter = Router();

notificationsRouter.get('/', async (req, res) => {
  // Only notes about camps inside the user's scope (or general ones): nothing about another camp ever shows.
  const camps = await scopedCampIds(req.user!);
  const mine = { userId: req.user!.id, OR: [{ campId: null }, { campId: { in: camps } }] };
  const [list, unread] = await Promise.all([
    prisma.notification.findMany({ where: mine, orderBy: { createdAt: 'desc' }, take: 40 }),
    prisma.notification.count({ where: { ...mine, readAt: null } }),
  ]);
  res.json({ unread, notifications: list.map((n) => ({ id: n.id, kind: n.kind, title: n.title, body: n.body, link: n.link, read: !!n.readAt, at: n.createdAt })) });
});

/** Marks some (ids) or all of the user's notifications as read. */
notificationsRouter.post('/read', async (req, res) => {
  const { ids } = z.object({ ids: z.array(z.number().int()).max(200).optional() }).parse(req.body);
  await prisma.notification.updateMany({ where: { userId: req.user!.id, readAt: null, ...(ids ? { id: { in: ids } } : {}) }, data: { readAt: new Date() } });
  res.json({ ok: true });
});

// ── Push (notifications while the site is closed) ──

notificationsRouter.get('/push/key', (_req, res) => { res.json({ enabled: pushEnabled, key: vapidPublicKey() }); });

notificationsRouter.post('/push/subscribe', async (req, res) => {
  const s = z.object({ endpoint: z.string().url().max(500), keys: z.object({ p256dh: z.string().max(200), auth: z.string().max(100) }) }).parse(req.body);
  await prisma.pushSubscription.upsert({ where: { endpoint: s.endpoint }, update: { userId: req.user!.id, p256dh: s.keys.p256dh, auth: s.keys.auth }, create: { userId: req.user!.id, endpoint: s.endpoint, p256dh: s.keys.p256dh, auth: s.keys.auth } });
  res.json({ ok: true });
});

notificationsRouter.post('/push/unsubscribe', async (req, res) => {
  const { endpoint } = z.object({ endpoint: z.string().max(500) }).parse(req.body);
  await prisma.pushSubscription.deleteMany({ where: { endpoint, userId: req.user!.id } });
  res.json({ ok: true });
});

/** Sends the user a test notification (live popup + push to their devices). */
notificationsRouter.post('/test', async (req, res) => {
  await notify([req.user!.id], { kind: 'system', title: 'الإشعارات تعمل ✓', body: 'هكذا ستصلك التنبيهات: داخل الموقع فورًا، وعلى جهازك حتى لو كان الموقع مغلقًا.', link: '/map' });
  res.json({ ok: true });
});
