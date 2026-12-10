import type { AlphaOutlineResult } from './AlphaContour';
import { polygonSignedArea } from './PolygonClip';
import { isSimplePolygon } from './WhimsyShapes';
import { Point } from './types';

export function outlineResultToImagePoints(res: AlphaOutlineResult): Point[] {
  const { sx, sy, sw, sh } = res.cropRect;
  return res.points.map((p) => ({
    x: sx + p.x * sw,
    y: sy + p.y * sh,
  }));
}

export function imagePointsToOutlineResult(
  imgPts: readonly Point[],
  origWidth: number,
  origHeight: number
): AlphaOutlineResult | null {
  if (imgPts.length < 3 || origWidth < 16 || origHeight < 16) return null;

  const clamped = imgPts.map((p) => ({
    x: Math.max(0, Math.min(origWidth, p.x)),
    y: Math.max(0, Math.min(origHeight, p.y)),
  }));
  if (polygonSignedArea(clamped) < 0) clamped.reverse();
  if (Math.abs(polygonSignedArea(clamped)) <= 1) return null;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of clamped) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }

  const padPx = Math.max(2, Math.round(Math.max(maxX - minX, maxY - minY) * 0.015));
  let sx = Math.max(0, Math.floor(minX) - padPx);
  let sy = Math.max(0, Math.floor(minY) - padPx);
  const ex = Math.min(origWidth, Math.ceil(maxX) + padPx);
  const ey = Math.min(origHeight, Math.ceil(maxY) + padPx);
  let sw = ex - sx;
  let sh = ey - sy;

  if (sw < 16) {
    const cx = (minX + maxX) * 0.5;
    sw = Math.min(origWidth, 16);
    sx = Math.max(0, Math.min(origWidth - sw, Math.round(cx - sw * 0.5)));
  }
  if (sh < 16) {
    const cy = (minY + maxY) * 0.5;
    sh = Math.min(origHeight, 16);
    sy = Math.max(0, Math.min(origHeight - sh, Math.round(cy - sh * 0.5)));
  }

  const points = clamped.map((p) => ({
    x: Math.max(0, Math.min(1, (p.x - sx) / sw)),
    y: Math.max(0, Math.min(1, (p.y - sy) / sh)),
  }));
  if (polygonSignedArea(points) < 0) points.reverse();

  const aspect = Math.max(0.35, Math.min(2.8, sw / sh));
  return {
    points,
    aspect,
    cropRect: { sx, sy, sw, sh },
  };
}

export function findNearestContourVertex(
  pts: readonly Point[],
  target: Point,
  maxDist: number
): number {
  let bestIdx = -1;
  let bestDist = maxDist;
  for (let i = 0; i < pts.length; i++) {
    const d = Math.hypot(pts[i].x - target.x, pts[i].y - target.y);
    if (d <= bestDist) {
      bestDist = d;
      bestIdx = i;
    }
  }
  return bestIdx;
}

export function findNearestContourEdge(
  pts: readonly Point[],
  target: Point,
  maxDist: number
): { edgeIndex: number; point: Point; dist: number } | null {
  const n = pts.length;
  if (n < 2) return null;
  let best: { edgeIndex: number; point: Point; dist: number } | null = null;
  let bestDist = maxDist;

  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lenSq = dx * dx + dy * dy;
    if (lenSq < 1e-9) continue;
    const t = Math.max(0, Math.min(1, ((target.x - a.x) * dx + (target.y - a.y) * dy) / lenSq));
    const proj = { x: a.x + t * dx, y: a.y + t * dy };
    const d = Math.hypot(target.x - proj.x, target.y - proj.y);
    if (d <= bestDist) {
      bestDist = d;
      best = { edgeIndex: i, point: proj, dist: d };
    }
  }
  return best;
}

export function moveContourVertex(pts: readonly Point[], index: number, newPos: Point): Point[] {
  return pts.map((p, i) => (i === index ? { x: newPos.x, y: newPos.y } : { x: p.x, y: p.y }));
}

export function insertContourVertex(pts: readonly Point[], edgeIndex: number, pos: Point): Point[] {
  const next = pts.map((p) => ({ x: p.x, y: p.y }));
  next.splice(edgeIndex + 1, 0, { x: pos.x, y: pos.y });
  return next;
}

export function deleteContourVertex(pts: readonly Point[], index: number): Point[] | null {
  if (pts.length <= 3 || index < 0 || index >= pts.length) return null;
  const next = pts.filter((_, i) => i !== index).map((p) => ({ x: p.x, y: p.y }));
  if (next.length < 3) return null;
  if (!isSimplePolygon(next) || Math.abs(polygonSignedArea(next)) <= 1) return null;
  return next;
}
