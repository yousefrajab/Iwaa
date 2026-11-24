import { aidName, AID_TYPES } from '@iwaa/shared';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.ts';
import type { Prisma } from '../generated/prisma/client.ts';
import { allow, scopedCampIds } from '../lib/auth.ts';
import { HttpError } from '../lib/errors.ts';
import { addSheet, newWorkbook, sendWorkbook } from '../services/excel.ts';

/**
 * Who received what (the delivery register) and each project's beneficiary list with who has and has not received it.
 * Every row is inside the user's own scope: a camp's oversight member sees his camp, higher oversight all camps.
 */
export const receivedRouter = Router();
receivedRouter.use(allow('reports.view'));

const maskId = (s: string) => `${s.slice(0, 1)}•••••${s.slice(-3)}`;
const day = (s: string) => new Date(`${s}T00:00:00`);
const query = z.object({
  camp: z.coerce.number().int().optional(),
  project: z.coerce.number().int().optional(),
  aid: z.enum(AID_TYPES).optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  q: z.string().trim().max(60).optional(),
  status: z.enum(['all', 'delivered', 'pending']).default('all'),
  page: z.coerce.number().int().min(1).default(1),
});
const ANY = { OR: [{ deletedAt: null }, { deletedAt: { not: null } }] };

async function scope(req: Express.Request & import('express').Request, camp?: number) {
  const camps = await scopedCampIds(req.user!);
  if (camp && !camps.includes(camp)) throw new HttpError(403, 'هذا المخيم خارج نطاقك.');
  return camp ? [camp] : camps;
}
/** Families matching a search: by name, code, or ID number (the head's or any member's). */
async function familyIds(q: string | undefined) {
  if (!q) return undefined;
  const digits = /^\d{3,9}$/.test(q);
  const hh = await prisma.household.findMany({
    where: { AND: [ANY, { OR: digits ? [{ headNationalId: { startsWith: q } }, { members: { some: { nationalId: { startsWith: q } } } }] : [{ headName: { contains: q } }, { code: { contains: q.toUpperCase() } }, { members: { some: { name: { contains: q } } } }] }] },
    select: { id: true }, take: 2000,
  });
  return hh.map((h) => h.id);
}

async function receivedWhere(req: Express.Request & import('express').Request, f: z.infer<typeof query>) {
  const camps = await scope(req, f.camp);
  const ids = await familyIds(f.q);
  const where: Prisma.DeliveryWhereInput = {
    campId: { in: camps }, ...(f.project ? { projectId: f.project } : {}), ...(f.aid ? { project: { aidType: f.aid } } : {}),
    ...(f.from || f.to ? { deliveredAt: { ...(f.from ? { gte: day(f.from) } : {}), ...(f.to ? { lt: new Date(day(f.to).getTime() + 86400000) } : {}) } } : {}),
    ...(ids ? { householdId: { in: ids } } : {}),
  };
  return { where, camps };
}

async function shape(rows: { id: number; householdId: number; campId: number; projectId: number; method: string; deliveredAt: Date; agent: { name: string } | null; project: { name: string; aidType: (typeof AID_TYPES)[number]; aidLabel: string | null; unit: string }; camp: { name: string } }[]) {
  const hh = await prisma.household.findMany({ where: { AND: [ANY, { id: { in: [...new Set(rows.map((r) => r.householdId))] } }] }, select: { id: true, code: true, headName: true, headNationalId: true, size: true, deletedAt: true, section: { select: { name: true } } } });
  return rows.map((r) => {
    const h = hh.find((x) => x.id === r.householdId);
    return { id: r.id, at: r.deliveredAt, method: r.method, camp: r.camp.name, project: r.project.name, projectId: r.projectId, aid: aidName(r.project.aidType, r.project.aidLabel), unit: r.project.unit, agent: r.agent?.name ?? null, family: h ? { id: h.id, code: h.code, headName: h.headName, nationalId: h.headNationalId, size: h.size, section: h.section?.name ?? null, deleted: !!h.deletedAt } : null };
  });
}
const INCLUDE = { agent: { select: { name: true } }, project: { select: { name: true, aidType: true, aidLabel: true, unit: true } }, camp: { select: { name: true } } } as const;

/** The delivery register: every hand-over in scope, newest first, with totals. */
receivedRouter.get('/', async (req, res) => {
  const f = query.parse(req.query);
  const { where, camps } = await receivedWhere(req as never, f);
  const take = 40;
  const [total, rows, families, byProject, projects, campList] = await Promise.all([
    prisma.delivery.count({ where }),
    prisma.delivery.findMany({ where, include: INCLUDE, orderBy: [{ deliveredAt: 'desc' }, { id: 'desc' }], skip: (f.page - 1) * take, take }),
    prisma.delivery.groupBy({ by: ['householdId'], where }).then((g) => g.length),
    prisma.delivery.groupBy({ by: ['projectId'], where, _count: true }),
    prisma.project.findMany({ where: { quotas: { some: { campId: { in: camps } } } }, select: { id: true, name: true }, orderBy: { id: 'desc' } }),
    prisma.camp.findMany({ where: { id: { in: await scopedCampIds(req.user!) } }, select: { id: true, name: true }, orderBy: { id: 'asc' } }),
  ]);
  const shown = await shape(rows);
  res.json({
    total, families, pages: Math.max(1, Math.ceil(total / take)), page: f.page,
    byProject: byProject.map((b) => ({ id: b.projectId, name: projects.find((p) => p.id === b.projectId)?.name ?? '', count: b._count })).sort((a, b) => b.count - a.count).slice(0, 8),
    projects, camps: campList,
    rows: shown.map((r) => ({ ...r, family: r.family && { ...r.family, nationalId: maskId(r.family.nationalId) } })),
  });
});

/** A project's beneficiary list (approved families) and who has received it already. */
receivedRouter.get('/beneficiaries', async (req, res) => {
  const f = query.parse(req.query);
  if (!f.project) throw new HttpError(422, 'اختر المشروع.');
  const camps = await scope(req as never, f.camp);
  const ids = await familyIds(f.q);
  const take = 50;
  // A project handed out without a prepared list: its beneficiaries are those who actually received.
  if ((await prisma.nomination.count({ where: { projectId: f.project, campId: { in: camps } } })) === 0) {
    const project = await prisma.project.findFirst({ where: { id: f.project, quotas: { some: { campId: { in: camps } } } }, select: { id: true, name: true, unit: true, aidType: true, aidLabel: true, stage: true } });
    if (!project) throw new HttpError(404, 'المشروع غير موجود أو خارج نطاقك.');
    const dw: Prisma.DeliveryWhereInput = { projectId: f.project, campId: { in: camps }, ...(ids ? { householdId: { in: ids } } : {}) };
    const [total, dels] = await Promise.all([prisma.delivery.count({ where: dw }), prisma.delivery.findMany({ where: dw, include: INCLUDE, orderBy: { deliveredAt: 'desc' }, skip: (f.page - 1) * take, take })]);
    const shown = await shape(dels);
    res.json({
      project: { id: project.id, name: project.name, unit: project.unit, aid: aidName(project.aidType, project.aidLabel), stage: project.stage }, noList: true,
      delivered: total, pending: 0, total: f.status === 'pending' ? 0 : total, pages: Math.max(1, Math.ceil(total / take)), page: f.page,
      rows: f.status === 'pending' ? [] : shown.filter((r) => r.family).map((r, i) => ({ id: r.id, rank: (f.page - 1) * take + i + 1, camp: r.camp, status: 'DELIVERED', slotAt: null, receivedAt: r.at, family: { id: r.family!.id, code: r.family!.code, headName: r.family!.headName, nationalId: maskId(r.family!.nationalId), size: r.family!.size, phone: '' } })),
    });
    return;
  }
  const base: Prisma.NominationWhereInput = { projectId: f.project, campId: { in: camps }, status: { in: ['APPROVED', 'DELIVERED'] }, ...(ids ? { householdId: { in: ids } } : {}) };
  const where: Prisma.NominationWhereInput = { ...base, ...(f.status === 'delivered' ? { status: 'DELIVERED' } : f.status === 'pending' ? { status: 'APPROVED' } : {}) };
  const [project, counts, total, rows, campNames] = await Promise.all([
    prisma.project.findFirst({ where: { id: f.project, quotas: { some: { campId: { in: camps } } } }, select: { id: true, name: true, unit: true, aidType: true, aidLabel: true, stage: true } }),
    prisma.nomination.groupBy({ by: ['status'], where: { projectId: f.project, campId: { in: camps }, status: { in: ['APPROVED', 'DELIVERED'] } }, _count: true }),
    prisma.nomination.count({ where }),
    prisma.nomination.findMany({ where, orderBy: [{ campId: 'asc' }, { rank: 'asc' }], skip: (f.page - 1) * take, take, include: { household: { select: { id: true, code: true, headName: true, headNationalId: true, size: true, phone: true } } } }),
    prisma.camp.findMany({ where: { id: { in: camps } }, select: { id: true, name: true } }),
  ]);
  if (!project) throw new HttpError(404, 'المشروع غير موجود أو خارج نطاقك.');
  const dels = await prisma.delivery.findMany({ where: { projectId: f.project, householdId: { in: rows.map((r) => r.householdId) } }, select: { householdId: true, deliveredAt: true } });
  const n = (s: string) => counts.find((c) => c.status === s)?._count ?? 0;
  res.json({
    project: { id: project.id, name: project.name, unit: project.unit, aid: aidName(project.aidType, project.aidLabel), stage: project.stage },
    delivered: n('DELIVERED'), pending: n('APPROVED'), total, pages: Math.max(1, Math.ceil(total / take)), page: f.page,
    rows: rows.filter((r) => r.household).map((r) => ({ id: r.id, rank: r.rank, camp: campNames.find((c) => c.id === r.campId)?.name ?? '', status: r.status, slotAt: r.slotAt, receivedAt: dels.find((d) => d.householdId === r.householdId)?.deliveredAt ?? null, family: { id: r.household.id, code: r.household.code, headName: r.household.headName, nationalId: maskId(r.household.headNationalId), size: r.household.size, phone: r.household.phone } })),
  });
});

/** Excel: the delivery register, or a project's beneficiary list (with received / not yet). */
receivedRouter.get('/export', async (req, res) => {
  const f = query.parse(req.query);
  const wb = newWorkbook();
  const date = new Date().toISOString().slice(0, 10);
  if (req.query.kind === 'beneficiaries') {
    if (!f.project) throw new HttpError(422, 'اختر المشروع.');
    const camps = await scope(req as never, f.camp);
    const project = await prisma.project.findFirst({ where: { id: f.project, quotas: { some: { campId: { in: camps } } } }, select: { name: true } });
    if (!project) throw new HttpError(404, 'المشروع غير موجود أو خارج نطاقك.');
    // A project handed out without a prepared list: the beneficiaries are those who actually received (same as on screen).
    if ((await prisma.nomination.count({ where: { projectId: f.project, campId: { in: camps } } })) === 0) {
      const got = await shape(await prisma.delivery.findMany({ where: { projectId: f.project, campId: { in: camps } }, include: INCLUDE, orderBy: { deliveredAt: 'desc' }, take: 20000 }));
      const phones = new Map((await prisma.household.findMany({ where: { AND: [ANY, { id: { in: got.map((g) => g.family?.id ?? 0) } }] }, select: { id: true, phone: true } })).map((h) => [h.id, h.phone]));
      addSheet(wb, 'كشف المستفيدين', [
        { header: '#', key: 'n', width: 6 }, { header: 'المخيم', key: 'camp', width: 22 }, { header: 'اسم رب الأسرة', key: 'name', width: 30 }, { header: 'رقم الهوية', key: 'nid', width: 14 }, { header: 'رمز الأسرة', key: 'code', width: 12 },
        { header: 'الجوال', key: 'phone', width: 14 }, { header: 'الأفراد', key: 'size', width: 9 }, { header: 'الحالة', key: 'status', width: 14 }, { header: 'تاريخ الاستلام', key: 'at', width: 18 },
      ], got.filter((g) => g.family).map((g, i) => ({ n: i + 1, camp: g.camp, name: g.family!.headName, nid: g.family!.nationalId, code: g.family!.code, phone: phones.get(g.family!.id) ?? '', size: g.family!.size, status: 'استلم', at: g.at.toLocaleDateString('en-GB') })), `الأسر المستلمة — ${project.name} (سُلّم بدون كشف مسبق)`);
      await sendWorkbook(res, wb, `كشف-المستفيدين-${date}.xlsx`);
      return;
    }
    const noms = await prisma.nomination.findMany({ where: { projectId: f.project, campId: { in: camps }, status: { in: ['APPROVED', 'DELIVERED'] } }, orderBy: [{ campId: 'asc' }, { rank: 'asc' }], take: 20000, include: { household: { select: { code: true, headName: true, headNationalId: true, phone: true, size: true } } } });
    const campNames = await prisma.camp.findMany({ where: { id: { in: camps } }, select: { id: true, name: true } });
    const dels = await prisma.delivery.findMany({ where: { projectId: f.project }, select: { householdId: true, deliveredAt: true } });
    addSheet(wb, 'كشف المستفيدين', [
      { header: '#', key: 'n', width: 6 }, { header: 'المخيم', key: 'camp', width: 22 }, { header: 'اسم رب الأسرة', key: 'name', width: 30 }, { header: 'رقم الهوية', key: 'nid', width: 14 }, { header: 'رمز الأسرة', key: 'code', width: 12 },
      { header: 'الجوال', key: 'phone', width: 14 }, { header: 'الأفراد', key: 'size', width: 9 }, { header: 'الحالة', key: 'status', width: 14 }, { header: 'تاريخ الاستلام', key: 'at', width: 18 },
    ], noms.filter((n) => n.household).map((n, i) => ({ n: i + 1, camp: campNames.find((c) => c.id === n.campId)?.name ?? '', name: n.household.headName, nid: n.household.headNationalId, code: n.household.code, phone: n.household.phone, size: n.household.size, status: n.status === 'DELIVERED' ? 'استلم' : 'لم يستلم بعد', at: dels.find((d) => d.householdId === n.householdId)?.deliveredAt.toLocaleDateString('en-GB') ?? '' })), `كشف المستفيدين — ${project.name}`);
    await sendWorkbook(res, wb, `كشف-المستفيدين-${date}.xlsx`);
    return;
  }
  const { where } = await receivedWhere(req as never, f);
  const rows = await shape(await prisma.delivery.findMany({ where, include: INCLUDE, orderBy: [{ deliveredAt: 'desc' }], take: 20000 }));
  addSheet(wb, 'سجل الاستلام', [
    { header: 'التاريخ', key: 'at', width: 18 }, { header: 'المخيم', key: 'camp', width: 22 }, { header: 'اسم رب الأسرة', key: 'name', width: 30 }, { header: 'رقم الهوية', key: 'nid', width: 14 }, { header: 'رمز الأسرة', key: 'code', width: 12 },
    { header: 'المشروع', key: 'project', width: 30 }, { header: 'النوع', key: 'aid', width: 14 }, { header: 'طريقة الإثبات', key: 'method', width: 14 }, { header: 'المندوب', key: 'agent', width: 22 },
  ], rows.map((r) => ({ at: r.at.toLocaleString('en-GB'), camp: r.camp, name: r.family?.headName ?? '(أسرة محذوفة)', nid: r.family?.nationalId ?? '', code: r.family?.code ?? '', project: r.project, aid: r.aid, method: r.method, agent: r.agent ?? '' })), 'سجل المستلمين');
  await sendWorkbook(res, wb, `سجل-المستلمين-${date}.xlsx`);
});

// ───────────── Aid report: every project's progress ─────────────

const reportQuery = z.object({
  camp: z.coerce.number().int().optional(), aid: z.enum(AID_TYPES).optional(),
  stage: z.string().max(12).optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});
const pctOf = (a: number, b: number) => (b > 0 ? Math.min(100, Math.round((a / b) * 100)) : 0);

export type ReportFilters = z.infer<typeof reportQuery>;
/** The aid report's figures for a set of camps (shared with the official, signed reports). */
export async function buildAidReport(camps: number[], f: ReportFilters) {
  const projects = await prisma.project.findMany({
    where: {
      quotas: { some: { campId: { in: camps } } }, ...(f.aid ? { aidType: f.aid } : {}), ...(f.stage ? { stage: f.stage as never } : {}),
      ...(f.from ? { endsAt: { gte: day(f.from) } } : {}), ...(f.to ? { startsAt: { lte: day(f.to) } } : {}),
    },
    include: { donor: { select: { name: true } }, org: { select: { name: true } }, quotas: { where: { campId: { in: camps } }, include: { camp: { select: { name: true } } } } },
    orderBy: [{ endsAt: 'desc' }, { id: 'desc' }], take: 300,
  });
  const ids = projects.map((p) => p.id);
  const [byCamp, families] = await Promise.all([
    prisma.delivery.groupBy({ by: ['projectId', 'campId'], where: { projectId: { in: ids }, campId: { in: camps } }, _count: true }),
    prisma.delivery.groupBy({ by: ['householdId'], where: { projectId: { in: ids }, campId: { in: camps } } }).then((g) => g.length),
  ]);
  const rows = projects.map((p) => {
    const cs = p.quotas.map((q) => {
      const delivered = byCamp.find((d) => d.projectId === p.id && d.campId === q.campId)?._count ?? 0;
      return { id: q.campId, name: q.camp.name, quota: q.quota, accepted: q.accepted, delivered, pct: pctOf(delivered, Math.max(q.accepted, q.quota)) };
    });
    const quota = cs.reduce((a, c) => a + c.quota, 0), accepted = cs.reduce((a, c) => a + c.accepted, 0), delivered = cs.reduce((a, c) => a + c.delivered, 0);
    return { id: p.id, name: p.name, org: p.org.name, donor: p.donor.name, aid: aidName(p.aidType, p.aidLabel), aidType: p.aidType, unit: p.unit, stage: p.stage, initiative: p.initiative, startsAt: p.startsAt, endsAt: p.endsAt, quota, accepted, delivered, remaining: Math.max(0, Math.max(accepted, quota) - delivered), pct: pctOf(delivered, Math.max(accepted, quota)), camps: cs };
  });
  const group = (key: 'aid' | 'donor') => [...rows.reduce((m, r) => { const g = m.get(r[key]) ?? { name: r[key], projects: 0, quota: 0, delivered: 0 }; g.projects++; g.quota += r.quota; g.delivered += r.delivered; return m.set(r[key], g); }, new Map<string, { name: string; projects: number; quota: number; delivered: number }>()).values()].sort((a, b) => b.delivered - a.delivered);
  const quota = rows.reduce((a, r) => a + r.quota, 0), delivered = rows.reduce((a, r) => a + r.delivered, 0);
  return { totals: { projects: rows.length, quota, delivered, pct: pctOf(delivered, quota), families, active: rows.filter((r) => r.stage === 'DELIVERY').length }, byAid: group('aid'), byDonor: group('donor'), rows };
}

async function aidReport(req: Express.Request & import('express').Request) {
  const f = reportQuery.parse(req.query);
  const r = await buildAidReport(await scope(req, f.camp), f);
  return { ...r, camps: await prisma.camp.findMany({ where: { id: { in: await scopedCampIds(req.user!) } }, select: { id: true, name: true }, orderBy: { id: 'asc' } }) };
}

receivedRouter.get('/report', async (req, res) => { res.json(await aidReport(req as never)); });

receivedRouter.get('/report/export', async (req, res) => {
  const r = await aidReport(req as never);
  const wb = newWorkbook();
  addSheet(wb, 'ملخص المشاريع', [
    { header: 'المشروع', key: 'name', width: 34 }, { header: 'الجهة المانحة', key: 'donor', width: 24 }, { header: 'النوع', key: 'aid', width: 14 }, { header: 'المرحلة', key: 'stage', width: 12 },
    { header: 'من', key: 'from', width: 12 }, { header: 'إلى', key: 'to', width: 12 }, { header: 'الحصة', key: 'quota', width: 10 }, { header: 'المعتمدون', key: 'accepted', width: 11 }, { header: 'المسلَّم', key: 'delivered', width: 10 }, { header: 'المتبقي', key: 'remaining', width: 10 }, { header: 'الإنجاز %', key: 'pct', width: 11 },
  ], r.rows.map((p) => ({ ...p, from: p.startsAt.toLocaleDateString('en-GB'), to: p.endsAt.toLocaleDateString('en-GB') })), 'تقرير الإغاثات — ملخص المشاريع');
  addSheet(wb, 'حسب المخيم', [
    { header: 'المشروع', key: 'project', width: 34 }, { header: 'المخيم', key: 'camp', width: 24 }, { header: 'الحصة', key: 'quota', width: 10 }, { header: 'المعتمدون', key: 'accepted', width: 11 }, { header: 'المسلَّم', key: 'delivered', width: 10 }, { header: 'الإنجاز %', key: 'pct', width: 11 },
  ], r.rows.flatMap((p) => p.camps.map((c) => ({ project: p.name, camp: c.name, quota: c.quota, accepted: c.accepted, delivered: c.delivered, pct: c.pct }))), 'التفصيل حسب المخيم');
  addSheet(wb, 'حسب الجهة المانحة', [{ header: 'الجهة المانحة', key: 'name', width: 30 }, { header: 'المشاريع', key: 'projects', width: 10 }, { header: 'الحصص', key: 'quota', width: 10 }, { header: 'المسلَّم', key: 'delivered', width: 10 }], r.byDonor, 'التسليم حسب الجهة المانحة');
  addSheet(wb, 'حسب النوع', [{ header: 'نوع المساعدة', key: 'name', width: 24 }, { header: 'المشاريع', key: 'projects', width: 10 }, { header: 'الحصص', key: 'quota', width: 10 }, { header: 'المسلَّم', key: 'delivered', width: 10 }], r.byAid, 'التسليم حسب نوع المساعدة');
  await sendWorkbook(res, wb, `تقرير-الإغاثات-${new Date().toISOString().slice(0, 10)}.xlsx`);
});

/**
 * One camp inside one project, in full: how the share was filled and exactly where the gap is — who received (and when),
 * who is approved but has not received yet, who waits for approval, who was excluded and why.
 */
receivedRouter.get('/report/camp', async (req, res) => {
  const f = z.object({ project: z.coerce.number().int(), camp: z.coerce.number().int() }).parse(req.query);
  const camps = await scope(req as never, f.camp);
  const camp = camps[0]!;
  const q = await prisma.projectQuota.findFirst({ where: { projectId: f.project, campId: camp }, include: { project: { select: { name: true, unit: true } }, camp: { select: { name: true } } } });
  if (!q) throw new HttpError(404, 'هذا المخيم ليس ضمن المشروع أو خارج نطاقك.');
  const [noms, dels] = await Promise.all([
    prisma.nomination.findMany({ where: { projectId: f.project, campId: camp }, orderBy: { rank: 'asc' }, take: 5000 }),
    prisma.delivery.findMany({ where: { projectId: f.project, campId: camp }, orderBy: { deliveredAt: 'desc' }, take: 5000 }),
  ]);
  const hh = await prisma.household.findMany({ where: { AND: [ANY, { id: { in: [...new Set([...noms.map((n) => n.householdId), ...dels.map((d) => d.householdId)])] } }] }, select: { id: true, code: true, headName: true, headNationalId: true, phone: true, size: true, deletedAt: true, campId: true, verification: true } });
  const fam = (id: number) => { const h = hh.find((x) => x.id === id); return h ? { id: h.id, code: h.code, headName: h.headName, nationalId: maskId(h.headNationalId), phone: h.phone, size: h.size, deleted: !!h.deletedAt, movedOut: h.campId !== camp, verification: h.verification } : { id, code: '', headName: '(أسرة غير متاحة)', nationalId: '', phone: '', size: 0, deleted: true }; };
  const at = new Map(dels.map((d) => [d.householdId, d.deliveredAt]));
  const listed = new Set(noms.map((n) => n.householdId));
  // Special cases first (moved to another camp, removed, no longer approved), then everyone else by date.
  const flagged = (x: { deleted: boolean; movedOut?: boolean; verification?: string }) => x.deleted || !!x.movedOut || (x.verification !== undefined && x.verification !== 'VERIFIED');
  const received = dels.map((d) => ({ ...fam(d.householdId), receivedAt: d.deliveredAt, method: d.method, inList: listed.has(d.householdId) })).sort((a, c) => Number(flagged(c)) - Number(flagged(a)));
  let notReceived = noms.filter((n) => n.status === 'APPROVED' && !at.has(n.householdId)).map((n) => ({ ...fam(n.householdId), rank: n.rank, slotAt: n.slotAt, note: n.note }));
  // Without a prepared list, "not yet" means the camp's approved families this project has not reached.
  let notReached = 0;
  if (noms.length === 0) {
    const where = { campId: camp, verification: 'VERIFIED' as const, deliveries: { none: { projectId: f.project } } };
    const [n, rows] = await Promise.all([prisma.household.count({ where }), prisma.household.findMany({ where, select: { id: true, code: true, headName: true, headNationalId: true, phone: true, size: true }, orderBy: { vulnerability: 'desc' }, take: 1000 })]);
    notReached = n;
    notReceived = rows.map((h, i) => ({ id: h.id, code: h.code, headName: h.headName, nationalId: maskId(h.headNationalId), phone: h.phone, size: h.size, deleted: false, rank: i + 1, slotAt: null, note: null }));
  }
  const waiting = noms.filter((n) => n.status === 'NOMINATED').map((n) => ({ ...fam(n.householdId), rank: n.rank }));
  const excluded = noms.filter((n) => n.status === 'EXCLUDED').map((n) => ({ ...fam(n.householdId), reason: n.note ?? 'بدون سبب مسجّل' }));
  const hasList = noms.length > 0;
  const gap = Math.max(0, q.quota - received.length);
  // Each part of the gap, in plain numbers.
  const parts = [
    ...(hasList && notReceived.length ? [{ n: notReceived.length, text: 'أسر معتمدة في الكشف ولم تستلم بعد (لم تحضر أو لم يحن موعدها)' }] : []),
    ...(waiting.length ? [{ n: waiting.length, text: 'أسر مرشحة بانتظار اعتماد الكشف' }] : []),
    ...(hasList ? [] : [{ n: gap, text: 'من الحصة لم يُسلَّم بعد (المشروع بدون كشف مسبق)' }, ...(notReached ? [{ n: notReached, text: 'أسرة معتمدة في المخيم لم يصلها هذا المشروع بعد (قائمة «لم يستلموا» أدناه، الأشد هشاشة أولًا)' }] : [])]),
  ];
  const unfilled = hasList ? Math.max(0, q.quota - (notReceived.length + waiting.length + received.filter((r) => r.inList).length)) : 0;
  if (unfilled) parts.push({ n: unfilled, text: 'حصة لم تُرشَّح لها أسر (لم يوجد مستحقون كفاية بالمعايير في المخيم)' });
  // Reconciliation: the camp's families today versus who received (a family that has since moved or been removed still counts as a delivery).
  const gotIds = [...new Set(dels.map((d) => d.householdId))];
  const [totalFamilies, receivedHere, unreachedVerified, unreachedOther] = await Promise.all([
    prisma.household.count({ where: { campId: camp } }),
    prisma.household.count({ where: { campId: camp, id: { in: gotIds } } }),
    prisma.household.count({ where: { campId: camp, verification: 'VERIFIED', id: { notIn: gotIds.length ? gotIds : [0] } } }),
    prisma.household.count({ where: { campId: camp, verification: { not: 'VERIFIED' }, id: { notIn: gotIds.length ? gotIds : [0] } } }),
  ]);
  const families = { total: totalFamilies, receivedHere, movedOut: gotIds.length - receivedHere, deliveries: dels.length, notReceivedVerified: unreachedVerified, notReceivedOther: unreachedOther };
  res.json({
    families,
    project: { id: f.project, name: q.project.name, unit: q.project.unit }, camp: { id: camp, name: q.camp.name },
    quota: q.quota, delivered: received.length, gap, outsideList: received.filter((r) => !r.inList).length, hasList, parts,
    notReached, received, notReceived, waiting, excluded: excluded.length ? excluded : [],
  });
});
