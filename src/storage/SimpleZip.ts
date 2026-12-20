/**
 * Minimal, zero-dependency ZIP archive writer (STORE method 0) and reader (STORE + DEFLATE via DecompressionStream).
 * Used for portable .jgwz puzzle bundles containing manifest.json, puzzle.jgw, and the puzzle image.
 */

export interface ZipEntryInput {
  name: string;
  data: Uint8Array;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function createZip(entries: ZipEntryInput[]): Uint8Array {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const data = entry.data;
    const crc = crc32(data);
    const size = data.length;

    // Local file header (30 bytes + name)
    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true); // signature
    lv.setUint16(4, 20, true); // version needed (2.0)
    lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lv.setUint16(8, 0, true); // compression method: STORE
    lv.setUint16(10, 0, true); // mod time
    lv.setUint16(12, 0, true); // mod date
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true); // extra length
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader, data);

    // Central directory header (46 bytes + name)
    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true); // signature
    cv.setUint16(4, 20, true); // version made by
    cv.setUint16(6, 20, true); // version needed
    cv.setUint16(8, 0x0800, true); // UTF-8 flag
    cv.setUint16(10, 0, true); // method: STORE
    cv.setUint16(12, 0, true); // mod time
    cv.setUint16(14, 0, true); // mod date
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true); // extra length
    cv.setUint16(32, 0, true); // comment length
    cv.setUint16(34, 0, true); // disk number
    cv.setUint16(36, 0, true); // internal attrs
    cv.setUint32(38, 0, true); // external attrs
    cv.setUint32(42, offset, true); // local header offset
    centralHeader.set(nameBytes, 46);

    centralParts.push(centralHeader);
    offset += localHeader.length + data.length;
  }

  let centralSize = 0;
  for (const p of centralParts) centralSize += p.length;

  // End of central directory record (22 bytes)
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalLength = offset + centralSize + eocd.length;
  const out = new Uint8Array(totalLength);
  let pos = 0;
  for (const p of localParts) {
    out.set(p, pos);
    pos += p.length;
  }
  for (const p of centralParts) {
    out.set(p, pos);
    pos += p.length;
  }
  out.set(eocd, pos);
  return out;
}

export interface ParseZipOptions {
  maxEntries?: number;
  maxEntrySize?: number;
  maxTotalSize?: number;
}

const DEFAULT_MAX_ENTRIES = 1024;
const DEFAULT_MAX_ENTRY_SIZE = 100 * 1024 * 1024;
const DEFAULT_MAX_TOTAL_SIZE = 150 * 1024 * 1024;

function isSafeZipEntryName(name: string): boolean {
  if (!name || name.includes('\0')) return false;
  if (name.startsWith('/') || name.startsWith('\\')) return false;
  if (/^[a-zA-Z]:/.test(name)) return false;
  const parts = name.split(/[/\\]+/);
  return !parts.some((p) => p === '..');
}

async function inflateRaw(compressed: Uint8Array, maxBytes: number): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('Komprimierte ZIP-Einträge werden von diesem Browser nicht unterstützt.');
  }
  const stream = new Blob([compressed as BufferSource])
    .stream()
    .pipeThrough(new DecompressionStream('deflate-raw'));
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel();
        throw new Error('ZIP-Eintrag überschreitet die maximal zulässige Größe.');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const out = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

export async function parseZip(
  input: ArrayBuffer | Uint8Array,
  options: ParseZipOptions = {}
): Promise<Map<string, Uint8Array>> {
  const maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES;
  const maxEntrySize = options.maxEntrySize ?? DEFAULT_MAX_ENTRY_SIZE;
  const maxTotalSize = options.maxTotalSize ?? DEFAULT_MAX_TOTAL_SIZE;

  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.length < 22) {
    throw new Error('Ungültige .jgwz-Datei (zu kurz).');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  // Locate End of Central Directory (search backwards from end, up to 64KB comment)
  const minPos = Math.max(0, bytes.length - 65557);
  let eocdPos = -1;
  for (let i = bytes.length - 22; i >= minPos; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      const commentLen = view.getUint16(i + 20, true);
      if (i + 22 + commentLen === bytes.length) {
        eocdPos = i;
        break;
      }
    }
  }
  if (eocdPos < 0) {
    throw new Error('Ungültige .jgwz-Datei (kein ZIP-Verzeichnis gefunden).');
  }

  const entryCount = view.getUint16(eocdPos + 10, true);
  const centralOffset = view.getUint32(eocdPos + 16, true);
  if (entryCount === 0xffff || centralOffset === 0xffffffff) {
    throw new Error('ZIP64-Archive werden nicht unterstützt.');
  }
  if (entryCount > maxEntries) {
    throw new Error(`ZIP-Archiv enthält zu viele Einträge (${entryCount} > ${maxEntries}).`);
  }
  if (centralOffset > eocdPos) {
    throw new Error('Beschädigter ZIP-Verzeichnis-Offset.');
  }

  const decoder = new TextDecoder();
  const result = new Map<string, Uint8Array>();
  let totalDecompressed = 0;

  let pos = centralOffset;
  for (let i = 0; i < entryCount; i++) {
    if (pos + 46 > bytes.length || view.getUint32(pos, true) !== 0x02014b50) {
      throw new Error('Beschädigter ZIP-Verzeichniseintrag.');
    }
    const flags = view.getUint16(pos + 8, true);
    if ((flags & 1) !== 0) {
      throw new Error('Verschlüsselte ZIP-Einträge werden nicht unterstützt.');
    }
    const method = view.getUint16(pos + 10, true);
    const expectedCrc = view.getUint32(pos + 16, true);
    const compressedSize = view.getUint32(pos + 20, true);
    const uncompressedSize = view.getUint32(pos + 24, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const localOffset = view.getUint32(pos + 42, true);

    const centralEnd = pos + 46 + nameLen + extraLen + commentLen;
    if (centralEnd > bytes.length) {
      throw new Error('Beschädigter ZIP-Verzeichniseintrag (ungültige Länge).');
    }
    const name = decoder.decode(bytes.subarray(pos + 46, pos + 46 + nameLen));
    pos = centralEnd;

    if (!isSafeZipEntryName(name)) {
      throw new Error(`Ungültiger Dateiname im ZIP-Archiv: "${name}".`);
    }
    if (uncompressedSize > maxEntrySize || totalDecompressed + uncompressedSize > maxTotalSize) {
      throw new Error(`ZIP-Eintrag "${name}" überschreitet die maximal zulässige Größe.`);
    }
    if (method === 0 && compressedSize !== uncompressedSize) {
      throw new Error(`Ungültige Dateigröße für unkomprimierten Eintrag "${name}".`);
    }

    if (localOffset + 30 > bytes.length || view.getUint32(localOffset, true) !== 0x04034b50) {
      throw new Error(`Beschädigter ZIP-Header für Eintrag "${name}".`);
    }
    const localNameLen = view.getUint16(localOffset + 26, true);
    const localExtraLen = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataStart < localOffset || dataEnd < dataStart || dataEnd > bytes.length) {
      throw new Error(`Beschädigter ZIP-Datenbereich für Eintrag "${name}".`);
    }
    const rawSlice = bytes.subarray(dataStart, dataEnd);

    let data: Uint8Array;
    if (method === 0) {
      if (compressedSize > maxEntrySize || totalDecompressed + compressedSize > maxTotalSize) {
        throw new Error(`ZIP-Eintrag "${name}" überschreitet die maximal zulässige Größe.`);
      }
      data = new Uint8Array(rawSlice);
    } else if (method === 8) {
      const remainingBudget = Math.min(maxEntrySize, maxTotalSize - totalDecompressed);
      data = await inflateRaw(rawSlice, remainingBudget);
    } else {
      throw new Error(`Nicht unterstützte ZIP-Kompression (${method}) in "${name}".`);
    }

    if (data.length > maxEntrySize || totalDecompressed + data.length > maxTotalSize) {
      throw new Error(`ZIP-Eintrag "${name}" überschreitet die maximal zulässige Größe.`);
    }
    totalDecompressed += data.length;

    if (crc32(data) !== expectedCrc) {
      throw new Error(`Prüfsummenfehler in "${name}".`);
    }
    result.set(name, data);
  }

  return result;
}
