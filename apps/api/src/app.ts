import cookieParser from 'cookie-parser';
import express from 'express';
import helmet from 'helmet';
import { prisma } from './db.ts';
import { attachUser, requireUser, scopedCampIds } from './lib/auth.ts';
import { errorHandler, notFoundHandler } from './lib/errors.ts';
import { subscribe } from './lib/events.ts';
import { authRouter } from './routes/auth.ts';
import { aidRouter } from './routes/aid.ts';
import { campsRouter } from './routes/camps.ts';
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
  app.use(helmet({ contentSecurityPolicy: false, crossOriginResourcePolicy: { policy: 'same-site' } }));
  // Small bodies everywhere except file imports, which read their own (larger) body.
  const json = express.json({ limit: '200kb' });
  app.use((req, res, next) => (req.path.startsWith('/api/v1/data/import/') ? next() : json(req, res, next)));
  app.use(cookieParser());

  const api = express.Router();
  api.get('/health', async (_req, res) => {
    try { await prisma.$queryRaw`SELECT 1`; res.json({ status: 'ok' }); } catch { res.status(503).json({ status: 'database down' }); }
  });
  api.use('/auth', authRouter);
  api.use('/public', publicRouter);
  api.use(requireUser);
  api.get('/events', async (req, res) => {
    subscribe(req, res, req.user!.id, req.user!.role === 'PLATFORM_ADMIN' ? null : await scopedCampIds(req.user!));
  });
  api.use('/dashboard', dashboardRouter);
  api.use('/map', mapRouter);
  api.use('/camps', campsRouter);
  api.use('/households', householdsRouter);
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

  app.use('/api/v1', attachUser, api);
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
