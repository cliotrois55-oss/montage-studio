import { player } from '../engine/player';
import { chooseMic, startVoiceFlow, useMics } from '../engine/voiceFlow';
import { formatTimecode } from '../lib/timecode';
import { projectDuration } from '../lib/timeline';
import { useProject } from '../store/editor';
import { usePlayback } from '../store/playback';
import { Icon } from './Icon';

export function Timecode() {
  const time = usePlayback((s) => s.time);
  const project = useProject();
  const total = project ? projectDuration(project) : 0;
  return (
    <span className="timecode" aria-label="Position de lecture" data-testid="timecode">
      {formatTimecode(time)}
      <span className="total"> / {formatTimecode(total)}</span>
    </span>
  );
}

export function RecordButton() {
  return (
    <button type="button" className="rec-btn" data-state="idle" onClick={() => void startVoiceFlow()}>
      <span className="rec-dot" aria-hidden="true" />
      <span>
        Enregistrer <span className="rec-label-long">la </span>voix
      </span>
    </button>
  );
}

export function MicSelect({ compact = false }: { compact?: boolean }) {
  const devices = useMics((s) => s.devices);
  const deviceId = useMics((s) => s.deviceId);
  if (devices.length < 2) return null;
  return (
    <label className={compact ? 'row' : 'field'}>
      <span className={compact ? 'sr-only' : undefined}>Micro</span>
      <select
        className="select"
        value={deviceId ?? devices[0]?.id ?? ''}
        onChange={(e) => {
          chooseMic(e.target.value);
        }}
        style={compact ? { maxWidth: 180, minHeight: 34 } : undefined}
        aria-label="Choisir le micro"
      >
        {devices.map((d) => (
          <option key={d.id} value={d.id}>
            {d.label}
          </option>
        ))}
      </select>
    </label>
  );
}

export function Transport() {
  const playing = usePlayback((s) => s.playing);
  return (
    <div className="transport">
      <div className="transport-left">
        <Timecode />
      </div>
      <div className="transport-center">
        <button type="button" className="btn btn-ghost btn-icon hide-mobile" aria-label="Image précédente" title="Image précédente (←)" onClick={() => {
          player.step(-1);
        }}>
          <Icon name="prevFrame" />
        </button>
        <button
          type="button"
          className="play-btn"
          aria-label={playing ? 'Mettre en pause' : 'Lire'}
          title={playing ? 'Pause (Espace)' : 'Lire (Espace)'}
          onClick={() => {
            player.toggle();
          }}
        >
          <Icon name={playing ? 'pause' : 'play'} size={22} />
        </button>
        <button type="button" className="btn btn-ghost btn-icon hide-mobile" aria-label="Image suivante" title="Image suivante (→)" onClick={() => {
          player.step(1);
        }}>
          <Icon name="nextFrame" />
        </button>
      </div>
      <div className="transport-right">
        <span className="hide-mobile">
          <MicSelect compact />
        </span>
        <RecordButton />
      </div>
    </div>
  );
}
