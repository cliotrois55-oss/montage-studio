import { useRef, useState } from 'react';

/** Poignée pour redimensionner un panneau (souris, doigt ou flèches du clavier). */
export function Splitter({
  orientation,
  value,
  min,
  max,
  onChange,
  invert = false,
  label,
}: {
  orientation: 'vertical' | 'horizontal';
  value: number;
  min: number;
  max: number;
  onChange: (v: number) => void;
  invert?: boolean;
  label: string;
}) {
  const start = useRef<{ pos: number; value: number } | null>(null);
  const [active, setActive] = useState(false);
  const clamp = (v: number) => Math.min(max, Math.max(min, v));
  return (
    <div
      role="separator"
      aria-orientation={orientation}
      aria-label={label}
      aria-valuenow={Math.round(value)}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      className={orientation === 'vertical' ? 'splitter' : 'splitter splitter-h'}
      data-active={active}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        start.current = { pos: orientation === 'vertical' ? e.clientX : e.clientY, value };
        setActive(true);
      }}
      onPointerMove={(e) => {
        if (!start.current) return;
        const pos = orientation === 'vertical' ? e.clientX : e.clientY;
        const d = (pos - start.current.pos) * (invert ? -1 : 1);
        onChange(clamp(start.current.value + d));
      }}
      onPointerUp={() => {
        start.current = null;
        setActive(false);
      }}
      onPointerCancel={() => {
        start.current = null;
        setActive(false);
      }}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 40 : 10;
        const dec = orientation === 'vertical' ? 'ArrowLeft' : 'ArrowUp';
        const inc = orientation === 'vertical' ? 'ArrowRight' : 'ArrowDown';
        if (e.key === dec || e.key === inc) {
          e.preventDefault();
          e.stopPropagation();
          const sign = (e.key === inc ? 1 : -1) * (invert ? -1 : 1);
          onChange(clamp(value + sign * step));
        }
      }}
    />
  );
}
