import { Camera, ImagePlus, Loader2, Trash2 } from 'lucide-react';
import { useRef, useState } from 'react';
import { ApiError } from '../lib/api';
import { Avatar, cx } from './ui';

/** Crops the picture to a centred square, shrinks it to `size` px and returns a small JPEG (phone photos are several MB). */
export async function cropToJpeg(file: File, size = 480): Promise<Blob> {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' } as ImageBitmapOptions).catch(() => null);
  if (!bmp) throw new Error('تعذّر قراءة هذه الصورة. جرّب صورة JPG أو PNG.');
  const side = Math.min(bmp.width, bmp.height);
  const cv = document.createElement('canvas');
  cv.width = cv.height = Math.min(size, side);
  cv.getContext('2d')!.drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, cv.width, cv.height);
  bmp.close();
  return new Promise((ok, no) => cv.toBlob((b) => (b ? ok(b) : no(new Error('تعذّر تجهيز الصورة.'))), 'image/jpeg', 0.85));
}

export async function putPhoto(path: string, blob: Blob) {
  const r = await fetch(`/api/v1${path}`, { method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'image/jpeg' }, body: blob });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(r.status, d.error ?? 'تعذّر رفع الصورة.');
  return d as { photo: string };
}
export async function deletePhoto(path: string) {
  const r = await fetch(`/api/v1${path}`, { method: 'DELETE', credentials: 'include' });
  if (!r.ok) throw new ApiError(r.status, (await r.json().catch(() => ({}))).error ?? 'تعذّر حذف الصورة.');
}

/** A round photo with buttons to take one with the camera, pick one from the device, or remove it. */
export function PhotoEditor({ name, photo, size = 110, onChange }: { name: string; photo: string | null; size?: number; onChange: (action: { blob: Blob } | { remove: true }) => Promise<void> }) {
  const cam = useRef<HTMLInputElement>(null);
  const pick = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const run = async (f: () => Promise<void>) => { setBusy(true); setErr(null); try { await f(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); } };
  const onFile = (file?: File) => { if (file) void run(async () => onChange({ blob: await cropToJpeg(file) })); };
  return (
    <div className="photo-ed">
      <div className={cx('photo-big', busy && 'busy')} style={{ width: size, height: size }}>
        {photo ? <img src={photo} alt={name} /> : <Avatar name={name} small={false} />}
        {busy && <span className="photo-spin"><Loader2 size={22} /></span>}
      </div>
      <div className="photo-btns">
        <button type="button" className="btn sm" disabled={busy} onClick={() => cam.current?.click()}><Camera size={14} /> التقاط صورة</button>
        <button type="button" className="btn sm" disabled={busy} onClick={() => pick.current?.click()}><ImagePlus size={14} /> من الجهاز</button>
        {photo && <button type="button" className="btn sm" disabled={busy} onClick={() => { if (confirm('حذف الصورة؟')) void run(() => onChange({ remove: true })); }}><Trash2 size={14} /></button>}
      </div>
      <input ref={cam} type="file" accept="image/*" capture="user" hidden onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = ''; }} />
      <input ref={pick} type="file" accept="image/*" hidden onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = ''; }} />
      {err && <small className="err-line">{err}</small>}
    </div>
  );
}

/** Shrinks a phone photo (several MB) to at most `max` px on its longest side and returns a JPEG, keeping its shape. */
export async function resizeToJpeg(file: File, max = 1600): Promise<Blob> {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' } as ImageBitmapOptions).catch(() => null);
  if (!bmp) throw new Error('تعذّر قراءة هذه الصورة. جرّب صورة JPG أو PNG.');
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const cv = document.createElement('canvas');
  cv.width = Math.round(bmp.width * k); cv.height = Math.round(bmp.height * k);
  cv.getContext('2d')!.drawImage(bmp, 0, 0, cv.width, cv.height);
  bmp.close();
  return new Promise((ok, no) => cv.toBlob((b) => (b ? ok(b) : no(new Error('تعذّر تجهيز الصورة.'))), 'image/jpeg', 0.82));
}

/** Sends one activity photo (already shrunk) and returns its id. */
export async function postActivityPhoto(activityId: number, blob: Blob, caption = '') {
  const r = await fetch(`/api/v1/activities/${activityId}/photos${caption ? `?caption=${encodeURIComponent(caption)}` : ''}`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'image/jpeg' }, body: blob });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(r.status, d.error ?? 'تعذّر رفع الصورة.');
  return d as { id: number };
}
