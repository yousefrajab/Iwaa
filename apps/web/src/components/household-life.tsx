import { can } from '@iwaa/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { ArrowLeftRight, BadgeCheck, CircleAlert, CircleX, Clock, FilePlus2, Hand, MapPin, Pencil, RotateCcw, Tent, Trash2, Truck, X } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { dateAr, get, post, timeAr } from '../lib/api';
import { flash } from '../lib/live';
import { useSession } from '../lib/session';
import { Card, cx } from './ui';

type Status = { verification: string; verifyNote: string | null; verifiedBy: string | null; deletedAt: string | null; deleteReason: string | null; residesInCamp: boolean; outsideRole: string | null; outsideNote: string | null; missing: string[] };
type Timeline = { stays: { camp: string; since: string; until: string | null }[]; events: { at: string; kind: string; title: string; detail?: string; lines?: string[]; by?: string }[] };

/** Where the family stands: waiting for approval, rejected, in the trash, or living outside the camp. */
export function StatusBanner({ h }: { h: Status }) {
  if (h.deletedAt) return <div className="hh-banner del"><Trash2 size={18} /><div><b>هذه الأسرة في المحذوفات</b><span>{dateAr(h.deletedAt)} · السبب: {h.deleteReason}. ملفها كامل ومحفوظ؛ يمكن استرجاعها فتعود بانتظار اعتماد عضو الرقابة.</span></div></div>;
  return (
    <>
      {h.verification === 'PENDING' && <div className="hh-banner pend"><Clock size={18} /><div><b>بانتظار اعتماد عضو رقابة المخيم</b><span>{h.missing.length ? `لا يمكن اعتمادها قبل استكمال: ${h.missing.join('، ')}.` : 'البيانات مكتملة؛ القرار لعضو الرقابة.'}</span></div></div>}
      {h.verification === 'REJECTED' && <div className="hh-banner rej"><CircleX size={18} /><div><b>رفضها عضو الرقابة{h.verifiedBy ? ` (${h.verifiedBy})` : ''}</b><span>السبب: {h.verifyNote ?? '—'}. صحّح البيانات واحفظها لتعود للاعتماد.</span></div></div>}
      {!h.residesInCamp && <div className="hh-banner out"><MapPin size={18} /><div><b>مسجّلة على المخيم وتقيم خارجه</b><span>الدور في المخيم: {h.outsideRole ?? '—'}{h.outsideNote ? ` · ${h.outsideNote}` : ''}</span></div></div>}
    </>
  );
}

/** Delete (to the trash), restore and transfer — for the roles allowed to. */
export function LifeActions({ id, campId, deleted, done }: { id: number; campId: number; deleted: boolean; done: () => void }) {
  const { user } = useSession();
  const nav = useNavigate();
  const [dlg, setDlg] = useState<'delete' | 'transfer' | null>(null);
  const restore = useMutation({ mutationFn: () => post(`/households/${id}/restore`), onSuccess: () => { flash('ok', 'استُرجعت الأسرة من المحذوفات', 'عادت بانتظار اعتماد عضو رقابة المخيم من جديد.', `/households/${id}`); done(); } });
  return (
    <>
      {deleted ? (
        can(user?.role, 'households.delete') && <button className="btn pri" disabled={restore.isPending} onClick={() => { if (confirm('استرجاع الأسرة بكامل ملفها؟ ستعود «بانتظار اعتماد» عضو الرقابة.')) restore.mutate(); }}><RotateCcw size={15} /> استرجاع</button>
      ) : (
        <>
          {can(user?.role, 'households.transfer') && <button className="btn" onClick={() => setDlg('transfer')}><ArrowLeftRight size={15} /> نقل لمخيم آخر</button>}
          {can(user?.role, 'households.delete') && <button className="btn danger" onClick={() => setDlg('delete')}><Trash2 size={15} /> حذف</button>}
        </>
      )}
      {restore.isError && <span className="err-line">{restore.error.message}</span>}
      {dlg === 'delete' && <DeleteDialog id={id} close={() => setDlg(null)} done={() => { setDlg(null); nav('/households/trash'); }} />}
      {dlg === 'transfer' && <TransferDialog id={id} campId={campId} close={() => setDlg(null)} done={() => { setDlg(null); done(); }} />}
    </>
  );
}

function Dialog({ title, children, close }: { title: string; children: ReactNode; close: () => void }) {
  return (
    <div className="modal-bg" onClick={close}>
      <div className="modal wide-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={title}>
        <div className="modal-h"><b>{title}</b><button className="ib" onClick={close} aria-label="إغلاق"><X size={17} /></button></div>
        {children}
      </div>
    </div>
  );
}

function DeleteDialog({ id, close, done }: { id: number; close: () => void; done: () => void }) {
  const [reason, setReason] = useState('');
  const m = useMutation({ mutationFn: () => post(`/households/${id}/delete`, { reason }), onSuccess: () => { flash('trash', 'نُقلت الأسرة إلى المحذوفات', 'لم تُمحَ: يمكن استرجاعها من «المحذوفات»، وأُبلغت الرقابة.', '/households/trash'); done(); } });
  const reasons = ['غادرت المخيم', 'تسجيل مكرر', 'بيانات غير صحيحة', 'وفاة رب الأسرة وانضمام الأفراد لأسرة أخرى'];
  return (
    <Dialog title="نقل الأسرة إلى المحذوفات" close={close}>
      <p className="muted" style={{ marginTop: 0, fontSize: 13 }}>لا يُحذف شيء نهائيًا: يبقى ملف الأسرة كاملًا (أفرادها، كل ما استلمته، سجلها) في «المحذوفات»، ويمكن استرجاعه لاحقًا. تختفي الأسرة من الكشوف والخريطة والترشيحات.</p>
      <div className="chips" style={{ marginBottom: 10 }}>{reasons.map((r) => <button key={r} type="button" className={cx('chipbtn', reason === r && 'on')} onClick={() => setReason(r)}>{r}</button>)}</div>
      <label className="fld"><span>سبب الحذف *</span><input className="inp" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} /></label>
      {m.isError && <div className="err-line">{m.error.message}</div>}
      <div className="modal-f"><button className="btn" onClick={close}>إلغاء</button><button className="btn danger" disabled={reason.trim().length < 3 || m.isPending} onClick={() => m.mutate()}><Trash2 size={15} /> نقل إلى المحذوفات</button></div>
    </Dialog>
  );
}

function TransferDialog({ id, campId, close, done }: { id: number; campId: number; close: () => void; done: () => void }) {
  const q = useQuery({ queryKey: ['transfer-options', id], queryFn: () => get<{ camps: { id: number; name: string; org: string; sections: { id: number; name: string }[] }[] }>(`/households/${id}/transfer-options`) });
  const [to, setTo] = useState('');
  const [section, setSection] = useState('');
  const [reason, setReason] = useState('');
  const m = useMutation({ mutationFn: () => post<{ camp: string }>(`/households/${id}/transfer`, { campId: Number(to), sectionId: section ? Number(section) : null, reason }), onSuccess: (r) => { flash('ok', `نُقلت الأسرة إلى ${r.camp}`, 'بانتظار اعتماد رقابة المخيم الجديد وتثبيت خيمتها بالمسح.', `/households/${id}`); done(); } });
  const target = q.data?.camps.find((c) => String(c.id) === to);
  return (
    <Dialog title="نقل الأسرة وخيمتها إلى مخيم آخر" close={close}>
      <p className="muted" style={{ marginTop: 0, fontSize: 13 }}>تُغلق إقامتها في المخيم الحالي وتُفتح في الجديد (تبقى في سجلها)، وتخرج من كشوف المشاريع المفتوحة هنا، وتعود «بانتظار اعتماد» رقابة المخيم الجديد. ثبّت خيمتها بالمسح عند وصولها.</p>
      <div className="fgrid2">
        <label className="fld"><span>المخيم الجديد *</span><select className="inp" value={to} onChange={(e) => { setTo(e.target.value); setSection(''); }}><option value="">اختر</option>{q.data?.camps.filter((c) => c.id !== campId).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        <label className="fld"><span>القاطع</span><select className="inp" value={section} onChange={(e) => setSection(e.target.value)} disabled={!target?.sections.length}><option value="">{target?.sections.length ? 'يُحدَّد لاحقًا' : 'لا قواطع'}</option>{target?.sections.map((s) => <option key={s.id} value={s.id}>القاطع {s.name}</option>)}</select></label>
        <label className="fld" style={{ gridColumn: '1 / -1' }}><span>سبب النقل *</span><input className="inp" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} placeholder="مثال: لمّ شمل مع أقارب، اكتظاظ، طلب الأسرة…" /></label>
      </div>
      {m.isError && <div className="err-line">{m.error.message}</div>}
      <div className="modal-f"><button className="btn" onClick={close}>إلغاء</button><button className="btn pri" disabled={!to || reason.trim().length < 3 || m.isPending} onClick={() => m.mutate()}><ArrowLeftRight size={15} /> نقل الأسرة</button></div>
    </Dialog>
  );
}

const KIND: Record<string, { Icon: typeof Clock; tone: string }> = {
  'household.create': { Icon: FilePlus2, tone: 'pri' }, 'household.update': { Icon: Pencil, tone: 'sky' }, 'household.verification': { Icon: BadgeCheck, tone: 'violet' },
  'household.location': { Icon: MapPin, tone: 'teal' }, 'household.transfer': { Icon: ArrowLeftRight, tone: 'amber' }, 'household.delete': { Icon: Trash2, tone: 'rose' },
  'household.restore': { Icon: RotateCcw, tone: 'pri' }, 'photo.set': { Icon: Pencil, tone: 'sky' }, 'photo.remove': { Icon: Pencil, tone: 'sky' }, 'request.approve': { Icon: BadgeCheck, tone: 'pri' }, 'request.reject': { Icon: BadgeCheck, tone: 'rose' }, 'history.import': { Icon: Truck, tone: 'teal' }, 'portal.activate': { Icon: Hand, tone: 'violet' }, 'portal.lock': { Icon: Hand, tone: 'rose' }, 'portal.unlock': { Icon: Hand, tone: 'pri' }, 'portal.link': { Icon: Hand, tone: 'sky' }, 'portal.unlink': { Icon: Hand, tone: 'amber' }, delivery: { Icon: Truck, tone: 'teal' }, 'project.add-manual': { Icon: Hand, tone: 'violet' },
};

/** The family's whole life on the platform, newest first, with its stays in each camp. */
const FILTERS: [string, string, (k: string) => boolean][] = [
  ['all', 'الكل', () => true], ['edits', 'التعديلات', (k) => k === 'household.update' || k === 'household.create' || k === 'photo.set' || k === 'photo.remove'],
  ['decisions', 'قرارات الرقابة', (k) => k === 'household.verification' || k === 'household.delete' || k === 'household.restore' || k === 'request.approve' || k === 'request.reject'],
  ['aid', 'المساعدات', (k) => k === 'delivery' || k === 'history.import' || k === 'project.add-manual'], ['moves', 'النقل والخيمة', (k) => k === 'household.transfer' || k === 'household.location'],
  ['portal', 'بوابة الأسرة', (k) => k.startsWith('portal')],
];

/** The family's whole life on the platform, newest first: who changed what and when (with the exact old → new values), decisions, aid, moves. */
export function LifeTimeline({ id }: { id: number }) {
  const q = useQuery({ queryKey: ['timeline', id], queryFn: () => get<Timeline>(`/households/${id}/timeline`) });
  const [all, setAll] = useState(false);
  const [f, setF] = useState('all');
  const [term, setTerm] = useState('');
  if (!q.data) return null;
  const rule = FILTERS.find((x) => x[0] === f)![2];
  const shown = q.data.events.filter((e) => rule(e.kind) && (!term || (e.by ?? '').includes(term) || e.title.includes(term) || (e.detail ?? '').includes(term) || (e.lines ?? []).some((l) => l.includes(term))));
  const ev = all ? shown : shown.slice(0, 12);
  return (
    <Card title="سجل الأسرة" hint="كل ما حدث للأسرة منذ تسجيلها: من عدّل ماذا ومتى (القيمة القديمة ← الجديدة)، وقرارات الرقابة، والمساعدات، والنقل" Icon={Clock} tone="sky">
      <div className="stays">
        {q.data.stays.map((s, i) => (
          <div key={i} className={cx('stay', !s.until && 'now')}>
            <Tent size={15} /><b>{s.camp}</b><small>{dateAr(s.since)} — {s.until ? dateAr(s.until) : 'الآن'}</small>
            {i < q.data.stays.length - 1 && <span className="arrow">←</span>}
          </div>
        ))}
      </div>
      <div className="chips" style={{ margin: '4px 0 10px' }}>
        {FILTERS.map(([k, label, rl]) => <button key={k} type="button" className={cx('chipbtn', f === k && 'on')} onClick={() => { setF(k); setAll(false); }}>{label} <b>{q.data.events.filter((e) => rl(e.kind)).length}</b></button>)}
        <input className="inp" style={{ maxWidth: 200, height: 34 }} placeholder="بحث: اسم موظف أو كلمة" value={term} onChange={(e) => setTerm(e.target.value)} />
      </div>
      <ol className="life">
        {ev.map((e, i) => {
          const k = KIND[e.kind] ?? (e.kind.startsWith('household.create') ? KIND['household.create']! : { Icon: CircleAlert, tone: 'sky' });
          return (
            <li key={i}>
              <span className={`ico ${e.title.includes('رفض') ? 'rose' : k.tone} sm`}><k.Icon size={15} /></span>
              <div>
                <b>{e.title}</b>{e.detail && <span>{e.detail}</span>}
                {!!e.lines?.length && <ul className="chg">{e.lines.map((l, j) => <li key={j}>{l}</li>)}</ul>}
                <small>{dateAr(e.at)} · {timeAr(e.at)}{e.by ? ` · ${e.by}` : ''}</small>
              </div>
            </li>
          );
        })}
        {!shown.length && <li><div><span className="muted">لا أحداث تطابق هذا الفلتر.</span></div></li>}
      </ol>
      {shown.length > 12 && <button className="lnk" onClick={() => setAll(!all)}>{all ? 'عرض أقل' : `عرض كل الأحداث (${shown.length})`}</button>}
    </Card>
  );
}
