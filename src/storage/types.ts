import type { BackgroundPresetId } from '../core/Background';
import type { PuzzleCutConfig } from '../core/PuzzleCutConfig';
import type { PuzzleStats } from '../core/PuzzleStats';
import type { Color } from '../core/types';

export type ImageProvider =
  | 'local'
  | 'sample'
  | 'wikimedia'
  | 'nasa'
  | 'smk'
  | 'pexels'
  | 'unsplash'
  | 'pixabay';

export interface ImageAttribution {
  provider: ImageProvider;
  title?: string;
  author?: string;
  authorUrl?: string;
  license?: string;
  sourceUrl?: string;
  originalWidth?: number;
  originalHeight?: number;
}

export interface StoredImage {
  id: string;
  sha256: string;
  fileName: string;
  mimeType: string;
  width: number;
  height: number;
  byteSize: number;
  blob: Blob;
  thumbnailBlob: Blob;
  createdAt: number;
  attribution?: ImageAttribution;
}

export interface StoredImageSummary {
  id: string;
  sha256: string;
  fileName: string;
  mimeType: string;
  width: number;
  height: number;
  byteSize: number;
  thumbnailBlob: Blob;
  createdAt: number;
  attribution?: ImageAttribution;
  puzzleCount: number;
}

export type ViewMatrixTuple = [number, number, number, number, number, number];

export interface PuzzleBackgroundConfig {
  preset: BackgroundPresetId;
  solidColor?: Color;
}

export interface StoredPuzzleMeta {
  id: string;
  title: string;
  jgwFileName: string;
  imageId: string;
  nx: number;
  ny: number;
  totalTiles: number;
  groupsLeft: number;
  progress: number;
  createdAt: number;
  updatedAt: number;
  attribution?: ImageAttribution;
  stats?: PuzzleStats;
  cutConfig?: PuzzleCutConfig;
}

export interface StoredPuzzleListItem extends StoredPuzzleMeta {
  thumbnailBlob?: Blob;
  imageWidth?: number;
  imageHeight?: number;
  imageFileName?: string;
}

export type BoxNamesMap = Record<number, string>;

export interface StoredPuzzleState {
  puzzleId: string;
  jgwBytes: ArrayBuffer;
  viewMatrix?: ViewMatrixTuple;
  background?: PuzzleBackgroundConfig;
  boxNames?: BoxNamesMap;
}

export interface PuzzleWithImage {
  meta: StoredPuzzleMeta;
  state: StoredPuzzleState;
  image: StoredImage;
}

export interface StorageEstimateInfo {
  usage: number;
  quota: number;
}
