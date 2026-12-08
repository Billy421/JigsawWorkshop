import { Bounds } from '../core/Bounds';
import { Matrix2D, mat4Multiply, mat4MultiplyInto } from '../core/types';

export class RenderContext {
  public readonly gl: WebGL2RenderingContext;
  public readonly projection: Float32Array;
  public readonly view: Float32Array;
  public readonly viewProjection: Float32Array;
  public readonly viewportWidth: number;
  public readonly viewportHeight: number;
  public readonly viewBounds: Bounds | null;
  public readonly invViewMatrix: Matrix2D | null;

  private readonly _modelMat = new Float32Array(16);
  private readonly _mvpMat = new Float32Array(16);
  private readonly _offsetVP = new Float32Array(16);
  private readonly _offsetMvpMat = new Float32Array(16);

  constructor(
    gl: WebGL2RenderingContext,
    projection: Float32Array,
    view: Float32Array,
    viewportWidth: number,
    viewportHeight: number,
    viewBounds: Bounds | null = null,
    invViewMatrix: Matrix2D | null = null
  ) {
    this.gl = gl;
    this.projection = projection;
    this.view = view;
    this.viewProjection = mat4Multiply(view, projection);
    this.viewportWidth = viewportWidth;
    this.viewportHeight = viewportHeight;
    this.viewBounds = viewBounds;
    this.invViewMatrix = invViewMatrix;
  }

  public isVisible(bounds: Bounds | null): boolean {
    if (!this.viewBounds || !bounds) return true;
    return this.viewBounds.intersectsWith(bounds);
  }

  public computeTileMatrices(matrix: Matrix2D): { model: Float32Array; mvp: Float32Array } {
    matrix.toMat4Into(this._modelMat);
    mat4MultiplyInto(this._modelMat, this.viewProjection, this._mvpMat);
    return { model: this._modelMat, mvp: this._mvpMat };
  }

  public getMVP(model: Float32Array): Float32Array {
    return mat4Multiply(model, this.viewProjection);
  }

  /** MVP for a tile drawn with an additional world-space offset (used for drop shadows). */
  public computeOffsetTileMvp(matrix: Matrix2D, offsetX: number, offsetY: number): Float32Array {
    const vp = this.viewProjection;
    const s = this._offsetVP;
    s.set(vp);
    for (let c = 0; c < 4; c++) {
      s[12 + c] = vp[12 + c] + offsetX * vp[c] + offsetY * vp[4 + c];
    }
    matrix.toMat4Into(this._modelMat);
    return mat4MultiplyInto(this._modelMat, s, this._offsetMvpMat);
  }

  public getScreenMVP(model: Float32Array): Float32Array {
    return mat4Multiply(model, this.projection);
  }

  /** Returns a derived RenderContext with a world-space scale around (pivotX, pivotY) and shift (shiftX, shiftY). */
  public withLiftTransform(
    pivotX: number,
    pivotY: number,
    scale: number,
    shiftX: number,
    shiftY: number
  ): RenderContext {
    const liftMat = new Float32Array([
      scale, 0, 0, 0,
      0, scale, 0, 0,
      0, 0, 1, 0,
      pivotX * (1 - scale) + shiftX, pivotY * (1 - scale) + shiftY, 0, 1,
    ]);
    return new RenderContext(
      this.gl,
      this.projection,
      mat4Multiply(liftMat, this.view),
      this.viewportWidth,
      this.viewportHeight,
      this.viewBounds,
      this.invViewMatrix
    );
  }
}
