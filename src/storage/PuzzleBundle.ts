import { sanitizeBoxNames } from '../core/Box';
import { PuzzleCutConfig, sanitizePuzzleCutConfig } from '../core/PuzzleCutConfig';
import { PuzzleStats, sanitizePuzzleStats } from '../core/PuzzleStats';
import { extensionForMime, sanitizeFileName } from './ImageUtils';
import { createZip, parseZip } from './SimpleZip';
import { BoxNamesMap, ImageAttribution, PuzzleBackgroundConfig, StoredPuzzleMeta, ViewMatrixTuple } from './types';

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
  boxNames?: BoxNamesMap;
  attribution?: ImageAttribution;
  stats?: PuzzleStats;
  cutConfig?: PuzzleCutConfig;
}

export interface ImportedPuzzleBundle {
  manifest: JgwzManifest;
  jgwBytes: ArrayBuffer;
  imageBlob: Blob;
}

export async function exportPuzzleBundle(
  meta: Pick<StoredPuzzleMeta, 'title' | 'jgwFileName' | 'createdAt' | 'updatedAt' | 'nx' | 'ny' | 'groupsLeft' | 'attribution' | 'stats' | 'cutConfig'>,
  jgwBytes: Uint8Array,
  imageBlob: Blob,
  imageFileName: string,
  viewMatrix?: ViewMatrixTuple,
  background?: PuzzleBackgroundConfig,
  boxNames?: BoxNamesMap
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
    boxNames: sanitizeBoxNames(boxNames),
    attribution: meta.attribution,
    stats: meta.stats,
    cutConfig: meta.cutConfig,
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

const ALLOWED_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/avif',
  'image/gif',
  'image/bmp',
]);

export function isSafeHttpUrl(value: unknown): value is string {
  if (typeof value !== 'string' || !value.trim()) return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function detectMimeFromFileName(name: string): string {
  if (/\.png$/i.test(name)) return 'image/png';
  if (/\.webp$/i.test(name)) return 'image/webp';
  if (/\.avif$/i.test(name)) return 'image/avif';
  if (/\.gif$/i.test(name)) return 'image/gif';
  if (/\.bmp$/i.test(name)) return 'image/bmp';
  return 'image/jpeg';
}

function sanitizeAttribution(raw: unknown): ImageAttribution | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const src = raw as Record<string, unknown>;
  const provider = src.provider;
  if (
    provider !== 'local' &&
    provider !== 'wikimedia' &&
    provider !== 'smk' &&
    provider !== 'nasa' &&
    provider !== 'pexels' &&
    provider !== 'pixabay'
  ) {
    return undefined;
  }
  const attr: ImageAttribution = { provider };
  if (typeof src.title === 'string') attr.title = src.title;
  if (typeof src.author === 'string') attr.author = src.author;
  if (typeof src.license === 'string') attr.license = src.license;
  if (isSafeHttpUrl(src.sourceUrl)) attr.sourceUrl = src.sourceUrl;
  if (isSafeHttpUrl(src.authorUrl)) attr.authorUrl = src.authorUrl;
  if (typeof src.originalWidth === 'number' && Number.isFinite(src.originalWidth)) {
    attr.originalWidth = src.originalWidth;
  }
  if (typeof src.originalHeight === 'number' && Number.isFinite(src.originalHeight)) {
    attr.originalHeight = src.originalHeight;
  }
  return attr;
}

export async function importPuzzleBundle(input: ArrayBuffer | Uint8Array): Promise<ImportedPuzzleBundle> {
  const entries = await parseZip(input);

  const manifestBytes = entries.get('manifest.json');
  const jgwEntry = entries.get('puzzle.jgw');
  if (!manifestBytes || !jgwEntry) {
    throw new Error('Ungültiges .jgwz-Paket: manifest.json oder puzzle.jgw fehlt.');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(manifestBytes));
  } catch {
    throw new Error('Ungültige manifest.json im .jgwz-Paket.');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Ungültige manifest.json im .jgwz-Paket.');
  }
  const raw = parsed as Record<string, unknown>;
  if (raw.formatVersion !== 1) {
    throw new Error(`Nicht unterstützte .jgwz-Formatversion: ${String(raw.formatVersion)}`);
  }
  if (
    typeof raw.title !== 'string' ||
    typeof raw.nx !== 'number' || !Number.isFinite(raw.nx) ||
    typeof raw.ny !== 'number' || !Number.isFinite(raw.ny) ||
    typeof raw.groupsLeft !== 'number' || !Number.isFinite(raw.groupsLeft)
  ) {
    throw new Error('Ungültige manifest.json im .jgwz-Paket: Pflichtfelder fehlen oder sind fehlerhaft.');
  }

  const rawViewMatrix = raw.viewMatrix;
  const viewMatrix: ViewMatrixTuple | undefined =
    Array.isArray(rawViewMatrix) &&
    rawViewMatrix.length === 6 &&
    rawViewMatrix.every((v) => typeof v === 'number' && Number.isFinite(v))
      ? ([
          rawViewMatrix[0],
          rawViewMatrix[1],
          rawViewMatrix[2],
          rawViewMatrix[3],
          rawViewMatrix[4],
          rawViewMatrix[5],
        ] as ViewMatrixTuple)
      : undefined;

  let background: PuzzleBackgroundConfig | undefined;
  if (raw.background && typeof raw.background === 'object' && !Array.isArray(raw.background)) {
    const bg = raw.background as Record<string, unknown>;
    if (typeof bg.preset === 'string') {
      background = { preset: bg.preset as PuzzleBackgroundConfig['preset'] };
      if (bg.solidColor && typeof bg.solidColor === 'object' && !Array.isArray(bg.solidColor)) {
        const sc = bg.solidColor as Record<string, unknown>;
        if (
          typeof sc.r === 'number' && Number.isFinite(sc.r) &&
          typeof sc.g === 'number' && Number.isFinite(sc.g) &&
          typeof sc.b === 'number' && Number.isFinite(sc.b) &&
          typeof sc.a === 'number' && Number.isFinite(sc.a)
        ) {
          background.solidColor = { r: sc.r, g: sc.g, b: sc.b, a: sc.a };
        }
      }
    }
  }

  let imageEntry: Uint8Array | undefined;
  let imageEntryName = '';
  for (const [name, data] of entries.entries()) {
    if (name === 'manifest.json' || name === 'puzzle.jgw') continue;
    if (name.startsWith('__MACOSX/') || /(^|\/)\._/.test(name)) continue;
    if (/^image\.(jpe?g|png|webp|avif|gif|bmp)$/i.test(name) || /\.(jpe?g|png|webp|avif|gif|bmp)$/i.test(name)) {
      imageEntry = data;
      imageEntryName = name;
      break;
    }
  }

  if (!imageEntry) {
    throw new Error('Ungültiges .jgwz-Paket: Keine Bilddatei enthalten.');
  }

  const manifestMime = typeof raw.imageMimeType === 'string' ? raw.imageMimeType.toLowerCase() : '';
  const detectedMime = ALLOWED_IMAGE_MIMES.has(manifestMime)
    ? manifestMime
    : detectMimeFromFileName(imageEntryName);

  const manifest: JgwzManifest = {
    formatVersion: 1,
    title: raw.title,
    jgwFileName: typeof raw.jgwFileName === 'string' ? raw.jgwFileName : `${sanitizeFileName(raw.title)}.jgw`,
    imageFileName: typeof raw.imageFileName === 'string' ? raw.imageFileName : imageEntryName,
    imageMimeType: detectedMime,
    createdAt: typeof raw.createdAt === 'number' && Number.isFinite(raw.createdAt) ? raw.createdAt : Date.now(),
    updatedAt: typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt) ? raw.updatedAt : Date.now(),
    nx: raw.nx,
    ny: raw.ny,
    groupsLeft: raw.groupsLeft,
    viewMatrix,
    background,
    boxNames: sanitizeBoxNames(raw.boxNames),
    attribution: sanitizeAttribution(raw.attribution),
    stats: sanitizePuzzleStats(raw.stats),
    cutConfig: sanitizePuzzleCutConfig(raw.cutConfig),
  };

  const jgwCopy = new Uint8Array(jgwEntry.byteLength);
  jgwCopy.set(jgwEntry);

  const imageBlob = new Blob([imageEntry as BufferSource], { type: detectedMime });
  return {
    manifest,
    jgwBytes: jgwCopy.buffer,
    imageBlob,
  };
}
