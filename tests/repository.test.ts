import test from 'node:test';
import assert from 'node:assert/strict';
import { IndexedDbPuzzleRepository } from '../src/storage/PuzzleRepository';
import type { PreparedImageData } from '../src/storage/ImageUtils';
import type { StoredPuzzleMeta, StoredPuzzleState } from '../src/storage/types';

interface FakeRequest {
  result: unknown;
  error: Error | null;
  onsuccess: ((ev?: unknown) => void) | null;
  onerror: ((ev?: unknown) => void) | null;
  onupgradeneeded?: ((ev?: unknown) => void) | null;
}

function makeFakeRequest(result: unknown): FakeRequest {
  const req: FakeRequest = { result, error: null, onsuccess: null, onerror: null };
  queueMicrotask(() => req.onsuccess?.());
  return req;
}

function installFakeIndexedDb(): () => void {
  const databases = new Map<string, FakeDatabase>();
  const orig = (globalThis as { indexedDB?: unknown }).indexedDB;

  class FakeObjectStore {
    public readonly indexes = new Map<string, string>();
    constructor(
      public readonly name: string,
      public readonly keyPath: string,
      private readonly data: Map<string, Record<string, unknown>>
    ) {}

    createIndex(name: string, keyPath: string): void {
      this.indexes.set(name, keyPath);
    }

    index(name: string) {
      const kp = this.indexes.get(name) ?? name;
      return {
        get: (value: unknown) => {
          for (const rec of this.data.values()) {
            if (rec[kp] === value) return makeFakeRequest(rec);
          }
          return makeFakeRequest(undefined);
        },
        getAll: (value?: unknown) => {
          const out: Record<string, unknown>[] = [];
          for (const rec of this.data.values()) {
            if (value === undefined || rec[kp] === value) out.push(rec);
          }
          return makeFakeRequest(out);
        },
        count: (value?: unknown) => {
          let n = 0;
          for (const rec of this.data.values()) {
            if (value === undefined || rec[kp] === value) n++;
          }
          return makeFakeRequest(n);
        },
      };
    }

    get(key: string) {
      return makeFakeRequest(this.data.get(key));
    }

    getAll() {
      return makeFakeRequest(Array.from(this.data.values()));
    }

    put(rec: Record<string, unknown>) {
      const key = String(rec[this.keyPath]);
      this.data.set(key, rec);
      return makeFakeRequest(key);
    }

    delete(key: string) {
      this.data.delete(key);
      return makeFakeRequest(undefined);
    }
  }

  class FakeDatabase {
    public readonly stores = new Map<string, FakeObjectStore>();
    public readonly storeData = new Map<string, Map<string, Record<string, unknown>>>();
    public onclose: (() => void) | null = null;
    public onversionchange: (() => void) | null = null;

    public readonly objectStoreNames = {
      contains: (name: string) => this.stores.has(name),
    };

    createObjectStore(name: string, opts: { keyPath: string }): FakeObjectStore {
      const map = new Map<string, Record<string, unknown>>();
      const store = new FakeObjectStore(name, opts.keyPath, map);
      this.storeData.set(name, map);
      this.stores.set(name, store);
      return store;
    }

    transaction(names: string | string[]) {
      const list = Array.isArray(names) ? names : [names];
      const tx = {
        error: null as Error | null,
        oncomplete: null as (() => void) | null,
        onerror: null as (() => void) | null,
        onabort: null as (() => void) | null,
        objectStore: (name: string) => {
          if (!list.includes(name)) throw new Error(`Store ${name} not in transaction`);
          const store = this.stores.get(name);
          if (!store) throw new Error(`Store ${name} not found`);
          return store;
        },
      };
      // Complete transaction after queued request microtasks drain
      setTimeout(() => tx.oncomplete?.(), 0);
      return tx;
    }

    close(): void {}
  }

  (globalThis as { indexedDB?: unknown }).indexedDB = {
    open: (name: string) => {
      let db = databases.get(name);
      const needsUpgrade = !db;
      if (!db) {
        db = new FakeDatabase();
        databases.set(name, db);
      }
      const req: FakeRequest = {
        result: db,
        error: null,
        onsuccess: null,
        onerror: null,
        onupgradeneeded: null,
      };
      queueMicrotask(() => {
        if (needsUpgrade) req.onupgradeneeded?.();
        req.onsuccess?.();
      });
      return req;
    },
  };

  return () => {
    (globalThis as { indexedDB?: unknown }).indexedDB = orig;
  };
}

function makePreparedImage(sha256: string, fileName: string, withAttr = false): PreparedImageData {
  return {
    fileName,
    mimeType: 'image/jpeg',
    width: 1200,
    height: 800,
    byteSize: 128,
    sha256,
    blob: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' }),
    thumbnailBlob: new Blob([new Uint8Array([4, 5])], { type: 'image/jpeg' }),
    attribution: withAttr
      ? { provider: 'wikimedia', author: 'Alice', license: 'CC0' }
      : undefined,
  };
}

test('IndexedDbPuzzleRepository handles image dedupe, puzzle CRUD, sync save, and cascading deletes', async () => {
  const restoreIdb = installFakeIndexedDb();
  try {
    const repo = new IndexedDbPuzzleRepository();

    // 1. saveImage inserts and deduplicates by SHA-256 (backfilling attribution)
    const img1 = await repo.saveImage(makePreparedImage('hash-1', 'Tuscany.jpg', false));
    const img1Dup = await repo.saveImage(makePreparedImage('hash-1', 'Tuscany-Copy.jpg', true));
    assert.equal(img1Dup.id, img1.id);
    assert.equal(img1Dup.attribution?.author, 'Alice');

    // findImageByFileName exact (case-insensitive) and basename fallback
    assert.equal((await repo.findImageByFileName('tuscany.jpg'))?.id, img1.id);
    assert.equal((await repo.findImageByFileName('Tuscany.jgw'))?.id, img1.id);
    assert.equal(await repo.findImageByFileName('missing.jpg'), null);

    // 2. Save two puzzles referencing img1 and track lastOpenedPuzzleId
    const cutConfig = {
      presetName: 'Ravensburger',
      methodName: 'Classic',
      pathXml: '<Classic variance="0.3" excess="0.75" />',
    };
    const meta1: StoredPuzzleMeta = {
      id: 'p1',
      title: 'First',
      jgwFileName: 'first.jgw',
      imageId: img1.id,
      nx: 2,
      ny: 2,
      totalTiles: 4,
      groupsLeft: 4,
      progress: 0,
      createdAt: 1000,
      updatedAt: 1000,
      cutConfig,
    };
    const state1: StoredPuzzleState = {
      puzzleId: 'p1',
      jgwBytes: new Uint8Array([10, 20]).buffer,
    };
    await repo.savePuzzle(meta1, state1);

    const meta2: StoredPuzzleMeta = {
      ...meta1,
      id: 'p2',
      title: 'Second',
      jgwFileName: 'second.jgw',
      updatedAt: 2000,
    };
    const state2: StoredPuzzleState = {
      puzzleId: 'p2',
      jgwBytes: new Uint8Array([30, 40]).buffer,
    };
    await repo.savePuzzle(meta2, state2);
    await repo.setLastOpenedPuzzleId('p2');
    assert.equal(await repo.getLastOpenedPuzzleId(), 'p2');

    // listPuzzles sorted by updatedAt descending
    const listed = await repo.listPuzzles();
    assert.deepEqual(listed.map((p) => p.id), ['p2', 'p1']);
    assert.equal(listed[0].attribution?.license, 'CC0');
    assert.deepEqual(listed[1].cutConfig, cutConfig);

    // renamePuzzle & updatePuzzleState preserve cutConfig
    const renamed = await repo.renamePuzzle('p1', '  Renamed First  ');
    assert.equal(renamed?.title, 'Renamed First');
    assert.deepEqual(renamed?.cutConfig, cutConfig);
    const updated = await repo.updatePuzzleState('p1', new Uint8Array([50, 60]).buffer, 2, undefined, undefined, 4);
    assert.equal(updated?.groupsLeft, 2);
    assert.ok((updated?.progress ?? 0) > 0);
    assert.deepEqual(updated?.cutConfig, cutConfig);

    // savePuzzleSnapshotSync works synchronously after DB is open and preserves cutConfig
    assert.equal(
      repo.savePuzzleSnapshotSync({ ...meta2, groupsLeft: 1, progress: 1 }, state2),
      true
    );
    const loaded2 = await repo.loadPuzzle('p2');
    assert.equal(loaded2?.meta.groupsLeft, 1);
    assert.deepEqual(loaded2?.meta.cutConfig, cutConfig);

    // 3. deleteImage(id, false) refuses when referenced
    const blocked = await repo.deleteImage(img1.id, false);
    assert.deepEqual(blocked, { deleted: false, inUseCount: 2, deletedPuzzleIds: [] });

    // 4. deletePuzzle keeps shared image while another puzzle uses it
    await repo.deletePuzzle('p1', true);
    assert.equal(await repo.loadPuzzle('p1'), null);
    assert.ok(await repo.getImage(img1.id));

    // 5. deleteImage(id, true) cascades deletion, returns deletedPuzzleIds, and clears lastOpenedPuzzleId
    const forced = await repo.deleteImage(img1.id, true);
    assert.equal(forced.deleted, true);
    assert.equal(forced.inUseCount, 1);
    assert.deepEqual(forced.deletedPuzzleIds, ['p2']);
    assert.equal(await repo.loadPuzzle('p2'), null);
    assert.equal(await repo.getImage(img1.id), null);
    assert.equal(await repo.getLastOpenedPuzzleId(), null);
  } finally {
    restoreIdb();
  }
});
