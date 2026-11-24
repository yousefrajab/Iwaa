import { randomBytes, randomInt } from 'node:crypto';
import { can, REQUEST_LABEL } from '@iwaa/shared';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.ts';
import { allow, hashPassword, scopedCampIds } from '../lib/auth.ts';
import { HttpError, notFound } from '../lib/errors.ts';
import { sendToFamily } from '../services/messaging.ts';
import { botUsername, esc, tgBroadcast, tgEnabled, tgSend } from '../services/telegram.ts';

/** The camp's notice board for families, the families' messages, and linking a family's Telegram in person. */
export const boardRouter = Router();

async function ownCamp(req: Express.Request & { user?: { id: number } } & import('express').Request, campId: number) {
  if (!(await scopedCampIds(req.user!)).includes(campId)) throw new HttpError(403, 'هذا المخيم خارج نطاقك.');
}

// ── Notice board ──

boardRouter.get('/posts', allow('posts.view'), async (req, res) => {
  const camps = await scopedCampIds(req.user!);
  const camp = Number(req.query.camp) || undefined;
  if (camp && !camps.includes(camp)) throw new HttpError(403, 'هذا المخيم خارج نطاقك.');
  const rows = await prisma.campPost.findMany({ where: { campId: camp ? camp : { in: camps }, deletedAt: null }, include: { author: { select: { name: true, role: true } }, camp: { select: { name: true } } }, orderBy: [{ pinned: 'desc' }, { createdAt: 'desc' }], take: 60 });
  const linked = await prisma.household.groupBy({ by: ['campId'], where: { campId: { in: camps }, telegramChatId: { not: null } }, _count: true });
  const sections = await prisma.campSection.findMany({ where: { campId: { in: camps } }, select: { id: true, name: true, campId: true } });
  res.json({
    canWrite: can(req.user!.role, 'posts.write'), canManage: can(req.user!.role, 'posts.manage'), canSms: can(req.user!.role, 'messages.send'), me: req.user!.id, telegram: tgEnabled,
    camps: (await prisma.camp.findMany({ where: { id: { in: camps } }, select: { id: true, name: true }, orderBy: { id: 'asc' } })).map((c) => ({ ...c, linked: linked.find((l) => l.campId === c.id)?._count ?? 0 })),
    sections,
    posts: rows.map((p) => ({ id: p.id, campId: p.campId, camp: p.camp.name, sectionId: p.sectionId, title: p.title, body: p.body, urgent: p.urgent, pinned: p.pinned, at: p.createdAt, author: p.author.name, authorId: p.authorId, role: p.author.role })),
  });
});

boardRouter.post('/posts', allow('posts.write'), async (req, res) => {
  const b = z.object({ campId: z.number().int(), sectionId: z.number().int().nullish(), title: z.string().trim().min(3, 'اكتب عنوانًا').max(120), body: z.string().trim().min(3, 'اكتب النص').max(2000), urgent: z.boolean().default(false), sms: z.boolean().default(false) }).parse(req.body);
  if (b.sms && !can(req.user!.role, 'messages.send')) throw new HttpError(403, 'إرسال الرسائل النصية ليس من صلاحياتك.');
  if (!(await scopedCampIds(req.user!)).includes(b.campId)) throw new HttpError(403, 'هذا المخيم خارج نطاقك.');
  if (b.sectionId && !(await prisma.campSection.findFirst({ where: { id: b.sectionId, campId: b.campId } }))) throw new HttpError(422, 'القاطع ليس من هذا المخيم.');
  const p = await prisma.campPost.create({ data: { campId: b.campId, sectionId: b.sectionId ?? null, authorId: req.user!.id, title: b.title, body: b.body, urgent: b.urgent } });
  await prisma.auditLog.create({ data: { userId: req.user!.id, action: 'post.create', entity: 'camp', entityId: b.campId, data: { id: p.id } } });
  const sent = await tgBroadcast(b.campId, `${b.urgent ? '🚨 <b>عاجل</b>\n' : '📢 '}<b>${esc(b.title)}</b>\n\n${esc(b.body)}\n\n— ${esc(req.user!.name)}`, b.sectionId);
  // Optionally also by SMS, to the families that are not on Telegram (so everyone is reached).
  let smsSent = 0, smsDry = 0;
  if (b.sms) {
    const fam = await prisma.household.findMany({ where: { campId: b.campId, telegramChatId: null, messagingOptOut: false, ...(b.sectionId ? { sectionId: b.sectionId } : {}) }, select: { id: true, phone: true }, take: 1500 });
    for (const h of fam.filter((x) => /^0\d{9}$/.test(x.phone))) {
      const r = await sendToFamily(h.id, `${b.urgent ? 'عاجل: ' : ''}${b.title}\n${b.body}`.slice(0, 600), { kind: 'POST', userId: req.user!.id, prefer: 'SMS' });
      if (r.status === 'SENT') smsSent++; else if (r.status === 'DRY') smsDry++;
    }
  }
  res.status(201).json({ id: p.id, telegramSent: sent, smsSent, smsDry });
});

boardRouter.patch('/posts/:id', allow('posts.manage'), async (req, res) => {
  const { pinned } = z.object({ pinned: z.boolean() }).parse(req.body);
  const p = await prisma.campPost.findFirst({ where: { id: Number(req.params.id), deletedAt: null } });
  if (!p) throw notFound('المنشور غير موجود.');
  await ownCamp(req as never, p.campId);
  await prisma.campPost.update({ where: { id: p.id }, data: { pinned } });
  res.json({ ok: true });
});

/** The manager and the oversight member may remove any post; data entry only their own. */
boardRouter.delete('/posts/:id', allow('posts.write'), async (req, res) => {
  const p = await prisma.campPost.findFirst({ where: { id: Number(req.params.id), deletedAt: null } });
  if (!p) throw notFound('المنشور غير موجود.');
  await ownCamp(req as never, p.campId);
  if (p.authorId !== req.user!.id && !can(req.user!.role, 'posts.manage')) throw new HttpError(403, 'تحذف منشوراتك فقط.');
  await prisma.campPost.update({ where: { id: p.id }, data: { deletedAt: new Date() } });
  await prisma.auditLog.create({ data: { userId: req.user!.id, action: 'post.delete', entity: 'camp', entityId: p.campId, data: { id: p.id } } });
  res.json({ ok: true });
});

// ── Families' messages ──

boardRouter.get('/tickets', allow('tickets.handle'), async (req, res) => {
  const camps = await scopedCampIds(req.user!);
  const status = req.query.status === 'ANSWERED' ? 'ANSWERED' : req.query.status === 'ALL' ? undefined : 'OPEN';
  const rows = await prisma.familyTicket.findMany({ where: { campId: { in: camps }, ...(status ? { status } : {}) }, include: { household: { select: { id: true, code: true, headName: true, phone: true } }, camp: { select: { name: true } } }, orderBy: { createdAt: status === 'OPEN' ? 'asc' : 'desc' }, take: 80 });
  res.json({ tickets: rows.map((t) => ({ id: t.id, subject: t.subject, body: t.body, status: t.status, reply: t.reply, repliedAt: t.repliedAt, at: t.createdAt, camp: t.camp.name, family: t.household })) });
});

boardRouter.post('/tickets/:id/reply', allow('tickets.handle'), async (req, res) => {
  const { reply } = z.object({ reply: z.string().trim().min(2, 'اكتب الرد').max(1500) }).parse(req.body);
  const t = await prisma.familyTicket.findUnique({ where: { id: Number(req.params.id) }, include: { household: { select: { telegramChatId: true, headName: true } } } });
  if (!t) throw notFound('الرسالة غير موجودة.');
  await ownCamp(req as never, t.campId);
  await prisma.familyTicket.update({ where: { id: t.id }, data: { status: 'ANSWERED', reply, repliedById: req.user!.id, repliedAt: new Date() } });
  if (t.household.telegramChatId) void tgSend(t.household.telegramChatId, `💬 رد على رسالتك «${esc(t.subject)}»:\n\n${esc(reply)}`);
  res.json({ ok: true });
});

// ── A family's portal access (staff side) ──

async function household(req: import('express').Request) {
  const h = await prisma.household.findUnique({ where: { id: Number(req.params.hid) }, select: { id: true, campId: true, code: true, headName: true, telegramChatId: true, telegramLinkedAt: true, portalLocked: true } });
  if (!h) throw notFound('الأسرة غير موجودة.');
  await ownCamp(req as never, h.campId);
  return h;
}

boardRouter.get('/portal/:hid', allow('portal.manage'), async (req, res) => {
  const h = await household(req);
  const x = await prisma.household.findUniqueOrThrow({ where: { id: h.id }, select: { portalHash: true, portalActivatedAt: true, portalMustChange: true } });
  const oo = await prisma.household.findUnique({ where: { id: h.id }, select: { messagingOptOut: true } });
  res.json({ optOut: !!oo?.messagingOptOut, active: !!x.portalHash, mustChange: x.portalMustChange, activatedAt: x.portalActivatedAt, linked: !!h.telegramChatId, linkedAt: h.telegramLinkedAt, locked: h.portalLocked, botReady: tgEnabled, bot: botUsername() });
});

/** Activates (or resets) the family's portal: a one-time PIN, shown once, that the family replaces at first sign-in. */
boardRouter.post('/portal/:hid/activate', allow('portal.manage'), async (req, res) => {
  const h = await household(req);
  const pin = String(randomInt(100000, 1000000));
  await prisma.household.update({ where: { id: h.id }, data: { portalHash: await hashPassword(pin), portalMustChange: true, portalActivatedAt: new Date(), portalLocked: false } });
  await prisma.auditLog.create({ data: { userId: req.user!.id, action: 'portal.activate', entity: 'household', entityId: h.id } });
  res.json({ pin });
});

// ── Families' update requests ──

boardRouter.get('/requests', allow('requests.handle'), async (req, res) => {
  const camps = await scopedCampIds(req.user!);
  const status = req.query.status === 'DONE' ? { in: ['DONE', 'REJECTED'] } : 'PENDING';
  const rows = await prisma.familyRequest.findMany({ where: { campId: { in: camps }, status }, include: { household: { select: { id: true, code: true, headName: true, phone: true } }, camp: { select: { name: true } } }, orderBy: { createdAt: status === 'PENDING' ? 'asc' : 'desc' }, take: 80 });
  res.json({ requests: rows.map((r) => ({ id: r.id, kind: r.kind, label: REQUEST_LABEL[r.kind as keyof typeof REQUEST_LABEL] ?? r.kind, note: r.note, data: r.data as { phone?: string } | null, status: r.status, decisionNote: r.decisionNote, at: r.createdAt, camp: r.camp.name, family: r.household })) });
});

/** Approve: a phone change is applied to the file at once; the other kinds are marked done after staff edit the file. Reject needs a reason. */
boardRouter.post('/requests/:id/decide', allow('requests.handle'), async (req, res) => {
  const b = z.object({ decision: z.enum(['approve', 'reject']), note: z.string().trim().max(400).optional() }).parse(req.body);
  const r = await prisma.familyRequest.findUnique({ where: { id: Number(req.params.id) }, include: { household: { select: { telegramChatId: true, headName: true } } } });
  if (!r) throw notFound('الطلب غير موجود.');
  await ownCamp(req as never, r.campId);
  if (r.status !== 'PENDING') throw new HttpError(409, 'تمت مراجعة هذا الطلب.');
  if (b.decision === 'reject' && !b.note) throw new HttpError(422, 'اكتب سبب الرفض.');
  if (b.decision === 'approve' && r.kind === 'PHONE') await prisma.household.update({ where: { id: r.householdId }, data: { phone: (r.data as { phone: string }).phone } });
  await prisma.familyRequest.update({ where: { id: r.id }, data: { status: b.decision === 'approve' ? 'DONE' : 'REJECTED', decisionNote: b.note ?? null, decidedById: req.user!.id, decidedAt: new Date() } });
  await prisma.auditLog.create({ data: { userId: req.user!.id, action: `request.${b.decision}`, entity: 'household', entityId: r.householdId, data: { kind: r.kind } } });
  const label = REQUEST_LABEL[r.kind as keyof typeof REQUEST_LABEL] ?? r.kind;
  if (r.household.telegramChatId) void tgSend(r.household.telegramChatId, b.decision === 'approve' ? `✅ تمت الموافقة على طلبك: ${esc(label)}.` : `❌ لم تتم الموافقة على طلبك (${esc(label)}): ${esc(b.note ?? '')}`);
  res.json({ ok: true });
});

/** A one-time code (valid a day) the family opens on its phone to connect its Telegram — handed over in person. */
boardRouter.post('/portal/:hid/link', allow('portal.manage'), async (req, res) => {
  const h = await household(req);
  const code = randomBytes(9).toString('base64url');
  const link = await prisma.portalLink.create({ data: { householdId: h.id, code, expiresAt: new Date(Date.now() + 24 * 3600_000), createdById: req.user!.id } });
  await prisma.auditLog.create({ data: { userId: req.user!.id, action: 'portal.link', entity: 'household', entityId: h.id } });
  const user = botUsername();
  res.json({ code, url: user ? `https://t.me/${user}?start=${code}` : null, expiresAt: link.expiresAt, botReady: tgEnabled });
});

boardRouter.patch('/portal/:hid', allow('portal.manage'), async (req, res) => {
  const { locked } = z.object({ locked: z.boolean() }).parse(req.body);
  const h = await household(req);
  await prisma.household.update({ where: { id: h.id }, data: { portalLocked: locked } });
  await prisma.auditLog.create({ data: { userId: req.user!.id, action: locked ? 'portal.lock' : 'portal.unlock', entity: 'household', entityId: h.id } });
  res.json({ ok: true });
});

boardRouter.patch('/portal/:hid/optout', allow('portal.manage'), async (req, res) => {
  const { optOut } = z.object({ optOut: z.boolean() }).parse(req.body);
  const h = await household(req);
  await prisma.household.update({ where: { id: h.id }, data: { messagingOptOut: optOut } });
  await prisma.auditLog.create({ data: { userId: req.user!.id, action: optOut ? 'message.optout' : 'message.optin', entity: 'household', entityId: h.id } });
  res.json({ ok: true });
});

boardRouter.delete('/portal/:hid/telegram', allow('portal.manage'), async (req, res) => {
  const h = await household(req);
  await prisma.household.update({ where: { id: h.id }, data: { telegramChatId: null, telegramLinkedAt: null } });
  await prisma.auditLog.create({ data: { userId: req.user!.id, action: 'portal.unlink', entity: 'household', entityId: h.id } });
  res.json({ ok: true });
});
