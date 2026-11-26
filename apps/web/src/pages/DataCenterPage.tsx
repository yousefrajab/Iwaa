import { can } from '@iwaa/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { CircleAlert, CircleCheck, Database, Download, FileSpreadsheet, FileText, FileUp, History, RefreshCw, Tent, Truck, Upload, Users } from 'lucide-react';
import { useRef, useState } from 'react';
import { Link } from 'react-router';
import { Card, Glass, GlassKpi, Hero, Ico, Pill, type Tone } from '../components/ui';
import { get, N, post } from '../lib/api';
import { download, fileToBase64 } from '../lib/download';
import { useSession } from '../lib/session';

type Preview = { fileName: string; rows: number; notes?: string[]; summary: { total: number; new: number; exists: number; invalid: number; people: number }; households: { headId: string; rows: number[]; headName: string; members: number; camp: string; status: 'new' | 'exists' | 'invalid'; errors: string[] }[] };
type Result = { created: number; updated: number; skipped: number; incomplete: number; failed: string[] };
type Batch = { id: number; at: string; fileName: string; layout: string; households: number; created: number; updated: number; skipped: number; failed: string[]; by: string };
const STATUS: Record<Preview['households'][number]['status'], [string, Tone]> = { new: ['جديدة', 'pri'], exists: ['مسجّلة سابقًا', 'amber'], invalid: ['فيها أخطاء', 'rose'] };

/** Import households from Excel (check first, then save) and download every list the user may see. */
export function DataCenterPage() {
  const { user } = useSession();
  const canImport = can(user?.role, 'households.import');
  const camps = useQuery({ queryKey: ['camps'], queryFn: () => get<{ camps: { id: number; name: string }[] }>('/camps') });
  const [file, setFile] = useState<File | null>(null);
  const [over, setOver] = useState(false);
  const [mode, setMode] = useState<'skip' | 'update'>('skip');
  const [filter, setFilter] = useState<'all' | 'invalid'>('all');
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [dlError, setDlError] = useState<string | null>(null);

  const preview = useMutation({ mutationFn: async (f: File) => post<Preview>('/data/import/preview', { fileName: f.name, data: await fileToBase64(f) }) });
  const history = useQuery({ queryKey: ['import-history'], queryFn: () => get<{ batches: Batch[] }>('/data/import/history'), enabled: canImport });
  const commit = useMutation({ mutationFn: async () => post<Result>('/data/import/commit', { fileName: file!.name, data: await fileToBase64(file!), mode }), onSuccess: () => history.refetch() });
  const pick = (f: File | undefined) => { if (!f) return; setFile(f); commit.reset(); preview.mutate(f); };
  const dl = async (key: string, path: string) => { setBusy(key); setDlError(null); try { await download(path); } catch (e) { setDlError((e as Error).message); } finally { setBusy(null); } };

  const [exp, setExp] = useState({ camp: '', level: '', from: new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10), to: new Date().toISOString().slice(0, 10) });
  const hq = new URLSearchParams({ ...(exp.camp ? { camp: exp.camp } : {}), ...(exp.level ? { level: exp.level } : {}) }).toString();
  const s = preview.data?.summary;

  return (
    <>
      <Hero title="مركز البيانات" sub="استيراد الأسر من ملفات Excel مع فحص كامل قبل الحفظ، وتنزيل كل الكشوف والسجلات بصيغة Excel أو CSV.">
        <Glass>
          <GlassKpi label="الاستيراد" Icon={FileUp} value={canImport ? 'متاح' : '—'} note={canImport ? 'xlsx أو csv حتى 20,000 صف' : 'ليس ضمن صلاحياتك'} />
          <GlassKpi label="كشوف التنزيل" Icon={FileSpreadsheet} value="4" note="الأسر، الأفراد، المواقع، التسليمات" />
          <GlassKpi label="الصيغ" Icon={FileText} value="Excel · CSV" note="عربي، من اليمين لليسار" />
          <GlassKpi label="السجل" Icon={Database} value="موثّق" note="كل استيراد وتصدير مسجّل باسمك" />
        </Glass>
      </Hero>

      {canImport && (
        <Card title="استيراد الأسر من Excel" hint="نزّل قالب «الأسر والأفراد»، عبّئه، ثم ارفعه هنا. لا يُحفظ شيء قبل أن تراجع النتيجة وتؤكد." Icon={Upload} tone="violet"
          right={<div className="chips" style={{ gap: 6 }}>
            <button className="btn pri" onClick={() => dl('tplc', '/data/import/template.xlsx?layout=camp')} disabled={!!busy} title="ورقة واحدة، صف لكل فرد، بأعمدة سجل المخيم نفسها مع الأعمدة التي تحتاجها المنصة"><Download size={15} />{busy === 'tplc' ? 'جارٍ…' : 'قالب المخيم (الموصى به)'}</button>
            <button className="btn" onClick={() => dl('tpls', '/data/import/template.xlsx?layout=sheets')} disabled={!!busy} title="ورقتان مرتبطتان: «الأسر» (صف لكل أسرة) و«الأفراد» (صف لكل فرد) مع قوائم وقيود تمنع الخطأ"><Download size={15} />{busy === 'tpls' ? 'جارٍ…' : 'قالب ورقتين (أسر وأفراد)'}</button>
            <button className="btn" onClick={() => dl('exps', '/data/export/families-sheets.xlsx?limit=200')} disabled={!!busy} title="ينزّل أسرًا مسجّلة فعلًا بنفس شكل القالب، لترى الصيغة الصحيحة أو تصحّح وتعيد الرفع"><Download size={15} />{busy === 'exps' ? 'جارٍ…' : 'تصدير أسر بشكل القالب'}</button>
            <button className="btn" onClick={() => dl('tplf', '/data/import/template.xlsx?layout=families')} disabled={!!busy} title="صف واحد لكل أسرة: رب الأسرة والزوج/ة والأفراد جنبًا إلى جنب"><Download size={15} />{busy === 'tplf' ? 'جارٍ…' : 'القالب القديم السريع'}</button>
            <button className="btn" onClick={() => dl('tplp', '/data/import/template.xlsx?layout=people')} disabled={!!busy} title="صف لكل فرد، مع الإعاقات والأمراض"><Download size={15} />{busy === 'tplp' ? 'جارٍ…' : 'القالب القديم المفصّل'}</button>
          </div>}>
          <div className={`dropzone${over ? ' over' : ''}`} onClick={() => input.current?.click()} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); pick(e.dataTransfer.files[0]); }} role="button" tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && input.current?.click()}>
            <Ico Icon={FileSpreadsheet} tone="violet" size={26} />
            <b>{file ? file.name : 'اسحب ملف Excel هنا أو اضغط لاختياره'}</b>
            <span className="muted" style={{ fontSize: 12.5 }}>xlsx أو csv بأحد القالبين · يتعرف النظام على القالب تلقائيًا ويفحص كل صف: رقم الهوية، المخيم، الأعمار، التكرار</span>
            <input ref={input} type="file" accept=".xlsx,.csv" hidden onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ''; }} />
          </div>
          {preview.isPending && <div className="empty"><RefreshCw size={18} style={{ animation: 'spin 1s linear infinite', verticalAlign: -3 }} /> جارٍ فحص الملف…</div>}
          {preview.isError && <Alert tone="rose">{preview.error.message}</Alert>}
          {s && !commit.data && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14, marginTop: 16 }}>
              <div className="tiles">
                {([['أسر في الملف', s.total, Users, 'sky'], ['جديدة', s.new, CircleCheck, 'pri'], ['مسجّلة سابقًا', s.exists, RefreshCw, 'amber'], ['فيها أخطاء', s.invalid, CircleAlert, 'rose']] as const).map(([l, v, I, t]) => (
                  <div className="tile" key={l}><Ico Icon={I} tone={t} size={20} /><div><span>{l}</span><b>{N(v)}</b></div></div>
                ))}
              </div>
              {!!preview.data?.notes?.length && (
                <Alert tone="amber"><b>ما فسّره النظام تلقائيًا من ملفك ({preview.data.notes.length}):</b><ul style={{ margin: '6px 0 0', paddingInlineStart: 18, lineHeight: 1.9 }}>{preview.data.notes.map((n) => <li key={n}>{n}</li>)}</ul></Alert>
              )}
              <div className="chips">
                <span className="muted" style={{ fontSize: 13 }}>الأسر المسجّلة سابقًا:</span>
                <button className={`chipbtn${mode === 'skip' ? ' on' : ''}`} onClick={() => setMode('skip')}>تجاهلها</button>
                <button className={`chipbtn${mode === 'update' ? ' on' : ''}`} onClick={() => setMode('update')}>حدّث بياناتها من الملف</button>
                <span style={{ flex: 1 }} />
                <button className={`chipbtn${filter === 'invalid' ? ' on' : ''}`} onClick={() => setFilter(filter === 'invalid' ? 'all' : 'invalid')}>الأخطاء فقط</button>
                <button className="btn pri" disabled={commit.isPending || s.new + (mode === 'update' ? s.exists : 0) === 0} onClick={() => commit.mutate()}>
                  <CircleCheck size={15} />{commit.isPending ? 'جارٍ الحفظ…' : `احفظ ${N(s.new + (mode === 'update' ? s.exists : 0))} أسرة (${N(s.people)} فرد)`}
                </button>
              </div>
              <div className="card" style={{ maxHeight: 420, overflow: 'auto' }}>
                <table><thead><tr><th>رب الأسرة</th><th>رقم الهوية</th><th>المخيم</th><th>الأفراد</th><th>الصفوف</th><th>الحالة</th><th>الملاحظات</th></tr></thead><tbody>
                  {preview.data!.households.filter((h) => filter === 'all' || h.status === 'invalid').map((h) => (
                    <tr key={h.headId + h.rows[0]}><td><b>{h.headName || '—'}</b></td><td className="mono">{h.headId}</td><td>{h.camp}</td><td>{h.members}</td><td className="muted">{h.rows[0]}{h.rows.length > 1 ? `–${h.rows.at(-1)}` : ''}</td><td><Pill tone={STATUS[h.status][1]} dot>{STATUS[h.status][0]}</Pill></td>
                      <td style={{ fontSize: 12.5, color: 'var(--rose)' }}>{h.errors.join(' · ')}</td></tr>
                  ))}
                </tbody></table>
              </div>
            </div>
          )}
          {commit.isError && <Alert tone="rose">{commit.error.message}</Alert>}
          {commit.data && (
            <Alert tone="pri">
              <b>اكتمل الاستيراد:</b> أُضيفت {N(commit.data.created)} أسرة، وحُدّثت {N(commit.data.updated)}، وتُجووزت {N(commit.data.skipped)}.
              {commit.data.incomplete > 0 && <div style={{ color: 'var(--amber)', marginTop: 6 }}>{N(commit.data.incomplete)} منها بياناتها ناقصة. <Link className="link" to="/registry?list=incomplete">افتح كشف «بيانات ناقصة» لاستكمالها ←</Link></div>}
              {commit.data.failed.length > 0 && <div style={{ color: 'var(--rose)', marginTop: 6 }}>تعذّر حفظ {commit.data.failed.length}: {commit.data.failed.slice(0, 5).join(' · ')}</div>}
              <div style={{ marginTop: 8 }}><Link className="link" to="/households?verification=PENDING">راجع الأسر الجديدة (بانتظار التحقق) ←</Link></div>
            </Alert>
          )}
        </Card>
      )}

      {canImport && (
        <Card title="سجل الاستيراد" hint="كل ملف رُفع ونتيجته" Icon={History} tone="sky" flush>
          {!history.data?.batches.length ? <div className="empty">لا توجد ملفات مستوردة بعد.</div> : (
            <div className="scroll"><table><thead><tr><th>الملف</th><th>القالب</th><th>الأسر في الملف</th><th>أُضيفت</th><th>حُدّثت</th><th>تُجووزت</th><th>تعذّرت</th><th>بواسطة</th><th>التاريخ</th></tr></thead><tbody>
              {history.data.batches.map((b) => (
                <tr key={b.id}><td><b>{b.fileName}</b></td><td><Pill tone={b.layout === 'camp' ? 'teal' : b.layout === 'sheets' ? 'violet' : b.layout === 'families' ? 'pri' : 'sky'}>{b.layout === 'camp' ? 'قالب المخيم' : b.layout === 'sheets' ? 'الأسر والأفراد' : b.layout === 'families' ? 'سريع' : 'مفصّل'}</Pill></td><td>{N(b.households)}</td><td style={{ color: 'var(--pri)' }}><b>{N(b.created)}</b></td><td>{N(b.updated)}</td><td>{N(b.skipped)}</td>
                  <td>{b.failed.length ? <span title={b.failed.join('\n')} style={{ color: 'var(--rose)' }}>{b.failed.length}</span> : '0'}</td><td>{b.by}</td><td className="muted num">{new Date(b.at).toLocaleString('ar-EG-u-nu-latn', { dateStyle: 'medium', timeStyle: 'short' })}</td></tr>
              ))}
            </tbody></table></div>
          )}
        </Card>
      )}

      <Card title="تنزيل الكشوف" hint="ضمن نطاق صلاحياتك فقط" Icon={Download} tone="teal">
        {dlError && <Alert tone="rose">{dlError}</Alert>}
        <div className="fgrid" style={{ marginBottom: 16 }}>
          <label className="lbl">المخيم<select className="inp" value={exp.camp} onChange={(e) => setExp({ ...exp, camp: e.target.value })}><option value="">كل المخيمات</option>{camps.data?.camps.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
          <label className="lbl">مستوى الهشاشة<select className="inp" value={exp.level} onChange={(e) => setExp({ ...exp, level: e.target.value })}><option value="">كل المستويات</option><option value="CRITICAL">حرجة</option><option value="HIGH">عالية</option><option value="MEDIUM">متوسطة</option><option value="LOW">منخفضة</option></select></label>
          <label className="lbl">التسليمات من<input className="inp" type="date" value={exp.from} onChange={(e) => setExp({ ...exp, from: e.target.value })} /></label>
          <label className="lbl">إلى<input className="inp" type="date" value={exp.to} onChange={(e) => setExp({ ...exp, to: e.target.value })} /></label>
        </div>
        <div className="exports">
          {([
            ['hh', Users, 'sky', 'كشف الأسر والأفراد', 'ورقتان: الأسر بمؤشر الهشاشة، وكل الأفراد', `/data/export/households?${hq}`],
            ['camps', Tent, 'violet', 'مواقع الإيواء', 'السعة والإشغال ومعايير اسفير', '/data/export/camps'],
            ['del', Truck, 'pri', 'سجل التسليمات', 'كل عملية بإثباتها ومندوبها', `/data/export/deliveries?from=${exp.from}&to=${exp.to}${exp.camp ? '' : ''}`],
            ['rep', FileSpreadsheet, 'amber', 'التقرير الشامل', 'ملخص، مواقع، شهري، أنواع، ممولون، سكان', `/reports/export?from=${exp.from}&to=${exp.to}${exp.camp ? `&camp=${exp.camp}` : ''}`],
          ] as const).map(([k, I, t, title, sub, path]) => (
            <div key={k} className="export-card">
              <Ico Icon={I} tone={t} size={20} />
              <div style={{ flex: 1, minWidth: 0 }}><b>{title}</b><span>{sub}</span></div>
              <div className="chips" style={{ gap: 6 }}>
                <button className="btn pri" disabled={!!busy} onClick={() => dl(k, path)}><FileSpreadsheet size={15} />{busy === k ? '…' : 'Excel'}</button>
                {k !== 'rep' && <button className="btn" disabled={!!busy} onClick={() => dl(`${k}csv`, `${path}${path.includes('?') ? '&' : '?'}format=csv`)}>{busy === `${k}csv` ? '…' : 'CSV'}</button>}
              </div>
            </div>
          ))}
        </div>
      </Card>
    </>
  );
}

function Alert({ tone, children }: { tone: Tone; children: React.ReactNode }) {
  return <div role="alert" style={{ background: `var(--${tone}-soft)`, color: tone === 'pri' ? 'var(--ink)' : `var(--${tone})`, borderRadius: 14, padding: '12px 16px', marginTop: 12, fontSize: 13.5 }}>{children}</div>;
}
