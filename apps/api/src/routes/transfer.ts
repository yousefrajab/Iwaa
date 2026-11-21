import { householdSchema, LEVEL_LABEL, levelOf, ORIGINS, RELATIONS, type HouseholdInput } from '@iwaa/shared';
import express, { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.ts';
import type { Prisma } from '../generated/prisma/client.ts';
import { allow, campScope, scopedCampIds, type SessionUser } from '../lib/auth.ts';
import { HttpError } from '../lib/errors.ts';
import { addSheet, newWorkbook, readTable, sendCsv, sendWorkbook, type Col } from '../services/excel.ts';
import { saveHousehold } from '../services/households.ts';

/** Excel import of households and every export (households, members, camps, deliveries). */
export const transferRouter = Router();

// One row per person. Household details are read from the head's row ("صلة القرابة" = رب الأسرة).
const C = {
  headId: 'رقم هوية رب الأسرة', name: 'الاسم الرباعي', relation: 'صلة القرابة', sex: 'الجنس', birthYear: 'سنة الميلاد',
  phone: 'رقم الجوال', camp: 'المخيم', shelter: 'رقم الخيمة أو الغرفة', origin: 'السكن الأصلي', displacedOn: 'تاريخ النزوح',
  noIncome: 'بلا دخل', disability: 'إعاقة', chronic: 'مرض مزمن', pregnant: 'حامل', orphan: 'يتيم',
} as const;
const HEADERS = Object.values(C);
const yes = (v: string) => /^(نعم|yes|1|true|✓)$/i.test(v.trim());
const sexOf = (v: string) => (/^(ذكر|م|m|male)$/i.test(v.trim()) ? 'M' : /^(أنثى|انثى|ث|f|female)$/i.test(v.trim()) ? 'F' : v);

transferRouter.get('/import/template.xlsx', allow('households.import'), async (req, res) => {
  const camps = await prisma.camp.findMany({ where: campScope(req.user!), select: { name: true }, orderBy: { name: 'asc' } });
  const wb = newWorkbook();
  const cols: Col[] = HEADERS.map((h) => ({ header: h, key: h, width: h === C.name ? 30 : 16 }));
  const c0 = camps[0]?.name ?? 'مخيم السلام';
  const ex = [
    { [C.headId]: '412345678', [C.name]: 'محمد خالد سليم النجار', [C.relation]: 'رب الأسرة', [C.sex]: 'ذكر', [C.birthYear]: 1984, [C.phone]: '0599123456', [C.camp]: c0, [C.shelter]: 'خيمة أ-12', [C.origin]: 'شمال غزة', [C.displacedOn]: '2024-10-15', [C.noIncome]: 'نعم' },
    { [C.headId]: '412345678', [C.name]: 'هدى سعيد عيسى النجار', [C.relation]: 'زوجة', [C.sex]: 'أنثى', [C.birthYear]: 1988, [C.pregnant]: 'نعم' },
    { [C.headId]: '412345678', [C.name]: 'آدم محمد خالد النجار', [C.relation]: 'ابن', [C.sex]: 'ذكر', [C.birthYear]: 2021, [C.disability]: 'إعاقة حركية' },
    { [C.headId]: '987654321', [C.name]: 'سعاد جمال فايز الحلو', [C.relation]: 'رب الأسرة', [C.sex]: 'أنثى', [C.birthYear]: 1975, [C.phone]: '0567654321', [C.camp]: c0, [C.shelter]: 'خيمة ب-40', [C.origin]: 'رفح', [C.displacedOn]: '2024-05-08', [C.noIncome]: 'نعم', [C.chronic]: 'سكري' },
    { [C.headId]: '987654321', [C.name]: 'لين سعاد جمال الحلو', [C.relation]: 'ابنة', [C.sex]: 'أنثى', [C.birthYear]: 2015, [C.orphan]: 'نعم' },
  ];
  const ws = addSheet(wb, 'الأسر والأفراد', cols, ex);
  // Drop-down lists so the file is filled the same way every time.
  const lists = wb.addWorksheet('القوائم', { state: 'veryHidden' });
  camps.forEach((c, i) => { lists.getCell(i + 1, 1).value = c.name; });
  RELATIONS.forEach((r, i) => { lists.getCell(i + 1, 2).value = r; });
  ORIGINS.forEach((o, i) => { lists.getCell(i + 1, 3).value = o; });
  const col = (h: string) => HEADERS.indexOf(h as (typeof HEADERS)[number]) + 1;
  for (let r = 2; r <= 3000; r++) {
    ws.getCell(r, col(C.camp)).dataValidation = { type: 'list', allowBlank: true, formulae: [`القوائم!$A$1:$A$${Math.max(1, camps.length)}`] };
    ws.getCell(r, col(C.relation)).dataValidation = { type: 'list', allowBlank: true, formulae: [`القوائم!$B$1:$B$${RELATIONS.length}`] };
    ws.getCell(r, col(C.origin)).dataValidation = { type: 'list', allowBlank: true, formulae: [`القوائم!$C$1:$C$${ORIGINS.length}`] };
    ws.getCell(r, col(C.sex)).dataValidation = { type: 'list', allowBlank: true, formulae: ['"ذكر,أنثى"'] };
    for (const h of [C.noIncome, C.pregnant, C.orphan]) ws.getCell(r, col(h)).dataValidation = { type: 'list', allowBlank: true, formulae: ['"نعم,لا"'] };
  }
  const help = addSheet(wb, 'التعليمات', [{ header: 'كيف تعبّئ الملف', key: 't', width: 110 }], [
    { t: 'صف واحد لكل فرد. اكتب رقم هوية رب الأسرة نفسه في كل صفوف أفراد الأسرة الواحدة.' },
    { t: 'بيانات الأسرة (الجوال، المخيم، الخيمة، السكن الأصلي، تاريخ النزوح، بلا دخل) تُقرأ من صف رب الأسرة فقط.' },
    { t: 'الجنس: ذكر أو أنثى. الأعمدة نعم/لا: حامل، يتيم، بلا دخل. الإعاقة والمرض المزمن: اكتب النوع أو اتركه فارغًا.' },
    { t: 'تاريخ النزوح بصيغة 2024-10-15. رقم الجوال بصيغة 0599123456. رقم الهوية 9 أرقام.' },
    { t: 'احذف صفوف المثال قبل الرفع. يُفحص الملف أولًا وتظهر الأخطاء قبل حفظ أي شيء.' },
  ]);
  help.getColumn(1).alignment = { wrapText: true, horizontal: 'right' };
  await sendWorkbook(res, wb, 'قالب-استيراد-الأسر.xlsx');
});

type Checked = { headId: string; rows: number[]; headName: string; members: number; camp: string; status: 'new' | 'exists' | 'invalid'; errors: string[]; input?: HouseholdInput; existingId?: number };

async function check(user: SessionUser, body: unknown) {
  const { fileName, data } = z.object({ fileName: z.string().max(200), data: z.string().max(20_000_000) }).parse(body);
  if (!/\.(xlsx|csv)$/i.test(fileName)) throw new HttpError(422, 'ارفع ملفًا بصيغة xlsx أو csv.');
  const table = await readTable(Buffer.from(data, 'base64'), fileName);
  const missing = [C.headId, C.name, C.relation, C.sex, C.birthYear].filter((h) => !table.headers.includes(h));
  if (missing.length) throw new HttpError(422, `الأعمدة التالية غير موجودة في الملف: ${missing.join('، ')}. نزّل القالب واستخدم عناوينه نفسها.`);
  if (table.rows.length > 20000) throw new HttpError(422, 'الملف أكبر من 20,000 صف. قسّمه على أكثر من ملف.');
  const camps = await prisma.camp.findMany({ where: campScope(user), select: { id: true, name: true } });
  const groups = new Map<string, typeof table.rows>();
  for (const r of table.rows) { const k = r.values[C.headId] ?? ''; groups.set(k, [...(groups.get(k) ?? []), r]); }
  const existing = new Map((await prisma.household.findMany({ where: { headNationalId: { in: [...groups.keys()] } }, select: { id: true, headNationalId: true, campId: true } })).map((h) => [h.headNationalId, h]));
  const scoped = new Set(camps.map((c) => c.id));
  const out: Checked[] = [];
  for (const [headId, rows] of groups) {
    const head = rows.find((r) => r.values[C.relation] === 'رب الأسرة');
    const errors: string[] = [];
    if (!/^\d{9}$/.test(headId)) errors.push(`الصف ${rows[0]!.row}: رقم هوية رب الأسرة «${headId || 'فارغ'}» يجب أن يكون 9 أرقام.`);
    if (!head) errors.push(`الصفوف ${rows.map((r) => r.row).join('، ')}: لا يوجد صف «رب الأسرة» لهذه الأسرة.`);
    const hv = head?.values ?? {};
    const camp = camps.find((c) => c.name === hv[C.camp]?.trim());
    if (head && !camp) errors.push(`الصف ${head.row}: المخيم «${hv[C.camp] || 'فارغ'}» غير موجود أو خارج نطاقك.`);
    const input: HouseholdInput = {
      campId: camp?.id ?? 0, headName: hv[C.name] ?? '', headNationalId: headId, phone: (hv[C.phone] ?? '').replace(/\D/g, '').replace(/^5/, '05'),
      femaleHeaded: sexOf(hv[C.sex] ?? '') === 'F', noIncome: hv[C.noIncome] ? yes(hv[C.noIncome]) : true, origin: hv[C.origin] ?? '',
      displacedOn: hv[C.displacedOn] ?? '', shelterUnit: hv[C.shelter] ?? '',
      members: rows.map((r) => ({ name: r.values[C.name] ?? '', sex: sexOf(r.values[C.sex] ?? '') as 'M', birthYear: Number(r.values[C.birthYear]), relation: r.values[C.relation] ?? '', disability: r.values[C.disability] || null, chronic: r.values[C.chronic] || null, pregnant: yes(r.values[C.pregnant] ?? ''), orphan: yes(r.values[C.orphan] ?? '') })),
    };
    if (head && camp) {
      const v = householdSchema.safeParse(input);
      if (!v.success) for (const i of v.error.issues.slice(0, 4)) {
        const row = i.path[0] === 'members' ? rows[Number(i.path[1])]?.row : head.row;
        errors.push(`الصف ${row}: ${i.message}`);
      }
    }
    const ex = existing.get(headId);
    if (ex && !scoped.has(ex.campId)) errors.push(`رقم الهوية ${headId} مسجّل في مخيم خارج نطاقك.`);
    out.push({ headId, rows: rows.map((r) => r.row), headName: hv[C.name] ?? rows[0]!.values[C.name] ?? '', members: rows.length, camp: camp?.name ?? hv[C.camp] ?? '', status: errors.length ? 'invalid' : ex ? 'exists' : 'new', errors, input, existingId: ex?.id });
  }
  return { fileName, rows: table.rows.length, households: out };
}

const big = express.json({ limit: '30mb' });

transferRouter.post('/import/preview', big, allow('households.import'), async (req, res) => {
  const r = await check(req.user!, req.body);
  res.json({
    fileName: r.fileName, rows: r.rows,
    summary: { total: r.households.length, new: r.households.filter((h) => h.status === 'new').length, exists: r.households.filter((h) => h.status === 'exists').length, invalid: r.households.filter((h) => h.status === 'invalid').length, people: r.households.filter((h) => h.status !== 'invalid').reduce((a, h) => a + h.members, 0) },
    households: r.households.slice(0, 500).map(({ input: _i, existingId: _e, ...h }) => h),
  });
});

transferRouter.post('/import/commit', big, allow('households.import'), async (req, res) => {
  const { mode } = z.object({ mode: z.enum(['skip', 'update']).default('skip') }).parse(req.body);
  const r = await check(req.user!, req.body);
  let created = 0, updated = 0, skipped = 0;
  const failed: string[] = [];
  for (const h of r.households) {
    if (h.status === 'invalid' || !h.input) { skipped++; continue; }
    if (h.status === 'exists' && mode === 'skip') { skipped++; continue; }
    try {
      await saveHousehold(req.user!, h.input, h.status === 'exists' ? h.existingId : undefined, 'import');
      if (h.status === 'exists') updated++; else created++;
    } catch (e) { failed.push(`${h.headName} (${h.headId}): ${(e as Error).message}`); }
  }
  await prisma.auditLog.create({ data: { userId: req.user!.id, action: 'import.households', entity: 'file', data: { fileName: r.fileName, created, updated, skipped, failed: failed.length } } });
  res.json({ created, updated, skipped, failed });
});

// ───────── Exports ─────────

async function householdWhere(req: express.Request): Promise<Prisma.HouseholdWhereInput> {
  const q = z.object({ camp: z.coerce.number().optional(), level: z.enum(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW']).optional(), verification: z.enum(['PENDING', 'VERIFIED']).optional() }).parse(req.query);
  const camps = await scopedCampIds(req.user!);
  const ranges = { CRITICAL: [70, 100], HIGH: [50, 69], MEDIUM: [30, 49], LOW: [0, 29] } as const;
  return { campId: { in: q.camp && camps.includes(q.camp) ? [q.camp] : camps }, ...(q.level ? { vulnerability: { gte: ranges[q.level][0], lte: ranges[q.level][1] } } : {}), ...(q.verification ? { verification: q.verification } : {}) };
}
const VER = { VERIFIED: 'متحقق', PENDING: 'قيد المراجعة', REJECTED: 'مرفوض' } as const;
const stamp = () => new Date().toISOString().slice(0, 10);

transferRouter.get('/export/households', allow('data.export'), async (req, res) => {
  const where = await householdWhere(req);
  const year = new Date().getFullYear();
  const hh = await prisma.household.findMany({ where, include: { camp: { include: { org: true } }, members: true }, orderBy: [{ campId: 'asc' }, { vulnerability: 'desc' }], take: 50000 });
  const cols: Col[] = [
    { header: 'رمز الأسرة', key: 'code', width: 12 }, { header: 'رب الأسرة', key: 'head', width: 28 }, { header: 'رقم الهوية', key: 'nid', width: 13 }, { header: 'الجوال', key: 'phone', width: 13 },
    { header: 'المخيم', key: 'camp', width: 20 }, { header: 'المؤسسة', key: 'org', width: 22 }, { header: 'الخيمة/الغرفة', key: 'unit' }, { header: 'عدد الأفراد', key: 'size' },
    { header: 'أطفال دون 18', key: 'kids' }, { header: 'كبار سن 60+', key: 'old' }, { header: 'ذوو إعاقة', key: 'dis' }, { header: 'أمراض مزمنة', key: 'chr' },
    { header: 'تعيلها امرأة', key: 'fh' }, { header: 'بلا دخل', key: 'ni' }, { header: 'مؤشر الهشاشة', key: 'score' }, { header: 'مستوى الهشاشة', key: 'level' },
    { header: 'آخر مساعدة', key: 'last', width: 13, numFmt: 'yyyy-mm-dd' }, { header: 'السكن الأصلي', key: 'origin' }, { header: 'تاريخ النزوح', key: 'disp', width: 13, numFmt: 'yyyy-mm-dd' }, { header: 'التحقق', key: 'ver' },
  ];
  const rows = hh.map((h) => ({
    code: h.code, head: h.headName, nid: h.headNationalId, phone: h.phone, camp: h.camp.name, org: h.camp.org.name, unit: h.shelterUnit, size: h.size,
    kids: h.members.filter((m) => year - m.birthYear < 18).length, old: h.members.filter((m) => year - m.birthYear >= 60).length, dis: h.members.filter((m) => m.disability).length, chr: h.members.filter((m) => m.chronic).length,
    fh: h.femaleHeaded ? 'نعم' : 'لا', ni: h.noIncome ? 'نعم' : 'لا', score: h.vulnerability, level: LEVEL_LABEL[levelOf(h.vulnerability)], last: h.lastAidAt ?? '', origin: h.origin, disp: h.displacedOn, ver: VER[h.verification],
  }));
  if (req.query.format === 'csv') return sendCsv(res, cols, rows, `الأسر-${stamp()}.csv`);
  const wb = newWorkbook();
  addSheet(wb, 'الأسر', cols, rows, `كشف الأسر · ${rows.length.toLocaleString('en-US')} أسرة · ${stamp()}`);
  addSheet(wb, 'الأفراد', [
    { header: 'رمز الأسرة', key: 'code', width: 12 }, { header: 'الاسم', key: 'name', width: 28 }, { header: 'صلة القرابة', key: 'rel', width: 14 }, { header: 'الجنس', key: 'sex' },
    { header: 'سنة الميلاد', key: 'by' }, { header: 'العمر', key: 'age' }, { header: 'إعاقة', key: 'dis', width: 14 }, { header: 'مرض مزمن', key: 'chr' }, { header: 'حامل', key: 'preg' }, { header: 'يتيم', key: 'orph' }, { header: 'المخيم', key: 'camp', width: 20 },
  ], hh.flatMap((h) => h.members.map((m) => ({ code: h.code, name: m.name, rel: m.relation, sex: m.sex === 'F' ? 'أنثى' : 'ذكر', by: m.birthYear, age: year - m.birthYear, dis: m.disability ?? '', chr: m.chronic ?? '', preg: m.pregnant ? 'نعم' : '', orph: m.orphan ? 'نعم' : '', camp: h.camp.name }))));
  await prisma.auditLog.create({ data: { userId: req.user!.id, action: 'export.households', entity: 'file', data: { rows: rows.length } } });
  await sendWorkbook(res, wb, `الأسر-${stamp()}.xlsx`);
});

transferRouter.get('/export/deliveries', allow('data.export'), async (req, res) => {
  const q = z.object({ project: z.coerce.number().optional(), from: z.coerce.date().optional(), to: z.coerce.date().optional() }).parse(req.query);
  const camps = await scopedCampIds(req.user!);
  const ds = await prisma.delivery.findMany({
    where: { campId: { in: camps }, ...(q.project ? { projectId: q.project } : {}), deliveredAt: { gte: q.from ?? new Date(Date.now() - 90 * 86400000), lte: q.to ?? new Date() } },
    include: { household: true, camp: true, project: { include: { donor: true } }, agent: true }, orderBy: { deliveredAt: 'desc' }, take: 100000,
  });
  const METHOD = { QR: 'مسح QR', SMS: 'رمز SMS', SIGNATURE: 'توقيع' } as const;
  const cols: Col[] = [{ header: 'رقم العملية', key: 'id', width: 11 }, { header: 'التاريخ', key: 'at', width: 18, numFmt: 'yyyy-mm-dd hh:mm' }, { header: 'المشروع', key: 'project', width: 30 }, { header: 'الممول', key: 'donor', width: 22 }, { header: 'رمز الأسرة', key: 'code', width: 12 }, { header: 'رب الأسرة', key: 'head', width: 28 }, { header: 'الأفراد', key: 'size' }, { header: 'المخيم', key: 'camp', width: 20 }, { header: 'الإثبات', key: 'method' }, { header: 'المندوب', key: 'agent', width: 18 }];
  const rows = ds.map((d) => ({ id: `TX-${d.id}`, at: d.deliveredAt, project: d.project.name, donor: d.project.donor.name, code: d.household.code, head: d.household.headName, size: d.household.size, camp: d.camp.name, method: METHOD[d.method], agent: d.agent?.name ?? 'النظام' }));
  if (req.query.format === 'csv') return sendCsv(res, cols, rows, `التسليمات-${stamp()}.csv`);
  const wb = newWorkbook();
  addSheet(wb, 'التسليمات', cols, rows, `سجل التسليمات · ${rows.length.toLocaleString('en-US')} عملية · ${stamp()}`);
  await sendWorkbook(res, wb, `التسليمات-${stamp()}.xlsx`);
});

transferRouter.get('/export/camps', allow('data.export'), async (req, res) => {
  const camps = await prisma.camp.findMany({ where: campScope(req.user!), include: { org: true, region: true }, orderBy: { id: 'asc' } });
  const { campStats } = await import('../services/stats.ts');
  const st = await campStats(camps.map((c) => c.id));
  const rows = camps.map((c) => { const s = st.get(c.id)!; return { name: c.name, org: c.org.name, region: `${c.region.name}، ${c.region.governorate}`, cap: c.capacity, hh: s.households, persons: s.persons, occ: Math.round((s.persons / c.capacity) * 100) / 100, sqm: Math.round((c.areaSqm / Math.max(1, s.persons)) * 10) / 10, tap: Math.round(s.persons / c.waterPoints), lat: Math.round(s.persons / c.latrines), crit: s.critical, month: s.deliveredMonth }; });
  const cols: Col[] = [{ header: 'الموقع', key: 'name', width: 22 }, { header: 'المؤسسة', key: 'org', width: 22 }, { header: 'المنطقة', key: 'region', width: 22 }, { header: 'السعة', key: 'cap' }, { header: 'الأسر', key: 'hh' }, { header: 'الأفراد', key: 'persons' }, { header: 'الإشغال', key: 'occ', numFmt: '0%' }, { header: 'م² للفرد', key: 'sqm' }, { header: 'فرد لكل حنفية', key: 'tap' }, { header: 'فرد لكل مرحاض', key: 'lat' }, { header: 'أسر حرجة', key: 'crit' }, { header: 'تسليمات الشهر', key: 'month' }];
  if (req.query.format === 'csv') return sendCsv(res, cols, rows, `المواقع-${stamp()}.csv`);
  const wb = newWorkbook();
  addSheet(wb, 'المواقع', cols, rows, `مواقع الإيواء · ${stamp()}`);
  await sendWorkbook(res, wb, `المواقع-${stamp()}.xlsx`);
});
