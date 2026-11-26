import { isLiving, LEVEL_LABEL, levelOf, lifeLabel, maritalLabel, REGISTRY, type RegistryKey } from '@iwaa/shared';
import ExcelJS from 'exceljs';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.ts';
import type { Prisma } from '../generated/prisma/client.ts';
import { allow, campScope, type SessionUser } from '../lib/auth.ts';
import { HttpError } from '../lib/errors.ts';
import { sendWorkbook } from '../services/excel.ts';

/**
 * A camp's data-entry registry: the same people split into the lists aid work runs on (children,
 * elderly, injured, widows, orphans, divorced women…), each with its own Excel sheet named after the camp.
 */
export const registryRouter = Router();
registryRouter.use(allow('data.export'));

const YEAR = new Date().getFullYear();
const KEYS = REGISTRY.map((r) => r.key) as [RegistryKey, ...RegistryKey[]];

const living: Prisma.PersonWhereInput = { lifeStatus: { not: 'متوفى' } };
const personWhere: Record<string, Prisma.PersonWhereInput> = {
  people: {},
  missing: { lifeStatus: { in: ['مفقود', 'أسير'] } },
  children: { birthYear: { gt: YEAR - 18 } },
  infants: { birthYear: { gt: YEAR - 2 } },
  elderly: { birthYear: { lte: YEAR - 60 } },
  injured: { OR: [{ injury: { not: null } }, { disability: { not: null } }] },
  chronic: { chronic: { not: null } },
  widows: { maritalStatus: 'أرمل' },
  orphans: { orphan: true },
  divorced: { sex: 'F', maritalStatus: { in: ['مطلق', 'منفصل'] } },
  pregnant: { pregnant: true },
  nursing: { nursing: true },
};
const householdWhere: Record<string, Prisma.HouseholdWhereInput> = { households: {}, femaleHeaded: { femaleHeaded: true }, incomplete: { incomplete: true } };
// Person lists count the living only, except the list of the missing and detained.
const personFilter = (key: string): Prisma.PersonWhereInput => (key === 'missing' ? personWhere[key]! : { AND: [living, personWhere[key]!] });

type P = Prisma.PersonGetPayload<{ include: { household: { include: { members: true; camp: true } } } }>;
type H = Prisma.HouseholdGetPayload<{ include: { members: true; camp: true } }>;
type Col<T> = { label: string; width: number; get: (r: T) => string | number; center?: boolean };

const sex = (s: string) => (s === 'F' ? 'أنثى' : 'ذكر');
const age = (p: { birthYear: number }) => YEAR - p.birthYear;
const yes = (b: boolean) => (b ? 'نعم' : '');
const P_ = {
  name: { label: 'الاسم الرباعي', width: 30, get: (p: P) => p.name },
  id: { label: 'رقم الهوية', width: 13, get: (p: P) => p.nationalId ?? '—', center: true },
  sex: { label: 'الجنس', width: 8, get: (p: P) => sex(p.sex), center: true },
  age: { label: 'العمر', width: 7, get: (p: P) => age(p), center: true },
  by: { label: 'تاريخ الميلاد', width: 12, get: (p: P) => (p.birthDate ? p.birthDate.toISOString().slice(0, 10) : String(p.birthYear)), center: true },
  life: { label: 'الحالة الحياتية', width: 12, get: (p: P) => lifeLabel(p.lifeStatus, p.sex), center: true },
  rel: { label: 'صلة القرابة', width: 13, get: (p: P) => p.relation },
  marital: { label: 'الحالة الاجتماعية', width: 14, get: (p: P) => maritalLabel(p.maritalStatus, p.sex) },
  injury: { label: 'الإصابة', width: 16, get: (p: P) => p.injury ?? '' },
  disability: { label: 'الإعاقة', width: 15, get: (p: P) => p.disability ?? '' },
  chronic: { label: 'المرض المزمن', width: 13, get: (p: P) => p.chronic ?? '' },
  pregnant: { label: 'حامل', width: 7, get: (p: P) => yes(p.pregnant), center: true },
  nursing: { label: 'مرضعة', width: 7, get: (p: P) => yes(p.nursing), center: true },
  orphan: { label: 'يتيم', width: 7, get: (p: P) => yes(p.orphan), center: true },
  head: { label: 'رب الأسرة / ولي الأمر', width: 28, get: (p: P) => p.household.headName },
  phone: { label: 'جوال الأسرة', width: 13, get: (p: P) => p.household.phone, center: true },
  code: { label: 'رمز الأسرة', width: 11, get: (p: P) => p.household.code, center: true },
  unit: { label: 'الخيمة / الغرفة', width: 13, get: (p: P) => p.household.shelterUnit ?? '' },
  kids: { label: 'أطفال الأسرة', width: 11, get: (p: P) => p.household.members.filter(isLiving).filter((m) => age(m) < 18).length, center: true },
  size: { label: 'أفراد الأسرة', width: 10, get: (p: P) => p.household.size, center: true },
} satisfies Record<string, Col<P>>;
const H_ = {
  code: { label: 'رمز الأسرة', width: 11, get: (h: H) => h.code, center: true },
  head: { label: 'رب الأسرة', width: 28, get: (h: H) => h.headName },
  id: { label: 'رقم الهوية', width: 13, get: (h: H) => h.headNationalId, center: true },
  marital: { label: 'الحالة الاجتماعية', width: 13, get: (h: H) => { const m = h.members.find((x) => x.relation === 'رب الأسرة'); return maritalLabel(m?.maritalStatus, m?.sex ?? 'M'); } },
  phone: { label: 'الجوال', width: 13, get: (h: H) => h.phone, center: true },
  unit: { label: 'الخيمة / الغرفة', width: 13, get: (h: H) => h.shelterUnit ?? '' },
  size: { label: 'الأفراد', width: 8, get: (h: H) => h.size, center: true },
  males: { label: 'ذكور', width: 7, get: (h: H) => h.members.filter(isLiving).filter((m) => m.sex === 'M').length, center: true },
  females: { label: 'إناث', width: 7, get: (h: H) => h.members.filter(isLiving).filter((m) => m.sex === 'F').length, center: true },
  kids: { label: 'أطفال', width: 7, get: (h: H) => h.members.filter(isLiving).filter((m) => age(m) < 18).length, center: true },
  elderly: { label: 'كبار سن', width: 8, get: (h: H) => h.members.filter(isLiving).filter((m) => age(m) >= 60).length, center: true },
  injured: { label: 'إصابات/إعاقات', width: 12, get: (h: H) => h.members.filter(isLiving).filter((m) => m.injury || m.disability).length, center: true },
  orphans: { label: 'أيتام', width: 7, get: (h: H) => h.members.filter(isLiving).filter((m) => m.orphan).length, center: true },
  fh: { label: 'تعيلها امرأة', width: 10, get: (h: H) => yes(h.femaleHeaded), center: true },
  income: { label: 'بلا دخل', width: 8, get: (h: H) => yes(h.noIncome), center: true },
  origin: { label: 'السكن الأصلي', width: 13, get: (h: H) => h.origin },
  score: { label: 'الهشاشة', width: 9, get: (h: H) => `${LEVEL_LABEL[levelOf(h.vulnerability)]} ${h.vulnerability}`, center: true },
  alt: { label: 'جوال بديل', width: 13, get: (h: H) => h.altPhone ?? '', center: true },
  missing: { label: 'البيانات الناقصة', width: 40, get: (h: H) => (Array.isArray(h.missing) ? (h.missing as string[]).join('، ') : '') },
  ver: { label: 'التحقق', width: 11, get: (h: H) => ({ VERIFIED: 'متحقق', PENDING: 'قيد المراجعة', REJECTED: 'مرفوض' })[h.verification], center: true },
} satisfies Record<string, Col<H>>;

/** Which columns each list shows, in order (the Excel sheet uses the same ones). */
const COLUMNS: Record<RegistryKey, Col<P>[] | Col<H>[]> = {
  households: [H_.code, H_.head, H_.id, H_.phone, H_.alt, H_.unit, H_.size, H_.males, H_.females, H_.kids, H_.elderly, H_.injured, H_.orphans, H_.fh, H_.income, H_.origin, H_.score, H_.ver],
  femaleHeaded: [H_.code, H_.head, H_.id, H_.marital, H_.phone, H_.unit, H_.size, H_.kids, H_.orphans, H_.income, H_.score],
  people: [P_.name, P_.id, P_.sex, P_.by, P_.age, P_.rel, P_.marital, P_.injury, P_.disability, P_.chronic, P_.code, P_.head, P_.unit],
  missing: [P_.name, P_.id, P_.sex, P_.age, P_.life, P_.rel, P_.head, P_.phone, P_.unit, P_.code],
  incomplete: [H_.code, H_.head, H_.id, H_.phone, H_.unit, H_.size, H_.missing, H_.ver],
  children: [P_.name, P_.sex, P_.age, P_.by, P_.orphan, P_.disability, P_.injury, P_.head, P_.phone, P_.unit, P_.code],
  infants: [P_.name, P_.sex, P_.by, P_.head, P_.phone, P_.unit, P_.size, P_.code],
  elderly: [P_.name, P_.id, P_.sex, P_.age, P_.marital, P_.chronic, P_.disability, P_.head, P_.phone, P_.unit, P_.code],
  injured: [P_.name, P_.id, P_.sex, P_.age, P_.injury, P_.disability, P_.chronic, P_.head, P_.phone, P_.unit, P_.code],
  chronic: [P_.name, P_.id, P_.sex, P_.age, P_.chronic, P_.disability, P_.head, P_.phone, P_.unit, P_.code],
  widows: [P_.name, P_.id, P_.sex, P_.age, P_.rel, P_.kids, P_.size, P_.phone, P_.unit, P_.code],
  orphans: [P_.name, P_.sex, P_.age, P_.by, P_.head, P_.rel, P_.phone, P_.unit, P_.code],
  divorced: [P_.name, P_.id, P_.age, P_.marital, P_.rel, P_.kids, P_.phone, P_.unit, P_.code],
  pregnant: [P_.name, P_.id, P_.age, P_.head, P_.phone, P_.unit, P_.code],
  nursing: [P_.name, P_.id, P_.age, P_.head, P_.phone, P_.unit, P_.code],
};

/** The camp the request is about: data entry and camp staff always their own; admins pick one (or all). */
async function campFor(user: SessionUser, raw: unknown) {
  const { camp } = z.object({ camp: z.coerce.number().optional() }).parse(raw);
  const camps = await prisma.camp.findMany({ where: campScope(user), include: { org: true, region: true }, orderBy: { id: 'asc' } });
  if (!camps.length) throw new HttpError(403, 'لا يوجد مخيم ضمن نطاقك.');
  const one = camps.length === 1 ? camps[0]! : camp ? camps.find((c) => c.id === camp) : null;
  if (camp && !one) throw new HttpError(403, 'هذا المخيم خارج نطاق صلاحياتك.');
  return { one, ids: one ? [one.id] : camps.map((c) => c.id), camps };
}

async function counts(ids: number[]) {
  const entries = await Promise.all(REGISTRY.map(async (r) => [r.key, r.level === 'person'
    ? await prisma.person.count({ where: { ...personFilter(r.key), household: { campId: { in: ids } } } })
    : await prisma.household.count({ where: { ...householdWhere[r.key], campId: { in: ids } } })] as const));
  return Object.fromEntries(entries) as Record<RegistryKey, number>;
}

async function rows(key: RegistryKey, ids: number[], q?: string, page?: number) {
  const def = REGISTRY.find((r) => r.key === key)!;
  const take = page ? 25 : 50000, skip = page ? (page - 1) * 25 : 0;
  if (def.level === 'person') {
    const where: Prisma.PersonWhereInput = { ...personFilter(key), household: { campId: { in: ids } }, ...(q ? { OR: [{ name: { contains: q } }, { nationalId: { startsWith: q } }, { household: { code: { contains: q.toUpperCase() } } }, { household: { headName: { contains: q } } }] } : {}) };
    const [total, list] = await Promise.all([prisma.person.count({ where }), prisma.person.findMany({ where, include: { household: { include: { members: true, camp: true } } }, orderBy: [{ household: { shelterUnit: 'asc' } }, { householdId: 'asc' }, { birthYear: 'asc' }], take, skip })]);
    return { total, list: list as unknown[], cols: COLUMNS[key] as Col<unknown>[] };
  }
  const where: Prisma.HouseholdWhereInput = { ...householdWhere[key], campId: { in: ids }, ...(q ? { OR: [{ headName: { contains: q } }, { headNationalId: { startsWith: q } }, { code: { contains: q.toUpperCase() } }] } : {}) };
  const [total, list] = await Promise.all([prisma.household.count({ where }), prisma.household.findMany({ where, include: { members: true, camp: true }, orderBy: [{ shelterUnit: 'asc' }, { id: 'asc' }], take, skip })]);
  return { total, list: list as unknown[], cols: COLUMNS[key] as Col<unknown>[] };
}

registryRouter.get('/', async (req, res) => {
  const { one, ids, camps } = await campFor(req.user!, req.query);
  res.json({ camp: one && { id: one.id, name: one.name, org: one.org.name, region: `${one.region.name}، ${one.region.governorate}` }, camps: camps.map((c) => ({ id: c.id, name: c.name })), counts: await counts(ids) });
});

registryRouter.get('/:key', async (req, res) => {
  const key = z.enum(KEYS).parse(req.params.key);
  const { q, page } = z.object({ q: z.string().trim().max(60).optional(), page: z.coerce.number().int().min(1).default(1) }).parse(req.query);
  const { ids } = await campFor(req.user!, req.query);
  const r = await rows(key, ids, q, page);
  res.json({
    total: r.total, page, pages: Math.max(1, Math.ceil(r.total / 25)),
    columns: r.cols.map((c) => ({ label: c.label, center: !!c.center })),
    rows: r.list.map((x) => { const o = x as { id: number; householdId?: number }; return { id: o.id, householdId: o.householdId ?? o.id, cells: r.cols.map((c) => c.get(x)) }; }),
  });
});

const BRAND = 'FF08463A', BRAND2 = 'FF0E6B55', SOFT = 'FFE6F4EE', ZEBRA = 'FFF5F9F7', LINE = 'FFD5E1DB';
const thin = { style: 'thin' as const, color: { argb: LINE } };

/** One printable, branded sheet: title band, camp details, numbered table, totals and print setup. */
function sheet(wb: ExcelJS.Workbook, key: RegistryKey, campName: string, details: string, cols: Col<unknown>[], list: unknown[]) {
  const def = REGISTRY.find((r) => r.key === key)!;
  const ws = wb.addWorksheet(def.label, {
    views: [{ rightToLeft: true, state: 'frozen', ySplit: 5 }],
    pageSetup: { orientation: 'landscape', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0, horizontalCentered: true, margins: { left: 0.3, right: 0.3, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 }, printTitlesRow: '5:5' },
    headerFooter: { oddFooter: `&R&8إيواء · ${campName} · كشف ${def.label}&L&8صفحة &P من &N` },
  });
  const n = cols.length + 1;
  ws.mergeCells(1, 1, 1, n);
  Object.assign(ws.getCell(1, 1), { value: 'إيواء · منصة إدارة الإيواء والإغاثة' });
  ws.getCell(1, 1).font = { size: 9, color: { argb: BRAND2 }, bold: true };
  ws.mergeCells(2, 1, 2, n);
  const title = ws.getCell(2, 1);
  title.value = `كشف ${def.label} — ${campName}`;
  title.font = { size: 18, bold: true, color: { argb: 'FFFFFFFF' } };
  title.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: BRAND } };
  title.alignment = { horizontal: 'center', vertical: 'middle' };
  ws.getRow(2).height = 38;
  ws.mergeCells(3, 1, 3, n);
  const info = ws.getCell(3, 1);
  info.value = `${details} · العدد: ${list.length.toLocaleString('en-US')} · ${def.hint} · تاريخ الإصدار: ${new Date().toISOString().slice(0, 10)}`;
  info.font = { size: 10.5, color: { argb: BRAND }, bold: true };
  info.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: SOFT } };
  info.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
  ws.getRow(3).height = 24;
  ws.getRow(4).height = 6;
  const head = ws.getRow(5);
  ['م', ...cols.map((c) => c.label)].forEach((label, i) => {
    const cell = head.getCell(i + 1);
    cell.value = label;
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: BRAND2 } };
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    cell.border = { top: thin, bottom: thin, left: thin, right: thin };
  });
  head.height = 30;
  ws.getColumn(1).width = 6;
  cols.forEach((c, i) => { ws.getColumn(i + 2).width = c.width; });
  list.forEach((x, ri) => {
    const row = ws.addRow([ri + 1, ...cols.map((c) => c.get(x))]);
    row.height = 20;
    row.eachCell({ includeEmpty: true }, (cell, ci) => {
      cell.border = { top: thin, bottom: thin, left: thin, right: thin };
      cell.alignment = { horizontal: ci === 1 || cols[ci - 2]?.center ? 'center' : 'right', vertical: 'middle' };
      if (ri % 2) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: ZEBRA } };
    });
    row.getCell(1).font = { color: { argb: 'FF64748B' }, size: 9 };
  });
  const total = ws.addRow([`المجموع: ${list.length.toLocaleString('en-US')}`]);
  ws.mergeCells(total.number, 1, total.number, n);
  total.getCell(1).font = { bold: true, color: { argb: BRAND } };
  total.getCell(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: SOFT } };
  total.getCell(1).alignment = { horizontal: 'center' };
  ws.autoFilter = { from: { row: 5, column: 1 }, to: { row: 5, column: n } };
  return ws;
}

registryRouter.get('/:key/export', async (req, res) => {
  const key = z.enum([...KEYS, 'all']).parse(req.params.key);
  const { one, ids } = await campFor(req.user!, req.query);
  const campName = one?.name ?? 'كل المخيمات';
  const details = one ? `${one.org.name} · ${one.region.name}، ${one.region.governorate}` : 'كل المخيمات ضمن النطاق';
  const wb = new ExcelJS.Workbook();
  wb.creator = 'إيواء';
  for (const k of key === 'all' ? KEYS : [key]) { const r = await rows(k, ids); sheet(wb, k, campName, details, r.cols, r.list); }
  await prisma.auditLog.create({ data: { userId: req.user!.id, action: 'export.registry', entity: 'camp', entityId: one?.id ?? null, data: { list: key } } });
  const label = key === 'all' ? 'كل-الكشوف' : `كشف-${REGISTRY.find((r) => r.key === key)!.label}`;
  await sendWorkbook(res, wb, `${label}-${campName}-${new Date().toISOString().slice(0, 10)}.xlsx`.replace(/\s+/g, '-'));
});
