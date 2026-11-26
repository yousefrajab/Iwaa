import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

/** Profile and family photos live on disk (not in the database), outside the web root: they are only served through checked routes. */
const DIR = resolve(import.meta.dirname, '../../uploads/photos');

export type PhotoType = 'image/jpeg' | 'image/png' | 'image/webp';
/** The real type of an image from its first bytes (never trusts the browser's claim). */
export function sniff(b: Buffer): PhotoType | null {
  if (b.length > 12 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length > 12 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.length > 12 && b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  return null;
}
const file = (kind: 'user' | 'person', id: number) => join(DIR, `${kind}-${id}.img`);
export async function savePhoto(kind: 'user' | 'person', id: number, data: Buffer) { await mkdir(DIR, { recursive: true }); await writeFile(file(kind, id), data); }
export const readPhoto = (kind: 'user' | 'person', id: number) => readFile(file(kind, id)).catch(() => null);
export const removePhoto = (kind: 'user' | 'person', id: number) => rm(file(kind, id), { force: true });

/** The address the web app shows (the version makes browsers refetch after a change). */
export const photoUrl = (kind: 'user' | 'person', id: number, at: Date | null | undefined) => (at ? `/api/v1/photos/${kind}/${id}?v=${at.getTime()}` : null);

// ── Activity photos (documentation of what happens in a camp): one file per photo id ──
const ACT_DIR = resolve(import.meta.dirname, '../../uploads/activities');
const actFile = (id: number) => join(ACT_DIR, `${id}.img`);
export async function saveActivityPhoto(id: number, data: Buffer) { await mkdir(ACT_DIR, { recursive: true }); await writeFile(actFile(id), data); }
export const readActivityPhoto = (id: number) => readFile(actFile(id)).catch(() => null);
export const removeActivityPhoto = (id: number) => rm(actFile(id), { force: true });
