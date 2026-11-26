import { CHRONIC, DISABILITIES, deriveFamily, INJURIES, LIFE, MULTI_SEP, ORIGINS, RELATIONS, type HouseholdInput } from '@iwaa/shared';
import ExcelJS from 'exceljs';
import { newWorkbook } from './excel.ts';

/**
 * The camp's own spreadsheet, one row per person: a header block on top (address, camp, manager, phones), then the
 * columns the camps already keep (name, ID, sex, relation, birth date, phone, origin, health, injuries…). Families
 * are consecutive blocks, each starting with the row of its head. This module reads that sheet as it is (so a file
 * kept by the camp can be imported without retyping) and builds the matching template.
 */

// ── The columns ──
export const CS = {
  no: 'الرقم', surname: 'اسم العائلة', name: 'الاسم رباعي', id: 'رقم الهوية', sex: 'الجنس', marital: 'الحالة الاجتماعية', relation: 'الصفة الأسرية', birth: 'تاريخ الميلاد', age: 'العمر', size: 'عدد الافراد',
  phone: 'رقم الجوال', origin: 'مكان السكن الأصلي', wife: 'حالة الزوجة', healthOld: 'امراض مزمنة + إعاقات', chronic: 'أمراض مزمنة', disability: 'إعاقات', injury: 'إصابات حرب', famNo: 'رقم الأسرة (مساعد)', isHead: 'رب أسرة؟ (مساعد)',
  alt: 'جوال بديل', life: 'الحالة الحياتية', orphan: 'يتيم', noIncome: 'بلا دخل', resides: 'تقيم داخل المخيم', outRole: 'دور/سبب الإقامة خارج المخيم', section: 'القاطع', husbandName: 'اسم الزوج (متعددة الزوجات)', husbandId: 'هوية الزوج (متعددة الزوجات)',
} as const;
/** The template's columns in order: the camp's own columns first (same positions), then the platform's extra fields. */
export const CS_ORDER = [CS.no, CS.surname, CS.name, CS.id, CS.sex, CS.marital, CS.relation, CS.birth, CS.age, CS.size, CS.phone, CS.origin, CS.wife, CS.chronic, CS.disability, CS.injury, CS.famNo, CS.isHead, CS.alt, CS.life, CS.orphan, CS.noIncome, CS.resides, CS.outRole, CS.section, CS.husbandName, CS.husbandId] as const;
export const CS_HEADER_ROW = 4, CS_SHEET = 'البيانات الاساسية';
export const CS_EXAMPLE = /^1000000\d\d$/;

// ── Reading ──
type Cell = ExcelJS.CellValue;
const cellText = (v: Cell): string => {
  if (v == null) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'object') {
    if ('richText' in v) return v.richText.map((t) => t.text).join('').trim();
    if ('result' in v) return cellText(v.result as Cell);
    if ('text' in v) return String(v.text).trim();
    return '';
  }
  return String(v).trim();
};
export type CampSheet = { sheet: string; headers: string[]; rows: { row: number; v: Record<string, string> }[]; info: Record<string, string> };

/** Finds the sheet that holds the people table (its header row has «الاسم رباعي» and «الصفة الأسرية»), plus the header block above it. */
export async function readCampSheet(buf: Buffer): Promise<CampSheet | null> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as unknown as ExcelJS.Buffer);
  for (const ws of wb.worksheets) {
    if (ws.state !== 'visible') continue;
    let hr = 0;
    for (let r = 1; r <= 12 && !hr; r++) {
      const cells: string[] = [];
      ws.getRow(r).eachCell((c) => cells.push(cellText(c.value)));
      if (cells.includes(CS.name) && cells.includes(CS.relation)) hr = r;
    }
    if (!hr) continue;
    const headers: string[] = [];
    ws.getRow(hr).eachCell((c, col) => { headers[col - 1] = cellText(c.value); });
    // Header block: a row of labels with the row under it holding the values (the same columns).
    const info: Record<string, string> = {};
    for (let r = 1; r < hr - 1; r++) ws.getRow(r).eachCell((c, col) => {
      const label = cellText(c.value).replace(/[\s/:]+$/g, '').trim(), val = cellText(ws.getRow(r + 1).getCell(col).value);
      if (label && val && label !== val && !(label in info)) info[label] = val;
    });
    const rows: CampSheet['rows'] = [];
    ws.eachRow((r, n) => {
      if (n <= hr) return;
      const v: Record<string, string> = {};
      let any = false;
      headers.forEach((h, i) => { if (!h) return; const t = cellText(r.getCell(i + 1).value); v[h] = t; if (t && !/^(?:0|1|\d{1,4})$/.test(t) && h !== CS.famNo && h !== CS.isHead && h !== CS.size && h !== CS.age) any = true; });
      if (any && (v[CS.name] || v[CS.id])) rows.push({ row: n, v });
    });
    return { sheet: ws.name, headers, rows, info };
  }
  return null;
}

// ── Cleaning the camp's own spellings ──
const sp = (s: string) => s.replace(/\s+/g, ' ').trim();
const fold = (s: string) => sp(s).replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/[ًٌٍَُِّْ]/g, '');
const latin = (s = '') => s.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
/** «مخيم سلام» and «مخيم السلام» are the same camp. */
export const campKey = (s: string) => fold(s).replace(/ال/g, '').replace(/\s+/g, '');

const REL: Record<string, string> = {
  'رب الاسره': 'رب الأسرة', 'زوجه': 'زوجة', 'زوج': 'زوج', 'ابن': 'ابن', 'ابنه': 'ابنة', 'اخ': 'أخ', 'اخت': 'أخت', 'حفيد': 'حفيد', 'حفيده': 'حفيدة',
  'اب رب الاسره': 'أب رب الأسرة', 'ام رب الاسره': 'أم رب الأسرة', 'معال': 'معال', 'قريب': 'قريب', 'ابنه الام': 'أخت', 'ابن الام': 'أخ', 'ابنه اخ': 'قريب', 'ابن اخ': 'قريب', 'اب': 'أب رب الأسرة', 'ام': 'أم رب الأسرة', 'جد': 'قريب', 'جده': 'قريب',
};
const MAR: Record<string, [string, string?]> = {
  'متزوج': ['متزوج'], 'زوج': ['متزوج'], 'متزوجه': ['متزوج'], 'ارمل': ['أرمل'], 'ارمله': ['أرمل'], 'زوجه شهيد': ['أرمل', 'زوجة شهيد'], 'مطلق': ['مطلق'], 'مطلقه': ['مطلق'], 'متعدد زوجات': ['متعدد الزوجات'], 'متعدد الزوجات': ['متعدد الزوجات'],
  'مهجوره': ['منفصل', 'مهجورة'], 'منفصل': ['منفصل'], 'منفصله': ['منفصل'], 'الزوج مسافر': ['متزوج', 'الزوج مسافر'], 'يعيل عائله': ['أعزب', 'يعيل عائلة'], 'انسه': ['أعزب'], 'اعزب': ['أعزب'], 'عزباء': ['أعزب'], 'الناجي الوحيد / يتيم': ['أعزب', 'الناجي الوحيد / يتيم'], 'بلا معيل': ['أعزب', 'بلا معيل'],
};
const BODY = /^(?:ال)?(?:قدم|يد|رجل|ظهر|راس|رأس|ركبه|ركبة|كتف|حوض|رقبه|رقبة|عين|ايدي|ارجل|اصابع|فخد|فخذ|صدر|بطن|وجه|عمود فقري|مفصل)(?:\s|$|\+|و)/;
const BODYW = ['القدم', 'اليد', 'الرجل', 'الظهر', 'الراس', 'الرأس', 'الركبة', 'الكتف', 'الحوض', 'الرقبة', 'العين', 'الايدي', 'الارجل', 'الفخد', 'الصدر'];
const isBodyPart = (t: string) => BODYW.some((b) => fold(t).startsWith(fold(b))) && !/سكر|ضغط|قلب|كلى|ربو/.test(t);
void BODY;

const splitTokens = (s: string) => s.split(/\s*(?:\+|،|,|\/|\sو\s|;)\s*/).map(sp).filter(Boolean);
const mapChronic = (t: string) => { const f = fold(t); return /سكر/.test(f) ? 'سكري' : /ضغط/.test(f) ? 'ضغط' : /قلب/.test(f) ? 'قلب' : /كلي|كلى/.test(f) ? 'كلى' : /ربو/.test(f) ? 'ربو' : /سرطان/.test(f) ? 'سرطان' : `أخرى: ${t}`; };
const mapDisability = (t: string) => { const f = fold(t); return /ذهن|عقل/.test(f) ? 'إعاقة ذهنية' : /بصر/.test(f) ? 'إعاقة بصرية' : /سمع/.test(f) ? 'إعاقة سمعية' : /حرك/.test(f) ? 'إعاقة حركية' : /نطق/.test(f) ? 'إعاقة نطقية' : `أخرى: ${t}`; };
const isDisability = (t: string) => /اعاق|إعاق|ذهن|بصري|سمعي|حركي|نطق|شلل|مشلول/.test(fold(t)) || /إعاقة/.test(t);
const injuryText = (t: string) => { const f = fold(t); return f === 'الراس' ? 'إصابة بالرأس' : f === 'العمود الفقري' ? 'إصابة بالعمود الفقري' : `إصابة حرب${MULTI_SEP}أخرى: ${t}`; };
const dedupe = (a: string[]) => [...new Set(a)].join(MULTI_SEP);
const yes = (s = '') => /^(نعم|yes|1|true|✓)$/i.test(sp(s));

const phone = (s: string) => { const d = latin(s).replace(/\D/g, ''); return d.startsWith('5') ? `0${d}` : d; };
const idOf = (s: string) => latin(s).replace(/\D/g, '');
const dateOf = (s: string) => { const t = latin(s); const dmy = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/); return dmy ? `${dmy[3]}-${dmy[2]!.padStart(2, '0')}-${dmy[1]!.padStart(2, '0')}` : t.slice(0, 10); };

export type CampGroup = { headId: string; rows: number[]; headName: string; campName: string; input: HouseholdInput; errors: string[]; rowOf: (i: number | null) => number; label?: (i: number | null) => string; orphan?: boolean };
export type CampParse = { groups: CampGroup[]; notes: string[]; campName: string; info: Record<string, string> };

/** Reads the people table into families (a family = a head row and the rows under it) and says what it had to interpret. */
export function parseCampSheet(sheet: CampSheet, camps: { id: number; name: string }[], sections: { id: number; campId: number; name: string }[]): CampParse {
  const notes: string[] = [];
  const note = (s: string) => notes.push(s);
  const count: Record<string, number[]> = {};
  const tally = (k: string, row: number) => { (count[k] ??= []).push(row); };

  // The camp: from the header block, or the only camp there is.
  const rawCamp = sheet.info['اسم المخيم'] ?? '';
  const campName = sp(rawCamp);
  const camp = (campName && camps.find((c) => campKey(c.name) === campKey(campName))) || (!campName && camps.length === 1 ? camps[0] : undefined) || undefined;

  const groups: CampGroup[] = [];
  type Block = { head: CampSheet['rows'][number]; people: CampSheet['rows'] };
  let cur: Block | null = null;
  const orphans: number[] = [];
  const blocks: Block[] = [];
  for (const r of sheet.rows) {
    const rel = REL[fold(r.v[CS.relation] ?? '')];
    if (rel === 'رب الأسرة') { cur = { head: r, people: [r] }; blocks.push(cur); } else if (cur) cur.people.push(r); else orphans.push(r.row);
  }
  if (orphans.length) groups.push({ headId: '', rows: orphans, headName: '', campName, orphan: true, errors: [`الصفوف ${orphans.join('، ')}: أفراد قبل أول «رب الأسرة» في الورقة. كل أسرة يجب أن تبدأ بصف رب الأسرة.`], rowOf: () => orphans[0]!, input: {} as HouseholdInput });

  for (const b of blocks) {
    const h = b.head.v, errors: string[] = [];
    const hid = idOf(h[CS.id] ?? '');
    const sex = (s: string): 'M' | 'F' => (/^(ذكر|م)$/.test(sp(s)) ? 'M' : 'F');
    const bad = (s: string) => !/^(ذكر|انثى|أنثى)$/.test(sp(s));
    const members: HouseholdInput['members'] = [];
    const rowIdx: number[] = [];
    for (const p of b.people) {
      const v = p.v, row = p.row;
      let relation = REL[fold(v[CS.relation] ?? '')];
      if (!relation) { relation = 'قريب'; tally(`صلة غير معروفة «${sp(v[CS.relation] ?? '') || 'فارغة'}» سُجّلت «قريب»`, row); }
      else if (fold(v[CS.relation] ?? '') !== fold(relation) && !/^رب/.test(relation)) tally(`صلة «${sp(v[CS.relation] ?? '')}» سُجّلت «${relation}»`, row);
      if (bad(v[CS.sex] ?? '')) errors.push(`الصف ${row}: الجنس «${v[CS.sex] || 'فارغ'}» غير معروف (ذكر أو أنثى).`);
      // marital status
      let marital: string | null = null;
      const mRaw = sp(v[CS.marital] ?? '');
      if (mRaw) { const m = MAR[fold(mRaw)] ?? MAR[mRaw]; if (m) { marital = m[0]; if (m[1]) tally(`حالة اجتماعية «${m[1]}» سُجّلت «${m[0]}»`, row); } else { marital = null; tally(`حالة اجتماعية غير معروفة «${mRaw}» تُركت فارغة`, row); } }
      if (!marital && relation === 'زوجة') marital = 'متزوج';
      // health: separate columns (the template) or the camp's combined column
      let chronic: string[] = [], disability: string[] = [], injury: string[] = [];
      if (v[CS.chronic] !== undefined || v[CS.disability] !== undefined) {
        chronic = splitTokens(v[CS.chronic] ?? '').map((t) => (CHRONIC as readonly string[]).includes(t) ? t : mapChronic(t));
        disability = splitTokens(v[CS.disability] ?? '').map((t) => (DISABILITIES as readonly string[]).includes(t) ? t : mapDisability(t));
      } else {
        for (const t of splitTokens(v[CS.healthOld] ?? '')) {
          if (isBodyPart(t)) { injury.push(injuryText(t)); tally('خانة «أمراض + إعاقات» فيها موضع إصابة، نُقل إلى الإصابات', row); }
          else if (isDisability(t)) { disability.push(mapDisability(t)); }
          else chronic.push(mapChronic(t));
        }
      }
      for (const t of splitTokens(v[CS.injury] ?? '')) injury.push((INJURIES as readonly string[]).includes(t) ? t : injuryText(t));
      if (chronic.some((x) => x.startsWith('أخرى'))) tally('مرض مزمن غير مصنّف سُجّل «أخرى: …» بنصه', row);
      const wifeState = sp(v[CS.wife] ?? '');
      const bd = dateOf(v[CS.birth] ?? '');
      const lifeRaw = sp(v[CS.life] ?? '');
      const life = (LIFE as readonly string[]).includes(lifeRaw) ? lifeRaw : lifeRaw ? (({ حية: 'حي', متوفاة: 'متوفى', شهيد: 'متوفى', شهيدة: 'متوفى' } as Record<string, string>)[lifeRaw] ?? 'حي') : 'حي';
      const pid = idOf(v[CS.id] ?? '');
      members.push({
        name: sp(v[CS.name] ?? ''), sex: sex(v[CS.sex] ?? ''), birthDate: bd as unknown as Date, birthYear: Number(bd.slice(0, 4)), relation, nationalId: relation === 'رب الأسرة' ? hid : pid || null,
        maritalStatus: marital, lifeStatus: life as 'حي', injury: dedupe(injury).slice(0, 200) || null, disability: dedupe(disability).slice(0, 200) || null, chronic: dedupe(chronic).slice(0, 200) || null,
        pregnant: /حامل/.test(wifeState) || yes(v['حامل'] ?? ''), orphan: yes(v[CS.orphan] ?? ''),
      });
      rowIdx.push(row);
    }
    // Nursing is derived (a child of 18 months or less): say where the camp's own column and the rule disagree.
    const derived = deriveFamily(members.map((m) => ({ ...m, birthYear: Number(m.birthYear), birthDate: m.birthDate as unknown as string })));
    b.people.forEach((pp, i) => {
      const marked = /مرضع/.test(sp(pp.v[CS.wife] ?? '')), calc = !!(derived[i] as { nursing?: boolean } | undefined)?.nursing;
      if (marked && !calc) tally('«مرضعة» مكتوبة في ملفكم لكن لا يوجد طفل عمره 18 شهرًا فأقل في الأسرة (لن تُسجَّل مرضعة)', pp.row);
      if (!marked && calc) tally('أم لطفل عمره 18 شهرًا فأقل لم تُكتب «مرضعة» في ملفكم (ستُسجَّل مرضعة تلقائيًا)', pp.row);
      if (marked && calc) tally('مرضعة (تتوافق مع عمر الطفل)', pp.row);
    });
    // A wife who is the head of her own household in a polygamous marriage: the husband is a member of only one of his wives'
    // households (the one with fewer members); in the others he is named, not listed. A listed husband stays a member here.
    const husbandName = sp(h[CS.husbandName] ?? ''), husbandId = idOf(h[CS.husbandId] ?? '');
    if (sex(h[CS.sex] ?? '') === 'F' && /متعدد/.test(h[CS.marital] ?? '')) {
      if (members.some((m) => m.relation === 'زوج')) tally('أسرة زوجة ضمن تعدد الزوجات والزوج مسجّل فردًا فيها (يُربط بباقي زوجاته إذا سُجّلت أسرهن بهويته)', b.head.row);
      else if (husbandId) tally('أسرة زوجة ضمن تعدد الزوجات مع اسم زوجها وهويته (دون أن يُعدّ فردًا فيها)', b.head.row);
      else tally('أسرة زوجة ضمن تعدد الزوجات بلا زوج مسجّل ولا اسمه وهويته (تُسجَّل وتظهر ناقصة حتى تُكمَل)', b.head.row);
    }
    const phoneNo = phone(h[CS.phone] ?? '');
    const sectionName = sp(h[CS.section] ?? '');
    let sectionId: number | null = null;
    if (sectionName && camp) { const s = sections.find((x) => x.campId === camp.id && x.name === sectionName); if (s) sectionId = s.id; else errors.push(`الصف ${b.head.row}: القاطع «${sectionName}» غير موجود في ${camp.name}.`); }
    const inside = !h[CS.resides] || yes(h[CS.resides]);
    const origin = sp(h[CS.origin] ?? '');
    if (origin && !(ORIGINS as readonly string[]).includes(origin)) tally('«مكان السكن الأصلي» حيّ/منطقة خارج قائمة المنصة (يُحفظ كما كُتب)', b.head.row);
    groups.push({
      headId: hid, rows: rowIdx, headName: sp(h[CS.name] ?? ''), campName, errors,
      rowOf: (i) => (i === null ? b.head.row : rowIdx[i] ?? b.head.row),
      input: {
        campId: camp?.id ?? 0, headName: sp(h[CS.name] ?? ''), headNationalId: hid, phone: phoneNo, altPhone: phone(h[CS.alt] ?? '') || null,
        husbandName: husbandName || null, husbandNationalId: husbandId || null,
        femaleHeaded: sex(h[CS.sex] ?? '') === 'F', noIncome: h[CS.noIncome] ? yes(h[CS.noIncome]) : true, origin, sectionId,
        residesInCamp: inside, outsideRole: inside ? null : sp(h[CS.outRole] ?? '') || null, members,
      },
    });
  }

  for (const [k, rows] of Object.entries(count)) note(`${k}: ${rows.length} حالة (مثلًا الصفوف ${rows.slice(0, 5).join('، ')}${rows.length > 5 ? '…' : ''})`);
  return { groups, notes, campName, info: sheet.info };
}

// ── The template ──
const BRAND = 'FF08463A';
export type CampTemplateOpts = { camps: string[]; sections: string[]; info: { address: string; camp: string; manager: string; phone: string; alt: string }; examples?: boolean };

export function buildCampTemplate(opts: CampTemplateOpts) {
  const wb = newWorkbook();
  const lists = wb.addWorksheet('القوائم', { state: 'veryHidden' });
  const MAR_LIST = ['متزوج', 'متعدد الزوجات', 'أرمل', 'مطلق', 'منفصل', 'أعزب', 'غير معروف'];
  const cols: string[][] = [opts.camps, [...RELATIONS], MAR_LIST, [...INJURIES], [...LIFE], opts.sections, [...DISABILITIES], [...CHRONIC], ['حامل', 'مرضعة']];
  cols.forEach((list, c) => list.forEach((v, r) => { lists.getCell(r + 1, c + 1).value = v; }));
  const L = (c: number, n: number) => ({ type: 'list' as const, allowBlank: true, formulae: [`القوائم!$${'ABCDEFGHI'[c]}$1:$${'ABCDEFGHI'[c]}$${Math.max(1, n)}`] });
  const letter = (n: number) => { let s = ''; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };
  const N = 3000, FIRST = CS_HEADER_ROW + 1, LAST = FIRST + N - 1;
  const ws = wb.addWorksheet(CS_SHEET, { views: [{ rightToLeft: true, state: 'frozen', ySplit: CS_HEADER_ROW, xSplit: 0 }] });
  const col = (h: string) => CS_ORDER.indexOf(h as never) + 1;

  // Header block (rows 1–2): labels and the camp's own details.
  const blk: [string, string][] = [['العنوان بالتحديد', opts.info.address], ['اسم المخيم', opts.info.camp], ['مدير المخيم', opts.info.manager], ['رقم التواصل', opts.info.phone], ['جوال بديل', opts.info.alt]];
  blk.forEach(([label, val], i) => {
    const c = 3 + i * 2;
    ws.mergeCells(1, c, 1, c + 1); ws.mergeCells(2, c, 2, c + 1);
    const a = ws.getCell(1, c), b = ws.getCell(2, c);
    a.value = label; a.font = { bold: true, color: { argb: 'FFFFFFFF' } }; a.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: BRAND } }; a.alignment = { horizontal: 'center' };
    b.value = val; b.alignment = { horizontal: 'center' }; b.border = { bottom: { style: 'thin' } };
  });
  ws.getCell(2, 5).dataValidation = L(0, opts.camps.length); // camp name
  ws.getCell(3, 3).value = 'الصفوف الصفراء أمثلة (احذفها). كل أسرة تبدأ بصف «رب الأسرة» ثم أفرادها تحتها مباشرة. التفاصيل في ورقة «التعليمات».';
  ws.getCell(3, 3).font = { italic: true, color: { argb: 'FF7A5A00' } };

  // Header row (4).
  CS_ORDER.forEach((h, i) => {
    const c = ws.getCell(CS_HEADER_ROW, i + 1);
    c.value = h; c.font = { bold: true, color: { argb: 'FFFFFFFF' } }; c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    const extra = i >= CS_ORDER.indexOf(CS.alt) || h === CS.chronic || h === CS.disability;
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: extra ? 'FF8A6100' : BRAND } };
    ws.getColumn(i + 1).width = /الاسم|اسم|دور|الإقامة|هوية/.test(h) ? 24 : h === CS.no ? 7 : 15;
  });
  ws.getRow(CS_HEADER_ROW).height = 30;
  for (const h of [CS.id, CS.phone, CS.alt, CS.husbandId]) ws.getColumn(col(h)).numFmt = '@';
  ws.getColumn(col(CS.birth)).numFmt = 'yyyy-mm-dd';

  // Examples (yellow) with reserved IDs, so they are never imported as real families.
  const ex: Record<string, string | number>[] = opts.examples === false ? [] : [
    { [CS.name]: 'محمد خالد سليم النجار', [CS.id]: '100000001', [CS.sex]: 'ذكر', [CS.marital]: 'متزوج', [CS.relation]: 'رب الأسرة', [CS.birth]: '1984-03-12', [CS.phone]: '0599123456', [CS.origin]: 'جباليا', [CS.noIncome]: 'نعم', [CS.resides]: 'نعم' },
    { [CS.name]: 'هدى سعيد عيسى النجار', [CS.id]: '100000011', [CS.sex]: 'أنثى', [CS.relation]: 'زوجة', [CS.birth]: '1988-07-01', [CS.wife]: 'حامل', [CS.chronic]: 'سكري، ضغط' },
    { [CS.name]: 'آدم محمد خالد النجار', [CS.id]: '100000012', [CS.sex]: 'ذكر', [CS.relation]: 'ابن', [CS.birth]: '2021-02-20', [CS.injury]: 'إصابة حرب' },
    { [CS.name]: 'سعاد جمال فايز الحلو', [CS.id]: '100000002', [CS.sex]: 'أنثى', [CS.marital]: 'أرمل', [CS.relation]: 'رب الأسرة', [CS.birth]: '1979-11-30', [CS.phone]: '0567654321', [CS.origin]: 'رفح', [CS.noIncome]: 'نعم' },
    { [CS.name]: 'جنى إياد سمير الحلو', [CS.id]: '100000013', [CS.sex]: 'أنثى', [CS.relation]: 'ابنة', [CS.birth]: '2015-06-10', [CS.orphan]: 'نعم', [CS.disability]: 'إعاقة سمعية' },
  ];
  ex.forEach((row, i) => {
    const r = FIRST + i;
    CS_ORDER.forEach((h, j) => { if (row[h] !== undefined) ws.getCell(r, j + 1).value = row[h] as never; });
    for (let j = 1; j <= CS_ORDER.length; j++) ws.getCell(r, j).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFF3C4' } };
  });

  // Validations and formulas for every row.
  const idc = letter(col(CS.id)), phc = letter(col(CS.phone)), altc = letter(col(CS.alt)), nmc = letter(col(CS.name)), bdc = letter(col(CS.birth)), relc = letter(col(CS.relation));
  const stop = (title: string, error: string) => ({ showErrorMessage: true, errorStyle: 'stop' as const, errorTitle: title, error });
  const yn = { type: 'list' as const, allowBlank: true, formulae: ['"نعم,لا"'] };
  const sexL = { type: 'list' as const, allowBlank: true, formulae: ['"ذكر,أنثى"'] };
  const dateRule = { type: 'date' as const, operator: 'between' as const, allowBlank: true, formulae: ['DATE(1900,1,1)', 'TODAY()'], ...stop('التاريخ', 'اكتب تاريخًا صحيحًا بصيغة 2024-10-15 (لا يكون في المستقبل).') };
  const famNoC = letter(col(CS.famNo)), headC = letter(col(CS.isHead)), sizeC = letter(col(CS.size)), ageC = letter(col(CS.age));
  for (let r = FIRST; r <= LAST; r++) {
    ws.getCell(r, col(CS.id)).dataValidation = { type: 'custom', allowBlank: true, formulae: [`AND(LEN(${idc}${r})=9,ISNUMBER(--${idc}${r}))`], ...stop('رقم الهوية', 'رقم الهوية 9 أرقام بالضبط.') };
    ws.getCell(r, col(CS.phone)).dataValidation = { type: 'custom', allowBlank: true, formulae: [`AND(LEN(${phc}${r})=10,OR(LEFT(${phc}${r},3)="059",LEFT(${phc}${r},3)="056"))`], ...stop('رقم الجوال', 'الجوال 10 أرقام ويبدأ بـ 059 أو 056 (ابدأ بالصفر).') };
    ws.getCell(r, col(CS.alt)).dataValidation = { type: 'custom', allowBlank: true, formulae: [`AND(LEN(${altc}${r})=10,OR(LEFT(${altc}${r},3)="059",LEFT(${altc}${r},3)="056"))`], ...stop('الجوال البديل', 'الجوال 10 أرقام ويبدأ بـ 059 أو 056.') };
    ws.getCell(r, col(CS.name)).dataValidation = { type: 'custom', allowBlank: true, formulae: [`LEN(TRIM(${nmc}${r}))-LEN(SUBSTITUTE(TRIM(${nmc}${r})," ",""))>=3`], ...stop('الاسم', 'اكتب الاسم رباعيًا: أربع كلمات على الأقل.') };
    ws.getCell(r, col(CS.birth)).dataValidation = dateRule;
    ws.getCell(r, col(CS.sex)).dataValidation = sexL;
    ws.getCell(r, col(CS.relation)).dataValidation = L(1, RELATIONS.length);
    ws.getCell(r, col(CS.marital)).dataValidation = L(2, MAR_LIST.length);
    ws.getCell(r, col(CS.wife)).dataValidation = L(8, 2);
    ws.getCell(r, col(CS.chronic)).dataValidation = L(7, CHRONIC.length);
    ws.getCell(r, col(CS.disability)).dataValidation = L(6, DISABILITIES.length);
    ws.getCell(r, col(CS.injury)).dataValidation = L(3, INJURIES.length);
    ws.getCell(r, col(CS.life)).dataValidation = L(4, LIFE.length);
    ws.getCell(r, col(CS.section)).dataValidation = L(5, opts.sections.length);
    for (const h of [CS.orphan, CS.noIncome, CS.resides]) ws.getCell(r, col(h)).dataValidation = yn;
    // The camp's own helper formulas: age, family number, head flag, family size.
    ws.getCell(r, col(CS.age)).value = { formula: `IF(${bdc}${r}="","",IF(DATEDIF(${bdc}${r},TODAY(),"Y")<1,DATEDIF(${bdc}${r},TODAY(),"M")&" أشهر",DATEDIF(${bdc}${r},TODAY(),"Y")))` } as never;
    ws.getCell(r, col(CS.isHead)).value = { formula: `IF(${relc}${r}="رب الأسرة",1,0)` } as never;
    ws.getCell(r, col(CS.famNo)).value = { formula: `SUM(${headC}$${FIRST}:${headC}${r})` } as never;
    ws.getCell(r, col(CS.size)).value = { formula: `IF(${headC}${r}=1,COUNTIFS(${famNoC}$${FIRST}:${famNoC}$${LAST},${famNoC}${r},${nmc}$${FIRST}:${nmc}$${LAST},"<>"),"")` } as never;
  }
  void ageC; void sizeC;
  ws.addConditionalFormatting({ ref: `${idc}${FIRST}:${idc}${LAST}`, rules: [{ type: 'expression', priority: 1, formulae: [`AND(${idc}${FIRST}<>"",COUNTIF($${idc}$${FIRST}:$${idc}$${LAST},${idc}${FIRST})>1)`], style: { fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: 'FFFFC7CE' } } } }] });

  const info = wb.addWorksheet('التعليمات', { views: [{ rightToLeft: true }] });
  info.getColumn(1).width = 130;
  const lines = [
    'قالب المخيم: صفّ لكل فرد في ورقة واحدة، بنفس أعمدة سجلكم (الأعمدة الخضراء)، وأعمدة إضافية تحتاجها المنصة (الأعمدة الذهبية).',
    '١) العنوان واسم المخيم في أعلى الورقة: اختر اسم المخيم من القائمة. يُقرأ منه المخيم الذي تُسجَّل فيه الأسر.',
    '٢) كل أسرة تبدأ بصف «رب الأسرة» ثم أفرادها (الزوجة، الأبناء…) تحته مباشرة بلا صف فارغ. رب الأسرة وحده يحمل: الجوال، ومكان السكن الأصلي، والحالة الاجتماعية.',
    '٣) الهوية 9 أرقام. الجوال 10 أرقام يبدأ بـ 059 أو 056. التاريخ 2024-10-15. الاسم رباعي.',
    '٤) «حالة الزوجة»: حامل أو مرضعة (المنصة تسجّل «حامل» فقط، ولا خانة لـ«مرضعة»).',
    '٥) الأمراض والإعاقات والإصابات: اختر من القائمة، ولأكثر من حالة افصل بفاصلة عربية. لحالة غير موجودة اكتب: أخرى: ثم وصفها.',
    '٦) الأعمدة: العمر وعدد الأفراد ورقم الأسرة ورب أسرة؟ تُحسب وحدها، لا تكتب فيها.',
    '٧) الأعمدة الذهبية اختيارية: جوال بديل، الحالة الحياتية (حي افتراضيًا)، يتيم، بلا دخل، تقيم داخل المخيم، القاطع، وبيانات الزوج لمتعددة الزوجات.',
    '٨) احذف الصفوف الصفراء (أمثلة) قبل الرفع، فإن بقيت يرفضها النظام. يُفحص الملف كاملًا ولا يُحفظ شيء قبل أن تؤكد من شاشة المعاينة.',
  ];
  lines.forEach((t, i) => { const c = info.getCell(i + 1, 1); c.value = t; c.alignment = { wrapText: true, horizontal: 'right' }; if (i === 0) c.font = { bold: true, size: 13 }; });
  return wb;
}
