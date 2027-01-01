import { createTaskYielder, ProgressCallback } from './AsyncTask';
import { Box, DEFAULT_BOX_COUNT } from './Box';
import type { JigsawInitData, PuzzleImageSource } from './Jigsaw';
import { distanceToPolygonBoundary, intersectPolygonWithConvex, pointInPolygon as polyContainsPoint } from './PolygonClip';
import { Tile, TileEdge } from './Tile';
import { TileGroup } from './TileGroup';
import { TilePathMethod, TilePathMethodWoodcut } from './TilePathMethod';
import { Matrix2D, Point, Rect } from './types';
import { getWhimsyShapesForTheme, transformWhimsyPolygon } from './WhimsyShapes';
import type { PreviewCornerInfo, PreviewGrid, PreviewGridSeam } from '../ui/PathEditorModal';

interface VoronoiSite {
  x: number;
  y: number;
  fixed: boolean;
  whimsyIdx: number;
}

interface PlacedWhimsy {
  cx: number;
  cy: number;
  radius: number;
  points: Point[];
}

interface RawEdge {
  pts: Point[];
  isBorder: boolean;
  canDecorate: boolean;
  neighborCell: number;
  neighborEdge: number;
}

interface RawCell {
  isWhimsy: boolean;
  edges: RawEdge[];
}

function fisherYatesShuffle<T>(arr: T[]): void {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
}

function qKey(p: Point): string {
  return `${Math.round(p.x * 100)},${Math.round(p.y * 100)}`;
}

function clipPolygonHalfPlane(poly: readonly Point[], ax: number, ay: number, bx: number, by: number): Point[] {
  const mx = (ax + bx) * 0.5;
  const my = (ay + by) * 0.5;
  const nx = bx - ax;
  const ny = by - ay;
  const out: Point[] = [];
  for (let i = 0; i < poly.length; i++) {
    const p1 = poly[i];
    const p2 = poly[(i + 1) % poly.length];
    const d1 = (p1.x - mx) * nx + (p1.y - my) * ny;
    const d2 = (p2.x - mx) * nx + (p2.y - my) * ny;
    if (d1 <= 1e-6) out.push(p1);
    if ((d1 < -1e-6 && d2 > 1e-6) || (d1 > 1e-6 && d2 < -1e-6)) {
      const t = d1 / (d1 - d2);
      out.push({ x: p1.x + t * (p2.x - p1.x), y: p1.y + t * (p2.y - p1.y) });
    }
  }
  return out;
}

function deduplicateQuantized(poly: readonly Point[]): Point[] {
  const out: Point[] = [];
  for (const p of poly) {
    if (out.length === 0 || qKey(out[out.length - 1]) !== qKey(p)) {
      out.push(p);
    }
  }
  if (out.length > 1 && qKey(out[0]) === qKey(out[out.length - 1])) {
    out.pop();
  }
  return out;
}

function polygonSignedArea(poly: readonly Point[]): number {
  let area = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    area += p.x * q.y - q.x * p.y;
  }
  return area * 0.5;
}

function polygonCentroid(poly: readonly Point[]): Point {
  let a = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    const f = p.x * q.y - q.x * p.y;
    a += f;
    cx += (p.x + q.x) * f;
    cy += (p.y + q.y) * f;
  }
  if (Math.abs(a) < 1e-9) return poly[0];
  return { x: cx / (3 * a), y: cy / (3 * a) };
}

interface RayHit {
  t: number;
  edgeIdx: number;
  u: number;
  x: number;
  y: number;
}

function rayPolygonHit(cx: number, cy: number, dx: number, dy: number, poly: readonly Point[]): RayHit | null {
  let best: RayHit | null = null;
  for (let i = 0; i < poly.length; i++) {
    const p1 = poly[i];
    const p2 = poly[(i + 1) % poly.length];
    const sx = p2.x - p1.x;
    const sy = p2.y - p1.y;
    const denom = dx * sy - dy * sx;
    if (Math.abs(denom) < 1e-9) continue;
    const qpx = p1.x - cx;
    const qpy = p1.y - cy;
    const t = (qpx * sy - qpy * sx) / denom;
    const u = (qpx * dy - qpy * dx) / denom;
    if (t > 1e-6 && u >= -1e-6 && u <= 1 + 1e-6) {
      if (!best || t < best.t) {
        best = {
          t,
          edgeIdx: i,
          u: Math.max(0, Math.min(1, u)),
          x: cx + t * dx,
          y: cy + t * dy,
        };
      }
    }
  }
  return best;
}

function pointInPolygon(p: Point, poly: readonly Point[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;
    const intersect = yi > p.y !== yj > p.y && p.x < ((xj - xi) * (p.y - yi)) / (yj - yi + 1e-18) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function segmentClearsPolygon(outer: Point, targetIdx: number, wPts: readonly Point[]): boolean {
  const N = wPts.length;
  const target = wPts[targetIdx];
  const prevIdx = (targetIdx - 1 + N) % N;

  for (let e = 0; e < N; e++) {
    const eNext = (e + 1) % N;
    if (e !== targetIdx && e !== prevIdx && eNext !== targetIdx && eNext !== prevIdx) {
      if (segmentsCrossStrict(outer, target, wPts[e], wPts[eNext])) return false;
    }
    if (e !== targetIdx && pointToSegmentDistSq(wPts[e], outer, target) < 1.5) {
      return false;
    }
  }

  const probeNear: Point = {
    x: target.x + (outer.x - target.x) * 0.02,
    y: target.y + (outer.y - target.y) * 0.02,
  };
  const probeMid: Point = {
    x: target.x + (outer.x - target.x) * 0.5,
    y: target.y + (outer.y - target.y) * 0.5,
  };
  return !pointInPolygon(probeNear, wPts) && !pointInPolygon(probeMid, wPts);
}

function tryRadialBridges(
  poly: readonly Point[],
  wPts: readonly Point[],
  cx: number,
  cy: number
): RayHit[] | null {
  const M = poly.length;
  const N = wPts.length;
  const hits: RayHit[] = [];

  for (const v of poly) {
    const dx = v.x - cx;
    const dy = v.y - cy;
    const len = Math.hypot(dx, dy) || 1;
    const hit = rayPolygonHit(cx, cy, dx / len, dy / len, wPts);
    if (!hit) return null;

    // Verify bridge (v -> hit) doesn't cross any non-hit edge of wPts and stays outside wPts
    for (let e = 0; e < N; e++) {
      if (e === hit.edgeIdx) continue;
      if (segmentsCrossStrict(v, hit, wPts[e], wPts[(e + 1) % N])) return null;
    }
    const mid: Point = { x: (v.x + hit.x) * 0.5, y: (v.y + hit.y) * 0.5 };
    if (pointInPolygon(mid, wPts)) return null;

    hits.push(hit);
  }

  // Verify hits advance strictly clockwise around wPts (at most one wrap) and bridges don't cross
  let wraps = 0;
  for (let j = 0; j < M; j++) {
    const a = hits[j];
    const b = hits[(j + 1) % M];
    const pa = a.edgeIdx + a.u;
    const pb = b.edgeIdx + b.u;
    if (pb < pa) wraps++;
    else if (pb === pa) return null;
    for (let k = j + 1; k < M; k++) {
      if (segmentsCrossStrict(poly[j], hits[j], poly[k], hits[k])) return null;
    }
  }
  return wraps <= 1 ? hits : null;
}

function solveBridgeDp(
  poly: readonly Point[],
  wPts: readonly Point[],
  visible: readonly { idx: number; cost: number }[][],
  strictIncreasing: boolean,
  tiePenalty: number
): RayHit[] | null {
  const M = poly.length;
  const N = wPts.length;
  if (M < 3 || visible.some((v) => v.length === 0)) return null;

  let bestTotal = Infinity;
  let bestChoice: number[] | null = null;

  for (const startCand of visible[0]) {
    const startK = startCand.idx;
    let dp: Map<number, { cost: number; prev: number }>[] = Array.from({ length: M }, () => new Map());
    dp[0].set(startK, { cost: startCand.cost, prev: -1 });

    for (let j = 1; j < M; j++) {
      const prevMap = dp[j - 1];
      if (prevMap.size === 0) break;
      for (const cand of visible[j]) {
        const uk = (cand.idx - startK + N) % N;
        let bestPrevCost = Infinity;
        let bestPrevK = -1;
        for (const [prevK, prevState] of prevMap) {
          const uPrev = (prevK - startK + N) % N;
          if (strictIncreasing ? uPrev >= uk : uPrev > uk) continue;
          if (segmentsCrossStrict(poly[j - 1], wPts[prevK], poly[j], wPts[cand.idx])) continue;
          const total = prevState.cost + cand.cost + (uPrev === uk ? tiePenalty : 0);
          if (total < bestPrevCost) {
            bestPrevCost = total;
            bestPrevK = prevK;
          }
        }
        if (bestPrevK >= 0) {
          dp[j].set(cand.idx, { cost: bestPrevCost, prev: bestPrevK });
        }
      }
    }

    for (const [lastK, lastState] of dp[M - 1]) {
      if (lastState.cost >= bestTotal) continue;
      if (segmentsCrossStrict(poly[M - 1], wPts[lastK], poly[0], wPts[startK])) continue;

      const choice = new Array<number>(M);
      let cur = lastK;
      for (let j = M - 1; j >= 0; j--) {
        choice[j] = cur;
        cur = dp[j].get(cur)!.prev;
      }

      if (!strictIncreasing && new Set(choice).size < 3) continue;

      let crosses = false;
      for (let a = 0; a < M && !crosses; a++) {
        for (let b = a + 1; b < M; b++) {
          if (segmentsCrossStrict(poly[a], wPts[choice[a]], poly[b], wPts[choice[b]])) {
            crosses = true;
            break;
          }
        }
      }
      if (!crosses) {
        bestTotal = lastState.cost;
        bestChoice = choice;
      }
    }
  }

  if (!bestChoice) return null;
  return bestChoice.map((k, j) => ({
    t: Math.hypot(poly[j].x - wPts[k].x, poly[j].y - wPts[k].y),
    edgeIdx: k,
    u: 0,
    x: wPts[k].x,
    y: wPts[k].y,
  }));
}

function computeVisibilityBridges(
  poly: readonly Point[],
  wPts: readonly Point[],
  cx: number,
  cy: number,
  cellSize: number
): RayHit[] | null {
  const radial = tryRadialBridges(poly, wPts, cx, cy);
  if (radial) return radial;

  const N = wPts.length;
  const visible = poly.map((outer) => {
    const list: { idx: number; cost: number }[] = [];
    for (let k = 0; k < N; k++) {
      if (segmentClearsPolygon(outer, k, wPts)) {
        const target = wPts[k];
        const prev = wPts[(k - 1 + N) % N];
        const next = wPts[(k + 1) % N];
        const bx = outer.x - target.x;
        const by = outer.y - target.y;
        const bLen = Math.hypot(bx, by) || 1;
        const e1x = prev.x - target.x;
        const e1y = prev.y - target.y;
        const e1Len = Math.hypot(e1x, e1y) || 1;
        const e2x = next.x - target.x;
        const e2y = next.y - target.y;
        const e2Len = Math.hypot(e2x, e2y) || 1;
        const dot1 = (bx * e1x + by * e1y) / (bLen * e1Len);
        const dot2 = (bx * e2x + by * e2y) / (bLen * e2Len);
        const maxDot = Math.max(0, dot1, dot2);
        const grazePenalty = cellSize * 0.35 * Math.pow(maxDot, 4);
        list.push({ idx: k, cost: bLen + grazePenalty });
      }
    }
    list.sort((a, b) => a.cost - b.cost);
    return list;
  });

  return (
    solveBridgeDp(poly, wPts, visible, true, 0) ??
    solveBridgeDp(poly, wPts, visible, false, cellSize * 0.25)
  );
}

function samePoint(a: Point, b: Point): boolean {
  return Math.abs(a.x - b.x) < 1e-3 && Math.abs(a.y - b.y) < 1e-3;
}

function segmentsCrossStrict(a1: Point, a2: Point, b1: Point, b2: Point): boolean {
  if (samePoint(a1, b1) || samePoint(a1, b2) || samePoint(a2, b1) || samePoint(a2, b2)) {
    return false;
  }
  if (Math.max(a1.x, a2.x) < Math.min(b1.x, b2.x) - 1e-6) return false;
  if (Math.max(b1.x, b2.x) < Math.min(a1.x, a2.x) - 1e-6) return false;
  if (Math.max(a1.y, a2.y) < Math.min(b1.y, b2.y) - 1e-6) return false;
  if (Math.max(b1.y, b2.y) < Math.min(a1.y, a2.y) - 1e-6) return false;

  const ccw = (p1: Point, p2: Point, p3: Point) => (p3.y - p1.y) * (p2.x - p1.x) > (p2.y - p1.y) * (p3.x - p1.x);
  return ccw(a1, b1, b2) !== ccw(a2, b1, b2) && ccw(a1, a2, b1) !== ccw(a1, a2, b2);
}

function polylinesCross(p1: readonly Point[], p2: readonly Point[]): boolean {
  for (let i = 0; i < p1.length - 1; i++) {
    for (let j = 0; j < p2.length - 1; j++) {
      if (segmentsCrossStrict(p1[i], p1[i + 1], p2[j], p2[j + 1])) return true;
    }
  }
  return false;
}

function distSq(a: Point, b: Point): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return dx * dx + dy * dy;
}

function pointToSegmentDistSq(p: Point, a: Point, b: Point): number {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const lenSq = abx * abx + aby * aby;
  if (lenSq < 1e-12) return distSq(p, a);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * abx + (p.y - a.y) * aby) / lenSq));
  const projX = a.x + t * abx;
  const projY = a.y + t * aby;
  const dx = p.x - projX;
  const dy = p.y - projY;
  return dx * dx + dy * dy;
}

function closestPointOnSegment(p: Point, a: Point, b: Point): Point {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const lenSq = abx * abx + aby * aby;
  if (lenSq < 1e-12) return a;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * abx + (p.y - a.y) * aby) / lenSq));
  return { x: a.x + t * abx, y: a.y + t * aby };
}

function pointToPolylineDistSq(p: Point, poly: readonly Point[]): number {
  let best = Infinity;
  for (let j = 0; j < poly.length - 1; j++) {
    const dSq = pointToSegmentDistSq(p, poly[j], poly[j + 1]);
    if (dSq < best) best = dSq;
  }
  return best;
}

function polylinesTooClose(cand: readonly Point[], other: readonly Point[], minDist: number): boolean {
  if (polylinesCross(cand, other)) return true;
  if (cand.length < 2 || other.length < 2) return false;

  const cStart = cand[0];
  const cEnd = cand[cand.length - 1];
  const oStart = other[0];
  const oEnd = other[other.length - 1];

  const sharesCStart = samePoint(cStart, oStart) || samePoint(cStart, oEnd);
  const sharesCEnd = samePoint(cEnd, oStart) || samePoint(cEnd, oEnd);
  const sharesOStart = samePoint(oStart, cStart) || samePoint(oStart, cEnd);
  const sharesOEnd = samePoint(oEnd, cStart) || samePoint(oEnd, cEnd);

  const minDistSq = minDist * minDist;
  const guardSq = (minDist * 1.45) * (minDist * 1.45);

  for (let i = 1; i < cand.length - 1; i++) {
    const p = cand[i];
    if (sharesCStart && distSq(p, cStart) < guardSq) continue;
    if (sharesCEnd && distSq(p, cEnd) < guardSq) continue;
    const dSq = pointToPolylineDistSq(p, other);
    if (dSq < minDistSq) {
      const pChord = closestPointOnSegment(p, cStart, cEnd);
      const chordDSq = pointToPolylineDistSq(pChord, other);
      if (dSq < chordDSq - 1e-2) return true;
    }
  }

  for (let i = 1; i < other.length - 1; i++) {
    const p = other[i];
    if (sharesOStart && distSq(p, oStart) < guardSq) continue;
    if (sharesOEnd && distSq(p, oEnd) < guardSq) continue;
    const dSq = pointToPolylineDistSq(p, cand);
    if (dSq < minDistSq) {
      const chordDSq = pointToSegmentDistSq(p, cStart, cEnd);
      if (dSq < chordDSq - 1e-2) return true;
    }
  }

  return false;
}

function cellInradiusEstimate(cell: RawCell): number {
  const poly: Point[] = [];
  let perimeter = 0;
  for (const edge of cell.edges) {
    for (let i = 0; i < edge.pts.length - 1; i++) {
      const a = edge.pts[i];
      const b = edge.pts[i + 1];
      poly.push(a);
      perimeter += Math.hypot(b.x - a.x, b.y - a.y);
    }
  }
  if (poly.length < 3 || perimeter < 1e-6) return 0;
  const area = Math.abs(polygonSignedArea(poly));
  return (2 * area) / perimeter;
}

function isOnImageBorder(a: Point, b: Point, W: number, H: number): boolean {
  const eps = 0.05;
  return (
    (Math.abs(a.x) < eps && Math.abs(b.x) < eps) ||
    (Math.abs(a.x - W) < eps && Math.abs(b.x - W) < eps) ||
    (Math.abs(a.y) < eps && Math.abs(b.y) < eps) ||
    (Math.abs(a.y - H) < eps && Math.abs(b.y - H) < eps)
  );
}

function generateWhimsyLayout(
  W: number,
  H: number,
  targetCount: number,
  method: TilePathMethod,
  outline?: readonly Point[] | null
): { cells: RawCell[]; cellSize: number; voronoiCorners: Point[] } {
  const activeOutline = outline && outline.length >= 3 ? outline : null;
  const outlineArea = activeOutline ? Math.abs(polygonSignedArea(activeOutline)) : W * H;
  const cellSize = Math.sqrt(outlineArea / Math.max(4, targetCount));
  const targetArea = cellSize * cellSize;
  const wantsWhimsies = method instanceof TilePathMethodWoodcut ? method._whimsies : true;
  const whimsyCount = wantsWhimsies ? Math.max(1, Math.min(12, Math.floor(targetCount / 22))) : 0;
  const R =
    targetCount < 16
      ? Math.min(cellSize * 0.72, Math.min(W, H) * 0.23)
      : Math.min(cellSize * 1.05, Math.min(W, H) * 0.22);

  const margin = Math.min(Math.min(W, H) * 0.42, Math.max(R * 1.6, cellSize * 0.95));
  const whimsies: PlacedWhimsy[] = [];
  const theme = method instanceof TilePathMethodWoodcut ? method._whimsyTheme : 'mix';
  const pool = [...getWhimsyShapesForTheme(theme)];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(TilePathMethod.r(0, i + 1));
    const tmp = pool[i];
    pool[i] = pool[j];
    pool[j] = tmp;
  }

  for (let k = 0; k < whimsyCount; k++) {
    for (let attempt = 0; attempt < 120; attempt++) {
      const cx =
        whimsyCount === 1 && attempt === 0
          ? W * (0.45 + TilePathMethod.r(0, 0.1))
          : TilePathMethod.r(margin, Math.max(margin + 1, W - margin));
      const cy =
        whimsyCount === 1 && attempt === 0
          ? H * (0.45 + TilePathMethod.r(0, 0.1))
          : TilePathMethod.r(margin, Math.max(margin + 1, H - margin));
      if (
        activeOutline &&
        (!polyContainsPoint({ x: cx, y: cy }, activeOutline) ||
          distanceToPolygonBoundary({ x: cx, y: cy }, activeOutline) < R * 1.15)
      ) {
        continue;
      }
      const minDist = Math.max(R * 3.3, cellSize * 2.6);
      if (whimsies.every((w) => Math.hypot(w.cx - cx, w.cy - cy) >= minDist)) {
        const shape = pool[k % pool.length];
        const angle = TilePathMethod.rpm(0, 0.38);
        whimsies.push({
          cx,
          cy,
          radius: R,
          points: transformWhimsyPolygon(shape, cx, cy, R, angle),
        });
        break;
      }
    }
  }

  let sites: VoronoiSite[] = [];
  for (let k = 0; k < whimsies.length; k++) {
    const w = whimsies[k];
    sites.push({ x: w.cx, y: w.cy, fixed: true, whimsyIdx: k });
    const a0 = TilePathMethod.r(0, Math.PI * 2);
    const ringCount = 6;
    for (let i = 0; i < ringCount; i++) {
      const a = a0 + (i * Math.PI * 2) / ringCount;
      const rr = R * 2.15 * TilePathMethod.r(0.96, 1.04);
      const sx = Math.max(cellSize * 0.15, Math.min(W - cellSize * 0.15, w.cx + Math.cos(a) * rr));
      const sy = Math.max(cellSize * 0.15, Math.min(H - cellSize * 0.15, w.cy + Math.sin(a) * rr));
      if (activeOutline && !polyContainsPoint({ x: sx, y: sy }, activeOutline)) continue;
      if (sites.every((s) => Math.hypot(s.x - sx, s.y - sy) >= cellSize * 0.55)) {
        sites.push({ x: sx, y: sy, fixed: true, whimsyIdx: -1 });
      }
    }
  }

  const cols = Math.max(2, Math.round(W / cellSize));
  const rows = Math.max(2, Math.round(H / cellSize));
  const stepX = W / cols;
  const stepY = H / rows;
  const jitterStrength = Math.min(0.65, Math.max(0.15, method.variance * 1.4));

  for (let gy = 0; gy < rows; gy++) {
    for (let gx = 0; gx < cols; gx++) {
      const sx = Math.max(4, Math.min(W - 4, (gx + 0.5 + TilePathMethod.rpm(0, 0.45 * jitterStrength)) * stepX));
      const sy = Math.max(4, Math.min(H - 4, (gy + 0.5 + TilePathMethod.rpm(0, 0.45 * jitterStrength)) * stepY));
      if (
        activeOutline &&
        (!polyContainsPoint({ x: sx, y: sy }, activeOutline) ||
          distanceToPolygonBoundary({ x: sx, y: sy }, activeOutline) < cellSize * 0.1)
      ) {
        continue;
      }
      if (whimsies.some((w) => Math.hypot(w.cx - sx, w.cy - sy) < R * 1.9)) continue;
      if (sites.some((s) => Math.hypot(s.x - sx, s.y - sy) < cellSize * 0.62)) continue;
      sites.push({ x: sx, y: sy, fixed: false, whimsyIdx: -1 });
    }
  }

  if (activeOutline && sites.length < 4) {
    for (let gy = 0; gy < rows * 2; gy++) {
      for (let gx = 0; gx < cols * 2; gx++) {
        const sx = ((gx + 0.5) * W) / (cols * 2);
        const sy = ((gy + 0.5) * H) / (rows * 2);
        if (!polyContainsPoint({ x: sx, y: sy }, activeOutline)) continue;
        if (sites.some((s) => Math.hypot(s.x - sx, s.y - sy) < cellSize * 0.35)) continue;
        sites.push({ x: sx, y: sy, fixed: false, whimsyIdx: -1 });
      }
    }
  }

  const computeVoronoiConvex = (idx: number): Point[] => {
    const s = sites[idx];
    let poly: Point[] = [
      { x: 0, y: 0 },
      { x: W, y: 0 },
      { x: W, y: H },
      { x: 0, y: H },
    ];
    for (let j = 0; j < sites.length; j++) {
      if (j !== idx) {
        poly = clipPolygonHalfPlane(poly, s.x, s.y, sites[j].x, sites[j].y);
        if (poly.length < 3) break;
      }
    }
    const clean = deduplicateQuantized(poly);
    if (clean.length >= 3 && polygonSignedArea(clean) < 0) clean.reverse();
    return clean;
  };

  const computeCells = (): Point[][] =>
    sites.map((s, idx) => {
      const clean = computeVoronoiConvex(idx);
      if (!activeOutline || clean.length < 3) return clean;
      const comps = intersectPolygonWithConvex(activeOutline, clean);
      if (comps.length === 0) return [];
      let best = comps[0];
      let bestScore = -1;
      for (const comp of comps) {
        const containsSite = polyContainsPoint({ x: s.x, y: s.y }, comp) ? 1 : 0;
        const area = Math.abs(polygonSignedArea(comp));
        const score = containsSite * 1e12 + area;
        if (score > bestScore) {
          bestScore = score;
          best = comp;
        }
      }
      return best;
    });

  const runLloydPasses = (passes: number) => {
    for (let iter = 0; iter < passes; iter++) {
      const relaxed = computeCells();
      for (let i = 0; i < sites.length; i++) {
        if (sites[i].fixed || relaxed[i].length < 3) continue;
        const c = polygonCentroid(relaxed[i]);
        const nx = Math.max(4, Math.min(W - 4, sites[i].x * 0.2 + c.x * 0.8));
        const ny = Math.max(4, Math.min(H - 4, sites[i].y * 0.2 + c.y * 0.8));
        if (activeOutline && !polyContainsPoint({ x: nx, y: ny }, activeOutline)) continue;
        if (!whimsies.some((w) => Math.hypot(w.cx - nx, w.cy - ny) < R * 1.75)) {
          sites[i].x = nx;
          sites[i].y = ny;
        }
      }
    }
  };

  // 2 passes of Lloyd relaxation -> prune tiny non-fixed cells -> 2 more passes
  runLloydPasses(2);
  const prePrunePolys = computeCells();
  const minAllowedVoronoiArea = targetArea * 0.42;
  let remainingCount = sites.length;
  sites = sites.filter((s, idx) => {
    if (s.fixed || remainingCount <= 4) return true;
    const poly = prePrunePolys[idx];
    const area = poly.length >= 3 ? Math.abs(polygonSignedArea(poly)) : 0;
    if (area < minAllowedVoronoiArea) {
      remainingCount--;
      return false;
    }
    return true;
  });
  runLloydPasses(2);

  const cells: RawCell[] = [];
  const cornerMap = new Map<string, Point>();

  const addPolygonCell = (poly: Point[], whimsyIdx: number) => {
    if (poly.length < 3) return;
    for (const v of poly) {
      if (v.x > 0.05 && v.x < W - 0.05 && v.y > 0.05 && v.y < H - 0.05) {
        const k = qKey(v);
        if (!cornerMap.has(k)) cornerMap.set(k, v);
      }
    }

    if (whimsyIdx >= 0) {
      const w = whimsies[whimsyIdx];
      let maxRatio = 0;
      for (const p of w.points) {
        const dx = p.x - w.cx;
        const dy = p.y - w.cy;
        const dist = Math.hypot(dx, dy);
        if (dist < 1e-6) continue;
        const hit = rayPolygonHit(w.cx, w.cy, dx / dist, dy / dist, poly);
        if (hit) maxRatio = Math.max(maxRatio, dist / hit.t);
      }
      const scale = maxRatio > 0.72 ? 0.72 / maxRatio : 1;
      const wPts = w.points.map((p) => ({
        x: w.cx + (p.x - w.cx) * scale,
        y: w.cy + (p.y - w.cy) * scale,
      }));

      const M = poly.length;
      const hits = computeVisibilityBridges(poly, wPts, w.cx, w.cy, cellSize);

      if (!hits) {
        cells.push({
          isWhimsy: false,
          edges: poly.map((v, j) => {
            const nxt = poly[(j + 1) % M];
            const border = !activeOutline && isOnImageBorder(v, nxt, W, H);
            return { pts: [v, nxt], isBorder: border, canDecorate: !border, neighborCell: -1, neighborEdge: -1 };
          }),
        });
        return;
      }

      const arcs: Point[][] = [];
      const outerLen: number[] = [];
      const sectorAreas: number[] = [];
      for (let j = 0; j < M; j++) {
        const h1 = hits[j];
        const h2 = hits[(j + 1) % M];
        const q1: Point = { x: h1.x, y: h1.y };
        const q2: Point = { x: h2.x, y: h2.y };
        const arc: Point[] = [q1];
        if (!(h1.edgeIdx === h2.edgeIdx && h2.u >= h1.u)) {
          let idx = (h1.edgeIdx + 1) % wPts.length;
          const stop = (h2.edgeIdx + 1) % wPts.length;
          let guard = 0;
          while (idx !== stop && guard++ < wPts.length + 2) {
            const cand = wPts[idx];
            if (!samePoint(arc[arc.length - 1], cand)) arc.push(cand);
            idx = (idx + 1) % wPts.length;
          }
        }
        if (!samePoint(arc[arc.length - 1], q2)) arc.push(q2);
        if (arc.length < 2) arc.push(q2);
        arcs.push(arc);

        const v1 = poly[j];
        const v2 = poly[(j + 1) % M];
        outerLen.push(Math.hypot(v2.x - v1.x, v2.y - v1.y));
        sectorAreas.push(Math.abs(polygonSignedArea([v1, v2, ...arc.toReversed()])));
      }

      interface SectorGroup {
        indices: number[];
        area: number;
        outerLen: number;
      }
      const groups: SectorGroup[] = Array.from({ length: M }, (_, j) => ({
        indices: [j],
        area: sectorAreas[j],
        outerLen: outerLen[j],
      }));

      while (groups.length > 3) {
        let minIdx = 0;
        for (let g = 1; g < groups.length; g++) {
          if (
            groups[g].area < groups[minIdx].area ||
            (groups[g].area === groups[minIdx].area && groups[g].outerLen < groups[minIdx].outerLen)
          ) {
            minIdx = g;
          }
        }
        if (groups[minIdx].area >= targetArea * 0.58 && groups[minIdx].outerLen >= cellSize * 0.5) {
          break;
        }
        const prevIdx = (minIdx - 1 + groups.length) % groups.length;
        const nextIdx = (minIdx + 1) % groups.length;
        if (groups[prevIdx].area <= groups[nextIdx].area) {
          groups[prevIdx].indices.push(...groups[minIdx].indices);
          groups[prevIdx].area += groups[minIdx].area;
          groups[prevIdx].outerLen += groups[minIdx].outerLen;
        } else {
          groups[nextIdx].indices.unshift(...groups[minIdx].indices);
          groups[nextIdx].area += groups[minIdx].area;
          groups[nextIdx].outerLen += groups[minIdx].outerLen;
        }
        groups.splice(minIdx, 1);
      }

      const whimsyEdges: RawEdge[] = [];
      for (const g of groups) {
        const first = g.indices[0];
        const last = g.indices[g.indices.length - 1];
        const afterLast = (last + 1) % M;
        const combinedArc: Point[] = [];
        for (const j of g.indices) {
          const a = arcs[j];
          for (const pt of a) {
            if (combinedArc.length === 0 || !samePoint(combinedArc[combinedArc.length - 1], pt)) {
              combinedArc.push(pt);
            }
          }
        }
        if (combinedArc.length < 2) {
          combinedArc.push({ x: hits[afterLast].x, y: hits[afterLast].y });
        }

        const hasArc =
          combinedArc.length >= 2 &&
          !(combinedArc.length === 2 && samePoint(combinedArc[0], combinedArc[1]));

        if (hasArc) {
          whimsyEdges.push({
            pts: combinedArc,
            isBorder: false,
            canDecorate: false,
            neighborCell: -1,
            neighborEdge: -1,
          });
        }

        const sectorEdges: RawEdge[] = [];
        for (const j of g.indices) {
          const v1 = poly[j];
          const v2 = poly[(j + 1) % M];
          const outerBorder = !activeOutline && isOnImageBorder(v1, v2, W, H);
          sectorEdges.push({
            pts: [v1, v2],
            isBorder: outerBorder,
            canDecorate: !outerBorder,
            neighborCell: -1,
            neighborEdge: -1,
          });
        }
        sectorEdges.push({
          pts: [poly[afterLast], { x: hits[afterLast].x, y: hits[afterLast].y }],
          isBorder: false,
          canDecorate: true,
          neighborCell: -1,
          neighborEdge: -1,
        });
        if (hasArc) {
          sectorEdges.push({
            pts: combinedArc.toReversed(),
            isBorder: false,
            canDecorate: false,
            neighborCell: -1,
            neighborEdge: -1,
          });
        }
        sectorEdges.push({
          pts: [{ x: hits[first].x, y: hits[first].y }, poly[first]],
          isBorder: false,
          canDecorate: true,
          neighborCell: -1,
          neighborEdge: -1,
        });

        cells.push({
          isWhimsy: false,
          edges: sectorEdges,
        });
      }

      cells.push({ isWhimsy: true, edges: whimsyEdges });
    } else {
      const M = poly.length;
      cells.push({
        isWhimsy: false,
        edges: poly.map((v, j) => {
          const nxt = poly[(j + 1) % M];
          const border = !activeOutline && isOnImageBorder(v, nxt, W, H);
          return { pts: [v, nxt], isBorder: border, canDecorate: !border, neighborCell: -1, neighborEdge: -1 };
        }),
      });
    }
  };

  if (activeOutline) {
    for (let i = 0; i < sites.length; i++) {
      const vor = computeVoronoiConvex(i);
      if (vor.length < 3) continue;
      const comps = intersectPolygonWithConvex(activeOutline, vor);
      for (const comp of comps) {
        if (Math.abs(polygonSignedArea(comp)) < 1) continue;
        let whimsyIdx = -1;
        if (sites[i].whimsyIdx >= 0) {
          const w = whimsies[sites[i].whimsyIdx];
          if (polyContainsPoint({ x: w.cx, y: w.cy }, comp)) {
            whimsyIdx = sites[i].whimsyIdx;
          }
        }
        addPolygonCell(comp, whimsyIdx);
      }
    }
  } else {
    const finalPolys = computeCells();
    for (let i = 0; i < sites.length; i++) {
      addPolygonCell(finalPolys[i], sites[i].whimsyIdx);
    }
  }

  const pairCellEdges = (list: RawCell[]) => {
    for (const c of list) {
      for (const e of c.edges) {
        e.neighborCell = -1;
        e.neighborEdge = -1;
      }
    }
    const unmatched = new Map<string, { cellIdx: number; edgeIdx: number }>();
    for (let ci = 0; ci < list.length; ci++) {
      const edges = list[ci].edges;
      for (let ei = 0; ei < edges.length; ei++) {
        const e = edges[ei];
        const a = e.pts[0];
        const b = e.pts[e.pts.length - 1];
        const revKey = `${qKey(b)}|${qKey(a)}`;
        const match = unmatched.get(revKey);
        if (match) {
          unmatched.delete(revKey);
          e.neighborCell = match.cellIdx;
          e.neighborEdge = match.edgeIdx;
          const otherEdge = list[match.cellIdx].edges[match.edgeIdx];
          otherEdge.neighborCell = ci;
          otherEdge.neighborEdge = ei;
        } else {
          unmatched.set(`${qKey(a)}|${qKey(b)}`, { cellIdx: ci, edgeIdx: ei });
        }
      }
    }
    for (const rem of unmatched.values()) {
      const edge = list[rem.cellIdx].edges[rem.edgeIdx];
      edge.isBorder = true;
      edge.canDecorate = false;
    }
  };

  pairCellEdges(cells);

  if (activeOutline) {
    // Merge tiny sliver cells into an adjacent non-whimsy neighbor across their longest shared edge
    const cellArea = (cell: RawCell): number => {
      const pts: Point[] = [];
      for (const e of cell.edges) {
        for (let k = 0; k < e.pts.length - 1; k++) pts.push(e.pts[k]);
      }
      return pts.length >= 3 ? Math.abs(polygonSignedArea(pts)) : 0;
    };

    const mergeTinyLimit = targetArea * 0.22;
    let mergeGuard = 0;
    while (mergeGuard++ < 200) {
      let tinyIdx = -1;
      let tinyArea = mergeTinyLimit;
      for (let ci = 0; ci < cells.length; ci++) {
        if (cells[ci].isWhimsy) continue;
        const hasValidNeighbor = cells[ci].edges.some(
          (e) => e.neighborCell >= 0 && e.neighborCell !== ci && !cells[e.neighborCell].isWhimsy
        );
        if (!hasValidNeighbor) continue;
        const a = cellArea(cells[ci]);
        if (a < tinyArea) {
          tinyArea = a;
          tinyIdx = ci;
        }
      }
      if (tinyIdx < 0) break;

      const tinyCell = cells[tinyIdx];
      const sharedLenByNeighbor = new Map<number, number>();
      for (const e of tinyCell.edges) {
        const nb = e.neighborCell;
        if (nb >= 0 && nb !== tinyIdx && !cells[nb].isWhimsy) {
          const len = Math.hypot(
            e.pts[e.pts.length - 1].x - e.pts[0].x,
            e.pts[e.pts.length - 1].y - e.pts[0].y
          );
          sharedLenByNeighbor.set(nb, (sharedLenByNeighbor.get(nb) ?? 0) + len);
        }
      }

      let bestNb = -1;
      let bestLen = -1;
      for (const [nb, len] of sharedLenByNeighbor) {
        if (len > bestLen) {
          bestLen = len;
          bestNb = nb;
        }
      }
      if (bestNb < 0) break;

      const nbCell = cells[bestNb];
      const remainingEdges: RawEdge[] = [];
      for (const e of nbCell.edges) {
        if (e.neighborCell !== tinyIdx) {
          remainingEdges.push({ ...e, pts: [...e.pts], neighborCell: -1, neighborEdge: -1 });
        }
      }
      for (const e of tinyCell.edges) {
        if (e.neighborCell !== bestNb) {
          remainingEdges.push({ ...e, pts: [...e.pts], neighborCell: -1, neighborEdge: -1 });
        }
      }

      // Chain remainingEdges into a closed CW loop
      const byStart = new Map<string, RawEdge[]>();
      for (const e of remainingEdges) {
        const k = qKey(e.pts[0]);
        let arr = byStart.get(k);
        if (!arr) {
          arr = [];
          byStart.set(k, arr);
        }
        arr.push(e);
      }
      const ordered: RawEdge[] = [];
      if (remainingEdges.length > 0) {
        let cur: RawEdge | undefined = remainingEdges[0];
        const used = new Set<RawEdge>();
        while (cur && !used.has(cur)) {
          used.add(cur);
          ordered.push(cur);
          const nextKey = qKey(cur.pts[cur.pts.length - 1]);
          const candidates = byStart.get(nextKey) ?? [];
          cur = candidates.find((c) => !used.has(c));
        }
      }

      if (ordered.length >= 3 && ordered.length === remainingEdges.length) {
        nbCell.edges = ordered;
        cells.splice(tinyIdx, 1);
        pairCellEdges(cells);
      } else {
        break;
      }
    }

    // Collapse consecutive border edges on each cell into a single polyline edge
    for (const cell of cells) {
      const edges = cell.edges;
      if (edges.length < 3) continue;
      const allBorder = edges.every((e) => e.isBorder);
      if (allBorder) continue;

      const firstNonBorder = edges.findIndex((e) => !e.isBorder);
      if (firstNonBorder < 0) continue;

      const rotated = [...edges.slice(firstNonBorder), ...edges.slice(0, firstNonBorder)];
      const collapsed: RawEdge[] = [];
      for (const e of rotated) {
        if (e.isBorder && collapsed.length > 0 && collapsed[collapsed.length - 1].isBorder) {
          const prev = collapsed[collapsed.length - 1];
          for (let k = 1; k < e.pts.length; k++) {
            prev.pts.push(e.pts[k]);
          }
        } else {
          collapsed.push({ ...e, pts: [...e.pts] });
        }
      }
      cell.edges = collapsed;
    }

    pairCellEdges(cells);
  }

  // Precompute base inradii before decorating edges so earlier curves don't shrink perimeter estimates
  const baseInradii = cells.map((c) => cellInradiusEstimate(c));

  let baseNoFlatMethod: TilePathMethod = method;
  let singleTabMethod: TilePathMethod = method;
  let gentleSingleMethod: TilePathMethod = method;
  let calmSingleMethod: TilePathMethod = method;
  let flatMethod: TilePathMethodWoodcut | null = null;

  if (method instanceof TilePathMethodWoodcut) {
    const baseNoFlat = method.clone();
    baseNoFlat._flatChance = 0;
    baseNoFlatMethod = baseNoFlat;

    const single = method.clone();
    single._flatChance = 0;
    single._doubleChance = 0;
    singleTabMethod = single;

    const gentle = single.clone();
    gentle._wave = method._wave * 0.45;
    gentleSingleMethod = gentle;

    const calm = single.clone();
    calm._wave = 0;
    calm._curl = method._curl * 0.5;
    calmSingleMethod = calm;

    if (method._flatChance > 0) {
      const flat = method.clone();
      flat._flatChance = 1;
      flatMethod = flat;
    }
  }

  // Decorate paired regular edges with Woodcut curves, ensuring no edge crossings
  for (let ci = 0; ci < cells.length; ci++) {
    const cellA = cells[ci];
    for (let ei = 0; ei < cellA.edges.length; ei++) {
      const edgeA = cellA.edges[ei];
      if (!edgeA.canDecorate || edgeA.neighborCell < ci || edgeA.neighborCell < 0) continue;

      const cellB = cells[edgeA.neighborCell];
      const edgeB = cellB.edges[edgeA.neighborEdge];
      const a = edgeA.pts[0];
      const b = edgeA.pts[edgeA.pts.length - 1];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy);

      const isFlatRoll = flatMethod !== null && TilePathMethod.r(0, 1) < (method as TilePathMethodWoodcut)._flatChance;
      if (isFlatRoll) {
        if (flatMethod!._wave < 0.01) continue;
        if (len < Math.max(14, cellSize * 0.34)) continue;
      } else {
        if (len < Math.max(14, cellSize * 0.34)) continue;
      }

      const inradiusA = baseInradii[ci];
      const inradiusB = baseInradii[edgeA.neighborCell];
      const minTabSize = Math.max(4, cellSize * 0.08);
      const baseMaxTab = Math.min(len * 0.25, cellSize * 0.2, inradiusA * 0.48, inradiusB * 0.48);
      if (baseMaxTab < minTabSize) continue;

      const minClearance = Math.max(2.5, Math.min(len * 0.08, cellSize * 0.07));
      const ux = dx / len;
      const uy = dy / len;
      const perpX = uy;
      const perpY = -ux;

      const isCandidateValid = (cand: Point[], clearance: number): boolean => {
        for (let k = 0; k < cellA.edges.length; k++) {
          if (k !== ei && polylinesTooClose(cand, cellA.edges[k].pts, clearance)) return false;
        }
        for (let k = 0; k < cellB.edges.length; k++) {
          if (k !== edgeA.neighborEdge && polylinesTooClose(cand, cellB.edges[k].pts, clearance)) return false;
        }
        return true;
      };

      const toWorld = (localPts: Point[], dw: number, dh: number, normalSign: 1 | -1): Point[] =>
        localPts.map((lp, idx) => {
          if (idx === 0) return a;
          if (idx === localPts.length - 1) return b;
          const along = lp.x - dw;
          const normal = (lp.y - dh) * normalSign;
          return {
            x: a.x + ux * along + perpX * normal,
            y: a.y + uy * along + perpY * normal,
          };
        });

      let chosen: Point[] | null = null;
      if (isFlatRoll) {
        for (let attempt = 0; attempt < 2; attempt++) {
          const dw = baseMaxTab;
          const dh = dw;
          const localPts = flatMethod!.getPath({ x: dw, y: dh }, { x: dw + len, y: dh }, len, len, dw, dh, false);
          for (const sign of [1, -1] as const) {
            const worldPts = toWorld(localPts, dw, dh, sign);
            if (isCandidateValid(worldPts, minClearance)) {
              chosen = worldPts;
              break;
            }
          }
          if (chosen) break;
        }
      } else {
        for (let attempt = 0; attempt < 12; attempt++) {
          let tabScale: number;
          let activeMethod: TilePathMethod;
          let clearance: number;
          if (attempt < 4) {
            tabScale = 1.0;
            activeMethod = len < cellSize * 0.62 ? singleTabMethod : baseNoFlatMethod;
            clearance = minClearance;
          } else if (attempt < 8) {
            tabScale = 0.78;
            activeMethod = gentleSingleMethod;
            clearance = minClearance * 0.85;
          } else {
            tabScale = 0.62;
            activeMethod = calmSingleMethod;
            clearance = Math.max(2.5, minClearance * 0.65);
          }

          const dw = baseMaxTab * tabScale;
          if (dw < minTabSize) break;
          const dh = dw;
          const localPts = activeMethod.getPath({ x: dw, y: dh }, { x: dw + len, y: dh }, len, len, dw, dh, false);
          for (const sign of [1, -1] as const) {
            const worldPts = toWorld(localPts, dw, dh, sign);
            if (isCandidateValid(worldPts, clearance)) {
              chosen = worldPts;
              break;
            }
          }
          if (chosen) break;
        }
      }

      if (chosen) {
        const rounded = chosen.map((p) => ({ x: Math.fround(p.x), y: Math.fround(p.y) }));
        edgeA.pts = rounded;
        edgeB.pts = rounded.toReversed();
      }
    }
  }

  // Round all non-decorated endpoints once to Float32 so shared vertices remain bitwise identical
  for (const cell of cells) {
    for (const edge of cell.edges) {
      edge.pts = edge.pts.map((p) => ({ x: Math.fround(p.x), y: Math.fround(p.y) }));
    }
  }

  return { cells, cellSize, voronoiCorners: Array.from(cornerMap.values()) };
}

export function buildWhimsyPreviewGrid(
  method: TilePathMethod,
  canvasSize: number,
  seed: number,
  count: number
): PreviewGrid {
  const n = Math.max(2, Math.trunc(count));
  return TilePathMethod.withSeed(seed, () => {
    const pad = 22;
    const usable = Math.max(80, canvasSize - pad * 2);
    const { cells, cellSize, voronoiCorners } = generateWhimsyLayout(usable, usable, n * n, method);
    const ox = (canvasSize - usable) / 2;
    const oy = (canvasSize - usable) / 2;

    const tiles: Point[][] = [];
    const seams: PreviewGridSeam[] = [];
    const dw = Math.trunc((cellSize / 2) * method.excess);
    const dh = dw;

    for (let ci = 0; ci < cells.length; ci++) {
      const cell = cells[ci];
      const poly: Point[] = [];
      for (let ei = 0; ei < cell.edges.length; ei++) {
        const edge = cell.edges[ei];
        for (let k = 0; k < edge.pts.length - 1; k++) {
          poly.push({ x: edge.pts[k].x + ox, y: edge.pts[k].y + oy });
        }
        if (edge.neighborCell > ci && !edge.isBorder) {
          const worldPts = edge.pts.map((p) => ({ x: p.x + ox, y: p.y + oy }));
          const a = worldPts[0];
          const b = worldPts[worldPts.length - 1];
          const minX = Math.min(a.x, b.x) - dw;
          const maxX = Math.max(a.x, b.x) + dw;
          const minY = Math.min(a.y, b.y) - dh;
          const maxY = Math.max(a.y, b.y) + dh;
          const seam: PreviewGridSeam = {
            start: a,
            end: b,
            points: worldPts,
            excessRect: { x: minX, y: minY, width: maxX - minX, height: maxY - minY },
          };
          if (edge.canDecorate) seams.unshift(seam);
          else seams.push(seam);
        }
      }
      if (poly.length >= 3) tiles.push(poly);
    }

    const rx = Math.abs(dw * method.variance);
    const ry = Math.abs(dh * method.variance);
    const cornerInfos: PreviewCornerInfo[] = voronoiCorners.map((c) => {
      const shifted = { x: c.x + ox, y: c.y + oy };
      return { actual: shifted, nominal: shifted, rx, ry };
    });

    return {
      tiles,
      seams,
      corners: cornerInfos.map((c) => c.actual),
      cornerInfos,
      cellWidth: cellSize,
      cellHeight: cellSize,
      dw,
      dh,
    };
  });
}

export async function buildWhimsyJigsawDataAsync(
  name: string,
  image: PuzzleImageSource,
  nx: number,
  ny: number,
  method: TilePathMethod,
  moveToGrid = true,
  rotate = true,
  shuffle = true,
  outline?: readonly Point[] | null,
  onProgress?: ProgressCallback
): Promise<JigsawInitData> {
  const W = ('naturalWidth' in image && image.naturalWidth) || image.width;
  const H = ('naturalHeight' in image && image.naturalHeight) || image.height;
  const actualNy = ny <= 0 ? Math.max(1, Math.trunc((nx * H) / W)) : ny;
  const estimatedCount = Math.max(1, nx * actualNy);
  onProgress?.(0, estimatedCount);

  const seed = Math.floor(Math.random() * 0x7fffffff);
  const { cells, cellSize } = TilePathMethod.withSeed(seed, () =>
    generateWhimsyLayout(W, H, nx * actualNy, method, outline)
  );

  const total = cells.length;
  onProgress?.(Math.floor(total * 0.4), total);
  const yielder = createTaskYielder(40);
  await yielder.maybeYield();

  const tiles: Tile[] = new Array(total);
  const tileGroups: TileGroup[] = new Array(total);
  const portions: Rect[] = new Array(total);

  for (let i = 0; i < total; i++) {
    const cell = cells[i];
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const edge of cell.edges) {
      for (const p of edge.pts) {
        if (p.x < minX) minX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.x > maxX) maxX = p.x;
        if (p.y > maxY) maxY = p.y;
      }
    }

    const px = Math.max(0, Math.floor(minX) - 2);
    const py = Math.max(0, Math.floor(minY) - 2);
    const pw = Math.max(4, Math.min(W, Math.ceil(maxX) + 2) - px);
    const ph = Math.max(4, Math.min(H, Math.ceil(maxY) + 2) - py);
    const portion: Rect = { x: px, y: py, width: pw, height: ph };
    const destination: Rect = { x: 0, y: 0, width: pw, height: ph };
    portions[i] = portion;

    const tile = new Tile();
    tile.isWhimsy = cell.isWhimsy;
    tile.isWoodFinish = method instanceof TilePathMethodWoodcut;
    tile.setDimensions(pw, ph, portion, destination);
    tiles[i] = tile;

    const group = new TileGroup();
    group.addTile(tile);
    tileGroups[i] = group;
  }

  for (let i = 0; i < total; i++) {
    const cell = cells[i];
    const p = portions[i];
    const edges: TileEdge[] = cell.edges.map((e) => ({
      neighbor: e.neighborCell >= 0 ? tiles[e.neighborCell] : null,
      connected: false,
      isBorder: e.isBorder,
      neighborEdgeIndex: e.neighborEdge >= 0 ? e.neighborEdge : undefined,
      path: e.pts.map((pt) => ({ x: Math.fround(pt.x - p.x), y: Math.fround(pt.y - p.y) })),
    }));
    tiles[i].edges = edges;
    tiles[i].triangulate();
    if ((i & 15) === 15 && (await yielder.maybeYield())) {
      onProgress?.(Math.floor(total * 0.4 + (i + 1) * 0.6), total);
    }
  }

  const order = tiles.map((_, idx) => idx);
  if (shuffle) {
    fisherYatesShuffle(order);
  }

  if (rotate) {
    for (let i = 0; i < tiles.length; i++) {
      const angle = (Math.floor(Math.random() * 32) * 360) / 32;
      const p = portions[i];
      tiles[i].tileGroup.rotate(p.width / 2, p.height / 2, angle);
    }
  }

  if (moveToGrid) {
    const gridCols = Math.max(1, Math.ceil(Math.sqrt(tiles.length * (W / H))));
    let maxW = cellSize;
    let maxH = cellSize;
    for (const p of portions) {
      if (p.width > maxW) maxW = p.width;
      if (p.height > maxH) maxH = p.height;
    }
    const stepX = maxW + cellSize * 0.35;
    const stepY = maxH + cellSize * 0.35;
    for (let slot = 0; slot < order.length; slot++) {
      const idx = order[slot];
      const gx = slot % gridCols;
      const gy = Math.floor(slot / gridCols);
      tiles[idx].tileGroup.move(cellSize * 0.5 + gx * stepX, cellSize * 0.5 + gy * stepY);
    }
  } else {
    for (const tile of tiles) {
      tile.tileGroup.move(
        Math.floor(Math.random() * (W * 0.65)),
        Math.floor(Math.random() * (H * 0.65))
      );
    }
  }

  const avgSize = Math.max(16, Math.round(cellSize));
  const boxes: Box[] = [];
  for (let i = 1; i <= DEFAULT_BOX_COUNT; i++) {
    boxes.push(new Box(i, avgSize));
  }

  const baseName = name.replace(/\.[^.]+$/, '') + '.jgw';
  const storedOutline =
    outline && outline.length >= 3
      ? outline.map((p) => ({ x: Math.fround(p.x), y: Math.fround(p.y) }))
      : null;
  onProgress?.(total, total);
  return {
    filename: baseName,
    pictureName: name,
    nx,
    ny: actualNy,
    width: avgSize,
    height: avgSize,
    matrix: new Matrix2D(),
    tileGroups,
    boxes,
    image,
    outline: storedOutline,
  };
}

export function buildWhimsyJigsawData(
  name: string,
  image: PuzzleImageSource,
  nx: number,
  ny: number,
  method: TilePathMethod,
  moveToGrid = true,
  rotate = true,
  shuffle = true,
  outline?: readonly Point[] | null
): JigsawInitData {
  const W = ('naturalWidth' in image && image.naturalWidth) || image.width;
  const H = ('naturalHeight' in image && image.naturalHeight) || image.height;
  const actualNy = ny <= 0 ? Math.max(1, Math.trunc((nx * H) / W)) : ny;
  const seed = Math.floor(Math.random() * 0x7fffffff);

  const { cells, cellSize } = TilePathMethod.withSeed(seed, () =>
    generateWhimsyLayout(W, H, nx * actualNy, method, outline)
  );

  const tiles: Tile[] = new Array(cells.length);
  const tileGroups: TileGroup[] = new Array(cells.length);
  const portions: Rect[] = new Array(cells.length);

  for (let i = 0; i < cells.length; i++) {
    const cell = cells[i];
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const edge of cell.edges) {
      for (const p of edge.pts) {
        if (p.x < minX) minX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.x > maxX) maxX = p.x;
        if (p.y > maxY) maxY = p.y;
      }
    }

    const px = Math.max(0, Math.floor(minX) - 2);
    const py = Math.max(0, Math.floor(minY) - 2);
    const pw = Math.max(4, Math.min(W, Math.ceil(maxX) + 2) - px);
    const ph = Math.max(4, Math.min(H, Math.ceil(maxY) + 2) - py);
    const portion: Rect = { x: px, y: py, width: pw, height: ph };
    const destination: Rect = { x: 0, y: 0, width: pw, height: ph };
    portions[i] = portion;

    const tile = new Tile();
    tile.isWhimsy = cell.isWhimsy;
    tile.isWoodFinish = method instanceof TilePathMethodWoodcut;
    tile.setDimensions(pw, ph, portion, destination);
    tiles[i] = tile;

    const group = new TileGroup();
    group.addTile(tile);
    tileGroups[i] = group;
  }

  for (let i = 0; i < cells.length; i++) {
    const cell = cells[i];
    const p = portions[i];
    const edges: TileEdge[] = cell.edges.map((e) => ({
      neighbor: e.neighborCell >= 0 ? tiles[e.neighborCell] : null,
      connected: false,
      isBorder: e.isBorder,
      neighborEdgeIndex: e.neighborEdge >= 0 ? e.neighborEdge : undefined,
      path: e.pts.map((pt) => ({ x: Math.fround(pt.x - p.x), y: Math.fround(pt.y - p.y) })),
    }));
    tiles[i].edges = edges;
    tiles[i].triangulate();
  }

  const order = tiles.map((_, idx) => idx);
  if (shuffle) {
    fisherYatesShuffle(order);
  }

  if (rotate) {
    for (let i = 0; i < tiles.length; i++) {
      const angle = (Math.floor(Math.random() * 32) * 360) / 32;
      const p = portions[i];
      tiles[i].tileGroup.rotate(p.width / 2, p.height / 2, angle);
    }
  }

  if (moveToGrid) {
    const gridCols = Math.max(1, Math.ceil(Math.sqrt(tiles.length * (W / H))));
    let maxW = cellSize;
    let maxH = cellSize;
    for (const p of portions) {
      if (p.width > maxW) maxW = p.width;
      if (p.height > maxH) maxH = p.height;
    }
    const stepX = maxW + cellSize * 0.35;
    const stepY = maxH + cellSize * 0.35;
    for (let slot = 0; slot < order.length; slot++) {
      const idx = order[slot];
      const gx = slot % gridCols;
      const gy = Math.floor(slot / gridCols);
      tiles[idx].tileGroup.move(cellSize * 0.5 + gx * stepX, cellSize * 0.5 + gy * stepY);
    }
  } else {
    for (const tile of tiles) {
      tile.tileGroup.move(
        Math.floor(Math.random() * (W * 0.65)),
        Math.floor(Math.random() * (H * 0.65))
      );
    }
  }

  const avgSize = Math.max(16, Math.round(cellSize));
  const boxes: Box[] = [];
  for (let i = 1; i <= DEFAULT_BOX_COUNT; i++) {
    boxes.push(new Box(i, avgSize));
  }

  const baseName = name.replace(/\.[^.]+$/, '') + '.jgw';
  const storedOutline =
    outline && outline.length >= 3
      ? outline.map((p) => ({ x: Math.fround(p.x), y: Math.fround(p.y) }))
      : null;
  return {
    filename: baseName,
    pictureName: name,
    nx,
    ny: actualNy,
    width: avgSize,
    height: avgSize,
    matrix: new Matrix2D(),
    tileGroups,
    boxes,
    image,
    outline: storedOutline,
  };
}
