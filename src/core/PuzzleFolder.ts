const DB_NAME = 'jigsaw-web-fs';
const STORE_NAME = 'handles';
const DIR_KEY = 'puzzle-directory';

const IMAGE_EXTENSIONS = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.bmp',
  '.gif',
  '.avif',
]);

export interface FileSystemPermissionDescriptor {
  mode?: 'read' | 'readwrite';
}

export interface ExtendedDirectoryHandle extends FileSystemDirectoryHandle {
  queryPermission?: (descriptor?: FileSystemPermissionDescriptor) => Promise<PermissionState>;
  requestPermission?: (descriptor?: FileSystemPermissionDescriptor) => Promise<PermissionState>;
  values?: () => AsyncIterableIterator<FileSystemHandle>;
}

interface WindowWithDirectoryPicker extends Window {
  showDirectoryPicker?: (options?: {
    id?: string;
    mode?: 'read' | 'readwrite';
  }) => Promise<ExtendedDirectoryHandle>;
}

export interface PuzzleFolderEntry {
  jgwName: string;
  baseName: string;
  jgwHandle: FileSystemFileHandle;
  imageHandle: FileSystemFileHandle | null;
  imageName: string | null;
}

export function isDirectoryPickerSupported(): boolean {
  return typeof (window as WindowWithDirectoryPicker).showDirectoryPicker === 'function';
}

export function stripJgwExtension(fileName: string): string {
  return fileName.replace(/\.jgw$/i, '');
}

function splitNameAndExt(fileName: string): { base: string; ext: string } {
  const dot = fileName.lastIndexOf('.');
  if (dot <= 0) return { base: fileName, ext: '' };
  return {
    base: fileName.slice(0, dot),
    ext: fileName.slice(dot).toLowerCase(),
  };
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveDirectoryHandle(handle: ExtendedDirectoryHandle): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(handle, DIR_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Ignore IndexedDB errors (e.g. private browsing restrictions)
  }
}

export async function loadSavedDirectoryHandle(): Promise<ExtendedDirectoryHandle | null> {
  try {
    const db = await openDb();
    const handle = await new Promise<ExtendedDirectoryHandle | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(DIR_KEY);
      req.onsuccess = () => resolve((req.result as ExtendedDirectoryHandle) ?? null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return handle;
  } catch {
    return null;
  }
}

export async function ensureDirectoryPermission(
  handle: ExtendedDirectoryHandle,
  mode: 'read' | 'readwrite' = 'read',
  allowPrompt = true
): Promise<boolean> {
  try {
    if (handle.queryPermission) {
      const state = await handle.queryPermission({ mode });
      if (state === 'granted') return true;
    }
    if (allowPrompt && handle.requestPermission) {
      const state = await handle.requestPermission({ mode });
      return state === 'granted';
    }
    return false;
  } catch {
    return false;
  }
}

export async function pickPuzzleDirectory(): Promise<ExtendedDirectoryHandle | null> {
  const picker = (window as WindowWithDirectoryPicker).showDirectoryPicker;
  if (!picker) return null;
  try {
    const handle = await picker({ id: 'jigsaw-puzzles', mode: 'readwrite' });
    await saveDirectoryHandle(handle);
    return handle;
  } catch (err) {
    if ((err as DOMException)?.name === 'AbortError') return null;
    // Fallback to read-only if readwrite is rejected
    try {
      const handle = await picker({ id: 'jigsaw-puzzles', mode: 'read' });
      await saveDirectoryHandle(handle);
      return handle;
    } catch {
      return null;
    }
  }
}

export async function listJgwPuzzles(
  dirHandle: ExtendedDirectoryHandle
): Promise<PuzzleFolderEntry[]> {
  if (!dirHandle.values) return [];

  const jgwFiles: FileSystemFileHandle[] = [];
  const imagesByBaseLower = new Map<string, FileSystemFileHandle>();

  for await (const entry of dirHandle.values()) {
    if (entry.kind !== 'file') continue;
    const fileHandle = entry as FileSystemFileHandle;
    const { base, ext } = splitNameAndExt(fileHandle.name);
    if (ext === '.jgw') {
      jgwFiles.push(fileHandle);
    } else if (IMAGE_EXTENSIONS.has(ext)) {
      const key = base.toLowerCase();
      if (!imagesByBaseLower.has(key)) {
        imagesByBaseLower.set(key, fileHandle);
      }
    }
  }

  jgwFiles.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));

  return jgwFiles.map((jgwHandle) => {
    const baseName = stripJgwExtension(jgwHandle.name);
    const imageHandle = imagesByBaseLower.get(baseName.toLowerCase()) ?? null;
    return {
      jgwName: jgwHandle.name,
      baseName,
      jgwHandle,
      imageHandle,
      imageName: imageHandle?.name ?? null,
    };
  });
}

export async function findMatchingImageInDirectory(
  dirHandle: ExtendedDirectoryHandle,
  jgwFileName: string
): Promise<File | null> {
  if (!dirHandle.values) return null;
  const targetBaseLower = stripJgwExtension(jgwFileName).toLowerCase();

  for await (const entry of dirHandle.values()) {
    if (entry.kind !== 'file') continue;
    const { base, ext } = splitNameAndExt(entry.name);
    if (IMAGE_EXTENSIONS.has(ext) && base.toLowerCase() === targetBaseLower) {
      return await (entry as FileSystemFileHandle).getFile();
    }
  }
  return null;
}

export async function writeFileToDirectory(
  dirHandle: ExtendedDirectoryHandle,
  fileName: string,
  bytes: Uint8Array
): Promise<boolean> {
  try {
    const granted = await ensureDirectoryPermission(dirHandle, 'readwrite', true);
    if (!granted) return false;
    const fileHandle = await dirHandle.getFileHandle(fileName, { create: true });
    const writable = await fileHandle.createWritable();
    await writable.write(bytes as unknown as BufferSource);
    await writable.close();
    return true;
  } catch {
    return false;
  }
}
