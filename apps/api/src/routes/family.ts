import { aidName, ageOf, REQUEST_KINDS, REQUEST_LABEL } from '@iwaa/shared';
import type { NextFunction, Request, Response } from 'express';
import { Router } from 'express';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { config, isProduction } from '../config.ts';
import { prisma } from '../db.ts';
import { hashPassword, verifyPassword } from '../lib/auth.ts';
import { readPhoto, sniff } from '../lib/photos.ts';
import { HttpError } from '../lib/errors.ts';
import { campMonitors } from '../services/geo.ts';
import { notify } from '../services/notify.ts';
import { tgSend } from '../services/telegram.ts';

/**
 * The family portal (its own sign-in, separate from staff accounts). A family sees only its own file.
 * Sign-in = the head's ID number + the family's password. Staff activate the portal (a one-time PIN, which the
 * family must replace at first sign-in). Sign-in is rate-limited, announced on the family's Telegram when it has
 * linked one (optional), and stops by itself when the family is deleted or staff lock it.
 * The family never edits its file: it sends requests that staff review.
 */
export const familyRouter = Router();
const COOKIE = 'iwaa_family';
const HOURS = 6;
type Fam = { hid: number; mustChange: boolean };
declare module 'express-serve-static-core' { interface Request { fam?: Fam } }

// ── Throttling (in memory: one server) ──
const fails = new Map<string, { n: number; until: number }>();
const tooMany = (key: string) => { const f = fails.get(key); return !!f && f.until > Date.now() && f.n >= 5; };
const fail = (key: string) => { const f = fails.get(key); const n = (f && f.until > Date.now() ? f.n : 0) + 1; fails.set(key, { n, until: Date.now() + 15 * 60_000 }); };

function start(res: Response, hid: number, at: Date | null) {
  res.cookie(COOKIE, jwt.sign({ hid, at: at?.getTime() ?? 0 }, config.JWT_SECRET, { expiresIn: `${HOURS}h` }), { httpOnly: true, secure: isProduction, sameSite: 'lax', path: '/', maxAge: HOURS * 3600_000 });
}
async function famAuth(req: Request, _res: Response, next: NextFunction) {
  try {
    const t = req.cookies?.[COOKIE];
    if (!t) throw new Error('none');
    const { hid, at } = jwt.verify(t, config.JWT_SECRET) as { hid: number; at: number };
    // A deleted family is not found here (the soft-delete filter), so its access stops at once.
    const h = await prisma.household.findUnique({ where: { id: hid }, select: { id: true, portalLocked: true, portalHash: true, portalMustChange: true, portalActivatedAt: true } });
    if (!h || h.portalLocked || !h.portalHash || (h.portalActivatedAt?.getTime() ?? 0) !== at) throw new Error('stopped');
    req.fam = { hid, mustChange: h.portalMustChange };
    next();
  } catch { next(new HttpError(401, 'سجّل الدخول إلى بوابة الأسرة.')); }
}

// ── Sign in ──

familyRouter.post('/login', async (req, res) => {
  const b = z.object({ nationalId: z.string().trim().regex(/^\d{9}$/, 'اكتب رقم هوية رب الأسرة (9 أرقام)'), password: z.string().min(1, 'اكتب كلمة المرور').max(100) }).parse(req.body);
  if (tooMany(`ip:${req.ip}`) || tooMany(`id:${b.nationalId}`)) throw new HttpError(429, 'محاولات كثيرة خاطئة. حاول بعد 15 دقيقة.');
  const h = await prisma.household.findUnique({ where: { headNationalId: b.nationalId } });
  const ok = !!h && !h.portalLocked && !!h.portalHash && (await verifyPassword(b.password, h.portalHash));
  if (!ok || !h) { fail(`ip:${req.ip}`); fail(`id:${b.nationalId}`); throw new HttpError(401, 'رقم الهوية أو كلمة المرور غير صحيحة، أو لم تُفعَّل بوابتك بعد. راجع مسؤول المخيم.'); }
  start(res, h.id, h.portalActivatedAt);
  if (h.telegramChatId) void tgSend(h.telegramChatId, '🔐 تم تسجيل دخول إلى ملف أسرتك. إن لم تكن أنت، أبلغ مسؤول المخيم فورًا ليوقف الدخول.');
  res.json({ ok: true, mustChange: h.portalMustChange });
});

familyRouter.post('/logout', (_req, res) => { res.clearCookie(COOKIE, { path: '/' }); res.json({ ok: true }); });

// ── The family's own file ──
familyRouter.use(famAuth);

/** Changing the password (required at first sign-in, when staff handed over a one-time PIN). */
familyRouter.post('/password', async (req, res) => {
  const b = z.object({ current: z.string().min(1).max(100), next: z.string().min(6, 'كلمة المرور 6 أحرف على الأقل').max(100) }).parse(req.body);
  const h = await prisma.household.findUniqueOrThrow({ where: { id: req.fam!.hid } });
  if (!h.portalHash || !(await verifyPassword(b.current, h.portalHash))) throw new HttpError(401, 'كلمة المرور الحالية غير صحيحة.');
  if (b.next === b.current) throw new HttpError(422, 'اختر كلمة مرور جديدة مختلفة عن الرقم السري.');
  if (b.next === h.headNationalId) throw new HttpError(422, 'لا تستعمل رقم الهوية ككلمة مرور.');
  const at = new Date();
  await prisma.household.update({ where: { id: h.id }, data: { portalHash: await hashPassword(b.next), portalMustChange: false, portalActivatedAt: at } });
  start(res, h.id, at);
  res.json({ ok: true });
});
// Until the one-time PIN is replaced, nothing else is open.
familyRouter.use((req, _res, next) => (req.fam!.mustChange && req.path !== '/me' ? next(new HttpError(403, 'غيّر الرقم السري أولًا.')) : next()));

familyRouter.get('/me', async (req, res) => {
  const { hid, mustChange } = req.fam!;
  if (mustChange) { res.json({ mustChange: true }); return; }
  const h = await prisma.household.findUniqueOrThrow({ where: { id: hid }, include: { camp: { select: { id: true, name: true } }, members: { orderBy: { id: 'asc' } } } });
  const [section, deliveries, noms, posts, tickets, requests] = await Promise.all([
    h.sectionId ? prisma.campSection.findUnique({ where: { id: h.sectionId }, select: { name: true } }) : null,
    prisma.delivery.findMany({ where: { householdId: hid }, include: { project: { select: { name: true, unit: true, aidType: true, aidLabel: true } } }, orderBy: { deliveredAt: 'desc' }, take: 30 }),
    prisma.nomination.findMany({ where: { householdId: hid, status: { in: ['NOMINATED', 'APPROVED'] }, project: { stage: { in: ['NOMINATION', 'REVIEW', 'DELIVERY'] } } }, include: { project: { select: { name: true, unit: true, aidType: true, aidLabel: true, stage: true } } }, orderBy: { createdAt: 'desc' }, take: 10 }),
    prisma.campPost.findMany({ where: { campId: h.campId, deletedAt: null, OR: [{ sectionId: null }, ...(h.sectionId ? [{ sectionId: h.sectionId }] : [])] }, include: { author: { select: { name: true, role: true } } }, orderBy: [{ pinned: 'desc' }, { createdAt: 'desc' }], take: 30 }),
    prisma.familyTicket.findMany({ where: { householdId: hid }, orderBy: { createdAt: 'desc' }, take: 20 }),
    prisma.familyRequest.findMany({ where: { householdId: hid }, orderBy: { createdAt: 'desc' }, take: 20 }),
  ]);
  res.json({
    mustChange: false, telegram: !!h.telegramChatId,
    family: {
      code: h.code, headName: h.headName, headNationalId: h.headNationalId, size: h.size, camp: h.camp.name, section: section?.name ?? null, verification: h.verification, incomplete: h.incomplete, missing: (h.missing as string[] | null) ?? [],
      shelterUnit: h.shelterUnit, phone: h.phone, altPhone: h.altPhone, origin: h.origin, displacedOn: h.displacedOn, residesInCamp: h.residesInCamp, noIncome: h.noIncome,
      // Polygamy: her household is her own; the husband is named (his other households are not shown to her).
      husband: h.husbandNationalId ? { name: h.husbandName, nationalId: h.husbandNationalId } : null, polygamous: h.polygamous,
    },
    members: h.members.map((m) => ({ id: m.id, name: m.name, relation: m.relation, sex: m.sex, age: ageOf(m), birthDate: m.birthDate, birthYear: m.birthYear, lifeStatus: m.lifeStatus, maritalStatus: m.maritalStatus, nationalId: m.relation === 'رب الأسرة' ? h.headNationalId : m.nationalId, injury: m.injury, disability: m.disability, chronic: m.chronic, pregnant: m.pregnant, orphan: m.orphan, photo: m.photoAt ? `/api/v1/family/photo/${m.id}?v=${m.photoAt.getTime()}` : null })),
    deliveries: deliveries.map((d) => ({ id: d.id, project: d.project.name, unit: d.project.unit, aid: aidName(d.project.aidType, d.project.aidLabel), at: d.deliveredAt })),
    upcoming: noms.map((n) => ({ id: n.id, project: n.project.name, aid: aidName(n.project.aidType, n.project.aidLabel), unit: n.project.unit, status: n.status, at: n.slotAt, ready: n.project.stage === 'DELIVERY' })),
    posts: posts.map((p) => ({ id: p.id, title: p.title, body: p.body, urgent: p.urgent, pinned: p.pinned, at: p.createdAt, author: p.author.name })),
    tickets: tickets.map((t) => ({ id: t.id, subject: t.subject, body: t.body, status: t.status, reply: t.reply, repliedAt: t.repliedAt, at: t.createdAt })),
    requests: requests.map((r) => ({ id: r.id, kind: r.kind, label: REQUEST_LABEL[r.kind as keyof typeof REQUEST_LABEL] ?? r.kind, note: r.note, data: r.data, status: r.status, decisionNote: r.decisionNote, at: r.createdAt })),
  });
});

/** A message to the camp's oversight member and manager. */
familyRouter.post('/tickets', async (req, res) => {
  const b = z.object({ subject: z.string().trim().min(3, 'اكتب العنوان').max(120), body: z.string().trim().min(5, 'اكتب رسالتك').max(1500) }).parse(req.body);
  const h = await prisma.household.findUniqueOrThrow({ where: { id: req.fam!.hid } });
  const open = await prisma.familyTicket.count({ where: { householdId: h.id, status: 'OPEN' } });
  if (open >= 3) throw new HttpError(429, 'لديك 3 رسائل بانتظار الرد. انتظر الرد عليها أولًا.');
  const t = await prisma.familyTicket.create({ data: { householdId: h.id, campId: h.campId, ...b } });
  const mgr = (await prisma.user.findMany({ where: { active: true, role: 'CAMP_MANAGER', campId: h.campId }, select: { id: true } })).map((u) => u.id);
  void notify([...(await campMonitors(h.campId)), ...mgr], { campId: h.campId, kind: 'system', title: `رسالة من أسرة ${h.headName}`, body: b.subject, link: '/family-tickets' });
  res.status(201).json({ id: t.id });
});


/** A request to update the file. Nothing changes until staff approve it. */
familyRouter.post('/requests', async (req, res) => {
  const b = z.object({ kind: z.enum(REQUEST_KINDS), note: z.string().trim().max(1000).optional(), phone: z.string().trim().optional() }).parse(req.body);
  if (b.kind === 'PHONE' && !/^05[69]\d{7}$/.test(b.phone ?? '')) throw new HttpError(422, 'اكتب الجوال بصيغة 059xxxxxxx');
  if (b.kind !== 'PHONE' && (b.note?.length ?? 0) < 5) throw new HttpError(422, 'اكتب التفاصيل (اسم الفرد، وما تغيّر).');
  const h = await prisma.household.findUniqueOrThrow({ where: { id: req.fam!.hid } });
  if ((await prisma.familyRequest.count({ where: { householdId: h.id, status: 'PENDING' } })) >= 5) throw new HttpError(429, 'لديك 5 طلبات بانتظار المراجعة. انتظر مراجعتها أولًا.');
  const r = await prisma.familyRequest.create({ data: { householdId: h.id, campId: h.campId, kind: b.kind, note: b.note || null, data: b.kind === 'PHONE' ? { phone: b.phone } : undefined } });
  const staff = (await prisma.user.findMany({ where: { active: true, campId: h.campId, role: { in: ['DATA_ADMIN', 'CAMP_MANAGER'] } }, select: { id: true } })).map((u) => u.id);
  void notify([...(await campMonitors(h.campId)), ...staff], { campId: h.campId, kind: 'household', title: `طلب تحديث من أسرة ${h.headName}`, body: REQUEST_LABEL[b.kind], link: '/family-requests' });
  res.status(201).json({ id: r.id });
});

/** A photo of one of this family's own members (never anyone else's). */
familyRouter.get('/photo/:id', async (req, res) => {
  const p = await prisma.person.findFirst({ where: { id: Number(req.params.id), householdId: req.fam!.hid }, select: { id: true } });
  const data = p ? await readPhoto('person', p.id) : null;
  const type = data && sniff(data);
  if (!data || !type) throw new HttpError(404, 'لا توجد صورة.');
  res.set({ 'Content-Type': type, 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff' });
  res.send(data);
});
