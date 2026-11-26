import { ageOf, CAMP_POSITIONS, randomPointInPolygon, nameKey, nameParts, registrationIssues, deriveFamily, householdSchema, isLiving, missingFields, type HouseholdInput } from '@iwaa/shared';
import { prisma } from '../db.ts';
import { learnFromHousehold } from './civil.ts';
import { campMonitors, sectionAt } from './geo.ts';
import { campStaff, notify } from './notify.ts';
import type { SessionUser } from '../lib/auth.ts';
import { scopedCampIds } from '../lib/auth.ts';
import { describeChanges } from './changes.ts';
import { checkNewFamily } from './alerts.ts';
import { applyPendingDeliveries } from './history.ts';
import { HttpError } from '../lib/errors.ts';
import { rescore } from './delivery.ts';

/** The next free household code (IW-10001, IW-10002, …). */
export async function nextCode(offset = 0) {
  const rows = await prisma.$queryRaw<{ n: number | null }[]>`SELECT MAX(CAST(SUBSTRING(code, 4) AS UNSIGNED)) n FROM Household`;
  return `IW-${Number(rows[0]?.n ?? 10000) + 1 + offset}`;
}

/** A tent position inside the camp when none was picked on the map: near the centre, spread a little. */
export function placeInCamp(camp: { latitude: number; longitude: number; areaSqm: number; boundary?: unknown }, section?: { boundary?: unknown } | null) {
  // Inside the declared section when it is drawn, else inside the camp's own outline; only without any outline, around the centre.
  const pt = (section?.boundary ? randomPointInPolygon(section.boundary as never) : null) ?? randomPointInPolygon(camp.boundary as never);
  if (pt) return { latitude: pt[0], longitude: pt[1] };
  const r = Math.sqrt((camp.areaSqm * 2.4) / Math.PI) * 0.6;
  const a = Math.random() * Math.PI * 2, d = Math.sqrt(Math.random()) * r;
  return {
    latitude: camp.latitude + (Math.sin(a) * d * 0.85) / 111320,
    longitude: camp.longitude + (Math.cos(a) * d * 1.25) / (111320 * Math.cos((camp.latitude * Math.PI) / 180)),
  };
}

/**
 * Creates a household or replaces an existing one's details and members. Checks that the camp is in the
 * user's scope, that the head is listed among the members, and that no other household uses the ID.
 */
/** A family registered from outside the camp because of a camp role is also listed in the camp's staff roster. */
export async function syncOutsideStaff(byId: number, householdId: number) {
  const h = await prisma.household.findFirst({ where: { id: householdId } });
  if (!h) return;
  const link = await prisma.campStaff.findFirst({ where: { householdId } });
  const isPosition = !h.residesInCamp && h.outsideRole && (CAMP_POSITIONS as readonly string[]).includes(h.outsideRole) && h.outsideRole !== 'أخرى';
  if (isPosition) {
    const data = { campId: h.campId, name: h.headName, nationalId: h.headNationalId, phone: h.phone, position: h.outsideRole!, livesInCamp: false, householdId: h.id, active: true };
    if (link) await prisma.campStaff.update({ where: { id: link.id }, data });
    else await prisma.campStaff.create({ data: { ...data, byId, note: 'أُضيف تلقائيًا من تسجيل الأسرة (مقيم خارج المخيم)' } });
  } else if (link && h.residesInCamp && !link.livesInCamp) {
    await prisma.campStaff.update({ where: { id: link.id }, data: { livesInCamp: true } });
  }
}

export async function saveHousehold(user: SessionUser, raw: HouseholdInput, id?: number, source: 'form' | 'import' = 'form') {
  const input = householdSchema.parse(raw);
  const camps = await scopedCampIds(user);
  if (!camps.includes(input.campId)) throw new HttpError(403, 'هذا المخيم خارج نطاق صلاحياتك.');
  if (!input.members.some((m) => m.relation === 'رب الأسرة')) throw new HttpError(422, 'يجب أن يكون رب الأسرة ضمن قائمة الأفراد.');
  // The head's ID may belong to no other family — including one in the trash (restore it instead).
  const clash = await prisma.household.findFirst({ where: { headNationalId: input.headNationalId, OR: [{ deletedAt: null }, { deletedAt: { not: null } }], ...(id ? { NOT: { id } } : {}) }, include: { camp: true } });
  if (clash) throw new HttpError(409, clash.deletedAt
    ? `رقم الهوية ${input.headNationalId} لأسرة في المحذوفات (${clash.code} — ${clash.camp.name}). استرجعها من المحذوفات بدل تسجيلها من جديد.`
    : `رقم الهوية ${input.headNationalId} مسجّل لأسرة أخرى (${clash.code} في ${clash.camp.name}).`);
  // A person belongs to one family only.
  const memberIds = input.members.map((m) => (m.relation === 'رب الأسرة' ? input.headNationalId : m.nationalId)).filter((x): x is string => !!x);
  const taken = await prisma.person.findFirst({ where: { nationalId: { in: memberIds }, ...(id ? { householdId: { not: id } } : {}) }, include: { household: { include: { camp: true } } } });
  if (taken) throw new HttpError(409, `${taken.name} (${taken.nationalId}) مسجّل في أسرة أخرى: ${taken.household.headName} — ${taken.household.code} في ${taken.household.camp.name}.`);
  // Imports too: a new family's people must all have four-part names (the form checks this itself).
  if (source === 'import' && !id) {
    const short = input.members.find((m) => nameParts(m.name) < 4);
    if (short) throw new HttpError(422, `الاسم «${short.name}» ليس رباعيًا: يجب أن يكون الاسم + الأب + الجد + العائلة.`);
  }
  // The same full (four-part) name cannot belong to two people on the platform: it catches a person registered twice.
  if (source === 'form') {
    // Only names that are new to this family are checked: editing an existing record never trips over its old names.
    const had = new Set(id ? (await prisma.person.findMany({ where: { householdId: id }, select: { name: true } })).map((p) => nameKey(p.name)) : []);
    for (const m of input.members) {
      if (nameParts(m.name) < 4 || had.has(nameKey(m.name))) continue;
      const parts = nameKey(m.name).split(' ');
      const same = await prisma.person.findMany({ where: { name: { contains: parts[0]! }, AND: [{ name: { contains: parts[parts.length - 1]! } }], ...(id ? { householdId: { not: id } } : {}) }, include: { household: { include: { camp: { select: { name: true } } } } }, take: 60 });
      const hit = same.find((p) => nameKey(p.name) === nameKey(m.name));
      if (hit) throw new HttpError(409, `الاسم «${m.name.trim()}» مسجّل مسبقًا لشخص آخر: أسرة ${hit.household.headName} (${hit.household.code} — ${hit.household.camp.name}). الاسم الرباعي لا يتكرر؛ إن كان نفس الشخص فافتح أسرته بدل تسجيله من جديد.`);
    }
  }
  if (!input.residesInCamp && !input.outsideRole) throw new HttpError(422, 'حدّد دور الأسرة المسجّلة من خارج المخيم.');
  // Registering by hand must be complete and correct before it goes to oversight (imports may arrive incomplete).
  if (source === 'form') {
    // IDs already on file are not re-checked (only newly typed ones must carry a valid check digit).
    const onFile = new Set<string>();
    if (id) {
      const before = await prisma.household.findFirst({ where: { id }, select: { headNationalId: true, members: { select: { nationalId: true } } } });
      for (const x of [before?.headNationalId, ...(before?.members.map((m) => m.nationalId) ?? [])]) if (x) onFile.add(x);
    }
    const oldNames = new Set(id ? (await prisma.person.findMany({ where: { householdId: id }, select: { name: true } })).map((p) => nameKey(p.name)) : []);
    const { errors } = registrationIssues({ ...input, isWife: !!(input.husbandNationalId || input.husbandName), members: input.members.map((m) => ({ ...m, birthYear: m.birthDate ? m.birthDate.getFullYear() : m.birthYear })) }, onFile, oldNames);
    if (errors.length) throw new HttpError(422, `لا يمكن الحفظ قبل تصحيح ${errors.length === 1 ? 'ما يلي' : `${errors.length} أمور`}: ${errors.join(' • ')}`);
  }

  const camp = await prisma.camp.findUniqueOrThrow({ where: { id: input.campId } });
  const existing = id ? await prisma.household.findFirst({ where: { id, campId: { in: camps } } }) : null;
  if (id && !existing) throw new HttpError(404, 'هذه الأسرة غير موجودة أو خارج نطاق صلاحياتك.');
  const moved = existing && existing.campId !== input.campId;
  const real = !!(input.latitude && input.longitude);
  const sec = input.sectionId ? await prisma.campSection.findFirst({ where: { id: input.sectionId, campId: input.campId } }) : null;
  if (input.sectionId && !sec) throw new HttpError(422, 'القاطع ليس من هذا المخيم.');
  // A tent without a real position is placed inside its declared section; changing the section moves such a tent into the new one.
  const keep = existing && !moved && !(existing.approxPosition && sec && existing.sectionId !== sec.id);
  const pos = real ? { latitude: input.latitude!, longitude: input.longitude!, approxPosition: false } : keep ? { latitude: existing!.latitude, longitude: existing!.longitude, approxPosition: existing!.approxPosition } : { ...placeInCamp(camp, sec), approxPosition: true };
  // A full birth date fixes the year; then widowhood and orphanhood follow from who has died.
  const previous = existing ? await prisma.person.findMany({ where: { householdId: existing.id }, select: { nationalId: true, name: true, joinedOn: true } }) : [];
  const beforeMembers = existing ? await prisma.person.findMany({ where: { householdId: existing.id }, orderBy: { id: 'asc' } }) : [];
  const members = deriveFamily(input.members.map(({ id: _id, ...m }) => ({ ...m, birthYear: m.birthDate ? m.birthDate.getFullYear() : m.birthYear })))
    .map((m) => ({ ...m, joinedOn: previous.find((p) => (m.nationalId && p.nationalId === m.nationalId) || p.name === m.name)?.joinedOn ?? new Date() }));
  const missing = missingFields({ phone: input.phone, husbandNationalId: input.husbandNationalId, members: members.map((m) => (m.relation === 'رب الأسرة' && !m.nationalId ? { ...m, nationalId: input.headNationalId } : m)) });
  const data = {
    campId: input.campId, headName: input.headName, headNationalId: input.headNationalId, husbandName: input.husbandNationalId ? input.husbandName : null, husbandNationalId: input.husbandNationalId, phone: input.phone, altPhone: input.altPhone, femaleHeaded: input.femaleHeaded,
    noIncome: input.noIncome, origin: input.origin, displacedOn: input.displacedOn, shelterUnit: input.shelterUnit, ...pos, ...(sec ? { sectionId: sec.id } : {}),
    size: members.filter(isLiving).length, missing, incomplete: missing.length > 0,
    residesInCamp: input.residesInCamp, outsideRole: input.residesInCamp ? null : input.outsideRole, outsideNote: input.residesInCamp ? null : input.outsideNote,
    // Any change to a family goes back to the camp's oversight member for approval.
    ...(existing ? { verification: 'PENDING' as const } : {}),
  };

  const saved = await prisma.$transaction(async (tx) => {
    if (existing) {
      await tx.person.deleteMany({ where: { householdId: existing.id } });
      const h = await tx.household.update({ where: { id: existing.id }, data: { ...data, members: { create: members } } });
      if (moved) {
        // Moving to another camp closes the old stay and opens a new one.
        await tx.residence.updateMany({ where: { householdId: h.id, until: null }, data: { until: new Date() } });
        await tx.residence.create({ data: { householdId: h.id, campId: input.campId, byId: user.id } });
      }
      return h;
    }
    return tx.household.create({ data: { ...data, code: await nextCode(), verification: 'PENDING', createdById: user.id, members: { create: members }, residences: { create: { campId: input.campId, byId: user.id } } } });
  });
  await rescore(saved.id);
  await linkPolygamy(saved.id, existing?.husbandHouseholdId ?? null);
  // A wife registered as head of her own household in a polygamous marriage is flagged even before her husband's details are known.
  if (members.some((m) => m.relation === 'رب الأسرة' && m.sex === 'F' && m.maritalStatus === 'متعدد الزوجات')) await prisma.household.update({ where: { id: saved.id }, data: { polygamous: true } });
  // Polygamy: the husband belongs in the wife's household with fewer members; move him there if this save made another one the smaller.
  let husbandMoved: Awaited<ReturnType<typeof balanceHusband>> = null;
  for (const hid of new Set([saved.husbandNationalId, ...members.filter((m) => m.relation === 'زوج').map((m) => m.nationalId)].filter((x): x is string => !!x))) husbandMoved ??= await balanceHusband(hid, user.id);
  // Aid this family (or one of its members) received before the platform, kept by ID number, now attaches to its file.
  await applyPendingDeliveries(saved.id);
  if (!existing && source === 'form') void checkNewFamily(saved.id).then(async (found) => { if (found.length) void notify(await campMonitors(saved.campId), { campId: saved.campId, kind: 'household', title: `تنبيه: أسرة ${saved.headName} قد تكون مكررة`, body: found.join(' · '), link: '/alerts' }); });
  await prisma.auditLog.create({ data: { userId: user.id, action: existing ? 'household.update' : `household.create.${source}`, entity: 'household', entityId: saved.id, data: { code: saved.code, members: members.length, ...(existing ? { changes: describeChanges({ family: existing, members: beforeMembers.map((m) => ({ ...m, nationalId: m.relation === 'رب الأسرة' ? existing.headNationalId : m.nationalId })) }, { family: { headName: data.headName, phone: data.phone, altPhone: data.altPhone, origin: data.origin, campId: data.campId, femaleHeaded: data.femaleHeaded, noIncome: data.noIncome, residesInCamp: data.residesInCamp, outsideRole: data.outsideRole, husbandName: data.husbandName, husbandNationalId: data.husbandNationalId }, members: members.map((m) => ({ ...m, nationalId: m.relation === 'رب الأسرة' ? input.headNationalId : m.nationalId, birthDate: m.birthDate ?? null }) as never) }) } : {}) } } });
  void learnFromHousehold(saved.id);
  // File the tent under the section drawn around it.
  // (a placeholder position says nothing about the section: it keeps the declared one)
  const sectionId = saved.approxPosition || sec ? null : await sectionAt(input.campId, saved.latitude, saved.longitude);
  if (sectionId && sectionId !== saved.sectionId) await prisma.household.update({ where: { id: saved.id }, data: { sectionId } });
  await syncOutsideStaff(user.id, saved.id);
  // Missing data: tell whoever can fix it, and open the family at the first thing to fix when they click.
  if (missing.length && source === 'import') {
    // Imports report once per file (see the importer); here only the family's own record is flagged.
  } else if (missing.length) {
    void notify([user.id], { campId: input.campId, kind: 'household', title: `بيانات ناقصة: أسرة ${input.headName}`, body: `${missing.slice(0, 3).join('، ')}${missing.length > 3 ? ` و${missing.length - 3} أخرى` : ''} — اضغط لاستكمالها.`, link: `/households/${saved.id}/edit?fix=1` });
  }
  if (existing && existing.verification !== 'PENDING') {
    void notify(await campMonitors(input.campId), { campId: input.campId, kind: 'household', title: `تعديل على أسرة ${existing.verification === 'VERIFIED' ? 'معتمدة' : 'مرفوضة'} — بانتظار اعتمادك`, body: `عدّل ${user.name} بيانات أسرة ${input.headName} (${saved.code}).`, link: `/households/${saved.id}` });
  }
  if (!existing && source === 'form') {
    const camp = await prisma.camp.findUnique({ where: { id: input.campId }, select: { name: true } });
    void notify(await campStaff(input.campId, user.id), { campId: input.campId, kind: 'household', title: `أسرة جديدة في ${camp?.name ?? 'المخيم'}`, body: `سجّل ${user.name} أسرة ${input.headName} (${members.length} أفراد) — بانتظار اعتماد الرقابة.`, link: `/households/${saved.id}` });
    void notify(await campMonitors(input.campId), { campId: input.campId, kind: 'household', title: `أسرة جديدة بانتظار الاعتماد — ${camp?.name ?? ''}`, body: `${input.headName} (${members.length} أفراد)، سجّلها ${user.name}.`, link: '/oversight?tab=families' });
  } else if (existing && existing.campId !== input.campId) {
    const [from, to] = await Promise.all([prisma.camp.findUnique({ where: { id: existing.campId } }), prisma.camp.findUnique({ where: { id: input.campId } })]);
    const who = new Set([...(await campStaff(existing.campId, user.id)), ...(await campStaff(input.campId, user.id))]);
    void notify(who, { kind: 'household', title: 'انتقال أسرة بين المخيمات', body: `انتقلت أسرة ${input.headName} من ${from?.name ?? '—'} إلى ${to?.name ?? '—'}.`, link: `/households/${saved.id}` });
  }
  const out = await prisma.household.findUniqueOrThrow({ where: { id: saved.id } });
  // What the screen needs to say right away: was it new, was it already approved/rejected, what is still missing.
  return Object.assign(out, { created: !existing, wasVerification: existing?.verification ?? null, missingCount: missing.length, husbandMoved });
}

/**
 * Turns what a person typed or scanned into a household: its IW- code, or the 9-digit ID number of the
 * head or any member (children included). Returns the household or null.
 */
export async function findByCodeOrId(input: string) {
  const v = input.trim().toUpperCase();
  if (/^IW-\d{4,6}$/.test(v)) return prisma.household.findUnique({ where: { code: v } });
  if (/^\d{9}$/.test(v)) {
    const head = await prisma.household.findFirst({ where: { headNationalId: v } });
    if (head) return head;
    const p = await prisma.person.findFirst({ where: { nationalId: v }, select: { householdId: true } });
    return p ? prisma.household.findFirst({ where: { id: p.householdId } }) : null;
  }
  return null;
}


/**
 * Polygamy links, kept in step on every save. A wife's household names her husband (by ID); when he is registered in
 * another household (as its head or a member) the two are linked, and every household of the marriage is marked
 * `polygamous`. Works in either order: registering the husband's household later links the wives already waiting.
 */
export async function linkPolygamy(hid: number, previousHusbandHh: number | null = null) {
  const h = await prisma.household.findUnique({ where: { id: hid }, include: { members: { select: { nationalId: true } } } });
  if (!h) return;
  const mine = [h.headNationalId, ...h.members.map((m) => m.nationalId)].filter((x): x is string => !!x);
  // (a) This is a wife's household: find the household where her husband is registered.
  let husbandHh: number | null = null;
  if (h.husbandNationalId) {
    const a = await findByCodeOrId(h.husbandNationalId);
    if (a && a.id !== h.id) husbandHh = a.id;
  }
  // (b) This household holds a husband: link the wives already registered that name him.
  const wives = await prisma.household.findMany({ where: { husbandNationalId: { in: mine }, NOT: { id: h.id } }, select: { id: true } });
  if (wives.length) await prisma.household.updateMany({ where: { id: { in: wives.map((w) => w.id) } }, data: { husbandHouseholdId: h.id, polygamous: true } });
  await prisma.household.update({ where: { id: h.id }, data: { husbandHouseholdId: husbandHh, polygamous: !!h.husbandNationalId || wives.length > 0 } });
  // The husband's household is polygamous too (and stops being, if its last wife was unlinked).
  for (const other of new Set([husbandHh, previousHusbandHh].filter((x): x is number => !!x))) {
    const o = await prisma.household.findUnique({ where: { id: other }, include: { members: { select: { nationalId: true } } } });
    if (!o) continue;
    const ids = [o.headNationalId, ...o.members.map((m) => m.nationalId)].filter((x): x is string => !!x);
    const n = await prisma.household.count({ where: { husbandNationalId: { in: ids }, NOT: { id: o.id } } });
    await prisma.household.update({ where: { id: o.id }, data: { polygamous: n > 0 || !!o.husbandNationalId } });
  }
}

/** The marriage this household belongs to (null when it is not polygamous): the husband and the other households. */
export async function polygamyOf(h: { id: number; headName: string; headNationalId: string; husbandName: string | null; husbandNationalId: string | null }, members: { name: string; nationalId: string | null }[], scope: number[]) {
  const mine = [h.headNationalId, ...members.map((m) => m.nationalId)].filter((x): x is string => !!x);
  let husbandId = h.husbandNationalId;
  if (!husbandId) husbandId = (await prisma.household.findFirst({ where: { husbandNationalId: { in: mine }, NOT: { id: h.id } }, select: { husbandNationalId: true } }))?.husbandNationalId ?? null;
  if (!husbandId) return null;
  const [wives, hub] = await Promise.all([
    prisma.household.findMany({ where: { husbandNationalId: husbandId, NOT: { id: h.id } }, include: { camp: { select: { name: true } } } }),
    findByCodeOrId(husbandId),
  ]);
  const hubOther = hub && hub.id !== h.id ? hub : null;
  const name = h.husbandNationalId ? h.husbandName ?? hubOther?.headName ?? '' : husbandId === h.headNationalId ? h.headName : members.find((m) => m.nationalId === husbandId)?.name ?? '';
  const others = [
    ...(hubOther ? [{ h: hubOther, camp: (await prisma.camp.findUnique({ where: { id: hubOther.campId }, select: { name: true } }))?.name ?? '', role: 'أسرة الزوج' }] : []),
    ...wives.map((w) => ({ h: w, camp: w.camp.name, role: 'أسرة زوجة' })),
  ];
  const visible = others.filter((o) => scope.includes(o.h.campId));
  return {
    husband: { name, nationalId: husbandId, isThis: husbandId === h.headNationalId || members.some((m) => m.nationalId === husbandId) },
    isWife: !!h.husbandNationalId,
    others: visible.map((o) => ({ id: o.h.id, code: o.h.code, headName: o.h.headName, size: o.h.size, camp: o.camp, role: o.role })),
    hidden: others.length - visible.length,
  };
}

/**
 * A polygamous marriage as one picture: the husband, and every wife's household with her children. The husband is a
 * member of only one of the households (the one with fewer members); in the others he is just named.
 */
export async function marriageView(seedId: number, scope: number[]) {
  const seed = await prisma.household.findFirst({ where: { id: seedId, campId: { in: scope }, deletedAt: null }, include: { members: true } });
  if (!seed) return null;
  const pg = await polygamyOf(seed, seed.members, scope);
  if (!pg) return null;
  const ids = [seed.id, ...pg.others.map((o) => o.id)];
  const hhs = await prisma.household.findMany({ where: { id: { in: ids }, campId: { in: scope }, deletedAt: null }, include: { members: { orderBy: { id: 'asc' } }, camp: { select: { name: true } } }, orderBy: { id: 'asc' } });
  const husbandId = pg.husband.nationalId;
  const rows = hhs.map((h) => {
    const living = h.members.filter((m) => m.lifeStatus !== 'متوفى');
    return {
      id: h.id, code: h.code, headName: h.headName, headNationalId: h.headNationalId, size: h.size, camp: h.camp.name, current: h.id === seed.id,
      husbandHere: h.headNationalId === husbandId || h.members.some((m) => m.nationalId === husbandId),
      husbandNamed: h.husbandNationalId === husbandId,
      children: living.filter((m) => m.relation === 'ابن' || m.relation === 'ابنة').map((m) => ({ id: m.id, name: m.name, sex: m.sex, age: ageOf(m) })).sort((a, b) => b.age - a.age),
      others: living.filter((m) => !['رب الأسرة', 'ابن', 'ابنة'].includes(m.relation) && m.nationalId !== husbandId).length,
    };
  });
  // The rule: he is registered in the household with fewer members (counting that household without him).
  const holder = rows.find((r) => r.husbandHere);
  const husbandInSmaller = !holder || rows.every((r) => r.id === holder.id || holder.size - 1 <= r.size);
  return { husband: { name: pg.husband.name, nationalId: husbandId }, households: rows, hidden: pg.hidden, husbandInSmaller };
}

/**
 * Polygamy: the husband is a member of only one of his wives' households — the one with fewer members (counted without
 * him) — and in the others he is just named. After any save this moves him to the smaller household of the same camp
 * (strictly smaller, so a tie never makes him jump back and forth). Both households go back for approval and are re-scored.
 */
export async function balanceHusband(husbandId: string, userId: number | null) {
  if (!/^\d{9}$/.test(husbandId)) return null;
  const hhs = await prisma.household.findMany({
    where: { deletedAt: null, OR: [{ husbandNationalId: husbandId }, { members: { some: { nationalId: husbandId, relation: 'زوج' } } }] },
    include: { members: true },
  });
  const holder = hhs.find((h) => h.members.some((m) => m.nationalId === husbandId && m.relation === 'زوج'));
  if (!holder || hhs.length < 2) return null;
  const without = (h: (typeof hhs)[number]) => h.members.filter((m) => isLiving(m) && m.nationalId !== husbandId).length;
  // Only wives in the same camp: a move never changes which camp he is counted in.
  const candidates = hhs.filter((h) => h.id !== holder.id && h.campId === holder.campId && h.husbandNationalId === husbandId).sort((a, b) => without(a) - without(b) || a.id - b.id);
  const target = candidates[0];
  if (!target || !(without(target) < without(holder))) return null;
  const man = holder.members.find((m) => m.nationalId === husbandId && m.relation === 'زوج')!;
  const back = (v: string) => (v === 'VERIFIED' ? { verification: 'PENDING' as const, verifyNote: 'نُقل الزوج تلقائيًا بين أسرتي زوجتيه (يُسجَّل في الأسرة الأقل عددًا)' } : {});
  await prisma.$transaction([
    prisma.person.update({ where: { id: man.id }, data: { householdId: target.id } }),
    prisma.household.update({ where: { id: target.id }, data: { husbandName: null, husbandNationalId: null, ...back(target.verification) } }),
    prisma.household.update({ where: { id: holder.id }, data: { husbandName: man.name, husbandNationalId: husbandId, ...back(holder.verification) } }),
    prisma.auditLog.create({ data: { userId, action: 'household.husband.move', entity: 'household', entityId: target.id, data: { husband: man.name, from: holder.code, to: target.code, reason: 'الزوج في الأسرة الأقل عددًا' } } }),
  ]);
  for (const id of [target.id, holder.id]) {
    await rescore(id);
    const h = await prisma.household.findUniqueOrThrow({ where: { id }, include: { members: true } });
    const missing = missingFields({ phone: h.phone, husbandNationalId: h.husbandNationalId, members: h.members.map((m) => (m.relation === 'رب الأسرة' && !m.nationalId ? { ...m, nationalId: h.headNationalId } : m)) });
    await prisma.household.update({ where: { id }, data: { missing, incomplete: missing.length > 0 } });
    await linkPolygamy(id);
  }
  return { husband: man.name, from: { id: holder.id, headName: holder.headName }, to: { id: target.id, headName: target.headName } };
}
