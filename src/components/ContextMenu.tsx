import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Icon } from './Icon';
import { closeMenu, useMenu } from './menuStore';

/** Menu du clic droit (ou de l'appui long au doigt). Flèches, Entrée et Échap au clavier. */
export function ContextMenu() {
  const menu = useMenu((s) => s.menu);
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x: 0, y: 0 });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!menu || !el) return;
    // Reste entièrement visible près des bords
    setPos({
      x: Math.max(8, Math.min(menu.x, window.innerWidth - el.offsetWidth - 8)),
      y: Math.max(8, Math.min(menu.y, window.innerHeight - el.offsetHeight - 8)),
    });
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    el.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true });
    return () => {
      previous?.focus({ preventScroll: true });
    };
  }, [menu]);

  useEffect(() => {
    if (!menu) return;
    const outside = (e: Event) => {
      if (!(e.target instanceof Node) || !ref.current?.contains(e.target)) closeMenu();
    };
    const onKey = (e: KeyboardEvent) => {
      const items = [...(ref.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])];
      const i = items.findIndex((b) => b === document.activeElement);
      if (e.key === 'ArrowDown') items[(i + 1) % items.length]?.focus();
      else if (e.key === 'ArrowUp') items[(i - 1 + items.length) % items.length]?.focus();
      else if (e.key === 'Escape' || e.key === 'Tab') closeMenu();
      else if (e.key !== 'Enter' && e.key !== ' ') return;
      e.stopPropagation();
      if (e.key !== 'Enter' && e.key !== ' ') e.preventDefault();
    };
    window.addEventListener('pointerdown', outside, true);
    window.addEventListener('wheel', outside, true);
    window.addEventListener('resize', closeMenu);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('wheel', outside, true);
      window.removeEventListener('resize', closeMenu);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [menu]);

  if (!menu) return null;
  return (
    <div ref={ref} className="ctx-menu" role="menu" style={{ left: pos.x, top: pos.y }} data-testid="context-menu" onContextMenu={(e) => {
      e.preventDefault();
    }}>
      {menu.items.map((it, i) =>
        it === 'sep' ? (
          <hr key={`sep${i}`} />
        ) : (
          <button
            key={it.label}
            type="button"
            role="menuitem"
            disabled={it.disabled}
            data-danger={it.danger ? 'true' : undefined}
            onClick={() => {
              closeMenu();
              it.run();
            }}
          >
            <span className="ctx-icon">{it.icon ? <Icon name={it.icon} size={16} /> : null}</span>
            <span>{it.label}</span>
            {it.shortcut ? <kbd>{it.shortcut}</kbd> : null}
          </button>
        ),
      )}
    </div>
  );
}
