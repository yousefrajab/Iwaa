import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import cookieParser from 'cookie-parser';
import express from 'express';
import helmet from 'helmet';
import { prisma } from './db.ts';
import { attachUser, requireUser, scopedCampIds } from './lib/auth.ts';
import { errorHandler, notFoundHandler } from './lib/errors.ts';
import { subscribe } from './lib/events.ts';
import { authRouter } from './routes/auth.ts';
import { familyRouter } from './routes/family.ts';
import { receivedRouter } from './routes/received.ts';
import { photosRouter } from './routes/photos.ts';
import { historyRouter } from './routes/history.ts';
import { backupsRouter } from './routes/backups.ts';
import { alertsRouter } from './routes/alerts.ts';
import { activitiesRouter } from './routes/activities.ts';
import { aiRouter } from './routes/ai.ts';
import { priorityRouter } from './routes/priority.ts';
import { healthRouter } from './routes/health.ts';
import { officialRouter } from './routes/official.ts';
import { profileRouter } from './routes/profile.ts';
import { boardRouter } from './routes/board.ts';
import { aidRouter } from './routes/aid.ts';
import { announceRouter } from './routes/announce.ts';
import { initiativeRouter } from './routes/initiative.ts';
import { campMonthsRouter } from './routes/camp-months.ts';
import { campsRouter } from './routes/camps.ts';
import { financeRouter, intakeRouter } from './routes/ledger.ts';
import { oversightRouter } from './routes/oversight.ts';
import { complaintsRouter, oversightReportsRouter } from './routes/oversight-work.ts';
import { chatRouter } from './routes/chat.ts';
import { civilRouter } from './routes/civil.ts';
import { notificationsRouter } from './routes/notifications.ts';
import { dashboardRouter } from './routes/dashboard.ts';
import { householdsRouter } from './routes/households.ts';
import { mapRouter } from './routes/map.ts';
import { projectsRouter } from './routes/projects.ts';
import { publicRouter } from './routes/public.ts';
import { registryRouter } from './routes/registry.ts';
import { reportsRouter } from './routes/reports.ts';
import { importRouter } from './routes/importer.ts';
import { transferRouter } from './routes/transfer.ts';
import { usersRouter } from './routes/users.ts';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(helmet({ contentSecurityPolicy: false, crossOriginResourcePolicy: { policy: 'same-site' }, referrerPolicy: { policy: 'strict-origin-when-cross-origin' } }));
  // Small bodies everywhere except file imports, which read their own (larger) body.
  const json = express.json({ limit: '200kb' });
  app.use((req, res, next) => (req.path.startsWith('/api/v1/data/import/') || req.path.startsWith('/api/v1/history/') ? next() : json(req, res, next)));
  app.use(cookieParser());

  const api = express.Router();
  api.get('/health', async (_req, res) => {
    try { await prisma.$queryRaw`SELECT 1`; res.json({ status: 'ok' }); } catch { res.status(503).json({ status: 'database down' }); }
  });
  api.use('/auth', authRouter);
  api.use('/public', publicRouter);
  api.use('/family', familyRouter);
  api.use(requireUser);
  api.get('/events', async (req, res) => {
    const uid = req.user!.id;
    subscribe(req, res, uid, req.user!.role === 'PLATFORM_ADMIN' ? null : await scopedCampIds(req.user!), () => { void prisma.user.update({ where: { id: uid }, data: { lastSeenAt: new Date() } }).catch(() => {}); });
  });
  api.use('/dashboard', dashboardRouter);
  api.use('/map', mapRouter);
  api.use('/camps', campMonthsRouter);
  api.use('/camps', campsRouter);
  api.use('/households', householdsRouter);
  api.use('/projects', initiativeRouter);
  api.use('/projects', announceRouter);
  api.use('/projects', aidRouter);
  api.use('/projects', projectsRouter);
  api.use('/data', transferRouter);
  api.use('/data', importRouter);
  api.use('/reports', reportsRouter);
  api.use('/registry', registryRouter);
  api.use('/users', usersRouter);
  api.use('/notifications', notificationsRouter);
  api.use('/chat', chatRouter);
  api.use('/civil', civilRouter);
  api.use('/finance', financeRouter);
  api.use('/intake', intakeRouter);
  api.use('/oversight/reports', oversightReportsRouter);
  api.use('/oversight', oversightRouter);
  api.use('/complaints', complaintsRouter);
  api.use('/board', boardRouter);
  api.use('/received', receivedRouter);
  api.use('/photos', photosRouter);
  api.use('/history', historyRouter);
  api.use('/backups', backupsRouter);
  api.use('/alerts', alertsRouter);
  api.use('/activities', activitiesRouter);
  api.use('/ai', aiRouter);
  api.use('/priority', priorityRouter);
  api.use('/camp-health', healthRouter);
  api.use('/official', officialRouter);
  api.use('/profile', profileRouter);

  app.use('/api/v1', attachUser, api);

  // The built web app (apps/web/dist), when it exists: one address serves the site and the API (demo / deployment).
  const dist = resolve(import.meta.dirname, '../../web/dist');
  if (existsSync(join(dist, 'index.html'))) {
    app.use(express.static(dist, { maxAge: '1h', setHeaders: (res, file) => { if (/[\/]assets[\/]/.test(file)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable'); } }));
    app.get(/^\/(?!api\/|assets\/).*/, (_req, res) => { res.setHeader('Cache-Control', 'no-cache'); res.sendFile(join(dist, 'index.html')); });
  }
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
