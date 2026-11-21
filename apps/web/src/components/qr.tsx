import jsQR from 'jsqr';
import { CameraOff, ScanLine } from 'lucide-react';
import QRCode from 'qrcode';
import { useEffect, useRef, useState } from 'react';

/** A real, scannable QR code (SVG) for a household code such as IW-10258. */
export function QrCode({ text, size = 150 }: { text: string; size?: number }) {
  const [svg, setSvg] = useState('');
  useEffect(() => {
    let live = true;
    QRCode.toString(text, { type: 'svg', errorCorrectionLevel: 'M', margin: 1, color: { dark: '#0B1A2A', light: '#FFFFFF' } }).then((s) => live && setSvg(s));
    return () => { live = false; };
  }, [text]);
  return <div role="img" aria-label={`رمز ${text}`} style={{ width: size, height: size, background: '#fff', borderRadius: 10, padding: 4 }} dangerouslySetInnerHTML={{ __html: svg }} />;
}

type Detector = { detect: (src: CanvasImageSource) => Promise<{ rawValue: string }[]> };
const CODE = /IW-\d{4,6}/i;

/**
 * Reads household QR codes with the phone's back camera. Uses the browser's own BarcodeDetector where it
 * exists (Chrome on Android) and the jsQR decoder elsewhere (iPhone Safari). Each code is reported once
 * until a different code (or nothing) has been seen, so holding a card in view does not repeat it.
 */
export function QrScanner({ onCode, paused }: { onCode: (code: string) => void; paused?: boolean }) {
  const video = useRef<HTMLVideoElement>(null);
  const [state, setState] = useState<'idle' | 'starting' | 'on' | 'denied' | 'unsupported'>('idle');
  const stream = useRef<MediaStream | null>(null);
  const last = useRef<{ code: string; at: number } | null>(null);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  async function start() {
    if (!navigator.mediaDevices?.getUserMedia || !window.isSecureContext) { setState('unsupported'); return; }
    setState('starting');
    try {
      stream.current = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
      const v = video.current!;
      v.srcObject = stream.current;
      await v.play();
      setState('on');
    } catch (e) {
      setState((e as DOMException).name === 'NotAllowedError' ? 'denied' : 'unsupported');
    }
  }
  function stop() { stream.current?.getTracks().forEach((t) => t.stop()); stream.current = null; setState('idle'); }

  useEffect(() => {
    if (state !== 'on') return;
    const Native = (window as unknown as { BarcodeDetector?: new (o: { formats: string[] }) => Detector }).BarcodeDetector;
    const detector = Native ? new Native({ formats: ['qr_code'] }) : null;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    let raf = 0, busy = false, alive = true;
    const tick = async () => {
      if (!alive) return;
      const v = video.current;
      if (v && v.readyState >= 2 && !busy && !pausedRef.current) {
        busy = true;
        let text: string | null = null;
        try {
          if (detector) text = (await detector.detect(v))[0]?.rawValue ?? null;
          else {
            const w = 640, h = Math.round((v.videoHeight / v.videoWidth) * 640) || 480;
            canvas.width = w; canvas.height = h;
            ctx.drawImage(v, 0, 0, w, h);
            text = jsQR(ctx.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: 'dontInvert' })?.data ?? null;
          }
        } catch { /* a frame that could not be read */ }
        const code = text?.match(CODE)?.[0]?.toUpperCase();
        const now = Date.now();
        if (code && (last.current?.code !== code || now - last.current.at > 4000)) {
          if (last.current?.code !== code) { navigator.vibrate?.(120); onCode(code); }
          last.current = { code, at: now };
        }
        busy = false;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => { alive = false; cancelAnimationFrame(raf); };
  }, [state, onCode]);

  useEffect(() => () => stream.current?.getTracks().forEach((t) => t.stop()), []);

  return (
    <div style={{ position: 'relative', width: '100%', maxWidth: 360, aspectRatio: '1', borderRadius: 24, overflow: 'hidden', background: 'radial-gradient(circle,rgb(43 209 153 / .18),transparent 70%),var(--h1)', display: 'grid', placeItems: 'center', flex: 'none' }}>
      <video ref={video} playsInline muted style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', display: state === 'on' ? 'block' : 'none' }} />
      {(['tr', 'tl', 'br', 'bl'] as const).map((k) => (
        <span key={k} style={{ position: 'absolute', width: 46, height: 46, zIndex: 1, [k[0] === 't' ? 'top' : 'bottom']: 18, [k[1] === 'r' ? 'right' : 'left']: 18, [`border${k[0] === 't' ? 'Top' : 'Bottom'}`]: '4px solid #2BD199', [`border${k[1] === 'r' ? 'Right' : 'Left'}`]: '4px solid #2BD199', [`border${k[0] === 't' ? 'Top' : 'Bottom'}${k[1] === 'r' ? 'Right' : 'Left'}Radius`]: 14 } as React.CSSProperties} />
      ))}
      {state === 'on' && <span style={{ position: 'absolute', left: 28, right: 28, height: 3, zIndex: 1, background: 'linear-gradient(90deg,transparent,#2BD199,transparent)', boxShadow: '0 0 18px #2BD199', animation: 'scanline 2.2s ease-in-out infinite alternate' }} />}
      <style>{'@keyframes scanline{from{top:12%}to{top:86%}}'}</style>
      {state !== 'on' && (
        <div style={{ zIndex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12, color: '#fff', textAlign: 'center', padding: 24 }}>
          {state === 'denied' || state === 'unsupported' ? <CameraOff size={44} /> : <ScanLine size={52} strokeWidth={1.4} />}
          <span style={{ fontSize: 13, opacity: 0.85, maxWidth: 240 }}>
            {state === 'denied' ? 'لم تسمح باستخدام الكاميرا. فعّلها من إعدادات المتصفح ثم أعد المحاولة.'
              : state === 'unsupported' ? 'الكاميرا تحتاج صفحة آمنة (HTTPS). افتح الموقع عبر رابط الجوال، أو اكتب الرمز يدويًا.'
                : 'وجّه الكاميرا الخلفية نحو رمز QR على بطاقة الأسرة.'}
          </span>
          <button type="button" className="hbtn pri" onClick={start} disabled={state === 'starting'}><ScanLine size={17} />{state === 'starting' ? 'جارٍ تشغيل الكاميرا…' : 'تشغيل الكاميرا'}</button>
        </div>
      )}
      {state === 'on' && <button type="button" className="hbtn" onClick={stop} style={{ position: 'absolute', bottom: 12, zIndex: 2, background: 'rgb(0 0 0 / .45)' }}><CameraOff size={15} />إيقاف</button>}
    </div>
  );
}
