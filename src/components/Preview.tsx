import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { player } from '../engine/player';
import { drawText, orientedSize, overlayRect } from '../engine/render';
import { ASPECTS } from '../lib/project';
import { cropAt } from '../lib/scene';
import { clamp, layoutVideo, projectDuration, voiceEnd } from '../lib/timeline';
import type { ItemRef, OverlayClip, Project } from '../lib/types';
import { editCrop, sourceTimeAt } from '../store/actions';
import { useEditor, useProject } from '../store/editor';
import { usePlayback } from '../store/playback';
import { useRecording } from '../store/recording';
import { Recorder } from './Recorder';
import { Transport } from './Transport';

interface Size {
  w: number;
  h: number;
}

/** Glisser avec un ou deux doigts : déplacement + pincement. */
function usePointerGesture(onMove: (dx: number, dy: number, scale: number) => void) {
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const last = useRef<{ x: number; y: number; dist: number } | null>(null);
  const center = () => {
    const pts = [...pointers.current.values()];
    const x = pts.reduce((a, p) => a + p.x, 0) / pts.length;
    const y = pts.reduce((a, p) => a + p.y, 0) / pts.length;
    const [a, b] = pts;
    const dist = a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
    return { x, y, dist };
  };
  return {
    onPointerDown: (e: ReactPointerEvent) => {
      e.currentTarget.setPointerCapture(e.pointerId);
      pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      last.current = center();
      useEditor.getState().beginGesture();
    },
    onPointerMove: (e: ReactPointerEvent) => {
      if (!pointers.current.has(e.pointerId)) return;
      pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const c = center();
      const prev = last.current;
      if (prev) {
        const scale = prev.dist > 0 && c.dist > 0 ? c.dist / prev.dist : 1;
        onMove(c.x - prev.x, c.y - prev.y, scale);
      }
      last.current = c;
    },
    onPointerUp: (e: ReactPointerEvent) => {
      pointers.current.delete(e.pointerId);
      last.current = pointers.current.size ? center() : null;
      if (pointers.current.size === 0) useEditor.getState().endGesture();
    },
    onPointerCancel: (e: ReactPointerEvent) => {
      pointers.current.delete(e.pointerId);
      if (pointers.current.size === 0) useEditor.getState().endGesture();
    },
  };
}

/** Molette sur l'élément : zoom. */
function useWheelZoom(item: ItemRef, min: number, max: number) {
  const ref = useRef<HTMLDivElement>(null);
  const { kind, id } = item;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      editCrop({ kind, id }, (c) => ({ ...c, scale: clamp(c.scale * Math.exp(-e.deltaY * 0.0015), min, max) }));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', onWheel);
    };
  }, [kind, id, min, max]);
  return ref;
}

/** Cadre doré autour d'une image posée par-dessus la vidéo. */
function OverlayFrame({ project, clip, size, time }: { project: Project; clip: OverlayClip; size: Size; time: number }) {
  const item: ItemRef = { kind: 'overlay', id: clip.id };
  const ref = useWheelZoom(item, 0.05, 3);
  const gesture = usePointerGesture((dx, dy, scale) => {
    editCrop(item, (c) => ({ scale: clamp(c.scale * scale, 0.05, 3), x: clamp(c.x + dx / size.w, -1, 1), y: clamp(c.y + dy / size.h, -1, 1) }));
  });
  const media = project.media.find((m) => m.id === clip.mediaId);
  if (!media) return null;
  const { w, h } = orientedSize(media, clip);
  const box = overlayRect(w, h, size.w, size.h, cropAt(clip, sourceTimeAt(project, item, time) ?? clip.in));
  return (
    <div
      ref={ref}
      className="overlay-box"
      data-testid="overlay-box"
      aria-label="Image par-dessus : glisse pour déplacer, molette ou pincement pour agrandir"
      style={{ left: box.x, top: box.y, width: box.w, height: box.h }}
      {...gesture}
    />
  );
}

function CropOverlay({ clipId, size }: { clipId: string; size: Size }) {
  const item: ItemRef = { kind: 'video', id: clipId };
  const gesture = usePointerGesture((dx, dy, scale) => {
    editCrop(item, (c) => ({
      scale: clamp(c.scale * scale, 0.3, 5),
      x: clamp(c.x + dx / size.w, -1.5, 1.5),
      y: clamp(c.y + dy / size.h, -1.5, 1.5),
    }));
  });
  const ref = useWheelZoom(item, 0.3, 5);
  return (
    <div
      ref={ref}
      className="overlay-box subtle"
      style={{ inset: 0 }}
      aria-label="Recadrage : glisse pour déplacer, molette ou pincement pour zoomer"
      {...gesture}
    >
      <span className="crop-hint">Glisse pour cadrer, molette ou pince pour zoomer</span>
    </div>
  );
}

function TextOverlay({ project, textId, size, canvas }: { project: Project; textId: string; size: Size; canvas: HTMLCanvasElement }) {
  const clip = project.textClips.find((t) => t.id === textId);
  const gesture = usePointerGesture((dx, dy) => {
    useEditor.getState().apply((p) => ({
      ...p,
      textClips: p.textClips.map((t) =>
        t.id === textId ? { ...t, x: clamp(t.x + dx / size.w, 0.05, 0.95), y: clamp(t.y + dy / size.h, 0.04, 0.96) } : t,
      ),
    }));
  });
  const ctx = canvas.getContext('2d');
  if (!clip || !ctx) return null;
  const W = canvas.width;
  const H = canvas.height;
  const box = drawText(ctx, clip, W, H, Math.min(W, H) / 1080, true);
  return (
    <div
      className="overlay-box"
      aria-label="Texte : glisse pour le déplacer"
      style={{
        left: `${(box.x / W) * 100}%`,
        top: `${(box.y / H) * 100}%`,
        width: `${(box.w / W) * 100}%`,
        height: `${(box.h / H) * 100}%`,
      }}
      {...gesture}
    />
  );
}

function SubtitleOverlay({ project, size }: { project: Project; size: Size }) {
  const gesture = usePointerGesture((_dx, dy) => {
    useEditor.getState().apply((p) => ({ ...p, subtitles: { ...p.subtitles, y: clamp(p.subtitles.y + dy / size.h, 0.08, 0.94) } }));
  });
  return (
    <div
      className="overlay-box subtle"
      aria-label="Sous-titres : glisse vers le haut ou le bas pour les placer"
      style={{ left: '6%', right: '6%', top: `${project.subtitles.y * 100 - 7}%`, height: '14%', cursor: 'ns-resize' }}
      {...gesture}
    />
  );
}

export function Preview() {
  const project = useProject();
  const selection = useEditor((s) => s.selection);
  const time = usePlayback((s) => s.time);
  const playing = usePlayback((s) => s.playing);
  const rec = useRecording((s) => s.phase);
  const count = useRecording((s) => s.count);
  const viewRef = useRef<HTMLDivElement>(null);
  const [canvas, setCanvas] = useState<HTMLCanvasElement | null>(null);
  const [display, setDisplay] = useState<Size>({ w: 0, h: 0 });
  const aspect = project?.aspect ?? '9:16';
  const { width: EW, height: EH } = ASPECTS[aspect];

  useLayoutEffect(() => {
    const el = viewRef.current;
    if (!el) return;
    const fit = () => {
      const style = getComputedStyle(el);
      const padX = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
      const padY = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
      const aw = Math.max(0, el.clientWidth - padX);
      const ah = Math.max(0, el.clientHeight - padY);
      const s = Math.min(aw / EW, ah / EH);
      setDisplay({ w: Math.floor(EW * s), h: Math.floor(EH * s) });
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => {
      ro.disconnect();
    };
  }, [EW, EH]);

  useEffect(() => {
    const c = canvas;
    if (!c || display.w === 0) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.min(EW, Math.round(display.w * dpr));
    player.attach(c, w, Math.round((w * EH) / EW));
    player.requestStill();
    return () => {
      player.detach(c);
    };
  }, [canvas, display.w, EW, EH]);

  if (!project) return null;
  const total = projectDuration(project);
  const empty = total <= 0;

  let overlay = null;
  if (!playing && rec === 'idle' && canvas && display.w > 0) {
    if (selection?.kind === 'video') {
      const placed = layoutVideo(project.videoClips).find((v) => v.clip.id === selection.id);
      if (placed && time >= placed.start && time < placed.end) {
        overlay = <CropOverlay clipId={selection.id} size={display} />;
      }
    } else if (selection?.kind === 'overlay') {
      const o = project.overlays?.find((x) => x.id === selection.id);
      if (o && time >= o.start && time < voiceEnd(o)) overlay = <OverlayFrame project={project} clip={o} size={display} time={time} />;
    } else if (selection?.kind === 'text') {
      const t = project.textClips.find((x) => x.id === selection.id);
      if (t && time >= t.start && time < t.end) overlay = <TextOverlay project={project} textId={t.id} size={display} canvas={canvas} />;
    } else if (selection?.kind === 'cue') {
      overlay = <SubtitleOverlay project={project} size={display} />;
    }
  }

  return (
    <section className="stage" aria-label="Aperçu">
      <div className="stage-view" ref={viewRef}>
        <div
          className="canvas-wrap"
          style={{ width: display.w, height: display.h, visibility: empty && project.media.length === 0 ? 'hidden' : 'visible' }}
        >
           <canvas ref={setCanvas} aria-label="Aperçu de la vidéo" data-testid="preview-canvas" />
          {overlay}
          {rec === 'countdown' ? (
            <div className="countdown" aria-live="assertive">
              <span className="countdown-num" key={count}>
                {count}
              </span>
              <span className="countdown-label">Prépare-toi à parler</span>
            </div>
          ) : null}
          {rec === 'recording' ? <span className="live-badge">Enregistrement</span> : null}
        </div>
        {empty && project.media.length === 0 ? (
          <div className="stage-empty" style={{ position: 'absolute' }}>
            <strong>Ajoute tes vidéos</strong>
            Glisse tes vidéos, photos et musiques dans « Médias », ou clique sur « Importer ».
          </div>
        ) : null}
      </div>
      {rec === 'idle' ? <Transport /> : null}
      <Recorder />
    </section>
  );
}
