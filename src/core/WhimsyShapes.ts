import { Point } from './types';

export interface WhimsyShapeDef {
  readonly id: string;
  readonly name: string;
  /** Clockwise polygon in normalized [-1, 1] space, strictly star-shaped around (0, 0). */
  readonly points: readonly Point[];
}

function buildStarPoints(): Point[] {
  const pts: Point[] = [];
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const r = i % 2 === 0 ? 1.0 : 0.46;
    pts.push({ x: Math.cos(a) * r, y: Math.sin(a) * r });
  }
  return pts;
}

function buildHeartPoints(): Point[] {
  const pts: Point[] = [];
  const count = 24;
  for (let i = 0; i < count; i++) {
    const t = (i / count) * Math.PI * 2;
    const x = (16 * Math.pow(Math.sin(t), 3)) / 17;
    const y = -(13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)) / 17 + 0.12;
    pts.push({ x, y });
  }
  return pts;
}

function buildButterflyPoints(): Point[] {
  const pts: Point[] = [];
  const count = 28;
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2;
    const r = 0.55 + 0.42 * Math.abs(Math.cos(a)) * (1 + 0.35 * Math.sin(a * 2 - 0.6));
    pts.push({ x: Math.cos(a) * r, y: Math.sin(a) * r * 0.85 });
  }
  return pts;
}

function buildFlowerPoints(): Point[] {
  const pts: Point[] = [];
  const count = 30;
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2;
    const r = 0.68 + 0.3 * Math.cos(5 * a);
    pts.push({ x: Math.cos(a) * r, y: Math.sin(a) * r });
  }
  return pts;
}

export const WHIMSY_SHAPES: readonly WhimsyShapeDef[] = [
  { id: 'star', name: 'Stern', points: buildStarPoints() },
  { id: 'heart', name: 'Herz', points: buildHeartPoints() },
  { id: 'butterfly', name: 'Schmetterling', points: buildButterflyPoints() },
  { id: 'flower', name: 'Blume', points: buildFlowerPoints() },
  {
    id: 'cat',
    name: 'Katze',
    points: [
      { x: -0.42, y: -0.92 },
      { x: -0.18, y: -0.62 },
      { x: 0.18, y: -0.62 },
      { x: 0.42, y: -0.92 },
      { x: 0.52, y: -0.4 },
      { x: 0.35, y: -0.12 },
      { x: 0.62, y: 0.32 },
      { x: 0.86, y: 0.58 },
      { x: 0.55, y: 0.88 },
      { x: -0.55, y: 0.88 },
      { x: -0.68, y: 0.38 },
      { x: -0.35, y: -0.12 },
      { x: -0.52, y: -0.4 },
    ],
  },
  {
    id: 'crown',
    name: 'Krone',
    points: [
      { x: 0.0, y: -0.82 },
      { x: 0.32, y: -0.28 },
      { x: 0.88, y: -0.42 },
      { x: 0.78, y: 0.56 },
      { x: 0.0, y: 0.66 },
      { x: -0.78, y: 0.56 },
      { x: -0.88, y: -0.42 },
      { x: -0.32, y: -0.28 },
    ],
  },
  {
    id: 'tree',
    name: 'Tanne',
    points: [
      { x: 0.0, y: -0.96 },
      { x: 0.38, y: -0.46 },
      { x: 0.28, y: -0.26 },
      { x: 0.65, y: -0.02 },
      { x: 0.42, y: 0.08 },
      { x: 0.86, y: 0.48 },
      { x: 0.3, y: 0.52 },
      { x: 0.26, y: 0.9 },
      { x: -0.26, y: 0.9 },
      { x: -0.3, y: 0.52 },
      { x: -0.86, y: 0.48 },
      { x: -0.42, y: 0.08 },
      { x: -0.65, y: -0.02 },
      { x: -0.28, y: -0.26 },
      { x: -0.38, y: -0.46 },
    ],
  },
  {
    id: 'fish',
    name: 'Fisch',
    points: [
      { x: 0.95, y: 0.0 },
      { x: 0.48, y: 0.46 },
      { x: -0.12, y: 0.52 },
      { x: -0.48, y: 0.24 },
      { x: -0.94, y: 0.44 },
      { x: -0.78, y: 0.0 },
      { x: -0.94, y: -0.44 },
      { x: -0.48, y: -0.24 },
      { x: -0.12, y: -0.52 },
      { x: 0.48, y: -0.46 },
    ],
  },
];

export function transformWhimsyPolygon(
  shape: WhimsyShapeDef,
  cx: number,
  cy: number,
  radius: number,
  angleRad: number
): Point[] {
  const cos = Math.cos(angleRad);
  const sin = Math.sin(angleRad);
  return shape.points.map((p) => ({
    x: cx + (p.x * cos - p.y * sin) * radius,
    y: cy + (p.x * sin + p.y * cos) * radius,
  }));
}

/** Verifies that every ray from `center` (default (0,0)) hits exactly one edge of the closed polygon. */
export function isStrictlyStarShaped(points: readonly Point[], center: Point = { x: 0, y: 0 }): boolean {
  if (points.length < 3) return false;
  const samples = 360;
  for (let k = 0; k < samples; k++) {
    const a = (k / samples) * Math.PI * 2 + 0.00073;
    const dx = Math.cos(a);
    const dy = Math.sin(a);
    let hits = 0;
    for (let i = 0; i < points.length; i++) {
      const p1 = points[i];
      const p2 = points[(i + 1) % points.length];
      const sx = p2.x - p1.x;
      const sy = p2.y - p1.y;
      const denom = dx * sy - dy * sx;
      if (Math.abs(denom) < 1e-9) continue;
      const qpx = p1.x - center.x;
      const qpy = p1.y - center.y;
      const t = (qpx * sy - qpy * sx) / denom;
      const u = (qpx * dy - qpy * dx) / denom;
      if (t > 1e-6 && u >= -1e-6 && u <= 1 + 1e-6) {
        hits++;
      }
    }
    if (hits !== 1) return false;
  }
  return true;
}
