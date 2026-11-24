import { Router } from 'express';
import { z } from 'zod';
import { allow, scopedCampIds } from '../lib/auth.ts';
import { HttpError } from '../lib/errors.ts';
import { addSheet, newWorkbook, sendWorkbook } from '../services/excel.ts';
import { scopedProjects } from '../services/official.ts';
import { rankFamilies } from '../services/priority.ts';

/** The ranked list of families that need help first (inside the user's own camps). */
export const priorityRouter = Router();
priorityRouter.use(allow('priority.view'));

const query = z.object({ campId: z.coerce.number().int().optional(), notReceived: z.coerce.number().int().optional(), limit: z.coerce.number().int().min(10).max(500).default(100), format: z.enum(['json', 'xlsx']).default('json') });

priorityRouter.get('/projects', async (req, res) => res.json(await scopedProjects(await scopedCampIds(req.user!))));

priorityRouter.get('/', async (req, res) => {
  const q = query.parse(req.query);
  const camps = await scopedCampIds(req.user!);
  if (q.campId && !camps.includes(q.campId)) throw new HttpError(403, 'هذا المخيم خارج نطاقك.');
  const { rows, total } = await rankFamilies(camps, { campId: q.campId, notReceivedProjectId: q.notReceived, limit: q.limit });
  if (q.format === 'xlsx') {
    const wb = newWorkbook();
    addSheet(wb, 'أولوية الأسر', [
      { header: '#', key: 'n', width: 6 }, { header: 'رقم الأسرة', key: 'code', width: 14 }, { header: 'رب الأسرة', key: 'headName', width: 30 }, { header: 'المخيم', key: 'camp', width: 20 }, { header: 'الجوال', key: 'phone', width: 14 },
      { header: 'الأفراد', key: 'size', width: 9 }, { header: 'الهشاشة', key: 'vulnerability', width: 10 }, { header: 'الأولوية', key: 'priority', width: 10 }, { header: 'أيام بلا مساعدة', key: 'days', width: 14 }, { header: 'الأسباب', key: 'reasons', width: 60 }, { header: 'الإجراء المقترح', key: 'action', width: 36 },
    ], rows.map((r, i) => ({ n: i + 1, code: r.code, headName: r.headName, camp: r.camp, phone: r.phone, size: r.size, vulnerability: r.vulnerability, priority: r.priority, days: r.daysSinceAid ?? 'لم تستلم', reasons: r.reasons.join(' · '), action: r.action })), 'أولوية الأسر');
    return void (await sendWorkbook(res, wb, 'family-priority.xlsx'));
  }
  res.json({ total, rows });
});
