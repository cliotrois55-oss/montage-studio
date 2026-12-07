/** Propose un fichier au téléchargement. */
export function saveBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 60_000);
}

/** Fichier partageable par la feuille de partage du téléphone, ou null. */
export function shareable(blob: Blob, name: string): File | null {
  if (typeof navigator.canShare !== 'function') return null;
  const file = new File([blob], name, { type: blob.type });
  return navigator.canShare({ files: [file] }) ? file : null;
}

export async function shareFile(file: File): Promise<void> {
  try {
    await navigator.share({ files: [file] });
  } catch {
    // partage annulé
  }
}
