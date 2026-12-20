import {
  ForegroundSegmentOptions,
  ForegroundSegmentResult,
  rgbToLab,
} from './ForegroundSegmenter';

interface GmmComponent {
  meanL: number;
  meanA: number;
  meanB: number;
  varL: number;
  varA: number;
  varB: number;
  logWeight: number;
  invDetHalfLog: number;
}

const SURE_BG = 0;
const PROB_BG = 1;
const PROB_FG = 2;
const SURE_FG = 3;

function downsampleRgba(
  rgba: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  maxDim: number
): { rgba: Uint8ClampedArray; width: number; height: number } {
  const longest = Math.max(srcW, srcH);
  if (longest <= maxDim) {
    return { rgba, width: srcW, height: srcH };
  }
  const scale = maxDim / longest;
  const dstW = Math.max(4, Math.round(srcW * scale));
  const dstH = Math.max(4, Math.round(srcH * scale));
  const out = new Uint8ClampedArray(dstW * dstH * 4);

  const rx = srcW / dstW;
  const ry = srcH / dstH;

  for (let y = 0; y < dstH; y++) {
    const sy0 = Math.floor(y * ry);
    const sy1 = Math.min(srcH, Math.max(sy0 + 1, Math.ceil((y + 1) * ry)));
    for (let x = 0; x < dstW; x++) {
      const sx0 = Math.floor(x * rx);
      const sx1 = Math.min(srcW, Math.max(sx0 + 1, Math.ceil((x + 1) * rx)));
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let sa = 0;
      let cnt = 0;
      for (let sy = sy0; sy < sy1; sy++) {
        for (let sx = sx0; sx < sx1; sx++) {
          const o = (sy * srcW + sx) * 4;
          sr += rgba[o];
          sg += rgba[o + 1];
          sb += rgba[o + 2];
          sa += rgba[o + 3];
          cnt++;
        }
      }
      const inv = 1 / Math.max(1, cnt);
      const d = (y * dstW + x) * 4;
      out[d] = Math.round(sr * inv);
      out[d + 1] = Math.round(sg * inv);
      out[d + 2] = Math.round(sb * inv);
      out[d + 3] = Math.round(sa * inv);
    }
  }
  return { rgba: out, width: dstW, height: dstH };
}

function fitDiagonalGmm(
  L: Float32Array,
  A: Float32Array,
  B: Float32Array,
  indices: number[],
  kMax = 5
): GmmComponent[] {
  const m = indices.length;
  if (m === 0) {
    return [
      {
        meanL: 50,
        meanA: 0,
        meanB: 0,
        varL: 400,
        varA: 400,
        varB: 400,
        logWeight: 0,
        invDetHalfLog: 0.5 * Math.log(400 * 400 * 400),
      },
    ];
  }

  // Subsample if very large for fast k-means fitting
  const step = Math.max(1, Math.floor(m / 2000));
  const samples: number[] = [];
  for (let i = 0; i < m; i += step) {
    samples.push(indices[i]);
  }
  const ns = samples.length;
  const k = Math.min(kMax, ns);

  // Farthest-point initialization
  const centers: [number, number, number][] = [];
  const first = samples[0];
  centers.push([L[first], A[first], B[first]]);
  const minD2 = new Float64Array(ns).fill(Infinity);

  for (let c = 1; c < k; c++) {
    const prev = centers[c - 1];
    let bestIdx = 0;
    let bestD2 = -1;
    for (let i = 0; i < ns; i++) {
      const idx = samples[i];
      const dl = L[idx] - prev[0];
      const da = A[idx] - prev[1];
      const db = B[idx] - prev[2];
      const d2 = dl * dl + da * da + db * db;
      if (d2 < minD2[i]) minD2[i] = d2;
      if (minD2[i] > bestD2) {
        bestD2 = minD2[i];
        bestIdx = i;
      }
    }
    if (bestD2 < 16) break;
    const chosen = samples[bestIdx];
    centers.push([L[chosen], A[chosen], B[chosen]]);
  }

  const nc = centers.length;
  const assign = new Int32Array(ns);
  const sumL = new Float64Array(nc);
  const sumA = new Float64Array(nc);
  const sumB = new Float64Array(nc);
  const cnt = new Int32Array(nc);

  // 4 k-means iterations
  for (let iter = 0; iter < 4; iter++) {
    sumL.fill(0);
    sumA.fill(0);
    sumB.fill(0);
    cnt.fill(0);
    for (let i = 0; i < ns; i++) {
      const idx = samples[i];
      const li = L[idx];
      const ai = A[idx];
      const bi = B[idx];
      let bestC = 0;
      let bestD = Infinity;
      for (let c = 0; c < nc; c++) {
        const ctr = centers[c];
        const dl = li - ctr[0];
        const da = ai - ctr[1];
        const db = bi - ctr[2];
        const d = dl * dl + da * da + db * db;
        if (d < bestD) {
          bestD = d;
          bestC = c;
        }
      }
      assign[i] = bestC;
      sumL[bestC] += li;
      sumA[bestC] += ai;
      sumB[bestC] += bi;
      cnt[bestC]++;
    }
    for (let c = 0; c < nc; c++) {
      if (cnt[c] > 0) {
        centers[c][0] = sumL[c] / cnt[c];
        centers[c][1] = sumA[c] / cnt[c];
        centers[c][2] = sumB[c] / cnt[c];
      }
    }
  }

  // Compute diagonal variances
  const varSumL = new Float64Array(nc);
  const varSumA = new Float64Array(nc);
  const varSumB = new Float64Array(nc);
  for (let i = 0; i < ns; i++) {
    const c = assign[i];
    const idx = samples[i];
    const dl = L[idx] - centers[c][0];
    const da = A[idx] - centers[c][1];
    const db = B[idx] - centers[c][2];
    varSumL[c] += dl * dl;
    varSumA[c] += da * da;
    varSumB[c] += db * db;
  }

  const components: GmmComponent[] = [];
  for (let c = 0; c < nc; c++) {
    if (cnt[c] === 0) continue;
    const invN = 1 / cnt[c];
    const varL = Math.max(9.0, varSumL[c] * invN);
    const varA = Math.max(9.0, varSumA[c] * invN);
    const varB = Math.max(9.0, varSumB[c] * invN);
    const weight = cnt[c] / ns;
    components.push({
      meanL: centers[c][0],
      meanA: centers[c][1],
      meanB: centers[c][2],
      varL,
      varA,
      varB,
      logWeight: Math.log(Math.max(1e-6, weight)),
      invDetHalfLog: 0.5 * Math.log(varL * varA * varB),
    });
  }
  return components;
}

function gmmNegLogLikelihood(
  gmm: readonly GmmComponent[],
  l: number,
  a: number,
  b: number
): number {
  let best = Infinity;
  for (let c = 0; c < gmm.length; c++) {
    const comp = gmm[c];
    const dl = l - comp.meanL;
    const da = a - comp.meanA;
    const db = b - comp.meanB;
    const mahalanobis =
      (dl * dl) / comp.varL + (da * da) / comp.varA + (db * db) / comp.varB;
    const nll = -comp.logWeight + comp.invDetHalfLog + 0.5 * mahalanobis;
    if (nll < best) best = nll;
  }
  return best;
}

/**
 * Dinic max-flow solver backed by flat typed arrays for low-overhead graph cuts.
 */
class DinicGraph {
  private readonly head: Int32Array;
  private readonly to: Int32Array;
  private readonly next: Int32Array;
  private readonly cap: Float32Array;
  private readonly level: Int32Array;
  private readonly iter: Int32Array;
  private readonly queue: Int32Array;
  private readonly dfsNode: Int32Array;
  private readonly dfsEdge: Int32Array;
  private readonly dfsFlow: Float32Array;
  private edgeCount = 0;

  constructor(private readonly numNodes: number, maxDirectedEdges: number) {
    this.head = new Int32Array(numNodes).fill(-1);
    this.to = new Int32Array(maxDirectedEdges);
    this.next = new Int32Array(maxDirectedEdges);
    this.cap = new Float32Array(maxDirectedEdges);
    this.level = new Int32Array(numNodes);
    this.iter = new Int32Array(numNodes);
    this.queue = new Int32Array(numNodes);
    this.dfsNode = new Int32Array(numNodes);
    this.dfsEdge = new Int32Array(numNodes);
    this.dfsFlow = new Float32Array(numNodes);
  }

  addDirectedEdge(u: number, v: number, c: number): void {
    const e1 = this.edgeCount++;
    this.to[e1] = v;
    this.cap[e1] = c;
    this.next[e1] = this.head[u];
    this.head[u] = e1;

    const e2 = this.edgeCount++;
    this.to[e2] = u;
    this.cap[e2] = 0;
    this.next[e2] = this.head[v];
    this.head[v] = e2;
  }

  addUndirectedEdge(u: number, v: number, c: number): void {
    const e1 = this.edgeCount++;
    this.to[e1] = v;
    this.cap[e1] = c;
    this.next[e1] = this.head[u];
    this.head[u] = e1;

    const e2 = this.edgeCount++;
    this.to[e2] = u;
    this.cap[e2] = c;
    this.next[e2] = this.head[v];
    this.head[v] = e2;
  }

  private bfs(source: number, sink: number): boolean {
    this.level.fill(-1);
    this.level[source] = 0;
    let qh = 0;
    let qt = 0;
    this.queue[qt++] = source;

    while (qh < qt) {
      const u = this.queue[qh++];
      if (this.level[sink] >= 0 && this.level[u] >= this.level[sink]) continue;
      const nextLvl = this.level[u] + 1;
      for (let e = this.head[u]; e !== -1; e = this.next[e]) {
        if (this.cap[e] > 1e-4) {
          const v = this.to[e];
          if (this.level[v] < 0) {
            this.level[v] = nextLvl;
            if (v !== sink) {
              this.queue[qt++] = v;
            }
          }
        }
      }
    }
    return this.level[sink] >= 0;
  }

  /**
   * Iterative Dinic DFS to avoid call-stack overflow on 25k-node pixel grids.
   */
  private pushBlockingFlow(source: number, sink: number): number {
    let totalPushed = 0;
    let safety = 0;
    const maxSteps = this.numNodes * 8;

    while (safety++ < maxSteps) {
      let sp = 0;
      this.dfsNode[0] = source;
      this.dfsFlow[0] = 1e9;
      this.dfsEdge[0] = this.iter[source];

      let reachedSink = false;
      while (sp >= 0) {
        const u = this.dfsNode[sp];
        if (u === sink) {
          reachedSink = true;
          break;
        }
        let e = this.iter[u];
        let advanced = false;
        while (e !== -1) {
          const v = this.to[e];
          const c = this.cap[e];
          if (c > 1e-4 && this.level[v] === this.level[u] + 1) {
            this.iter[u] = e;
            this.dfsEdge[sp] = e;
            sp++;
            this.dfsNode[sp] = v;
            this.dfsFlow[sp] = Math.min(this.dfsFlow[sp - 1], c);
            advanced = true;
            break;
          }
          e = this.next[e];
          this.iter[u] = e;
        }
        if (!advanced) {
          this.level[u] = -1;
          sp--;
          if (sp >= 0) {
            this.iter[this.dfsNode[sp]] = this.next[this.iter[this.dfsNode[sp]]];
          }
        }
      }

      if (!reachedSink) break;

      const pushed = this.dfsFlow[sp];
      totalPushed += pushed;
      for (let i = 0; i < sp; i++) {
        const e = this.dfsEdge[i];
        this.cap[e] -= pushed;
        this.cap[e ^ 1] += pushed;
        if (this.cap[e] <= 1e-4) {
          this.iter[this.dfsNode[i]] = this.next[e];
        }
      }
    }

    return totalPushed;
  }

  solveMinCut(source: number, sink: number): Uint8Array {
    let phases = 0;
    while (phases++ < 256 && this.bfs(source, sink)) {
      this.iter.set(this.head);
      const pushed = this.pushBlockingFlow(source, sink);
      if (pushed <= 1e-4) break;
    }

    const inSourceSet = new Uint8Array(this.numNodes);
    let qh = 0;
    let qt = 0;
    inSourceSet[source] = 1;
    this.queue[qt++] = source;
    while (qh < qt) {
      const u = this.queue[qh++];
      for (let e = this.head[u]; e !== -1; e = this.next[e]) {
        if (this.cap[e] > 1e-4) {
          const v = this.to[e];
          if (!inSourceSet[v]) {
            inSourceSet[v] = 1;
            this.queue[qt++] = v;
          }
        }
      }
    }
    return inSourceSet;
  }
}

function applySeedDisks(
  mask: Uint8Array,
  L: Float32Array,
  A: Float32Array,
  B: Float32Array,
  isTransparent: Uint8Array,
  w: number,
  h: number,
  seeds: readonly { x: number; y: number; kind: 'fg' | 'bg' }[],
  fgVal: number,
  bgVal: number
): void {
  const r = Math.max(2, Math.round(Math.min(w, h) * 0.04));
  const r2 = r * r;
  for (const seed of seeds) {
    const sx = Math.max(0, Math.min(w - 1, Math.round(seed.x * (w - 1))));
    const sy = Math.max(0, Math.min(h - 1, Math.round(seed.y * (h - 1))));
    const sIdx = sy * w + sx;
    if (isTransparent[sIdx]) continue;
    const sL = L[sIdx];
    const sA = A[sIdx];
    const sB = B[sIdx];
    const colorTol = seed.kind === 'fg' ? 20 : 24;
    const val = seed.kind === 'fg' ? fgVal : bgVal;

    for (let dy = -r; dy <= r; dy++) {
      const y = sy + dy;
      if (y < 0 || y >= h) continue;
      for (let dx = -r; dx <= r; dx++) {
        const d2 = dx * dx + dy * dy;
        if (d2 > r2) continue;
        const x = sx + dx;
        if (x < 0 || x >= w) continue;
        const idx = y * w + x;
        if (isTransparent[idx]) continue;
        if (d2 <= 2) {
          mask[idx] = val;
        } else {
          const dColor = Math.hypot(L[idx] - sL, A[idx] - sA, B[idx] - sB);
          if (dColor <= colorTol) {
            mask[idx] = val;
          }
        }
      }
    }
  }
}

/**
 * Segments the foreground subject using an iterative GrabCut (CIE-Lab GMM + Dinic Graph-Cut)
 * algorithm with optional foreground/background user seeds.
 */
export function segmentForegroundGrabCut(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  options?: ForegroundSegmentOptions
): ForegroundSegmentResult {
  const nFull = width * height;
  const outRgba = new Uint8ClampedArray(rgba);
  if (width < 4 || height < 4) {
    return { rgba: outRgba, width, height, foregroundRatio: 1 };
  }

  const tolerance = Math.max(0.05, Math.min(0.95, options?.tolerance ?? 0.45));
  const seeds = options?.seeds ?? [];

  // 1. Downsample to <= 160 px on the longest side for fast graph-cut
  const sampled = downsampleRgba(rgba, width, height, 160);
  const gw = sampled.width;
  const gh = sampled.height;
  const gn = gw * gh;

  const L = new Float32Array(gn);
  const A = new Float32Array(gn);
  const B = new Float32Array(gn);
  const isTransparent = new Uint8Array(gn);
  let transparentCount = 0;

  for (let i = 0; i < gn; i++) {
    const o = i * 4;
    if (sampled.rgba[o + 3] < 128) {
      isTransparent[i] = 1;
      transparentCount++;
    }
    const [l, a, b] = rgbToLab(sampled.rgba[o], sampled.rgba[o + 1], sampled.rgba[o + 2]);
    L[i] = l;
    A[i] = a;
    B[i] = b;
  }
  const hasExistingTransparency = transparentCount / gn >= 0.03;

  // 2. Initial trimap
  const trimap = new Uint8Array(gn);
  if (hasExistingTransparency) {
    for (let i = 0; i < gn; i++) {
      trimap[i] = isTransparent[i] ? SURE_BG : PROB_FG;
    }
  } else {
    const cx = (gw - 1) * 0.5;
    const cy = (gh - 1) * 0.5;
    const rx = Math.max(1, gw * 0.42);
    const ry = Math.max(1, gh * 0.42);
    const borderMarginX = Math.max(2, Math.round(gw * 0.06));
    const borderMarginY = Math.max(2, Math.round(gh * 0.06));

    for (let y = 0; y < gh; y++) {
      for (let x = 0; x < gw; x++) {
        const idx = y * gw + x;
        if (x < 2 || x >= gw - 2 || y < 2 || y >= gh - 2) {
          trimap[idx] = SURE_BG;
        } else if (
          x < borderMarginX ||
          x >= gw - borderMarginX ||
          y < borderMarginY ||
          y >= gh - borderMarginY
        ) {
          trimap[idx] = PROB_BG;
        } else {
          const ex = (x - cx) / rx;
          const ey = (y - cy) / ry;
          trimap[idx] = ex * ex + ey * ey <= 1 ? PROB_FG : PROB_BG;
        }
      }
    }
  }

  if (seeds.length > 0) {
    applySeedDisks(trimap, L, A, B, isTransparent, gw, gh, seeds, SURE_FG, SURE_BG);
  }

  // 3. Pairwise contrast weights (4-connected grid)
  let diffSum = 0;
  let edgePairCount = 0;
  for (let y = 0; y < gh; y++) {
    for (let x = 0; x < gw; x++) {
      const u = y * gw + x;
      if (x + 1 < gw) {
        const v = u + 1;
        const dl = L[u] - L[v];
        const da = A[u] - A[v];
        const db = B[u] - B[v];
        diffSum += dl * dl + da * da + db * db;
        edgePairCount++;
      }
      if (y + 1 < gh) {
        const v = u + gw;
        const dl = L[u] - L[v];
        const da = A[u] - A[v];
        const db = B[u] - B[v];
        diffSum += dl * dl + da * da + db * db;
        edgePairCount++;
      }
    }
  }
  const avgDiff2 = edgePairCount > 0 ? diffSum / edgePairCount : 1;
  const beta = 1 / (2 * Math.max(1, avgDiff2));
  const gamma = 28;

  const rightWeight = new Float32Array(gn);
  const downWeight = new Float32Array(gn);
  for (let y = 0; y < gh; y++) {
    for (let x = 0; x < gw; x++) {
      const u = y * gw + x;
      if (x + 1 < gw) {
        const v = u + 1;
        const dl = L[u] - L[v];
        const da = A[u] - A[v];
        const db = B[u] - B[v];
        rightWeight[u] = gamma * Math.exp(-beta * (dl * dl + da * da + db * db));
      }
      if (y + 1 < gh) {
        const v = u + gw;
        const dl = L[u] - L[v];
        const da = A[u] - A[v];
        const db = B[u] - B[v];
        downWeight[u] = gamma * Math.exp(-beta * (dl * dl + da * da + db * db));
      }
    }
  }

  // 4. Iterative GMM + Graph-Cut optimization
  const SOURCE = gn;
  const SINK = gn + 1;
  const numNodes = gn + 2;
  // Each pixel has at most 2 terminal edges + 2 undirected grid edges (4 directed) => 6 directed edges per pixel
  const maxDirectedEdges = gn * 8 + 16;
  const fgBias = (tolerance - 0.45) * 8.0;
  const INF_CAP = 1e6;

  let fgMaskLow = new Uint8Array(gn);
  for (let i = 0; i < gn; i++) {
    fgMaskLow[i] = trimap[i] === PROB_FG || trimap[i] === SURE_FG ? 1 : 0;
  }

  const iterations = 3;
  for (let iter = 0; iter < iterations; iter++) {
    const fgIndices: number[] = [];
    const bgIndices: number[] = [];
    for (let i = 0; i < gn; i++) {
      if (isTransparent[i]) continue;
      if (trimap[i] === SURE_FG || trimap[i] === PROB_FG) {
        fgIndices.push(i);
      } else {
        bgIndices.push(i);
      }
    }

    if (fgIndices.length === 0 || bgIndices.length === 0) {
      break;
    }

    const fgGmm = fitDiagonalGmm(L, A, B, fgIndices, 5);
    const bgGmm = fitDiagonalGmm(L, A, B, bgIndices, 5);

    const graph = new DinicGraph(numNodes, maxDirectedEdges);
    for (let i = 0; i < gn; i++) {
      const t = trimap[i];
      if (t === SURE_FG) {
        graph.addDirectedEdge(SOURCE, i, INF_CAP);
      } else if (t === SURE_BG) {
        graph.addDirectedEdge(i, SINK, INF_CAP);
      } else {
        const fgCost = gmmNegLogLikelihood(fgGmm, L[i], A[i], B[i]);
        const bgCost = gmmNegLogLikelihood(bgGmm, L[i], A[i], B[i]);
        const capSource = Math.max(0, bgCost + Math.max(0, fgBias));
        const capSink = Math.max(0, fgCost + Math.max(0, -fgBias));
        if (capSource > 0) graph.addDirectedEdge(SOURCE, i, capSource);
        if (capSink > 0) graph.addDirectedEdge(i, SINK, capSink);
      }
    }

    for (let y = 0; y < gh; y++) {
      for (let x = 0; x < gw; x++) {
        const u = y * gw + x;
        if (x + 1 < gw && rightWeight[u] > 1e-4) {
          graph.addUndirectedEdge(u, u + 1, rightWeight[u]);
        }
        if (y + 1 < gh && downWeight[u] > 1e-4) {
          graph.addUndirectedEdge(u, u + gw, downWeight[u]);
        }
      }
    }

    const inSource = graph.solveMinCut(SOURCE, SINK);
    for (let i = 0; i < gn; i++) {
      const isFg = trimap[i] === SURE_FG || (trimap[i] !== SURE_BG && inSource[i] === 1);
      fgMaskLow[i] = isFg ? 1 : 0;
      if (trimap[i] !== SURE_FG && trimap[i] !== SURE_BG) {
        trimap[i] = isFg ? PROB_FG : PROB_BG;
      }
    }
  }

  // 5. Upsample mask to full resolution and enforce hard transparency / user seed disks
  const fullMask = new Uint8Array(nFull);
  if (gw === width && gh === height) {
    fullMask.set(fgMaskLow);
  } else {
    for (let y = 0; y < height; y++) {
      const gy = (y / Math.max(1, height - 1)) * (gh - 1);
      const y0 = Math.floor(gy);
      const y1 = Math.min(gh - 1, y0 + 1);
      const fy = gy - y0;
      for (let x = 0; x < width; x++) {
        const gx = (x / Math.max(1, width - 1)) * (gw - 1);
        const x0 = Math.floor(gx);
        const x1 = Math.min(gw - 1, x0 + 1);
        const fx = gx - x0;

        const m00 = fgMaskLow[y0 * gw + x0];
        const m10 = fgMaskLow[y0 * gw + x1];
        const m01 = fgMaskLow[y1 * gw + x0];
        const m11 = fgMaskLow[y1 * gw + x1];

        const top = m00 + (m10 - m00) * fx;
        const bot = m01 + (m11 - m01) * fx;
        const val = top + (bot - top) * fy;
        fullMask[y * width + x] = val >= 0.5 ? 1 : 0;
      }
    }
  }

  if (seeds.length > 0) {
    const fullL = new Float32Array(nFull);
    const fullA = new Float32Array(nFull);
    const fullB = new Float32Array(nFull);
    const fullTrans = new Uint8Array(nFull);
    for (let i = 0; i < nFull; i++) {
      const o = i * 4;
      if (rgba[o + 3] < 128) fullTrans[i] = 1;
      const [l, a, b] = rgbToLab(rgba[o], rgba[o + 1], rgba[o + 2]);
      fullL[i] = l;
      fullA[i] = a;
      fullB[i] = b;
    }
    applySeedDisks(fullMask, fullL, fullA, fullB, fullTrans, width, height, seeds, 1, 0);
  }

  let fgCount = 0;
  for (let i = 0; i < nFull; i++) {
    const isTransparentFull = rgba[i * 4 + 3] < 128;
    const isFg = !isTransparentFull && fullMask[i] === 1;
    if (isFg) {
      fgCount++;
      outRgba[i * 4 + 3] = 255;
    } else {
      outRgba[i * 4 + 3] = 0;
    }
  }

  return {
    rgba: outRgba,
    width,
    height,
    foregroundRatio: fgCount / nFull,
  };
}
