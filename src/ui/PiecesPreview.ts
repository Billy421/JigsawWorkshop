import { BoundingCircle } from '../core/BoundingCircle';
import { TilePathMethod, TilePathMethodWoodcut } from '../core/TilePathMethod';
import { getWhimsyShapesForTheme, transformWhimsyPolygon } from '../core/WhimsyShapes';
import { Circle, Point } from '../core/types';

export const PREVIEW_ROWS = 3;
export const PREVIEW_COLS = 6;
export const PREVIEW_PIECE_COUNT = PREVIEW_ROWS * PREVIEW_COLS;
export const PREVIEW_VIRTUAL_SIZE = 120;

export const DEFAULT_POSITION_SEED = 777;
export const DEFAULT_ROTATION_SEED = 759;
const ROTATION_STEPS = 32;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface PreviewPieceShape {
  polygon: Point[];
  boundingCircle: Circle;
}

export interface PreviewPiecePlacement {
  cx: number;
  cy: number;
  scale: number;
  angleDeg: number;
  shape: PreviewPieceShape;
}

export interface PiecesPreviewLayoutOptions {
  width: number;
  height: number;
  moveToGrid: boolean;
  rotate: boolean;
  cols?: number;
  rows?: number;
  padding?: number;
  positionSeed?: number;
  rotationSeed?: number;
}

/**
 * Generates sample piece polygons for the given TilePathMethod using a deterministic seed.
 */
export function generatePreviewShapes(
  method: TilePathMethod,
  count: number = PREVIEW_PIECE_COUNT,
  shapeSeed: number = 12345
): PreviewPieceShape[] {
  return TilePathMethod.withSeed(shapeSeed, () => {
    const shapes: PreviewPieceShape[] = [];
    const useWhimsies = method instanceof TilePathMethodWoodcut && method._whimsies;
    const pool = useWhimsies ? [...getWhimsyShapesForTheme(method._whimsyTheme)] : [];
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(TilePathMethod.r(0, i + 1));
      const tmp = pool[i];
      pool[i] = pool[j];
      pool[j] = tmp;
    }
    const maxWhimsies = Math.min(6, Math.max(4, Math.floor(count / 3)));
    const whimsyStride = useWhimsies ? Math.max(2, Math.floor(count / maxWhimsies)) : 0;
    let whimsySlot = 0;

    for (let i = 0; i < count; i++) {
      let polygon: Point[];
      if (useWhimsies && whimsyStride > 0 && i % whimsyStride === 1 && whimsySlot < maxWhimsies) {
        const def = pool[whimsySlot % pool.length];
        whimsySlot++;
        polygon = transformWhimsyPolygon(
          def,
          PREVIEW_VIRTUAL_SIZE * 0.5,
          PREVIEW_VIRTUAL_SIZE * 0.5,
          PREVIEW_VIRTUAL_SIZE * 0.44,
          TilePathMethod.rpm(0, 0.25)
        );
      } else {
        polygon = method.getPolygon(PREVIEW_VIRTUAL_SIZE, PREVIEW_VIRTUAL_SIZE);
      }
      const boundingCircle = BoundingCircle.compute(polygon);
      shapes.push({ polygon, boundingCircle });
    }
    return shapes;
  });
}

/**
 * Computes deterministic piece centers, scales, and rotation angles for the preview canvas,
 * mirroring the desktop ImageDialog detail preview (grid vs. scattered pile, upright vs. rotated).
 */
export function computePreviewPlacements(
  shapes: readonly PreviewPieceShape[],
  options: PiecesPreviewLayoutOptions
): PreviewPiecePlacement[] {
  const cols = options.cols ?? PREVIEW_COLS;
  const rows = options.rows ?? PREVIEW_ROWS;
  const padding = options.padding ?? 10;
  const availW = Math.max(1, options.width - padding * 2);
  const availH = Math.max(1, options.height - padding * 2);
  const cellSize = Math.min(availW / cols, availH / rows);
  const gridW = cols * cellSize;
  const gridH = rows * cellSize;
  const originX = (options.width - gridW) / 2;
  const originY = (options.height - gridH) / 2;
  const targetRadius = (cellSize * 0.82) / 2;

  const posRand = mulberry32(options.positionSeed ?? DEFAULT_POSITION_SEED);
  const rotRand = mulberry32(options.rotationSeed ?? DEFAULT_ROTATION_SEED);

  // Scattered pile spans the central area so pieces clearly overlap while staying inside bounds.
  const minCx = Math.max(padding + targetRadius, originX + gridW * 0.27);
  const maxCx = Math.min(options.width - padding - targetRadius, originX + gridW * 0.73);
  const minCy = Math.max(padding + targetRadius, originY + gridH * 0.28);
  const maxCy = Math.min(options.height - padding - targetRadius, originY + gridH * 0.72);
  const spanX = Math.max(0, maxCx - minCx);
  const spanY = Math.max(0, maxCy - minCy);

  const placements: PreviewPiecePlacement[] = [];
  for (let i = 0; i < shapes.length; i++) {
    const shape = shapes[i];
    const rx = posRand();
    const ry = posRand();
    const randomAngleDeg = Math.floor(rotRand() * ROTATION_STEPS) * (360 / ROTATION_STEPS);

    let cx: number;
    let cy: number;
    if (options.moveToGrid) {
      const col = i % cols;
      const row = Math.floor(i / cols);
      cx = originX + (col + 0.5) * cellSize;
      cy = originY + (row + 0.5) * cellSize;
    } else {
      cx = minCx + rx * spanX;
      cy = minCy + ry * spanY;
    }

    const r = shape.boundingCircle.r;
    const scale = r > 1e-3 ? targetRadius / r : 1;

    placements.push({
      cx,
      cy,
      scale,
      angleDeg: options.rotate ? randomAngleDeg : 0,
      shape,
    });
  }

  return placements;
}

/**
 * Renders the sample pieces onto a 2D canvas with crisp HiDPI scaling.
 */
export function renderPiecesPreview(
  canvas: HTMLCanvasElement,
  shapes: readonly PreviewPieceShape[],
  moveToGrid: boolean,
  rotate: boolean,
  positionSeed: number = DEFAULT_POSITION_SEED,
  rotationSeed: number = DEFAULT_ROTATION_SEED
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const cssWidth = canvas.clientWidth || parseInt(canvas.getAttribute('width') || '360', 10) || 360;
  const cssHeight = canvas.clientHeight || parseInt(canvas.getAttribute('height') || '192', 10) || 192;

  const targetW = Math.max(1, Math.round(cssWidth * dpr));
  const targetH = Math.max(1, Math.round(cssHeight * dpr));
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }

  ctx.save();
  ctx.scale(dpr, dpr);

  // Clean dark background matching the puzzle preview canvas
  ctx.fillStyle = '#14171d';
  ctx.fillRect(0, 0, cssWidth, cssHeight);

  const placements = computePreviewPlacements(shapes, {
    width: cssWidth,
    height: cssHeight,
    moveToGrid,
    rotate,
    positionSeed,
    rotationSeed,
  });

  // Subtle grid guide dots when grid arrangement is enabled
  if (moveToGrid) {
    ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
    for (const p of placements) {
      ctx.beginPath();
      ctx.arc(p.cx, p.cy, 1.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  for (let i = 0; i < placements.length; i++) {
    const p = placements[i];
    const poly = p.shape.polygon;
    if (poly.length < 3) continue;

    const bc = p.shape.boundingCircle;
    ctx.save();
    ctx.translate(p.cx, p.cy);
    if (p.angleDeg !== 0) {
      ctx.rotate((p.angleDeg * Math.PI) / 180);
    }
    ctx.scale(p.scale, p.scale);
    ctx.translate(-bc.m.x, -bc.m.y);

    ctx.beginPath();
    ctx.moveTo(poly[0].x, poly[0].y);
    for (let j = 1; j < poly.length; j++) {
      ctx.lineTo(poly[j].x, poly[j].y);
    }
    ctx.closePath();

    // Subtle per-piece tone variation so overlapping pieces stay clearly distinguishable
    const shade = 68 + ((i * 11) % 18);
    ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
    ctx.shadowBlur = 4;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 1.5;
    ctx.fillStyle = `rgb(${shade}, ${shade + 8}, ${shade + 22})`;
    ctx.fill();

    // Crisp piece outline without shadow bleed
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    ctx.strokeStyle = 'rgba(232, 237, 245, 0.92)';
    ctx.lineWidth = 1.25 / Math.max(p.scale, 1e-3);
    ctx.lineJoin = 'round';
    ctx.stroke();

    ctx.restore();
  }

  ctx.restore();
}
