import { deriveFamily, householdSchema, isLiving, missingFields, type HouseholdInput } from '@iwaa/shared';
import { prisma } from '../db.ts';
import { learnFromHousehold } from './civil.ts';
import { campStaff, notify } from './notify.ts';
import type { SessionUser } from '../lib/auth.ts';
import { scopedCampIds } from '../lib/auth.ts';
import { HttpError } from '../lib/errors.ts';
import { rescore } from './delivery.ts';

/** The next free household code (IW-10001, IW-10002, …). */
export async function nextCode(offset = 0) {
  const rows = await prisma.$queryRaw<{ n: number | null }[]>`SELECT MAX(CAST(SUBSTRING(code, 4) AS UNSIGNED)) n FROM Household`;
  return `IW-${Number(rows[0]?.n ?? 10000) + 1 + offset}`;
}

/** A tent position inside the camp when none was picked on the map: near the centre, spread a little. */
function placeInCamp(camp: { latitude: number; longitude: number; areaSqm: number }) {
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
export async function saveHousehold(user: SessionUser, raw: HouseholdInput, id?: number, source: 'form' | 'import' = 'form') {
  const input = householdSchema.parse(raw);
  const camps = await scopedCampIds(user);
  if (!camps.includes(input.campId)) throw new HttpError(403, 'هذا المخيم خارج نطاق صلاحياتك.');
  if (!input.members.some((m) => m.relation === 'رب الأسرة')) throw new HttpError(422, 'يجب أن يكون رب الأسرة ضمن قائمة الأفراد.');
  const clash = await prisma.household.findFirst({ where: { headNationalId: input.headNationalId, ...(id ? { NOT: { id } } : {}) }, include: { camp: true } });
  if (clash) throw new HttpError(409, `رقم الهوية ${input.headNationalId} مسجّل لأسرة أخرى (${clash.code} في ${clash.camp.name}).`);

  const camp = await prisma.camp.findUniqueOrThrow({ where: { id: input.campId } });
  const existing = id ? await prisma.household.findFirst({ where: { id, campId: { in: camps } } }) : null;
  if (id && !existing) throw new HttpError(404, 'هذه الأسرة غير موجودة أو خارج نطاق صلاحياتك.');
  const moved = existing && existing.campId !== input.campId;
  const pos = input.latitude && input.longitude ? { latitude: input.latitude, longitude: input.longitude } : existing && !moved ? { latitude: existing.latitude, longitude: existing.longitude } : placeInCamp(camp);
  // A full birth date fixes the year; then widowhood and orphanhood follow from who has died.
  const previous = existing ? await prisma.person.findMany({ where: { householdId: existing.id }, select: { nationalId: true, name: true, joinedOn: true } }) : [];
  const members = deriveFamily(input.members.map(({ id: _id, ...m }) => ({ ...m, birthYear: m.birthDate ? m.birthDate.getFullYear() : m.birthYear })))
    .map((m) => ({ ...m, joinedOn: previous.find((p) => (m.nationalId && p.nationalId === m.nationalId) || p.name === m.name)?.joinedOn ?? new Date() }));
  const missing = missingFields({ phone: input.phone, members });
  const data = {
    campId: input.campId, headName: input.headName, headNationalId: input.headNationalId, phone: input.phone, altPhone: input.altPhone, femaleHeaded: input.femaleHeaded,
    noIncome: input.noIncome, origin: input.origin, displacedOn: input.displacedOn, shelterUnit: input.shelterUnit, ...pos,
    size: members.filter(isLiving).length, missing, incomplete: missing.length > 0,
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
  await prisma.auditLog.create({ data: { userId: user.id, action: existing ? 'household.update' : `household.create.${source}`, entity: 'household', entityId: saved.id, data: { code: saved.code, members: members.length } } });
  void learnFromHousehold(saved.id);
  if (!existing && source === 'form') {
    const camp = await prisma.camp.findUnique({ where: { id: input.campId }, select: { name: true } });
    void notify(await campStaff(input.campId, user.id), { kind: 'household', title: `أسرة جديدة في ${camp?.name ?? 'المخيم'}`, body: `سجّل ${user.name} أسرة ${input.headName} (${members.length} أفراد) — بانتظار التحقق.`, link: `/households/${saved.id}` });
  } else if (existing && existing.campId !== input.campId) {
    const [from, to] = await Promise.all([prisma.camp.findUnique({ where: { id: existing.campId } }), prisma.camp.findUnique({ where: { id: input.campId } })]);
    const who = new Set([...(await campStaff(existing.campId, user.id)), ...(await campStaff(input.campId, user.id))]);
    void notify(who, { kind: 'household', title: 'انتقال أسرة بين المخيمات', body: `انتقلت أسرة ${input.headName} من ${from?.name ?? '—'} إلى ${to?.name ?? '—'}.`, link: `/households/${saved.id}` });
  }
  return prisma.household.findUniqueOrThrow({ where: { id: saved.id } });
}
