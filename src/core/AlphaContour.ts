import { polygonSignedArea } from './PolygonClip';
import { isSimplePolygon } from './WhimsyShapes';
import { Point } from './types';

export interface AlphaTransparencyInfo {
  hasTransparency: boolean;
  opaqueRatio: number;
  transparentBorderRatio: number;
}

export interface AlphaContourOptions {
  alphaThreshold?: number;
  smoothing?: number;
  marginPx?: number;
}

export interface AlphaOutlineResult {
  points: Point[];
  aspect: number;
  cropRect: { sx: number; sy: number; sw: number; sh: number };
}

export interface SampledRgbaBuffer {
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
  origWidth: number;
  origHeight: number;
}

/**
 * Samples an HTMLImageElement into a compact RGBA buffer (max `maxGridSize` px on the longest side).
 */
export function sampleImageToRgbaBuffer(img: HTMLImageElement, maxGridSize = 320): SampledRgbaBuffer {
  const origWidth = img.naturalWidth || img.width;
  const origHeight = img.naturalHeight || img.height;
  const scale = Math.min(1, maxGridSize / Math.max(1, origWidth, origHeight));
  const width = Math.max(1, Math.round(origWidth * scale));
  const height = Math.max(1, Math.round(origHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);
  const imgData = ctx.getImageData(0, 0, width, height);

  return {
    rgba: imgData.data,
    width,
    height,
    origWidth,
    origHeight,
  };
}

/**
 * Inspects an RGBA buffer to determine whether the image has meaningful foreground/background transparency.
 */
export function detectTransparencyFromRgba(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  alphaThreshold = 128
): AlphaTransparencyInfo {
  const total = width * height;
  if (total <= 0) {
    return { hasTransparency: false, opaqueRatio: 1, transparentBorderRatio: 0 };
  }

  let opaqueCount = 0;
  let borderTotal = 0;
  let borderTransparent = 0;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const a = rgba[(y * width + x) * 4 + 3];
      const isOpaque = a >= alphaThreshold;
      if (isOpaque) opaqueCount++;
      if (x === 0 || x === width - 1 || y === 0 || y === height - 1) {
        borderTotal++;
        if (!isOpaque) borderTransparent++;
      }
    }
  }

  const opaqueRatio = opaqueCount / total;
  const transparentBorderRatio = borderTotal > 0 ? borderTransparent / borderTotal : 0;
  const hasTransparency =
    opaqueRatio >= 0.05 && 1 - opaqueRatio >= 0.03 && transparentBorderRatio >= 0.1;

  return { hasTransparency, opaqueRatio, transparentBorderRatio };
}

function dilateDisk(src: Uint8Array, w: number, h: number, radius: number): Uint8Array {
  if (radius <= 0) return new Uint8Array(src);
  const dst = new Uint8Array(w * h);
  const offsets: [number, number][] = [];
  const r2 = radius * radius;
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      if (dx * dx + dy * dy <= r2) offsets.push([dx, dy]);
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (src[y * w + x] === 0) continue;
      for (const [dx, dy] of offsets) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx >= 0 && nx < w && ny >= 0 && ny < h) {
          dst[ny * w + nx] = 1;
        }
      }
    }
  }
  return dst;
}

function erodeDisk(src: Uint8Array, w: number, h: number, radius: number): Uint8Array {
  if (radius <= 0) return new Uint8Array(src);
  const dst = new Uint8Array(w * h);
  const offsets: [number, number][] = [];
  const r2 = radius * radius;
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      if (dx * dx + dy * dy <= r2) offsets.push([dx, dy]);
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (src[y * w + x] === 0) continue;
      let keep = true;
      for (const [dx, dy] of offsets) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || nx >= w || ny < 0 || ny >= h || src[ny * w + nx] === 0) {
          keep = false;
          break;
        }
      }
      if (keep) dst[y * w + x] = 1;
    }
  }
  return dst;
}

function fillInteriorHoles(mask: Uint8Array, w: number, h: number): void {
  const outside = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  let head = 0;
  let tail = 0;

  if (mask[0] === 0) {
    outside[0] = 1;
    queue[tail++] = 0;
  }

  while (head < tail) {
    const idx = queue[head++];
    const x = idx % w;
    const y = (idx - x) / w;
    if (x > 0 && !outside[idx - 1] && mask[idx - 1] === 0) {
      outside[idx - 1] = 1;
      queue[tail++] = idx - 1;
    }
    if (x + 1 < w && !outside[idx + 1] && mask[idx + 1] === 0) {
      outside[idx + 1] = 1;
      queue[tail++] = idx + 1;
    }
    if (y > 0 && !outside[idx - w] && mask[idx - w] === 0) {
      outside[idx - w] = 1;
      queue[tail++] = idx - w;
    }
    if (y + 1 < h && !outside[idx + w] && mask[idx + w] === 0) {
      outside[idx + w] = 1;
      queue[tail++] = idx + w;
    }
  }

  for (let i = 0; i < w * h; i++) {
    if (!outside[i]) mask[i] = 1;
  }
}

function keepLargestComponent(mask: Uint8Array, w: number, h: number): Uint8Array {
  const visited = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  let bestIndices: number[] = [];

  for (let i = 0; i < w * h; i++) {
    if (mask[i] === 0 || visited[i]) continue;
    let head = 0;
    let tail = 0;
    visited[i] = 1;
    queue[tail++] = i;
    const comp: number[] = [];

    while (head < tail) {
      const idx = queue[head++];
      comp.push(idx);
      const x = idx % w;
      const y = (idx - x) / w;
      if (x > 0 && mask[idx - 1] === 1 && !visited[idx - 1]) {
        visited[idx - 1] = 1;
        queue[tail++] = idx - 1;
      }
      if (x + 1 < w && mask[idx + 1] === 1 && !visited[idx + 1]) {
        visited[idx + 1] = 1;
        queue[tail++] = idx + 1;
      }
      if (y > 0 && mask[idx - w] === 1 && !visited[idx - w]) {
        visited[idx - w] = 1;
        queue[tail++] = idx - w;
      }
      if (y + 1 < h && mask[idx + w] === 1 && !visited[idx + w]) {
        visited[idx + w] = 1;
        queue[tail++] = idx + w;
      }
    }

    if (comp.length > bestIndices.length) {
      bestIndices = comp;
    }
  }

  const out = new Uint8Array(w * h);
  for (const idx of bestIndices) out[idx] = 1;
  return out;
}

function extractLargestGridLoop(mask: Uint8Array, w: number, h: number): Point[] {
  interface GridEdge {
    ax: number;
    ay: number;
    bx: number;
    by: number;
    used: boolean;
  }

  const edges: GridEdge[] = [];
  const byStart = new Map<number, GridEdge[]>();
  const stride = w + 1;

  const pushEdge = (ax: number, ay: number, bx: number, by: number) => {
    const e: GridEdge = { ax, ay, bx, by, used: false };
    edges.push(e);
    const key = ay * stride + ax;
    let list = byStart.get(key);
    if (!list) {
      list = [];
      byStart.set(key, list);
    }
    list.push(e);
  };

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (mask[y * w + x] === 0) continue;
      if (y === 0 || mask[(y - 1) * w + x] === 0) pushEdge(x, y, x + 1, y);
      if (x + 1 >= w || mask[y * w + (x + 1)] === 0) pushEdge(x + 1, y, x + 1, y + 1);
      if (y + 1 >= h || mask[(y + 1) * w + x] === 0) pushEdge(x + 1, y + 1, x, y + 1);
      if (x === 0 || mask[y * w + (x - 1)] === 0) pushEdge(x, y + 1, x, y);
    }
  }

  if (edges.length < 4) return [];

  const pickNext = (prev: GridEdge, candidates: GridEdge[]): GridEdge | null => {
    const unused = candidates.filter((c) => !c.used);
    if (unused.length === 0) return null;
    if (unused.length === 1) return unused[0];
    const inAngle = Math.atan2(prev.by - prev.ay, prev.bx - prev.ax);
    let best: GridEdge | null = null;
    let bestTurn = Infinity;
    for (const cand of unused) {
      const outAngle = Math.atan2(cand.by - cand.ay, cand.bx - cand.ax);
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

  let bestLoop: Point[] = [];
  let bestArea = 0;

  for (const start of edges) {
    if (start.used) continue;
    const loop: Point[] = [];
    let cur: GridEdge | null = start;
    let guard = 0;
    const startKey = start.ay * stride + start.ax;

    while (cur && !cur.used && guard++ < edges.length + 2) {
      cur.used = true;
      loop.push({ x: cur.ax, y: cur.ay });
      const nextKey = cur.by * stride + cur.bx;
      if (nextKey === startKey) break;
      const cands = byStart.get(nextKey);
      cur = cands ? pickNext(cur, cands) : null;
    }

    if (cur && cur.by * stride + cur.bx === startKey && loop.length >= 4) {
      const area = polygonSignedArea(loop);
      if (area > bestArea) {
        bestArea = area;
        bestLoop = loop;
      }
    }
  }

  return bestLoop;
}

function removeCollinear(poly: readonly Point[]): Point[] {
  if (poly.length < 3) return [...poly];
  const out: Point[] = [];
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const prev = poly[(i - 1 + n) % n];
    const cur = poly[i];
    const next = poly[(i + 1) % n];
    const cross = (cur.x - prev.x) * (next.y - cur.y) - (cur.y - prev.y) * (next.x - cur.x);
    if (Math.abs(cross) > 1e-6) {
      out.push(cur);
    }
  }
  return out.length >= 3 ? out : [...poly];
}

function chaikinPass(poly: readonly Point[]): Point[] {
  const n = poly.length;
  const out: Point[] = [];
  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    out.push({ x: a.x * 0.75 + b.x * 0.25, y: a.y * 0.75 + b.y * 0.25 });
    out.push({ x: a.x * 0.25 + b.x * 0.75, y: a.y * 0.25 + b.y * 0.75 });
  }
  return out;
}

function pointToLineDist(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-9) return Math.hypot(p.x - a.x, p.y - a.y);
  return Math.abs(dy * p.x - dx * p.y + b.x * a.y - b.y * a.x) / len;
}

function douglasPeuckerOpen(pts: readonly Point[], eps: number): Point[] {
  if (pts.length <= 2) return [...pts];
  let maxDist = 0;
  let maxIdx = 0;
  const first = pts[0];
  const last = pts[pts.length - 1];
  for (let i = 1; i < pts.length - 1; i++) {
    const d = pointToLineDist(pts[i], first, last);
    if (d > maxDist) {
      maxDist = d;
      maxIdx = i;
    }
  }
  if (maxDist > eps) {
    const left = douglasPeuckerOpen(pts.slice(0, maxIdx + 1), eps);
    const right = douglasPeuckerOpen(pts.slice(maxIdx), eps);
    return [...left.slice(0, -1), ...right];
  }
  return [first, last];
}

function douglasPeuckerClosed(poly: readonly Point[], eps: number): Point[] {
  if (poly.length <= 4) return [...poly];
  let idxA = 0;
  let idxB = Math.floor(poly.length / 2);
  let bestDist = -1;
  for (let i = 0; i < poly.length; i++) {
    const j = (i + Math.floor(poly.length / 2)) % poly.length;
    const d = Math.hypot(poly[j].x - poly[i].x, poly[j].y - poly[i].y);
    if (d > bestDist) {
      bestDist = d;
      idxA = i;
      idxB = j;
    }
  }
  const ordered: Point[] = [];
  for (let k = 0; k < poly.length; k++) {
    ordered.push(poly[(idxA + k) % poly.length]);
  }
  const splitIdx = (idxB - idxA + poly.length) % poly.length;
  const arc1 = douglasPeuckerOpen([...ordered.slice(0, splitIdx + 1)], eps);
  const arc2 = douglasPeuckerOpen([...ordered.slice(splitIdx), ordered[0]], eps);
  const combined = [...arc1.slice(0, -1), ...arc2.slice(0, -1)];
  return combined.length >= 3 ? combined : [...poly];
}

/**
 * Extracts a clean, simple clockwise outline polygon and tight crop rectangle
 * from an RGBA buffer's alpha channel.
 */
export function extractAlphaOutlineFromRgba(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  origWidth: number,
  origHeight: number,
  options?: AlphaContourOptions
): AlphaOutlineResult | null {
  if (width < 2 || height < 2 || origWidth < 16 || origHeight < 16) return null;

  const alphaThreshold = options?.alphaThreshold ?? 128;
  const smoothing = Math.max(0, Math.min(1, options?.smoothing ?? 0.45));
  const marginPx = Math.max(0, options?.marginPx ?? 4);

  const closeR = Math.round(smoothing * 3);
  const dilateR = Math.max(0, Math.min(16, Math.round(marginPx * (Math.max(width, height) / 320))));
  const pad = closeR + dilateR + 2;
  const pw = width + pad * 2;
  const ph = height + pad * 2;

  let mask: Uint8Array = new Uint8Array(pw * ph);
  let hasAnyOpaque = false;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (rgba[(y * width + x) * 4 + 3] >= alphaThreshold) {
        mask[(y + pad) * pw + (x + pad)] = 1;
        hasAnyOpaque = true;
      }
    }
  }
  if (!hasAnyOpaque) return null;

  if (closeR > 0) {
    mask = erodeDisk(dilateDisk(mask, pw, ph, closeR), pw, ph, closeR);
  }
  fillInteriorHoles(mask, pw, ph);
  if (dilateR > 0) {
    mask = dilateDisk(mask, pw, ph, dilateR);
  }
  mask = keepLargestComponent(mask, pw, ph);

  const rawLoop = removeCollinear(extractLargestGridLoop(mask, pw, ph));
  if (rawLoop.length < 3) return null;

  const chaikinPasses = smoothing >= 0.65 ? 2 : smoothing >= 0.2 ? 1 : 0;
  const dpEps = 0.45 + smoothing * 1.6;

  let smoothed = rawLoop;
  if (chaikinPasses > 0) {
    let cur = rawLoop;
    for (let p = 0; p < chaikinPasses; p++) {
      cur = chaikinPass(cur);
    }
    cur = douglasPeuckerClosed(cur, dpEps);
    if (polygonSignedArea(cur) < 0) cur.reverse();
    if (cur.length >= 3 && isSimplePolygon(cur)) {
      smoothed = cur;
    } else {
      const dpOnly = douglasPeuckerClosed(rawLoop, Math.max(0.5, dpEps * 0.5));
      if (polygonSignedArea(dpOnly) < 0) dpOnly.reverse();
      if (dpOnly.length >= 3 && isSimplePolygon(dpOnly)) {
        smoothed = dpOnly;
      }
    }
  } else {
    const dpOnly = douglasPeuckerClosed(rawLoop, dpEps);
    if (polygonSignedArea(dpOnly) < 0) dpOnly.reverse();
    if (dpOnly.length >= 3 && isSimplePolygon(dpOnly)) {
      smoothed = dpOnly;
    }
  }

  const gridToImgX = origWidth / width;
  const gridToImgY = origHeight / height;
  const imgPts: Point[] = smoothed.map((p) => ({
    x: Math.max(0, Math.min(origWidth, (p.x - pad) * gridToImgX)),
    y: Math.max(0, Math.min(origHeight, (p.y - pad) * gridToImgY)),
  }));

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of imgPts) {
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

  const points = imgPts.map((p) => ({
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
