import { aidName, AID_TYPES } from '@iwaa/shared';
import express, { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.ts';
import { allow, scopedCampIds, type SessionUser } from '../lib/auth.ts';
import { HttpError } from '../lib/errors.ts';
import { addSheet, newWorkbook, readTable, sendWorkbook } from '../services/excel.ts';
import { rescore } from '../services/delivery.ts';
import { campMonitors } from '../services/geo.ts';
import { notify } from '../services/notify.ts';

/**
 * Aid handed out before the platform: the camp uploads the paper list (ID numbers, optionally name and date of receipt).
 * Every ID is matched to a registered family (head or any member) and recorded as a delivery on its real date; IDs whose family
 * is not registered yet are kept and attach themselves the moment that family is registered.
 */
export const historyRouter = Router();
historyRouter.use(allow('history.import'));
const big = express.json({ limit: '30mb' });
const ANY = { OR: [{ deletedAt: null }, { deletedAt: { not: null } }] };

const projectInput = z.union([
  z.object({ existingId: z.coerce.number().int() }),
  z.object({ name: z.string().trim().min(4, 'اكتب اسم المساعدة').max(160), donorName: z.string().trim().min(2, 'اكتب الجهة المانحة').max(120), aidType: z.enum(AID_TYPES), aidLabel: z.string().trim().max(40).optional(), unit: z.string().trim().min(1).max(20), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'اكتب تاريخ التسليم') }),
]);
const body = z.object({ fileName: z.string().max(200), data: z.string().max(20_000_000), project: projectInput, defaultDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() });

/** 2024-10-15, 15/10/2024 or an Excel date already turned to text; null when it is not a date. */
function dateOf(v: string | undefined): Date | null {
  const s = (v ?? '').trim();
  if (!s) return null;
  const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  const dmy = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  const [y, m, d] = iso ? [+iso[1]!, +iso[2]!, +iso[3]!] : dmy ? [+dmy[3]!, +dmy[2]!, +dmy[1]!] : [0, 0, 0];
  if (!y || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d, 9, 0, 0));
  return dt > new Date() ? null : dt;
}

type Row = { row: number; id: string; name: string; at: Date | null };
/** Finds the ID, name and date columns by their headers (or, for the ID, by which column holds 9-digit numbers). */
function readRows(t: { headers: string[]; rows: { row: number; values: Record<string, string> }[] }): { rows: Row[]; cols: { id: string; name: string | null; date: string | null } } {
  const h = t.headers;
  const byName = (re: RegExp) => h.find((x) => re.test(x)) ?? null;
  let idCol = byName(/هوية|ID|id|رقم الهو/);
  if (!idCol) idCol = h.map((c) => ({ c, n: t.rows.filter((r) => /^\d{9}$/.test((r.values[c] ?? '').replace(/\D/g, ''))).length })).sort((a, b) => b.n - a.n)[0]?.c ?? null;
  if (!idCol) throw new HttpError(422, 'لم أجد عمود رقم الهوية في الملف. اجعل عنوانه «رقم الهوية».');
  const nameCol = byName(/الاسم|اسم/);
  const dateCol = byName(/تاريخ/);
  return {
    cols: { id: idCol, name: nameCol, date: dateCol },
    rows: t.rows.map((r) => ({ row: r.row, id: (r.values[idCol!] ?? '').replace(/\D/g, ''), name: nameCol ? r.values[nameCol] ?? '' : '', at: dateCol ? dateOf(r.values[dateCol]) : null, rawDate: dateCol ? r.values[dateCol] ?? '' : '' })).filter((r) => r.id || r.name || r.rawDate).map(({ rawDate: _r, ...x }) => x),
  };
}

async function analyse(user: SessionUser, raw: unknown) {
  const b = body.parse(raw);
  if (!/\.(xlsx|csv)$/i.test(b.fileName)) throw new HttpError(422, 'ارفع ملفًا بصيغة xlsx أو csv.');
  const scoped = await scopedCampIds(user);
  const table = await readTable(Buffer.from(b.data, 'base64'), b.fileName);
  const { rows, cols } = readRows(table);
  if (!rows.length) throw new HttpError(422, 'الملف فارغ.');

  // The project: an existing one inside the user's reach, or a new past one to be created on commit.
  let project: { id: number | null; name: string; unit: string; date: Date | null; stage?: string };
  if ('existingId' in b.project) {
    const p = await prisma.project.findFirst({ where: { id: b.project.existingId, quotas: { some: { campId: { in: scoped } } } }, select: { id: true, name: true, unit: true, startsAt: true } });
    if (!p) throw new HttpError(404, 'المشروع غير موجود أو خارج نطاقك.');
    project = { id: p.id, name: p.name, unit: p.unit, date: p.startsAt };
  } else {
    if (b.project.aidType === 'OTHER' && !b.project.aidLabel?.trim()) throw new HttpError(422, 'اكتب نوع المساعدة (أخرى).');
    project = { id: null, name: b.project.name, unit: b.project.unit, date: new Date(`${b.project.date}T09:00:00Z`) };
  }
  const fallback = b.defaultDate ? new Date(`${b.defaultDate}T09:00:00Z`) : project.date;

  const ids = [...new Set(rows.map((r) => r.id).filter((x) => /^\d{9}$/.test(x)))];
  const [heads, people] = await Promise.all([
    prisma.household.findMany({ where: { AND: [ANY, { headNationalId: { in: ids } }] }, select: { id: true, headNationalId: true } }),
    prisma.person.findMany({ where: { nationalId: { in: ids } }, select: { nationalId: true, householdId: true } }),
  ]);
  const hhOf = new Map<string, number>([...people.map((p) => [p.nationalId!, p.householdId] as [string, number]), ...heads.map((h) => [h.headNationalId, h.id] as [string, number])]);
  const fam = await prisma.household.findMany({ where: { AND: [ANY, { id: { in: [...new Set(hhOf.values())] } }] }, select: { id: true, code: true, headName: true, campId: true, deletedAt: true } });
  const already = project.id ? new Set((await prisma.delivery.findMany({ where: { projectId: project.id, householdId: { in: fam.map((f) => f.id) } }, select: { householdId: true } })).map((d) => d.householdId)) : new Set<number>();
  const pendingNow = project.id ? new Set((await prisma.pendingDelivery.findMany({ where: { projectId: project.id, nationalId: { in: ids } }, select: { nationalId: true } })).map((p) => p.nationalId)) : new Set<string>();

  const seenFam = new Set<number>(), seenId = new Set<string>();
  const out = rows.map((r) => {
    const at = r.at ?? fallback;
    const base = { row: r.row, id: r.id, name: r.name, at, usedDefault: !r.at };
    if (!/^\d{9}$/.test(r.id)) return { ...base, status: 'invalid' as const, why: 'رقم الهوية ليس 9 أرقام' };
    if (!at) return { ...base, status: 'invalid' as const, why: 'لا تاريخ للاستلام (اكتبه في الملف أو في خانة التاريخ الافتراضي)' };
    if (seenId.has(r.id)) return { ...base, status: 'duplicate' as const, why: 'مكرر في الملف' };
    seenId.add(r.id);
    const hid = hhOf.get(r.id);
    if (!hid) return { ...base, status: pendingNow.has(r.id) ? ('pendingKnown' as const) : ('notFound' as const), why: 'الأسرة غير مسجّلة بعد' };
    const f = fam.find((x) => x.id === hid)!;
    if (f.deletedAt) return { ...base, status: 'deleted' as const, why: `أسرة ${f.headName} في المحذوفات`, family: { id: f.id, code: f.code, headName: f.headName } };
    if (!scoped.includes(f.campId)) return { ...base, status: 'outOfScope' as const, why: 'الأسرة في مخيم خارج نطاقك', family: { id: f.id, code: f.code, headName: f.headName } };
    if (already.has(hid) || seenFam.has(hid)) return { ...base, status: 'already' as const, why: already.has(hid) ? 'مسجّل له هذا المشروع من قبل' : 'أسرته مذكورة سابقًا في الملف', family: { id: f.id, code: f.code, headName: f.headName } };
    seenFam.add(hid);
    return { ...base, status: 'ok' as const, why: '', family: { id: f.id, code: f.code, headName: f.headName }, campId: f.campId, householdId: hid };
  });
  return { b, project, scoped, cols, out, fileName: b.fileName };
}

const count = (out: { status: string }[], s: string) => out.filter((o) => o.status === s).length;

historyRouter.post('/preview', big, async (req, res) => {
  const a = await analyse(req.user!, req.body);
  const sample = (s: string) => a.out.filter((o) => o.status === s).slice(0, 60).map((o) => ({ row: o.row, id: o.id, name: o.name, why: o.why, at: o.at, family: 'family' in o ? o.family : undefined }));
  res.json({
    fileName: a.fileName, columns: a.cols, project: { name: a.project.name, unit: a.project.unit, isNew: a.project.id === null }, total: a.out.length,
    summary: { ok: count(a.out, 'ok'), already: count(a.out, 'already'), notFound: count(a.out, 'notFound') + count(a.out, 'pendingKnown'), deleted: count(a.out, 'deleted'), outOfScope: count(a.out, 'outOfScope'), duplicate: count(a.out, 'duplicate'), invalid: count(a.out, 'invalid') },
    samples: { ok: sample('ok'), notFound: [...sample('notFound'), ...sample('pendingKnown')].slice(0, 60), already: sample('already'), deleted: sample('deleted'), outOfScope: sample('outOfScope'), duplicate: sample('duplicate'), invalid: sample('invalid') },
  });
});

historyRouter.post('/commit', big, async (req, res) => {
  const u = req.user!;
  const a = await analyse(u, req.body);
  const okRows = a.out.filter((o): o is typeof o & { status: 'ok'; campId: number; householdId: number } => o.status === 'ok');
  const waiting = a.out.filter((o) => o.status === 'notFound' || o.status === 'pendingKnown');
  if (!okRows.length && !waiting.length) throw new HttpError(422, 'لا يوجد في الملف ما يمكن تسجيله.');

  // A new past project is created already closed; its share per camp is however many recipients it had there.
  let projectId = a.project.id;
  if (!projectId) {
    const pb = a.b.project as Extract<z.infer<typeof projectInput>, { name: string }>;
    if (pb.aidType === 'OTHER' && !pb.aidLabel?.trim()) throw new HttpError(422, 'اكتب نوع المساعدة (أخرى).');
    const camps = [...new Set(okRows.map((r) => r.campId))];
    const org = await prisma.camp.findFirst({ where: { id: camps[0] ?? a.scoped[0] }, select: { orgId: true } });
    const donor = (await prisma.donor.findFirst({ where: { name: pb.donorName } })) ?? (await prisma.donor.create({ data: { name: pb.donorName, kind: 'جهة مانحة', color: '#6D4AE0', funding: 0 } }));
    const dates = a.out.map((o) => o.at).filter((d): d is Date => !!d);
    const p = await prisma.project.create({ data: { name: pb.name, orgId: org!.orgId, donorId: donor.id, aidType: pb.aidType, aidLabel: pb.aidType === 'OTHER' ? pb.aidLabel : null, stage: 'CLOSED', target: okRows.length + waiting.length, unit: pb.unit, budget: 0, startsAt: new Date(Math.min(...dates.map((d) => +d))), endsAt: new Date(Math.max(...dates.map((d) => +d))), rules: [], createdById: u.id, note: 'مساعدة سُلّمت قبل بناء المنصة (مستوردة من كشف ورقي)', publishedAt: new Date() } });
    projectId = p.id;
  }

  // Deliveries, dated as on the paper list.
  const created = await prisma.delivery.createMany({ data: okRows.map((r) => ({ projectId: projectId!, householdId: r.householdId, campId: r.campId, method: 'PAPER' as const, deliveredAt: r.at! })), skipDuplicates: true });
  for (const campId of new Set(okRows.map((r) => r.campId))) {
    const n = await prisma.delivery.count({ where: { projectId, campId } });
    const q = await prisma.projectQuota.findUnique({ where: { projectId_campId: { projectId: projectId!, campId } } });
    if (!q) await prisma.projectQuota.create({ data: { projectId: projectId!, campId, quota: n, accepted: n } });
    else await prisma.projectQuota.update({ where: { id: q.id }, data: { quota: Math.max(q.quota, n) } });
  }
  // Their files show the latest aid, and the vulnerability score follows.
  const latest = new Map<number, Date>();
  for (const r of okRows) if (!latest.get(r.householdId) || r.at! > latest.get(r.householdId)!) latest.set(r.householdId, r.at!);
  for (const [hid, at] of latest) {
    const h = await prisma.household.findUnique({ where: { id: hid }, select: { lastAidAt: true } });
    if (!h?.lastAidAt || h.lastAidAt < at) await prisma.household.update({ where: { id: hid }, data: { lastAidAt: at } });
    await rescore(hid);
  }
  // Nominations of an existing project that has a list: those families are now delivered.
  await prisma.nomination.updateMany({ where: { projectId: projectId!, householdId: { in: okRows.map((r) => r.householdId) }, status: { in: ['NOMINATED', 'APPROVED'] } }, data: { status: 'DELIVERED' } });

  // IDs whose family is not registered yet wait for it.
  const myCamp = a.scoped.length === 1 ? a.scoped[0]! : null;
  for (const w of waiting) {
    await prisma.pendingDelivery.upsert({ where: { projectId_nationalId: { projectId: projectId!, nationalId: w.id } }, update: { receivedAt: w.at!, name: w.name || null }, create: { projectId: projectId!, nationalId: w.id, name: w.name || null, receivedAt: w.at!, campId: myCamp, createdById: u.id } });
  }
  await prisma.auditLog.create({ data: { userId: u.id, action: 'history.import', entity: 'project', entityId: projectId!, data: { file: a.fileName, delivered: created.count, waiting: waiting.length } } });
  for (const campId of new Set(okRows.map((r) => r.campId))) {
    const camp = await prisma.camp.findUnique({ where: { id: campId }, select: { name: true } });
    void notify(await campMonitors(campId), { campId, kind: 'delivery', title: `رُفع كشف مستلمين سابقين إلى ${camp?.name ?? 'المخيم'}`, body: `${okRows.filter((r) => r.campId === campId).length} أسرة سُجّل لها استلام «${a.project.name}» بتاريخه (رفعها ${u.name}).`, link: `/aid-reports/${projectId}/${campId}` });
  }
  res.json({ projectId, delivered: created.count, skippedAlready: count(a.out, 'already'), waiting: waiting.length, deleted: count(a.out, 'deleted'), outOfScope: count(a.out, 'outOfScope'), duplicate: count(a.out, 'duplicate'), invalid: count(a.out, 'invalid') });
});

/** IDs that received aid before the platform but whose family is not registered yet. */
historyRouter.get('/pending', async (req, res) => {
  const scoped = await scopedCampIds(req.user!);
  const rows = await prisma.pendingDelivery.findMany({ where: { OR: [{ campId: { in: scoped } }, { createdById: req.user!.id }] }, orderBy: { createdAt: 'desc' }, take: 2000 });
  const projects = await prisma.project.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.projectId))] } }, select: { id: true, name: true } });
  const list = rows.map((r) => ({ id: r.id, nationalId: r.nationalId, name: r.name, receivedAt: r.receivedAt, project: projects.find((p) => p.id === r.projectId)?.name ?? '', projectId: r.projectId }));
  if (req.query.format === 'xlsx') {
    const wb = newWorkbook();
    addSheet(wb, 'بانتظار التسجيل', [{ header: 'رقم الهوية', key: 'nationalId', width: 14 }, { header: 'الاسم', key: 'name', width: 30 }, { header: 'المساعدة', key: 'project', width: 34 }, { header: 'تاريخ الاستلام', key: 'at', width: 16 }],
      list.map((l) => ({ ...l, at: l.receivedAt.toLocaleDateString('en-GB') })), 'مستلمون سابقون لم تُسجَّل أسرهم بعد');
    await sendWorkbook(res, wb, 'مستلمون-بانتظار-التسجيل.xlsx');
    return;
  }
  res.json({ total: list.length, rows: list });
});

historyRouter.delete('/pending/:id', async (req, res) => {
  const p = await prisma.pendingDelivery.findUnique({ where: { id: Number(req.params.id) } });
  if (!p) throw new HttpError(404, 'غير موجود.');
  if (p.createdById !== req.user!.id && req.user!.role !== 'PLATFORM_ADMIN') throw new HttpError(403, 'يحذف السجل من رفعه أو الأدمن.');
  await prisma.pendingDelivery.delete({ where: { id: p.id } });
  res.json({ ok: true });
});

/** A ready file: ID number, name and date of receipt. */
historyRouter.get('/template.xlsx', async (_req, res) => {
  const wb = newWorkbook();
  addSheet(wb, 'المستلمون', [{ header: 'رقم الهوية', key: 'id', width: 16 }, { header: 'الاسم', key: 'name', width: 32 }, { header: 'تاريخ الاستلام', key: 'date', width: 16 }], [{ id: '900000001', name: 'مثال: أحمد محمد علي حسن', date: '2026-10-15' }], 'مستلمون سابقون — اكتب رقم الهوية (الاسم والتاريخ اختياريان)');
  await sendWorkbook(res, wb, 'قالب-المستلمين-السابقين.xlsx');
});

historyRouter.get('/projects', async (req, res) => {
  const scoped = await scopedCampIds(req.user!);
  const ps = await prisma.project.findMany({ where: { quotas: { some: { campId: { in: scoped } } } }, select: { id: true, name: true, aidType: true, aidLabel: true, stage: true }, orderBy: { id: 'desc' }, take: 120 });
  res.json({ projects: ps.map((p) => ({ id: p.id, name: p.name, aid: aidName(p.aidType, p.aidLabel), stage: p.stage })) });
});
