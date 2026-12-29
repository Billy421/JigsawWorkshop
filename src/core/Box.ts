import { Bounds } from './Bounds';
import { MaxRectsPacker } from './MaxRectsPacker';
import { Settings } from './Settings';
import { Color, Point, isLightColor, rgba } from './types';
import { PrimitiveRenderer } from '../gl/PrimitiveRenderer';
import { RenderContext } from '../gl/RenderContext';
import type { Jigsaw } from './Jigsaw';
import type { TileGroup } from './TileGroup';

export const DEFAULT_BOX_COUNT = 9;
export const MAX_BOX_COUNT = 35;
export const MAX_BOX_NAME_LENGTH = 32;

export function sanitizeBoxName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().replace(/\s+/g, ' ').slice(0, MAX_BOX_NAME_LENGTH);
}

export function sanitizeBoxNames(raw: unknown): Record<number, string> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const out: Record<number, string> = {};
  let count = 0;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const id = Number(k);
    if (!Number.isInteger(id) || id < 1 || id > MAX_BOX_COUNT) continue;
    const cleaned = sanitizeBoxName(v);
    if (cleaned) {
      out[id] = cleaned;
      count++;
    }
  }
  return count > 0 ? out : undefined;
}

export function getBoxLabel(boxId: number): string {
  if (boxId === 0) return '0';
  if (boxId >= 1 && boxId <= 9) return String(boxId);
  if (boxId >= 10 && boxId <= MAX_BOX_COUNT) return String.fromCharCode(65 + (boxId - 10));
  return String(boxId);
}

export function parseBoxKey(key: string): number | null {
  if (key.length !== 1) return null;
  if (key >= '0' && key <= '9') return parseInt(key, 10);
  const upper = key.toUpperCase();
  if (upper >= 'A' && upper <= 'Z') return 10 + (upper.charCodeAt(0) - 65);
  return null;
}

export interface BoxBadgeGeometry {
  cx: number;
  cy: number;
  radius: number;
}

export interface BoxLabelPillGeometry {
  x: number;
  y: number;
  width: number;
  height: number;
  radius: number;
}

export class Box {
  public readonly tileGroups: TileGroup[] = [];
  public index: number;
  public name = '';
  private readonly _d: number;
  private _bounds: Bounds = new Bounds(0, 0);
  private _cachedFreeRectangles: Bounds[] = [];
  private _cachedFreeRectsKey = '';
  private _cachedTargetFreeRectangles: Bounds[] = [];
  private _cachedTargetFreeRectsKey = '';

  private static _numbersGl: WebGL2RenderingContext | null = null;
  private static _numbersTexture: WebGLTexture | null = null;
  private static _labelTexturesGl: WebGL2RenderingContext | null = null;
  private static _labelTextures = new Map<string, { tex: WebGLTexture; width: number; height: number }>();

  public static resetContext(): void {
    Box._numbersGl = null;
    Box._numbersTexture = null;
    Box._labelTextures.clear();
    Box._labelTexturesGl = null;
  }

  public static disposeContext(gl: WebGL2RenderingContext): void {
    if (Box._numbersGl === gl) {
      if (Box._numbersTexture) gl.deleteTexture(Box._numbersTexture);
      Box._numbersGl = null;
      Box._numbersTexture = null;
    }
    if (Box._labelTexturesGl === gl) {
      for (const entry of Box._labelTextures.values()) {
        gl.deleteTexture(entry.tex);
      }
      Box._labelTextures.clear();
      Box._labelTexturesGl = null;
    }
  }

  constructor(index: number, d: number) {
    this.index = index;
    this._d = d;
  }

  public get unitSize(): number {
    return this._d;
  }

  public get color(): Color {
    return Settings.instance.getBoxColor(this.index);
  }

  public containsTileGroup(tileGroup: TileGroup): boolean {
    if (this.tileGroups.length === 0 || tileGroup.tiles.length === 0) return false;
    const bounds = tileGroup.calculateBounds();
    if (!bounds) return false;
    this.recalculateBounds();
    return this._bounds.containsBounds(bounds);
  }

  public addTileGroup(tileGroup: TileGroup): void {
    if (tileGroup.box === this) return;
    this._cachedFreeRectsKey = '';
    this._cachedTargetFreeRectsKey = '';

    if (tileGroup.box) tileGroup.box.removeTileGroup(tileGroup);

    if (tileGroup.tiles.length === 0) {
      tileGroup.box = this;
      this.tileGroups.push(tileGroup);
      return;
    }

    if (this.tileGroups.length === 0) {
      tileGroup.box = this;
      this.tileGroups.push(tileGroup);
      this.recalculateBounds();
      return;
    }

    if (this.containsTileGroup(tileGroup)) {
      tileGroup.box = this;
      this.tileGroups.push(tileGroup);
      this.recalculateBounds();
      return;
    }

    const gridBounds = tileGroup.calculateGridBounds();
    if (gridBounds) {
      const newPos = this.getPos(tileGroup, this._d / 2);
      tileGroup.move(newPos.x - gridBounds.xMin, newPos.y - gridBounds.yMin);
    }

    tileGroup.box = this;
    this.tileGroups.push(tileGroup);
    this.recalculateBounds();
  }

  private collectPackingObstacles(margin: number): {
    obstacles: Bounds[];
    contentBounds: Bounds | null;
    refWidth: number;
    refHeight: number;
    key: string;
  } {
    const obstacles: Bounds[] = [];
    let contentBounds: Bounds | null = null;
    let refWidth = this._d;
    let refHeight = this._d;
    let hasRef = false;
    let key = `${this.tileGroups.length}:`;

    for (const boxGroup of this.tileGroups) {
      const gb = boxGroup.calculateGridBounds();
      if (!gb) continue;
      if (!contentBounds) contentBounds = Bounds.fromBounds(gb);
      else contentBounds.combineBounds(gb);

      for (const tile of boxGroup.tiles) {
        const tb = tile.calculateGridBounds();
        if (!hasRef && tb.width > 0 && tb.height > 0) {
          refWidth = tb.width;
          refHeight = tb.height;
          hasRef = true;
        }
        obstacles.push(new Bounds(tb.xMin - margin, tb.yMin - margin, tb.xMax + margin, tb.yMax + margin));
        key += `${Math.round(tb.xMin * 10)},${Math.round(tb.yMin * 10)},${Math.round(tb.xMax * 10)},${Math.round(tb.yMax * 10)};`;
      }
    }

    return { obstacles, contentBounds, refWidth, refHeight, key };
  }

  public calculateFreeRectangles(): Bounds[] {
    if (this.tileGroups.length === 0) {
      this._cachedFreeRectangles = [];
      this._cachedFreeRectsKey = '';
      return this._cachedFreeRectangles;
    }

    const margin = this._d / 2;
    const { obstacles, contentBounds, refWidth, refHeight, key } = this.collectPackingObstacles(margin);
    if (key === this._cachedFreeRectsKey) {
      return this._cachedFreeRectangles;
    }

    this._cachedFreeRectangles = MaxRectsPacker.computeFreeRectangles(
      obstacles,
      margin,
      refWidth,
      refHeight,
      refWidth,
      refHeight,
      contentBounds
    );
    this._cachedFreeRectsKey = key;
    return this._cachedFreeRectangles;
  }

  public calculateFreeRectanglesFor(tileGroup: TileGroup): Bounds[] {
    if (this.tileGroups.length === 0 || tileGroup.tiles.length === 0 || tileGroup.box === this) {
      return [];
    }

    const targetBounds = tileGroup.calculateGridBounds();
    if (!targetBounds) return [];

    let minTileWidth = Infinity;
    let minTileHeight = Infinity;
    for (const tile of tileGroup.tiles) {
      const tb = tile.calculateGridBounds();
      if (tb.width < minTileWidth) minTileWidth = tb.width;
      if (tb.height < minTileHeight) minTileHeight = tb.height;
    }
    if (!Number.isFinite(minTileWidth) || !Number.isFinite(minTileHeight)) {
      minTileWidth = targetBounds.width;
      minTileHeight = targetBounds.height;
    }

    const margin = this._d / 2;
    const { obstacles, contentBounds, key: boxKey } = this.collectPackingObstacles(margin);
    const targetKey =
      `${boxKey}|${Math.round(targetBounds.width * 10)},${Math.round(targetBounds.height * 10)},` +
      `${Math.round(minTileWidth * 10)},${Math.round(minTileHeight * 10)}`;
    if (targetKey === this._cachedTargetFreeRectsKey) {
      return this._cachedTargetFreeRectangles;
    }

    this._cachedTargetFreeRectangles = MaxRectsPacker.computeFreeRectangles(
      obstacles,
      margin,
      targetBounds.width,
      targetBounds.height,
      minTileWidth,
      minTileHeight,
      contentBounds
    );
    this._cachedTargetFreeRectsKey = targetKey;
    return this._cachedTargetFreeRectangles;
  }

  private getPos(tileGroup: TileGroup, margin: number): Point {
    const { obstacles, contentBounds } = this.collectPackingObstacles(margin);
    const tileGroupBounds = tileGroup.calculateGridBounds()!;
    const targetTileBounds = tileGroup.tiles.map((t) => t.calculateGridBounds());

    return MaxRectsPacker.findPosition(tileGroupBounds, obstacles, margin, targetTileBounds, null, contentBounds);
  }

  public removeTileGroup(tileGroup: TileGroup): void {
    const idx = this.tileGroups.indexOf(tileGroup);
    if (idx >= 0) this.tileGroups.splice(idx, 1);
    tileGroup.box = null;
    this._cachedFreeRectsKey = '';
    this._cachedTargetFreeRectsKey = '';
    this.recalculateBounds();
  }

  private static ensureNumbersTexture(gl: WebGL2RenderingContext): WebGLTexture {
    if (Box._numbersGl === gl && Box._numbersTexture) return Box._numbersTexture;
    Box._numbersGl = gl;

    const cellSize = 128;
    const cols = 6;
    const rows = 6;
    const canvas = document.createElement('canvas');
    canvas.width = cellSize * cols;
    canvas.height = cellSize * rows;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 88px "Segoe UI", system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let i = 0; i < MAX_BOX_COUNT; i++) {
      const col = i % cols;
      const row = Math.floor(i / cols);
      ctx.fillText(getBoxLabel(i + 1), col * cellSize + cellSize / 2, row * cellSize + cellSize / 2 + 4);
    }

    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindTexture(gl.TEXTURE_2D, null);

    Box._numbersTexture = tex;
    return tex;
  }

  private static ensureLabelTexture(
    gl: WebGL2RenderingContext,
    text: string
  ): { tex: WebGLTexture; width: number; height: number } | null {
    if (typeof document === 'undefined' || !text) return null;
    if (Box._labelTexturesGl !== gl) {
      Box._labelTextures.clear();
      Box._labelTexturesGl = gl;
    }
    const existing = Box._labelTextures.get(text);
    if (existing) return existing;

    if (Box._labelTextures.size >= 64) {
      for (const entry of Box._labelTextures.values()) {
        gl.deleteTexture(entry.tex);
      }
      Box._labelTextures.clear();
    }

    const height = 128;
    const padX = 40;
    const font = '600 68px "Segoe UI", system-ui, -apple-system, sans-serif';
    const canvas = document.createElement('canvas');
    const measureCtx = canvas.getContext('2d');
    if (!measureCtx) return null;
    measureCtx.font = font;
    const metrics = measureCtx.measureText(text);
    const width = Math.max(height, Math.min(2048, Math.ceil(metrics.width + padX * 2)));
    canvas.width = width;
    canvas.height = height;

    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, width, height);
    ctx.font = font;
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, width * 0.5, height * 0.5 + 4, width - padX * 2);

    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindTexture(gl.TEXTURE_2D, null);

    const entry = { tex, width, height };
    Box._labelTextures.set(text, entry);
    return entry;
  }

  public getCornerRadius(): number {
    const w = this._bounds.width;
    const h = this._bounds.height;
    if (w <= 0 || h <= 0) return 0;
    return Math.min(this._d * 0.16, w * 0.5, h * 0.5);
  }

  public getBadgeGeometry(): BoxBadgeGeometry | null {
    if (this.tileGroups.length === 0 || this.index < 1 || this.index > MAX_BOX_COUNT) return null;
    const w = this._bounds.width;
    const h = this._bounds.height;
    if (w <= 0 || h <= 0) return null;

    const radius = Math.min(this._d * 0.195, w * 0.4);
    const cornerRadius = this.getCornerRadius();
    const preferredX = this._bounds.xMin + cornerRadius + radius * 0.9;
    const minX = this._bounds.xMin + radius;
    const maxX = this._bounds.xMax - radius;
    const cx =
      minX <= maxX
        ? Math.min(Math.max(preferredX, minX), maxX)
        : (this._bounds.xMin + this._bounds.xMax) * 0.5;
    const cy = this._bounds.yMin;
    return { cx, cy, radius };
  }

  public getLabelPillGeometry(aspectOverride?: number): BoxLabelPillGeometry | null {
    if (this.tileGroups.length === 0 || !Settings.instance.showBoxNames || !this.name) return null;
    const badge = this.getBadgeGeometry();
    if (!badge) return null;
    const cached = Box._labelTextures.get(this.name);
    const aspect = aspectOverride ?? (cached ? cached.width / cached.height : null);
    if (aspect === null || !Number.isFinite(aspect) || aspect <= 0) return null;
    const height = badge.radius * 2;
    const width = Math.min(badge.radius * 16, aspect * height);
    const x = badge.cx + badge.radius * 1.28;
    const y = badge.cy - height * 0.5;
    const radius = height * 0.5;
    return { x, y, width, height, radius };
  }

  public drawBackground(
    context: RenderContext,
    showBoxBackground: boolean,
    heldGroup: TileGroup | null = null,
    drawShadow = true
  ): void {
    if (this.tileGroups.length === 0) return;
    this.recalculateBounds();
    const viewScale = Math.max(Math.hypot(context.view[0], context.view[1]), 1e-4);

    if (showBoxBackground) {
      const radius = this.getCornerRadius();
      const shadowBlur = drawShadow ? Math.min(Math.max(radius * 1.15, 10 / viewScale), 26 / viewScale) : 0;
      const shadowOffsetY = drawShadow ? Math.min(Math.max(radius * 0.35, 3 / viewScale), 9 / viewScale) : 0;

      PrimitiveRenderer.drawRoundedBox(context.gl, context.viewProjection, {
        x: this._bounds.xMin,
        y: this._bounds.yMin,
        width: this._bounds.width,
        height: this._bounds.height,
        radius,
        fillColor: this.color,
        sheenStrength: 1.0,
        shadowColor: drawShadow ? rgba(0, 0, 0, 72) : undefined,
        shadowOffsetX: 0,
        shadowOffsetY,
        shadowBlur,
      });
    }

    if (Settings.instance.debugBoxFreeRectangles) {
      const c = this.color;
      const fillColor = rgba(c.r, c.g, c.b, 48);
      const borderColor = rgba(c.r, c.g, c.b, 220);
      for (const pos of this.calculateFreeRectangles()) {
        PrimitiveRenderer.fillRectangle(
          context.gl,
          context.viewProjection,
          fillColor,
          pos.xMin,
          pos.yMin,
          pos.width,
          pos.height
        );
        PrimitiveRenderer.drawRectangle(
          context.gl,
          context.viewProjection,
          borderColor,
          pos.xMin,
          pos.yMin,
          pos.width,
          pos.height
        );
      }
    }

    if (Settings.instance.debugHeldFreeRectangles && heldGroup && heldGroup.box !== this) {
      const heldFill = rgba(0, 220, 255, 36);
      const heldBorder = rgba(0, 240, 255, 255);
      const thickness = 2 / viewScale;
      for (const pos of this.calculateFreeRectanglesFor(heldGroup)) {
        PrimitiveRenderer.fillRectangle(
          context.gl,
          context.viewProjection,
          heldFill,
          pos.xMin,
          pos.yMin,
          pos.width,
          pos.height
        );
        PrimitiveRenderer.drawThickRectangle(
          context.gl,
          context.viewProjection,
          heldBorder,
          pos.xMin,
          pos.yMin,
          pos.width,
          pos.height,
          thickness
        );
      }
    }
  }

  public drawLiftedShadow(context: RenderContext, liftFactor: number): void {
    if (this.tileGroups.length === 0) return;
    this.recalculateBounds();
    const f = Math.max(0, Math.min(1, liftFactor));
    const viewScale = Math.max(Math.hypot(context.view[0], context.view[1]), 1e-4);
    const radius = this.getCornerRadius();

    const restBlur = Math.min(Math.max(radius * 1.15, 10 / viewScale), 26 / viewScale);
    const restOffY = Math.min(Math.max(radius * 0.35, 3 / viewScale), 9 / viewScale);
    const fullBlur = Math.min(Math.max(radius * 2.0, 18 / viewScale), 38 / viewScale);
    const fullOffX = Math.min(Math.max(this._d * 0.045, 5 / viewScale), 14 / viewScale);
    const fullOffY = Math.min(Math.max(this._d * 0.065, 8 / viewScale), 20 / viewScale);

    const shadowBlur = restBlur + (fullBlur - restBlur) * f;
    const shadowOffsetX = fullOffX * f;
    const shadowOffsetY = restOffY + (fullOffY - restOffY) * f;
    const alpha = Math.round(72 + 44 * f);

    PrimitiveRenderer.drawRoundedBox(context.gl, context.viewProjection, {
      x: this._bounds.xMin,
      y: this._bounds.yMin,
      width: this._bounds.width,
      height: this._bounds.height,
      radius,
      shadowColor: rgba(0, 0, 0, alpha),
      shadowOffsetX,
      shadowOffsetY,
      shadowBlur,
    });
  }

  public drawBorder(context: RenderContext, isSelected = false, isDropTarget = false): void {
    if (this.tileGroups.length === 0) return;

    const viewScale = Math.max(Math.hypot(context.view[0], context.view[1]), 1e-4);
    const radius = this.getCornerRadius();
    const c = this.color;
    const light = isLightColor(c);

    const borderWidth = Math.min(Math.max(this._d * 0.02, 1.75 / viewScale), 3.0 / viewScale);
    const innerRimWidth = 1.0 / viewScale;
    const borderColor = rgba(c.r, c.g, c.b, isSelected ? 255 : 220);
    const innerRimColor = light ? rgba(24, 28, 36, 42) : rgba(255, 255, 255, 52);

    PrimitiveRenderer.drawRoundedBox(context.gl, context.viewProjection, {
      x: this._bounds.xMin,
      y: this._bounds.yMin,
      width: this._bounds.width,
      height: this._bounds.height,
      radius,
      borderColor,
      borderWidth,
      innerRimColor,
      innerRimWidth,
      shadowColor: isSelected ? rgba(c.r, c.g, c.b, 110) : undefined,
      shadowOffsetX: 0,
      shadowOffsetY: 0,
      shadowBlur: isSelected ? 10 / viewScale : 0,
    });

    const badge = this.getBadgeGeometry();
    if (badge) {
      if (isDropTarget) {
        const ringWidth = Math.min(Math.max(badge.radius * 0.16, 2.0 / viewScale), 3.2 / viewScale);
        const gap = Math.min(Math.max(badge.radius * 0.11, 1.5 / viewScale), 2.2 / viewScale);
        const outerR = badge.radius + gap + ringWidth;
        const glowBlur = Math.min(Math.max(badge.radius * 0.4, 4 / viewScale), 10 / viewScale);

        PrimitiveRenderer.drawRoundedBox(context.gl, context.viewProjection, {
          x: badge.cx - outerR,
          y: badge.cy - outerR,
          width: outerR * 2,
          height: outerR * 2,
          radius: outerR,
          borderColor: rgba(255, 213, 79, 255),
          borderWidth: ringWidth,
          innerRimColor: rgba(35, 39, 50, 230),
          innerRimWidth: gap,
          shadowColor: rgba(255, 213, 79, 110),
          shadowOffsetX: 0,
          shadowOffsetY: 0,
          shadowBlur: glowBlur,
        });
      }

      const badgeRing = Math.min(Math.max(badge.radius * 0.11, 1.1 / viewScale), 1.8 / viewScale);
      const badgeShadowBlur = Math.min(Math.max(badge.radius * 0.45, 4 / viewScale), 10 / viewScale);
      const badgeShadowY = Math.min(Math.max(badge.radius * 0.14, 1.2 / viewScale), 3 / viewScale);
      const badgeFill = rgba(c.r, c.g, c.b, 255);
      const badgeBorder = isDropTarget
        ? rgba(255, 255, 255, 230)
        : light
          ? rgba(24, 28, 36, 72)
          : rgba(255, 255, 255, 120);

      PrimitiveRenderer.drawRoundedBox(context.gl, context.viewProjection, {
        x: badge.cx - badge.radius,
        y: badge.cy - badge.radius,
        width: badge.radius * 2,
        height: badge.radius * 2,
        radius: badge.radius,
        fillColor: badgeFill,
        borderColor: badgeBorder,
        borderWidth: badgeRing,
        shadowColor: rgba(0, 0, 0, 82),
        shadowOffsetX: 0,
        shadowOffsetY: badgeShadowY,
        shadowBlur: badgeShadowBlur,
      });

      const tex = Box.ensureNumbersTexture(context.gl);
      const digitSize = badge.radius * 1.487;
      const slot = this.index - 1;
      const cols = 6;
      const rows = 6;
      const col = slot % cols;
      const row = Math.floor(slot / cols);
      const uMin = col / cols;
      const uMax = (col + 1) / cols;
      const vMin = row / rows;
      const vMax = (row + 1) / rows;
      const textColor = light ? rgba(24, 28, 36, 255) : rgba(255, 255, 255, 255);

      PrimitiveRenderer.drawTexture(
        context.gl,
        context.viewProjection,
        tex,
        badge.cx - digitSize * 0.5,
        badge.cy - digitSize * 0.5,
        digitSize,
        digitSize,
        uMin,
        uMax,
        vMin,
        vMax,
        textColor
      );

      if (Settings.instance.showBoxNames && this.name) {
        const labelTex = Box.ensureLabelTexture(context.gl, this.name);
        const pill = labelTex ? this.getLabelPillGeometry(labelTex.width / labelTex.height) : null;
        if (labelTex && pill) {
          const pillBorder = light ? rgba(24, 28, 36, 72) : rgba(255, 255, 255, 115);

          PrimitiveRenderer.drawRoundedBox(context.gl, context.viewProjection, {
            x: pill.x,
            y: pill.y,
            width: pill.width,
            height: pill.height,
            radius: pill.radius,
            fillColor: rgba(c.r, c.g, c.b, 238),
            borderColor: pillBorder,
            borderWidth: badgeRing,
            shadowColor: rgba(0, 0, 0, 72),
            shadowOffsetX: 0,
            shadowOffsetY: badgeShadowY,
            shadowBlur: badgeShadowBlur,
          });

          PrimitiveRenderer.drawTexture(
            context.gl,
            context.viewProjection,
            labelTex.tex,
            pill.x,
            pill.y,
            pill.width,
            pill.height,
            0,
            1,
            0,
            1,
            textColor
          );
        }
      }
    }
  }

  public hitBadge(pos: Point, labelAspectOverride?: number): boolean {
    if (this.tileGroups.length === 0) return false;
    const badge = this.getBadgeGeometry();
    if (!badge) return false;
    const dx = pos.x - badge.cx;
    const dy = pos.y - badge.cy;
    if (dx * dx + dy * dy <= badge.radius * badge.radius) return true;

    const pill = this.getLabelPillGeometry(labelAspectOverride);
    if (
      pill &&
      pos.x >= pill.x &&
      pos.x <= pill.x + pill.width &&
      pos.y >= pill.y &&
      pos.y <= pill.y + pill.height
    ) {
      const halfW = pill.width * 0.5;
      const halfH = pill.height * 0.5;
      const cx = pill.x + halfW;
      const cy = pill.y + halfH;
      const qx = Math.abs(pos.x - cx) - (halfW - pill.radius);
      const qy = Math.abs(pos.y - cy) - (halfH - pill.radius);
      return qx <= 0 || qy <= 0 || qx * qx + qy * qy <= pill.radius * pill.radius;
    }

    return false;
  }

  public hit(pos: Point): boolean {
    if (this.tileGroups.length === 0) return false;

    if (this.hitBadge(pos)) return true;

    if (!this._bounds.containsPoint(pos)) return false;
    const r = this.getCornerRadius();
    if (r <= 0) return true;

    const halfW = this._bounds.width * 0.5;
    const halfH = this._bounds.height * 0.5;
    const cx = this._bounds.xMin + halfW;
    const cy = this._bounds.yMin + halfH;
    const qx = Math.abs(pos.x - cx) - (halfW - r);
    const qy = Math.abs(pos.y - cy) - (halfH - r);
    if (qx <= 0 || qy <= 0) return true;
    return qx * qx + qy * qy <= r * r;
  }

  public move(dx: number, dy: number): void {
    if (this.tileGroups.length > 0) {
      for (const tg of this.tileGroups) tg.move(dx, dy);
    }
    this._bounds.move(dx, dy);
  }

  public calculateBounds(): Bounds {
    return this._bounds;
  }

  public calculateVisualBounds(): Bounds {
    if (this.tileGroups.length === 0) return new Bounds(0, 0);
    const badge = this.getBadgeGeometry();
    if (!badge) return Bounds.fromBounds(this._bounds);
    return new Bounds(
      this._bounds.xMin,
      Math.min(this._bounds.yMin, badge.cy - badge.radius),
      this._bounds.xMax,
      this._bounds.yMax
    );
  }

  public recalculateBounds(): void {
    this._cachedFreeRectsKey = '';
    this._cachedTargetFreeRectsKey = '';
    if (this.tileGroups.length === 0) {
      this._bounds = new Bounds(0, 0);
    } else {
      this._bounds = Bounds.fromBoundsList(this.tileGroups.map((tg) => tg.calculateClipBounds()));
      this._bounds.addMargin(this._d / 5);
    }
  }

  public bringToFront(jigsaw: Jigsaw, tileGroup: TileGroup): void {
    const idx = this.tileGroups.indexOf(tileGroup);
    if (idx >= 0) {
      this.tileGroups.splice(idx, 1);
      this.tileGroups.push(tileGroup);
    }
    jigsaw.bringBoxToFront(this);
  }

  public sendToBack(tileGroup: TileGroup): void {
    const idx = this.tileGroups.indexOf(tileGroup);
    if (idx >= 0) {
      this.tileGroups.splice(idx, 1);
      this.tileGroups.unshift(tileGroup);
    }
  }
}
