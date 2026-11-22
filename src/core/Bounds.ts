import { Point } from './types';

export class Bounds {
  private _xMin: number;
  private _yMin: number;
  private _xMax: number;
  private _yMax: number;

  constructor(xMin: number, yMin: number, xMax = xMin, yMax = yMin) {
    this._xMin = xMin;
    this._yMin = yMin;
    this._xMax = xMax;
    this._yMax = yMax;
  }

  public static fromPoint(p: Point): Bounds {
    return new Bounds(p.x, p.y, p.x, p.y);
  }

  public static fromPoints(points: Iterable<Point>): Bounds {
    let first = true;
    let xMin = 0, yMin = 0, xMax = 0, yMax = 0;
    for (const p of points) {
      if (first) {
        xMin = xMax = p.x;
        yMin = yMax = p.y;
        first = false;
      } else {
        if (p.x < xMin) xMin = p.x;
        if (p.x > xMax) xMax = p.x;
        if (p.y < yMin) yMin = p.y;
        if (p.y > yMax) yMax = p.y;
      }
    }
    return new Bounds(xMin, yMin, xMax, yMax);
  }

  public static fromBounds(other: Bounds | null): Bounds {
    if (!other) return new Bounds(0, 0, 0, 0);
    return new Bounds(other.xMin, other.yMin, other.xMax, other.yMax);
  }

  public static fromBoundsList(list: Iterable<Bounds | null>): Bounds {
    let first = true;
    let b = new Bounds(0, 0, 0, 0);
    for (const item of list) {
      if (!item) continue;
      if (first) {
        b = Bounds.fromBounds(item);
        first = false;
      } else {
        b.combineBounds(item);
      }
    }
    return b;
  }

  public get xMin(): number { return this._xMin; }
  public get yMin(): number { return this._yMin; }
  public get xMax(): number { return this._xMax; }
  public get yMax(): number { return this._yMax; }
  public get width(): number { return this._xMax - this._xMin; }
  public get height(): number { return this._yMax - this._yMin; }
  public get min(): Point { return { x: this._xMin, y: this._yMin }; }
  public get max(): Point { return { x: this._xMax, y: this._yMax }; }

  public combine(x: number, y: number): void {
    if (x < this._xMin) this._xMin = x;
    if (x > this._xMax) this._xMax = x;
    if (y < this._yMin) this._yMin = y;
    if (y > this._yMax) this._yMax = y;
  }

  public combinePoint(p: Point): void {
    this.combine(p.x, p.y);
  }

  public combineBounds(other: Bounds | null): void {
    if (!other) return;
    if (other.xMin < this._xMin) this._xMin = other.xMin;
    if (other.xMax > this._xMax) this._xMax = other.xMax;
    if (other.yMin < this._yMin) this._yMin = other.yMin;
    if (other.yMax > this._yMax) this._yMax = other.yMax;
  }

  public containsPoint(p: Point): boolean {
    return p.x >= this._xMin && p.x <= this._xMax && p.y >= this._yMin && p.y <= this._yMax;
  }

  public containsBounds(other: Bounds | null): boolean {
    if (!other) return true;
    return (
      other.xMin >= this._xMin &&
      other.xMax <= this._xMax &&
      other.yMin >= this._yMin &&
      other.yMax <= this._yMax
    );
  }

  public intersectsWith(other: Bounds | null): boolean {
    if (!other) return false;
    if (other.xMin >= this._xMax) return false;
    if (other.xMax <= this._xMin) return false;
    if (other.yMin >= this._yMax) return false;
    if (other.yMax <= this._yMin) return false;
    return true;
  }

  public move(dx: number, dy: number): void {
    this._xMin += dx;
    this._xMax += dx;
    this._yMin += dy;
    this._yMax += dy;
  }

  public addMargin(margin: number): void {
    this._xMin -= margin;
    this._xMax += margin;
    this._yMin -= margin;
    this._yMax += margin;
  }
}
