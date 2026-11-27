import { Bezier } from './Bezier';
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

  private static initDefaults(): void {
    const onePoint = TilePathMethodOnePoint.instance();
    const classic = TilePathMethodClassic.instance();
    const experimental = TilePathMethodExperimental.instance();
    TilePathMethod._methods = [onePoint, classic, experimental];
    TilePathMethod._current = classic;
    TilePathMethod._styles = [{ name: 'Classic (Default)', method: classic }];
  }

  public static async loadBuiltInStyles(): Promise<void> {
    if (TilePathMethod._styles.length === 0) TilePathMethod.initDefaults();
    const styleFiles = [
      'Classic.jpt',
      'Ravensburger.jpt',
      'NewDefault.jpt',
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
          TilePathMethod._styles.push({ name, method });
        }
      } catch {
        // ignore missing style
      }
    }
  }

  public static deserializeXml(xmlText: string): TilePathMethod | null {
    const parser = new DOMParser();
    const doc = parser.parseFromString(xmlText, 'application/xml');
    const root = doc.documentElement;
    if (!root) return null;

    if (root.tagName === 'Classic') return TilePathMethodClassic.fromElement(root);
    if (root.tagName === 'OnePoint') return TilePathMethodOnePoint.fromElement(root);
    if (root.tagName === 'Experimental') return TilePathMethodExperimental.fromElement(root);
    return null;
  }

  public abstract get name(): string;
  public abstract get excess(): number;
  public abstract get variance(): number;
  public abstract setDefault(): void;
  public abstract getPath(s: Point, e: Point, w: number, h: number, dw: number, dh: number, direction: boolean): Point[];
  public abstract serializeXml(): string;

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

function parseAttrFloat(el: Element, name: string, fallback: number): number {
  const v = el.getAttribute(name);
  if (v == null) return fallback;
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : fallback;
}

function parseAttrInt(el: Element, name: string, fallback: number): number {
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

  public static fromElement(el: Element): TilePathMethodClassic {
    const m = new TilePathMethodClassic();
    m.setDefault();
    m._variance = parseAttrFloat(el, 'variance', m._variance);
    m._excess = parseAttrFloat(el, 'excess', m._excess);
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
    m._interpolations = parseAttrInt(el, 'interpolations', m._interpolations);
    m._interpolationDistance = parseAttrFloat(el, 'interpolationDistance', m._interpolationDistance);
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

  public static fromElement(el: Element): TilePathMethodOnePoint {
    const m = new TilePathMethodOnePoint();
    m.setDefault();
    m._variance = parseAttrFloat(el, 'variance', m._variance);
    m._excess = parseAttrFloat(el, 'excess', m._excess);
    m._middle = parseAttrFloat(el, 'middle', m._middle);
    m._heightMin = parseAttrFloat(el, 'heightMin', m._heightMin);
    m._heightMax = parseAttrFloat(el, 'heightMax', m._heightMax);
    const curved = el.getAttribute('curved');
    if (curved != null) {
      m._interpolations = curved.toLowerCase() === 'true' ? 3 : 0;
    }
    m._interpolations = parseAttrInt(el, 'interpolations', m._interpolations);
    m._interpolationDistance = parseAttrFloat(el, 'interpolationDistance', m._interpolationDistance);
    return m;
  }
}

export class TilePathMethodExperimental extends TilePathMethod {
  private static _inst: TilePathMethodExperimental | null = null;

  public _excess = 0.8;
  public _variance = 0.25;
  public _middleMin = 0.0;
  public _middleMax = 0.7;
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

  public static instance(): TilePathMethodExperimental {
    if (!TilePathMethodExperimental._inst) {
      TilePathMethodExperimental._inst = new TilePathMethodExperimental();
      TilePathMethodExperimental._inst.setDefault();
    }
    return TilePathMethodExperimental._inst;
  }

  public get name(): string { return 'Experimental'; }
  public get excess(): number { return 0.8 * this._excess; }
  public get variance(): number { return 0.8 * this._variance; }

  public setDefault(): void {
    this._excess = 0.8;
    this._variance = 0.25;
    this._middleMin = 0.0;
    this._middleMax = 0.7;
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

  private static almost(p1: Point, p2: Point): boolean {
    return Math.abs(p1.x - p2.x) < 0.0001 && Math.abs(p1.y - p2.y) < 0.0001;
  }

  public getPath(s: Point, e: Point, w: number, h: number, dw: number, dh: number, direction: boolean): Point[] {
    const sex = e.x - s.x;
    const sey = e.y - s.y;
    const sel = Math.sqrt(sex * sex + sey * sey) || 1;
    const senx = sey / sel;
    const seny = sex / -sel;

    const maxMiddle = 0.5 * this._middleMax;
    const middle = 0.5 - TilePathMethod.rpmNorm(0, 0.5, this._middleMin, this._middleMax);
    const bx = s.x + sex * middle;
    const by = s.y + sey * middle;

    const ns: number[] = [];
    if (Math.abs(senx) > 0.1) {
      ns.push((0 - bx) / senx);
      if (direction) ns.push((dw + dw - bx) / senx);
      if (direction) ns.push((w - bx) / senx);
      ns.push((dw + w + dw - bx) / senx);
    }
    if (Math.abs(seny) > 0.1) {
      ns.push((0 - by) / seny);
      if (!direction) ns.push((dh + dh - by) / seny);
      if (!direction) ns.push((h - by) / seny);
      ns.push((dh + h + dh - by) / seny);
    }

    let n5Min = -Infinity;
    let n5Max = Infinity;
    for (const eachN of ns) {
      if (eachN <= 0 && eachN > n5Min) n5Min = eachN;
      if (eachN >= 0 && eachN < n5Max) n5Max = eachN;
    }

    const height = TilePathMethod.rb()
      ? n5Min * TilePathMethod.r(this._heightMin, this._heightMax)
      : n5Max * TilePathMethod.r(this._heightMin, this._heightMax);

    const pHeight: Point = { x: bx + senx * height, y: by + seny * height };

    const maxBase = 0.5 - maxMiddle;
    const bases = TilePathMethod.r(this._baseMin, this._baseMax);
    const base1: Point = { x: bx + sex * maxBase * -bases, y: by + sey * maxBase * -bases };
    const base2: Point = { x: bx + sex * maxBase * bases, y: by + sey * maxBase * bases };
    const useBases =
      !TilePathMethodExperimental.almost(base1, base2) &&
      !TilePathMethodExperimental.almost(base1, s) &&
      !TilePathMethodExperimental.almost(base2, e);

    const breadthHeight = TilePathMethod.r(this._breadthHeightMin, this._breadthHeightMax) * height;
    const breadth1: Point = { x: base1.x + senx * breadthHeight, y: base1.y + seny * breadthHeight };
    const breadth2: Point = { x: base2.x + senx * breadthHeight, y: base2.y + seny * breadthHeight };
    const useBreadths = useBases && Math.abs(breadthHeight) > 0.0001;

    const points: Point[] = [s];
    if (useBases) points.push(base1);
    if (useBreadths) points.push(breadth1);
    points.push(pHeight);
    if (useBreadths) points.push(breadth2);
    if (useBases) points.push(base2);
    points.push(e);

    if (this._interpolations === 0) return points;
    return interpolateBezier(points, this._interpolations, this._interpolationDistance);
  }

  public serializeXml(): string {
    return `<Experimental variance="${this._variance}" excess="${this._excess}" middleMin="${this._middleMin}" middleMax="${this._middleMax}" heightMin="${this._heightMin}" heightMax="${this._heightMax}" breadthMin="${this._breadthMin}" breadthMax="${this._breadthMax}" breadthHeightMin="${this._breadthHeightMin}" breadthHeightMax="${this._breadthHeightMax}" waistMin="${this._waistMin}" waistMax="${this._waistMax}" waistHeightMin="${this._waistHeightMin}" waistHeightMax="${this._waistHeightMax}" baseMin="${this._baseMin}" baseMax="${this._baseMax}" wingMin="${this._wingMin}" wingMax="${this._wingMax}" flapMin="${this._flapMin}" flapMax="${this._flapMax}" interpolations="${this._interpolations}" interpolationDistance="${this._interpolationDistance}" />`;
  }

  public static fromElement(el: Element): TilePathMethodExperimental {
    const m = new TilePathMethodExperimental();
    m.setDefault();
    m._variance = parseAttrFloat(el, 'variance', m._variance);
    m._excess = parseAttrFloat(el, 'excess', m._excess);
    m._middleMax = parseAttrFloat(el, 'middle', m._middleMax);
    m._middleMin = parseAttrFloat(el, 'middleMin', m._middleMin);
    m._middleMax = parseAttrFloat(el, 'middleMax', m._middleMax);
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
    m._interpolations = parseAttrInt(el, 'interpolations', m._interpolations);
    m._interpolationDistance = parseAttrFloat(el, 'interpolationDistance', m._interpolationDistance);
    return m;
  }
}
