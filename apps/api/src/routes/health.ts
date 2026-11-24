import { Router } from 'express';
import { allow, scopedCampIds } from '../lib/auth.ts';
import { campsHealth } from '../services/health.ts';

/** Camp health indicators for everyone responsible for camps: oversight, supervisors, camp managers (their own camp). */
export const healthRouter = Router();
healthRouter.use(allow('health.view'));

healthRouter.get('/', async (req, res) => {
  const camps = await campsHealth(await scopedCampIds(req.user!));
  res.json({ camps, totals: { green: camps.filter((c) => c.status === 'green').length, amber: camps.filter((c) => c.status === 'amber').length, red: camps.filter((c) => c.status === 'red').length }, at: new Date() });
});
