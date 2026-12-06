import { create } from 'zustand';

interface PlaybackState {
  time: number;
  playing: boolean;
  /** Vitesse : négative pour la lecture arrière (J) */
  rate: number;
  setTime: (t: number) => void;
  setPlaying: (playing: boolean, rate?: number) => void;
}

export const usePlayback = create<PlaybackState>((set) => ({
  time: 0,
  playing: false,
  rate: 1,
  setTime: (t) => {
    set({ time: Math.max(0, t) });
  },
  setPlaying: (playing, rate = 1) => {
    set({ playing, rate });
  },
}));
