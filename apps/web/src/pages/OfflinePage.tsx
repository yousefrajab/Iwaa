import { CloudOff, CloudUpload, Pencil, RefreshCw, Trash2, Wifi } from 'lucide-react';
import { Link } from 'react-router';
import { Card, Hero, Pill } from '../components/ui';
import { ago } from '../lib/api';
import { removeFamily, retryFamily, syncFamilies, useFamilyQueue, useFamilySyncing } from '../lib/offlineFamilies';
import { useOnline } from '../lib/offline';

/** Families registered with no network: waiting on this device to be sent (or refused by the server, with the reason). */
export function OfflinePage() {
  const q = useFamilyQueue();
  const syncing = useFamilySyncing();
  const online = useOnline();
  const pending = q.filter((x) => x.status === 'pending').length;
  return (
    <>
      <Hero title="أسر محفوظة على الجهاز" sub="أسر سجّلتها بدون اتصال: تبقى هنا وتُرسل تلقائيًا عند عودة الإنترنت. لا تُحذف من الجهاز إلا بعد حفظها فعلًا على الخادم."
        actions={<button className="hbtn pri" disabled={!online || syncing || !pending} onClick={() => void syncFamilies()}><CloudUpload size={17} /> {syncing ? 'جارٍ الإرسال…' : `إرسال الآن (${pending})`}</button>}>
        <div className="signup-ok" style={{ background: online ? undefined : 'var(--amber-soft, #fdf0d8)', color: online ? undefined : 'var(--amber, #b86e00)' }}>{online ? <><Wifi size={15} /> متصل بالإنترنت</> : <><CloudOff size={15} /> لا يوجد اتصال: ستبقى الأسر على الجهاز</>}</div>
      </Hero>
      <Card title="بانتظار الإرسال" hint={`${q.length} أسرة`} Icon={CloudOff} tone="amber" flush>
        <div className="scroll"><table>
          <thead><tr><th>الأسرة</th><th>المخيم</th><th>سُجّلت</th><th>الحالة</th><th /></tr></thead>
          <tbody>
            {q.map((f) => (
              <tr key={f.id}>
                <td><b>{f.head || '—'}</b>{f.error && <small className="sub" style={{ color: 'var(--rose)' }}>{f.error}</small>}</td>
                <td>{f.camp || '—'}</td><td className="muted">{ago(f.at)}</td>
                <td>{f.status === 'pending' ? <Pill tone="amber" dot>{syncing ? 'جارٍ الإرسال' : 'بانتظار الاتصال'}</Pill> : <Pill tone="rose" dot>رفضها الخادم</Pill>}</td>
                <td><div className="chips" style={{ gap: 6, flexWrap: 'nowrap' }}>
                  <Link className="btn sm" to={`/households/new?draft=${f.id}`}><Pencil size={13} /> {f.status === 'failed' ? 'تصحيح' : 'فتح'}</Link>
                  {f.status === 'failed' && <button className="btn sm" onClick={() => { retryFamily(f.id); void syncFamilies(); }}><RefreshCw size={13} /> إعادة المحاولة</button>}
                  <button className="ib sm" title="حذف من الجهاز" onClick={() => { if (confirm('حذف هذه الأسرة من الجهاز؟ لن تُسجَّل في النظام.')) removeFamily(f.id); }}><Trash2 size={14} /></button>
                </div></td>
              </tr>
            ))}
            {!q.length && <tr><td colSpan={5}><div className="empty">لا أسر محفوظة على الجهاز. كل ما سجّلته وصل إلى النظام ✓</div></td></tr>}
          </tbody>
        </table></div>
      </Card>
    </>
  );
}
