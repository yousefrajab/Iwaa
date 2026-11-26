import { CAMP_TYPE_LABEL, CAMP_TYPES, type CampType } from '@iwaa/shared';
import { useMutation } from '@tanstack/react-query';
import { LocateFixed, MapPin, X } from 'lucide-react';
import { useState } from 'react';
import { useEffect } from 'react';
import { CircleMarker, useMap, useMapEvents } from 'react-leaflet';
import { patch, post } from '../lib/api';
import { BaseMap, GAZA_CENTER } from './maps';

export type CampForm = { name: string; type: CampType; region: string; governorate: string; capacity: string; waterPoints: string; latrines: string; managerName: string; phone: string; latitude: string; longitude: string };

/** The dialog opens with an animation, so the map measures itself wrongly at first: re-measure and re-centre once it settles. */
function Settle({ center, zoom }: { center: [number, number]; zoom: number }) {
  const map = useMap();
  useEffect(() => { const t = setTimeout(() => { map.invalidateSize(); map.setView(center, zoom, { animate: false }); }, 250); return () => clearTimeout(t); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}
/** Moves the map to a point found by GPS. */
function FlyTo({ to }: { to: [number, number] | null }) {
  const map = useMap();
  useEffect(() => { if (to) map.setView(to, 18, { animate: true }); }, [to]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}
function Pick({ onPick }: { onPick: (lat: number, lng: number) => void }) {
  useMapEvents({ click: (e) => onPick(e.latlng.lat, e.latlng.lng) });
  return null;
}

/** Opens a new camp, or edits an existing one's details (its outline is drawn afterwards on the map). */
export function CampDialog({ camp, onClose, onSaved }: { camp?: { id: number; name: string; type: CampType; region: string; governorate: string; capacity: number; waterPoints: number; latrines: number; managerName: string; phone: string; latitude: number; longitude: number }; onClose: () => void; onSaved: (id: number, created: boolean) => void }) {
  const [f, setF] = useState<CampForm>({
    name: camp?.name ?? '', type: camp?.type ?? 'TENT_CAMP', region: camp?.region ?? '', governorate: camp?.governorate ?? '', capacity: String(camp?.capacity ?? ''),
    waterPoints: String(camp?.waterPoints ?? 0), latrines: String(camp?.latrines ?? 0), managerName: camp?.managerName ?? '', phone: camp?.phone ?? '',
    latitude: camp ? String(camp.latitude) : '', longitude: camp ? String(camp.longitude) : '',
  });
  const set = (k: keyof CampForm, v: string) => setF((x) => ({ ...x, [k]: v }));
  const lat = Number(f.latitude), lng = Number(f.longitude);
  const hasPoint = f.latitude !== '' && f.longitude !== '' && Number.isFinite(lat) && Number.isFinite(lng);
  const [gps, setGps] = useState<{ state: 'idle' | 'busy' | 'err'; msg?: string; fly: [number, number] | null }>({ state: 'idle', fly: null });
  function locate() {
    if (!('geolocation' in navigator)) { setGps({ state: 'err', msg: 'هذا المتصفح لا يدعم تحديد الموقع.', fly: null }); return; }
    setGps({ state: 'busy', fly: null });
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const { latitude: la, longitude: ln, accuracy } = pos.coords;
        setF((x) => ({ ...x, latitude: la.toFixed(6), longitude: ln.toFixed(6) }));
        setGps({ state: 'idle', msg: `تم التحديد بدقة ≈ ${Math.round(accuracy)} م. تأكد أنك واقف داخل المخيم.`, fly: [la, ln] });
      },
      (err) => setGps({ state: 'err', fly: null, msg: err.code === 1 ? 'تم رفض إذن الموقع. اسمح به من إعدادات المتصفح ثم أعد المحاولة.' : err.code === 3 ? 'انتهت مهلة تحديد الموقع. جرّب في مكان مكشوف أو اضغط على الخريطة.' : 'تعذّر تحديد الموقع. اضغط على الخريطة بدل ذلك.' }),
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 },
    );
  }
  const save = useMutation({
    mutationFn: async () => {
      const body = { ...f, capacity: Number(f.capacity), waterPoints: Number(f.waterPoints || 0), latrines: Number(f.latrines || 0) };
      if (camp) {
        const { latitude: _a, longitude: _b, ...rest } = body;
        const moved = hasPoint && (lat !== camp.latitude || lng !== camp.longitude);
        await patch(`/camps/${camp.id}`, moved ? { ...rest, latitude: lat, longitude: lng } : rest);
        return camp.id;
      }
      return (await post<{ id: number }>('/camps', { ...body, latitude: lat, longitude: lng })).id;
    },
    onSuccess: (id) => onSaved(id, !camp),
  });
  return (
    <div className="dialog-back" onClick={onClose}>
      <form className="dialog" style={{ width: 'min(640px, 100%)' }} onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); if (!camp && !hasPoint) return; save.mutate(); }} role="dialog" aria-modal="true" aria-label={camp ? 'تعديل بيانات المخيم' : 'إضافة مخيم'}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}><h2 className="font-display" style={{ margin: 0, fontSize: 19 }}>{camp ? `تعديل ${camp.name}` : 'إضافة مخيم أو مركز إيواء'}</h2><button type="button" className="ib" onClick={onClose} aria-label="إغلاق"><X size={18} /></button></div>
        <label className="lbl">اسم المخيم<input className="inp" value={f.name} onChange={(e) => set('name', e.target.value)} required minLength={3} maxLength={120} /></label>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(240px, 100%), 1fr))', gap: 10 }}>
          <label className="lbl">النوع<select className="inp" value={f.type} onChange={(e) => set('type', e.target.value)}>{CAMP_TYPES.map((t) => <option key={t} value={t}>{CAMP_TYPE_LABEL[t]}</option>)}</select></label>
          <label className="lbl">السعة (عدد الأفراد)<input className="inp" type="number" min={1} inputMode="numeric" value={f.capacity} onChange={(e) => set('capacity', e.target.value)} required /></label>
          <label className="lbl">المحافظة<input className="inp" value={f.governorate} onChange={(e) => set('governorate', e.target.value)} required minLength={2} placeholder="مثال: الوسطى" /></label>
          <label className="lbl">المنطقة<input className="inp" value={f.region} onChange={(e) => set('region', e.target.value)} required minLength={2} placeholder="مثال: دير البلح" /></label>
          <label className="lbl">نقاط المياه (الحنفيات)<input className="inp" type="number" min={0} inputMode="numeric" value={f.waterPoints} onChange={(e) => set('waterPoints', e.target.value)} /></label>
          <label className="lbl">دورات المياه<input className="inp" type="number" min={0} inputMode="numeric" value={f.latrines} onChange={(e) => set('latrines', e.target.value)} /></label>
          <label className="lbl">اسم مدير المخيم<input className="inp" value={f.managerName} onChange={(e) => set('managerName', e.target.value)} maxLength={80} /></label>
          <label className="lbl">هاتف المخيم<input className="inp" dir="ltr" inputMode="tel" value={f.phone} onChange={(e) => set('phone', e.target.value)} maxLength={20} /></label>
        </div>
        {(
          <div className="lbl">
            <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}><MapPin size={14} />{camp ? 'موقع المخيم: إذا نُقل المخيم فحدّد مكانه الجديد بالـ GPS أو بالضغط على الخريطة' : 'موقع المخيم: شغّل الـ GPS وأنت في المخيم، أو اضغط على الخريطة عند مكانه (ترسم حدوده بدقة بعد الإضافة)'}</span>
            <button type="button" className="btn" onClick={locate} disabled={gps.state === 'busy'} style={{ alignSelf: 'flex-start' }}><LocateFixed size={16} />{gps.state === 'busy' ? 'جارٍ تحديد موقعك…' : camp ? 'نقل المخيم إلى موقعي الحالي (GPS)' : 'تحديد موقعي الحالي (GPS)'}</button>
            {gps.msg && <div role="status" style={{ fontSize: 12.5, color: gps.state === 'err' ? 'var(--rose)' : 'var(--pri)' }}>{gps.msg}</div>}
            <BaseMap height={250} center={hasPoint ? [lat, lng] : GAZA_CENTER} zoom={hasPoint ? 16 : 12}>
              <Settle center={hasPoint ? [lat, lng] : GAZA_CENTER} zoom={hasPoint ? 16 : 12} />
              <FlyTo to={gps.fly} />
              <Pick onPick={(la, ln) => setF((x) => ({ ...x, latitude: la.toFixed(6), longitude: ln.toFixed(6) }))} />
              {hasPoint && <CircleMarker center={[lat, lng]} radius={9} pathOptions={{ color: '#fff', weight: 3, fillColor: '#E8930C', fillOpacity: 1 }} />}
            </BaseMap>
            <div className="muted" style={{ fontSize: 12.5 }}>{hasPoint ? <span className="mono">{lat.toFixed(5)}, {lng.toFixed(5)}</span> : 'لم يُحدَّد الموقع بعد.'}{camp && hasPoint && (lat !== camp.latitude || lng !== camp.longitude) && <span style={{ color: 'var(--amber, #E8930C)' }}> · سينتقل المخيم وحدوده إلى هذا الموقع. أعد ضبط الحدود من الخريطة إن لزم.</span>}</div>
          </div>
        )}
        {save.isError && <div role="alert" style={{ background: 'var(--rose-soft)', color: 'var(--rose)', borderRadius: 12, padding: '10px 14px', fontSize: 13.5 }}>{save.error.message}</div>}
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}><button type="button" className="btn" onClick={onClose}>إلغاء</button><button className="btn pri" disabled={save.isPending || (!camp && !hasPoint)}>{save.isPending ? 'جارٍ الحفظ…' : camp ? 'حفظ' : 'إضافة المخيم'}</button></div>
      </form>
    </div>
  );
}
