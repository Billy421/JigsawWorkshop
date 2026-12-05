import { Point } from './types';

export type WhimsyThemeId =
  | 'mix'
  | 'nature'
  | 'sea'
  | 'animals'
  | 'sky'
  | 'fantasy'
  | 'seasons';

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
    points: buildPolarShape(
      48,
      (a) => {
        // 5-lobed oak leaf silhouette with a short stem at bottom (a = +PI/2)
        const dBottom = Math.abs(Math.atan2(Math.sin(a - Math.PI / 2), Math.cos(a - Math.PI / 2)));
        if (dBottom < 0.14) return 0.92;
        return 0.62 + 0.24 * Math.cos(6 * a) + 0.12 * Math.sin(a);
      },
      0.78,
      1.0,
      0.035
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
      'M 50 6 L 68 30 L 58 44 L 78 52 L 64 54 L 86 74 L 58 68 L 60 94 L 40 94 L 42 68 L 14 74 L 36 54 L 22 52 L 42 44 L 32 30 Z',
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
      'M 34 12 L 44 26 L 50 10 L 56 26 L 66 12 C 74 26 72 44 62 52 L 78 58 C 76 74 64 86 53 92 L 47 92 C 36 86 24 74 22 58 L 38 52 C 28 44 26 26 34 12 Z',
      { origin: { x: 50, y: 62 } }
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
    points: buildPolarShape(
      36,
      (a) => 0.55 + 0.42 * Math.abs(Math.cos(a)) * (1 + 0.35 * Math.sin(a * 2 - 0.6)),
      1.0,
      0.86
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
      'M 12 56 C 12 34 32 24 56 28 C 68 30 74 38 76 46 L 92 48 L 84 56 L 94 68 L 72 64 C 54 76 12 74 12 56 Z',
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
      'M 52 10 L 78 58 L 62 64 L 88 70 C 82 82 70 88 50 88 C 30 88 18 82 12 70 L 38 64 L 22 58 Z',
      { origin: { x: 50, y: 63 }, minSegDist: 0.03 }
    ),
  },
  {
    id: 'lighthouse',
    name: 'Leuchtturm',
    themes: ['sea'],
    points: sampleSvgPath(
      'M 50 8 L 62 20 L 60 32 L 68 34 L 62 42 L 74 92 L 26 92 L 38 42 L 32 34 L 40 32 L 38 20 Z',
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
      'M 28 14 L 40 28 L 60 28 L 72 14 C 76 26 74 40 66 48 C 78 60 80 78 70 88 L 30 88 C 20 78 22 60 34 48 C 26 40 24 26 28 14 Z',
      { origin: { x: 50, y: 56 } }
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
      'M 64 12 C 72 12 76 16 76 22 L 84 24 L 72 44 L 68 54 C 80 60 84 74 76 82 C 64 90 34 90 22 80 C 14 74 14 62 24 54 C 32 50 42 52 50 54 C 52 44 54 28 56 20 C 58 15 60 12 64 12 Z',
      { origin: { x: 56, y: 64 } }
    ),
  },
  {
    id: 'rabbit',
    name: 'Hase',
    themes: ['animals', 'seasons'],
    points: sampleSvgPath(
      'M 34 10 L 42 22 L 46 36 L 54 36 L 58 22 L 66 10 C 70 18 66 32 60 42 C 72 52 76 74 66 88 L 34 88 C 24 74 28 52 40 42 C 34 32 30 18 34 10 Z',
      { origin: { x: 50, y: 56 } }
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
      'M 50 8 C 56 8 58 18 58 34 L 90 54 L 90 62 L 58 56 L 64 64 L 76 80 L 70 90 L 50 84 L 30 90 L 24 80 L 36 64 L 42 56 L 10 62 L 10 54 L 42 34 C 42 18 44 8 50 8 Z',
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
      'M 50 8 L 60 26 L 60 40 L 68 36 L 78 26 L 84 40 L 84 88 L 16 88 L 16 40 L 22 26 L 32 36 L 40 40 L 40 26 Z',
      { origin: { x: 50, y: 56 }, minSegDist: 0.03 }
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
      'M 32 14 L 68 14 L 64 38 L 56 56 L 54 64 L 74 86 L 74 90 L 26 90 L 26 86 L 46 64 L 44 56 L 36 38 Z',
      { origin: { x: 50, y: 68 }, minSegDist: 0.03 }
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
      'M 34 16 L 46 22 L 50 28 L 54 22 L 66 16 L 72 22 L 68 30 L 84 30 L 84 86 L 16 86 L 16 30 L 32 30 L 28 22 Z',
      { origin: { x: 50, y: 50 }, minSegDist: 0.03 }
    ),
  },
  {
    id: 'snowman',
    name: 'Schneemann',
    themes: ['seasons'],
    points: sampleSvgPath(
      'M 38 10 L 62 10 L 62 24 L 70 26 L 64 36 C 64 42 62 46 58 48 C 72 54 80 70 72 82 C 66 88 58 90 50 90 C 42 90 34 88 28 82 C 20 70 28 54 42 48 C 38 46 36 42 36 36 L 30 26 L 38 24 Z',
      { origin: { x: 50, y: 54 } }
    ),
  },
  {
    id: 'house',
    name: 'Häuschen',
    themes: ['seasons'],
    points: sampleSvgPath(
      'M 50 12 L 88 46 L 76 50 L 76 86 L 24 86 L 24 50 L 12 46 Z',
      { origin: { x: 50, y: 58 }, minSegDist: 0.03 }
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
