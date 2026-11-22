import { Bounds } from './Bounds';
import { MaxRectsPacker } from './MaxRectsPacker';
import { Settings } from './Settings';
import { Color, Point, rgba } from './types';
import { PrimitiveRenderer } from '../gl/PrimitiveRenderer';
import { RenderContext } from '../gl/RenderContext';
import type { Jigsaw } from './Jigsaw';
import type { TileGroup } from './TileGroup';

export class Box {
  public readonly tileGroups: TileGroup[] = [];
  public readonly index: number;
  private readonly _d: number;
  private _bounds: Bounds = new Bounds(0, 0);
  private readonly _positionsForDrawDebug: Bounds[] = [];

  private static _numbersGl: WebGL2RenderingContext | null = null;
  private static _numbersTexture: WebGLTexture | null = null;

  constructor(index: number, d: number) {
    this.index = index;
    this._d = d;
  }

  public get color(): Color {
    return Settings.instance.getBoxColor(this.index);
  }

  public addTileGroup(tileGroup: TileGroup): void {
    if (tileGroup.box === this) return;
    this._positionsForDrawDebug.length = 0;

    if (tileGroup.box) tileGroup.box.removeTileGroup(tileGroup);

    if (tileGroup.tiles.length === 0) {
      tileGroup.box = this;
      this.tileGroups.push(tileGroup);
      return;
    }

    if (this.tileGroups.length === 0) {
      tileGroup.box = this;
      this.tileGroups.push(tileGroup);
      this.recalculateBounds();
      return;
    }

    const bounds = tileGroup.calculateBounds();
    let collides = false;
    if (bounds) {
      for (const other of this.tileGroups) {
        const ob = other.calculateBounds();
        if (ob && bounds.intersectsWith(ob)) {
          collides = true;
          break;
        }
      }
    }

    if (bounds && this._bounds.containsBounds(bounds) && !collides) {
      tileGroup.box = this;
      this.tileGroups.push(tileGroup);
      return;
    }

    const gridBounds = tileGroup.calculateGridBounds();
    if (gridBounds) {
      const newPos = this.getPos(tileGroup, this._d / 2);
      tileGroup.move(newPos.x - gridBounds.xMin, newPos.y - gridBounds.yMin);
    }

    tileGroup.box = this;
    this.tileGroups.push(tileGroup);
    this.recalculateBounds();
  }

  private getPos(tileGroup: TileGroup, margin: number): Point {
    const allObstacles: Bounds[] = [];
    let contentBounds: Bounds | null = null;

    for (const boxGroup of this.tileGroups) {
      const gb = boxGroup.calculateGridBounds();
      if (!gb) continue;
      if (!contentBounds) contentBounds = Bounds.fromBounds(gb);
      else contentBounds.combineBounds(gb);

      for (const tile of boxGroup.tiles) {
        const tb = tile.calculateGridBounds();
        allObstacles.push(new Bounds(tb.xMin - margin, tb.yMin - margin, tb.xMax + margin, tb.yMax + margin));
      }
    }

    const tileGroupBounds = tileGroup.calculateGridBounds()!;
    const targetTileBounds = tileGroup.tiles.map((t) => t.calculateGridBounds());
    const debugList = Settings.instance.drawBoundings ? this._positionsForDrawDebug : null;

    return MaxRectsPacker.findPosition(tileGroupBounds, allObstacles, margin, targetTileBounds, debugList, contentBounds);
  }

  public removeTileGroup(tileGroup: TileGroup): void {
    const idx = this.tileGroups.indexOf(tileGroup);
    if (idx >= 0) this.tileGroups.splice(idx, 1);
    tileGroup.box = null;
    this.recalculateBounds();
  }

  private static ensureNumbersTexture(gl: WebGL2RenderingContext): WebGLTexture {
    if (Box._numbersGl === gl && Box._numbersTexture) return Box._numbersTexture;
    Box._numbersGl = gl;

    const cellSize = 128;
    const count = 9;
    const canvas = document.createElement('canvas');
    canvas.width = cellSize * count;
    canvas.height = cellSize;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 84px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let i = 0; i < count; i++) {
      ctx.fillText(String(i + 1), i * cellSize + cellSize / 2, cellSize / 2 + 4);
    }

    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindTexture(gl.TEXTURE_2D, null);

    Box._numbersTexture = tex;
    return tex;
  }

  public drawBackground(context: RenderContext, showBoxBackground: boolean): void {
    if (this.tileGroups.length === 0) return;
    this.recalculateBounds();

    if (showBoxBackground) {
      PrimitiveRenderer.fillRectangle(
        context.gl,
        context.viewProjection,
        this.color,
        this._bounds.xMin,
        this._bounds.yMin,
        this._bounds.width,
        this._bounds.height
      );
    }

    if (Settings.instance.drawBoundings) {
      for (const pos of this._positionsForDrawDebug) {
        PrimitiveRenderer.fillRectangle(
          context.gl,
          context.viewProjection,
          this.color,
          pos.xMin,
          pos.yMin,
          pos.width,
          pos.height
        );
      }
    }
  }

  public drawBorder(context: RenderContext): void {
    if (this.tileGroups.length === 0) return;

    const size = this._d / 75;
    const borderThickness = Math.max(5.0, size * 3.0);
    const borderColor = rgba(this.color.r, this.color.g, this.color.b, 255);

    PrimitiveRenderer.drawThickRectangle(
      context.gl,
      context.viewProjection,
      borderColor,
      this._bounds.xMin,
      this._bounds.yMin,
      this._bounds.width,
      this._bounds.height,
      borderThickness
    );

    if (this.index >= 1 && this.index <= 9) {
      const tex = Box.ensureNumbersTexture(context.gl);
      const numX = this._bounds.xMin + size * 4;
      const numY = this._bounds.yMin + size * 4;
      const numSize = size * 23;
      const uMin = (this.index - 1) / 9;
      const uMax = this.index / 9;

      PrimitiveRenderer.drawTexture(
        context.gl,
        context.viewProjection,
        tex,
        numX,
        numY,
        numSize,
        numSize,
        uMin,
        uMax,
        0,
        1,
        borderColor
      );
    }
  }

  public hit(pos: Point): boolean {
    return this.tileGroups.length > 0 && this._bounds.containsPoint(pos);
  }

  public move(dx: number, dy: number): void {
    if (this.tileGroups.length > 0) {
      for (const tg of this.tileGroups) tg.move(dx, dy);
    } else {
      this._bounds.move(dx, dy);
    }
  }

  public calculateBounds(): Bounds {
    return this._bounds;
  }

  public recalculateBounds(): void {
    if (this.tileGroups.length === 0) {
      this._bounds = new Bounds(0, 0);
    } else {
      this._bounds = Bounds.fromBoundsList(this.tileGroups.map((tg) => tg.calculateClipBounds()));
      this._bounds.addMargin(this._d / 5);
    }
  }

  public bringToFront(jigsaw: Jigsaw, tileGroup: TileGroup): void {
    const idx = this.tileGroups.indexOf(tileGroup);
    if (idx >= 0) {
      this.tileGroups.splice(idx, 1);
      this.tileGroups.push(tileGroup);
    }
    jigsaw.bringBoxToFront(this);
  }

  public sendToBack(tileGroup: TileGroup): void {
    const idx = this.tileGroups.indexOf(tileGroup);
    if (idx >= 0) {
      this.tileGroups.splice(idx, 1);
      this.tileGroups.unshift(tileGroup);
    }
  }
}
