import { createHash } from 'node:crypto';
import { prisma } from '../db.ts';
import { idNear, nameSim, normAr, tokens } from './fuzzy.ts';

/**
 * Duplicate and fraud signals, computed from the data on demand (nothing is stored until oversight reviews one):
 *  SHARED_PHONE · SAME_TENT · DUPLICATE_PERSON · DOUBLE_AID · RAPID_AGENT · REJECTED_RECEIVED
 * Each signal lists the families involved; oversight confirms it (a real problem) or dismisses it (harmless), with a note.
 */
export const ALERT_TYPES = {
  SHARED_PHONE: { label: 'جوال مشترك بين عدة أسر', hint: 'ثلاث أسر أو أكثر مسجّلة بنفس رقم الجوال: قد يكون تسجيلًا وهميًا لأسر متعددة.' },
  SAME_TENT: { label: 'خيمتان في نفس الموقع', hint: 'أسرتان أو أكثر مثبّتتان على نفس نقطة الخريطة (أقل من 20 سم): قد تكون أسرة سُجّلت مرتين.' },
  DUPLICATE_PERSON: { label: 'شخص مكرر في أسرتين', hint: 'نفس الاسم الرباعي وتاريخ الميلاد في أسرتين مختلفتين.' },
  SIMILAR_PERSON: { label: 'اسم متشابه (اختلاف إملائي)', hint: 'شخصان في أسرتين مختلفتين باسمين متقاربين جدًا (همزة، تاء مربوطة، ترتيب الأسماء…) مع نفس الميلاد أو هوية متقاربة: غالبًا نفس الشخص سُجّل مرتين.' },
  DOUBLE_AID: { label: 'نفس المساعدة مرتين خلال أسبوع', hint: 'استلمت الأسرة نفس نوع المساعدة من مشروعين مختلفين في أقل من 7 أيام.' },
  RAPID_AGENT: { label: 'تسليم سريع بشكل غير طبيعي', hint: 'مندوب سجّل 40 عملية تسليم أو أكثر خلال 10 دقائق.' },
  REJECTED_RECEIVED: { label: 'أسرة مرفوضة استلمت بعد رفضها', hint: 'سُجّل لها تسليم بعد أن رفضتها الرقابة.' },
} as const;
export type AlertType = keyof typeof ALERT_TYPES;
export type Alert = { key: string; type: AlertType; severity: 'high' | 'medium' | 'low'; title: string; detail: string; households: number[]; meta?: Record<string, unknown> };

const k = (type: string, parts: (string | number)[]) => `${type}:${createHash('md5').update(parts.join('|')).digest('hex').slice(0, 16)}`;
const ids = (s: string | null) => (s ?? '').split(',').map(Number).filter(Boolean);
type R = Record<string, unknown>;

/**
 * The same person registered twice under a different spelling. People are grouped by sex, birth year, the first two letters of the first name and the initial of the family name (a cheap first cut),
 * then names are compared with the Arabic-aware similarity. Cached for five minutes: it reads every person.
 */
let fuzzyCache: { at: number; alerts: Alert[] } | null = null;
let fuzzyBusy: Promise<Alert[]> | null = null;
export async function fuzzyPeople(): Promise<Alert[]> {
  // Stale results are served at once while a fresh pass runs in the background, so the page never waits for the scan.
  if (fuzzyCache) { if (Date.now() - fuzzyCache.at > 5 * 60_000 && !fuzzyBusy) fuzzyBusy = scanPeople().finally(() => { fuzzyBusy = null; }); return fuzzyCache.alerts; }
  return (fuzzyBusy ??= scanPeople().finally(() => { fuzzyBusy = null; }));
}
export const warmFuzzy = () => void fuzzyPeople().catch(() => undefined);
async function scanPeople(): Promise<Alert[]> {
  const rows = await prisma.$queryRaw<R[]>`SELECT p.id, p.householdId hid, p.name, p.sex, p.birthYear yr, p.birthDate bd, p.nationalId nid FROM Person p JOIN Household h ON h.id = p.householdId WHERE h.deletedAt IS NULL AND p.lifeStatus <> 'متوفى'`;
  type P = { id: number; hid: number; raw: string; t: string[]; norm: string; sex: string; yr: number; bd: string | null; nid: string | null };
  const people: P[] = rows.map((r) => ({ id: Number(r.id), hid: Number(r.hid), raw: String(r.name), t: tokens(String(r.name)), norm: normAr(String(r.name)), sex: String(r.sex), yr: Number(r.yr), bd: r.bd ? new Date(r.bd as Date).toISOString().slice(0, 10) : null, nid: r.nid ? String(r.nid) : null }))
    .filter((p) => p.t.length >= 3);
  const blocks = new Map<string, P[]>();
  for (const p of people) { const key = `${p.sex}${p.yr}|${p.t[0].slice(0, 2)}|${p.t[p.t.length - 1][0]}`; (blocks.get(key) ?? blocks.set(key, []).get(key)!).push(p); }
  const found = new Map<string, Alert & { score: number }>();
  const consider = (a: P, b: P) => {
    if (a.hid === b.hid) return;
    const sim = nameSim(a.t, b.t);
    const sameDate = !!a.bd && a.bd === b.bd;
    const idSame = !!a.nid && a.nid === b.nid;
    const near = !!a.nid && !!b.nid && idNear(a.nid, b.nid);
    // The exact same spelling with the same birth date is already reported as DUPLICATE_PERSON.
    if (a.raw.trim().toLowerCase() === b.raw.trim().toLowerCase() && sameDate && !idSame) return;
    const hit = (sim >= 0.88 && sameDate) || (sim >= 0.8 && (near || idSame)) || (idSame && sim >= 0.6) || (sim >= 0.94 && a.sex === b.sex && a.yr === b.yr && !(a.bd && b.bd && a.bd !== b.bd));
    if (!hit) return;
    const why = [`تشابه الاسمين ${Math.round(sim * 100)}%`, ...(sim >= 0.999 ? ['الاسمان متطابقان بعد توحيد الإملاء'] : []), sameDate ? 'نفس تاريخ الميلاد' : 'نفس سنة الميلاد', ...(idSame ? ['نفس رقم الهوية'] : near ? ['رقما الهوية يختلفان بخانة واحدة'] : [])];
    const score = Math.round(Math.min(1, sim * 0.75 + (sameDate ? 0.15 : 0.05) + (idSame ? 0.2 : near ? 0.12 : 0)) * 100);
    const [x, y] = a.id < b.id ? [a, b] : [b, a];
    const key = k('SIMILAR_PERSON', [x.id, y.id]);
    if (!found.has(key)) found.set(key, { key, type: 'SIMILAR_PERSON', severity: score >= 90 ? 'high' : 'medium', title: `«${x.raw}» ≈ «${y.raw}»`, detail: why.join(' · '), households: [x.hid, y.hid], meta: { score, why }, score });
  };
  for (const list of blocks.values()) {
    await new Promise((r) => setImmediate(r)); // let other requests through between blocks
    if (list.length > 1500) continue;
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const a = list[i], b = list[j];
      consider(a, b);
    }
  }
  // The same ID number under two households, whatever the year or the spelling.
  const byId = new Map<string, P[]>();
  for (const p of people) if (p.nid) (byId.get(p.nid) ?? byId.set(p.nid, []).get(p.nid)!).push(p);
  for (const list of byId.values()) if (list.length > 1 && list.length < 8) for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) consider(list[i], list[j]);
  const alerts = [...found.values()].sort((a, b) => b.score - a.score).slice(0, 150);
  fuzzyCache = { at: Date.now(), alerts };
  return alerts;
}

export async function computeAlerts(): Promise<Alert[]> {
  const out: Alert[] = [];
  out.push(...(await fuzzyPeople()));
  const [phones, tents, people, aid, agents, rejected] = await Promise.all([
    prisma.$queryRaw<R[]>`SELECT phone, COUNT(*) n, GROUP_CONCAT(id) ids FROM Household WHERE deletedAt IS NULL AND phone <> '' GROUP BY phone HAVING n >= 3 ORDER BY n DESC LIMIT 300`,
    prisma.$queryRaw<R[]>`SELECT campId, COUNT(*) n, GROUP_CONCAT(id) ids FROM Household WHERE deletedAt IS NULL AND residesInCamp = 1 GROUP BY campId, ROUND(latitude, 6), ROUND(longitude, 6) HAVING n >= 2 LIMIT 300`,
    prisma.$queryRaw<R[]>`SELECT LOWER(TRIM(p.name)) nm, p.birthDate bd, COUNT(DISTINCT p.householdId) n, GROUP_CONCAT(DISTINCT p.householdId) ids FROM Person p JOIN Household h ON h.id = p.householdId WHERE h.deletedAt IS NULL AND p.birthDate IS NOT NULL AND CHAR_LENGTH(TRIM(p.name)) - CHAR_LENGTH(REPLACE(TRIM(p.name), ' ', '')) >= 3 GROUP BY nm, bd HAVING n >= 2 LIMIT 300`,
    prisma.$queryRaw<R[]>`SELECT a.householdId hid, p1.name n1, p2.name n2, p1.aidType aid, a.deliveredAt d1, b.deliveredAt d2, a.projectId pa, b.projectId pb FROM Delivery a JOIN Delivery b ON a.householdId = b.householdId AND a.projectId < b.projectId AND ABS(TIMESTAMPDIFF(DAY, a.deliveredAt, b.deliveredAt)) <= 7 JOIN Project p1 ON p1.id = a.projectId JOIN Project p2 ON p2.id = b.projectId AND p2.aidType = p1.aidType AND p1.aidType <> 'CASH' JOIN Household h ON h.id = a.householdId WHERE h.deletedAt IS NULL ORDER BY a.deliveredAt DESC LIMIT 400`,
    prisma.$queryRaw<R[]>`SELECT d.agentId agent, u.name aname, MIN(d.deliveredAt) at, COUNT(*) n, GROUP_CONCAT(d.householdId) ids FROM Delivery d JOIN User u ON u.id = d.agentId WHERE d.agentId IS NOT NULL GROUP BY d.agentId, FLOOR(UNIX_TIMESTAMP(d.deliveredAt) / 600) HAVING n >= 40 LIMIT 100`,
    prisma.$queryRaw<R[]>`SELECT h.id hid, COUNT(*) n, MAX(d.deliveredAt) last FROM Household h JOIN Delivery d ON d.householdId = h.id WHERE h.deletedAt IS NULL AND h.verification = 'REJECTED' AND h.verifiedAt IS NOT NULL AND d.deliveredAt > h.verifiedAt GROUP BY h.id LIMIT 200`,
  ]);
  for (const r of phones) { const h = ids(r.ids as string); const n = Number(r.n); out.push({ key: k('SHARED_PHONE', [r.phone as string]), type: 'SHARED_PHONE', severity: n >= 6 ? 'high' : 'medium', title: `الجوال ${r.phone} مسجّل لـ${n} أسر`, detail: ALERT_TYPES.SHARED_PHONE.hint, households: h, meta: { phone: r.phone } }); }
  for (const r of tents) { const h = ids(r.ids as string); out.push({ key: k('SAME_TENT', h.sort((a, b) => a - b)), type: 'SAME_TENT', severity: 'medium', title: `${h.length} أسر على نفس نقطة الخيمة`, detail: ALERT_TYPES.SAME_TENT.hint, households: h }); }
  for (const r of people) { const h = ids(r.ids as string); out.push({ key: k('DUPLICATE_PERSON', [r.nm as string, String(r.bd)]), type: 'DUPLICATE_PERSON', severity: 'high', title: `«${String(r.nm)}» بنفس تاريخ الميلاد في ${h.length} أسر`, detail: ALERT_TYPES.DUPLICATE_PERSON.hint, households: h }); }
  for (const r of aid) { out.push({ key: k('DOUBLE_AID', [Number(r.hid), Number(r.pa), Number(r.pb)]), type: 'DOUBLE_AID', severity: 'medium', title: `استلمت «${r.n1}» و«${r.n2}» خلال أسبوع`, detail: ALERT_TYPES.DOUBLE_AID.hint, households: [Number(r.hid)], meta: { projects: [Number(r.pa), Number(r.pb)] } }); }
  for (const r of agents) { out.push({ key: k('RAPID_AGENT', [Number(r.agent), new Date(r.at as Date).toISOString().slice(0, 15)]), type: 'RAPID_AGENT', severity: 'high', title: `${r.aname}: ${Number(r.n)} تسليمًا خلال 10 دقائق`, detail: ALERT_TYPES.RAPID_AGENT.hint, households: ids(r.ids as string).slice(0, 12), meta: { agent: Number(r.agent), at: r.at } }); }
  for (const r of rejected) { out.push({ key: k('REJECTED_RECEIVED', [Number(r.hid), new Date(r.last as Date).toISOString().slice(0, 10)]), type: 'REJECTED_RECEIVED', severity: 'high', title: `أسرة مرفوضة استلمت ${Number(r.n)} مرة بعد رفضها`, detail: ALERT_TYPES.REJECTED_RECEIVED.hint, households: [Number(r.hid)] }); }
  return out;
}

/** Quick check right after a family is registered: tells the camp's oversight if it looks like a duplicate. */
export async function checkNewFamily(id: number) {
  const h = await prisma.household.findUnique({ where: { id }, select: { id: true, phone: true, campId: true, latitude: true, longitude: true, headName: true } });
  if (!h) return [];
  const found: string[] = [];
  const sharedPhone = await prisma.household.count({ where: { phone: h.phone, NOT: { id } } });
  if (sharedPhone >= 2) found.push(`جوالها مسجّل لـ${sharedPhone} أسر أخرى`);
  const near = await prisma.household.count({ where: { campId: h.campId, residesInCamp: true, NOT: { id }, latitude: { gte: h.latitude - 0.000015, lte: h.latitude + 0.000015 }, longitude: { gte: h.longitude - 0.000015, lte: h.longitude + 0.000015 } } });
  if (near) found.push('خيمتها على نفس نقطة أسرة أخرى');
  return found;
}
