import { ageOf, isLiving } from '@iwaa/shared';
import { prisma } from '../db.ts';
import type { Citizen } from '../generated/prisma/client.ts';

/**
 * إيواء's own civil registry. Every person is one row keyed by their ID number and linked to their
 * father, mother and spouse, so a family can be rebuilt from any one ID: type the head of family's ID
 * and the form fills them in and proposes their spouse and children.
 */

// Particles that belong to the next word: «عبد الله», «أبو سالم».
const JOIN = new Set(['عبد', 'أبو', 'ابو', 'أم', 'ام', 'بن', 'آل', 'ال', 'أبي', 'ابي']);
export function nameParts(full: string) {
  const raw = full.trim().split(/\s+/).filter(Boolean);
  const out: string[] = [];
  for (let i = 0; i < raw.length; i++) {
    if (JOIN.has(raw[i]!) && i + 1 < raw.length) { out.push(`${raw[i]} ${raw[i + 1]}`); i++; } else out.push(raw[i]!);
  }
  const first = out[0] ?? '';
  const family = out.length > 1 ? out[out.length - 1]! : '';
  const mid = out.slice(1, -1);
  return { firstName: first, fatherName: mid[0] ?? '', grandfatherName: mid.slice(1).join(' '), familyName: family };
}
export const fullName = (c: Pick<Citizen, 'firstName' | 'fatherName' | 'grandfatherName' | 'familyName'>) =>
  [c.firstName, c.fatherName, c.grandfatherName, c.familyName].filter(Boolean).join(' ');

/** A 9-digit ID whose last digit is the Luhn check digit (the format of Palestinian ID numbers). */
export function luhnOk(id: string) {
  if (!/^\d{9}$/.test(id)) return false;
  let sum = 0;
  for (let i = 0; i < 9; i++) { let d = Number(id[i]) * (i % 2 ? 2 : 1); if (d > 9) d -= 9; sum += d; }
  return sum % 10 === 0;
}
export function makeId(rand: () => number, taken: Set<string>) {
  for (;;) {
    const body = `${['4', '8', '9'][Math.floor(rand() * 3)]}${String(Math.floor(rand() * 1e7)).padStart(7, '0')}`;
    for (let c = 0; c <= 9; c++) { const id = body + c; if (luhnOk(id)) { if (!taken.has(id)) { taken.add(id); return id; } break; } }
  }
}

type Row = Omit<Citizen, 'updatedAt'>;
const midYear = (y: number) => new Date(Date.UTC(y, 6, 1));

/**
 * Rebuilds the registry from scratch: everyone already registered in a camp (giving an ID to those
 * who lack one, as a real registry would have it), plus `extra` families living outside the camps so
 * that new registrations can be tried against it.
 */
export async function rebuildCivilRegistry(extra = 400) {
  let s = 77001;
  const rand = () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
  const pick = <T,>(a: readonly T[]) => a[Math.floor(rand() * a.length)]!;
  const int = (a: number, b: number) => a + Math.floor(rand() * (b - a + 1));

  const hh = await prisma.household.findMany({ include: { members: { orderBy: { id: 'asc' } } }, orderBy: { id: 'asc' } });
  const taken = new Set<string>(hh.flatMap((h) => h.members.map((m) => m.nationalId).filter((x): x is string => !!x)));
  for (const h of hh) taken.add(h.headNationalId);
  const rows = new Map<string, Row>();
  const put = (r: Row) => { if (!rows.has(r.nationalId)) rows.set(r.nationalId, r); return r.nationalId; };

  for (const h of hh) {
    const ids = new Map<number, string>();
    for (const m of h.members) ids.set(m.id, m.relation === 'رب الأسرة' ? h.headNationalId : m.nationalId ?? makeId(rand, taken));
    const head = h.members.find((m) => m.relation === 'رب الأسرة') ?? h.members[0];
    if (!head) continue;
    const headId = ids.get(head.id)!;
    const spouse = h.members.find((m) => m.relation === 'زوجة' || m.relation === 'زوج');
    const spouseId = spouse ? ids.get(spouse.id)! : null;
    const father = head.sex === 'M' ? headId : spouse?.sex === 'M' ? spouseId : null;
    const mother = head.sex === 'F' ? headId : spouse?.sex === 'F' ? spouseId : null;
    const grandma = h.members.find((m) => m.relation === 'أم رب الأسرة');
    const headParts = nameParts(head.name);
    for (const m of h.members) {
      const p = nameParts(m.name);
      const child = m.relation === 'ابن' || m.relation === 'ابنة';
      // Children inherit their grandfather's name from the head's father.
      if (child && !p.grandfatherName && head.sex === 'M') p.grandfatherName = headParts.fatherName;
      put({
        nationalId: ids.get(m.id)!, ...p, sex: m.sex, birthDate: m.birthDate ?? midYear(m.birthYear),
        maritalStatus: m.maritalStatus, lifeStatus: m.lifeStatus || 'حي', birthPlace: h.origin, source: 'registry',
        fatherId: child ? father : null,
        motherId: child ? mother : m === head && grandma ? ids.get(grandma.id)! : null,
        spouseId: m === head ? spouseId : m === spouse ? headId : null,
      });
    }
  }

  // Families who are not (yet) in any camp.
  const MEN = ['محمد', 'أحمد', 'محمود', 'خالد', 'إبراهيم', 'يوسف', 'سامي', 'رامي', 'وائل', 'ماهر', 'عماد', 'باسل', 'نضال', 'هشام', 'طارق', 'جهاد', 'عبد الرحمن', 'عبد الله', 'مصطفى', 'إسماعيل'];
  const WOMEN = ['فاطمة', 'آمنة', 'سعاد', 'نعمة', 'هدى', 'رنا', 'سماح', 'منى', 'وفاء', 'إيمان', 'أسماء', 'ريم', 'عبير', 'نسرين', 'خلود', 'سهى', 'دعاء', 'ولاء'];
  const BOYS = ['آدم', 'كريم', 'زين', 'مالك', 'سليم', 'حمزة', 'ليث', 'يامن', 'عمار', 'أنس', 'عمر', 'علي'];
  const GIRLS = ['جنى', 'لين', 'سارة', 'تالا', 'مريم', 'هيا', 'ميار', 'روان', 'شهد', 'ملك', 'نور', 'رهف'];
  const FAMILIES = ['أبو سالم', 'النجار', 'الحلو', 'شعبان', 'العطار', 'أبو جراد', 'المصري', 'حمدان', 'الشوا', 'عياد', 'الدحدوح', 'أبو عيشة', 'قديح', 'البطش', 'الأغا', 'الفرا', 'أبو شمالة', 'السقا', 'بركة', 'الهمص', 'أبو طير', 'العمور', 'اللوح', 'أبو ندى'];
  const PLACES = ['شمال غزة', 'مدينة غزة', 'رفح', 'خانيونس', 'بيت حانون', 'جباليا', 'بيت لاهيا', 'الشجاعية', 'دير البلح', 'النصيرات'];
  const NOW = 2026;
  for (let f = 0; f < extra; f++) {
    const family = pick(FAMILIES), place = pick(PLACES);
    const grandpa = pick(MEN), dad = pick(MEN), dadBorn = int(1960, 2000);
    const dadId = makeId(rand, taken), momId = makeId(rand, taken);
    const widow = rand() < 0.1;
    put({ nationalId: dadId, firstName: dad, fatherName: grandpa, grandfatherName: pick(MEN), familyName: family, sex: 'M', birthDate: new Date(Date.UTC(dadBorn, int(0, 11), int(1, 28))), maritalStatus: 'متزوج', lifeStatus: widow ? 'متوفى' : 'حي', fatherId: null, motherId: null, spouseId: momId, birthPlace: place, source: 'registry' });
    put({ nationalId: momId, firstName: pick(WOMEN), fatherName: pick(MEN), grandfatherName: pick(MEN), familyName: pick(FAMILIES), sex: 'F', birthDate: new Date(Date.UTC(dadBorn + int(0, 7), int(0, 11), int(1, 28))), maritalStatus: widow ? 'أرمل' : 'متزوج', lifeStatus: 'حي', fatherId: null, motherId: null, spouseId: dadId, birthPlace: place, source: 'registry' });
    const kids = int(0, 7);
    let year = Math.min(NOW - 1, dadBorn + int(21, 30));
    for (let k = 0; k < kids && year <= NOW; k++) {
      const boy = rand() < 0.5;
      const born = new Date(Date.UTC(year, int(0, 11), int(1, 28)));
      const age = NOW - year;
      put({ nationalId: makeId(rand, taken), firstName: boy ? pick(BOYS) : pick(GIRLS), fatherName: dad, grandfatherName: grandpa, familyName: family, sex: boy ? 'M' : 'F', birthDate: born, maritalStatus: age >= 18 && rand() < 0.3 ? 'متزوج' : 'أعزب', lifeStatus: rand() < 0.03 ? 'متوفى' : 'حي', fatherId: dadId, motherId: momId, spouseId: null, birthPlace: place, source: 'registry' });
      year += int(1, 3);
    }
  }

  await prisma.citizen.deleteMany();
  const all = [...rows.values()];
  for (let i = 0; i < all.length; i += 2000) await prisma.citizen.createMany({ data: all.slice(i, i + 2000), skipDuplicates: true });
  return all.length;
}

/** After a family is saved in a camp, the registry learns anyone it did not know (source = field). */
export async function learnFromHousehold(householdId: number) {
  try {
    const h = await prisma.household.findUnique({ where: { id: householdId }, include: { members: true } });
    if (!h) return;
    const head = h.members.find((m) => m.relation === 'رب الأسرة');
    const spouse = h.members.find((m) => m.relation === 'زوجة' || m.relation === 'زوج');
    const known = new Set((await prisma.citizen.findMany({ where: { nationalId: { in: h.members.map((m) => m.nationalId).filter((x): x is string => !!x) } }, select: { nationalId: true } })).map((c) => c.nationalId));
    const father = head?.sex === 'M' ? head.nationalId : spouse?.sex === 'M' ? spouse.nationalId : null;
    const mother = head?.sex === 'F' ? head.nationalId : spouse?.sex === 'F' ? spouse.nationalId : null;
    for (const m of h.members) {
      if (!m.nationalId) continue;
      const child = m.relation === 'ابن' || m.relation === 'ابنة';
      if (known.has(m.nationalId)) {
        await prisma.citizen.update({ where: { nationalId: m.nationalId }, data: { lifeStatus: m.lifeStatus, ...(m.maritalStatus ? { maritalStatus: m.maritalStatus } : {}) } });
        continue;
      }
      await prisma.citizen.create({ data: {
        nationalId: m.nationalId, ...nameParts(m.name), sex: m.sex, birthDate: m.birthDate ?? midYear(m.birthYear), maritalStatus: m.maritalStatus, lifeStatus: m.lifeStatus,
        fatherId: child ? father : null, motherId: child ? mother : null, spouseId: m === head ? spouse?.nationalId ?? null : m === spouse ? head?.nationalId ?? null : null,
        birthPlace: h.origin, source: 'field',
      } });
    }
  } catch (e) { console.error('civil registry learn failed', e); }
}

const relationTo = (me: Citizen, other: Citizen) =>
  other.nationalId === me.spouseId || other.spouseId === me.nationalId ? (other.sex === 'F' ? 'زوجة' : 'زوج')
    : other.fatherId === me.nationalId || other.motherId === me.nationalId ? (other.sex === 'F' ? 'ابنة' : 'ابن')
      : other.nationalId === me.motherId ? 'أم رب الأسرة' : other.nationalId === me.fatherId ? 'أب رب الأسرة' : 'قريب';

export const citizenView = (c: Citizen) => ({
  nationalId: c.nationalId, name: fullName(c), firstName: c.firstName, fatherName: c.fatherName, grandfatherName: c.grandfatherName, familyName: c.familyName,
  sex: c.sex, birthDate: c.birthDate ? c.birthDate.toISOString().slice(0, 10) : null, age: c.birthDate ? ageOf({ birthDate: c.birthDate, birthYear: c.birthDate.getUTCFullYear() }) : null,
  maritalStatus: c.maritalStatus, lifeStatus: c.lifeStatus, living: isLiving(c), birthPlace: c.birthPlace, source: c.source,
  fatherId: c.fatherId, motherId: c.motherId, spouseId: c.spouseId, validId: luhnOk(c.nationalId),
});

/** Where (if anywhere) each of these IDs is already registered in a camp. */
async function placements(ids: string[]) {
  const [heads, persons] = await Promise.all([
    prisma.household.findMany({ where: { headNationalId: { in: ids } }, select: { id: true, code: true, headNationalId: true, campId: true, camp: { select: { name: true } } } }),
    prisma.person.findMany({ where: { nationalId: { in: ids } }, select: { nationalId: true, relation: true, household: { select: { id: true, code: true, campId: true, camp: { select: { name: true } } } } } }),
  ]);
  const out = new Map<string, { householdId: number; code: string; campId: number; campName: string; asHead: boolean }>();
  for (const p of persons) if (p.nationalId) out.set(p.nationalId, { householdId: p.household.id, code: p.household.code, campId: p.household.campId, campName: p.household.camp.name, asHead: p.relation === 'رب الأسرة' });
  for (const h of heads) out.set(h.headNationalId, { householdId: h.id, code: h.code, campId: h.campId, campName: h.camp.name, asHead: true });
  return out;
}

/** One person and their immediate family (spouse, children, and a widowed mother living with them). */
export async function lookupFamily(nationalId: string) {
  const me = await prisma.citizen.findUnique({ where: { nationalId } });
  if (!me) return null;
  const rel = await prisma.citizen.findMany({
    where: { OR: [
      { fatherId: nationalId }, { motherId: nationalId }, { spouseId: nationalId },
      ...(me.spouseId ? [{ nationalId: me.spouseId }] : []),
      ...(me.fatherId ? [{ nationalId: me.fatherId }] : []), ...(me.motherId ? [{ nationalId: me.motherId }] : []),
    ] },
  });
  const order = ['زوجة', 'زوج', 'ابن', 'ابنة', 'أم رب الأسرة', 'أب رب الأسرة', 'قريب'];
  const family = rel.filter((c) => c.nationalId !== nationalId).map((c) => ({ ...citizenView(c), relation: relationTo(me, c) }))
    .sort((a, b) => order.indexOf(a.relation) - order.indexOf(b.relation) || (a.birthDate ?? '').localeCompare(b.birthDate ?? ''));
  const where = await placements([nationalId, ...family.map((f) => f.nationalId)]);
  return {
    citizen: { ...citizenView(me), registered: where.get(nationalId) ?? null },
    family: family.map((f) => ({ ...f, registered: where.get(f.nationalId) ?? null })),
  };
}
