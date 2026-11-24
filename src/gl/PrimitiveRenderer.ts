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
    throw new Error('Shader link error:\n' + log);
  }

  gl.deleteShader(vs);
  gl.deleteShader(fs);
  return program;
}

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
  private static _vcVao: WebGLVertexArrayObject = null!;
  private static _vcVbo: WebGLBuffer = null!;

  private static _dcProgram: WebGLProgram = null!;
  private static _dcMvpLoc: WebGLUniformLocation | null = null;
  private static _dcDepthLoc: WebGLUniformLocation | null = null;
  private static _dcModelLoc: WebGLUniformLocation | null = null;
  private static _dcLightDirLoc: WebGLUniformLocation | null = null;
  private static _dcVao: WebGLVertexArrayObject = null!;
  private static _dcVbo: WebGLBuffer = null!;

  public static ensureInitialized(gl: WebGL2RenderingContext): void {
    if (this._gl === gl) return;
    this._gl = gl;

    this.initColorPipeline(gl);
    this.initTexturePipeline(gl);
    this.initVertexColorPipeline(gl);
    this.initDieCutPipeline(gl);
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
out vec4 vColor;
void main() {
  gl_Position = uMVP * vec4(aPosition, 0.0, 1.0);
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
  vWorldNormal = normalize(vec2(
    uModelRot.x * aNormal.x + uModelRot.z * aNormal.y,
    uModelRot.y * aNormal.x + uModelRot.w * aNormal.y
  ));
  vIsInner = aIsInner;
  vAlphaScale = aAlphaScale;
}`;
    const fs = `#version 300 es
precision highp float;
in vec2 vWorldNormal;
in float vIsInner;
in float vAlphaScale;

uniform vec2 uLightDir;
out vec4 FragColor;

void main() {
  float u = clamp(vIsInner, 0.0, 1.0);
  float d = dot(normalize(vWorldNormal), uLightDir);

  float seamFactor = clamp(1.0 - u / 0.28, 0.0, 1.0);
  float seamAlpha = 0.35 * seamFactor * seamFactor;

  float innerFade = 1.0 - u;
  float ambientAlpha = 0.18 * (1.0 - abs(d)) * innerFade;

  float shadowAlpha = 0.0;
  if (d < 0.0) {
    shadowAlpha = 0.55 * (-d) * innerFade;
  }

  float highlightAlpha = 0.0;
  if (d > 0.0) {
    float highlightShape = smoothstep(0.0, 0.25, u) * innerFade;
    highlightAlpha = 0.60 * d * highlightShape;
  }

  float darkAlpha = clamp(seamAlpha + shadowAlpha + ambientAlpha, 0.0, 0.75);
  float net = highlightAlpha - darkAlpha;
  if (net > 0.0) {
    FragColor = vec4(vec3(1.0), net);
  } else {
    FragColor = vec4(vec3(0.0), -net);
  }
}`;
    this._dcProgram = createShaderProgram(gl, vs, fs);
    this._dcMvpLoc = gl.getUniformLocation(this._dcProgram, 'uMVP');
    this._dcDepthLoc = gl.getUniformLocation(this._dcProgram, 'uDepth');
    this._dcModelLoc = gl.getUniformLocation(this._dcProgram, 'uModelRot');
    this._dcLightDirLoc = gl.getUniformLocation(this._dcProgram, 'uLightDir');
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

  public static drawVertexColorTriangles(
    gl: WebGL2RenderingContext,
    mvp: Float32Array,
    vertexData: Float32Array,
    primitiveType: number = gl.TRIANGLES
  ): void {
    if (vertexData.length < 6) return;
    this.ensureInitialized(gl);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(this._vcProgram);
    gl.uniformMatrix4fv(this._vcMvpLoc, false, mvp);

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
    lightDirY: number
  ): void {
    if (vertexCount < 2) return;
    this.ensureInitialized(gl);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(this._dcProgram);
    gl.uniformMatrix4fv(this._dcMvpLoc, false, mvp);
    gl.uniform1f(this._dcDepthLoc, 0);
    gl.uniform4f(this._dcModelLoc, modelMatrix[0], modelMatrix[1], modelMatrix[4], modelMatrix[5]);
    gl.uniform2f(this._dcLightDirLoc, lightDirX, lightDirY);

    gl.bindVertexArray(this._dcVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this._dcVbo);
    gl.bufferData(gl.ARRAY_BUFFER, vertexData, gl.DYNAMIC_DRAW);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, vertexCount);
    gl.bindVertexArray(null);
    gl.useProgram(null);
  }

  public static beginDieCutBatch(
    gl: WebGL2RenderingContext,
    lightDirX: number,
    lightDirY: number
  ): void {
    this.ensureInitialized(gl);
    gl.useProgram(this._dcProgram);
    gl.uniform2f(this._dcLightDirLoc, lightDirX, lightDirY);
  }

  public static drawDieCutBevelVaoBatched(
    gl: WebGL2RenderingContext,
    mvp: Float32Array,
    modelMatrix: Float32Array,
    vao: WebGLVertexArrayObject,
    vertexCount: number,
    depth = 0
  ): void {
    if (vertexCount < 2) return;
    gl.uniformMatrix4fv(this._dcMvpLoc, false, mvp);
    gl.uniform1f(this._dcDepthLoc, depth);
    gl.uniform4f(this._dcModelLoc, modelMatrix[0], modelMatrix[1], modelMatrix[4], modelMatrix[5]);
    gl.bindVertexArray(vao);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, vertexCount);
  }

  public static drawDieCutBevelVao(
    gl: WebGL2RenderingContext,
    mvp: Float32Array,
    modelMatrix: Float32Array,
    vao: WebGLVertexArrayObject,
    vertexCount: number,
    lightDirX: number,
    lightDirY: number
  ): void {
    if (vertexCount < 2) return;
    this.beginDieCutBatch(gl, lightDirX, lightDirY);
    this.drawDieCutBevelVaoBatched(gl, mvp, modelMatrix, vao, vertexCount);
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
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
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
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(this._colorProgram);
  }

  public static drawVaoTrianglesBatched(
    gl: WebGL2RenderingContext,
    mvp: Float32Array,
    r: number,
    g: number,
    b: number,
    a: number,
    vao: WebGLVertexArrayObject,
    vertexCount: number
  ): void {
    if (vertexCount <= 0) return;
    gl.uniformMatrix4fv(this._colorMvpLoc, false, mvp);
    gl.uniform4f(this._colorColorLoc, r, g, b, a);
    gl.bindVertexArray(vao);
    gl.drawArrays(gl.TRIANGLES, 0, vertexCount);
  }

  public static beginVertexColorBatch(gl: WebGL2RenderingContext): void {
    this.ensureInitialized(gl);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(this._vcProgram);
  }

  /** Draws pre-built vertex-color triangle strips; `ranges` holds (first, count) pairs. */
  public static drawVertexColorStripRanges(
    gl: WebGL2RenderingContext,
    mvp: Float32Array,
    vao: WebGLVertexArrayObject,
    ranges: number[]
  ): void {
    gl.uniformMatrix4fv(this._vcMvpLoc, false, mvp);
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
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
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
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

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

  public static drawFullscreenTexture(gl: WebGL2RenderingContext, texture: WebGLTexture): void {
    this.ensureInitialized(gl);
    gl.disable(gl.BLEND);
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
    const strips = this.buildGlowPolylineStrips(points, isLoop, glowWidth, glowColor, coreWidth, coreColor);
    for (const strip of strips) {
      this.drawVertexColorTriangles(gl, mvp, strip, gl.TRIANGLE_STRIP);
    }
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
