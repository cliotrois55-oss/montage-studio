import { useEffect, useRef } from 'react';
import { cancelVoiceFlow, hasTake, keepTake, redoTake, replayTake, stopRecording } from '../engine/voiceFlow';
import { useRecording } from '../store/recording';
import { Icon } from './Icon';
import { MicSelect } from './Transport';

const fmt = (s: number) => {
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  const d = Math.floor((s * 10) % 10);
  return `${m}:${String(sec).padStart(2, '0')},${d}`;
};

/** Forme d'onde en direct : barres symétriques qui défilent, la plus récente à droite. */
function LiveWave() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const draw = () => {
      const c = ref.current;
      const ctx = c?.getContext('2d');
      if (!c || !ctx) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = c.clientWidth * dpr;
      const h = c.clientHeight * dpr;
      if (c.width !== w || c.height !== h) {
        c.width = w;
        c.height = h;
      }
      const { levels, phase } = useRecording.getState();
      ctx.clearRect(0, 0, w, h);
      const bar = 3 * dpr;
      const gap = 2 * dpr;
      const n = Math.floor(w / (bar + gap));
      const recent = levels.slice(-n);
      const offset = n - recent.length;
      for (let i = 0; i < n; i++) {
        const lvl = i >= offset ? (recent[i - offset] ?? 0) : 0;
        const bh = Math.max(2 * dpr, lvl * h * 0.95);
        ctx.fillStyle = i >= offset ? (phase === 'recording' ? '#ffffff' : '#ECE8E1') : 'rgba(236,232,225,0.18)';
        ctx.globalAlpha = i >= offset ? 0.45 + 0.55 * ((i - offset) / Math.max(1, recent.length)) : 1;
        ctx.fillRect(i * (bar + gap), (h - bh) / 2, bar, bh);
      }
      ctx.globalAlpha = 1;
    };
    let raf = requestAnimationFrame(function loop() {
      draw();
      raf = requestAnimationFrame(loop);
    });
    return () => {
      cancelAnimationFrame(raf);
    };
  }, []);
  return <canvas ref={ref} className="rec-wave" aria-hidden="true" />;
}

export function Recorder() {
  const phase = useRecording((s) => s.phase);
  const elapsed = useRecording((s) => s.elapsed);

  useEffect(() => {
    if (phase === 'idle') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLButtonElement || e.target instanceof HTMLSelectElement) return;
      if (e.key === ' ' && phase === 'recording') {
        e.preventDefault();
        void stopRecording();
      } else if (e.key === 'Escape') {
        cancelVoiceFlow();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [phase]);

  useEffect(
    () => () => {
      if (useRecording.getState().phase !== 'idle') cancelVoiceFlow();
    },
    [],
  );

  if (phase === 'idle') return null;

  return (
    <div className="rec-strip" role="region" aria-label="Enregistrement de la voix">
      {phase === 'recording' ? (
        <button type="button" className="rec-btn" data-state="recording" onClick={() => void stopRecording()} autoFocus>
          <span className="rec-dot" aria-hidden="true" />
          <span className="rec-time" aria-live="off">
            {fmt(elapsed)}
          </span>
          <span className="sr-only">Arrêter l’enregistrement</span>
        </button>
      ) : (
        <span className="rec-time" style={{ color: 'var(--text)' }}>
          {phase === 'countdown' ? '3, 2, 1…' : fmt(elapsed)}
        </span>
      )}
      <LiveWave />
      <div className="rec-actions">
        {phase === 'countdown' ? (
          <button type="button" className="btn" onClick={cancelVoiceFlow}>
            Annuler
          </button>
        ) : null}
        {phase === 'recording' ? (
          <button type="button" className="btn" onClick={() => void stopRecording()}>
            Arrêter
          </button>
        ) : null}
        {phase === 'review' || phase === 'saving' ? (
          <>
            <MicSelect compact />
            {hasTake() ? (
              <button type="button" className="btn" onClick={replayTake} disabled={phase === 'saving'}>
                <Icon name="replay" />
                Réécouter
              </button>
            ) : null}
            <button type="button" className="btn" onClick={redoTake} disabled={phase === 'saving'}>
              <Icon name="mic" />
              Refaire
            </button>
            <button type="button" className="btn btn-ghost" onClick={cancelVoiceFlow} disabled={phase === 'saving'}>
              Annuler
            </button>
            {hasTake() ? (
              <button type="button" className="btn btn-primary" onClick={() => void keepTake()} disabled={phase === 'saving'} autoFocus>
                <Icon name="check" />
                {phase === 'saving' ? 'Ajout…' : 'Garder'}
              </button>
            ) : null}
          </>
        ) : null}
      </div>
    </div>
  );
}
