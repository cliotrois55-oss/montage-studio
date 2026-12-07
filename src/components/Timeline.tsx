import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { PEAKS_PER_SECOND } from '../engine/importMedia';
import { player } from '../engine/player';
import { cueText } from '../lib/subtitles';
import { FPS, snapToFrame } from '../lib/timecode';
import {
  assignLanes,
  clipLength,
  layoutVideo,
  moveSpan,
  moveVideoClip,
  projectDuration,
  reorderTargetIndex,
  snap,
  snapPoints,
  snapRange,
  speedOf,
  trimSpan,
  trimVideoClip,
  trimVoiceClip,
  voiceEnd,
} from '../lib/timeline';
import type { ItemKind, ItemRef, Marker, MediaAsset, OverlayClip, Project, VideoClip, VoiceClip } from '../lib/types';
import { addMusicClip, addOverlay, appendVideoClip, deleteSelection, duplicateSelection, removeMarkedRange, shiftItems, splitAtPlayhead, toggleMarker } from '../store/actions';
import { currentProject, MAX_ZOOM, MIN_ZOOM, sameItem, selectedItems, useEditor, useProject } from '../store/editor';
import { usePlayback } from '../store/playback';
import { useRecording } from '../store/recording';
import { Icon } from './Icon';
import { AUDIO_DRAG_TYPE, MEDIA_DRAG_TYPE } from './MediaLibrary';
import { openMenu } from './menuStore';
import { clipMenu, emptyMenu } from './timelineMenu';

const RULER_H = 26;
const SNAP_PX = 8;

const LONG_PRESS_MS = 500;
const MAC = /Mac/.test(navigator.platform);

type Kind = ItemKind;
type Mode = 'move' | 'start' | 'end';

interface DragState {
  kind: Kind;
  id: string;
  mode: Mode;
  startX: number;
  moved: boolean;
  base: Project;
  pointerId: number;
  /** Déplacement de toute la sélection */
  group: ItemRef[] | null;
}

/* ---------- Forme d'onde ---------- */

function Wave({ peaks, from, to, rate, color }: { peaks: readonly number[]; from: number; to: number; rate: number; color: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    const ctx = c?.getContext('2d');
    if (!c || !ctx) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.round(c.clientWidth * dpr));
    const h = Math.max(1, Math.round(c.clientHeight * dpr));
    c.width = w;
    c.height = h;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = color;
    const len = Math.max(0.001, to - from);
    const step = Math.max(1, Math.round(2 * dpr));
    for (let x = 0; x < w; x += step) {
      const t = from + (x / w) * len;
      const v = peaks[Math.floor(t * rate)] ?? 0;
      const bh = Math.max(1, v * h * 0.8);
      ctx.fillRect(x, (h - bh) / 2 + h * 0.08, Math.max(1, step - 1), bh);
    }
  }, [peaks, from, to, rate, color]);
  return <canvas ref={ref} className="clip-wave" aria-hidden="true" />;
}

/* ---------- Tête de lecture ---------- */

function Playhead({ zoom, onGrab }: { zoom: number; onGrab: (e: ReactPointerEvent) => void }) {
  const time = usePlayback((s) => s.time);
  return (
    <div className="playhead" style={{ left: time * zoom }} data-testid="playhead">
      <button type="button" className="playhead-grip" aria-label="Tête de lecture : glisse pour te déplacer" tabIndex={-1} onPointerDown={onGrab} />
    </div>
  );
}

/* ---------- Règle ---------- */

function Ruler({ zoom, width, markers, onScrub }: { zoom: number; width: number; markers: readonly Marker[]; onScrub: (e: ReactPointerEvent) => void }) {
  const steps = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300];
  const major = steps.find((s) => s * zoom >= 80) ?? 300;
  const minor = major / (major >= 10 ? 5 : 2);
  const ticks: { t: number; major: boolean }[] = [];
  const end = width / zoom;
  for (let t = 0; t <= end; t += minor) {
    const isMajor = Math.abs(t / major - Math.round(t / major)) < 1e-6;
    ticks.push({ t, major: isMajor });
  }
  const label = (t: number) => {
    const m = Math.floor(t / 60);
    const s = t % 60;
    return major < 1 ? `${m}:${s.toFixed(1).padStart(4, '0')}` : `${m}:${String(Math.round(s)).padStart(2, '0')}`;
  };
  return (
    <div className="ruler" onPointerDown={onScrub} data-testid="ruler">
      {ticks.map((tk) => (
        <span key={tk.t.toFixed(3)} className={tk.major ? 'tick' : 'tick minor'} style={{ left: tk.t * zoom }}>
          {tk.major ? label(tk.t) : null}
        </span>
      ))}
      {markers.map((m) => (
        <span key={`m${m.t.toFixed(3)}`} className={m.beat ? 'marker beat' : 'marker'} style={{ left: m.t * zoom }} data-testid={m.beat ? 'beat' : 'marker'} />
      ))}
    </div>
  );
}

/* ---------- Clip ---------- */

function Clip({
  kind,
  id,
  left,
  width,
  label,
  selected,
  className,
  top,
  height,
  style,
  onStart,
  children,
  dragging,
}: {
  kind: Kind;
  id: string;
  left: number;
  width: number;
  label: string;
  selected: boolean;
  className: string;
  top?: number;
  height?: number;
  style?: CSSProperties;
  onStart: (e: ReactPointerEvent, kind: Kind, id: string, mode: Mode) => void;
  children?: ReactNode;
  dragging?: boolean;
}) {
  const select = useEditor((s) => s.select);
  const onKey = (e: ReactKeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      e.stopPropagation();
      select({ kind, id });
    }
  };
  const vertical = top !== undefined && height !== undefined ? { top, height, bottom: 'auto' } : {};
  return (
    <div
      role="button"
      tabIndex={0}
      aria-pressed={selected}
      aria-label={label}
      className={`clip ${className}`}
      data-kind={kind}
      data-id={id}
      data-testid={`clip-${kind}`}
      data-dragging={dragging ? 'true' : undefined}
      style={{ left, width: Math.max(4, width), touchAction: selected ? 'none' : 'pan-x', ...vertical, ...style }}
      onPointerDown={(e) => {
        onStart(e, kind, id, 'move');
      }}
      onKeyDown={onKey}
    >
      {children}
      <span
        className="handle handle-start"
        aria-hidden="true"
        onPointerDown={(e) => {
          e.stopPropagation();
          onStart(e, kind, id, 'start');
        }}
      />
      <span
        className="handle handle-end"
        aria-hidden="true"
        onPointerDown={(e) => {
          e.stopPropagation();
          onStart(e, kind, id, 'end');
        }}
      />
    </div>
  );
}

function VideoThumbs({ media, clip, zoom, trackH }: { media: MediaAsset; clip: VideoClip; zoom: number; trackH: number }) {
  const thumbs = media.thumbnails;
  if (!thumbs.length) return null;
  const tileW = Math.max(24, (trackH - 10) * (media.width / Math.max(1, media.height)));
  const width = clipLength(clip) * zoom;
  const count = Math.min(60, Math.ceil(width / tileW));
  return (
    <>
      {Array.from({ length: count }, (_, i) => {
        const t = clip.in + (((i + 0.5) * tileW) / zoom) * speedOf(clip);
        const idx = Math.min(thumbs.length - 1, Math.max(0, Math.floor((t / Math.max(0.001, media.duration)) * thumbs.length)));
        return (
          <span
            key={i}
            aria-hidden="true"
            style={{
              position: 'absolute',
              top: 0,
              bottom: 0,
              left: i * tileW,
              width: tileW,
              backgroundImage: `url(${thumbs[idx] ?? ''})`,
              backgroundSize: 'cover',
              backgroundPosition: 'center',
              opacity: 0.85,
            }}
          />
        );
      })}
    </>
  );
}

const speedTag = (c: { speed?: number }) => (speedOf(c) !== 1 ? `×${speedOf(c).toString().replace('.', ',')} ` : '');

/* ---------- Timeline ---------- */

export function Timeline() {
  const project = useProject();
  const zoom = useEditor((s) => s.zoom);
  const setZoom = useEditor((s) => s.setZoom);
  const selection = useEditor((s) => s.selection);
  const extra = useEditor((s) => s.extra);
  const range = useEditor((s) => s.range);
  const [multi, setMulti] = useState(false);
  const press = useRef<{ x: number; y: number; timer: number } | null>(null);
  const recPhase = useRecording((s) => s.phase);
  const recStart = useRecording((s) => s.start);
  const recElapsed = useRecording((s) => s.elapsed);
  const recLevels = useRecording((s) => s.levels);
  const scroller = useRef<HTMLDivElement>(null);
  const drag = useRef<DragState | null>(null);
  const [videoDrag, setVideoDrag] = useState<{ id: string; dx: number; target: number } | null>(null);
  const [snapAt, setSnapAt] = useState<number | null>(null);
  const [dropIndex, setDropIndex] = useState<number | null>(null);
  const [musicDrop, setMusicDrop] = useState(false);
  const showMusic = !!project && (project.voiceClips.some((c) => c.track !== 'voice') || project.media.some((m) => m.imported));
  const showOverlays = !!project?.overlays?.length;
  const trackCount = 4 + (showMusic ? 1 : 0) + (showOverlays ? 1 : 0);
  const [viewW, setViewW] = useState(800);
  const [viewH, setViewH] = useState(0);
  const trackH = viewH > 0 ? Math.max(28, Math.min(64, Math.floor((viewH - RULER_H - 4) / trackCount))) : 52;
  const fittedFor = useRef<string | null>(null);
  // Cible de dépôt la plus récente, lisible depuis les écouteurs natifs
  const lastTarget = useRef<number | null>(null);

  // Pendant la lecture, la timeline suit la tête de lecture
  useEffect(
    () =>
      usePlayback.subscribe((s) => {
        const el = scroller.current;
        if (!el || !s.playing) return;
        const x = s.time * useEditor.getState().zoom;
        if (x > el.scrollLeft + el.clientWidth - 40 || x < el.scrollLeft) el.scrollLeft = Math.max(0, x - 60);
      }),
    [],
  );

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      setViewW(el.clientWidth);
      setViewH(el.clientHeight);
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
    };
  }, []);

  const total = project ? projectDuration(project) : 0;

  // Ajuste le zoom à l'ouverture d'un projet
  useEffect(() => {
    if (!project || fittedFor.current === project.id || total <= 0 || viewW < 100) return;
    fittedFor.current = project.id;
    setZoom((viewW - 40) / total);
  }, [project, total, viewW, setZoom]);

  // Ctrl + molette : zoom
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const z = useEditor.getState().zoom;
      setZoom(z * Math.exp(-e.deltaY * 0.004));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', onWheel);
    };
  }, [setZoom]);

  if (!project) return null;

  const contentW = Math.max(viewW, Math.max(total, recPhase === 'recording' ? recStart + recElapsed : 0) * zoom + 240);
  const layout = layoutVideo(project.videoClips);
  const dragFrom = videoDrag ? project.videoClips.findIndex((c) => c.id === videoDrag.id) : -1;
  const previewLayout =
    videoDrag && dragFrom >= 0 ? layoutVideo(moveVideoClip(project.videoClips, dragFrom, videoDrag.target)) : layout;
  const mediaById = new Map(project.media.map((m) => [m.id, m]));
  const isSel = (kind: Kind, id: string) => (selection?.kind === kind && selection.id === id) || extra.some((x) => x.kind === kind && x.id === id);

  const timeAt = (clientX: number) => {
    const el = scroller.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    return Math.max(0, (clientX - rect.left + el.scrollLeft) / zoom);
  };

  /* --- Déplacement de la tête de lecture --- */
  const scrub = (e: ReactPointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const target = e.currentTarget as HTMLElement;
    target.setPointerCapture(e.pointerId);
    const wasPlaying = usePlayback.getState().playing;
    if (wasPlaying) player.pause();
    player.seek(timeAt(e.clientX));
    const move = (ev: PointerEvent) => {
      player.seek(timeAt(ev.clientX));
    };
    const up = () => {
      target.removeEventListener('pointermove', move);
      target.removeEventListener('pointerup', up);
      target.removeEventListener('pointercancel', up);
    };
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', up);
    target.addEventListener('pointercancel', up);
  };

  /* --- Glisser / rogner les clips --- */
  const onStart = (e: ReactPointerEvent, kind: Kind, id: string, mode: Mode) => {
    if (e.button !== 0) return;
    const ed = useEditor.getState();
    const already = isSel(kind, id);
    // Ctrl + clic sur Mac ouvre le menu
    if (MAC && e.ctrlKey) return;
    if (multi || e.shiftKey || e.metaKey || e.ctrlKey) {
      e.preventDefault();
      ed.toggleSelect({ kind, id });
      return;
    }
    const group = already && extra.length > 0 && mode === 'move' && kind !== 'video' ? selectedItems() : null;
    if (!group) ed.select({ kind, id });
    if (kind === 'cue') {
      const cue = project.subtitles.cues.find((c) => c.id === id);
      if (cue && mode === 'move') player.seek(cue.start);
    }
    // Au doigt : premier appui = sélection, pour ne pas déplacer un clip en voulant faire défiler
    if (e.pointerType === 'touch' && !already) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { kind, id, mode, startX: e.clientX, moved: false, base: project, pointerId: e.pointerId, group };
    const target = e.currentTarget as HTMLElement;
    const move = (ev: PointerEvent) => {
      onDragMove(ev);
    };
    const up = (ev: PointerEvent) => {
      target.removeEventListener('pointermove', move);
      target.removeEventListener('pointerup', up);
      target.removeEventListener('pointercancel', up);
      onDragEnd(ev.type === 'pointercancel');
    };
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', up);
    target.addEventListener('pointercancel', up);
  };

  const onDragMove = (ev: PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dxPx = ev.clientX - d.startX;
    if (!d.moved) {
      if (Math.abs(dxPx) < 4) return;
      d.moved = true;
      if (!(d.kind === 'video' && d.mode === 'move')) useEditor.getState().beginGesture();
    }
    const dx = dxPx / zoom;
    const base = d.base;
    const thr = SNAP_PX / zoom;
    const playhead = usePlayback.getState().time;
    const points = snapPoints(base, playhead, d.id);
    const apply = useEditor.getState().apply;

    if (d.group) {
      const items = [...base.voiceClips, ...(base.overlays ?? []), ...base.textClips, ...base.subtitles.cues];
      const grabbed = items.find((c) => c.id === d.id);
      if (!grabbed) return;
      const length = 'in' in grabbed ? clipLength(grabbed) : grabbed.end - grabbed.start;
      const moving = new Set(d.group.map((x) => x.id));
      const still = snapPoints(
        {
          ...base,
          voiceClips: base.voiceClips.filter((c) => !moving.has(c.id)),
          overlays: base.overlays?.filter((c) => !moving.has(c.id)),
          textClips: base.textClips.filter((c) => !moving.has(c.id)),
          subtitles: { ...base.subtitles, cues: base.subtitles.cues.filter((c) => !moving.has(c.id)) },
        },
        playhead,
      );
      const r = snapRange(grabbed.start + dx, length, still, thr);
      setSnapAt(r.snapped);
      const group = d.group;
      apply(() => shiftItems(base, group, r.start - grabbed.start));
      return;
    }

    if (d.kind === 'video') {
      const placedBase = layoutVideo(base.videoClips);
      const placed = placedBase.find((p) => p.clip.id === d.id);
      if (!placed) return;
      if (d.mode === 'move') {
        // La place visée suit le pointeur (plus naturel qu'avec le centre d'un long clip)
        const target = reorderTargetIndex(base.videoClips, placed.index, timeAt(ev.clientX));
        lastTarget.current = target;
        setVideoDrag({ id: d.id, dx: dxPx, target });
        return;
      }
      const media = base.media.find((m) => m.id === placed.clip.mediaId);
      if (!media) return;
      let delta = dx;
      if (d.mode === 'end') {
        const s = snap(placed.end + dx, points, thr);
        delta = s.value - placed.end;
        setSnapAt(s.snapped);
      }
      const next = trimVideoClip(placed.clip, d.mode, delta, media.duration);
      apply((p) => ({ ...p, videoClips: p.videoClips.map((c) => (c.id === d.id ? next : c)) }));
      return;
    }

    if (d.kind === 'voice' || d.kind === 'overlay') {
      const edit = <T extends VoiceClip | OverlayClip>(clip: T, max: number): T => {
        if (d.mode === 'move') {
          const r = snapRange(clip.start + dx, clipLength(clip), points, thr);
          setSnapAt(r.snapped);
          return { ...clip, start: r.start };
        }
        const edge = d.mode === 'start' ? clip.start : voiceEnd(clip);
        const s = snap(edge + dx, points, thr);
        setSnapAt(s.snapped);
        return trimVoiceClip(clip, d.mode, s.value - edge, max);
      };
      const durationOf = (c: VoiceClip | OverlayClip) => base.media.find((m) => m.id === c.mediaId)?.duration ?? c.out;
      if (d.kind === 'voice') {
        const clip = base.voiceClips.find((c) => c.id === d.id);
        if (!clip) return;
        const next = edit(clip, durationOf(clip));
        apply((p) => ({ ...p, voiceClips: p.voiceClips.map((c) => (c.id === d.id ? next : c)) }));
      } else {
        const clip = base.overlays?.find((c) => c.id === d.id);
        if (!clip) return;
        const next = edit(clip, durationOf(clip));
        apply((p) => ({ ...p, overlays: p.overlays?.map((c) => (c.id === d.id ? next : c)) }));
      }
      return;
    }

    const list = d.kind === 'text' ? base.textClips : base.subtitles.cues;
    const clip = list.find((c) => c.id === d.id);
    if (!clip) return;
    let start = clip.start;
    let end = clip.end;
    if (d.mode === 'move') {
      const r = snapRange(clip.start + dx, clip.end - clip.start, points, thr);
      setSnapAt(r.snapped);
      ({ start, end } = moveSpan(clip, r.start));
    } else {
      const edge = d.mode === 'start' ? clip.start : clip.end;
      const s = snap(edge + dx, points, thr);
      setSnapAt(s.snapped);
      ({ start, end } = trimSpan(clip, d.mode, s.value - edge));
    }
    if (d.kind === 'text') {
      apply((p) => ({ ...p, textClips: p.textClips.map((c) => (c.id === d.id ? { ...c, start, end } : c)) }));
    } else {
      apply((p) => ({
        ...p,
        subtitles: {
          ...p.subtitles,
          cues: p.subtitles.cues.map((c) => {
            if (c.id !== d.id) return c;
            const scale = (end - start) / Math.max(0.001, c.end - c.start);
            return {
              ...c,
              start,
              end,
              words: c.words.map((w) => ({
                ...w,
                start: start + (w.start - c.start) * (d.mode === 'move' ? 1 : scale),
                end: start + (w.end - c.start) * (d.mode === 'move' ? 1 : scale),
              })),
            };
          }),
        },
      }));
    }
  };

  const onDragEnd = (cancelled: boolean) => {
    const d = drag.current;
    drag.current = null;
    setSnapAt(null);
    if (!d) return;
    if (d.kind === 'video' && d.mode === 'move') {
      const target = lastTarget.current;
      lastTarget.current = null;
      setVideoDrag(null);
      if (!d.moved || cancelled || target === null) return;
      const from = d.base.videoClips.findIndex((c) => c.id === d.id);
      if (from >= 0 && target !== from) {
        useEditor.getState().apply((p) => ({ ...p, videoClips: moveVideoClip(p.videoClips, from, target) }));
      }
      return;
    }
    if (!d.moved) {
      // Simple clic dans une sélection multiple : on garde seulement cet élément
      if (d.group && !cancelled) useEditor.getState().select({ kind: d.kind, id: d.id });
      return;
    }
    if (cancelled) useEditor.getState().cancelGesture();
    else useEditor.getState().endGesture();
  };

  /* --- Dépôt depuis la médiathèque --- */
  const dropTargetIndex = (clientX: number) => {
    const t = timeAt(clientX);
    let index = 0;
    for (const p of layout) if (t > (p.start + p.end) / 2) index = p.index + 1;
    return index;
  };

  const audioTrack = (isMusic: boolean) => {
    const clips = project.voiceClips.filter((c) => (c.track === 'voice') !== isMusic);
    const lanes = assignLanes(clips, (c) => ({ start: c.start, end: voiceEnd(c) }));
    const count = Math.max(1, ...[...lanes.values()].map((l) => l + 1));
    return clips.map((c) => {
      const media = mediaById.get(c.mediaId);
      const h = inner / count;
      const fallback = isMusic ? 'Musique' : 'Voix';
      return (
        <Clip
          key={c.id}
          kind="voice"
          id={c.id}
          left={c.start * zoom}
          width={clipLength(c) * zoom}
          top={5 + (lanes.get(c.id) ?? 0) * h}
          height={h - (count > 1 ? 2 : 0)}
          label={`${c.track === 'sfx' ? 'Bruitage ' : isMusic ? 'Musique ' : ''}${media?.name ?? fallback}, ${clipLength(c).toFixed(1)} secondes`}
          selected={isSel('voice', c.id)}
          className={c.track === 'sfx' ? 'clip-sfx' : isMusic ? 'clip-music' : 'clip-voice'}
          onStart={onStart}
        >
          {media ? <Wave peaks={media.peaks} from={c.in} to={c.out} rate={PEAKS_PER_SECOND} color={isMusic ? '#B79BD8' : '#E5484D'} /> : null}
          <span className="clip-label">
            {speedTag(c)}
            {media?.name ?? fallback}
          </span>
        </Clip>
      );
    });
  };
  const overlays = project.overlays ?? [];
  const overlayLanes = assignLanes(overlays, (c) => ({ start: c.start, end: voiceEnd(c) }));
  const overlayLaneCount = Math.max(1, ...[...overlayLanes.values()].map((l) => l + 1));
  const textLanes = assignLanes(project.textClips, (c) => c);
  const textLaneCount = Math.max(1, ...[...textLanes.values()].map((l) => l + 1));
  const inner = trackH - 10;

  const markerLeft = (index: number) => {
    const p = layout[index];
    if (p) return p.start * zoom;
    return (layout[layout.length - 1]?.end ?? 0) * zoom;
  };

  /* --- Menu du clic droit, ou appui long au doigt --- */
  const menuAt = (target: EventTarget | null, x: number, y: number) => {
    const p = currentProject();
    if (!p || recPhase !== 'idle') return;
    const el = target instanceof Element ? target.closest<HTMLElement>('.clip[data-id]') : null;
    const t = timeAt(x);
    const kind = el?.dataset.kind as Kind | undefined;
    const id = el?.dataset.id;
    if (!kind || !id) {
      openMenu(x, y, emptyMenu(t));
      return;
    }
    const ref: ItemRef = { kind, id };
    if (!selectedItems().some((s) => sameItem(s, ref))) useEditor.getState().select(ref);
    openMenu(x, y, clipMenu(p, ref, t));
  };
  const endPress = () => {
    if (press.current) window.clearTimeout(press.current.timer);
    press.current = null;
  };

  const zoomBy = (f: number) => {
    setZoom(zoom * f);
  };

  return (
    <section className="timeline" aria-label="Timeline" style={{ ['--track-h' as string]: `${trackH}px` }}>
      <div className="timeline-tools" role="toolbar" aria-label="Outils de montage">
        <button type="button" className="btn btn-ghost btn-sm" title="Couper à la tête de lecture (S)" onClick={() => splitAtPlayhead()} data-testid="split">
          <Icon name="scissors" size={16} />
          Couper
        </button>
        <button type="button" className="btn btn-ghost btn-sm" title="Dupliquer (Ctrl+D)" aria-label="Dupliquer" disabled={!selection || selection.kind === 'cue'} onClick={duplicateSelection}>
          <Icon name="copy" size={16} />
          <span className="hide-mobile">Dupliquer</span>
        </button>
        <button type="button" className="btn btn-ghost btn-sm" title="Supprimer (Suppr)" aria-label="Supprimer" disabled={!selection} onClick={deleteSelection}>
          <Icon name="trash" size={16} />
          <span className="hide-mobile">Supprimer</span>
        </button>
        <button type="button" className="btn btn-ghost btn-icon btn-sm" title="Poser ou retirer un repère (M)" aria-label="Poser ou retirer un repère" onClick={() => {
          toggleMarker();
        }}>
          <Icon name="flag" size={16} />
        </button>
        <button type="button" className="btn btn-ghost btn-icon btn-sm" title="Sélectionner plusieurs éléments (Maj + clic)" aria-label="Sélectionner plusieurs éléments" aria-pressed={multi} onClick={() => {
          setMulti(!multi);
        }}>
          <Icon name="layers" size={16} />
        </button>
        {range ? (
          <span className="range-tools">
            <button type="button" className="btn btn-sm" disabled={range.start === null || range.end === null} onClick={removeMarkedRange} data-testid="remove-range">
              <Icon name="scissors" size={16} />
              Retirer le passage
            </button>
            <button type="button" className="btn btn-ghost btn-icon btn-sm" aria-label="Oublier le passage marqué" onClick={() => {
              useEditor.getState().setRange(null);
            }}>
              <Icon name="close" size={16} />
            </button>
          </span>
        ) : null}
        <span className="tool-sep" aria-hidden="true" />
        <button type="button" className="btn btn-ghost btn-icon btn-sm" aria-label="Dézoomer la timeline" onClick={() => {
          zoomBy(1 / 1.4);
        }} disabled={zoom <= MIN_ZOOM}>
          <Icon name="zoomOut" size={16} />
        </button>
        <input
          className="range hide-mobile"
          type="range"
          aria-label="Zoom de la timeline"
          min={Math.log(MIN_ZOOM)}
          max={Math.log(MAX_ZOOM)}
          step={0.01}
          value={Math.log(zoom)}
          style={{ width: 110, minHeight: 30 }}
          onChange={(e) => {
            setZoom(Math.exp(Number(e.target.value)));
          }}
        />
        <button type="button" className="btn btn-ghost btn-icon btn-sm" aria-label="Zoomer la timeline" onClick={() => {
          zoomBy(1.4);
        }} disabled={zoom >= MAX_ZOOM}>
          <Icon name="zoomIn" size={16} />
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          disabled={total <= 0}
          onClick={() => {
            setZoom((viewW - 40) / Math.max(1, total));
            if (scroller.current) scroller.current.scrollLeft = 0;
          }}
        >
          Tout voir
        </button>
      </div>
      <div className="timeline-body">
        <div className="track-heads" aria-hidden="true">
          <div />
          {showOverlays ? (
            <div className="track-head">
              <Icon name="layers" size={16} />
              <span>Par-dessus</span>
            </div>
          ) : null}
          <div className="track-head">
            <Icon name="film" size={16} />
            <span>Vidéo</span>
          </div>
          <div className="track-head">
            <Icon name="mic" size={16} />
            <span>Voix</span>
          </div>
          {showMusic ? (
            <div className="track-head">
              <Icon name="music" size={16} />
              <span>Musique</span>
            </div>
          ) : null}
          <div className="track-head">
            <Icon name="text" size={16} />
            <span>Textes</span>
          </div>
          <div className="track-head">
            <Icon name="captions" size={16} />
            <span>Sous-titres</span>
          </div>
        </div>
        <div className="tracks-scroll" ref={scroller} data-testid="timeline-scroll">
          <div
            className="tracks"
            style={{ width: contentW }}
            onContextMenu={(e) => {
              e.preventDefault();
              endPress();
              menuAt(e.target, e.clientX, e.clientY);
            }}
            onPointerDownCapture={(e) => {
              endPress();
              if (e.pointerType !== 'touch' || !e.isPrimary) return;
              const { clientX: x, clientY: y, target } = e;
              press.current = {
                x,
                y,
                timer: window.setTimeout(() => {
                  press.current = null;
                  if (drag.current?.moved) return;
                  drag.current = null;
                  menuAt(target, x, y);
                }, LONG_PRESS_MS),
              };
            }}
            onPointerMoveCapture={(e) => {
              if (press.current && Math.hypot(e.clientX - press.current.x, e.clientY - press.current.y) > 8) endPress();
            }}
            onPointerUpCapture={endPress}
            onPointerCancelCapture={endPress}
          >
            <Ruler zoom={zoom} width={contentW} markers={project.markers ?? []} onScrub={scrub} />
            {range ? (
              <span
                className="range-band"
                data-testid="range-band"
                style={{
                  left: (range.start ?? range.end ?? 0) * zoom,
                  width: range.start !== null && range.end !== null ? (range.end - range.start) * zoom : 2,
                }}
              />
            ) : null}

            {showOverlays ? (
              <div
                className="track"
                data-testid="overlay-track"
                onPointerDown={(e) => {
                  if (e.target === e.currentTarget) {
                    useEditor.getState().select(null);
                    scrub(e);
                  }
                }}
                onDragOver={(e) => {
                  if (e.dataTransfer.types.includes(MEDIA_DRAG_TYPE) && !e.dataTransfer.types.includes(AUDIO_DRAG_TYPE)) e.preventDefault();
                }}
                onDrop={(e) => {
                  const id = e.dataTransfer.getData(MEDIA_DRAG_TYPE);
                  if (!id) return;
                  e.preventDefault();
                  addOverlay(id, snapToFrame(timeAt(e.clientX)));
                }}
              >
                {overlays.map((c) => {
                  const media = mediaById.get(c.mediaId);
                  const h = inner / overlayLaneCount;
                  return (
                    <Clip
                      key={c.id}
                      kind="overlay"
                      id={c.id}
                      left={c.start * zoom}
                      width={clipLength(c) * zoom}
                      top={5 + (overlayLanes.get(c.id) ?? 0) * h}
                      height={h - (overlayLaneCount > 1 ? 2 : 0)}
                      label={`Par-dessus : ${media?.name ?? 'média'}, ${clipLength(c).toFixed(1)} secondes`}
                      selected={isSel('overlay', c.id)}
                      className="clip-video clip-overlay"
                      onStart={onStart}
                    >
                      {media ? <VideoThumbs media={media} clip={c} zoom={zoom} trackH={h + 10} /> : null}
                      <span className="clip-label">
                        {speedTag(c)}
                        {media?.name ?? 'Média'}
                      </span>
                    </Clip>
                  );
                })}
              </div>
            ) : null}

            {/* Piste vidéo */}
            <div
              className="track"
              data-drop={dropIndex !== null}
              onPointerDown={(e) => {
                if (e.target === e.currentTarget) {
                  useEditor.getState().select(null);
                  scrub(e);
                }
              }}
              onDragOver={(e) => {
                if (e.dataTransfer.types.includes(MEDIA_DRAG_TYPE) && !e.dataTransfer.types.includes(AUDIO_DRAG_TYPE)) {
                  e.preventDefault();
                  setDropIndex(dropTargetIndex(e.clientX));
                }
              }}
              onDragLeave={() => {
                setDropIndex(null);
              }}
              onDrop={(e) => {
                const id = e.dataTransfer.getData(MEDIA_DRAG_TYPE);
                setDropIndex(null);
                if (id) {
                  e.preventDefault();
                  appendVideoClip(id, dropTargetIndex(e.clientX));
                }
              }}
            >
              {previewLayout.map((p) => {
                const media = mediaById.get(p.clip.mediaId);
                const dragging = videoDrag?.id === p.clip.id;
                const origStart = layout.find((o) => o.clip.id === p.clip.id)?.start ?? p.start;
                return (
                  <Clip
                    key={p.clip.id}
                    kind="video"
                    id={p.clip.id}
                    left={dragging ? origStart * zoom + (videoDrag?.dx ?? 0) : p.start * zoom}
                    width={(p.end - p.start) * zoom}
                    label={`Clip ${media?.name ?? 'vidéo'}, ${(p.end - p.start).toFixed(1)} secondes`}
                    selected={isSel('video', p.clip.id)}
                    className="clip-video"
                    dragging={dragging}
                    onStart={onStart}
                  >
                    {media ? <VideoThumbs media={media} clip={p.clip} zoom={zoom} trackH={trackH} /> : null}
                    <span className="clip-label">
                      {speedTag(p.clip)}
                      {media?.name ?? 'Vidéo'}
                    </span>
                    {p.clip.muted && media?.hasAudio ? (
                      <span className="clip-muted" title="Son coupé">
                        <Icon name="mute" size={14} />
                      </span>
                    ) : null}
                  </Clip>
                );
              })}
              {videoDrag
                ? null
                : layout.slice(1).map((p) =>
                    p.clip.transition ? <span key={`t${p.clip.id}`} className="transition-mark" data-testid="transition-mark" style={{ left: p.start * zoom }} /> : null,
                  )}
              {videoDrag ? <span className="drop-marker" style={{ left: (previewLayout[videoDrag.target]?.start ?? 0) * zoom }} /> : null}
              {dropIndex !== null ? <span className="drop-marker" style={{ left: markerLeft(dropIndex) }} /> : null}
              {layout.length === 0 ? <span className="timeline-empty" style={{ top: 16 }}>Tes vidéos s’enchaîneront ici.</span> : null}
            </div>

            {/* Piste voix */}
            <div
              className="track"
              onPointerDown={(e) => {
                if (e.target === e.currentTarget) {
                  useEditor.getState().select(null);
                  scrub(e);
                }
              }}
            >
              {audioTrack(false)}
              {recPhase === 'recording' ? (
                <div className="clip clip-live" style={{ left: recStart * zoom, width: Math.max(2, recElapsed * zoom) }} aria-hidden="true">
                  <Wave peaks={recLevels} from={0} to={recElapsed} rate={FPS} color="#FFFFFF" />
                </div>
              ) : null}
            </div>

            {showMusic ? (
              <div
                className="track"
                data-testid="music-track"
                data-drop={musicDrop}
                onPointerDown={(e) => {
                  if (e.target === e.currentTarget) {
                    useEditor.getState().select(null);
                    scrub(e);
                  }
                }}
                onDragOver={(e) => {
                  if (e.dataTransfer.types.includes(AUDIO_DRAG_TYPE)) {
                    e.preventDefault();
                    setMusicDrop(true);
                  }
                }}
                onDragLeave={() => {
                  setMusicDrop(false);
                }}
                onDrop={(e) => {
                  const id = e.dataTransfer.getData(AUDIO_DRAG_TYPE);
                  setMusicDrop(false);
                  if (id) {
                    e.preventDefault();
                    addMusicClip(id, snapToFrame(timeAt(e.clientX)));
                  }
                }}
              >
                {audioTrack(true)}
              </div>
            ) : null}

            {/* Piste textes */}
            <div
              className="track"
              onPointerDown={(e) => {
                if (e.target === e.currentTarget) {
                  useEditor.getState().select(null);
                  scrub(e);
                }
              }}
            >
              {project.textClips.map((c) => {
                const lane = textLanes.get(c.id) ?? 0;
                const h = inner / textLaneCount;
                return (
                  <Clip
                    key={c.id}
                    kind="text"
                    id={c.id}
                    left={c.start * zoom}
                    width={(c.end - c.start) * zoom}
                    top={5 + lane * h}
                    height={h - (textLaneCount > 1 ? 2 : 0)}
                    label={`Texte : ${c.text}`}
                    selected={isSel('text', c.id)}
                    className="clip-text"
                    onStart={onStart}
                  >
                    <span className="clip-label">{c.text || 'Texte'}</span>
                  </Clip>
                );
              })}
            </div>

            {/* Piste sous-titres */}
            <div
              className="track"
              onPointerDown={(e) => {
                if (e.target === e.currentTarget) {
                  useEditor.getState().select(null);
                  scrub(e);
                }
              }}
            >
              {project.subtitles.cues.map((c) => (
                <Clip
                  key={c.id}
                  kind="cue"
                  id={c.id}
                  left={c.start * zoom}
                  width={(c.end - c.start) * zoom}
                  label={`Sous-titre : ${cueText(c)}`}
                  selected={isSel('cue', c.id)}
                  className="clip-cue"
                  onStart={onStart}
                >
                  <span className="clip-label">{cueText(c)}</span>
                </Clip>
              ))}
            </div>

            {snapAt !== null ? <span className="snap-line" style={{ left: snapAt * zoom }} /> : null}
            <Playhead zoom={zoom} onGrab={scrub} />
          </div>
        </div>
      </div>
    </section>
  );
}
