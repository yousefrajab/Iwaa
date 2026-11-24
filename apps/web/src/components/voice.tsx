import { Mic as MicIcon, Square } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

/**
 * Voice dictation (Arabic) with the browser's own speech recognition: press, talk, and the words are added to the text.
 * It works in Chrome, Edge and Android browsers (the browser sends the audio to its speech service); where it is not
 * available the button simply does not appear. Callers should use a functional state update (see `joinText`).
 */
type Rec = { lang: string; continuous: boolean; interimResults: boolean; start(): void; stop(): void; abort(): void; onresult: ((e: any) => void) | null; onerror: ((e: any) => void) | null; onend: (() => void) | null };
const Ctor = (): (new () => Rec) | undefined => (typeof window === 'undefined' ? undefined : (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition);
export const voiceSupported = () => !!Ctor();

/** Appends a dictated phrase to what is already written, with one space between. */
export const joinText = (before: string, said: string) => (before ? `${before.trimEnd()} ${said}` : said);

const ERR: Record<string, string> = { 'not-allowed': 'اسمح للمتصفح باستخدام الميكروفون ثم أعد المحاولة.', 'service-not-allowed': 'اسمح للمتصفح باستخدام الميكروفون.', 'no-speech': 'لم يُسمع صوت، حاول مرة أخرى.', network: 'الإملاء الصوتي يحتاج اتصالًا بالإنترنت.', 'audio-capture': 'لم يُعثر على ميكروفون.' };

export function Mic({ onText, label = 'إملاء صوتي' }: { onText: (said: string) => void; label?: string }) {
  const [on, setOn] = useState(false);
  const [err, setErr] = useState('');
  const rec = useRef<Rec | null>(null);
  const cb = useRef(onText);
  cb.current = onText;
  useEffect(() => () => rec.current?.abort(), []);
  const R = Ctor();
  if (!R) return null;
  const toggle = () => {
    if (on) { rec.current?.stop(); return; }
    setErr('');
    const r = new R();
    r.lang = 'ar-SA'; r.continuous = true; r.interimResults = false;
    r.onresult = (e) => { for (let i = e.resultIndex; i < e.results.length; i++) if (e.results[i].isFinal) { const t = String(e.results[i][0].transcript).trim(); if (t) cb.current(t); } };
    r.onerror = (e) => { setOn(false); setErr(ERR[e.error] ?? ''); };
    r.onend = () => setOn(false);
    rec.current = r;
    try { r.start(); setOn(true); } catch { setOn(false); }
  };
  return (
    <span className="mic-wrap">
      <button type="button" className={`mic${on ? ' on' : ''}`} onClick={toggle} title={on ? 'إيقاف الإملاء' : label} aria-label={on ? 'إيقاف الإملاء' : label} aria-pressed={on}>
        {on ? <Square size={13} fill="currentColor" /> : <MicIcon size={15} />}
        <span>{on ? 'يستمع… اضغط للإيقاف' : label}</span>
      </button>
      {err && <small className="mic-err">{err}</small>}
    </span>
  );
}
