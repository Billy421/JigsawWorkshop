import { Box } from './Box';
import type { JigsawInitData } from './Jigsaw';
import { Tile, TileEdge } from './Tile';
import { TileGroup } from './TileGroup';
import { TilePathMethod, TilePathMethodWoodcut } from './TilePathMethod';
import { Matrix2D, Point, Rect } from './types';
import { WHIMSY_SHAPES, transformWhimsyPolygon } from './WhimsyShapes';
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
  method: TilePathMethod
): { cells: RawCell[]; cellSize: number; voronoiCorners: Point[] } {
  const cellSize = Math.sqrt((W * H) / Math.max(4, targetCount));
  const whimsyCount = Math.max(1, Math.min(12, Math.floor(targetCount / 22)));
  const R =
    targetCount < 16
      ? Math.min(cellSize * 0.65, Math.min(W, H) * 0.23)
      : Math.min(cellSize * 0.88, Math.min(W, H) * 0.22);

  const margin = Math.min(Math.min(W, H) * 0.42, Math.max(R * 1.45, cellSize * 0.85));
  const whimsies: PlacedWhimsy[] = [];
  const shapeOffset = Math.floor(TilePathMethod.r(0, WHIMSY_SHAPES.length));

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
      const minDist = Math.max(R * 2.8, cellSize * 2.2);
      if (whimsies.every((w) => Math.hypot(w.cx - cx, w.cy - cy) >= minDist)) {
        const shape = WHIMSY_SHAPES[(k + shapeOffset) % WHIMSY_SHAPES.length];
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

  const sites: VoronoiSite[] = [];
  for (let k = 0; k < whimsies.length; k++) {
    const w = whimsies[k];
    sites.push({ x: w.cx, y: w.cy, fixed: true, whimsyIdx: k });
    const a0 = TilePathMethod.r(0, Math.PI * 2);
    const ringCount = 6;
    for (let i = 0; i < ringCount; i++) {
      const a = a0 + (i * Math.PI * 2) / ringCount;
      const rr = R * 1.85 * TilePathMethod.r(0.94, 1.06);
      const sx = Math.max(cellSize * 0.15, Math.min(W - cellSize * 0.15, w.cx + Math.cos(a) * rr));
      const sy = Math.max(cellSize * 0.15, Math.min(H - cellSize * 0.15, w.cy + Math.sin(a) * rr));
      if (sites.every((s) => Math.hypot(s.x - sx, s.y - sy) >= cellSize * 0.35)) {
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
      if (whimsies.some((w) => Math.hypot(w.cx - sx, w.cy - sy) < R * 1.6)) continue;
      if (sites.some((s) => Math.hypot(s.x - sx, s.y - sy) < cellSize * 0.42)) continue;
      sites.push({ x: sx, y: sy, fixed: false, whimsyIdx: -1 });
    }
  }

  const computeCells = (): Point[][] =>
    sites.map((s, idx) => {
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
    });

  // 2 passes of Lloyd relaxation on non-fixed sites for balanced neighbor polygons
  for (let iter = 0; iter < 2; iter++) {
    const relaxed = computeCells();
    for (let i = 0; i < sites.length; i++) {
      if (sites[i].fixed || relaxed[i].length < 3) continue;
      const c = polygonCentroid(relaxed[i]);
      const nx = Math.max(4, Math.min(W - 4, sites[i].x * 0.25 + c.x * 0.75));
      const ny = Math.max(4, Math.min(H - 4, sites[i].y * 0.25 + c.y * 0.75));
      if (!whimsies.some((w) => Math.hypot(w.cx - nx, w.cy - ny) < R * 1.45)) {
        sites[i].x = nx;
        sites[i].y = ny;
      }
    }
  }

  const finalPolys = computeCells();
  const cells: RawCell[] = [];
  const cornerMap = new Map<string, Point>();

  for (let i = 0; i < sites.length; i++) {
    const poly = finalPolys[i];
    if (poly.length < 3) continue;

    for (const v of poly) {
      if (v.x > 0.05 && v.x < W - 0.05 && v.y > 0.05 && v.y < H - 0.05) {
        const k = qKey(v);
        if (!cornerMap.has(k)) cornerMap.set(k, v);
      }
    }

    if (sites[i].whimsyIdx >= 0) {
      const w = whimsies[sites[i].whimsyIdx];
      let maxRatio = 0;
      for (const p of w.points) {
        const dx = p.x - w.cx;
        const dy = p.y - w.cy;
        const dist = Math.hypot(dx, dy);
        if (dist < 1e-6) continue;
        const hit = rayPolygonHit(w.cx, w.cy, dx / dist, dy / dist, poly);
        if (hit) maxRatio = Math.max(maxRatio, dist / hit.t);
      }
      const scale = maxRatio > 0.76 ? 0.76 / maxRatio : 1;
      const wPts = w.points.map((p) => ({
        x: w.cx + (p.x - w.cx) * scale,
        y: w.cy + (p.y - w.cy) * scale,
      }));

      const M = poly.length;
      const hits: RayHit[] = [];
      let validHits = true;
      for (const v of poly) {
        const dx = v.x - w.cx;
        const dy = v.y - w.cy;
        const len = Math.hypot(dx, dy) || 1;
        const hit = rayPolygonHit(w.cx, w.cy, dx / len, dy / len, wPts);
        if (!hit) {
          validHits = false;
          break;
        }
        hits.push(hit);
      }

      if (!validHits) {
        cells.push({
          isWhimsy: false,
          edges: poly.map((v, j) => {
            const nxt = poly[(j + 1) % M];
            const border = isOnImageBorder(v, nxt, W, H);
            return { pts: [v, nxt], isBorder: border, canDecorate: !border, neighborCell: -1, neighborEdge: -1 };
          }),
        });
        continue;
      }

      const whimsyEdges: RawEdge[] = [];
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

        whimsyEdges.push({
          pts: arc,
          isBorder: false,
          canDecorate: false,
          neighborCell: -1,
          neighborEdge: -1,
        });

        const v1 = poly[j];
        const v2 = poly[(j + 1) % M];
        const outerBorder = isOnImageBorder(v1, v2, W, H);
        cells.push({
          isWhimsy: false,
          edges: [
            { pts: [v1, v2], isBorder: outerBorder, canDecorate: !outerBorder, neighborCell: -1, neighborEdge: -1 },
            { pts: [v2, q2], isBorder: false, canDecorate: true, neighborCell: -1, neighborEdge: -1 },
            { pts: [...arc].reverse(), isBorder: false, canDecorate: false, neighborCell: -1, neighborEdge: -1 },
            { pts: [q1, v1], isBorder: false, canDecorate: true, neighborCell: -1, neighborEdge: -1 },
          ],
        });
      }

      cells.push({ isWhimsy: true, edges: whimsyEdges });
    } else {
      const M = poly.length;
      cells.push({
        isWhimsy: false,
        edges: poly.map((v, j) => {
          const nxt = poly[(j + 1) % M];
          const border = isOnImageBorder(v, nxt, W, H);
          return { pts: [v, nxt], isBorder: border, canDecorate: !border, neighborCell: -1, neighborEdge: -1 };
        }),
      });
    }
  }

  // Pair shared directed edges
  const unmatched = new Map<string, { cellIdx: number; edgeIdx: number }>();
  for (let ci = 0; ci < cells.length; ci++) {
    const edges = cells[ci].edges;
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
        const otherEdge = cells[match.cellIdx].edges[match.edgeIdx];
        otherEdge.neighborCell = ci;
        otherEdge.neighborEdge = ei;
      } else {
        unmatched.set(`${qKey(a)}|${qKey(b)}`, { cellIdx: ci, edgeIdx: ei });
      }
    }
  }

  // Mark any remaining unmatched edge as border
  for (const rem of unmatched.values()) {
    const edge = cells[rem.cellIdx].edges[rem.edgeIdx];
    edge.isBorder = true;
    edge.canDecorate = false;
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
      if (len < cellSize * 0.4) continue;

      const ux = dx / len;
      const uy = dy / len;
      const perpX = uy;
      const perpY = -ux;
      const maxTab = Math.min(len * 0.25, cellSize * 0.2);
      const dw = maxTab;
      const dh = maxTab;

      let chosen: Point[] | null = null;
      for (let attempt = 0; attempt < 8; attempt++) {
        const localPts = method.getPath({ x: dw, y: dh }, { x: dw + len, y: dh }, len, len, dw, dh, false);
        const worldPts: Point[] = localPts.map((lp, idx) => {
          if (idx === 0) return a;
          if (idx === localPts.length - 1) return b;
          const along = lp.x - dw;
          const normal = lp.y - dh;
          return {
            x: a.x + ux * along + perpX * normal,
            y: a.y + uy * along + perpY * normal,
          };
        });

        let crosses = false;
        for (let k = 0; k < cellA.edges.length && !crosses; k++) {
          if (k !== ei && polylinesCross(worldPts, cellA.edges[k].pts)) crosses = true;
        }
        for (let k = 0; k < cellB.edges.length && !crosses; k++) {
          if (k !== edgeA.neighborEdge && polylinesCross(worldPts, cellB.edges[k].pts)) crosses = true;
        }
        if (!crosses) {
          chosen = worldPts;
          break;
        }
      }

      if (chosen) {
        const rounded = chosen.map((p) => ({ x: Math.fround(p.x), y: Math.fround(p.y) }));
        edgeA.pts = rounded;
        edgeB.pts = [...rounded].reverse();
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

export function buildWhimsyJigsawData(
  name: string,
  image: HTMLCanvasElement,
  nx: number,
  ny: number,
  method: TilePathMethod,
  moveToGrid = true,
  rotate = true,
  shuffle = true
): JigsawInitData {
  const actualNy = ny <= 0 ? Math.max(1, Math.trunc((nx * image.height) / image.width)) : ny;
  const W = image.width;
  const H = image.height;
  const seed = Math.floor(Math.random() * 0x7fffffff);

  const { cells, cellSize } = TilePathMethod.withSeed(seed, () =>
    generateWhimsyLayout(W, H, nx * actualNy, method)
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
  for (let i = 1; i <= 9; i++) {
    boxes.push(new Box(i, avgSize));
  }

  const baseName = name.replace(/\.[^.]+$/, '') + '.jgw';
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
  };
}
