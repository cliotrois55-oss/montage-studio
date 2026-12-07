import { newId } from '../lib/ids';
import { parseProject, ProjectFormatError, usedMediaIds } from '../lib/project';
import { loadMediaFile, saveMediaFile, saveProject } from '../lib/storage';
import type { Project } from '../lib/types';

/**
 * Fichier .montage : sauvegarde d'un projet avec tous ses rushs, pour le passer d'un appareil à l'autre.
 * Format : « MONTAGE1 », longueur de l'en-tête (4 octets), en-tête JSON, puis les fichiers bout à bout.
 * Les fichiers ne sont jamais chargés entièrement en mémoire.
 */
const MAGIC = 'MONTAGE1';

interface Header {
  project: unknown;
  files: { id: string; size: number; type: string }[];
}

export async function packProject(p: Project): Promise<Blob> {
  const used = usedMediaIds(p);
  const media = p.media.filter((m) => used.has(m.id) || m.kind !== 'audio' || m.imported);
  const files: Header['files'] = [];
  const parts: Blob[] = [];
  for (const m of media) {
    const blob = await loadMediaFile(m.id);
    if (!blob) continue;
    files.push({ id: m.id, size: blob.size, type: m.mimeType });
    parts.push(blob);
  }
  const header = new TextEncoder().encode(JSON.stringify({ project: { ...p, media }, files } satisfies Header));
  const length = new DataView(new ArrayBuffer(4));
  length.setUint32(0, header.length, true);
  return new Blob([MAGIC, length, header, ...parts], { type: 'application/octet-stream' });
}

/** Lit un fichier .montage, enregistre ses rushs et crée un nouveau projet. */
export async function unpackProject(file: Blob, onProgress?: (p: number) => void): Promise<Project> {
  const bad = () => new ProjectFormatError('Ce fichier n’est pas une sauvegarde Montage Studio.');
  if ((await file.slice(0, 8).text()) !== MAGIC) throw bad();
  const n = new DataView(await file.slice(8, 12).arrayBuffer()).getUint32(0, true);
  if (12 + n > file.size) throw bad();
  let header: Header;
  try {
    header = JSON.parse(await file.slice(12, 12 + n).text()) as Header;
  } catch {
    throw bad();
  }
  if (!Array.isArray(header.files)) throw bad();
  if (12 + n + header.files.reduce((a, f) => a + f.size, 0) > file.size) {
    throw new ProjectFormatError('Cette sauvegarde est incomplète : le fichier a été coupé pendant la copie.');
  }
  // Nouveaux identifiants, pour ne jamais écraser un projet déjà présent
  let json = JSON.stringify(header.project);
  const ids = new Map<string, string>();
  for (const f of header.files) {
    const id = newId();
    ids.set(f.id, id);
    json = json.replaceAll(JSON.stringify(f.id), JSON.stringify(id));
  }
  const project: Project = { ...parseProject(json), id: newId(), updatedAt: Date.now() };
  let at = 12 + n;
  for (const [i, f] of header.files.entries()) {
    await saveMediaFile(ids.get(f.id) ?? newId(), file.slice(at, at + f.size, f.type));
    at += f.size;
    onProgress?.((i + 1) / header.files.length);
  }
  await saveProject(project);
  return project;
}
