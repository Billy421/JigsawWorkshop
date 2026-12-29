import { BinaryReader, BinaryWriter } from './BinaryIO';
import { BoundingCircle } from './BoundingCircle';
import { Bounds } from './Bounds';
import { buildDieCutBevelMesh } from './DieCutBevel';
import { Settings } from './Settings';
import {
  IndexArray,
  IndexedTriangulation,
  buildTriangleWireframeIndices,
  triangulateVertices,
} from './Triangulate';
import { Circle, Color, Matrix2D, Point, Rect, rgba } from './types';
import type { LightSweepState } from './CompletionCelebration';
import { PrimitiveRenderer, createShaderProgram } from '../gl/PrimitiveRenderer';
import { RenderContext } from '../gl/RenderContext';
import { Texture } from '../gl/Texture';
import type { TileGroup } from './TileGroup';
import type { Box } from './Box';

export interface TileEdge {
  neighbor: Tile | null;
  connected: boolean;
  /** Polyline in tile-local coordinates (clockwise around the tile). */
  path: Point[];
  isBorder: boolean;
  neighborEdgeIndex?: number;
}

export interface GraphTileEdgeRef {
  neighborIndex: number;
  neighborEdgeIndex: number;
}

export type TileConnectionState = number | Uint8Array;

export class Tile {
  public left: Tile | null = null;
  public right: Tile | null = null;
  public top: Tile | null = null;
  public bottom: Tile | null = null;

  public leftConnected = false;
  public rightConnected = false;
  public topConnected = false;
  public bottomConnected = false;

  public leftPath: Point[] = [];
  public rightPath: Point[] = [];
  public topPath: Point[] = [];
  public bottomPath: Point[] = [];

  public edges: TileEdge[] | null = null;
  public isWhimsy = false;
  public isWoodFinish = false;

  public topLeft: Point = { x: 0, y: 0 };
  public bottomLeft: Point = { x: 0, y: 0 };
  public bottomRight: Point = { x: 0, y: 0 };
  public topRight: Point = { x: 0, y: 0 };

  public tileGroup!: TileGroup;
  public readonly matrix = new Matrix2D();

  private _bounds: Bounds | null = null;
  private _clipBounds: Bounds | null = null;
  private _width = 0;
  private _height = 0;
  private _portion: Rect = { x: 0, y: 0, width: 0, height: 0 };
  private _destination: Rect = { x: 0, y: 0, width: 0, height: 0 };

  private _polygon: Point[] = [];
  private _polygonLineCoords: Float32Array | null = null;
  private _triVertices: Float32Array | null = null;
  private _triIndices: IndexArray | null = null;
  private _trianglesIndexCount = 0;
  private _boundingCircle: Circle | null = null;

  private _trianglesVAO: WebGLVertexArrayObject | null = null;
  private _trianglesVBO: WebGLBuffer | null = null;
  private _trianglesEBO: WebGLBuffer | null = null;
  private _trianglesWireframeVAO: WebGLVertexArrayObject | null = null;
  private _trianglesWireframeEBO: WebGLBuffer | null = null;
  private _trianglesIndexOffset = 0;
  private _trianglesIndexType = 0;
  private _dieCutVAO: WebGLVertexArrayObject | null = null;
  private _dieCutVBO: WebGLBuffer | null = null;
  private _dieCutFirstVertex = 0;
  private _ownsStaticBuffers = false;
  private _glPrepared: WebGL2RenderingContext | null = null;

  private _outlineGl: WebGL2RenderingContext | null = null;
  private _outlineVAO: WebGLVertexArrayObject | null = null;
  private _outlineVBO: WebGLBuffer | null = null;
  private _outlineVertexCount = 0;
  private _outlineKey = '';
  private _cutEdgeGl: WebGL2RenderingContext | null = null;
  private _cutEdgeVAO: WebGLVertexArrayObject | null = null;
  private _cutEdgeVBO: WebGLBuffer | null = null;
  private _cutEdgeFirstVertex = 0;
  private _cutEdgeVertexCount = 0;
  private _cutEdgeKey = '';
  private _ownsCutEdgeBuffer = false;
  private _sharedCutEdgeGl: WebGL2RenderingContext | null = null;
  private _sharedCutEdgeVAO: WebGLVertexArrayObject | null = null;
  private _sharedCutEdgeFirstVertex = 0;
  private _sharedCutEdgeVertexCount = 0;
  private _sharedCutEdgeKey = '';
  private _dieCutVertices: Float32Array = new Float32Array(0);
  private _dieCutVertexCount = 0;

  private static _texGl: WebGL2RenderingContext | null = null;
  private static _texProgram: WebGLProgram = null!;
  private static _texMvpLoc: WebGLUniformLocation | null = null;
  private static _texDepthLoc: WebGLUniformLocation | null = null;
  private static _texSizeLoc: WebGLUniformLocation | null = null;
  private static _texSamplerLoc: WebGLUniformLocation | null = null;
  private static _texSweepParamsLoc: WebGLUniformLocation | null = null;
  private static _texSweepBoundsLoc: WebGLUniformLocation | null = null;
  private static _texSweepTintLoc: WebGLUniformLocation | null = null;
  private static readonly _fallbackPuzzleMat = new Matrix2D();

  public static resetContext(): void {
    Tile._texGl = null;
    Tile._texProgram = null!;
  }

  public static disposeContext(gl: WebGL2RenderingContext): void {
    if (Tile._texGl !== gl) return;
    if (Tile._texProgram) gl.deleteProgram(Tile._texProgram);
    Tile.resetContext();
  }

  private static ensureTextureShader(gl: WebGL2RenderingContext): void {
    if (Tile._texGl === gl) return;
    Tile._texGl = gl;
    const vs = `#version 300 es
layout(location = 0) in vec2 coord2d;
uniform mat4 uMVP;
uniform float uDepth;
uniform vec2 uTexSize;
out vec2 texcoord;
void main(void) {
  gl_Position = vec4((uMVP * vec4(coord2d, 0.0, 1.0)).xy, uDepth, 1.0);
  texcoord = coord2d / uTexSize;
}`;
    const fs = `#version 300 es
precision highp float;
uniform sampler2D textureName;
uniform vec2 uSweepParams;
uniform vec4 uSweepBounds;
uniform vec3 uSweepTint;
in vec2 texcoord;
out vec4 FragColor;
void main(void) {
  vec4 c = texture(textureName, texcoord);
  if (c.a < 0.02) discard;
  if (uSweepParams.y > 0.001) {
    vec2 puv = (texcoord - uSweepBounds.xy) * uSweepBounds.zw;
    float diag = puv.x * 0.62 + puv.y * 0.38;
    float dist = diag - uSweepParams.x;
    float broad = exp(-(dist * dist) / (2.0 * 0.095 * 0.095));
    float core = exp(-(dist * dist) / (2.0 * 0.028 * 0.028));
    float sheen = (broad * 0.32 + core * 0.55) * uSweepParams.y;
    c.rgb = clamp(c.rgb + (1.0 - c.rgb * 0.65) * uSweepTint * sheen, 0.0, 1.0);
  }
  FragColor = c;
}`;
    Tile._texProgram = createShaderProgram(gl, vs, fs);
    Tile._texMvpLoc = gl.getUniformLocation(Tile._texProgram, 'uMVP');
    Tile._texDepthLoc = gl.getUniformLocation(Tile._texProgram, 'uDepth');
    Tile._texSizeLoc = gl.getUniformLocation(Tile._texProgram, 'uTexSize');
    Tile._texSamplerLoc = gl.getUniformLocation(Tile._texProgram, 'textureName');
    Tile._texSweepParamsLoc = gl.getUniformLocation(Tile._texProgram, 'uSweepParams');
    Tile._texSweepBoundsLoc = gl.getUniformLocation(Tile._texProgram, 'uSweepBounds');
    Tile._texSweepTintLoc = gl.getUniformLocation(Tile._texProgram, 'uSweepTint');
  }

  public get boundingCircle(): Circle | null {
    return this._boundingCircle;
  }

  public get polygon(): readonly Point[] {
    return this._polygon;
  }

  public get portion(): Rect { return this._portion; }
  public get destination(): Rect { return this._destination; }
  public get tileWidth(): number { return this._width; }
  public get tileHeight(): number { return this._height; }
  public get puzzleOffsetX(): number { return this._portion.x - this._destination.x; }
  public get puzzleOffsetY(): number { return this._portion.y - this._destination.y; }

  public getPuzzleMatrixInto(out: Matrix2D): Matrix2D {
    const ox = this.puzzleOffsetX;
    const oy = this.puzzleOffsetY;
    const m = this.matrix;
    out.m11 = m.m11;
    out.m12 = m.m12;
    out.m21 = m.m21;
    out.m22 = m.m22;
    out.dx = -ox * m.m11 - oy * m.m21 + m.dx;
    out.dy = -ox * m.m12 - oy * m.m22 + m.dy;
    return out;
  }

  public setMatrixFromPuzzleMatrix(puzzleMatrix: Matrix2D): void {
    const ox = this.puzzleOffsetX;
    const oy = this.puzzleOffsetY;
    this.matrix.m11 = puzzleMatrix.m11;
    this.matrix.m12 = puzzleMatrix.m12;
    this.matrix.m21 = puzzleMatrix.m21;
    this.matrix.m22 = puzzleMatrix.m22;
    this.matrix.dx = ox * puzzleMatrix.m11 + oy * puzzleMatrix.m21 + puzzleMatrix.dx;
    this.matrix.dy = ox * puzzleMatrix.m12 + oy * puzzleMatrix.m22 + puzzleMatrix.dy;
    this._bounds = null;
    this._clipBounds = null;
  }

  public setMatrixValues(m11: number, m12: number, m21: number, m22: number, dx: number, dy: number): void {
    this.matrix.m11 = m11;
    this.matrix.m12 = m12;
    this.matrix.m21 = m21;
    this.matrix.m22 = m22;
    this.matrix.dx = dx;
    this.matrix.dy = dy;
    this._bounds = null;
    this._clipBounds = null;
  }

  private getRenderPuzzleMatrix(): Matrix2D {
    return this.tileGroup ? this.tileGroup.getPuzzleMatrix() : this.getPuzzleMatrixInto(Tile._fallbackPuzzleMat);
  }

  public get tileSize(): number {
    const avg = (this._width + this._height) * 0.5;
    return avg > 0 ? avg : 180;
  }

  public setDimensions(width: number, height: number, portion: Rect, destination: Rect): void {
    this._width = width;
    this._height = height;
    this._portion = portion;
    this._destination = destination;
    this.tileGroup?.invalidatePuzzleMatrix();
  }

  public get isGraphTile(): boolean {
    return this.edges !== null;
  }

  public get isBorderTile(): boolean {
    if (this.edges) {
      return this.edges.some((e) => e.isBorder || e.neighbor === null);
    }
    return !(this.left && this.right && this.top && this.bottom);
  }

  public getNeighbors(): Tile[] {
    if (this.edges) {
      const result: Tile[] = [];
      for (const e of this.edges) {
        if (e.neighbor && !result.includes(e.neighbor)) result.push(e.neighbor);
      }
      return result;
    }
    const result: Tile[] = [];
    if (this.top) result.push(this.top);
    if (this.right) result.push(this.right);
    if (this.bottom) result.push(this.bottom);
    if (this.left) result.push(this.left);
    return result;
  }

  public getUnconnectedNeighbors(): Tile[] {
    if (this.edges) {
      const result: Tile[] = [];
      for (const e of this.edges) {
        if (!e.connected && e.neighbor && !result.includes(e.neighbor)) result.push(e.neighbor);
      }
      return result;
    }
    const result: Tile[] = [];
    if (!this.leftConnected && this.left) result.push(this.left);
    if (!this.rightConnected && this.right) result.push(this.right);
    if (!this.topConnected && this.top) result.push(this.top);
    if (!this.bottomConnected && this.bottom) result.push(this.bottom);
    return result;
  }

  public getConnectionMask(): number {
    if (this.edges) {
      let mask = 0;
      const limit = Math.min(31, this.edges.length);
      for (let i = 0; i < limit; i++) {
        if (this.edges[i].connected) mask |= 1 << i;
      }
      return mask >>> 0;
    }
    return (
      (this.leftConnected ? 1 : 0) |
      (this.rightConnected ? 2 : 0) |
      (this.topConnected ? 4 : 0) |
      (this.bottomConnected ? 8 : 0)
    );
  }

  public setConnectionMask(mask: number): void {
    if (this.edges) {
      const limit = Math.min(31, this.edges.length);
      for (let i = 0; i < limit; i++) {
        this.edges[i].connected = ((mask >>> i) & 1) !== 0;
      }
      return;
    }
    this.leftConnected = (mask & 1) !== 0;
    this.rightConnected = (mask & 2) !== 0;
    this.topConnected = (mask & 4) !== 0;
    this.bottomConnected = (mask & 8) !== 0;
  }

  public getConnectionState(): TileConnectionState {
    if (this.edges) {
      const len = this.edges.length;
      if (len <= 32) {
        let mask = 0;
        for (let i = 0; i < len; i++) {
          if (this.edges[i].connected) mask |= 1 << i;
        }
        return mask >>> 0;
      }
      const bytes = new Uint8Array(Math.ceil(len / 8));
      for (let i = 0; i < len; i++) {
        if (this.edges[i].connected) bytes[i >> 3] |= 1 << (i & 7);
      }
      return bytes;
    }
    return (
      (this.leftConnected ? 1 : 0) |
      (this.rightConnected ? 2 : 0) |
      (this.topConnected ? 4 : 0) |
      (this.bottomConnected ? 8 : 0)
    );
  }

  public setConnectionState(state: TileConnectionState): void {
    if (this.edges) {
      const len = this.edges.length;
      if (typeof state === 'number') {
        const limit = Math.min(32, len);
        for (let i = 0; i < limit; i++) {
          this.edges[i].connected = ((state >>> i) & 1) !== 0;
        }
        for (let i = limit; i < len; i++) {
          this.edges[i].connected = false;
        }
      } else {
        for (let i = 0; i < len; i++) {
          const byteIdx = i >> 3;
          this.edges[i].connected = byteIdx < state.length && ((state[byteIdx] >>> (i & 7)) & 1) !== 0;
        }
      }
      return;
    }
    const mask = typeof state === 'number' ? state : state[0] ?? 0;
    this.leftConnected = (mask & 1) !== 0;
    this.rightConnected = (mask & 2) !== 0;
    this.topConnected = (mask & 4) !== 0;
    this.bottomConnected = (mask & 8) !== 0;
  }

  public triangulate(): void {
    if (this.edges) {
      this._polygon = Tile.polygonFromPath(...this.edges.map((e) => e.path));
    } else {
      this._polygon = Tile.polygonFromPath(this.topPath, this.rightPath, this.bottomPath, this.leftPath);
    }
    this._polygonLineCoords = null;
    const puzzleVertices = this.buildPuzzleSpaceVertices();
    const indices = triangulateVertices(puzzleVertices);
    this._triVertices = puzzleVertices;
    this._triIndices = indices;
    this._trianglesIndexCount = indices.length;
    this._boundingCircle = BoundingCircle.compute(this._polygon);
    this.buildDieCutMesh();
  }

  /**
   * Builds the tile polygon vertices in shared puzzle/image space as a Float32Array using
   * canonical neighbor seam vertices (top from top.bottomPath, left from left.rightPath)
   * so adjacent tiles share bitwise-identical vertex coordinates along every interior edge.
   */
  public buildPuzzleSpaceVertices(): Float32Array {
    const ox = this.puzzleOffsetX;
    const oy = this.puzzleOffsetY;

    if (this.edges) {
      let totalVerts = 0;
      for (const edge of this.edges) {
        if (edge.path.length > 1) totalVerts += edge.path.length - 1;
      }
      const data = new Float32Array(totalVerts * 2);
      let idx = 0;
      for (const edge of this.edges) {
        const path = edge.path;
        for (let i = 0; i < path.length - 1; i++) {
          const p = path[i];
          data[idx++] = p.x + ox;
          data[idx++] = p.y + oy;
        }
      }
      return data;
    }

    const topLen = this.topPath.length;
    const rightLen = this.rightPath.length;
    const bottomLen = this.bottomPath.length;
    const leftLen = this.leftPath.length;
    const totalVerts =
      Math.max(0, topLen - 1) +
      Math.max(0, rightLen - 1) +
      Math.max(0, bottomLen - 1) +
      Math.max(0, leftLen - 1);
    const data = new Float32Array(totalVerts * 2);
    let idx = 0;

    if (this.top && this.top.bottomPath.length === topLen) {
      const nox = this.top.puzzleOffsetX;
      const noy = this.top.puzzleOffsetY;
      const bp = this.top.bottomPath;
      for (let i = 0; i < topLen - 1; i++) {
        const p = bp[topLen - 1 - i];
        data[idx++] = p.x + nox;
        data[idx++] = p.y + noy;
      }
    } else {
      for (let i = 0; i < topLen - 1; i++) {
        const p = this.topPath[i];
        data[idx++] = p.x + ox;
        data[idx++] = p.y + oy;
      }
    }

    for (let i = 0; i < rightLen - 1; i++) {
      const p = this.rightPath[i];
      data[idx++] = p.x + ox;
      data[idx++] = p.y + oy;
    }

    for (let i = 0; i < bottomLen - 1; i++) {
      const p = this.bottomPath[i];
      data[idx++] = p.x + ox;
      data[idx++] = p.y + oy;
    }

    if (this.left && this.left.rightPath.length === leftLen) {
      const nox = this.left.puzzleOffsetX;
      const noy = this.left.puzzleOffsetY;
      const rp = this.left.rightPath;
      for (let i = 0; i < leftLen - 1; i++) {
        const p = rp[leftLen - 1 - i];
        data[idx++] = p.x + nox;
        data[idx++] = p.y + noy;
      }
    } else {
      for (let i = 0; i < leftLen - 1; i++) {
        const p = this.leftPath[i];
        data[idx++] = p.x + ox;
        data[idx++] = p.y + oy;
      }
    }

    return data;
  }

  public buildDieCutMesh(): void {
    const n = this._polygon.length;
    if (n < 3) {
      this._dieCutVertices = new Float32Array(0);
      this._dieCutVertexCount = 0;
      return;
    }

    const bevelW = Math.max(1.0, this.tileSize * (this.isWoodFinish ? 0.022 : 0.035));
    const mesh = buildDieCutBevelMesh(this._polygon, bevelW);
    this._dieCutVertices = mesh.vertices;
    this._dieCutVertexCount = mesh.vertexCount;
  }

  public getTriangleMeshData(): IndexedTriangulation {
    if (!this._triVertices || !this._triIndices) this.triangulate();
    return {
      vertices: this._triVertices!,
      indices: this._triIndices!,
    };
  }

  public buildDieCutVertexData(): Float32Array {
    if (this._polygon.length === 0 || (this._dieCutVertexCount > 0 && this._dieCutVertices.length === 0)) {
      this.triangulate();
    }
    return this._dieCutVertices;
  }

  public attachSharedBuffers(
    gl: WebGL2RenderingContext,
    triVao: WebGLVertexArrayObject | null,
    triIndexOffset: number,
    triIndexCount: number,
    triIndexType: number,
    dcVao: WebGLVertexArrayObject | null,
    dcFirst: number,
    dcCount: number,
    ceVao: WebGLVertexArrayObject | null,
    ceFirst: number,
    ceCount: number,
    ceKey: string
  ): void {
    this.dispose();
    this._trianglesVAO = triVao;
    this._trianglesVBO = null;
    this._trianglesEBO = null;
    this._trianglesWireframeVAO = null;
    this._trianglesWireframeEBO = null;
    this._trianglesIndexOffset = triIndexOffset;
    this._trianglesIndexCount = triIndexCount;
    this._trianglesIndexType = triIndexType;

    this._dieCutVAO = dcVao;
    this._dieCutVBO = null;
    this._dieCutFirstVertex = dcFirst;
    this._dieCutVertexCount = dcCount;

    this._ownsStaticBuffers = false;
    this._glPrepared = gl;

    this._sharedCutEdgeGl = gl;
    this._sharedCutEdgeVAO = ceVao;
    this._sharedCutEdgeFirstVertex = ceFirst;
    this._sharedCutEdgeVertexCount = ceCount;
    this._sharedCutEdgeKey = ceKey;

    this._cutEdgeGl = gl;
    this._cutEdgeVAO = ceVao;
    this._cutEdgeVBO = null;
    this._cutEdgeFirstVertex = ceFirst;
    this._cutEdgeVertexCount = ceCount;
    this._cutEdgeKey = ceKey;
    this._ownsCutEdgeBuffer = false;

    this._triVertices = null;
    this._triIndices = null;
    this._dieCutVertices = new Float32Array(0);
  }

  public attachSharedWireframeVao(vao: WebGLVertexArrayObject | null): void {
    this._trianglesWireframeVAO = vao;
  }

  private prepare(gl: WebGL2RenderingContext): void {
    if (!this._triVertices || !this._triIndices || (this._dieCutVertexCount > 0 && this._dieCutVertices.length === 0)) {
      this.triangulate();
    }
    const { vertices, indices } = this.getTriangleMeshData();

    if (vertices.length > 0 && indices.length > 0) {
      gl.bindVertexArray(null);
      this._trianglesVBO = gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER, this._trianglesVBO);
      gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
      this._trianglesEBO = gl.createBuffer()!;
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this._trianglesEBO);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
      this._trianglesVAO = PrimitiveRenderer.createIndexedTriangleVao(gl, this._trianglesVBO, this._trianglesEBO);
      this._trianglesIndexOffset = 0;
      this._trianglesIndexCount = indices.length;
      this._trianglesIndexType = indices instanceof Uint32Array ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT;
    } else {
      this._trianglesVAO = null;
      this._trianglesVBO = null;
      this._trianglesEBO = null;
      this._trianglesIndexOffset = 0;
      this._trianglesIndexCount = 0;
      this._trianglesIndexType = 0;
    }
    this._trianglesWireframeVAO = null;
    this._trianglesWireframeEBO = null;

    if (this._dieCutVertexCount > 0) {
      this._dieCutVBO = gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER, this._dieCutVBO);
      gl.bufferData(gl.ARRAY_BUFFER, this._dieCutVertices, gl.STATIC_DRAW);
      this._dieCutVAO = PrimitiveRenderer.createDieCutVao(gl, this._dieCutVBO);
      this._dieCutFirstVertex = 0;
    }

    // Release CPU-side geometry copies after uploading static buffers to the GPU
    this._triVertices = null;
    this._triIndices = null;
    this._dieCutVertices = new Float32Array(0);
    this._ownsStaticBuffers = true;
    this._glPrepared = gl;
  }

  public dispose(): void {
    this.disposeOutlineMesh();
    this.disposeCutEdgeMesh();
    this._sharedCutEdgeGl = null;
    this._sharedCutEdgeVAO = null;
    this._sharedCutEdgeFirstVertex = 0;
    this._sharedCutEdgeVertexCount = 0;
    this._sharedCutEdgeKey = '';
    if (this._glPrepared) {
      if (this._ownsStaticBuffers) {
        if (this._trianglesVAO) this._glPrepared.deleteVertexArray(this._trianglesVAO);
        if (this._trianglesVBO) this._glPrepared.deleteBuffer(this._trianglesVBO);
        if (this._trianglesEBO) this._glPrepared.deleteBuffer(this._trianglesEBO);
        if (this._trianglesWireframeVAO) this._glPrepared.deleteVertexArray(this._trianglesWireframeVAO);
        if (this._trianglesWireframeEBO) this._glPrepared.deleteBuffer(this._trianglesWireframeEBO);
        if (this._dieCutVAO) this._glPrepared.deleteVertexArray(this._dieCutVAO);
        if (this._dieCutVBO) this._glPrepared.deleteBuffer(this._dieCutVBO);
      }
      this._trianglesVAO = null;
      this._trianglesVBO = null;
      this._trianglesEBO = null;
      this._trianglesWireframeVAO = null;
      this._trianglesWireframeEBO = null;
      this._dieCutVAO = null;
      this._dieCutVBO = null;
      this._glPrepared = null;
    }
    this._ownsStaticBuffers = false;
    this._trianglesIndexOffset = 0;
    this._trianglesIndexCount = 0;
    this._trianglesIndexType = 0;
    this._dieCutFirstVertex = 0;
  }

  public calculateBounds(): Bounds {
    if (!this._bounds) {
      if (this._polygon.length === 0) return this.calculateGridBounds();
      this._bounds = Bounds.fromPoints(this.matrix.transformPoints(this._polygon));
    }
    return this._bounds;
  }

  public calculateClipBounds(): Bounds {
    if (!this._boundingCircle) return this.calculateBounds();
    if (!this._clipBounds) {
      const m = this.matrix.transformPoint(this._boundingCircle.m);
      const r = this._boundingCircle.r;
      this._clipBounds = new Bounds(m.x - r, m.y - r, m.x + r, m.y + r);
    }
    return this._clipBounds;
  }

  public calculateGridBounds(): Bounds {
    if (this.edges && this._polygon.length > 0) {
      return this.calculateBounds();
    }
    return Bounds.fromPoints(this.getCornerPoints());
  }

  public static beginTextureBatch(
    gl: WebGL2RenderingContext,
    texture: Texture,
    lightSweep: LightSweepState | null = null
  ): void {
    Tile.ensureTextureShader(gl);
    gl.useProgram(Tile._texProgram);
    texture.bind();
    gl.uniform1i(Tile._texSamplerLoc, 0);
    gl.uniform2f(Tile._texSizeLoc, texture.width, texture.height);
    if (lightSweep && lightSweep.intensity > 0.001) {
      gl.uniform2f(Tile._texSweepParamsLoc, lightSweep.progress, lightSweep.intensity);
      gl.uniform4f(
        Tile._texSweepBoundsLoc,
        lightSweep.uvBounds[0],
        lightSweep.uvBounds[1],
        lightSweep.uvBounds[2],
        lightSweep.uvBounds[3]
      );
      if (lightSweep.woodFinish) {
        gl.uniform3f(Tile._texSweepTintLoc, 1.0, 0.95, 0.84);
      } else {
        gl.uniform3f(Tile._texSweepTintLoc, 1.0, 0.985, 0.95);
      }
    } else {
      gl.uniform2f(Tile._texSweepParamsLoc, 0.0, 0.0);
    }
  }

  public drawTextureOnly(context: RenderContext, _texture: Texture, depth = 0): void {
    const gl = context.gl;
    if (this._glPrepared !== gl) this.prepare(gl);
    if (this._trianglesIndexCount <= 0 || !this._trianglesVAO) return;

    const { mvp } = context.computeTileMatrices(this.getRenderPuzzleMatrix());
    gl.uniformMatrix4fv(Tile._texMvpLoc, false, mvp);
    gl.uniform1f(Tile._texDepthLoc, depth);

    gl.bindVertexArray(this._trianglesVAO);
    gl.drawElements(gl.TRIANGLES, this._trianglesIndexCount, this._trianglesIndexType, this._trianglesIndexOffset);
  }

  public drawDieCutOnly(context: RenderContext, depth = 0): void {
    if (this._dieCutVertexCount <= 0 || !this._dieCutVAO) return;
    const { model, mvp } = context.computeTileMatrices(this.matrix);
    PrimitiveRenderer.drawDieCutBevelVaoBatched(
      context.gl,
      mvp,
      model,
      this._dieCutVAO,
      this._dieCutVertexCount,
      depth,
      this._dieCutFirstVertex
    );
  }

  private ensureCutEdgeMesh(gl: WebGL2RenderingContext): void {
    const key = this.outlineKey();
    if (this._cutEdgeGl !== gl || this._cutEdgeKey !== key) {
      if (this._sharedCutEdgeGl === gl && this._sharedCutEdgeKey === key) {
        this.disposeCutEdgeMesh();
        this._cutEdgeGl = gl;
        this._cutEdgeVAO = this._sharedCutEdgeVAO;
        this._cutEdgeFirstVertex = this._sharedCutEdgeFirstVertex;
        this._cutEdgeVertexCount = this._sharedCutEdgeVertexCount;
        this._cutEdgeKey = key;
        this._ownsCutEdgeBuffer = false;
      } else {
        this.buildCutEdgeMesh(gl);
      }
    }
  }

  public drawCutEdgeOnly(context: RenderContext, depth = 0, depthSpan = 0): void {
    const gl = context.gl;
    this.ensureCutEdgeMesh(gl);
    if (!this._cutEdgeVAO || this._cutEdgeVertexCount === 0) return;
    const { model, mvp } = context.computeTileMatrices(this.matrix);
    PrimitiveRenderer.drawCutEdgeVaoBatched(
      gl,
      mvp,
      model,
      this._cutEdgeVAO,
      this._cutEdgeVertexCount,
      depth,
      depthSpan,
      this._cutEdgeFirstVertex
    );
  }

  public static getDieCutWireframeColor(): Color {
    const bg = Settings.instance.getEffectiveBackColor();
    const lum = (0.299 * bg.r + 0.587 * bg.g + 0.114 * bg.b) / 255;
    return lum > 0.55 ? rgba(215, 95, 0, 255) : rgba(255, 165, 32, 255);
  }

  public static getCutEdgeWireframeColor(): Color {
    const bg = Settings.instance.getEffectiveBackColor();
    const lum = (0.299 * bg.r + 0.587 * bg.g + 0.114 * bg.b) / 255;
    return lum > 0.55 ? rgba(195, 20, 145, 255) : rgba(255, 64, 210, 255);
  }

  public static computeCutEdgeExtrusionClip(
    context: RenderContext,
    tileSize: number,
    isWood: boolean
  ): { x: number; y: number } {
    const viewScale = Math.max(Math.hypot(context.view[0], context.view[1]), 1e-4);
    const woodMul = isWood ? 1.25 : 1.0;
    const extX = Math.max(tileSize * 0.015, 0.9 / viewScale) * woodMul;
    const extY = Math.max(tileSize * 0.020, 1.2 / viewScale) * woodMul;
    const vp = context.viewProjection;
    return {
      x: extX * vp[0] + extY * vp[4],
      y: extX * vp[1] + extY * vp[5],
    };
  }

  public drawDieCutWireframeOnly(context: RenderContext, color: Color): void {
    const gl = context.gl;
    if (this._glPrepared !== gl) this.prepare(gl);
    if (this._dieCutVertexCount <= 0 || !this._dieCutVAO) return;
    const { mvp } = context.computeTileMatrices(this.matrix);
    PrimitiveRenderer.drawWireframeVaoBatched(
      gl,
      mvp,
      color.r / 255,
      color.g / 255,
      color.b / 255,
      color.a / 255,
      this._dieCutVAO,
      this._dieCutVertexCount,
      this._dieCutFirstVertex
    );
  }

  public drawCutEdgeWireframeOnly(context: RenderContext, depth = 0, depthSpan = 0): void {
    const gl = context.gl;
    this.ensureCutEdgeMesh(gl);
    if (!this._cutEdgeVAO || this._cutEdgeVertexCount === 0) return;
    const { model, mvp } = context.computeTileMatrices(this.matrix);
    PrimitiveRenderer.drawCutEdgeWireframeVaoBatched(
      gl,
      mvp,
      model,
      this._cutEdgeVAO,
      this._cutEdgeVertexCount,
      depth,
      depthSpan,
      this._cutEdgeFirstVertex
    );
  }

  public static getWireframeColors(): { meshColor: Color; outlineColor: Color } {
    const bg = Settings.instance.getEffectiveBackColor();
    const lum = (0.299 * bg.r + 0.587 * bg.g + 0.114 * bg.b) / 255;
    if (lum > 0.55) {
      return {
        meshColor: rgba(45, 115, 195, 255),
        outlineColor: rgba(18, 28, 46, 255),
      };
    }
    return {
      meshColor: rgba(96, 195, 255, 255),
      outlineColor: rgba(245, 250, 255, 255),
    };
  }

  public drawWireframeOnly(context: RenderContext, color: Color): void {
    const gl = context.gl;
    if (this._glPrepared !== gl) this.prepare(gl);
    if (this._trianglesIndexCount <= 0) return;

    if (!this._trianglesWireframeVAO && this._ownsStaticBuffers && this._trianglesVBO) {
      const verts = this.buildPuzzleSpaceVertices();
      const tris = triangulateVertices(verts);
      const lineIndices = buildTriangleWireframeIndices(tris, this._trianglesIndexType === gl.UNSIGNED_INT);
      gl.bindVertexArray(null);
      this._trianglesWireframeEBO = gl.createBuffer()!;
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this._trianglesWireframeEBO);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, lineIndices, gl.STATIC_DRAW);
      this._trianglesWireframeVAO = PrimitiveRenderer.createIndexedTriangleVao(
        gl,
        this._trianglesVBO,
        this._trianglesWireframeEBO
      );
    }
    if (!this._trianglesWireframeVAO) return;

    const { mvp } = context.computeTileMatrices(this.getRenderPuzzleMatrix());
    PrimitiveRenderer.drawIndexedWireframeVaoBatched(
      gl,
      mvp,
      color.r / 255,
      color.g / 255,
      color.b / 255,
      color.a / 255,
      this._trianglesWireframeVAO,
      this._trianglesIndexCount * 2,
      this._trianglesIndexType,
      this._trianglesIndexOffset * 2
    );
  }

  public drawWireframePerimeter(context: RenderContext, color: Color): void {
    const len = this._polygon.length;
    if (len < 2) return;
    if (!this._polygonLineCoords || this._polygonLineCoords.length !== len * 2) {
      const coords = new Float32Array(len * 2);
      for (let i = 0; i < len; i++) {
        coords[i * 2] = this._polygon[i].x;
        coords[i * 2 + 1] = this._polygon[i].y;
      }
      this._polygonLineCoords = coords;
    }
    const gl = context.gl;
    const { mvp } = context.computeTileMatrices(this.matrix);
    PrimitiveRenderer.drawDynamicBatched(
      gl,
      mvp,
      color.r / 255,
      color.g / 255,
      color.b / 255,
      color.a / 255,
      gl.LINE_LOOP,
      this._polygonLineCoords
    );
  }

  public drawBoundings(context: RenderContext): void {
    const s = Settings.instance;
    if (!s.hasTileDebugOverlay) return;
    const gl = context.gl;
    if (s.debugBoundingCircle && this._boundingCircle) {
      const { mvp } = context.computeTileMatrices(this.matrix);
      const numVertices = 50;
      const circleCoords = new Float32Array(numVertices * 2);
      for (let i = 0; i < numVertices; i++) {
        const a = (2 * Math.PI * i) / numVertices;
        circleCoords[i * 2] = this._boundingCircle.m.x + this._boundingCircle.r * Math.sin(a);
        circleCoords[i * 2 + 1] = this._boundingCircle.m.y + this._boundingCircle.r * Math.cos(a);
      }
      PrimitiveRenderer.drawLineLoop(gl, mvp, rgba(255, 0, 0, 255), circleCoords);
    }
    if (s.debugPolygonBounds) {
      const b = this.calculateBounds();
      PrimitiveRenderer.drawRectangle(gl, context.viewProjection, rgba(0, 255, 0, 255), b.xMin, b.yMin, b.width, b.height);
    }
    if (s.debugClipBounds) {
      const cb = this.calculateClipBounds();
      PrimitiveRenderer.drawRectangle(gl, context.viewProjection, rgba(0, 0, 255, 255), cb.xMin, cb.yMin, cb.width, cb.height);
    }
    if (s.debugGridBounds) {
      const gb = this.calculateGridBounds();
      PrimitiveRenderer.drawRectangle(gl, context.viewProjection, rgba(255, 255, 0, 255), gb.xMin, gb.yMin, gb.width, gb.height);
    }
  }

  public draw(context: RenderContext, texture: Texture, drawCutLines: boolean): void {
    const gl = context.gl;
    if (Settings.instance.debugWireframe) {
      const { meshColor, outlineColor } = Tile.getWireframeColors();
      PrimitiveRenderer.beginWireframeBatch(gl);
      this.drawWireframeOnly(context, meshColor);
      PrimitiveRenderer.beginColorBatch(gl);
      this.drawWireframePerimeter(context, outlineColor);
      gl.bindVertexArray(null);
    } else {
      Tile.beginTextureBatch(gl, texture);
      this.drawTextureOnly(context, texture);

      if (drawCutLines && !Settings.instance.debugDieCutWireframe && this._dieCutVertexCount > 0 && this._dieCutVAO) {
        PrimitiveRenderer.beginDieCutBatch(gl, -0.7071, -0.7071, this.isWoodFinish);
        this.drawDieCutOnly(context);
      }
    }

    if (Settings.instance.debugCutEdgeWireframe) {
      const clip = Tile.computeCutEdgeExtrusionClip(context, this.tileSize, this.isWoodFinish);
      PrimitiveRenderer.beginCutEdgeWireframeBatch(gl, clip.x, clip.y, Tile.getCutEdgeWireframeColor());
      this.drawCutEdgeWireframeOnly(context, 0, 0);
      gl.bindVertexArray(null);
    }

    if (Settings.instance.debugDieCutWireframe) {
      PrimitiveRenderer.beginWireframeBatch(gl);
      this.drawDieCutWireframeOnly(context, Tile.getDieCutWireframeColor());
      gl.bindVertexArray(null);
    }

    if (Settings.instance.hasTileDebugOverlay) {
      this.drawBoundings(context);
    }
  }

  public drawShadow(context: RenderContext): void {
    PrimitiveRenderer.beginColorBatch(context.gl);
    this.drawShadowBatched(context);
  }

  /** Draws the solid shadow silhouette at the given world offset (used for soft-blur shadow pass). */
  public drawShadowMaskBatched(context: RenderContext, offsetX: number, offsetY: number): void {
    const gl = context.gl;
    if (this._glPrepared !== gl) this.prepare(gl);
    if (this._trianglesIndexCount <= 0 || !this._trianglesVAO) return;
    PrimitiveRenderer.drawIndexedShadowVaoBatched(
      gl,
      context.computeOffsetTileMvp(this.getRenderPuzzleMatrix(), offsetX, offsetY),
      this._trianglesVAO,
      this._trianglesIndexCount,
      this._trianglesIndexType,
      this._trianglesIndexOffset
    );
  }

  /** Draws the shadow assuming PrimitiveRenderer.beginColorBatch was called. */
  public drawShadowBatched(context: RenderContext): void {
    const gl = context.gl;
    if (this._glPrepared !== gl) this.prepare(gl);
    if (this._trianglesIndexCount <= 0 || !this._trianglesVAO) return;

    const s = this.tileSize;
    const farX = s * 0.035;
    const farY = s * 0.045;
    const indexCount = this._trianglesIndexCount;
    const indexType = this._trianglesIndexType;
    const byteOffset = this._trianglesIndexOffset;
    const puzzleMat = this.getRenderPuzzleMatrix();
    PrimitiveRenderer.drawIndexedVaoTrianglesBatched(
      gl, context.computeOffsetTileMvp(puzzleMat, farX, farY), 0, 0, 0, 40 / 255, this._trianglesVAO, indexCount, indexType, byteOffset
    );
    PrimitiveRenderer.drawIndexedVaoTrianglesBatched(
      gl, context.computeOffsetTileMvp(puzzleMat, farX * 0.5, farY * 0.5), 0, 0, 0, 65 / 255, this._trianglesVAO, indexCount, indexType, byteOffset
    );
  }

  public appendUnconnectedPuzzleEdges(out: Point[][]): void {
    const ox = this.puzzleOffsetX;
    const oy = this.puzzleOffsetY;
    const pushShifted = (path: Point[]) => {
      if (path.length < 2) return;
      const shifted: Point[] = new Array(path.length);
      for (let i = 0; i < path.length; i++) {
        shifted[i] = { x: path[i].x + ox, y: path[i].y + oy };
      }
      out.push(shifted);
    };

    if (this.edges) {
      for (const e of this.edges) {
        if (!e.connected && e.path.length >= 2) pushShifted(e.path);
      }
      return;
    }

    if (!this.topConnected && this.topPath.length >= 2) pushShifted(this.topPath);
    if (!this.rightConnected && this.rightPath.length >= 2) pushShifted(this.rightPath);
    if (!this.bottomConnected && this.bottomPath.length >= 2) pushShifted(this.bottomPath);
    if (!this.leftConnected && this.leftPath.length >= 2) pushShifted(this.leftPath);
  }

  public drawSelectionOutline(context: RenderContext, depth = 0): void {
    PrimitiveRenderer.beginVertexColorBatch(context.gl);
    this.drawSelectionOutlineBatched(context, depth);
  }

  /** Draws the selection outline assuming PrimitiveRenderer.beginVertexColorBatch was called. */
  public drawSelectionOutlineBatched(context: RenderContext, depth = 0): void {
    const gl = context.gl;
    if (this._outlineGl !== gl || this._outlineKey !== this.outlineKey()) this.buildOutlineMesh(gl);
    if (!this._outlineVAO || this._outlineVertexCount === 0) return;
    const { mvp } = context.computeTileMatrices(this.matrix);
    PrimitiveRenderer.drawVertexColorTrianglesVao(gl, mvp, this._outlineVAO, this._outlineVertexCount, depth);
  }

  public outlineKey(): string {
    if (this.edges) {
      let bits = '';
      for (let i = 0; i < this.edges.length; i++) bits += this.edges[i].connected ? '1' : '0';
      return `${bits}:${this.tileSize}`;
    }
    const mask =
      (this.topConnected ? 1 : 0) |
      (this.rightConnected ? 2 : 0) |
      (this.bottomConnected ? 4 : 0) |
      (this.leftConnected ? 8 : 0);
    return `${mask}:${this.tileSize}`;
  }

  private disposeOutlineMesh(): void {
    if (this._outlineGl) {
      if (this._outlineVAO) this._outlineGl.deleteVertexArray(this._outlineVAO);
      if (this._outlineVBO) this._outlineGl.deleteBuffer(this._outlineVBO);
    }
    this._outlineVAO = null;
    this._outlineVBO = null;
    this._outlineVertexCount = 0;
    this._outlineGl = null;
    this._outlineKey = '';
  }

  // Outline geometry only depends on tile shape, size and connection flags, so it is built once and reused.
  private buildOutlineMesh(gl: WebGL2RenderingContext): void {
    this.disposeOutlineMesh();
    if (this._polygon.length === 0) this.triangulate();

    const glowColor = rgba(255, 195, 25, 120);
    const coreColor = rgba(255, 250, 190, 245);
    const s = this.tileSize;
    const glowWidth = Math.max(1.0, s * 0.03);
    const coreWidth = Math.max(0.5, s * 0.012);

    const chunks: Float32Array[] = [];
    const add = (points: Point[], isLoop: boolean) => {
      const mesh = PrimitiveRenderer.buildGlowPolylineTriangles(points, isLoop, glowWidth, glowColor, coreWidth, coreColor);
      if (mesh.length > 0) chunks.push(mesh);
    };

    if (this.edges) {
      const anyConnected = this.edges.some((e) => e.connected);
      if (!anyConnected && this._polygon.length > 0) {
        add(this._polygon, true);
      } else {
        for (const e of this.edges) {
          if (!e.connected && e.path.length > 0) add(e.path, false);
        }
      }
    } else if (!this.topConnected && !this.rightConnected && !this.bottomConnected && !this.leftConnected && this._polygon.length > 0) {
      add(this._polygon, true);
    } else {
      if (!this.topConnected && this.topPath.length > 0) add(this.topPath, false);
      if (!this.rightConnected && this.rightPath.length > 0) add(this.rightPath, false);
      if (!this.bottomConnected && this.bottomPath.length > 0) add(this.bottomPath, false);
      if (!this.leftConnected && this.leftPath.length > 0) add(this.leftPath, false);
    }

    this._outlineGl = gl;
    this._outlineKey = this.outlineKey();
    if (chunks.length === 0) return;

    let totalFloats = 0;
    for (const chunk of chunks) totalFloats += chunk.length;
    const data = new Float32Array(totalFloats);
    let offset = 0;
    for (const chunk of chunks) {
      data.set(chunk, offset);
      offset += chunk.length;
    }

    const vbo = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    this._outlineVBO = vbo;
    this._outlineVAO = PrimitiveRenderer.createVertexColorVao(gl, vbo);
    this._outlineVertexCount = totalFloats / 6;
  }

  private disposeCutEdgeMesh(): void {
    if (this._cutEdgeGl && this._ownsCutEdgeBuffer) {
      if (this._cutEdgeVAO) this._cutEdgeGl.deleteVertexArray(this._cutEdgeVAO);
      if (this._cutEdgeVBO) this._cutEdgeGl.deleteBuffer(this._cutEdgeVBO);
    }
    this._cutEdgeVAO = null;
    this._cutEdgeVBO = null;
    this._cutEdgeFirstVertex = 0;
    this._cutEdgeVertexCount = 0;
    this._cutEdgeGl = null;
    this._cutEdgeKey = '';
    this._ownsCutEdgeBuffer = false;
  }

  public buildCutEdgeVertexData(): Float32Array {
    if (this._polygon.length === 0) this.triangulate();

    const polylines: { points: Point[]; isLoop: boolean }[] = [];
    if (this.edges) {
      const anyConnected = this.edges.some((e) => e.connected);
      if (!anyConnected && this._polygon.length > 0) {
        polylines.push({ points: this._polygon, isLoop: true });
      } else {
        for (const e of this.edges) {
          if (!e.connected && e.path.length > 1) polylines.push({ points: e.path, isLoop: false });
        }
      }
    } else if (!this.topConnected && !this.rightConnected && !this.bottomConnected && !this.leftConnected && this._polygon.length > 0) {
      polylines.push({ points: this._polygon, isLoop: true });
    } else {
      if (!this.topConnected && this.topPath.length > 1) polylines.push({ points: this.topPath, isLoop: false });
      if (!this.rightConnected && this.rightPath.length > 1) polylines.push({ points: this.rightPath, isLoop: false });
      if (!this.bottomConnected && this.bottomPath.length > 1) polylines.push({ points: this.bottomPath, isLoop: false });
      if (!this.leftConnected && this.leftPath.length > 1) polylines.push({ points: this.leftPath, isLoop: false });
    }

    let segmentCount = 0;
    for (const pl of polylines) {
      segmentCount += pl.isLoop ? pl.points.length : pl.points.length - 1;
    }
    if (segmentCount <= 0) return new Float32Array(0);

    const data = new Float32Array(segmentCount * 6 * 5);
    let vi = 0;
    for (const pl of polylines) {
      const pts = pl.points;
      const count = pl.isLoop ? pts.length : pts.length - 1;
      for (let i = 0; i < count; i++) {
        const a = pts[i];
        const b = pts[(i + 1) % pts.length];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const len = Math.hypot(dx, dy);
        if (len < 1e-4) continue;
        // Clockwise tile perimeter in Y-down space: outward normal is (dy, -dx) / len
        const nx = dy / len;
        const ny = -dx / len;

        data[vi] = a.x; data[vi + 1] = a.y; data[vi + 2] = nx; data[vi + 3] = ny; data[vi + 4] = 0;
        data[vi + 5] = b.x; data[vi + 6] = b.y; data[vi + 7] = nx; data[vi + 8] = ny; data[vi + 9] = 0;
        data[vi + 10] = a.x; data[vi + 11] = a.y; data[vi + 12] = nx; data[vi + 13] = ny; data[vi + 14] = 1;

        data[vi + 15] = b.x; data[vi + 16] = b.y; data[vi + 17] = nx; data[vi + 18] = ny; data[vi + 19] = 0;
        data[vi + 20] = b.x; data[vi + 21] = b.y; data[vi + 22] = nx; data[vi + 23] = ny; data[vi + 24] = 1;
        data[vi + 25] = a.x; data[vi + 26] = a.y; data[vi + 27] = nx; data[vi + 28] = ny; data[vi + 29] = 1;
        vi += 30;
      }
    }

    if (vi === 0) return new Float32Array(0);
    return vi === data.length ? data : data.slice(0, vi);
  }

  private buildCutEdgeMesh(gl: WebGL2RenderingContext): void {
    this.disposeCutEdgeMesh();
    const finalData = this.buildCutEdgeVertexData();
    this._cutEdgeGl = gl;
    this._cutEdgeKey = this.outlineKey();
    if (finalData.length === 0) return;

    const vbo = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, finalData, gl.STATIC_DRAW);
    this._cutEdgeVBO = vbo;
    this._cutEdgeVAO = PrimitiveRenderer.createCutEdgeVao(gl, vbo);
    this._cutEdgeFirstVertex = 0;
    this._cutEdgeVertexCount = finalData.length / 5;
    this._ownsCutEdgeBuffer = true;
  }

  public drawConnections(context: RenderContext): void {
    if (this.edges) {
      for (const e of this.edges) {
        if (!e.connected && e.neighbor && e.neighborEdgeIndex !== undefined) {
          const other = e.neighbor.edges?.[e.neighborEdgeIndex];
          if (other) this.drawConnection(context, e.path, other.path, e.neighbor.matrix);
        }
      }
      return;
    }
    if (this.top && !this.topConnected)
      this.drawConnection(context, this.topPath, this.top.bottomPath, this.top.matrix);
    if (this.right && !this.rightConnected)
      this.drawConnection(context, this.rightPath, this.right.leftPath, this.right.matrix);
    if (this.bottom && !this.bottomConnected)
      this.drawConnection(context, this.bottomPath, this.bottom.topPath, this.bottom.matrix);
    if (this.left && !this.leftConnected)
      this.drawConnection(context, this.leftPath, this.left.rightPath, this.left.matrix);
  }

  private drawConnection(context: RenderContext, myPath: Point[], otherPath: Point[], otherMatrix: Matrix2D): void {
    const mp0 = this.matrix.transformPoint(myPath[0]);
    const mp1 = this.matrix.transformPoint(myPath[myPath.length - 1]);
    const op0 = otherMatrix.transformPoint(otherPath[otherPath.length - 1]);
    const op1 = otherMatrix.transformPoint(otherPath[0]);

    const strip = new Float32Array([mp0.x, mp0.y, mp1.x, mp1.y, op0.x, op0.y, op1.x, op1.y]);
    PrimitiveRenderer.drawTriangleStrip(context.gl, context.viewProjection, rgba(255, 0, 255, 32), strip);
  }

  private static polygonFromPath(...paths: Point[][]): Point[] {
    const points: Point[] = [];
    for (const path of paths) {
      for (let i = 0; i < path.length - 1; i++) {
        points.push(path[i]);
      }
    }
    return points;
  }

  public hit(ipos: Point): boolean {
    if (this._polygon.length > 0) {
      const b = this.calculateBounds();
      if (ipos.x < b.xMin || ipos.x > b.xMax || ipos.y < b.yMin || ipos.y > b.yMax) return false;
    }
    const inv = this.matrix.clone();
    if (!inv.invert()) return false;
    const pos = inv.transformPoint(ipos);
    if (pos.x < 0 || pos.x >= this._width || pos.y < 0 || pos.y >= this._height) return false;
    return Tile.pointInPolygon(pos, this._polygon);
  }

  private static pointInPolygon(point: Point, poly: Point[]): boolean {
    const count = poly.length;
    let j = count - 1;
    let oddNodes = false;
    const x = point.x;
    const y = point.y;

    for (let i = 0; i < count; i++) {
      if (
        ((poly[i].y < y && poly[j].y >= y) || (poly[j].y < y && poly[i].y >= y)) &&
        (poly[i].x <= x || poly[j].x <= x)
      ) {
        if (poly[i].x + ((y - poly[i].y) / (poly[j].y - poly[i].y)) * (poly[j].x - poly[i].x) < x) {
          oddNodes = !oddNodes;
        }
      }
      j = i;
    }
    return oddNodes;
  }

  public move(dx: number, dy: number): void {
    this.matrix.translate(dx, dy, 'append');
    if (this._bounds) this._bounds.move(dx, dy);
    if (this._clipBounds) this._clipBounds.move(dx, dy);
  }

  public rotate(m: Matrix2D): void {
    this.matrix.multiply(m, 'append');
    this._bounds = null;
    this._clipBounds = null;
  }

  public invalidateBounds(): void {
    this._bounds = null;
    this._clipBounds = null;
  }

  public getCornerPoints(): Point[] {
    if (this.edges) {
      return this.matrix.transformPoints([
        { x: 0, y: 0 },
        { x: this._width, y: 0 },
        { x: this._width, y: this._height },
        { x: 0, y: this._height },
      ]);
    }
    return this.matrix.transformPoints([
      this.topLeft,
      this.topRight,
      this.bottomRight,
      this.bottomLeft,
    ]);
  }

  public serialize(w: BinaryWriter, groupIndex: number, boxIndex: number): void {
    w.writeInt32(boxIndex);
    w.writeInt32(groupIndex);
    w.writeInt32(this._width);
    w.writeInt32(this._height);

    w.writeBool(this.topConnected);
    w.writeBool(this.leftConnected);
    w.writeBool(this.bottomConnected);
    w.writeBool(this.rightConnected);

    Tile.serializePath(w, this.topPath);
    Tile.serializePath(w, this.leftPath);
    Tile.serializePath(w, this.bottomPath);
    Tile.serializePath(w, this.rightPath);

    w.writeInt32(this._portion.x);
    w.writeInt32(this._portion.y);
    w.writeInt32(this._portion.width);
    w.writeInt32(this._portion.height);

    w.writeInt32(this._destination.x);
    w.writeInt32(this._destination.y);
    w.writeInt32(this._destination.width);
    w.writeInt32(this._destination.height);

    w.writeFloat32(this.matrix.m11);
    w.writeFloat32(this.matrix.m12);
    w.writeFloat32(this.matrix.m21);
    w.writeFloat32(this.matrix.m22);
    w.writeFloat32(this.matrix.dx);
    w.writeFloat32(this.matrix.dy);
  }

  private static serializePath(w: BinaryWriter, path: Point[]): void {
    w.writeInt32(path.length);
    for (const p of path) {
      w.writeFloat32(p.x);
      w.writeFloat32(p.y);
    }
  }

  public static deserialize(
    r: BinaryReader,
    tileGroups: Map<number, TileGroup>,
    getBox: (boxIndex: number) => Box | undefined,
    createGroup: () => TileGroup
  ): Tile {
    const boxIndex = r.readInt32();
    const groupIndex = r.readInt32();
    const width = r.readInt32();
    const height = r.readInt32();

    const tile = new Tile();
    tile.topConnected = r.readBool();
    tile.leftConnected = r.readBool();
    tile.bottomConnected = r.readBool();
    tile.rightConnected = r.readBool();

    tile.topPath = Tile.deserializePath(r);
    tile.leftPath = Tile.deserializePath(r);
    tile.bottomPath = Tile.deserializePath(r);
    tile.rightPath = Tile.deserializePath(r);

    if (
      tile.topPath.length === 0 ||
      tile.leftPath.length === 0 ||
      tile.bottomPath.length === 0 ||
      tile.rightPath.length === 0
    ) {
      throw new RangeError('Tile path cannot be empty');
    }

    tile.topLeft = { x: Math.round(tile.topPath[0].x), y: Math.round(tile.topPath[0].y) };
    tile.topRight = { x: Math.round(tile.rightPath[0].x), y: Math.round(tile.rightPath[0].y) };
    tile.bottomRight = { x: Math.round(tile.bottomPath[0].x), y: Math.round(tile.bottomPath[0].y) };
    tile.bottomLeft = { x: Math.round(tile.leftPath[0].x), y: Math.round(tile.leftPath[0].y) };

    const portion: Rect = {
      x: r.readInt32(),
      y: r.readInt32(),
      width: r.readInt32(),
      height: r.readInt32(),
    };
    const destination: Rect = {
      x: r.readInt32(),
      y: r.readInt32(),
      width: r.readInt32(),
      height: r.readInt32(),
    };
    tile.setDimensions(width, height, portion, destination);

    tile.matrix.m11 = r.readFloat32();
    tile.matrix.m12 = r.readFloat32();
    tile.matrix.m21 = r.readFloat32();
    tile.matrix.m22 = r.readFloat32();
    tile.matrix.dx = r.readFloat32();
    tile.matrix.dy = r.readFloat32();

    let group = tileGroups.get(groupIndex);
    if (!group) {
      group = createGroup();
      tileGroups.set(groupIndex, group);
      if (boxIndex >= 0) {
        const box = getBox(boxIndex);
        if (box) {
          group.box = box;
          box.tileGroups.push(group);
        }
      }
    }
    group.addTile(tile);

    return tile;
  }

  private static deserializePath(r: BinaryReader): Point[] {
    const len = r.readInt32();
    if (len < 0 || len > 100000) {
      throw new RangeError(`Invalid tile path length: ${len}`);
    }
    const path: Point[] = new Array(len);
    for (let i = 0; i < len; i++) {
      path[i] = { x: r.readFloat32(), y: r.readFloat32() };
    }
    return path;
  }

  public serializeGraph(
    w: BinaryWriter,
    groupIndex: number,
    boxIndex: number,
    tileIndexMap: ReadonlyMap<Tile, number>
  ): void {
    const edges = this.edges ?? [];
    w.writeInt32(boxIndex);
    w.writeInt32(groupIndex);
    w.writeInt32(this._width);
    w.writeInt32(this._height);
    w.writeBool(this.isWhimsy);
    w.writeBool(this.isWoodFinish);
    w.writeInt32(edges.length);

    for (const edge of edges) {
      const neighborIdx = edge.neighbor ? (tileIndexMap.get(edge.neighbor) ?? -1) : -1;
      const neighborEdgeIdx = edge.neighbor && edge.neighborEdgeIndex !== undefined ? edge.neighborEdgeIndex : -1;
      w.writeInt32(neighborIdx);
      w.writeInt32(neighborEdgeIdx);
      w.writeBool(edge.connected);
      w.writeBool(edge.isBorder);
      Tile.serializePath(w, edge.path);
    }

    w.writeInt32(this._portion.x);
    w.writeInt32(this._portion.y);
    w.writeInt32(this._portion.width);
    w.writeInt32(this._portion.height);

    w.writeInt32(this._destination.x);
    w.writeInt32(this._destination.y);
    w.writeInt32(this._destination.width);
    w.writeInt32(this._destination.height);

    w.writeFloat32(this.matrix.m11);
    w.writeFloat32(this.matrix.m12);
    w.writeFloat32(this.matrix.m21);
    w.writeFloat32(this.matrix.m22);
    w.writeFloat32(this.matrix.dx);
    w.writeFloat32(this.matrix.dy);
  }

  public static deserializeGraph(
    r: BinaryReader,
    tileGroups: Map<number, TileGroup>,
    getBox: (boxIndex: number) => Box | undefined,
    createGroup: () => TileGroup
  ): { tile: Tile; edgeRefs: GraphTileEdgeRef[] } {
    const boxIndex = r.readInt32();
    const groupIndex = r.readInt32();
    const width = r.readInt32();
    const height = r.readInt32();
    const isWhimsy = r.readBool();
    const isWoodFinish = r.readBool();
    const edgeCount = r.readInt32();
    if (edgeCount < 0 || edgeCount > 10000) {
      throw new Error(`Invalid graph tile edge count: ${edgeCount}`);
    }

    const tile = new Tile();
    tile.isWhimsy = isWhimsy;
    tile.isWoodFinish = isWoodFinish;
    const edges: TileEdge[] = new Array(edgeCount);
    const edgeRefs: GraphTileEdgeRef[] = new Array(edgeCount);

    for (let i = 0; i < edgeCount; i++) {
      const neighborIndex = r.readInt32();
      const neighborEdgeIndex = r.readInt32();
      const connected = r.readBool();
      const isBorder = r.readBool();
      const path = Tile.deserializePath(r);
      edges[i] = {
        neighbor: null,
        connected,
        isBorder,
        path,
        neighborEdgeIndex: neighborEdgeIndex >= 0 ? neighborEdgeIndex : undefined,
      };
      edgeRefs[i] = { neighborIndex, neighborEdgeIndex };
    }
    tile.edges = edges;

    const portion: Rect = {
      x: r.readInt32(),
      y: r.readInt32(),
      width: r.readInt32(),
      height: r.readInt32(),
    };
    const destination: Rect = {
      x: r.readInt32(),
      y: r.readInt32(),
      width: r.readInt32(),
      height: r.readInt32(),
    };
    tile.setDimensions(width, height, portion, destination);

    tile.matrix.m11 = r.readFloat32();
    tile.matrix.m12 = r.readFloat32();
    tile.matrix.m21 = r.readFloat32();
    tile.matrix.m22 = r.readFloat32();
    tile.matrix.dx = r.readFloat32();
    tile.matrix.dy = r.readFloat32();

    let group = tileGroups.get(groupIndex);
    if (!group) {
      group = createGroup();
      tileGroups.set(groupIndex, group);
      if (boxIndex >= 0) {
        const box = getBox(boxIndex);
        if (box) {
          group.box = box;
          box.tileGroups.push(group);
        }
      }
    }
    group.addTile(tile);

    return { tile, edgeRefs };
  }
}
