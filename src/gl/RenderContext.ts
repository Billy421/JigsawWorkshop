import { mat4Multiply } from '../core/types';

export class RenderContext {
  public readonly gl: WebGL2RenderingContext;
  public readonly projection: Float32Array;
  public readonly view: Float32Array;
  public readonly viewProjection: Float32Array;
  public readonly viewportWidth: number;
  public readonly viewportHeight: number;

  constructor(
    gl: WebGL2RenderingContext,
    projection: Float32Array,
    view: Float32Array,
    viewportWidth: number,
    viewportHeight: number
  ) {
    this.gl = gl;
    this.projection = projection;
    this.view = view;
    this.viewProjection = mat4Multiply(view, projection);
    this.viewportWidth = viewportWidth;
    this.viewportHeight = viewportHeight;
  }

  public getMVP(model: Float32Array): Float32Array {
    return mat4Multiply(model, this.viewProjection);
  }

  public getScreenMVP(model: Float32Array): Float32Array {
    return mat4Multiply(model, this.projection);
  }
}
