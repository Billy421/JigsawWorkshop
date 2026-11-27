import { PrimitiveRenderer } from './PrimitiveRenderer';
import { RenderContext } from './RenderContext';

export class Texture {
  public readonly gl: WebGL2RenderingContext;
  public readonly handle: WebGLTexture;
  public readonly width: number;
  public readonly height: number;

  constructor(gl: WebGL2RenderingContext, source: HTMLImageElement | HTMLCanvasElement | ImageBitmap) {
    this.gl = gl;
    this.width = source instanceof HTMLImageElement ? source.naturalWidth || source.width : source.width;
    this.height = source instanceof HTMLImageElement ? source.naturalHeight || source.height : source.height;

    const tex = gl.createTexture();
    if (!tex) throw new Error('Failed to create WebGL texture');
    this.handle = tex;

    gl.bindTexture(gl.TEXTURE_2D, this.handle);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  public bind(): void {
    this.gl.activeTexture(this.gl.TEXTURE0);
    this.gl.bindTexture(this.gl.TEXTURE_2D, this.handle);
  }

  public draw(
    context: RenderContext,
    x: number,
    y: number,
    width: number,
    height: number,
    uMin: number,
    uMax: number,
    vMin: number,
    vMax: number,
    alpha: number
  ): void {
    PrimitiveRenderer.drawTexture(
      context.gl,
      context.viewProjection,
      this.handle,
      x,
      y,
      width,
      height,
      uMin,
      uMax,
      vMin,
      vMax,
      { r: 255, g: 255, b: 255, a: Math.round(alpha * 255) }
    );
  }

  public dispose(): void {
    this.gl.deleteTexture(this.handle);
  }
}
