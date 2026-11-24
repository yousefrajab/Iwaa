import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.ts';
import { allow, scopedCampIds } from '../lib/auth.ts';
import { HttpError } from '../lib/errors.ts';
import { ALERT_TYPES, computeAlerts, type AlertType } from '../services/alerts.ts';

/** Duplicate / fraud alerts for oversight, inside each user's own camps. */
export const alertsRouter = Router();
alertsRouter.use(allow('alerts.view'));

alertsRouter.get('/', async (req, res) => {
  const q = z.object({ status: z.enum(['open', 'confirmed', 'dismissed']).default('open'), type: z.string().optional() }).parse(req.query);
  const camps = new Set(await scopedCampIds(req.user!));
  const [all, reviews] = await Promise.all([computeAlerts(), prisma.alertReview.findMany()]);
  const review = new Map(reviews.map((r) => [r.key, r]));
  const hh = await prisma.household.findMany({ where: { id: { in: [...new Set(all.flatMap((a) => a.households))] } }, select: { id: true, code: true, headName: true, campId: true, camp: { select: { name: true } } } });
  const info = new Map(hh.map((h) => [h.id, h]));
  // An alert is shown when at least one of its families is inside the user's camps (and only those families are listed).
  const mine = all.map((a) => ({ a, fam: a.households.map((i) => info.get(i)).filter((h): h is NonNullable<typeof h> => !!h && camps.has(h.campId)) })).filter((x) => x.fam.length);
  const state = (key: string) => (review.get(key)?.status === 'CONFIRMED' ? 'confirmed' : review.get(key)?.status === 'DISMISSED' ? 'dismissed' : 'open');
  const counts = Object.fromEntries((Object.keys(ALERT_TYPES) as AlertType[]).map((t) => [t, mine.filter((x) => x.a.type === t && state(x.a.key) === 'open').length]));
  const rows = mine.filter((x) => state(x.a.key) === q.status && (!q.type || x.a.type === q.type))
    .sort((x, y) => ({ high: 0, medium: 1, low: 2 }[x.a.severity] - { high: 0, medium: 1, low: 2 }[y.a.severity]) || Number(y.a.meta?.score ?? 0) - Number(x.a.meta?.score ?? 0))
    .slice(0, 200);
  res.json({
    types: Object.fromEntries(Object.entries(ALERT_TYPES).map(([t, v]) => [t, v.label])), counts,
    totals: { open: mine.filter((x) => state(x.a.key) === 'open').length, confirmed: mine.filter((x) => state(x.a.key) === 'confirmed').length, dismissed: mine.filter((x) => state(x.a.key) === 'dismissed').length },
    alerts: rows.map(({ a, fam }) => ({ key: a.key, type: a.type, label: ALERT_TYPES[a.type].label, severity: a.severity, title: a.title, detail: a.detail, score: (a.meta?.score as number | undefined) ?? null, state: state(a.key), note: review.get(a.key)?.note ?? null, households: fam.map((h) => ({ id: h.id, code: h.code, headName: h.headName, camp: h.camp.name })) })),
  });
});

alertsRouter.post('/review', async (req, res) => {
  const b = z.object({ key: z.string().min(8).max(64), status: z.enum(['CONFIRMED', 'DISMISSED', 'OPEN']), note: z.string().trim().max(300).optional() }).parse(req.body);
  if (b.status === 'DISMISSED' && !b.note) throw new HttpError(422, 'اكتب سبب الاستبعاد (مثلًا: أسرتان من نفس العائلة تشاركان جوالًا).');
  if (b.status === 'OPEN') await prisma.alertReview.deleteMany({ where: { key: b.key } });
  else await prisma.alertReview.upsert({ where: { key: b.key }, update: { status: b.status, note: b.note ?? null, byId: req.user!.id, at: new Date() }, create: { key: b.key, status: b.status, note: b.note ?? null, byId: req.user!.id } });
  await prisma.auditLog.create({ data: { userId: req.user!.id, action: `alert.${b.status.toLowerCase()}`, entity: 'system', entityId: 0, data: { key: b.key, note: b.note } } });
  res.json({ ok: true });
});
