import { BinaryReader, BinaryWriter } from './BinaryIO';
import { BoundingCircle } from './BoundingCircle';
import { Bounds } from './Bounds';
import { Settings } from './Settings';
import { triangulatePolygon } from './Triangulate';
import { Circle, Matrix2D, Point, Rect, Triangle, rgba } from './types';
import { PrimitiveRenderer, createShaderProgram } from '../gl/PrimitiveRenderer';
import { RenderContext } from '../gl/RenderContext';
import { Texture } from '../gl/Texture';
import type { TileGroup } from './TileGroup';
import type { Box } from './Box';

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
  private _triangles: Triangle[] | null = null;
  private _boundingCircle: Circle | null = null;

  private _trianglesVAO: WebGLVertexArrayObject | null = null;
  private _trianglesVBO: WebGLBuffer | null = null;
  private _dieCutVAO: WebGLVertexArrayObject | null = null;
  private _dieCutVBO: WebGLBuffer | null = null;
  private _glPrepared: WebGL2RenderingContext | null = null;

  private _outlineGl: WebGL2RenderingContext | null = null;
  private _outlineVAO: WebGLVertexArrayObject | null = null;
  private _outlineVBO: WebGLBuffer | null = null;
  private _outlineRanges: number[] = [];
  private _outlineKey = NaN;
  private _dieCutVertices: Float32Array = new Float32Array(0);
  private _dieCutVertexCount = 0;

  private static _texGl: WebGL2RenderingContext | null = null;
  private static _texProgram: WebGLProgram = null!;
  private static _texMvpLoc: WebGLUniformLocation | null = null;
  private static _texDepthLoc: WebGLUniformLocation | null = null;
  private static _texSizeOffsetLoc: WebGLUniformLocation | null = null;
  private static _texSamplerLoc: WebGLUniformLocation | null = null;

  private static ensureTextureShader(gl: WebGL2RenderingContext): void {
    if (Tile._texGl === gl) return;
    Tile._texGl = gl;
    const vs = `#version 300 es
layout(location = 0) in vec2 coord2d;
uniform mat4 uMVP;
uniform float uDepth;
uniform vec4 sizeAndOffset;
out vec2 texcoord;
void main(void) {
  gl_Position = vec4((uMVP * vec4(coord2d, 0.0, 1.0)).xy, uDepth, 1.0);
  texcoord.x = (coord2d.x + sizeAndOffset.z) / sizeAndOffset.x;
  texcoord.y = (coord2d.y + sizeAndOffset.w) / sizeAndOffset.y;
}`;
    const fs = `#version 300 es
precision highp float;
uniform sampler2D textureName;
in vec2 texcoord;
out vec4 FragColor;
void main(void) {
  FragColor = texture(textureName, texcoord);
}`;
    Tile._texProgram = createShaderProgram(gl, vs, fs);
    Tile._texMvpLoc = gl.getUniformLocation(Tile._texProgram, 'uMVP');
    Tile._texDepthLoc = gl.getUniformLocation(Tile._texProgram, 'uDepth');
    Tile._texSizeOffsetLoc = gl.getUniformLocation(Tile._texProgram, 'sizeAndOffset');
    Tile._texSamplerLoc = gl.getUniformLocation(Tile._texProgram, 'textureName');
  }

  public get boundingCircle(): Circle | null {
    return this._boundingCircle;
  }

  public get portion(): Rect { return this._portion; }
  public get destination(): Rect { return this._destination; }

  private get tileSize(): number {
    const avg = (this._width + this._height) * 0.5;
    return avg > 0 ? avg : 180;
  }

  public setDimensions(width: number, height: number, portion: Rect, destination: Rect): void {
    this._width = width;
    this._height = height;
    this._portion = portion;
    this._destination = destination;
  }

  public triangulate(): void {
    this._polygon = Tile.polygonFromPath(this.topPath, this.rightPath, this.bottomPath, this.leftPath);
    this._triangles = triangulatePolygon(this._polygon);
    this._boundingCircle = BoundingCircle.compute(this._polygon);
    this.buildDieCutMesh();
  }

  public buildDieCutMesh(): void {
    const n = this._polygon.length;
    if (n < 3) {
      this._dieCutVertices = new Float32Array(0);
      this._dieCutVertexCount = 0;
      return;
    }

    const bevelW = Math.max(1.0, this.tileSize * 0.035);
    const highlightScale = 0.55;
    const shadowScale = 0.60;
    const vertCount = (n + 1) * 2;
    const verts = new Float32Array(vertCount * 6);
    let vi = 0;

    for (let loop = 0; loop <= n; loop++) {
      const i = loop % n;
      const ip = (i - 1 + n) % n;
      const in_ = (i + 1) % n;

      let txRaw = this._polygon[in_].x - this._polygon[ip].x;
      let tyRaw = this._polygon[in_].y - this._polygon[ip].y;
      const tlen = Math.sqrt(txRaw * txRaw + tyRaw * tyRaw);
      if (tlen < 0.0001) {
        txRaw = 1;
        tyRaw = 0;
      } else {
        txRaw /= tlen;
        tyRaw /= tlen;
      }

      const nOutX = tyRaw;
      const nOutY = -txRaw;
      const nInX = -nOutX;
      const nInY = -nOutY;

      const refDot = nOutX * -0.7071 + nOutY * -0.7071;
      const alphaScale = refDot >= 0 ? highlightScale : shadowScale;

      const ox = this._polygon[i].x;
      const oy = this._polygon[i].y;
      const ix2 = ox + bevelW * nInX;
      const iy2 = oy + bevelW * nInY;

      verts[vi++] = ox; verts[vi++] = oy;
      verts[vi++] = nOutX; verts[vi++] = nOutY;
      verts[vi++] = alphaScale; verts[vi++] = 0.0;

      verts[vi++] = ix2; verts[vi++] = iy2;
      verts[vi++] = nOutX; verts[vi++] = nOutY;
      verts[vi++] = alphaScale; verts[vi++] = 1.0;
    }

    this._dieCutVertices = verts;
    this._dieCutVertexCount = vertCount;
  }

  private prepare(gl: WebGL2RenderingContext): void {
    if (!this._triangles) this.triangulate();
    const tris = this._triangles!;
    const data = new Float32Array(tris.length * 6);
    let idx = 0;
    for (const t of tris) {
      data[idx++] = t.points[0].x; data[idx++] = t.points[0].y;
      data[idx++] = t.points[1].x; data[idx++] = t.points[1].y;
      data[idx++] = t.points[2].x; data[idx++] = t.points[2].y;
    }

    this._trianglesVBO = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this._trianglesVBO);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);

    this._trianglesVAO = gl.createVertexArray()!;
    gl.bindVertexArray(this._trianglesVAO);
    gl.bindBuffer(gl.ARRAY_BUFFER, this._trianglesVBO);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);
    gl.bindVertexArray(null);

    if (this._dieCutVertexCount > 0) {
      this._dieCutVBO = gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER, this._dieCutVBO);
      gl.bufferData(gl.ARRAY_BUFFER, this._dieCutVertices, gl.STATIC_DRAW);

      this._dieCutVAO = gl.createVertexArray()!;
      gl.bindVertexArray(this._dieCutVAO);
      gl.bindBuffer(gl.ARRAY_BUFFER, this._dieCutVBO);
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

    this._glPrepared = gl;
  }

  public dispose(): void {
    this.disposeOutlineMesh();
    if (this._glPrepared) {
      if (this._trianglesVAO) this._glPrepared.deleteVertexArray(this._trianglesVAO);
      if (this._trianglesVBO) this._glPrepared.deleteBuffer(this._trianglesVBO);
      if (this._dieCutVAO) this._glPrepared.deleteVertexArray(this._dieCutVAO);
      if (this._dieCutVBO) this._glPrepared.deleteBuffer(this._dieCutVBO);
      this._trianglesVAO = null;
      this._trianglesVBO = null;
      this._dieCutVAO = null;
      this._dieCutVBO = null;
      this._glPrepared = null;
    }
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
    return Bounds.fromPoints(this.getCornerPoints());
  }

  public static beginTextureBatch(gl: WebGL2RenderingContext, texture: Texture): void {
    Tile.ensureTextureShader(gl);
    gl.useProgram(Tile._texProgram);
    texture.bind();
    gl.uniform1i(Tile._texSamplerLoc, 0);
  }

  public drawTextureOnly(context: RenderContext, texture: Texture, depth = 0): void {
    const gl = context.gl;
    if (!this._triangles) this.triangulate();
    if (this._glPrepared !== gl) this.prepare(gl);

    const { mvp } = context.computeTileMatrices(this.matrix);
    gl.uniformMatrix4fv(Tile._texMvpLoc, false, mvp);
    gl.uniform1f(Tile._texDepthLoc, depth);
    gl.uniform4f(
      Tile._texSizeOffsetLoc,
      texture.width,
      texture.height,
      this._portion.x - this._destination.x,
      this._portion.y - this._destination.y
    );

    gl.bindVertexArray(this._trianglesVAO);
    gl.drawArrays(gl.TRIANGLES, 0, this._triangles!.length * 3);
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
      depth
    );
  }

  public drawBoundings(context: RenderContext): void {
    if (!Settings.instance.drawBoundings || !this._boundingCircle) return;
    const gl = context.gl;
    const { mvp } = context.computeTileMatrices(this.matrix);
    const numVertices = 50;
    const circleCoords = new Float32Array(numVertices * 2);
    for (let i = 0; i < numVertices; i++) {
      const a = (2 * Math.PI * i) / numVertices;
      circleCoords[i * 2] = this._boundingCircle.m.x + this._boundingCircle.r * Math.sin(a);
      circleCoords[i * 2 + 1] = this._boundingCircle.m.y + this._boundingCircle.r * Math.cos(a);
    }
    PrimitiveRenderer.drawLineLoop(gl, mvp, rgba(255, 0, 0, 255), circleCoords);
    const b = this.calculateBounds();
    PrimitiveRenderer.drawRectangle(gl, context.viewProjection, rgba(0, 255, 0, 255), b.xMin, b.yMin, b.width, b.height);
    const cb = this.calculateClipBounds();
    PrimitiveRenderer.drawRectangle(gl, context.viewProjection, rgba(0, 0, 255, 255), cb.xMin, cb.yMin, cb.width, cb.height);
  }

  public draw(context: RenderContext, texture: Texture, drawCutLines: boolean): void {
    const gl = context.gl;
    Tile.beginTextureBatch(gl, texture);
    this.drawTextureOnly(context, texture);

    if (drawCutLines && this._dieCutVertexCount > 0 && this._dieCutVAO) {
      PrimitiveRenderer.beginDieCutBatch(gl, -0.7071, -0.7071);
      this.drawDieCutOnly(context);
    }

    if (Settings.instance.drawBoundings) {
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
    if (!this._triangles) this.triangulate();
    if (this._glPrepared !== gl) this.prepare(gl);
    const vertexCount = this._triangles!.length * 3;
    PrimitiveRenderer.drawVaoTrianglesBatched(
      gl,
      context.computeOffsetTileMvp(this.matrix, offsetX, offsetY),
      0,
      0,
      0,
      1,
      this._trianglesVAO!,
      vertexCount
    );
  }

  /** Draws the shadow assuming PrimitiveRenderer.beginColorBatch was called. */
  public drawShadowBatched(context: RenderContext): void {
    const gl = context.gl;
    if (!this._triangles) this.triangulate();
    if (this._glPrepared !== gl) this.prepare(gl);

    const s = this.tileSize;
    const farX = s * 0.035;
    const farY = s * 0.045;
    const vertexCount = this._triangles!.length * 3;
    PrimitiveRenderer.drawVaoTrianglesBatched(
      gl, context.computeOffsetTileMvp(this.matrix, farX, farY), 0, 0, 0, 40 / 255, this._trianglesVAO!, vertexCount
    );
    PrimitiveRenderer.drawVaoTrianglesBatched(
      gl, context.computeOffsetTileMvp(this.matrix, farX * 0.5, farY * 0.5), 0, 0, 0, 65 / 255, this._trianglesVAO!, vertexCount
    );
  }

  public drawSelectionOutline(context: RenderContext): void {
    PrimitiveRenderer.beginVertexColorBatch(context.gl);
    this.drawSelectionOutlineBatched(context);
  }

  /** Draws the selection outline assuming PrimitiveRenderer.beginVertexColorBatch was called. */
  public drawSelectionOutlineBatched(context: RenderContext): void {
    const gl = context.gl;
    if (this._outlineGl !== gl || this._outlineKey !== this.outlineKey()) this.buildOutlineMesh(gl);
    if (!this._outlineVAO || this._outlineRanges.length === 0) return;
    const { mvp } = context.computeTileMatrices(this.matrix);
    PrimitiveRenderer.drawVertexColorStripRanges(gl, mvp, this._outlineVAO, this._outlineRanges);
  }

  private outlineKey(): number {
    return (
      (this.topConnected ? 1 : 0) |
      (this.rightConnected ? 2 : 0) |
      (this.bottomConnected ? 4 : 0) |
      (this.leftConnected ? 8 : 0)
    ) + this.tileSize * 16;
  }

  private disposeOutlineMesh(): void {
    if (this._outlineGl) {
      if (this._outlineVAO) this._outlineGl.deleteVertexArray(this._outlineVAO);
      if (this._outlineVBO) this._outlineGl.deleteBuffer(this._outlineVBO);
    }
    this._outlineVAO = null;
    this._outlineVBO = null;
    this._outlineRanges = [];
    this._outlineGl = null;
    this._outlineKey = NaN;
  }

  // Outline geometry only depends on tile shape, size and connection flags, so it is built once and reused.
  private buildOutlineMesh(gl: WebGL2RenderingContext): void {
    this.disposeOutlineMesh();
    if (!this._triangles) this.triangulate();

    const glowColor = rgba(255, 195, 25, 120);
    const coreColor = rgba(255, 250, 190, 245);
    const s = this.tileSize;
    const glowWidth = Math.max(1.0, s * 0.03);
    const coreWidth = Math.max(0.5, s * 0.012);

    const strips: Float32Array[] = [];
    const add = (points: Point[], isLoop: boolean) => {
      strips.push(...PrimitiveRenderer.buildGlowPolylineStrips(points, isLoop, glowWidth, glowColor, coreWidth, coreColor));
    };

    if (!this.topConnected && !this.rightConnected && !this.bottomConnected && !this.leftConnected && this._polygon.length > 0) {
      add(this._polygon, true);
    } else {
      if (!this.topConnected && this.topPath.length > 0) add(this.topPath, false);
      if (!this.rightConnected && this.rightPath.length > 0) add(this.rightPath, false);
      if (!this.bottomConnected && this.bottomPath.length > 0) add(this.bottomPath, false);
      if (!this.leftConnected && this.leftPath.length > 0) add(this.leftPath, false);
    }

    this._outlineGl = gl;
    this._outlineKey = this.outlineKey();
    if (strips.length === 0) return;

    let totalFloats = 0;
    for (const strip of strips) totalFloats += strip.length;
    const data = new Float32Array(totalFloats);
    const ranges: number[] = [];
    let offset = 0;
    for (const strip of strips) {
      data.set(strip, offset);
      ranges.push(offset / 6, strip.length / 6);
      offset += strip.length;
    }

    const vbo = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    this._outlineVBO = vbo;
    this._outlineVAO = PrimitiveRenderer.createVertexColorVao(gl, vbo);
    this._outlineRanges = ranges;
  }

  public drawConnections(context: RenderContext): void {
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
    boxes: Map<number, Box>,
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
        const box = boxes.get(boxIndex);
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
    const path: Point[] = new Array(len);
    for (let i = 0; i < len; i++) {
      path[i] = { x: r.readFloat32(), y: r.readFloat32() };
    }
    return path;
  }
}
