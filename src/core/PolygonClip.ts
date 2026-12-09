import { Point } from './types';

/**
 * Signed polygon area in Y-down screen/image coordinates.
 * Positive values indicate clockwise (CW) winding.
 */
export function polygonSignedArea(poly: readonly Point[]): number {
  let area = 0;
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % n];
    area += p.x * q.y - q.x * p.y;
  }
  return area * 0.5;
}

/**
 * Standard even-odd ray-casting point-in-polygon test.
 */
export function pointInPolygon(p: Point, poly: readonly Point[]): boolean {
  let inside = false;
  const n = poly.length;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;
    if ((yi > p.y) !== (yj > p.y)) {
      const xIntersect = ((xj - xi) * (p.y - yi)) / (yj - yi) + xi;
      if (p.x < xIntersect) inside = !inside;
    }
  }
  return inside;
}

function pointToSegmentDistSq(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-12) {
    const ex = p.x - a.x;
    const ey = p.y - a.y;
    return ex * ex + ey * ey;
  }
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
  const px = a.x + t * dx - p.x;
  const py = a.y + t * dy - p.y;
  return px * px + py * py;
}

/**
 * Minimum Euclidean distance from point `p` to any edge of `poly`.
 */
export function distanceToPolygonBoundary(p: Point, poly: readonly Point[]): number {
  let minSq = Infinity;
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const dSq = pointToSegmentDistSq(p, poly[i], poly[(i + 1) % n]);
    if (dSq < minSq) minSq = dSq;
  }
  return Math.sqrt(minSq);
}

function ensureCW(poly: readonly Point[]): Point[] {
  const copy = poly.map((p) => ({ x: p.x, y: p.y }));
  if (polygonSignedArea(copy) < 0) copy.reverse();
  return copy;
}

function bboxOf(poly: readonly Point[]): { minX: number; minY: number; maxX: number; maxY: number } {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of poly) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { minX, minY, maxX, maxY };
}

function isPointInConvexCW(p: Point, convexCW: readonly Point[], eps = 1e-5): { inside: boolean; onCollinearEdgeDir: number } {
  // Returns inside=true if p is inside or on boundary.
  // onCollinearEdgeDir is the edge index if p is within eps of that edge, else -1.
  let collinearIdx = -1;
  const n = convexCW.length;
  for (let i = 0; i < n; i++) {
    const a = convexCW[i];
    const b = convexCW[(i + 1) % n];
    const ex = b.x - a.x;
    const ey = b.y - a.y;
    const len = Math.hypot(ex, ey);
    if (len < 1e-9) continue;
    // In Y-down CW, interior is to the right of a->b: cross(b-a, p-a) >= 0
    const signedDist = (ex * (p.y - a.y) - ey * (p.x - a.x)) / len;
    if (signedDist < -eps) {
      return { inside: false, onCollinearEdgeDir: -1 };
    }
    if (Math.abs(signedDist) <= eps) {
      collinearIdx = i;
    }
  }
  return { inside: true, onCollinearEdgeDir: collinearIdx };
}

function splitEdgesAtIntersections(
  polyA: readonly Point[],
  polyB: readonly Point[]
): { segsA: [Point, Point][]; segsB: [Point, Point][] } {
  const splitsA: number[][] = polyA.map(() => [0, 1]);
  const splitsB: number[][] = polyB.map(() => [0, 1]);

  const nA = polyA.length;
  const nB = polyB.length;
  for (let i = 0; i < nA; i++) {
    const a1 = polyA[i];
    const a2 = polyA[(i + 1) % nA];
    const dax = a2.x - a1.x;
    const day = a2.y - a1.y;
    const aMinX = Math.min(a1.x, a2.x) - 1e-5;
    const aMaxX = Math.max(a1.x, a2.x) + 1e-5;
    const aMinY = Math.min(a1.y, a2.y) - 1e-5;
    const aMaxY = Math.max(a1.y, a2.y) + 1e-5;

    for (let j = 0; j < nB; j++) {
      const b1 = polyB[j];
      const b2 = polyB[(j + 1) % nB];
      if (
        Math.max(b1.x, b2.x) < aMinX ||
        Math.min(b1.x, b2.x) > aMaxX ||
        Math.max(b1.y, b2.y) < aMinY ||
        Math.min(b1.y, b2.y) > aMaxY
      ) {
        continue;
      }
      const dbx = b2.x - b1.x;
      const dby = b2.y - b1.y;
      const denom = dax * dby - day * dbx;
      if (Math.abs(denom) < 1e-9) continue;

      const qpx = b1.x - a1.x;
      const qpy = b1.y - a1.y;
      const t = (qpx * dby - qpy * dbx) / denom;
      const u = (qpx * day - qpy * dax) / denom;

      if (t >= -1e-6 && t <= 1 + 1e-6 && u >= -1e-6 && u <= 1 + 1e-6) {
        if (t > 1e-6 && t < 1 - 1e-6) splitsA[i].push(t);
        if (u > 1e-6 && u < 1 - 1e-6) splitsB[j].push(u);
      }
    }
  }

  const buildSegs = (poly: readonly Point[], splits: number[][]): [Point, Point][] => {
    const out: [Point, Point][] = [];
    for (let i = 0; i < poly.length; i++) {
      const p1 = poly[i];
      const p2 = poly[(i + 1) % poly.length];
      const ts = splits[i].sort((x, y) => x - y);
      const dedupT: number[] = [ts[0]];
      for (let k = 1; k < ts.length; k++) {
        if (ts[k] - dedupT[dedupT.length - 1] > 1e-6) dedupT.push(ts[k]);
      }
      if (dedupT[dedupT.length - 1] < 1 - 1e-6) dedupT[dedupT.length - 1] = 1;
      for (let k = 0; k < dedupT.length - 1; k++) {
        const t0 = dedupT[k];
        const t1 = dedupT[k + 1];
        const s: Point = t0 === 0 ? p1 : { x: p1.x + (p2.x - p1.x) * t0, y: p1.y + (p2.y - p1.y) * t0 };
        const e: Point = t1 === 1 ? p2 : { x: p1.x + (p2.x - p1.x) * t1, y: p1.y + (p2.y - p1.y) * t1 };
        if (Math.hypot(e.x - s.x, e.y - s.y) > 1e-4) {
          out.push([s, e]);
        }
      }
    }
    return out;
  };

  return {
    segsA: buildSegs(polyA, splitsA),
    segsB: buildSegs(polyB, splitsB),
  };
}

function quantizeKey(p: Point): string {
  return `${Math.round(p.x * 1e4)},${Math.round(p.y * 1e4)}`;
}

/**
 * Intersects an arbitrary simple polygon `subject` (may be concave) with a convex polygon `clipConvex`.
 * Returns zero or more simple clockwise polygons with positive area.
 */
export function intersectPolygonWithConvex(
  subject: readonly Point[],
  clipConvex: readonly Point[]
): Point[][] {
  if (subject.length < 3 || clipConvex.length < 3) return [];

  const subjCW = ensureCW(subject);
  const clipCW = ensureCW(clipConvex);

  const bbS = bboxOf(subjCW);
  const bbC = bboxOf(clipCW);
  if (bbS.maxX < bbC.minX - 1e-4 || bbS.minX > bbC.maxX + 1e-4 || bbS.maxY < bbC.minY - 1e-4 || bbS.minY > bbC.maxY + 1e-4) {
    return [];
  }

  const { segsA: subjSegs, segsB: clipSegs } = splitEdgesAtIntersections(subjCW, clipCW);

  interface DirectedEdge {
    a: Point;
    b: Point;
    ka: string;
    kb: string;
    used: boolean;
  }

  const candidateEdges: DirectedEdge[] = [];
  const edgeMap = new Map<string, DirectedEdge>();

  const addSegment = (a: Point, b: Point) => {
    const ka = quantizeKey(a);
    const kb = quantizeKey(b);
    if (ka === kb) return;

    // Cancel opposite duplicate (zero-area slit)
    const revKey = `${kb}|${ka}`;
    const rev = edgeMap.get(revKey);
    if (rev) {
      edgeMap.delete(revKey);
      const idx = candidateEdges.indexOf(rev);
      if (idx >= 0) candidateEdges.splice(idx, 1);
      return;
    }

    // Deduplicate identical directed segment
    const fwdKey = `${ka}|${kb}`;
    if (edgeMap.has(fwdKey)) return;

    const edge: DirectedEdge = { a, b, ka, kb, used: false };
    edgeMap.set(fwdKey, edge);
    candidateEdges.push(edge);
  };

  // Keep subject sub-segments inside or on boundary of clipConvex
  for (const [a, b] of subjSegs) {
    const mid: Point = { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 };
    const test = isPointInConvexCW(mid, clipCW, 1e-4);
    if (!test.inside) continue;
    if (test.onCollinearEdgeDir >= 0) {
      const c1 = clipCW[test.onCollinearEdgeDir];
      const c2 = clipCW[(test.onCollinearEdgeDir + 1) % clipCW.length];
      const dot = (b.x - a.x) * (c2.x - c1.x) + (b.y - a.y) * (c2.y - c1.y);
      if (dot <= 0) continue;
    }
    addSegment(a, b);
  }

  // Keep clipConvex sub-segments strictly inside subject
  for (const [a, b] of clipSegs) {
    const mid: Point = { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 };
    if (pointInPolygon(mid, subjCW) && distanceToPolygonBoundary(mid, subjCW) > 1e-4) {
      addSegment(a, b);
    }
  }

  if (candidateEdges.length < 3) return [];

  // Build adjacency by start vertex key
  const outByVertex = new Map<string, DirectedEdge[]>();
  for (const e of candidateEdges) {
    let list = outByVertex.get(e.ka);
    if (!list) {
      list = [];
      outByVertex.set(e.ka, list);
    }
    list.push(e);
  }

  const pickNextEdge = (prev: DirectedEdge, candidates: DirectedEdge[]): DirectedEdge | null => {
    const unused = candidates.filter((e) => !e.used);
    if (unused.length === 0) return null;
    if (unused.length === 1) return unused[0];

    // Incoming direction vector (from prev.a to prev.b)
    const inAngle = Math.atan2(prev.b.y - prev.a.y, prev.b.x - prev.a.x);
    let best: DirectedEdge | null = null;
    let bestTurn = Infinity;
    for (const cand of unused) {
      const outAngle = Math.atan2(cand.b.y - cand.a.y, cand.b.x - cand.a.x);
      // In Y-down CW, turning right (cw) minimizes angle delta from reverse incoming direction
      let turn = inAngle + Math.PI - outAngle;
      while (turn <= 0) turn += Math.PI * 2;
      while (turn > Math.PI * 2) turn -= Math.PI * 2;
      if (turn < bestTurn) {
        bestTurn = turn;
        best = cand;
      }
    }
    return best;
  };

  const results: Point[][] = [];
  for (const startEdge of candidateEdges) {
    if (startEdge.used) continue;
    const loop: Point[] = [];
    let cur: DirectedEdge | null = startEdge;
    let guard = 0;
    const maxSteps = candidateEdges.length + 2;

    while (cur && !cur.used && guard++ < maxSteps) {
      cur.used = true;
      loop.push(cur.a);
      if (cur.kb === startEdge.ka) {
        break;
      }
      const nextList = outByVertex.get(cur.kb);
      cur = nextList ? pickNextEdge(cur, nextList) : null;
    }

    if (cur && cur.kb === startEdge.ka && loop.length >= 3) {
      const dedup: Point[] = [];
      for (const pt of loop) {
        if (dedup.length === 0 || quantizeKey(dedup[dedup.length - 1]) !== quantizeKey(pt)) {
          dedup.push(pt);
        }
      }
      if (dedup.length > 1 && quantizeKey(dedup[0]) === quantizeKey(dedup[dedup.length - 1])) {
        dedup.pop();
      }
      if (dedup.length >= 3 && polygonSignedArea(dedup) > 0.5) {
        results.push(dedup);
      }
    }
  }

  return results;
}
