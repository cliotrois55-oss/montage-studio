import { ASPECTS } from '../lib/project';
import { clipLength, layoutVideo } from '../lib/timeline';
import { formatDuration, formatTimecode } from '../lib/timecode';
import type { AspectRatio, Project, VideoClip, VoiceClip } from '../lib/types';
import { deleteSelection, duplicateSelection } from '../store/actions';
import { useEditor, useProject } from '../store/editor';
import { Icon } from './Icon';
import { TextEditor } from './TextPanel';

const pct = (v: number) => `${Math.round(v * 100)} %`;

function Slider({
  label,
  value,
  min,
  max,
  step,
  onChange,
  format = pct,
  testId,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
  format?: (v: number) => string;
  testId?: string;
}) {
  const begin = useEditor((s) => s.beginGesture);
  const end = useEditor((s) => s.endGesture);
  return (
    <label className="field">
      <span className="row-between">
        <span>{label}</span>
        <span className="tnum">{format(value)}</span>
      </span>
      <input
        className="range"
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        data-testid={testId}
        onPointerDown={begin}
        onPointerUp={end}
        onPointerCancel={end}
        onKeyUp={end}
        onKeyDown={begin}
        onBlur={end}
        onChange={(e) => {
          onChange(Number(e.target.value));
        }}
      />
    </label>
  );
}

function updateVideo(id: string, fn: (c: VideoClip) => VideoClip) {
  useEditor.getState().apply((p) => ({ ...p, videoClips: p.videoClips.map((c) => (c.id === id ? fn(c) : c)) }));
}

function updateVoice(id: string, fn: (c: VoiceClip) => VoiceClip) {
  useEditor.getState().apply((p) => ({ ...p, voiceClips: p.voiceClips.map((c) => (c.id === id ? fn(c) : c)) }));
}

function ClipActions() {
  return (
    <div className="row">
      <button type="button" className="btn btn-sm" onClick={duplicateSelection}>
        <Icon name="copy" size={16} />
        Dupliquer
      </button>
      <button type="button" className="btn btn-sm" onClick={deleteSelection}>
        <Icon name="trash" size={16} />
        Supprimer
      </button>
    </div>
  );
}

function VideoSection({ project, clip }: { project: Project; clip: VideoClip }) {
  const media = project.media.find((m) => m.id === clip.mediaId);
  const placed = layoutVideo(project.videoClips).find((v) => v.clip.id === clip.id);
  return (
    <>
      <section className="inspector-section">
        <h3>Clip vidéo</h3>
        <p className="hint">
          {media?.name ?? 'Vidéo'}, de {formatTimecode(placed?.start ?? 0)} à {formatTimecode(placed?.end ?? 0)} ({formatDuration(clipLength(clip))})
        </p>
        <ClipActions />
      </section>
      <section className="inspector-section">
        <h3>Son d’origine du clip</h3>
        {media?.hasAudio ? (
          <>
            <label className="check">
              <input
                type="checkbox"
                checked={clip.muted}
                onChange={(e) => {
                  const muted = e.target.checked;
                  updateVideo(clip.id, (c) => ({ ...c, muted }));
                }}
              />
              Couper le son de ce clip
            </label>
            {!clip.muted ? (
              <Slider
                label="Volume du clip"
                value={clip.volume}
                min={0}
                max={2}
                step={0.05}
                onChange={(v) => {
                  updateVideo(clip.id, (c) => ({ ...c, volume: v }));
                }}
              />
            ) : null}
          </>
        ) : (
          <p className="hint">Cette vidéo n’a pas de son.</p>
        )}
      </section>
      <section className="inspector-section">
        <h3>Cadrage</h3>
        <p className="hint">Place la tête de lecture sur le clip, puis glisse l’image dans l’aperçu pour la cadrer.</p>
        <Slider
          label="Zoom"
          value={clip.crop.scale}
          min={0.3}
          max={4}
          step={0.01}
          onChange={(v) => {
            updateVideo(clip.id, (c) => ({ ...c, crop: { ...c.crop, scale: v } }));
          }}
        />
        <button
          type="button"
          className="btn btn-sm"
          disabled={clip.crop.scale === 1 && clip.crop.x === 0 && clip.crop.y === 0}
          onClick={() => {
            updateVideo(clip.id, (c) => ({ ...c, crop: { scale: 1, x: 0, y: 0 } }));
          }}
        >
          <Icon name="reset" size={16} />
          Remplir le cadre
        </button>
      </section>
    </>
  );
}

function VoiceSection({ clip }: { clip: VoiceClip }) {
  const isMusic = clip.track === 'music';
  return (
    <section className="inspector-section">
      <h3>{isMusic ? 'Musique' : 'Voix off'}</h3>
      <p className="hint">
        Commence à {formatTimecode(clip.start)}, dure {formatDuration(clipLength(clip))}. Glisse-{isMusic ? 'le' : 'la'} sur la timeline pour {isMusic ? 'le' : 'la'} déplacer.
        {isMusic ? ' Le son baisse en fondu à la fin de la vidéo.' : ''}
      </p>
      <div className="segmented" role="group" aria-label="Piste du son">
        {(
          [
            ['voice', 'Voix off'],
            ['music', 'Musique'],
          ] as const
        ).map(([track, label]) => (
          <button
            key={track}
            type="button"
            aria-pressed={clip.track === track}
            onClick={() => {
              updateVoice(clip.id, (c) => ({ ...c, track }));
            }}
          >
            {label}
          </button>
        ))}
      </div>
      <p className="hint">Les sous-titres « Voix off » n’écoutent que la piste Voix.</p>
      <Slider
        label={isMusic ? 'Volume du morceau' : 'Volume de la prise'}
        value={clip.volume}
        min={0}
        max={2}
        step={0.05}
        onChange={(v) => {
          updateVoice(clip.id, (c) => ({ ...c, volume: v }));
        }}
      />
      <ClipActions />
    </section>
  );
}

export function ProjectSettings({ project }: { project: Project }) {
  const apply = useEditor((s) => s.apply);
  return (
    <>
      <section className="inspector-section">
        <h3>Format</h3>
        <div className="segmented" role="group" aria-label="Format de la vidéo">
          {(Object.keys(ASPECTS) as AspectRatio[]).map((a) => (
            <button
              key={a}
              type="button"
              aria-pressed={project.aspect === a}
              onClick={() => {
                apply((p) => ({ ...p, aspect: a }));
              }}
            >
              {a}
            </button>
          ))}
        </div>
        <p className="hint">
          {ASPECTS[project.aspect].label}, export en {ASPECTS[project.aspect].width}×{ASPECTS[project.aspect].height}.
        </p>
      </section>
      <section className="inspector-section">
        <h3>Volumes</h3>
        <Slider
          label="Son des vidéos"
          value={project.audio.originalVolume}
          min={0}
          max={2}
          step={0.05}
          testId="volume-original"
          onChange={(v) => {
            apply((p) => ({ ...p, audio: { ...p.audio, originalVolume: v } }));
          }}
        />
        <Slider
          label="Voix off"
          value={project.audio.voiceVolume}
          min={0}
          max={2}
          step={0.05}
          testId="volume-voice"
          onChange={(v) => {
            apply((p) => ({ ...p, audio: { ...p.audio, voiceVolume: v } }));
          }}
        />
        <Slider
          label="Musique"
          value={project.audio.musicVolume}
          min={0}
          max={2}
          step={0.05}
          testId="volume-music"
          onChange={(v) => {
            apply((p) => ({ ...p, audio: { ...p.audio, musicVolume: v } }));
          }}
        />
      </section>
    </>
  );
}

export function Inspector() {
  const project = useProject();
  const selection = useEditor((s) => s.selection);
  if (!project) return null;
  let section = null;
  if (selection?.kind === 'video') {
    const clip = project.videoClips.find((c) => c.id === selection.id);
    if (clip) section = <VideoSection project={project} clip={clip} />;
  } else if (selection?.kind === 'voice') {
    const clip = project.voiceClips.find((c) => c.id === selection.id);
    if (clip) section = <VoiceSection clip={clip} />;
  } else if (selection?.kind === 'text') {
    const clip = project.textClips.find((c) => c.id === selection.id);
    if (clip)
      section = (
        <section className="inspector-section">
          <TextEditor clip={clip} />
        </section>
      );
  }
  return (
    <div>
      {section ?? (
        <section className="inspector-section">
          <p className="hint">Clique sur un clip de la timeline pour régler son son, son cadrage ou son texte.</p>
        </section>
      )}
      <ProjectSettings project={project} />
    </div>
  );
}
