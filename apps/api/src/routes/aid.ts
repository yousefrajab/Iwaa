import { AID_LABEL, criteriaSchema, NOMINATION_LABEL, PROJECT_STAGES, STAGE_LABEL, type NominationStatus } from '@iwaa/shared';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.ts';
import type { Prisma } from '../generated/prisma/client.ts';
import { allow, scopedCampIds, type SessionUser } from '../lib/auth.ts';
import { HttpError, notFound } from '../lib/errors.ts';
import { criteriaOf, eligibleIn, intlPhone, nominate, noticeText, syncQuota } from '../services/aid.ts';
import { photoUrl } from '../lib/photos.ts';
import { recordDelivery } from '../services/delivery.ts';
import { findByCodeOrId } from '../services/households.ts';
import { addSheet, newWorkbook, sendWorkbook } from '../services/excel.ts';
import { notify } from '../services/notify.ts';

/**
 * Distribution: rules → ranked list per camp → review → appointments → notices → printed sheet →
 * hand-over in the field (online or offline). Mounted under /projects.
 */
export const aidRouter = Router();

type Editable = { orgId: number; createdById: number | null; initiative: boolean; campId: number | null };
/** Who runs a project: the platform, its organization, the supervisor who announced it, or (for a camp's own initiative) that camp's manager. */
export const canEditProject = (u: SessionUser, p: Editable) =>
  u.role === 'PLATFORM_ADMIN' || (u.role === 'ORG_ADMIN' && u.orgId === p.orgId) || (!!p.createdById && p.createdById === u.id) || (p.initiative && u.role === 'CAMP_MANAGER' && u.campId === p.campId);

/** The project, if it reaches one of the user's camps; and which of its camps the user may work on. */
async function load(u: SessionUser, id: number, campId?: number) {
  const camps = await scopedCampIds(u);
  const p = await prisma.project.findFirst({ where: { id, quotas: { some: { campId: { in: camps } } } }, include: { org: true, quotas: { include: { camp: true } } } });
  if (!p) throw notFound('هذا المشروع غير موجود أو خارج نطاق صلاحياتك.');
  const mine = p.quotas.filter((q) => camps.includes(q.campId));
  if (campId !== undefined && !mine.some((q) => q.campId === campId)) throw new HttpError(403, 'هذا المخيم خارج حصص المشروع أو خارج نطاقك.');
  return { p, mine };
}
const campQ = z.object({ camp: z.coerce.number().int().optional() });

/** An announced project's list is locked for the camp once submitted or approved. */
async function lockCheck(u: SessionUser, p: Editable & { id: number; announced: boolean }, campId: number) {
  if (!p.announced || canEditProject(u, p)) return;
  const q = await prisma.projectQuota.findUnique({ where: { projectId_campId: { projectId: p.id, campId } } });
  if (q && (q.stage === 'SUBMITTED' || q.stage === 'APPROVED')) throw new HttpError(409, q.stage === 'APPROVED' ? 'اعتُمد كشف المخيم ولا يمكن تعديله.' : 'رُفع الكشف للاعتماد؛ لا تعديل حتى يراجعه الناشر.');
}

// ── Rules ──

aidRouter.get('/:id/criteria', async (req, res) => {
  const { p } = await load(req.user!, Number(req.params.id));
  res.json({ criteria: criteriaOf(p), editable: canEditProject(req.user!, p) });
});

aidRouter.put('/:id/criteria', allow('aid.manage'), async (req, res) => {
  const { p } = await load(req.user!, Number(req.params.id));
  if (!canEditProject(req.user!, p)) throw new HttpError(403, 'تعديل شروط المشروع لمؤسسته فقط.');
  const c = criteriaSchema.parse(req.body);
  await prisma.project.update({ where: { id: p.id }, data: { criteria: c } });
  await prisma.auditLog.create({ data: { userId: req.user!.id, action: 'project.criteria', entity: 'project', entityId: p.id, data: c } });
  res.json({ criteria: c });
});

/** How many families in each camp would qualify under the current (or proposed) rules — before nominating. */
aidRouter.post('/:id/preview', allow('aid.manage'), async (req, res) => {
  const { p, mine } = await load(req.user!, Number(req.params.id));
  const c = req.body && Object.keys(req.body).length ? criteriaSchema.parse(req.body) : criteriaOf(p);
  const rows = await Promise.all(mine.map(async (q) => ({ campId: q.campId, camp: q.camp.name, quota: q.quota, ...(await eligibleIn(p, q.campId, c)).funnel })));
  res.json({ camps: rows });
});

aidRouter.post('/:id/stage', allow('aid.manage'), async (req, res) => {
  const { p } = await load(req.user!, Number(req.params.id));
  if (!canEditProject(req.user!, p)) throw new HttpError(403, 'تغيير مرحلة المشروع لمؤسسته فقط.');
  const { stage } = z.object({ stage: z.enum(PROJECT_STAGES) }).parse(req.body);
  if (stage === 'DELIVERY' && p.announced) {
    const waiting = p.quotas.filter((q) => q.quota > 0 && q.stage !== 'APPROVED');
    if (waiting.length) throw new HttpError(409, `لم تُعتمد كشوف: ${waiting.map((q) => q.camp.name).join('، ')}. اعتمد كل الكشوف أو صفّر حصة المخيم الذي لن يشارك.`);
  }
  await prisma.project.update({ where: { id: p.id }, data: { stage } });
  await prisma.auditLog.create({ data: { userId: req.user!.id, action: 'project.stage', entity: 'project', entityId: p.id, data: { from: p.stage, to: stage } } });
  // The camp teams learn that delivery can start.
  if (stage === 'DELIVERY') {
    const staff = await prisma.user.findMany({ where: { active: true, campId: { in: p.quotas.map((q) => q.campId) }, role: { in: ['CAMP_MANAGER', 'FIELD_AGENT'] } }, select: { id: true } });
    void notify(staff.map((s) => s.id), { kind: 'delivery', title: `بدء التسليم: ${p.name}`, body: 'الكشف معتمد ويمكن البدء بالتسليم الميداني الآن.', link: `/distribute?project=${p.id}` });
  }
  res.json({ stage, label: STAGE_LABEL[stage] });
});

// ── The list ──

aidRouter.post('/:id/nominate', allow('aid.manage'), async (req, res) => {
  const { campId } = z.object({ campId: z.number().int() }).parse(req.body);
  const { p } = await load(req.user!, Number(req.params.id), campId);
  if (!['NOMINATION', 'REVIEW'].includes(p.stage)) throw new HttpError(409, `الترشيح متاح في مرحلتي الترشيح والمراجعة فقط (المشروع الآن في «${STAGE_LABEL[p.stage]}»).`);
  await lockCheck(req.user!, p, campId);
  const r = await nominate(p, campId, req.user!.id);
  if (p.announced) await prisma.projectQuota.updateMany({ where: { projectId: p.id, campId, stage: { in: ['PENDING', 'RETURNED'] } }, data: { stage: 'PREPARING' } });
  await prisma.auditLog.create({ data: { userId: req.user!.id, action: 'project.nominate', entity: 'project', entityId: p.id, data: { campId, nominated: r.nominated } } });
  res.json(r);
});

aidRouter.get('/:id/nominations', async (req, res) => {
  const q = z.object({ camp: z.coerce.number().int(), status: z.enum(['NOMINATED', 'APPROVED', 'EXCLUDED', 'DELIVERED']).optional(), q: z.string().trim().max(60).optional(), page: z.coerce.number().int().min(1).default(1), unscheduled: z.coerce.boolean().optional() }).parse(req.query);
  const { p } = await load(req.user!, Number(req.params.id), q.camp);
  const base: Prisma.NominationWhereInput = { projectId: p.id, campId: q.camp };
  const where: Prisma.NominationWhereInput = {
    ...base, ...(q.status ? { status: q.status } : {}), ...(q.unscheduled ? { slotAt: null } : {}),
    ...(q.q ? { household: { OR: [{ headName: { contains: q.q } }, { code: { contains: q.q } }, { headNationalId: { startsWith: q.q } }] } } : {}),
  };
  const take = 50;
  const [counts, total, list, notified, scheduled] = await Promise.all([
    prisma.nomination.groupBy({ by: ['status'], where: base, _count: true }),
    prisma.nomination.count({ where }),
    prisma.nomination.findMany({ where, include: { household: { select: { id: true, code: true, headName: true, headNationalId: true, phone: true, size: true, vulnerability: true, lastAidAt: true } } }, orderBy: [{ rank: 'asc' }], skip: (q.page - 1) * take, take }),
    prisma.nomination.count({ where: { ...base, notifiedAt: { not: null } } }),
    prisma.nomination.count({ where: { ...base, slotAt: { not: null } } }),
  ]);
  const by = Object.fromEntries(counts.map((c) => [c.status, c._count])) as Partial<Record<NominationStatus, number>>;
  const quota = p.quotas.find((x) => x.campId === q.camp)!;
  res.json({
    stage: p.stage, quota: quota.quota, counts: { NOMINATED: by.NOMINATED ?? 0, APPROVED: by.APPROVED ?? 0, EXCLUDED: by.EXCLUDED ?? 0, DELIVERED: by.DELIVERED ?? 0 }, notified, scheduled,
    total, pages: Math.max(1, Math.ceil(total / take)), page: q.page,
    rows: list.map((n) => ({ id: n.id, rank: n.rank, status: n.status, manual: n.manual, note: n.note, slotAt: n.slotAt, notifiedAt: n.notifiedAt, reasons: n.reasons, household: n.household })),
  });
});

aidRouter.post('/:id/nominations/approve', allow('aid.manage'), async (req, res) => {
  const { campId, ids } = z.object({ campId: z.number().int(), ids: z.array(z.number().int()).max(5000).optional() }).parse(req.body);
  const { p } = await load(req.user!, Number(req.params.id), campId);
  if (p.announced && req.user!.role === 'CAMP_MANAGER') throw new HttpError(403, 'اعتماد الأسماء لناشر الإعلان: ارفع الكشف من زر «رفع الأسماء للاعتماد».');
  const r = await prisma.nomination.updateMany({ where: { projectId: p.id, campId, status: 'NOMINATED', ...(ids ? { id: { in: ids } } : {}) }, data: { status: 'APPROVED', byId: req.user!.id } });
  await syncQuota(p.id, campId);
  await prisma.auditLog.create({ data: { userId: req.user!.id, action: 'project.approve', entity: 'project', entityId: p.id, data: { campId, count: r.count } } });
  res.json({ approved: r.count });
});

for (const action of ['exclude', 'restore'] as const) aidRouter.post(`/:id/nominations/:nid/${action}`, allow('aid.manage'), async (req, res) => {
  const n = await prisma.nomination.findUnique({ where: { id: Number(req.params.nid) } });
  if (!n || n.projectId !== Number(req.params.id)) throw notFound('غير موجود في الكشف.');
  const lp = await load(req.user!, n.projectId, n.campId);
  await lockCheck(req.user!, lp.p, n.campId);
  if (n.status === 'DELIVERED') throw new HttpError(409, 'استلمت هذه الأسرة فعلًا؛ لا يمكن تعديل حالتها.');
  const exclude = action === 'exclude';
  const { note } = z.object({ note: z.string().trim().max(300).optional() }).parse(req.body);
  if (exclude && !note) throw new HttpError(422, 'اكتب سبب الاستبعاد.');
  await prisma.nomination.update({ where: { id: n.id }, data: exclude ? { status: 'EXCLUDED', note, slotAt: null, byId: req.user!.id } : { status: 'NOMINATED', note: null, byId: req.user!.id } });
  await syncQuota(n.projectId, n.campId);
  res.json({ ok: true });
});

/** Adds a family by hand (e.g. found in the field). Rules it breaks are listed and need a written reason. */
aidRouter.post('/:id/nominations/add', allow('aid.manage'), async (req, res) => {
  const { code, note, force } = z.object({ code: z.string().trim().toUpperCase(), note: z.string().trim().max(300).optional(), force: z.boolean().optional() }).parse(req.body);
  const h = await prisma.household.findUnique({ where: { code } });
  if (!h) throw notFound(`لا توجد أسرة بالرمز ${code}.`);
  const { p } = await load(req.user!, Number(req.params.id), h.campId);
  await lockCheck(req.user!, p, h.campId);
  if (await prisma.nomination.findUnique({ where: { projectId_householdId: { projectId: p.id, householdId: h.id } } })) throw new HttpError(409, 'هذه الأسرة موجودة في الكشف.');
  const { candidates, funnel } = await eligibleIn(p, h.campId, criteriaOf(p));
  const ok = candidates.find((x) => x.householdId === h.id);
  if (!ok && !force) {
    res.status(409).json({ error: 'هذه الأسرة لا تطابق شروط المشروع. يمكنك إضافتها استثناءً بسبب مكتوب.', needsReason: true, funnel });
    return;
  }
  if (!ok && !note) throw new HttpError(422, 'اكتب سبب الاستثناء.');
  const last = await prisma.nomination.aggregate({ where: { projectId: p.id, campId: h.campId }, _max: { rank: true } });
  await prisma.nomination.create({ data: { projectId: p.id, householdId: h.id, campId: h.campId, rank: (last._max.rank ?? 0) + 1, score: h.vulnerability, status: 'APPROVED', manual: true, note: note ?? null, reasons: ok?.reasons ?? { exception: true }, byId: req.user!.id } });
  await syncQuota(p.id, h.campId);
  await prisma.auditLog.create({ data: { userId: req.user!.id, action: 'project.add-manual', entity: 'household', entityId: h.id, data: { projectId: p.id, exception: !ok, note } } });
  res.status(201).json({ ok: true, exception: !ok });
});

// ── Appointments ──

aidRouter.post('/:id/schedule', allow('aid.manage'), async (req, res) => {
  const s = z.object({
    campId: z.number().int(), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), from: z.string().regex(/^\d{2}:\d{2}$/).default('09:00'), to: z.string().regex(/^\d{2}:\d{2}$/).default('15:00'),
    perSlot: z.number().int().min(5).max(500).optional(), slotMinutes: z.number().int().min(10).max(240).optional(), all: z.boolean().default(false),
  }).parse(req.body);
  const { p } = await load(req.user!, Number(req.params.id), s.campId);
  const c = criteriaOf(p);
  const perSlot = s.perSlot ?? c.perSlot, minutes = s.slotMinutes ?? c.slotMinutes;
  const list = await prisma.nomination.findMany({ where: { projectId: p.id, campId: s.campId, status: 'APPROVED', ...(s.all ? {} : { slotAt: null }) }, orderBy: { rank: 'asc' }, select: { id: true } });
  if (!list.length) throw new HttpError(409, 'لا أسر معتمدة بلا موعد. اعتمد الكشف أولًا.');
  const [fh, fm] = s.from.split(':').map(Number) as [number, number];
  const [th, tm] = s.to.split(':').map(Number) as [number, number];
  const perDay = Math.max(1, Math.floor(((th * 60 + tm) - (fh * 60 + fm)) / minutes));
  const day0 = new Date(`${s.date}T00:00:00`);
  let slot = 0, inSlot = 0;
  const updates: { id: number; at: Date }[] = [];
  for (const n of list) {
    if (inSlot === perSlot) { slot++; inSlot = 0; }
    const d = new Date(day0);
    d.setDate(d.getDate() + Math.floor(slot / perDay));
    d.setHours(fh, fm + (slot % perDay) * minutes, 0, 0);
    updates.push({ id: n.id, at: d });
    inSlot++;
  }
  await prisma.$transaction(updates.map((u) => prisma.nomination.update({ where: { id: u.id }, data: { slotAt: u.at, notifiedAt: null } })));
  const days = new Set(updates.map((u) => u.at.toDateString())).size;
  res.json({ scheduled: updates.length, days, slots: slot + 1, first: updates[0]?.at, last: updates.at(-1)?.at });
});

// ── Notices (WhatsApp / SMS) ──

aidRouter.get('/:id/notices', async (req, res) => {
  const { camp } = campQ.parse(req.query);
  if (!camp) throw new HttpError(422, 'اختر المخيم.');
  const { p } = await load(req.user!, Number(req.params.id), camp);
  const quota = p.quotas.find((q) => q.campId === camp)!;
  const list = await prisma.nomination.findMany({ where: { projectId: p.id, campId: camp, status: 'APPROVED' }, include: { household: true }, orderBy: [{ slotAt: 'asc' }, { rank: 'asc' }] });
  res.json({
    notices: list.map((n) => {
      const text = noticeText({ head: n.household.headName, project: p.name, unit: p.unit, camp: quota.camp.name, org: p.org.name, code: n.household.code, slotAt: n.slotAt, aid: p.aidType });
      const intl = intlPhone(n.household.phone);
      return { id: n.id, code: n.household.code, head: n.household.headName, phone: n.household.phone, slotAt: n.slotAt, notifiedAt: n.notifiedAt, text, whatsapp: intl ? `https://wa.me/${intl}?text=${encodeURIComponent(text)}` : null, sms: `sms:${n.household.phone}?body=${encodeURIComponent(text)}` };
    }),
  });
});

aidRouter.post('/:id/notices/sent', allow('aid.manage'), async (req, res) => {
  const { ids } = z.object({ ids: z.array(z.number().int()).min(1).max(5000) }).parse(req.body);
  const { p, mine } = await load(req.user!, Number(req.params.id));
  const r = await prisma.nomination.updateMany({ where: { id: { in: ids }, projectId: p.id, campId: { in: mine.map((q) => q.campId) } }, data: { notifiedAt: new Date() } });
  res.json({ marked: r.count });
});

/** The appointment messages as a sheet for an SMS gateway (phone, message). */
aidRouter.get('/:id/notices.xlsx', async (req, res) => {
  const { camp } = campQ.parse(req.query);
  if (!camp) throw new HttpError(422, 'اختر المخيم.');
  const { p } = await load(req.user!, Number(req.params.id), camp);
  const quota = p.quotas.find((q) => q.campId === camp)!;
  const list = await prisma.nomination.findMany({ where: { projectId: p.id, campId: camp, status: 'APPROVED' }, include: { household: true }, orderBy: [{ slotAt: 'asc' }, { rank: 'asc' }] });
  const wb = newWorkbook();
  addSheet(wb, 'رسائل', [{ header: 'الجوال', key: 'phone', width: 14 }, { header: 'الرسالة', key: 'text', width: 120 }], list.map((n) => ({ phone: n.household.phone, text: noticeText({ head: n.household.headName, project: p.name, unit: p.unit, camp: quota.camp.name, org: p.org.name, code: n.household.code, slotAt: n.slotAt, aid: p.aidType }) })));
  await sendWorkbook(res, wb, `رسائل ${p.name} - ${quota.camp.name}.xlsx`);
});

// ── The distribution sheet ──

async function sheetRows(projectId: number, campId: number) {
  return prisma.nomination.findMany({ where: { projectId, campId, status: { in: ['APPROVED', 'DELIVERED'] } }, include: { household: { select: { code: true, headName: true, headNationalId: true, phone: true, size: true, shelterUnit: true } } }, orderBy: [{ slotAt: 'asc' }, { rank: 'asc' }] });
}

aidRouter.get('/:id/sheet', async (req, res) => {
  const { camp } = campQ.parse(req.query);
  if (!camp) throw new HttpError(422, 'اختر المخيم.');
  const { p } = await load(req.user!, Number(req.params.id), camp);
  const quota = p.quotas.find((q) => q.campId === camp)!;
  const rows = await sheetRows(p.id, camp);
  res.json({
    project: { id: p.id, name: p.name, unit: p.unit, aid: AID_LABEL[p.aidType], org: p.org.name, color: p.org.color }, camp: quota.camp.name,
    rows: rows.map((n, i) => ({ n: i + 1, status: n.status, slotAt: n.slotAt, ...n.household })),
  });
});

aidRouter.get('/:id/sheet.xlsx', async (req, res) => {
  const { camp } = campQ.parse(req.query);
  if (!camp) throw new HttpError(422, 'اختر المخيم.');
  const { p } = await load(req.user!, Number(req.params.id), camp);
  const quota = p.quotas.find((q) => q.campId === camp)!;
  const rows = await sheetRows(p.id, camp);
  const wb = newWorkbook();
  const fmt = (d: Date | null) => (d ? d.toLocaleString('ar-EG-u-nu-latn', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '');
  addSheet(wb, 'كشف التوزيع', [
    { header: '#', key: 'n', width: 6 }, { header: 'الرمز', key: 'code', width: 11 }, { header: 'رب الأسرة', key: 'head', width: 30 }, { header: 'رقم الهوية', key: 'nid', width: 13 },
    { header: 'الجوال', key: 'phone', width: 13 }, { header: 'الأفراد', key: 'size', width: 8 }, { header: 'الموعد', key: 'slot', width: 22 }, { header: 'الحالة', key: 'status', width: 10 },
    { header: 'التوقيع / البصمة', key: 'sign', width: 22 },
  ], rows.map((n, i) => ({ n: i + 1, code: n.household.code, head: n.household.headName, nid: n.household.headNationalId, phone: n.household.phone, size: n.household.size, slot: fmt(n.slotAt), status: NOMINATION_LABEL[n.status as NominationStatus], sign: '' })),
  `كشف توزيع ${p.name} — ${quota.camp.name} (${rows.length} أسرة)`);
  await sendWorkbook(res, wb, `كشف توزيع ${p.name} - ${quota.camp.name}.xlsx`);
});

// ── Field hand-over, offline ──

/** Everything a phone needs to hand over aid with no network: the approved list of its camps. */
aidRouter.get('/:id/offline', allow('deliveries.record'), async (req, res) => {
  const { p, mine } = await load(req.user!, Number(req.params.id));
  const camps = mine.map((q) => q.campId);
  const hasList = await prisma.nomination.count({ where: { projectId: p.id, campId: { in: camps } } });
  const rows = hasList
    ? await prisma.nomination.findMany({ where: { projectId: p.id, campId: { in: camps }, status: { in: ['APPROVED', 'DELIVERED'] } }, include: { household: { select: { code: true, headName: true, size: true } } } })
    : [];
  res.json({ project: { id: p.id, name: p.name, unit: p.unit }, at: new Date(), listed: !!hasList, households: rows.map((n) => ({ code: n.household.code, head: n.household.headName, size: n.household.size, slotAt: n.slotAt, delivered: n.status === 'DELIVERED' })) });
});

/** Hand-overs recorded on a phone while offline, sent when the network is back. Safe to resend. */
aidRouter.post('/deliveries/batch', allow('deliveries.record'), async (req, res) => {
  const { items } = z.object({ items: z.array(z.object({ clientId: z.string().min(6).max(40), projectId: z.number().int(), code: z.string().trim().toUpperCase(), at: z.string().datetime() })).min(1).max(500) }).parse(req.body);
  const camps = await scopedCampIds(req.user!);
  const results = [];
  for (const it of items) {
    const seen = await prisma.delivery.findFirst({ where: { clientId: it.clientId } });
    if (seen) { results.push({ clientId: it.clientId, ok: true, duplicate: true }); continue; }
    try {
      const h = await prisma.household.findUnique({ where: { code: it.code } });
      if (!h || !camps.includes(h.campId)) throw new HttpError(404, `لا توجد أسرة بالرمز ${it.code} في مخيماتك.`);
      const at = new Date(it.at);
      const r = await recordDelivery(it.projectId, h.id, req.user!.id, 'QR', { at: at > new Date() ? new Date() : at, clientId: it.clientId });
      results.push({ clientId: it.clientId, ok: true, head: r.household.headName });
    } catch (e) { results.push({ clientId: it.clientId, ok: false, error: (e as Error).message }); }
  }
  res.json({ results });
});

/**
 * Before handing over: who this code is and whether they may receive this project's parcel — without
 * recording anything. The field agent sees the family and confirms (or not).
 */
aidRouter.get('/:id/check', allow('deliveries.record'), async (req, res) => {
  const { code: typed } = z.object({ code: z.string().trim().toUpperCase().regex(/^(IW-\d{4,6}|\d{9})$/, 'اكتب رقم الهوية (9 أرقام) أو رمز الأسرة') }).parse(req.query);
  const code = (await findByCodeOrId(typed))?.code ?? typed;
  const { p } = await load(req.user!, Number(req.params.id));
  const camps = await scopedCampIds(req.user!);
  const h = await prisma.household.findUnique({ where: { code }, include: { camp: { select: { name: true } }, section: { select: { name: true, color: true } } } });
  if (!h) throw notFound(`لا توجد أسرة بالرمز ${code}.`);
  // The faces on file (head first), so the person at hand can be recognised.
  const faces = (await prisma.person.findMany({ where: { householdId: h.id, photoAt: { not: null } }, select: { id: true, name: true, relation: true, photoAt: true }, orderBy: { id: 'asc' }, take: 8 })).sort((a, b) => Number(b.relation === 'رب الأسرة') - Number(a.relation === 'رب الأسرة')).map((x) => ({ name: x.name, relation: x.relation, photo: photoUrl('person', x.id, x.photoAt) }));
  const family = { id: h.id, code: h.code, headName: h.headName, size: h.size, camp: h.camp.name, section: h.section, shelterUnit: h.shelterUnit, residesInCamp: h.residesInCamp, faces };
  const reply = (status: string, message: string, extra: object = {}) => res.json({ status, ok: status === 'ok', message, family, project: { id: p.id, name: p.name, unit: p.unit, aidType: p.aidType }, ...extra });
  if (h.deletedAt) return reply('deleted', 'الأسرة في المحذوفات ولا تستلم مساعدات.');
  if (h.verification === 'REJECTED') return reply('rejected', `الأسرة مرفوضة من الرقابة (${h.verifyNote ?? 'بدون سبب'}) ولا تستلم مساعدات حتى تُصحَّح وتُعتمد.`);
  if (!camps.includes(h.campId)) return reply('out_of_scope', `الأسرة مسجّلة في ${h.camp.name}، خارج مخيمك.`);
  if (p.stage !== 'DELIVERY') return reply('closed', 'هذا المشروع ليس في مرحلة التسليم.');
  if (!p.quotas.some((q) => q.campId === h.campId)) return reply('no_quota', `${h.camp.name} ليس ضمن حصص هذا المشروع.`);
  const done = await prisma.delivery.findUnique({ where: { projectId_householdId: { projectId: p.id, householdId: h.id } }, include: { agent: { select: { name: true } } } });
  if (done) return reply('delivered', `استلمت هذه الأسرة ${p.unit} هذا المشروع في ${done.deliveredAt.toLocaleDateString('ar-EG-u-nu-latn', { day: 'numeric', month: 'long' })}${done.agent ? ` (${done.agent.name})` : ''}.`, { deliveredAt: done.deliveredAt });
  const listed = await prisma.nomination.count({ where: { projectId: p.id, campId: h.campId } });
  const share = p.quotas.find((q) => q.campId === h.campId)!;
  const limit = listed ? share.accepted : share.quota;
  if (limit && (await prisma.delivery.count({ where: { projectId: p.id, campId: h.campId } })) >= limit) return reply('quota_full', `اكتملت حصة ${h.camp.name} من هذا المشروع.`);
  if (listed) {
    const n = await prisma.nomination.findUnique({ where: { projectId_householdId: { projectId: p.id, householdId: h.id } } });
    if (!n || n.status === 'EXCLUDED') return reply('not_listed', 'الأسرة ليست في كشف المستفيدين المعتمد لهذا المشروع.');
    if (n.status === 'NOMINATED') return reply('not_approved', 'الأسرة مرشحة ولم يُعتمد ترشيحها بعد.');
    return reply('ok', 'مستحقة — في الكشف المعتمد.', { slotAt: n.slotAt });
  }
  if (h.verification !== 'VERIFIED') return reply('not_verified', 'الأسرة غير معتمدة من الرقابة بعد.');
  return reply('ok', 'مستحقة.');
});
