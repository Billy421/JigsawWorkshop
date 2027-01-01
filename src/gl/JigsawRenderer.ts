import { createTaskYielder, ProgressCallback } from '../core/AsyncTask';
import { Box } from '../core/Box';
import type { LightSweepState } from '../core/CompletionCelebration';
import { Jigsaw } from '../core/Jigsaw';
import { Settings } from '../core/Settings';
import { Tile } from '../core/Tile';
import { TileGroup } from '../core/TileGroup';
import {
  IndexArray,
  IndexedTriangulation,
  triangulatePolygonIndexed,
  triangulateVertices,
} from '../core/Triangulate';
import { rgba } from '../core/types';
import { BackgroundRenderer } from './BackgroundRenderer';
import { PrimitiveRenderer } from './PrimitiveRenderer';
import { RenderContext } from './RenderContext';
import { Texture } from './Texture';

export interface GroupDepthSlot {
  readonly depth: number;
  readonly rimDepth: number;
  readonly rimSpan: number;
}

export interface LiftTransformParams {
  readonly pivotX: number;
  readonly pivotY: number;
  readonly scale: number;
  readonly shiftX: number;
  readonly shiftY: number;
}

/**
 * Computes the visual lift transform for lifted tile group(s) or a lifted sorting box.
 * Always pivots around the geometric bounds center so the lift animation is identical
 * regardless of where the user clicked/grabbed, and caps diagonal scale growth at
 * `2 * |shiftXPx|` so no edge moves rightward/downward into the drop shadow.
 */
export function computeLiftTransform(
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
  viewScale: number,
  liftFactor: number,
  kind: 'group' | 'box' = 'group'
): LiftTransformParams {
  const safeViewScale = Math.max(viewScale, 1e-4);
  const f = Math.max(0, Math.min(1, liftFactor));
  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;
  if (f <= 0) {
    return { pivotX: cx, pivotY: cy, scale: 1, shiftX: 0, shiftY: 0 };
  }
  const maxExtraScale = kind === 'box' ? 0.028 : 0.032;
  const shiftXPx = kind === 'box' ? -2.0 : -1.5;
  const shiftYPx = kind === 'box' ? -3.5 : -2.5;
  const maxDiagGrowPx = Math.abs(shiftXPx) * 2;
  const diagPx = Math.hypot(maxX - minX, maxY - minY) * safeViewScale;
  const extraScale = Math.min(maxExtraScale, maxDiagGrowPx / Math.max(diagPx, 1)) * f;
  return {
    pivotX: cx,
    pivotY: cy,
    scale: 1 + extraScale,
    shiftX: (shiftXPx * f) / safeViewScale,
    shiftY: (shiftYPx * f) / safeViewScale,
  };
}

/**
 * Computes the centered Z depth for group `groupIndex` out of `totalGroups` in [-0.9, 0.9]
 * so the back-most group's extruded cut-edge rim never exceeds WebGL's far plane (z = 1.0).
 */
export function computeGroupDepth(groupIndex: number, totalGroups: number): number {
  const safeTotal = Math.max(1, totalGroups);
  const invTotal = 1.8 / safeTotal;
  return 0.9 - (groupIndex + 0.5) * invTotal;
}

/**
 * Computes the tile face depth and cut-edge rim depth/span for group `groupIndex` out of `totalGroups`.
 */
export function computeGroupDepthSlot(groupIndex: number, totalGroups: number): GroupDepthSlot {
  const safeTotal = Math.max(1, totalGroups);
  const invTotal = 1.8 / safeTotal;
  const depth = 0.9 - (groupIndex + 0.5) * invTotal;
  const rimOffset = invTotal * 0.2;
  const rimSpan = invTotal * 0.25;
  return { depth, rimDepth: depth + rimOffset, rimSpan };
}

/**
 * WebGL2 rendering pipeline for a Jigsaw puzzle instance.
 */
export class JigsawRenderer {
  private _imageTexture: Texture | null = null;
  private _atlasGl: WebGL2RenderingContext | null = null;
  private _atlasTriVbo: WebGLBuffer | null = null;
  private _atlasTriEbo: WebGLBuffer | null = null;
  private _atlasTriVao: WebGLVertexArrayObject | null = null;
  private _atlasTriUseUint32 = false;
  private _atlasTriWireframeGl: WebGL2RenderingContext | null = null;
  private _atlasTriWireframeEbo: WebGLBuffer | null = null;
  private _atlasTriWireframeVao: WebGLVertexArrayObject | null = null;
  private _atlasDcVbo: WebGLBuffer | null = null;
  private _atlasDcVao: WebGLVertexArrayObject | null = null;
  private _atlasCeVbo: WebGLBuffer | null = null;
  private _atlasCeVao: WebGLVertexArrayObject | null = null;
  private readonly _batchTiles: Tile[] = [];
  private readonly _batchDepths: number[] = [];
  private readonly _batchRimDepths: number[] = [];
  private readonly _batchRimSpans: number[] = [];
  private readonly _batchSelectedGroups: TileGroup[] = [];
  private readonly _batchSelectedDepths: number[] = [];
  private readonly _liftedGroupsArray: TileGroup[] = [];
  private readonly _looseBatch: TileGroup[] = [];
  private readonly _liftedBoxGroups = new Set<TileGroup>();
  private readonly _shadowTiles: Tile[] = [];
  private readonly _emptyGroups: ReadonlySet<TileGroup> = new Set<TileGroup>();
  private _outlineGl: WebGL2RenderingContext | null = null;
  private _outlineVbo: WebGLBuffer | null = null;
  private _outlineEbo: WebGLBuffer | null = null;
  private _outlineVao: WebGLVertexArrayObject | null = null;
  private _outlineIndexCount = 0;
  private _outlineIndexType = 0;
  private _outlineLoopCoords: Float32Array | null = null;

  constructor(private readonly jigsaw: Jigsaw) {}

  public getImageTexture(gl: WebGL2RenderingContext): Texture {
    if (!this._imageTexture || this._imageTexture.gl !== gl) {
      if (this._imageTexture) this._imageTexture.dispose();
      const source = this.jigsaw.image ?? this.jigsaw.getPreviewImage();
      if (!source) {
        throw new Error('Puzzle image source is unavailable');
      }
      this._imageTexture = new Texture(gl, source);
      if (this.jigsaw.image) {
        this.jigsaw.releaseFullImage();
      }
    }
    return this._imageTexture;
  }

  public ensureTileAtlas(gl: WebGL2RenderingContext): void {
    if (this._atlasGl === gl) return;
    this.disposeTileAtlas();

    const tiles = this.jigsaw.getAllTiles();
    if (tiles.length === 0) {
      this._atlasGl = gl;
      return;
    }

    const triMeshes: IndexedTriangulation[] = new Array(tiles.length);
    const dcChunks: Float32Array[] = new Array(tiles.length);
    const ceChunks: Float32Array[] = new Array(tiles.length);
    const ceKeys: string[] = new Array(tiles.length);

    let totalTriVertFloats = 0;
    let totalTriIndices = 0;
    let totalDcFloats = 0;
    let totalCeFloats = 0;

    for (let i = 0; i < tiles.length; i++) {
      const t = tiles[i];
      const tri = t.getTriangleMeshData();
      const dc = t.buildDieCutVertexData();
      const ce = t.buildCutEdgeVertexData();
      triMeshes[i] = tri;
      dcChunks[i] = dc;
      ceChunks[i] = ce;
      ceKeys[i] = t.outlineKey();
      totalTriVertFloats += tri.vertices.length;
      totalTriIndices += tri.indices.length;
      totalDcFloats += dc.length;
      totalCeFloats += ce.length;
    }

    this.uploadTileAtlasChunks(
      gl,
      tiles,
      triMeshes,
      dcChunks,
      ceChunks,
      ceKeys,
      totalTriVertFloats,
      totalTriIndices,
      totalDcFloats,
      totalCeFloats
    );
  }

  /**
   * Pre-uploads the puzzle texture and builds the shared WebGL geometry atlas
   * cooperatively across frames so large puzzles don't freeze the UI on first draw.
   */
  public async prepareResourcesAsync(
    gl: WebGL2RenderingContext,
    onProgress?: ProgressCallback
  ): Promise<void> {
    if (gl.isContextLost()) return;
    this.getImageTexture(gl);
    await this.ensureTileAtlasAsync(gl, onProgress);
  }

  public async ensureTileAtlasAsync(
    gl: WebGL2RenderingContext,
    onProgress?: ProgressCallback
  ): Promise<void> {
    if (this._atlasGl === gl || gl.isContextLost()) return;
    this.disposeTileAtlas();

    const tiles = this.jigsaw.getAllTiles();
    if (tiles.length === 0) {
      this._atlasGl = gl;
      onProgress?.(0, 0);
      return;
    }

    onProgress?.(0, tiles.length);
    const yielder = createTaskYielder(40);

    const triMeshes: IndexedTriangulation[] = new Array(tiles.length);
    const dcChunks: Float32Array[] = new Array(tiles.length);
    const ceChunks: Float32Array[] = new Array(tiles.length);
    const ceKeys: string[] = new Array(tiles.length);

    let totalTriVertFloats = 0;
    let totalTriIndices = 0;
    let totalDcFloats = 0;
    let totalCeFloats = 0;

    for (let i = 0; i < tiles.length; i++) {
      const t = tiles[i];
      const tri = t.getTriangleMeshData();
      const dc = t.buildDieCutVertexData();
      const ce = t.buildCutEdgeVertexData();
      triMeshes[i] = tri;
      dcChunks[i] = dc;
      ceChunks[i] = ce;
      ceKeys[i] = t.outlineKey();
      totalTriVertFloats += tri.vertices.length;
      totalTriIndices += tri.indices.length;
      totalDcFloats += dc.length;
      totalCeFloats += ce.length;

      if ((i & 15) === 15 && (await yielder.maybeYield())) {
        if (gl.isContextLost()) return;
        onProgress?.(i + 1, tiles.length);
      }
    }

    if (gl.isContextLost()) return;
    this.uploadTileAtlasChunks(
      gl,
      tiles,
      triMeshes,
      dcChunks,
      ceChunks,
      ceKeys,
      totalTriVertFloats,
      totalTriIndices,
      totalDcFloats,
      totalCeFloats
    );
    onProgress?.(tiles.length, tiles.length);
  }

  private uploadTileAtlasChunks(
    gl: WebGL2RenderingContext,
    tiles: readonly Tile[],
    triMeshes: readonly IndexedTriangulation[],
    dcChunks: readonly Float32Array[],
    ceChunks: readonly Float32Array[],
    ceKeys: readonly string[],
    totalTriVertFloats: number,
    totalTriIndices: number,
    totalDcFloats: number,
    totalCeFloats: number
  ): void {
    const totalTriVerts = totalTriVertFloats >>> 1;
    const useUint32 = totalTriVerts > 65535;
    const indexType = useUint32 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT;
    const indexBytes = useUint32 ? 4 : 2;

    let triVbo: WebGLBuffer | null = null;
    let triEbo: WebGLBuffer | null = null;
    let triVao: WebGLVertexArrayObject | null = null;
    if (totalTriVertFloats > 0 && totalTriIndices > 0) {
      const packedVerts = new Float32Array(totalTriVertFloats);
      const packedIndices: IndexArray = useUint32
        ? new Uint32Array(totalTriIndices)
        : new Uint16Array(totalTriIndices);
      let vertOff = 0;
      let idxOff = 0;
      for (let i = 0; i < triMeshes.length; i++) {
        const mesh = triMeshes[i];
        const verts = mesh.vertices;
        const idxs = mesh.indices;
        const vertBase = vertOff >>> 1;
        if (verts.length > 0) {
          packedVerts.set(verts, vertOff);
          vertOff += verts.length;
        }
        for (let j = 0; j < idxs.length; j++) {
          packedIndices[idxOff++] = vertBase + idxs[j];
        }
      }
      gl.bindVertexArray(null);
      triVbo = gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER, triVbo);
      gl.bufferData(gl.ARRAY_BUFFER, packedVerts, gl.STATIC_DRAW);
      triEbo = gl.createBuffer()!;
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, triEbo);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, packedIndices, gl.STATIC_DRAW);
      triVao = PrimitiveRenderer.createIndexedTriangleVao(gl, triVbo, triEbo);
    }

    const uploadAtlas = (
      chunks: readonly Float32Array[],
      totalFloats: number,
      createVao: (g: WebGL2RenderingContext, vbo: WebGLBuffer) => WebGLVertexArrayObject
    ): { vbo: WebGLBuffer | null; vao: WebGLVertexArrayObject | null } => {
      if (totalFloats === 0) return { vbo: null, vao: null };
      const packed = new Float32Array(totalFloats);
      let off = 0;
      for (let i = 0; i < chunks.length; i++) {
        const c = chunks[i];
        if (c.length === 0) continue;
        packed.set(c, off);
        off += c.length;
      }
      const vbo = gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bufferData(gl.ARRAY_BUFFER, packed, gl.STATIC_DRAW);
      const vao = createVao(gl, vbo);
      return { vbo, vao };
    };

    const dcAtlas = uploadAtlas(dcChunks, totalDcFloats, PrimitiveRenderer.createDieCutVao);
    const ceAtlas = uploadAtlas(ceChunks, totalCeFloats, PrimitiveRenderer.createCutEdgeVao);

    this._atlasGl = gl;
    this._atlasTriVbo = triVbo;
    this._atlasTriEbo = triEbo;
    this._atlasTriVao = triVao;
    this._atlasTriUseUint32 = useUint32;
    this._atlasTriWireframeGl = null;
    this._atlasTriWireframeEbo = null;
    this._atlasTriWireframeVao = null;
    this._atlasDcVbo = dcAtlas.vbo;
    this._atlasDcVao = dcAtlas.vao;
    this._atlasCeVbo = ceAtlas.vbo;
    this._atlasCeVao = ceAtlas.vao;

    let idxOff = 0;
    let dcFirst = 0;
    let ceFirst = 0;
    for (let i = 0; i < tiles.length; i++) {
      const tileIdxCount = triMeshes[i].indices.length;
      const dcCount = dcChunks[i].length / 6;
      const ceCount = ceChunks[i].length / 5;
      tiles[i].attachSharedBuffers(
        gl,
        triVao,
        idxOff * indexBytes,
        tileIdxCount,
        indexType,
        dcAtlas.vao,
        dcFirst,
        dcCount,
        ceAtlas.vao,
        ceFirst,
        ceCount,
        ceKeys[i]
      );
      idxOff += tileIdxCount;
      dcFirst += dcCount;
      ceFirst += ceCount;
    }
  }

  private ensureTileWireframeAtlas(gl: WebGL2RenderingContext): void {
    if (this._atlasTriWireframeGl === gl || !this._atlasTriVbo) return;

    const tiles = this.jigsaw.getAllTiles();
    if (tiles.length === 0) {
      this._atlasTriWireframeGl = gl;
      return;
    }

    const triLists: IndexArray[] = new Array(tiles.length);
    const vertCounts: number[] = new Array(tiles.length);
    let totalLineIndices = 0;
    for (let i = 0; i < tiles.length; i++) {
      const verts = tiles[i].buildPuzzleSpaceVertices();
      const tris = triangulateVertices(verts);
      triLists[i] = tris;
      vertCounts[i] = verts.length >>> 1;
      totalLineIndices += Math.floor(tris.length / 3) * 6;
    }

    if (totalLineIndices === 0) {
      this._atlasTriWireframeGl = gl;
      return;
    }

    const packed: IndexArray = this._atlasTriUseUint32
      ? new Uint32Array(totalLineIndices)
      : new Uint16Array(totalLineIndices);
    let vertBase = 0;
    let dst = 0;
    for (let i = 0; i < triLists.length; i++) {
      const tris = triLists[i];
      const triCount = Math.floor(tris.length / 3);
      for (let t = 0; t < triCount; t++) {
        const src = t * 3;
        const a = vertBase + tris[src];
        const b = vertBase + tris[src + 1];
        const c = vertBase + tris[src + 2];
        packed[dst++] = a;
        packed[dst++] = b;
        packed[dst++] = b;
        packed[dst++] = c;
        packed[dst++] = c;
        packed[dst++] = a;
      }
      vertBase += vertCounts[i];
    }

    gl.bindVertexArray(null);
    const wfEbo = gl.createBuffer()!;
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, wfEbo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, packed, gl.STATIC_DRAW);
    const wfVao = PrimitiveRenderer.createIndexedTriangleVao(gl, this._atlasTriVbo, wfEbo);

    this._atlasTriWireframeEbo = wfEbo;
    this._atlasTriWireframeVao = wfVao;
    this._atlasTriWireframeGl = gl;

    for (let i = 0; i < tiles.length; i++) {
      tiles[i].attachSharedWireframeVao(wfVao);
    }
  }

  private disposeTileAtlas(): void {
    if (this._atlasGl) {
      if (this._atlasTriVao) this._atlasGl.deleteVertexArray(this._atlasTriVao);
      if (this._atlasTriVbo) this._atlasGl.deleteBuffer(this._atlasTriVbo);
      if (this._atlasTriEbo) this._atlasGl.deleteBuffer(this._atlasTriEbo);
      if (this._atlasTriWireframeVao) this._atlasGl.deleteVertexArray(this._atlasTriWireframeVao);
      if (this._atlasTriWireframeEbo) this._atlasGl.deleteBuffer(this._atlasTriWireframeEbo);
      if (this._atlasDcVao) this._atlasGl.deleteVertexArray(this._atlasDcVao);
      if (this._atlasDcVbo) this._atlasGl.deleteBuffer(this._atlasDcVbo);
      if (this._atlasCeVao) this._atlasGl.deleteVertexArray(this._atlasCeVao);
      if (this._atlasCeVbo) this._atlasGl.deleteBuffer(this._atlasCeVbo);
    }
    this._atlasGl = null;
    this._atlasTriVao = null;
    this._atlasTriVbo = null;
    this._atlasTriEbo = null;
    this._atlasTriUseUint32 = false;
    this._atlasTriWireframeGl = null;
    this._atlasTriWireframeVao = null;
    this._atlasTriWireframeEbo = null;
    this._atlasDcVao = null;
    this._atlasDcVbo = null;
    this._atlasCeVao = null;
    this._atlasCeVbo = null;
  }

  private disposeOutlineBuffers(): void {
    if (this._outlineGl) {
      if (this._outlineVao) this._outlineGl.deleteVertexArray(this._outlineVao);
      if (this._outlineVbo) this._outlineGl.deleteBuffer(this._outlineVbo);
      if (this._outlineEbo) this._outlineGl.deleteBuffer(this._outlineEbo);
    }
    this._outlineGl = null;
    this._outlineVao = null;
    this._outlineVbo = null;
    this._outlineEbo = null;
    this._outlineIndexCount = 0;
    this._outlineIndexType = 0;
  }

  public invalidateTileAtlas(): void {
    this.disposeTileAtlas();
  }

  public dispose(): void {
    this.disposeTileAtlas();
    this.disposeOutlineBuffers();
    if (this._imageTexture) {
      this._imageTexture.dispose();
      this._imageTexture = null;
    }
  }

  public drawBackgroundLayer(
    context: RenderContext,
    showImage: boolean,
    showBoxBackground: boolean,
    liftedBox: Box | null = null
  ): void {
    const gl = context.gl;
    BackgroundRenderer.drawSurface(
      gl,
      context.viewportWidth,
      context.viewportHeight,
      context.invViewMatrix ?? undefined
    );

    if (showImage) {
      const texture = this.getImageTexture(gl);
      const alpha = Settings.instance.backColor.a / 255;
      const outline = this.jigsaw.outline;
      if (outline && outline.length >= 3) {
        if (this._outlineGl !== gl) {
          this.disposeOutlineBuffers();
          const { vertices, indices } = triangulatePolygonIndexed(outline);
          this._outlineLoopCoords = vertices;
          if (indices.length > 0) {
            const vertCount = vertices.length >>> 1;
            const invW = 1 / (this.jigsaw.imageWidth || 1);
            const invH = 1 / (this.jigsaw.imageHeight || 1);
            const mesh = new Float32Array(vertCount * 4);
            for (let i = 0; i < vertCount; i++) {
              const x = vertices[i * 2];
              const y = vertices[i * 2 + 1];
              const dst = i * 4;
              mesh[dst] = x;
              mesh[dst + 1] = y;
              mesh[dst + 2] = x * invW;
              mesh[dst + 3] = y * invH;
            }
            gl.bindVertexArray(null);
            this._outlineVbo = gl.createBuffer()!;
            gl.bindBuffer(gl.ARRAY_BUFFER, this._outlineVbo);
            gl.bufferData(gl.ARRAY_BUFFER, mesh, gl.STATIC_DRAW);
            this._outlineEbo = gl.createBuffer()!;
            gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this._outlineEbo);
            gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
            this._outlineVao = PrimitiveRenderer.createIndexedTexturedVao(gl, this._outlineVbo, this._outlineEbo);
            this._outlineIndexCount = indices.length;
            this._outlineIndexType = indices instanceof Uint32Array ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT;
          }
          this._outlineGl = gl;
        }
        if (this._outlineVao && this._outlineIndexCount > 0) {
          PrimitiveRenderer.drawIndexedTexturedTrianglesVao(
            gl,
            context.viewProjection,
            texture.handle,
            this._outlineVao,
            this._outlineIndexCount,
            this._outlineIndexType,
            rgba(255, 255, 255, Math.round(alpha * 255))
          );
        }
        if (this._outlineLoopCoords && this._outlineLoopCoords.length >= 6) {
          PrimitiveRenderer.drawLineLoop(
            gl,
            context.viewProjection,
            rgba(255, 255, 255, Math.round(alpha * 110)),
            this._outlineLoopCoords
          );
        }
      } else {
        const w = this.jigsaw.nx * this.jigsaw.width;
        const h = this.jigsaw.ny * this.jigsaw.height;
        texture.draw(context, 0, 0, w, h, 0, w / (this.jigsaw.imageWidth || 1), 0, h / (this.jigsaw.imageHeight || 1), alpha);
      }
    }

    // All box backgrounds (including boxes containing a lifted group) are drawn behind all tiles
    const heldGroup = Settings.instance.debugHeldFreeRectangles ? this.jigsaw.selected : null;
    for (const box of this.jigsaw.boxes) {
      if (box === liftedBox) continue;
      box.drawBackground(context, showBoxBackground, heldGroup);
    }
  }

  public drawStaticForeground(
    context: RenderContext,
    drawCutLines: boolean,
    liftedGroups: Set<TileGroup>,
    clearTransparent = false,
    liftedBox: Box | null = null,
    targetFbo: WebGLFramebuffer | null = null,
    cutLineOpacity = 1.0,
    lightSweep: LightSweepState | null = null
  ): void {
    const gl = context.gl;
    if (clearTransparent) {
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    const texture = this.getImageTexture(gl);
    this.ensureTileAtlas(gl);

    if (Settings.instance.contactShadows && !Settings.instance.debugWireframe) {
      const shadowTiles = this._shadowTiles;
      shadowTiles.length = 0;
      for (const layer of this.jigsaw.layers) {
        if (layer instanceof Box) {
          if (layer === liftedBox || JigsawRenderer.boxHasLifted(layer, liftedGroups)) continue;
          for (const tg of layer.tileGroups) {
            if (liftedGroups.has(tg)) continue;
            for (const tile of tg.tiles) {
              if (context.isVisible(tile.calculateBounds())) shadowTiles.push(tile);
            }
          }
        } else {
          if (layer.box || liftedGroups.has(layer)) continue;
          for (const tile of layer.tiles) {
            if (context.isVisible(tile.calculateBounds())) shadowTiles.push(tile);
          }
        }
      }
      this.drawContactShadows(context, shadowTiles, targetFbo);
    }

    // Draw loose tile groups and non-lifted boxes in unified bottom-to-top Z-order
    const looseBatch = this._looseBatch;
    looseBatch.length = 0;
    const flushLooseBatch = (): void => {
      if (looseBatch.length === 0) return;
      this.drawGroupsDepthBatched(
        context,
        looseBatch,
        liftedGroups,
        texture,
        drawCutLines,
        true,
        false,
        targetFbo,
        cutLineOpacity,
        lightSweep
      );
      looseBatch.length = 0;
    };

    for (const layer of this.jigsaw.layers) {
      if (layer instanceof Box) {
        if (layer === liftedBox || JigsawRenderer.boxHasLifted(layer, liftedGroups) || layer.tileGroups.length === 0) {
          continue;
        }
        flushLooseBatch();
        layer.recalculateBounds();
        layer.drawBorder(context, layer === this.jigsaw.selectedBox, layer.index === this.jigsaw.dropTargetBoxId);
        this.drawGroupsDepthBatched(
          context,
          layer.tileGroups,
          liftedGroups,
          texture,
          drawCutLines,
          false,
          false,
          targetFbo,
          cutLineOpacity,
          lightSweep
        );
      } else {
        if (layer.box || liftedGroups.has(layer)) continue;
        looseBatch.push(layer);
      }
    }
    flushLooseBatch();
  }

  public drawDynamicOverlay(
    context: RenderContext,
    drawCutLines: boolean,
    drawConnections: boolean,
    liftedGroups: Set<TileGroup>,
    liftFactor = 1,
    liftedBox: Box | null = null,
    showBoxBackground = true
  ): void {
    const gl = context.gl;
    const texture = this.getImageTexture(gl);
    this.ensureTileAtlas(gl);

    // Lifted box on top of static scene (with lifted shadow and lift transform)
    if (liftedBox && liftedBox.tileGroups.length > 0) {
      liftedBox.recalculateBounds();
      const f = Math.max(0, Math.min(1, liftFactor));

      let boxLiftedContext = context;
      if (Settings.instance.liftAnimation && f > 0.001) {
        const b = liftedBox.calculateBounds();
        const viewScale = Math.hypot(context.view[0], context.view[1]);
        const t = computeLiftTransform(b.xMin, b.yMin, b.xMax, b.yMax, viewScale, f, 'box');
        boxLiftedContext = context.withLiftTransform(t.pivotX, t.pivotY, t.scale, t.shiftX, t.shiftY);
      }

      const drawBoxLiftedShadow = showBoxBackground && Settings.instance.liftedShadows;
      if (drawBoxLiftedShadow) {
        liftedBox.drawLiftedShadow(context, f);
      }
      this._liftedBoxGroups.clear();
      for (const tg of liftedBox.tileGroups) this._liftedBoxGroups.add(tg);
      this.drawLiftedShadows(context, this._liftedBoxGroups, f);
      this._liftedBoxGroups.clear();

      const heldGroup = Settings.instance.debugHeldFreeRectangles ? this.jigsaw.selected : null;
      liftedBox.drawBackground(boxLiftedContext, showBoxBackground, heldGroup, !drawBoxLiftedShadow);
      liftedBox.drawBorder(boxLiftedContext, liftedBox === this.jigsaw.selectedBox, liftedBox.index === this.jigsaw.dropTargetBoxId);
      this.drawGroupsDepthBatched(
        boxLiftedContext,
        liftedBox.tileGroups,
        liftedGroups,
        texture,
        drawCutLines,
        false,
        showBoxBackground && Settings.instance.contactShadows
      );
    }

    // Boxes containing a lifted group: border and resting tiles
    if (liftedGroups.size > 0) {
      for (const box of this.jigsaw.boxes) {
        if (box === liftedBox || !JigsawRenderer.boxHasLifted(box, liftedGroups)) continue;
        box.drawBorder(context, box === this.jigsaw.selectedBox, box.index === this.jigsaw.dropTargetBoxId);
        this.drawGroupsDepthBatched(
          context,
          box.tileGroups,
          liftedGroups,
          texture,
          drawCutLines,
          false,
          Settings.instance.contactShadows
        );
      }
    }

    // Lifted groups on top
    if (liftedGroups.size > 0) {
      const f = Math.max(0, Math.min(1, liftFactor));
      this.drawLiftedShadows(context, liftedGroups, f);

      let liftedContext = context;
      if (Settings.instance.liftAnimation && f > 0.001) {
        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;
        for (const g of liftedGroups) {
          for (const t of g.tiles) {
            const b = t.calculateBounds();
            if (b.xMin < minX) minX = b.xMin;
            if (b.yMin < minY) minY = b.yMin;
            if (b.xMax > maxX) maxX = b.xMax;
            if (b.yMax > maxY) maxY = b.yMax;
          }
        }
        if (Number.isFinite(minX)) {
          const viewScale = Math.hypot(context.view[0], context.view[1]);
          const t = computeLiftTransform(minX, minY, maxX, maxY, viewScale, f, 'group');
          liftedContext = context.withLiftTransform(t.pivotX, t.pivotY, t.scale, t.shiftX, t.shiftY);
        }
      }

      if (liftedGroups.size === 1) {
        let isWood = false;
        for (const g of liftedGroups) {
          if (g.tiles.length > 0) {
            isWood = g.tiles[0].isWoodFinish;
            break;
          }
        }
        if (Settings.instance.debugWireframe) {
          this.ensureTileWireframeAtlas(gl);
          const { meshColor, outlineColor } = Tile.getWireframeColors();
          PrimitiveRenderer.beginWireframeBatch(gl);
          for (const g of liftedGroups) {
            for (const t of g.tiles) {
              if (liftedContext.isVisible(t.calculateBounds())) t.drawWireframeOnly(liftedContext, meshColor);
            }
          }
          PrimitiveRenderer.beginColorBatch(gl);
          for (const g of liftedGroups) {
            for (const t of g.tiles) {
              if (liftedContext.isVisible(t.calculateBounds())) t.drawWireframePerimeter(liftedContext, outlineColor);
            }
          }
          gl.bindVertexArray(null);
        } else {
          if (!Settings.instance.debugCutEdgeWireframe && this.beginCutEdgePass(liftedContext, isWood)) {
            for (const g of liftedGroups) {
              for (const t of g.tiles) {
                if (liftedContext.isVisible(t.calculateBounds())) t.drawCutEdgeOnly(liftedContext, 0, 0);
              }
            }
          }
          Tile.beginTextureBatch(gl, texture);
          for (const g of liftedGroups) {
            for (const t of g.tiles) {
              if (liftedContext.isVisible(t.calculateBounds())) t.drawTextureOnly(liftedContext, texture, 0);
            }
          }
          if (drawCutLines && !Settings.instance.debugDieCutWireframe) {
            PrimitiveRenderer.beginDieCutBatch(gl, -0.7071, -0.7071, isWood);
            for (const g of liftedGroups) {
              for (const t of g.tiles) {
                if (liftedContext.isVisible(t.calculateBounds())) t.drawDieCutOnly(liftedContext, 0);
              }
            }
          }
        }
        if (Settings.instance.debugCutEdgeWireframe) {
          this.beginCutEdgeWireframePass(liftedContext, isWood);
          for (const g of liftedGroups) {
            for (const t of g.tiles) {
              if (liftedContext.isVisible(t.calculateBounds())) t.drawCutEdgeWireframeOnly(liftedContext, 0, 0);
            }
          }
          gl.bindVertexArray(null);
        }
        if (Settings.instance.debugDieCutWireframe) {
          const dcColor = Tile.getDieCutWireframeColor();
          PrimitiveRenderer.beginWireframeBatch(gl);
          for (const g of liftedGroups) {
            for (const t of g.tiles) {
              if (liftedContext.isVisible(t.calculateBounds())) t.drawDieCutWireframeOnly(liftedContext, dcColor);
            }
          }
          gl.bindVertexArray(null);
        }
        if (Settings.instance.hasTileDebugOverlay) {
          for (const g of liftedGroups) {
            for (const t of g.tiles) {
              if (liftedContext.isVisible(t.calculateBounds())) t.drawBoundings(liftedContext);
            }
          }
        }
        for (const g of liftedGroups) {
          if (g.isSelected) g.drawSelectionOutline(liftedContext);
        }
      } else {
        const lifted = this._liftedGroupsArray;
        lifted.length = 0;
        for (const g of liftedGroups) lifted.push(g);
        this.drawGroupsDepthBatched(liftedContext, lifted, this._emptyGroups, texture, drawCutLines, false, false);
      }
    }

    const selectedTile = this.jigsaw.selectedTile;
    if (drawConnections && selectedTile) {
      selectedTile.drawConnections(context);
      for (const neighbor of selectedTile.getNeighbors()) {
        neighbor.draw(context, texture, drawCutLines);
      }
      selectedTile.draw(context, texture, drawCutLines);
    }
  }

  private static boxHasLifted(box: Box, liftedGroups: ReadonlySet<TileGroup>): boolean {
    if (liftedGroups.size === 0) return false;
    for (const tg of box.tileGroups) {
      if (liftedGroups.has(tg)) return true;
    }
    return false;
  }

  private drawGroupsDepthBatched(
    context: RenderContext,
    groups: readonly TileGroup[],
    liftedGroups: ReadonlySet<TileGroup>,
    texture: Texture,
    drawCutLines: boolean,
    excludeBoxed: boolean,
    drawContactShadow = true,
    targetFbo: WebGLFramebuffer | null = null,
    cutLineOpacity = 1.0,
    lightSweep: LightSweepState | null = null
  ): void {
    const tiles = this._batchTiles;
    const depths = this._batchDepths;
    const rimDepths = this._batchRimDepths;
    const rimSpans = this._batchRimSpans;
    const selectedGroups = this._batchSelectedGroups;
    const selectedDepths = this._batchSelectedDepths;
    tiles.length = 0;
    depths.length = 0;
    rimDepths.length = 0;
    rimSpans.length = 0;
    selectedGroups.length = 0;
    selectedDepths.length = 0;

    const total = groups.length;

    for (let gi = 0; gi < total; gi++) {
      const tg = groups[gi];
      if ((excludeBoxed && tg.box) || liftedGroups.has(tg)) continue;
      const slot = computeGroupDepthSlot(gi, total);
      let groupHasVisible = false;
      for (const tile of tg.tiles) {
        if (context.isVisible(tile.calculateBounds())) {
          tiles.push(tile);
          depths.push(slot.depth);
          rimDepths.push(slot.rimDepth);
          rimSpans.push(slot.rimSpan);
          groupHasVisible = true;
        }
      }
      if (groupHasVisible && tg.isSelected) {
        selectedGroups.push(tg);
        selectedDepths.push(slot.depth);
      }
    }

    const count = tiles.length;
    if (count === 0) return;

    const gl = context.gl;
    const isWood = tiles[0]?.isWoodFinish ?? false;
    if (Settings.instance.debugWireframe) {
      this.ensureTileWireframeAtlas(gl);
      const { meshColor, outlineColor } = Tile.getWireframeColors();
      PrimitiveRenderer.beginWireframeBatch(gl);
      for (let i = 0; i < count; i++) {
        tiles[i].drawWireframeOnly(context, meshColor);
      }
      PrimitiveRenderer.beginColorBatch(gl);
      for (let i = 0; i < count; i++) {
        tiles[i].drawWireframePerimeter(context, outlineColor);
      }
      gl.bindVertexArray(null);
      if (selectedGroups.length > 0) {
        for (let i = 0; i < selectedGroups.length; i++) {
          selectedGroups[i].drawSelectionOutline(context, 0);
        }
      }
    } else {
      if (drawContactShadow) {
        this.drawContactShadows(context, tiles, targetFbo);
      }

      gl.clearDepth(1.0);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.depthMask(true);

      // Pass 1: Opaque tile textures (front-to-back for Early-Z)
      Tile.beginTextureBatch(gl, texture, lightSweep);
      for (let i = count - 1; i >= 0; i--) {
        tiles[i].drawTextureOnly(context, texture, depths[i]);
      }

      // Pass 1b: Opaque 2.5D cut-edge thickness along unconnected perimeters
      if (!Settings.instance.debugCutEdgeWireframe && this.beginCutEdgePass(context, isWood)) {
        for (let i = count - 1; i >= 0; i--) {
          tiles[i].drawCutEdgeOnly(context, rimDepths[i], rimSpans[i]);
        }
      }

      // Pass 2: Semi-transparent die-cut bevels clipped by upper tiles' depth
      if (drawCutLines && !Settings.instance.debugDieCutWireframe && cutLineOpacity > 0.005) {
        gl.depthMask(false);
        PrimitiveRenderer.beginDieCutBatch(
          gl,
          -0.7071,
          -0.7071,
          isWood,
          cutLineOpacity
        );
        for (let i = 0; i < count; i++) {
          tiles[i].drawDieCutOnly(context, depths[i]);
        }
      }

      // Pass 3: Selection outlines clipped by upper tiles' depth
      if (selectedGroups.length > 0) {
        gl.depthMask(false);
        for (let i = 0; i < selectedGroups.length; i++) {
          selectedGroups[i].drawSelectionOutline(context, selectedDepths[i]);
        }
      }

      gl.disable(gl.DEPTH_TEST);
      gl.depthMask(true);
    }

    if (Settings.instance.debugCutEdgeWireframe) {
      this.beginCutEdgeWireframePass(context, isWood);
      for (let i = 0; i < count; i++) {
        tiles[i].drawCutEdgeWireframeOnly(context, 0, 0);
      }
      gl.bindVertexArray(null);
    }

    if (Settings.instance.debugDieCutWireframe) {
      const dcColor = Tile.getDieCutWireframeColor();
      PrimitiveRenderer.beginWireframeBatch(gl);
      for (let i = 0; i < count; i++) {
        tiles[i].drawDieCutWireframeOnly(context, dcColor);
      }
      gl.bindVertexArray(null);
    }

    if (Settings.instance.hasTileDebugOverlay) {
      for (let i = 0; i < count; i++) {
        tiles[i].drawBoundings(context);
      }
    }
  }

  private beginCutEdgeWireframePass(context: RenderContext, isWood: boolean): void {
    const tileSize = (this.jigsaw.width + this.jigsaw.height) * 0.5;
    const clip = Tile.computeCutEdgeExtrusionClip(context, tileSize, isWood);
    PrimitiveRenderer.beginCutEdgeWireframeBatch(context.gl, clip.x, clip.y, Tile.getCutEdgeWireframeColor());
  }

  private getCutEdgeExtrusion(tileSize: number, viewScale: number, isWood: boolean): { x: number; y: number } {
    if (!Settings.instance.cutEdgeThickness || tileSize * viewScale <= 14) {
      return { x: 0, y: 0 };
    }
    const woodMul = isWood ? 1.25 : 1.0;
    return {
      x: Math.max(tileSize * 0.015, 0.9 / viewScale) * woodMul,
      y: Math.max(tileSize * 0.020, 1.2 / viewScale) * woodMul,
    };
  }

  private beginCutEdgePass(context: RenderContext, isWood: boolean): boolean {
    if (!Settings.instance.cutEdgeThickness) return false;
    const tileSize = (this.jigsaw.width + this.jigsaw.height) * 0.5;
    const viewScale = Math.max(Math.hypot(context.view[0], context.view[1]), 1e-4);
    const ext = this.getCutEdgeExtrusion(tileSize, viewScale, isWood);
    if (ext.x === 0 && ext.y === 0) return false;

    const vp = context.viewProjection;
    const clipOffX = ext.x * vp[0] + ext.y * vp[4];
    const clipOffY = ext.x * vp[1] + ext.y * vp[5];
    PrimitiveRenderer.beginCutEdgeBatch(context.gl, clipOffX, clipOffY, -0.7071, -0.7071, isWood);
    return true;
  }

  private drawContactShadows(
    context: RenderContext,
    tiles: readonly Tile[],
    targetFbo: WebGLFramebuffer | null = null
  ): void {
    if (tiles.length === 0 || Settings.instance.debugWireframe) return;
    const tileSize = (this.jigsaw.width + this.jigsaw.height) * 0.5;
    const viewScale = Math.max(Math.hypot(context.view[0], context.view[1]), 1e-4);
    const tilePx = tileSize * viewScale;
    if (tilePx <= 18) return;

    const zoomFade = Math.min(1, (tilePx - 18) / 16);
    const alpha = Math.round(110 * zoomFade);
    if (alpha <= 0) return;

    const gl = context.gl;
    const ext = this.getCutEdgeExtrusion(tileSize, viewScale, tiles[0]?.isWoodFinish ?? false);
    const offsetX = Math.min(Math.max(tileSize * 0.014, 1.0 / viewScale), 12 / viewScale) + ext.x;
    const offsetY = Math.min(Math.max(tileSize * 0.018, 1.4 / viewScale), 16 / viewScale) + ext.y;
    const blurCssPx = Math.min(Math.max(tileSize * 0.028 * viewScale, 2.0), 14);

    if (PrimitiveRenderer.beginSoftShadowPass(gl, context.viewportWidth, context.viewportHeight, targetFbo)) {
      for (let i = 0; i < tiles.length; i++) {
        tiles[i].drawShadowMaskBatched(context, offsetX, offsetY);
      }
      PrimitiveRenderer.endSoftShadowPass(
        gl,
        gl.drawingBufferWidth,
        gl.drawingBufferHeight,
        blurCssPx,
        rgba(0, 0, 0, alpha)
      );
      return;
    }

    PrimitiveRenderer.beginColorBatch(gl);
    for (let i = 0; i < tiles.length; i++) {
      tiles[i].drawShadowBatched(context);
    }
  }

  private drawLiftedShadows(
    context: RenderContext,
    liftedGroups: ReadonlySet<TileGroup>,
    liftFactor = 1
  ): void {
    if (!Settings.instance.liftedShadows || Settings.instance.debugWireframe) return;
    const gl = context.gl;
    const tileSize = (this.jigsaw.width + this.jigsaw.height) * 0.5;
    const viewScale = Math.max(Math.hypot(context.view[0], context.view[1]), 1e-4);
    const f = Math.max(0, Math.min(1, liftFactor));

    let isWood = false;
    for (const g of liftedGroups) {
      if (g.tiles.length > 0) {
        isWood = g.tiles[0].isWoodFinish;
        break;
      }
    }
    const ext = this.getCutEdgeExtrusion(tileSize, viewScale, isWood);

    const restOffX = Math.min(Math.max(tileSize * 0.014, 1.0 / viewScale), 12 / viewScale) + ext.x;
    const restOffY = Math.min(Math.max(tileSize * 0.018, 1.4 / viewScale), 16 / viewScale) + ext.y;
    const restBlur = Math.min(Math.max(tileSize * 0.028 * viewScale, 2.0), 14);
    const fullOffX = Math.min(Math.max(tileSize * 0.045, 4 / viewScale), 28 / viewScale) + ext.x * 0.5;
    const fullOffY = Math.min(Math.max(tileSize * 0.065, 6 / viewScale), 36 / viewScale) + ext.y * 0.5;
    const fullBlur = Math.min(Math.max(tileSize * 0.075 * viewScale, 5), 24);

    const offsetX = restOffX + (fullOffX - restOffX) * f;
    const offsetY = restOffY + (fullOffY - restOffY) * f;
    const blurCssPx = restBlur + (fullBlur - restBlur) * f;

    const tilePx = tileSize * viewScale;
    const contactActive = Settings.instance.contactShadows && tilePx > 18;
    const restAlpha = contactActive ? 110 * Math.min(1, (tilePx - 18) / 16) : 0;
    const alpha = Math.round(restAlpha + (96 - restAlpha) * f);
    if (alpha <= 0) return;

    if (PrimitiveRenderer.beginSoftShadowPass(gl, context.viewportWidth, context.viewportHeight, null)) {
      for (const g of liftedGroups) {
        for (const t of g.tiles) {
          if (context.isVisible(t.calculateBounds())) {
            t.drawShadowMaskBatched(context, offsetX, offsetY);
          }
        }
      }
      PrimitiveRenderer.endSoftShadowPass(
        gl,
        gl.drawingBufferWidth,
        gl.drawingBufferHeight,
        blurCssPx,
        rgba(0, 0, 0, alpha)
      );
      return;
    }

    for (const g of liftedGroups) g.drawShadow(context);
  }
}
