import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.ts';
import { allow, scopedCampIds } from '../lib/auth.ts';
import { HttpError } from '../lib/errors.ts';
import { noticeText } from '../services/aid.ts';
import { providerInfo, sendToFamily, type Channel } from '../services/messaging.ts';

/** Messages to families: what was sent, sending one, sending the appointment notices of a project, and who a notice would reach. */
export const messagesRouter = Router();
messagesRouter.use(allow('messages.send'));

messagesRouter.get('/status', async (req, res) => {
  const camps = await scopedCampIds(req.user!);
  const since = new Date(Date.now() - 30 * 86400000);
  const by = await prisma.outboundMessage.groupBy({ by: ['status'], where: { createdAt: { gte: since }, household: { campId: { in: camps } } }, _count: true });
  res.json({ ...providerInfo(), last30: Object.fromEntries(by.map((b) => [b.status, b._count])) });
});

messagesRouter.get('/', async (req, res) => {
  const f = z.object({ status: z.string().max(10).optional(), channel: z.string().max(10).optional(), q: z.string().trim().max(60).optional(), page: z.coerce.number().int().min(1).default(1) }).parse(req.query);
  const camps = await scopedCampIds(req.user!);
  const where = { household: { campId: { in: camps } }, ...(f.status ? { status: f.status } : {}), ...(f.channel ? { channel: f.channel } : {}), ...(f.q ? { OR: [{ phone: { contains: f.q } }, { body: { contains: f.q } }, { household: { headName: { contains: f.q } } }] } : {}) };
  const take = 40;
  const [total, rows] = await Promise.all([prisma.outboundMessage.count({ where }), prisma.outboundMessage.findMany({ where, orderBy: { id: 'desc' }, skip: (f.page - 1) * take, take, include: { household: { select: { id: true, code: true, headName: true } } } })]);
  const users = await prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.createdById).filter((x): x is number => !!x))] } }, select: { id: true, name: true } });
  res.json({ total, pages: Math.max(1, Math.ceil(total / take)), page: f.page, rows: rows.map((r) => ({ id: r.id, at: r.createdAt, channel: r.channel, kind: r.kind, status: r.status, error: r.error, body: r.body, phone: r.phone, family: r.household, by: users.find((u) => u.id === r.createdById)?.name ?? 'النظام' })) });
});

/** One message to one family. */
messagesRouter.post('/send', async (req, res) => {
  const b = z.object({ householdId: z.number().int(), text: z.string().trim().min(3, 'اكتب الرسالة').max(600, 'الرسالة أطول من 600 حرف'), channel: z.enum(['AUTO', 'SMS', 'WHATSAPP', 'TELEGRAM']).default('AUTO') }).parse(req.body);
  const h = await prisma.household.findUnique({ where: { id: b.householdId }, select: { campId: true, headName: true } });
  if (!h) throw new HttpError(404, 'الأسرة غير موجودة.');
  if (!(await scopedCampIds(req.user!)).includes(h.campId)) throw new HttpError(403, 'هذه الأسرة خارج نطاقك.');
  const r = await sendToFamily(b.householdId, b.text, { kind: 'CUSTOM', userId: req.user!.id, prefer: b.channel === 'AUTO' ? undefined : (b.channel as Channel) });
  await prisma.auditLog.create({ data: { userId: req.user!.id, action: 'message.send', entity: 'household', entityId: b.householdId, data: { channel: r.channel, status: r.status } } });
  res.json(r);
});

/** The appointment notices of a project for one camp's approved families, sent by the best channel each family has. */
messagesRouter.post('/notices', allow('aid.manage'), async (req, res) => {
  const b = z.object({ projectId: z.number().int(), campId: z.number().int(), onlyNew: z.boolean().default(true) }).parse(req.body);
  if (!(await scopedCampIds(req.user!)).includes(b.campId)) throw new HttpError(403, 'هذا المخيم خارج نطاقك.');
  const p = await prisma.project.findFirst({ where: { id: b.projectId, quotas: { some: { campId: b.campId } } } });
  const camp = await prisma.camp.findUnique({ where: { id: b.campId }, select: { name: true } });
  if (!p || !camp) throw new HttpError(404, 'المشروع غير موجود في هذا المخيم.');
  const list = await prisma.nomination.findMany({ where: { projectId: p.id, campId: b.campId, status: 'APPROVED', ...(b.onlyNew ? { notifiedAt: null } : {}) }, include: { household: { select: { id: true, headName: true, code: true } } }, orderBy: [{ slotAt: 'asc' }, { rank: 'asc' }], take: 2000 });
  const tally = { total: list.length, sent: 0, dry: 0, failed: 0, skipped: 0 };
  const done: number[] = [];
  for (const n of list) {
    const text = noticeText({ head: n.household.headName, project: p.name, unit: p.unit, camp: camp.name, code: n.household.code, slotAt: n.slotAt, aid: p.aidType });
    const r = await sendToFamily(n.household.id, text, { kind: 'NOTICE', userId: req.user!.id, projectId: p.id });
    if (r.status === 'SENT') { tally.sent++; done.push(n.id); } else if (r.status === 'DRY') tally.dry++; else if (r.status === 'SKIPPED') tally.skipped++; else tally.failed++;
  }
  // Only really delivered notices are marked as notified (a dry run or a failure leaves the family on the list to try again).
  if (done.length) await prisma.nomination.updateMany({ where: { id: { in: done } }, data: { notifiedAt: new Date() } });
  await prisma.auditLog.create({ data: { userId: req.user!.id, action: 'message.notices', entity: 'project', entityId: p.id, data: { campId: b.campId, ...tally } } });
  res.json({ ...tally, provider: providerInfo() });
});

/** Who a camp-wide message would reach: families on Telegram, families only reachable by SMS, families with no usable phone. */
messagesRouter.get('/reach', async (req, res) => {
  const f = z.object({ camp: z.coerce.number().int(), section: z.coerce.number().int().optional() }).parse(req.query);
  if (!(await scopedCampIds(req.user!)).includes(f.camp)) throw new HttpError(403, 'هذا المخيم خارج نطاقك.');
  const base = { campId: f.camp, messagingOptOut: false, ...(f.section ? { sectionId: f.section } : {}) };
  const [all, telegram, optOut] = await Promise.all([
    prisma.household.findMany({ where: base, select: { phone: true, telegramChatId: true } }),
    prisma.household.count({ where: { ...base, telegramChatId: { not: null }, portalLocked: false } }),
    prisma.household.count({ where: { campId: f.camp, messagingOptOut: true } }),
  ]);
  const smsOnly = all.filter((h) => !h.telegramChatId && /^0\d{9}$/.test(h.phone)).length;
  res.json({ total: all.length, telegram, smsOnly, noPhone: all.filter((h) => !h.telegramChatId && !/^0\d{9}$/.test(h.phone)).length, optOut, provider: providerInfo() });
});
