import { Settings } from '../core/Settings';
import { getIntlLocale, t } from '../i18n';
import { ImageAttribution } from './types';

/** Generates a random UUID v4 with fallback for non-secure contexts. */
export function generateId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/** Computes a hex SHA-256 hash of binary data (falls back to FNV-1a if SubtleCrypto is unavailable). */
export async function computeSha256(data: ArrayBuffer | Uint8Array): Promise<string> {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    try {
      const digest = await crypto.subtle.digest('SHA-256', bytes as BufferSource);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    } catch {
      // Fallback below
    }
  }
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < bytes.length; i++) {
    h1 ^= bytes[i];
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= bytes[bytes.length - 1 - i];
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `fnv-${(h1 >>> 0).toString(16).padStart(8, '0')}-${(h2 >>> 0).toString(16).padStart(8, '0')}-${bytes.length}`;
}

export function blobToImage(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error(t('error.imageDecode')));
    };
    img.src = url;
  });
}

function canvasToBlob(canvas: HTMLCanvasElement, mimeType: string, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error(t('error.canvasExport')));
      },
      mimeType,
      quality
    );
  });
}

async function encodeCanvasBestFormat(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  try {
    const webp = await canvasToBlob(canvas, 'image/webp', quality);
    if (webp.type === 'image/webp' && webp.size > 0) return webp;
  } catch {
    // Fallback to JPEG
  }
  return canvasToBlob(canvas, 'image/jpeg', quality);
}

export async function createThumbnailBlob(
  img: HTMLImageElement,
  maxWidth = 420,
  maxHeight = 300
): Promise<Blob> {
  const iw = img.naturalWidth || img.width;
  const ih = img.naturalHeight || img.height;
  const scale = Math.min(1, maxWidth / Math.max(1, iw), maxHeight / Math.max(1, ih));
  const tw = Math.max(1, Math.round(iw * scale));
  const th = Math.max(1, Math.round(ih * scale));

  const canvas = document.createElement('canvas');
  canvas.width = tw;
  canvas.height = th;
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, tw, th);

  return encodeCanvasBestFormat(canvas, 0.82);
}

export interface PreparedImageData {
  fileName: string;
  mimeType: string;
  width: number;
  height: number;
  byteSize: number;
  sha256: string;
  blob: Blob;
  thumbnailBlob: Blob;
  attribution?: ImageAttribution;
}

/**
 * Decodes an image Blob, downscales only if it exceeds WebGL maxTextureSize,
 * generates a compact thumbnail, and computes a SHA-256 content hash.
 */
export async function prepareImageForStorage(
  sourceBlob: Blob,
  fileName: string,
  maxTextureSize: number,
  attribution?: ImageAttribution
): Promise<PreparedImageData> {
  const img = await blobToImage(sourceBlob);
  let width = img.naturalWidth || img.width;
  let height = img.naturalHeight || img.height;
  let finalBlob = sourceBlob;

  if (width > maxTextureSize || height > maxTextureSize) {
    const scale = Math.min(maxTextureSize / width, maxTextureSize / height);
    width = Math.max(1, Math.floor(width * scale));
    height = Math.max(1, Math.floor(height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d')!;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, width, height);
    finalBlob = await encodeCanvasBestFormat(canvas, 0.9);
  }

  const thumbnailBlob = await createThumbnailBlob(img);
  const buffer = await finalBlob.arrayBuffer();
  const sha256 = await computeSha256(buffer);

  return {
    fileName,
    mimeType: finalBlob.type || 'image/jpeg',
    width,
    height,
    byteSize: finalBlob.size,
    sha256,
    blob: finalBlob,
    thumbnailBlob,
    attribution,
  };
}

/** Estimates how many square-ish puzzle pieces an image supports at the given px/piece target. */
export function estimateRecommendedPieces(
  width: number,
  height: number,
  targetPieceResolution = Settings.instance.goodPieceResolution
): number {
  if (width <= 0 || height <= 0 || targetPieceResolution <= 0) return 0;
  const nx = Math.max(1, Math.floor(width / targetPieceResolution));
  const ny = Math.max(1, Math.floor(height / targetPieceResolution));
  return Math.min(Settings.instance.maxPieces, nx * ny);
}

/** Computes solved progress in [0, 1] from total tile count and remaining tile groups. */
export function calculateProgress(totalTiles: number, groupsLeft: number): number {
  if (totalTiles <= 1) return 1;
  const merged = Math.max(0, totalTiles - Math.max(1, groupsLeft));
  return Math.max(0, Math.min(1, merged / (totalTiles - 1)));
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function formatRelativeTime(timestamp: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSec < 60) return t('time.justNow');
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return t('time.minAgo', { n: diffMin });
  const diffH = Math.floor(diffMin / 60);
  if (diffH < 24) return t('time.hoursAgo', { n: diffH });
  const diffD = Math.floor(diffH / 24);
  if (diffD < 30) return t('time.daysAgo', { n: diffD });
  return new Date(timestamp).toLocaleDateString(getIntlLocale());
}

export function sanitizeFileName(name: string, fallback = 'puzzle'): string {
  const cleaned = name
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || fallback;
}

export function extensionForMime(mimeType: string): string {
  const lower = mimeType.toLowerCase();
  if (lower.includes('png')) return '.png';
  if (lower.includes('webp')) return '.webp';
  if (lower.includes('avif')) return '.avif';
  if (lower.includes('gif')) return '.gif';
  return '.jpg';
}
