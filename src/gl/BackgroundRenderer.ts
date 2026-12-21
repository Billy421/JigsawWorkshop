import {
  BackgroundPreset,
  BackgroundPresetId,
  getBackgroundPreset,
} from '../core/Background';
import { Settings } from '../core/Settings';
import { Color, Matrix2D } from '../core/types';
import { createShaderProgram } from './PrimitiveRenderer';

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
}

/** Deterministic integer hash for seamless periodic 2D value noise. */
function hash2(x: number, y: number, periodX: number, periodY: number, seed: number): number {
  const px = ((x % periodX) + periodX) % periodX;
  const py = ((y % periodY) + periodY) % periodY;
  let h = (px * 374761393 + py * 668265263 + seed * 1442695041) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967295;
}

/** Smoothly interpolated periodic 2D value noise in [0, 1]. */
function periodicNoise(
  u: number,
  v: number,
  freqX: number,
  freqY: number,
  seed: number
): number {
  const gx = u * freqX;
  const gy = v * freqY;
  const x0 = Math.floor(gx);
  const y0 = Math.floor(gy);
  const fx = gx - x0;
  const fy = gy - y0;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);

  const n00 = hash2(x0, y0, freqX, freqY, seed);
  const n10 = hash2(x0 + 1, y0, freqX, freqY, seed);
  const n01 = hash2(x0, y0 + 1, freqX, freqY, seed);
  const n11 = hash2(x0 + 1, y0 + 1, freqX, freqY, seed);

  const nx0 = n00 + (n10 - n00) * sx;
  const nx1 = n01 + (n11 - n01) * sx;
  return nx0 + (nx1 - nx0) * sy;
}

/** Generates a seamlessly tileable procedural surface canvas for a preset. */
function generateSurfaceCanvas(preset: BackgroundPreset): HTMLCanvasElement {
  const size = preset.kind === 'wood' || preset.kind === 'birch' ? 512 : 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const data = img.data;

  const br = preset.baseColor.r;
  const bg = preset.baseColor.g;
  const bb = preset.baseColor.b;

  if (preset.kind === 'felt') {
    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        // Soft clouding + medium fiber clumps + crisp micro-grain
        const cloud = (periodicNoise(u, v, 6, 6, 11) - 0.5) * 9;
        const clump = (periodicNoise(u, v, 24, 24, 29) - 0.5) * 8;
        const fine = (hash2(x, y, size, size, 73) - 0.5) * 11;
        // Slight directional fiber bias (subtle wool texture)
        const fiber = (periodicNoise(u, v, 48, 16, 101) - 0.5) * 5;
        const delta = cloud + clump + fine + fiber;
        const idx = (y * size + x) * 4;
        data[idx] = clampByte(br + delta);
        data[idx + 1] = clampByte(bg + delta);
        data[idx + 2] = clampByte(bb + delta * 0.96);
        data[idx + 3] = 255;
      }
    }
  } else if (preset.kind === 'linen') {
    for (let y = 0; y < size; y++) {
      const v = y / size;
      // Subtle horizontal weft thread variation
      const weftBand = (periodicNoise(0, v, 1, 64, 17) - 0.5) * 6;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const warpBand = (periodicNoise(u, 0, 64, 1, 31) - 0.5) * 6;
        // Woven criss-cross pattern (4px period)
        const wx = Math.sin(x * Math.PI * 0.5);
        const wy = Math.sin(y * Math.PI * 0.5);
        const weave = (wx * wy) * 3.8;
        const slub = (periodicNoise(u, v, 10, 10, 53) - 0.5) * 7;
        const micro = (hash2(x, y, size, size, 89) - 0.5) * 4.5;
        const delta = weave + (weftBand + warpBand) * 0.55 + slub + micro;
        const idx = (y * size + x) * 4;
        data[idx] = clampByte(br + delta);
        data[idx + 1] = clampByte(bg + delta * 0.98);
        data[idx + 2] = clampByte(bb + delta * 0.92);
        data[idx + 3] = 255;
      }
    }
  } else if (preset.kind === 'wood') {
    const isDarkWood = preset.id === 'wood-walnut';
    const grainStrength = isDarkWood ? 10.5 : 13.5;
    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        // Gently warped horizontal wood grain (periodic along both u and v)
        const warp =
          (periodicNoise(u, v, 2, 6, 13) - 0.5) * 0.14 +
          (periodicNoise(u, v, 4, 12, 37) - 0.5) * 0.05;
        const ringPhase = (v * 5 + warp * 5) * Math.PI * 2;
        const ring = Math.sin(ringPhase) * 0.55 + Math.sin(ringPhase * 2.0 + 1.1) * 0.25;

        // Fine elongated wood fibers / pores
        const fibers = (periodicNoise(u, v, 8, 96, 61) - 0.5) * 7.5;
        const pores = (periodicNoise(u, v, 24, 128, 97) - 0.5) * 4.0;
        const broadTone = (periodicNoise(u, v, 2, 4, 127) - 0.5) * 7.0;

        // Very subtle plank seam halfway down the tile
        const seamDist = Math.min(Math.abs(v - 0.5), Math.min(v, 1 - v));
        const seam = seamDist < 0.004 ? -7.5 * (1 - seamDist / 0.004) : 0;

        const delta = ring * grainStrength * 0.55 + fibers + pores + broadTone + seam;
        const idx = (y * size + x) * 4;
        // Slightly warmer highlights, cooler/deeper grain valleys
        data[idx] = clampByte(br + delta * 1.06);
        data[idx + 1] = clampByte(bg + delta * 0.94);
        data[idx + 2] = clampByte(bb + delta * 0.78);
        data[idx + 3] = 255;
      }
    }
  } else if (preset.kind === 'birch') {
    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const warp = (periodicNoise(u, v, 2, 6, 13) - 0.5) * 0.12;
        const ring = Math.sin((v * 5 + warp * 5) * Math.PI * 2) * 5.5;
        const fibers = (periodicNoise(u, v, 8, 64, 67) - 0.5) * 6.5;
        const broad = (periodicNoise(u, v, 2, 4, 109) - 0.5) * 5.0;
        const delta = ring + fibers + broad;
        const idx = (y * size + x) * 4;
        data[idx] = clampByte(br + delta * 1.04);
        data[idx + 1] = clampByte(bg + delta * 0.96);
        data[idx + 2] = clampByte(bb + delta * 0.84);
        data[idx + 3] = 255;
      }
    }
  } else if (preset.kind === 'cork') {
    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const fleck = (periodicNoise(u, v, 20, 20, 19) - 0.5) * 18;
        const pore = periodicNoise(u, v, 36, 36, 47);
        const darkPore = pore < 0.22 ? -15 * ((0.22 - pore) / 0.22) : 0;
        const grain = (hash2(x, y, size, size, 83) - 0.5) * 10;
        const delta = fleck + darkPore + grain;
        const idx = (y * size + x) * 4;
        data[idx] = clampByte(br + delta * 1.05);
        data[idx + 1] = clampByte(bg + delta * 0.92);
        data[idx + 2] = clampByte(bb + delta * 0.72);
        data[idx + 3] = 255;
      }
    }
  } else if (preset.kind === 'mat') {
    for (let y = 0; y < size; y++) {
      const v = y / size;
      const majorY = y % 64 === 0;
      const minorY = y % 16 === 0;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const fine = (hash2(x, y, size, size, 61) - 0.5) * 5;
        const soft = (periodicNoise(u, v, 8, 8, 17) - 0.5) * 4;
        const isMajor = x % 64 === 0 || majorY;
        const isMinor = x % 16 === 0 || minorY;
        const grid = isMajor ? 16 : isMinor ? 6 : 0;
        const idx = (y * size + x) * 4;
        data[idx] = clampByte(br + fine + soft + grid * 0.8);
        data[idx + 1] = clampByte(bg + fine + soft + grid * 1.05);
        data[idx + 2] = clampByte(bb + fine + soft + grid * 1.0);
        data[idx + 3] = 255;
      }
    }
  } else if (preset.kind === 'slate') {
    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const w = (periodicNoise(u, v, 4, 4, 23) - 0.5) * 0.2;
        const vein = Math.sin((u * 2 + v * 3 + w * 4) * Math.PI * 2);
        const layer = (periodicNoise(u, v, 8, 16, 41) - 0.5) * 12;
        const grit = (hash2(x, y, size, size, 97) - 0.5) * 6;
        const delta = vein * 4.5 + layer + grit;
        const idx = (y * size + x) * 4;
        data[idx] = clampByte(br + delta * 0.95);
        data[idx + 1] = clampByte(bg + delta);
        data[idx + 2] = clampByte(bb + delta * 1.05);
        data[idx + 3] = 255;
      }
    }
  } else if (preset.kind === 'travertine') {
    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const warp = (periodicNoise(u, v, 3, 6, 31) - 0.5) * 0.14;
        const band = Math.sin((v * 4 + warp * 5) * Math.PI * 2) * 5;
        const cloud = (periodicNoise(u, v, 10, 18, 59) - 0.5) * 9;
        const grit = (hash2(x, y, size, size, 71) - 0.5) * 5;
        const delta = band + cloud + grit;
        const idx = (y * size + x) * 4;
        data[idx] = clampByte(br + delta * 1.02);
        data[idx + 1] = clampByte(bg + delta * 0.98);
        data[idx + 2] = clampByte(bb + delta * 0.9);
        data[idx + 3] = 255;
      }
    }
  } else if (preset.kind === 'paper') {
    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const tooth = (periodicNoise(u, v, 32, 32, 37) - 0.5) * 10;
        const cloud = (periodicNoise(u, v, 6, 6, 53) - 0.5) * 5;
        const micro = (hash2(x, y, size, size, 103) - 0.5) * 6;
        const delta = tooth + cloud + micro;
        const idx = (y * size + x) * 4;
        data[idx] = clampByte(br + delta);
        data[idx + 1] = clampByte(bg + delta * 0.99);
        data[idx + 2] = clampByte(bb + delta * 0.95);
        data[idx + 3] = 255;
      }
    }
  } else {
    ctx.fillStyle = `rgb(${br}, ${bg}, ${bb})`;
    ctx.fillRect(0, 0, size, size);
    return canvas;
  }

  ctx.putImageData(img, 0, 0);
  return canvas;
}

export class BackgroundRenderer {
  private static _gl: WebGL2RenderingContext | null = null;
  private static _program: WebGLProgram = null!;
  private static _vao: WebGLVertexArrayObject = null!;
  private static _vbo: WebGLBuffer = null!;
  private static _quadData = new Float32Array(24); // 4 verts * (ndc.xy, screenUv.xy, worldUv.xy)

  private static _uTexLoc: WebGLUniformLocation | null = null;
  private static _uUseTexLoc: WebGLUniformLocation | null = null;
  private static _uBaseColorLoc: WebGLUniformLocation | null = null;
  private static _uTexFadeLoc: WebGLUniformLocation | null = null;
  private static _uVignetteLoc: WebGLUniformLocation | null = null;
  private static _uAspectLoc: WebGLUniformLocation | null = null;

  private static _textures = new Map<BackgroundPresetId, WebGLTexture>();
  private static _dummyWhiteTex: WebGLTexture | null = null;

  public static resetContext(): void {
    this._gl = null;
    this._program = null!;
    this._vao = null!;
    this._vbo = null!;
    this._textures.clear();
    this._dummyWhiteTex = null;
  }

  public static dispose(gl: WebGL2RenderingContext): void {
    if (this._gl !== gl) return;
    if (this._program) gl.deleteProgram(this._program);
    if (this._vao) gl.deleteVertexArray(this._vao);
    if (this._vbo) gl.deleteBuffer(this._vbo);
    if (this._dummyWhiteTex) gl.deleteTexture(this._dummyWhiteTex);
    for (const tex of this._textures.values()) {
      gl.deleteTexture(tex);
    }
    this.resetContext();
  }

  private static ensureInitialized(gl: WebGL2RenderingContext): void {
    if (this._gl === gl) return;
    this._gl = gl;
    this._textures.clear();
    this._dummyWhiteTex = null;

    const vs = `#version 300 es
layout(location = 0) in vec2 aNdc;
layout(location = 1) in vec2 aScreenUv;
layout(location = 2) in vec2 aWorldUv;
out vec2 vScreenUv;
out vec2 vWorldUv;
void main() {
  vScreenUv = aScreenUv;
  vWorldUv = aWorldUv;
  gl_Position = vec4(aNdc, 0.0, 1.0);
}`;

    const fs = `#version 300 es
precision highp float;
in vec2 vScreenUv;
in vec2 vWorldUv;
out vec4 FragColor;

uniform sampler2D uTexture;
uniform float uUseTexture;
uniform vec3 uBaseColor;
uniform float uTexFade;
uniform float uVignette;
uniform float uAspect;

void main() {
  vec3 col = uBaseColor;
  if (uUseTexture > 0.5) {
    vec3 texCol = texture(uTexture, vWorldUv).rgb;
    col = mix(uBaseColor, texCol, uTexFade);
  }

  if (uVignette > 0.001) {
    // Aspect-compensated radial desk-lamp illumination
    vec2 p = (vScreenUv - 0.5) * 2.0;
    p.x *= min(uAspect, 1.55) / 1.25;
    float d2 = dot(p, p);
    // Gentle lift in the center (+3.5%), smooth darkening toward edges (-15%)
    float lamp = 1.0 + 0.035 * exp(-d2 * 1.15) - 0.145 * smoothstep(0.18, 2.1, d2);
    col *= mix(1.0, lamp, uVignette);
  }

  FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}`;

    this._program = createShaderProgram(gl, vs, fs);
    this._uTexLoc = gl.getUniformLocation(this._program, 'uTexture');
    this._uUseTexLoc = gl.getUniformLocation(this._program, 'uUseTexture');
    this._uBaseColorLoc = gl.getUniformLocation(this._program, 'uBaseColor');
    this._uTexFadeLoc = gl.getUniformLocation(this._program, 'uTexFade');
    this._uVignetteLoc = gl.getUniformLocation(this._program, 'uVignette');
    this._uAspectLoc = gl.getUniformLocation(this._program, 'uAspect');

    this._vao = gl.createVertexArray()!;
    this._vbo = gl.createBuffer()!;
    gl.bindVertexArray(this._vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this._vbo);
    gl.bufferData(gl.ARRAY_BUFFER, this._quadData.byteLength, gl.DYNAMIC_DRAW);
    const stride = 6 * 4;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, stride, 8);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 2, gl.FLOAT, false, stride, 16);
    gl.bindVertexArray(null);

    const dummy = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, dummy);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
    gl.bindTexture(gl.TEXTURE_2D, null);
    this._dummyWhiteTex = dummy;
  }

  private static getPresetTexture(gl: WebGL2RenderingContext, preset: BackgroundPreset): WebGLTexture {
    const existing = this._textures.get(preset.id);
    if (existing) return existing;

    const canvas = generateSurfaceCanvas(preset);
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);

    const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
    if (aniso) {
      const maxAniso = gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT) as number;
      gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(4, maxAniso));
    }

    gl.bindTexture(gl.TEXTURE_2D, null);
    this._textures.set(preset.id, tex);
    return tex;
  }

  /**
   * Draws the procedural table surface + optional radial vignette across the full viewport.
   * When invViewMatrix is provided, the texture moves and zooms in world space.
   */
  public static drawSurface(
    gl: WebGL2RenderingContext,
    viewportWidth: number,
    viewportHeight: number,
    invViewMatrix?: Matrix2D
  ): void {
    this.ensureInitialized(gl);

    const settings = Settings.instance;
    const preset = getBackgroundPreset(settings.backgroundPreset);
    const isSolid = preset.kind === 'solid';
    const baseColor: Color = isSolid ? settings.backColor : preset.baseColor;

    // Compute world-space corners for the viewport
    let tlX = 0;
    let tlY = 0;
    let trX = viewportWidth;
    let trY = 0;
    let blX = 0;
    let blY = viewportHeight;
    let brX = viewportWidth;
    let brY = viewportHeight;

    if (invViewMatrix) {
      const tl = invViewMatrix.transformPoint({ x: 0, y: 0 });
      const tr = invViewMatrix.transformPoint({ x: viewportWidth, y: 0 });
      const bl = invViewMatrix.transformPoint({ x: 0, y: viewportHeight });
      const br = invViewMatrix.transformPoint({ x: viewportWidth, y: viewportHeight });
      tlX = tl.x; tlY = tl.y;
      trX = tr.x; trY = tr.y;
      blX = bl.x; blY = bl.y;
      brX = br.x; brY = br.y;
    }

    const tileScale = 1 / Math.max(preset.tileWorldSize, 1);

    // Compute approximate world-to-screen zoom to gently fade high-frequency grain when zoomed far out
    const worldSpanX = Math.hypot(trX - tlX, trY - tlY);
    const screenPixelsPerWorldPx = worldSpanX > 1e-4 ? viewportWidth / worldSpanX : 1;
    const texFade = Math.max(0.28, Math.min(1.0, (screenPixelsPerWorldPx - 0.06) / 0.34));

    const d = this._quadData;
    // Triangle strip: bottom-left, bottom-right, top-left, top-right (NDC y=-1 is bottom, screen y=height is bottom)
    // 0: bottom-left
    d[0] = -1; d[1] = -1; d[2] = 0; d[3] = 1; d[4] = blX * tileScale; d[5] = blY * tileScale;
    // 1: bottom-right
    d[6] = 1; d[7] = -1; d[8] = 1; d[9] = 1; d[10] = brX * tileScale; d[11] = brY * tileScale;
    // 2: top-left
    d[12] = -1; d[13] = 1; d[14] = 0; d[15] = 0; d[16] = tlX * tileScale; d[17] = tlY * tileScale;
    // 3: top-right
    d[18] = 1; d[19] = 1; d[20] = 1; d[21] = 0; d[22] = trX * tileScale; d[23] = trY * tileScale;

    gl.disable(gl.BLEND);
    gl.useProgram(this._program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, isSolid ? this._dummyWhiteTex! : this.getPresetTexture(gl, preset));
    gl.uniform1i(this._uTexLoc, 0);
    gl.uniform1f(this._uUseTexLoc, isSolid ? 0.0 : 1.0);
    gl.uniform3f(this._uBaseColorLoc, baseColor.r / 255, baseColor.g / 255, baseColor.b / 255);
    gl.uniform1f(this._uTexFadeLoc, texFade);
    gl.uniform1f(this._uVignetteLoc, settings.backgroundVignette ? 1.0 : 0.0);
    gl.uniform1f(this._uAspectLoc, viewportHeight > 0 ? viewportWidth / viewportHeight : 1.0);

    gl.bindVertexArray(this._vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this._vbo);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, d);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindVertexArray(null);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.enable(gl.BLEND);
  }
}
