import { AID_LABEL, AID_TYPES, defaultCriteria, NEEDS, type AidType, type Criteria, type Need } from '@iwaa/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Calculator, Megaphone, Save, Send, SlidersHorizontal, Tent } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { Card, cx, Hero } from '../components/ui';
import { get, N, post } from '../lib/api';
import { useSession } from '../lib/session';

type Preview = { camps: { campId: number; camp: string; org: string; total: number; eligible: number; suggested: number }[]; eligible: number; unplaced: number };
const today = () => new Date().toISOString().slice(0, 10);
const plus = (d: number) => new Date(Date.now() + d * 86400000).toISOString().slice(0, 10);
const UNITS: Record<AidType, string> = { FOOD: 'سلة', SHELTER: 'خيمة', WATER: 'قسيمة', HYGIENE: 'طرد', BABY: 'طرد', CLOTHES: 'كسوة', CASH: 'مبلغ' };

/** Announce an aid that has arrived: what, how much, the criteria and each camp's share; camps are told at once. */
export function AnnouncePage() {
  const { user } = useSession();
  const nav = useNavigate();
  const orgs = useQuery({ queryKey: ['org-list'], queryFn: () => get<{ orgs: { id: number; name: string }[] }>('/users'), enabled: user?.role === 'PLATFORM_ADMIN' });
  const [f, setF] = useState({ name: '', donorName: '', orgId: '', aidType: 'FOOD' as AidType, unit: 'سلة', quantity: '', startsAt: plus(2), endsAt: plus(14), deadline: plus(5), note: '' });
  const [c, setC] = useState<Criteria>(defaultCriteria('FOOD'));
  const [alloc, setAlloc] = useState<Record<number, string>>({});
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF({ ...f, [k]: v });
  const setType = (t: AidType) => { setF({ ...f, aidType: t, unit: UNITS[t] }); setC(defaultCriteria(t)); };
  const toggle = (n: Need) => setC({ ...c, needs: c.needs.includes(n) ? c.needs.filter((x) => x !== n) : [...c.needs, n] });
  const qty = Number(f.quantity) || 0;

  const preview = useMutation({
    mutationFn: () => post<Preview>('/projects/announce/preview', { aidType: f.aidType, criteria: c, quantity: qty }),
    onSuccess: (r) => setAlloc(Object.fromEntries(r.camps.map((x) => [x.campId, String(x.suggested)]))),
  });
  const sum = Object.values(alloc).reduce((a, v) => a + (Number(v) || 0), 0);
  const save = useMutation({
    mutationFn: (publish: boolean) => post<{ id: number }>('/projects/announce', {
      ...f, orgId: f.orgId ? Number(f.orgId) : null, quantity: qty, note: f.note || null, criteria: c, publish,
      allocations: Object.entries(alloc).map(([campId, quota]) => ({ campId: Number(campId), quota: Number(quota) || 0 })),
    }),
    onSuccess: (r) => nav(`/projects/${r.id}`),
  });
  const ready = f.name.trim().length >= 4 && f.donorName.trim().length >= 2 && qty > 0 && sum > 0 && sum <= qty && (user?.role !== 'PLATFORM_ADMIN' || true);

  return (
    <>
      <Hero title="إعلان مساعدة جديدة" sub="وصلت مساعدة؟ اكتب ما وصل ومن أرسله، حدّد المعايير ووزّع الكميات على المخيمات. عند النشر يصل إشعار لمدير كل مخيم ولعضو رقابته ليجهّزوا أسماء الأسر المستحقة ويرفعوها لاعتمادكم."
        crumbs={[{ to: '/projects', label: 'المشاريع' }, { label: 'إعلان جديد' }]}
        actions={<><button className="hbtn" disabled={!ready || save.isPending} onClick={() => save.mutate(false)}><Save size={16} /> حفظ كمسودة</button><button className="hbtn pri" disabled={!ready || save.isPending} onClick={() => { if (confirm('نشر الإعلان وإبلاغ مدراء المخيمات المشاركة الآن؟')) save.mutate(true); }}><Send size={16} /> نشر وإبلاغ المخيمات</button></>} />
      {save.isError && <div className="err-line">{save.error.message}</div>}

      <Card title="ما الذي وصل؟" Icon={Megaphone} tone="amber">
        <div className="fgrid2">
          <label className="fld" style={{ gridColumn: '1 / -1' }}><span>اسم المساعدة *</span><input className="inp" value={f.name} onChange={(e) => set('name', e.target.value)} placeholder="مثال: سلال غذائية — دفعة ديسمبر" maxLength={160} /></label>
          <label className="fld"><span>الجهة المانحة *</span><input className="inp" value={f.donorName} onChange={(e) => set('donorName', e.target.value)} placeholder="مثال: إغاثة غزة" /></label>
          {user?.role === 'PLATFORM_ADMIN' && <label className="fld"><span>المؤسسة المسؤولة</span><select className="inp" value={f.orgId} onChange={(e) => set('orgId', e.target.value)}><option value="">حسب أول مخيم مشارك</option>{orgs.data?.orgs.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></label>}
          <label className="fld"><span>نوع المساعدة</span><select className="inp" value={f.aidType} onChange={(e) => setType(e.target.value as AidType)}>{AID_TYPES.map((t) => <option key={t} value={t}>{AID_LABEL[t]}</option>)}</select></label>
          <label className="fld"><span>الكمية الواصلة *</span><input className="inp num" inputMode="numeric" value={f.quantity} onChange={(e) => set('quantity', e.target.value.replace(/\D/g, ''))} /></label>
          <label className="fld"><span>الوحدة</span><input className="inp" value={f.unit} onChange={(e) => set('unit', e.target.value)} placeholder="سلة، طرد، خيمة…" /></label>
          <label className="fld"><span>بدء التوزيع</span><input className="inp" type="date" min={today()} value={f.startsAt} onChange={(e) => set('startsAt', e.target.value)} /></label>
          <label className="fld"><span>نهاية التوزيع</span><input className="inp" type="date" min={f.startsAt} value={f.endsAt} onChange={(e) => set('endsAt', e.target.value)} /></label>
          <label className="fld"><span>آخر موعد لرفع أسماء المخيمات *</span><input className="inp" type="date" min={today()} max={f.endsAt} value={f.deadline} onChange={(e) => set('deadline', e.target.value)} /></label>
          <label className="fld" style={{ gridColumn: '1 / -1' }}><span>ملاحظة للمخيمات</span><input className="inp" value={f.note} onChange={(e) => set('note', e.target.value)} maxLength={1000} placeholder="تعليمات خاصة، مكان الاستلام…" /></label>
        </div>
      </Card>

      <Card title="معايير الاستحقاق" hint="تُحسب بها أسماء كل مخيم تلقائيًا، ويراجعها مدير المخيم قبل الرفع" Icon={SlidersHorizontal} tone="violet">
        <div className="rules">
          <div className="rule-needs">
            <span className="lbl">تحتاج الأسرة واحدًا على الأقل من:</span>
            <div className="chips">{(Object.keys(NEEDS) as Need[]).map((n) => <button key={n} type="button" className={cx('chipbtn', c.needs.includes(n) && 'on')} onClick={() => toggle(n)}>{NEEDS[n]}</button>)}</div>
            {!c.needs.length && <small className="muted">بلا احتياج محدد: كل الأسر المعتمدة مؤهلة.</small>}
          </div>
          <div className="rule-nums">
            <label className="fld"><span>أدنى مؤشر هشاشة</span><input className="inp num" type="number" min={0} max={100} value={c.minScore} onChange={(e) => setC({ ...c, minScore: Number(e.target.value) || 0 })} /></label>
            <label className="fld"><span>أقل عدد أفراد</span><input className="inp num" type="number" min={1} max={30} value={c.minSize} onChange={(e) => setC({ ...c, minSize: Number(e.target.value) || 1 })} /></label>
            <label className="fld"><span>لم تستلم نفس النوع منذ (يوم) · من أي مؤسسة</span><input className="inp num" type="number" min={0} max={365} value={c.sameAidDays} onChange={(e) => setC({ ...c, sameAidDays: Number(e.target.value) || 0 })} /></label>
            <label className="fld"><span>لم تستلم أي مساعدة منذ (يوم)</span><input className="inp num" type="number" min={0} max={365} value={c.anyAidDays} onChange={(e) => setC({ ...c, anyAidDays: Number(e.target.value) || 0 })} /></label>
          </div>
        </div>
      </Card>

      <Card title="توزيع الكمية على المخيمات" hint="اضغط «احسب» ليقترح النظام حصة كل مخيم بحسب عدد الأسر المستحقة فيه، ثم عدّلها كما تشاء" Icon={Tent} tone="teal"
        right={<button className="btn pri" disabled={!qty || preview.isPending} onClick={() => preview.mutate()}><Calculator size={15} /> {preview.isPending ? 'جارٍ الحساب…' : 'احسب التوزيع المقترح'}</button>}>
        {!preview.data ? <div className="empty">أدخل الكمية والمعايير ثم اضغط «احسب التوزيع المقترح».</div> : (
          <>
            <div className="alloc-grid">
              {preview.data.camps.map((x) => (
                <div key={x.campId} className="bal">
                  <b>{x.camp}</b><small className="muted">{x.org}</small>
                  <div className="bal-row"><small>أسر مستحقة</small><b>{N(x.eligible)}</b></div>
                  <label className="fld"><span>حصة المخيم ({f.unit})</span><input className="inp num" inputMode="numeric" value={alloc[x.campId] ?? ''} onChange={(e) => setAlloc({ ...alloc, [x.campId]: e.target.value.replace(/\D/g, '') })} /></label>
                  {Number(alloc[x.campId]) > x.eligible && <small className="warn-t">أكبر من عدد المستحقين فيه ({N(x.eligible)})</small>}
                </div>
              ))}
            </div>
            <p className={cx('alloc-sum', sum > qty && 'over')}>المجموع الموزَّع: <b>{N(sum)}</b> من {N(qty)} {sum > qty ? '— أكبر من الكمية الواصلة!' : sum < qty ? `· غير موزَّع ${N(qty - sum)}` : '✓'}</p>
          </>
        )}
      </Card>
    </>
  );
}
