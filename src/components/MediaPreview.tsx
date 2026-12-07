import { useEffect, useRef, useState } from 'react';
import { mediaUrl } from '../engine/mediaCache';
import { formatTimecode } from '../lib/timecode';
import { MIN_CLIP } from '../lib/timeline';
import type { MediaAsset } from '../lib/types';
import { addOverlay, appendVideoClip } from '../store/actions';
import { Dialog } from './Dialog';
import { Icon } from './Icon';

/** Voir un média en grand et choisir le passage à ajouter. */
export function MediaPreview({ media, onClose }: { media: MediaAsset; onClose: () => void }) {
  const [url, setUrl] = useState<string | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [start, setStart] = useState(0);
  const [end, setEnd] = useState(media.duration);
  useEffect(() => {
    let live = true;
    void mediaUrl(media.id).then((u) => {
      if (live) setUrl(u);
    });
    return () => {
      live = false;
    };
  }, [media.id]);
  const isVideo = media.kind === 'video';
  const range = isVideo ? { start, end } : undefined;
  const now = () => video.current?.currentTime ?? 0;
  return (
    <Dialog
      title={media.name}
      onClose={onClose}
      actions={
        <>
          <button type="button" className="btn" onClick={() => {
            addOverlay(media.id, undefined, range);
            onClose();
          }}>
            <Icon name="layers" />
            Poser par-dessus
          </button>
          <button type="button" className="btn btn-primary" data-testid="add-range" onClick={() => {
            appendVideoClip(media.id, undefined, range);
            onClose();
          }}>
            <Icon name="plus" />
            {isVideo && (start > 0 || end < media.duration) ? 'Ajouter ce passage' : 'Ajouter au montage'}
          </button>
        </>
      }
    >
      <div className="media-preview">
        {url && isVideo ? <video ref={video} src={url} controls playsInline /> : null}
        {url && !isVideo ? <img src={url} alt={media.name} /> : null}
        {isVideo ? (
          <>
            <div className="row wrap">
              <button type="button" className="btn btn-sm" onClick={() => {
                setStart(Math.min(now(), end - MIN_CLIP));
              }}>
                Commencer ici
              </button>
              <button type="button" className="btn btn-sm" onClick={() => {
                setEnd(Math.max(now(), start + MIN_CLIP));
              }}>
                Finir ici
              </button>
              <span className="hint tnum">
                {formatTimecode(start)} à {formatTimecode(end)}
              </span>
            </div>
            <p>Lis la vidéo, mets en pause au bon moment, puis choisis le début et la fin.</p>
          </>
        ) : null}
      </div>
    </Dialog>
  );
}
