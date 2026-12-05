import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildDieCutBevelMesh } from '../src/core/DieCutBevel';
import {
  TilePathMethod,
  TilePathMethodClassic,
  TilePathMethodOnePoint,
  TilePathMethodWoodcut,
} from '../src/core/TilePathMethod';
import { buildWhimsyPreviewGrid } from '../src/core/WhimsyFactory';
import {
  WHIMSY_SHAPES,
  WHIMSY_THEMES,
  getWhimsyShapesForTheme,
  isSimplePolygon,
  isStrictlyStarShaped,
  transformWhimsyPolygon,
} from '../src/core/WhimsyShapes';
import { Point } from '../src/core/types';
import {
  PREVIEW_COLS,
  PREVIEW_PIECE_COUNT,
  PREVIEW_ROWS,
  computePreviewPlacements,
  generatePreviewShapes,
} from '../src/ui/PiecesPreview';
import { buildPreviewGrid, buildPreviewGrid2x2 } from '../src/ui/PathEditorModal';

function pointInPolygon(p: Point, poly: readonly Point[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x, yi = poly[i].y;
    const xj = poly[j].x, yj = poly[j].y;
    if (((yi > p.y) !== (yj > p.y)) && p.x < ((xj - xi) * (p.y - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function trianglesStrictlyOverlap(a: [Point, Point, Point], b: [Point, Point, Point], eps = 1e-2): boolean {
  const axes: Point[] = [];
  for (const tri of [a, b]) {
    for (let i = 0; i < 3; i++) {
      const p0 = tri[i];
      const p1 = tri[(i + 1) % 3];
      const dx = p1.x - p0.x;
      const dy = p1.y - p0.y;
      const len = Math.hypot(dx, dy);
      if (len > 1e-9) axes.push({ x: -dy / len, y: dx / len });
    }
  }
  for (const ax of axes) {
    let minA = Infinity, maxA = -Infinity;
    for (const p of a) {
      const d = p.x * ax.x + p.y * ax.y;
      if (d < minA) minA = d;
      if (d > maxA) maxA = d;
    }
    let minB = Infinity, maxB = -Infinity;
    for (const p of b) {
      const d = p.x * ax.x + p.y * ax.y;
      if (d < minB) minB = d;
      if (d > maxB) maxB = d;
    }
    if (maxA <= minB + eps || maxB <= minA + eps) {
      return false;
    }
  }
  return true;
}

function assertValidNonOverlappingBevel(poly: readonly Point[], bevelW: number, label: string): void {
  const { vertices, vertexCount } = buildDieCutBevelMesh(poly, bevelW);
  assert.ok(vertexCount >= 3 && vertexCount % 3 === 0, `${label}: expected valid triangle count, got ${vertexCount}`);

  const tris: [Point, Point, Point][] = [];
  let bevelArea = 0;

  for (let i = 0; i < vertexCount; i += 3) {
    const base0 = i * 6;
    const base1 = (i + 1) * 6;
    const base2 = (i + 2) * 6;

    const p0 = { x: vertices[base0], y: vertices[base0 + 1] };
    const p1 = { x: vertices[base1], y: vertices[base1 + 1] };
    const p2 = { x: vertices[base2], y: vertices[base2 + 1] };

    for (const b of [base0, base1, base2]) {
      const x = vertices[b], y = vertices[b + 1];
      const nx = vertices[b + 2], ny = vertices[b + 3];
      const u = vertices[b + 5];
      assert.ok(Number.isFinite(x) && Number.isFinite(y), `${label}: non-finite vertex`);
      assert.ok(Number.isFinite(nx) && Number.isFinite(ny), `${label}: non-finite normal`);
      const nLen = Math.hypot(nx, ny);
      assert.ok(nLen <= 1 + 1e-4, `${label}: normal length exceeds 1 (${nLen})`);
      assert.ok(u >= -1e-6 && u <= 1 + 1e-6, `${label}: u out of range: ${u}`);
    }

    const cross = (p1.x - p0.x) * (p2.y - p0.y) - (p1.y - p0.y) * (p2.x - p0.x);
    assert.ok(cross > 0, `${label}: inverted or degenerate triangle (cross=${cross})`);
    bevelArea += 0.5 * cross;

    const centroid = { x: (p0.x + p1.x + p2.x) / 3, y: (p0.y + p1.y + p2.y) / 3 };
    assert.ok(pointInPolygon(centroid, poly), `${label}: triangle centroid outside polygon`);
    tris.push([p0, p1, p2]);
  }

  let polyArea = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    polyArea += a.x * b.y - b.x * a.y;
  }
  polyArea = Math.abs(polyArea) * 0.5;
  assert.ok(bevelArea <= polyArea + 1e-2, `${label}: bevel area (${bevelArea}) exceeds polygon area (${polyArea})`);

  for (let i = 0; i < tris.length; i++) {
    for (let j = i + 1; j < tris.length; j++) {
      assert.equal(
        trianglesStrictlyOverlap(tris[i], tris[j], 0.05),
        false,
        `${label}: bevel triangles ${i} and ${j} overlap`
      );
    }
  }

  if (label === 'tight-convex-lobe') {
    const byPos = new Map<string, [number, number]>();
    for (let i = 0; i < vertexCount; i++) {
      const b = i * 6;
      if (vertices[b + 5] <= 1e-4) continue;
      const key = `${vertices[b].toFixed(3)},${vertices[b + 1].toFixed(3)}`;
      const nx = vertices[b + 2], ny = vertices[b + 3];
      const prev = byPos.get(key);
      if (prev) {
        assert.ok(
          Math.hypot(nx - prev[0], ny - prev[1]) < 1e-4,
          `${label}: normal discontinuity at (${key}): (${prev[0]},${prev[1]}) vs (${nx},${ny})`
        );
      } else {
        byPos.set(key, [nx, ny]);
      }
    }
  }
}

test('DieCutBevel handles tight convex curves, narrow necks, and sharp corners without overlaps', () => {
  // 1. Tight convex lobe with curvature radius R=4 smaller than bevelW=9
  const tightLobe: Point[] = [
    { x: 0, y: 0 },
    { x: 80, y: 0 },
    { x: 80, y: 50 },
    { x: 52, y: 50 },
  ];
  const cx = 48, cy = 62, r = 4.5, steps = 10;
  for (let k = 0; k <= steps; k++) {
    const a = (Math.PI * k) / steps;
    tightLobe.push({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) });
  }
  tightLobe.push({ x: 40, y: 50 }, { x: 0, y: 50 });
  assertValidNonOverlappingBevel(tightLobe, 9, 'tight-convex-lobe');

  // 2. Narrow waist / neck (width=8 < 2*bevelW=16) triggering split events
  const narrowNeck: Point[] = [
    { x: 0, y: 0 },
    { x: 60, y: 0 },
    { x: 60, y: 20 },
    { x: 34, y: 25 },
    { x: 34, y: 35 },
    { x: 60, y: 40 },
    { x: 60, y: 60 },
    { x: 0, y: 60 },
    { x: 0, y: 40 },
    { x: 26, y: 35 },
    { x: 26, y: 25 },
    { x: 0, y: 20 },
  ];
  assertValidNonOverlappingBevel(narrowNeck, 8, 'narrow-neck-split');

  // 3. Complete collapse (bevelW > half rectangle width)
  const smallRect: Point[] = [
    { x: 0, y: 0 },
    { x: 10, y: 0 },
    { x: 10, y: 24 },
    { x: 0, y: 24 },
  ];
  assertValidNonOverlappingBevel(smallRect, 8, 'full-collapse-rect');

  // 4. Sharp arrow barb (triggers split into 3-node wedge with ridge collapse)
  const arrowBarb: Point[] = [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
    { x: 100, y: 100 },
    { x: 68, y: 100 },
    { x: 69, y: 92 },
    { x: 96, y: 96 },
    { x: 65, y: 82 },
    { x: 0, y: 100 },
  ];
  assertValidNonOverlappingBevel(arrowBarb, 6.3, 'sharp-arrow-barb');

  // 5. Generated puzzle tile polygons across Classic, Woodcut, and OnePoint
  const methods = [
    TilePathMethodClassic.instance(),
    TilePathMethodWoodcut.instance(),
    TilePathMethodOnePoint.instance(),
  ];
  for (const method of methods) {
    TilePathMethod.seedRandom(42);
    for (let sample = 0; sample < 8; sample++) {
      const poly = method.getPolygon(180, 180);
      assertValidNonOverlappingBevel(poly, 6.3, `${method.name}-sample-${sample}`);
    }
  }
});

test('PiecesPreview generates valid shapes, preserves global PRNG, and lays out grid vs. scattered & rotation', () => {
  const methods = [
    TilePathMethodClassic.instance(),
    TilePathMethodWoodcut.instance(),
    TilePathMethodOnePoint.instance(),
  ];

  // Global PRNG state must remain untouched by generatePreviewShapes
  TilePathMethod.seedRandom(98765);
  const expectedNext = TilePathMethod.r(0, 1);
  TilePathMethod.seedRandom(98765);
  const shapes = generatePreviewShapes(TilePathMethodClassic.instance(), PREVIEW_PIECE_COUNT, 12345);
  const actualNext = TilePathMethod.r(0, 1);
  assert.equal(actualNext, expectedNext);
  assert.equal(shapes.length, PREVIEW_PIECE_COUNT);

  for (const method of methods) {
    const methodShapes = generatePreviewShapes(method, PREVIEW_PIECE_COUNT, 54321);
    assert.equal(methodShapes.length, PREVIEW_PIECE_COUNT);
    for (const s of methodShapes) {
      assert.ok(s.polygon.length >= 4, `${method.name} should produce a closed polygon`);
      assert.ok(s.boundingCircle.r > 0, `${method.name} bounding circle radius must be positive`);
    }
  }

  const width = 360;
  const height = 192;

  const gridUpright = computePreviewPlacements(shapes, { width, height, moveToGrid: true, rotate: false });
  const gridRotated = computePreviewPlacements(shapes, { width, height, moveToGrid: true, rotate: true });
  const pileUpright = computePreviewPlacements(shapes, { width, height, moveToGrid: false, rotate: false });
  const pileRotated = computePreviewPlacements(shapes, { width, height, moveToGrid: false, rotate: true });

  const rowYs = new Set(gridUpright.map((p) => p.cy.toFixed(3)));
  const colXs = new Set(gridUpright.map((p) => p.cx.toFixed(3)));
  assert.equal(rowYs.size, PREVIEW_ROWS);
  assert.equal(colXs.size, PREVIEW_COLS);

  for (let i = 0; i < shapes.length; i++) {
    assert.equal(gridUpright[i].cx, gridRotated[i].cx);
    assert.equal(gridUpright[i].cy, gridRotated[i].cy);
    assert.equal(pileUpright[i].cx, pileRotated[i].cx);
    assert.equal(pileUpright[i].cy, pileRotated[i].cy);

    assert.equal(gridUpright[i].angleDeg, 0);
    assert.equal(pileUpright[i].angleDeg, 0);
    assert.equal(gridRotated[i].angleDeg, pileRotated[i].angleDeg);

    for (const p of [gridUpright[i], pileUpright[i]]) {
      const scaledR = p.shape.boundingCircle.r * p.scale;
      assert.ok(p.cx - scaledR >= 0 && p.cx + scaledR <= width, 'piece exceeds horizontal canvas bounds');
      assert.ok(p.cy - scaledR >= 0 && p.cy + scaledR <= height, 'piece exceeds vertical canvas bounds');
    }
  }

  assert.ok(gridRotated.some((p) => p.angleDeg !== 0));

  const gridSpanX = Math.max(...gridUpright.map((p) => p.cx)) - Math.min(...gridUpright.map((p) => p.cx));
  const pileSpanX = Math.max(...pileUpright.map((p) => p.cx)) - Math.min(...pileUpright.map((p) => p.cx));
  assert.ok(pileSpanX < gridSpanX * 0.75, `expected scattered pile (${pileSpanX}) to cluster tighter than grid (${gridSpanX})`);

  const rerolledPile = computePreviewPlacements(shapes, {
    width,
    height,
    moveToGrid: false,
    rotate: true,
    positionSeed: 424242,
    rotationSeed: 989898,
  });
  assert.ok(
    rerolledPile.some((p, i) => p.cx !== pileRotated[i].cx || p.cy !== pileRotated[i].cy),
    'different positionSeed must change scattered positions'
  );
  assert.ok(
    rerolledPile.some((p, i) => p.angleDeg !== pileRotated[i].angleDeg),
    'different rotationSeed must change rotation angles'
  );
  for (const p of rerolledPile) {
    const scaledR = p.shape.boundingCircle.r * p.scale;
    assert.ok(p.cx - scaledR >= 0 && p.cx + scaledR <= width, 'rerolled piece exceeds horizontal canvas bounds');
    assert.ok(p.cy - scaledR >= 0 && p.cy + scaledR <= height, 'rerolled piece exceeds vertical canvas bounds');
  }
});

test('TilePathMethod clone/equals and PathEditor 2x2/3x3 interlocking preview grids', () => {
  const classic = TilePathMethodClassic.instance();
  const classicCopy = classic.clone();
  assert.notEqual(classicCopy, classic);
  assert.ok(classic.equals(classicCopy), 'cloned Classic must equal original');
  classicCopy._waistMax = 0.22;
  assert.ok(!classic.equals(classicCopy), 'mutating clone must not match original');
  assert.notEqual(classic._waistMax, 0.22, 'mutating clone must not affect original');

  const onePoint = TilePathMethodOnePoint.instance();
  const onePointCopy = onePoint.clone();
  assert.ok(onePoint.equals(onePointCopy), 'cloned OnePoint must equal original');
  assert.ok(!classic.equals(onePointCopy), 'different methods must not be equal');
  onePointCopy._interpolations = 0;
  assert.ok(!onePoint.equals(onePointCopy), 'mutating OnePoint clone must not match original');

  const woodcut = TilePathMethodWoodcut.instance();
  const woodcutCopy = woodcut.clone();
  assert.notEqual(woodcutCopy, woodcut);
  assert.ok(woodcut.equals(woodcutCopy), 'cloned Woodcut must equal original');
  assert.ok(!classic.equals(woodcutCopy), 'Woodcut must not equal Classic');
  woodcutCopy._curl = 0.99;
  assert.ok(!woodcut.equals(woodcutCopy), 'mutating Woodcut clone must not match original');

  for (const method of [classic, woodcut, onePoint]) {
    TilePathMethod.seedRandom(7777);
    const expectedNext = TilePathMethod.r(0, 1);
    TilePathMethod.seedRandom(7777);
    const gridA = buildPreviewGrid2x2(method, 320, 12345);
    const actualNext = TilePathMethod.r(0, 1);
    assert.equal(actualNext, expectedNext, 'buildPreviewGrid2x2 must preserve global PRNG state');

    const gridB = buildPreviewGrid2x2(method, 320, 12345);
    assert.deepEqual(gridA.tiles, gridB.tiles, 'buildPreviewGrid2x2 must be deterministic for same seed');
    assert.deepEqual(gridA, buildPreviewGrid(method, 320, 12345, 2), 'buildPreviewGrid2x2 must match buildPreviewGrid(..., 2)');
    assert.equal(gridA.tiles.length, 4);
    assert.equal(gridA.seams.length, 4);
    assert.equal(gridA.corners.length, 5);
    for (const tile of gridA.tiles) {
      assert.ok(tile.length >= 4, `${method.name} 2x2 preview tile must have a closed polygon`);
    }

    TilePathMethod.seedRandom(7777);
    const grid3A = buildPreviewGrid(method, 320, 12345, 3);
    const actualNext3 = TilePathMethod.r(0, 1);
    assert.equal(actualNext3, expectedNext, 'buildPreviewGrid(3) must preserve global PRNG state');

    const grid3B = buildPreviewGrid(method, 320, 12345, 3);
    assert.deepEqual(grid3A.tiles, grid3B.tiles, 'buildPreviewGrid(3) must be deterministic for same seed');
    assert.equal(grid3A.tiles.length, 9);
    assert.equal(grid3A.seams.length, 12);
    assert.equal(grid3A.corners.length, 12);
    assert.equal(grid3A.cornerInfos.length, 12);
    for (const tile of grid3A.tiles) {
      assert.ok(tile.length >= 4, `${method.name} 3x3 preview tile must have a closed polygon`);
    }
  }
});

test('Manufacturer .jpt presets are registered and define valid bevel/preview geometry', () => {
  const tilePathSource = readFileSync(resolve(process.cwd(), 'src/core/TilePathMethod.ts'), 'utf8');
  assert.ok(!tilePathSource.includes("'Classic.jpt'"), 'Classic.jpt must be removed from TilePathMethod.loadBuiltInStyles');
  assert.ok(!tilePathSource.includes("'NewDefault.jpt'"), 'NewDefault.jpt must be removed from TilePathMethod.loadBuiltInStyles');
  const presets = ['Ravensburger.jpt', 'Schmidt.jpt', 'Clementoni.jpt', 'Educa.jpt', 'Jumbo.jpt', 'Billy.jpt', 'Wentworth.jpt', 'Liberty.jpt', 'Whimsies.jpt'];

  for (const file of presets) {
    assert.ok(tilePathSource.includes(`'${file}'`), `${file} must be registered in TilePathMethod.loadBuiltInStyles`);

    const xml = readFileSync(resolve(process.cwd(), 'public/styles', file), 'utf8').trim();
    const attrs = new Map<string, string>();
    for (const match of xml.matchAll(/(\w+)="([^"]*)"/g)) {
      attrs.set(match[1], match[2]);
    }
    const num = (key: string): number => {
      const raw = attrs.get(key);
      assert.ok(raw !== undefined, `${file} missing attribute "${key}"`);
      const v = Number(raw);
      assert.ok(Number.isFinite(v), `${file} invalid numeric attribute "${key}"=${raw}`);
      return v;
    };

    let method: TilePathMethod;
    if (xml.startsWith('<Woodcut')) {
      const w = new TilePathMethodWoodcut();
      w._variance = num('variance');
      w._excess = num('excess');
      w._middle = num('middle');
      w._heightMin = num('heightMin');
      w._heightMax = num('heightMax');
      w._breadthMin = num('breadthMin');
      w._breadthMax = num('breadthMax');
      w._waistMin = num('waistMin');
      w._waistMax = num('waistMax');
      w._curl = num('curl');
      w._doubleChance = num('doubleChance');
      w._wave = num('wave');
      w._whimsies = attrs.get('whimsies')?.toLowerCase() === 'true';
      w._interpolations = Math.trunc(num('interpolations'));
      w._interpolationDistance = num('interpolationDistance');
      method = w;
    } else {
      const c = new TilePathMethodClassic();
      c._variance = num('variance');
      c._excess = num('excess');
      c._middle = num('middle');
      c._heightMin = num('heightMin');
      c._heightMax = num('heightMax');
      c._breadthMin = num('breadthMin');
      c._breadthMax = num('breadthMax');
      c._breadthHeightMin = num('breadthHeightMin');
      c._breadthHeightMax = num('breadthHeightMax');
      c._waistMin = num('waistMin');
      c._waistMax = num('waistMax');
      c._waistHeightMin = num('waistHeightMin');
      c._waistHeightMax = num('waistHeightMax');
      c._baseMin = num('baseMin');
      c._baseMax = num('baseMax');
      c._wingMin = num('wingMin');
      c._wingMax = num('wingMax');
      c._flapMin = num('flapMin');
      c._flapMax = num('flapMax');
      c._interpolations = Math.trunc(num('interpolations'));
      c._interpolationDistance = num('interpolationDistance');
      if (file === 'Ravensburger.jpt') {
        assert.equal(c._excess, 0.75);
        assert.equal(c._breadthMin, 0.6);
        assert.equal(c._breadthMax, 0.9);
        assert.equal(c._waistMin, 0.45);
        assert.equal(c._waistMax, 0.7);
      }
      if (file === 'Billy.jpt') {
        assert.ok(c.equals(TilePathMethodClassic.instance()), 'Billy.jpt must match TilePathMethodClassic.setDefault()');
      }
      method = c;
    }

    assert.equal(method.serializeXml(), xml, `${file} round-trip XML mismatch`);

    const grid3 = buildPreviewGrid(method, 320, 12345, 3);
    if (method instanceof TilePathMethodWoodcut && method._whimsies) {
      assert.ok(grid3.tiles.length >= 6, `${file} 3x3 whimsy preview should generate tiles`);
      assert.ok(grid3.seams.length >= 2, `${file} 3x3 whimsy preview should generate seams`);
      for (const tile of grid3.tiles) {
        assertValidNonOverlappingBevel(tile, 4.5, `${file}-preview-tile`);
      }
    } else {
      assert.equal(grid3.tiles.length, 9);
      assert.equal(grid3.seams.length, 12);
    }
    for (const tile of grid3.tiles) {
      assert.ok(tile.length >= 4, `${file} 3x3 preview tile must have a closed polygon`);
    }

    TilePathMethod.seedRandom(42);
    for (let sample = 0; sample < 8; sample++) {
      const poly = method.getPolygon(180, 180);
      assertValidNonOverlappingBevel(poly, 6.3, `${file}-sample-${sample}`);
    }
  }
});

test('WHIMSY_SHAPES silhouettes are simple, clockwise, and produce valid bevels', () => {
  assert.ok(WHIMSY_SHAPES.length >= 80, `expected at least 80 whimsy shapes, got ${WHIMSY_SHAPES.length}`);
  const ids = new Set<string>();
  const validThemeIds = new Set(WHIMSY_THEMES.map((t) => t.id));
  let nonStarCount = 0;
  for (const shape of WHIMSY_SHAPES) {
    assert.ok(!ids.has(shape.id), `duplicate whimsy shape id: ${shape.id}`);
    ids.add(shape.id);
    assert.ok(shape.themes.length >= 1, `${shape.id} must belong to at least one theme`);
    for (const theme of shape.themes) {
      assert.ok(validThemeIds.has(theme), `${shape.id} references unknown theme ${theme}`);
    }
    assert.ok(isSimplePolygon(shape.points), `${shape.id} must be a simple non-self-intersecting polygon`);
    if (!isStrictlyStarShaped(shape.points)) nonStarCount++;
    let signedArea = 0;
    for (let i = 0; i < shape.points.length; i++) {
      const a = shape.points[i];
      const b = shape.points[(i + 1) % shape.points.length];
      signedArea += a.x * b.y - b.x * a.y;
    }
    assert.ok(signedArea > 0, `${shape.id} must be clockwise in screen coordinates (area=${signedArea})`);

    const poly = transformWhimsyPolygon(shape, 100, 100, 80, 0.2);
    assertValidNonOverlappingBevel(poly, 5.5, `whimsy-${shape.id}`);
  }
  assert.ok(nonStarCount >= 25, `expected at least 25 non-star-shaped whimsies, got ${nonStarCount}`);
});

test('Non-star-shaped whimsy themes embed cleanly with valid bevels via visibility bridges', () => {
  for (const theme of ['nature', 'sea', 'animals', 'sky', 'fantasy', 'seasons', 'everyday'] as const) {
    const method = TilePathMethodWoodcut.instance().clone();
    method._whimsies = true;
    method._whimsyTheme = theme;
    const grid = buildWhimsyPreviewGrid(method, 320, 4242, 4);
    assert.ok(grid.tiles.length >= 10, `${theme} preview should generate tiles`);
    assert.ok(grid.seams.length >= 18, `${theme} preview should generate seams`);
    for (const tile of grid.tiles) {
      assertValidNonOverlappingBevel(tile, 4.5, `theme-${theme}-preview-tile`);
    }
  }
});

test('WHIMSY_THEMES and TilePathMethodWoodcut whimsyTheme XML round-trip', () => {
  assert.equal(getWhimsyShapesForTheme('mix').length, WHIMSY_SHAPES.length);
  for (const theme of WHIMSY_THEMES) {
    const shapes = getWhimsyShapesForTheme(theme.id);
    assert.ok(shapes.length > 0, `theme ${theme.id} must have shapes`);
    const tid = theme.id;
    if (tid !== 'mix') {
      assert.ok(shapes.length >= 6, `theme ${tid} should have at least 6 shapes, got ${shapes.length}`);
      assert.ok(shapes.every((s) => s.themes.includes(tid)));
    }
  }

  const parseMockElement = (xml: string): Element => {
    const attrs = new Map<string, string>();
    for (const m of xml.matchAll(/(\w+)="([^"]*)"/g)) {
      attrs.set(m[1], m[2]);
    }
    return { getAttribute: (name: string) => attrs.get(name) ?? null } as unknown as Element;
  };

  const m = TilePathMethodWoodcut.instance().clone();
  m._whimsies = true;
  m._whimsyTheme = 'sea';
  const xml = m.serializeXml();
  assert.ok(xml.includes('whimsyTheme="sea"'), `expected whimsyTheme="sea" in ${xml}`);
  const parsed = TilePathMethodWoodcut.fromElement(parseMockElement(xml));
  assert.equal(parsed._whimsyTheme, 'sea');

  const mMix = m.clone();
  mMix._whimsyTheme = 'mix';
  const xmlMix = mMix.serializeXml();
  assert.ok(!xmlMix.includes('whimsyTheme='), 'mix theme should omit whimsyTheme attribute for backward compatibility');
  const parsedMix = TilePathMethodWoodcut.fromElement(parseMockElement(xmlMix));
  assert.equal(parsedMix._whimsyTheme, 'mix');
});
