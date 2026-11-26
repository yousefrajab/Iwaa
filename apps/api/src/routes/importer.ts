import { CHRONIC, DISABILITIES, householdSchema, INJURIES, LIFE, MULTI_SEP, nameParts, ORIGINS, RELATIONS, type HouseholdInput } from '@iwaa/shared';
import express, { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.ts';
import { allow, campScope, type SessionUser } from '../lib/auth.ts';
import { HttpError } from '../lib/errors.ts';
import { addSheet, newWorkbook, readSheets, readTable, sendWorkbook, type Col } from '../services/excel.ts';
import { buildCampTemplate, CS, parseCampSheet, readCampSheet } from '../services/camp-sheet.ts';
import { saveHousehold } from '../services/households.ts';
import { campMonitors } from '../services/geo.ts';
import { campStaff, notify } from '../services/notify.ts';

/**
 * Importing households from Excel, in two layouts:
 *  - families: one row per family (head, spouse, then up to 12 members side by side) — the quick one;
 *  - people:   one row per person, grouped by the head's ID — for files that already list everyone.
 * Every file is checked in full before anything is saved, and each import is kept in the import log.
 */
export const importRouter = Router();

const yes = (v: string) => /^(نعم|yes|1|true|✓)$/i.test(v.trim());
const sexOf = (v: string) => (/^(ذكر|م|m|male)$/i.test(v.trim()) ? 'M' : /^(أنثى|انثى|ث|f|female)$/i.test(v.trim()) ? 'F' : v);
/** Women's forms (أرملة، مطلقة…) are stored as the one status the lists filter on. */
const maritalOf = (v: string) => ({ عزباء: 'أعزب', متزوجة: 'متزوج', أرملة: 'أرمل', مطلقة: 'مطلق', منفصلة: 'منفصل' } as Record<string, string>)[v.trim()] ?? (v.trim() || null);
const lifeOf = (v: string) => ({ حية: 'حي', متوفاة: 'متوفى', مفقودة: 'مفقود', أسيرة: 'أسير', شهيد: 'متوفى', شهيدة: 'متوفى' } as Record<string, string>)[v.trim()] ?? (v.trim() || 'حي');
const phoneOf = (v: string | undefined) => (v ?? '').replace(/\D/g, '').replace(/^5/, '05');
/** A date written 2024-10-15, 15/10/2024 or as an Excel date; empty stays empty. */
function dateOf(v: string | undefined): string | null {
  const s = (v ?? '').trim();
  if (!s) return null;
  const dmy = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (dmy) return `${dmy[3]}-${dmy[2]!.padStart(2, '0')}-${dmy[1]!.padStart(2, '0')}`;
  return s.slice(0, 10);
}
const yearOf = (date: string | null, year?: string) => (date ? Number(date.slice(0, 4)) : Number(year));

// ── Layout 1: one row per person ──
const P = {
  headId: 'رقم هوية رب الأسرة', name: 'الاسم الرباعي', relation: 'صلة القرابة', sex: 'الجنس', birthDate: 'تاريخ الميلاد', birthYear: 'سنة الميلاد',
  life: 'الحالة الحياتية', phone: 'رقم الجوال', altPhone: 'جوال بديل', camp: 'المخيم', origin: 'السكن الأصلي',
  noIncome: 'بلا دخل', personId: 'رقم هوية الفرد', marital: 'الحالة الاجتماعية', injury: 'إصابة',
  disability: 'إعاقة', chronic: 'مرض مزمن', pregnant: 'حامل', orphan: 'يتيم',
} as const;

// ── Layout 2: one row per family ──
const MEMBERS = 12;
const F = {
  headId: 'رقم هوية رب الأسرة', headName: 'اسم رب الأسرة الرباعي', headSex: 'جنس رب الأسرة', headBirth: 'تاريخ ميلاد رب الأسرة', marital: 'الحالة الاجتماعية لرب الأسرة',
  phone: 'رقم الجوال', altPhone: 'جوال بديل', camp: 'المخيم', origin: 'السكن الأصلي', noIncome: 'بلا دخل',
  spouseId: 'هوية الزوج/الزوجة', spouseName: 'اسم الزوج/الزوجة', spouseBirth: 'تاريخ ميلاد الزوج/الزوجة', spouseLife: 'الحالة الحياتية للزوج/الزوجة',
} as const;
const memberCols = (k: number) => ({ name: `فرد ${k}: الاسم`, id: `فرد ${k}: الهوية`, birth: `فرد ${k}: تاريخ الميلاد`, sex: `فرد ${k}: الجنس`, relation: `فرد ${k}: الصلة` });
const FAMILY_HEADERS = [...Object.values(F), ...Array.from({ length: MEMBERS }, (_, i) => Object.values(memberCols(i + 1))).flat()];

// ── Layout 3 (recommended): two linked sheets, «الأسر» (a row per family) and «الأفراد» (a row per member) ──
const SHEET_FAMILIES = 'الأسر', SHEET_PEOPLE = 'الأفراد';
const S = {
  headId: 'رقم هوية رب الأسرة', headName: 'اسم رب الأسرة الرباعي', headSex: 'جنس رب الأسرة', headBirth: 'تاريخ ميلاد رب الأسرة', marital: 'الحالة الاجتماعية لرب الأسرة',
  phone: 'رقم الجوال', altPhone: 'جوال بديل', camp: 'المخيم', section: 'القاطع', origin: 'السكن الأصلي', noIncome: 'بلا دخل',
  resides: 'تقيم داخل المخيم', outsideRole: 'دورها/سبب إقامتها خارج المخيم', outsideNote: 'ملاحظة عن الإقامة خارج المخيم',
  husbandName: 'اسم الزوج (متعددة الزوجات)', husbandId: 'هوية الزوج (متعددة الزوجات)',
} as const;
const Q = {
  headId: 'هوية رب الأسرة', relation: 'صلة القرابة', name: 'الاسم الرباعي', personId: 'رقم هوية الفرد', sex: 'الجنس', birth: 'تاريخ الميلاد', life: 'الحالة الحياتية',
  marital: 'الحالة الاجتماعية', injury: 'إصابة', disability: 'إعاقة', chronic: 'مرض مزمن', pregnant: 'حامل', orphan: 'يتيم',
} as const;
const latin = (s = '') => s.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
const colLetter = (n: number) => { let s = ''; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };
const FAMILY_ROWS = 2000, PEOPLE_ROWS = 10000;

const MARITAL_FORMS = ['أعزب', 'عزباء', 'متزوج', 'متزوجة', 'متعدد الزوجات', 'أرمل', 'أرملة', 'مطلق', 'مطلقة', 'منفصل', 'منفصلة', 'غير معروف'];

/** Hidden sheet of the allowed values, used by the drop-downs. */
function listsSheet(wb: ReturnType<typeof newWorkbook>, camps: string[], sections: string[] = []) {
  const ws = wb.addWorksheet('القوائم', { state: 'veryHidden' });
  const cols: string[][] = [camps, [...RELATIONS], [...ORIGINS], MARITAL_FORMS, [...INJURIES], [...LIFE], sections, [...DISABILITIES], [...CHRONIC]];
  cols.forEach((list, c) => list.forEach((v, r) => { ws.getCell(r + 1, c + 1).value = v; }));
  return (col: number, n: number) => ({ type: 'list' as const, allowBlank: true, formulae: [`القوائم!$${'ABCDEFGHI'[col]}$1:${'ABCDEFGHI'[col]}$${Math.max(1, n)}`] });
}

type Rec = Record<string, unknown>;
const EXAMPLE_ID = /^1000000\d\d$/;
/** Three complete, made-up families that show how every column is filled. Their IDs are reserved: the import refuses them. */
const exampleFamilies = (camp: string): Rec[] => [
  { [S.headId]: '100000001', [S.headName]: 'محمد خالد سليم النجار', [S.headSex]: 'ذكر', [S.headBirth]: '1984-03-12', [S.marital]: 'متزوج', [S.phone]: '0599123456', [S.altPhone]: '0567123456', [S.camp]: camp, [S.origin]: 'شمال غزة', [S.noIncome]: 'نعم', [S.resides]: 'نعم' },
  { [S.headId]: '100000002', [S.headName]: 'سعاد جمال فايز الحلو', [S.headSex]: 'أنثى', [S.headBirth]: '1979-11-30', [S.marital]: 'أرمل', [S.phone]: '0567654321', [S.camp]: camp, [S.origin]: 'رفح', [S.noIncome]: 'نعم', [S.resides]: 'نعم' },
  { [S.headId]: '100000003', [S.headName]: 'عبد الرحمن إبراهيم محمود الأغا', [S.headSex]: 'ذكر', [S.headBirth]: '1958-07-02', [S.marital]: 'متزوج', [S.phone]: '0599000111', [S.camp]: camp, [S.origin]: 'جباليا', [S.noIncome]: 'لا', [S.resides]: 'لا', [S.outsideRole]: 'معلّم في مدرسة المخيم', [S.outsideNote]: 'يسكن عند أقاربه قرب المخيم' },
];
const examplePeople = (): Rec[] => [
  { [Q.headId]: '100000001', [Q.relation]: 'زوجة', [Q.name]: 'هدى سعيد عيسى النجار', [Q.personId]: '100000011', [Q.sex]: 'أنثى', [Q.birth]: '1988-07-01', [Q.life]: 'حي', [Q.marital]: 'متزوج', [Q.pregnant]: 'نعم' },
  { [Q.headId]: '100000001', [Q.relation]: 'ابن', [Q.name]: 'آدم محمد خالد النجار', [Q.sex]: 'ذكر', [Q.birth]: '2021-02-20', [Q.life]: 'حي', [Q.marital]: 'أعزب' },
  { [Q.headId]: '100000001', [Q.relation]: 'ابنة', [Q.name]: 'لين محمد خالد النجار', [Q.sex]: 'أنثى', [Q.birth]: '2016-09-05', [Q.life]: 'حي', [Q.marital]: 'أعزب', [Q.injury]: 'إصابة حرب' },
  { [Q.headId]: '100000002', [Q.relation]: 'ابن', [Q.name]: 'يوسف إياد سمير الحلو', [Q.sex]: 'ذكر', [Q.birth]: '2012-04-18', [Q.life]: 'حي', [Q.marital]: 'أعزب', [Q.orphan]: 'نعم' },
  { [Q.headId]: '100000002', [Q.relation]: 'ابنة', [Q.name]: 'جنى إياد سمير الحلو', [Q.sex]: 'أنثى', [Q.birth]: '2015-06-10', [Q.life]: 'حي', [Q.marital]: 'أعزب', [Q.orphan]: 'نعم', [Q.disability]: 'إعاقة سمعية' },
  { [Q.headId]: '100000003', [Q.relation]: 'رب الأسرة', [Q.chronic]: 'سكري' + MULTI_SEP + 'ضغط' },
  { [Q.headId]: '100000003', [Q.relation]: 'زوجة', [Q.name]: 'فاطمة محمود ناصر الأغا', [Q.sex]: 'أنثى', [Q.birth]: '1962-01-09', [Q.life]: 'حي', [Q.marital]: 'متزوج', [Q.disability]: 'إعاقة حركية' },
];

/** Families as the two sheets (the same layout the import reads), so any family can be seen — or corrected and re-imported — in exactly that shape. */
type ExportPerson = { name: string; sex: string; birthDate: Date | null; birthYear: number; lifeStatus: string; relation: string; nationalId: string | null; maritalStatus: string | null; injury: string | null; disability: string | null; chronic: string | null; pregnant: boolean; orphan: boolean };
type ExportHousehold = { headName: string; headNationalId: string; phone: string; altPhone: string | null; origin: string; noIncome: boolean; residesInCamp: boolean; outsideRole: string | null; outsideNote: string | null; husbandName: string | null; husbandNationalId: string | null; camp: { name: string }; section: { name: string } | null; members: ExportPerson[] };
const dayOf = (p: ExportPerson) => (p.birthDate ? p.birthDate.toISOString().slice(0, 10) : String(p.birthYear));
const nl = (b: boolean) => (b ? 'نعم' : 'لا');
function exportRows(hhs: ExportHousehold[]) {
  const families: Rec[] = [], people: Rec[] = [];
  for (const h of hhs) {
    const head = h.members.find((m) => m.relation === 'رب الأسرة');
    families.push({
      [S.headId]: h.headNationalId, [S.headName]: h.headName, [S.headSex]: head ? (head.sex === 'F' ? 'أنثى' : 'ذكر') : '', [S.headBirth]: head ? dayOf(head) : '', [S.marital]: head?.maritalStatus ?? '',
      [S.phone]: h.phone, [S.altPhone]: h.altPhone ?? '', [S.camp]: h.camp.name, [S.section]: h.section?.name ?? '', [S.origin]: h.origin, [S.noIncome]: nl(h.noIncome),
      [S.resides]: nl(h.residesInCamp), [S.outsideRole]: h.outsideRole ?? '', [S.outsideNote]: h.outsideNote ?? '', [S.husbandName]: h.husbandName ?? '', [S.husbandId]: h.husbandNationalId ?? '',
    });
    // The head only gets a row when there is health information to record for them.
    if (head && (head.injury || head.disability || head.chronic || head.pregnant)) people.push({ [Q.headId]: h.headNationalId, [Q.relation]: 'رب الأسرة', [Q.injury]: head.injury ?? '', [Q.disability]: head.disability ?? '', [Q.chronic]: head.chronic ?? '', [Q.pregnant]: head.pregnant ? 'نعم' : '' });
    for (const m of h.members.filter((x) => x !== head)) {
      people.push({ [Q.headId]: h.headNationalId, [Q.relation]: m.relation, [Q.name]: m.name, [Q.personId]: m.nationalId ?? '', [Q.sex]: m.sex === 'F' ? 'أنثى' : 'ذكر', [Q.birth]: dayOf(m), [Q.life]: m.lifeStatus, [Q.marital]: m.maritalStatus ?? '', [Q.injury]: m.injury ?? '', [Q.disability]: m.disability ?? '', [Q.chronic]: m.chronic ?? '', [Q.pregnant]: m.pregnant ? 'نعم' : '', [Q.orphan]: m.orphan ? 'نعم' : '' });
    }
  }
  return { families, people };
}

importRouter.get('/export/families-sheets.xlsx', allow('data.export'), async (req, res) => {
  const q = z.object({ ids: z.string().regex(/^\d+(,\d+)*$/).optional(), camp: z.coerce.number().int().optional(), limit: z.coerce.number().int().min(1).max(5000).default(500) }).parse(req.query);
  const campsAll = await prisma.camp.findMany({ where: campScope(req.user!), select: { id: true, name: true }, orderBy: { name: 'asc' } });
  const allowed = campsAll.filter((c) => !q.camp || c.id === q.camp).map((c) => c.id);
  const hhs = await prisma.household.findMany({
    where: { deletedAt: null, campId: { in: allowed }, ...(q.ids ? { id: { in: q.ids.split(',').map(Number) } } : {}) },
    include: { camp: { select: { name: true } }, section: { select: { name: true } }, members: { orderBy: { id: 'asc' } } }, orderBy: { id: 'asc' }, take: q.limit,
  });
  const sections = [...new Set((await prisma.campSection.findMany({ where: { campId: { in: allowed } }, select: { name: true }, orderBy: { name: 'asc' } })).map((x) => x.name))];
  const wb = newWorkbook();
  buildSheets(wb, campsAll.map((c) => c.name), sections, exportRows(hhs as unknown as ExportHousehold[]));
  await prisma.auditLog.create({ data: { userId: req.user!.id, action: 'export.households', entity: 'household', entityId: 0, data: { count: hhs.length, format: 'sheets' } } });
  await sendWorkbook(res, wb, `أسر-بشكل-القالب-${hhs.length}.xlsx`);
});
/** Builds the two linked sheets (+ lists + instructions) into `wb`: empty with examples (the template), or filled with real families (an export). */
function buildSheets(wb: ReturnType<typeof newWorkbook>, camps: string[], sections: string[], data: { families: Rec[]; people: Rec[]; example?: boolean }) {
  const list = listsSheet(wb, camps, sections);
  const yn = { type: 'list' as const, allowBlank: true, formulae: ['"نعم,لا"'] };
  const sexList = { type: 'list' as const, allowBlank: true, formulae: ['"ذكر,أنثى"'] };
  const bad = (title: string, error: string) => ({ showErrorMessage: true, errorStyle: 'stop' as const, errorTitle: title, error });
  const idRule = (c: string, r: number) => ({ type: 'custom' as const, allowBlank: true, formulae: [`AND(LEN(${c}${r})=9,ISNUMBER(--${c}${r}))`], ...bad('رقم الهوية', 'رقم الهوية 9 أرقام بالضبط (بدون مسافات أو حروف).') });
  const phoneRule = (c: string, r: number) => ({ type: 'custom' as const, allowBlank: true, formulae: [`AND(LEN(${c}${r})=10,OR(LEFT(${c}${r},3)="059",LEFT(${c}${r},3)="056"))`], ...bad('رقم الجوال', 'الجوال 10 أرقام ويبدأ بـ 059 أو 056، مثل 0599123456.') });
  const nameRule = (c: string, r: number) => ({ type: 'custom' as const, allowBlank: true, formulae: [`LEN(TRIM(${c}${r}))-LEN(SUBSTITUTE(TRIM(${c}${r})," ",""))>=3`], ...bad('الاسم', 'اكتب الاسم الرباعي: أربع كلمات على الأقل مفصولة بمسافة.') });
  const dateRule = { type: 'date' as const, operator: 'between' as const, allowBlank: true, formulae: ['DATE(1900,1,1)', 'TODAY()'], ...bad('التاريخ', 'اكتب تاريخًا صحيحًا بصيغة 2024-10-15 (لا يكون في المستقبل).') };
  const red = { type: 'pattern' as const, pattern: 'solid' as const, bgColor: { argb: 'FFFFC7CE' } };

  const fHeaders: string[] = Object.values(S), qHeaders: string[] = Object.values(Q);
  const fCols: Col[] = fHeaders.map((h) => ({ header: h, key: h, width: /اسم|الاسم/.test(h) ? 28 : h === S.outsideNote ? 30 : 16 }));
  const wf = addSheet(wb, SHEET_FAMILIES, fCols, data.families);
  const f = (h: string) => fHeaders.indexOf(h) + 1;
  for (const h of [S.headId, S.phone, S.altPhone, S.husbandId]) wf.getColumn(f(h)).numFmt = '@';
  wf.getColumn(f(S.headBirth)).numFmt = 'yyyy-mm-dd';
  for (let r = 2; r <= FAMILY_ROWS + 1; r++) {
    wf.getCell(r, f(S.headId)).dataValidation = idRule(colLetter(f(S.headId)), r);
    wf.getCell(r, f(S.husbandId)).dataValidation = idRule(colLetter(f(S.husbandId)), r);
    wf.getCell(r, f(S.phone)).dataValidation = phoneRule(colLetter(f(S.phone)), r);
    wf.getCell(r, f(S.altPhone)).dataValidation = phoneRule(colLetter(f(S.altPhone)), r);
    wf.getCell(r, f(S.headName)).dataValidation = nameRule(colLetter(f(S.headName)), r);
    wf.getCell(r, f(S.husbandName)).dataValidation = nameRule(colLetter(f(S.husbandName)), r);
    wf.getCell(r, f(S.headBirth)).dataValidation = dateRule;
    wf.getCell(r, f(S.headSex)).dataValidation = sexList;
    wf.getCell(r, f(S.marital)).dataValidation = list(3, MARITAL_FORMS.length);
    wf.getCell(r, f(S.camp)).dataValidation = list(0, camps.length);
    wf.getCell(r, f(S.section)).dataValidation = list(6, sections.length);
    wf.getCell(r, f(S.origin)).dataValidation = list(2, ORIGINS.length);
    wf.getCell(r, f(S.noIncome)).dataValidation = yn;
    wf.getCell(r, f(S.resides)).dataValidation = yn;
  }
  const idCol = colLetter(f(S.headId));
  wf.addConditionalFormatting({ ref: `${idCol}2:${idCol}${FAMILY_ROWS + 1}`, rules: [{ type: 'expression', priority: 1, formulae: [`AND(${idCol}2<>"",COUNTIF(${idCol}$2:${idCol}${FAMILY_ROWS + 1},${idCol}2)>1)`], style: { fill: red } }] });

  const qCols: Col[] = qHeaders.map((h) => ({ header: h, key: h, width: h === Q.name ? 28 : 16 }));
  const wp = addSheet(wb, SHEET_PEOPLE, qCols, data.people);
  const q = (h: string) => qHeaders.indexOf(h) + 1;
  for (const h of [Q.headId, Q.personId]) wp.getColumn(q(h)).numFmt = '@';
  wp.getColumn(q(Q.birth)).numFmt = 'yyyy-mm-dd';
  for (let r = 2; r <= PEOPLE_ROWS + 1; r++) {
    wp.getCell(r, q(Q.headId)).dataValidation = idRule(colLetter(q(Q.headId)), r);
    wp.getCell(r, q(Q.personId)).dataValidation = idRule(colLetter(q(Q.personId)), r);
    wp.getCell(r, q(Q.name)).dataValidation = nameRule(colLetter(q(Q.name)), r);
    wp.getCell(r, q(Q.birth)).dataValidation = dateRule;
    wp.getCell(r, q(Q.relation)).dataValidation = list(1, RELATIONS.length);
    wp.getCell(r, q(Q.sex)).dataValidation = sexList;
    wp.getCell(r, q(Q.life)).dataValidation = list(5, LIFE.length);
    wp.getCell(r, q(Q.marital)).dataValidation = list(3, MARITAL_FORMS.length);
    wp.getCell(r, q(Q.injury)).dataValidation = list(4, INJURIES.length);
    wp.getCell(r, q(Q.disability)).dataValidation = list(7, DISABILITIES.length);
    wp.getCell(r, q(Q.chronic)).dataValidation = list(8, CHRONIC.length);
    wp.getCell(r, q(Q.pregnant)).dataValidation = yn;
    wp.getCell(r, q(Q.orphan)).dataValidation = yn;
  }
  if (data.example) {
    const yellow = { type: 'pattern' as const, pattern: 'solid' as const, fgColor: { argb: 'FFFFF3C4' } };
    for (const [w, count] of [[wf, data.families.length], [wp, data.people.length]] as const) for (let r = 2; r <= count + 1; r++) w.getRow(r).eachCell({ includeEmpty: true }, (c) => { c.fill = yellow; });
  }
  const hc = colLetter(q(Q.headId));
  // A member whose head is not listed in the families sheet turns red at once.
  wp.addConditionalFormatting({ ref: `${hc}2:${hc}${PEOPLE_ROWS + 1}`, rules: [{ type: 'expression', priority: 1, formulae: [`AND(${hc}2<>"",COUNTIF('${SHEET_FAMILIES}'!${idCol}$2:${idCol}${FAMILY_ROWS + 1},${hc}2)=0)`], style: { fill: red } }] });

  const info = addSheet(wb, 'التعليمات', [{ header: 'كيف تملأ هذا القالب (ورقتان مرتبطتان)', key: 't', width: 130 }], [
    { t: '★ الصفوف الصفراء في الورقتين أمثلة كاملة (3 أسر): انظر كيف مُلئت ثم احذفها واكتب أسرك. إن نسيتها يرفضها النظام عند المعاينة ولا يحفظها.' },
      { t: '١) ورقة «الأسر»: صف واحد لكل أسرة، فيه بيانات رب الأسرة ومكان سكنه. ورقة «الأفراد»: صف لكل فرد من أفراد الأسرة (الزوج/ة، الأبناء، غيرهم).' },
    { t: '٢) الربط: اكتب رقم هوية رب الأسرة نفسه في عمود «هوية رب الأسرة» بورقة «الأفراد» لكل فرد من أسرته. يتلوّن الصف بالأحمر إن لم تكن هويته في ورقة «الأسر».' },
    { t: '٣) لا تكرر رب الأسرة في ورقة «الأفراد»؛ بياناته الأساسية من ورقة «الأسر». إن كان له إصابة أو إعاقة أو مرض مزمن فأضف له صفًا بصلة «رب الأسرة» لتسجيلها فقط.' },
    { t: '٤) كل خانة ذات سهم فاختر قيمتها من القائمة ولا تكتبها. الخلية التي تخالف القاعدة (هوية ليست 9 أرقام، جوال خاطئ، اسم أقل من 4 كلمات، تاريخ خاطئ) يرفضها Excel برسالة.' },
    { t: '٥) الهوية 9 أرقام. الجوال 10 أرقام يبدأ بـ 059 أو 056. التاريخ بصيغة 2024-10-15. الاسم رباعي.' },
    { t: '٦) «القاطع» اختياري: اختره إن كنت تعرفه، وإلا اتركه فارغًا. يُصحَّح تلقائيًا بحسب موقع الخيمة الحقيقي حين يُسجَّل موقعها على الخريطة بمسح ملصقها.' },
    { t: '٧) «تقيم داخل المخيم»: إن كانت الإجابة «لا» (أسرة مسجلة في المخيم وتسكن خارجه) فاكتب دورها أو سبب إقامتها خارجه.' },
    { t: '٨) «اسم الزوج وهويته» لزوجة رئيسة لأسرة في حالة تعدد الزوجات فقط.' },
    { t: '٩) الأسرة الناقصة (هوية بالغ أو تاريخ ميلاد أو حالة اجتماعية) تُحفظ وتظهر في كشف «بيانات ناقصة» لاستكمالها لاحقًا.' },
    { t: '١٠) الإصابات والإعاقات والأمراض المزمنة: اختر من القائمة، وإن كان للفرد أكثر من واحدة فاكتبها معًا مفصولة بفاصلة عربية، مثل: سكري، ضغط. وللحالة غير الموجودة اكتب: أخرى: ووصفها.' },
      { t: '١١) جرّب أولًا بخمس أسر ثم ارفع الباقي. يُفحص الملف كاملًا ولا يُحفظ شيء قبل أن تؤكد من شاشة المعاينة. ولمعرفة الصيغة الصحيحة على بيانات حقيقية، يمكنك تصدير أسر موجودة بنفس هذا الشكل من «مركز البيانات».' },
  ]);
  info.getColumn(1).alignment = { wrapText: true, horizontal: 'right' };

}

importRouter.get('/import/template.xlsx', allow('households.import'), async (req, res) => {
  const { layout } = z.object({ layout: z.enum(['camp', 'sheets', 'families', 'people']).default('camp') }).parse(req.query);
  const camps = (await prisma.camp.findMany({ where: campScope(req.user!), select: { name: true }, orderBy: { name: 'asc' } })).map((c) => c.name);
  const c0 = camps[0] ?? 'مخيم السلام';
  if (layout === 'camp') {
    const scopedCamps = await prisma.camp.findMany({ where: campScope(req.user!), include: { region: true }, orderBy: { name: 'asc' } });
    const sections = [...new Set((await prisma.campSection.findMany({ where: { camp: campScope(req.user!) }, select: { name: true }, orderBy: { name: 'asc' } })).map((x) => x.name))];
    const one = scopedCamps.length === 1 ? scopedCamps[0]! : null;
    const wbc = buildCampTemplate({ camps, sections, info: { address: one ? `${one.region.name}، ${one.region.governorate}` : '', camp: one?.name ?? '', manager: one?.managerName ?? '', phone: one?.phone ?? '', alt: '' } });
    return sendWorkbook(res, wbc, 'قالب-المخيم.xlsx');
  }
  const wb = newWorkbook();
  if (layout === 'sheets') {
    const sections = [...new Set((await prisma.campSection.findMany({ where: { camp: campScope(req.user!) }, select: { name: true }, orderBy: { name: 'asc' } })).map((x) => x.name))];
    buildSheets(wb, camps, sections, { families: exampleFamilies(c0), people: examplePeople(), example: true });
    return sendWorkbook(res, wb, 'قالب-الأسر-والأفراد.xlsx');
  }
  const list = listsSheet(wb, camps);
  if (layout === 'families') {
    const m1 = memberCols(1), m2 = memberCols(2), m3 = memberCols(3);
    const ex = [
      { [F.headId]: '412345678', [F.headName]: 'محمد خالد سليم النجار', [F.headSex]: 'ذكر', [F.headBirth]: '1984-03-12', [F.marital]: 'متزوج', [F.phone]: '0599123456', [F.altPhone]: '0567123456', [F.camp]: c0, [F.origin]: 'شمال غزة', [F.noIncome]: 'نعم',
        [F.spouseId]: '412345679', [F.spouseName]: 'هدى سعيد عيسى النجار', [F.spouseBirth]: '1988-07-01', [F.spouseLife]: 'حية',
        [m1.name]: 'آدم محمد خالد النجار', [m1.birth]: '2021-02-20', [m1.sex]: 'ذكر', [m2.name]: 'لين محمد خالد النجار', [m2.birth]: '2016-09-05', [m2.sex]: 'أنثى', [m3.name]: 'خالد سليم محمود النجار', [m3.id]: '400111222', [m3.birth]: '1950-01-01', [m3.sex]: 'ذكر', [m3.relation]: 'أب رب الأسرة' },
      { [F.headId]: '987654321', [F.headName]: 'سعاد جمال فايز الحلو', [F.headSex]: 'أنثى', [F.headBirth]: '1979-11-30', [F.phone]: '0567654321', [F.camp]: c0, [F.origin]: 'رفح', [F.noIncome]: 'نعم',
        [F.spouseName]: 'إياد سمير فهد الحلو', [F.spouseBirth]: '1975-04-04', [F.spouseLife]: 'متوفى', [m1.name]: 'جنى إياد سمير الحلو', [m1.birth]: '2015-06-10', [m1.sex]: 'أنثى' },
    ];
    const cols: Col[] = FAMILY_HEADERS.map((h) => ({ header: h, key: h, width: /اسم|الاسم/.test(h) ? 28 : 15 }));
    const ws = addSheet(wb, 'الأسر', cols, ex);
    const at = (h: string) => FAMILY_HEADERS.indexOf(h) + 1;
    for (let r = 2; r <= 400; r++) {
      ws.getCell(r, at(F.camp)).dataValidation = list(0, camps.length);
      ws.getCell(r, at(F.origin)).dataValidation = list(2, ORIGINS.length);
      ws.getCell(r, at(F.marital)).dataValidation = list(3, MARITAL_FORMS.length);
      ws.getCell(r, at(F.spouseLife)).dataValidation = list(5, LIFE.length);
      ws.getCell(r, at(F.headSex)).dataValidation = { type: 'list', allowBlank: true, formulae: ['"ذكر,أنثى"'] };
      ws.getCell(r, at(F.noIncome)).dataValidation = { type: 'list', allowBlank: true, formulae: ['"نعم,لا"'] };
      for (let k = 1; k <= MEMBERS; k++) {
        const m = memberCols(k);
        ws.getCell(r, at(m.sex)).dataValidation = { type: 'list', allowBlank: true, formulae: ['"ذكر,أنثى"'] };
        ws.getCell(r, at(m.relation)).dataValidation = list(1, RELATIONS.length);
      }
    }
    addSheet(wb, 'التعليمات', [{ header: 'قالب سريع: صف واحد لكل أسرة', key: 't', width: 120 }], [
      { t: 'اكتب في كل صف أسرة واحدة: رب الأسرة وجواله ومكان سكنه، ثم الزوج أو الزوجة، ثم الأفراد في الأعمدة التالية (حتى 12 فردًا).' },
      { t: 'الصلة اختيارية للأفراد: إن تركتها فارغة يُسجَّل الفرد ابنًا أو ابنة حسب الجنس. اكتبها لغير الأبناء (أب رب الأسرة، أخ، معال…).' },
      { t: 'إن كان الزوج أو الزوجة متوفى فاكتب «متوفى» في الحالة الحياتية: يُسجَّل الطرف الآخر أرملًا والأطفال دون 18 أيتامًا تلقائيًا.' },
      { t: 'التواريخ بصيغة 2024-10-15 أو 15/10/2024. الجوال بصيغة 0599123456. الهوية 9 أرقام (اختيارية للأطفال).' },
      { t: 'الأسر الناقصة (هوية بالغ أو تاريخ ميلاد أو حالة اجتماعية) تُحفظ وتظهر في كشف «بيانات ناقصة» لاستكمالها لاحقًا.' },
      { t: 'احذف صفوف المثال قبل الرفع. يُفحص الملف كاملًا قبل حفظ أي شيء.' },
    ]).getColumn(1).alignment = { wrapText: true, horizontal: 'right' };
    return sendWorkbook(res, wb, 'قالب-سريع-أسرة-في-كل-صف.xlsx');
  }
  const cols: Col[] = Object.values(P).map((h) => ({ header: h, key: h, width: h === P.name ? 30 : 15 }));
  const ex = [
    { [P.headId]: '412345678', [P.name]: 'محمد خالد سليم النجار', [P.relation]: 'رب الأسرة', [P.sex]: 'ذكر', [P.birthDate]: '1984-03-12', [P.life]: 'حي', [P.phone]: '0599123456', [P.camp]: c0, [P.origin]: 'شمال غزة', [P.noIncome]: 'نعم', [P.marital]: 'متزوج' },
    { [P.headId]: '412345678', [P.name]: 'هدى سعيد عيسى النجار', [P.relation]: 'زوجة', [P.sex]: 'أنثى', [P.birthDate]: '1988-07-01', [P.personId]: '412345679', [P.marital]: 'متزوجة', [P.pregnant]: 'نعم' },
    { [P.headId]: '412345678', [P.name]: 'آدم محمد خالد النجار', [P.relation]: 'ابن', [P.sex]: 'ذكر', [P.birthDate]: '2021-02-20', [P.injury]: 'إصابة حرب', [P.disability]: 'إعاقة حركية' },
  ];
  const ws = addSheet(wb, 'الأسر والأفراد', cols, ex);
  const at = (h: string) => Object.values(P).indexOf(h as never) + 1;
  for (let r = 2; r <= 3000; r++) {
    ws.getCell(r, at(P.camp)).dataValidation = list(0, camps.length);
    ws.getCell(r, at(P.relation)).dataValidation = list(1, RELATIONS.length);
    ws.getCell(r, at(P.origin)).dataValidation = list(2, ORIGINS.length);
    ws.getCell(r, at(P.marital)).dataValidation = list(3, MARITAL_FORMS.length);
    ws.getCell(r, at(P.injury)).dataValidation = list(4, INJURIES.length);
    ws.getCell(r, at(P.life)).dataValidation = list(5, LIFE.length);
    ws.getCell(r, at(P.sex)).dataValidation = { type: 'list', allowBlank: true, formulae: ['"ذكر,أنثى"'] };
    for (const h of [P.noIncome, P.pregnant, P.orphan]) ws.getCell(r, at(h)).dataValidation = { type: 'list', allowBlank: true, formulae: ['"نعم,لا"'] };
  }
  addSheet(wb, 'التعليمات', [{ header: 'قالب مفصّل: صف لكل فرد', key: 't', width: 120 }], [
    { t: 'صف واحد لكل فرد. اكتب رقم هوية رب الأسرة نفسه في كل صفوف أفراد الأسرة الواحدة. بيانات الأسرة تُقرأ من صف رب الأسرة.' },
    { t: 'تاريخ الميلاد الكامل أفضل؛ ويكفي «سنة الميلاد» إن لم يُعرف. الحالة الحياتية: حي/متوفى/مفقود/أسير.' },
    { t: 'الحالة الاجتماعية بصيغة المذكر أو المؤنث. الإصابة والإعاقة والمرض المزمن: اكتب النوع أو اتركه فارغًا.' },
  ]).getColumn(1).alignment = { wrapText: true, horizontal: 'right' };
  await sendWorkbook(res, wb, 'قالب-مفصل-فرد-في-كل-صف.xlsx');
});

type Group = { headId: string; rows: number[]; headName: string; campName: string; input: HouseholdInput; rowOf: (memberIndex: number | null) => number; errors: string[]; label?: (memberIndex: number | null) => string; orphan?: boolean };
type Checked = { headId: string; rows: number[]; headName: string; members: number; camp: string; status: 'new' | 'exists' | 'invalid'; errors: string[]; input?: HouseholdInput; existingId?: number };
type Table = Awaited<ReturnType<typeof readTable>>;

function fromPeople(table: Table, camps: { id: number; name: string }[]): Group[] {
  const groups = new Map<string, Table['rows']>();
  for (const r of table.rows) { const k = r.values[P.headId] ?? ''; groups.set(k, [...(groups.get(k) ?? []), r]); }
  return [...groups].map(([headId, rows]) => {
    const head = rows.find((r) => r.values[P.relation] === 'رب الأسرة');
    const hv = head?.values ?? {};
    const camp = camps.find((c) => c.name === hv[P.camp]?.trim());
    const errors = head ? [] : [`الصفوف ${rows.map((r) => r.row).join('، ')}: لا يوجد صف «رب الأسرة» لهذه الأسرة.`];
    return {
      headId, rows: rows.map((r) => r.row), headName: hv[P.name] ?? rows[0]!.values[P.name] ?? '', campName: hv[P.camp] ?? '', errors,
      rowOf: (i) => (i === null ? head?.row ?? rows[0]!.row : rows[i]?.row ?? rows[0]!.row),
      input: {
        campId: camp?.id ?? 0, headName: hv[P.name] ?? '', headNationalId: headId, phone: phoneOf(hv[P.phone]), altPhone: phoneOf(hv[P.altPhone]) || null,
        femaleHeaded: sexOf(hv[P.sex] ?? '') === 'F', noIncome: hv[P.noIncome] ? yes(hv[P.noIncome]) : true, origin: hv[P.origin] ?? '',
        members: rows.map((r) => {
          const v = r.values, bd = dateOf(v[P.birthDate]);
          return { name: v[P.name] ?? '', sex: sexOf(v[P.sex] ?? '') as 'M', birthDate: bd, birthYear: yearOf(bd, v[P.birthYear]), lifeStatus: lifeOf(v[P.life] ?? '') as 'حي', relation: v[P.relation] ?? '',
            nationalId: v[P.relation] === 'رب الأسرة' ? headId : (v[P.personId] || null), maritalStatus: maritalOf(v[P.marital] ?? ''), injury: v[P.injury] || null, disability: v[P.disability] || null,
            chronic: v[P.chronic] || null, pregnant: yes(v[P.pregnant] ?? ''), orphan: yes(v[P.orphan] ?? '') };
        }),
      },
    };
  });
}

function fromFamilies(table: Table, camps: { id: number; name: string }[]): Group[] {
  return table.rows.map((r) => {
    const v = r.values;
    const headSex = sexOf(v[F.headSex] ?? '') as 'M' | 'F';
    const headBirth = dateOf(v[F.headBirth]);
    const camp = camps.find((c) => c.name === v[F.camp]?.trim());
    const members: HouseholdInput['members'] = [{ name: v[F.headName] ?? '', sex: headSex, birthDate: headBirth, birthYear: yearOf(headBirth), relation: 'رب الأسرة', nationalId: v[F.headId] ?? '', maritalStatus: maritalOf(v[F.marital] ?? '') ?? (v[F.spouseName] ? 'متزوج' : null), lifeStatus: 'حي' }];
    if (v[F.spouseName]) {
      const sb = dateOf(v[F.spouseBirth]);
      const life = lifeOf(v[F.spouseLife] ?? '') as 'حي';
      members.push({ name: v[F.spouseName], sex: headSex === 'F' ? 'M' : 'F', birthDate: sb, birthYear: yearOf(sb), relation: headSex === 'F' ? 'زوج' : 'زوجة', nationalId: v[F.spouseId] || null, maritalStatus: life === 'حي' ? 'متزوج' : null, lifeStatus: life });
    }
    for (let k = 1; k <= MEMBERS; k++) {
      const m = memberCols(k);
      if (!v[m.name]) continue;
      const sex = sexOf(v[m.sex] ?? '') as 'M' | 'F', bd = dateOf(v[m.birth]);
      members.push({ name: v[m.name], sex, birthDate: bd, birthYear: yearOf(bd), relation: v[m.relation] || (sex === 'F' ? 'ابنة' : 'ابن'), nationalId: v[m.id] || null, maritalStatus: 'أعزب', lifeStatus: 'حي' });
    }
    return {
      headId: v[F.headId] ?? '', rows: [r.row], headName: v[F.headName] ?? '', campName: v[F.camp] ?? '', errors: [], rowOf: () => r.row,
      input: { campId: camp?.id ?? 0, headName: v[F.headName] ?? '', headNationalId: v[F.headId] ?? '', phone: phoneOf(v[F.phone]), altPhone: phoneOf(v[F.altPhone]) || null, femaleHeaded: headSex === 'F', noIncome: v[F.noIncome] ? yes(v[F.noIncome]) : true, origin: v[F.origin] ?? '', members },
    };
  });
}

/** The two linked sheets → one group per family (head from «الأسر», the rest of the members from «الأفراد»). */
function fromSheets(fam: Table, ppl: Table, camps: { id: number; name: string }[], sections: { id: number; campId: number; name: string }[]): Group[] {
  const byHead = new Map<string, Table['rows']>();
  for (const r of ppl.rows) { const k = latin(r.values[Q.headId] ?? ''); byHead.set(k, [...(byHead.get(k) ?? []), r]); }
  const known = new Set(fam.rows.map((r) => latin(r.values[S.headId] ?? '')));
  const fl = (row: number) => `ورقة «${SHEET_FAMILIES}» · الصف ${row}`;
  const pl = (row: number) => `ورقة «${SHEET_PEOPLE}» · الصف ${row}`;
  const groups: Group[] = fam.rows.map((r) => {
    const v = r.values, hid = latin(v[S.headId] ?? '');
    const headSex = sexOf(v[S.headSex] ?? '') as 'M' | 'F';
    const hb = dateOf(latin(v[S.headBirth]));
    const camp = camps.find((c) => c.name === v[S.camp]?.trim());
    const errors: string[] = [];
    const rowsP = byHead.get(hid) ?? [];
    const headRows = rowsP.filter((p) => p.values[Q.relation] === 'رب الأسرة');
    if (headRows.length > 1) errors.push(`${pl(headRows[1]!.row)}: يوجد أكثر من صف «رب الأسرة» لهذه الأسرة.`);
    const hv = headRows[0]?.values ?? {};
    const others = rowsP.filter((p) => p.values[Q.relation] !== 'رب الأسرة');
    const members: HouseholdInput['members'] = [{
      name: v[S.headName] ?? '', sex: headSex, birthDate: hb, birthYear: yearOf(hb), relation: 'رب الأسرة', nationalId: hid, maritalStatus: maritalOf(v[S.marital] ?? ''), lifeStatus: 'حي',
      injury: hv[Q.injury] || null, disability: hv[Q.disability] || null, chronic: hv[Q.chronic] || null, pregnant: yes(hv[Q.pregnant] ?? ''), orphan: false,
    }];
    const rowIdx: number[] = [r.row];
    for (const p of others) {
      const pv = p.values, bd = dateOf(latin(pv[Q.birth] ?? '')), rel = pv[Q.relation] ?? '';
      if (!rel) errors.push(`${pl(p.row)}: اكتب صلة القرابة.`);
      else if (!(RELATIONS as readonly string[]).includes(rel)) errors.push(`${pl(p.row)}: صلة القرابة «${rel}» غير معروفة؛ اخترها من القائمة.`);
      members.push({
        name: pv[Q.name] ?? '', sex: sexOf(pv[Q.sex] ?? '') as 'M', birthDate: bd, birthYear: yearOf(bd), relation: rel, nationalId: latin(pv[Q.personId] ?? '') || null,
        maritalStatus: maritalOf(pv[Q.marital] ?? ''), lifeStatus: lifeOf(pv[Q.life] ?? '') as 'حي', injury: pv[Q.injury] || null, disability: pv[Q.disability] || null,
        chronic: pv[Q.chronic] || null, pregnant: yes(pv[Q.pregnant] ?? ''), orphan: yes(pv[Q.orphan] ?? ''),
      });
      rowIdx.push(p.row);
    }
    // The declared section: only a section that exists in the family's own camp.
    let sectionId: number | null = null;
    const sn = v[S.section]?.trim();
    if (sn && camp) {
      const sec = sections.find((x) => x.campId === camp.id && x.name === sn);
      if (sec) sectionId = sec.id; else errors.push(`${fl(r.row)}: القاطع «${sn}» غير موجود في ${camp.name}.`);
    }
    const inside = !v[S.resides] || yes(v[S.resides]);
    return {
      headId: hid, rows: [r.row, ...rowIdx.slice(1)], headName: v[S.headName] ?? '', campName: v[S.camp] ?? '', errors,
      rowOf: (i) => (i === null || i === 0 ? r.row : rowIdx[i] ?? r.row),
      label: (i) => (i === null || i === 0 ? fl(r.row) : pl(rowIdx[i] ?? r.row)),
      input: {
        campId: camp?.id ?? 0, headName: v[S.headName] ?? '', headNationalId: hid, phone: phoneOf(latin(v[S.phone])), altPhone: phoneOf(latin(v[S.altPhone])) || null,
        husbandName: v[S.husbandName] || null, husbandNationalId: latin(v[S.husbandId] ?? '') || null,
        femaleHeaded: headSex === 'F', noIncome: v[S.noIncome] ? yes(v[S.noIncome]) : true, origin: v[S.origin] ?? '', sectionId,
        residesInCamp: inside, outsideRole: inside ? null : v[S.outsideRole] || null, outsideNote: inside ? null : v[S.outsideNote] || null, members,
      },
    };
  });
  // Members whose head is not in the families sheet.
  for (const [k, rows] of byHead) {
    if (known.has(k)) continue;
    groups.push({
      headId: k, rows: rows.map((x) => x.row), headName: rows[0]!.values[Q.name] ?? '', campName: '', orphan: true,
      errors: [`ورقة «${SHEET_PEOPLE}» · الصفوف ${rows.map((x) => x.row).join('، ')}: هوية رب الأسرة «${k || 'فارغة'}» غير موجودة في ورقة «${SHEET_FAMILIES}».`],
      rowOf: () => rows[0]!.row, input: {} as HouseholdInput,
    });
  }
  return groups;
}

async function check(user: SessionUser, body: unknown) {
  const { fileName, data } = z.object({ fileName: z.string().max(200), data: z.string().max(20_000_000) }).parse(body);
  if (!/\.(xlsx|csv)$/i.test(fileName)) throw new HttpError(422, 'ارفع ملفًا بصيغة xlsx أو csv.');
  const buf = Buffer.from(data, 'base64');
  const sheets = /\.xlsx$/i.test(fileName) ? await readSheets(buf) : null;
  const famSheet = sheets?.[SHEET_FAMILIES], pplSheet = sheets?.[SHEET_PEOPLE];
  const campSheet = !(famSheet && pplSheet) && /\.xlsx$/i.test(fileName) ? await readCampSheet(buf) : null;
  const table = famSheet && pplSheet ? famSheet : campSheet ? { headers: campSheet.headers, rows: [] as { row: number; values: Record<string, string> }[] } : await readTable(buf, fileName);
  const layout = campSheet ? 'camp' : famSheet && pplSheet ? 'sheets' : table.headers.includes(F.headName) ? 'families' : table.headers.includes(P.relation) ? 'people' : null;
  if (!layout) throw new HttpError(422, 'لم نتعرف على أعمدة الملف. نزّل القالب (الأسر والأفراد) واستخدم عناوينه نفسها.');
  const required = layout === 'camp' ? [CS.name, CS.id, CS.sex, CS.relation] : layout === 'sheets' ? [S.headId, S.headName, S.headSex, S.phone, S.camp] : layout === 'families' ? [F.headId, F.headName, F.headSex, F.phone, F.camp] : [P.headId, P.name, P.relation, P.sex];
  const missingCols = required.filter((h) => !table.headers.includes(h));
  if (missingCols.length) throw new HttpError(422, `الأعمدة التالية غير موجودة في الملف: ${missingCols.join('، ')}.`);
  if (layout === 'sheets') {
    const missingP = [Q.headId, Q.relation, Q.name, Q.sex].filter((h) => !pplSheet!.headers.includes(h));
    if (missingP.length) throw new HttpError(422, `الأعمدة التالية غير موجودة في ورقة «${SHEET_PEOPLE}»: ${missingP.join('، ')}.`);
  }
  const totalRows = layout === 'camp' ? campSheet!.rows.length : table.rows.length + (layout === 'sheets' ? pplSheet!.rows.length : 0);
  if (totalRows > 20000) throw new HttpError(422, 'الملف أكبر من 20,000 صف. قسّمه على أكثر من ملف.');
  const camps = await prisma.camp.findMany({ where: campScope(user), select: { id: true, name: true } });
  const sections = layout === 'sheets' || layout === 'camp' ? await prisma.campSection.findMany({ where: { campId: { in: camps.map((c) => c.id) } }, select: { id: true, campId: true, name: true } }) : [];
  const campParse = layout === 'camp' ? parseCampSheet(campSheet!, camps, sections) : null;
  const groups: Group[] = campParse ? campParse.groups : layout === 'sheets' ? fromSheets(table, pplSheet!, camps, sections) : layout === 'families' ? fromFamilies(table, camps) : fromPeople(table, camps);
  const loc = (g: Group, i: number | null) => (g.label ? g.label(i) : `الصف ${g.rowOf(i)}`);
  // The same ID number twice in one file (spouse, member, anywhere) is always a mistake.
  const idAt = new Map<string, string>();
  const existing = new Map((await prisma.household.findMany({ where: { headNationalId: { in: groups.map((g) => g.headId) } }, select: { id: true, headNationalId: true, campId: true } })).map((h) => [h.headNationalId, h]));
  const scoped = new Set(camps.map((c) => c.id));
  // People already registered on the platform (in another family) can't be listed again: the same checks the save makes.
  const memberIds = groups.flatMap((g) => (g.input.members ?? []).map((m) => m.nationalId).filter((x): x is string => !!x));
  const takenBy = new Map((await prisma.person.findMany({ where: { nationalId: { in: memberIds } }, select: { nationalId: true, name: true, household: { select: { headNationalId: true, headName: true, code: true } } } })).map((x) => [x.nationalId!, x]));
  const seen = new Set<string>();
  const out: Checked[] = groups.map((g) => {
    const errors = [...g.errors];
    if ([g.headId, ...(g.input.members ?? []).map((m) => m.nationalId ?? '')].some((x) => EXAMPLE_ID.test(x))) errors.push(`${loc(g, null)}: هذا صف مثال من القالب (هوية تبدأ بـ 1000000). احذف صفوف المثال الصفراء واكتب أسرك الحقيقية.`);
    if (g.orphan) return { headId: g.headId, rows: g.rows, headName: g.headName, members: g.rows.length, camp: '', status: 'invalid' as const, errors };
    if (!/^\d{9}$/.test(g.headId)) errors.push(`${loc(g, null)}: رقم هوية رب الأسرة «${g.headId || 'فارغ'}» يجب أن يكون 9 أرقام.`);
    if (seen.has(g.headId)) errors.push(`${loc(g, null)}: رقم هوية رب الأسرة مكرر في الملف.`);
    seen.add(g.headId);
    g.input.members.forEach((m, i) => {
      if (!m.nationalId) return;
      const where = loc(g, i), first = idAt.get(m.nationalId);
      if (!first) idAt.set(m.nationalId, where);
      else if (i > 0) errors.push(`${where}: رقم الهوية ${m.nationalId} مكرر في الملف (أول ظهور: ${first}).`);
    });
    if (!g.input.campId) errors.push(`${loc(g, null)}: المخيم «${g.campName || 'فارغ'}» غير موجود أو خارج نطاقك.`);
    if (!errors.length) {
      const v = householdSchema.safeParse(g.input);
      if (!v.success) for (const i of v.error.issues.slice(0, 4)) errors.push(`${loc(g, i.path[0] === 'members' ? Number(i.path[1]) : null)}: ${i.message}`);
    }
    const ex = existing.get(g.headId);
    g.input.members.forEach((m, i) => {
      if (!ex && nameParts(m.name) < 4) errors.push(`${loc(g, i)}: الاسم «${m.name}» ليس رباعيًا: يجب أن يكون الاسم + الأب + الجد + العائلة.`);
      const t = m.nationalId ? takenBy.get(m.nationalId) : undefined;
      if (t && t.household.headNationalId !== g.headId) errors.push(`${loc(g, i)}: ${t.name} (${m.nationalId}) مسجّل في أسرة أخرى: ${t.household.headName} — ${t.household.code}.`);
    });
    if (ex && !scoped.has(ex.campId)) errors.push(`رقم الهوية ${g.headId} مسجّل في مخيم خارج نطاقك.`);
    return { headId: g.headId, rows: g.rows, headName: g.headName, members: g.input.members.length, camp: g.campName, status: errors.length ? 'invalid' : ex ? 'exists' : 'new', errors, input: g.input, existingId: ex?.id };
  });
  return { fileName, layout, rows: totalRows, households: out, campId: camps.length === 1 ? camps[0]!.id : null, notes: campParse?.notes ?? [], info: campParse?.info ?? {} };
}

const big = express.json({ limit: '30mb' });

importRouter.post('/import/preview', big, allow('households.import'), async (req, res) => {
  const r = await check(req.user!, req.body);
  res.json({
    fileName: r.fileName, layout: r.layout, rows: r.rows, notes: r.notes, info: r.info,
    summary: { total: r.households.length, new: r.households.filter((h) => h.status === 'new').length, exists: r.households.filter((h) => h.status === 'exists').length, invalid: r.households.filter((h) => h.status === 'invalid').length, people: r.households.filter((h) => h.status !== 'invalid').reduce((a, h) => a + h.members, 0) },
    households: r.households.slice(0, 500).map(({ input: _i, existingId: _e, ...h }) => h),
  });
});

/** Saves every valid family of an import file (the same steps the «commit» route takes); also used by the command-line import. */
export async function runImport(user: SessionUser, body: unknown) {
  const { mode } = z.object({ mode: z.enum(['skip', 'update']).default('skip') }).parse(body);
  const r = await check(user, body);
  let created = 0, updated = 0, skipped = 0, incomplete = 0;
  const failed: string[] = [];
  for (const h of r.households) {
    if (h.status === 'invalid' || !h.input) { skipped++; continue; }
    if (h.status === 'exists' && mode === 'skip') { skipped++; continue; }
    try {
      const saved = await saveHousehold(user, h.input, h.status === 'exists' ? h.existingId : undefined, 'import');
      if (saved.incomplete) incomplete++;
      if (h.status === 'exists') updated++; else created++;
    } catch (e) { failed.push(`${h.headName} (${h.headId}): ${(e as Error).message}`); }
  }
  await prisma.importBatch.create({ data: { userId: user.id, campId: r.campId, fileName: r.fileName, format: r.layout, households: r.households.length, created, updated, skipped, failed } });
  if (created + updated && r.campId) {
    const camp = await prisma.camp.findUnique({ where: { id: r.campId }, select: { name: true } });
    if (created) void notify(await campMonitors(r.campId), { campId: r.campId, kind: 'import', title: `${created} أسرة جديدة بانتظار الاعتماد`, body: `استوردها ${user.name} في ${(await prisma.camp.findUnique({ where: { id: r.campId }, select: { name: true } }))?.name ?? 'المخيم'}.`, link: '/oversight?tab=families' });
    void notify(await campStaff(r.campId, user.id), { campId: r.campId, kind: 'import', title: `استيراد ملف في ${camp?.name ?? 'المخيم'}`, body: `استورد ${user.name} الملف «${r.fileName}»: ${created} أسرة جديدة، ${updated} محدّثة${failed.length ? `، ${failed.length} لم تُحفظ` : ''}.`, link: '/data' });
  }
  if (incomplete && r.campId) {
    // Whoever imported (and the camp's data entry) can open the incomplete families straight away.
    const who = new Set([user.id, ...(await prisma.user.findMany({ where: { active: true, campId: r.campId, role: 'DATA_ADMIN' }, select: { id: true } })).map((u) => u.id)]);
    void notify(who, { campId: r.campId, kind: 'household', title: `${incomplete} أسرة مستوردة ببيانات ناقصة`, body: 'اضغط لفتح قائمة الأسر الناقصة واستكمال كل أسرة.', link: `/households?camp=${r.campId}&incomplete=1` });
  }
  void notify([user.id], { kind: 'import', title: 'اكتمل الاستيراد ✓', body: `${created} جديدة · ${updated} محدّثة · ${skipped} متجاوزة${incomplete ? ` · ${incomplete} ناقصة البيانات` : ''}`, link: '/data' });
  return { created, updated, skipped, incomplete, failed };
}

importRouter.post('/import/commit', big, allow('households.import'), async (req, res) => {
  res.json(await runImport(req.user!, req.body));
});

/** The import log: every file this user's scope imported, newest first. */
importRouter.get('/import/history', allow('households.import'), async (req, res) => {
  const u = req.user!;
  const where = u.role === 'PLATFORM_ADMIN' ? {} : { userId: u.id };
  const list = await prisma.importBatch.findMany({ where, include: { user: true }, orderBy: { createdAt: 'desc' }, take: 50 });
  res.json({ batches: list.map((b) => ({ id: b.id, at: b.createdAt, fileName: b.fileName, layout: b.format, households: b.households, created: b.created, updated: b.updated, skipped: b.skipped, failed: (b.failed as string[] | null) ?? [], by: b.user.name })) });
});
