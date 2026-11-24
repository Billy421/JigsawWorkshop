import { Bounds } from './Bounds';
import { Settings } from './Settings';
import { Sound } from './Sound';
import { Tile } from './Tile';
import { Matrix2D, Point } from './types';
import { PrimitiveRenderer } from '../gl/PrimitiveRenderer';
import { RenderContext } from '../gl/RenderContext';
import { Texture } from '../gl/Texture';
import type { Box } from './Box';
import type { Jigsaw } from './Jigsaw';

export class TileGroup {
  public readonly tiles: Tile[] = [];
  private _selected = false;
  public box: Box | null = null;

  public addTile(tile: Tile): void {
    if (tile.tileGroup) {
      tile.tileGroup.removeTile(tile);
    }
    this.tiles.push(tile);
    tile.tileGroup = this;
  }

  private removeTile(tile: Tile): void {
    const idx = this.tiles.indexOf(tile);
    if (idx >= 0) this.tiles.splice(idx, 1);
  }

  public get isSelected(): boolean {
    return this._selected;
  }

  public contains(tile: Tile): boolean {
    return this.tiles.includes(tile);
  }

  public draw(context: RenderContext, texture: Texture, drawCutLines: boolean, isLifted = false): void {
    const count = this.tiles.length;
    if (count === 0) return;

    if (count === 1) {
      const tile = this.tiles[0];
      if (!context.isVisible(tile.calculateBounds())) return;
      if (isLifted) tile.drawShadow(context);
      tile.draw(context, texture, drawCutLines);
      if (this._selected) tile.drawSelectionOutline(context);
      return;
    }

    let anyVisible = false;
    for (let i = 0; i < count; i++) {
      if (context.isVisible(this.tiles[i].calculateBounds())) {
        anyVisible = true;
        break;
      }
    }
    if (!anyVisible) return;

    const gl = context.gl;
    if (isLifted) this.drawShadow(context);

    Tile.beginTextureBatch(gl, texture);
    for (const tile of this.tiles) {
      if (context.isVisible(tile.calculateBounds())) tile.drawTextureOnly(context, texture);
    }

    if (drawCutLines) {
      PrimitiveRenderer.beginDieCutBatch(gl, -0.7071, -0.7071);
      for (const tile of this.tiles) {
        if (context.isVisible(tile.calculateBounds())) tile.drawDieCutOnly(context);
      }
    }

    if (Settings.instance.drawBoundings) {
      for (const tile of this.tiles) {
        if (context.isVisible(tile.calculateBounds())) tile.drawBoundings(context);
      }
    }

    if (this._selected) this.drawSelectionOutline(context);
  }

  public drawShadow(context: RenderContext): void {
    let begun = false;
    for (const tile of this.tiles) {
      if (!context.isVisible(tile.calculateBounds())) continue;
      if (!begun) {
        PrimitiveRenderer.beginColorBatch(context.gl);
        begun = true;
      }
      tile.drawShadowBatched(context);
    }
  }

  public drawSelectionOutline(context: RenderContext): void {
    let begun = false;
    for (const tile of this.tiles) {
      if (!context.isVisible(tile.calculateBounds())) continue;
      if (!begun) {
        PrimitiveRenderer.beginVertexColorBatch(context.gl);
        begun = true;
      }
      tile.drawSelectionOutlineBatched(context);
    }
  }

  public move(dx: number, dy: number): void {
    for (const tile of this.tiles) {
      tile.move(dx, dy);
    }
  }

  public rotate(x: number, y: number, angleDeg: number): void {
    const m = new Matrix2D();
    m.translate(x, y);
    m.rotate(angleDeg);
    m.translate(-x, -y);

    for (const tile of this.tiles) {
      tile.rotate(m);
    }
  }

  public unrotate(): void {
    if (this.tiles.length === 0) return;
    let firstTile = this.tiles[0];
    while (firstTile.leftConnected || firstTile.topConnected) {
      if (firstTile.topConnected && firstTile.top) firstTile = firstTile.top;
      else if (firstTile.leftConnected && firstTile.left) firstTile = firstTile.left;
      else break;
    }

    const rotation = Math.atan2(firstTile.matrix.m12, firstTile.matrix.m11);
    const bc = firstTile.boundingCircle;
    const center = bc ? firstTile.matrix.transformPoint(bc.m) : { x: 0, y: 0 };

    const m = new Matrix2D();
    m.translate(center.x, center.y);
    m.rotate((-rotation * 180) / Math.PI);
    m.translate(-center.x, -center.y);

    for (const tile of this.tiles) {
      tile.rotate(m);
    }
  }

  public toggleSelection(): void {
    this._selected = !this._selected;
  }

  public toggleSelectionIfHit(pos: Point): boolean {
    if (!this.hit(pos)) return false;
    this.toggleSelection();
    return true;
  }

  public hit(pos: Point): Tile | null {
    for (const tile of this.tiles) {
      if (tile.hit(pos)) return tile;
    }
    return null;
  }

  public deselect(): void {
    this._selected = false;
  }

  public moveIfSelected(dx: number, dy: number): void {
    if (!this._selected) return;
    this.move(dx, dy);
  }

  public calculateBounds(): Bounds | null {
    let bounds: Bounds | null = null;
    for (const tile of this.tiles) {
      const tb = tile.calculateBounds();
      if (!bounds) bounds = Bounds.fromBounds(tb);
      else bounds.combineBounds(tb);
    }
    return bounds;
  }

  public calculateClipBounds(): Bounds | null {
    let bounds: Bounds | null = null;
    for (const tile of this.tiles) {
      const tb = tile.calculateClipBounds();
      if (!bounds) bounds = Bounds.fromBounds(tb);
      else bounds.combineBounds(tb);
    }
    return bounds;
  }

  public calculateGridBounds(): Bounds | null {
    let bounds: Bounds | null = null;
    for (const tile of this.tiles) {
      const tb = tile.calculateGridBounds();
      if (!bounds) bounds = Bounds.fromBounds(tb);
      else bounds.combineBounds(tb);
    }
    return bounds;
  }

  public checkMatch(jigsaw: Jigsaw): void {
    const d = ((jigsaw.width + jigsaw.height) / 2) * 0.6;
    for (const tile of this.tiles) {
      const tilePoints = tile.getCornerPoints();

      if (!tile.leftConnected && this.checkMatchSide(jigsaw, tile, tilePoints, tile.left, 0, 3, 1, 2, d)) return;
      if (!tile.topConnected && this.checkMatchSide(jigsaw, tile, tilePoints, tile.top, 1, 0, 2, 3, d)) return;
      if (!tile.rightConnected && this.checkMatchSide(jigsaw, tile, tilePoints, tile.right, 2, 1, 3, 0, d)) return;
      if (!tile.bottomConnected && this.checkMatchSide(jigsaw, tile, tilePoints, tile.bottom, 3, 2, 0, 1, d)) return;
    }
  }

  private checkMatchSide(
    jigsaw: Jigsaw,
    tile: Tile,
    tilePoints: Point[],
    tile2: Tile | null,
    tp1: number,
    tp2: number,
    t2p1: number,
    t2p2: number,
    d: number
  ): boolean {
    if (!tile2) return false;
    const tile2Points = tile2.getCornerPoints();

    const d1 = Math.hypot(tilePoints[tp1].x - tile2Points[t2p1].x, tilePoints[tp1].y - tile2Points[t2p1].y);
    const d2 = Math.hypot(tilePoints[tp2].x - tile2Points[t2p2].x, tilePoints[tp2].y - tile2Points[t2p2].y);
    if (d1 >= d || d2 >= d) return false;

    Sound.click();

    const dx = tile2Points[t2p1].x - tilePoints[tp1].x;
    const dy = tile2Points[t2p1].y - tilePoints[tp1].y;
    tile.tileGroup.move(dx, dy);

    const v1x = tilePoints[tp1].x - tilePoints[tp2].x;
    const v1y = tilePoints[tp1].y - tilePoints[tp2].y;
    const v2x = tile2Points[t2p1].x - tile2Points[t2p2].x;
    const v2y = tile2Points[t2p1].y - tile2Points[t2p2].y;
    const angle = Math.atan2(v1y, v1x) - Math.atan2(v2y, v2x);
    tile.tileGroup.rotate(tile2Points[t2p1].x, tile2Points[t2p1].y, (-angle * 180) / Math.PI);

    for (const tile1 of this.tiles) {
      if (tile1.left && tile2.tileGroup.contains(tile1.left)) {
        tile1.left.rightConnected = true;
        tile1.leftConnected = true;
      }
      if (tile1.right && tile2.tileGroup.contains(tile1.right)) {
        tile1.right.leftConnected = true;
        tile1.rightConnected = true;
      }
      if (tile1.top && tile2.tileGroup.contains(tile1.top)) {
        tile1.top.bottomConnected = true;
        tile1.topConnected = true;
      }
      if (tile1.bottom && tile2.tileGroup.contains(tile1.bottom)) {
        tile1.bottom.topConnected = true;
        tile1.bottomConnected = true;
      }
    }

    jigsaw.decreaseTileGroupsLeft();

    if (this.box) this.box.removeTileGroup(this);
    if (tile2.tileGroup.box) tile2.tileGroup.box.removeTileGroup(this);

    jigsaw.removeTileGroup(this);

    const tilesCopy = [...this.tiles];
    for (const tile1 of tilesCopy) {
      tile1.tileGroup = null as unknown as TileGroup;
      tile2.tileGroup.addTile(tile1);
    }

    jigsaw.sendToBack(tile2.tileGroup);
    return true;
  }
}
