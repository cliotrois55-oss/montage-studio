import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { createProject } from '../../src/lib/project';
import {
  StorageFullError,
  deleteProject,
  isQuotaError,
  listProjects,
  loadMediaFile,
  loadProject,
  saveMediaFile,
  saveProject,
  sweepOrphanMedia,
} from '../../src/lib/storage';
import type { MediaAsset } from '../../src/lib/types';

const media = (id: string): MediaAsset => ({
  id, name: id, kind: 'video', duration: 2, width: 10, height: 10, hasAudio: false,
  thumbnails: [], peaks: [], size: 3, mimeType: 'video/mp4', createdAt: 0,
});

describe('stockage local', () => {
  beforeEach(async () => {
    for (const s of await listProjects()) {
      const p = await loadProject(s.id);
      if (p) await deleteProject(p);
    }
  });

  it('enregistre, relit et liste les projets du plus récent au plus ancien', async () => {
    const a = createProject('A', 1000);
    const b = createProject('B', 2000);
    await saveProject(a);
    await saveProject(b);
    expect((await listProjects()).map((s) => s.name)).toEqual(['B', 'A']);
    expect(await loadProject(a.id)).toEqual(a);
    expect(await loadProject('inconnu')).toBeNull();
  });

  it('stocke les fichiers médias (repli IndexedDB) et les supprime avec le projet', async () => {
    const p = createProject('Avec média');
    p.media = [media('m1')];
    await saveProject(p);
    await saveMediaFile('m1', new Blob(['abc'], { type: 'video/mp4' }));
    const blob = await loadMediaFile('m1');
    expect(blob?.size).toBe(3);
    await deleteProject(p);
    expect(await loadMediaFile('m1')).toBeNull();
    expect(await listProjects()).toEqual([]);
  });

  it('nettoie les médias orphelins', async () => {
    const p = createProject('Garde');
    p.media = [media('garde')];
    await saveProject(p);
    await saveMediaFile('garde', new Blob(['1']));
    await saveMediaFile('orphelin', new Blob(['2']));
    expect(await sweepOrphanMedia()).toBe(1);
    expect(await loadMediaFile('garde')).not.toBeNull();
    expect(await loadMediaFile('orphelin')).toBeNull();
  });

  it('reconnaît les erreurs de stockage plein', () => {
    expect(isQuotaError(new DOMException('plein', 'QuotaExceededError'))).toBe(true);
    expect(isQuotaError(new StorageFullError())).toBe(true);
    expect(isQuotaError(new Error('autre'))).toBe(false);
  });
});
