import { ACTIVITY_KINDS } from '@iwaa/shared';
import { useMutation } from '@tanstack/react-query';
import { Camera, ImagePlus, Loader2, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { patch, post } from '../lib/api';
import { flash } from '../lib/live';
import { postActivityPhoto, resizeToJpeg } from './photo';
import { joinText, Mic } from './voice';

export type ActivityForm = { id?: number; campId: number; kind: string; title: string; heldOn: string; participants: number | null; notes: string | null };
const today = () => new Date().toISOString().slice(0, 10);

/** Records an activity (or edits one): what, where, when, how many took part, notes, and photos taken now or picked from the device. */
export function ActivityDialog({ camps, activity, onClose, onSaved }: { camps: { id: number; name: string }[]; activity?: ActivityForm; onClose: () => void; onSaved: (id: number) => void }) {
  const [f, setF] = useState({ campId: String(activity?.campId ?? (camps.length === 1 ? camps[0]!.id : '')), kind: activity?.kind ?? ACTIVITY_KINDS[0], title: activity?.title ?? '', heldOn: activity?.heldOn ?? today(), participants: activity?.participants != null ? String(activity.participants) : '', notes: activity?.notes ?? '' });
  const [files, setFiles] = useState<{ file: File; url: string }[]>([]);
  const [progress, setProgress] = useState<string | null>(null);
  const cam = useRef<HTMLInputElement>(null), gal = useRef<HTMLInputElement>(null);
  const add = (list: FileList | null) => { if (list) setFiles((x) => [...x, ...[...list].map((file) => ({ file, url: URL.createObjectURL(file) }))].slice(0, 20)); };
  const save = useMutation({
    mutationFn: async () => {
      const body = { campId: Number(f.campId), kind: f.kind, title: f.title, heldOn: f.heldOn, participants: f.participants === '' ? null : Number(f.participants), notes: f.notes || null };
      let id: number;
      if (activity?.id) { const { campId: _c, ...rest } = body; await patch(`/activities/${activity.id}`, rest); id = activity.id; }
      else id = (await post<{ id: number }>('/activities', body)).id;
      // The activity is saved first, then its photos one by one (a failed photo never loses the activity).
      const failed: string[] = [];
      for (let i = 0; i < files.length; i++) {
        setProgress(`جارٍ رفع الصور ${i + 1} من ${files.length}…`);
        try { await postActivityPhoto(id, await resizeToJpeg(files[i]!.file)); } catch (e) { failed.push(e instanceof Error ? e.message : 'تعذّر رفع صورة'); }
      }
      setProgress(null);
      if (failed.length) throw Object.assign(new Error(`حُفظ النشاط لكن تعذّر رفع ${failed.length} صورة: ${failed[0]}. افتح النشاط وأعد رفعها.`), { savedId: id });
      return id;
    },
    onSuccess: onSaved,
    onError: (e) => { setProgress(null); const id = (e as { savedId?: number }).savedId; if (id) { flash('warn', 'تعذّر رفع بعض الصور', e.message); onSaved(id); } },
  });
  const busy = save.isPending;
  return (
    <div className="dialog-back" onClick={busy ? undefined : onClose}>
      <form className="dialog" style={{ width: 'min(620px, 100%)' }} onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); save.mutate(); }} role="dialog" aria-modal="true" aria-label={activity ? 'تعديل نشاط' : 'إضافة نشاط'}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}><h2 className="font-display" style={{ margin: 0, fontSize: 19 }}>{activity ? 'تعديل النشاط' : 'إضافة نشاط'}</h2><button type="button" className="ib" onClick={onClose} disabled={busy} aria-label="إغلاق"><X size={18} /></button></div>
        <label className="lbl">عنوان النشاط<input className="inp" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} required minLength={3} maxLength={160} placeholder="مثال: حملة توعية بالنظافة الشخصية" /></label>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(180px, 100%), 1fr))', gap: 10 }}>
          {!activity && camps.length !== 1 && <label className="lbl">المخيم<select className="inp" value={f.campId} onChange={(e) => setF({ ...f, campId: e.target.value })} required><option value="">اختر المخيم</option>{camps.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}
          <label className="lbl">النوع<select className="inp" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>{ACTIVITY_KINDS.map((k) => <option key={k}>{k}</option>)}</select></label>
          <label className="lbl">التاريخ<input className="inp" type="date" max={today()} value={f.heldOn} onChange={(e) => setF({ ...f, heldOn: e.target.value })} required /></label>
          <label className="lbl">عدد المشاركين<input className="inp" type="number" min={0} inputMode="numeric" value={f.participants} onChange={(e) => setF({ ...f, participants: e.target.value })} /></label>
        </div>
        <label className="lbl"><span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>ملاحظات وتفاصيل <Mic onText={(t) => setF((s) => ({ ...s, notes: joinText(s.notes, t) }))} /></span><textarea className="inp" rows={4} maxLength={2000} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} style={{ height: 'auto' }} /></label>
        <div className="lbl">الصور {files.length ? `(${files.length})` : ''}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="btn" onClick={() => cam.current?.click()} disabled={busy || files.length >= 20}><Camera size={16} />التقاط صورة</button>
            <button type="button" className="btn" onClick={() => gal.current?.click()} disabled={busy || files.length >= 20}><ImagePlus size={16} />من المعرض</button>
            <input ref={cam} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
            <input ref={gal} type="file" accept="image/*" multiple hidden onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
          </div>
          {files.length > 0 && <div className="act-thumbs">{files.map((x, i) => <div key={x.url}><img src={x.url} alt="" /><button type="button" className="ib sm" aria-label="إزالة الصورة" onClick={() => setFiles((l) => l.filter((_, j) => j !== i))} disabled={busy}><X size={13} /></button></div>)}</div>}
        </div>
        {(save.isError && !(save.error as { savedId?: number }).savedId) && <div role="alert" style={{ background: 'var(--rose-soft)', color: 'var(--rose)', borderRadius: 12, padding: '10px 14px', fontSize: 13.5 }}>{save.error.message}</div>}
        {progress && <div className="muted" style={{ fontSize: 13, display: 'flex', gap: 6, alignItems: 'center' }}><Loader2 size={14} className="spin" />{progress}</div>}
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}><button type="button" className="btn" onClick={onClose} disabled={busy}>إلغاء</button><button className="btn pri" disabled={busy}>{busy ? 'جارٍ الحفظ…' : activity ? 'حفظ' : 'حفظ النشاط'}</button></div>
      </form>
    </div>
  );
}
