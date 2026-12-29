import { Color, Point } from '../core/types';

export function createShaderProgram(
  gl: WebGL2RenderingContext,
  vsSource: string,
  fsSource: string
): WebGLProgram {
  const vs = gl.createShader(gl.VERTEX_SHADER)!;
  gl.shaderSource(vs, vsSource);
  gl.compileShader(vs);
  if (!gl.getShaderParameter(vs, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(vs);
    gl.deleteShader(vs);
    throw new Error('Vertex shader error:\n' + log);
  }

  const fs = gl.createShader(gl.FRAGMENT_SHADER)!;
  gl.shaderSource(fs, fsSource);
  gl.compileShader(fs);
  if (!gl.getShaderParameter(fs, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(fs);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    throw new Error('Fragment shader error:\n' + log);
  }

  const program = gl.createProgram()!;
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(program);
    gl.deleteProgram(program);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    throw new Error('Shader link error:\n' + log);
  }

  gl.deleteShader(vs);
  gl.deleteShader(fs);
  return program;
}

export interface RoundedBoxOptions {
  x: number;
  y: number;
  width: number;
  height: number;
  radius: number;
  fillColor?: Color;
  sheenStrength?: number;
  borderColor?: Color;
  borderWidth?: number;
  innerRimColor?: Color;
  innerRimWidth?: number;
  shadowColor?: Color;
  shadowOffsetX?: number;
  shadowOffsetY?: number;
  shadowBlur?: number;
}

export const SHADOW_BUFFER_SCALE = 0.5;

export class PrimitiveRenderer {
  private static _gl: WebGL2RenderingContext | null = null;

  private static _colorProgram: WebGLProgram = null!;
  private static _colorMvpLoc: WebGLUniformLocation | null = null;
  private static _colorColorLoc: WebGLUniformLocation | null = null;
  private static _colorVao: WebGLVertexArrayObject = null!;
  private static _colorVbo: WebGLBuffer = null!;

  private static _textureProgram: WebGLProgram = null!;
  private static _textureMvpLoc: WebGLUniformLocation | null = null;
  private static _textureColorLoc: WebGLUniformLocation | null = null;
  private static _textureSamplerLoc: WebGLUniformLocation | null = null;
  private static _textureVao: WebGLVertexArrayObject = null!;
  private static _textureVbo: WebGLBuffer = null!;

  private static _vcProgram: WebGLProgram = null!;
  private static _vcMvpLoc: WebGLUniformLocation | null = null;
  private static _vcDepthLoc: WebGLUniformLocation | null = null;
  private static _vcVao: WebGLVertexArrayObject = null!;
  private static _vcVbo: WebGLBuffer = null!;

  private static _dcProgram: WebGLProgram = null!;
  private static _dcMvpLoc: WebGLUniformLocation | null = null;
  private static _dcDepthLoc: WebGLUniformLocation | null = null;
  private static _dcModelLoc: WebGLUniformLocation | null = null;
  private static _dcLightDirLoc: WebGLUniformLocation | null = null;
  private static _dcWoodFinishLoc: WebGLUniformLocation | null = null;
  private static _dcOpacityLoc: WebGLUniformLocation | null = null;
  private static _dcVao: WebGLVertexArrayObject = null!;
  private static _dcVbo: WebGLBuffer = null!;

  private static _ceProgram: WebGLProgram = null!;
  private static _ceMvpLoc: WebGLUniformLocation | null = null;
  private static _ceDepthLoc: WebGLUniformLocation | null = null;
  private static _ceDepthSpanLoc: WebGLUniformLocation | null = null;
  private static _ceModelLoc: WebGLUniformLocation | null = null;
  private static _ceExtrudeClipLoc: WebGLUniformLocation | null = null;
  private static _ceLightDirLoc: WebGLUniformLocation | null = null;
  private static _ceWoodFinishLoc: WebGLUniformLocation | null = null;
  private static _ceFlatColorLoc: WebGLUniformLocation | null = null;

  private static _rbProgram: WebGLProgram = null!;
  private static _rbMvpLoc: WebGLUniformLocation | null = null;
  private static _rbCenterLoc: WebGLUniformLocation | null = null;
  private static _rbHalfSizeLoc: WebGLUniformLocation | null = null;
  private static _rbRadiusLoc: WebGLUniformLocation | null = null;
  private static _rbFillColorLoc: WebGLUniformLocation | null = null;
  private static _rbSheenLoc: WebGLUniformLocation | null = null;
  private static _rbBorderColorLoc: WebGLUniformLocation | null = null;
  private static _rbBorderWidthLoc: WebGLUniformLocation | null = null;
  private static _rbInnerRimColorLoc: WebGLUniformLocation | null = null;
  private static _rbInnerRimWidthLoc: WebGLUniformLocation | null = null;
  private static _rbShadowColorLoc: WebGLUniformLocation | null = null;
  private static _rbShadowOffsetLoc: WebGLUniformLocation | null = null;
  private static _rbShadowBlurLoc: WebGLUniformLocation | null = null;
  private static _rbVao: WebGLVertexArrayObject = null!;
  private static _rbVbo: WebGLBuffer = null!;
  private static readonly _rbQuadData = new Float32Array(12);

  private static _blurProgram: WebGLProgram = null!;
  private static _blurTexLoc: WebGLUniformLocation | null = null;
  private static _blurDirLoc: WebGLUniformLocation | null = null;
  private static _blurTexelLoc: WebGLUniformLocation | null = null;
  private static _blurRadiusLoc: WebGLUniformLocation | null = null;
  private static _blurColorLoc: WebGLUniformLocation | null = null;
  private static _blurQuadVao: WebGLVertexArrayObject = null!;
  private static _blurQuadVbo: WebGLBuffer = null!;
  private static _shadowFboA: WebGLFramebuffer | null = null;
  private static _shadowTexA: WebGLTexture | null = null;
  private static _shadowFboB: WebGLFramebuffer | null = null;
  private static _shadowTexB: WebGLTexture | null = null;
  private static _shadowW = 0;
  private static _shadowH = 0;
  private static _shadowTargetFbo: WebGLFramebuffer | null = null;
  private static _shadowMsaaFbo: WebGLFramebuffer | null = null;
  private static _shadowMsaaRb: WebGLRenderbuffer | null = null;
  private static _wireframeEbo: WebGLBuffer | null = null;
  private static _wireframeEboVertCapacity = 0;

  public static resetContext(): void {
    this._gl = null;
    this._colorProgram = null!;
    this._colorVao = null!;
    this._colorVbo = null!;
    this._textureProgram = null!;
    this._textureVao = null!;
    this._textureVbo = null!;
    this._vcProgram = null!;
    this._vcVao = null!;
    this._vcVbo = null!;
    this._dcProgram = null!;
    this._dcOpacityLoc = null;
    this._dcVao = null!;
    this._dcVbo = null!;
    this._ceProgram = null!;
    this._ceFlatColorLoc = null;
    this._rbProgram = null!;
    this._rbVao = null!;
    this._rbVbo = null!;
    this._blurProgram = null!;
    this._blurQuadVao = null!;
    this._blurQuadVbo = null!;
    this._shadowFboA = null;
    this._shadowTexA = null;
    this._shadowFboB = null;
    this._shadowTexB = null;
    this._shadowW = 0;
    this._shadowH = 0;
    this._shadowTargetFbo = null;
    this._shadowMsaaFbo = null;
    this._shadowMsaaRb = null;
    this._wireframeEbo = null;
    this._wireframeEboVertCapacity = 0;
  }

  public static dispose(gl: WebGL2RenderingContext): void {
    if (this._gl !== gl) return;
    if (this._colorProgram) gl.deleteProgram(this._colorProgram);
    if (this._colorVao) gl.deleteVertexArray(this._colorVao);
    if (this._colorVbo) gl.deleteBuffer(this._colorVbo);
    if (this._textureProgram) gl.deleteProgram(this._textureProgram);
    if (this._textureVao) gl.deleteVertexArray(this._textureVao);
    if (this._textureVbo) gl.deleteBuffer(this._textureVbo);
    if (this._vcProgram) gl.deleteProgram(this._vcProgram);
    if (this._vcVao) gl.deleteVertexArray(this._vcVao);
    if (this._vcVbo) gl.deleteBuffer(this._vcVbo);
    if (this._dcProgram) gl.deleteProgram(this._dcProgram);
    if (this._dcVao) gl.deleteVertexArray(this._dcVao);
    if (this._dcVbo) gl.deleteBuffer(this._dcVbo);
    if (this._ceProgram) gl.deleteProgram(this._ceProgram);
    if (this._rbProgram) gl.deleteProgram(this._rbProgram);
    if (this._rbVao) gl.deleteVertexArray(this._rbVao);
    if (this._rbVbo) gl.deleteBuffer(this._rbVbo);
    if (this._blurProgram) gl.deleteProgram(this._blurProgram);
    if (this._blurQuadVao) gl.deleteVertexArray(this._blurQuadVao);
    if (this._blurQuadVbo) gl.deleteBuffer(this._blurQuadVbo);
    if (this._shadowFboA) gl.deleteFramebuffer(this._shadowFboA);
    if (this._shadowTexA) gl.deleteTexture(this._shadowTexA);
    if (this._shadowFboB) gl.deleteFramebuffer(this._shadowFboB);
    if (this._shadowTexB) gl.deleteTexture(this._shadowTexB);
    if (this._shadowMsaaFbo) gl.deleteFramebuffer(this._shadowMsaaFbo);
    if (this._shadowMsaaRb) gl.deleteRenderbuffer(this._shadowMsaaRb);
    if (this._wireframeEbo) gl.deleteBuffer(this._wireframeEbo);
    this.resetContext();
  }

  public static ensureInitialized(gl: WebGL2RenderingContext): void {
    if (this._gl === gl) return;
    this._gl = gl;
    this._shadowFboA = null;
    this._shadowTexA = null;
    this._shadowFboB = null;
    this._shadowTexB = null;
    this._shadowW = 0;
    this._shadowH = 0;
    this._shadowTargetFbo = null;
    this._shadowMsaaFbo = null;
    this._shadowMsaaRb = null;

    this.initColorPipeline(gl);
    this.initTexturePipeline(gl);
    this.initVertexColorPipeline(gl);
    this.initDieCutPipeline(gl);
    this.initCutEdgePipeline(gl);
    this.initRoundedBoxPipeline(gl);
    this.initShadowBlurPipeline(gl);
  }

  private static initColorPipeline(gl: WebGL2RenderingContext): void {
    const vs = `#version 300 es
layout(location = 0) in vec2 aPosition;
uniform mat4 uMVP;
void main() {
  gl_Position = uMVP * vec4(aPosition, 0.0, 1.0);
}`;
    const fs = `#version 300 es
precision highp float;
out vec4 FragColor;
uniform vec4 uColor;
void main() {
  FragColor = uColor;
}`;
    this._colorProgram = createShaderProgram(gl, vs, fs);
    this._colorMvpLoc = gl.getUniformLocation(this._colorProgram, 'uMVP');
    this._colorColorLoc = gl.getUniformLocation(this._colorProgram, 'uColor');
    this._colorVao = gl.createVertexArray()!;
    this._colorVbo = gl.createBuffer()!;

    gl.bindVertexArray(this._colorVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this._colorVbo);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 2 * 4, 0);
    gl.bindVertexArray(null);
  }

  private static initTexturePipeline(gl: WebGL2RenderingContext): void {
    const vs = `#version 300 es
layout(location = 0) in vec2 aPosition;
layout(location = 1) in vec2 aTexCoord;
uniform mat4 uMVP;
out vec2 vTexCoord;
void main() {
  gl_Position = uMVP * vec4(aPosition, 0.0, 1.0);
  vTexCoord = aTexCoord;
}`;
    const fs = `#version 300 es
precision highp float;
in vec2 vTexCoord;
out vec4 FragColor;
uniform sampler2D uTexture;
uniform vec4 uColor;
void main() {
  FragColor = texture(uTexture, vTexCoord) * uColor;
}`;
    this._textureProgram = createShaderProgram(gl, vs, fs);
    this._textureMvpLoc = gl.getUniformLocation(this._textureProgram, 'uMVP');
    this._textureColorLoc = gl.getUniformLocation(this._textureProgram, 'uColor');
    this._textureSamplerLoc = gl.getUniformLocation(this._textureProgram, 'uTexture');
    this._textureVao = gl.createVertexArray()!;
    this._textureVbo = gl.createBuffer()!;

    gl.bindVertexArray(this._textureVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this._textureVbo);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 4 * 4, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 4 * 4, 2 * 4);
    gl.bindVertexArray(null);
  }

  private static initVertexColorPipeline(gl: WebGL2RenderingContext): void {
    const vs = `#version 300 es
layout(location = 0) in vec2 aPosition;
layout(location = 1) in vec4 aColor;
uniform mat4 uMVP;
uniform float uDepth;
out vec4 vColor;
void main() {
  gl_Position = vec4((uMVP * vec4(aPosition, 0.0, 1.0)).xy, uDepth, 1.0);
  vColor = aColor;
}`;
    const fs = `#version 300 es
precision highp float;
in vec4 vColor;
out vec4 FragColor;
void main() {
  FragColor = vColor;
}`;
    this._vcProgram = createShaderProgram(gl, vs, fs);
    this._vcMvpLoc = gl.getUniformLocation(this._vcProgram, 'uMVP');
    this._vcDepthLoc = gl.getUniformLocation(this._vcProgram, 'uDepth');
    this._vcVao = gl.createVertexArray()!;
    this._vcVbo = gl.createBuffer()!;

    gl.bindVertexArray(this._vcVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this._vcVbo);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 6 * 4, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 6 * 4, 2 * 4);
    gl.bindVertexArray(null);
  }

  private static initDieCutPipeline(gl: WebGL2RenderingContext): void {
    const vs = `#version 300 es
layout(location = 0) in vec2 aPosition;
layout(location = 1) in vec2 aNormal;
layout(location = 2) in float aAlphaScale;
layout(location = 3) in float aIsInner;

uniform mat4 uMVP;
uniform float uDepth;
uniform vec4 uModelRot;

out vec2 vWorldNormal;
out float vIsInner;
out float vAlphaScale;

void main() {
  gl_Position = vec4((uMVP * vec4(aPosition, 0.0, 1.0)).xy, uDepth, 1.0);
  vec2 wn = vec2(
    uModelRot.x * aNormal.x + uModelRot.z * aNormal.y,
    uModelRot.y * aNormal.x + uModelRot.w * aNormal.y
  );
  // Preserve the length of aNormal (in [0, 1]) so tight convex ridges fade smoothly
  // instead of jumping discontinuously across zero when rotated into world space.
  float rotScale = length(uModelRot.xy);
  vWorldNormal = rotScale > 1e-5 ? wn / rotScale : aNormal;
  vIsInner = aIsInner;
  vAlphaScale = aAlphaScale;
}`;
    const fs = `#version 300 es
precision highp float;
in vec2 vWorldNormal;
in float vIsInner;
in float vAlphaScale;

uniform vec2 uLightDir;
uniform float uWoodFinish;
uniform float uOpacity;
out vec4 FragColor;

void main() {
  float u = clamp(vIsInner, 0.0, 1.0);
  float d = clamp(dot(vWorldNormal, uLightDir), -1.0, 1.0);
  float innerFade = 1.0 - u;
  float op = clamp(uOpacity, 0.0, 1.0);

  if (uWoodFinish >= 0.5) {
    float seamFactor = clamp(1.0 - u / 0.36, 0.0, 1.0);
    float seamAlpha = 0.62 * seamFactor * seamFactor;
    float ambientAlpha = 0.22 * (1.0 - d * d) * innerFade;
    float shadowAlpha = 0.62 * max(-d, 0.0) * innerFade;
    float highlightShape = smoothstep(0.18, 0.42, u) * innerFade;
    float highlightAlpha = 0.34 * max(d, 0.0) * highlightShape;

    float darkAlpha = clamp(seamAlpha + shadowAlpha + ambientAlpha, 0.0, 0.84);
    float net = highlightAlpha - darkAlpha;
    if (net > 0.0) {
      FragColor = vec4(vec3(1.0, 0.95, 0.85), net * op);
    } else {
      FragColor = vec4(vec3(0.16, 0.09, 0.04), -net * op);
    }
    return;
  }

  float seamFactor = clamp(1.0 - u / 0.22, 0.0, 1.0);
  float seamAlpha = 0.20 * seamFactor * seamFactor;

  float ambientAlpha = 0.18 * (1.0 - d * d) * innerFade;

  float shadowAlpha = 0.55 * max(-d, 0.0) * innerFade;

  float highlightShape = smoothstep(0.0, 0.20, u) * innerFade;
  float highlightAlpha = 0.60 * max(d, 0.0) * highlightShape;

  float darkAlpha = clamp(seamAlpha + shadowAlpha + ambientAlpha, 0.0, 0.75);
  float net = highlightAlpha - darkAlpha;
  if (net > 0.0) {
    FragColor = vec4(vec3(1.0), net * op);
  } else {
    FragColor = vec4(vec3(0.0), -net * op);
  }
}`;
    this._dcProgram = createShaderProgram(gl, vs, fs);
    this._dcMvpLoc = gl.getUniformLocation(this._dcProgram, 'uMVP');
    this._dcDepthLoc = gl.getUniformLocation(this._dcProgram, 'uDepth');
    this._dcModelLoc = gl.getUniformLocation(this._dcProgram, 'uModelRot');
    this._dcLightDirLoc = gl.getUniformLocation(this._dcProgram, 'uLightDir');
    this._dcWoodFinishLoc = gl.getUniformLocation(this._dcProgram, 'uWoodFinish');
    this._dcOpacityLoc = gl.getUniformLocation(this._dcProgram, 'uOpacity');
    this._dcVao = gl.createVertexArray()!;
    this._dcVbo = gl.createBuffer()!;

    gl.bindVertexArray(this._dcVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this._dcVbo);
    const stride = 6 * 4;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, stride, 2 * 4);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 1, gl.FLOAT, false, stride, 4 * 4);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 1, gl.FLOAT, false, stride, 5 * 4);
    gl.bindVertexArray(null);
  }

  private static initCutEdgePipeline(gl: WebGL2RenderingContext): void {
    const vs = `#version 300 es
layout(location = 0) in vec2 aPosition;
layout(location = 1) in vec2 aNormal;
layout(location = 2) in float aExtrude;

uniform mat4 uMVP;
uniform float uDepth;
uniform float uDepthSpan;
uniform vec4 uModelRot;
uniform vec2 uExtrudeClip;

out vec2 vWorldNormal;
out float vExtrude;

void main() {
  vec2 clipPos = (uMVP * vec4(aPosition, 0.0, 1.0)).xy + aExtrude * uExtrudeClip;
  gl_Position = vec4(clipPos, uDepth + aExtrude * uDepthSpan, 1.0);
  vec2 wn = vec2(
    uModelRot.x * aNormal.x + uModelRot.z * aNormal.y,
    uModelRot.y * aNormal.x + uModelRot.w * aNormal.y
  );
  float rotScale = length(uModelRot.xy);
  vWorldNormal = rotScale > 1e-5 ? wn / rotScale : aNormal;
  vExtrude = aExtrude;
}`;
    const fs = `#version 300 es
precision highp float;
in vec2 vWorldNormal;
in float vExtrude;

uniform vec2 uLightDir;
uniform float uWoodFinish;
uniform vec4 uFlatColor;
out vec4 FragColor;

void main() {
  if (uFlatColor.a > 0.0) {
    FragColor = uFlatColor;
    return;
  }
  float ndl = clamp(dot(normalize(vWorldNormal), uLightDir), -1.0, 1.0);
  float vertAO = 1.0 - 0.24 * vExtrude;
  if (uWoodFinish >= 0.5) {
    vec3 base = vec3(0.30, 0.20, 0.13);
    float shade = (0.78 + 0.34 * ndl) * vertAO;
    FragColor = vec4(clamp(base * shade, 0.0, 1.0), 1.0);
  } else {
    vec3 base = vec3(0.47, 0.52, 0.48);
    float shade = (0.76 + 0.32 * ndl) * vertAO;
    FragColor = vec4(clamp(base * shade, 0.0, 1.0), 1.0);
  }
}`;
    this._ceProgram = createShaderProgram(gl, vs, fs);
    this._ceMvpLoc = gl.getUniformLocation(this._ceProgram, 'uMVP');
    this._ceDepthLoc = gl.getUniformLocation(this._ceProgram, 'uDepth');
    this._ceDepthSpanLoc = gl.getUniformLocation(this._ceProgram, 'uDepthSpan');
    this._ceModelLoc = gl.getUniformLocation(this._ceProgram, 'uModelRot');
    this._ceExtrudeClipLoc = gl.getUniformLocation(this._ceProgram, 'uExtrudeClip');
    this._ceLightDirLoc = gl.getUniformLocation(this._ceProgram, 'uLightDir');
    this._ceWoodFinishLoc = gl.getUniformLocation(this._ceProgram, 'uWoodFinish');
    this._ceFlatColorLoc = gl.getUniformLocation(this._ceProgram, 'uFlatColor');
  }

  private static initRoundedBoxPipeline(gl: WebGL2RenderingContext): void {
    const vs = `#version 300 es
layout(location = 0) in vec2 aPosition;
uniform mat4 uMVP;
uniform vec2 uCenter;
out vec2 vLocalPos;
void main() {
  gl_Position = uMVP * vec4(aPosition, 0.0, 1.0);
  vLocalPos = aPosition - uCenter;
}`;
    const fs = `#version 300 es
precision highp float;
in vec2 vLocalPos;
out vec4 FragColor;

uniform vec2 uHalfSize;
uniform float uRadius;
uniform vec4 uFillColor;
uniform float uSheenStrength;
uniform vec4 uBorderColor;
uniform float uBorderWidth;
uniform vec4 uInnerRimColor;
uniform float uInnerRimWidth;
uniform vec4 uShadowColor;
uniform vec2 uShadowOffset;
uniform float uShadowBlur;

float sdRoundedBox(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + vec2(r);
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}

vec4 overPm(vec4 top, vec4 bot) {
  return top + bot * (1.0 - top.a);
}

void main() {
  float r = clamp(uRadius, 0.0, min(uHalfSize.x, uHalfSize.y));
  float d = sdRoundedBox(vLocalPos, uHalfSize, r);
  float px = max(length(vec2(dFdx(vLocalPos.x), dFdy(vLocalPos.x))), 1e-4);
  float fillMask = 1.0 - smoothstep(-0.5 * px, 0.5 * px, d);

  vec4 col = vec4(0.0);

  if (uShadowColor.a > 0.0 && uShadowBlur > 0.0) {
    float ds = sdRoundedBox(vLocalPos - uShadowOffset, uHalfSize, r);
    float u = clamp((ds + uShadowBlur * 0.25) / (uShadowBlur * 1.25), 0.0, 1.0);
    float falloff = (1.0 - u) * (1.0 - u) * (1.0 - u);
    float sAlpha = uShadowColor.a * falloff * (1.0 - fillMask);
    col = vec4(uShadowColor.rgb * sAlpha, sAlpha);
  }

  if (uFillColor.a > 0.0) {
    float fa = uFillColor.a * fillMask;
    vec4 fillPm = vec4(uFillColor.rgb * fa, fa);
    if (uSheenStrength > 0.0) {
      float ty = clamp((vLocalPos.y + uHalfSize.y) / max(2.0 * uHalfSize.y, 1e-4), 0.0, 1.0);
      float topA = (1.0 - ty) * 0.11 * uSheenStrength * fillMask;
      float botA = ty * 0.07 * uSheenStrength * fillMask;
      fillPm = overPm(vec4(vec3(1.0) * topA, topA), fillPm);
      fillPm = overPm(vec4(vec3(0.0), botA), fillPm);
    }
    col = overPm(fillPm, col);
  }

  if (uInnerRimColor.a > 0.0 && uInnerRimWidth > 0.0) {
    float outerEdge = -uBorderWidth;
    float innerEdge = -(uBorderWidth + uInnerRimWidth);
    float rimMask = smoothstep(innerEdge - 0.5 * px, innerEdge + 0.5 * px, d)
                  * (1.0 - smoothstep(outerEdge - 0.5 * px, outerEdge + 0.5 * px, d));
    float ra = uInnerRimColor.a * rimMask;
    col = overPm(vec4(uInnerRimColor.rgb * ra, ra), col);
  }

  if (uBorderColor.a > 0.0 && uBorderWidth > 0.0) {
    float bMask = smoothstep(-uBorderWidth - 0.5 * px, -uBorderWidth + 0.5 * px, d)
                * (1.0 - smoothstep(-0.5 * px, 0.5 * px, d));
    float ba = uBorderColor.a * bMask;
    col = overPm(vec4(uBorderColor.rgb * ba, ba), col);
  }

  if (col.a <= 0.001) discard;
  FragColor = vec4(col.rgb / col.a, col.a);
}`;
    this._rbProgram = createShaderProgram(gl, vs, fs);
    this._rbMvpLoc = gl.getUniformLocation(this._rbProgram, 'uMVP');
    this._rbCenterLoc = gl.getUniformLocation(this._rbProgram, 'uCenter');
    this._rbHalfSizeLoc = gl.getUniformLocation(this._rbProgram, 'uHalfSize');
    this._rbRadiusLoc = gl.getUniformLocation(this._rbProgram, 'uRadius');
    this._rbFillColorLoc = gl.getUniformLocation(this._rbProgram, 'uFillColor');
    this._rbSheenLoc = gl.getUniformLocation(this._rbProgram, 'uSheenStrength');
    this._rbBorderColorLoc = gl.getUniformLocation(this._rbProgram, 'uBorderColor');
    this._rbBorderWidthLoc = gl.getUniformLocation(this._rbProgram, 'uBorderWidth');
    this._rbInnerRimColorLoc = gl.getUniformLocation(this._rbProgram, 'uInnerRimColor');
    this._rbInnerRimWidthLoc = gl.getUniformLocation(this._rbProgram, 'uInnerRimWidth');
    this._rbShadowColorLoc = gl.getUniformLocation(this._rbProgram, 'uShadowColor');
    this._rbShadowOffsetLoc = gl.getUniformLocation(this._rbProgram, 'uShadowOffset');
    this._rbShadowBlurLoc = gl.getUniformLocation(this._rbProgram, 'uShadowBlur');

    this._rbVao = gl.createVertexArray()!;
    this._rbVbo = gl.createBuffer()!;
    gl.bindVertexArray(this._rbVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this._rbVbo);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 2 * 4, 0);
    gl.bindVertexArray(null);
  }

  public static drawRoundedBox(
    gl: WebGL2RenderingContext,
    mvp: Float32Array,
    opts: RoundedBoxOptions
  ): void {
    if (opts.width <= 0 || opts.height <= 0) return;
    this.ensureInitialized(gl);

    const halfW = opts.width * 0.5;
    const halfH = opts.height * 0.5;
    const cx = opts.x + halfW;
    const cy = opts.y + halfH;
    const radius = Math.max(0, Math.min(opts.radius, halfW, halfH));
    const shadowOffsetX = opts.shadowOffsetX ?? 0;
    const shadowOffsetY = opts.shadowOffsetY ?? 0;
    const shadowBlur = opts.shadowColor && opts.shadowColor.a > 0 ? Math.max(0, opts.shadowBlur ?? 0) : 0;
    const padExtra = Math.max(2, opts.borderWidth ?? 0);

    const x1 = opts.x - Math.max(0, shadowBlur - shadowOffsetX) - padExtra;
    const y1 = opts.y - Math.max(0, shadowBlur - shadowOffsetY) - padExtra;
    const x2 = opts.x + opts.width + Math.max(0, shadowBlur + shadowOffsetX) + padExtra;
    const y2 = opts.y + opts.height + Math.max(0, shadowBlur + shadowOffsetY) + padExtra;

    const q = this._rbQuadData;
    q[0] = x1; q[1] = y1;
    q[2] = x2; q[3] = y1;
    q[4] = x1; q[5] = y2;
    q[6] = x2; q[7] = y1;
    q[8] = x2; q[9] = y2;
    q[10] = x1; q[11] = y2;

    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(this._rbProgram);
    gl.uniformMatrix4fv(this._rbMvpLoc, false, mvp);
    gl.uniform2f(this._rbCenterLoc, cx, cy);
    gl.uniform2f(this._rbHalfSizeLoc, halfW, halfH);
    gl.uniform1f(this._rbRadiusLoc, radius);

    const fc = opts.fillColor;
    gl.uniform4f(this._rbFillColorLoc, fc ? fc.r / 255 : 0, fc ? fc.g / 255 : 0, fc ? fc.b / 255 : 0, fc ? fc.a / 255 : 0);
    gl.uniform1f(this._rbSheenLoc, opts.sheenStrength ?? 0);

    const bc = opts.borderColor;
    gl.uniform4f(this._rbBorderColorLoc, bc ? bc.r / 255 : 0, bc ? bc.g / 255 : 0, bc ? bc.b / 255 : 0, bc ? bc.a / 255 : 0);
    gl.uniform1f(this._rbBorderWidthLoc, opts.borderWidth ?? 0);

    const ic = opts.innerRimColor;
    gl.uniform4f(this._rbInnerRimColorLoc, ic ? ic.r / 255 : 0, ic ? ic.g / 255 : 0, ic ? ic.b / 255 : 0, ic ? ic.a / 255 : 0);
    gl.uniform1f(this._rbInnerRimWidthLoc, opts.innerRimWidth ?? 0);

    const sc = opts.shadowColor;
    gl.uniform4f(this._rbShadowColorLoc, sc ? sc.r / 255 : 0, sc ? sc.g / 255 : 0, sc ? sc.b / 255 : 0, sc ? sc.a / 255 : 0);
    gl.uniform2f(this._rbShadowOffsetLoc, shadowOffsetX, shadowOffsetY);
    gl.uniform1f(this._rbShadowBlurLoc, shadowBlur);

    gl.bindVertexArray(this._rbVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this._rbVbo);
    gl.bufferData(gl.ARRAY_BUFFER, q, gl.DYNAMIC_DRAW);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    gl.bindVertexArray(null);
    gl.useProgram(null);
  }

  private static initShadowBlurPipeline(gl: WebGL2RenderingContext): void {
    const vs = `#version 300 es
layout(location = 0) in vec2 aPosition;
layout(location = 1) in vec2 aTexCoord;
out vec2 vTexCoord;
void main() {
  gl_Position = vec4(aPosition, 0.0, 1.0);
  vTexCoord = aTexCoord;
}`;
    const fs = `#version 300 es
precision highp float;
in vec2 vTexCoord;
out vec4 FragColor;

uniform sampler2D uTexture;
uniform vec2 uDirection;
uniform vec2 uTexelSize;
uniform float uBlurTexels;
uniform vec4 uColor;

float sampleAlpha(vec2 uv) {
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return 0.0;
  return texture(uTexture, uv).a;
}

void main() {
  float sigma = max(uBlurTexels / 2.2, 0.75);
  float invTwoSigma2 = 1.0 / (2.0 * sigma * sigma);
  float stepSize = max(uBlurTexels / 6.0, 0.75);
  int maxTap = min(10, int(ceil((sigma * 2.6) / stepSize)));

  float acc = sampleAlpha(vTexCoord);
  float wSum = 1.0;

  for (int i = 1; i <= 10; i++) {
    if (i > maxTap) break;
    float dist = float(i) * stepSize;
    float w = exp(-dist * dist * invTwoSigma2);
    vec2 off = uDirection * (dist * uTexelSize);
    acc += (sampleAlpha(vTexCoord + off) + sampleAlpha(vTexCoord - off)) * w;
    wSum += 2.0 * w;
  }

  float a = (acc / wSum) * uColor.a;
  if (a <= 0.001) discard;
  FragColor = vec4(uColor.rgb, a);
}`;
    this._blurProgram = createShaderProgram(gl, vs, fs);
    this._blurTexLoc = gl.getUniformLocation(this._blurProgram, 'uTexture');
    this._blurDirLoc = gl.getUniformLocation(this._blurProgram, 'uDirection');
    this._blurTexelLoc = gl.getUniformLocation(this._blurProgram, 'uTexelSize');
    this._blurRadiusLoc = gl.getUniformLocation(this._blurProgram, 'uBlurTexels');
    this._blurColorLoc = gl.getUniformLocation(this._blurProgram, 'uColor');

    const quad = new Float32Array([
      -1, -1, 0, 0,
       1, -1, 1, 0,
      -1,  1, 0, 1,
       1, -1, 1, 0,
       1,  1, 1, 1,
      -1,  1, 0, 1,
    ]);
    this._blurQuadVao = gl.createVertexArray()!;
    this._blurQuadVbo = gl.createBuffer()!;
    gl.bindVertexArray(this._blurQuadVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this._blurQuadVbo);
    gl.bufferData(gl.ARRAY_BUFFER, quad, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 4 * 4, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 4 * 4, 2 * 4);
    gl.bindVertexArray(null);
  }

  private static createShadowTarget(
    gl: WebGL2RenderingContext,
    width: number,
    height: number
  ): { fbo: WebGLFramebuffer; tex: WebGLTexture } | null {
    const tex = gl.createTexture();
    const fbo = gl.createFramebuffer();
    if (!tex || !fbo) {
      if (tex) gl.deleteTexture(tex);
      if (fbo) gl.deleteFramebuffer(fbo);
      return null;
    }
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindTexture(gl.TEXTURE_2D, null);

    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    const complete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    if (!complete) {
      gl.deleteFramebuffer(fbo);
      gl.deleteTexture(tex);
      return null;
    }
    return { fbo, tex };
  }

  private static ensureShadowFbos(gl: WebGL2RenderingContext, width: number, height: number): boolean {
    if (this._shadowFboA && this._shadowFboB && this._shadowW === width && this._shadowH === height) {
      return true;
    }
    if (this._shadowFboA) gl.deleteFramebuffer(this._shadowFboA);
    if (this._shadowTexA) gl.deleteTexture(this._shadowTexA);
    if (this._shadowFboB) gl.deleteFramebuffer(this._shadowFboB);
    if (this._shadowTexB) gl.deleteTexture(this._shadowTexB);
    if (this._shadowMsaaFbo) gl.deleteFramebuffer(this._shadowMsaaFbo);
    if (this._shadowMsaaRb) gl.deleteRenderbuffer(this._shadowMsaaRb);
    this._shadowFboA = null;
    this._shadowTexA = null;
    this._shadowFboB = null;
    this._shadowTexB = null;
    this._shadowMsaaFbo = null;
    this._shadowMsaaRb = null;
    this._shadowW = 0;
    this._shadowH = 0;

    const a = this.createShadowTarget(gl, width, height);
    const b = a ? this.createShadowTarget(gl, width, height) : null;
    if (!a || !b) {
      if (a) {
        gl.deleteFramebuffer(a.fbo);
        gl.deleteTexture(a.tex);
      }
      return false;
    }

    const maxSamples = gl.getParameter(gl.MAX_SAMPLES) || 0;
    const samples = Math.min(4, maxSamples);
    if (samples > 0) {
      const msaaFbo = gl.createFramebuffer();
      const msaaRb = gl.createRenderbuffer();
      if (msaaFbo && msaaRb) {
        gl.bindRenderbuffer(gl.RENDERBUFFER, msaaRb);
        gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.RGBA8, width, height);
        gl.bindFramebuffer(gl.FRAMEBUFFER, msaaFbo);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, msaaRb);
        if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE) {
          this._shadowMsaaFbo = msaaFbo;
          this._shadowMsaaRb = msaaRb;
        } else {
          gl.deleteFramebuffer(msaaFbo);
          gl.deleteRenderbuffer(msaaRb);
        }
      } else {
        if (msaaFbo) gl.deleteFramebuffer(msaaFbo);
        if (msaaRb) gl.deleteRenderbuffer(msaaRb);
      }
      gl.bindRenderbuffer(gl.RENDERBUFFER, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }

    this._shadowFboA = a.fbo;
    this._shadowTexA = a.tex;
    this._shadowFboB = b.fbo;
    this._shadowTexB = b.tex;
    this._shadowW = width;
    this._shadowH = height;
    return true;
  }

  /**
   * Begins offscreen silhouette capture for a soft Gaussian drop shadow.
   * Draw lifted silhouettes with `drawVaoTrianglesBatched`, then call `endSoftShadowPass`.
   */
  public static beginSoftShadowPass(
    gl: WebGL2RenderingContext,
    cssWidth: number,
    cssHeight: number,
    targetFbo?: WebGLFramebuffer | null
  ): boolean {
    this.ensureInitialized(gl);
    const prevFbo = targetFbo !== undefined ? targetFbo : (gl.getParameter(gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null);
    const sw = Math.max(1, Math.ceil(cssWidth * SHADOW_BUFFER_SCALE));
    const sh = Math.max(1, Math.ceil(cssHeight * SHADOW_BUFFER_SCALE));
    if (!this.ensureShadowFbos(gl, sw, sh)) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, prevFbo);
      return false;
    }

    this._shadowTargetFbo = prevFbo;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this._shadowMsaaFbo ?? this._shadowFboA);
    gl.viewport(0, 0, sw, sh);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(this._colorProgram);
    gl.uniform4f(this._colorColorLoc, 0, 0, 0, 1);
    return true;
  }

  /**
   * Applies a 2-pass separable Gaussian blur to the captured shadow silhouette
   * and composites the resulting soft shadow onto the previously active framebuffer.
   */
  public static endSoftShadowPass(
    gl: WebGL2RenderingContext,
    fbWidth: number,
    fbHeight: number,
    blurCssPx: number,
    shadowColor: Color
  ): void {
    const sw = this._shadowW;
    const sh = this._shadowH;
    const blurTexels = Math.max(1.0, blurCssPx * SHADOW_BUFFER_SCALE);

    if (this._shadowMsaaFbo) {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this._shadowMsaaFbo);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this._shadowFboA);
      gl.blitFramebuffer(0, 0, sw, sh, 0, 0, sw, sh, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    }

    gl.useProgram(this._blurProgram);
    gl.bindVertexArray(this._blurQuadVao);
    gl.activeTexture(gl.TEXTURE0);
    gl.uniform1i(this._blurTexLoc, 0);
    gl.uniform2f(this._blurTexelLoc, 1 / sw, 1 / sh);
    gl.uniform1f(this._blurRadiusLoc, blurTexels);

    // Pass 1: Horizontal Gaussian blur (_shadowTexA -> _shadowFboB)
    gl.bindFramebuffer(gl.FRAMEBUFFER, this._shadowFboB);
    gl.viewport(0, 0, sw, sh);
    gl.disable(gl.BLEND);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.bindTexture(gl.TEXTURE_2D, this._shadowTexA);
    gl.uniform2f(this._blurDirLoc, 1, 0);
    gl.uniform4f(this._blurColorLoc, 1, 1, 1, 1);
    gl.drawArrays(gl.TRIANGLES, 0, 6);

    // Pass 2: Vertical Gaussian blur + composite (_shadowTexB -> previous framebuffer)
    gl.bindFramebuffer(gl.FRAMEBUFFER, this._shadowTargetFbo);
    this._shadowTargetFbo = null;
    gl.viewport(0, 0, fbWidth, fbHeight);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindTexture(gl.TEXTURE_2D, this._shadowTexB);
    gl.uniform2f(this._blurDirLoc, 0, 1);
    gl.uniform4f(
      this._blurColorLoc,
      shadowColor.r / 255,
      shadowColor.g / 255,
      shadowColor.b / 255,
      shadowColor.a / 255
    );
    gl.drawArrays(gl.TRIANGLES, 0, 6);

    gl.bindVertexArray(null);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.useProgram(null);
  }

  public static drawVertexColorTriangles(
    gl: WebGL2RenderingContext,
    mvp: Float32Array,
    vertexData: Float32Array,
    primitiveType: number = gl.TRIANGLES,
    depth = 0
  ): void {
    if (vertexData.length < 6) return;
    this.ensureInitialized(gl);

    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(this._vcProgram);
    gl.uniformMatrix4fv(this._vcMvpLoc, false, mvp);
    gl.uniform1f(this._vcDepthLoc, depth);

    gl.bindVertexArray(this._vcVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this._vcVbo);
    gl.bufferData(gl.ARRAY_BUFFER, vertexData, gl.DYNAMIC_DRAW);
    gl.drawArrays(primitiveType, 0, vertexData.length / 6);
    gl.bindVertexArray(null);
    gl.useProgram(null);
  }

  public static drawDieCutBevel(
    gl: WebGL2RenderingContext,
    mvp: Float32Array,
    modelMatrix: Float32Array,
    vertexData: Float32Array,
    vertexCount: number,
    lightDirX: number,
    lightDirY: number,
    woodFinish = false,
    opacity = 1.0
  ): void {
    if (vertexCount < 3) return;
    this.ensureInitialized(gl);

    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(this._dcProgram);
    gl.uniformMatrix4fv(this._dcMvpLoc, false, mvp);
    gl.uniform1f(this._dcDepthLoc, 0);
    gl.uniform4f(this._dcModelLoc, modelMatrix[0], modelMatrix[1], modelMatrix[4], modelMatrix[5]);
    gl.uniform2f(this._dcLightDirLoc, lightDirX, lightDirY);
    gl.uniform1f(this._dcWoodFinishLoc, woodFinish ? 1.0 : 0.0);
    gl.uniform1f(this._dcOpacityLoc, Math.max(0, Math.min(1, opacity)));

    gl.bindVertexArray(this._dcVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this._dcVbo);
    gl.bufferData(gl.ARRAY_BUFFER, vertexData, gl.DYNAMIC_DRAW);
    gl.drawArrays(gl.TRIANGLES, 0, vertexCount);
    gl.bindVertexArray(null);
    gl.useProgram(null);
  }

  public static beginDieCutBatch(
    gl: WebGL2RenderingContext,
    lightDirX: number,
    lightDirY: number,
    woodFinish = false,
    opacity = 1.0
  ): void {
    this.ensureInitialized(gl);
    gl.useProgram(this._dcProgram);
    gl.uniform2f(this._dcLightDirLoc, lightDirX, lightDirY);
    gl.uniform1f(this._dcWoodFinishLoc, woodFinish ? 1.0 : 0.0);
    gl.uniform1f(this._dcOpacityLoc, Math.max(0, Math.min(1, opacity)));
  }

  public static createTriangleVao(gl: WebGL2RenderingContext, vbo: WebGLBuffer): WebGLVertexArrayObject {
    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);
    gl.bindVertexArray(null);
    return vao;
  }

  public static createIndexedTriangleVao(
    gl: WebGL2RenderingContext,
    vbo: WebGLBuffer,
    ebo: WebGLBuffer
  ): WebGLVertexArrayObject {
    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ebo);
    gl.bindVertexArray(null);
    return vao;
  }

  public static createIndexedTexturedVao(
    gl: WebGL2RenderingContext,
    vbo: WebGLBuffer,
    ebo: WebGLBuffer
  ): WebGLVertexArrayObject {
    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 4 * 4, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 4 * 4, 2 * 4);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ebo);
    gl.bindVertexArray(null);
    return vao;
  }

  public static createDieCutVao(gl: WebGL2RenderingContext, vbo: WebGLBuffer): WebGLVertexArrayObject {
    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    const stride = 6 * 4;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, stride, 2 * 4);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 1, gl.FLOAT, false, stride, 4 * 4);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 1, gl.FLOAT, false, stride, 5 * 4);
    gl.bindVertexArray(null);
    return vao;
  }

  public static drawDieCutBevelVaoBatched(
    gl: WebGL2RenderingContext,
    mvp: Float32Array,
    modelMatrix: Float32Array,
    vao: WebGLVertexArrayObject,
    vertexCount: number,
    depth = 0,
    firstVertex = 0
  ): void {
    if (vertexCount < 3) return;
    gl.uniformMatrix4fv(this._dcMvpLoc, false, mvp);
    gl.uniform1f(this._dcDepthLoc, depth);
    gl.uniform4f(this._dcModelLoc, modelMatrix[0], modelMatrix[1], modelMatrix[4], modelMatrix[5]);
    gl.bindVertexArray(vao);
    gl.drawArrays(gl.TRIANGLES, firstVertex, vertexCount);
  }

  public static drawDieCutBevelVao(
    gl: WebGL2RenderingContext,
    mvp: Float32Array,
    modelMatrix: Float32Array,
    vao: WebGLVertexArrayObject,
    vertexCount: number,
    lightDirX: number,
    lightDirY: number,
    woodFinish = false,
    opacity = 1.0
  ): void {
    if (vertexCount < 2) return;
    this.beginDieCutBatch(gl, lightDirX, lightDirY, woodFinish, opacity);
    this.drawDieCutBevelVaoBatched(gl, mvp, modelMatrix, vao, vertexCount);
  }

  public static createCutEdgeVao(gl: WebGL2RenderingContext, vbo: WebGLBuffer): WebGLVertexArrayObject {
    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    const stride = 5 * 4;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, stride, 2 * 4);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 1, gl.FLOAT, false, stride, 4 * 4);
    gl.bindVertexArray(null);
    return vao;
  }

  public static beginCutEdgeBatch(
    gl: WebGL2RenderingContext,
    extrudeClipX: number,
    extrudeClipY: number,
    lightDirX: number,
    lightDirY: number,
    woodFinish = false
  ): void {
    this.ensureInitialized(gl);
    gl.useProgram(this._ceProgram);
    gl.uniform2f(this._ceExtrudeClipLoc, extrudeClipX, extrudeClipY);
    gl.uniform2f(this._ceLightDirLoc, lightDirX, lightDirY);
    gl.uniform1f(this._ceWoodFinishLoc, woodFinish ? 1.0 : 0.0);
    gl.uniform4f(this._ceFlatColorLoc, 0, 0, 0, 0);
  }

  public static beginCutEdgeWireframeBatch(
    gl: WebGL2RenderingContext,
    extrudeClipX: number,
    extrudeClipY: number,
    color: Color
  ): void {
    this.ensureInitialized(gl);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(this._ceProgram);
    gl.uniform2f(this._ceExtrudeClipLoc, extrudeClipX, extrudeClipY);
    gl.uniform2f(this._ceLightDirLoc, -0.7071, -0.7071);
    gl.uniform1f(this._ceWoodFinishLoc, 0.0);
    gl.uniform4f(this._ceFlatColorLoc, color.r / 255, color.g / 255, color.b / 255, color.a / 255);
  }

  public static drawCutEdgeWireframeVaoBatched(
    gl: WebGL2RenderingContext,
    mvp: Float32Array,
    modelMatrix: Float32Array,
    vao: WebGLVertexArrayObject,
    vertexCount: number,
    depth = 0,
    depthSpan = 0,
    firstVertex = 0
  ): void {
    const triCount = Math.floor(vertexCount / 3);
    if (triCount <= 0) return;
    gl.uniformMatrix4fv(this._ceMvpLoc, false, mvp);
    gl.uniform1f(this._ceDepthLoc, depth);
    gl.uniform1f(this._ceDepthSpanLoc, depthSpan);
    gl.uniform4f(this._ceModelLoc, modelMatrix[0], modelMatrix[1], modelMatrix[4], modelMatrix[5]);
    gl.bindVertexArray(vao);
    const ebo = this.ensureWireframeEbo(gl, firstVertex + triCount * 3);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ebo);
    gl.drawElements(gl.LINES, triCount * 6, gl.UNSIGNED_INT, firstVertex * 2 * 4);
  }

  public static drawCutEdgeVaoBatched(
    gl: WebGL2RenderingContext,
    mvp: Float32Array,
    modelMatrix: Float32Array,
    vao: WebGLVertexArrayObject,
    vertexCount: number,
    depth = 0,
    depthSpan = 0,
    firstVertex = 0
  ): void {
    if (vertexCount < 3) return;
    gl.uniformMatrix4fv(this._ceMvpLoc, false, mvp);
    gl.uniform1f(this._ceDepthLoc, depth);
    gl.uniform1f(this._ceDepthSpanLoc, depthSpan);
    gl.uniform4f(this._ceModelLoc, modelMatrix[0], modelMatrix[1], modelMatrix[4], modelMatrix[5]);
    gl.bindVertexArray(vao);
    gl.drawArrays(gl.TRIANGLES, firstVertex, vertexCount);
  }

  public static drawVaoTriangles(
    gl: WebGL2RenderingContext,
    mvp: Float32Array,
    color: Color,
    vao: WebGLVertexArrayObject,
    vertexCount: number
  ): void {
    if (vertexCount <= 0) return;
    this.ensureInitialized(gl);

    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(this._colorProgram);
    gl.uniformMatrix4fv(this._colorMvpLoc, false, mvp);
    gl.uniform4f(this._colorColorLoc, color.r / 255, color.g / 255, color.b / 255, color.a / 255);

    gl.bindVertexArray(vao);
    gl.drawArrays(gl.TRIANGLES, 0, vertexCount);
    gl.bindVertexArray(null);
    gl.useProgram(null);
  }

  public static beginColorBatch(gl: WebGL2RenderingContext): void {
    this.ensureInitialized(gl);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(this._colorProgram);
  }

  public static beginWireframeBatch(gl: WebGL2RenderingContext): void {
    this.beginColorBatch(gl);
  }

  private static ensureWireframeEbo(gl: WebGL2RenderingContext, neededVerts: number): WebGLBuffer {
    const alignedNeeded = Math.ceil(neededVerts / 3) * 3;
    if (!this._wireframeEbo) {
      this._wireframeEbo = gl.createBuffer()!;
    }
    if (alignedNeeded > this._wireframeEboVertCapacity) {
      const targetVerts = Math.max(3000, alignedNeeded, this._wireframeEboVertCapacity * 2);
      const triCount = Math.ceil(targetVerts / 3);
      const indices = new Uint32Array(triCount * 6);
      for (let t = 0; t < triCount; t++) {
        const v = t * 3;
        const i = t * 6;
        indices[i] = v;
        indices[i + 1] = v + 1;
        indices[i + 2] = v + 1;
        indices[i + 3] = v + 2;
        indices[i + 4] = v + 2;
        indices[i + 5] = v;
      }
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this._wireframeEbo);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
      this._wireframeEboVertCapacity = triCount * 3;
    }
    return this._wireframeEbo;
  }

  public static drawWireframeVaoBatched(
    gl: WebGL2RenderingContext,
    mvp: Float32Array,
    r: number,
    g: number,
    b: number,
    a: number,
    vao: WebGLVertexArrayObject,
    vertexCount: number,
    firstVertex = 0
  ): void {
    const triCount = Math.floor(vertexCount / 3);
    if (triCount <= 0) return;
    gl.uniformMatrix4fv(this._colorMvpLoc, false, mvp);
    gl.uniform4f(this._colorColorLoc, r, g, b, a);
    gl.bindVertexArray(vao);
    const ebo = this.ensureWireframeEbo(gl, firstVertex + triCount * 3);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ebo);
    gl.drawElements(gl.LINES, triCount * 6, gl.UNSIGNED_INT, firstVertex * 2 * 4);
  }

  public static drawIndexedWireframeVaoBatched(
    gl: WebGL2RenderingContext,
    mvp: Float32Array,
    r: number,
    g: number,
    b: number,
    a: number,
    vao: WebGLVertexArrayObject,
    indexCount: number,
    indexType: number,
    byteOffset = 0
  ): void {
    if (indexCount <= 0) return;
    gl.uniformMatrix4fv(this._colorMvpLoc, false, mvp);
    gl.uniform4f(this._colorColorLoc, r, g, b, a);
    gl.bindVertexArray(vao);
    gl.drawElements(gl.LINES, indexCount, indexType, byteOffset);
  }

  public static drawDynamicBatched(
    gl: WebGL2RenderingContext,
    mvp: Float32Array,
    r: number,
    g: number,
    b: number,
    a: number,
    primitiveType: number,
    coords: Float32Array
  ): void {
    if (coords.length < 2) return;
    gl.uniformMatrix4fv(this._colorMvpLoc, false, mvp);
    gl.uniform4f(this._colorColorLoc, r, g, b, a);
    gl.bindVertexArray(this._colorVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this._colorVbo);
    gl.bufferData(gl.ARRAY_BUFFER, coords, gl.DYNAMIC_DRAW);
    gl.drawArrays(primitiveType, 0, coords.length / 2);
  }

  public static drawShadowVaoBatched(
    gl: WebGL2RenderingContext,
    mvp: Float32Array,
    vao: WebGLVertexArrayObject,
    vertexCount: number,
    firstVertex = 0
  ): void {
    if (vertexCount <= 0) return;
    gl.uniformMatrix4fv(this._colorMvpLoc, false, mvp);
    gl.bindVertexArray(vao);
    gl.drawArrays(gl.TRIANGLES, firstVertex, vertexCount);
  }

  public static drawIndexedShadowVaoBatched(
    gl: WebGL2RenderingContext,
    mvp: Float32Array,
    vao: WebGLVertexArrayObject,
    indexCount: number,
    indexType: number,
    byteOffset = 0
  ): void {
    if (indexCount <= 0) return;
    gl.uniformMatrix4fv(this._colorMvpLoc, false, mvp);
    gl.bindVertexArray(vao);
    gl.drawElements(gl.TRIANGLES, indexCount, indexType, byteOffset);
  }

  public static drawVaoTrianglesBatched(
    gl: WebGL2RenderingContext,
    mvp: Float32Array,
    r: number,
    g: number,
    b: number,
    a: number,
    vao: WebGLVertexArrayObject,
    vertexCount: number,
    firstVertex = 0
  ): void {
    if (vertexCount <= 0) return;
    gl.uniformMatrix4fv(this._colorMvpLoc, false, mvp);
    gl.uniform4f(this._colorColorLoc, r, g, b, a);
    gl.bindVertexArray(vao);
    gl.drawArrays(gl.TRIANGLES, firstVertex, vertexCount);
  }

  public static drawIndexedVaoTrianglesBatched(
    gl: WebGL2RenderingContext,
    mvp: Float32Array,
    r: number,
    g: number,
    b: number,
    a: number,
    vao: WebGLVertexArrayObject,
    indexCount: number,
    indexType: number,
    byteOffset = 0
  ): void {
    if (indexCount <= 0) return;
    gl.uniformMatrix4fv(this._colorMvpLoc, false, mvp);
    gl.uniform4f(this._colorColorLoc, r, g, b, a);
    gl.bindVertexArray(vao);
    gl.drawElements(gl.TRIANGLES, indexCount, indexType, byteOffset);
  }

  public static beginVertexColorBatch(gl: WebGL2RenderingContext): void {
    this.ensureInitialized(gl);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(this._vcProgram);
  }

  /** Draws pre-built vertex-color triangles; `vertexCount` is the number of vertices. */
  public static drawVertexColorTrianglesVao(
    gl: WebGL2RenderingContext,
    mvp: Float32Array,
    vao: WebGLVertexArrayObject,
    vertexCount: number,
    depth = 0
  ): void {
    gl.uniformMatrix4fv(this._vcMvpLoc, false, mvp);
    gl.uniform1f(this._vcDepthLoc, depth);
    gl.bindVertexArray(vao);
    gl.drawArrays(gl.TRIANGLES, 0, vertexCount);
  }

  /** Draws pre-built vertex-color triangle strips; `ranges` holds (first, count) pairs. */
  public static drawVertexColorStripRanges(
    gl: WebGL2RenderingContext,
    mvp: Float32Array,
    vao: WebGLVertexArrayObject,
    ranges: number[],
    depth = 0
  ): void {
    gl.uniformMatrix4fv(this._vcMvpLoc, false, mvp);
    gl.uniform1f(this._vcDepthLoc, depth);
    gl.bindVertexArray(vao);
    for (let i = 0; i < ranges.length; i += 2) {
      gl.drawArrays(gl.TRIANGLE_STRIP, ranges[i], ranges[i + 1]);
    }
  }

  /** Creates a VAO matching the vertex-color pipeline layout (position vec2 + color vec4) for the given buffer. */
  public static createVertexColorVao(gl: WebGL2RenderingContext, vbo: WebGLBuffer): WebGLVertexArrayObject {
    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 6 * 4, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 6 * 4, 2 * 4);
    gl.bindVertexArray(null);
    return vao;
  }

  public static drawDynamic(
    gl: WebGL2RenderingContext,
    mvp: Float32Array,
    color: Color,
    primitiveType: number,
    coords: Float32Array
  ): void {
    if (coords.length < 2) return;
    this.ensureInitialized(gl);

    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(this._colorProgram);
    gl.uniformMatrix4fv(this._colorMvpLoc, false, mvp);
    gl.uniform4f(this._colorColorLoc, color.r / 255, color.g / 255, color.b / 255, color.a / 255);

    gl.bindVertexArray(this._colorVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this._colorVbo);
    gl.bufferData(gl.ARRAY_BUFFER, coords, gl.DYNAMIC_DRAW);
    gl.drawArrays(primitiveType, 0, coords.length / 2);
    gl.bindVertexArray(null);
    gl.useProgram(null);
  }

  public static drawRectangle(
    gl: WebGL2RenderingContext,
    mvp: Float32Array,
    color: Color,
    x: number,
    y: number,
    width: number,
    height: number
  ): void {
    this.drawDynamic(
      gl,
      mvp,
      color,
      gl.LINE_LOOP,
      new Float32Array([x, y, x + width, y, x + width, y + height, x, y + height])
    );
  }

  public static drawThickRectangle(
    gl: WebGL2RenderingContext,
    mvp: Float32Array,
    color: Color,
    x: number,
    y: number,
    width: number,
    height: number,
    thickness: number
  ): void {
    if (thickness <= 1) {
      this.drawRectangle(gl, mvp, color, x, y, width, height);
      return;
    }
    const x1 = x - 0.5;
    const y1 = y - 0.5;
    const x2 = x + width + 0.5;
    const y2 = y + height + 0.5;
    const coords = new Float32Array([
      // Top
      x1, y1, x2, y1, x2, y1 + thickness,
      x1, y1, x2, y1 + thickness, x1, y1 + thickness,
      // Bottom
      x1, y2 - thickness, x2, y2 - thickness, x2, y2,
      x1, y2 - thickness, x2, y2, x1, y2,
      // Left
      x1, y1 + thickness, x1 + thickness, y1 + thickness, x1 + thickness, y2 - thickness,
      x1, y1 + thickness, x1 + thickness, y2 - thickness, x1, y2 - thickness,
      // Right
      x2 - thickness, y1 + thickness, x2, y1 + thickness, x2, y2 - thickness,
      x2 - thickness, y1 + thickness, x2, y2 - thickness, x2 - thickness, y2 - thickness,
    ]);
    this.drawDynamic(gl, mvp, color, gl.TRIANGLES, coords);
  }

  public static fillRectangle(
    gl: WebGL2RenderingContext,
    mvp: Float32Array,
    color: Color,
    x: number,
    y: number,
    width: number,
    height: number
  ): void {
    const coords = new Float32Array([
      x, y, x + width, y, x, y + height,
      x + width, y, x + width, y + height, x, y + height,
    ]);
    this.drawDynamic(gl, mvp, color, gl.TRIANGLES, coords);
  }

  public static drawLine(
    gl: WebGL2RenderingContext,
    mvp: Float32Array,
    color: Color,
    x1: number,
    y1: number,
    x2: number,
    y2: number
  ): void {
    this.drawDynamic(gl, mvp, color, gl.LINES, new Float32Array([x1, y1, x2, y2]));
  }

  public static drawLineLoop(
    gl: WebGL2RenderingContext,
    mvp: Float32Array,
    color: Color,
    coords: Float32Array
  ): void {
    this.drawDynamic(gl, mvp, color, gl.LINE_LOOP, coords);
  }

  public static drawTriangleStrip(
    gl: WebGL2RenderingContext,
    mvp: Float32Array,
    color: Color,
    coords: Float32Array
  ): void {
    this.drawDynamic(gl, mvp, color, gl.TRIANGLE_STRIP, coords);
  }

  public static drawTexture(
    gl: WebGL2RenderingContext,
    mvp: Float32Array,
    texture: WebGLTexture,
    x: number,
    y: number,
    width: number,
    height: number,
    uMin: number,
    uMax: number,
    vMin: number,
    vMax: number,
    color: Color = { r: 255, g: 255, b: 255, a: 255 }
  ): void {
    this.ensureInitialized(gl);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    gl.useProgram(this._textureProgram);
    gl.uniformMatrix4fv(this._textureMvpLoc, false, mvp);
    gl.uniform4f(this._textureColorLoc, color.r / 255, color.g / 255, color.b / 255, color.a / 255);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.uniform1i(this._textureSamplerLoc, 0);

    const data = new Float32Array([
      x, y, uMin, vMin,
      x + width, y, uMax, vMin,
      x, y + height, uMin, vMax,
      x + width, y, uMax, vMin,
      x + width, y + height, uMax, vMax,
      x, y + height, uMin, vMax,
    ]);

    gl.bindVertexArray(this._textureVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this._textureVbo);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    gl.bindVertexArray(null);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.useProgram(null);
  }

  public static drawTexturedTriangles(
    gl: WebGL2RenderingContext,
    mvp: Float32Array,
    texture: WebGLTexture,
    data: Float32Array,
    vertexCount: number,
    color: Color = { r: 255, g: 255, b: 255, a: 255 }
  ): void {
    if (vertexCount <= 0) return;
    this.ensureInitialized(gl);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    gl.useProgram(this._textureProgram);
    gl.uniformMatrix4fv(this._textureMvpLoc, false, mvp);
    gl.uniform4f(this._textureColorLoc, color.r / 255, color.g / 255, color.b / 255, color.a / 255);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.uniform1i(this._textureSamplerLoc, 0);

    gl.bindVertexArray(this._textureVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this._textureVbo);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
    gl.drawArrays(gl.TRIANGLES, 0, vertexCount);
    gl.bindVertexArray(null);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.useProgram(null);
  }

  public static drawIndexedTexturedTrianglesVao(
    gl: WebGL2RenderingContext,
    mvp: Float32Array,
    texture: WebGLTexture,
    vao: WebGLVertexArrayObject,
    indexCount: number,
    indexType: number,
    color: Color = { r: 255, g: 255, b: 255, a: 255 }
  ): void {
    if (indexCount <= 0) return;
    this.ensureInitialized(gl);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    gl.useProgram(this._textureProgram);
    gl.uniformMatrix4fv(this._textureMvpLoc, false, mvp);
    gl.uniform4f(this._textureColorLoc, color.r / 255, color.g / 255, color.b / 255, color.a / 255);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.uniform1i(this._textureSamplerLoc, 0);

    gl.bindVertexArray(vao);
    gl.drawElements(gl.TRIANGLES, indexCount, indexType, 0);
    gl.bindVertexArray(null);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.useProgram(null);
  }

  public static drawFullscreenTexture(
    gl: WebGL2RenderingContext,
    texture: WebGLTexture,
    premultipliedBlend = false
  ): void {
    this.ensureInitialized(gl);
    if (premultipliedBlend) {
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    } else {
      gl.disable(gl.BLEND);
    }
    gl.disable(gl.DEPTH_TEST);

    gl.useProgram(this._textureProgram);
    gl.uniformMatrix4fv(this._textureMvpLoc, false, new Float32Array([
      1, 0, 0, 0,
      0, 1, 0, 0,
      0, 0, 1, 0,
      0, 0, 0, 1,
    ]));
    gl.uniform4f(this._textureColorLoc, 1, 1, 1, 1);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.uniform1i(this._textureSamplerLoc, 0);

    const data = new Float32Array([
      -1, -1, 0, 0,
      1, -1, 1, 0,
      -1, 1, 0, 1,
      1, -1, 1, 0,
      1, 1, 1, 1,
      -1, 1, 0, 1,
    ]);

    gl.bindVertexArray(this._textureVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this._textureVbo);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    gl.bindVertexArray(null);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.useProgram(null);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }

  public static drawGlowPolyline(
    gl: WebGL2RenderingContext,
    mvp: Float32Array,
    points: Point[],
    isLoop: boolean,
    glowWidth: number,
    glowColor: Color,
    coreWidth: number,
    coreColor: Color
  ): void {
    const data = this.buildGlowPolylineTriangles(points, isLoop, glowWidth, glowColor, coreWidth, coreColor);
    if (data.length > 0) {
      this.drawVertexColorTriangles(gl, mvp, data, gl.TRIANGLES);
    }
  }

  /**
   * Builds fold-free vertex-color triangles (outer glow, inner glow, core) for a polyline outline
   * using a wavefront edge-collapse offset so tight concave curves and sharp corners never self-intersect.
   */
  public static buildGlowPolylineTriangles(
    points: readonly Point[],
    isLoop: boolean,
    glowWidth: number,
    glowColor: Color,
    coreWidth: number,
    coreColor: Color
  ): Float32Array {
    if (!points || points.length < 2) return new Float32Array(0);

    const out: number[] = [];
    const gr = glowColor.r / 255, gg = glowColor.g / 255, gb = glowColor.b / 255, ga = glowColor.a / 255;
    const cr = coreColor.r / 255, cg = coreColor.g / 255, cb = coreColor.b / 255, ca = coreColor.a / 255;

    if (glowWidth > 0 && ga > 0) {
      buildOffsetRibbonTriangles(points, isLoop, 1, glowWidth, gr, gg, gb, ga, 0, out);
      buildOffsetRibbonTriangles(points, isLoop, -1, glowWidth, gr, gg, gb, ga, 0, out);
    }

    const coreHalf = coreWidth * 0.5;
    if (coreHalf > 0 && ca > 0) {
      buildOffsetRibbonTriangles(points, isLoop, 1, coreHalf, cr, cg, cb, ca, ca, out);
      buildOffsetRibbonTriangles(points, isLoop, -1, coreHalf, cr, cg, cb, ca, ca, out);
    }

    return new Float32Array(out);
  }

  /** Builds the vertex-color triangle strips (outer glow, inner glow, core) for a polyline outline. */
  public static buildGlowPolylineStrips(
    points: Point[],
    isLoop: boolean,
    glowWidth: number,
    glowColor: Color,
    coreWidth: number,
    coreColor: Color
  ): Float32Array[] {
    const result: Float32Array[] = [];
    if (!points || points.length < 2) return result;

    const n = points.length;
    const count = isLoop ? n + 1 : n;
    const mx = new Float32Array(count);
    const my = new Float32Array(count);

    for (let k = 0; k < count; k++) {
      const i = k % n;
      const prevIdx = isLoop ? (i - 1 + n) % n : Math.max(0, i - 1);
      const nextIdx = isLoop ? (i + 1) % n : Math.min(n - 1, i + 1);

      let t1x: number, t1y: number;
      if (i === prevIdx) {
        const dx = points[nextIdx].x - points[i].x;
        const dy = points[nextIdx].y - points[i].y;
        const len = Math.sqrt(dx * dx + dy * dy);
        t1x = len < 1e-5 ? 1 : dx / len;
        t1y = len < 1e-5 ? 0 : dy / len;
      } else {
        const dx = points[i].x - points[prevIdx].x;
        const dy = points[i].y - points[prevIdx].y;
        const len = Math.sqrt(dx * dx + dy * dy);
        t1x = len < 1e-5 ? 1 : dx / len;
        t1y = len < 1e-5 ? 0 : dy / len;
      }

      let t2x: number, t2y: number;
      if (i === nextIdx) {
        t2x = t1x;
        t2y = t1y;
      } else {
        const dx = points[nextIdx].x - points[i].x;
        const dy = points[nextIdx].y - points[i].y;
        const len = Math.sqrt(dx * dx + dy * dy);
        t2x = len < 1e-5 ? t1x : dx / len;
        t2y = len < 1e-5 ? t1y : dy / len;
      }

      const n1x = -t1y, n1y = t1x;
      const n2x = -t2y, n2y = t2x;
      let miterX = n1x + n2x;
      let miterY = n1y + n2y;
      const mlen = Math.sqrt(miterX * miterX + miterY * miterY);

      if (mlen < 0.001) {
        mx[k] = n1x;
        my[k] = n1y;
      } else {
        miterX /= mlen;
        miterY /= mlen;
        const dot = miterX * n1x + miterY * n1y;
        let scale = 1;
        if (dot > 0.25) {
          scale = Math.min(2.0, 1 / dot);
        }
        mx[k] = miterX * scale;
        my[k] = miterY * scale;
      }
    }

    const gr = glowColor.r / 255, gg = glowColor.g / 255, gb = glowColor.b / 255, ga = glowColor.a / 255;
    const cr = coreColor.r / 255, cg = coreColor.g / 255, cb = coreColor.b / 255, ca = coreColor.a / 255;
    const coreHalf = coreWidth / 2;

    if (glowWidth > 0 && ga > 0) {
      const outerGlow = new Float32Array(count * 12);
      const innerGlow = new Float32Array(count * 12);
      let vi = 0;
      for (let k = 0; k < count; k++) {
        const i = k % n;
        const px = points[i].x, py = points[i].y;
        const nx = mx[k] * glowWidth, ny = my[k] * glowWidth;

        outerGlow[vi] = px; outerGlow[vi + 1] = py;
        outerGlow[vi + 2] = gr; outerGlow[vi + 3] = gg; outerGlow[vi + 4] = gb; outerGlow[vi + 5] = ga;
        outerGlow[vi + 6] = px + nx; outerGlow[vi + 7] = py + ny;
        outerGlow[vi + 8] = gr; outerGlow[vi + 9] = gg; outerGlow[vi + 10] = gb; outerGlow[vi + 11] = 0;

        innerGlow[vi] = px; innerGlow[vi + 1] = py;
        innerGlow[vi + 2] = gr; innerGlow[vi + 3] = gg; innerGlow[vi + 4] = gb; innerGlow[vi + 5] = ga;
        innerGlow[vi + 6] = px - nx; innerGlow[vi + 7] = py - ny;
        innerGlow[vi + 8] = gr; innerGlow[vi + 9] = gg; innerGlow[vi + 10] = gb; innerGlow[vi + 11] = 0;
        vi += 12;
      }
      result.push(outerGlow, innerGlow);
    }

    const coreData = new Float32Array(count * 12);
    let vi = 0;
    for (let k = 0; k < count; k++) {
      const i = k % n;
      const px = points[i].x, py = points[i].y;
      const nx = mx[k] * coreHalf, ny = my[k] * coreHalf;

      coreData[vi] = px - nx; coreData[vi + 1] = py - ny;
      coreData[vi + 2] = cr; coreData[vi + 3] = cg; coreData[vi + 4] = cb; coreData[vi + 5] = ca;
      coreData[vi + 6] = px + nx; coreData[vi + 7] = py + ny;
      coreData[vi + 8] = cr; coreData[vi + 9] = cg; coreData[vi + 10] = cb; coreData[vi + 11] = ca;
      vi += 12;
    }
    result.push(coreData);
    return result;
  }
}

interface RibbonChainPoint {
  x: number;
  y: number;
  t: number;
}

interface RibbonNode {
  x: number;
  y: number;
  refT: number;
  vx: number;
  vy: number;
}

interface RibbonEdge {
  p0: Point;
  p1: Point;
  tx: number;
  ty: number;
  nx: number;
  ny: number;
  startNode: RibbonNode;
  endNode: RibbonNode;
  leftChain: RibbonChainPoint[];
  rightChain: RibbonChainPoint[];
  prev: RibbonEdge | null;
  next: RibbonEdge | null;
  collapseT: number;
  alive: boolean;
}

function buildOffsetRibbonTriangles(
  points: readonly Point[],
  isLoop: boolean,
  side: 1 | -1,
  width: number,
  r: number,
  g: number,
  b: number,
  innerAlpha: number,
  outerAlpha: number,
  out: number[]
): void {
  if (width <= 1e-5 || points.length < 2) return;

  const pts: Point[] = [];
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (pts.length === 0) {
      pts.push({ x: p.x, y: p.y });
    } else {
      const prev = pts[pts.length - 1];
      if (Math.hypot(p.x - prev.x, p.y - prev.y) > 1e-4) {
        pts.push({ x: p.x, y: p.y });
      }
    }
  }
  if (isLoop) {
    while (pts.length > 1) {
      const first = pts[0];
      const last = pts[pts.length - 1];
      if (Math.hypot(first.x - last.x, first.y - last.y) <= 1e-4) {
        pts.pop();
      } else {
        break;
      }
    }
    if (pts.length < 3) return;
  } else if (pts.length < 2) {
    return;
  }

  interface RawEdge {
    p0: Point;
    p1: Point;
    tx: number;
    ty: number;
    nx: number;
    ny: number;
  }

  const baseEdges: RawEdge[] = [];
  const segCount = isLoop ? pts.length : pts.length - 1;
  for (let i = 0; i < segCount; i++) {
    const p0 = pts[i];
    const p1 = pts[(i + 1) % pts.length];
    const dx = p1.x - p0.x;
    const dy = p1.y - p0.y;
    const len = Math.hypot(dx, dy);
    if (len <= 1e-5) continue;
    const tx = dx / len;
    const ty = dy / len;
    baseEdges.push({
      p0,
      p1,
      tx,
      ty,
      nx: side * -ty,
      ny: side * tx,
    });
  }
  if (baseEdges.length === 0) return;

  const expanded: RawEdge[] = [];
  const maxBevelStep = Math.PI / 4;
  for (let i = 0; i < baseEdges.length; i++) {
    const e1 = baseEdges[i];
    expanded.push(e1);
    const hasNext = isLoop || i < baseEdges.length - 1;
    if (!hasNext) continue;
    const e2 = baseEdges[(i + 1) % baseEdges.length];
    const expandDot = e1.nx * e2.tx + e1.ny * e2.ty;
    const normDot = e1.nx * e2.nx + e1.ny * e2.ny;
    if (expandDot <= 0 && normDot < 0) {
      const clamped = Math.max(-1, Math.min(1, normDot));
      const angle = Math.acos(clamped);
      const steps = Math.max(2, Math.ceil(angle / maxBevelStep));
      const rotSign = -side;
      for (let k = 1; k < steps; k++) {
        const a = rotSign * angle * (k / steps);
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        const nx = e1.nx * ca - e1.ny * sa;
        const ny = e1.nx * sa + e1.ny * ca;
        expanded.push({
          p0: e1.p1,
          p1: e1.p1,
          tx: side * ny,
          ty: -side * nx,
          nx,
          ny,
        });
      }
    }
  }

  const miterVelocity = (e1: RawEdge | RibbonEdge, e2: RawEdge | RibbonEdge): { vx: number; vy: number } => {
    const denom = 1 + e1.nx * e2.nx + e1.ny * e2.ny;
    if (denom > 1e-4) {
      return {
        vx: (e1.nx + e2.nx) / denom,
        vy: (e1.ny + e2.ny) / denom,
      };
    }
    return { vx: 0, vy: 0 };
  };

  const m = expanded.length;
  const edges: RibbonEdge[] = new Array(m);
  for (let i = 0; i < m; i++) {
    const re = expanded[i];
    edges[i] = {
      p0: re.p0,
      p1: re.p1,
      tx: re.tx,
      ty: re.ty,
      nx: re.nx,
      ny: re.ny,
      startNode: null!,
      endNode: null!,
      leftChain: [{ x: re.p0.x, y: re.p0.y, t: 0 }],
      rightChain: [{ x: re.p1.x, y: re.p1.y, t: 0 }],
      prev: null,
      next: null,
      collapseT: Infinity,
      alive: true,
    };
  }

  for (let i = 0; i < m; i++) {
    const e = edges[i];
    if (isLoop || i < m - 1) {
      const next = edges[(i + 1) % m];
      e.next = next;
      next.prev = e;
      const v = miterVelocity(e, next);
      const node: RibbonNode = {
        x: e.p1.x,
        y: e.p1.y,
        refT: 0,
        vx: v.vx,
        vy: v.vy,
      };
      e.endNode = node;
      next.startNode = node;
    }
  }

  if (!isLoop) {
    const first = edges[0];
    first.startNode = { x: first.p0.x, y: first.p0.y, refT: 0, vx: first.nx, vy: first.ny };
    const last = edges[m - 1];
    last.endNode = { x: last.p1.x, y: last.p1.y, refT: 0, vx: last.nx, vy: last.ny };
  }

  const posX = (n: RibbonNode, t: number) => n.x + n.vx * (t - n.refT);
  const posY = (n: RibbonNode, t: number) => n.y + n.vy * (t - n.refT);

  const updateCollapseT = (e: RibbonEdge, tNow: number) => {
    if (!e.alive) {
      e.collapseT = Infinity;
      return;
    }
    const u = e.startNode;
    const v = e.endNode;
    const ux = posX(u, tNow);
    const uy = posY(u, tNow);
    const vx = posX(v, tNow);
    const vy = posY(v, tNow);
    const L = (vx - ux) * e.tx + (vy - uy) * e.ty;
    const dL = (v.vx - u.vx) * e.tx + (v.vy - u.vy) * e.ty;
    if (dL < -1e-6) {
      e.collapseT = L <= 1e-6 ? tNow : tNow + L / -dL;
    } else if (L <= 1e-6 && dL <= 1e-6) {
      e.collapseT = tNow;
    } else {
      e.collapseT = Infinity;
    }
  };

  for (let i = 0; i < m; i++) {
    updateCollapseT(edges[i], 0);
  }

  const emitVertex = (p: RibbonChainPoint) => {
    const u = Math.max(0, Math.min(1, p.t / width));
    const a = innerAlpha + (outerAlpha - innerAlpha) * u;
    out.push(p.x, p.y, r, g, b, a);
  };

  const emitTriangle = (a: RibbonChainPoint, bPt: RibbonChainPoint, c: RibbonChainPoint) => {
    const cross = (bPt.x - a.x) * (c.y - a.y) - (bPt.y - a.y) * (c.x - a.x);
    if (cross * side <= 1e-6) return;
    emitVertex(a);
    emitVertex(bPt);
    emitVertex(c);
  };

  const emitEdgeTriangles = (e: RibbonEdge) => {
    const L = e.leftChain;
    const R = e.rightChain;
    let li = 0;
    let ri = 0;
    while (li < L.length - 1 || ri < R.length - 1) {
      if (li < L.length - 1 && (ri === R.length - 1 || L[li + 1].t <= R[ri + 1].t)) {
        emitTriangle(L[li], R[ri], L[li + 1]);
        li++;
      } else {
        emitTriangle(L[li], R[ri], R[ri + 1]);
        ri++;
      }
    }
  };

  let aliveCount = m;
  let tNow = 0;
  const maxIter = m * 2 + 16;

  for (let iter = 0; iter < maxIter; iter++) {
    if (isLoop && aliveCount <= 2) break;

    let minE: RibbonEdge | null = null;
    let minT = width;
    for (let i = 0; i < m; i++) {
      const e = edges[i];
      if (e.alive && e.collapseT < minT) {
        minT = e.collapseT;
        minE = e;
      }
    }
    if (!minE) break;

    tNow = Math.max(tNow, minT);
    const u = minE.startNode;
    const v = minE.endNode;
    const cx = 0.5 * (posX(u, tNow) + posX(v, tNow));
    const cy = 0.5 * (posY(u, tNow) + posY(v, tNow));
    const cPt: RibbonChainPoint = { x: cx, y: cy, t: tNow };

    minE.leftChain.push(cPt);
    minE.rightChain.push(cPt);
    emitEdgeTriangles(minE);
    minE.alive = false;
    aliveCount--;

    const prevE = minE.prev;
    const nextE = minE.next;
    if (prevE && nextE && prevE !== nextE) {
      prevE.next = nextE;
      nextE.prev = prevE;
      prevE.rightChain.push(cPt);
      nextE.leftChain.push(cPt);
      const expandDot = prevE.nx * nextE.tx + prevE.ny * nextE.ty;
      const normDot = prevE.nx * nextE.nx + prevE.ny * nextE.ny;
      const isPinchOff = expandDot < -1e-4 || (expandDot <= 1e-4 && normDot < 0);
      const mv = isPinchOff ? { vx: 0, vy: 0 } : miterVelocity(prevE, nextE);
      const mNode: RibbonNode = { x: cx, y: cy, refT: tNow, vx: mv.vx, vy: mv.vy };
      prevE.endNode = mNode;
      nextE.startNode = mNode;
      updateCollapseT(prevE, tNow);
      updateCollapseT(nextE, tNow);
    } else if (prevE && !nextE) {
      prevE.next = null;
      prevE.rightChain.push(cPt);
      prevE.endNode = { x: cx, y: cy, refT: tNow, vx: prevE.nx, vy: prevE.ny };
      updateCollapseT(prevE, tNow);
    } else if (nextE && !prevE) {
      nextE.prev = null;
      nextE.leftChain.push(cPt);
      nextE.startNode = { x: cx, y: cy, refT: tNow, vx: nextE.nx, vy: nextE.ny };
      updateCollapseT(nextE, tNow);
    } else {
      if (prevE) {
        prevE.alive = false;
        aliveCount--;
      }
      break;
    }
  }

  const tEnd = isLoop && aliveCount <= 2 ? tNow : width;
  for (let i = 0; i < m; i++) {
    const e = edges[i];
    if (!e.alive) continue;
    if (e.startNode.vx !== 0 || e.startNode.vy !== 0) {
      e.leftChain.push({ x: posX(e.startNode, tEnd), y: posY(e.startNode, tEnd), t: tEnd });
    }
    if (e.endNode.vx !== 0 || e.endNode.vy !== 0) {
      e.rightChain.push({ x: posX(e.endNode, tEnd), y: posY(e.endNode, tEnd), t: tEnd });
    }
    emitEdgeTriangles(e);
  }
}
