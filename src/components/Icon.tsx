const PATHS = {
  play: 'M8 5.5v13l10.5-6.5z',
  pause: 'M7 5h3.5v14H7zM13.5 5H17v14h-3.5z',
  prevFrame: 'M6 5h2v14H6zM19 5v14l-9-7z',
  nextFrame: 'M16 5h2v14h-2zM5 5v14l9-7z',
  scissors:
    'M6.5 9a2.5 2.5 0 1 1 0-5 2.5 2.5 0 0 1 0 5zm0 11a2.5 2.5 0 1 1 0-5 2.5 2.5 0 0 1 0 5zM8.6 8.1 20 18M8.6 15.9 20 6',
  trash: 'M5 7h14M10 7V4.5h4V7M7 7l1 13h8l1-13M10.5 10.5v6M13.5 10.5v6',
  copy: 'M9 9h10v10H9zM5 15V5h10',
  undo: 'M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3',
  redo: 'M15 14l5-5-5-5M20 9H10a6 6 0 0 0 0 12h3',
  plus: 'M12 5v14M5 12h14',
  music: 'M9 17.5V6l10-2v11.5M9 17.5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0zM19 15.5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0z',
  text: 'M5 6V4.5h14V6M12 4.5v15M9 19.5h6',
  mic: 'M12 3a3 3 0 0 1 3 3v6a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3zM6 11a6 6 0 0 0 12 0M12 17v4',
  film: 'M4 5h16v14H4zM8 5v14M16 5v14M4 9.5h4M4 14.5h4M16 9.5h4M16 14.5h4',
  captions: 'M3.5 6h17v12h-17zM7 11h4M13 11h4M7 14.5h7M16 14.5h1',
  sliders: 'M5 7h9M18 7h1M5 17h3M12 17h7M16 4.5v5M10 14.5v5',
  download: 'M12 4v11M7 10l5 5 5-5M5 19.5h14',
  close: 'M6 6l12 12M18 6 6 18',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  volume: 'M4 9.5h3.5L12 5.5v13l-4.5-4H4zM15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11',
  mute: 'M4 9.5h3.5L12 5.5v13l-4.5-4H4zM16 9.5l5 5M21 9.5l-5 5',
  zoomIn: 'M10.5 17a6.5 6.5 0 1 1 0-13 6.5 6.5 0 0 1 0 13zM15.5 15.5 20 20M8 10.5h5M10.5 8v5',
  zoomOut: 'M10.5 17a6.5 6.5 0 1 1 0-13 6.5 6.5 0 0 1 0 13zM15.5 15.5 20 20M8 10.5h5',
  back: 'M14.5 5.5 8 12l6.5 6.5',
  edit: 'M5 19h3.5L19 8.5 15.5 5 5 15.5zM13.5 7l3.5 3.5',
  upload: 'M12 16V5M7 10l5-5 5 5M5 19.5h14',
  crop: 'M7 3v14h14M3 7h14v14',
  reset: 'M5 12a7 7 0 1 0 2.1-5M5 4.5V9h4.5',
  replay: 'M5 12a7 7 0 1 0 2.1-5M5 4.5V9h4.5M10.5 9.5v5l4-2.5z',
  more: 'M5 12a1 1 0 1 0 2 0a1 1 0 1 0-2 0M11 12a1 1 0 1 0 2 0a1 1 0 1 0-2 0M17 12a1 1 0 1 0 2 0a1 1 0 1 0-2 0',
  image: 'M4 5h16v14H4zM4 16l4.5-4.5 4 4 3-3L20 17M9 9.5h.01',
  layers: 'M4 8h11v11H4zM9 8V4h11v11h-5',
  flag: 'M6 21V4h11l-2.5 4L17 12H6',
  snow: 'M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9',
  wave: 'M4 10v4M8 7v10M12 4v16M16 8v8M20 10.5v3',
  paste: 'M8 5H5v16h14V5h-3M8 3h8v4H8z',
  star: 'M12 4l2.4 5 5.6.8-4 3.9 1 5.5-5-2.7-5 2.7 1-5.5-4-3.9 5.6-.8z',
  share: 'M12 15V4M8 7.5 12 4l4 3.5M6 11H5v10h14V11h-1',
  swap: 'M4 8h15M15 4l4 4-4 4M20 16H5M9 12l-4 4 4 4',
  globe: 'M12 21a9 9 0 1 1 0-18 9 9 0 0 1 0 18zM3 12h18M12 3c5 5 5 13 0 18M12 3c-5 5-5 13 0 18',
  info: 'M12 21a9 9 0 1 1 0-18 9 9 0 0 1 0 18zM12 11v5M12 8h.01',
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 18, className }: { name: IconName; size?: number; className?: string }) {
  const filled = name === 'play' || name === 'pause' || name === 'prevFrame' || name === 'nextFrame';
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
      fill={filled ? 'currentColor' : 'none'}
      stroke={filled ? 'none' : 'currentColor'}
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={PATHS[name]} />
    </svg>
  );
}
