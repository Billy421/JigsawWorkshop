import { calculateProgress, generateId, PreparedImageData } from './ImageUtils';
import {
  BoxNamesMap,
  PuzzleBackgroundConfig,
  PuzzleWithImage,
  StorageEstimateInfo,
  StoredImage,
  StoredImageSummary,
  StoredPuzzleListItem,
  StoredPuzzleMeta,
  StoredPuzzleState,
  ViewMatrixTuple,
} from './types';

const DB_NAME = 'jigsaw-workshop-library';
const DB_VERSION = 1;
const STORE_IMAGES = 'images';
const STORE_PUZZLES = 'puzzles';
const STORE_STATES = 'states';
const STORE_META = 'meta';
const META_LAST_PUZZLE = 'lastOpenedPuzzleId';

export interface PuzzleRepository {
  requestPersistentStorage(): Promise<boolean>;
  getStorageEstimate(): Promise<StorageEstimateInfo | null>;

  saveImage(prepared: PreparedImageData): Promise<StoredImage>;
  getImage(imageId: string): Promise<StoredImage | null>;
  findImageByFileName(fileName: string): Promise<StoredImage | null>;
  listImages(): Promise<StoredImageSummary[]>;
  deleteImage(imageId: string, force?: boolean): Promise<{ deleted: boolean; inUseCount: number; deletedPuzzleIds: string[] }>;

  savePuzzle(meta: StoredPuzzleMeta, state: StoredPuzzleState): Promise<void>;
  /**
   * Synchronously starts an IndexedDB write transaction using the cached open DB handle.
   * Designed for visibilitychange/pagehide flushes where awaiting microtasks risks abortion.
   * Returns true if the transaction was started synchronously, false if the DB is not yet open.
   */
  savePuzzleSnapshotSync(meta: StoredPuzzleMeta, state: StoredPuzzleState): boolean;
  updatePuzzleState(
    puzzleId: string,
    jgwBytes: ArrayBuffer,
    groupsLeft: number,
    viewMatrix?: ViewMatrixTuple,
    background?: PuzzleBackgroundConfig,
    totalTiles?: number,
    boxNames?: BoxNamesMap
  ): Promise<StoredPuzzleMeta | null>;
  renamePuzzle(puzzleId: string, newTitle: string): Promise<StoredPuzzleMeta | null>;
  listPuzzles(): Promise<StoredPuzzleListItem[]>;
  loadPuzzle(puzzleId: string): Promise<PuzzleWithImage | null>;
  deletePuzzle(puzzleId: string, cleanupUnusedImage?: boolean): Promise<void>;

  getLastOpenedPuzzleId(): Promise<string | null>;
  setLastOpenedPuzzleId(puzzleId: string | null): Promise<void>;
}

function reqToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

function stripExtLower(name: string): string {
  return name.replace(/\.[^.]+$/, '').toLowerCase();
}

export class IndexedDbPuzzleRepository implements PuzzleRepository {
  private dbPromise: Promise<IDBDatabase> | null = null;
  private db: IDBDatabase | null = null;

  private openDb(): Promise<IDBDatabase> {
    if (!this.dbPromise) {
      this.dbPromise = new Promise((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_IMAGES)) {
            const imgStore = db.createObjectStore(STORE_IMAGES, { keyPath: 'id' });
            imgStore.createIndex('sha256', 'sha256', { unique: false });
          }
          if (!db.objectStoreNames.contains(STORE_PUZZLES)) {
            const puzStore = db.createObjectStore(STORE_PUZZLES, { keyPath: 'id' });
            puzStore.createIndex('updatedAt', 'updatedAt', { unique: false });
            puzStore.createIndex('imageId', 'imageId', { unique: false });
          }
          if (!db.objectStoreNames.contains(STORE_STATES)) {
            db.createObjectStore(STORE_STATES, { keyPath: 'puzzleId' });
          }
          if (!db.objectStoreNames.contains(STORE_META)) {
            db.createObjectStore(STORE_META, { keyPath: 'key' });
          }
        };
        req.onsuccess = () => {
          const db = req.result;
          this.db = db;
          db.onclose = () => {
            if (this.db === db) this.db = null;
            this.dbPromise = null;
          };
          db.onversionchange = () => {
            db.close();
            if (this.db === db) this.db = null;
            this.dbPromise = null;
          };
          resolve(db);
        };
        req.onerror = () => {
          this.db = null;
          this.dbPromise = null;
          reject(req.error);
        };
      });
    }
    return this.dbPromise;
  }

  public async requestPersistentStorage(): Promise<boolean> {
    try {
      if (navigator.storage?.persisted && (await navigator.storage.persisted())) {
        return true;
      }
      if (navigator.storage?.persist) {
        return await navigator.storage.persist();
      }
    } catch {
      // Ignore browser restrictions
    }
    return false;
  }

  public async getStorageEstimate(): Promise<StorageEstimateInfo | null> {
    try {
      if (navigator.storage?.estimate) {
        const est = await navigator.storage.estimate();
        return {
          usage: est.usage ?? 0,
          quota: est.quota ?? 0,
        };
      }
    } catch {
      // Ignore
    }
    return null;
  }

  public async saveImage(prepared: PreparedImageData): Promise<StoredImage> {
    const db = await this.openDb();
    const tx = db.transaction(STORE_IMAGES, 'readwrite');
    const store = tx.objectStore(STORE_IMAGES);

    // Deduplicate identical images by SHA-256 hash
    const existing = await reqToPromise<StoredImage | undefined>(
      store.index('sha256').get(prepared.sha256)
    );
    if (existing) {
      let changed = false;
      if (!existing.attribution && prepared.attribution) {
        existing.attribution = prepared.attribution;
        changed = true;
      }
      if (changed) {
        store.put(existing);
      }
      await txDone(tx);
      return existing;
    }

    const record: StoredImage = {
      id: generateId(),
      sha256: prepared.sha256,
      fileName: prepared.fileName,
      mimeType: prepared.mimeType,
      width: prepared.width,
      height: prepared.height,
      byteSize: prepared.byteSize,
      blob: prepared.blob,
      thumbnailBlob: prepared.thumbnailBlob,
      createdAt: Date.now(),
      attribution: prepared.attribution,
    };

    store.put(record);
    await txDone(tx);
    return record;
  }

  public async getImage(imageId: string): Promise<StoredImage | null> {
    const db = await this.openDb();
    const tx = db.transaction(STORE_IMAGES, 'readonly');
    const img = await reqToPromise<StoredImage | undefined>(tx.objectStore(STORE_IMAGES).get(imageId));
    return img ?? null;
  }

  public async findImageByFileName(fileName: string): Promise<StoredImage | null> {
    const db = await this.openDb();
    const tx = db.transaction(STORE_IMAGES, 'readonly');
    const all = await reqToPromise<StoredImage[]>(tx.objectStore(STORE_IMAGES).getAll());
    const targetExact = fileName.toLowerCase();
    const targetBase = stripExtLower(fileName);

    const exact = all.find((img) => img.fileName.toLowerCase() === targetExact);
    if (exact) return exact;
    const byBase = all.find((img) => stripExtLower(img.fileName) === targetBase);
    return byBase ?? null;
  }

  public async listImages(): Promise<StoredImageSummary[]> {
    const db = await this.openDb();
    const tx = db.transaction([STORE_IMAGES, STORE_PUZZLES], 'readonly');
    const [images, puzzles] = await Promise.all([
      reqToPromise<StoredImage[]>(tx.objectStore(STORE_IMAGES).getAll()),
      reqToPromise<StoredPuzzleMeta[]>(tx.objectStore(STORE_PUZZLES).getAll()),
    ]);

    const counts = new Map<string, number>();
    for (const p of puzzles) {
      counts.set(p.imageId, (counts.get(p.imageId) ?? 0) + 1);
    }

    return images
      .map((img): StoredImageSummary => ({
        id: img.id,
        sha256: img.sha256,
        fileName: img.fileName,
        mimeType: img.mimeType,
        width: img.width,
        height: img.height,
        byteSize: img.byteSize,
        thumbnailBlob: img.thumbnailBlob,
        createdAt: img.createdAt,
        attribution: img.attribution,
        puzzleCount: counts.get(img.id) ?? 0,
      }))
      .sort((a, b) => b.createdAt - a.createdAt);
  }

  public async deleteImage(imageId: string, force = false): Promise<{ deleted: boolean; inUseCount: number; deletedPuzzleIds: string[] }> {
    const db = await this.openDb();
    const tx = db.transaction([STORE_IMAGES, STORE_PUZZLES, STORE_STATES, STORE_META], 'readwrite');
    const puzzleStore = tx.objectStore(STORE_PUZZLES);
    const stateStore = tx.objectStore(STORE_STATES);
    const metaStore = tx.objectStore(STORE_META);
    const referencing = await reqToPromise<StoredPuzzleMeta[]>(puzzleStore.index('imageId').getAll(imageId));

    if (referencing.length > 0 && !force) {
      await txDone(tx);
      return { deleted: false, inUseCount: referencing.length, deletedPuzzleIds: [] };
    }

    const deletedPuzzleIds = referencing.map((p) => p.id);
    for (const p of referencing) {
      puzzleStore.delete(p.id);
      stateStore.delete(p.id);
    }
    tx.objectStore(STORE_IMAGES).delete(imageId);

    if (deletedPuzzleIds.length > 0) {
      const deletedSet = new Set(deletedPuzzleIds);
      const last = await reqToPromise<{ key: string; value: string } | undefined>(metaStore.get(META_LAST_PUZZLE));
      if (last?.value && deletedSet.has(last.value)) {
        metaStore.delete(META_LAST_PUZZLE);
      }
    }

    await txDone(tx);
    return { deleted: true, inUseCount: referencing.length, deletedPuzzleIds };
  }

  public async savePuzzle(meta: StoredPuzzleMeta, state: StoredPuzzleState): Promise<void> {
    const db = await this.openDb();
    const tx = db.transaction([STORE_PUZZLES, STORE_STATES], 'readwrite');
    tx.objectStore(STORE_PUZZLES).put(meta);
    tx.objectStore(STORE_STATES).put(state);
    await txDone(tx);
  }

  public savePuzzleSnapshotSync(meta: StoredPuzzleMeta, state: StoredPuzzleState): boolean {
    if (!this.db) return false;
    try {
      const tx = this.db.transaction([STORE_PUZZLES, STORE_STATES], 'readwrite');
      tx.onerror = () => {};
      tx.onabort = () => {};
      tx.objectStore(STORE_PUZZLES).put(meta);
      tx.objectStore(STORE_STATES).put(state);
      return true;
    } catch {
      return false;
    }
  }

  public async updatePuzzleState(
    puzzleId: string,
    jgwBytes: ArrayBuffer,
    groupsLeft: number,
    viewMatrix?: ViewMatrixTuple,
    background?: PuzzleBackgroundConfig,
    totalTiles?: number,
    boxNames?: BoxNamesMap
  ): Promise<StoredPuzzleMeta | null> {
    const db = await this.openDb();
    const tx = db.transaction([STORE_PUZZLES, STORE_STATES], 'readwrite');
    const puzzleStore = tx.objectStore(STORE_PUZZLES);
    const existing = await reqToPromise<StoredPuzzleMeta | undefined>(puzzleStore.get(puzzleId));
    if (!existing) {
      await txDone(tx);
      return null;
    }

    const effectiveTotalTiles = totalTiles ?? existing.totalTiles;
    const updated: StoredPuzzleMeta = {
      ...existing,
      totalTiles: effectiveTotalTiles,
      groupsLeft,
      progress: calculateProgress(effectiveTotalTiles, groupsLeft),
      updatedAt: Date.now(),
    };
    puzzleStore.put(updated);
    tx.objectStore(STORE_STATES).put({
      puzzleId,
      jgwBytes,
      viewMatrix,
      background,
      boxNames,
    } satisfies StoredPuzzleState);
    await txDone(tx);
    return updated;
  }

  public async renamePuzzle(puzzleId: string, newTitle: string): Promise<StoredPuzzleMeta | null> {
    const cleaned = newTitle.trim();
    if (!cleaned) return null;
    const db = await this.openDb();
    const tx = db.transaction(STORE_PUZZLES, 'readwrite');
    const store = tx.objectStore(STORE_PUZZLES);
    const existing = await reqToPromise<StoredPuzzleMeta | undefined>(store.get(puzzleId));
    if (!existing) {
      await txDone(tx);
      return null;
    }
    const updated: StoredPuzzleMeta = {
      ...existing,
      title: cleaned,
      updatedAt: Date.now(),
    };
    store.put(updated);
    await txDone(tx);
    return updated;
  }

  public async listPuzzles(): Promise<StoredPuzzleListItem[]> {
    const db = await this.openDb();
    const tx = db.transaction([STORE_PUZZLES, STORE_IMAGES], 'readonly');
    const [puzzles, images] = await Promise.all([
      reqToPromise<StoredPuzzleMeta[]>(tx.objectStore(STORE_PUZZLES).getAll()),
      reqToPromise<StoredImage[]>(tx.objectStore(STORE_IMAGES).getAll()),
    ]);

    const imageById = new Map<string, StoredImage>();
    for (const img of images) imageById.set(img.id, img);

    return puzzles
      .map((p): StoredPuzzleListItem => {
        const img = imageById.get(p.imageId);
        return {
          ...p,
          thumbnailBlob: img?.thumbnailBlob,
          imageWidth: img?.width,
          imageHeight: img?.height,
          imageFileName: img?.fileName,
          attribution: p.attribution ?? img?.attribution,
        };
      })
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  public async loadPuzzle(puzzleId: string): Promise<PuzzleWithImage | null> {
    const db = await this.openDb();
    const tx = db.transaction([STORE_PUZZLES, STORE_STATES, STORE_IMAGES], 'readonly');
    const [meta, state] = await Promise.all([
      reqToPromise<StoredPuzzleMeta | undefined>(tx.objectStore(STORE_PUZZLES).get(puzzleId)),
      reqToPromise<StoredPuzzleState | undefined>(tx.objectStore(STORE_STATES).get(puzzleId)),
    ]);
    if (!meta || !state) return null;
    const image = await reqToPromise<StoredImage | undefined>(tx.objectStore(STORE_IMAGES).get(meta.imageId));
    if (!image) return null;
    return { meta, state, image };
  }

  public async deletePuzzle(puzzleId: string, cleanupUnusedImage = true): Promise<void> {
    const db = await this.openDb();
    const tx = db.transaction([STORE_PUZZLES, STORE_STATES, STORE_IMAGES, STORE_META], 'readwrite');
    const puzzleStore = tx.objectStore(STORE_PUZZLES);
    const meta = await reqToPromise<StoredPuzzleMeta | undefined>(puzzleStore.get(puzzleId));
    puzzleStore.delete(puzzleId);
    tx.objectStore(STORE_STATES).delete(puzzleId);

    if (meta && cleanupUnusedImage) {
      const remainingCount = await reqToPromise<number>(puzzleStore.index('imageId').count(meta.imageId));
      if (remainingCount === 0) {
        tx.objectStore(STORE_IMAGES).delete(meta.imageId);
      }
    }

    const last = await reqToPromise<{ key: string; value: string } | undefined>(
      tx.objectStore(STORE_META).get(META_LAST_PUZZLE)
    );
    if (last?.value === puzzleId) {
      tx.objectStore(STORE_META).delete(META_LAST_PUZZLE);
    }

    await txDone(tx);
  }

  public async getLastOpenedPuzzleId(): Promise<string | null> {
    try {
      const db = await this.openDb();
      const tx = db.transaction(STORE_META, 'readonly');
      const rec = await reqToPromise<{ key: string; value: string } | undefined>(
        tx.objectStore(STORE_META).get(META_LAST_PUZZLE)
      );
      return rec?.value ?? null;
    } catch {
      return null;
    }
  }

  public async setLastOpenedPuzzleId(puzzleId: string | null): Promise<void> {
    try {
      const db = await this.openDb();
      const tx = db.transaction(STORE_META, 'readwrite');
      const store = tx.objectStore(STORE_META);
      if (puzzleId) {
        store.put({ key: META_LAST_PUZZLE, value: puzzleId });
      } else {
        store.delete(META_LAST_PUZZLE);
      }
      await txDone(tx);
    } catch {
      // Ignore
    }
  }
}
