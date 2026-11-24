import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Clock3, DatabaseBackup, Download, HardDrive, Image, ShieldCheck } from 'lucide-react';
import { Card, ErrorBox, Glass, GlassKpi, Hero, Pill, Skeleton } from '../components/ui';
import { ago, dateAr, get, N, post } from '../lib/api';
import { download } from '../lib/download';

type M = { stamp: string; kind: 'auto' | 'manual'; createdAt: string; ok: boolean; dbBytes: number; photos: number; photoBytes: number; seconds: number };
type S = { enabled: boolean; hour: number; keepDays: number; keepWeeks: number; dir: string; running: boolean; backups: M[] };
const mb = (b: number) => (b >= 1e9 ? `${(b / 1e9).toFixed(2)} GB` : `${(b / 1e6).toFixed(1)} MB`);

/** Backups of the database and photos: when the last one ran, make one now, download one, and how to restore. */
export function BackupsPage() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['backups'], queryFn: () => get<S>('/backups'), refetchInterval: 15000 });
  const run = useMutation({ mutationFn: () => post<M>('/backups/run'), onSuccess: () => void qc.invalidateQueries({ queryKey: ['backups'] }) });
  if (q.isError) return <ErrorBox error={q.error} />;
  const d = q.data;
  const last = d?.backups[0];
  const stale = last ? Date.now() - new Date(last.createdAt).getTime() > 36 * 3600_000 : true;
  return (
    <>
      <Hero title="النسخ الاحتياطي" sub="نسخة كاملة من قاعدة البيانات والصور تُحفظ تلقائيًا كل يوم، وتُفحص بعد كل نسخ للتأكد أنها سليمة وقابلة للاسترجاع."
        actions={<button className="hbtn pri" disabled={run.isPending || d?.running} onClick={() => run.mutate()}><DatabaseBackup size={17} /> {run.isPending ? 'جارٍ النسخ…' : 'نسخ احتياطي الآن'}</button>}>
        {d && (
          <Glass>
            <GlassKpi label="آخر نسخة" Icon={Clock3} value={last ? ago(last.createdAt) : 'لا يوجد'} note={last ? `${dateAr(last.createdAt)} · ${last.kind === 'auto' ? 'تلقائية' : 'يدوية'}` : 'اضغط «نسخ احتياطي الآن»'} tone={stale ? undefined : 'up'} />
            <GlassKpi label="النسخ المحفوظة" Icon={HardDrive} value={N(d.backups.length)} note={`آخر ${d.keepDays} يومًا + أسبوعية ${d.keepWeeks}`} />
            <GlassKpi label="الجدولة" Icon={ShieldCheck} value={d.enabled ? `${String(d.hour).padStart(2, '0')}:00` : 'متوقفة'} note={d.enabled ? 'كل يوم تلقائيًا' : 'فعّلها بـ BACKUP_ENABLED'} />
          </Glass>
        )}
      </Hero>
      {run.isError && <div className="err-line">{(run.error as Error).message}</div>}
      {run.isSuccess && <div className="signup-ok" role="status"><CheckCircle2 size={16} /> تم النسخ: {run.data.stamp} ({mb(run.data.dbBytes)} · {run.data.photos} صورة · {run.data.seconds} ث) وفُحصت سلامتها.</div>}
      {d && stale && <div className="fam-note"><Clock3 size={16} /> لا توجد نسخة خلال آخر 36 ساعة. تأكد أن الخادم يعمل صباحًا، أو اضغط «نسخ احتياطي الآن».</div>}

      <Card title="النسخ" Icon={DatabaseBackup} tone="teal" flush>
        {!d ? <Skeleton h={200} /> : (
          <div className="scroll"><table>
            <thead><tr><th>النسخة</th><th>النوع</th><th>قاعدة البيانات</th><th>الصور</th><th>المدة</th><th /></tr></thead>
            <tbody>
              {d.backups.map((b) => (
                <tr key={b.stamp}>
                  <td><b className="mono">{b.stamp}</b><small className="sub">{ago(b.createdAt)}</small></td>
                  <td><Pill tone={b.kind === 'auto' ? 'sky' : 'violet'}>{b.kind === 'auto' ? 'تلقائية' : 'يدوية'}</Pill></td>
                  <td>{mb(b.dbBytes)}</td><td><Image size={13} /> {N(b.photos)} · {mb(b.photoBytes)}</td><td className="muted">{b.seconds} ث</td>
                  <td><button className="btn sm" onClick={() => void download(`/backups/${b.stamp}/download`)}><Download size={14} /> تنزيل</button></td>
                </tr>
              ))}
              {!d.backups.length && <tr><td colSpan={6}><div className="empty">لا نسخ بعد.</div></td></tr>}
            </tbody>
          </table></div>
        )}
      </Card>

      <Card title="كيف أسترجع نسخة؟" Icon={ShieldCheck} tone="amber">
        <ol className="ar-plain" style={{ lineHeight: 2.1 }}>
          <li>النسخ محفوظة على الخادم في المجلد: <b className="mono" dir="ltr">{d?.dir ?? 'apps/api/backups'}</b>. انسخ هذا المجلد دوريًا إلى قرص خارجي أو سحابة (هذا يحميك من تلف الجهاز نفسه).</li>
          <li>لاسترجاع نسخة في قاعدة جديدة للاطلاع عليها: <b className="mono" dir="ltr">npm run restore -w @iwaa/api -- {last?.stamp ?? '2026-11-24_0300'}</b></li>
          <li>لاستبدال القاعدة الحية بنسخة (أوقف الموقع أولًا): أضف <b className="mono" dir="ltr">--into iwaa --photos</b> إلى الأمر نفسه.</li>
        </ol>
      </Card>
    </>
  );
}
