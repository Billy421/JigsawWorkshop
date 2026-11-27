import { extensionForMime, sanitizeFileName } from './ImageUtils';
import { createZip, parseZip } from './SimpleZip';
import { ImageAttribution, PuzzleBackgroundConfig, StoredPuzzleMeta, ViewMatrixTuple } from './types';

export interface JgwzManifest {
  formatVersion: 1;
  title: string;
  jgwFileName: string;
  imageFileName: string;
  imageMimeType: string;
  createdAt: number;
  updatedAt: number;
  nx: number;
  ny: number;
  groupsLeft: number;
  viewMatrix?: ViewMatrixTuple;
  background?: PuzzleBackgroundConfig;
  attribution?: ImageAttribution;
}

export interface ImportedPuzzleBundle {
  manifest: JgwzManifest;
  jgwBytes: ArrayBuffer;
  imageBlob: Blob;
}

export async function exportPuzzleBundle(
  meta: Pick<StoredPuzzleMeta, 'title' | 'jgwFileName' | 'createdAt' | 'updatedAt' | 'nx' | 'ny' | 'groupsLeft' | 'attribution'>,
  jgwBytes: Uint8Array,
  imageBlob: Blob,
  imageFileName: string,
  viewMatrix?: ViewMatrixTuple,
  background?: PuzzleBackgroundConfig
): Promise<{ bytes: Uint8Array; downloadName: string }> {
  const mime = imageBlob.type || 'image/jpeg';
  const ext = extensionForMime(mime);
  const imageEntryName = `image${ext}`;

  const manifest: JgwzManifest = {
    formatVersion: 1,
    title: meta.title,
    jgwFileName: meta.jgwFileName,
    imageFileName: imageFileName || `${sanitizeFileName(meta.title)}${ext}`,
    imageMimeType: mime,
    createdAt: meta.createdAt,
    updatedAt: meta.updatedAt,
    nx: meta.nx,
    ny: meta.ny,
    groupsLeft: meta.groupsLeft,
    viewMatrix,
    background,
    attribution: meta.attribution,
  };

  const manifestBytes = new TextEncoder().encode(JSON.stringify(manifest, null, 2));
  const imageBytes = new Uint8Array(await imageBlob.arrayBuffer());

  const zipBytes = createZip([
    { name: 'manifest.json', data: manifestBytes },
    { name: 'puzzle.jgw', data: jgwBytes },
    { name: imageEntryName, data: imageBytes },
  ]);

  const baseName = sanitizeFileName(meta.title || meta.jgwFileName.replace(/\.jgw$/i, ''));
  return {
    bytes: zipBytes,
    downloadName: `${baseName}.jgwz`,
  };
}

export async function importPuzzleBundle(input: ArrayBuffer | Uint8Array): Promise<ImportedPuzzleBundle> {
  const entries = await parseZip(input);

  const manifestBytes = entries.get('manifest.json');
  const jgwEntry = entries.get('puzzle.jgw');
  if (!manifestBytes || !jgwEntry) {
    throw new Error('Ungültiges .jgwz-Paket: manifest.json oder puzzle.jgw fehlt.');
  }

  let manifest: JgwzManifest;
  try {
    manifest = JSON.parse(new TextDecoder().decode(manifestBytes)) as JgwzManifest;
  } catch {
    throw new Error('Ungültige manifest.json im .jgwz-Paket.');
  }

  let imageEntry: Uint8Array | undefined;
  let detectedMime = manifest.imageMimeType || 'image/jpeg';
  for (const [name, data] of entries.entries()) {
    if (name === 'manifest.json' || name === 'puzzle.jgw') continue;
    if (/^image\.(jpe?g|png|webp|avif|gif|bmp)$/i.test(name) || /\.(jpe?g|png|webp|avif|gif|bmp)$/i.test(name)) {
      imageEntry = data;
      if (!manifest.imageMimeType) {
        if (/\.png$/i.test(name)) detectedMime = 'image/png';
        else if (/\.webp$/i.test(name)) detectedMime = 'image/webp';
        else if (/\.avif$/i.test(name)) detectedMime = 'image/avif';
        else if (/\.gif$/i.test(name)) detectedMime = 'image/gif';
        else detectedMime = 'image/jpeg';
      }
      break;
    }
  }

  if (!imageEntry) {
    throw new Error('Ungültiges .jgwz-Paket: Keine Bilddatei enthalten.');
  }

  const jgwCopy = new Uint8Array(jgwEntry.byteLength);
  jgwCopy.set(jgwEntry);

  const imageBlob = new Blob([imageEntry as BufferSource], { type: detectedMime });
  return {
    manifest,
    jgwBytes: jgwCopy.buffer,
    imageBlob,
  };
}
