import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarDays, Camera, ImageIcon, Plus, Users } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { ActivityDialog } from '../components/activity-dialog';
import { ErrorBox, Glass, GlassKpi, Hero, Pill, Skeleton } from '../components/ui';
import { dateAr, get, N } from '../lib/api';

export type ActivityRow = { id: number; campId: number; camp: string; kind: string; title: string; heldOn: string; participants: number | null; notes: string | null; photos: number; cover: number | null; by: string; canEdit: boolean };
type Data = { activities: ActivityRow[]; stats: { thisMonth: number; participants: number; photos: number }; camps: { id: number; name: string }[]; kinds: string[]; canWrite: boolean };
const monthNow = () => new Date().toISOString().slice(0, 7);

/** A camp's activities: documentation (notes, participants, photos) that also feeds the official reports. */
export function ActivitiesPage() {
  const [params, setParams] = useSearchParams();
  const camp = params.get('camp') ?? '', kind = params.get('kind') ?? '', month = params.get('month') ?? '';
  const set = (k: string, v: string) => { const n = new URLSearchParams(params); if (v) n.set(k, v); else n.delete(k); setParams(n, { replace: true }); };
  const qs = new URLSearchParams({ ...(camp ? { camp } : {}), ...(kind ? { kind } : {}), ...(month ? { month } : {}) }).toString();
  const q = useQuery({ queryKey: ['activities', qs], queryFn: () => get<Data>(`/activities${qs ? `?${qs}` : ''}`) });
  const [adding, setAdding] = useState(false);
  const qc = useQueryClient();
  const nav = useNavigate();
  if (q.isError) return <ErrorBox error={q.error} />;
  const d = q.data;
  return (
    <>
      <Hero title="أنشطة المخيمات" sub="وثّق ما يجري في المخيم: توعية وأنشطة أطفال وتعليم وأيام صحية وصيانة، مع الصور والملاحظات وعدد المشاركين. تدخل هذه الأنشطة في التقارير."
        crumbs={[{ label: 'المخيمات' }, { label: 'الأنشطة' }]}
        actions={d?.canWrite ? <button className="hbtn pri" onClick={() => setAdding(true)}><Plus size={17} />إضافة نشاط</button> : undefined}>
        {d && (
          <Glass>
            <GlassKpi label="أنشطة هذا الشهر" Icon={CalendarDays} value={N(d.stats.thisMonth)} note="في نطاقك" />
            <GlassKpi label="المشاركون هذا الشهر" Icon={Users} value={N(d.stats.participants)} note="مجموع الحضور المسجَّل" />
            <GlassKpi label="صور هذا الشهر" Icon={Camera} value={N(d.stats.photos)} note="موثّقة بالصور" />
          </Glass>
        )}
      </Hero>

      {adding && d && <ActivityDialog camps={d.camps} onClose={() => setAdding(false)} onSaved={(id) => { setAdding(false); void qc.invalidateQueries({ queryKey: ['activities'] }); nav(`/activities/${id}`); }} />}

      {!d ? <Skeleton h={320} /> : (
        <>
          <div className="chips" style={{ alignItems: 'center' }}>
            {d.camps.length > 1 && <select className="inp" style={{ height: 38 }} value={camp} onChange={(e) => set('camp', e.target.value)} aria-label="المخيم"><option value="">كل المخيمات</option>{d.camps.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>}
            <input className="inp" style={{ height: 38 }} type="month" value={month} max={monthNow()} onChange={(e) => set('month', e.target.value)} aria-label="الشهر" />
            <button className={`chipbtn${!kind ? ' on' : ''}`} onClick={() => set('kind', '')}>كل الأنواع</button>
            {d.kinds.map((k) => <button key={k} className={`chipbtn${kind === k ? ' on' : ''}`} onClick={() => set('kind', kind === k ? '' : k)}>{k}</button>)}
            {month && <button className="chipbtn" onClick={() => set('month', '')}>كل الشهور ✕</button>}
          </div>
          {d.activities.length === 0 ? (
            <section className="card"><div className="cb" style={{ textAlign: 'center', padding: '44px 16px' }}>
              <Camera size={34} style={{ opacity: 0.5 }} />
              <h2 className="font-display" style={{ margin: '12px 0 6px' }}>لا توجد أنشطة {camp || kind || month ? 'بهذه المعايير' : 'بعد'}</h2>
              <p className="muted" style={{ margin: '0 0 14px' }}>{d.canWrite ? 'سجّل أول نشاط بالصور والملاحظات.' : 'لم يُوثَّق أي نشاط ضمن نطاقك بعد.'}</p>
              {d.canWrite && <button className="btn pri" onClick={() => setAdding(true)}><Plus size={16} />إضافة نشاط</button>}
            </div></section>
          ) : (
            <div className="act-grid">
              {d.activities.map((a) => (
                <Link key={a.id} to={`/activities/${a.id}`} className="card act-card">
                  <div className="act-cover">{a.cover ? <img src={`/api/v1/activities/photos/${a.cover}`} alt="" loading="lazy" /> : <ImageIcon size={30} />}{a.photos > 1 && <span className="act-count"><Camera size={12} /> {a.photos}</span>}</div>
                  <div className="act-body">
                    <div style={{ display: 'flex', gap: 8, justifyContent: 'space-between', alignItems: 'flex-start' }}><h3 className="font-display">{a.title}</h3><Pill tone="sky">{a.kind}</Pill></div>
                    <div className="muted" style={{ fontSize: 12.5 }}>{a.camp} · {dateAr(a.heldOn)}{a.participants != null ? ` · ${N(a.participants)} مشارك` : ''}</div>
                    {a.notes && <p className="act-notes">{a.notes}</p>}
                    <small className="muted">سجّله {a.by}</small>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </>
      )}
    </>
  );
}
