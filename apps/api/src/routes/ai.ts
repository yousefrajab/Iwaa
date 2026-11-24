import { LEVEL_RANGE } from '@iwaa/shared';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.ts';
import { allow, scopedCampIds } from '../lib/auth.ts';
import { HttpError } from '../lib/errors.ts';
import type { Prisma } from '../generated/prisma/client.ts';
import { aiEnabled, aiProvider, aiRemaining, claude, takeAiQuota, textOf, type Block, type Msg, type ToolDef } from '../services/ai.ts';
import { periodSnapshot, projectSnapshot } from '../services/official.ts';
import { buildAidReport } from './received.ts';

/**
 * The AI assistant. The model never sees a family's name or ID number: it asks questions of the data through a small set of
 * tools (counts, filters, aid progress) that run on the server inside the user's own camps, and sees only numbers and codes.
 * The names shown in the answer's table are attached by the server afterwards.
 */
export const aiRouter = Router();
aiRouter.use(allow('ai.use'));

aiRouter.get('/status', (req, res) => res.json({ enabled: aiEnabled(), provider: aiProvider(), remaining: aiRemaining(req.user!.id) }));

const TOOLS: ToolDef[] = [
  {
    name: 'query_families',
    description: 'Count and list registered families (households) with filters. Always inside the user\'s own camps. Use it for any question about families or people counts. Returns total families, total persons, optional grouping and an optional list.',
    input_schema: {
      type: 'object',
      properties: {
        camp: { type: 'string', description: 'Camp name or part of it (Arabic). Omit for all of the user\'s camps.' },
        femaleHeaded: { type: 'boolean', description: 'Head of family is a woman' },
        noIncome: { type: 'boolean' },
        hasOrphans: { type: 'boolean' }, hasDisabled: { type: 'boolean', description: 'Member with disability or injury' }, hasChronic: { type: 'boolean' }, hasPregnant: { type: 'boolean' },
        hasUnder5: { type: 'boolean', description: 'Has a child under 5' }, hasElderly: { type: 'boolean', description: 'Has a member aged 65+' },
        minSize: { type: 'integer' }, maxSize: { type: 'integer' },
        level: { type: 'string', enum: ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'], description: 'Vulnerability level: حرجة/عالية/متوسطة/منخفضة' },
        neverReceivedAid: { type: 'boolean' }, daysSinceAidAtLeast: { type: 'integer', description: 'No aid for at least N days (or never)' },
        receivedProjectId: { type: 'integer' }, notReceivedProjectId: { type: 'integer' },
        verification: { type: 'string', enum: ['PENDING', 'VERIFIED', 'REJECTED'] },
        residesInCamp: { type: 'boolean' },
        groupBy: { type: 'string', enum: ['camp', 'level', 'verification'], description: 'Break the total down' },
        list: { type: 'boolean', description: 'Also return up to `limit` families (the user will see their names in a table)' },
        limit: { type: 'integer', description: 'Max families listed (default 20, max 50)' },
        sortBy: { type: 'string', enum: ['vulnerability', 'size', 'lastAid'] },
      },
    },
  },
  { name: 'aid_progress', description: 'Aid projects in the user\'s camps: donor, aid type, quota, delivered, percentage. Optionally one project.', input_schema: { type: 'object', properties: { projectId: { type: 'integer' } } } },
  { name: 'reference', description: 'The user\'s camps (with ids and family counts) and aid projects (with ids): use it to find an id from a name before filtering by project.', input_schema: { type: 'object', properties: {} } },
];

const SYSTEM = (role: string) => `أنت «مساعد إيواء»: مساعد لإدارة مخيمات الإيواء والإغاثة، تجيب بالعربية الفصحى المبسّطة وبإيجاز.
قواعدك:
- لا تجب عن أي رقم إلا من نتائج الأدوات. لا تخمّن ولا تخترع بيانات.
- استخدم الأدوات للأسئلة عن الأسر والأفراد والمساعدات. لتحويل اسم مشروع إلى رقم استعمل أداة reference أولًا.
- نتائجك تخص نطاق صلاحيات المستخدم (${role}) فقط، وخاطبه بصيغة «مخيماتك»؛ لا تقل إنها «كل المنصة» إلا إن كانت كذلك.
- لا تطلب ولا تذكر أسماء أسر أو أرقام هوية؛ لا ترى هذه البيانات. إن أردت عرض أسر فاستعمل list=true وسيعرض النظام الأسماء في جدول للمستخدم، فاكتفِ بوصف النتيجة.
- إن كان السؤال خارج نطاق بيانات المخيمات والمساعدات فاعتذر بلطف.
- اذكر المعيار المستعمل عندما يكون غامضًا (مثلًا: «حرجة» تعني هشاشة 70 فأكثر).
اليوم: ${new Date().toISOString().slice(0, 10)}.`;

const levelWhere = (l: keyof typeof LEVEL_RANGE): Prisma.HouseholdWhereInput => ({ vulnerability: { gte: LEVEL_RANGE[l][0], lte: LEVEL_RANGE[l][1] } });

function buildWhere(a: Record<string, unknown>, camps: number[], campIds: number[]): Prisma.HouseholdWhereInput {
  const year = new Date().getFullYear();
  const and: Prisma.HouseholdWhereInput[] = [{ campId: { in: campIds.length ? campIds : camps } }];
  const alive: Prisma.PersonWhereInput = { lifeStatus: { not: 'متوفى' } };
  const mem = (w: Prisma.PersonWhereInput) => and.push({ members: { some: { ...alive, ...w } } });
  if (a.femaleHeaded !== undefined) and.push({ femaleHeaded: !!a.femaleHeaded });
  if (a.noIncome !== undefined) and.push({ noIncome: !!a.noIncome });
  if (a.hasOrphans) mem({ orphan: true });
  if (a.hasDisabled) mem({ OR: [{ disability: { not: null } }, { injury: { not: null } }] });
  if (a.hasChronic) mem({ chronic: { not: null } });
  if (a.hasPregnant) mem({ pregnant: true });
  if (a.hasUnder5) mem({ birthYear: { gte: year - 4 } });
  if (a.hasElderly) mem({ birthYear: { lte: year - 65 } });
  if (typeof a.minSize === 'number') and.push({ size: { gte: a.minSize } });
  if (typeof a.maxSize === 'number') and.push({ size: { lte: a.maxSize } });
  if (typeof a.level === 'string' && a.level in LEVEL_RANGE) and.push(levelWhere(a.level as keyof typeof LEVEL_RANGE));
  if (a.neverReceivedAid) and.push({ lastAidAt: null });
  if (typeof a.daysSinceAidAtLeast === 'number') and.push({ OR: [{ lastAidAt: null }, { lastAidAt: { lte: new Date(Date.now() - a.daysSinceAidAtLeast * 86_400_000) } }] });
  if (typeof a.receivedProjectId === 'number') and.push({ deliveries: { some: { projectId: a.receivedProjectId } } });
  if (typeof a.notReceivedProjectId === 'number') and.push({ deliveries: { none: { projectId: a.notReceivedProjectId } } });
  if (a.verification === 'PENDING' || a.verification === 'VERIFIED' || a.verification === 'REJECTED') and.push({ verification: a.verification });
  if (typeof a.residesInCamp === 'boolean') and.push({ residesInCamp: a.residesInCamp });
  return { AND: and };
}

type Listed = { id: number; code: string; headName: string; camp: string; size: number; vulnerability: number };

async function runTool(name: string, input: Record<string, unknown>, camps: number[], listed: { rows: Listed[]; total: number }) {
  if (name === 'reference') {
    const [c, p] = await Promise.all([
      prisma.camp.findMany({ where: { id: { in: camps } }, select: { id: true, name: true, _count: { select: { households: true } } } }),
      prisma.project.findMany({ where: { quotas: { some: { campId: { in: camps } } } }, select: { id: true, name: true, aidType: true, aidLabel: true }, orderBy: { id: 'desc' }, take: 60 }),
    ]);
    return { camps: c.map((x) => ({ id: x.id, name: x.name, families: x._count.households })), projects: p.map((x) => ({ id: x.id, name: x.name, aid: x.aidLabel ?? x.aidType })) };
  }
  if (name === 'aid_progress') {
    const r = await buildAidReport(camps, {});
    const rows = r.rows.filter((x) => !input.projectId || x.id === input.projectId);
    return { totals: r.totals, projects: rows.slice(0, 40).map((x) => ({ id: x.id, name: x.name, donor: x.donor, aid: x.aid, quota: x.quota, delivered: x.delivered, pct: x.pct })) };
  }
  if (name !== 'query_families') throw new Error(`أداة غير معروفة: ${name}`);
  let campIds = camps;
  if (typeof input.camp === 'string' && input.camp.trim()) {
    const m = await prisma.camp.findMany({ where: { id: { in: camps }, name: { contains: input.camp.trim() } }, select: { id: true } });
    if (!m.length) return { error: `لا يوجد مخيم باسم «${input.camp}» في نطاقك.` };
    campIds = m.map((x) => x.id);
  }
  const where = buildWhere(input, camps, campIds);
  const [total, agg] = await Promise.all([prisma.household.count({ where }), prisma.household.aggregate({ where, _sum: { size: true } })]);
  const out: Record<string, unknown> = { totalFamilies: total, totalPersons: agg._sum.size ?? 0 };
  if (input.groupBy === 'camp') {
    const g = await prisma.household.groupBy({ by: ['campId'], where, _count: { _all: true } });
    const names = await prisma.camp.findMany({ where: { id: { in: g.map((x) => x.campId) } }, select: { id: true, name: true } });
    out.groups = g.map((x) => ({ camp: names.find((n) => n.id === x.campId)?.name, families: x._count._all }));
  } else if (input.groupBy === 'verification') {
    const g = await prisma.household.groupBy({ by: ['verification'], where, _count: { _all: true } });
    out.groups = g.map((x) => ({ verification: x.verification, families: x._count._all }));
  } else if (input.groupBy === 'level') {
    const levels = Object.keys(LEVEL_RANGE) as (keyof typeof LEVEL_RANGE)[];
    out.groups = await Promise.all(levels.map(async (l) => ({ level: l, families: await prisma.household.count({ where: { AND: [where, levelWhere(l)] } }) })));
  }
  if (input.list) {
    const limit = Math.min(50, Math.max(1, Number(input.limit) || 20));
    const orderBy: Prisma.HouseholdOrderByWithRelationInput = input.sortBy === 'size' ? { size: 'desc' } : input.sortBy === 'lastAid' ? { lastAidAt: { sort: 'asc', nulls: 'first' } } : { vulnerability: 'desc' };
    const rows = await prisma.household.findMany({ where, orderBy, take: limit, select: { id: true, code: true, headName: true, size: true, vulnerability: true, camp: { select: { name: true } } } });
    listed.rows = rows.map((r) => ({ id: r.id, code: r.code, headName: r.headName, camp: r.camp.name, size: r.size, vulnerability: r.vulnerability }));
    listed.total = total;
    // The model gets codes and numbers only, never names.
    out.listed = rows.map((r) => ({ code: r.code, size: r.size, vulnerability: r.vulnerability, camp: r.camp.name }));
    out.note = 'تُعرض أسماء هذه الأسر للمستخدم في جدول؛ لا تذكر أسماء.';
  }
  return out;
}

aiRouter.post('/ask', async (req, res) => {
  const b = z.object({ question: z.string().trim().min(2, 'اكتب سؤالك.').max(500), history: z.array(z.object({ q: z.string().max(500), a: z.string().max(2000) })).max(4).default([]) }).parse(req.body);
  if (!aiEnabled()) throw new HttpError(503, 'المساعد الذكي غير مفعّل بعد: يلزم إضافة مفتاح GEMINI_API_KEY (أو ANTHROPIC_API_KEY) في إعدادات الخادم.');
  takeAiQuota(req.user!.id);
  const camps = await scopedCampIds(req.user!);
  const messages: Msg[] = [...b.history.flatMap((h): Msg[] => [{ role: 'user', content: h.q }, { role: 'assistant', content: h.a }]), { role: 'user', content: b.question }];
  const listed = { rows: [] as Listed[], total: 0 };
  const used: string[] = [];
  let answer = '';
  for (let step = 0; step < 6; step++) {
    const r = await claude({ system: SYSTEM(req.user!.role), messages, tools: TOOLS, maxTokens: 1024 });
    const calls = r.content.filter((c): c is Extract<Block, { type: 'tool_use' }> => c.type === 'tool_use');
    if (!calls.length) { answer = textOf(r.content); break; }
    messages.push({ role: 'assistant', content: r.content });
    const results: Block[] = [];
    for (const c of calls) {
      used.push(c.name);
      try { results.push({ type: 'tool_result', tool_use_id: c.id, content: JSON.stringify(await runTool(c.name, c.input, camps, listed)) }); }
      catch (e) { results.push({ type: 'tool_result', tool_use_id: c.id, content: String((e as Error).message), is_error: true }); }
    }
    messages.push({ role: 'user', content: results });
  }
  if (!answer) answer = 'لم أتمكن من إنهاء الإجابة، جرّب صياغة أبسط للسؤال.';
  await prisma.auditLog.create({ data: { userId: req.user!.id, action: 'ai.ask', entity: 'system', entityId: 0, data: { question: b.question, tools: used } } });
  res.json({ answer, rows: listed.rows, listedTotal: listed.total, tools: used });
});

/** A draft of the notes paragraph of an official report, written from the report's own numbers. */
const draftBody = z.object({ kind: z.enum(['PROJECT', 'PERIOD']), projectId: z.number().int().optional(), campId: z.number().int().optional(), from: z.string().optional(), to: z.string().optional(), aid: z.string().max(10).optional() });

aiRouter.post('/draft-notes', async (req, res) => {
  const b = draftBody.parse(req.body);
  const scoped = await scopedCampIds(req.user!);
  if (b.campId && !scoped.includes(b.campId)) throw new HttpError(403, 'هذا المخيم خارج نطاقك.');
  const camps = b.campId ? [b.campId] : scoped;
  let facts: Record<string, unknown>;
  let fallback: string;
  if (b.kind === 'PROJECT') {
    if (!b.projectId) throw new HttpError(422, 'اختر المشروع أولًا.');
    const s = await projectSnapshot(b.projectId, camps);
    const slow = s.camps.filter((c) => c.pct < 70).map((c) => `${c.name} (${c.pct}%)`);
    facts = { المشروع: s.project.name, الجهة_المانحة: s.project.donor, نوع_المساعدة: s.project.aid, الحصة: s.totals.quota, المسلَّم: s.totals.delivered, نسبة_الإنجاز: s.totals.pct, أسر_استفادت: s.totals.families, أفراد: s.totals.persons, مخيمات: s.camps.map((c) => ({ المخيم: c.name, الإنجاز: c.pct, المسلَّم: c.delivered })), من_المستفيدين: { أسر_تعيلها_نساء: s.beneficiaries.femaleHeaded, أسر_فيها_ذوو_إعاقة: s.beneficiaries.disabled, أسر_فيها_أيتام: s.beneficiaries.orphans, أسر_فيها_حوامل: s.beneficiaries.pregnant, أسر_بهشاشة_حرجة: s.beneficiaries.levels.CRITICAL }, طرق_الإثبات: s.methods };
    fallback = `بلغ إجمالي المسلَّم ${s.totals.delivered} من أصل ${s.totals.quota} (${s.totals.pct}%) في مشروع «${s.project.name}»، واستفادت ${s.totals.families} أسرة (${s.totals.persons} فردًا) في ${s.totals.camps} مخيم(ات).${s.beneficiaries.femaleHeaded ? ` منها ${s.beneficiaries.femaleHeaded} أسرة تعيلها امرأة.` : ''}${slow.length ? ` وتحتاج إلى متابعة المخيمات التالية لانخفاض نسبة الإنجاز: ${slow.join('، ')}.` : ' وقد جرى التسليم في جميع المخيمات بمستوى مرضٍ.'} نشكر ${s.project.donor} على دعمها.`;
  } else {
    const s = await periodSnapshot(camps, b.from, b.to, b.aid);
    if (!s.totals.projects) throw new HttpError(422, 'لا مشاريع ضمن هذه الفترة والنطاق.');
    facts = { الفترة: `${b.from ?? 'البداية'} إلى ${b.to ?? 'اليوم'}`, المشاريع: s.totals.projects, الحصص: s.totals.quota, المسلَّم: s.totals.delivered, نسبة_الإنجاز: s.totals.pct, أسر_استفادت: s.totals.families, حسب_النوع: s.byAid, حسب_الجهة_المانحة: s.byDonor };
    fallback = `خلال الفترة نُفِّذ ${s.totals.projects} مشروعًا بإجمالي ${s.totals.delivered} مسلَّمًا من أصل ${s.totals.quota} (${s.totals.pct}%)، استفادت منها ${s.totals.families} أسرة. نشكر الجهات المانحة على دعمها المتواصل.`;
  }
  if (!aiEnabled()) return void res.json({ text: fallback.slice(0, 1500), source: 'template' });
  takeAiQuota(req.user!.id);
  const r = await claude({
    system: 'تكتب فقرة «ملاحظات» رسمية قصيرة (من 3 إلى 5 جمل، أقل من 900 حرف) في تقرير إغاثي موجّه لجهة مانحة، بالعربية الفصحى وبنبرة مهنية. التزم حرفيًا بالأرقام المعطاة ولا تخترع أرقامًا أو أسبابًا أو تحديات أو توصيات غير مذكورة. نبّه على المخيمات الأقل إنجازًا إن وُجدت، واذكر الفئات الأشد حاجة المستفادة، واختم بشكر الجهة المانحة. أعد الفقرة فقط بلا عنوان ولا قوائم ولا رموز تنسيق، وبالعربية دون كلمات إنجليزية. اكتب كل الأرقام والنسب بالأرقام كما هي في البيانات (مثل 3,782 و62%) ولا تكتبها بالحروف ولا تقرّبها أو تغيّرها.',
    messages: [{ role: 'user', content: JSON.stringify(facts) }], maxTokens: 1200,
  });
  res.json({ text: textOf(r.content).slice(0, 1500), source: 'ai' });
});
