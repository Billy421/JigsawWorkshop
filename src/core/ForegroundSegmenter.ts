export type CutoutBgMode = 'original' | 'wood' | 'transparent';
export type CutoutMethod = 'mbd' | 'grabcut' | 'sam';

export interface SegmentationSeed {
  /** Normalized image coordinate in [0, 1] */
  x: number;
  /** Normalized image coordinate in [0, 1] */
  y: number;
  kind: 'bg' | 'fg';
}

export interface ForegroundSegmentOptions {
  /** Sensitivity in [0.05, 0.95]; higher = keeps more foreground, lower = more aggressive background removal. */
  tolerance?: number;
  seeds?: readonly SegmentationSeed[];
}

export interface ForegroundSegmentResult {
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
  foregroundRatio: number;
}

function srgbToLinear(c: number): number {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function labF(t: number): number {
  return t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116;
}

export function rgbToLab(r: number, g: number, b: number): [number, number, number] {
  const rl = srgbToLinear(r);
  const gl = srgbToLinear(g);
  const bl = srgbToLinear(b);

  const x = (0.4124564 * rl + 0.3575761 * gl + 0.1804375 * bl) / 0.95047;
  const y = 0.2126729 * rl + 0.7151522 * gl + 0.0721750 * bl;
  const z = (0.0193339 * rl + 0.1191920 * gl + 0.9503041 * bl) / 1.08883;

  const fx = labF(x);
  const fy = labF(y);
  const fz = labF(z);

  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

function averageLabPatch(
  L: Float32Array,
  A: Float32Array,
  B: Float32Array,
  isTransparent: Uint8Array,
  w: number,
  h: number,
  cx: number,
  cy: number
): [number, number, number] {
  let sumL = 0;
  let sumA = 0;
  let sumB = 0;
  let count = 0;
  for (let dy = -1; dy <= 1; dy++) {
    const y = cy + dy;
    if (y < 0 || y >= h) continue;
    for (let dx = -1; dx <= 1; dx++) {
      const x = cx + dx;
      if (x < 0 || x >= w) continue;
      const idx = y * w + x;
      if (isTransparent[idx]) continue;
      sumL += L[idx];
      sumA += A[idx];
      sumB += B[idx];
      count++;
    }
  }
  const inv = 1 / Math.max(1, count);
  return [sumL * inv, sumA * inv, sumB * inv];
}

function blurOpaqueLabChannel(
  src: Float32Array,
  isTransparent: Uint8Array,
  w: number,
  h: number
): Float32Array {
  const dst = new Float32Array(src.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      if (isTransparent[idx]) {
        dst[idx] = src[idx];
        continue;
      }
      let sum = 0;
      let cnt = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          if (nx < 0 || nx >= w) continue;
          const nIdx = ny * w + nx;
          if (!isTransparent[nIdx]) {
            sum += src[nIdx];
            cnt++;
          }
        }
      }
      dst[idx] = cnt > 0 ? sum / cnt : src[idx];
    }
  }
  return dst;
}

function clusterBackgroundPrototypes(
  samples: readonly [number, number, number][],
  maxClusters = 5
): [number, number, number][] {
  if (samples.length === 0) return [];
  const k = Math.min(maxClusters, samples.length);
  const centers: [number, number, number][] = [[...samples[0]]];

  // Farthest-point initialization
  const minDists = new Float64Array(samples.length).fill(Infinity);
  for (let c = 1; c < k; c++) {
    const last = centers[c - 1];
    let bestIdx = 0;
    let bestDist = -1;
    for (let i = 0; i < samples.length; i++) {
      const s = samples[i];
      const d = (s[0] - last[0]) ** 2 + (s[1] - last[1]) ** 2 + (s[2] - last[2]) ** 2;
      if (d < minDists[i]) minDists[i] = d;
      if (minDists[i] > bestDist) {
        bestDist = minDists[i];
        bestIdx = i;
      }
    }
    if (bestDist < 25) break;
    centers.push([...samples[bestIdx]]);
  }

  // 5 k-means iterations
  const sums = Array.from({ length: centers.length }, () => [0, 0, 0, 0]);
  const counts = new Int32Array(centers.length);
  for (let iter = 0; iter < 5; iter++) {
    for (const sum of sums) sum[0] = sum[1] = sum[2] = sum[3] = 0;
    counts.fill(0);
    for (const s of samples) {
      let bestC = 0;
      let bestD = Infinity;
      for (let c = 0; c < centers.length; c++) {
        const ctr = centers[c];
        const d = (s[0] - ctr[0]) ** 2 + (s[1] - ctr[1]) ** 2 + (s[2] - ctr[2]) ** 2;
        if (d < bestD) {
          bestD = d;
          bestC = c;
        }
      }
      sums[bestC][0] += s[0];
      sums[bestC][1] += s[1];
      sums[bestC][2] += s[2];
      sums[bestC][3]++;
      counts[bestC]++;
    }
    for (let c = 0; c < centers.length; c++) {
      const cnt = sums[c][3];
      if (cnt > 0) {
        centers[c][0] = sums[c][0] / cnt;
        centers[c][1] = sums[c][1] / cnt;
        centers[c][2] = sums[c][2] / cnt;
      }
    }
  }

  const total = samples.length;
  const dominant: [number, number, number][] = [];
  let maxIdx = 0;
  for (let c = 0; c < centers.length; c++) {
    if (counts[c] > counts[maxIdx]) maxIdx = c;
    if (counts[c] / total >= 0.12) {
      dominant.push(centers[c]);
    }
  }
  return dominant.length > 0 ? dominant : [centers[maxIdx]];
}

/**
 * Segments the foreground subject from an opaque RGBA image using CIE-Lab color space,
 * border background prototypes, edge-aware geodesic flooding, and optional user seeds.
 */
export function segmentForegroundFromRgba(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  options?: ForegroundSegmentOptions
): ForegroundSegmentResult {
  const n = width * height;
  const outRgba = new Uint8ClampedArray(rgba);
  if (width < 4 || height < 4) {
    return { rgba: outRgba, width, height, foregroundRatio: 1 };
  }

  const tolerance = Math.max(0.05, Math.min(0.95, options?.tolerance ?? 0.45));
  const seeds = options?.seeds ?? [];

  const rawL = new Float32Array(n);
  const rawA = new Float32Array(n);
  const rawB = new Float32Array(n);
  const isTransparent = new Uint8Array(n);
  let transparentCount = 0;
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    if (rgba[o + 3] < 128) {
      isTransparent[i] = 1;
      transparentCount++;
    }
    const [l, a, b] = rgbToLab(rgba[o], rgba[o + 1], rgba[o + 2]);
    rawL[i] = l;
    rawA[i] = a;
    rawB[i] = b;
  }
  const L = blurOpaqueLabChannel(rawL, isTransparent, width, height);
  const A = blurOpaqueLabChannel(rawA, isTransparent, width, height);
  const B = blurOpaqueLabChannel(rawB, isTransparent, width, height);
  const hasExistingTransparency = transparentCount / n >= 0.03;

  // 1. Collect seed prototypes and a small 3px exclusion core around fg seeds
  const fgCoreMask = new Uint8Array(n);
  const fgProtos: [number, number, number][] = [];
  const bgSeedProtos: [number, number, number][] = [];
  const parsedSeeds: {
    sx: number;
    sy: number;
    kind: 'fg' | 'bg';
    protos: [number, number, number][];
  }[] = [];

  for (const seed of seeds) {
    const sx = Math.max(0, Math.min(width - 1, Math.round(seed.x * (width - 1))));
    const sy = Math.max(0, Math.min(height - 1, Math.round(seed.y * (height - 1))));
    if (seed.kind === 'fg') {
      const avg = averageLabPatch(L, A, B, isTransparent, width, height, sx, sy);
      fgProtos.push(avg);
      parsedSeeds.push({ sx, sy, kind: 'fg', protos: [avg] });
      for (let dy = -3; dy <= 3; dy++) {
        const y = sy + dy;
        if (y < 0 || y >= height) continue;
        for (let dx = -3; dx <= 3; dx++) {
          if (dx * dx + dy * dy > 9) continue;
          const x = sx + dx;
          if (x < 0 || x >= width) continue;
          fgCoreMask[y * width + x] = 1;
        }
      }
    } else {
      const avg = averageLabPatch(L, A, B, isTransparent, width, height, sx, sy);
      const localProtos: [number, number, number][] = [avg];
      bgSeedProtos.push(avg);
      let minL = Infinity;
      let maxL = -Infinity;
      let darkLab: [number, number, number] | null = null;
      let brightLab: [number, number, number] | null = null;
      for (let dy = -2; dy <= 2; dy++) {
        const y = sy + dy;
        if (y < 0 || y >= height) continue;
        for (let dx = -2; dx <= 2; dx++) {
          const x = sx + dx;
          if (x < 0 || x >= width) continue;
          const idx = y * width + x;
          if (isTransparent[idx]) continue;
          const l = L[idx];
          if (l < minL) {
            minL = l;
            darkLab = [l, A[idx], B[idx]];
          }
          if (l > maxL) {
            maxL = l;
            brightLab = [l, A[idx], B[idx]];
          }
        }
      }
      if (darkLab && Math.hypot(darkLab[0] - avg[0], darkLab[1] - avg[1], darkLab[2] - avg[2]) > 8) {
        bgSeedProtos.push(darkLab);
        localProtos.push(darkLab);
      }
      if (brightLab && Math.hypot(brightLab[0] - avg[0], brightLab[1] - avg[1], brightLab[2] - avg[2]) > 8) {
        bgSeedProtos.push(brightLab);
        localProtos.push(brightLab);
      }
      parsedSeeds.push({ sx, sy, kind: 'bg', protos: localProtos });
    }
  }

  // 2. Border background samples (excluding fgCoreMask and already-transparent pixels)
  const borderSamples: [number, number, number][] = [];
  const stepX = Math.max(1, Math.floor(width / 80));
  const stepY = Math.max(1, Math.floor(height / 80));
  for (let x = 0; x < width; x += stepX) {
    if (!fgCoreMask[x] && !isTransparent[x]) borderSamples.push([L[x], A[x], B[x]]);
    const bot = (height - 1) * width + x;
    if (!fgCoreMask[bot] && !isTransparent[bot]) borderSamples.push([L[bot], A[bot], B[bot]]);
  }
  for (let y = 1; y < height - 1; y += stepY) {
    const left = y * width;
    if (!fgCoreMask[left] && !isTransparent[left]) borderSamples.push([L[left], A[left], B[left]]);
    const right = y * width + (width - 1);
    if (!fgCoreMask[right] && !isTransparent[right]) borderSamples.push([L[right], A[right], B[right]]);
  }

  const bgProtos: [number, number, number][] =
    borderSamples.length > 0 ? clusterBackgroundPrototypes(borderSamples, 5) : [];
  bgProtos.push(...bgSeedProtos);

  // 3. Distance to nearest background prototype
  const bgDist = new Float32Array(n);
  if (bgProtos.length > 0) {
    for (let i = 0; i < n; i++) {
      const li = L[i];
      const ai = A[i];
      const bi = B[i];
      let minD2 = Infinity;
      for (let p = 0; p < bgProtos.length; p++) {
        const pr = bgProtos[p];
        const d2 = (li - pr[0]) ** 2 + (ai - pr[1]) ** 2 + (bi - pr[2]) ** 2;
        if (d2 < minD2) minD2 = d2;
      }
      bgDist[i] = Math.sqrt(minD2);
    }
  }

  // 4. Color-aware local brush flood for fgProtected & bgForced (applied in stroke order)
  const fgProtected = new Uint8Array(n);
  const bgForced = new Uint8Array(n);
  const fgBrushRadius = Math.max(6, Math.round(Math.min(width, height) * 0.05));
  const bgBrushRadius = Math.max(5, Math.round(Math.min(width, height) * 0.04));
  const visitedBrush = new Uint8Array(n);
  const brushQueue: number[] = [];

  for (const ps of parsedSeeds) {
    const maxR = ps.kind === 'fg' ? fgBrushRadius : bgBrushRadius;
    const maxR2 = maxR * maxR;
    const colorTol = ps.kind === 'fg' ? 18 : 22;
    const startIdx = ps.sy * width + ps.sx;
    if (isTransparent[startIdx]) continue;

    brushQueue.length = 0;
    const touched: number[] = [];
    visitedBrush[startIdx] = 1;
    brushQueue.push(startIdx);
    touched.push(startIdx);

    let head = 0;
    while (head < brushQueue.length) {
      const u = brushQueue[head++];
      if (ps.kind === 'fg') {
        fgProtected[u] = 1;
        bgForced[u] = 0;
      } else {
        bgForced[u] = 1;
        fgProtected[u] = 0;
      }

      const ux = u % width;
      const uy = (u - ux) / width;
      const neighbors = [
        ux > 0 ? u - 1 : -1,
        ux + 1 < width ? u + 1 : -1,
        uy > 0 ? u - width : -1,
        uy + 1 < height ? u + width : -1,
      ];
      for (const v of neighbors) {
        if (v < 0 || visitedBrush[v] || isTransparent[v]) continue;
        const vx = v % width;
        const vy = (v - vx) / width;
        const dist2 = (vx - ps.sx) * (vx - ps.sx) + (vy - ps.sy) * (vy - ps.sy);
        if (dist2 > maxR2) continue;

        if (dist2 > 2) {
          let minD2 = Infinity;
          const lv = L[v];
          const av = A[v];
          const bv = B[v];
          for (const pr of ps.protos) {
            const d2 = (lv - pr[0]) ** 2 + (av - pr[1]) ** 2 + (bv - pr[2]) ** 2;
            if (d2 < minD2) minD2 = d2;
          }
          const dSeed = Math.sqrt(minD2);
          if (dSeed > colorTol) continue;
          if (ps.kind === 'fg' && bgProtos.length > 0 && dSeed >= bgDist[v] * 0.9) continue;
        }

        visitedBrush[v] = 1;
        brushQueue.push(v);
        touched.push(v);
      }
    }
    for (const idx of touched) visitedBrush[idx] = 0;
  }

  // Minimum-Barrier Distance (MBD) flooding using 512 quantized buckets (doubly-linked for safe decrease-key)
  const BUCKETS = 512;
  const cost = new Float32Array(n).fill(Infinity);
  const settled = new Uint8Array(n);
  const bucketHead = new Int32Array(BUCKETS).fill(-1);
  const nextInBucket = new Int32Array(n).fill(-1);
  const prevInBucket = new Int32Array(n).fill(-1);
  const inBucket = new Int16Array(n).fill(-1);
  let minBucket = BUCKETS;

  const unlinkPixel = (idx: number) => {
    const oldB = inBucket[idx];
    if (oldB < 0) return;
    const prev = prevInBucket[idx];
    const next = nextInBucket[idx];
    if (prev >= 0) nextInBucket[prev] = next;
    else bucketHead[oldB] = next;
    if (next >= 0) prevInBucket[next] = prev;
    prevInBucket[idx] = -1;
    nextInBucket[idx] = -1;
    inBucket[idx] = -1;
  };

  const pushPixel = (idx: number, c: number) => {
    if (c >= cost[idx]) return;
    cost[idx] = c;
    const b = Math.min(BUCKETS - 1, Math.max(0, Math.floor(c * 4)));
    if (inBucket[idx] === b) return;
    if (inBucket[idx] >= 0) unlinkPixel(idx);
    const head = bucketHead[b];
    nextInBucket[idx] = head;
    prevInBucket[idx] = -1;
    if (head >= 0) prevInBucket[head] = idx;
    bucketHead[b] = idx;
    inBucket[idx] = b;
    if (b < minBucket) minBucket = b;
  };

  if (hasExistingTransparency) {
    for (let i = 0; i < n; i++) {
      if (isTransparent[i] && !fgProtected[i]) {
        cost[i] = 0;
        settled[i] = 1;
      }
    }
  }

  const threshold = 4 + tolerance * 28;
  const borderSeedLimit = Math.max(14, threshold * 0.9);

  // Seed from opaque image borders that match dominant background prototypes
  if (borderSamples.length > 0) {
    for (let x = 0; x < width; x++) {
      if (!fgProtected[x] && !isTransparent[x] && bgDist[x] < borderSeedLimit) {
        pushPixel(x, bgDist[x]);
      }
      const bot = (height - 1) * width + x;
      if (!fgProtected[bot] && !isTransparent[bot] && bgDist[bot] < borderSeedLimit) {
        pushPixel(bot, bgDist[bot]);
      }
    }
    for (let y = 1; y < height - 1; y++) {
      const left = y * width;
      if (!fgProtected[left] && !isTransparent[left] && bgDist[left] < borderSeedLimit) {
        pushPixel(left, bgDist[left]);
      }
      const right = y * width + (width - 1);
      if (!fgProtected[right] && !isTransparent[right] && bgDist[right] < borderSeedLimit) {
        pushPixel(right, bgDist[right]);
      }
    }
  }

  // Seed from explicit bg brush points (bgForced)
  for (let i = 0; i < n; i++) {
    if (bgForced[i] && !fgProtected[i] && !isTransparent[i]) {
      pushPixel(i, 0);
    }
  }

  const maxCost = 128;
  const hasFgProtos = fgProtos.length > 0;
  const relaxNeighbor = (u: number, v: number) => {
    if (fgProtected[v] || settled[v] || isTransparent[v]) return;
    let barrier = bgDist[v];
    if (hasFgProtos) {
      const lv = L[v];
      const av = A[v];
      const bv = B[v];
      let minFg2 = Infinity;
      for (let f = 0; f < fgProtos.length; f++) {
        const fp = fgProtos[f];
        const d2 = (lv - fp[0]) ** 2 + (av - fp[1]) ** 2 + (bv - fp[2]) ** 2;
        if (d2 < minFg2) minFg2 = d2;
      }
      const fgDist = Math.sqrt(minFg2);
      if (fgDist < bgDist[v] * 0.85) {
        barrier = Math.max(barrier, bgDist[v] + (bgDist[v] - fgDist) * 1.2);
      }
    }
    const cand = Math.max(cost[u], barrier);
    if (cand < maxCost && cand < cost[v]) {
      pushPixel(v, cand);
    }
  };

  while (minBucket < BUCKETS) {
    const u = bucketHead[minBucket];
    if (u < 0) {
      minBucket++;
      continue;
    }
    const next = nextInBucket[u];
    bucketHead[minBucket] = next;
    if (next >= 0) prevInBucket[next] = -1;
    nextInBucket[u] = -1;
    prevInBucket[u] = -1;
    inBucket[u] = -1;
    if (settled[u]) continue;
    settled[u] = 1;

    const x = u % width;
    const y = (u - x) / width;
    if (x > 0) relaxNeighbor(u, u - 1);
    if (x + 1 < width) relaxNeighbor(u, u + 1);
    if (y > 0) relaxNeighbor(u, u - width);
    if (y + 1 < height) relaxNeighbor(u, u + width);
  }
  let fgCount = 0;
  for (let i = 0; i < n; i++) {
    const isFg = !isTransparent[i] && !bgForced[i] && (cost[i] > threshold || fgProtected[i] === 1);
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
    foregroundRatio: fgCount / n,
  };
}

/**
 * Produces a white RGBA mask buffer with a softly feathered alpha channel
 * suitable for `destination-in` compositing.
 */
export function featherAlphaMask(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  passes = 1
): Uint8ClampedArray {
  const n = width * height;
  let alpha = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    alpha[i] = rgba[i * 4 + 3];
  }

  for (let p = 0; p < passes; p++) {
    const next = new Float32Array(n);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        let sum = 0;
        let cnt = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= height) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx;
            if (nx < 0 || nx >= width) continue;
            sum += alpha[ny * width + nx];
            cnt++;
          }
        }
        next[y * width + x] = cnt > 0 ? sum / cnt : alpha[y * width + x];
      }
    }
    alpha = next;
  }

  const out = new Uint8ClampedArray(n * 4);
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    out[o] = 255;
    out[o + 1] = 255;
    out[o + 2] = 255;
    out[o + 3] = Math.max(0, Math.min(255, Math.round(alpha[i])));
  }
  return out;
}

/**
 * Fills a rectangle with a warm birch plywood tone and subtle grain lines.
 */
export function fillBirchWoodBackground(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number
): void {
  ctx.save();
  ctx.fillStyle = '#efe3cc';
  ctx.fillRect(x, y, w, h);

  ctx.strokeStyle = 'rgba(168, 134, 92, 0.08)';
  ctx.lineWidth = Math.max(1, Math.min(w, h) * 0.004);
  const step = Math.max(6, h * 0.035);
  for (let gy = y; gy <= y + h; gy += step) {
    ctx.beginPath();
    ctx.moveTo(x, gy);
    ctx.bezierCurveTo(
      x + w * 0.33,
      gy + Math.sin(gy * 0.13) * step * 0.35,
      x + w * 0.66,
      gy - Math.cos(gy * 0.11) * step * 0.35,
      x + w,
      gy
    );
    ctx.stroke();
  }
  ctx.restore();
}
