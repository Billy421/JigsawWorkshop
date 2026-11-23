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

  private readonly _modelMat = new Float32Array(16);
  private readonly _mvpMat = new Float32Array(16);

  constructor(
    gl: WebGL2RenderingContext,
    projection: Float32Array,
    view: Float32Array,
    viewportWidth: number,
    viewportHeight: number,
    viewBounds: Bounds | null = null
  ) {
    this.gl = gl;
    this.projection = projection;
    this.view = view;
    this.viewProjection = mat4Multiply(view, projection);
    this.viewportWidth = viewportWidth;
    this.viewportHeight = viewportHeight;
    this.viewBounds = viewBounds;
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

  public getScreenMVP(model: Float32Array): Float32Array {
    return mat4Multiply(model, this.projection);
  }
}
