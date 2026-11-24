import { AID_LABEL, AID_TYPES, type AidType } from '@iwaa/shared';
import { useMutation } from '@tanstack/react-query';
import { HandHeart, Save } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { Card, Hero } from '../components/ui';
import { post } from '../lib/api';

const plus = (d: number) => new Date(Date.now() + d * 86400000).toISOString().slice(0, 10);
const UNITS: Record<AidType, string> = { FOOD: 'سلة', SHELTER: 'خيمة', WATER: 'قسيمة', HYGIENE: 'طرد', BABY: 'طرد', CLOTHES: 'كسوة', CASH: 'مبلغ', OTHER: 'وحدة' };

/** A camp's own aid: a group or person brought something for this camp only. The manager runs it; oversight sees it. */
export function InitiativePage() {
  const nav = useNavigate();
  const [f, setF] = useState({ name: '', donorName: '', aidType: 'FOOD' as AidType, unit: 'سلة', quantity: '', startsAt: plus(0), endsAt: plus(10), note: '' });
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF({ ...f, [k]: v });
  const save = useMutation({
    mutationFn: () => post<{ id: number }>('/projects/initiative', { ...f, quantity: Number(f.quantity), note: f.note || null }),
    onSuccess: (r) => nav(`/projects/${r.id}`),
  });
  const ready = f.name.trim().length >= 4 && f.donorName.trim().length >= 2 && Number(f.quantity) > 0;
  return (
    <>
      <Hero title="مبادرة مساعدة لمخيمي" sub="جاءت مبادرة أو متبرع بمساعدة لمخيمك وحده؟ سجّلها هنا: تجهّز أسماء الأسر بالمعايير وتسلّمها بنفسك، وتظهر للرقابة العليا ومشرف المخيمات ضمن مساعدات المخيم."
        crumbs={[{ to: '/projects', label: 'المشاريع' }, { label: 'مبادرة المخيم' }]}
        actions={<button className="hbtn pri" disabled={!ready || save.isPending} onClick={() => save.mutate()}><Save size={16} /> {save.isPending ? 'جارٍ الحفظ…' : 'حفظ وبدء ترشيح الأسماء'}</button>} />
      {save.isError && <div className="err-line">{save.error.message}</div>}
      <Card title="ما الذي وصل؟" Icon={HandHeart} tone="amber">
        <div className="fgrid2">
          <label className="fld" style={{ gridColumn: '1 / -1' }}><span>اسم المساعدة *</span><input className="inp" value={f.name} onChange={(e) => set('name', e.target.value)} placeholder="مثال: طرود غذائية من مبادرة أهل الخير" maxLength={160} /></label>
          <label className="fld"><span>المبادرة أو المتبرع *</span><input className="inp" value={f.donorName} onChange={(e) => set('donorName', e.target.value)} placeholder="مثال: مبادرة شباب الحي" /></label>
          <label className="fld"><span>نوع المساعدة</span><select className="inp" value={f.aidType} onChange={(e) => setF({ ...f, aidType: e.target.value as AidType, unit: UNITS[e.target.value as AidType] })}>{AID_TYPES.filter((t) => t !== 'OTHER').map((t) => <option key={t} value={t}>{AID_LABEL[t]}</option>)}</select></label>
          <label className="fld"><span>الكمية *</span><input className="inp num" inputMode="numeric" value={f.quantity} onChange={(e) => set('quantity', e.target.value.replace(/\D/g, ''))} /></label>
          <label className="fld"><span>الوحدة</span><input className="inp" value={f.unit} onChange={(e) => set('unit', e.target.value)} /></label>
          <label className="fld"><span>بدء التوزيع</span><input className="inp" type="date" value={f.startsAt} onChange={(e) => set('startsAt', e.target.value)} /></label>
          <label className="fld"><span>نهاية التوزيع</span><input className="inp" type="date" min={f.startsAt} value={f.endsAt} onChange={(e) => set('endsAt', e.target.value)} /></label>
          <label className="fld" style={{ gridColumn: '1 / -1' }}><span>ملاحظة</span><input className="inp" value={f.note} onChange={(e) => set('note', e.target.value)} maxLength={1000} placeholder="شروط المتبرع، مكان الاستلام…" /></label>
        </div>
        <p className="muted" style={{ fontSize: 12.5, margin: '12px 0 0' }}>تُحسب الأسر المستحقة تلقائيًا بمعايير هذا النوع، ويمكنك تعديل الشروط من صفحة المشروع. تُسجَّل المساعدة أيضًا ضمن «المساعدات الداخلة» للمخيم لتدقّقها الرقابة.</p>
      </Card>
    </>
  );
}
