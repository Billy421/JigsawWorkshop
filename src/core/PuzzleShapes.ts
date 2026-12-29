import { getLocale, Locale, MessageKey, t, tFor } from '../i18n';
import { polygonSignedArea } from './PolygonClip';
import { WhimsyThemeId } from './WhimsyShapes';
import { Point } from './types';

export type PuzzleShapeId =
  | 'rectangle'
  | 'circle'
  | 'oval'
  | 'rounded-rect'
  | 'hexagon'
  | 'octagon'
  | 'diamond'
  | 'heart'
  | 'star'
  | 'owl'
  | 'bear'
  | 'butterfly'
  | 'tree'
  | 'moon'
  | 'auto-alpha'
  | 'auto-cutout'
  | 'custom-svg';

export interface PuzzleShapeDef {
  readonly id: Exclude<PuzzleShapeId, 'custom-svg' | 'auto-alpha' | 'auto-cutout'>;
  readonly name: string;
  readonly icon: string;
  readonly convex: boolean;
  readonly aspect: number;
  readonly defaultWhimsyTheme?: WhimsyThemeId;
  /** Simple clockwise polygon in normalized [0, 1] x [0, 1] space (empty for rectangle). */
  readonly points: readonly Point[];
}

const PAD = 0.015;

function normalizeOutline(raw: readonly Point[], minDist = 0.004): Point[] {
  const dedup: Point[] = [];
  for (const p of raw) {
    if (
      dedup.length === 0 ||
      Math.hypot(p.x - dedup[dedup.length - 1].x, p.y - dedup[dedup.length - 1].y) > 1e-6
    ) {
      dedup.push({ x: p.x, y: p.y });
    }
  }
  if (
    dedup.length > 1 &&
    Math.hypot(dedup[0].x - dedup[dedup.length - 1].x, dedup[0].y - dedup[dedup.length - 1].y) < 1e-6
  ) {
    dedup.pop();
  }
  if (dedup.length < 3) return dedup;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of dedup) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  const w = Math.max(1e-6, maxX - minX);
  const h = Math.max(1e-6, maxY - minY);
  const span = 1 - PAD * 2;

  const scaled = dedup.map((p) => ({
    x: PAD + ((p.x - minX) / w) * span,
    y: PAD + ((p.y - minY) / h) * span,
  }));

  if (polygonSignedArea(scaled) < 0) {
    scaled.reverse();
  }

  if (minDist <= 0) return scaled;

  const decimated: Point[] = [scaled[0]];
  for (let i = 1; i < scaled.length; i++) {
    const prev = decimated[decimated.length - 1];
    const cur = scaled[i];
    if (Math.hypot(cur.x - prev.x, cur.y - prev.y) >= minDist) {
      decimated.push(cur);
    }
  }
  if (
    decimated.length > 3 &&
    Math.hypot(
      decimated[0].x - decimated[decimated.length - 1].x,
      decimated[0].y - decimated[decimated.length - 1].y
    ) < minDist * 0.5
  ) {
    decimated.pop();
  }
  return decimated;
}

function makeCircle(segments = 64): Point[] {
  const pts: Point[] = [];
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2 - Math.PI / 2;
    pts.push({ x: 0.5 + 0.5 * Math.cos(a), y: 0.5 + 0.5 * Math.sin(a) });
  }
  return normalizeOutline(pts, 0);
}

function makeRoundedRect(rx = 0.16, ry = 0.21, cornerSegs = 8): Point[] {
  const pts: Point[] = [];
  const corners = [
    { cx: 1 - rx, cy: ry, a0: -Math.PI / 2, a1: 0 },
    { cx: 1 - rx, cy: 1 - ry, a0: 0, a1: Math.PI / 2 },
    { cx: rx, cy: 1 - ry, a0: Math.PI / 2, a1: Math.PI },
    { cx: rx, cy: ry, a0: Math.PI, a1: Math.PI * 1.5 },
  ];
  for (const c of corners) {
    for (let i = 0; i <= cornerSegs; i++) {
      const a = c.a0 + ((c.a1 - c.a0) * i) / cornerSegs;
      pts.push({ x: c.cx + rx * Math.cos(a), y: c.cy + ry * Math.sin(a) });
    }
  }
  return normalizeOutline(pts, 0);
}

function makeRegularPolygon(sides: number, offsetAngle = -Math.PI / 2): Point[] {
  const pts: Point[] = [];
  for (let i = 0; i < sides; i++) {
    const a = offsetAngle + (i * Math.PI * 2) / sides;
    pts.push({ x: 0.5 + 0.5 * Math.cos(a), y: 0.5 + 0.5 * Math.sin(a) });
  }
  return normalizeOutline(pts, 0);
}

function makeHeart(segments = 60): Point[] {
  const pts: Point[] = [];
  for (let i = 0; i < segments; i++) {
    const t = (i / segments) * Math.PI * 2;
    const x = 16 * Math.pow(Math.sin(t), 3);
    const y = -(13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t));
    pts.push({ x, y });
  }
  return normalizeOutline(pts, 0.008);
}

function makeStar(pointsCount = 5, innerRatio = 0.42): Point[] {
  const pts: Point[] = [];
  const total = pointsCount * 2;
  for (let i = 0; i < total; i++) {
    const r = i % 2 === 0 ? 1 : innerRatio;
    const a = -Math.PI / 2 + (i * Math.PI) / pointsCount;
    pts.push({ x: r * Math.cos(a), y: r * Math.sin(a) });
  }
  return normalizeOutline(pts, 0);
}

function makeMoon(segments = 48): Point[] {
  const pts: Point[] = [];
  // Outer arc from top (-65 deg) clockwise to bottom (+65 deg) on right side, or crescent facing right
  const startOuter = -Math.PI * 0.42;
  const endOuter = Math.PI * 0.42;
  for (let i = 0; i <= segments / 2; i++) {
    const a = startOuter + ((endOuter - startOuter) * i) / (segments / 2);
    pts.push({ x: 0.5 + 0.5 * Math.cos(a), y: 0.5 + 0.5 * Math.sin(a) });
  }
  // Inner concave arc returning from bottom to top
  const innerCx = 0.34;
  const innerR = 0.42;
  const pBot = pts[pts.length - 1];
  const pTop = pts[0];
  const aBot = Math.atan2(pBot.y - 0.5, pBot.x - innerCx);
  const aTop = Math.atan2(pTop.y - 0.5, pTop.x - innerCx);
  for (let i = 1; i < segments / 2; i++) {
    const a = aBot + ((aTop - aBot) * i) / (segments / 2);
    pts.push({ x: innerCx + innerR * Math.cos(a), y: 0.5 + innerR * Math.sin(a) });
  }
  return normalizeOutline(pts, 0.006);
}

function mirrorHorizontal(rightHalf: readonly [number, number][], centerTopY: number, centerBottomY: number): Point[] {
  const pts: Point[] = [{ x: 0.5, y: centerTopY }];
  for (const [x, y] of rightHalf) {
    pts.push({ x, y });
  }
  pts.push({ x: 0.5, y: centerBottomY });
  for (let i = rightHalf.length - 1; i >= 0; i--) {
    const [x, y] = rightHalf[i];
    pts.push({ x: 1 - x, y });
  }
  return normalizeOutline(pts, 0.005);
}

const OWL_POINTS = mirrorHorizontal(
  [
    [0.62, 0.14],
    [0.74, 0.04], // ear tuft tip
    [0.77, 0.19],
    [0.82, 0.28],
    [0.78, 0.37], // neck indent
    [0.89, 0.48], // wing upper
    [0.93, 0.63], // wing mid
    [0.88, 0.77], // wing tip
    [0.75, 0.84],
    [0.68, 0.93], // tail/foot
    [0.58, 0.91],
  ],
  0.12,
  0.96
);

const BEAR_POINTS = mirrorHorizontal(
  [
    [0.59, 0.13],
    [0.66, 0.06], // ear top
    [0.74, 0.07],
    [0.78, 0.14],
    [0.74, 0.21], // ear base
    [0.79, 0.29], // cheek
    [0.73, 0.37], // neck
    [0.87, 0.44], // shoulder / arm
    [0.93, 0.55],
    [0.88, 0.64], // paw
    [0.80, 0.62],
    [0.83, 0.75], // hip
    [0.84, 0.90], // leg outer
    [0.77, 0.97], // foot
    [0.63, 0.97],
    [0.59, 0.85], // inner leg
  ],
  0.11,
  0.80
);

const BUTTERFLY_POINTS = mirrorHorizontal(
  [
    [0.54, 0.22], // head
    [0.63, 0.10], // upper wing inner
    [0.81, 0.06],
    [0.95, 0.15], // upper wing tip
    [0.97, 0.30],
    [0.89, 0.44],
    [0.75, 0.51], // waist between wings
    [0.88, 0.61], // lower wing
    [0.89, 0.77],
    [0.79, 0.90],
    [0.65, 0.92],
    [0.55, 0.82], // abdomen base
  ],
  0.24,
  0.88
);

const TREE_POINTS = mirrorHorizontal(
  [
    [0.64, 0.24],
    [0.73, 0.28],
    [0.61, 0.28],
    [0.78, 0.48],
    [0.85, 0.51],
    [0.68, 0.51],
    [0.89, 0.73],
    [0.96, 0.76],
    [0.60, 0.76],
    [0.60, 0.97], // trunk right
  ],
  0.03,
  0.97
);

export const PUZZLE_SHAPES: readonly PuzzleShapeDef[] = [
  { id: 'rectangle', name: 'Rechteck (Standard)', icon: '▭', convex: true, aspect: 4 / 3, points: [] },
  { id: 'circle', name: 'Kreis', icon: '●', convex: true, aspect: 1, points: makeCircle(64) },
  { id: 'oval', name: 'Oval', icon: '⬭', convex: true, aspect: 4 / 3, points: makeCircle(64) },
  { id: 'rounded-rect', name: 'Abgerundetes Rechteck', icon: '▢', convex: true, aspect: 4 / 3, points: makeRoundedRect() },
  { id: 'hexagon', name: 'Sechseck', icon: '⬡', convex: true, aspect: 1.15, points: makeRegularPolygon(6, 0) },
  { id: 'octagon', name: 'Achteck', icon: '🛑', convex: true, aspect: 1, points: makeRegularPolygon(8, Math.PI / 8) },
  { id: 'diamond', name: 'Raute', icon: '◆', convex: true, aspect: 0.85, points: makeRegularPolygon(4, -Math.PI / 2) },
  { id: 'heart', name: 'Herz', icon: '♥', convex: false, aspect: 1.05, defaultWhimsyTheme: 'fantasy', points: makeHeart(60) },
  { id: 'star', name: 'Stern', icon: '★', convex: false, aspect: 1.05, defaultWhimsyTheme: 'sky', points: makeStar(5, 0.42) },
  { id: 'owl', name: 'Eule', icon: '🦉', convex: false, aspect: 0.85, defaultWhimsyTheme: 'animals', points: OWL_POINTS },
  { id: 'bear', name: 'Bär', icon: '🐻', convex: false, aspect: 0.9, defaultWhimsyTheme: 'animals', points: BEAR_POINTS },
  { id: 'butterfly', name: 'Schmetterling', icon: '🦋', convex: false, aspect: 1.25, defaultWhimsyTheme: 'nature', points: BUTTERFLY_POINTS },
  { id: 'tree', name: 'Tannenbaum', icon: '🌲', convex: false, aspect: 0.8, defaultWhimsyTheme: 'seasons', points: TREE_POINTS },
  { id: 'moon', name: 'Mondsichel', icon: '🌙', convex: false, aspect: 0.85, defaultWhimsyTheme: 'sky', points: makeMoon(48) },
];

export function getPuzzleShapeById(id: string): PuzzleShapeDef | undefined {
  return PUZZLE_SHAPES.find((s) => s.id === id);
}

export function getPuzzleShapeName(
  id: PuzzleShapeDef['id'],
  locale: Locale = getLocale()
): string {
  return tFor(locale, `shape.${id}` as MessageKey);
}

/**
 * Scales a normalized [0, 1] x [0, 1] outline into image/puzzle space [0, width] x [0, height].
 */
export function scaleNormalizedOutline(normPts: readonly Point[], width: number, height: number): Point[] {
  return normPts.map((p) => ({
    x: Math.fround(p.x * width),
    y: Math.fround(p.y * height),
  }));
}

export interface CropSourceRect {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  maxPanX: number;
  maxPanY: number;
}

/**
 * Computes the source rectangle inside `(iw, ih)` for a given target `shapeAspect`,
 * `zoom >= 1`, and normalized `panX, panY` in `[-1, 1]`.
 */
export function computeCropSourceRect(
  iw: number,
  ih: number,
  shapeAspect: number,
  zoom: number,
  panX: number,
  panY: number
): CropSourceRect {
  const imgAspect = iw / (ih || 1);
  const safeZoom = Math.max(1, zoom);
  let baseSw: number;
  let baseSh: number;
  if (imgAspect >= shapeAspect) {
    baseSh = ih;
    baseSw = ih * shapeAspect;
  } else {
    baseSw = iw;
    baseSh = iw / shapeAspect;
  }
  const sw = baseSw / safeZoom;
  const sh = baseSh / safeZoom;
  const maxPanX = Math.max(0, (iw - sw) * 0.5);
  const maxPanY = Math.max(0, (ih - sh) * 0.5);
  const clampedPanX = Math.max(-1, Math.min(1, panX));
  const clampedPanY = Math.max(-1, Math.min(1, panY));
  const sx = Math.max(0, Math.min(iw - sw, iw * 0.5 + clampedPanX * maxPanX - sw * 0.5));
  const sy = Math.max(0, Math.min(ih - sh, ih * 0.5 + clampedPanY * maxPanY - sh * 0.5));
  return { sx, sy, sw, sh, maxPanX, maxPanY };
}

// ---------------------------------------------------------------------------
// SVG Path & Shape Parser
// ---------------------------------------------------------------------------

function sampleCubic(p0: Point, p1: Point, p2: Point, p3: Point, steps = 10): Point[] {
  const out: Point[] = [];
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const mt = 1 - t;
    out.push({
      x: mt * mt * mt * p0.x + 3 * mt * mt * t * p1.x + 3 * mt * t * t * p2.x + t * t * t * p3.x,
      y: mt * mt * mt * p0.y + 3 * mt * mt * t * p1.y + 3 * mt * t * t * p2.y + t * t * t * p3.y,
    });
  }
  return out;
}

function sampleQuad(p0: Point, p1: Point, p2: Point, steps = 8): Point[] {
  const out: Point[] = [];
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const mt = 1 - t;
    out.push({
      x: mt * mt * p0.x + 2 * mt * t * p1.x + t * t * p2.x,
      y: mt * mt * p0.y + 2 * mt * t * p1.y + t * t * p2.y,
    });
  }
  return out;
}

function sampleSvgArc(
  p0: Point,
  rxIn: number,
  ryIn: number,
  xAxisRotationDeg: number,
  largeArcFlag: number,
  sweepFlag: number,
  p1: Point,
  steps = 12
): Point[] {
  if (Math.hypot(p1.x - p0.x, p1.y - p0.y) < 1e-6) return [];
  let rx = Math.abs(rxIn);
  let ry = Math.abs(ryIn);
  if (rx < 1e-6 || ry < 1e-6) return [{ x: p1.x, y: p1.y }];

  const phi = (xAxisRotationDeg * Math.PI) / 180;
  const cosPhi = Math.cos(phi);
  const sinPhi = Math.sin(phi);

  const dx2 = (p0.x - p1.x) * 0.5;
  const dy2 = (p0.y - p1.y) * 0.5;
  const x1p = cosPhi * dx2 + sinPhi * dy2;
  const y1p = -sinPhi * dx2 + cosPhi * dy2;

  const rxSq = rx * rx;
  const rySq = ry * ry;
  const x1pSq = x1p * x1p;
  const y1pSq = y1p * y1p;
  const lambda = x1pSq / rxSq + y1pSq / rySq;
  if (lambda > 1) {
    const s = Math.sqrt(lambda);
    rx *= s;
    ry *= s;
  }

  const rx2 = rx * rx;
  const ry2 = ry * ry;
  const num = Math.max(0, rx2 * ry2 - rx2 * y1pSq - ry2 * x1pSq);
  const den = rx2 * y1pSq + ry2 * x1pSq;
  const factor = den > 1e-9 ? Math.sqrt(num / den) : 0;
  const sign = largeArcFlag === sweepFlag ? -1 : 1;
  const cxp = sign * factor * ((rx * y1p) / ry);
  const cyp = sign * factor * (-(ry * x1p) / rx);

  const cx = cosPhi * cxp - sinPhi * cyp + (p0.x + p1.x) * 0.5;
  const cy = sinPhi * cxp + cosPhi * cyp + (p0.y + p1.y) * 0.5;

  const angle = (ux: number, uy: number, vx: number, vy: number): number => {
    const dot = ux * vx + uy * vy;
    const len = Math.hypot(ux, uy) * Math.hypot(vx, vy);
    const cos = Math.max(-1, Math.min(1, dot / (len || 1)));
    const a = Math.acos(cos);
    return ux * vy - uy * vx < 0 ? -a : a;
  };

  const theta1 = angle(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let dTheta = angle((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
  if (!sweepFlag && dTheta > 0) dTheta -= Math.PI * 2;
  if (sweepFlag && dTheta < 0) dTheta += Math.PI * 2;

  const segs = Math.max(4, Math.ceil((Math.abs(dTheta) / (Math.PI * 2)) * steps * 2));
  const out: Point[] = [];
  for (let i = 1; i <= segs; i++) {
    const t = theta1 + (dTheta * i) / segs;
    const xr = rx * Math.cos(t);
    const yr = ry * Math.sin(t);
    out.push({
      x: cx + cosPhi * xr - sinPhi * yr,
      y: cy + sinPhi * xr + cosPhi * yr,
    });
  }
  return out;
}

function parseSvgPathData(d: string): Point[][] {
  const contours: Point[][] = [];
  let current: Point[] = [];
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  let prevCtrl: Point | null = null;
  let prevCmd = '';
  let pos = 0;
  const len = d.length;
  const numRe = /[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/y;

  const skipSep = (): void => {
    while (pos < len) {
      const ch = d.charCodeAt(pos);
      if (ch === 32 || ch === 9 || ch === 10 || ch === 13 || ch === 44) {
        pos++;
      } else {
        break;
      }
    }
  };

  const isLetter = (ch: string): boolean => /^[a-zA-Z]$/.test(ch);

  const hasNumber = (): boolean => {
    skipSep();
    if (pos >= len) return false;
    const ch = d.charCodeAt(pos);
    return (ch >= 48 && ch <= 57) || ch === 45 || ch === 43 || ch === 46;
  };

  const readNumber = (): number => {
    skipSep();
    if (pos >= len) return NaN;
    numRe.lastIndex = pos;
    const m = numRe.exec(d);
    if (!m) return NaN;
    pos = numRe.lastIndex;
    return parseFloat(m[0]);
  };

  const readFlag = (): number => {
    skipSep();
    if (pos >= len) return NaN;
    const ch = d[pos];
    if (ch === '0' || ch === '1') {
      pos++;
      return ch === '1' ? 1 : 0;
    }
    return NaN;
  };

  while (pos < len) {
    skipSep();
    if (pos >= len) break;

    let cmd = '';
    const ch = d[pos];
    if (isLetter(ch)) {
      cmd = ch;
      pos++;
    } else if (prevCmd && prevCmd.toUpperCase() !== 'Z' && hasNumber()) {
      cmd = prevCmd === 'M' ? 'L' : prevCmd === 'm' ? 'l' : prevCmd;
    } else {
      // Skip unexpected/malformed character so pos always advances
      pos++;
      prevCmd = '';
      continue;
    }

    const rel = cmd === cmd.toLowerCase();
    const upper = cmd.toUpperCase();

    if (upper === 'Z') {
      if (current.length >= 3) contours.push(current);
      current = [];
      cx = sx;
      cy = sy;
      prevCtrl = null;
      prevCmd = cmd;
      continue;
    }

    if (upper === 'M') {
      if (current.length >= 3) contours.push(current);
      const nx = readNumber();
      const ny = readNumber();
      if (!Number.isFinite(nx) || !Number.isFinite(ny)) {
        prevCmd = '';
        continue;
      }
      const x = nx + (rel ? cx : 0);
      const y = ny + (rel ? cy : 0);
      cx = x;
      cy = y;
      sx = x;
      sy = y;
      current = [{ x, y }];
      prevCtrl = null;
      prevCmd = cmd;
      while (hasNumber()) {
        const rx = readNumber();
        const ry = readNumber();
        if (!Number.isFinite(rx) || !Number.isFinite(ry)) break;
        const lx = rx + (rel ? cx : 0);
        const ly = ry + (rel ? cy : 0);
        cx = lx;
        cy = ly;
        current.push({ x: lx, y: ly });
        prevCmd = rel ? 'l' : 'L';
      }
      continue;
    }

    let validCmd = true;
    do {
      if (upper === 'L') {
        const rx = readNumber();
        const ry = readNumber();
        if (!Number.isFinite(rx) || !Number.isFinite(ry)) break;
        cx = rx + (rel ? cx : 0);
        cy = ry + (rel ? cy : 0);
        current.push({ x: cx, y: cy });
        prevCtrl = null;
      } else if (upper === 'H') {
        const rx = readNumber();
        if (!Number.isFinite(rx)) break;
        cx = rx + (rel ? cx : 0);
        current.push({ x: cx, y: cy });
        prevCtrl = null;
      } else if (upper === 'V') {
        const ry = readNumber();
        if (!Number.isFinite(ry)) break;
        cy = ry + (rel ? cy : 0);
        current.push({ x: cx, y: cy });
        prevCtrl = null;
      } else if (upper === 'C') {
        const rx1 = readNumber(), ry1 = readNumber();
        const rx2 = readNumber(), ry2 = readNumber();
        const rx = readNumber(), ry = readNumber();
        if (
          !Number.isFinite(rx1) || !Number.isFinite(ry1) ||
          !Number.isFinite(rx2) || !Number.isFinite(ry2) ||
          !Number.isFinite(rx) || !Number.isFinite(ry)
        ) break;
        const x1 = rx1 + (rel ? cx : 0);
        const y1 = ry1 + (rel ? cy : 0);
        const x2 = rx2 + (rel ? cx : 0);
        const y2 = ry2 + (rel ? cy : 0);
        const x = rx + (rel ? cx : 0);
        const y = ry + (rel ? cy : 0);
        current.push(...sampleCubic({ x: cx, y: cy }, { x: x1, y: y1 }, { x: x2, y: y2 }, { x, y }));
        prevCtrl = { x: x2, y: y2 };
        cx = x;
        cy = y;
      } else if (upper === 'S') {
        const rx2 = readNumber(), ry2 = readNumber();
        const rx = readNumber(), ry = readNumber();
        if (!Number.isFinite(rx2) || !Number.isFinite(ry2) || !Number.isFinite(rx) || !Number.isFinite(ry)) break;
        const ref: Point =
          prevCmd.toUpperCase() === 'C' || prevCmd.toUpperCase() === 'S'
            ? prevCtrl ?? { x: cx, y: cy }
            : { x: cx, y: cy };
        const x1 = 2 * cx - ref.x;
        const y1 = 2 * cy - ref.y;
        const x2 = rx2 + (rel ? cx : 0);
        const y2 = ry2 + (rel ? cy : 0);
        const x = rx + (rel ? cx : 0);
        const y = ry + (rel ? cy : 0);
        current.push(...sampleCubic({ x: cx, y: cy }, { x: x1, y: y1 }, { x: x2, y: y2 }, { x, y }));
        prevCtrl = { x: x2, y: y2 };
        cx = x;
        cy = y;
      } else if (upper === 'Q') {
        const rx1 = readNumber(), ry1 = readNumber();
        const rx = readNumber(), ry = readNumber();
        if (!Number.isFinite(rx1) || !Number.isFinite(ry1) || !Number.isFinite(rx) || !Number.isFinite(ry)) break;
        const x1 = rx1 + (rel ? cx : 0);
        const y1 = ry1 + (rel ? cy : 0);
        const x = rx + (rel ? cx : 0);
        const y = ry + (rel ? cy : 0);
        current.push(...sampleQuad({ x: cx, y: cy }, { x: x1, y: y1 }, { x, y }));
        prevCtrl = { x: x1, y: y1 };
        cx = x;
        cy = y;
      } else if (upper === 'T') {
        const rx = readNumber(), ry = readNumber();
        if (!Number.isFinite(rx) || !Number.isFinite(ry)) break;
        const ref: Point =
          prevCmd.toUpperCase() === 'Q' || prevCmd.toUpperCase() === 'T'
            ? prevCtrl ?? { x: cx, y: cy }
            : { x: cx, y: cy };
        const x1 = 2 * cx - ref.x;
        const y1 = 2 * cy - ref.y;
        const x = rx + (rel ? cx : 0);
        const y = ry + (rel ? cy : 0);
        current.push(...sampleQuad({ x: cx, y: cy }, { x: x1, y: y1 }, { x, y }));
        prevCtrl = { x: x1, y: y1 };
        cx = x;
        cy = y;
      } else if (upper === 'A') {
        const rx = readNumber();
        const ry = readNumber();
        const rot = readNumber();
        const large = readFlag();
        const sweep = readFlag();
        const rEndX = readNumber();
        const rEndY = readNumber();
        if (
          !Number.isFinite(rx) || !Number.isFinite(ry) || !Number.isFinite(rot) ||
          !Number.isFinite(large) || !Number.isFinite(sweep) ||
          !Number.isFinite(rEndX) || !Number.isFinite(rEndY)
        ) break;
        const x = rEndX + (rel ? cx : 0);
        const y = rEndY + (rel ? cy : 0);
        current.push(...sampleSvgArc({ x: cx, y: cy }, rx, ry, rot, large, sweep, { x, y }));
        cx = x;
        cy = y;
        prevCtrl = null;
      } else {
        validCmd = false;
        prevCmd = '';
        break;
      }
      prevCmd = cmd;
    } while (validCmd && hasNumber());
  }

  if (current.length >= 3) contours.push(current);
  return contours;
}

function parsePointsAttr(raw: string): Point[] {
  const nums = raw.trim().match(/[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g);
  if (!nums || nums.length < 6) return [];
  const pts: Point[] = [];
  for (let i = 0; i + 1 < nums.length; i += 2) {
    pts.push({ x: parseFloat(nums[i]), y: parseFloat(nums[i + 1]) });
  }
  return pts;
}

interface SimpleSvgTag {
  tag: string;
  attrs: Record<string, string>;
}

function extractSvgElements(svgText: string): SimpleSvgTag[] {
  if (typeof DOMParser !== 'undefined') {
    const doc = new DOMParser().parseFromString(svgText, 'image/svg+xml');
    if (doc.querySelector('parsererror')) {
      throw new Error(t('error.svgInvalid'));
    }
    const els = Array.from(doc.querySelectorAll('path, polygon, polyline, rect, circle, ellipse')).filter(
      (el) => !el.closest('defs, clipPath, mask, symbol, pattern')
    );
    return els.map((el) => {
      const attrs: Record<string, string> = {};
      for (let i = 0; i < el.attributes.length; i++) {
        const a = el.attributes[i];
        attrs[a.name] = a.value;
      }
      return { tag: el.tagName.toLowerCase(), attrs };
    });
  }

  // Fallback for Node test environments without DOMParser
  const sanitized = svgText
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(defs|clipPath|mask|symbol|pattern)\b[\s\S]*?<\/\1>/gi, '');
  const tags: SimpleSvgTag[] = [];
  const tagRe = /<(path|polygon|polyline|rect|circle|ellipse)\b([^>]*?)\/?>/gi;
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(sanitized)) !== null) {
    const attrs: Record<string, string> = {};
    const attrRe = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    let am: RegExpExecArray | null;
    while ((am = attrRe.exec(m[2])) !== null) {
      attrs[am[1]] = am[2] ?? am[3] ?? '';
    }
    tags.push({ tag: m[1].toLowerCase(), attrs });
  }
  return tags;
}

/**
 * Parses an SVG string and extracts the largest closed contour as a normalized CW polygon.
 */
export function parseSvgOutline(
  svgText: string,
  fallbackName = t('shape.customSvgDefault')
): { points: Point[]; aspect: number; name: string } {
  const elements = extractSvgElements(svgText);
  const candidates: Point[][] = [];

  for (const el of elements) {
    const numAttr = (k: string, def = 0) => {
      const v = parseFloat(el.attrs[k] ?? '');
      return Number.isFinite(v) ? v : def;
    };
    if (el.tag === 'path' && el.attrs.d) {
      candidates.push(...parseSvgPathData(el.attrs.d));
    } else if ((el.tag === 'polygon' || el.tag === 'polyline') && el.attrs.points) {
      const pts = parsePointsAttr(el.attrs.points);
      if (pts.length >= 3) candidates.push(pts);
    } else if (el.tag === 'rect') {
      const x = numAttr('x');
      const y = numAttr('y');
      const w = numAttr('width');
      const h = numAttr('height');
      if (w > 0 && h > 0) {
        candidates.push([
          { x, y },
          { x: x + w, y },
          { x: x + w, y: y + h },
          { x, y: y + h },
        ]);
      }
    } else if (el.tag === 'circle') {
      const cx = numAttr('cx');
      const cy = numAttr('cy');
      const r = numAttr('r');
      if (r > 0) {
        const pts: Point[] = [];
        for (let i = 0; i < 64; i++) {
          const a = (i / 64) * Math.PI * 2;
          pts.push({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) });
        }
        candidates.push(pts);
      }
    } else if (el.tag === 'ellipse') {
      const cx = numAttr('cx');
      const cy = numAttr('cy');
      const rx = numAttr('rx');
      const ry = numAttr('ry');
      if (rx > 0 && ry > 0) {
        const pts: Point[] = [];
        for (let i = 0; i < 64; i++) {
          const a = (i / 64) * Math.PI * 2;
          pts.push({ x: cx + rx * Math.cos(a), y: cy + ry * Math.sin(a) });
        }
        candidates.push(pts);
      }
    }
  }

  let best: Point[] | null = null;
  let bestArea = 0;
  for (const c of candidates) {
    if (c.length < 3) continue;
    const area = Math.abs(polygonSignedArea(c));
    if (area > bestArea) {
      bestArea = area;
      best = c;
    }
  }

  if (!best || bestArea <= 1e-6) {
    throw new Error(t('error.svgNoContour'));
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of best) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  const rawAspect = (maxX - minX) / Math.max(1e-6, maxY - minY);
  const aspect = Math.max(0.35, Math.min(2.8, rawAspect));
  const normalized = normalizeOutline(best, 0.008);
  if (normalized.length < 3) {
    throw new Error(t('error.svgTooFewPoints'));
  }

  return {
    points: normalized,
    aspect,
    name: fallbackName,
  };
}

export interface PieceGridConfig {
  hasShapePoints: boolean;
  shapeAspect: number;
  imageWidthGreaterOrEqualHeight: boolean;
  imageAspectNormalized: number;
}

export function computePuzzleGrid(sliderVal: number, cfg: PieceGridConfig): { nx: number; ny: number } {
  const val = Math.max(2, Math.floor(sliderVal) || 2);
  if (cfg.hasShapePoints) {
    const safeAspect = Number.isFinite(cfg.shapeAspect) && cfg.shapeAspect > 0 ? cfg.shapeAspect : 1;
    if (safeAspect >= 1) {
      return { nx: Math.max(2, Math.floor(val * safeAspect + 0.5)), ny: val };
    }
    return { nx: val, ny: Math.max(2, Math.floor(val / Math.max(0.25, safeAspect) + 0.5)) };
  }
  const safeImgAspect =
    Number.isFinite(cfg.imageAspectNormalized) && cfg.imageAspectNormalized >= 1 ? cfg.imageAspectNormalized : 1;
  if (cfg.imageWidthGreaterOrEqualHeight) {
    return { nx: Math.max(2, Math.floor(val * safeImgAspect + 0.5)), ny: val };
  }
  return { nx: val, ny: Math.max(2, Math.floor(val * safeImgAspect + 0.5)) };
}

export function computeMaxPieceSliderValue(
  effectiveWidth: number,
  effectiveHeight: number,
  minimumPieceResolution: number,
  cfg: PieceGridConfig,
  maxPieces?: number
): number {
  const effW = Math.max(1, effectiveWidth);
  const effH = Math.max(1, effectiveHeight);
  const minRes = Math.max(1, minimumPieceResolution);
  const hasMaxPieces = typeof maxPieces === 'number' && Number.isFinite(maxPieces) && maxPieces > 0;
  const maxByWidth = effW / minRes;
  const maxByHeight = effH / minRes;

  let upper: number;
  if (cfg.hasShapePoints) {
    const safeAspect = Number.isFinite(cfg.shapeAspect) && cfg.shapeAspect > 0 ? cfg.shapeAspect : 1;
    upper =
      safeAspect >= 1
        ? Math.min(maxByHeight, maxByWidth / safeAspect)
        : Math.min(maxByWidth, maxByHeight * Math.max(0.25, safeAspect));
    if (hasMaxPieces) {
      const maxByPieces =
        safeAspect >= 1
          ? Math.sqrt(maxPieces / safeAspect)
          : Math.sqrt(maxPieces * Math.max(0.25, safeAspect));
      upper = Math.min(upper, maxByPieces);
    }
  } else {
    const safeImgAspect =
      Number.isFinite(cfg.imageAspectNormalized) && cfg.imageAspectNormalized >= 1 ? cfg.imageAspectNormalized : 1;
    upper = cfg.imageWidthGreaterOrEqualHeight
      ? Math.min(maxByHeight, maxByWidth / safeImgAspect)
      : Math.min(maxByWidth, maxByHeight / safeImgAspect);
    if (hasMaxPieces) {
      upper = Math.min(upper, Math.sqrt(maxPieces / safeImgAspect));
    }
  }

  let maxVal = Math.max(2, Math.ceil(upper));
  while (maxVal > 2) {
    const { nx, ny } = computePuzzleGrid(maxVal, cfg);
    if (
      Math.floor(effW / nx) >= minRes &&
      Math.floor(effH / ny) >= minRes &&
      (!hasMaxPieces || nx * ny <= maxPieces)
    ) {
      break;
    }
    maxVal--;
  }
  return maxVal;
}
