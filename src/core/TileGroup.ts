import { Bounds } from './Bounds';
import { Settings } from './Settings';
import { Sound } from './Sound';
import { Tile } from './Tile';
import { Matrix2D, Point, rgba } from './types';
import { PrimitiveRenderer } from '../gl/PrimitiveRenderer';
import { RenderContext } from '../gl/RenderContext';
import { Texture } from '../gl/Texture';
import type { Box } from './Box';
import type { Jigsaw } from './Jigsaw';

export interface BoundaryPolyline {
  points: Point[];
  isLoop: boolean;
}

/**
 * Chains directed boundary edge segments (in shared puzzle space, clockwise tile winding)
 * into closed loops and open polylines so selection outlines render with seamless mitered corners.
 */
export function chainBoundaryPolylines(
  segments: readonly (readonly Point[])[],
  eps = 0.05
): BoundaryPolyline[] {
  const minStepSq = 1e-8;
  const cleanedSegments: Point[][] = [];

  for (const seg of segments) {
    if (seg.length < 2) continue;
    const pts: Point[] = [{ x: seg[0].x, y: seg[0].y }];
    for (let i = 1; i < seg.length - 1; i++) {
      const prev = pts[pts.length - 1];
      const cur = seg[i];
      const dx = cur.x - prev.x;
      const dy = cur.y - prev.y;
      if (dx * dx + dy * dy >= minStepSq) {
        pts.push({ x: cur.x, y: cur.y });
      }
    }
    const end = seg[seg.length - 1];
    const last = pts[pts.length - 1];
    const edx = end.x - last.x;
    const edy = end.y - last.y;
    if (edx * edx + edy * edy < minStepSq) {
      if (pts.length > 1) {
        pts[pts.length - 1] = { x: end.x, y: end.y };
      } else {
        continue;
      }
    } else {
      pts.push({ x: end.x, y: end.y });
    }
    if (pts.length >= 2) {
      cleanedSegments.push(pts);
    }
  }

  if (cleanedSegments.length === 0) return [];

  const cellSize = Math.max(eps, 1e-4);
  const epsSq = eps * eps;
  const grid = new Map<string, number[]>();
  const vertices: Point[] = [];

  const getOrCreateVertex = (p: Point): number => {
    const cx = Math.floor(p.x / cellSize);
    const cy = Math.floor(p.y / cellSize);
    let bestId = -1;
    let bestDistSq = epsSq;

    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const bucket = grid.get(`${cx + dx},${cy + dy}`);
        if (!bucket) continue;
        for (const id of bucket) {
          const v = vertices[id];
          const vx = p.x - v.x;
          const vy = p.y - v.y;
          const dSq = vx * vx + vy * vy;
          if (dSq <= bestDistSq) {
            bestDistSq = dSq;
            bestId = id;
          }
        }
      }
    }

    if (bestId >= 0) return bestId;
    const id = vertices.length;
    vertices.push({ x: p.x, y: p.y });
    const key = `${cx},${cy}`;
    const bucket = grid.get(key);
    if (bucket) bucket.push(id);
    else grid.set(key, [id]);
    return id;
  };

  interface DirectedSegment {
    points: Point[];
    startId: number;
    endId: number;
    used: boolean;
  }

  const segEntries: DirectedSegment[] = [];
  const outgoing = new Map<number, number[]>();

  for (const pts of cleanedSegments) {
    const startId = getOrCreateVertex(pts[0]);
    const endId = getOrCreateVertex(pts[pts.length - 1]);
    const idx = segEntries.length;
    segEntries.push({ points: pts, startId, endId, used: false });
    const list = outgoing.get(startId);
    if (list) list.push(idx);
    else outgoing.set(startId, [idx]);
  }

  const result: BoundaryPolyline[] = [];
  const twoPi = Math.PI * 2;

  for (let i = 0; i < segEntries.length; i++) {
    const first = segEntries[i];
    if (first.used) continue;

    first.used = true;
    const chainPoints: Point[] = first.points.map((p) => ({ x: p.x, y: p.y }));
    const startVertex = first.startId;
    let currentVertex = first.endId;

    while (currentVertex !== startVertex) {
      const candidates = outgoing.get(currentVertex);
      if (!candidates) break;

      let chosenIdx = -1;
      let unusedCount = 0;
      for (const ci of candidates) {
        if (!segEntries[ci].used) {
          chosenIdx = ci;
          unusedCount++;
        }
      }
      if (unusedCount === 0) break;

      if (unusedCount > 1) {
        const v = chainPoints[chainPoints.length - 1];
        const prev = chainPoints[chainPoints.length - 2];
        const backAngle = Math.atan2(prev.y - v.y, prev.x - v.x);
        let bestDelta = Infinity;

        for (const ci of candidates) {
          const cand = segEntries[ci];
          if (cand.used) continue;
          const p0 = cand.points[0];
          const p1 = cand.points[1];
          const outAngle = Math.atan2(p1.y - p0.y, p1.x - p0.x);
          let delta = backAngle - outAngle;
          while (delta <= 0) delta += twoPi;
          while (delta > twoPi) delta -= twoPi;
          if (delta < bestDelta) {
            bestDelta = delta;
            chosenIdx = ci;
          }
        }
      }

      const nextSeg = segEntries[chosenIdx];
      nextSeg.used = true;
      for (let j = 1; j < nextSeg.points.length; j++) {
        const p = nextSeg.points[j];
        chainPoints.push({ x: p.x, y: p.y });
      }
      currentVertex = nextSeg.endId;
    }

    if (currentVertex === startVertex) {
      chainPoints.pop();
      while (chainPoints.length > 1) {
        const last = chainPoints[chainPoints.length - 1];
        const firstPt = chainPoints[0];
        const dx = last.x - firstPt.x;
        const dy = last.y - firstPt.y;
        if (dx * dx + dy * dy < minStepSq) {
          chainPoints.pop();
        } else {
          break;
        }
      }
      if (chainPoints.length >= 2) {
        result.push({ points: chainPoints, isLoop: true });
      }
    } else if (chainPoints.length >= 2) {
      result.push({ points: chainPoints, isLoop: false });
    }
  }

  return result;
}

export class TileGroup {
  public readonly tiles: Tile[] = [];
  private _selected = false;
  public box: Box | null = null;
  private readonly _puzzleMatrix = new Matrix2D();
  private _puzzleMatrixDirty = true;
  private _outlineGl: WebGL2RenderingContext | null = null;
  private _outlineVAO: WebGLVertexArrayObject | null = null;
  private _outlineVBO: WebGLBuffer | null = null;
  private _outlineVertexCount = 0;
  private _outlineKey = '';

  public addTile(tile: Tile): void {
    if (tile.tileGroup) {
      tile.tileGroup.removeTile(tile);
    }
    this.tiles.push(tile);
    tile.tileGroup = this;
    this._puzzleMatrixDirty = true;
    this.disposeOutlineMesh();
  }

  private removeTile(tile: Tile): void {
    const idx = this.tiles.indexOf(tile);
    if (idx >= 0) {
      this.tiles.splice(idx, 1);
      this._puzzleMatrixDirty = true;
      this.disposeOutlineMesh();
    }
  }

  public dispose(): void {
    this.disposeOutlineMesh();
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

  public invalidatePuzzleMatrix(): void {
    this._puzzleMatrixDirty = true;
  }

  /**
   * Shared puzzle-space-to-world matrix for all tiles in this group.
   * Drawing every tile in the group with the same matrix and bitwise-identical
   * puzzle-space seam vertices guarantees watertight GPU rasterization with zero cracks.
   */
  public getPuzzleMatrix(): Matrix2D {
    if (this._puzzleMatrixDirty && this.tiles.length > 0) {
      this.tiles[0].getPuzzleMatrixInto(this._puzzleMatrix);
      this._puzzleMatrixDirty = false;
    }
    return this._puzzleMatrix;
  }

  public setPuzzleMatrix(matrix: Matrix2D): void {
    if (this.tiles.length === 0) return;
    this._puzzleMatrix.m11 = matrix.m11;
    this._puzzleMatrix.m12 = matrix.m12;
    this._puzzleMatrix.m21 = matrix.m21;
    this._puzzleMatrix.m22 = matrix.m22;
    this._puzzleMatrix.dx = matrix.dx;
    this._puzzleMatrix.dy = matrix.dy;
    this._puzzleMatrixDirty = false;
    this.applyPuzzleMatrixToTiles();
    if (this.box) {
      this.box.recalculateBounds();
    }
  }

  /** Re-derives every tile's local-to-world matrix from the shared group transform to prevent drift. */
  public syncTileMatrices(): void {
    if (this.tiles.length <= 1) {
      this._puzzleMatrixDirty = true;
      return;
    }
    this._puzzleMatrixDirty = true;
    this.getPuzzleMatrix();
    this.applyPuzzleMatrixToTiles();
  }

  private applyPuzzleMatrixToTiles(): void {
    const g = this._puzzleMatrix;
    for (const tile of this.tiles) {
      tile.setMatrixFromPuzzleMatrix(g);
    }
  }

  public get isSelected(): boolean {
    return this._selected;
  }

  public contains(tile: Tile): boolean {
    return this.tiles.includes(tile);
  }

  public draw(context: RenderContext, texture: Texture, drawCutLines: boolean, isLifted = false): void {
    const count = this.tiles.length;
    if (count === 0) return;

    if (count === 1) {
      const tile = this.tiles[0];
      if (!context.isVisible(tile.calculateBounds())) return;
      if (isLifted && Settings.instance.liftedShadows && !Settings.instance.debugWireframe) tile.drawShadow(context);
      tile.draw(context, texture, drawCutLines);
      if (this._selected) tile.drawSelectionOutline(context);
      return;
    }

    let anyVisible = false;
    for (let i = 0; i < count; i++) {
      if (context.isVisible(this.tiles[i].calculateBounds())) {
        anyVisible = true;
        break;
      }
    }
    if (!anyVisible) return;

    const gl = context.gl;
    if (Settings.instance.debugWireframe) {
      const { meshColor, outlineColor } = Tile.getWireframeColors();
      PrimitiveRenderer.beginWireframeBatch(gl);
      for (const tile of this.tiles) {
        if (context.isVisible(tile.calculateBounds())) tile.drawWireframeOnly(context, meshColor);
      }
      PrimitiveRenderer.beginColorBatch(gl);
      for (const tile of this.tiles) {
        if (context.isVisible(tile.calculateBounds())) tile.drawWireframePerimeter(context, outlineColor);
      }
      gl.bindVertexArray(null);
    } else {
      if (isLifted && Settings.instance.liftedShadows) this.drawShadow(context);

      Tile.beginTextureBatch(gl, texture);
      for (const tile of this.tiles) {
        if (context.isVisible(tile.calculateBounds())) tile.drawTextureOnly(context, texture);
      }

      if (drawCutLines && !Settings.instance.debugDieCutWireframe) {
        PrimitiveRenderer.beginDieCutBatch(gl, -0.7071, -0.7071, this.tiles[0].isWoodFinish);
        for (const tile of this.tiles) {
          if (context.isVisible(tile.calculateBounds())) tile.drawDieCutOnly(context);
        }
      }
    }

    if (Settings.instance.debugCutEdgeWireframe) {
      const clip = Tile.computeCutEdgeExtrusionClip(context, this.tiles[0].tileSize, this.tiles[0].isWoodFinish);
      PrimitiveRenderer.beginCutEdgeWireframeBatch(gl, clip.x, clip.y, Tile.getCutEdgeWireframeColor());
      for (const tile of this.tiles) {
        if (context.isVisible(tile.calculateBounds())) tile.drawCutEdgeWireframeOnly(context, 0, 0);
      }
      gl.bindVertexArray(null);
    }

    if (Settings.instance.debugDieCutWireframe) {
      const dcColor = Tile.getDieCutWireframeColor();
      PrimitiveRenderer.beginWireframeBatch(gl);
      for (const tile of this.tiles) {
        if (context.isVisible(tile.calculateBounds())) tile.drawDieCutWireframeOnly(context, dcColor);
      }
      gl.bindVertexArray(null);
    }

    if (Settings.instance.hasTileDebugOverlay) {
      for (const tile of this.tiles) {
        if (context.isVisible(tile.calculateBounds())) tile.drawBoundings(context);
      }
    }

    if (this._selected) this.drawSelectionOutline(context);
  }

  public drawShadow(context: RenderContext): void {
    let begun = false;
    for (const tile of this.tiles) {
      if (!context.isVisible(tile.calculateBounds())) continue;
      if (!begun) {
        PrimitiveRenderer.beginColorBatch(context.gl);
        begun = true;
      }
      tile.drawShadowBatched(context);
    }
  }

  private computeOutlineKey(): string {
    if (this.tiles.length === 0) return '';
    let key = this.tiles[0].outlineKey();
    for (let i = 1; i < this.tiles.length; i++) {
      key += '|' + this.tiles[i].outlineKey();
    }
    return key;
  }

  private buildOutlineMesh(gl: WebGL2RenderingContext): void {
    this.disposeOutlineMesh();
    const key = this.computeOutlineKey();
    const segments: Point[][] = [];
    let sizeSum = 0;
    for (const tile of this.tiles) {
      tile.appendUnconnectedPuzzleEdges(segments);
      sizeSum += tile.tileSize;
    }
    const s = this.tiles.length > 0 ? sizeSum / this.tiles.length : 180;
    const glowColor = rgba(255, 195, 25, 120);
    const coreColor = rgba(255, 250, 190, 245);
    const glowWidth = Math.max(1.0, s * 0.03);
    const coreWidth = Math.max(0.5, s * 0.012);

    const polylines = chainBoundaryPolylines(segments);
    const chunks: Float32Array[] = [];
    for (const poly of polylines) {
      const mesh = PrimitiveRenderer.buildGlowPolylineTriangles(
        poly.points,
        poly.isLoop,
        glowWidth,
        glowColor,
        coreWidth,
        coreColor
      );
      if (mesh.length > 0) chunks.push(mesh);
    }

    this._outlineGl = gl;
    this._outlineKey = key;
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

  public drawSelectionOutline(context: RenderContext, depth = 0): void {
    const count = this.tiles.length;
    if (count === 0) return;
    if (count === 1) {
      if (context.isVisible(this.tiles[0].calculateBounds())) {
        this.tiles[0].drawSelectionOutline(context, depth);
      }
      return;
    }

    let anyVisible = false;
    for (let i = 0; i < count; i++) {
      if (context.isVisible(this.tiles[i].calculateBounds())) {
        anyVisible = true;
        break;
      }
    }
    if (!anyVisible) return;

    const gl = context.gl;
    if (this._outlineGl !== gl || this._outlineKey !== this.computeOutlineKey()) {
      this.buildOutlineMesh(gl);
    }
    if (!this._outlineVAO || this._outlineVertexCount === 0) return;

    PrimitiveRenderer.beginVertexColorBatch(gl);
    const { mvp } = context.computeTileMatrices(this.getPuzzleMatrix());
    PrimitiveRenderer.drawVertexColorTrianglesVao(gl, mvp, this._outlineVAO, this._outlineVertexCount, depth);
  }

  public move(dx: number, dy: number): void {
    for (const tile of this.tiles) {
      tile.move(dx, dy);
    }
    if (!this._puzzleMatrixDirty) {
      this._puzzleMatrix.dx += dx;
      this._puzzleMatrix.dy += dy;
    }
  }

  public rotate(x: number, y: number, angleDeg: number): void {
    if (this.tiles.length === 0) return;
    const m = new Matrix2D();
    m.translate(x, y);
    m.rotate(angleDeg);
    m.translate(-x, -y);

    if (this.tiles.length === 1) {
      this.tiles[0].rotate(m);
      this._puzzleMatrixDirty = true;
      return;
    }

    const g = this.getPuzzleMatrix();
    g.multiply(m, 'append');
    this.applyPuzzleMatrixToTiles();
  }

  public unrotate(): boolean {
    if (this.tiles.length === 0) return false;
    let firstTile = this.tiles[0];
    while (firstTile.leftConnected || firstTile.topConnected) {
      if (firstTile.topConnected && firstTile.top) firstTile = firstTile.top;
      else if (firstTile.leftConnected && firstTile.left) firstTile = firstTile.left;
      else break;
    }

    const rotation = Math.atan2(firstTile.matrix.m12, firstTile.matrix.m11);
    if (Math.abs(rotation) <= 1e-6) return false;
    const bc = firstTile.boundingCircle;
    const center = bc ? firstTile.matrix.transformPoint(bc.m) : { x: 0, y: 0 };

    const m = new Matrix2D();
    m.translate(center.x, center.y);
    m.rotate((-rotation * 180) / Math.PI);
    m.translate(-center.x, -center.y);

    if (this.tiles.length === 1) {
      this.tiles[0].rotate(m);
      this._puzzleMatrixDirty = true;
      return true;
    }

    const g = this.getPuzzleMatrix();
    g.multiply(m, 'append');
    this.applyPuzzleMatrixToTiles();
    return true;
  }

  public toggleSelection(): void {
    this._selected = !this._selected;
  }

  public toggleSelectionIfHit(pos: Point): boolean {
    if (!this.hit(pos)) return false;
    this.toggleSelection();
    return true;
  }

  public hit(pos: Point): Tile | null {
    for (const tile of this.tiles) {
      if (tile.hit(pos)) return tile;
    }
    return null;
  }

  public deselect(): void {
    this._selected = false;
  }

  public moveIfSelected(dx: number, dy: number): void {
    if (!this._selected) return;
    this.move(dx, dy);
  }

  public calculateBounds(): Bounds | null {
    let bounds: Bounds | null = null;
    for (const tile of this.tiles) {
      const tb = tile.calculateBounds();
      if (!bounds) bounds = Bounds.fromBounds(tb);
      else bounds.combineBounds(tb);
    }
    return bounds;
  }

  public calculateClipBounds(): Bounds | null {
    let bounds: Bounds | null = null;
    for (const tile of this.tiles) {
      const tb = tile.calculateClipBounds();
      if (!bounds) bounds = Bounds.fromBounds(tb);
      else bounds.combineBounds(tb);
    }
    return bounds;
  }

  public calculateGridBounds(): Bounds | null {
    let bounds: Bounds | null = null;
    for (const tile of this.tiles) {
      const tb = tile.calculateGridBounds();
      if (!bounds) bounds = Bounds.fromBounds(tb);
      else bounds.combineBounds(tb);
    }
    return bounds;
  }

  public checkMatch(jigsaw: Jigsaw, playSound = true): boolean {
    const d = ((jigsaw.width + jigsaw.height) / 2) * 0.6;
    for (const tile of this.tiles) {
      if (tile.edges) {
        for (const edge of tile.edges) {
          if (edge.connected || !edge.neighbor || edge.neighborEdgeIndex === undefined) continue;
          if (this.checkMatchGraphEdge(jigsaw, tile, edge.path, edge.neighbor, edge.neighborEdgeIndex, d, playSound)) {
            return true;
          }
        }
        continue;
      }

      const tilePoints = tile.getCornerPoints();

      if (!tile.leftConnected && this.checkMatchSide(jigsaw, tile, tilePoints, tile.left, 0, 3, 1, 2, d, playSound)) return true;
      if (!tile.topConnected && this.checkMatchSide(jigsaw, tile, tilePoints, tile.top, 1, 0, 2, 3, d, playSound)) return true;
      if (!tile.rightConnected && this.checkMatchSide(jigsaw, tile, tilePoints, tile.right, 2, 1, 3, 0, d, playSound)) return true;
      if (!tile.bottomConnected && this.checkMatchSide(jigsaw, tile, tilePoints, tile.bottom, 3, 2, 0, 1, d, playSound)) return true;
    }
    return false;
  }

  private checkMatchGraphEdge(
    jigsaw: Jigsaw,
    tile: Tile,
    myPath: Point[],
    tile2: Tile,
    otherEdgeIdx: number,
    d: number,
    playSound = true
  ): boolean {
    const otherEdge = tile2.edges?.[otherEdgeIdx];
    if (!otherEdge || myPath.length < 2 || otherEdge.path.length < 2) return false;

    const p1 = tile.matrix.transformPoint(myPath[0]);
    const p2 = tile.matrix.transformPoint(myPath[myPath.length - 1]);
    const q1 = tile2.matrix.transformPoint(otherEdge.path[otherEdge.path.length - 1]);
    const q2 = tile2.matrix.transformPoint(otherEdge.path[0]);

    const d1 = Math.hypot(p1.x - q1.x, p1.y - q1.y);
    const d2 = Math.hypot(p2.x - q2.x, p2.y - q2.y);
    if (d1 >= d || d2 >= d) return false;

    const v1x = p1.x - p2.x;
    const v1y = p1.y - p2.y;
    const v2x = q1.x - q2.x;
    const v2y = q1.y - q2.y;
    let angle = Math.atan2(v1y, v1x) - Math.atan2(v2y, v2x);
    while (angle > Math.PI) angle -= Math.PI * 2;
    while (angle < -Math.PI) angle += Math.PI * 2;
    if (Math.abs(angle) >= Math.PI * 0.45) return false;

    if (playSound) {
      Sound.click(undefined, tile.isWoodFinish ? 'wood' : 'cardboard');
    }

    tile.tileGroup.move(q1.x - p1.x, q1.y - p1.y);
    tile.tileGroup.rotate(q1.x, q1.y, (-angle * 180) / Math.PI);

    for (const tile1 of this.tiles) {
      if (!tile1.edges) continue;
      for (const e of tile1.edges) {
        if (e.neighbor && tile2.tileGroup.contains(e.neighbor)) {
          e.connected = true;
          if (e.neighborEdgeIndex !== undefined && e.neighbor.edges?.[e.neighborEdgeIndex]) {
            e.neighbor.edges[e.neighborEdgeIndex].connected = true;
          }
        }
      }
    }

    jigsaw.decreaseTileGroupsLeft();

    const preserveThis = !playSound && this.box !== null && tile2.tileGroup.box === null;
    const absorbed = preserveThis ? tile2.tileGroup : this;
    const targetGroup = preserveThis ? this : tile2.tileGroup;

    if (absorbed.box) absorbed.box.removeTileGroup(absorbed);

    jigsaw.removeTileGroup(absorbed);
    absorbed.disposeOutlineMesh();

    const tilesCopy = [...absorbed.tiles];
    for (const tile1 of tilesCopy) {
      tile1.tileGroup = null as unknown as TileGroup;
      targetGroup.addTile(tile1);
    }
    targetGroup.syncTileMatrices();
    if (targetGroup.box) {
      targetGroup.box.recalculateBounds();
    }

    jigsaw.sendToBack(targetGroup);
    targetGroup.checkMatch(jigsaw, false);
    return true;
  }

  private checkMatchSide(
    jigsaw: Jigsaw,
    tile: Tile,
    tilePoints: Point[],
    tile2: Tile | null,
    tp1: number,
    tp2: number,
    t2p1: number,
    t2p2: number,
    d: number,
    playSound = true
  ): boolean {
    if (!tile2) return false;
    const tile2Points = tile2.getCornerPoints();

    const d1 = Math.hypot(tilePoints[tp1].x - tile2Points[t2p1].x, tilePoints[tp1].y - tile2Points[t2p1].y);
    const d2 = Math.hypot(tilePoints[tp2].x - tile2Points[t2p2].x, tilePoints[tp2].y - tile2Points[t2p2].y);
    if (d1 >= d || d2 >= d) return false;

    if (playSound) {
      Sound.click(undefined, tile.isWoodFinish ? 'wood' : 'cardboard');
    }

    const dx = tile2Points[t2p1].x - tilePoints[tp1].x;
    const dy = tile2Points[t2p1].y - tilePoints[tp1].y;
    tile.tileGroup.move(dx, dy);

    const v1x = tilePoints[tp1].x - tilePoints[tp2].x;
    const v1y = tilePoints[tp1].y - tilePoints[tp2].y;
    const v2x = tile2Points[t2p1].x - tile2Points[t2p2].x;
    const v2y = tile2Points[t2p1].y - tile2Points[t2p2].y;
    const angle = Math.atan2(v1y, v1x) - Math.atan2(v2y, v2x);
    tile.tileGroup.rotate(tile2Points[t2p1].x, tile2Points[t2p1].y, (-angle * 180) / Math.PI);

    for (const tile1 of this.tiles) {
      if (tile1.left && tile2.tileGroup.contains(tile1.left)) {
        tile1.left.rightConnected = true;
        tile1.leftConnected = true;
      }
      if (tile1.right && tile2.tileGroup.contains(tile1.right)) {
        tile1.right.leftConnected = true;
        tile1.rightConnected = true;
      }
      if (tile1.top && tile2.tileGroup.contains(tile1.top)) {
        tile1.top.bottomConnected = true;
        tile1.topConnected = true;
      }
      if (tile1.bottom && tile2.tileGroup.contains(tile1.bottom)) {
        tile1.bottom.topConnected = true;
        tile1.bottomConnected = true;
      }
    }

    jigsaw.decreaseTileGroupsLeft();

    const preserveThis = !playSound && this.box !== null && tile2.tileGroup.box === null;
    const absorbed = preserveThis ? tile2.tileGroup : this;
    const targetGroup = preserveThis ? this : tile2.tileGroup;

    if (absorbed.box) absorbed.box.removeTileGroup(absorbed);

    jigsaw.removeTileGroup(absorbed);
    absorbed.disposeOutlineMesh();

    const tilesCopy = [...absorbed.tiles];
    for (const tile1 of tilesCopy) {
      tile1.tileGroup = null as unknown as TileGroup;
      targetGroup.addTile(tile1);
    }
    targetGroup.syncTileMatrices();
    if (targetGroup.box) {
      targetGroup.box.recalculateBounds();
    }

    jigsaw.sendToBack(targetGroup);
    targetGroup.checkMatch(jigsaw, false);
    return true;
  }
}
