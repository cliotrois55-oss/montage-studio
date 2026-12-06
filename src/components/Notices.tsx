import { useEffect } from 'react';
import { useNotices, type Notice } from '../store/notices';
import { Icon } from './Icon';

function NoticeItem({ n }: { n: Notice }) {
  const dismiss = useNotices((s) => s.dismiss);
  useEffect(() => {
    if (n.tone === 'error') return;
    const t = setTimeout(() => {
      dismiss(n.id);
    }, 5000);
    return () => {
      clearTimeout(t);
    };
  }, [n, dismiss]);
  return (
    <div className="notice" data-tone={n.tone} role={n.tone === 'error' ? 'alert' : 'status'}>
      <strong>{n.title}</strong>
      <button
        type="button"
        className="btn btn-ghost btn-icon btn-sm"
        aria-label="Fermer le message"
        onClick={() => {
          dismiss(n.id);
        }}
      >
        <Icon name="close" size={16} />
      </button>
      {n.help ? <p>{n.help}</p> : null}
    </div>
  );
}

export function Notices() {
  const notices = useNotices((s) => s.notices);
  return (
    <div className="notices" aria-live="polite">
      {notices.map((n) => (
        <NoticeItem key={n.id} n={n} />
      ))}
    </div>
  );
}
