import { Bezier } from './Bezier';
import { WhimsyThemeId, isValidWhimsyTheme } from './WhimsyShapes';
import { Point } from './types';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface StyleOption {
  name: string;
  method: TilePathMethod;
}

interface XmlAttrSource {
  getAttribute(name: string): string | null;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function allPointsFinite(points: readonly Point[]): boolean {
  for (let i = 0; i < points.length; i++) {
    if (!Number.isFinite(points[i].x) || !Number.isFinite(points[i].y)) return false;
  }
  return true;
}

function parseXmlAttrSourceNode(xmlText: string): { tagName: string; source: XmlAttrSource } | null {
  const cleaned = xmlText
    .replace(/<\?[\s\S]*?\?>/g, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .trim();
  const m = cleaned.match(/^<(Classic|Woodcut|OnePoint)\b([^>]*?)\/?>(?:<\/\1>)?$/);
  if (!m) return null;
  const attrs = new Map<string, string>();
  const attrRe = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let am: RegExpExecArray | null;
  while ((am = attrRe.exec(m[2])) !== null) {
    attrs.set(am[1], am[2] ?? am[3] ?? '');
  }
  return {
    tagName: m[1],
    source: { getAttribute: (name: string) => attrs.get(name) ?? null },
  };
}

export abstract class TilePathMethod {
  private static _seed = 12345;
  private static _rand = mulberry32(TilePathMethod._seed);
  private static _current: TilePathMethod;
  private static _methods: TilePathMethod[] = [];
  private static _styles: StyleOption[] = [];

  public static r(min: number, max: number): number {
    return min + TilePathMethod._rand() * (max - min);
  }

  public static rNorm(min: number, max: number, minN: number, maxN: number): number {
    const range = max - min;
    return min + range * minN + range * (maxN - minN) * TilePathMethod._rand();
  }

  public static rb(): boolean {
    return TilePathMethod._rand() < 0.5;
  }

  public static rpm(min: number, max: number): number {
    const v = TilePathMethod.r(min, max);
    return TilePathMethod.rb() ? v : -v;
  }

  public static rpmNorm(min: number, max: number, minN: number, maxN: number): number {
    const v = TilePathMethod.rNorm(min, max, minN, maxN);
    return TilePathMethod.rb() ? v : -v;
  }

  public static newRandom(): void {
    TilePathMethod._seed = Math.floor(Math.random() * 0x7fffffff);
    TilePathMethod.resetRandom();
  }

  public static seedRandom(seed: number): void {
    TilePathMethod._seed = seed;
    TilePathMethod.resetRandom();
  }

  public static resetRandom(): void {
    TilePathMethod._rand = mulberry32(TilePathMethod._seed);
  }

  /** Runs a callback with a temporary deterministic PRNG seed without disturbing global random state. */
  public static withSeed<T>(seed: number, fn: () => T): T {
    const prevSeed = TilePathMethod._seed;
    const prevRand = TilePathMethod._rand;
    TilePathMethod._seed = seed;
    TilePathMethod._rand = mulberry32(seed);
    try {
      return fn();
    } finally {
      TilePathMethod._seed = prevSeed;
      TilePathMethod._rand = prevRand;
    }
  }

  public static get current(): TilePathMethod {
    if (!TilePathMethod._current) {
      TilePathMethod.initDefaults();
    }
    return TilePathMethod._current;
  }

  public static set current(m: TilePathMethod) {
    TilePathMethod._current = m;
  }

  public static get methods(): TilePathMethod[] {
    if (TilePathMethod._methods.length === 0) TilePathMethod.initDefaults();
    return TilePathMethod._methods;
  }

  public static get styles(): StyleOption[] {
    if (TilePathMethod._styles.length === 0) TilePathMethod.initDefaults();
    return TilePathMethod._styles;
  }

  public static findStyleIndex(method: TilePathMethod, ignoreWhimsyTheme = false): number {
    const styles = TilePathMethod.styles;
    const exactIdx = styles.findIndex((s) => s.method.equals(method));
    if (exactIdx >= 0) return exactIdx;
    if (
      ignoreWhimsyTheme &&
      method instanceof TilePathMethodWoodcut &&
      method._whimsies &&
      method._whimsyTheme !== 'mix'
    ) {
      const normalized = method.clone();
      normalized._whimsyTheme = 'mix';
      return styles.findIndex((s) => s.method.equals(normalized));
    }
    return -1;
  }

  public static findStyleName(method: TilePathMethod, ignoreWhimsyTheme = false): string | undefined {
    const idx = TilePathMethod.findStyleIndex(method, ignoreWhimsyTheme);
    return idx >= 0 ? TilePathMethod.styles[idx]?.name : undefined;
  }

  private static initDefaults(): void {
    const onePoint = TilePathMethodOnePoint.instance();
    const classic = TilePathMethodClassic.instance();
    const woodcut = TilePathMethodWoodcut.instance();
    TilePathMethod._methods = [onePoint, classic, woodcut];
    TilePathMethod._current = classic;
    TilePathMethod._styles = [{ name: 'Classic (Default)', method: classic }];
  }

  public static async loadBuiltInStyles(): Promise<void> {
    if (TilePathMethod._styles.length === 0) TilePathMethod.initDefaults();
    const styleFiles = [
      'Ravensburger.jpt',
      'Schmidt.jpt',
      'Clementoni.jpt',
      'Educa.jpt',
      'Jumbo.jpt',
      'Billy.jpt',
      'Wentworth.jpt',
      'Liberty.jpt',
      'Whimsies.jpt',
      'Arrows.jpt',
      'Blocks.jpt',
      'Crumpled.jpt',
      'Fungi.jpt',
      'Octagon.jpt',
      'Quadrangle.jpt',
      'Rectangle.jpt',
      'Rectangular.jpt',
      'Triangles.jpt',
      'Triangular.jpt',
      'Zigzag.jpt',
    ];

    const embeddedStyles = (globalThis as { __JIGSAW_EMBEDDED_STYLES__?: Record<string, string> })
      .__JIGSAW_EMBEDDED_STYLES__;

    const loaded: StyleOption[] = [];
    for (const file of styleFiles) {
      try {
        let xml: string | null = embeddedStyles?.[file] ?? null;
        if (xml === null) {
          const resp = await fetch(`./styles/${file}`);
          if (!resp.ok) continue;
          xml = await resp.text();
        }
        const method = TilePathMethod.deserializeXml(xml);
        if (method) {
          const name = file.replace(/\.jpt$/i, '');
          loaded.push({ name, method });
        }
      } catch {
        // ignore missing style
      }
    }

    if (loaded.length > 0) {
      const wasDefault = TilePathMethod._current === TilePathMethodClassic.instance();
      TilePathMethod._styles = loaded;
      if (wasDefault) {
        TilePathMethod._current = loaded[0].method;
      }
    }
  }

  public static deserializeXml(xmlText: string): TilePathMethod | null {
    if (!xmlText || !xmlText.trim()) return null;

    if (typeof DOMParser !== 'undefined') {
      const parser = new DOMParser();
      const doc = parser.parseFromString(xmlText, 'application/xml');
      if (doc.querySelector('parsererror')) return null;
      const root = doc.documentElement;
      if (!root) return null;

      if (root.tagName === 'Classic') return TilePathMethodClassic.fromElement(root);
      if (root.tagName === 'Woodcut') return TilePathMethodWoodcut.fromElement(root);
      if (root.tagName === 'OnePoint') return TilePathMethodOnePoint.fromElement(root);
      return null;
    }

    const parsed = parseXmlAttrSourceNode(xmlText);
    if (!parsed) return null;
    if (parsed.tagName === 'Classic') return TilePathMethodClassic.fromElement(parsed.source);
    if (parsed.tagName === 'Woodcut') return TilePathMethodWoodcut.fromElement(parsed.source);
    if (parsed.tagName === 'OnePoint') return TilePathMethodOnePoint.fromElement(parsed.source);
    return null;
  }

  public abstract get name(): string;
  public abstract get excess(): number;
  public abstract get variance(): number;
  public abstract setDefault(): void;
  public abstract clone(): TilePathMethod;
  public abstract getPath(s: Point, e: Point, w: number, h: number, dw: number, dh: number, direction: boolean): Point[];
  public abstract serializeXml(): string;

  public equals(other: TilePathMethod): boolean {
    return this.name === other.name && this.serializeXml() === other.serializeXml();
  }

  public getPolygon(width: number, height: number): Point[] {
    const w = Math.trunc(width / (1 + this.excess));
    const h = Math.trunc(height / (1 + this.excess));
    const dw = Math.trunc((w / 2) * this.excess);
    const dh = Math.trunc((h / 2) * this.excess);

    const varV = (d: number) => Math.trunc(d * TilePathMethod.rpm(0, this.variance));

    const tl: Point = { x: dw + varV(dw), y: dh + varV(dh) };
    const tr: Point = { x: w + dw + varV(dw), y: dh + varV(dh) };
    const bl: Point = { x: dw + varV(dw), y: h + dh + varV(dh) };
    const br: Point = { x: w + dw + varV(dw), y: h + dh + varV(dh) };

    const tp = this.getPath(tl, tr, w, h, dw, dh, false);
    const rp = this.getPath(tr, br, w, h, dw, dh, true);
    const bp = this.getPath(br, bl, w, h, dw, dh, false);
    const lp = this.getPath(bl, tl, w, h, dw, dh, true);

    const polygon: Point[] = [];
    for (let i = 0; i < tp.length - 1; i++) polygon.push(tp[i]);
    for (let i = 0; i < rp.length - 1; i++) polygon.push(rp[i]);
    for (let i = 0; i < bp.length - 1; i++) polygon.push(bp[i]);
    for (let i = 0; i < lp.length - 1; i++) polygon.push(lp[i]);
    return polygon;
  }
}

function interpolateBezier(points: Point[], interpolations: number, interpolationDistance: number): Point[] {
  const helpPoints: Point[] = [];
  const count = points.length;
  for (let i = 0; i < count; i++) {
    if (i === 0) {
      helpPoints.push(Bezier.end(interpolationDistance / 2, points[0], points[1]));
    } else if (i === count - 1) {
      helpPoints.push(Bezier.end(interpolationDistance / 2, points[count - 1], points[count - 2]));
    } else {
      const [q0, q1] = Bezier.mid(interpolationDistance / 2, points[i - 1], points[i], points[i + 1]);
      helpPoints.push(q0, q1);
    }
  }

  const newPoints: Point[] = [];
  for (let i = 0; i < count - 1; i++) {
    newPoints.push(points[i]);
    for (let seg = 0; seg < interpolations; seg++) {
      const t = (1 / (interpolations + 1)) * (seg + 1);
      newPoints.push(Bezier.cubic(t, points[i], helpPoints[i * 2], helpPoints[i * 2 + 1], points[i + 1]));
    }
  }
  newPoints.push(points[count - 1]);
  return newPoints;
}

function parseAttrFloat(el: XmlAttrSource, name: string, fallback: number): number {
  const v = el.getAttribute(name);
  if (v == null) return fallback;
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : fallback;
}

function parseAttrInt(el: XmlAttrSource, name: string, fallback: number): number {
  const v = el.getAttribute(name);
  if (v == null) return fallback;
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : fallback;
}

export class TilePathMethodClassic extends TilePathMethod {
  private static _inst: TilePathMethodClassic | null = null;

  public _excess = 0.8;
  public _variance = 0.25;
  public _middle = 0.7;
  public _heightMin = 0.3;
  public _heightMax = 0.8;
  public _breadthMin = 0.2;
  public _breadthMax = 0.75;
  public _breadthHeightMin = 0.55;
  public _breadthHeightMax = 0.85;
  public _waistMin = 0.1;
  public _waistMax = 0.5;
  public _waistHeightMin = 0.35;
  public _waistHeightMax = 0.55;
  public _baseMin = 0.25;
  public _baseMax = 0.5;
  public _wingMin = 0.4;
  public _wingMax = 0.6;
  public _flapMin = 0.0;
  public _flapMax = 0.5;
  public _interpolations = 4;
  public _interpolationDistance = 1 / 3;

  public static instance(): TilePathMethodClassic {
    if (!TilePathMethodClassic._inst) {
      TilePathMethodClassic._inst = new TilePathMethodClassic();
      TilePathMethodClassic._inst.setDefault();
    }
    return TilePathMethodClassic._inst;
  }

  public get name(): string { return 'Classic'; }
  public get excess(): number { return 0.8 * this._excess; }
  public get variance(): number { return 0.8 * this._variance; }

  public setDefault(): void {
    this._excess = 0.8;
    this._variance = 0.25;
    this._middle = 0.7;
    this._heightMin = 0.3;
    this._heightMax = 0.8;
    this._breadthMin = 0.2;
    this._breadthMax = 0.75;
    this._breadthHeightMin = 0.55;
    this._breadthHeightMax = 0.85;
    this._waistMin = 0.1;
    this._waistMax = 0.5;
    this._waistHeightMin = 0.35;
    this._waistHeightMax = 0.55;
    this._baseMin = 0.25;
    this._baseMax = 0.5;
    this._wingMin = 0.4;
    this._wingMax = 0.6;
    this._flapMin = 0.0;
    this._flapMax = 0.5;
    this._interpolations = 4;
    this._interpolationDistance = 1 / 3;
  }

  public clone(): TilePathMethodClassic {
    const m = new TilePathMethodClassic();
    m._excess = this._excess;
    m._variance = this._variance;
    m._middle = this._middle;
    m._heightMin = this._heightMin;
    m._heightMax = this._heightMax;
    m._breadthMin = this._breadthMin;
    m._breadthMax = this._breadthMax;
    m._breadthHeightMin = this._breadthHeightMin;
    m._breadthHeightMax = this._breadthHeightMax;
    m._waistMin = this._waistMin;
    m._waistMax = this._waistMax;
    m._waistHeightMin = this._waistHeightMin;
    m._waistHeightMax = this._waistHeightMax;
    m._baseMin = this._baseMin;
    m._baseMax = this._baseMax;
    m._wingMin = this._wingMin;
    m._wingMax = this._wingMax;
    m._flapMin = this._flapMin;
    m._flapMax = this._flapMax;
    m._interpolations = this._interpolations;
    m._interpolationDistance = this._interpolationDistance;
    return m;
  }

  public getPath(s: Point, e: Point, w: number, h: number, dw: number, dh: number, direction: boolean): Point[] {
    let newPoints: Point[];
    let guard = 0;
    do {
      guard++;
      const d = dw < dh ? dw : dh;
      const vx = e.x - s.x;
      const vy = e.y - s.y;
      const l = Math.sqrt(vx * vx + vy * vy) || 1;
      const nx = vy / l;
      const ny = vx / -l;

      const v5 = 0.5 - TilePathMethod.rpm(0, 0.25 * this._middle);
      const bx = s.x + vx * v5;
      const by = s.y + vy * v5;

      const ns: number[] = [];
      if (Math.abs(nx) > 0.1) {
        ns.push((0 - bx) / nx);
        if (direction) ns.push((dw + dw - bx) / nx);
        if (direction) ns.push((w - bx) / nx);
        ns.push((dw + w + dw - bx) / nx);
      }
      if (Math.abs(ny) > 0.1) {
        ns.push((0 - by) / ny);
        if (!direction) ns.push((dh + dh - by) / ny);
        if (!direction) ns.push((h - by) / ny);
        ns.push((dh + h + dh - by) / ny);
      }

      let n5Min = -Infinity;
      let n5Max = Infinity;
      for (const eachN of ns) {
        if (eachN <= 0 && eachN > n5Min) n5Min = eachN;
        if (eachN >= 0 && eachN < n5Max) n5Max = eachN;
      }

      const n5 = TilePathMethod.rb()
        ? n5Min * TilePathMethod.r(this._heightMin, this._heightMax)
        : n5Max * TilePathMethod.r(this._heightMin, this._heightMax);

      const v4 = v5 - TilePathMethod.rNorm(0.06, 0.19, this._breadthMin, this._breadthMax);
      const n4 = n5 * TilePathMethod.rNorm(0, 1, this._breadthHeightMin, this._breadthHeightMax);

      const v6 = v5 + TilePathMethod.rNorm(0.06, 0.19, this._breadthMin, this._breadthMax);
      const n6 = n5 * TilePathMethod.rNorm(0, 1, this._breadthHeightMin, this._breadthHeightMax);

      const v2Max = (v5 - v4) * 0.9;
      const v2 = v4 + TilePathMethod.rNorm(-v2Max, v2Max, this._baseMin, this._baseMax);
      const n2 = 0;

      const v8Max = (v6 - v5) * 0.9;
      const v8 = v6 - TilePathMethod.rNorm(-v8Max, v8Max, this._baseMin, this._baseMax);
      const n8 = 0;

      const v3 = v4 + (v5 - v4) * TilePathMethod.r(this._waistMin, this._waistMax) * 0.7;
      const n3 = TilePathMethod.rNorm(n2, n4, this._waistHeightMin, this._waistHeightMax);

      const v7 = v6 - (v6 - v5) * TilePathMethod.r(this._waistMin, this._waistMax) * 0.7;
      const n7 = TilePathMethod.rNorm(n8, n6, this._waistHeightMin, this._waistHeightMax);

      const v1 = v2 * TilePathMethod.rNorm(0.2, 0.8, this._wingMin, this._wingMax);
      const n1 = d * v2 * TilePathMethod.rpmNorm(0, 0.6, this._flapMin, this._flapMax);

      const v9 = 1 + (v8 - 1) * TilePathMethod.rNorm(0.2, 0.8, this._wingMin, this._wingMax);
      const n9 = d * (1 - v8) * TilePathMethod.rpmNorm(0, 0.6, this._flapMin, this._flapMax);

      const points: Point[] = [
        { x: s.x, y: s.y },
        { x: s.x + vx * v1 + nx * n1, y: s.y + vy * v1 + ny * n1 },
        { x: s.x + vx * v2 + nx * n2, y: s.y + vy * v2 + ny * n2 },
        { x: s.x + vx * v3 + nx * n3, y: s.y + vy * v3 + ny * n3 },
        { x: s.x + vx * v4 + nx * n4, y: s.y + vy * v4 + ny * n4 },
        { x: s.x + vx * v5 + nx * n5, y: s.y + vy * v5 + ny * n5 },
        { x: s.x + vx * v6 + nx * n6, y: s.y + vy * v6 + ny * n6 },
        { x: s.x + vx * v7 + nx * n7, y: s.y + vy * v7 + ny * n7 },
        { x: s.x + vx * v8 + nx * n8, y: s.y + vy * v8 + ny * n8 },
        { x: s.x + vx * v9 + nx * n9, y: s.y + vy * v9 + ny * n9 },
        { x: e.x, y: e.y },
      ];

      if (this._interpolations === 0) return points;
      newPoints = interpolateBezier(points, this._interpolations, this._interpolationDistance);
    } while (!TilePathMethodClassic.checkPath(newPoints) && guard < 100);

    return newPoints;
  }

  private static checkPath(points: Point[]): boolean {
    if (points.length === 0 || !allPointsFinite(points)) return false;
    const len = points.length;
    const lowerX = Math.min(points[0].x, points[len - 1].x);
    const upperX = Math.max(points[0].x, points[len - 1].x);
    const dX = upperX - lowerX;

    const lowerY = Math.min(points[0].y, points[len - 1].y);
    const upperY = Math.max(points[0].y, points[len - 1].y);
    const dY = upperY - lowerY;

    if (dX > dY) {
      for (let i = 1; i < len - 1; i++) {
        if (points[i].x < lowerX || points[i].x > upperX) return false;
      }
    } else {
      for (let i = 1; i < len - 1; i++) {
        if (points[i].y < lowerY || points[i].y > upperY) return false;
      }
    }
    return true;
  }

  public serializeXml(): string {
    return `<Classic variance="${this._variance}" excess="${this._excess}" middle="${this._middle}" heightMin="${this._heightMin}" heightMax="${this._heightMax}" breadthMin="${this._breadthMin}" breadthMax="${this._breadthMax}" breadthHeightMin="${this._breadthHeightMin}" breadthHeightMax="${this._breadthHeightMax}" waistMin="${this._waistMin}" waistMax="${this._waistMax}" waistHeightMin="${this._waistHeightMin}" waistHeightMax="${this._waistHeightMax}" baseMin="${this._baseMin}" baseMax="${this._baseMax}" wingMin="${this._wingMin}" wingMax="${this._wingMax}" flapMin="${this._flapMin}" flapMax="${this._flapMax}" interpolations="${this._interpolations}" interpolationDistance="${this._interpolationDistance}" />`;
  }

  public static fromElement(el: XmlAttrSource): TilePathMethodClassic {
    const m = new TilePathMethodClassic();
    m.setDefault();
    m._variance = clamp(parseAttrFloat(el, 'variance', m._variance), 0, 1);
    m._excess = clamp(parseAttrFloat(el, 'excess', m._excess), 0.05, 1.5);
    m._middle = parseAttrFloat(el, 'middle', m._middle);
    m._heightMin = parseAttrFloat(el, 'heightMin', m._heightMin);
    m._heightMax = parseAttrFloat(el, 'heightMax', m._heightMax);
    m._breadthMin = parseAttrFloat(el, 'breadthMin', m._breadthMin);
    m._breadthMax = parseAttrFloat(el, 'breadthMax', m._breadthMax);
    m._breadthHeightMin = parseAttrFloat(el, 'breadthHeightMin', m._breadthHeightMin);
    m._breadthHeightMax = parseAttrFloat(el, 'breadthHeightMax', m._breadthHeightMax);
    m._waistMin = parseAttrFloat(el, 'waistMin', m._waistMin);
    m._waistMax = parseAttrFloat(el, 'waistMax', m._waistMax);
    m._waistHeightMin = parseAttrFloat(el, 'waistHeightMin', m._waistHeightMin);
    m._waistHeightMax = parseAttrFloat(el, 'waistHeightMax', m._waistHeightMax);
    m._baseMin = parseAttrFloat(el, 'baseMin', m._baseMin);
    m._baseMax = parseAttrFloat(el, 'baseMax', m._baseMax);
    m._wingMin = parseAttrFloat(el, 'wingMin', m._wingMin);
    m._wingMax = parseAttrFloat(el, 'wingMax', m._wingMax);
    m._flapMin = parseAttrFloat(el, 'flapMin', m._flapMin);
    m._flapMax = parseAttrFloat(el, 'flapMax', m._flapMax);
    const curved = el.getAttribute('curved');
    if (curved != null) {
      m._interpolations = curved.toLowerCase() === 'true' ? 4 : 0;
      m._interpolationDistance = 1 / 3;
    }
    m._interpolations = clamp(parseAttrInt(el, 'interpolations', m._interpolations), 0, 16);
    m._interpolationDistance = clamp(parseAttrFloat(el, 'interpolationDistance', m._interpolationDistance), 0, 1);
    return m;
  }
}

export class TilePathMethodOnePoint extends TilePathMethod {
  private static _inst: TilePathMethodOnePoint | null = null;

  public _variance = 0.5;
  public _excess = 0.3;
  public _middle = 0.7;
  public _heightMin = 0.3;
  public _heightMax = 1.0;
  public _interpolations = 4;
  public _interpolationDistance = 1 / 3;

  public static instance(): TilePathMethodOnePoint {
    if (!TilePathMethodOnePoint._inst) {
      TilePathMethodOnePoint._inst = new TilePathMethodOnePoint();
      TilePathMethodOnePoint._inst.setDefault();
    }
    return TilePathMethodOnePoint._inst;
  }

  public get name(): string { return 'One Point'; }
  public get excess(): number { return this._excess; }
  public get variance(): number { return this._variance; }

  public setDefault(): void {
    this._variance = 0.5;
    this._excess = 0.3;
    this._middle = 0.7;
    this._heightMax = 1.0;
    this._heightMin = 0.3;
    this._interpolations = 4;
    this._interpolationDistance = 1 / 3;
  }

  public clone(): TilePathMethodOnePoint {
    const m = new TilePathMethodOnePoint();
    m._variance = this._variance;
    m._excess = this._excess;
    m._middle = this._middle;
    m._heightMin = this._heightMin;
    m._heightMax = this._heightMax;
    m._interpolations = this._interpolations;
    m._interpolationDistance = this._interpolationDistance;
    return m;
  }

  public getPath(s: Point, e: Point, w: number, h: number, dw: number, dh: number, direction: boolean): Point[] {
    const vx = e.x - s.x;
    const vy = e.y - s.y;
    const l = Math.sqrt(vx * vx + vy * vy) || 1;
    const nx = vy / l;
    const ny = vx / -l;

    const v5 = 0.5 - TilePathMethod.rpm(0, 0.25 * this._middle);
    const bx = s.x + vx * v5;
    const by = s.y + vy * v5;

    const ns: number[] = [];
    if (Math.abs(nx) > 0.1) {
      ns.push((0 - bx) / nx);
      if (direction) ns.push((dw + dw - bx) / nx);
      if (direction) ns.push((w - bx) / nx);
      ns.push((dw + w + dw - bx) / nx);
    }
    if (Math.abs(ny) > 0.1) {
      ns.push((0 - by) / ny);
      if (!direction) ns.push((dh + dh - by) / ny);
      if (!direction) ns.push((h - by) / ny);
      ns.push((dh + h + dh - by) / ny);
    }

    let n5Min = -Infinity;
    let n5Max = Infinity;
    for (const eachN of ns) {
      if (eachN <= 0 && eachN > n5Min) n5Min = eachN;
      if (eachN >= 0 && eachN < n5Max) n5Max = eachN;
    }

    const n5 = TilePathMethod.rb()
      ? n5Min * TilePathMethod.r(this._heightMin, this._heightMax)
      : n5Max * TilePathMethod.r(this._heightMin, this._heightMax);

    const points: Point[] = [
      { x: s.x, y: s.y },
      { x: bx + nx * n5, y: by + ny * n5 },
      { x: e.x, y: e.y },
    ];

    if (this._interpolations === 0) return points;
    return interpolateBezier(points, this._interpolations, this._interpolationDistance);
  }

  public serializeXml(): string {
    return `<OnePoint variance="${this._variance}" excess="${this._excess}" middle="${this._middle}" heightMin="${this._heightMin}" heightMax="${this._heightMax}" interpolations="${this._interpolations}" interpolationDistance="${this._interpolationDistance}" />`;
  }

  public static fromElement(el: XmlAttrSource): TilePathMethodOnePoint {
    const m = new TilePathMethodOnePoint();
    m.setDefault();
    m._variance = clamp(parseAttrFloat(el, 'variance', m._variance), 0, 1);
    m._excess = clamp(parseAttrFloat(el, 'excess', m._excess), 0.05, 1.5);
    m._middle = parseAttrFloat(el, 'middle', m._middle);
    m._heightMin = parseAttrFloat(el, 'heightMin', m._heightMin);
    m._heightMax = parseAttrFloat(el, 'heightMax', m._heightMax);
    const curved = el.getAttribute('curved');
    if (curved != null) {
      m._interpolations = curved.toLowerCase() === 'true' ? 3 : 0;
    }
    m._interpolations = clamp(parseAttrInt(el, 'interpolations', m._interpolations), 0, 16);
    m._interpolationDistance = clamp(parseAttrFloat(el, 'interpolationDistance', m._interpolationDistance), 0, 1);
    return m;
  }
}

function segmentsIntersect(a: Point, b: Point, c: Point, d: Point): boolean {
  if ((a.x === c.x && a.y === c.y) || (a.x === d.x && a.y === d.y) || (b.x === c.x && b.y === c.y) || (b.x === d.x && b.y === d.y)) {
    return false;
  }
  const ccw = (p1: Point, p2: Point, p3: Point) => (p3.y - p1.y) * (p2.x - p1.x) > (p2.y - p1.y) * (p3.x - p1.x);
  return ccw(a, c, d) !== ccw(b, c, d) && ccw(a, b, c) !== ccw(a, b, d);
}

function pathSelfIntersects(points: Point[]): boolean {
  for (let i = 0; i < points.length - 1; i++) {
    for (let j = i + 2; j < points.length - 1; j++) {
      if (segmentsIntersect(points[i], points[i + 1], points[j], points[j + 1])) return true;
    }
  }
  return false;
}

/**
 * Woodcut / laser-cut style puzzle edge generator producing curled asymmetric tabs,
 * S-wave shoulders, and double opposing/crown earlets inspired by Wentworth & Liberty puzzles.
 */
export class TilePathMethodWoodcut extends TilePathMethod {
  private static _inst: TilePathMethodWoodcut | null = null;

  public _excess = 0.72;
  public _variance = 0.35;
  public _middle = 0.45;
  public _heightMin = 0.55;
  public _heightMax = 0.88;
  public _breadthMin = 0.45;
  public _breadthMax = 0.8;
  public _waistMin = 0.45;
  public _waistMax = 0.75;
  public _curl = 0.55;
  public _doubleChance = 0.5;
  public _flatChance = 0;
  public _wave = 0.45;
  public _whimsies = false;
  public _whimsyTheme: WhimsyThemeId = 'mix';
  public _interpolations = 5;
  public _interpolationDistance = 1 / 3;

  public static instance(): TilePathMethodWoodcut {
    if (!TilePathMethodWoodcut._inst) {
      TilePathMethodWoodcut._inst = new TilePathMethodWoodcut();
      TilePathMethodWoodcut._inst.setDefault();
    }
    return TilePathMethodWoodcut._inst;
  }

  public get name(): string { return 'Woodcut'; }
  public get excess(): number { return 0.8 * this._excess; }
  public get variance(): number { return 0.8 * this._variance; }

  public setDefault(): void {
    this._excess = 0.72;
    this._variance = 0.35;
    this._middle = 0.45;
    this._heightMin = 0.55;
    this._heightMax = 0.88;
    this._breadthMin = 0.45;
    this._breadthMax = 0.8;
    this._waistMin = 0.45;
    this._waistMax = 0.75;
    this._curl = 0.55;
    this._doubleChance = 0.5;
    this._flatChance = 0;
    this._wave = 0.45;
    this._whimsies = false;
    this._whimsyTheme = 'mix';
    this._interpolations = 5;
    this._interpolationDistance = 1 / 3;
  }

  public clone(): TilePathMethodWoodcut {
    const m = new TilePathMethodWoodcut();
    m._excess = this._excess;
    m._variance = this._variance;
    m._middle = this._middle;
    m._heightMin = this._heightMin;
    m._heightMax = this._heightMax;
    m._breadthMin = this._breadthMin;
    m._breadthMax = this._breadthMax;
    m._waistMin = this._waistMin;
    m._waistMax = this._waistMax;
    m._curl = this._curl;
    m._doubleChance = this._doubleChance;
    m._flatChance = this._flatChance;
    m._wave = this._wave;
    m._whimsies = this._whimsies;
    m._whimsyTheme = this._whimsyTheme;
    m._interpolations = this._interpolations;
    m._interpolationDistance = this._interpolationDistance;
    return m;
  }

  private static boundAt(
    bx: number,
    by: number,
    nx: number,
    ny: number,
    w: number,
    h: number,
    dw: number,
    dh: number,
    direction: boolean
  ): [number, number] {
    const ns: number[] = [];
    if (Math.abs(nx) > 0.1) {
      ns.push((0 - bx) / nx);
      if (direction) ns.push((dw + dw - bx) / nx);
      if (direction) ns.push((w - bx) / nx);
      ns.push((dw + w + dw - bx) / nx);
    }
    if (Math.abs(ny) > 0.1) {
      ns.push((0 - by) / ny);
      if (!direction) ns.push((dh + dh - by) / ny);
      if (!direction) ns.push((h - by) / ny);
      ns.push((dh + h + dh - by) / ny);
    }
    let nMin = -Infinity;
    let nMax = Infinity;
    for (const eachN of ns) {
      if (eachN <= 0 && eachN > nMin) nMin = eachN;
      if (eachN >= 0 && eachN < nMax) nMax = eachN;
    }
    return [nMin, nMax];
  }

  public getPath(s: Point, e: Point, w: number, h: number, dw: number, dh: number, direction: boolean): Point[] {
    let newPoints: Point[] = [];
    let guard = 0;
    do {
      guard++;
      const d = dw < dh ? dw : dh;
      const vx = e.x - s.x;
      const vy = e.y - s.y;
      const l = Math.sqrt(vx * vx + vy * vy) || 1;
      const nx = vy / l;
      const ny = vx / -l;
      const pt = (v: number, n: number): Point => ({
        x: s.x + vx * v + nx * n,
        y: s.y + vy * v + ny * n,
      });

      let ctrl: Point[];
      if (this._flatChance > 0 && TilePathMethod.r(0, 1) < this._flatChance) {
        const waveAmp = d * 0.22 * this._wave * (TilePathMethod.rb() ? 1 : -1);
        if (Math.abs(waveAmp) < 0.01) {
          ctrl = [pt(0, 0), pt(1, 0)];
        } else {
          const waveAt = (v: number) => waveAmp * Math.sin(Math.PI * 2 * v);
          ctrl = [
            pt(0, 0),
            pt(0.25, waveAt(0.25)),
            pt(0.5, 0),
            pt(0.75, waveAt(0.75)),
            pt(1, 0),
          ];
        }
      } else if (TilePathMethod.r(0, 1) < this._doubleChance) {
        const c1 = 0.30 + TilePathMethod.rpm(0, 0.04 * this._middle);
        const c2 = 0.70 + TilePathMethod.rpm(0, 0.04 * this._middle);
        const side1 = TilePathMethod.rb() ? -1 : 1;
        const side2 = TilePathMethod.r(0, 1) < 0.75 ? -side1 : side1;
        const [min1, max1] = TilePathMethodWoodcut.boundAt(s.x + vx * c1, s.y + vy * c1, nx, ny, w, h, dw, dh, direction);
        const [min2, max2] = TilePathMethodWoodcut.boundAt(s.x + vx * c2, s.y + vy * c2, nx, ny, w, h, dw, dh, direction);
        const h1 = (side1 < 0 ? min1 : max1) * TilePathMethod.r(this._heightMin, this._heightMax) * 0.76;
        const h2 = (side2 < 0 ? min2 : max2) * TilePathMethod.r(this._heightMin, this._heightMax) * 0.76;
        const hw1 = TilePathMethod.rNorm(0.055, 0.09, this._breadthMin, this._breadthMax);
        const hw2 = TilePathMethod.rNorm(0.055, 0.09, this._breadthMin, this._breadthMax);
        const neck1 = Math.max(0.028, hw1 * (1 - TilePathMethod.r(this._waistMin, this._waistMax) * 0.52));
        const neck2 = Math.max(0.028, hw2 * (1 - TilePathMethod.r(this._waistMin, this._waistMax) * 0.52));
        const tilt1 = -hw1 * 0.42 * this._curl;
        const tilt2 = hw2 * 0.42 * this._curl;
        const midWave = d * 0.16 * this._wave * (side1 === side2 ? -side1 : (TilePathMethod.rb() ? 1 : -1));
        ctrl = [
          pt(0, 0),
          pt(Math.max(0.08, c1 - neck1 - hw1 * 0.35), 0),
          pt(c1 - neck1, h1 * 0.30),
          pt(c1 + tilt1 - hw1, h1 * 0.72),
          pt(c1 + tilt1, h1),
          pt(c1 + tilt1 + hw1, h1 * 0.72),
          pt(c1 + neck1, h1 * 0.30),
          pt(c1 + neck1 + hw1 * 0.32, 0),
          pt((c1 + c2) * 0.5, midWave),
          pt(c2 - neck2 - hw2 * 0.32, 0),
          pt(c2 - neck2, h2 * 0.30),
          pt(c2 + tilt2 - hw2, h2 * 0.72),
          pt(c2 + tilt2, h2),
          pt(c2 + tilt2 + hw2, h2 * 0.72),
          pt(c2 + neck2, h2 * 0.30),
          pt(Math.min(0.92, c2 + neck2 + hw2 * 0.35), 0),
          pt(1, 0),
        ];
      } else {
        const v5 = 0.5 - TilePathMethod.rpm(0, 0.22 * this._middle);
        const [nMin, nMax] = TilePathMethodWoodcut.boundAt(s.x + vx * v5, s.y + vy * v5, nx, ny, w, h, dw, dh, direction);
        const n5 = (TilePathMethod.rb() ? nMin : nMax) * TilePathMethod.r(this._heightMin, this._heightMax);
        const waveAmp = d * 0.22 * this._wave * (TilePathMethod.rb() ? 1 : -1);
        const waveAt = (v: number) => waveAmp * Math.sin(Math.PI * 2 * v);
        const curlDir = TilePathMethod.rb() ? 1 : -1;
        const hw = TilePathMethod.rNorm(0.08, 0.155, this._breadthMin, this._breadthMax);
        const tilt = curlDir * hw * TilePathMethod.r(0.3, 0.75) * this._curl;
        const neckHalf = Math.max(0.034, hw * (1 - TilePathMethod.r(this._waistMin, this._waistMax) * 0.58));
        const v3 = v5 - neckHalf;
        const v7 = v5 + neckHalf;
        const v2 = Math.max(0.12, v3 - hw * 0.55);
        const v8 = Math.min(0.88, v7 + hw * 0.55);
        const v1 = v2 * 0.5;
        const v9 = 1 - (1 - v8) * 0.5;
        const v5Top = v5 + tilt;
        const v4 = v5Top - hw * (1 - 0.12 * this._curl * curlDir);
        const v6 = v5Top + hw * (1 + 0.12 * this._curl * curlDir);
        const n4 = n5 * (curlDir > 0 ? 0.66 : 0.78);
        const n6 = n5 * (curlDir > 0 ? 0.78 : 0.66);
        ctrl = [
          pt(0, 0),
          pt(v1, waveAt(v1)),
          pt(v2, waveAt(v2)),
          pt(v3, n5 * 0.28 + waveAt(v3) * 0.35),
          pt(v4, n4),
          pt(v5Top, n5),
          pt(v6, n6),
          pt(v7, n5 * 0.28 + waveAt(v7) * 0.35),
          pt(v8, waveAt(v8)),
          pt(v9, waveAt(v9)),
          pt(1, 0),
        ];
      }

      newPoints = this._interpolations === 0 || ctrl.length <= 2
        ? ctrl
        : interpolateBezier(ctrl, this._interpolations, this._interpolationDistance);
    } while (!TilePathMethodWoodcut.checkPath(newPoints) && guard < 100);

    return newPoints;
  }

  private static checkPath(points: Point[]): boolean {
    if (points.length === 0 || !allPointsFinite(points)) return false;
    const len = points.length;
    const lowerX = Math.min(points[0].x, points[len - 1].x);
    const upperX = Math.max(points[0].x, points[len - 1].x);
    const dX = upperX - lowerX;

    const lowerY = Math.min(points[0].y, points[len - 1].y);
    const upperY = Math.max(points[0].y, points[len - 1].y);
    const dY = upperY - lowerY;

    if (dX > dY) {
      for (let i = 1; i < len - 1; i++) {
        if (points[i].x < lowerX || points[i].x > upperX) return false;
      }
    } else {
      for (let i = 1; i < len - 1; i++) {
        if (points[i].y < lowerY || points[i].y > upperY) return false;
      }
    }
    return !pathSelfIntersects(points);
  }

  public serializeXml(): string {
    const flatAttr = this._flatChance > 0 ? ` flatChance="${this._flatChance}"` : '';
    const whimsiesAttr = this._whimsies ? ' whimsies="true"' : '';
    const themeAttr = this._whimsies && this._whimsyTheme !== 'mix' ? ` whimsyTheme="${this._whimsyTheme}"` : '';
    return `<Woodcut variance="${this._variance}" excess="${this._excess}" middle="${this._middle}" heightMin="${this._heightMin}" heightMax="${this._heightMax}" breadthMin="${this._breadthMin}" breadthMax="${this._breadthMax}" waistMin="${this._waistMin}" waistMax="${this._waistMax}" curl="${this._curl}" doubleChance="${this._doubleChance}"${flatAttr} wave="${this._wave}" interpolations="${this._interpolations}" interpolationDistance="${this._interpolationDistance}"${whimsiesAttr}${themeAttr} />`;
  }

  public static fromElement(el: XmlAttrSource): TilePathMethodWoodcut {
    const m = new TilePathMethodWoodcut();
    m.setDefault();
    m._variance = clamp(parseAttrFloat(el, 'variance', m._variance), 0, 1);
    m._excess = clamp(parseAttrFloat(el, 'excess', m._excess), 0.05, 1.5);
    m._middle = parseAttrFloat(el, 'middle', m._middle);
    m._heightMin = parseAttrFloat(el, 'heightMin', m._heightMin);
    m._heightMax = parseAttrFloat(el, 'heightMax', m._heightMax);
    m._breadthMin = parseAttrFloat(el, 'breadthMin', m._breadthMin);
    m._breadthMax = parseAttrFloat(el, 'breadthMax', m._breadthMax);
    m._waistMin = parseAttrFloat(el, 'waistMin', m._waistMin);
    m._waistMax = parseAttrFloat(el, 'waistMax', m._waistMax);
    m._curl = clamp(parseAttrFloat(el, 'curl', m._curl), 0, 2);
    m._doubleChance = clamp(parseAttrFloat(el, 'doubleChance', m._doubleChance), 0, 1);
    m._flatChance = clamp(parseAttrFloat(el, 'flatChance', m._flatChance), 0, 1);
    m._wave = clamp(parseAttrFloat(el, 'wave', m._wave), 0, 2);
    m._whimsies = el.getAttribute('whimsies')?.toLowerCase() === 'true';
    const rawTheme = el.getAttribute('whimsyTheme');
    m._whimsyTheme = isValidWhimsyTheme(rawTheme) ? rawTheme : 'mix';
    m._interpolations = clamp(parseAttrInt(el, 'interpolations', m._interpolations), 0, 16);
    m._interpolationDistance = clamp(parseAttrFloat(el, 'interpolationDistance', m._interpolationDistance), 0, 1);
    return m;
  }
}
