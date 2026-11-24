import { createReadStream, existsSync } from 'node:fs';
import { join } from 'node:path';
import { Router } from 'express';
import { prisma } from '../db.ts';
import { allow } from '../lib/auth.ts';
import { HttpError } from '../lib/errors.ts';
import { BACKUP_DIR, backupStatus, runBackup } from '../services/backup.ts';

/** Backups: only the platform admin sees them, runs one now, or downloads a copy (it holds every family's data). */
export const backupsRouter = Router();
backupsRouter.use(allow('backups.manage'));

backupsRouter.get('/', async (_req, res) => { res.json(await backupStatus()); });

backupsRouter.post('/run', async (req, res) => {
  const m = await runBackup('manual');
  await prisma.auditLog.create({ data: { userId: req.user!.id, action: 'backup.run', entity: 'system', entityId: 0, data: { stamp: m.stamp, ok: m.ok } } });
  if (!m.ok) throw new HttpError(500, m.error ?? 'فشل النسخ الاحتياطي.');
  res.status(201).json(m);
});

backupsRouter.get('/:stamp/download', async (req, res) => {
  const stamp = String(req.params.stamp);
  if (!/^\d{4}-\d{2}-\d{2}_\d{4}$/.test(stamp)) throw new HttpError(400, 'اسم النسخة غير صالح.');
  const file = join(BACKUP_DIR, stamp, 'db.sql.gz');
  if (!existsSync(file)) throw new HttpError(404, 'النسخة غير موجودة.');
  await prisma.auditLog.create({ data: { userId: req.user!.id, action: 'backup.download', entity: 'system', entityId: 0, data: { stamp } } });
  res.set({ 'Content-Type': 'application/gzip', 'Content-Disposition': `attachment; filename="iwaa-${stamp}.sql.gz"` });
  createReadStream(file).pipe(res);
});
