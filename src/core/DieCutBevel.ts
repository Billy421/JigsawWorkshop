import { Point } from './types';

interface FacetVertex {
  x: number;
  y: number;
  nx: number;
  ny: number;
  u: number;
}

interface WaveEdge {
  id: number;
  ax: number;
  ay: number;
  nx: number; // unit inward normal
  ny: number;
  tx: number; // unit tangent (ny, -nx)
  ty: number;
  outNx: number; // unit outward normal (-nx, -ny)
  outNy: number;
  startNode: WaveNode;
  collapseT: number;
  // Boundary vertices accumulated along the left (u) and right (v) rails as t increases.
  // Keeping chains per edge guarantees zero T-junctions across shared facet borders.
  leftChain: FacetVertex[];
  rightChain: FacetVertex[];
  // Optional extra top vertices inserted between rightChain.last and leftChain.last (used on split)
  topMid: FacetVertex | null;
  closed: boolean;
  alive: boolean;
}

interface WaveNode {
  x: number;
  y: number;
  refT: number;
  vx: number;
  vy: number;
  // Continuous unrenormalized 2D bevel gradient: 0.5 * (inEdge.outN + outEdge.outN)
  gradNx: number;
  gradNy: number;
  isReflex: boolean;
  prev: WaveNode;
  next: WaveNode;
  inEdge: WaveEdge;
  outEdge: WaveEdge;
  alive: boolean;
}

export interface DieCutBevelMesh {
  vertices: Float32Array;
  vertexCount: number;
}

const EPS = 1e-6;
const HIGHLIGHT_SCALE = 0.55;
const SHADOW_SCALE = 0.60;
const CONCAVE_ARC_COS = Math.cos((32 * Math.PI) / 180);
const CONCAVE_ARC_STEP = Math.PI / 6; // max 30 deg per arc fan step

function cleanPolygon(polygon: readonly Point[]): Point[] {
  const pts: Point[] = [];
  for (let i = 0; i < polygon.length; i++) {
    const p = polygon[i];
    if (pts.length === 0) {
      pts.push({ x: p.x, y: p.y });
    } else {
      const prev = pts[pts.length - 1];
      if (Math.hypot(p.x - prev.x, p.y - prev.y) > 1e-4) {
        pts.push({ x: p.x, y: p.y });
      }
    }
  }
  while (pts.length > 1) {
    const first = pts[0];
    const last = pts[pts.length - 1];
    if (Math.hypot(first.x - last.x, first.y - last.y) <= 1e-4) {
      pts.pop();
    } else {
      break;
    }
  }

  // Remove exact 180-degree hairpins / zero-area spikes if any exist
  let changed = true;
  while (changed && pts.length >= 3) {
    changed = false;
    for (let i = 0; i < pts.length; i++) {
      const prev = pts[(i - 1 + pts.length) % pts.length];
      const curr = pts[i];
      const next = pts[(i + 1) % pts.length];
      const d1x = curr.x - prev.x;
      const d1y = curr.y - prev.y;
      const d2x = next.x - curr.x;
      const d2y = next.y - curr.y;
      const l1 = Math.hypot(d1x, d1y);
      const l2 = Math.hypot(d2x, d2y);
      if (l1 <= 1e-4 || l2 <= 1e-4) {
        pts.splice(i, 1);
        changed = true;
        break;
      }
      const dot = (d1x * d2x + d1y * d2y) / (l1 * l2);
      if (dot < -0.9999) {
        pts.splice(i, 1);
        changed = true;
        break;
      }
    }
  }

  return pts;
}

function signedArea2(pts: readonly Point[]): number {
  let sum = 0;
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    sum += a.x * b.y - b.x * a.y;
  }
  return sum;
}

function makeEdge(id: number, ax: number, ay: number, nx: number, ny: number): WaveEdge {
  return {
    id,
    ax,
    ay,
    nx,
    ny,
    tx: ny,
    ty: -nx,
    outNx: -nx,
    outNy: -ny,
    startNode: null!,
    collapseT: Infinity,
    leftChain: [],
    rightChain: [],
    topMid: null,
    closed: false,
    alive: true,
  };
}

function updateEdgeCollapseT(e: WaveEdge, tNow: number, bevelW: number): void {
  const u = e.startNode;
  if (!e.alive || !u || !u.alive) {
    e.collapseT = Infinity;
    return;
  }
  const v = u.next;
  const ux = nodePosX(u, tNow);
  const uy = nodePosY(u, tNow);
  const vx = nodePosX(v, tNow);
  const vy = nodePosY(v, tNow);
  const L = (vx - ux) * e.tx + (vy - uy) * e.ty;
  const dL = (v.vx - u.vx) * e.tx + (v.vy - u.vy) * e.ty;

  if (L <= 1e-5) {
    e.collapseT = dL <= 1e-5 ? tNow : Infinity;
  } else if (dL < -1e-7) {
    const tRaw = tNow - L / dL;
    e.collapseT = tRaw <= bevelW + 1e-6 ? Math.max(tNow, tRaw) : Infinity;
  } else {
    e.collapseT = Infinity;
  }
}

function computeNodeKinematics(node: WaveNode, inEdge: WaveEdge, outEdge: WaveEdge): void {
  const dot = inEdge.nx * outEdge.nx + inEdge.ny * outEdge.ny;
  const cross = inEdge.tx * outEdge.ty - inEdge.ty * outEdge.tx;
  node.isReflex = cross < -EPS;

  if (dot >= 0) {
    const denom = 1 + dot;
    node.vx = (inEdge.nx + outEdge.nx) / denom;
    node.vy = (inEdge.ny + outEdge.ny) / denom;
  } else if (Math.abs(cross) > 1e-7) {
    // Exact cancellation-free 2x2 Cramer solution: v·inN = 1, v·outN = 1, det = cross
    node.vx = (outEdge.ny - inEdge.ny) / cross;
    node.vy = (inEdge.nx - outEdge.nx) / cross;
  } else {
    // Antiparallel edges meeting at a 180-degree pinch: zipper-collapse along -inEdge.t
    node.vx = -inEdge.tx * 1e4;
    node.vy = -inEdge.ty * 1e4;
    node.isReflex = false;
  }

  // Continuous averaged outward gradient: length = cos(turnAngle / 2) in [0, 1].
  node.gradNx = 0.5 * (inEdge.outNx + outEdge.outNx);
  node.gradNy = 0.5 * (inEdge.outNy + outEdge.outNy);
}

function nodePosX(node: WaveNode, t: number): number {
  return node.x + node.vx * (t - node.refT);
}

function nodePosY(node: WaveNode, t: number): number {
  return node.y + node.vy * (t - node.refT);
}

function pushChainVertex(chain: FacetVertex[], v: FacetVertex): void {
  if (chain.length > 0) {
    const last = chain[chain.length - 1];
    if (Math.hypot(v.x - last.x, v.y - last.y) <= 1e-5) {
      return;
    }
  }
  chain.push(v);
}

function collectRingNodes(head: WaveNode): WaveNode[] {
  const list: WaveNode[] = [];
  let curr = head;
  let guard = 0;
  do {
    if (!curr.alive) return [];
    list.push(curr);
    curr = curr.next;
    guard++;
  } while (curr !== head && guard < 10000);
  return list;
}

function ringSignedArea2At(nodes: readonly WaveNode[], t: number): number {
  let sum = 0;
  const n = nodes.length;
  for (let i = 0; i < n; i++) {
    const a = nodes[i];
    const b = nodes[(i + 1) % n];
    const ax = nodePosX(a, t);
    const ay = nodePosY(a, t);
    const bx = nodePosX(b, t);
    const by = nodePosY(b, t);
    sum += ax * by - bx * ay;
  }
  return sum;
}

function closeAndKillRing(nodes: readonly WaveNode[], tNow: number, bevelW: number): void {
  const n = nodes.length;
  if (n > 0) {
    const uNow = Math.max(0, Math.min(1, tNow / bevelW));
    if (n === 2) {
      const u = nodes[0];
      const v = nodes[1];
      const ux = nodePosX(u, tNow);
      const uy = nodePosY(u, tNow);
      const vx = nodePosX(v, tNow);
      const vy = nodePosY(v, tNow);
      const eU = u.outEdge;
      const eV = v.outEdge;
      const samePoint = Math.hypot(ux - vx, uy - vy) <= 1e-3;
      const uVert: FacetVertex = samePoint
        ? {
            x: 0.5 * (ux + vx),
            y: 0.5 * (uy + vy),
            nx: 0.5 * (eU.outNx + eV.outNx),
            ny: 0.5 * (eU.outNy + eV.outNy),
            u: uNow,
          }
        : { x: ux, y: uy, nx: u.gradNx, ny: u.gradNy, u: uNow };
      const vVert: FacetVertex = samePoint
        ? uVert
        : { x: vx, y: vy, nx: v.gradNx, ny: v.gradNy, u: uNow };
      pushChainVertex(eU.leftChain, uVert);
      pushChainVertex(eU.rightChain, vVert);
      eU.closed = true;
      pushChainVertex(eV.leftChain, vVert);
      pushChainVertex(eV.rightChain, uVert);
      eV.closed = true;
    } else {
      const verts: FacetVertex[] = new Array(n);
      for (let i = 0; i < n; i++) {
        const node = nodes[i];
        verts[i] = {
          x: nodePosX(node, tNow),
          y: nodePosY(node, tNow),
          nx: node.gradNx,
          ny: node.gradNy,
          u: uNow,
        };
      }
      for (let i = 0; i < n; i++) {
        const e = nodes[i].outEdge;
        pushChainVertex(e.leftChain, verts[i]);
        pushChainVertex(e.rightChain, verts[(i + 1) % n]);
        e.closed = true;
      }
    }
  }
  killRing(nodes);
}

function killRing(nodes: readonly WaveNode[]): void {
  for (let i = 0; i < nodes.length; i++) {
    nodes[i].alive = false;
    nodes[i].outEdge.alive = false;
  }
}

function pointInTri(px: number, py: number, a: FacetVertex, b: FacetVertex, c: FacetVertex): boolean {
  const c1 = (b.x - a.x) * (py - a.y) - (b.y - a.y) * (px - a.x);
  const c2 = (c.x - b.x) * (py - b.y) - (c.y - b.y) * (px - b.x);
  const c3 = (a.x - c.x) * (py - c.y) - (a.y - c.y) * (px - c.x);
  return c1 >= -1e-6 && c2 >= -1e-6 && c3 >= -1e-6;
}

function triangulateFacet(
  edge: WaveEdge,
  emitTriangle: (a: FacetVertex, b: FacetVertex, c: FacetVertex) => void
): void {
  const left = edge.leftChain;
  const right = edge.rightChain;
  if (left.length === 0 || right.length === 0) return;

  // Assemble CW boundary: left[0] -> right[0] -> ... -> right[last] -> (topMid) -> left[last] -> ... -> left[1]
  const raw: FacetVertex[] = [];
  const appendUnique = (v: FacetVertex) => {
    if (raw.length > 0) {
      const prev = raw[raw.length - 1];
      if (Math.hypot(v.x - prev.x, v.y - prev.y) <= 1e-5) return;
    }
    raw.push(v);
  };

  appendUnique(left[0]);
  for (let i = 0; i < right.length; i++) appendUnique(right[i]);
  if (edge.topMid) appendUnique(edge.topMid);
  for (let i = left.length - 1; i >= 1; i--) appendUnique(left[i]);

  while (raw.length > 2) {
    const first = raw[0];
    const last = raw[raw.length - 1];
    if (Math.hypot(first.x - last.x, first.y - last.y) <= 1e-5) {
      raw.pop();
    } else {
      break;
    }
  }

  const k = raw.length;
  if (k < 3) return;

  if (k === 3) {
    emitTriangle(raw[0], raw[1], raw[2]);
    return;
  }

  // Check strict convexity (CW in screen coordinates => all cross products >= 0)
  let isConvex = true;
  let positiveCross = 0;
  for (let i = 0; i < k; i++) {
    const a = raw[i];
    const b = raw[(i + 1) % k];
    const c = raw[(i + 2) % k];
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (cross < -1e-5) {
      isConvex = false;
      break;
    }
    if (cross > 1e-6) positiveCross++;
  }
  if (positiveCross === 0) return;

  if (isConvex) {
    if (k === 4) {
      // Fast 2-triangle quad when normals don't twist asymmetrically across the quad
      const v0 = raw[0], v1 = raw[1], v2 = raw[2], v3 = raw[3];
      const twistX = (v0.nx + v2.nx) - (v1.nx + v3.nx);
      const twistY = (v0.ny + v2.ny) - (v1.ny + v3.ny);
      if (twistX * twistX + twistY * twistY <= 1e-5) {
        emitTriangle(v0, v1, v2);
        emitTriangle(v0, v2, v3);
        return;
      }
    }

    // Symmetric centroid fan: eliminates diagonal shading bias while preserving exact affine u
    let cx = 0, cy = 0, cnx = 0, cny = 0, cu = 0;
    for (let i = 0; i < k; i++) {
      cx += raw[i].x;
      cy += raw[i].y;
      cnx += raw[i].nx;
      cny += raw[i].ny;
      cu += raw[i].u;
    }
    const invK = 1 / k;
    const center: FacetVertex = {
      x: cx * invK,
      y: cy * invK,
      nx: cnx * invK,
      ny: cny * invK,
      u: cu * invK,
    };
    for (let i = 0; i < k; i++) {
      emitTriangle(raw[i], raw[(i + 1) % k], center);
    }
    return;
  }

  // General simple polygon fallback (rare slightly non-convex facet): ear clipping
  const idx: number[] = new Array(k);
  for (let i = 0; i < k; i++) idx[i] = i;

  let guard = k * k + 8;
  while (idx.length > 3 && guard-- > 0) {
    const m = idx.length;
    let earFound = false;
    for (let i = 0; i < m; i++) {
      const a = raw[idx[(i - 1 + m) % m]];
      const b = raw[idx[i]];
      const c = raw[idx[(i + 1) % m]];
      const cross = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
      if (cross <= 1e-6) continue;

      let containsOther = false;
      for (let j = 0; j < m; j++) {
        if (j === (i - 1 + m) % m || j === i || j === (i + 1) % m) continue;
        const p = raw[idx[j]];
        if (pointInTri(p.x, p.y, a, b, c)) {
          containsOther = true;
          break;
        }
      }
      if (!containsOther) {
        emitTriangle(a, b, c);
        idx.splice(i, 1);
        earFound = true;
        break;
      }
    }
    if (!earFound) break;
  }
  if (idx.length === 3) {
    emitTriangle(raw[idx[0]], raw[idx[1]], raw[idx[2]]);
  }
}

/**
 * Builds a non-overlapping, T-junction-free triangle mesh (`gl.TRIANGLES`) for the inner
 * die-cut bevel using straight-skeleton wavefront propagation clamped to `bevelW`.
 *
 * Vertex layout (6 floats per vertex, matching Tile/PrimitiveRenderer):
 * `[x, y, nOutX, nOutY, alphaScale, u]` where `u = clamp(dist / bevelW, 0, 1)`.
 */
export function buildDieCutBevelMesh(
  polygon: readonly Point[],
  bevelW: number
): DieCutBevelMesh {
  if (polygon.length < 3 || bevelW <= 1e-4) {
    return { vertices: new Float32Array(0), vertexCount: 0 };
  }

  const pts = cleanPolygon(polygon);
  if (pts.length < 3) {
    return { vertices: new Float32Array(0), vertexCount: 0 };
  }

  const area2 = signedArea2(pts);
  if (Math.abs(area2) <= 1e-4) {
    return { vertices: new Float32Array(0), vertexCount: 0 };
  }
  if (area2 < 0) {
    pts.reverse();
  }

  // Build base edges for each polygon segment
  const baseEdges: { p0: Point; p1: Point; nx: number; ny: number; tx: number; ty: number }[] = [];
  for (let i = 0; i < pts.length; i++) {
    const p0 = pts[i];
    const p1 = pts[(i + 1) % pts.length];
    const dx = p1.x - p0.x;
    const dy = p1.y - p0.y;
    const len = Math.hypot(dx, dy);
    if (len <= 1e-5) continue;
    const tx = dx / len;
    const ty = dy / len;
    baseEdges.push({ p0, p1, nx: -ty, ny: tx, tx, ty });
  }
  if (baseEdges.length < 3) {
    return { vertices: new Float32Array(0), vertexCount: 0 };
  }

  let nextEdgeId = 0;
  const allEdges: WaveEdge[] = [];
  const initEdges: WaveEdge[] = [];
  const startPoints: Point[] = [];
  const kCount = baseEdges.length;

  for (let k = 0; k < kCount; k++) {
    const prev = baseEdges[(k - 1 + kCount) % kCount];
    const curr = baseEdges[k];

    const dot = prev.nx * curr.nx + prev.ny * curr.ny;
    const cross = prev.tx * curr.ty - prev.ty * curr.tx;

    if (cross < -1e-4 && dot < CONCAVE_ARC_COS) {
      const clampedDot = Math.max(-1, Math.min(1, dot));
      const theta = Math.acos(clampedDot);
      const sub = Math.max(1, Math.ceil(theta / CONCAVE_ARC_STEP) - 1);
      const alpha0 = Math.atan2(prev.ny, prev.nx);
      for (let s = 1; s <= sub; s++) {
        const phi = alpha0 - (theta * s) / (sub + 1);
        const fe = makeEdge(nextEdgeId++, curr.p0.x, curr.p0.y, Math.cos(phi), Math.sin(phi));
        initEdges.push(fe);
        allEdges.push(fe);
        startPoints.push(curr.p0);
      }
    }

    const e = makeEdge(nextEdgeId++, curr.p0.x, curr.p0.y, curr.nx, curr.ny);
    initEdges.push(e);
    allEdges.push(e);
    startPoints.push(curr.p0);
  }

  const initCount = initEdges.length;
  const initNodes: WaveNode[] = new Array(initCount);
  for (let i = 0; i < initCount; i++) {
    const inEdge = initEdges[(i - 1 + initCount) % initCount];
    const outEdge = initEdges[i];
    const p = startPoints[i];
    const node: WaveNode = {
      x: p.x,
      y: p.y,
      refT: 0,
      vx: 0,
      vy: 0,
      gradNx: outEdge.outNx,
      gradNy: outEdge.outNy,
      isReflex: false,
      prev: null!,
      next: null!,
      inEdge,
      outEdge,
      alive: true,
    };
    computeNodeKinematics(node, inEdge, outEdge);
    initNodes[i] = node;
  }

  for (let i = 0; i < initCount; i++) {
    initNodes[i].prev = initNodes[(i - 1 + initCount) % initCount];
    initNodes[i].next = initNodes[(i + 1) % initCount];
  }

  // Seed each edge's leftChain, rightChain, startNode, and initial collapseT at t = 0
  for (let i = 0; i < initCount; i++) {
    const u = initNodes[i];
    const v = u.next;
    const e = u.outEdge;
    e.startNode = u;
    e.leftChain.push({ x: u.x, y: u.y, nx: u.gradNx, ny: u.gradNy, u: 0 });
    e.rightChain.push({ x: v.x, y: v.y, nx: v.gradNx, ny: v.gradNy, u: 0 });
    updateEdgeCollapseT(e, 0, bevelW);
  }

  // Pre-compute and time-sort split candidates using a spatial grid.
  // Because the collision time tHit between a reflex vertex ray and a moving edge line is
  // constant across the lifetime of (rv, edge), sorting by tHit lets the event loop stop
  // checking split candidates in O(1) as soon as cand.tHit >= bestT.
  interface SplitCandidate {
    rv: WaveNode;
    edge: WaveEdge;
    tHit: number;
  }
  const splitCandidates: SplitCandidate[] = [];
  let splitDirty = false;
  let splitCursor = 0;

  const tryAddSplitCandidate = (rv: WaveNode, te: WaveEdge, tBase: number) => {
    if (!rv.isReflex || !rv.alive || !te.alive) return;
    const a = te.startNode;
    if (!a || !a.alive) return;
    const b = a.next;
    if (te === rv.inEdge || te === rv.outEdge || a === rv.next || b === rv.prev) return;
    const rvx = nodePosX(rv, tBase);
    const rvy = nodePosY(rv, tBase);
    const dist = (rvx - te.ax) * te.nx + (rvy - te.ay) * te.ny - tBase;
    if (dist < -1e-4) return;
    const rate = 1 - (rv.vx * te.nx + rv.vy * te.ny);
    if (rate <= 1e-4) return;
    const tHit = tBase + Math.max(0, dist) / rate;
    if (tHit > bevelW + 1e-5) return;
    splitCandidates.push({ rv, edge: te, tHit });
    splitDirty = true;
  };

  {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (let i = 0; i < initCount; i++) {
      const p = initNodes[i];
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    const cellSize = Math.max(bevelW * 2.0, 4);
    const invCell = 1 / cellSize;
    const gridW = Math.max(1, Math.min(64, Math.ceil((maxX - minX) * invCell) + 1));
    const gridH = Math.max(1, Math.min(64, Math.ceil((maxY - minY) * invCell) + 1));
    const buckets: number[][] = new Array(gridW * gridH);

    // Insert each edge's exact swept AABB over [0, bevelW] (clamped to polygon bounds)
    for (let j = 0; j < initCount; j++) {
      const a = initNodes[j];
      const b = a.next;
      const ax1 = Math.max(minX, Math.min(maxX, a.x + a.vx * bevelW));
      const ay1 = Math.max(minY, Math.min(maxY, a.y + a.vy * bevelW));
      const bx1 = Math.max(minX, Math.min(maxX, b.x + b.vx * bevelW));
      const by1 = Math.max(minY, Math.min(maxY, b.y + b.vy * bevelW));
      const eMinX = Math.min(a.x, b.x, ax1, bx1);
      const eMaxX = Math.max(a.x, b.x, ax1, bx1);
      const eMinY = Math.min(a.y, b.y, ay1, by1);
      const eMaxY = Math.max(a.y, b.y, ay1, by1);
      const gx0 = Math.max(0, Math.min(gridW - 1, Math.floor((eMinX - minX) * invCell)));
      const gx1 = Math.max(0, Math.min(gridW - 1, Math.floor((eMaxX - minX) * invCell)));
      const gy0 = Math.max(0, Math.min(gridH - 1, Math.floor((eMinY - minY) * invCell)));
      const gy1 = Math.max(0, Math.min(gridH - 1, Math.floor((eMaxY - minY) * invCell)));
      for (let gy = gy0; gy <= gy1; gy++) {
        const row = gy * gridW;
        for (let gx = gx0; gx <= gx1; gx++) {
          const idx = row + gx;
          let list = buckets[idx];
          if (!list) {
            list = [];
            buckets[idx] = list;
          }
          list.push(j);
        }
      }
    }

    const seenStamp = new Int32Array(initCount);
    let stamp = 0;
    for (let i = 0; i < initCount; i++) {
      const rv = initNodes[i];
      if (!rv.isReflex) continue;
      stamp++;
      // Query only cells overlapping the reflex vertex's own swept segment [rv(0), rv(bevelW)]
      const rvX1 = rv.x + rv.vx * bevelW;
      const rvY1 = rv.y + rv.vy * bevelW;
      const gx0 = Math.max(0, Math.min(gridW - 1, Math.floor((Math.min(rv.x, rvX1) - minX) * invCell)));
      const gx1 = Math.max(0, Math.min(gridW - 1, Math.floor((Math.max(rv.x, rvX1) - minX) * invCell)));
      const gy0 = Math.max(0, Math.min(gridH - 1, Math.floor((Math.min(rv.y, rvY1) - minY) * invCell)));
      const gy1 = Math.max(0, Math.min(gridH - 1, Math.floor((Math.max(rv.y, rvY1) - minY) * invCell)));

      for (let gy = gy0; gy <= gy1; gy++) {
        const row = gy * gridW;
        for (let gx = gx0; gx <= gx1; gx++) {
          const list = buckets[row + gx];
          if (!list) continue;
          for (let k = 0; k < list.length; k++) {
            const j = list[k];
            if (seenStamp[j] === stamp) continue;
            seenStamp[j] = stamp;

            const a = initNodes[j];
            const b = a.next;
            const te = a.outEdge;
            if (te === rv.inEdge || te === rv.outEdge || a === rv.next || b === rv.prev) continue;

            const dist = (rv.x - te.ax) * te.nx + (rv.y - te.ay) * te.ny;
            if (dist < -1e-4) continue;
            const rate = 1 - (rv.vx * te.nx + rv.vy * te.ny);
            if (rate <= 1e-4) continue;

            const tHit = Math.max(0, dist) / rate;
            if (tHit <= 1e-5 || tHit > bevelW + 1e-4) continue;

            splitCandidates.push({ rv, edge: te, tHit });
          }
        }
      }
    }
    if (splitCandidates.length > 1) {
      splitCandidates.sort((a, b) => a.tHit - b.tHit);
    }
  }

  const registerReflexAgainstRing = (rv: WaveNode, ringHead: WaveNode, tBase: number) => {
    if (!rv.isReflex || !rv.alive) return;
    let curr = ringHead;
    let guard = 0;
    do {
      if (curr.alive) tryAddSplitCandidate(rv, curr.outEdge, tBase);
      curr = curr.next;
      guard++;
    } while (curr !== ringHead && guard < 10000);
  };

  // Maintain exact node count per ring in O(1) to avoid O(n) ringCount scans every event
  const rings: WaveNode[] = [initNodes[0]];
  const ringSizes: number[] = [initCount];
  let tNow = 0;
  const maxEvents = pts.length * 4 + 64;
  let eventCount = 0;
  let splitOccurred = false;

  const ringCount = (head: WaveNode): number => {
    let n = 0;
    let curr = head;
    do {
      if (!curr.alive) return 0;
      n++;
      curr = curr.next;
    } while (curr !== head && n < 10000);
    return n;
  };

  const ringContains = (head: WaveNode, target: WaveNode): boolean => {
    let curr = head;
    let guard = 0;
    do {
      if (curr === target) return true;
      curr = curr.next;
      guard++;
    } while (curr !== head && guard < 10000);
    return false;
  };

  while (rings.length > 0 && eventCount < maxEvents) {
    // Filter out collapsed / inverted rings in place
    let rWrite = 0;
    for (let r = 0; r < rings.length; r++) {
      const head = rings[r];
      const count = ringSizes[r];
      if (!head.alive || count < 3) {
        if (head.alive) closeAndKillRing(collectRingNodes(head), tNow, bevelW);
        continue;
      }
      if (splitOccurred || count <= 12) {
        const nodes = collectRingNodes(head);
        const areaNow = ringSignedArea2At(nodes, tNow);
        let minColDt = bevelW - tNow;
        for (let i = 0; i < nodes.length; i++) {
          const dt = nodes[i].outEdge.collapseT - tNow;
          if (dt >= 0 && dt < minColDt) minColDt = dt;
        }
        const dtProbe = Math.min(1e-3, Math.max(1e-6, minColDt * 0.5));
        const areaNext = ringSignedArea2At(nodes, tNow + dtProbe);
        if ((areaNow <= 1e-4 && areaNext <= 1e-4) || (areaNow <= 1e-4 && minColDt <= 1e-6)) {
          if (areaNow < -1e-2) {
            killRing(nodes);
          } else {
            closeAndKillRing(nodes, tNow, bevelW);
          }
          continue;
        }
        if (areaNext <= -1e-4 && minColDt > 1e-3) {
          closeAndKillRing(nodes, tNow, bevelW);
          continue;
        }
      }
      rings[rWrite] = head;
      ringSizes[rWrite] = count;
      rWrite++;
    }
    rings.length = rWrite;
    ringSizes.length = rWrite;
    if (rings.length === 0) break;

    let bestT = bevelW + 1;
    let bestKind: 'none' | 'edge' | 'split' = 'none';
    let bestRingIdx = -1;
    let bestNodeU: WaveNode | null = null;
    let bestSplitTargetStart: WaveNode | null = null;

    // 1. Find earliest cached edge-collapse across active rings (single float comparison per edge)
    for (let r = 0; r < rings.length; r++) {
      const head = rings[r];
      let u = head;
      let guard = 0;
      do {
        const tCol = u.outEdge.collapseT;
        if (tCol < bestT) {
          bestT = tCol;
          bestKind = 'edge';
          bestRingIdx = r;
          bestNodeU = u;
          bestSplitTargetStart = null;
        }
        u = u.next;
        guard++;
      } while (u !== head && guard < 10000);
    }

    // 2. Check sorted split candidates ONLY while cand.tHit < bestT (O(1) on typical tiles!)
    if (splitDirty) {
      let w = 0;
      for (let i = splitCursor; i < splitCandidates.length; i++) {
        const c = splitCandidates[i];
        if (c.rv.alive && c.edge.alive) splitCandidates[w++] = c;
      }
      splitCandidates.length = w;
      splitCandidates.sort((a, b) => a.tHit - b.tHit);
      splitCursor = 0;
      splitDirty = false;
    }

    while (splitCursor < splitCandidates.length) {
      const c = splitCandidates[splitCursor];
      if (!c.rv.alive || !c.edge.alive || c.tHit < tNow - 1e-4) {
        splitCursor++;
      } else {
        break;
      }
    }

    for (let c = splitCursor; c < splitCandidates.length; c++) {
      const cand = splitCandidates[c];
      const splitLimit = bestKind === 'edge' ? bestT - 1e-5 : bestT;
      if (cand.tHit >= splitLimit || cand.tHit > bevelW + 1e-6) break;
      if (cand.tHit < tNow - 1e-4) continue;

      const rv = cand.rv;
      const te = cand.edge;
      if (!rv.alive || !te.alive) continue;
      const a = te.startNode;
      if (!a || !a.alive) continue;
      const b = a.next;
      if (te === rv.inEdge || te === rv.outEdge || a === rv.next || b === rv.prev) continue;

      const tHit = Math.max(tNow, cand.tHit);
      const qx = nodePosX(rv, tHit);
      const qy = nodePosY(rv, tHit);
      const pax = nodePosX(a, tHit);
      const pay = nodePosY(a, tHit);
      const pbx = nodePosX(b, tHit);
      const pby = nodePosY(b, tHit);
      const sa = pax * te.tx + pay * te.ty;
      const sb = pbx * te.tx + pby * te.ty;
      const sq = qx * te.tx + qy * te.ty;

      if (sb > sa + 1e-5 && sq >= sa - 1e-4 && sq <= sb + 1e-4) {
        let ringIdx = 0;
        if (rings.length > 1) {
          ringIdx = -1;
          for (let r = 0; r < rings.length; r++) {
            if (ringContains(rings[r], rv)) {
              ringIdx = ringContains(rings[r], a) ? r : -1;
              break;
            }
          }
          if (ringIdx < 0) continue;
        }
        if (ringSizes[ringIdx] <= 4) continue;

        bestT = tHit;
        bestKind = 'split';
        bestRingIdx = ringIdx;
        bestNodeU = rv;
        bestSplitTargetStart = a;
        break; // sorted by tHit => first valid hit is earliest!
      }
    }

    if (bestKind === 'none' || bestT > bevelW) {
      // Finalize all surviving edges at t = bevelW
      for (let r = 0; r < rings.length; r++) {
        const head = rings[r];
        let u = head;
        let guard = 0;
        do {
          const v = u.next;
          const e = u.outEdge;
          pushChainVertex(e.leftChain, {
            x: nodePosX(u, bevelW),
            y: nodePosY(u, bevelW),
            nx: u.gradNx,
            ny: u.gradNy,
            u: 1,
          });
          pushChainVertex(e.rightChain, {
            x: nodePosX(v, bevelW),
            y: nodePosY(v, bevelW),
            nx: v.gradNx,
            ny: v.gradNy,
            u: 1,
          });
          e.closed = true;
          u = v;
          guard++;
        } while (u !== head && guard < 10000);
      }
      rings.length = 0;
      break;
    }

    eventCount++;
    const tEv = Math.min(bevelW, Math.max(tNow, bestT));
    const uEv = Math.max(0, Math.min(1, tEv / bevelW));
    tNow = tEv;

    if (bestKind === 'edge' && bestNodeU) {
      const rCount = ringSizes[bestRingIdx];
      const u = bestNodeU;
      const v = u.next;

      if (rCount <= 3) {
        const w = v.next;
        const qx = 0.5 * (nodePosX(u, tEv) + nodePosX(v, tEv));
        const qy = 0.5 * (nodePosY(u, tEv) + nodePosY(v, tEv));
        const pwx = nodePosX(w, tEv);
        const pwy = nodePosY(w, tEv);
        const eUV = u.outEdge;
        const eVW = v.outEdge;
        const eWU = w.outEdge;

        const samePoint = Math.hypot(qx - pwx, qy - pwy) <= 1e-3;
        const qnx = samePoint
          ? (eUV.outNx + eVW.outNx + eWU.outNx) / 3
          : 0.5 * (eVW.outNx + eWU.outNx);
        const qny = samePoint
          ? (eUV.outNy + eVW.outNy + eWU.outNy) / 3
          : 0.5 * (eVW.outNy + eWU.outNy);

        const qVert: FacetVertex = { x: qx, y: qy, nx: qnx, ny: qny, u: uEv };
        const wVert: FacetVertex = samePoint
          ? qVert
          : { x: pwx, y: pwy, nx: w.gradNx, ny: w.gradNy, u: uEv };

        pushChainVertex(eUV.leftChain, qVert);
        pushChainVertex(eUV.rightChain, qVert);
        eUV.closed = true;

        pushChainVertex(eVW.leftChain, qVert);
        pushChainVertex(eVW.rightChain, wVert);
        eVW.closed = true;

        pushChainVertex(eWU.leftChain, wVert);
        pushChainVertex(eWU.rightChain, qVert);
        eWU.closed = true;

        killRing([u, v, w]);
        rings.splice(bestRingIdx, 1);
        ringSizes.splice(bestRingIdx, 1);
        continue;
      }

      // Expand to contiguous simultaneously-collapsing chain at tEv
      let uStart = u;
      let vEnd = v;
      let collapsedCount = 1;
      const maxCollapsible = rCount - 3;

      while (collapsedCount < maxCollapsible) {
        const prev = uStart.prev;
        const pe = prev.outEdge;
        const px0 = nodePosX(prev, tEv);
        const py0 = nodePosY(prev, tEv);
        const ux0 = nodePosX(uStart, tEv);
        const uy0 = nodePosY(uStart, tEv);
        const lenPrev = (ux0 - px0) * pe.tx + (uy0 - py0) * pe.ty;
        if (lenPrev <= 1e-3 && Math.hypot(ux0 - px0, uy0 - py0) <= 1e-2) {
          uStart = prev;
          collapsedCount++;
        } else {
          break;
        }
      }
      while (collapsedCount < maxCollapsible) {
        const next = vEnd.next;
        const ne = vEnd.outEdge;
        const vx0 = nodePosX(vEnd, tEv);
        const vy0 = nodePosY(vEnd, tEv);
        const nx0 = nodePosX(next, tEv);
        const ny0 = nodePosY(next, tEv);
        const lenNext = (nx0 - vx0) * ne.tx + (ny0 - vy0) * ne.ty;
        if (lenNext <= 1e-3 && Math.hypot(nx0 - vx0, ny0 - vy0) <= 1e-2) {
          vEnd = next;
          collapsedCount++;
        } else {
          break;
        }
      }

      const prevNode = uStart.prev;
      const nextNode = vEnd.next;
      const ePrev = uStart.inEdge;
      const eNext = vEnd.outEdge;

      let sumQx = 0;
      let sumQy = 0;
      let chainNodesCount = 0;
      for (let curr = uStart; ; curr = curr.next) {
        sumQx += nodePosX(curr, tEv);
        sumQy += nodePosY(curr, tEv);
        chainNodesCount++;
        if (curr === vEnd) break;
      }
      const qx = sumQx / chainNodesCount;
      const qy = sumQy / chainNodesCount;

      const qNode: WaveNode = {
        x: qx,
        y: qy,
        refT: tEv,
        vx: 0,
        vy: 0,
        gradNx: eNext.outNx,
        gradNy: eNext.outNy,
        isReflex: false,
        prev: prevNode,
        next: nextNode,
        inEdge: ePrev,
        outEdge: eNext,
        alive: true,
      };
      computeNodeKinematics(qNode, ePrev, eNext);

      const qVert: FacetVertex = {
        x: qx,
        y: qy,
        nx: qNode.gradNx,
        ny: qNode.gradNy,
        u: uEv,
      };

      for (let curr = uStart; curr !== vEnd; curr = curr.next) {
        const ce = curr.outEdge;
        pushChainVertex(ce.leftChain, qVert);
        pushChainVertex(ce.rightChain, qVert);
        ce.closed = true;
        ce.alive = false;
        ce.collapseT = Infinity;
      }

      pushChainVertex(ePrev.rightChain, qVert);
      pushChainVertex(eNext.leftChain, qVert);

      for (let curr = uStart; ; curr = curr.next) {
        curr.alive = false;
        if (curr === vEnd) break;
      }
      prevNode.next = qNode;
      nextNode.prev = qNode;
      eNext.startNode = qNode;

      // Update cached collapse times ONLY for the two adjacent edges whose endpoints changed
      updateEdgeCollapseT(ePrev, tEv, bevelW);
      updateEdgeCollapseT(eNext, tEv, bevelW);

      rings[bestRingIdx] = qNode;
      ringSizes[bestRingIdx] = rCount - collapsedCount;
      if (qNode.isReflex) {
        registerReflexAgainstRing(qNode, qNode, tEv);
      }
    } else if (bestKind === 'split' && bestNodeU && bestSplitTargetStart) {
      splitOccurred = true;
      const rv = bestNodeU;
      const a = bestSplitTargetStart;
      const b = a.next;
      const eTarget = a.outEdge;
      const eIn = rv.inEdge;
      const eOut = rv.outEdge;

      const qx = nodePosX(rv, tEv);
      const qy = nodePosY(rv, tEv);
      const pax = nodePosX(a, tEv);
      const pay = nodePosY(a, tEv);
      const pbx = nodePosX(b, tEv);
      const pby = nodePosY(b, tEv);
      const hitAtA = Math.hypot(qx - pax, qy - pay) <= 1e-4;
      const hitAtB = Math.hypot(qx - pbx, qy - pby) <= 1e-4;

      const splitQnx = 0.5 * (rv.gradNx + eTarget.outNx);
      const splitQny = 0.5 * (rv.gradNy + eTarget.outNy);
      const qVert: FacetVertex = { x: qx, y: qy, nx: splitQnx, ny: splitQny, u: uEv };
      const aVert: FacetVertex = hitAtA
        ? qVert
        : { x: pax, y: pay, nx: a.gradNx, ny: a.gradNy, u: uEv };
      const bVert: FacetVertex = hitAtB
        ? qVert
        : { x: pbx, y: pby, nx: b.gradNx, ny: b.gradNy, u: uEv };

      pushChainVertex(eTarget.leftChain, aVert);
      pushChainVertex(eTarget.rightChain, bVert);
      if (!hitAtA && !hitAtB) {
        eTarget.topMid = qVert;
      }
      eTarget.closed = true;
      eTarget.alive = false;
      eTarget.collapseT = Infinity;

      pushChainVertex(eIn.rightChain, qVert);
      pushChainVertex(eOut.leftChain, qVert);

      let spawnedLeft: WaveEdge | null = null;
      let spawnedRight: WaveEdge | null = null;

      // Ring 1: ... -> rv.prev -> q1 -> (b or b.next) -> ...
      let q1: WaveNode;
      {
        let nextNode1: WaveNode;
        let outEdge1: WaveEdge;
        if (hitAtB) {
          pushChainVertex(b.outEdge.leftChain, qVert);
          nextNode1 = b.next;
          outEdge1 = b.outEdge;
          b.alive = false;
        } else {
          const eRight = makeEdge(nextEdgeId++, eTarget.ax, eTarget.ay, eTarget.nx, eTarget.ny);
          eRight.leftChain.push(qVert);
          eRight.rightChain.push(bVert);
          allEdges.push(eRight);
          spawnedRight = eRight;
          nextNode1 = b;
          outEdge1 = eRight;
        }

        q1 = {
          x: qx,
          y: qy,
          refT: tEv,
          vx: 0,
          vy: 0,
          gradNx: outEdge1.outNx,
          gradNy: outEdge1.outNy,
          isReflex: false,
          prev: rv.prev,
          next: nextNode1,
          inEdge: eIn,
          outEdge: outEdge1,
          alive: true,
        };
        computeNodeKinematics(q1, eIn, outEdge1);

        rv.prev.next = q1;
        outEdge1.startNode = q1;
        nextNode1.inEdge = outEdge1;
        nextNode1.prev = q1;
        updateEdgeCollapseT(eIn, tEv, bevelW);
        updateEdgeCollapseT(outEdge1, tEv, bevelW);
      }

      // Ring 2: ... -> (a.prev or a) -> q2 -> rv.next -> ...
      let q2: WaveNode;
      {
        let prevNode2: WaveNode;
        let inEdge2: WaveEdge;
        if (hitAtA) {
          pushChainVertex(a.inEdge.rightChain, qVert);
          prevNode2 = a.prev;
          inEdge2 = a.inEdge;
          a.alive = false;
        } else {
          const eLeft = makeEdge(nextEdgeId++, eTarget.ax, eTarget.ay, eTarget.nx, eTarget.ny);
          eLeft.leftChain.push(aVert);
          eLeft.rightChain.push(qVert);
          eLeft.startNode = a;
          allEdges.push(eLeft);
          spawnedLeft = eLeft;
          prevNode2 = a;
          inEdge2 = eLeft;
        }

        q2 = {
          x: qx,
          y: qy,
          refT: tEv,
          vx: 0,
          vy: 0,
          gradNx: eOut.outNx,
          gradNy: eOut.outNy,
          isReflex: false,
          prev: prevNode2,
          next: rv.next,
          inEdge: inEdge2,
          outEdge: eOut,
          alive: true,
        };
        computeNodeKinematics(q2, inEdge2, eOut);

        prevNode2.outEdge = inEdge2;
        prevNode2.next = q2;
        eOut.startNode = q2;
        rv.next.prev = q2;
        updateEdgeCollapseT(inEdge2, tEv, bevelW);
        updateEdgeCollapseT(eOut, tEv, bevelW);
      }

      rv.alive = false;
      rings.splice(bestRingIdx, 1, q1, q2);
      ringSizes.splice(bestRingIdx, 1, ringCount(q1), ringCount(q2));

      // Forward existing split candidates referencing eTarget to its split children,
      // and register q1/q2 if either became reflex
      if (spawnedLeft || spawnedRight) {
        const prevLen = splitCandidates.length;
        for (let c = splitCursor; c < prevLen; c++) {
          const cand = splitCandidates[c];
          if (cand.edge === eTarget && cand.rv.alive && cand.rv !== rv) {
            if (spawnedLeft) {
              splitCandidates.push({ rv: cand.rv, edge: spawnedLeft, tHit: cand.tHit });
              splitDirty = true;
            }
            if (spawnedRight) {
              splitCandidates.push({ rv: cand.rv, edge: spawnedRight, tHit: cand.tHit });
              splitDirty = true;
            }
          }
        }
      }
      if (q1.isReflex) registerReflexAgainstRing(q1, q1, tEv);
      if (q2.isReflex) registerReflexAgainstRing(q2, q2, tEv);
    }
  }

  for (let r = 0; r < rings.length; r++) {
    const head = rings[r];
    if (head.alive) {
      closeAndKillRing(collectRingNodes(head), tNow, bevelW);
    }
  }

  // Triangulate every closed facet into the final vertex buffer
  const out: number[] = [];
  const pushVertex = (v: FacetVertex) => {
    const refDot = v.nx * -0.7071 + v.ny * -0.7071;
    const alphaScale = refDot >= 0 ? HIGHLIGHT_SCALE : SHADOW_SCALE;
    out.push(v.x, v.y, v.nx, v.ny, alphaScale, v.u);
  };
  const emitTriangle = (a: FacetVertex, b: FacetVertex, c: FacetVertex) => {
    const ax = Math.fround(a.x);
    const ay = Math.fround(a.y);
    const bx = Math.fround(b.x);
    const by = Math.fround(b.y);
    const cx = Math.fround(c.x);
    const cy = Math.fround(c.y);
    const cross = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (cross <= 1e-5) return;
    pushVertex(a);
    pushVertex(b);
    pushVertex(c);
  };

  for (let i = 0; i < allEdges.length; i++) {
    const e = allEdges[i];
    if (e.closed) {
      triangulateFacet(e, emitTriangle);
    }
  }

  return {
    vertices: new Float32Array(out),
    vertexCount: out.length / 6,
  };
}
