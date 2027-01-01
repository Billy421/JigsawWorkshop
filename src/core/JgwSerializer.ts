import { createTaskYielder, ProgressCallback } from './AsyncTask';
import { BinaryReader, BinaryWriter } from './BinaryIO';
import { Box, DEFAULT_BOX_COUNT, MAX_BOX_COUNT } from './Box';
import type { Jigsaw, JigsawInitData, PuzzleImageSource } from './Jigsaw';
import { GraphTileEdgeRef, Tile } from './Tile';
import { TileGroup } from './TileGroup';
import { Matrix2D, Point } from './types';

export function serializeJgw(jigsaw: Jigsaw): Uint8Array {
  const tileMap = new Map<Tile, { group: number; box: number }>();
  let groupIndex = 0;
  for (const tg of jigsaw.tileGroups) {
    for (const tile of tg.tiles) tileMap.set(tile, { group: groupIndex, box: -1 });
    groupIndex++;
  }
  let boxIndex = 0;
  for (const box of jigsaw.boxesOrdered) {
    for (const tg of box.tileGroups) {
      for (const tile of tg.tiles) tileMap.set(tile, { group: groupIndex, box: boxIndex });
      groupIndex++;
    }
    boxIndex++;
  }

  const allTiles = Array.from(tileMap.keys());
  if (allTiles.length > 0 && allTiles[0].isGraphTile) {
    const hasOutline = Boolean(jigsaw.outline && jigsaw.outline.length >= 3);
    const estimatedBytes = Math.max(65536, allTiles.length * 1024);
    const w = new BinaryWriter(estimatedBytes);
    w.writeString('Version');
    w.writeInt32(hasOutline ? 3 : 2);
    w.writeString(jigsaw.pictureName);
    w.writeInt32(jigsaw.nx);
    w.writeInt32(jigsaw.ny);
    w.writeInt32(jigsaw.width);
    w.writeInt32(jigsaw.height);

    const m = jigsaw.matrix;
    w.writeFloat32(m.m11);
    w.writeFloat32(m.m12);
    w.writeFloat32(m.m21);
    w.writeFloat32(m.m22);
    w.writeFloat32(m.dx);
    w.writeFloat32(m.dy);

    w.writeInt32(allTiles.length);
    const tileIndexMap = new Map<Tile, number>();
    for (let i = 0; i < allTiles.length; i++) {
      tileIndexMap.set(allTiles[i], i);
    }
    for (const tile of allTiles) {
      const info = tileMap.get(tile)!;
      tile.serializeGraph(w, info.group, info.box, tileIndexMap);
    }
    if (hasOutline && jigsaw.outline) {
      w.writeInt32(jigsaw.outline.length);
      for (const pt of jigsaw.outline) {
        w.writeFloat32(pt.x);
        w.writeFloat32(pt.y);
      }
    }
    return w.toUint8Array();
  }

  let topLeft = allTiles[0] as Tile;
  while (topLeft.top) topLeft = topLeft.top;
  while (topLeft.left) topLeft = topLeft.left;

  const isWoodFinish = allTiles.length > 0 && allTiles[0].isWoodFinish;
  const estimatedBytes = Math.max(65536, jigsaw.nx * jigsaw.ny * 1024);
  const w = new BinaryWriter(estimatedBytes);
  w.writeString('Version');
  w.writeInt32(isWoodFinish ? 4 : 1);
  w.writeString(jigsaw.pictureName);
  w.writeInt32(jigsaw.nx);
  w.writeInt32(jigsaw.ny);
  w.writeInt32(jigsaw.width);
  w.writeInt32(jigsaw.height);

  const m = jigsaw.matrix;
  w.writeFloat32(m.m11);
  w.writeFloat32(m.m12);
  w.writeFloat32(m.m21);
  w.writeFloat32(m.m22);
  w.writeFloat32(m.dx);
  w.writeFloat32(m.dy);
  if (isWoodFinish) {
    w.writeBool(true);
  }

  let firstInRow: Tile | null = topLeft;
  while (firstInRow) {
    let cur: Tile | null = firstInRow;
    while (cur) {
      const info = tileMap.get(cur)!;
      cur.serialize(w, info.group, info.box);
      cur = cur.right;
    }
    firstInRow = firstInRow.bottom;
  }

  return w.toUint8Array();
}

export function peekJgwPictureName(buffer: ArrayBuffer): string | null {
  try {
    const r = new BinaryReader(buffer);
    const versionString = r.readString();
    if (versionString === 'Version') {
      r.readInt32();
      return r.readString() || null;
    }
    return versionString || null;
  } catch {
    return null;
  }
}

interface ParsedJgwHeader {
  reader: BinaryReader;
  version: number;
  pictureName: string;
  nx: number;
  ny: number;
  width: number;
  height: number;
  matrix: Matrix2D;
  groups: Map<number, TileGroup>;
  boxes: Map<number, Box>;
  ensureBox: (boxIndex: number) => Box | undefined;
}

function parseJgwHeader(buffer: ArrayBuffer): ParsedJgwHeader {
  const r = new BinaryReader(buffer);
  let version = 0;
  const versionString = r.readString();
  if (versionString === 'Version') {
    version = r.readInt32();
  }
  if (version < 0 || version > 4) {
    throw new Error(`Unsupported .jgw version: ${version}`);
  }
  const pictureName = version === 0 ? versionString : r.readString();
  const nx = r.readInt32();
  const ny = r.readInt32();
  const width = r.readInt32();
  const height = r.readInt32();
  if (version === 2 || version === 3) {
    if (nx < 0 || ny < 0 || nx > 10000 || ny > 10000) {
      throw new RangeError(`Invalid graph grid dimensions: ${nx}x${ny}`);
    }
  } else {
    if (nx <= 0 || ny <= 0 || nx * ny > 1000000) {
      throw new RangeError(`Invalid grid dimensions: ${nx}x${ny}`);
    }
  }
  if (version === 0) {
    r.readByte();
    r.readByte();
    r.readByte();
  }

  const groups = new Map<number, TileGroup>();
  const boxes = new Map<number, Box>();
  const d = (width + height) / 2;
  const ensureBox = (boxIndex: number): Box | undefined => {
    if (boxIndex < 0 || boxIndex >= MAX_BOX_COUNT) return undefined;
    for (let i = boxes.size; i <= boxIndex; i++) {
      boxes.set(i, new Box(i + 1, d));
    }
    return boxes.get(boxIndex);
  };
  ensureBox(DEFAULT_BOX_COUNT - 1);

  const m11 = r.readFloat32();
  const m12 = r.readFloat32();
  const m21 = r.readFloat32();
  const m22 = r.readFloat32();
  const dx = r.readFloat32();
  const dy = r.readFloat32();
  const matrix = new Matrix2D(m11, m12, m21, m22, dx, dy);

  return {
    reader: r,
    version,
    pictureName,
    nx,
    ny,
    width,
    height,
    matrix,
    groups,
    boxes,
    ensureBox,
  };
}

function linkGraphTile(
  loaded: readonly { tile: Tile; edgeRefs: GraphTileEdgeRef[] }[],
  index: number
): void {
  const tileCount = loaded.length;
  const { tile, edgeRefs } = loaded[index];
  const edges = tile.edges!;
  for (let j = 0; j < edges.length; j++) {
    const ref = edgeRefs[j];
    if (ref.neighborIndex < -1 || ref.neighborIndex >= tileCount) {
      throw new RangeError(`Invalid neighbor tile index: ${ref.neighborIndex}`);
    }
    if (ref.neighborIndex >= 0) {
      const neighborTile = loaded[ref.neighborIndex].tile;
      const neighborEdgeCount = neighborTile.edges?.length ?? 0;
      if (ref.neighborEdgeIndex < -1 || ref.neighborEdgeIndex >= neighborEdgeCount) {
        throw new RangeError(`Invalid neighbor edge index: ${ref.neighborEdgeIndex}`);
      }
      edges[j].neighbor = neighborTile;
      edges[j].neighborEdgeIndex = ref.neighborEdgeIndex >= 0 ? ref.neighborEdgeIndex : undefined;
    } else {
      edges[j].neighbor = null;
      edges[j].neighborEdgeIndex = undefined;
    }
  }
  tile.triangulate();
}

function readJgwOutline(r: BinaryReader): Point[] | null {
  const outlineCount = r.readInt32();
  if (outlineCount < 0 || outlineCount > 100000) {
    throw new Error(`Invalid outline count: ${outlineCount}`);
  }
  if (outlineCount < 3) return null;
  const outline: Point[] = new Array(outlineCount);
  for (let i = 0; i < outlineCount; i++) {
    outline[i] = { x: r.readFloat32(), y: r.readFloat32() };
  }
  return outline;
}

function finalizeJgwInitData(
  filename: string,
  header: ParsedJgwHeader,
  image: PuzzleImageSource,
  outline: Point[] | null
): { data: JigsawInitData; expectedPictureName: string } {
  const groupList: TileGroup[] = [];
  for (const g of header.groups.values()) {
    g.syncTileMatrices();
    if (!g.box) groupList.push(g);
  }
  const boxList = Array.from(header.boxes.values());

  return {
    data: {
      filename,
      pictureName: header.pictureName,
      nx: header.nx,
      ny: header.ny,
      width: header.width,
      height: header.height,
      matrix: header.matrix,
      tileGroups: groupList,
      boxes: boxList,
      image,
      outline,
    },
    expectedPictureName: header.pictureName,
  };
}

export function deserializeJgwData(
  filename: string,
  buffer: ArrayBuffer,
  image: PuzzleImageSource
): { data: JigsawInitData; expectedPictureName: string } {
  const header = parseJgwHeader(buffer);
  const { reader: r, version, nx, ny, groups, ensureBox } = header;

  let outline: Point[] | null = null;
  if (version === 2 || version === 3) {
    const tileCount = r.readInt32();
    if (tileCount < 0 || tileCount > 1000000) {
      throw new Error(`Invalid graph tile count: ${tileCount}`);
    }
    const loaded: { tile: Tile; edgeRefs: GraphTileEdgeRef[] }[] = new Array(tileCount);
    for (let i = 0; i < tileCount; i++) {
      loaded[i] = Tile.deserializeGraph(r, groups, ensureBox, () => new TileGroup());
    }
    for (let i = 0; i < tileCount; i++) {
      linkGraphTile(loaded, i);
    }
    if (version === 3) {
      outline = readJgwOutline(r);
    }
  } else {
    const isWoodFinish = version === 4 ? r.readBool() : false;
    const total = nx * ny;
    const tiles: Tile[] = new Array(total);
    for (let i = 0; i < total; i++) {
      const tile = Tile.deserialize(r, groups, ensureBox, () => new TileGroup());
      tile.isWoodFinish = isWoodFinish;
      tiles[i] = tile;
    }

    for (let t = 0; t < tiles.length; t++) {
      const tile = tiles[t];
      if (t >= nx) tile.top = tiles[t - nx];
      if (t < tiles.length - nx) tile.bottom = tiles[t + nx];
      if (t % nx !== 0) tile.left = tiles[t - 1];
      if (t % nx !== nx - 1) tile.right = tiles[t + 1];
      tile.triangulate();
    }
  }

  return finalizeJgwInitData(filename, header, image, outline);
}

/**
 * Cooperatively yields to the main thread while deserializing and triangulating
 * large puzzles so loading indicators remain responsive and report live progress.
 */
export async function deserializeJgwDataAsync(
  filename: string,
  buffer: ArrayBuffer,
  image: PuzzleImageSource,
  onProgress?: ProgressCallback
): Promise<{ data: JigsawInitData; expectedPictureName: string }> {
  const header = parseJgwHeader(buffer);
  const { reader: r, version, nx, ny, groups, ensureBox } = header;
  const yielder = createTaskYielder(40);

  let outline: Point[] | null = null;
  if (version === 2 || version === 3) {
    const tileCount = r.readInt32();
    if (tileCount < 0 || tileCount > 1000000) {
      throw new Error(`Invalid graph tile count: ${tileCount}`);
    }
    onProgress?.(0, tileCount);
    const loaded: { tile: Tile; edgeRefs: GraphTileEdgeRef[] }[] = new Array(tileCount);
    for (let i = 0; i < tileCount; i++) {
      loaded[i] = Tile.deserializeGraph(r, groups, ensureBox, () => new TileGroup());
      if ((i & 31) === 31 && (await yielder.maybeYield())) {
        // Reading is roughly the first 25% of tile preparation
        onProgress?.(Math.floor(((i + 1) * 0.25)), tileCount);
      }
    }
    for (let i = 0; i < tileCount; i++) {
      linkGraphTile(loaded, i);
      if ((i & 15) === 15 && (await yielder.maybeYield())) {
        onProgress?.(Math.floor(tileCount * 0.25 + ((i + 1) * 0.75)), tileCount);
      }
    }
    if (version === 3) {
      outline = readJgwOutline(r);
    }
    onProgress?.(tileCount, tileCount);
  } else {
    const isWoodFinish = version === 4 ? r.readBool() : false;
    const total = nx * ny;
    onProgress?.(0, total);
    const tiles: Tile[] = new Array(total);
    for (let i = 0; i < total; i++) {
      const tile = Tile.deserialize(r, groups, ensureBox, () => new TileGroup());
      tile.isWoodFinish = isWoodFinish;
      tiles[i] = tile;
      if ((i & 31) === 31 && (await yielder.maybeYield())) {
        onProgress?.(Math.floor(((i + 1) * 0.25)), total);
      }
    }

    for (let t = 0; t < tiles.length; t++) {
      const tile = tiles[t];
      if (t >= nx) tile.top = tiles[t - nx];
      if (t < tiles.length - nx) tile.bottom = tiles[t + nx];
      if (t % nx !== 0) tile.left = tiles[t - 1];
      if (t % nx !== nx - 1) tile.right = tiles[t + 1];
      tile.triangulate();
      if ((t & 15) === 15 && (await yielder.maybeYield())) {
        onProgress?.(Math.floor(total * 0.25 + ((t + 1) * 0.75)), total);
      }
    }
    onProgress?.(total, total);
  }

  return finalizeJgwInitData(filename, header, image, outline);
}
