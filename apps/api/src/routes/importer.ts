import { householdSchema, INJURIES, LIFE, ORIGINS, RELATIONS, type HouseholdInput } from '@iwaa/shared';
import express, { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.ts';
import { allow, campScope, type SessionUser } from '../lib/auth.ts';
import { HttpError } from '../lib/errors.ts';
import { addSheet, newWorkbook, readTable, sendWorkbook, type Col } from '../services/excel.ts';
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
  life: 'الحالة الحياتية', phone: 'رقم الجوال', altPhone: 'جوال بديل', camp: 'المخيم', shelter: 'رقم الخيمة أو الغرفة', origin: 'السكن الأصلي',
  displacedOn: 'تاريخ النزوح', noIncome: 'بلا دخل', personId: 'رقم هوية الفرد', marital: 'الحالة الاجتماعية', injury: 'إصابة',
  disability: 'إعاقة', chronic: 'مرض مزمن', pregnant: 'حامل', orphan: 'يتيم',
} as const;

// ── Layout 2: one row per family ──
const MEMBERS = 12;
const F = {
  headId: 'رقم هوية رب الأسرة', headName: 'اسم رب الأسرة الرباعي', headSex: 'جنس رب الأسرة', headBirth: 'تاريخ ميلاد رب الأسرة', marital: 'الحالة الاجتماعية لرب الأسرة',
  phone: 'رقم الجوال', altPhone: 'جوال بديل', camp: 'المخيم', shelter: 'رقم الخيمة أو الغرفة', origin: 'السكن الأصلي', displacedOn: 'تاريخ النزوح', noIncome: 'بلا دخل',
  spouseId: 'هوية الزوج/الزوجة', spouseName: 'اسم الزوج/الزوجة', spouseBirth: 'تاريخ ميلاد الزوج/الزوجة', spouseLife: 'الحالة الحياتية للزوج/الزوجة',
} as const;
const memberCols = (k: number) => ({ name: `فرد ${k}: الاسم`, id: `فرد ${k}: الهوية`, birth: `فرد ${k}: تاريخ الميلاد`, sex: `فرد ${k}: الجنس`, relation: `فرد ${k}: الصلة` });
const FAMILY_HEADERS = [...Object.values(F), ...Array.from({ length: MEMBERS }, (_, i) => Object.values(memberCols(i + 1))).flat()];

const MARITAL_FORMS = ['أعزب', 'عزباء', 'متزوج', 'متزوجة', 'متعدد الزوجات', 'أرمل', 'أرملة', 'مطلق', 'مطلقة', 'منفصل', 'منفصلة', 'غير معروف'];

/** Hidden sheet of the allowed values, used by the drop-downs. */
function listsSheet(wb: ReturnType<typeof newWorkbook>, camps: string[]) {
  const ws = wb.addWorksheet('القوائم', { state: 'veryHidden' });
  const cols: string[][] = [camps, [...RELATIONS], [...ORIGINS], MARITAL_FORMS, [...INJURIES], [...LIFE]];
  cols.forEach((list, c) => list.forEach((v, r) => { ws.getCell(r + 1, c + 1).value = v; }));
  return (col: number, n: number) => ({ type: 'list' as const, allowBlank: true, formulae: [`القوائم!$${'ABCDEF'[col]}$1:$${'ABCDEF'[col]}$${Math.max(1, n)}`] });
}

importRouter.get('/import/template.xlsx', allow('households.import'), async (req, res) => {
  const { layout } = z.object({ layout: z.enum(['families', 'people']).default('families') }).parse(req.query);
  const camps = (await prisma.camp.findMany({ where: campScope(req.user!), select: { name: true }, orderBy: { name: 'asc' } })).map((c) => c.name);
  const c0 = camps[0] ?? 'مخيم السلام';
  const wb = newWorkbook();
  const list = listsSheet(wb, camps);
  if (layout === 'families') {
    const m1 = memberCols(1), m2 = memberCols(2), m3 = memberCols(3);
    const ex = [
      { [F.headId]: '412345678', [F.headName]: 'محمد خالد سليم النجار', [F.headSex]: 'ذكر', [F.headBirth]: '1984-03-12', [F.marital]: 'متزوج', [F.phone]: '0599123456', [F.altPhone]: '0567123456', [F.camp]: c0, [F.shelter]: 'خيمة أ-12', [F.origin]: 'شمال غزة', [F.displacedOn]: '2024-10-15', [F.noIncome]: 'نعم',
        [F.spouseId]: '412345679', [F.spouseName]: 'هدى سعيد عيسى النجار', [F.spouseBirth]: '1988-07-01', [F.spouseLife]: 'حية',
        [m1.name]: 'آدم محمد خالد النجار', [m1.birth]: '2021-02-20', [m1.sex]: 'ذكر', [m2.name]: 'لين محمد خالد النجار', [m2.birth]: '2016-09-05', [m2.sex]: 'أنثى', [m3.name]: 'خالد سليم محمود النجار', [m3.id]: '400111222', [m3.birth]: '1950-01-01', [m3.sex]: 'ذكر', [m3.relation]: 'أب رب الأسرة' },
      { [F.headId]: '987654321', [F.headName]: 'سعاد جمال فايز الحلو', [F.headSex]: 'أنثى', [F.headBirth]: '1979-11-30', [F.phone]: '0567654321', [F.camp]: c0, [F.shelter]: 'خيمة ب-40', [F.origin]: 'رفح', [F.displacedOn]: '2024-05-08', [F.noIncome]: 'نعم',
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
    { [P.headId]: '412345678', [P.name]: 'محمد خالد سليم النجار', [P.relation]: 'رب الأسرة', [P.sex]: 'ذكر', [P.birthDate]: '1984-03-12', [P.life]: 'حي', [P.phone]: '0599123456', [P.camp]: c0, [P.shelter]: 'خيمة أ-12', [P.origin]: 'شمال غزة', [P.displacedOn]: '2024-10-15', [P.noIncome]: 'نعم', [P.marital]: 'متزوج' },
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

type Group = { headId: string; rows: number[]; headName: string; campName: string; input: HouseholdInput; rowOf: (memberIndex: number | null) => number; errors: string[] };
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
        femaleHeaded: sexOf(hv[P.sex] ?? '') === 'F', noIncome: hv[P.noIncome] ? yes(hv[P.noIncome]) : true, origin: hv[P.origin] ?? '', displacedOn: dateOf(hv[P.displacedOn]) ?? '', shelterUnit: hv[P.shelter] ?? '',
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
      input: { campId: camp?.id ?? 0, headName: v[F.headName] ?? '', headNationalId: v[F.headId] ?? '', phone: phoneOf(v[F.phone]), altPhone: phoneOf(v[F.altPhone]) || null, femaleHeaded: headSex === 'F', noIncome: v[F.noIncome] ? yes(v[F.noIncome]) : true, origin: v[F.origin] ?? '', displacedOn: dateOf(v[F.displacedOn]) ?? '', shelterUnit: v[F.shelter] ?? '', members },
    };
  });
}

async function check(user: SessionUser, body: unknown) {
  const { fileName, data } = z.object({ fileName: z.string().max(200), data: z.string().max(20_000_000) }).parse(body);
  if (!/\.(xlsx|csv)$/i.test(fileName)) throw new HttpError(422, 'ارفع ملفًا بصيغة xlsx أو csv.');
  const table = await readTable(Buffer.from(data, 'base64'), fileName);
  const layout = table.headers.includes(F.headName) ? 'families' : table.headers.includes(P.relation) ? 'people' : null;
  if (!layout) throw new HttpError(422, 'لم نتعرف على أعمدة الملف. نزّل أحد القالبين (السريع أو المفصّل) واستخدم عناوينه نفسها.');
  const required = layout === 'families' ? [F.headId, F.headName, F.headSex, F.phone, F.camp] : [P.headId, P.name, P.relation, P.sex];
  const missingCols = required.filter((h) => !table.headers.includes(h));
  if (missingCols.length) throw new HttpError(422, `الأعمدة التالية غير موجودة في الملف: ${missingCols.join('، ')}.`);
  if (table.rows.length > 20000) throw new HttpError(422, 'الملف أكبر من 20,000 صف. قسّمه على أكثر من ملف.');
  const camps = await prisma.camp.findMany({ where: campScope(user), select: { id: true, name: true } });
  const groups = layout === 'families' ? fromFamilies(table, camps) : fromPeople(table, camps);
  const existing = new Map((await prisma.household.findMany({ where: { headNationalId: { in: groups.map((g) => g.headId) } }, select: { id: true, headNationalId: true, campId: true } })).map((h) => [h.headNationalId, h]));
  const scoped = new Set(camps.map((c) => c.id));
  const seen = new Set<string>();
  const out: Checked[] = groups.map((g) => {
    const errors = [...g.errors];
    if (!/^\d{9}$/.test(g.headId)) errors.push(`الصف ${g.rowOf(null)}: رقم هوية رب الأسرة «${g.headId || 'فارغ'}» يجب أن يكون 9 أرقام.`);
    if (seen.has(g.headId)) errors.push(`الصف ${g.rowOf(null)}: رقم هوية رب الأسرة مكرر في الملف.`);
    seen.add(g.headId);
    if (!g.input.campId) errors.push(`الصف ${g.rowOf(null)}: المخيم «${g.campName || 'فارغ'}» غير موجود أو خارج نطاقك.`);
    if (!errors.length) {
      const v = householdSchema.safeParse(g.input);
      if (!v.success) for (const i of v.error.issues.slice(0, 4)) errors.push(`الصف ${g.rowOf(i.path[0] === 'members' ? Number(i.path[1]) : null)}: ${i.message}`);
    }
    const ex = existing.get(g.headId);
    if (ex && !scoped.has(ex.campId)) errors.push(`رقم الهوية ${g.headId} مسجّل في مخيم خارج نطاقك.`);
    return { headId: g.headId, rows: g.rows, headName: g.headName, members: g.input.members.length, camp: g.campName, status: errors.length ? 'invalid' : ex ? 'exists' : 'new', errors, input: g.input, existingId: ex?.id };
  });
  return { fileName, layout, rows: table.rows.length, households: out, campId: camps.length === 1 ? camps[0]!.id : null };
}

const big = express.json({ limit: '30mb' });

importRouter.post('/import/preview', big, allow('households.import'), async (req, res) => {
  const r = await check(req.user!, req.body);
  res.json({
    fileName: r.fileName, layout: r.layout, rows: r.rows,
    summary: { total: r.households.length, new: r.households.filter((h) => h.status === 'new').length, exists: r.households.filter((h) => h.status === 'exists').length, invalid: r.households.filter((h) => h.status === 'invalid').length, people: r.households.filter((h) => h.status !== 'invalid').reduce((a, h) => a + h.members, 0) },
    households: r.households.slice(0, 500).map(({ input: _i, existingId: _e, ...h }) => h),
  });
});

importRouter.post('/import/commit', big, allow('households.import'), async (req, res) => {
  const { mode } = z.object({ mode: z.enum(['skip', 'update']).default('skip') }).parse(req.body);
  const r = await check(req.user!, req.body);
  let created = 0, updated = 0, skipped = 0, incomplete = 0;
  const failed: string[] = [];
  for (const h of r.households) {
    if (h.status === 'invalid' || !h.input) { skipped++; continue; }
    if (h.status === 'exists' && mode === 'skip') { skipped++; continue; }
    try {
      const saved = await saveHousehold(req.user!, h.input, h.status === 'exists' ? h.existingId : undefined, 'import');
      if (saved.incomplete) incomplete++;
      if (h.status === 'exists') updated++; else created++;
    } catch (e) { failed.push(`${h.headName} (${h.headId}): ${(e as Error).message}`); }
  }
  await prisma.importBatch.create({ data: { userId: req.user!.id, campId: r.campId, fileName: r.fileName, format: r.layout, households: r.households.length, created, updated, skipped, failed } });
  if (created + updated && r.campId) {
    const camp = await prisma.camp.findUnique({ where: { id: r.campId }, select: { name: true } });
    if (created) void notify(await campMonitors(r.campId), { campId: r.campId, kind: 'import', title: `${created} أسرة جديدة بانتظار الاعتماد`, body: `استوردها ${req.user!.name} في ${(await prisma.camp.findUnique({ where: { id: r.campId }, select: { name: true } }))?.name ?? 'المخيم'}.`, link: '/oversight?tab=families' });
    void notify(await campStaff(r.campId, req.user!.id), { campId: r.campId, kind: 'import', title: `استيراد ملف في ${camp?.name ?? 'المخيم'}`, body: `استورد ${req.user!.name} الملف «${r.fileName}»: ${created} أسرة جديدة، ${updated} محدّثة${failed.length ? `، ${failed.length} لم تُحفظ` : ''}.`, link: '/data' });
  }
  if (incomplete && r.campId) {
    // Whoever imported (and the camp's data entry) can open the incomplete families straight away.
    const who = new Set([req.user!.id, ...(await prisma.user.findMany({ where: { active: true, campId: r.campId, role: 'DATA_ADMIN' }, select: { id: true } })).map((u) => u.id)]);
    void notify(who, { campId: r.campId, kind: 'household', title: `${incomplete} أسرة مستوردة ببيانات ناقصة`, body: 'اضغط لفتح قائمة الأسر الناقصة واستكمال كل أسرة.', link: `/households?camp=${r.campId}&incomplete=1` });
  }
  void notify([req.user!.id], { kind: 'import', title: 'اكتمل الاستيراد ✓', body: `${created} جديدة · ${updated} محدّثة · ${skipped} متجاوزة${incomplete ? ` · ${incomplete} ناقصة البيانات` : ''}`, link: '/data' });
  res.json({ created, updated, skipped, incomplete, failed });
});

/** The import log: every file this user's scope imported, newest first. */
importRouter.get('/import/history', allow('households.import'), async (req, res) => {
  const u = req.user!;
  const where = u.role === 'PLATFORM_ADMIN' ? {} : u.role === 'ORG_ADMIN' ? { user: { orgId: u.orgId } } : { userId: u.id };
  const list = await prisma.importBatch.findMany({ where, include: { user: true }, orderBy: { createdAt: 'desc' }, take: 50 });
  res.json({ batches: list.map((b) => ({ id: b.id, at: b.createdAt, fileName: b.fileName, layout: b.format, households: b.households, created: b.created, updated: b.updated, skipped: b.skipped, failed: (b.failed as string[] | null) ?? [], by: b.user.name })) });
});
