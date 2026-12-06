import { create } from 'zustand';
import { newId } from '../lib/ids';

export interface Notice {
  id: string;
  tone: 'info' | 'error' | 'success';
  title: string;
  /** Ce qu'il faut faire pour régler le problème */
  help?: string;
}

interface NoticeState {
  notices: Notice[];
  push: (n: Omit<Notice, 'id'>) => string;
  dismiss: (id: string) => void;
}

export const useNotices = create<NoticeState>((set) => ({
  notices: [],
  push: (n) => {
    const id = newId();
    set((s) => ({ notices: [...s.notices.filter((x) => x.title !== n.title), { ...n, id }].slice(-4) }));
    return id;
  },
  dismiss: (id) => {
    set((s) => ({ notices: s.notices.filter((n) => n.id !== id) }));
  },
}));

export const notify = (n: Omit<Notice, 'id'>): string => useNotices.getState().push(n);
