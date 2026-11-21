import { ApiError } from './api';

/** Downloads a file from the API (with the session cookie) and saves it under the server's file name. */
export async function download(path: string, fallback = 'iwaa.xlsx') {
  const res = await fetch(`/api/v1${path}`, { credentials: 'include' });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new ApiError(res.status, data.error ?? 'تعذّر تنزيل الملف.');
  }
  const cd = res.headers.get('Content-Disposition') ?? '';
  const name = decodeURIComponent(cd.match(/filename\*=UTF-8''([^;]+)/)?.[1] ?? fallback);
  const url = URL.createObjectURL(await res.blob());
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** Reads a chosen file as base64 (for the import endpoints). */
export const fileToBase64 = (f: File) => new Promise<string>((ok, no) => {
  const r = new FileReader();
  r.onload = () => ok(String(r.result).split(',')[1] ?? '');
  r.onerror = () => no(new Error('تعذّر قراءة الملف.'));
  r.readAsDataURL(f);
});
