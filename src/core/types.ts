export interface Point {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Color {
  r: number; // 0..255
  g: number; // 0..255
  b: number; // 0..255
  a: number; // 0..255
}

export function rgba(r: number, g: number, b: number, a = 255): Color {
  return { r, g, b, a };
}

export function colorToCss(c: Color): string {
  return `rgba(${c.r}, ${c.g}, ${c.b}, ${(c.a / 255).toFixed(3)})`;
}

export function colorToHex(c: Color): string {
  const h = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  return `#${h(c.r)}${h(c.g)}${h(c.b)}`;
}

export function hexToColor(hex: string, a = 255): Color {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.substring(0, 2), 16) || 0;
  const g = parseInt(clean.substring(2, 4), 16) || 0;
  const b = parseInt(clean.substring(4, 6), 16) || 0;
  return { r, g, b, a };
}

export function colorLuminance(c: Color): number {
  return (0.299 * c.r + 0.587 * c.g + 0.114 * c.b) / 255;
}

export function isLightColor(c: Color): boolean {
  return colorLuminance(c) > 0.62;
}

export interface Circle {
  m: Point;
  r: number;
}

export interface Triangle {
  points: [Point, Point, Point];
}

/**
 * 2D Affine matrix matching System.Drawing.Drawing2D.Matrix (row-vector convention: [x, y, 1] * M).
 * Elements: [m11, m12, m21, m22, dx, dy]
 *   x' = x * m11 + y * m21 + dx
 *   y' = x * m12 + y * m22 + dy
 */
export class Matrix2D {
  public m11: number;
  public m12: number;
  public m21: number;
  public m22: number;
  public dx: number;
  public dy: number;

  constructor(m11 = 1, m12 = 0, m21 = 0, m22 = 1, dx = 0, dy = 0) {
    this.m11 = m11;
    this.m12 = m12;
    this.m21 = m21;
    this.m22 = m22;
    this.dx = dx;
    this.dy = dy;
  }

  public clone(): Matrix2D {
    return new Matrix2D(this.m11, this.m12, this.m21, this.m22, this.dx, this.dy);
  }

  public reset(): void {
    this.m11 = 1;
    this.m12 = 0;
    this.m21 = 0;
    this.m22 = 1;
    this.dx = 0;
    this.dy = 0;
  }

  /**
   * Multiply this matrix by `other`.
   * order === 'prepend' (default in GDI+): this = other * this
   * order === 'append': this = this * other
   */
  public multiply(other: Matrix2D, order: 'prepend' | 'append' = 'prepend'): void {
    const a = order === 'prepend' ? other : this;
    const b = order === 'prepend' ? this : other;

    const m11 = a.m11 * b.m11 + a.m12 * b.m21;
    const m12 = a.m11 * b.m12 + a.m12 * b.m22;
    const m21 = a.m21 * b.m11 + a.m22 * b.m21;
    const m22 = a.m21 * b.m12 + a.m22 * b.m22;
    const dx = a.dx * b.m11 + a.dy * b.m21 + b.dx;
    const dy = a.dx * b.m12 + a.dy * b.m22 + b.dy;

    this.m11 = m11;
    this.m12 = m12;
    this.m21 = m21;
    this.m22 = m22;
    this.dx = dx;
    this.dy = dy;
  }

  public translate(tx: number, ty: number, order: 'prepend' | 'append' = 'prepend'): void {
    this.multiply(new Matrix2D(1, 0, 0, 1, tx, ty), order);
  }

  public scale(sx: number, sy: number, order: 'prepend' | 'append' = 'prepend'): void {
    this.multiply(new Matrix2D(sx, 0, 0, sy, 0, 0), order);
  }

  /** Rotate by angle in degrees (clockwise in Y-down screen space, matching GDI+). */
  public rotate(angleDeg: number, order: 'prepend' | 'append' = 'prepend'): void {
    const rad = (angleDeg * Math.PI) / 180;
    const c = Math.cos(rad);
    const s = Math.sin(rad);
    this.multiply(new Matrix2D(c, s, -s, c, 0, 0), order);
  }

  public invert(): boolean {
    const det = this.m11 * this.m22 - this.m12 * this.m21;
    if (Math.abs(det) < 1e-12) return false;
    const invDet = 1 / det;

    const m11 = this.m22 * invDet;
    const m12 = -this.m12 * invDet;
    const m21 = -this.m21 * invDet;
    const m22 = this.m11 * invDet;
    const dx = (this.m21 * this.dy - this.m22 * this.dx) * invDet;
    const dy = (this.m12 * this.dx - this.m11 * this.dy) * invDet;

    this.m11 = m11;
    this.m12 = m12;
    this.m21 = m21;
    this.m22 = m22;
    this.dx = dx;
    this.dy = dy;
    return true;
  }

  public transformPoint(p: Point): Point {
    return {
      x: p.x * this.m11 + p.y * this.m21 + this.dx,
      y: p.x * this.m12 + p.y * this.m22 + this.dy,
    };
  }

  public transformPoints(points: Point[]): Point[] {
    return points.map((p) => this.transformPoint(p));
  }

  /**
   * Convert to OpenGL column-major 4x4 matrix (same layout as OpenTK Matrix4 passed with transpose=false).
   */
  public toMat4(): Float32Array {
    return new Float32Array([
      this.m11, this.m12, 0, 0,
      this.m21, this.m22, 0, 0,
      0, 0, 1, 0,
      this.dx, this.dy, 0, 1,
    ]);
  }

  public toMat4Into(out: Float32Array): Float32Array {
    out[0] = this.m11; out[1] = this.m12; out[2] = 0; out[3] = 0;
    out[4] = this.m21; out[5] = this.m22; out[6] = 0; out[7] = 0;
    out[8] = 0;        out[9] = 0;        out[10] = 1; out[11] = 0;
    out[12] = this.dx; out[13] = this.dy; out[14] = 0; out[15] = 1;
    return out;
  }
}

/**
 * Column-major 4x4 matrix utilities matching OpenTK's row-major multiplication semantics
 * when uploaded to WebGL with transpose = false.
 *
 * In OpenTK, `M = A * B` (row-vector) has the exact same memory layout as
 * `M_gl = B_gl * A_gl` (column-vector). So `mat4MultiplyOpenTK(a, b)` computes
 * the same Float32Array(16) as OpenTK's `a * b`.
 */
export function mat4MultiplyInto(a: Float32Array, b: Float32Array, out: Float32Array): Float32Array {
  for (let row = 0; row < 4; row++) {
    const r = row * 4;
    const a0 = a[r];
    const a1 = a[r + 1];
    const a2 = a[r + 2];
    const a3 = a[r + 3];
    out[r]     = a0 * b[0] + a1 * b[4] + a2 * b[8]  + a3 * b[12];
    out[r + 1] = a0 * b[1] + a1 * b[5] + a2 * b[9]  + a3 * b[13];
    out[r + 2] = a0 * b[2] + a1 * b[6] + a2 * b[10] + a3 * b[14];
    out[r + 3] = a0 * b[3] + a1 * b[7] + a2 * b[11] + a3 * b[15];
  }
  return out;
}

export function mat4Multiply(a: Float32Array, b: Float32Array): Float32Array {
  return mat4MultiplyInto(a, b, new Float32Array(16));
}

export function mat4OrthoOffCenter(
  left: number,
  right: number,
  bottom: number,
  top: number,
  zNear: number,
  zFar: number
): Float32Array {
  const invRL = 1 / (right - left);
  const invTB = 1 / (top - bottom);
  const invFN = 1 / (zFar - zNear);

  return new Float32Array([
    2 * invRL, 0, 0, 0,
    0, 2 * invTB, 0, 0,
    0, 0, -2 * invFN, 0,
    -(right + left) * invRL, -(top + bottom) * invTB, -(zFar + zNear) * invFN, 1,
  ]);
}

export function mat4Translation(x: number, y: number, z = 0): Float32Array {
  return new Float32Array([
    1, 0, 0, 0,
    0, 1, 0, 0,
    0, 0, 1, 0,
    x, y, z, 1,
  ]);
}
