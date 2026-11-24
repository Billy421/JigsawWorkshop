export type ImageProvider =
  | 'local'
  | 'sample'
  | 'wikimedia'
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
  folderLinked?: boolean;
  attribution?: ImageAttribution;
}

export interface StoredPuzzleListItem extends StoredPuzzleMeta {
  thumbnailBlob?: Blob;
  imageWidth?: number;
  imageHeight?: number;
  imageFileName?: string;
}

export interface StoredPuzzleState {
  puzzleId: string;
  jgwBytes: ArrayBuffer;
  viewMatrix?: ViewMatrixTuple;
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
