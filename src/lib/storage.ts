import { newId } from './ids';
import { parseProject, serializeProject, summarize } from './project';
import type { Project, ProjectSummary } from './types';

/**
 * Stockage local :
 *  - projets (JSON) et résumés dans IndexedDB ;
 *  - rushs et prises de voix dans OPFS, ou dans IndexedDB si OPFS n'est pas disponible.
 */

const DB_NAME = 'montage-studio';
const DB_VERSION = 1;
const PROJECTS = 'projects';
const SUMMARIES = 'summaries';
const BLOBS = 'blobs';

export class StorageFullError extends Error {
  constructor() {
    super('Le stockage du navigateur est plein.');
    this.name = 'StorageFullError';
  }
}

export function isQuotaError(e: unknown): boolean {
  if (e instanceof StorageFullError) return true;
  if (e instanceof DOMException) {
    return e.name === 'QuotaExceededError' || e.name === 'NS_ERROR_DOM_QUOTA_REACHED';
  }
  return false;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  dbPromise ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(PROJECTS)) db.createObjectStore(PROJECTS);
      if (!db.objectStoreNames.contains(SUMMARIES)) db.createObjectStore(SUMMARIES);
      if (!db.objectStoreNames.contains(BLOBS)) db.createObjectStore(BLOBS);
    };
    req.onsuccess = () => {
      resolve(req.result);
    };
    req.onerror = () => {
      dbPromise = null;
      reject(req.error ?? new Error('IndexedDB indisponible'));
    };
  });
  return dbPromise;
}

function wrap<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => {
      resolve(req.result);
    };
    req.onerror = () => {
      reject(req.error ?? new Error('Erreur IndexedDB'));
    };
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => {
      resolve();
    };
    tx.onerror = () => {
      reject(tx.error ?? new Error('Erreur IndexedDB'));
    };
    tx.onabort = () => {
      const err = tx.error;
      reject(err && isQuotaError(err) ? new StorageFullError() : (err ?? new Error('Transaction annulée')));
    };
  });
}

/* ---------- Projets ---------- */

export async function saveProject(p: Project): Promise<void> {
  const db = await openDb();
  const tx = db.transaction([PROJECTS, SUMMARIES], 'readwrite');
  tx.objectStore(PROJECTS).put(serializeProject(p), p.id);
  tx.objectStore(SUMMARIES).put(summarize(p), p.id);
  try {
    await done(tx);
  } catch (e) {
    if (isQuotaError(e)) throw new StorageFullError();
    throw e;
  }
}

export async function loadProject(id: string): Promise<Project | null> {
  const db = await openDb();
  const raw = await wrap(db.transaction(PROJECTS).objectStore(PROJECTS).get(id) as IDBRequest<string | undefined>);
  return raw ? parseProject(raw) : null;
}

export async function listProjects(): Promise<ProjectSummary[]> {
  const db = await openDb();
  const all = await wrap(db.transaction(SUMMARIES).objectStore(SUMMARIES).getAll() as IDBRequest<ProjectSummary[]>);
  return all.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function deleteProject(p: Project): Promise<void> {
  const db = await openDb();
  const tx = db.transaction([PROJECTS, SUMMARIES], 'readwrite');
  tx.objectStore(PROJECTS).delete(p.id);
  tx.objectStore(SUMMARIES).delete(p.id);
  await done(tx);
  // Un projet dupliqué ou tiré d'un modèle partage ses rushs : on n'efface que ceux qui ne servent plus ailleurs
  const others = await wrap(db.transaction(PROJECTS).objectStore(PROJECTS).getAll() as IDBRequest<string[]>);
  await Promise.all(p.media.filter((m) => !others.some((raw) => raw.includes(m.id))).map((m) => deleteMediaFile(m.id).catch(() => undefined)));
}

/** Copie un projet. Les rushs ne sont pas recopiés : les deux projets utilisent les mêmes fichiers. */
export async function copyProject(p: Project, changes: Partial<Project>): Promise<Project> {
  const now = Date.now();
  const copy: Project = { ...p, createdAt: now, updatedAt: now, ...changes, id: newId() };
  await saveProject(copy);
  return copy;
}

/* ---------- Fichiers médias ---------- */

async function opfsDir(): Promise<FileSystemDirectoryHandle | null> {
  try {
    if (!('storage' in navigator) || typeof navigator.storage.getDirectory !== 'function') return null;
    const root = await navigator.storage.getDirectory();
    return await root.getDirectoryHandle('media', { create: true });
  } catch {
    return null;
  }
}

export async function saveMediaFile(id: string, blob: Blob): Promise<void> {
  const dir = await opfsDir();
  if (dir) {
    try {
      const handle = await dir.getFileHandle(id, { create: true });
      if (typeof handle.createWritable === 'function') {
        const w = await handle.createWritable();
        try {
          await w.write(blob);
          await w.close();
        } catch (e) {
          await w.abort().catch(() => undefined);
          throw e;
        }
        return;
      }
      // Écriture OPFS indisponible (Safari ancien) : on retire le fichier vide créé
      await dir.removeEntry(id).catch(() => undefined);
    } catch (e) {
      if (isQuotaError(e)) throw new StorageFullError();
      // OPFS en écriture indisponible : repli IndexedDB
    }
  }
  const db = await openDb();
  const tx = db.transaction(BLOBS, 'readwrite');
  tx.objectStore(BLOBS).put(blob, id);
  try {
    await done(tx);
  } catch (e) {
    if (isQuotaError(e)) throw new StorageFullError();
    throw e;
  }
}

export async function loadMediaFile(id: string): Promise<Blob | null> {
  const dir = await opfsDir();
  if (dir) {
    try {
      const handle = await dir.getFileHandle(id);
      const file = await handle.getFile();
      if (file.size > 0) return file;
    } catch {
      // pas dans OPFS : on regarde dans IndexedDB
    }
  }
  const db = await openDb();
  const blob = await wrap(db.transaction(BLOBS).objectStore(BLOBS).get(id) as IDBRequest<Blob | undefined>);
  return blob ?? null;
}

export async function deleteMediaFile(id: string): Promise<void> {
  const dir = await opfsDir();
  if (dir) await dir.removeEntry(id).catch(() => undefined);
  const db = await openDb();
  const tx = db.transaction(BLOBS, 'readwrite');
  tx.objectStore(BLOBS).delete(id);
  await done(tx);
}

/**
 * Supprime les fichiers médias qui ne sont plus utilisés par aucun projet
 * (rushs retirés, projets supprimés). À lancer quand aucun projet n'est ouvert.
 */
export async function sweepOrphanMedia(): Promise<number> {
  const db = await openDb();
  const raws = await wrap(db.transaction(PROJECTS).objectStore(PROJECTS).getAll() as IDBRequest<string[]>);
  const keep = new Set<string>();
  for (const raw of raws) {
    try {
      for (const m of parseProject(raw).media) keep.add(m.id);
    } catch {
      // projet illisible : on ne touche à rien par prudence
      return 0;
    }
  }
  let removed = 0;
  const dir = await opfsDir();
  if (dir) {
    const names: string[] = [];
    for await (const name of (dir as unknown as { keys(): AsyncIterable<string> }).keys()) names.push(name);
    for (const name of names) {
      if (!keep.has(name)) {
        await dir.removeEntry(name).catch(() => undefined);
        removed++;
      }
    }
  }
  const keys = await wrap(db.transaction(BLOBS).objectStore(BLOBS).getAllKeys());
  const stale = keys.filter((k): k is string => typeof k === 'string' && !keep.has(k));
  if (stale.length) {
    const tx = db.transaction(BLOBS, 'readwrite');
    for (const k of stale) tx.objectStore(BLOBS).delete(k);
    await done(tx);
    removed += stale.length;
  }
  return removed;
}

/** Demande au navigateur de ne pas effacer les données automatiquement. */
export async function requestPersistence(): Promise<void> {
  try {
    if (navigator.storage && typeof navigator.storage.persist === 'function') await navigator.storage.persist();
  } catch {
    // facultatif
  }
}

export async function storageEstimate(): Promise<{ usage: number; quota: number } | null> {
  try {
    const e = await navigator.storage.estimate();
    return { usage: e.usage ?? 0, quota: e.quota ?? 0 };
  } catch {
    return null;
  }
}

const LAST_KEY = 'montage-studio:last-project';
export const rememberLastProject = (id: string | null): void => {
  try {
    if (id) localStorage.setItem(LAST_KEY, id);
    else localStorage.removeItem(LAST_KEY);
  } catch {
    // navigation privée
  }
};
export const lastProjectId = (): string | null => {
  try {
    return localStorage.getItem(LAST_KEY);
  } catch {
    return null;
  }
};
