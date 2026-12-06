import { Settings } from '../core/Settings';
import { estimateRecommendedPieces } from '../storage/ImageUtils';
import { ImageAttribution, ImageProvider } from '../storage/types';

export type ImageOrientation = 'any' | 'landscape' | 'portrait' | 'square';
export type ImageSearchSort = 'relevance' | 'random';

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
  mimeType: string;
  thumbUrl: string;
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

export interface ImageSource {
  readonly id: ImageProvider;
  readonly name: string;
  search(filter: ImageSearchFilter, signal?: AbortSignal): Promise<ImageSearchResult>;
  download(
    candidate: RemoteImageCandidate,
    maxEdge: number,
    onProgress?: (fraction: number | null) => void,
    signal?: AbortSignal
  ): Promise<{ blob: Blob; fileName: string; attribution: ImageAttribution }>;
}
