import { getLocale, Locale, MessageKey, tFor } from '../i18n';
import { Point } from './types';

export type WhimsyThemeId =
  | 'mix'
  | 'nature'
  | 'sea'
  | 'animals'
  | 'sky'
  | 'fantasy'
  | 'seasons'
  | 'everyday';

export interface WhimsyThemeDef {
  readonly id: WhimsyThemeId;
  readonly name: string;
  readonly icon: string;
}

export const WHIMSY_THEMES: readonly WhimsyThemeDef[] = [
  { id: 'mix', name: 'Gemischt', icon: '✨' },
  { id: 'nature', name: 'Natur & Wald', icon: '🌿' },
  { id: 'sea', name: 'Meer & Küste', icon: '🌊' },
  { id: 'animals', name: 'Tiere', icon: '🐾' },
  { id: 'sky', name: 'Himmel & Kosmos', icon: '🚀' },
  { id: 'fantasy', name: 'Märchen & Magie', icon: '👑' },
  { id: 'seasons', name: 'Jahreszeiten & Feste', icon: '❄️' },
  { id: 'everyday', name: 'Musik & Alltag', icon: '🎵' },
];

export type SpecificWhimsyThemeId = Exclude<WhimsyThemeId, 'mix'>;

export interface WhimsyShapeDef {
  readonly id: string;
  readonly name: string;
  readonly themes: readonly SpecificWhimsyThemeId[];
  /** Clockwise polygon in normalized [-1, 1] space, strictly star-shaped around (0, 0). */
  readonly points: readonly Point[];
}

export function isValidWhimsyTheme(value: string | null | undefined): value is WhimsyThemeId {
  return WHIMSY_THEMES.some((t) => t.id === value);
}

export function getWhimsyShapesForTheme(theme: WhimsyThemeId): readonly WhimsyShapeDef[] {
  if (theme === 'mix') return WHIMSY_SHAPES;
  const filtered = WHIMSY_SHAPES.filter((s) => s.themes.includes(theme));
  return filtered.length > 0 ? filtered : WHIMSY_SHAPES;
}

export function getWhimsyThemeName(
  theme: WhimsyThemeId,
  locale: Locale = getLocale()
): string {
  return tFor(locale, `whimsy.theme.${theme}` as MessageKey);
}

function signedArea(poly: readonly Point[]): number {
  let area = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    area += p.x * q.y - q.x * p.y;
  }
  return area * 0.5;
}

function centroid(poly: readonly Point[]): Point {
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
  if (Math.abs(a) < 1e-9) {
    let sx = 0;
    let sy = 0;
    for (const p of poly) {
      sx += p.x;
      sy += p.y;
    }
    return { x: sx / Math.max(1, poly.length), y: sy / Math.max(1, poly.length) };
  }
  return { x: cx / (3 * a), y: cy / (3 * a) };
}

function normalizePolygon(raw: Point[], origin?: Point, minSegDist = 0.045): Point[] {
  // Remove consecutive duplicate raw points
  const dedup: Point[] = [];
  for (const p of raw) {
    if (dedup.length === 0 || Math.hypot(p.x - dedup[dedup.length - 1].x, p.y - dedup[dedup.length - 1].y) > 1e-5) {
      dedup.push(p);
    }
  }
  if (dedup.length > 1 && Math.hypot(dedup[0].x - dedup[dedup.length - 1].x, dedup[0].y - dedup[dedup.length - 1].y) < 1e-5) {
    dedup.pop();
  }
  if (dedup.length < 3) return dedup;

  const org = origin ?? centroid(dedup);
  let maxR = 0;
  const centered = dedup.map((p) => {
    const dx = p.x - org.x;
    const dy = p.y - org.y;
    const r = Math.hypot(dx, dy);
    if (r > maxR) maxR = r;
    return { x: dx, y: dy };
  });
  const scale = maxR > 1e-6 ? 1 / maxR : 1;
  const scaled = centered.map((p) => ({ x: p.x * scale, y: p.y * scale }));

  if (signedArea(scaled) < 0) {
    scaled.reverse();
  }

  if (minSegDist <= 0) return scaled;

  const decimated: Point[] = [scaled[0]];
  for (let i = 1; i < scaled.length; i++) {
    const prev = decimated[decimated.length - 1];
    const cur = scaled[i];
    if (Math.hypot(cur.x - prev.x, cur.y - prev.y) >= minSegDist) {
      decimated.push(cur);
    }
  }
  if (
    decimated.length > 3 &&
    Math.hypot(decimated[0].x - decimated[decimated.length - 1].x, decimated[0].y - decimated[decimated.length - 1].y) < minSegDist
  ) {
    decimated.pop();
  }
  return decimated.length >= 3 ? decimated : scaled;
}

/**
 * Samples an SVG path string (supports M/m, L/l, H/h, V/v, C/c, S/s, Q/q, Z/z)
 * into a clockwise, unit-normalized polygon centered at `origin` (defaulting to centroid).
 */
export function sampleSvgPath(
  d: string,
  opts?: { curveSteps?: number; origin?: Point; minSegDist?: number }
): Point[] {
  const curveSteps = opts?.curveSteps ?? 8;
  const minSegDist = opts?.minSegDist ?? 0.045;
  const tokens = d.match(/[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g) ?? [];

  const raw: Point[] = [];
  let idx = 0;
  let cmd = '';
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  let lastCpX = 0;
  let lastCpY = 0;
  let lastCmd = '';

  const isCmd = (t: string) => /^[a-zA-Z]$/.test(t);
  const nextNum = (): number => {
    const v = parseFloat(tokens[idx++]);
    return Number.isFinite(v) ? v : 0;
  };

  while (idx < tokens.length) {
    if (isCmd(tokens[idx])) {
      cmd = tokens[idx++];
      if (cmd === 'Z' || cmd === 'z') {
        cx = sx;
        cy = sy;
        lastCmd = cmd;
        continue;
      }
    } else if (!cmd) {
      break;
    }

    switch (cmd) {
      case 'M':
      case 'm': {
        const rel = cmd === 'm';
        const nx = nextNum() + (rel ? cx : 0);
        const ny = nextNum() + (rel ? cy : 0);
        cx = nx;
        cy = ny;
        sx = nx;
        sy = ny;
        raw.push({ x: cx, y: cy });
        cmd = rel ? 'l' : 'L';
        lastCmd = 'M';
        break;
      }
      case 'L':
      case 'l': {
        const rel = cmd === 'l';
        cx = nextNum() + (rel ? cx : 0);
        cy = nextNum() + (rel ? cy : 0);
        raw.push({ x: cx, y: cy });
        lastCmd = cmd;
        break;
      }
      case 'H':
      case 'h': {
        const rel = cmd === 'h';
        cx = nextNum() + (rel ? cx : 0);
        raw.push({ x: cx, y: cy });
        lastCmd = cmd;
        break;
      }
      case 'V':
      case 'v': {
        const rel = cmd === 'v';
        cy = nextNum() + (rel ? cy : 0);
        raw.push({ x: cx, y: cy });
        lastCmd = cmd;
        break;
      }
      case 'C':
      case 'c': {
        const rel = cmd === 'c';
        const x1 = nextNum() + (rel ? cx : 0);
        const y1 = nextNum() + (rel ? cy : 0);
        const x2 = nextNum() + (rel ? cx : 0);
        const y2 = nextNum() + (rel ? cy : 0);
        const x = nextNum() + (rel ? cx : 0);
        const y = nextNum() + (rel ? cy : 0);
        for (let s = 1; s <= curveSteps; s++) {
          const t = s / curveSteps;
          const u = 1 - t;
          raw.push({
            x: u * u * u * cx + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x,
            y: u * u * u * cy + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y,
          });
        }
        lastCpX = x2;
        lastCpY = y2;
        cx = x;
        cy = y;
        lastCmd = cmd;
        break;
      }
      case 'S':
      case 's': {
        const rel = cmd === 's';
        const hadCubic = lastCmd === 'C' || lastCmd === 'c' || lastCmd === 'S' || lastCmd === 's';
        const x1 = hadCubic ? 2 * cx - lastCpX : cx;
        const y1 = hadCubic ? 2 * cy - lastCpY : cy;
        const x2 = nextNum() + (rel ? cx : 0);
        const y2 = nextNum() + (rel ? cy : 0);
        const x = nextNum() + (rel ? cx : 0);
        const y = nextNum() + (rel ? cy : 0);
        for (let s = 1; s <= curveSteps; s++) {
          const t = s / curveSteps;
          const u = 1 - t;
          raw.push({
            x: u * u * u * cx + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x,
            y: u * u * u * cy + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y,
          });
        }
        lastCpX = x2;
        lastCpY = y2;
        cx = x;
        cy = y;
        lastCmd = cmd;
        break;
      }
      case 'Q':
      case 'q': {
        const rel = cmd === 'q';
        const x1 = nextNum() + (rel ? cx : 0);
        const y1 = nextNum() + (rel ? cy : 0);
        const x = nextNum() + (rel ? cx : 0);
        const y = nextNum() + (rel ? cy : 0);
        for (let s = 1; s <= curveSteps; s++) {
          const t = s / curveSteps;
          const u = 1 - t;
          raw.push({
            x: u * u * cx + 2 * u * t * x1 + t * t * x,
            y: u * u * cy + 2 * u * t * y1 + t * t * y,
          });
        }
        lastCpX = x1;
        lastCpY = y1;
        cx = x;
        cy = y;
        lastCmd = cmd;
        break;
      }
      default:
        idx++;
        break;
    }
  }

  return normalizePolygon(raw, opts?.origin, minSegDist);
}

function buildPolarShape(
  samples: number,
  radiusFn: (angle: number) => number,
  xScale = 1,
  yScale = 1,
  minSegDist = 0.04
): Point[] {
  const raw: Point[] = [];
  for (let i = 0; i < samples; i++) {
    const a = -Math.PI / 2 + (i / samples) * Math.PI * 2;
    const r = radiusFn(a);
    raw.push({ x: Math.cos(a) * r * xScale, y: Math.sin(a) * r * yScale });
  }
  return normalizePolygon(raw, { x: 0, y: 0 }, minSegDist);
}

function buildStarPoints(arms = 5, innerR = 0.48): Point[] {
  const pts: Point[] = [];
  for (let i = 0; i < arms * 2; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / arms;
    const r = i % 2 === 0 ? 1.0 : innerR;
    pts.push({ x: Math.cos(a) * r, y: Math.sin(a) * r });
  }
  return pts;
}

function buildHeartPoints(): Point[] {
  const pts: Point[] = [];
  const count = 32;
  for (let i = 0; i < count; i++) {
    const t = (i / count) * Math.PI * 2;
    const x = (16 * Math.pow(Math.sin(t), 3)) / 17;
    const y = -(13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)) / 17 + 0.12;
    pts.push({ x, y });
  }
  return normalizePolygon(pts, { x: 0, y: 0 }, 0.045);
}

export const WHIMSY_SHAPES: readonly WhimsyShapeDef[] = [
  // ==================== NATUR & WALD ====================
  {
    id: 'maple_leaf',
    name: 'Ahornblatt',
    themes: ['nature', 'seasons'],
    points: sampleSvgPath(
      'M 50 6 L 56 26 L 72 18 L 68 38 L 90 36 L 76 52 L 88 64 L 64 66 L 68 80 L 53 76 L 52 94 L 48 94 L 47 76 L 32 80 L 36 66 L 12 64 L 24 52 L 10 36 L 32 38 L 28 18 L 44 26 Z',
      { origin: { x: 50, y: 54 }, minSegDist: 0.03 }
    ),
  },
  {
    id: 'oak_leaf',
    name: 'Eichenblatt',
    themes: ['nature'],
    points: sampleSvgPath(
      'M 50 8 C 60 8 64 16 60 24 C 72 20 82 28 74 38 C 84 40 84 52 72 56 C 80 62 76 74 62 74 C 62 80 58 82 55 82 L 55 92 L 45 92 L 45 82 C 42 82 38 80 38 74 C 24 74 20 62 28 56 C 16 52 16 40 26 38 C 18 28 28 20 40 24 C 36 16 40 8 50 8 Z',
      { origin: { x: 50, y: 50 } }
    ),
  },
  {
    id: 'acorn',
    name: 'Eichel',
    themes: ['nature'],
    points: sampleSvgPath(
      'M 48 8 L 52 8 L 54 18 C 70 20 80 28 80 38 L 72 42 C 72 64 64 84 50 92 C 36 84 28 64 28 42 L 20 38 C 20 28 30 20 46 18 Z',
      { origin: { x: 50, y: 40 } }
    ),
  },
  {
    id: 'mushroom',
    name: 'Pilz',
    themes: ['nature', 'fantasy'],
    points: sampleSvgPath(
      'M 50 10 C 76 10 90 30 88 48 C 86 55 72 56 62 56 C 62 72 66 84 62 90 C 56 93 44 93 38 90 C 34 84 38 72 38 56 C 28 56 14 55 12 48 C 10 30 24 10 50 10 Z',
      { origin: { x: 50, y: 50 } }
    ),
  },
  {
    id: 'tree',
    name: 'Tanne',
    themes: ['nature', 'seasons'],
    points: sampleSvgPath(
      'M 50 8 L 70 32 L 58 32 L 78 54 L 62 54 L 86 76 L 58 76 L 58 92 L 42 92 L 42 76 L 14 76 L 38 54 L 22 54 L 42 32 L 30 32 Z',
      { origin: { x: 50, y: 54 }, minSegDist: 0.03 }
    ),
  },
  {
    id: 'flower',
    name: 'Blume',
    themes: ['nature'],
    points: buildPolarShape(40, (a) => 0.68 + 0.3 * Math.cos(5 * a)),
  },
  {
    id: 'tulip',
    name: 'Tulpe',
    themes: ['nature'],
    points: sampleSvgPath(
      'M 34 12 L 44 26 L 50 10 L 56 26 L 66 12 C 74 26 72 46 56 54 L 56 72 C 66 60 78 54 84 58 C 82 72 70 84 56 88 L 56 92 L 44 92 L 44 88 C 30 84 18 72 16 58 C 22 54 34 60 44 72 L 44 54 C 28 46 26 26 34 12 Z',
      { origin: { x: 50, y: 52 } }
    ),
  },
  {
    id: 'clover',
    name: 'Kleeblatt',
    themes: ['nature', 'seasons'],
    points: buildPolarShape(44, (a) => 0.56 + 0.38 * Math.pow(Math.abs(Math.cos(2 * a)), 0.75)),
  },
  {
    id: 'butterfly',
    name: 'Schmetterling',
    themes: ['nature', 'animals'],
    points: sampleSvgPath(
      'M 50 26 C 54 26 56 30 56 36 C 68 18 88 18 90 34 C 90 46 80 54 68 56 C 78 60 82 74 74 82 C 66 88 56 80 54 70 L 50 84 L 46 70 C 44 80 34 88 26 82 C 18 74 22 60 32 56 C 20 54 10 46 10 34 C 12 18 32 18 44 36 C 44 30 46 26 50 26 Z',
      { origin: { x: 50, y: 52 } }
    ),
  },
  {
    id: 'bee',
    name: 'Biene',
    themes: ['nature', 'animals'],
    points: sampleSvgPath(
      'M 50 14 C 57 14 60 22 58 28 C 72 20 88 26 86 40 C 84 48 72 52 64 52 C 66 68 60 84 50 92 C 40 84 34 68 36 52 C 28 52 16 48 14 40 C 12 26 28 20 42 28 C 40 22 43 14 50 14 Z',
      { origin: { x: 50, y: 46 } }
    ),
  },

  // ==================== MEER & KÜSTE ====================
  {
    id: 'fish',
    name: 'Fisch',
    themes: ['sea', 'animals'],
    points: sampleSvgPath(
      'M 92 50 C 78 30 56 22 34 32 C 24 22 14 20 8 24 C 14 36 16 44 16 50 C 16 56 14 64 8 76 C 14 80 24 78 34 68 C 56 78 78 70 92 50 Z',
      { origin: { x: 46, y: 50 } }
    ),
  },
  {
    id: 'whale',
    name: 'Wal',
    themes: ['sea', 'animals'],
    points: sampleSvgPath(
      'M 10 58 C 10 34 30 24 54 28 C 66 30 72 40 74 48 C 76 38 80 28 90 26 C 92 34 88 44 82 48 C 90 52 94 60 90 68 C 82 68 74 62 72 58 C 62 74 10 76 10 58 Z',
      { origin: { x: 48, y: 52 } }
    ),
  },
  {
    id: 'turtle',
    name: 'Schildkröte',
    themes: ['sea', 'animals'],
    points: sampleSvgPath(
      'M 50 12 C 56 12 58 20 56 28 L 82 26 C 84 36 78 44 70 48 C 72 56 70 64 68 70 L 76 84 C 66 86 60 80 56 76 L 50 88 L 44 76 C 40 80 34 86 24 84 L 32 70 C 30 64 28 56 30 48 C 22 44 16 36 18 26 L 44 28 C 42 20 44 12 50 12 Z',
      { origin: { x: 50, y: 50 } }
    ),
  },
  {
    id: 'starfish',
    name: 'Seestern',
    themes: ['sea'],
    points: buildPolarShape(40, (a) => 0.62 + 0.36 * Math.cos(5 * a)),
  },
  {
    id: 'shell',
    name: 'Muschel',
    themes: ['sea'],
    points: sampleSvgPath(
      'M 50 14 C 74 14 90 32 88 54 C 86 68 74 76 62 78 L 66 88 L 34 88 L 38 78 C 26 76 14 68 12 54 C 10 32 26 14 50 14 Z',
      { origin: { x: 50, y: 52 } }
    ),
  },
  {
    id: 'sailboat',
    name: 'Segelboot',
    themes: ['sea'],
    points: sampleSvgPath(
      'M 52 10 L 82 60 L 56 60 L 56 68 L 88 68 C 82 82 68 88 50 88 C 32 88 18 82 12 68 L 44 68 L 44 60 L 18 60 L 44 22 Z',
      { origin: { x: 50, y: 58 }, minSegDist: 0.03 }
    ),
  },
  {
    id: 'lighthouse',
    name: 'Leuchtturm',
    themes: ['sea'],
    points: sampleSvgPath(
      'M 50 8 L 62 20 L 60 32 L 70 32 L 70 40 L 62 42 L 68 84 L 78 84 L 78 92 L 22 92 L 22 84 L 32 84 L 38 42 L 30 40 L 30 32 L 40 32 L 38 20 Z',
      { origin: { x: 50, y: 56 }, minSegDist: 0.03 }
    ),
  },
  {
    id: 'crab',
    name: 'Krabbe',
    themes: ['sea', 'animals'],
    points: sampleSvgPath(
      'M 32 18 L 42 36 L 58 36 L 68 18 C 78 22 82 32 74 42 L 88 48 L 78 58 L 88 66 L 72 74 C 66 80 58 82 50 82 C 42 82 34 80 28 74 L 12 66 L 22 58 L 12 48 L 26 42 C 18 32 22 22 32 18 Z',
      { origin: { x: 50, y: 54 } }
    ),
  },
  {
    id: 'jellyfish',
    name: 'Qualle',
    themes: ['sea'],
    points: sampleSvgPath(
      'M 50 12 C 76 12 88 30 84 50 C 78 54 72 52 68 50 L 70 86 L 60 66 L 54 88 L 46 88 L 40 66 L 30 86 L 32 50 C 28 52 22 54 16 50 C 12 30 24 12 50 12 Z',
      { origin: { x: 50, y: 42 } }
    ),
  },
  {
    id: 'dolphin',
    name: 'Delfin',
    themes: ['sea', 'animals'],
    points: sampleSvgPath(
      'M 14 58 C 20 36 40 24 58 24 L 62 12 L 68 24 C 80 28 88 40 92 48 L 74 52 C 66 64 50 72 34 70 L 22 84 L 24 68 C 16 68 10 64 14 58 Z',
      { origin: { x: 50, y: 48 } }
    ),
  },

  // ==================== TIERE ====================
  {
    id: 'cat',
    name: 'Katze',
    themes: ['animals'],
    points: sampleSvgPath(
      'M 26 14 L 36 28 L 52 28 L 62 14 C 66 26 64 38 58 46 C 66 56 68 68 64 78 C 72 78 78 70 76 58 C 74 48 80 42 86 44 C 92 48 90 66 84 78 C 78 86 68 90 56 90 L 24 90 C 16 80 18 60 28 46 C 22 38 22 26 26 14 Z',
      { origin: { x: 48, y: 56 } }
    ),
  },
  {
    id: 'dog',
    name: 'Hund',
    themes: ['animals'],
    points: sampleSvgPath(
      'M 28 18 C 36 16 42 22 44 28 L 56 28 C 58 22 64 16 72 18 C 82 22 86 38 78 48 L 70 50 C 76 62 76 78 68 88 L 32 88 C 24 78 24 62 30 50 L 22 48 C 14 38 18 22 28 18 Z',
      { origin: { x: 50, y: 54 } }
    ),
  },
  {
    id: 'owl',
    name: 'Eule',
    themes: ['animals', 'nature'],
    points: sampleSvgPath(
      'M 30 14 L 42 22 L 58 22 L 70 14 C 74 24 74 34 70 42 C 78 54 76 74 64 86 L 56 92 L 44 92 L 36 86 C 24 74 22 54 30 42 C 26 34 26 24 30 14 Z',
      { origin: { x: 50, y: 54 } }
    ),
  },
  {
    id: 'fox',
    name: 'Fuchs',
    themes: ['animals', 'nature'],
    points: sampleSvgPath(
      'M 24 14 L 42 26 L 58 26 L 76 14 L 78 40 C 86 48 86 58 76 66 L 50 88 L 24 66 C 14 58 14 48 22 40 Z',
      { origin: { x: 50, y: 50 }, minSegDist: 0.03 }
    ),
  },
  {
    id: 'bird',
    name: 'Vogel',
    themes: ['animals', 'sky'],
    points: sampleSvgPath(
      'M 54 16 C 64 16 70 22 72 30 L 86 34 L 74 42 C 74 58 62 72 44 76 L 34 86 L 28 74 L 14 68 L 28 56 C 22 42 26 26 38 20 C 44 17 49 16 54 16 Z',
      { origin: { x: 50, y: 48 } }
    ),
  },
  {
    id: 'swan',
    name: 'Schwan',
    themes: ['animals', 'nature'],
    points: sampleSvgPath(
      'M 68 12 C 78 12 84 18 82 26 L 90 30 L 78 36 C 72 36 68 42 70 50 C 72 56 76 60 82 64 C 86 72 78 84 64 88 L 28 88 C 16 84 12 72 18 60 C 26 48 40 48 52 54 C 54 44 52 30 56 20 C 58 14 62 12 68 12 Z',
      { origin: { x: 52, y: 60 } }
    ),
  },
  {
    id: 'rabbit',
    name: 'Hase',
    themes: ['animals', 'seasons'],
    points: sampleSvgPath(
      'M 48 10 C 56 10 58 22 54 34 L 60 14 C 68 14 70 26 64 40 C 74 46 76 58 68 66 C 72 74 72 84 64 88 L 26 88 C 18 84 16 74 22 68 C 18 64 20 56 26 56 C 30 46 38 40 44 36 C 42 24 42 10 48 10 Z',
      { origin: { x: 48, y: 56 } }
    ),
  },
  {
    id: 'bear',
    name: 'Bär',
    themes: ['animals', 'nature'],
    points: sampleSvgPath(
      'M 28 16 C 34 14 40 18 42 24 L 58 24 C 60 18 66 14 72 16 C 80 18 82 28 76 34 C 82 44 82 60 74 72 C 72 82 62 88 50 88 C 38 88 28 82 26 72 C 18 60 18 44 24 34 C 18 28 20 18 28 16 Z',
      { origin: { x: 50, y: 54 } }
    ),
  },
  {
    id: 'paw',
    name: 'Pfote',
    themes: ['animals'],
    points: sampleSvgPath(
      'M 36 16 L 44 26 L 46 36 L 54 36 L 56 26 L 64 16 C 72 18 72 30 66 40 L 82 38 C 86 46 80 56 68 60 C 72 72 68 86 50 86 C 32 86 28 72 32 60 C 20 56 14 46 18 38 L 34 40 C 28 30 28 18 36 16 Z',
      { origin: { x: 50, y: 54 } }
    ),
  },
  {
    id: 'penguin',
    name: 'Pinguin',
    themes: ['animals', 'seasons'],
    points: sampleSvgPath(
      'M 50 12 C 62 12 68 22 66 36 C 76 46 82 60 76 74 L 66 76 L 68 88 L 54 88 L 52 82 L 48 82 L 46 88 L 32 88 L 34 76 L 24 74 C 18 60 24 46 34 36 C 32 22 38 12 50 12 Z',
      { origin: { x: 50, y: 52 } }
    ),
  },

  // ==================== HIMMEL & KOSMOS ====================
  {
    id: 'star',
    name: 'Stern',
    themes: ['sky', 'seasons'],
    points: buildStarPoints(5, 0.46),
  },
  {
    id: 'north_star',
    name: 'Polarstern',
    themes: ['sky', 'fantasy'],
    points: buildPolarShape(32, (a) => 0.45 + 0.55 * Math.pow(Math.abs(Math.cos(2 * a)), 2.2), 1, 1, 0.03),
  },
  {
    id: 'sun',
    name: 'Sonne',
    themes: ['sky', 'nature'],
    points: buildPolarShape(48, (a) => 0.72 + 0.28 * Math.cos(8 * a), 1, 1, 0.035),
  },
  {
    id: 'cloud',
    name: 'Wolke',
    themes: ['sky'],
    points: sampleSvgPath(
      'M 48 22 C 60 22 68 30 70 40 C 82 40 90 48 88 60 C 86 70 76 74 66 74 L 30 74 C 18 74 10 66 12 54 C 14 44 22 38 30 38 C 32 28 38 22 48 22 Z',
      { origin: { x: 50, y: 52 } }
    ),
  },
  {
    id: 'rocket',
    name: 'Rakete',
    themes: ['sky'],
    points: sampleSvgPath(
      'M 50 8 C 64 22 68 42 66 64 L 78 78 L 62 78 L 56 90 L 44 90 L 38 78 L 22 78 L 34 64 C 32 42 36 22 50 8 Z',
      { origin: { x: 50, y: 54 } }
    ),
  },
  {
    id: 'balloon',
    name: 'Heißluftballon',
    themes: ['sky'],
    points: sampleSvgPath(
      'M 50 10 C 74 10 86 28 80 50 C 74 66 60 74 56 80 L 58 90 L 42 90 L 44 80 C 40 74 26 66 20 50 C 14 28 26 10 50 10 Z',
      { origin: { x: 50, y: 48 } }
    ),
  },
  {
    id: 'saturn',
    name: 'Saturn',
    themes: ['sky'],
    points: sampleSvgPath(
      'M 50 24 C 60 24 68 30 72 38 L 92 34 C 94 40 86 48 76 54 C 74 66 64 76 50 76 C 40 76 32 70 28 62 L 8 66 C 6 60 14 52 24 46 C 26 34 36 24 50 24 Z',
      { origin: { x: 50, y: 50 } }
    ),
  },
  {
    id: 'comet',
    name: 'Komet',
    themes: ['sky'],
    points: sampleSvgPath(
      'M 78 14 L 84 36 L 74 44 L 88 54 L 68 62 C 66 76 54 86 38 86 C 22 86 12 74 14 58 C 16 44 26 36 40 34 L 54 16 L 62 28 Z',
      { origin: { x: 46, y: 54 } }
    ),
  },
  {
    id: 'airplane',
    name: 'Flugzeug',
    themes: ['sky'],
    points: sampleSvgPath(
      'M 50 8 C 56 8 58 18 58 34 L 90 48 L 90 58 L 58 54 L 58 74 L 74 82 L 74 90 L 50 86 L 26 90 L 26 82 L 42 74 L 42 54 L 10 58 L 10 48 L 42 34 C 42 18 44 8 50 8 Z',
      { origin: { x: 50, y: 50 }, minSegDist: 0.03 }
    ),
  },

  // ==================== MÄRCHEN & MAGIE ====================
  {
    id: 'crown',
    name: 'Krone',
    themes: ['fantasy'],
    points: sampleSvgPath(
      'M 50 16 L 64 40 L 88 26 L 82 76 C 64 82 36 82 18 76 L 12 26 L 36 40 Z',
      { origin: { x: 50, y: 54 }, minSegDist: 0.03 }
    ),
  },
  {
    id: 'castle',
    name: 'Schloss',
    themes: ['fantasy'],
    points: sampleSvgPath(
      'M 50 8 L 60 24 L 60 40 L 68 40 L 68 28 L 76 18 L 84 28 L 84 88 L 16 88 L 16 28 L 24 18 L 32 28 L 32 40 L 40 40 L 40 24 Z',
      { origin: { x: 50, y: 54 }, minSegDist: 0.03 }
    ),
  },
  {
    id: 'crystal',
    name: 'Kristall',
    themes: ['fantasy'],
    points: sampleSvgPath(
      'M 50 6 L 74 30 L 68 74 L 50 94 L 32 74 L 26 30 Z',
      { origin: { x: 50, y: 50 }, minSegDist: 0.03 }
    ),
  },
  {
    id: 'heart',
    name: 'Herz',
    themes: ['fantasy', 'seasons'],
    points: buildHeartPoints(),
  },
  {
    id: 'wizard_hat',
    name: 'Zauberhut',
    themes: ['fantasy'],
    points: sampleSvgPath(
      'M 54 10 C 60 28 64 48 68 68 C 82 70 90 76 88 82 C 74 88 26 88 12 82 C 10 76 18 70 32 68 C 36 48 44 26 54 10 Z',
      { origin: { x: 50, y: 66 } }
    ),
  },
  {
    id: 'shield',
    name: 'Wappenschild',
    themes: ['fantasy'],
    points: sampleSvgPath(
      'M 50 12 C 66 12 78 16 84 22 C 84 52 74 74 50 90 C 26 74 16 52 16 22 C 22 16 34 12 50 12 Z',
      { origin: { x: 50, y: 48 } }
    ),
  },
  {
    id: 'chalice',
    name: 'Kelch',
    themes: ['fantasy'],
    points: sampleSvgPath(
      'M 24 14 L 76 14 C 76 38 66 52 56 56 L 56 76 L 74 82 L 74 90 L 26 90 L 26 82 L 44 76 L 44 56 C 34 52 24 38 24 14 Z',
      { origin: { x: 50, y: 50 }, minSegDist: 0.03 }
    ),
  },
  {
    id: 'feather',
    name: 'Feder',
    themes: ['fantasy', 'animals'],
    points: sampleSvgPath(
      'M 50 8 C 66 20 72 42 66 64 C 62 74 56 80 52 84 L 52 94 L 48 94 L 48 84 C 44 80 38 74 34 64 C 28 42 34 20 50 8 Z',
      { origin: { x: 50, y: 50 } }
    ),
  },
  {
    id: 'diamond',
    name: 'Diamant',
    themes: ['fantasy'],
    points: sampleSvgPath(
      'M 26 20 L 74 20 L 90 42 L 50 88 L 10 42 Z',
      { origin: { x: 50, y: 46 }, minSegDist: 0.03 }
    ),
  },

  // ==================== JAHRESZEITEN & FESTE ====================
  {
    id: 'snowflake',
    name: 'Schneeflocke',
    themes: ['seasons'],
    points: buildPolarShape(48, (a) => 0.56 + 0.42 * Math.pow(Math.abs(Math.cos(3 * a)), 1.6), 1, 1, 0.035),
  },
  {
    id: 'pumpkin',
    name: 'Kürbis',
    themes: ['seasons', 'nature'],
    points: sampleSvgPath(
      'M 46 12 L 54 12 L 55 24 C 74 22 88 36 88 56 C 88 76 72 88 50 88 C 28 88 12 76 12 56 C 12 36 26 22 45 24 Z',
      { origin: { x: 50, y: 54 } }
    ),
  },
  {
    id: 'bell',
    name: 'Glocke',
    themes: ['seasons'],
    points: sampleSvgPath(
      'M 50 10 C 64 10 72 22 72 42 C 74 58 80 68 86 74 L 58 76 C 58 84 54 90 50 90 C 46 90 42 84 42 76 L 14 74 C 20 68 26 58 28 42 C 28 22 36 10 50 10 Z',
      { origin: { x: 50, y: 52 } }
    ),
  },
  {
    id: 'gift',
    name: 'Geschenk',
    themes: ['seasons'],
    points: sampleSvgPath(
      'M 32 12 C 42 12 48 20 50 28 C 52 20 58 12 68 12 C 76 12 78 24 68 30 L 84 30 L 84 88 L 16 88 L 16 30 L 32 30 C 22 24 24 12 32 12 Z',
      { origin: { x: 50, y: 52 }, minSegDist: 0.03 }
    ),
  },
  {
    id: 'snowman',
    name: 'Schneemann',
    themes: ['seasons'],
    points: sampleSvgPath(
      'M 36 10 L 64 10 L 64 22 L 74 22 L 74 28 L 62 28 C 68 34 68 44 60 50 C 74 56 80 72 72 82 C 66 88 58 90 50 90 C 42 90 34 88 28 82 C 20 72 26 56 40 50 C 32 44 32 34 38 28 L 26 28 L 26 22 L 36 22 Z',
      { origin: { x: 50, y: 54 } }
    ),
  },
  {
    id: 'house',
    name: 'Häuschen',
    themes: ['seasons', 'everyday'],
    points: sampleSvgPath(
      'M 50 12 L 66 26 L 66 16 L 76 16 L 76 34 L 90 46 L 80 48 L 80 88 L 20 88 L 20 48 L 10 46 Z',
      { origin: { x: 50, y: 56 }, minSegDist: 0.03 }
    ),
  },

  // ==================== IKONISCHE (NICHT-STERNFÖRMIGE) SILHOUETTEN ====================
  {
    id: 'crescent_moon',
    name: 'Mondsichel',
    themes: ['sky'],
    points: sampleSvgPath(
      'M 64 12 C 42 14 26 30 26 50 C 26 70 42 86 64 88 C 72 88 76 82 70 76 C 54 74 44 64 44 50 C 44 36 54 26 70 24 C 76 18 72 12 64 12 Z',
      { origin: { x: 50, y: 50 } }
    ),
  },
  {
    id: 'anchor',
    name: 'Anker',
    themes: ['sea'],
    points: sampleSvgPath(
      'M 50 10 C 57 10 62 15 62 22 C 62 26 59 30 56 32 L 56 36 L 72 36 L 72 46 L 56 46 L 56 74 C 66 72 74 66 78 58 L 88 64 C 82 80 68 90 50 90 C 32 90 18 80 12 64 L 22 58 C 26 66 34 72 44 74 L 44 46 L 28 46 L 28 36 L 44 36 L 44 32 C 41 30 38 26 38 22 C 38 15 43 10 50 10 Z',
      { origin: { x: 50, y: 50 }, minSegDist: 0.03 }
    ),
  },
  {
    id: 'seahorse',
    name: 'Seepferdchen',
    themes: ['sea', 'animals'],
    points: sampleSvgPath(
      'M 48 10 C 62 10 70 18 70 28 L 86 30 L 84 40 L 66 40 C 66 48 74 56 72 68 C 70 80 58 90 44 90 C 32 90 24 82 24 72 C 24 64 32 60 38 64 C 42 68 40 76 46 76 C 52 76 56 70 54 62 C 50 54 38 52 38 42 C 38 36 42 30 36 26 C 32 22 36 10 48 10 Z',
      { origin: { x: 52, y: 50 } }
    ),
  },
  {
    id: 'elephant',
    name: 'Elefant',
    themes: ['animals'],
    points: sampleSvgPath(
      'M 26 24 C 36 18 52 18 64 24 C 76 28 84 40 84 54 C 84 68 78 78 72 78 C 68 78 66 72 68 64 C 66 64 62 66 60 72 L 60 88 L 46 88 L 46 72 L 36 72 L 36 88 L 22 88 L 22 68 C 14 64 10 54 12 42 C 14 32 18 28 26 24 Z',
      { origin: { x: 48, y: 54 } }
    ),
  },
  {
    id: 'flamingo',
    name: 'Flamingo',
    themes: ['animals', 'nature'],
    points: sampleSvgPath(
      'M 64 10 C 74 10 80 18 78 28 L 88 32 L 76 38 C 72 44 62 46 60 54 C 58 62 64 68 62 76 C 60 84 48 90 36 90 C 26 90 18 82 18 72 C 18 60 30 54 44 54 C 48 54 48 44 50 34 C 52 20 54 10 64 10 Z',
      { origin: { x: 50, y: 52 } }
    ),
  },
  {
    id: 'squirrel',
    name: 'Eichhörnchen',
    themes: ['animals', 'nature'],
    points: sampleSvgPath(
      'M 34 14 C 20 14 12 28 14 48 C 16 66 26 82 44 86 L 68 86 L 68 74 L 60 72 C 66 64 68 54 64 46 L 76 42 C 80 34 74 24 64 24 L 58 18 L 54 26 C 48 28 46 36 48 44 C 46 54 38 62 34 56 C 30 48 34 32 42 22 C 44 16 40 14 34 14 Z',
      { origin: { x: 46, y: 52 } }
    ),
  },
  {
    id: 'deer',
    name: 'Hirsch',
    themes: ['animals', 'nature', 'seasons'],
    points: sampleSvgPath(
      'M 28 12 L 38 28 L 46 22 L 46 34 L 54 34 L 54 22 L 62 28 L 72 12 L 78 16 L 68 38 L 78 46 L 64 54 L 62 88 L 48 88 L 46 70 L 36 88 L 24 88 L 28 54 L 22 46 L 32 38 L 22 16 Z',
      { origin: { x: 50, y: 52 }, minSegDist: 0.03 }
    ),
  },
  {
    id: 'dragon',
    name: 'Drache',
    themes: ['fantasy'],
    points: sampleSvgPath(
      'M 28 16 L 44 26 L 56 18 L 62 30 L 82 24 L 74 42 L 88 50 L 70 58 C 72 72 64 84 48 88 L 28 88 L 36 74 L 14 70 L 28 56 C 20 46 18 30 28 16 Z',
      { origin: { x: 50, y: 54 }, minSegDist: 0.03 }
    ),
  },
  {
    id: 'unicorn',
    name: 'Einhorn',
    themes: ['fantasy'],
    points: sampleSvgPath(
      'M 64 8 L 62 26 L 82 36 L 78 46 L 62 46 C 64 56 70 68 68 86 L 54 86 L 50 68 L 38 86 L 24 86 L 28 58 C 20 50 22 36 32 28 L 48 22 L 54 12 Z',
      { origin: { x: 50, y: 50 }, minSegDist: 0.03 }
    ),
  },
  {
    id: 'key',
    name: 'Schlüssel',
    themes: ['fantasy', 'everyday'],
    points: sampleSvgPath(
      'M 50 10 C 64 10 74 20 74 34 C 74 44 67 52 58 55 L 58 88 L 44 88 L 44 80 L 34 80 L 34 70 L 44 70 L 44 64 L 36 64 L 36 55 C 29 51 26 43 26 34 C 26 20 36 10 50 10 Z',
      { origin: { x: 50, y: 48 }, minSegDist: 0.03 }
    ),
  },
  {
    id: 'candy_cane',
    name: 'Zuckerstange',
    themes: ['seasons'],
    points: sampleSvgPath(
      'M 52 10 C 68 10 80 22 80 38 C 80 46 74 50 66 50 C 58 50 56 44 56 38 C 56 30 50 26 44 26 C 36 26 32 32 32 40 L 32 82 C 32 88 26 90 22 90 C 16 90 14 86 14 80 L 14 40 C 14 22 30 10 52 10 Z',
      { origin: { x: 46, y: 48 } }
    ),
  },
  {
    id: 'music_note',
    name: 'Musiknote',
    themes: ['everyday'],
    points: sampleSvgPath(
      'M 54 12 L 80 22 L 80 36 L 62 30 L 62 72 C 62 82 50 90 36 90 C 22 90 14 82 14 72 C 14 62 24 54 38 54 C 42 54 44 55 46 56 L 46 18 C 46 13 50 11 54 12 Z',
      { origin: { x: 46, y: 54 }, minSegDist: 0.03 }
    ),
  },
  {
    id: 'guitar',
    name: 'Gitarre',
    themes: ['everyday'],
    points: sampleSvgPath(
      'M 50 8 L 58 8 L 58 34 C 66 36 72 42 70 50 C 68 54 66 56 70 60 C 78 66 80 78 72 86 C 64 92 36 92 28 86 C 20 78 22 66 30 60 C 34 56 32 54 30 50 C 28 42 34 36 42 34 L 42 8 Z',
      { origin: { x: 50, y: 54 } }
    ),
  },
  {
    id: 'coffee_cup',
    name: 'Kaffeetasse',
    themes: ['everyday'],
    points: sampleSvgPath(
      'M 18 26 L 68 26 L 68 34 C 82 34 90 42 90 54 C 90 66 82 74 68 74 L 64 74 C 60 82 52 86 42 86 C 28 86 18 76 18 60 Z',
      { origin: { x: 50, y: 54 }, minSegDist: 0.03 }
    ),
  },
  {
    id: 'teapot',
    name: 'Teekanne',
    themes: ['everyday'],
    points: sampleSvgPath(
      'M 50 14 C 56 14 60 18 58 24 L 66 26 C 72 32 76 40 76 48 L 88 38 L 90 50 L 76 62 C 74 74 64 84 50 84 C 36 84 26 74 24 62 L 10 56 C 10 42 18 34 28 34 L 42 24 C 40 18 44 14 50 14 Z',
      { origin: { x: 50, y: 50 } }
    ),
  },
  {
    id: 'umbrella',
    name: 'Regenschirm',
    themes: ['everyday', 'seasons'],
    points: sampleSvgPath(
      'M 50 10 C 76 10 90 28 90 48 L 58 48 L 58 76 C 58 86 50 92 40 92 C 30 92 26 84 28 76 L 38 76 C 38 80 42 82 44 80 C 46 78 46 76 46 72 L 46 48 L 10 48 C 10 28 24 10 50 10 Z',
      { origin: { x: 50, y: 42 }, minSegDist: 0.03 }
    ),
  },
  {
    id: 'violin',
    name: 'Geige',
    themes: ['everyday'],
    points: sampleSvgPath(
      'M 50 8 C 56 8 58 14 56 20 L 56 32 C 68 34 74 42 70 50 C 66 56 64 58 70 64 C 78 72 76 86 64 90 L 36 90 C 24 86 22 72 30 64 C 36 58 34 56 30 50 C 26 42 32 34 44 32 L 44 20 C 42 14 44 8 50 8 Z',
      { origin: { x: 50, y: 52 } }
    ),
  },
  {
    id: 'snail',
    name: 'Schnecke',
    themes: ['nature', 'animals'],
    points: sampleSvgPath(
      'M 42 22 C 58 22 70 34 70 50 C 70 56 68 62 64 66 L 76 66 L 80 44 L 88 44 L 84 66 L 92 74 C 92 84 82 88 70 88 L 16 88 C 10 88 10 78 18 76 C 14 68 14 58 14 50 C 14 34 26 22 42 22 Z',
      { origin: { x: 48, y: 58 } }
    ),
  },
  {
    id: 'horse',
    name: 'Pferd',
    themes: ['animals'],
    points: sampleSvgPath(
      'M 68 10 L 76 22 L 90 36 L 84 46 L 68 42 C 66 52 68 62 66 72 L 66 88 L 52 88 L 52 72 L 36 72 L 36 88 L 22 88 L 22 66 C 14 68 10 60 12 50 C 14 42 20 38 28 38 L 48 36 C 52 26 56 16 68 10 Z',
      { origin: { x: 50, y: 52 }, minSegDist: 0.03 }
    ),
  },
  {
    id: 'giraffe',
    name: 'Giraffe',
    themes: ['animals'],
    points: sampleSvgPath(
      'M 64 8 L 72 8 L 72 18 L 88 22 L 86 32 L 70 30 L 62 56 L 62 88 L 48 88 L 48 70 L 34 70 L 34 88 L 20 88 L 22 60 C 14 58 12 50 18 46 C 28 42 40 42 48 44 L 56 16 Z',
      { origin: { x: 50, y: 52 }, minSegDist: 0.03 }
    ),
  },
  {
    id: 'octopus',
    name: 'Krake',
    themes: ['sea', 'animals'],
    points: sampleSvgPath(
      'M 50 10 C 70 10 80 26 76 46 C 84 52 90 64 86 76 C 80 82 72 76 70 66 L 66 86 L 56 86 L 54 66 L 46 66 L 44 86 L 34 86 L 30 66 C 28 76 20 82 14 76 C 10 64 16 52 24 46 C 20 26 30 10 50 10 Z',
      { origin: { x: 50, y: 46 } }
    ),
  },
  {
    id: 'seagull',
    name: 'Möwe',
    themes: ['sea', 'sky', 'animals'],
    points: sampleSvgPath(
      'M 10 38 C 24 22 40 24 50 38 C 60 24 76 22 90 38 C 78 46 66 50 56 50 L 66 64 L 50 60 L 34 64 L 44 50 C 34 50 22 46 10 38 Z',
      { origin: { x: 50, y: 46 } }
    ),
  },
  {
    id: 'shooting_star',
    name: 'Sternschnuppe',
    themes: ['sky', 'seasons'],
    points: sampleSvgPath(
      'M 68 12 L 74 30 L 92 32 L 78 44 L 82 62 L 66 52 L 50 62 L 54 46 L 14 78 L 28 56 L 12 52 L 48 36 L 54 24 Z',
      { origin: { x: 54, y: 42 }, minSegDist: 0.03 }
    ),
  },
  {
    id: 'ufo',
    name: 'UFO',
    themes: ['sky'],
    points: sampleSvgPath(
      'M 50 20 C 64 20 72 30 74 42 C 86 46 92 54 90 62 C 84 70 68 74 50 74 C 32 74 16 70 10 62 C 8 54 14 46 26 42 C 28 30 36 20 50 20 Z',
      { origin: { x: 50, y: 50 } }
    ),
  },
  {
    id: 'magic_lamp',
    name: 'Wunderlampe',
    themes: ['fantasy'],
    points: sampleSvgPath(
      'M 50 26 C 60 26 66 34 66 44 L 88 30 L 92 40 L 72 58 C 68 68 60 74 54 76 L 68 86 L 68 90 L 32 90 L 32 86 L 44 76 C 34 74 26 68 22 58 C 12 56 8 44 14 36 C 20 30 30 34 32 42 C 34 32 40 26 50 26 Z',
      { origin: { x: 50, y: 56 } }
    ),
  },
  {
    id: 'sword',
    name: 'Schwert',
    themes: ['fantasy'],
    points: sampleSvgPath(
      'M 50 8 L 60 22 L 58 60 L 78 60 L 78 70 L 58 70 L 58 84 L 64 90 L 36 90 L 42 84 L 42 70 L 22 70 L 22 60 L 42 60 L 40 22 Z',
      { origin: { x: 50, y: 54 }, minSegDist: 0.03 }
    ),
  },
  {
    id: 'sleigh',
    name: 'Schlitten',
    themes: ['seasons'],
    points: sampleSvgPath(
      'M 18 28 L 32 28 C 36 42 48 48 64 48 L 80 48 L 76 68 L 88 62 L 92 70 C 86 80 76 84 64 84 L 22 84 L 22 74 L 30 74 L 30 68 L 16 68 L 14 42 Z',
      { origin: { x: 50, y: 58 }, minSegDist: 0.03 }
    ),
  },
  {
    id: 'stocking',
    name: 'Nikolausstiefel',
    themes: ['seasons'],
    points: sampleSvgPath(
      'M 34 12 L 72 12 L 72 28 L 64 30 L 64 60 C 78 62 86 70 84 80 C 82 88 70 90 54 90 L 32 90 C 24 90 22 82 26 74 L 38 56 L 38 30 L 34 28 Z',
      { origin: { x: 52, y: 56 }, minSegDist: 0.03 }
    ),
  },
  {
    id: 'angel',
    name: 'Engel',
    themes: ['seasons', 'fantasy'],
    points: sampleSvgPath(
      'M 50 12 C 58 12 62 18 60 26 C 72 20 88 26 88 42 C 88 52 78 60 66 60 L 76 88 L 24 88 L 34 60 C 22 60 12 52 12 42 C 12 26 28 20 40 26 C 38 18 42 12 50 12 Z',
      { origin: { x: 50, y: 52 } }
    ),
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

/** Verifies that `points` forms a simple (non-self-intersecting) polygon with non-zero area. */
export function isSimplePolygon(points: readonly Point[]): boolean {
  const n = points.length;
  if (n < 3) return false;
  if (Math.abs(signedArea(points)) < 1e-6) return false;

  const ccw = (a: Point, b: Point, c: Point) => (c.y - a.y) * (b.x - a.x) > (b.y - a.y) * (c.x - a.x);
  const segsIntersect = (a1: Point, a2: Point, b1: Point, b2: Point): boolean => {
    if (Math.max(a1.x, a2.x) < Math.min(b1.x, b2.x) - 1e-9) return false;
    if (Math.max(b1.x, b2.x) < Math.min(a1.x, a2.x) - 1e-9) return false;
    if (Math.max(a1.y, a2.y) < Math.min(b1.y, b2.y) - 1e-9) return false;
    if (Math.max(b1.y, b2.y) < Math.min(a1.y, a2.y) - 1e-9) return false;
    return ccw(a1, b1, b2) !== ccw(a2, b1, b2) && ccw(a1, a2, b1) !== ccw(a1, a2, b2);
  };

  for (let i = 0; i < n; i++) {
    const a1 = points[i];
    const a2 = points[(i + 1) % n];
    if (Math.hypot(a2.x - a1.x, a2.y - a1.y) < 1e-5) return false;
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      if (segsIntersect(a1, a2, points[j], points[(j + 1) % n])) return false;
    }
  }
  return true;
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
