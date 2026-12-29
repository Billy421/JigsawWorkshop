import { Matrix2D } from '../core/types';

/**
 * Offscreen MSAA + resolve FBO cache for the static scene while dragging pieces.
 */
export class SceneCache {
  private msaaFbo: WebGLFramebuffer | null = null;
  private msaaColorRb: WebGLRenderbuffer | null = null;
  private msaaDepthRb: WebGLRenderbuffer | null = null;
  private resolveFbo: WebGLFramebuffer | null = null;
  private resolveColorTex: WebGLTexture | null = null;
  private resolveDepthRb: WebGLRenderbuffer | null = null;
  private width = 0;
  private height = 0;
  private valid = false;
  private limitsGl: WebGL2RenderingContext | null = null;
  private cachedMaxSize = 4096;
  private cachedMaxSamples = 0;
  private readonly key = new Float64Array(15);
  private readonly keyCurrent = new Float64Array(15);

  public get colorTexture(): WebGLTexture | null {
    return this.resolveColorTex;
  }

  public invalidate(): void {
    this.valid = false;
  }

  public dispose(gl: WebGL2RenderingContext): void {
    this.disposeBuffers(gl);
    this.limitsGl = null;
  }

  private disposeBuffers(gl: WebGL2RenderingContext): void {
    if (this.msaaFbo) gl.deleteFramebuffer(this.msaaFbo);
    if (this.msaaColorRb) gl.deleteRenderbuffer(this.msaaColorRb);
    if (this.msaaDepthRb) gl.deleteRenderbuffer(this.msaaDepthRb);
    if (this.resolveFbo) gl.deleteFramebuffer(this.resolveFbo);
    if (this.resolveColorTex) gl.deleteTexture(this.resolveColorTex);
    if (this.resolveDepthRb) gl.deleteRenderbuffer(this.resolveDepthRb);
    this.msaaFbo = null;
    this.msaaColorRb = null;
    this.msaaDepthRb = null;
    this.resolveFbo = null;
    this.resolveColorTex = null;
    this.resolveDepthRb = null;
    this.width = 0;
    this.height = 0;
    this.invalidate();
  }

  public ensure(gl: WebGL2RenderingContext, w: number, h: number): boolean {
    if (w <= 0 || h <= 0) return false;
    if (this.resolveFbo && this.width === w && this.height === h) {
      return true;
    }
    if (this.limitsGl !== gl) {
      this.limitsGl = gl;
      this.cachedMaxSize = Math.min(
        gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) || 4096,
        gl.getParameter(gl.MAX_TEXTURE_SIZE) || 4096
      );
      this.cachedMaxSamples = gl.getParameter(gl.MAX_SAMPLES) || 0;
    }
    if (w > this.cachedMaxSize || h > this.cachedMaxSize) return false;
    this.disposeBuffers(gl);

    const samples = Math.min(4, this.cachedMaxSamples);

    const resolveFbo = gl.createFramebuffer();
    const resolveColor = gl.createTexture();
    if (!resolveFbo || !resolveColor) {
      if (resolveFbo) gl.deleteFramebuffer(resolveFbo);
      if (resolveColor) gl.deleteTexture(resolveColor);
      this.dispose(gl);
      return false;
    }

    gl.bindTexture(gl.TEXTURE_2D, resolveColor);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, resolveFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, resolveColor, 0);

    this.resolveFbo = resolveFbo;
    this.resolveColorTex = resolveColor;

    if (samples > 0) {
      const msaaFbo = gl.createFramebuffer();
      const msaaColor = gl.createRenderbuffer();
      const msaaDepth = gl.createRenderbuffer();
      if (msaaFbo && msaaColor && msaaDepth) {
        gl.bindRenderbuffer(gl.RENDERBUFFER, msaaColor);
        gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.RGBA8, w, h);
        gl.bindRenderbuffer(gl.RENDERBUFFER, msaaDepth);
        gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.DEPTH_COMPONENT24, w, h);

        gl.bindFramebuffer(gl.FRAMEBUFFER, msaaFbo);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, msaaColor);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, msaaDepth);

        if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE) {
          this.msaaFbo = msaaFbo;
          this.msaaColorRb = msaaColor;
          this.msaaDepthRb = msaaDepth;
        } else {
          gl.deleteFramebuffer(msaaFbo);
          gl.deleteRenderbuffer(msaaColor);
          gl.deleteRenderbuffer(msaaDepth);
        }
      } else {
        if (msaaFbo) gl.deleteFramebuffer(msaaFbo);
        if (msaaColor) gl.deleteRenderbuffer(msaaColor);
        if (msaaDepth) gl.deleteRenderbuffer(msaaDepth);
      }
    }

    if (!this.msaaFbo) {
      const resolveDepth = gl.createRenderbuffer();
      if (!resolveDepth) {
        this.dispose(gl);
        return false;
      }
      gl.bindRenderbuffer(gl.RENDERBUFFER, resolveDepth);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);
      gl.bindFramebuffer(gl.FRAMEBUFFER, resolveFbo);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, resolveDepth);
      this.resolveDepthRb = resolveDepth;
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, resolveFbo);
    const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindRenderbuffer(gl.RENDERBUFFER, null);

    if (!ok) {
      this.dispose(gl);
      return false;
    }

    this.width = w;
    this.height = h;
    return true;
  }

  /**
   * Re-renders the offscreen static foreground if the cache key changed, then restores default FBO.
   */
  public updateIfNeeded(
    gl: WebGL2RenderingContext,
    w: number,
    h: number,
    vm: Matrix2D,
    showCutLines: boolean,
    drawBoundings: boolean | number,
    contactShadows: boolean,
    cutEdgeThickness: boolean,
    showBoxBackground: boolean,
    liftedIdentityHash: number,
    liftedBoxIndex: number,
    drawStaticForeground: (targetFbo: WebGLFramebuffer | null) => void
  ): void {
    const k = this.keyCurrent;
    k[0] = w;
    k[1] = h;
    k[2] = vm.m11;
    k[3] = vm.m12;
    k[4] = vm.m21;
    k[5] = vm.m22;
    k[6] = vm.dx;
    k[7] = vm.dy;
    k[8] = showCutLines ? 1 : 0;
    k[9] = typeof drawBoundings === 'boolean' ? (drawBoundings ? 1 : 0) : drawBoundings;
    k[10] = contactShadows ? 1 : 0;
    k[11] = cutEdgeThickness ? 1 : 0;
    k[12] = showBoxBackground ? 1 : 0;
    k[13] = liftedIdentityHash;
    k[14] = liftedBoxIndex;

    let keyMatches = this.valid;
    for (let i = 0; keyMatches && i < k.length; i++) {
      keyMatches = k[i] === this.key[i];
    }

    if (!keyMatches) {
      const targetFbo = this.msaaFbo ?? this.resolveFbo;
      gl.bindFramebuffer(gl.FRAMEBUFFER, targetFbo);
      gl.viewport(0, 0, w, h);
      drawStaticForeground(targetFbo);
      if (this.msaaFbo) {
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.msaaFbo);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.resolveFbo);
        gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
      }
      this.valid = true;
      this.key.set(k);
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, w, h);
  }
}
