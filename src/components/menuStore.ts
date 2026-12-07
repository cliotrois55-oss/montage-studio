import { create } from 'zustand';
import type { IconName } from './Icon';

export interface MenuItem {
  label: string;
  icon?: IconName;
  shortcut?: string;
  danger?: boolean;
  disabled?: boolean;
  run: () => void;
}
export type MenuEntry = MenuItem | 'sep';

interface MenuState {
  menu: { x: number; y: number; items: MenuEntry[] } | null;
}

export const useMenu = create<MenuState>(() => ({ menu: null }));

export function openMenu(x: number, y: number, items: MenuEntry[]): void {
  useMenu.setState({ menu: { x, y, items } });
}
export function closeMenu(): void {
  useMenu.setState({ menu: null });
}
