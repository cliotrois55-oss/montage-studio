import { create } from 'zustand';

export type RecPhase = 'idle' | 'countdown' | 'recording' | 'review' | 'saving';

interface RecordingState {
  phase: RecPhase;
  count: number;
  /** Position de départ dans la timeline */
  start: number;
  elapsed: number;
  /** Niveaux récents (0..1), un par image, pour la forme d'onde en direct */
  levels: number[];
  set: (patch: Partial<Omit<RecordingState, 'set'>>) => void;
}

export const useRecording = create<RecordingState>((set) => ({
  phase: 'idle',
  count: 3,
  start: 0,
  elapsed: 0,
  levels: [],
  set: (patch) => {
    set(patch);
  },
}));
