import { BinaryReader, BinaryWriter } from './BinaryIO';
import { Bounds } from './Bounds';
import { Box } from './Box';
import { Intersect } from './Intersect';
import { Settings } from './Settings';
import { Tile } from './Tile';
import { TileGroup } from './TileGroup';
import { TilePathMethod } from './TilePathMethod';
import { Color, Matrix2D, Point, Rect, rgba } from './types';
import { PrimitiveRenderer } from '../gl/PrimitiveRenderer';
import { BackgroundRenderer } from '../gl/BackgroundRenderer';
import { RenderContext } from '../gl/RenderContext';
import { Texture } from '../gl/Texture';

export interface JigsawGroupSnapshot {
  readonly tiles: readonly Tile[];
  /** 4-bit connection mask per tile: bit 0 = left, 1 = right, 2 = top, 3 = bottom */
  readonly connections: Uint8Array;
  /** 1..9 for box index, 0 for loose on table */
  readonly boxIndex: number;
  /** Canonical transform matrix of tiles[0] */
  readonly m11: number;
  readonly m12: number;
  readonly m21: number;
  readonly m22: number;
  readonly dx: number;
  readonly dy: number;
}

export interface JigsawStateSnapshot {
  readonly groups: readonly JigsawGroupSnapshot[];
  /** 1-based box indices in Z-order (bottom to top) */
  readonly boxOrder: readonly number[];
}

export class Jigsaw {
  public filename: string;
  public readonly pictureName: string;
  public readonly image: HTMLCanvasElement;

  private readonly _tileGroups: TileGroup[] = [];
  private readonly _boxes: Box[] = [];
  private readonly _boxesOrdered: Box[] = [];
  private _selectedBox: Box | null = null;
  public dropTargetBoxId: number | null = null;

  public readonly nx: number;
  public readonly ny: number;
  public readonly width: number;
  public readonly height: number;

  private readonly _matrix: Matrix2D;
  private _imageTexture: Texture | null = null;
  private _selected: TileGroup | null = null;
  private _selectedTile: Tile | null = null;
  private _tileGroupsLeft = 0;
  private readonly _batchTiles: Tile[] = [];
  private readonly _batchDepths: number[] = [];
  private readonly _batchSelectedGroups: TileGroup[] = [];
  private readonly _batchSelectedDepths: number[] = [];
  private readonly _liftedGroups = new Set<TileGroup>();
  private readonly _liftedGroupsArray: TileGroup[] = [];
  private readonly _emptyGroups: ReadonlySet<TileGroup> = new Set<TileGroup>();

  public onTileGroupsLeftChanged: ((left: number) => void) | null = null;

  public static createNew(
    name: string,
    image: HTMLCanvasElement,
    nx: number,
    ny: number,
    moveToGrid = true,
    rotate = true,
    shuffle = true
  ): Jigsaw {
    const method = TilePathMethod.current;
    const actualNy = ny <= 0 ? Math.max(1, Math.trunc((nx * image.height) / image.width)) : ny;
    const w = Math.trunc(image.width / nx);
    const h = Math.trunc(image.height / actualNy);
    const dw = Math.trunc((w / 2) * method.excess);
    const dh = Math.trunc((h / 2) * method.excess);

    const tiles: Tile[] = [];
    const tileGroups: TileGroup[] = [];

    for (let y = 0; y < actualNy; y++) {
      for (let x = 0; x < nx; x++) {
        const tile = new Tile();
        const group = new TileGroup();
        group.addTile(tile);
        tiles.push(tile);
        tileGroups.push(group);
      }
    }

    const order: [number, number][] = [];
    for (let y = 0; y < actualNy; y++) {
      for (let x = 0; x < nx; x++) {
        order.push([x, y]);
      }
    }

    if (shuffle) {
      for (let i = 0; i < tileGroups.length; i++) {
        const a = Math.floor(Math.random() * tileGroups.length);
        const b = Math.floor(Math.random() * tileGroups.length);
        const tmp = order[a];
        order[a] = order[b];
        order[b] = tmp;
      }
    }

    // Rotate
    for (let i = 0; i < tiles.length; i++) {
      if (rotate) {
        const angle = (Math.floor(Math.random() * 32) * 360) / 32;
        tiles[i].tileGroup.rotate(dw + w / 2, dh + h / 2, angle);
      }
    }

    // Position
    if (moveToGrid) {
      const dx = w + 2 * dw + Math.trunc(w / 4);
      const dy = h + 2 * dh + Math.trunc(h / 4);
      for (let i = 0; i < tiles.length; i++) {
        const [gx, gy] = order[i];
        tiles[i].tileGroup.move(dw + dw + gx * dx, dh + dh + gy * dy);
      }
    } else {
      const tilesOrder = [...tiles];
      if (shuffle) {
        for (let i = 0; i < tilesOrder.length; i++) {
          const a = Math.floor(Math.random() * tilesOrder.length);
          const b = Math.floor(Math.random() * tilesOrder.length);
          const tmp = tilesOrder[a];
          tilesOrder[a] = tilesOrder[b];
          tilesOrder[b] = tmp;
        }
      }
      for (const tile of tilesOrder) {
        tile.tileGroup.move(
          Math.floor(Math.random() * (image.width / 2)),
          Math.floor(Math.random() * (image.height / 2))
        );
      }
    }

    // Neighborhood
    for (let y = 0; y < actualNy; y++) {
      for (let x = 0; x < nx; x++) {
        const i = y * nx + x;
        const tile = tiles[i];
        if (x > 0) tile.left = tiles[i - 1];
        if (y > 0) tile.top = tiles[i - nx];
        if (x < nx - 1) tile.right = tiles[i + 1];
        if (y < actualNy - 1) tile.bottom = tiles[i + nx];
      }
    }

    // Vertices
    const sPoints: Point[][] = [];
    for (let sy = 0; sy <= actualNy; sy++) {
      const row: Point[] = [];
      for (let sx = 0; sx <= nx; sx++) {
        const vx = sx === 0 || sx === nx ? 0 : Math.trunc((Math.random() * method.variance * 2 - method.variance) * dw);
        const vy = sy === 0 || sy === actualNy ? 0 : Math.trunc((Math.random() * method.variance * 2 - method.variance) * dh);
        row.push({ x: vx, y: vy });
      }
      sPoints.push(row);
    }

    for (let y = 0; y < actualNy; y++) {
      for (let x = 0; x < nx; x++) {
        const tile = tiles[y * nx + x];
        const tl = sPoints[y][x];
        const bl = sPoints[y + 1][x];
        const tr = sPoints[y][x + 1];
        const br = sPoints[y + 1][x + 1];

        tile.topLeft = { x: dw + tl.x, y: dh + tl.y };
        tile.bottomLeft = { x: dw + bl.x, y: dh + bl.y + h };
        tile.bottomRight = { x: dw + br.x + w, y: dh + br.y + h };
        tile.topRight = { x: dw + tr.x + w, y: dh + tr.y };
      }
    }

    // Vertical paths
    for (let y = 0; y < actualNy; y++) {
      for (let x = 0; x < nx; x++) {
        const i = y * nx + x;
        const tile = tiles[i];

        if (x === nx - 1) {
          tile.rightPath = [tile.topRight, tile.bottomRight];
        } else {
          tile.rightPath = method.getPath(tile.topRight, tile.bottomRight, w, h, dw, dh, true);
        }

        if (x === 0) {
          tile.leftPath = [tile.bottomLeft, tile.topLeft];
        } else {
          const rp = tiles[i - 1].rightPath;
          tile.leftPath = new Array(rp.length);
          for (let t = 0; t < rp.length; t++) {
            const p = rp[rp.length - t - 1];
            tile.leftPath[t] = { x: p.x - w, y: p.y };
          }
        }
      }
    }

    // Horizontal paths
    for (let y = 0; y < actualNy; y++) {
      for (let x = 0; x < nx; x++) {
        const i = y * nx + x;
        const tile = tiles[i];

        if (y === actualNy - 1) {
          tile.bottomPath = [tile.bottomRight, tile.bottomLeft];
        } else {
          let bottomPath: Point[];
          let intersects = false;
          let guard = 0;
          do {
            guard++;
            bottomPath = method.getPath(tile.bottomRight, tile.bottomLeft, w, h, dw, dh, false);
            intersects = Intersect.pathsIntersect(bottomPath, tile.leftPath);
            if (!intersects) intersects = Intersect.pathsIntersect(bottomPath, tile.rightPath);
            if (!intersects) {
              const topPath: Point[] = new Array(bottomPath.length);
              for (let t = 0; t < bottomPath.length; t++) {
                const p = bottomPath[bottomPath.length - t - 1];
                topPath[t] = { x: p.x, y: p.y - h };
              }
              const bottomTile = tiles[i + nx];
              intersects = Intersect.pathsIntersect(topPath, bottomTile.leftPath);
              if (!intersects) intersects = Intersect.pathsIntersect(topPath, bottomTile.rightPath);
            }
          } while (intersects && guard < 50);
          tile.bottomPath = bottomPath;
        }

        if (y === 0) {
          tile.topPath = [tile.topLeft, tile.topRight];
        } else {
          const bp = tiles[i - nx].bottomPath;
          tile.topPath = new Array(bp.length);
          for (let t = 0; t < bp.length; t++) {
            const p = bp[bp.length - t - 1];
            tile.topPath[t] = { x: p.x, y: p.y - h };
          }
        }
      }
    }

    // Dimensions
    const tileW = w + 2 * dw;
    const tileH = h + 2 * dh;
    for (let y = 0; y < actualNy; y++) {
      for (let x = 0; x < nx; x++) {
        const tile = tiles[y * nx + x];
        const portion: Rect = { x: x * w, y: y * h, width: w, height: h };
        if (x > 0) { portion.x -= dw; portion.width += dw; }
        if (y > 0) { portion.y -= dh; portion.height += dh; }
        if (x < nx - 1) portion.width += dw;
        if (y < actualNy - 1) portion.height += dh;

        const destination: Rect = {
          x: x > 0 ? 0 : dw,
          y: y > 0 ? 0 : dh,
          width: portion.width,
          height: portion.height,
        };
        tile.setDimensions(tileW, tileH, portion, destination);
        tile.triangulate();
      }
    }

    const boxes: Box[] = [];
    const d = (w + h) / 2;
    for (let i = 1; i <= 9; i++) {
      boxes.push(new Box(i, d));
    }

    const baseName = name.replace(/\.[^.]+$/, '') + '.jgw';
    return new Jigsaw(baseName, name, nx, actualNy, w, h, new Matrix2D(), tileGroups, boxes, image);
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
    image: HTMLCanvasElement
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
    this.image = image;
  }

  public getImageTexture(gl: WebGL2RenderingContext): Texture {
    if (!this._imageTexture || this._imageTexture.gl !== gl) {
      this._imageTexture = new Texture(gl, this.image);
    }
    return this._imageTexture;
  }

  public dispose(): void {
    for (const tile of this.allTiles()) {
      tile.dispose();
    }
    if (this._imageTexture) {
      this._imageTexture.dispose();
      this._imageTexture = null;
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

  private drawGroupsDepthBatched(
    context: RenderContext,
    groups: TileGroup[],
    liftedGroups: ReadonlySet<TileGroup>,
    texture: Texture,
    drawCutLines: boolean,
    excludeBoxed: boolean
  ): void {
    const tiles = this._batchTiles;
    const depths = this._batchDepths;
    const selectedGroups = this._batchSelectedGroups;
    const selectedDepths = this._batchSelectedDepths;
    tiles.length = 0;
    depths.length = 0;
    selectedGroups.length = 0;
    selectedDepths.length = 0;

    const total = groups.length;
    const invTotal = total > 0 ? 1.8 / total : 0;

    for (let gi = 0; gi < total; gi++) {
      const tg = groups[gi];
      if ((excludeBoxed && tg.box) || liftedGroups.has(tg)) continue;
      const depth = 0.9 - gi * invTotal;
      let groupHasVisible = false;
      for (const tile of tg.tiles) {
        if (context.isVisible(tile.calculateBounds())) {
          tiles.push(tile);
          depths.push(depth);
          groupHasVisible = true;
        }
      }
      if (groupHasVisible && tg.isSelected) {
        selectedGroups.push(tg);
        selectedDepths.push(depth);
      }
    }

    const count = tiles.length;
    if (count === 0) return;

    const gl = context.gl;
    gl.clearDepth(1.0);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);

    // Pass 1: Opaque tile textures (front-to-back for Early-Z)
    Tile.beginTextureBatch(gl, texture);
    for (let i = count - 1; i >= 0; i--) {
      tiles[i].drawTextureOnly(context, texture, depths[i]);
    }

    // Pass 2: Semi-transparent die-cut bevels clipped by upper tiles' depth
    if (drawCutLines) {
      gl.depthMask(false);
      PrimitiveRenderer.beginDieCutBatch(gl, -0.7071, -0.7071);
      for (let i = 0; i < count; i++) {
        tiles[i].drawDieCutOnly(context, depths[i]);
      }
    }

    // Pass 3: Selection outlines clipped by upper tiles' depth
    if (selectedGroups.length > 0) {
      gl.depthMask(false);
      for (let i = 0; i < selectedGroups.length; i++) {
        selectedGroups[i].drawSelectionOutline(context, selectedDepths[i]);
      }
    }

    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(true);

    if (Settings.instance.drawBoundings) {
      for (let i = 0; i < count; i++) {
        tiles[i].drawBoundings(context);
      }
    }
  }

  public drawBackgroundLayer(
    context: RenderContext,
    showImage: boolean,
    showBoxBackground: boolean
  ): void {
    const gl = context.gl;
    BackgroundRenderer.drawSurface(
      gl,
      context.viewportWidth,
      context.viewportHeight,
      context.invViewMatrix ?? undefined
    );

    if (showImage) {
      const texture = this.getImageTexture(gl);
      const w = this.nx * this.width;
      const h = this.ny * this.height;
      const alpha = Settings.instance.backColor.a / 255;
      texture.draw(context, 0, 0, w, h, 0, w / this.image.width, 0, h / this.image.height, alpha);
    }

    // All box backgrounds (including boxes containing a lifted group) are drawn behind all tiles
    const heldGroup = Settings.instance.drawBoundings ? this._selected : null;
    for (const box of this._boxes) {
      box.drawBackground(context, showBoxBackground, heldGroup);
    }
  }

  public drawStaticForeground(
    context: RenderContext,
    drawCutLines: boolean,
    liftedGroups: Set<TileGroup>,
    clearTransparent = false
  ): void {
    const gl = context.gl;
    if (clearTransparent) {
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    const texture = this.getImageTexture(gl);

    // 1. Resting tile groups on table (2-pass depth-batched)
    this.drawGroupsDepthBatched(context, this._tileGroups, liftedGroups, texture, drawCutLines, true);

    // 2. Non-lifted boxes' borders and resting tiles (2-pass depth-batched per box)
    // Boxes holding a lifted group have their border & resting tiles drawn in drawDynamicOverlay,
    // because their frame follows the dragged piece.
    for (const box of this._boxes) {
      if (Jigsaw.boxHasLifted(box, liftedGroups)) continue;
      box.recalculateBounds();
      box.drawBorder(context, box === this._selectedBox, box.index === this.dropTargetBoxId);
      if (box.tileGroups.length > 0) {
        this.drawGroupsDepthBatched(context, box.tileGroups, liftedGroups, texture, drawCutLines, false);
      }
    }
  }

  private static boxHasLifted(box: Box, liftedGroups: ReadonlySet<TileGroup>): boolean {
    if (liftedGroups.size === 0) return false;
    for (const tg of box.tileGroups) {
      if (liftedGroups.has(tg)) return true;
    }
    return false;
  }

  private drawLiftedShadows(context: RenderContext, liftedGroups: ReadonlySet<TileGroup>): void {
    const gl = context.gl;
    const tileSize = (this.width + this.height) * 0.5;
    const viewScale = Math.max(Math.hypot(context.view[0], context.view[1]), 1e-4);
    const offsetX = Math.min(Math.max(tileSize * 0.045, 4 / viewScale), 12 / viewScale);
    const offsetY = Math.min(Math.max(tileSize * 0.065, 6 / viewScale), 16 / viewScale);
    const blurCssPx = Math.min(Math.max(tileSize * 0.075 * viewScale, 5), 16);

    if (PrimitiveRenderer.beginSoftShadowPass(gl, context.viewportWidth, context.viewportHeight)) {
      for (const g of liftedGroups) {
        for (const t of g.tiles) {
          if (context.isVisible(t.calculateBounds())) {
            t.drawShadowMaskBatched(context, offsetX, offsetY);
          }
        }
      }
      PrimitiveRenderer.endSoftShadowPass(
        gl,
        gl.drawingBufferWidth,
        gl.drawingBufferHeight,
        blurCssPx,
        rgba(0, 0, 0, 96)
      );
      return;
    }

    for (const g of liftedGroups) g.drawShadow(context);
  }

  public drawDynamicOverlay(
    context: RenderContext,
    drawCutLines: boolean,
    drawConnections: boolean,
    liftedGroups: Set<TileGroup>
  ): void {
    const gl = context.gl;
    const texture = this.getImageTexture(gl);

    // Boxes containing a lifted group: border and resting tiles (their background was already drawn in drawBackgroundLayer)
    if (liftedGroups.size > 0) {
      for (const box of this._boxes) {
        if (!Jigsaw.boxHasLifted(box, liftedGroups)) continue;
        box.drawBorder(context, box === this._selectedBox, box.index === this.dropTargetBoxId);
        this.drawGroupsDepthBatched(context, box.tileGroups, liftedGroups, texture, drawCutLines, false);
      }
    }

    // 3. Lifted groups on top
    if (liftedGroups.size > 0) {
      this.drawLiftedShadows(context, liftedGroups);
      if (liftedGroups.size === 1) {
        Tile.beginTextureBatch(gl, texture);
        for (const g of liftedGroups) {
          for (const t of g.tiles) {
            if (context.isVisible(t.calculateBounds())) t.drawTextureOnly(context, texture, 0);
          }
        }
        if (drawCutLines) {
          PrimitiveRenderer.beginDieCutBatch(gl, -0.7071, -0.7071);
          for (const g of liftedGroups) {
            for (const t of g.tiles) {
              if (context.isVisible(t.calculateBounds())) t.drawDieCutOnly(context, 0);
            }
          }
        }
        if (Settings.instance.drawBoundings) {
          for (const g of liftedGroups) {
            for (const t of g.tiles) {
              if (context.isVisible(t.calculateBounds())) t.drawBoundings(context);
            }
          }
        }
        for (const g of liftedGroups) {
          if (g.isSelected) g.drawSelectionOutline(context);
        }
      } else {
        const lifted = this._liftedGroupsArray;
        lifted.length = 0;
        for (const g of liftedGroups) lifted.push(g);
        this.drawGroupsDepthBatched(context, lifted, this._emptyGroups, texture, drawCutLines, false);
      }
    }

    if (drawConnections && this._selectedTile) {
      this._selectedTile.drawConnections(context);
      if (this._selectedTile.top) this._selectedTile.top.draw(context, texture, drawCutLines);
      if (this._selectedTile.right) this._selectedTile.right.draw(context, texture, drawCutLines);
      if (this._selectedTile.bottom) this._selectedTile.bottom.draw(context, texture, drawCutLines);
      if (this._selectedTile.left) this._selectedTile.left.draw(context, texture, drawCutLines);
      this._selectedTile.draw(context, texture, drawCutLines);
    }
  }

  public draw(
    context: RenderContext,
    showImage: boolean,
    drawCutLines: boolean,
    showBoxBackground: boolean,
    drawConnections: boolean
  ): void {
    const liftedGroups = this.getLiftedGroups();
    this.drawBackgroundLayer(context, showImage, showBoxBackground);
    this.drawStaticForeground(context, drawCutLines, liftedGroups, false);
    this.drawDynamicOverlay(context, drawCutLines, drawConnections, liftedGroups);
  }

  public get selected(): TileGroup | null { return this._selected; }
  public get selectedBox(): Box | null { return this._selectedBox; }

  public hit(pos: Point): Tile | null {
    for (let i = this._boxes.length - 1; i >= 0; i--) {
      const box = this._boxes[i];
      for (let j = box.tileGroups.length - 1; j >= 0; j--) {
        const tile = box.tileGroups[j].hit(pos);
        if (tile) return tile;
      }
    }
    for (let i = this._tileGroups.length - 1; i >= 0; i--) {
      const tile = this._tileGroups[i].hit(pos);
      if (tile) return tile;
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
    return this._boxesOrdered[boxId - 1].color;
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
        if (!tile.leftConnected && tile.left) candidates.push(tile.left);
        if (!tile.rightConnected && tile.right) candidates.push(tile.right);
        if (!tile.topConnected && tile.top) candidates.push(tile.top);
        if (!tile.bottomConnected && tile.bottom) candidates.push(tile.bottom);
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
        return true;
      }
      return false;
    } else {
      if (tileGroup.isSelected) {
        return this.moveSelectedTilesToBox(b);
      } else {
        const box = this._boxesOrdered[b - 1];
        if (tileGroup.box !== box) {
          this.removeTileGroup(tileGroup);
          box.addTileGroup(tileGroup);
          return true;
        }
        return false;
      }
    }
  }

  public removeTileGroup(tileGroup: TileGroup): void {
    const idx = this._tileGroups.indexOf(tileGroup);
    if (idx >= 0) this._tileGroups.splice(idx, 1);
  }

  private bringToFront(tileGroup: TileGroup): void {
    if (!tileGroup.box) {
      const idx = this._tileGroups.indexOf(tileGroup);
      if (idx >= 0) {
        this._tileGroups.splice(idx, 1);
        this._tileGroups.push(tileGroup);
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
    } else {
      tileGroup.box.sendToBack(tileGroup);
    }
  }

  private *allTileGroups(): Generator<TileGroup> {
    for (const tg of this._tileGroups) yield tg;
    for (const box of this._boxesOrdered) {
      for (const tg of box.tileGroups) yield tg;
    }
  }

  private *allTiles(): Generator<Tile> {
    for (const tg of this.allTileGroups()) {
      for (const t of tg.tiles) yield t;
    }
  }

  private *allTileGroupsReverse(): Generator<TileGroup> {
    for (let i = this._boxesOrdered.length - 1; i >= 0; i--) {
      const box = this._boxesOrdered[i];
      for (let j = box.tileGroups.length - 1; j >= 0; j--) {
        yield box.tileGroups[j];
      }
    }
    for (let i = this._tileGroups.length - 1; i >= 0; i--) {
      yield this._tileGroups[i];
    }
  }

  public moveEdgeTilesToBox(boxIndex: number): boolean {
    const edgeGroups: TileGroup[] = [];
    for (const tg of this._tileGroups) {
      if (tg.tiles.length > 1) continue;
      const tile = tg.tiles[0];
      if (tile.left && tile.right && tile.top && tile.bottom) continue;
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
    const fx = this.image.width / (bounds.width || 1);
    const fy = this.image.height / (bounds.height || 1);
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
    const captureGroup = (tg: TileGroup, boxIndex: number) => {
      const tiles = tg.tiles;
      const count = tiles.length;
      if (count === 0) return;
      const connections = new Uint8Array(count);
      for (let i = 0; i < count; i++) {
        const t = tiles[i];
        connections[i] =
          (t.leftConnected ? 1 : 0) |
          (t.rightConnected ? 2 : 0) |
          (t.topConnected ? 4 : 0) |
          (t.bottomConnected ? 8 : 0);
      }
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

    return {
      groups,
      boxOrder: this._boxes.map((b) => b.index),
    };
  }

  public restoreState(snapshot: JigsawStateSnapshot): void {
    this._selected = null;
    this._selectedTile = null;
    this._selectedBox = null;

    this._tileGroups.length = 0;
    for (const box of this._boxesOrdered) {
      box.tileGroups.length = 0;
    }

    for (const gs of snapshot.groups) {
      const tg = new TileGroup();
      for (let i = 0; i < gs.tiles.length; i++) {
        const tile = gs.tiles[i];
        const conn = gs.connections[i];
        tile.leftConnected = (conn & 1) !== 0;
        tile.rightConnected = (conn & 2) !== 0;
        tile.topConnected = (conn & 4) !== 0;
        tile.bottomConnected = (conn & 8) !== 0;
        tile.tileGroup = null as unknown as TileGroup;
        tg.addTile(tile);
      }
      if (gs.tiles.length > 0) {
        gs.tiles[0].setMatrixValues(gs.m11, gs.m12, gs.m21, gs.m22, gs.dx, gs.dy);
        tg.syncTileMatrices();
      }
      if (gs.boxIndex === 0) {
        tg.box = null;
        this._tileGroups.push(tg);
      } else {
        const box = this._boxesOrdered[gs.boxIndex - 1];
        tg.box = box;
        box.tileGroups.push(tg);
      }
    }

    this._boxes.length = 0;
    for (const boxIdx of snapshot.boxOrder) {
      const box = this._boxesOrdered[boxIdx - 1];
      if (box) this._boxes.push(box);
    }
    for (const box of this._boxesOrdered) {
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

    const bounds = this.calculateBounds() ?? new Bounds(0, 0, this.image.width, this.image.height);
    const fx = this.image.width / (bounds.width || 1);
    const fy = this.image.height / (bounds.height || 1);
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

  public serialize(): Uint8Array {
    const tileMap = new Map<Tile, { group: number; box: number }>();
    let groupIndex = 0;
    for (const tg of this._tileGroups) {
      for (const tile of tg.tiles) tileMap.set(tile, { group: groupIndex, box: -1 });
      groupIndex++;
    }
    let boxIndex = 0;
    for (const box of this._boxesOrdered) {
      for (const tg of box.tileGroups) {
        for (const tile of tg.tiles) tileMap.set(tile, { group: groupIndex, box: boxIndex });
        groupIndex++;
      }
      boxIndex++;
    }

    let topLeft = tileMap.keys().next().value as Tile;
    while (topLeft.top) topLeft = topLeft.top;
    while (topLeft.left) topLeft = topLeft.left;

    const estimatedBytes = Math.max(65536, this.nx * this.ny * 1024);
    const w = new BinaryWriter(estimatedBytes);
    w.writeString('Version');
    w.writeInt32(1);
    w.writeString(this.pictureName);
    w.writeInt32(this.nx);
    w.writeInt32(this.ny);
    w.writeInt32(this.width);
    w.writeInt32(this.height);

    w.writeFloat32(this._matrix.m11);
    w.writeFloat32(this._matrix.m12);
    w.writeFloat32(this._matrix.m21);
    w.writeFloat32(this._matrix.m22);
    w.writeFloat32(this._matrix.dx);
    w.writeFloat32(this._matrix.dy);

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

  public static peekPictureName(buffer: ArrayBuffer): string | null {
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

  public static deserialize(
    filename: string,
    buffer: ArrayBuffer,
    image: HTMLCanvasElement
  ): { jigsaw: Jigsaw; expectedPictureName: string } {
    const r = new BinaryReader(buffer);
    let version = 0;
    const versionString = r.readString();
    if (versionString === 'Version') {
      version = r.readInt32();
    }
    const pictureName = version === 0 ? versionString : r.readString();
    const nx = r.readInt32();
    const ny = r.readInt32();
    const width = r.readInt32();
    const height = r.readInt32();
    if (version === 0) {
      r.readByte(); r.readByte(); r.readByte();
    }

    const groups = new Map<number, TileGroup>();
    const boxes = new Map<number, Box>();
    const d = (width + height) / 2;
    for (let i = 0; i < 9; i++) boxes.set(i, new Box(i + 1, d));

    const m11 = r.readFloat32();
    const m12 = r.readFloat32();
    const m21 = r.readFloat32();
    const m22 = r.readFloat32();
    const dx = r.readFloat32();
    const dy = r.readFloat32();
    const matrix = new Matrix2D(m11, m12, m21, m22, dx, dy);

    const tiles: Tile[] = [];
    for (let i = 0; i < nx * ny; i++) {
      tiles.push(Tile.deserialize(r, groups, boxes, () => new TileGroup()));
    }

    for (let t = 0; t < tiles.length; t++) {
      const tile = tiles[t];
      if (t >= nx) tile.top = tiles[t - nx];
      if (t < tiles.length - nx) tile.bottom = tiles[t + nx];
      if (t % nx !== 0) tile.left = tiles[t - 1];
      if (t % nx !== nx - 1) tile.right = tiles[t + 1];
      tile.triangulate();
    }

    const groupList: TileGroup[] = [];
    for (const g of groups.values()) {
      g.syncTileMatrices();
      if (!g.box) groupList.push(g);
    }
    const boxList = Array.from(boxes.values());

    return {
      jigsaw: new Jigsaw(filename, pictureName, nx, ny, width, height, matrix, groupList, boxList, image),
      expectedPictureName: pictureName,
    };
  }
}

export function resizeImageIfTooBig(img: HTMLImageElement, maxTextureSize: number): HTMLCanvasElement {
  let w = img.naturalWidth || img.width;
  let h = img.naturalHeight || img.height;
  if (w > maxTextureSize || h > maxTextureSize) {
    const f = Math.min(maxTextureSize / w, maxTextureSize / h);
    w = Math.max(1, Math.floor(w * f));
    h = Math.max(1, Math.floor(h * f));
  }
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(img, 0, 0, w, h);
  return canvas;
}
