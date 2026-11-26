import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError } from 'zod';

/** An error the client may see: `message` is Arabic text ready to show. */
export class HttpError extends Error {
  constructor(public readonly status: number, message: string) { super(message); }
}
export const notFound = (what = 'غير موجود.') => new HttpError(404, what);
export const forbidden = () => new HttpError(403, 'لا تملك صلاحية الوصول إلى هذه البيانات.');

export const notFoundHandler: RequestHandler = (_req, _res, next) => next(notFound('هذا العنوان غير موجود.'));

export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  if (err instanceof ZodError) {
    const fields: Record<string, string> = {};
    for (const i of err.issues) fields[i.path.join('.') || '_'] ??= i.message;
    res.status(422).json({ error: Object.values(fields)[0] ?? 'راجع البيانات المدخلة.', fields });
    return;
  }
  if (err instanceof HttpError) { res.status(err.status).json({ error: err.message }); return; }
  // A body over the route's size limit (a photo or file that is too big) is the client's mistake, not a server fault.
  if ((err as { type?: string }).type === 'entity.too.large') { res.status(413).json({ error: 'الملف أكبر من الحجم المسموح.' }); return; }
  if ((err as { type?: string }).type === 'entity.parse.failed') { res.status(400).json({ error: 'البيانات المرسلة غير صالحة.' }); return; }
  console.error(`${req.method} ${req.originalUrl}`, err);
  res.status(500).json({ error: 'حدث خطأ في الخادم. أعد المحاولة بعد قليل.' });
};
