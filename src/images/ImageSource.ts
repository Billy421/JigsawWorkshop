import { Settings } from '../core/Settings';
import { estimateRecommendedPieces } from '../storage/ImageUtils';
import { ImageAttribution, ImageProvider } from '../storage/types';

export type ImageOrientation = 'any' | 'landscape' | 'portrait' | 'square';
export type ImageSearchSort = 'relevance' | 'random';

export interface ImageTopicPreset {
  label: string;
  query: string;
  featuredOnly: boolean;
}

export interface ImageSearchFilter {
  query: string;
  minPieces?: number;
  orientation?: ImageOrientation;
  featuredOnly?: boolean;
  sort?: ImageSearchSort;
  offset?: number;
  limit?: number;
}

export interface RemoteImageCandidate {
  id: string;
  provider: ImageProvider;
  title: string;
  fileName: string;
  width: number;
  height: number;
  downloadWidth?: number;
  downloadHeight?: number;
  mimeType: string;
  thumbUrl: string;
  thumbFallbackUrls?: string[];
  fullUrl: string;
  pageTitle?: string;
  attribution: ImageAttribution;
}

export interface ImageSearchResult {
  items: RemoteImageCandidate[];
  hasMore: boolean;
  nextOffset: number;
}

export interface ResolutionSuitability {
  recommendedGoodPieces: number;
  recommendedMediumPieces: number;
  level: 'good' | 'medium' | 'low';
  label: string;
}

export function evaluateImageSuitability(
  width: number,
  height: number,
  targetPieces = 0
): ResolutionSuitability {
  const s = Settings.instance;
  const goodPieces = estimateRecommendedPieces(width, height, s.goodPieceResolution);
  const mediumPieces = estimateRecommendedPieces(width, height, s.mediumPieceResolution);

  let level: 'good' | 'medium' | 'low';
  if (targetPieces > 0) {
    if (goodPieces >= targetPieces) level = 'good';
    else if (mediumPieces >= targetPieces) level = 'medium';
    else level = 'low';
  } else {
    if (goodPieces >= 300) level = 'good';
    else if (goodPieces >= 100 || mediumPieces >= 250) level = 'medium';
    else level = 'low';
  }

  const label =
    goodPieces >= 50
      ? `Gut bis ~${goodPieces} Teile`
      : mediumPieces >= 20
        ? `Mittel bis ~${mediumPieces} Teile`
        : 'Niedrige Auflösung';

  return {
    recommendedGoodPieces: goodPieces,
    recommendedMediumPieces: mediumPieces,
    level,
    label,
  };
}

export function matchesOrientation(width: number, height: number, orientation: ImageOrientation): boolean {
  if (orientation === 'any' || width <= 0 || height <= 0) return true;
  const ratio = width / height;
  if (orientation === 'landscape') return ratio >= 1.15;
  if (orientation === 'portrait') return ratio <= 0.87;
  if (orientation === 'square') return ratio > 0.85 && ratio < 1.18;
  return true;
}

export function matchesMinPieces(width: number, height: number, minPieces: number): boolean {
  if (minPieces <= 0) return true;
  if (width <= 0 || height <= 0) return false;
  return estimateRecommendedPieces(width, height, Settings.instance.goodPieceResolution) >= minPieces;
}

/** In-place Fisher-Yates shuffle returning the array. */
export function shuffleArray<T>(items: T[], rng: () => number = Math.random): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = items[i];
    items[i] = items[j];
    items[j] = tmp;
  }
  return items;
}

export const MAX_IMAGE_DOWNLOAD_BYTES = 50 * 1024 * 1024;

/** Fetch a CORS-enabled image URL as a Blob with optional progress callback. */
export async function fetchBlobWithProgress(
  url: string,
  onProgress?: (fraction: number | null) => void,
  signal?: AbortSignal,
  maxBytes = MAX_IMAGE_DOWNLOAD_BYTES
): Promise<Blob> {
  const res = await fetch(url, { mode: 'cors', signal });
  if (!res.ok) {
    throw new Error(`Bild-Download fehlgeschlagen (HTTP ${res.status}).`);
  }

  const rawContentType = (res.headers.get('content-type') || '').toLowerCase();
  const mimeOnly = rawContentType.split(';')[0].trim();
  if (mimeOnly && !mimeOnly.startsWith('image/') && mimeOnly !== 'application/octet-stream') {
    throw new Error('Antwort ist keine gültige Bilddatei.');
  }

  const contentLength = Number(res.headers.get('content-length') || '0');
  if (contentLength > maxBytes) {
    throw new Error('Die Bilddatei überschreitet die maximal zulässige Größe.');
  }
  const contentType = rawContentType || 'image/jpeg';

  if (!res.body || !onProgress) {
    const blob = await res.blob();
    if (blob.size > maxBytes) {
      throw new Error('Die Bilddatei überschreitet die maximal zulässige Größe.');
    }
    return blob;
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        received += value.byteLength;
        if (received > maxBytes) {
          await reader.cancel();
          throw new Error('Die Bilddatei überschreitet die maximal zulässige Größe.');
        }
        chunks.push(value);
        try {
          onProgress(contentLength > 0 ? Math.min(1, received / contentLength) : null);
        } catch (err) {
          await reader.cancel();
          throw err;
        }
      }
    }
  } finally {
    reader.releaseLock();
  }

  return new Blob(chunks as BlobPart[], { type: contentType });
}

export interface ApiKeyHelpInfo {
  provider: 'pexels' | 'pixabay';
  title: string;
  steps: readonly string[];
  signupUrl: string;
  signupLabel: string;
  note?: string;
}

export interface SourceAttributionNotice {
  prefix: string;
  linkLabel: string;
  url: string;
}

export interface ImageSource {
  readonly id: ImageProvider;
  readonly name: string;
  readonly topics: readonly ImageTopicPreset[];
  readonly featuredToggleLabel?: string;
  readonly searchPlaceholder: string;
  readonly apiKeyHelp?: ApiKeyHelpInfo;
  readonly attributionNotice?: SourceAttributionNotice;
  search(filter: ImageSearchFilter, signal?: AbortSignal): Promise<ImageSearchResult>;
  download(
    candidate: RemoteImageCandidate,
    maxEdge: number,
    onProgress?: (fraction: number | null) => void,
    signal?: AbortSignal
  ): Promise<{ blob: Blob; fileName: string; attribution: ImageAttribution }>;
}
