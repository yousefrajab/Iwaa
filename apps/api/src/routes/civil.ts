import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.ts';
import type { Prisma } from '../generated/prisma/client.ts';
import { allow } from '../lib/auth.ts';
import { HttpError, notFound } from '../lib/errors.ts';
import { citizenView, fullName, lookupFamily, luhnOk, nameParts } from '../services/civil.ts';

/** The civil registry: look people up by ID (to fill the registration form) and keep the records. */
export const civilRouter = Router();
civilRouter.use(allow('civil.view'));

const ID = z.string().regex(/^\d{9}$/, 'رقم الهوية 9 أرقام');

civilRouter.get('/lookup/:id', async (req, res) => {
  const id = ID.parse(req.params.id);
  const found = await lookupFamily(id);
  if (!found) throw notFound('رقم الهوية غير موجود في السجل المدني.');
  res.json(found);
});

civilRouter.get('/stats', async (_req, res) => {
  const [total, women, deceased, field, inCamps] = await Promise.all([
    prisma.citizen.count(), prisma.citizen.count({ where: { sex: 'F' } }), prisma.citizen.count({ where: { lifeStatus: 'متوفى' } }),
    prisma.citizen.count({ where: { source: 'field' } }), prisma.person.count({ where: { nationalId: { not: null } } }),
  ]);
  const kids = await prisma.citizen.count({ where: { birthDate: { gt: new Date(Date.UTC(new Date().getUTCFullYear() - 18, new Date().getUTCMonth(), new Date().getUTCDate())) } } });
  res.json({ total, women, men: total - women, deceased, children: kids, field, inCamps, outside: Math.max(0, total - inCamps) });
});

/** A few heads of family who are in the registry but in no camp yet — handy to try a new registration. */
civilRouter.get('/samples', async (_req, res) => {
  const heads = await prisma.citizen.findMany({ where: { sex: 'M', spouseId: { not: null }, lifeStatus: 'حي', source: 'registry' }, orderBy: { nationalId: 'desc' }, take: 60 });
  const ids = heads.map((h) => h.nationalId);
  const used = new Set([
    ...(await prisma.household.findMany({ where: { headNationalId: { in: ids } }, select: { headNationalId: true } })).map((h) => h.headNationalId),
    ...(await prisma.person.findMany({ where: { nationalId: { in: ids } }, select: { nationalId: true } })).map((p) => p.nationalId!),
  ]);
  res.json({ samples: heads.filter((h) => !used.has(h.nationalId)).slice(0, 6).map((h) => ({ nationalId: h.nationalId, name: fullName(h) })) });
});

civilRouter.get('/', async (req, res) => {
  const q = z.object({ q: z.string().trim().max(60).optional(), sex: z.enum(['M', 'F']).optional(), life: z.enum(['حي', 'متوفى', 'مفقود', 'معتقل']).optional(), page: z.coerce.number().int().min(1).default(1) }).parse(req.query);
  const words = (q.q ?? '').split(/\s+/).filter(Boolean);
  const where: Prisma.CitizenWhereInput = {
    ...(q.sex ? { sex: q.sex } : {}), ...(q.life ? { lifeStatus: q.life } : {}),
    ...(words.length === 1 && /^\d+$/.test(words[0]!) ? { nationalId: { startsWith: words[0] } }
      : words.length ? { AND: words.map((w) => ({ OR: [{ firstName: { contains: w } }, { fatherName: { contains: w } }, { grandfatherName: { contains: w } }, { familyName: { contains: w } }] })) } : {}),
  };
  const take = 30;
  const [total, list] = await Promise.all([prisma.citizen.count({ where }), prisma.citizen.findMany({ where, orderBy: [{ familyName: 'asc' }, { firstName: 'asc' }], skip: (q.page - 1) * take, take })]);
  res.json({ total, pages: Math.max(1, Math.ceil(total / take)), page: q.page, citizens: list.map(citizenView) });
});

const citizenSchema = z.object({
  nationalId: ID,
  firstName: z.string().trim().min(2, 'الاسم الأول مطلوب').max(40),
  fatherName: z.string().trim().min(2, 'اسم الأب مطلوب').max(40),
  grandfatherName: z.string().trim().max(40).default(''),
  familyName: z.string().trim().min(2, 'اسم العائلة مطلوب').max(60),
  sex: z.enum(['M', 'F']),
  birthDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  maritalStatus: z.string().max(20).nullable().optional(),
  lifeStatus: z.enum(['حي', 'متوفى', 'مفقود', 'معتقل']).default('حي'),
  birthPlace: z.string().trim().max(60).nullable().optional(),
  fatherId: ID.nullable().optional().or(z.literal('').transform(() => null)),
  motherId: ID.nullable().optional().or(z.literal('').transform(() => null)),
  spouseId: ID.nullable().optional().or(z.literal('').transform(() => null)),
});

async function save(raw: unknown, existing?: string) {
  const c = citizenSchema.parse(raw);
  if (existing && c.nationalId !== existing) throw new HttpError(422, 'لا يمكن تغيير رقم الهوية.');
  for (const [k, v] of [['fatherId', c.fatherId], ['motherId', c.motherId], ['spouseId', c.spouseId]] as const) {
    if (v && v === c.nationalId) throw new HttpError(422, 'لا يمكن ربط الشخص بنفسه.');
    if (v && !(await prisma.citizen.findUnique({ where: { nationalId: v } }))) throw new HttpError(422, `رقم ${k === 'fatherId' ? 'الأب' : k === 'motherId' ? 'الأم' : 'الزوج/ة'} غير موجود في السجل.`);
  }
  const data = { ...c, birthDate: c.birthDate ? new Date(`${c.birthDate}T00:00:00Z`) : null, maritalStatus: c.maritalStatus ?? null, birthPlace: c.birthPlace ?? null, fatherId: c.fatherId ?? null, motherId: c.motherId ?? null, spouseId: c.spouseId ?? null };
  const saved = existing
    ? await prisma.citizen.update({ where: { nationalId: existing }, data })
    : await prisma.citizen.create({ data: { ...data, source: 'registry' } });
  // Marriage is mutual.
  if (saved.spouseId) await prisma.citizen.update({ where: { nationalId: saved.spouseId }, data: { spouseId: saved.nationalId } });
  return saved;
}

civilRouter.post('/', allow('civil.manage'), async (req, res) => {
  const id = ID.parse(req.body?.nationalId);
  if (await prisma.citizen.findUnique({ where: { nationalId: id } })) throw new HttpError(409, 'رقم الهوية مسجّل مسبقًا في السجل المدني.');
  if (!luhnOk(id) && !req.body?.force) throw new HttpError(422, 'رقم الهوية غير صحيح (خانة التحقق لا تطابق). تأكد منه.');
  const c = await save(req.body);
  await prisma.auditLog.create({ data: { userId: req.user!.id, action: 'civil.create', entity: 'citizen', data: { nationalId: c.nationalId } } });
  res.status(201).json({ citizen: citizenView(c) });
});

civilRouter.put('/:id', allow('civil.manage'), async (req, res) => {
  const id = ID.parse(req.params.id);
  if (!(await prisma.citizen.findUnique({ where: { nationalId: id } }))) throw notFound('غير موجود في السجل.');
  const c = await save({ ...req.body, nationalId: id }, id);
  await prisma.auditLog.create({ data: { userId: req.user!.id, action: 'civil.update', entity: 'citizen', data: { nationalId: id } } });
  res.json({ citizen: citizenView(c) });
});

/** Splits a typed full name the way the registry does (used by the add form). */
civilRouter.get('/split', (req, res) => { res.json(nameParts(String(req.query.name ?? ''))); });
