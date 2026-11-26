/** Calls the API under /api/v1 with the session cookie; failures throw ApiError with Arabic text. */
export class ApiError extends Error {
  status: number;
  fields?: Record<string, string>;
  constructor(status: number, message: string, fields?: Record<string, string>) { super(message); this.status = status; this.fields = fields; }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/v1${path}`, { method, credentials: 'include', headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined });
  } catch {
    throw new ApiError(0, 'تعذّر الاتصال بالخادم. تحقق من اتصالك ثم أعد المحاولة.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error ?? 'تعذّر إكمال الطلب.', data.fields);
  return data as T;
}

export const get = <T,>(path: string) => call<T>('GET', path);
export const post = <T,>(path: string, body?: unknown) => call<T>('POST', path, body ?? {});

export const N = (n: number) => n.toLocaleString('en-US');
export const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);
export const dateAr = (d: string | Date) => new Date(d).toLocaleDateString('ar-EG-u-nu-latn', { day: 'numeric', month: 'short', year: 'numeric' });
export const timeAr = (d: string | Date) => new Date(d).toLocaleTimeString('ar-EG-u-nu-latn', { hour: '2-digit', minute: '2-digit' });
export function ago(d: string | Date | null) {
  if (!d) return 'لم تستلم بعد';
  const s = (Date.now() - new Date(d).getTime()) / 1000;
  if (s < 60) return 'الآن';
  if (s < 3600) return `قبل ${Math.floor(s / 60)} د`;
  if (s < 86400) return `قبل ${Math.floor(s / 3600)} س`;
  const days = Math.floor(s / 86400);
  return days === 1 ? 'أمس' : `قبل ${days} يومًا`;
}
export const daysSince = (d: string | null) => (d ? Math.floor((Date.now() - new Date(d).getTime()) / 86400000) : Infinity);
export const patch = <T,>(path: string, body?: unknown) => call<T>('PATCH', path, body ?? {});
