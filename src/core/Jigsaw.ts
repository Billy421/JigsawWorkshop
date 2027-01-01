import { ProgressCallback } from './AsyncTask';
import { Bounds } from './Bounds';
import { Box, DEFAULT_BOX_COUNT, MAX_BOX_COUNT, sanitizeBoxName, sanitizeBoxNames } from './Box';
import type { BoxNamesMap } from '../storage/types';
import { buildNewJigsawData, buildNewJigsawDataAsync, resizeImageIfTooBig } from './JigsawFactory';
import { deserializeJgwData, deserializeJgwDataAsync, peekJgwPictureName, serializeJgw } from './JgwSerializer';
import { Settings } from './Settings';
import { Tile, TileConnectionState } from './Tile';
import { TileGroup } from './TileGroup';
import { Color, Matrix2D, Point } from './types';

export { resizeImageIfTooBig };

export type PuzzleImageSource = HTMLImageElement | HTMLCanvasElement;

export function getImageSourceDimensions(source: PuzzleImageSource): { width: number; height: number } {
  const w = ('naturalWidth' in source && source.naturalWidth) || source.width;
  const h = ('naturalHeight' in source && source.naturalHeight) || source.height;
  return { width: w, height: h };
}

export interface JigsawInitData {
  readonly filename: string;
  readonly pictureName: string;
  readonly nx: number;
  readonly ny: number;
  readonly width: number;
  readonly height: number;
  readonly matrix: Matrix2D;
  readonly tileGroups: TileGroup[];
  readonly boxes: Box[];
  readonly image: PuzzleImageSource;
  readonly outline?: Point[] | null;
}

export interface JigsawGroupSnapshot {
  readonly tiles: readonly Tile[];
  /** Connection state per tile (4-bit for grid tiles, full bitmask or byte array for graph tiles) */
  readonly connections: readonly TileConnectionState[];
  /** 1..N for box index, 0 for loose on table */
  readonly boxIndex: number;
  /** Canonical transform matrix of tiles[0] */
  readonly m11: number;
  readonly m12: number;
  readonly m21: number;
  readonly m22: number;
  readonly dx: number;
  readonly dy: number;
}

export type JigsawLayer = TileGroup | Box;

export interface JigsawStateSnapshot {
  readonly groups: readonly JigsawGroupSnapshot[];
  /** 1-based box indices in Z-order (bottom to top) */
  readonly boxOrder: readonly number[];
  /**
   * Unified layer Z-order (bottom to top):
   * non-negative entries are indices into `groups` (loose groups),
   * negative entries encode `-boxIndex` (1-based box index).
   */
  readonly layerOrder?: readonly number[];
}

export class Jigsaw {
  public filename: string;
  public readonly pictureName: string;
  public readonly imageWidth: number;
  public readonly imageHeight: number;
  private _image: PuzzleImageSource | null;
  private _previewImage: HTMLCanvasElement | null = null;

  private readonly _tileGroups: TileGroup[] = [];
  private readonly _boxes: Box[] = [];
  private readonly _boxesOrdered: Box[] = [];
  private readonly _zOrder: JigsawLayer[] = [];
  private _selectedBox: Box | null = null;
  public dropTargetBoxId: number | null = null;

  public readonly nx: number;
  public readonly ny: number;
  public readonly totalTiles: number;
  public readonly width: number;
  public readonly height: number;
  public readonly outline: Point[] | null;

  private readonly _matrix: Matrix2D;
  private readonly _boxUnitSize: number;
  private _selected: TileGroup | null = null;
  private _selectedTile: Tile | null = null;
  private _tileGroupsLeft = 0;
  private readonly _liftedGroups = new Set<TileGroup>();

  public onTileGroupsLeftChanged: ((left: number) => void) | null = null;

  public static createNew(
    name: string,
    image: PuzzleImageSource,
    nx: number,
    ny: number,
    moveToGrid = true,
    rotate = true,
    shuffle = true,
    outline?: Point[] | null
  ): Jigsaw {
    return Jigsaw.fromInitData(buildNewJigsawData(name, image, nx, ny, moveToGrid, rotate, shuffle, outline));
  }

  public static async createNewAsync(
    name: string,
    image: PuzzleImageSource,
    nx: number,
    ny: number,
    moveToGrid = true,
    rotate = true,
    shuffle = true,
    outline?: Point[] | null,
    onProgress?: ProgressCallback
  ): Promise<Jigsaw> {
    const data = await buildNewJigsawDataAsync(name, image, nx, ny, moveToGrid, rotate, shuffle, outline, onProgress);
    return Jigsaw.fromInitData(data);
  }

  public static fromInitData(data: JigsawInitData): Jigsaw {
    return new Jigsaw(
      data.filename,
      data.pictureName,
      data.nx,
      data.ny,
      data.width,
      data.height,
      data.matrix,
      data.tileGroups,
      data.boxes,
      data.image,
      data.outline ?? null
    );
  }

  private constructor(
    filename: string,
    pictureName: string,
    nx: number,
    ny: number,
    width: number,
    height: number,
    matrix: Matrix2D,
    tileGroups: TileGroup[],
    boxes: Box[],
    image: PuzzleImageSource,
    outline: Point[] | null
  ) {
    this.filename = filename;
    this.pictureName = pictureName;
    this.nx = nx;
    this.ny = ny;
    this.width = width;
    this.height = height;
    this._matrix = matrix;
    this._tileGroups = tileGroups;
    this._boxes = [...boxes];
    this._boxesOrdered = [...boxes];
    this._zOrder = [...tileGroups, ...boxes];
    this._boxUnitSize = boxes[0]?.unitSize ?? (width + height) / 2;
    this._image = image;
    const dims = getImageSourceDimensions(image);
    this.imageWidth = dims.width;
    this.imageHeight = dims.height;
    this.outline = outline;
    let total = 0;
    for (const tg of this.allTileGroups()) {
      total += tg.tiles.length;
    }
    this.totalTiles = total;
  }

  public get image(): PuzzleImageSource | null { return this._image; }
  public getPreviewImage(): PuzzleImageSource | null { return this._previewImage ?? this._image; }

  public releaseFullImage(maxPreviewEdge = 1024): void {
    if (!this._image) return;
    if (!this._previewImage && typeof document !== 'undefined' && this.imageWidth > 0 && this.imageHeight > 0) {
      const scale = Math.min(1, maxPreviewEdge / Math.max(this.imageWidth, this.imageHeight));
      const pw = Math.max(1, Math.round(this.imageWidth * scale));
      const ph = Math.max(1, Math.round(this.imageHeight * scale));
      const canvas = document.createElement('canvas');
      canvas.width = pw;
      canvas.height = ph;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(this._image, 0, 0, pw, ph);
        this._previewImage = canvas;
      }
    }
    if (typeof HTMLCanvasElement !== 'undefined' && this._image instanceof HTMLCanvasElement) {
      this._image.width = 0;
      this._image.height = 0;
    }
    this._image = null;
  }

  public restoreFullImage(source: PuzzleImageSource): void {
    this._image = source;
  }

  public getAllTiles(): Tile[] {
    return Array.from(this.allTiles());
  }

  public get matrix(): Matrix2D { return this._matrix; }
  public get tileGroups(): readonly TileGroup[] { return this._tileGroups; }
  public get boxes(): readonly Box[] { return this._boxes; }
  public get boxesOrdered(): readonly Box[] { return this._boxesOrdered; }
  public get layers(): readonly JigsawLayer[] { return this._zOrder; }
  public get selected(): TileGroup | null { return this._selected; }
  public get selectedTile(): Tile | null { return this._selectedTile; }
  public get selectedBox(): Box | null { return this._selectedBox; }
  public get isWoodFinish(): boolean {
    for (const tile of this.allTiles()) {
      return tile.isWoodFinish;
    }
    return false;
  }

  public dispose(): void {
    for (const tg of this.allTileGroups()) {
      tg.dispose();
    }
    for (const tile of this.allTiles()) {
      tile.dispose();
    }
    if (typeof HTMLCanvasElement !== 'undefined' && this._image instanceof HTMLCanvasElement) {
      this._image.width = 0;
      this._image.height = 0;
    }
    this._image = null;
    if (this._previewImage) {
      this._previewImage.width = 0;
      this._previewImage.height = 0;
      this._previewImage = null;
    }
  }

  /** Returns a shared set that is only valid until the next call. */
  public getLiftedGroups(): Set<TileGroup> {
    const liftedGroups = this._liftedGroups;
    liftedGroups.clear();
    if (this._selected) {
      if (this._selected.isSelected) {
        for (const tg of this.allTileGroups()) {
          if (tg.isSelected) liftedGroups.add(tg);
        }
      } else {
        liftedGroups.add(this._selected);
      }
    }
    return liftedGroups;
  }

  public hit(pos: Point): Tile | null {
    for (let i = this._zOrder.length - 1; i >= 0; i--) {
      const layer = this._zOrder[i];
      if (layer instanceof Box) {
        for (let j = layer.tileGroups.length - 1; j >= 0; j--) {
          const tile = layer.tileGroups[j].hit(pos);
          if (tile) return tile;
        }
      } else {
        const tile = layer.hit(pos);
        if (tile) return tile;
      }
    }
    return null;
  }

  public select(pos: Point): void {
    this._selectedTile = this.hit(pos);
    if (this._selectedTile) {
      this._selected = this._selectedTile.tileGroup;
      if (this._selected.isSelected) {
        const selectedGroups: TileGroup[] = [];
        for (const tg of this.allTileGroups()) {
          if (tg.isSelected) selectedGroups.push(tg);
        }
        for (const tg of selectedGroups) this.bringToFront(tg);
      } else {
        this.bringToFront(this._selected);
      }
    }
  }

  public moveSelectedTileGroup(dx: number, dy: number): void {
    if (this._selected) this._selected.move(dx, dy);
  }

  public unselectTile(): void {
    this._selected = null;
    this._selectedTile = null;
  }

  public moveSelectedTileGroups(dx: number, dy: number): void {
    for (const tg of this.allTileGroups()) {
      tg.moveIfSelected(dx, dy);
    }
  }

  public toggleSelectionIfHit(pos: Point): void {
    for (const tg of this.allTileGroupsReverse()) {
      if (tg.toggleSelectionIfHit(pos)) return;
    }
  }

  public toggleSelectionIfEnclosed(xMin: number, yMin: number, xMax: number, yMax: number): void {
    for (const tg of this.allTileGroups()) {
      const b = tg.calculateBounds();
      if (b && xMin <= b.xMin && yMin <= b.yMin && xMax >= b.xMax && yMax >= b.yMax) {
        tg.toggleSelection();
      }
    }
  }

  public unselectAll(): void {
    for (const tg of this.allTileGroups()) tg.deselect();
  }

  public checkMatch(): boolean {
    return this._selected ? this._selected.checkMatch(this) : false;
  }

  public releaseSelected(dropTargetBoxId: number | null = null): { matched: boolean; movedToDropBox: boolean } {
    if (!this._selected) {
      return { matched: false, movedToDropBox: false };
    }
    const matched = this.checkMatch();
    const movedToDropBox =
      !matched &&
      dropTargetBoxId !== null &&
      this.moveToBox(this._selected, dropTargetBoxId);
    this.unselectTile();
    return { matched, movedToDropBox };
  }

  public calculateBounds(): Bounds | null {
    let bounds: Bounds | null = null;
    for (const tg of this._tileGroups) {
      const b = tg.calculateBounds();
      if (!b) continue;
      if (!bounds) bounds = Bounds.fromBounds(b);
      else bounds.combineBounds(b);
    }
    for (const box of this._boxesOrdered) {
      box.recalculateBounds();
      const bb = box.calculateVisualBounds();
      if (Math.abs(bb.width) < 0.1 || Math.abs(bb.height) < 0.1) continue;
      if (!bounds) bounds = Bounds.fromBounds(bb);
      else bounds.combineBounds(bb);
    }
    return bounds;
  }

  public calculateBoundsTileGroups(): Bounds | null {
    let bounds: Bounds | null = null;
    for (const tg of this._tileGroups) {
      const b = tg.calculateBounds();
      if (!b) continue;
      if (!bounds) bounds = Bounds.fromBounds(b);
      else bounds.combineBounds(b);
    }
    return bounds;
  }

  public calculateBoundsBox(boxId: number): Bounds {
    const box = this._boxesOrdered[boxId - 1];
    if (!box || box.tileGroups.length === 0) return new Bounds(0, 0);
    box.recalculateBounds();
    return box.calculateVisualBounds();
  }

  public getBoxColor(boxId: number): Color {
    return this._boxesOrdered[boxId - 1]?.color ?? Settings.instance.getBoxColor(boxId);
  }

  public getBoxName(boxId: number): string {
    return this._boxesOrdered[boxId - 1]?.name ?? '';
  }

  public setBoxName(boxId: number, name: string): boolean {
    const box = this._boxesOrdered[boxId - 1];
    if (!box) return false;
    const cleaned = sanitizeBoxName(name);
    if (box.name === cleaned) return false;
    box.name = cleaned;
    return true;
  }

  public getBoxNames(): BoxNamesMap | undefined {
    const out: BoxNamesMap = {};
    let count = 0;
    for (const box of this._boxesOrdered) {
      if (box.name) {
        out[box.index] = box.name;
        count++;
      }
    }
    return count > 0 ? out : undefined;
  }

  public applyBoxNames(names?: BoxNamesMap): void {
    const cleaned = sanitizeBoxNames(names);
    for (const box of this._boxesOrdered) {
      box.name = cleaned?.[box.index] ?? '';
    }
  }

  public addBox(): Box | null {
    if (this._boxesOrdered.length >= MAX_BOX_COUNT) return null;
    const box = new Box(this._boxesOrdered.length + 1, this._boxUnitSize);
    this._boxesOrdered.push(box);
    this._boxes.push(box);
    this._zOrder.push(box);
    return box;
  }

  public removeBox(boxId: number): boolean {
    if (boxId <= DEFAULT_BOX_COUNT || boxId > this._boxesOrdered.length) return false;
    const box = this._boxesOrdered[boxId - 1];
    if (!box || box.tileGroups.length > 0) return false;

    this._boxesOrdered.splice(boxId - 1, 1);
    const bIdx = this._boxes.indexOf(box);
    if (bIdx >= 0) this._boxes.splice(bIdx, 1);
    const zIdx = this._zOrder.indexOf(box);
    if (zIdx >= 0) this._zOrder.splice(zIdx, 1);

    for (let i = 0; i < this._boxesOrdered.length; i++) {
      this._boxesOrdered[i].index = i + 1;
    }

    if (this._selectedBox === box) this._selectedBox = null;
    if (this.dropTargetBoxId === boxId) {
      this.dropTargetBoxId = null;
    } else if (this.dropTargetBoxId !== null && this.dropTargetBoxId > boxId) {
      this.dropTargetBoxId -= 1;
    }
    return true;
  }

  public getBoxCounts(): number[] {
    return this._boxesOrdered.map((b) => b.tileGroups.length);
  }

  public getTileGroupsCount(): number {
    return this._tileGroups.length;
  }

  public hint(): void {
    this.unselectAll();
    const groups = Array.from(this.allTileGroups());
    const count = groups.length;
    if (count === 0) return;
    const s = Math.floor(Math.random() * count);

    let tileGroup: TileGroup | null = null;
    let neighbor: Tile | null = null;

    for (let i = 0; i < count; i++) {
      tileGroup = groups[(i + s) % count];
      const candidates: Tile[] = [];
      for (const tile of tileGroup.tiles) {
        candidates.push(...tile.getUnconnectedNeighbors());
      }
      if (candidates.length > 0) {
        neighbor = candidates[Math.floor(Math.random() * candidates.length)];
        break;
      }
    }

    if (!tileGroup || !neighbor) return;
    tileGroup.toggleSelection();
    neighbor.tileGroup.toggleSelection();
  }

  public hitBoxBadge(pos: Point): number | null {
    for (let i = this._boxes.length - 1; i >= 0; i--) {
      if (this._boxes[i].hitBadge(pos)) return this._boxes[i].index;
    }
    return null;
  }

  public selectBox(pos: Point): Box | null {
    const hitBoxes: Box[] = [];
    for (let i = this._boxes.length - 1; i >= 0; i--) {
      if (this._boxes[i].hit(pos)) hitBoxes.push(this._boxes[i]);
    }
    if (hitBoxes.length === 0) return null;

    if (hitBoxes.length > 1) {
      const contains = (b1: Box, b2: Box) => {
        const r1 = b1.calculateBounds();
        const r2 = b2.calculateBounds();
        return r1.xMin < r2.xMin && r1.xMax > r2.xMax && r1.yMin < r2.yMin && r1.yMax > r2.yMax;
      };
      for (let i = 0; i < hitBoxes.length - 1; i++) {
        for (let j = i + 1; j < hitBoxes.length; ) {
          if (contains(hitBoxes[i], hitBoxes[j])) {
            hitBoxes.splice(i, 1);
            i--;
            break;
          } else if (contains(hitBoxes[j], hitBoxes[i])) {
            hitBoxes.splice(j, 1);
          } else {
            j++;
          }
        }
      }
    }

    this._selectedBox = hitBoxes[0];
    this.bringBoxToFront(this._selectedBox);
    return this._selectedBox;
  }

  public bringBoxToFront(box: Box): void {
    const idx = this._boxes.indexOf(box);
    if (idx >= 0) {
      this._boxes.splice(idx, 1);
      this._boxes.push(box);
    }
    const zIdx = this._zOrder.indexOf(box);
    if (zIdx >= 0) {
      this._zOrder.splice(zIdx, 1);
      this._zOrder.push(box);
    }
  }

  public unselectBox(): void {
    this._selectedBox = null;
  }

  public moveToBoxAt(pos: Point, b: number): boolean {
    if (this._boxesOrdered.length < b) return false;
    if (this._selected && this._selected.hit(pos)) {
      return this.moveToBox(this._selected, b);
    }
    const tile = this.hit(pos);
    if (!tile) return false;
    return this.moveToBox(tile.tileGroup, b);
  }

  public moveToBox(tileGroup: TileGroup, b: number): boolean {
    if (b < 0 || this._boxesOrdered.length < b) return false;
    if (b === 0) {
      if (tileGroup.isSelected) {
        return this.removeSelectedTilesFromBoxes();
      }
      if (tileGroup.box) {
        tileGroup.box.removeTileGroup(tileGroup);
        this._tileGroups.push(tileGroup);
        this._zOrder.push(tileGroup);
        return true;
      }
      return false;
    } else {
      if (tileGroup.isSelected) {
        return this.moveSelectedTilesToBox(b);
      } else {
        const box = this._boxesOrdered[b - 1];
        if (tileGroup.box !== box) {
          const wasEmpty = box.tileGroups.length === 0;
          this.removeTileGroup(tileGroup);
          box.addTileGroup(tileGroup);
          if (wasEmpty) this.bringBoxToFront(box);
          return true;
        }
        return false;
      }
    }
  }

  public removeTileGroup(tileGroup: TileGroup): void {
    const idx = this._tileGroups.indexOf(tileGroup);
    if (idx >= 0) this._tileGroups.splice(idx, 1);
    const zIdx = this._zOrder.indexOf(tileGroup);
    if (zIdx >= 0) this._zOrder.splice(zIdx, 1);
  }

  private bringToFront(tileGroup: TileGroup): void {
    if (!tileGroup.box) {
      const idx = this._tileGroups.indexOf(tileGroup);
      if (idx >= 0) {
        this._tileGroups.splice(idx, 1);
        this._tileGroups.push(tileGroup);
      }
      const zIdx = this._zOrder.indexOf(tileGroup);
      if (zIdx >= 0) {
        this._zOrder.splice(zIdx, 1);
        this._zOrder.push(tileGroup);
      }
    } else {
      tileGroup.box.bringToFront(this, tileGroup);
    }
  }

  public sendToBack(tileGroup: TileGroup): void {
    if (!tileGroup.box) {
      const idx = this._tileGroups.indexOf(tileGroup);
      if (idx >= 0) {
        this._tileGroups.splice(idx, 1);
        this._tileGroups.unshift(tileGroup);
      }
      const zIdx = this._zOrder.indexOf(tileGroup);
      if (zIdx >= 0) {
        this._zOrder.splice(zIdx, 1);
        this._zOrder.unshift(tileGroup);
      }
    } else {
      tileGroup.box.sendToBack(tileGroup);
    }
  }

  private *allTileGroups(): Generator<TileGroup> {
    for (const layer of this._zOrder) {
      if (layer instanceof Box) {
        for (const tg of layer.tileGroups) yield tg;
      } else {
        yield layer;
      }
    }
  }

  private *allTiles(): Generator<Tile> {
    for (const tg of this.allTileGroups()) {
      for (const t of tg.tiles) yield t;
    }
  }

  private *allTileGroupsReverse(): Generator<TileGroup> {
    for (let i = this._zOrder.length - 1; i >= 0; i--) {
      const layer = this._zOrder[i];
      if (layer instanceof Box) {
        for (let j = layer.tileGroups.length - 1; j >= 0; j--) {
          yield layer.tileGroups[j];
        }
      } else {
        yield layer;
      }
    }
  }

  public moveEdgeTilesToBox(boxIndex: number): boolean {
    const edgeGroups: TileGroup[] = [];
    for (const tg of this._tileGroups) {
      if (tg.tiles.length > 1) continue;
      const tile = tg.tiles[0];
      if (!tile.isBorderTile) continue;
      edgeGroups.push(tg);
    }
    if (edgeGroups.length === 0) return false;

    for (let i = 0; i < edgeGroups.length; i++) {
      const t1 = Math.floor(Math.random() * edgeGroups.length);
      const t2 = Math.floor(Math.random() * edgeGroups.length);
      const tmp = edgeGroups[t1];
      edgeGroups[t1] = edgeGroups[t2];
      edgeGroups[t2] = tmp;
    }

    const bounds = Bounds.fromBoundsList(this._tileGroups.map((tg) => tg.calculateClipBounds()));
    const fx = this.imageWidth / (bounds.width || 1);
    const fy = this.imageHeight / (bounds.height || 1);
    const box = this._boxesOrdered[boxIndex - 1];

    let moved = false;
    for (const eg of edgeGroups) {
      if (box.tileGroups.length === 0) {
        const eb = eg.calculateClipBounds();
        if (eb) {
          if (fx > fy) eg.move(bounds.xMax - eb.xMin, bounds.yMin - eb.yMin);
          else eg.move(bounds.xMin - eb.xMin, bounds.yMax - eb.yMin);
        }
      }
      eg.deselect();
      if (this.moveToBox(eg, boxIndex)) moved = true;
    }
    return moved;
  }

  public unrotateTiles(): boolean {
    let changed = false;
    for (const tg of this._tileGroups) {
      if (tg.unrotate()) changed = true;
    }
    for (const box of this._boxesOrdered) {
      let boxChanged = false;
      for (const tg of box.tileGroups) {
        if (tg.unrotate()) boxChanged = true;
      }
      if (boxChanged) {
        changed = true;
        box.recalculateBounds();
      }
    }
    return changed;
  }

  public captureState(): JigsawStateSnapshot {
    const groups: JigsawGroupSnapshot[] = [];
    const looseGroupIndex = new Map<TileGroup, number>();
    const captureGroup = (tg: TileGroup, boxIndex: number) => {
      const tiles = tg.tiles;
      const count = tiles.length;
      if (count === 0) return;
      if (boxIndex === 0) looseGroupIndex.set(tg, groups.length);
      const connections = tiles.map((t) => t.getConnectionState());
      const m = tiles[0].matrix;
      groups.push({
        tiles: [...tiles],
        connections,
        boxIndex,
        m11: m.m11,
        m12: m.m12,
        m21: m.m21,
        m22: m.m22,
        dx: m.dx,
        dy: m.dy,
      });
    };

    for (const tg of this._tileGroups) captureGroup(tg, 0);
    for (const box of this._boxesOrdered) {
      for (const tg of box.tileGroups) captureGroup(tg, box.index);
    }

    const layerOrder: number[] = [];
    for (const layer of this._zOrder) {
      if (layer instanceof Box) {
        layerOrder.push(-layer.index);
      } else {
        const idx = looseGroupIndex.get(layer);
        if (idx !== undefined) layerOrder.push(idx);
      }
    }

    return {
      groups,
      boxOrder: this._boxes.map((b) => b.index),
      layerOrder,
    };
  }

  public restoreState(snapshot: JigsawStateSnapshot): void {
    this._selected = null;
    this._selectedTile = null;
    this._selectedBox = null;

    for (const tg of this.allTileGroups()) {
      tg.dispose();
    }

    let maxBoxIdx = 0;
    for (const gs of snapshot.groups) {
      if (gs.boxIndex > maxBoxIdx) maxBoxIdx = gs.boxIndex;
    }
    for (const boxIdx of snapshot.boxOrder) {
      if (boxIdx > maxBoxIdx) maxBoxIdx = boxIdx;
    }
    if (snapshot.layerOrder) {
      for (const entry of snapshot.layerOrder) {
        if (entry < 0 && -entry > maxBoxIdx) maxBoxIdx = -entry;
      }
    }
    while (this._boxesOrdered.length < maxBoxIdx && this.addBox()) {
      // expand boxes to fit snapshot indices
    }

    this._tileGroups.length = 0;
    this._boxes.length = 0;
    this._zOrder.length = 0;
    for (const box of this._boxesOrdered) {
      box.tileGroups.length = 0;
    }

    const restoredGroups: TileGroup[] = new Array(snapshot.groups.length);
    for (let gi = 0; gi < snapshot.groups.length; gi++) {
      const gs = snapshot.groups[gi];
      const tg = new TileGroup();
      for (let i = 0; i < gs.tiles.length; i++) {
        const tile = gs.tiles[i];
        tile.setConnectionState(gs.connections[i]);
        tile.tileGroup = null as unknown as TileGroup;
        tg.addTile(tile);
      }
      if (gs.tiles.length > 0) {
        gs.tiles[0].setMatrixValues(gs.m11, gs.m12, gs.m21, gs.m22, gs.dx, gs.dy);
        tg.syncTileMatrices();
      }
      restoredGroups[gi] = tg;
      if (gs.boxIndex === 0) {
        tg.box = null;
      } else {
        const box = this._boxesOrdered[gs.boxIndex - 1];
        tg.box = box;
        box.tileGroups.push(tg);
      }
    }

    const seen = new Set<JigsawLayer>();
    if (snapshot.layerOrder) {
      for (const entry of snapshot.layerOrder) {
        if (entry < 0) {
          const box = this._boxesOrdered[-entry - 1];
          if (box && !seen.has(box)) {
            seen.add(box);
            this._boxes.push(box);
            this._zOrder.push(box);
          }
        } else {
          const tg = restoredGroups[entry];
          if (tg && !tg.box && !seen.has(tg)) {
            seen.add(tg);
            this._tileGroups.push(tg);
            this._zOrder.push(tg);
          }
        }
      }
    }
    for (const tg of restoredGroups) {
      if (!tg.box && !seen.has(tg)) {
        seen.add(tg);
        this._tileGroups.push(tg);
        this._zOrder.push(tg);
      }
    }
    for (const boxIdx of snapshot.boxOrder) {
      const box = this._boxesOrdered[boxIdx - 1];
      if (box && !seen.has(box)) {
        seen.add(box);
        this._boxes.push(box);
        this._zOrder.push(box);
      }
    }
    for (const box of this._boxesOrdered) {
      if (!seen.has(box)) {
        seen.add(box);
        this._boxes.push(box);
        this._zOrder.push(box);
      }
      box.recalculateBounds();
    }

    this._tileGroupsLeft = snapshot.groups.length;
    this.onTileGroupsLeftChanged?.(this._tileGroupsLeft);
  }

  private removeSelectedTilesFromBoxes(): boolean {
    const selected: TileGroup[] = [];
    for (const tg of this.allTileGroups()) {
      if (tg.isSelected && tg.box) selected.push(tg);
    }
    for (const tg of selected) {
      tg.deselect();
      tg.box!.removeTileGroup(tg);
      this._tileGroups.push(tg);
      this._zOrder.push(tg);
    }
    return selected.length > 0;
  }

  private moveSelectedTilesToBox(boxIndex: number): boolean {
    const selected: TileGroup[] = [];
    for (const tg of this.allTileGroups()) {
      if (tg.isSelected) selected.push(tg);
    }
    for (let i = 0; i < selected.length; i++) {
      const t1 = Math.floor(Math.random() * selected.length);
      const t2 = Math.floor(Math.random() * selected.length);
      const tmp = selected[t1];
      selected[t1] = selected[t2];
      selected[t2] = tmp;
    }

    const bounds = this.calculateBounds() ?? new Bounds(0, 0, this.imageWidth, this.imageHeight);
    const fx = this.imageWidth / (bounds.width || 1);
    const fy = this.imageHeight / (bounds.height || 1);
    const box = this._boxesOrdered[boxIndex - 1];

    if (box.tileGroups.length > 0) {
      const inside: TileGroup[] = [];
      const outside: TileGroup[] = [];
      for (const sg of selected) {
        if (sg.box === box || box.containsTileGroup(sg)) inside.push(sg);
        else outside.push(sg);
      }
      selected.length = 0;
      selected.push(...inside, ...outside);
    }

    let moved = false;
    for (const sg of selected) {
      if (box.tileGroups.length === 0) {
        const sb = sg.calculateClipBounds();
        if (sb) {
          if (fx > fy) sg.move(bounds.xMax - sb.xMin + 100, bounds.yMin - sb.yMin);
          else sg.move(bounds.xMin - sb.xMin, bounds.yMax - sb.yMin + 100);
        }
      }
      sg.deselect();
      if (this.moveToBox(sg, boxIndex)) moved = true;
    }
    return moved;
  }

  public getTileGroupsLeft(): number {
    if (this._tileGroupsLeft === 0) {
      let count = 0;
      for (const _ of this.allTileGroups()) count++;
      this._tileGroupsLeft = count;
    }
    return this._tileGroupsLeft;
  }

  public decreaseTileGroupsLeft(): void {
    this._tileGroupsLeft = Math.max(1, this.getTileGroupsLeft() - 1);
    this.onTileGroupsLeftChanged?.(this._tileGroupsLeft);
  }

  public getSingleCompletedGroup(): TileGroup | null {
    let single: TileGroup | null = null;
    for (const tg of this.allTileGroups()) {
      if (single) return null;
      single = tg;
    }
    return single;
  }

  public resetWithSamePieces(moveToGrid = true, rotate = true, shuffle = true): void {
    const tiles = this.getAllTiles();
    if (tiles.length === 0) return;

    this._selected = null;
    this._selectedTile = null;
    this._selectedBox = null;
    this.dropTargetBoxId = null;

    for (const tg of this.allTileGroups()) {
      tg.dispose();
    }

    const prevNames = this.getBoxNames();

    this._tileGroups.length = 0;
    this._boxes.length = 0;
    this._boxesOrdered.length = 0;
    this._zOrder.length = 0;

    for (let i = 1; i <= DEFAULT_BOX_COUNT; i++) {
      const box = new Box(i, this._boxUnitSize);
      this._boxesOrdered.push(box);
      this._boxes.push(box);
    }
    this.applyBoxNames(prevNames);

    for (const tile of tiles) {
      if (tile.edges) {
        for (const e of tile.edges) e.connected = false;
      } else {
        tile.leftConnected = false;
        tile.rightConnected = false;
        tile.topConnected = false;
        tile.bottomConnected = false;
      }
      tile.setMatrixValues(1, 0, 0, 1, 0, 0);
      const group = new TileGroup();
      tile.tileGroup = null as unknown as TileGroup;
      group.addTile(tile);
      this._tileGroups.push(group);
    }

    this._zOrder.push(...this._tileGroups, ...this._boxes);

    const shuffleInPlace = <T>(arr: T[]): void => {
      for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        const tmp = arr[i];
        arr[i] = arr[j];
        arr[j] = tmp;
      }
    };

    if (tiles[0].isGraphTile) {
      const W = this.imageWidth || 1;
      const H = this.imageHeight || 1;
      const cellSize = Math.max(16, (this.width + this.height) / 2);
      const order = tiles.map((_, idx) => idx);
      if (shuffle) shuffleInPlace(order);

      if (rotate) {
        for (const tile of tiles) {
          const angle = (Math.floor(Math.random() * 32) * 360) / 32;
          tile.tileGroup.rotate(tile.portion.width / 2, tile.portion.height / 2, angle);
        }
      }

      if (moveToGrid) {
        const gridCols = Math.max(1, Math.ceil(Math.sqrt(tiles.length * (W / H))));
        let maxW = cellSize;
        let maxH = cellSize;
        for (const tile of tiles) {
          if (tile.portion.width > maxW) maxW = tile.portion.width;
          if (tile.portion.height > maxH) maxH = tile.portion.height;
        }
        const stepX = maxW + cellSize * 0.35;
        const stepY = maxH + cellSize * 0.35;
        for (let slot = 0; slot < order.length; slot++) {
          const idx = order[slot];
          const gx = slot % gridCols;
          const gy = Math.floor(slot / gridCols);
          tiles[idx].tileGroup.move(cellSize * 0.5 + gx * stepX, cellSize * 0.5 + gy * stepY);
        }
      } else {
        for (const tile of tiles) {
          tile.tileGroup.move(
            Math.floor(Math.random() * (W * 0.65)),
            Math.floor(Math.random() * (H * 0.65))
          );
        }
      }
    } else {
      const w = this.width;
      const h = this.height;
      const dw = Math.max(0, Math.trunc((tiles[0].tileWidth - w) / 2));
      const dh = Math.max(0, Math.trunc((tiles[0].tileHeight - h) / 2));
      const cols = Math.max(1, this.nx);
      const order: [number, number][] = [];
      for (let slot = 0; slot < tiles.length; slot++) {
        order.push([slot % cols, Math.floor(slot / cols)]);
      }
      if (shuffle) shuffleInPlace(order);

      if (rotate) {
        for (const tile of tiles) {
          const angle = (Math.floor(Math.random() * 32) * 360) / 32;
          tile.tileGroup.rotate(dw + w / 2, dh + h / 2, angle);
        }
      }

      if (moveToGrid) {
        const dx = w + 2 * dw + Math.trunc(w / 4);
        const dy = h + 2 * dh + Math.trunc(h / 4);
        for (let i = 0; i < tiles.length; i++) {
          const [gx, gy] = order[i];
          tiles[i].tileGroup.move(dw + dw + gx * dx, dh + dh + gy * dy);
        }
      } else {
        const tilesOrder = [...tiles];
        if (shuffle) shuffleInPlace(tilesOrder);
        for (const tile of tilesOrder) {
          tile.tileGroup.move(
            Math.floor(Math.random() * (this.imageWidth / 2)),
            Math.floor(Math.random() * (this.imageHeight / 2))
          );
        }
      }
    }

    this._tileGroupsLeft = this._tileGroups.length;
    this.onTileGroupsLeftChanged?.(this._tileGroupsLeft);
  }

  public serialize(): Uint8Array {
    return serializeJgw(this);
  }

  public static peekPictureName(buffer: ArrayBuffer): string | null {
    return peekJgwPictureName(buffer);
  }

  public static deserialize(
    filename: string,
    buffer: ArrayBuffer,
    image: PuzzleImageSource
  ): { jigsaw: Jigsaw; expectedPictureName: string } {
    const { data, expectedPictureName } = deserializeJgwData(filename, buffer, image);
    return {
      jigsaw: Jigsaw.fromInitData(data),
      expectedPictureName,
    };
  }

  public static async deserializeAsync(
    filename: string,
    buffer: ArrayBuffer,
    image: PuzzleImageSource,
    onProgress?: ProgressCallback
  ): Promise<{ jigsaw: Jigsaw; expectedPictureName: string }> {
    const { data, expectedPictureName } = await deserializeJgwDataAsync(filename, buffer, image, onProgress);
    return {
      jigsaw: Jigsaw.fromInitData(data),
      expectedPictureName,
    };
  }
}
