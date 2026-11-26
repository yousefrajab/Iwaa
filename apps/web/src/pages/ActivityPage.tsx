import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Camera, CalendarDays, ImagePlus, Pencil, Trash2, Users, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { ActivityDialog } from '../components/activity-dialog';
import { postActivityPhoto, resizeToJpeg } from '../components/photo';
import { Card, ErrorBox, Hero, Pill, Skeleton } from '../components/ui';
import { dateAr, get, N } from '../lib/api';
import { flash } from '../lib/live';

type Detail = { activity: { id: number; campId: number; camp: string; kind: string; title: string; heldOn: string; participants: number | null; notes: string | null; by: string; createdAt: string; canEdit: boolean }; photos: { id: number; caption: string | null }[] };

export function ActivityPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['activity', id], queryFn: () => get<Detail>(`/activities/${id}`) });
  const [editing, setEditing] = useState(false);
  const [view, setView] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['activity', id] }); void qc.invalidateQueries({ queryKey: ['activities'] }); };
  const del = useMutation({
    mutationFn: async () => { const r = await fetch(`/api/v1/activities/${id}`, { method: 'DELETE', credentials: 'include' }); if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? 'تعذّر الحذف.'); },
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['activities'] }); nav('/activities', { replace: true }); },
    onError: (e) => flash('warn', 'تعذّر الحذف', e.message),
  });
  const rmPhoto = async (pid: number) => {
    if (!confirm('حذف هذه الصورة؟')) return;
    const r = await fetch(`/api/v1/activities/photos/${pid}`, { method: 'DELETE', credentials: 'include' });
    if (!r.ok) flash('warn', 'تعذّر حذف الصورة', (await r.json().catch(() => ({}))).error ?? ''); else { setView(null); refresh(); }
  };
  const upload = async (list: FileList | null) => {
    if (!list?.length) return;
    setBusy(true);
    let failed = 0;
    for (const f of [...list]) { try { await postActivityPhoto(Number(id), await resizeToJpeg(f)); } catch (e) { failed++; flash('warn', 'تعذّر رفع صورة', e instanceof Error ? e.message : ''); } }
    setBusy(false); refresh();
    if (!failed) flash('ok', 'تمت إضافة الصور', `${list.length} صورة`);
  };
  useEffect(() => {
    if (view === null) return;
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') setView(null); };
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  }, [view]);
  if (q.isError) return <ErrorBox error={q.error} />;
  if (!q.data) return <Skeleton h={420} />;
  const { activity: a, photos } = q.data;
  return (
    <>
      <Hero title={a.title} sub={`${a.camp} · ${dateAr(a.heldOn)} · سجّله ${a.by}`} crumbs={[{ to: '/activities', label: 'الأنشطة' }, { label: a.title }]}
        actions={a.canEdit ? <><button className="hbtn" onClick={() => setEditing(true)}><Pencil size={16} />تعديل</button><button className="hbtn" onClick={() => { if (confirm('حذف هذا النشاط؟ يُخفى من القوائم ويبقى في سجل العمليات.')) del.mutate(); }}><Trash2 size={16} />حذف</button></> : undefined}>
        <div className="chips"><Pill tone="sky">{a.kind}</Pill><span className="tag"><CalendarDays size={14} />{dateAr(a.heldOn)}</span>{a.participants != null && <span className="tag"><Users size={14} />{N(a.participants)} مشارك</span>}</div>
      </Hero>
      {editing && <ActivityDialog camps={[{ id: a.campId, name: a.camp }]} activity={a} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); refresh(); }} />}
      {a.notes && <Card title="الملاحظات والتفاصيل" Icon={Pencil} tone="teal"><p style={{ margin: 0, whiteSpace: 'pre-wrap', lineHeight: 1.9 }}>{a.notes}</p></Card>}
      <Card title={`الصور (${photos.length})`} Icon={Camera} tone="sky" right={a.canEdit ? <>
        <button className="btn" onClick={() => input.current?.click()} disabled={busy || photos.length >= 20}><ImagePlus size={16} />{busy ? 'جارٍ الرفع…' : 'إضافة صور'}</button>
        <input ref={input} type="file" accept="image/*" multiple hidden onChange={(e) => { void upload(e.target.files); e.target.value = ''; }} /></> : undefined}>
        {photos.length === 0 ? <div className="empty">لا توجد صور لهذا النشاط.</div> : (
          <div className="act-gallery">{photos.map((p) => <button key={p.id} type="button" onClick={() => setView(p.id)} aria-label="عرض الصورة"><img src={`/api/v1/activities/photos/${p.id}`} alt={p.caption ?? ''} loading="lazy" /></button>)}</div>
        )}
      </Card>
      {view !== null && (
        <div className="lightbox" onClick={() => setView(null)} role="dialog" aria-modal="true" aria-label="عرض الصورة">
          <img src={`/api/v1/activities/photos/${view}`} alt="" onClick={(e) => e.stopPropagation()} />
          <div className="lb-bar" onClick={(e) => e.stopPropagation()}>
            {a.canEdit && <button className="btn" onClick={() => void rmPhoto(view)}><Trash2 size={15} />حذف الصورة</button>}
            <button className="btn" onClick={() => setView(null)}><X size={15} />إغلاق</button>
          </div>
        </div>
      )}
    </>
  );
}
