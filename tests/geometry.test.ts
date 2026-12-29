import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  buildTriangleWireframeIndices,
  triangulatePolygonIndexed,
  triangulateVertices,
} from '../src/core/Triangulate';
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
import { Point, rgba } from '../src/core/types';
import { Tile } from '../src/core/Tile';
import { intersectPolygonWithConvex, polygonSignedArea } from '../src/core/PolygonClip';
import { PUZZLE_SHAPES, parseSvgOutline } from '../src/core/PuzzleShapes';
import { detectTransparencyFromRgba, extractAlphaOutlineFromRgba } from '../src/core/AlphaContour';
import { featherAlphaMask, segmentForegroundFromRgba } from '../src/core/ForegroundSegmenter';
import { segmentForegroundGrabCut } from '../src/core/GrabCutSegmenter';
import { SamSegmenter, buildSamResultFromMask, extractSamPromptPoints } from '../src/core/SamSegmenter';
import {
  deleteContourVertex,
  findNearestContourEdge,
  findNearestContourVertex,
  imagePointsToOutlineResult,
  insertContourVertex,
  moveContourVertex,
  outlineResultToImagePoints,
} from '../src/core/ContourEdit';
import { chainBoundaryPolylines } from '../src/core/TileGroup';
import { PrimitiveRenderer } from '../src/gl/PrimitiveRenderer';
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

  const aabbs = new Float64Array(tris.length * 4);
  for (let i = 0; i < tris.length; i++) {
    const [a, b, c] = tris[i];
    const base = i * 4;
    aabbs[base] = Math.min(a.x, b.x, c.x);
    aabbs[base + 1] = Math.max(a.x, b.x, c.x);
    aabbs[base + 2] = Math.min(a.y, b.y, c.y);
    aabbs[base + 3] = Math.max(a.y, b.y, c.y);
  }
  const eps = 0.05;
  for (let i = 0; i < tris.length; i++) {
    const bi = i * 4;
    const aMinX = aabbs[bi];
    const aMaxX = aabbs[bi + 1];
    const aMinY = aabbs[bi + 2];
    const aMaxY = aabbs[bi + 3];
    for (let j = i + 1; j < tris.length; j++) {
      const bj = j * 4;
      if (
        aMaxX <= aabbs[bj] + eps ||
        aabbs[bj + 1] <= aMinX + eps ||
        aMaxY <= aabbs[bj + 2] + eps ||
        aabbs[bj + 3] <= aMinY + eps
      ) {
        continue;
      }
      if (trianglesStrictlyOverlap(tris[i], tris[j], eps)) {
        assert.ok(false, `${label}: bevel triangles ${i} and ${j} overlap`);
      }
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

function distPointToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  const t = lenSq > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function pointInTriangleCW(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number
): boolean {
  const c1 = (bx - ax) * (py - ay) - (by - ay) * (px - ax);
  const c2 = (cx - bx) * (py - by) - (cy - by) * (px - bx);
  const c3 = (ax - cx) * (py - cy) - (ay - cy) * (px - cx);
  return c1 >= -1e-4 && c2 >= -1e-4 && c3 >= -1e-4;
}

function assertBevelCoversBoundary(poly: readonly Point[], bevelW: number, label: string): void {
  const { vertices, vertexCount } = buildDieCutBevelMesh(poly, bevelW);
  const nTris = vertexCount / 3;
  const aabbs = new Float64Array(nTris * 4);
  for (let i = 0; i < nTris; i++) {
    const b0 = i * 18;
    const b1 = b0 + 6;
    const b2 = b0 + 12;
    const base = i * 4;
    aabbs[base] = Math.min(vertices[b0], vertices[b1], vertices[b2]);
    aabbs[base + 1] = Math.max(vertices[b0], vertices[b1], vertices[b2]);
    aabbs[base + 2] = Math.min(vertices[b0 + 1], vertices[b1 + 1], vertices[b2 + 1]);
    aabbs[base + 3] = Math.max(vertices[b0 + 1], vertices[b1 + 1], vertices[b2 + 1]);
  }

  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len < 0.05) continue;
    const nx = -dy / len;
    const ny = dx / len;
    const mx = 0.5 * (a.x + b.x);
    const my = 0.5 * (a.y + b.y);

    for (const frac of [0.15, 0.45, 0.75]) {
      const px = mx + nx * bevelW * frac;
      const py = my + ny * bevelW * frac;
      if (!pointInPolygon({ x: px, y: py }, poly)) continue;

      let minDist = Infinity;
      for (let j = 0; j < poly.length; j++) {
        const p0 = poly[j];
        const p1 = poly[(j + 1) % poly.length];
        const d = distPointToSegment(px, py, p0.x, p0.y, p1.x, p1.y);
        if (d < minDist) minDist = d;
      }
      if (minDist >= bevelW * 0.95) continue;

      let covered = false;
      for (let t = 0; t < nTris; t++) {
        const ab = t * 4;
        if (
          px < aabbs[ab] - 1e-3 ||
          px > aabbs[ab + 1] + 1e-3 ||
          py < aabbs[ab + 2] - 1e-3 ||
          py > aabbs[ab + 3] + 1e-3
        ) {
          continue;
        }
        const b0 = t * 18;
        if (
          pointInTriangleCW(
            px,
            py,
            vertices[b0],
            vertices[b0 + 1],
            vertices[b0 + 6],
            vertices[b0 + 7],
            vertices[b0 + 12],
            vertices[b0 + 13]
          )
        ) {
          covered = true;
          break;
        }
      }
      assert.ok(
        covered,
        `${label}: uncovered bevel sample at edge ${i} frac=${frac} (${px.toFixed(2)}, ${py.toFixed(2)}), minDist=${minDist.toFixed(2)}`
      );
    }
  }
}

test('DieCutBevel leaves no corner or split holes on simultaneous collapses and near-180 pinches', () => {
  // Synthetic CW polygon with two equal-length short corner edges flanked by slightly reflex outer segments
  const syntheticCorner: Point[] = [
    { x: 30, y: 24 },
    { x: 33, y: 24.6 },
    { x: 40, y: 25.4 },
    { x: 100, y: 25 },
    { x: 100, y: 100 },
    { x: 30, y: 100 },
    { x: 31.2, y: 34 },
    { x: 30.6, y: 27 },
  ];
  assertValidNonOverlappingBevel(syntheticCorner, 6.3, 'synthetic-corner-triple-coincidence');
  assertBevelCoversBoundary(syntheticCorner, 6.3, 'synthetic-corner-triple-coincidence');

  const checkStyleSamples = (file: string, seed: number, indices: readonly number[]) => {
    const xml = readFileSync(resolve(process.cwd(), 'public/styles', file), 'utf8');
    const method = TilePathMethod.deserializeXml(xml);
    assert.ok(method, `${file} must deserialize`);
    const wanted = new Set(indices);
    const maxIdx = Math.max(...indices);
    TilePathMethod.withSeed(seed, () => {
      for (let s = 0; s <= maxIdx; s++) {
        const poly = method.getPolygon(180, 180);
        if (wanted.has(s)) {
          const label = `${file}-seed${seed}-sample${s}`;
          assertValidNonOverlappingBevel(poly, 6.3, label);
          assertBevelCoversBoundary(poly, 6.3, label);
        }
      }
    });
  };

  checkStyleSamples('Jumbo.jpt', 42, [790]);
  checkStyleSamples('Schmidt.jpt', 1000, [38, 116, 260]);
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

test('TilePathMethodWoodcut _flatChance generates earless edges and round-trips XML', () => {
  const parseMockElement = (xml: string): Element => {
    const attrs = new Map<string, string>();
    for (const m of xml.matchAll(/(\w+)="([^"]*)"/g)) {
      attrs.set(m[1], m[2]);
    }
    return { getAttribute: (name: string) => attrs.get(name) ?? null } as unknown as Element;
  };

  const base = TilePathMethodWoodcut.instance().clone();
  assert.equal(base._flatChance, 0);
  const baseXml = base.serializeXml();
  assert.ok(!baseXml.includes('flatChance='), 'default flatChance=0 should omit attribute for backward compatibility');
  assert.equal(TilePathMethodWoodcut.fromElement(parseMockElement(baseXml))._flatChance, 0);

  base._flatChance = 0.42;
  const cloned = base.clone();
  assert.equal(cloned._flatChance, 0.42);
  const xmlWithFlat = cloned.serializeXml();
  assert.ok(xmlWithFlat.includes('flatChance="0.42"'), `expected flatChance="0.42" in ${xmlWithFlat}`);
  assert.equal(TilePathMethodWoodcut.fromElement(parseMockElement(xmlWithFlat))._flatChance, 0.42);

  cloned.setDefault();
  assert.equal(cloned._flatChance, 0);

  const maxPerpDist = (pts: Point[]): number => {
    const s = pts[0];
    const e = pts[pts.length - 1];
    const vx = e.x - s.x;
    const vy = e.y - s.y;
    const len = Math.hypot(vx, vy) || 1;
    const nx = vy / len;
    const ny = -vx / len;
    let maxD = 0;
    for (let i = 1; i < pts.length - 1; i++) {
      const d = Math.abs((pts[i].x - s.x) * nx + (pts[i].y - s.y) * ny);
      if (d > maxD) maxD = d;
    }
    return maxD;
  };

  // Straight earless edge when _flatChance = 1 and _wave = 0
  const straight = TilePathMethodWoodcut.instance().clone();
  straight._flatChance = 1;
  straight._wave = 0;
  const straightPts = TilePathMethod.withSeed(42, () =>
    straight.getPath({ x: 20, y: 20 }, { x: 120, y: 20 }, 100, 100, 20, 20, false)
  );
  assert.equal(straightPts.length, 2);
  assert.equal(maxPerpDist(straightPts), 0);

  // Wavy earless edge when _flatChance = 1 and _wave = 0.5
  const wavy = TilePathMethodWoodcut.instance().clone();
  wavy._flatChance = 1;
  wavy._wave = 0.5;
  const wavyPts = TilePathMethod.withSeed(42, () =>
    wavy.getPath({ x: 20, y: 20 }, { x: 120, y: 20 }, 100, 100, 20, 20, false)
  );
  assert.ok(wavyPts.length > 2);
  assert.ok(maxPerpDist(wavyPts) <= 0.25 * 20, `wavy earless edge should stay shallow, got ${maxPerpDist(wavyPts)}`);

  // Preview grid with _flatChance = 1 produces 9 valid tiles with all 12 seams earless
  const allFlat = TilePathMethodWoodcut.instance().clone();
  allFlat._flatChance = 1;
  allFlat._wave = 0;
  const flatGrid = buildPreviewGrid(allFlat, 320, 12345, 3);
  assert.equal(flatGrid.tiles.length, 9);
  assert.equal(flatGrid.seams.length, 12);
  for (const seam of flatGrid.seams) {
    assert.equal(seam.points.length, 2, 'all seams with flatChance=1 and wave=0 should be 2-point straight edges');
  }
  for (const tile of flatGrid.tiles) {
    assertValidNonOverlappingBevel(tile, 4.5, 'woodcut-flat-preview-tile');
  }

  // Mixed grid with _flatChance = 0.5 has both earless and tabbed seams
  const mixed = TilePathMethodWoodcut.instance().clone();
  mixed._flatChance = 0.5;
  mixed._wave = 0;
  const mixedGrid = buildPreviewGrid(mixed, 320, 12345, 3);
  const flatCount = mixedGrid.seams.filter((s) => s.points.length === 2).length;
  assert.ok(flatCount > 0 && flatCount < mixedGrid.seams.length, `expected mix of earless and tabbed seams, got ${flatCount}/${mixedGrid.seams.length}`);
});

function makeSquareGridTile(gx: number, gy: number, size = 100): Tile {
  const tile = new Tile();
  const ox = gx * size;
  const oy = gy * size;
  tile.setDimensions(size, size, { x: ox, y: oy, width: size, height: size }, { x: 0, y: 0, width: size, height: size });
  tile.topPath = [{ x: 0, y: 0 }, { x: size * 0.5, y: 0 }, { x: size, y: 0 }];
  tile.rightPath = [{ x: size, y: 0 }, { x: size, y: size * 0.5 }, { x: size, y: size }];
  tile.bottomPath = [{ x: size, y: size }, { x: size * 0.5, y: size }, { x: 0, y: size }];
  tile.leftPath = [{ x: 0, y: size }, { x: 0, y: size * 0.5 }, { x: 0, y: 0 }];
  return tile;
}

test('chainBoundaryPolylines: single tile 4 edges chain into 1 closed loop without duplicate vertices', () => {
  const tile = makeSquareGridTile(0, 0, 100);
  const segs: Point[][] = [];
  tile.appendUnconnectedPuzzleEdges(segs);
  assert.equal(segs.length, 4);

  const loops = chainBoundaryPolylines(segs);
  assert.equal(loops.length, 1);
  assert.equal(loops[0].isLoop, true);
  assert.equal(loops[0].points.length, 8);
  const first = loops[0].points[0];
  const last = loops[0].points[loops[0].points.length - 1];
  assert.ok(Math.hypot(first.x - last.x, first.y - last.y) > 1);
});

test('chainBoundaryPolylines: connected 2-tile group (grid and graph) chains into 1 closed loop', () => {
  // Grid 2-tile group
  const t1 = makeSquareGridTile(0, 0, 100);
  const t2 = makeSquareGridTile(1, 0, 100);
  t1.rightConnected = true;
  t2.leftConnected = true;

  const gridSegs: Point[][] = [];
  t1.appendUnconnectedPuzzleEdges(gridSegs);
  t2.appendUnconnectedPuzzleEdges(gridSegs);
  assert.equal(gridSegs.length, 6);

  const gridLoops = chainBoundaryPolylines(gridSegs);
  assert.equal(gridLoops.length, 1);
  assert.equal(gridLoops[0].isLoop, true);
  assert.equal(gridLoops[0].points.length, 12);

  // Graph/edge 2-tile group
  const g1 = new Tile();
  g1.setDimensions(100, 100, { x: 0, y: 0, width: 100, height: 100 }, { x: 0, y: 0, width: 100, height: 100 });
  const g2 = new Tile();
  g2.setDimensions(100, 100, { x: 100, y: 0, width: 100, height: 100 }, { x: 0, y: 0, width: 100, height: 100 });
  g1.edges = [
    { neighbor: null, connected: false, isBorder: true, path: [{ x: 0, y: 0 }, { x: 100, y: 0 }] },
    { neighbor: g2, connected: true, isBorder: false, neighborEdgeIndex: 3, path: [{ x: 100, y: 0 }, { x: 100, y: 100 }] },
    { neighbor: null, connected: false, isBorder: true, path: [{ x: 100, y: 100 }, { x: 0, y: 100 }] },
    { neighbor: null, connected: false, isBorder: true, path: [{ x: 0, y: 100 }, { x: 0, y: 0 }] },
  ];
  g2.edges = [
    { neighbor: null, connected: false, isBorder: true, path: [{ x: 0, y: 0 }, { x: 100, y: 0 }] },
    { neighbor: null, connected: false, isBorder: true, path: [{ x: 100, y: 0 }, { x: 100, y: 100 }] },
    { neighbor: null, connected: false, isBorder: true, path: [{ x: 100, y: 100 }, { x: 0, y: 100 }] },
    { neighbor: g1, connected: true, isBorder: false, neighborEdgeIndex: 1, path: [{ x: 0, y: 100 }, { x: 0, y: 0 }] },
  ];

  const graphSegs: Point[][] = [];
  g1.appendUnconnectedPuzzleEdges(graphSegs);
  g2.appendUnconnectedPuzzleEdges(graphSegs);
  assert.equal(graphSegs.length, 6);

  const graphLoops = chainBoundaryPolylines(graphSegs);
  assert.equal(graphLoops.length, 1);
  assert.equal(graphLoops[0].isLoop, true);
  assert.equal(graphLoops[0].points.length, 6);
});

test('chainBoundaryPolylines: 3x3 ring with center hole chains into 2 closed loops', () => {
  const tiles: (Tile | null)[][] = [];
  for (let y = 0; y < 3; y++) {
    const row: (Tile | null)[] = [];
    for (let x = 0; x < 3; x++) {
      row.push(x === 1 && y === 1 ? null : makeSquareGridTile(x, y, 100));
    }
    tiles.push(row);
  }
  for (let y = 0; y < 3; y++) {
    for (let x = 0; x < 3; x++) {
      const t = tiles[y][x];
      if (!t) continue;
      if (x + 1 < 3 && tiles[y][x + 1]) {
        t.rightConnected = true;
        tiles[y][x + 1]!.leftConnected = true;
      }
      if (y + 1 < 3 && tiles[y + 1][x]) {
        t.bottomConnected = true;
        tiles[y + 1][x]!.topConnected = true;
      }
    }
  }

  const segs: Point[][] = [];
  for (let y = 0; y < 3; y++) {
    for (let x = 0; x < 3; x++) {
      tiles[y][x]?.appendUnconnectedPuzzleEdges(segs);
    }
  }

  const loops = chainBoundaryPolylines(segs);
  assert.equal(loops.length, 2);
  assert.ok(loops.every((l) => l.isLoop));
  const lengths = loops.map((l) => l.points.length).sort((a, b) => a - b);
  assert.deepEqual(lengths, [8, 24]);
});

test('chainBoundaryPolylines: Float32 endpoint jitter snaps and chains into 1 closed loop', () => {
  const segs: Point[][] = [
    [{ x: 0, y: 0 }, { x: 100.0001, y: -0.0001 }],
    [{ x: 99.9999, y: 0.0001 }, { x: 100, y: 100 }],
    [{ x: 100.0001, y: 99.9999 }, { x: 0, y: 100 }],
    [{ x: -0.0001, y: 100.0001 }, { x: 0.0001, y: -0.0001 }],
  ];
  const loops = chainBoundaryPolylines(segs);
  assert.equal(loops.length, 1);
  assert.equal(loops[0].isLoop, true);
  assert.equal(loops[0].points.length, 4);
});

test('chainBoundaryPolylines: pinch vertex chains cleanly into closed loops without unused segments', () => {
  // Two diagonally touching squares at (100, 100), both oriented CW in Y-down coordinates
  const t1 = makeSquareGridTile(0, 0, 100);
  const t2 = makeSquareGridTile(1, 1, 100);
  const segs: Point[][] = [];
  t1.appendUnconnectedPuzzleEdges(segs);
  t2.appendUnconnectedPuzzleEdges(segs);

  const loops = chainBoundaryPolylines(segs);
  assert.equal(loops.length, 2);
  assert.ok(loops.every((l) => l.isLoop));
  assert.equal(loops[0].points.length + loops[1].points.length, 16);
});

test('PrimitiveRenderer.buildGlowPolylineTriangles: 90-degree corner with short segments has no foldovers or overshoot', () => {
  const pts: Point[] = [
    { x: 0, y: 0 },
    { x: 20, y: 0 },
    { x: 22, y: 0 },
    { x: 24, y: 0 },
    { x: 24, y: 2 },
    { x: 24, y: 4 },
    { x: 24, y: 24 },
    { x: 0, y: 24 },
  ];
  const glowWidth = 8;
  const data = PrimitiveRenderer.buildGlowPolylineTriangles(
    pts,
    true,
    glowWidth,
    rgba(255, 195, 25, 120),
    2,
    rgba(255, 250, 190, 245)
  );
  assert.ok(data.length > 0 && data.length % 18 === 0);

  for (let i = 0; i < data.length; i += 18) {
    const ax = data[i], ay = data[i + 1];
    const bx = data[i + 6], by = data[i + 7];
    const cx = data[i + 12], cy = data[i + 13];
    const area2 = Math.abs((bx - ax) * (cy - ay) - (by - ay) * (cx - ax));
    assert.ok(area2 > 1e-6, 'triangle must have positive area');
  }

  for (let i = 0; i < data.length; i += 6) {
    const x = data[i];
    const y = data[i + 1];
    assert.ok(Number.isFinite(x) && Number.isFinite(y));
    assert.ok(x >= -glowWidth * 1.5 && x <= 24 + glowWidth * 1.5, `x=${x} out of bounds`);
    assert.ok(y >= -glowWidth * 1.5 && y <= 24 + glowWidth * 1.5, `y=${y} out of bounds`);
  }
});

test('PrimitiveRenderer.buildGlowPolylineTriangles: tight concave curve (R < glowWidth) does not shoot past center', () => {
  // U-shaped concave semicircle of radius 4 centered at (20, 0), indented downward into CW top edge
  const pts: Point[] = [{ x: 0, y: 0 }, { x: 16, y: 0 }];
  const steps = 12;
  for (let s = 1; s < steps; s++) {
    const angle = Math.PI - (Math.PI * s) / steps; // PI -> 0
    pts.push({ x: 20 - 4 * Math.cos(angle), y: 4 * Math.sin(angle) });
  }
  pts.push({ x: 24, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 30 }, { x: 0, y: 30 });

  const glowWidth = 8;
  const data = PrimitiveRenderer.buildGlowPolylineTriangles(
    pts,
    true,
    glowWidth,
    rgba(255, 195, 25, 120),
    2,
    rgba(255, 250, 190, 245)
  );
  assert.ok(data.length > 0 && data.length % 18 === 0);

  for (let i = 0; i < data.length; i += 6) {
    const x = data[i];
    const y = data[i + 1];
    assert.ok(Number.isFinite(x) && Number.isFinite(y));
    // Outer glow vertices above the concave arc must not shoot far below y = 4 + glowWidth
    assert.ok(y >= -glowWidth * 1.5 && y <= 30 + glowWidth * 1.5, `y=${y} out of bounds`);
  }
});

test('PrimitiveRenderer.buildGlowPolylineTriangles: real classic tile polygon produces valid finite triangles', () => {
  const method = TilePathMethodClassic.instance();
  const top = method.getPath({ x: 0, y: 0 }, { x: 100, y: 0 }, 100, 100, 20, 20, false);
  const right = method.getPath({ x: 100, y: 0 }, { x: 100, y: 100 }, 100, 100, 20, 20, true);
  const bottom = method.getPath({ x: 100, y: 100 }, { x: 0, y: 100 }, 100, 100, 20, 20, false);
  const left = method.getPath({ x: 0, y: 100 }, { x: 0, y: 0 }, 100, 100, 20, 20, true);
  const poly = [...top.slice(0, -1), ...right.slice(0, -1), ...bottom.slice(0, -1), ...left.slice(0, -1)];

  const data = PrimitiveRenderer.buildGlowPolylineTriangles(
    poly,
    true,
    6,
    rgba(255, 195, 25, 120),
    2,
    rgba(255, 250, 190, 245)
  );
  assert.ok(data.length > 0 && data.length % 18 === 0);

  for (let i = 0; i < data.length; i += 6) {
    assert.ok(Number.isFinite(data[i]) && Number.isFinite(data[i + 1]));
    const a = data[i + 5];
    assert.ok(a >= 0 && a <= 1, `alpha=${a} out of [0, 1]`);
  }
});

function assertGlowWithinBounds(
  poly: readonly Point[],
  isLoop: boolean,
  glowWidth: number,
  coreWidth: number,
  label: string
): void {
  const data = PrimitiveRenderer.buildGlowPolylineTriangles(
    poly,
    isLoop,
    glowWidth,
    rgba(255, 195, 25, 120),
    coreWidth,
    rgba(255, 250, 190, 245)
  );
  assert.ok(data.length > 0 && data.length % 18 === 0, `${label}: expected valid triangles`);

  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const p of poly) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  const margin = Math.max(glowWidth, coreWidth * 0.5) * 1.5;

  for (let i = 0; i < data.length; i += 6) {
    const x = data[i];
    const y = data[i + 1];
    const a = data[i + 5];
    assert.ok(Number.isFinite(x) && Number.isFinite(y), `${label}: non-finite vertex (${x}, ${y})`);
    assert.ok(a >= 0 && a <= 1, `${label}: alpha=${a} out of [0, 1]`);
    assert.ok(
      x >= minX - margin && x <= maxX + margin && y >= minY - margin && y <= maxY + margin,
      `${label}: vertex (${x.toFixed(2)}, ${y.toFixed(2)}) outside bounds [${(minX - margin).toFixed(2)}, ${(maxX + margin).toFixed(2)}] x [${(minY - margin).toFixed(2)}, ${(maxY + margin).toFixed(2)}]`
    );
  }
}

test('PrimitiveRenderer.buildGlowPolylineTriangles: narrow bulb pinch-off does not produce outward miter spike', () => {
  // Narrow jigsaw-like bulb whose flanks diverge by ~2 deg toward the tip and whose tip radius < glowWidth
  const pts: Point[] = [
    { x: 0, y: 0 },
    { x: 30, y: 0 },
    { x: 29, y: -15 }, // left flank slightly widening outward
    { x: 32, y: -18 }, // narrow rounded tip (width ~6, radius ~3 < glowWidth=8)
    { x: 35, y: -15 }, // right flank slightly widening outward
    { x: 34, y: 0 },
    { x: 64, y: 0 },
    { x: 64, y: 40 },
    { x: 0, y: 40 },
  ];
  assertGlowWithinBounds(pts, true, 8, 2, 'bulb pinch-off');
});

test('PrimitiveRenderer.buildGlowPolylineTriangles: acute spike and near-180 hairpin bevel without overshoot', () => {
  // Acute ~10 deg spike (turn angle 170 deg) + near-180 deg hairpin
  const spike: Point[] = [
    { x: 0, y: 0 },
    { x: 50, y: 0 },
    { x: 80, y: 4 },
    { x: 50, y: 8 },
    { x: 50, y: 50 },
    { x: 0, y: 50 },
  ];
  assertGlowWithinBounds(spike, true, 8, 2, 'acute spike');

  const hairpin: Point[] = [
    { x: 0, y: 0 },
    { x: 40, y: 0 },
    { x: 80, y: 0.05 },
    { x: 40, y: 0.1 },
    { x: 40, y: 40 },
    { x: 0, y: 40 },
  ];
  assertGlowWithinBounds(hairpin, true, 8, 2, 'near-180 hairpin');
});

test('PrimitiveRenderer.buildGlowPolylineTriangles: randomized tile and whimsy polygons stay within bounds', () => {
  const methods: TilePathMethod[] = [
    TilePathMethodClassic.instance(),
    TilePathMethodOnePoint.instance(),
    TilePathMethodWoodcut.instance(),
  ];

  for (let mIdx = 0; mIdx < methods.length; mIdx++) {
    const method = methods[mIdx];
    for (let trial = 0; trial < 15; trial++) {
      const s = 60 + (trial % 4) * 20;
      const top = method.getPath({ x: 0, y: 0 }, { x: s, y: 0 }, s, s, s * 0.2, s * 0.2, trial % 2 === 0);
      const right = method.getPath({ x: s, y: 0 }, { x: s, y: s }, s, s, s * 0.2, s * 0.2, trial % 3 === 0);
      const bottom = method.getPath({ x: s, y: s }, { x: 0, y: s }, s, s, s * 0.2, s * 0.2, trial % 2 === 1);
      const left = method.getPath({ x: 0, y: s }, { x: 0, y: 0 }, s, s, s * 0.2, s * 0.2, trial % 3 === 1);
      const poly = [...top.slice(0, -1), ...right.slice(0, -1), ...bottom.slice(0, -1), ...left.slice(0, -1)];
      assertGlowWithinBounds(poly, true, Math.max(1.0, s * 0.03), Math.max(0.5, s * 0.012), `tile m=${mIdx} t=${trial}`);
      // Also test with larger glowWidth relative to tileSize to stress pinch-offs
      assertGlowWithinBounds(poly, true, s * 0.12, s * 0.03, `tile-wide m=${mIdx} t=${trial}`);
    }
  }

  for (const shape of WHIMSY_SHAPES) {
    const poly = transformWhimsyPolygon(shape, 50, 50, 50, 0);
    assertGlowWithinBounds(poly, true, 6, 2, `whimsy ${shape.name}`);
  }
});

test('PolygonClip.intersectPolygonWithConvex handles convex, concave split, contained, and disjoint cases', () => {
  const square: Point[] = [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
    { x: 100, y: 100 },
    { x: 0, y: 100 },
  ];
  const inner: Point[] = [
    { x: 20, y: 20 },
    { x: 80, y: 20 },
    { x: 80, y: 80 },
    { x: 20, y: 80 },
  ];
  const contained = intersectPolygonWithConvex(inner, square);
  assert.equal(contained.length, 1);
  assert.ok(Math.abs(polygonSignedArea(contained[0]) - 3600) < 1e-2);

  const disjointClip: Point[] = [
    { x: 200, y: 0 },
    { x: 300, y: 0 },
    { x: 300, y: 100 },
    { x: 200, y: 100 },
  ];
  assert.equal(intersectPolygonWithConvex(square, disjointClip).length, 0);

  // U-shaped concave polygon clipped by a horizontal bar across its two prongs -> 2 components
  const uShape: Point[] = [
    { x: 0, y: 0 },
    { x: 30, y: 0 },
    { x: 30, y: 60 },
    { x: 70, y: 60 },
    { x: 70, y: 0 },
    { x: 100, y: 0 },
    { x: 100, y: 100 },
    { x: 0, y: 100 },
  ];
  const topBar: Point[] = [
    { x: -10, y: 10 },
    { x: 110, y: 10 },
    { x: 110, y: 40 },
    { x: -10, y: 40 },
  ];
  const split = intersectPolygonWithConvex(uShape, topBar);
  assert.equal(split.length, 2);
  const totalArea = split.reduce((s, p) => s + polygonSignedArea(p), 0);
  assert.ok(Math.abs(totalArea - 1800) < 1e-2, `expected 1800, got ${totalArea}`);
});

test('PUZZLE_SHAPES are simple clockwise polygons in [0,1]x[0,1] and parseSvgOutline parses SVG shapes', () => {
  for (const shape of PUZZLE_SHAPES) {
    if (shape.id === 'rectangle') {
      assert.equal(shape.points.length, 0);
      continue;
    }
    assert.ok(shape.points.length >= 4, `${shape.id} must have >= 4 points`);
    assert.ok(isSimplePolygon(shape.points), `${shape.id} must be a simple non-self-intersecting polygon`);
    assert.ok(polygonSignedArea(shape.points) > 0.05, `${shape.id} must be clockwise with positive area`);
    for (const p of shape.points) {
      assert.ok(p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1, `${shape.id} point out of [0,1]`);
    }
  }

  const svgPoly = '<svg viewBox="0 0 100 50"><polygon points="0,0 100,0 100,50 0,50"/></svg>';
  const resPoly = parseSvgOutline(svgPoly, 'Rect');
  assert.ok(resPoly.points.length >= 4);
  assert.ok(Math.abs(resPoly.aspect - 2) < 0.01);

  const svgCircle = '<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="40"/></svg>';
  const resCircle = parseSvgOutline(svgCircle, 'Circle');
  assert.ok(resCircle.points.length >= 16);
  assert.ok(Math.abs(resCircle.aspect - 1) < 0.05);

  const svgPath = '<svg viewBox="0 0 100 100"><path d="M 50 10 C 90 10, 90 90, 50 90 C 10 90, 10 10, 50 10 Z"/></svg>';
  const resPath = parseSvgOutline(svgPath, 'Blob');
  assert.ok(resPath.points.length >= 8);
  assert.ok(polygonSignedArea(resPath.points) > 0.1);
});

test('AlphaContour detects transparency and extracts simple CW outline with hole filling and margin', () => {
  const w = 80;
  const h = 80;
  const opaqueRgba = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) opaqueRgba[i * 4 + 3] = 255;
  assert.equal(detectTransparencyFromRgba(opaqueRgba, w, h).hasTransparency, false);

  // Concave L-shape with an interior transparent hole and an isolated 2x2 dust speck
  const rgbaBuf = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const inVerticalBar = x >= 15 && x < 35 && y >= 15 && y < 65;
      const inHorizontalBar = x >= 15 && x < 65 && y >= 45 && y < 65;
      const inHole = x >= 22 && x < 28 && y >= 50 && y < 56;
      const inDust = x >= 70 && x < 72 && y >= 10 && y < 12;
      if ((inVerticalBar || inHorizontalBar || inDust) && !inHole) {
        rgbaBuf[(y * w + x) * 4 + 3] = 255;
      }
    }
  }

  const info = detectTransparencyFromRgba(rgbaBuf, w, h);
  assert.equal(info.hasTransparency, true);

  const noMargin = extractAlphaOutlineFromRgba(rgbaBuf, w, h, 400, 400, { smoothing: 0.45, marginPx: 0 });
  assert.ok(noMargin);
  assert.ok(noMargin.points.length >= 4);
  assert.ok(isSimplePolygon(noMargin.points), 'alpha outline must be simple');
  assert.ok(polygonSignedArea(noMargin.points) > 0.1, 'alpha outline must be clockwise');
  for (const p of noMargin.points) {
    assert.ok(p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1);
  }
  // Dust speck at x=70..72 (scaled x ~350) must be ignored
  assert.ok(noMargin.cropRect.sx + noMargin.cropRect.sw < 345);

  const withMargin = extractAlphaOutlineFromRgba(rgbaBuf, w, h, 400, 400, { smoothing: 0.85, marginPx: 12 });
  assert.ok(withMargin);
  assert.ok(isSimplePolygon(withMargin.points));
  assert.ok(withMargin.cropRect.sw > noMargin.cropRect.sw);
  assert.ok(withMargin.cropRect.sh > noMargin.cropRect.sh);
});

test('ForegroundSegmenter isolates subject on gradient background and respects bg/fg seeds', () => {
  const w = 80;
  const h = 80;
  const rgbaBuf = new Uint8ClampedArray(w * h * 4);

  // Soft blue-to-teal gradient background with a warm orange circle subject in the center
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      const inCircle = Math.hypot(x - 40, y - 40) <= 18;
      if (inCircle) {
        rgbaBuf[idx] = 230;
        rgbaBuf[idx + 1] = 110;
        rgbaBuf[idx + 2] = 40;
      } else {
        rgbaBuf[idx] = 35 + Math.round((x / w) * 35);
        rgbaBuf[idx + 1] = 115 + Math.round((y / h) * 45);
        rgbaBuf[idx + 2] = 185;
      }
      rgbaBuf[idx + 3] = 255;
    }
  }

  const seg = segmentForegroundFromRgba(rgbaBuf, w, h, { tolerance: 0.45 });
  assert.ok(seg.foregroundRatio > 0.1 && seg.foregroundRatio < 0.35, `unexpected fgRatio=${seg.foregroundRatio}`);
  // Center pixel is foreground, corner pixel is background
  assert.equal(seg.rgba[(40 * w + 40) * 4 + 3], 255);
  assert.equal(seg.rgba[(2 * w + 2) * 4 + 3], 0);

  // Add an interior background pocket (white patch inside orange circle) + bg seed,
  // and a border-touching foreground strip + fg seed
  for (let y = 36; y < 44; y++) {
    for (let x = 36; x < 44; x++) {
      const idx = (y * w + x) * 4;
      rgbaBuf[idx] = 245;
      rgbaBuf[idx + 1] = 245;
      rgbaBuf[idx + 2] = 245;
    }
  }
  for (let y = 0; y < 12; y++) {
    for (let x = 34; x < 46; x++) {
      const idx = (y * w + x) * 4;
      rgbaBuf[idx] = 230;
      rgbaBuf[idx + 1] = 110;
      rgbaBuf[idx + 2] = 40;
    }
  }

  const seeded = segmentForegroundFromRgba(rgbaBuf, w, h, {
    tolerance: 0.45,
    seeds: [
      { x: 40 / (w - 1), y: 40 / (h - 1), kind: 'bg' },
      { x: 40 / (w - 1), y: 4 / (h - 1), kind: 'fg' },
    ],
  });
  assert.equal(seeded.rgba[(40 * w + 40) * 4 + 3], 0, 'bg seed should mark interior pocket as background');
  assert.equal(seeded.rgba[(4 * w + 40) * 4 + 3], 255, 'fg seed should protect border-touching subject');
});

test('ForegroundSegmenter preserves dark brown subject on transparent (0,0,0,0) RGBA PNG and allows bg seed removal', () => {
  const w = 80;
  const h = 80;
  const rgbaBuf = new Uint8ClampedArray(w * h * 4); // (0,0,0,0) transparent background

  // Dark brown boot-like region + red hat-like region
  for (let y = 15; y < 65; y++) {
    for (let x = 25; x < 55; x++) {
      const idx = (y * w + x) * 4;
      if (y < 35) {
        rgbaBuf[idx] = 200;
        rgbaBuf[idx + 1] = 20;
        rgbaBuf[idx + 2] = 20;
      } else {
        rgbaBuf[idx] = 85;
        rgbaBuf[idx + 1] = 45;
        rgbaBuf[idx + 2] = 20;
      }
      rgbaBuf[idx + 3] = 255;
    }
  }

  const seg = segmentForegroundFromRgba(rgbaBuf, w, h, { tolerance: 0.45 });
  assert.equal(seg.rgba[(50 * w + 40) * 4 + 3], 255, 'dark brown motif must not be flooded away');
  assert.equal(seg.rgba[(25 * w + 40) * 4 + 3], 255, 'red motif must be preserved');
  assert.equal(seg.rgba[(5 * w + 5) * 4 + 3], 0, 'transparent background stays transparent');

  // Clicking bg seed on the red region removes the red region while keeping the dark brown region
  const segSeed = segmentForegroundFromRgba(rgbaBuf, w, h, {
    tolerance: 0.45,
    seeds: [{ x: 40 / (w - 1), y: 25 / (h - 1), kind: 'bg' }],
  });
  assert.equal(segSeed.rgba[(25 * w + 40) * 4 + 3], 0, 'bg seed removes clicked opaque region');
  assert.equal(segSeed.rgba[(50 * w + 40) * 4 + 3], 255, 'distinct dark brown region remains foreground');
});

test('ForegroundSegmenter isolates dark subject and bottom-touching post from green bokeh background', () => {
  const w = 96;
  const h = 96;
  const rgbaBuf = new Uint8ClampedArray(w * h * 4);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      const inBird = Math.hypot(x - 50, y - 42) <= 14;
      const inPost = x >= 38 && x <= 60 && y >= 55;
      if (inBird) {
        rgbaBuf[idx] = 45;
        rgbaBuf[idx + 1] = 40;
        rgbaBuf[idx + 2] = 42;
      } else if (inPost) {
        rgbaBuf[idx] = 165;
        rgbaBuf[idx + 1] = 148;
        rgbaBuf[idx + 2] = 130;
      } else {
        // Olive-green bokeh with subtle smooth patches
        const wave = Math.sin(x * 0.15) * 10 + Math.cos(y * 0.15) * 10;
        rgbaBuf[idx] = Math.max(0, Math.min(255, 145 + wave));
        rgbaBuf[idx + 1] = Math.max(0, Math.min(255, 160 + wave));
        rgbaBuf[idx + 2] = Math.max(0, Math.min(255, 70 + wave * 0.5));
      }
      rgbaBuf[idx + 3] = 255;
    }
  }

  const seg = segmentForegroundFromRgba(rgbaBuf, w, h, { tolerance: 0.45 });
  assert.equal(seg.rgba[(42 * w + 50) * 4 + 3], 255, 'dark bird must be foreground');
  assert.equal(seg.rgba[(75 * w + 49) * 4 + 3], 255, 'bottom-touching post must be foreground');
  assert.equal(seg.rgba[(10 * w + 10) * 4 + 3], 0, 'green bokeh top-left must be background');
  assert.equal(seg.rgba[(80 * w + 80) * 4 + 3], 0, 'green bokeh bottom-right must be background');
  assert.ok(seg.foregroundRatio > 0.12 && seg.foregroundRatio < 0.30, `unexpected fgRatio=${seg.foregroundRatio}`);
});

test('ForegroundSegmenter single bg seed removes textured wooden post while keeping dark bird', () => {
  const w = 96;
  const h = 96;
  const rgbaBuf = new Uint8ClampedArray(w * h * 4);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      const inBird = Math.hypot(x - 50, y - 38) <= 14;
      const inPost = x >= 38 && x <= 60 && y >= 55;
      if (inBird) {
        rgbaBuf[idx] = 40;
        rgbaBuf[idx + 1] = 36;
        rgbaBuf[idx + 2] = 38;
      } else if (inPost) {
        // Textured wood grain: alternating light and dark vertical stripes
        const stripe = x % 3 === 0 ? -25 : 20;
        rgbaBuf[idx] = 165 + stripe;
        rgbaBuf[idx + 1] = 148 + stripe;
        rgbaBuf[idx + 2] = 130 + stripe;
      } else {
        rgbaBuf[idx] = 145;
        rgbaBuf[idx + 1] = 160;
        rgbaBuf[idx + 2] = 70;
      }
      rgbaBuf[idx + 3] = 255;
    }
  }

  const seg = segmentForegroundFromRgba(rgbaBuf, w, h, {
    tolerance: 0.45,
    seeds: [{ x: 49 / (w - 1), y: 75 / (h - 1), kind: 'bg' }],
  });
  assert.equal(seg.rgba[(38 * w + 50) * 4 + 3], 255, 'dark bird remains foreground');
  assert.equal(seg.rgba[(75 * w + 49) * 4 + 3], 0, 'clicked post center is removed');
  assert.equal(seg.rgba[(85 * w + 42) * 4 + 3], 0, 'textured post stripes are removed');
});

test('ForegroundSegmenter color-aware fg brush protects narrow beak without green halo', () => {
  const w = 96;
  const h = 96;
  const rgbaBuf = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      const inBeak = x >= 45 && x <= 51 && y >= 40 && y <= 55;
      if (inBeak) {
        rgbaBuf[idx] = 80;
        rgbaBuf[idx + 1] = 65;
        rgbaBuf[idx + 2] = 55;
      } else {
        rgbaBuf[idx] = 130;
        rgbaBuf[idx + 1] = 155;
        rgbaBuf[idx + 2] = 65;
      }
      rgbaBuf[idx + 3] = 255;
    }
  }

  const seg = segmentForegroundFromRgba(rgbaBuf, w, h, {
    tolerance: 0.45,
    seeds: [{ x: 48 / (w - 1), y: 47 / (h - 1), kind: 'fg' }],
  });
  assert.equal(seg.rgba[(47 * w + 48) * 4 + 3], 255, 'clicked beak center is foreground');
  assert.equal(seg.rgba[(47 * w + 55) * 4 + 3], 0, 'green pixel 4px outside beak must stay background');
  assert.equal(seg.rgba[(47 * w + 41) * 4 + 3], 0, 'green pixel 4px left of beak must stay background');
});

test('AlphaContour maps outline coordinates accurately into cropRect without inward shift', () => {
  const w = 100;
  const h = 100;
  const rgbaBuf = new Uint8ClampedArray(w * h * 4);
  for (let y = 20; y < 80; y++) {
    for (let x = 20; x < 80; x++) {
      rgbaBuf[(y * w + x) * 4 + 3] = 255;
    }
  }
  const res = extractAlphaOutlineFromRgba(rgbaBuf, w, h, 1000, 1000, { smoothing: 0, marginPx: 0 });
  assert.ok(res);
  // Every opaque pixel corner (200..800 in 1000x1000) must lie inside or on the extracted polygon
  const cr = res.cropRect;
  const polyImg = res.points.map((p) => ({ x: cr.sx + p.x * cr.sw, y: cr.sy + p.y * cr.sh }));
  assert.ok(pointInPolygon({ x: 205, y: 205 }, polyImg), 'top-left corner of opaque square must be inside contour');
  assert.ok(pointInPolygon({ x: 795, y: 795 }, polyImg), 'bottom-right corner of opaque square must be inside contour');
});

test('featherAlphaMask creates soft anti-aliased edge with white RGB channels', () => {
  const w = 16;
  const h = 16;
  const rgbaBuf = new Uint8ClampedArray(w * h * 4);
  for (let y = 5; y <= 10; y++) {
    for (let x = 5; x <= 10; x++) {
      rgbaBuf[(y * w + x) * 4 + 3] = 255;
    }
  }
  const mask = featherAlphaMask(rgbaBuf, w, h, 1);
  const coreIdx = (7 * w + 7) * 4;
  const edgeIdx = (4 * w + 7) * 4;
  const farIdx = (0 * w + 0) * 4;
  assert.equal(mask[coreIdx], 255);
  assert.equal(mask[coreIdx + 1], 255);
  assert.equal(mask[coreIdx + 2], 255);
  assert.equal(mask[coreIdx + 3], 255);
  assert.ok(mask[edgeIdx + 3] > 0 && mask[edgeIdx + 3] < 255, `expected soft edge alpha, got ${mask[edgeIdx + 3]}`);
  assert.equal(mask[farIdx + 3], 0);
});

test('ContourEdit supports vertex move, insert, delete with simplicity guard, and image-space round-trip', () => {
  const square: Point[] = [
    { x: 100, y: 100 },
    { x: 300, y: 100 },
    { x: 300, y: 300 },
    { x: 100, y: 300 },
  ];
  const outline = imagePointsToOutlineResult(square, 500, 500);
  assert.ok(outline);
  const back = outlineResultToImagePoints(outline);
  assert.equal(back.length, 4);
  for (let i = 0; i < 4; i++) {
    assert.ok(Math.hypot(back[i].x - square[i].x, back[i].y - square[i].y) < 1e-3);
  }

  assert.equal(findNearestContourVertex(square, { x: 298, y: 103 }, 10), 1);
  assert.equal(findNearestContourVertex(square, { x: 200, y: 200 }, 10), -1);

  const edgeHit = findNearestContourEdge(square, { x: 200, y: 104 }, 8);
  assert.ok(edgeHit && edgeHit.edgeIndex === 0);
  assert.ok(Math.abs(edgeHit.point.x - 200) < 1e-6 && Math.abs(edgeHit.point.y - 100) < 1e-6);

  const inserted = insertContourVertex(square, 0, { x: 200, y: 100 });
  assert.equal(inserted.length, 5);
  const moved = moveContourVertex(inserted, 1, { x: 200, y: 60 });
  assert.equal(moved[1].y, 60);

  const deleted = deleteContourVertex(moved, 1);
  assert.ok(deleted && deleted.length === 4);
  const tri = square.slice(0, 3);
  assert.equal(deleteContourVertex(tri, 0), null);
});

test('GrabCutSegmenter separates centered subject from multi-colored gradient background', () => {
  const w = 96;
  const h = 96;
  const rgbaBuf = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      const inSubject = Math.hypot(x - 48, y - 48) <= 22;
      if (inSubject) {
        rgbaBuf[idx] = 210;
        rgbaBuf[idx + 1] = 45;
        rgbaBuf[idx + 2] = 40;
      } else {
        // Multi-colored gradient background (blue sky top -> green grass bottom)
        const t = y / (h - 1);
        rgbaBuf[idx] = Math.round(40 + t * 50);
        rgbaBuf[idx + 1] = Math.round(110 + t * 80);
        rgbaBuf[idx + 2] = Math.round(210 - t * 140);
      }
      rgbaBuf[idx + 3] = 255;
    }
  }

  const seg = segmentForegroundGrabCut(rgbaBuf, w, h, { tolerance: 0.45 });
  assert.equal(seg.rgba[(48 * w + 48) * 4 + 3], 255, 'center subject must be foreground');
  assert.equal(seg.rgba[(2 * w + 2) * 4 + 3], 0, 'top-left corner must be background');
  assert.equal(seg.rgba[((h - 3) * w + (w - 3)) * 4 + 3], 0, 'bottom-right corner must be background');
  assert.ok(seg.foregroundRatio > 0.1 && seg.foregroundRatio < 0.35, `unexpected fgRatio=${seg.foregroundRatio}`);
});

test('GrabCutSegmenter respects explicit fg and bg user seeds', () => {
  const w = 80;
  const h = 80;
  const rgbaBuf = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      const inCenter = x >= 28 && x <= 52 && y >= 28 && y <= 52;
      const inTopBar = y <= 14 && x >= 24 && x <= 56;
      if (inCenter) {
        rgbaBuf[idx] = 190;
        rgbaBuf[idx + 1] = 70;
        rgbaBuf[idx + 2] = 50;
      } else if (inTopBar) {
        rgbaBuf[idx] = 60;
        rgbaBuf[idx + 1] = 90;
        rgbaBuf[idx + 2] = 180;
      } else {
        rgbaBuf[idx] = 235;
        rgbaBuf[idx + 1] = 235;
        rgbaBuf[idx + 2] = 235;
      }
      rgbaBuf[idx + 3] = 255;
    }
  }

  const seg = segmentForegroundGrabCut(rgbaBuf, w, h, {
    tolerance: 0.45,
    seeds: [
      { x: 40 / (w - 1), y: 40 / (h - 1), kind: 'bg' },
      { x: 40 / (w - 1), y: 7 / (h - 1), kind: 'fg' },
    ],
  });
  assert.equal(seg.rgba[(40 * w + 40) * 4 + 3], 0, 'bg-seeded center must be background');
  assert.equal(seg.rgba[(7 * w + 40) * 4 + 3], 255, 'fg-seeded top bar must be foreground');
});

test('GrabCutSegmenter preserves existing transparency', () => {
  const w = 80;
  const h = 80;
  const rgbaBuf = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      const inCircle = Math.hypot(x - 40, y - 40) <= 18;
      if (inCircle) {
        rgbaBuf[idx] = 200;
        rgbaBuf[idx + 1] = 140;
        rgbaBuf[idx + 2] = 60;
        rgbaBuf[idx + 3] = 255;
      }
    }
  }
  const seg = segmentForegroundGrabCut(rgbaBuf, w, h, { tolerance: 0.45 });
  assert.equal(seg.rgba[(40 * w + 40) * 4 + 3], 255, 'opaque center stays foreground');
  assert.equal(seg.rgba[(5 * w + 5) * 4 + 3], 0, 'transparent corner stays transparent');
});

test('extractSamPromptPoints maps empty, explicit, and dense seeds into bounded pixel prompts', () => {
  const empty = extractSamPromptPoints([], 200, 100);
  assert.deepEqual(empty.points, [[100, 50]]);
  assert.deepEqual(empty.labels, [1]);

  const explicit = extractSamPromptPoints(
    [
      { x: 0.25, y: 0.5, kind: 'fg' },
      { x: 0.75, y: 0.25, kind: 'bg' },
    ],
    101,
    101
  );
  assert.deepEqual(explicit.points, [
    [25, 50],
    [75, 25],
  ]);
  assert.deepEqual(explicit.labels, [1, 0]);

  const denseSeeds = [];
  for (let i = 0; i < 60; i++) {
    denseSeeds.push({
      x: i / 59,
      y: i % 2 === 0 ? 0.3 : 0.7,
      kind: i % 3 === 0 ? ('bg' as const) : ('fg' as const),
    });
  }
  const bounded = extractSamPromptPoints(denseSeeds, 300, 200, 24);
  assert.ok(bounded.points.length <= 24, `expected <= 24 points, got ${bounded.points.length}`);
  assert.ok(bounded.labels.includes(1) && bounded.labels.includes(0), 'must preserve both fg and bg labels');
});

test('buildSamResultFromMask thresholds float logits by tolerance and handles binary uint8 masks', () => {
  const w = 4;
  const h = 1;
  const rgba = new Uint8ClampedArray(w * h * 4).fill(255);
  // Float logits spanning negative to positive
  const logits = new Float32Array([-1.5, -0.5, 0.5, 1.5]);

  const lowTol = buildSamResultFromMask(rgba, w, h, logits, true, 0, 0.25);
  const highTol = buildSamResultFromMask(rgba, w, h, logits, true, 0, 0.75);
  assert.ok(highTol.foregroundRatio > lowTol.foregroundRatio, 'higher tolerance must keep more foreground');
  assert.equal(lowTol.rgba[3 * 4 + 3], 255);
  assert.equal(lowTol.rgba[0 * 4 + 3], 0);
  assert.equal(highTol.rgba[1 * 4 + 3], 255);

  // Binary uint8 mask with existing transparency on pixel 0
  const rgbaTrans = new Uint8ClampedArray(w * h * 4).fill(255);
  rgbaTrans[3] = 0;
  const binMask = new Uint8Array([1, 1, 0, 1]);
  const binRes = buildSamResultFromMask(rgbaTrans, w, h, binMask, false, 0, 0.45);
  assert.equal(binRes.rgba[0 * 4 + 3], 0, 'original transparent pixel stays transparent');
  assert.equal(binRes.rgba[1 * 4 + 3], 255);
  assert.equal(binRes.rgba[2 * 4 + 3], 0);
  assert.equal(binRes.rgba[3 * 4 + 3], 255);
});

test('parseSvgOutline handles malformed paths, compact arc flags, and ignores defs/clipPath/comments', () => {
  // Malformed paths must terminate cleanly instead of hanging
  assert.throws(() => parseSvgOutline('<svg><path d="10 20 30 40"/></svg>'));
  const trailingAfterZ = parseSvgOutline('<svg><path d="M 0 0 L 100 0 L 100 100 L 0 100 Z 50 50 X 9"/></svg>');
  assert.ok(trailingAfterZ.points.length >= 3);

  // Compact SVG arc flags (0150 => largeArc=0, sweep=1, x=50)
  const arcRes = parseSvgOutline(
    '<svg><path d="M 0 50 A 50 50 0 0150 0 A 50 50 0 01100 50 A 50 50 0 0150 100 A 50 50 0 010 50 Z"/></svg>'
  );
  assert.ok(arcRes.points.length >= 16);
  assert.ok(Math.abs(arcRes.aspect - 1) < 0.15, `expected circular aspect ~1, got ${arcRes.aspect}`);

  // Shapes inside XML comments and <defs>/<clipPath> must be ignored in favor of real silhouette
  const defsSvg = `
    <svg>
      <!-- <rect x="0" y="0" width="1000" height="1000"/> -->
      <defs>
        <clipPath id="c"><rect x="0" y="0" width="900" height="900"/></clipPath>
      </defs>
      <rect x="0" y="0" width="100" height="50"/>
    </svg>
  `;
  const defsRes = parseSvgOutline(defsSvg);
  assert.ok(Math.abs(defsRes.aspect - 2) < 0.05, `expected aspect 2 from real rect, got ${defsRes.aspect}`);
});

test('ForegroundSegmenter keeps sparse transparent pixels transparent and handles border bg seed decrease-key', () => {
  const w = 64;
  const h = 64;
  const rgbaBuf = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      const inSubject = Math.hypot(x - 32, y - 32) <= 18;
      if (inSubject) {
        rgbaBuf[idx] = 220;
        rgbaBuf[idx + 1] = 80;
        rgbaBuf[idx + 2] = 40;
      } else {
        rgbaBuf[idx] = 40;
        rgbaBuf[idx + 1] = 110;
        rgbaBuf[idx + 2] = 190;
      }
      rgbaBuf[idx + 3] = 255;
    }
  }
  // Mark 4 pixels (< 0.1% << 3%) as transparent inside the subject
  for (const [tx, ty] of [[32, 32], [33, 32], [32, 33], [33, 33]]) {
    rgbaBuf[(ty * w + tx) * 4 + 3] = 0;
  }

  // Add an explicit bg seed right on the border pixel (triggers decrease-key on an already-bucketed pixel)
  const seg = segmentForegroundFromRgba(rgbaBuf, w, h, {
    tolerance: 0.45,
    seeds: [{ x: 0, y: 0, kind: 'bg' }],
  });
  for (const [tx, ty] of [[32, 32], [33, 32], [32, 33], [33, 33]]) {
    assert.equal(seg.rgba[(ty * w + tx) * 4 + 3], 0, 'sparse transparent pixel must remain transparent');
  }
  assert.ok(seg.foregroundRatio > 0.15 && seg.foregroundRatio < 0.65);
  // Corner border pixels must remain background (alpha = 0)
  assert.equal(seg.rgba[((h - 1) * w + (w - 1)) * 4 + 3], 0);
});

test('TilePathMethod.deserializeXml parses built-in presets, round-trips all classes, and clamps adversarial values', () => {
  // Invalid / unknown XML returns null
  assert.equal(TilePathMethod.deserializeXml(''), null);
  assert.equal(TilePathMethod.deserializeXml('<Unknown />'), null);
  assert.equal(TilePathMethod.deserializeXml('not xml at all'), null);

  // Round-trip Classic, Woodcut, OnePoint
  for (const method of [
    TilePathMethodClassic.instance().clone(),
    TilePathMethodWoodcut.instance().clone(),
    TilePathMethodOnePoint.instance().clone(),
  ]) {
    if (method instanceof TilePathMethodWoodcut) {
      method._whimsies = true;
      method._whimsyTheme = 'sea';
      method._flatChance = 0.35;
    }
    const parsed = TilePathMethod.deserializeXml(method.serializeXml());
    assert.ok(parsed, `failed to deserialize ${method.name}`);
    assert.equal(parsed.name, method.name);
    assert.equal(parsed.equals(method), true);
  }

  // Parse real built-in .jpt preset files directly
  for (const file of ['Ravensburger.jpt', 'Wentworth.jpt', 'Whimsies.jpt', 'Triangles.jpt']) {
    const xml = readFileSync(resolve('public/styles', file), 'utf8');
    const parsed = TilePathMethod.deserializeXml(xml);
    assert.ok(parsed, `failed to parse built-in preset ${file}`);
    TilePathMethod.seedRandom(42);
    const poly = parsed.getPolygon(180, 180);
    assert.ok(poly.length >= 4);
    assert.ok(poly.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y)));
  }

  // Adversarial values must be clamped safely (no OOM, no division by zero / NaN)
  const hostileClassic = TilePathMethod.deserializeXml(
    '<Classic excess="-1.25" variance="5" interpolations="10000000" interpolationDistance="9" />'
  ) as TilePathMethodClassic;
  assert.ok(hostileClassic);
  assert.ok(hostileClassic._excess >= 0.05 && hostileClassic._excess <= 1.5);
  assert.ok(hostileClassic._variance >= 0 && hostileClassic._variance <= 1);
  assert.ok(hostileClassic._interpolations <= 16);
  assert.ok(hostileClassic._interpolationDistance <= 1);
  TilePathMethod.seedRandom(7);
  const safePoly = hostileClassic.getPolygon(160, 160);
  assert.ok(safePoly.length >= 4 && safePoly.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y)));

  const hostileWoodcut = TilePathMethod.deserializeXml(
    '<Woodcut excess="-2" flatChance="5" doubleChance="-1" interpolations="999999" />'
  ) as TilePathMethodWoodcut;
  assert.ok(hostileWoodcut);
  assert.equal(hostileWoodcut._flatChance, 1);
  assert.equal(hostileWoodcut._doubleChance, 0);
  assert.equal(hostileWoodcut._interpolations, 16);
});

test('SamSegmenter.clearImageCache and disposeModel dispose cached tensors and model instance', async () => {
  const seg = new SamSegmenter();
  let embeddingDisposed = 0;
  let modelDisposed = 0;

  const segPriv = seg as unknown as {
    cachedEmbedding: {
      imageKey: number;
      originalSizes: unknown;
      reshapedInputSizes: unknown;
      embeddings: Record<string, unknown>;
    } | null;
    modelPromise: Promise<{ model: { dispose: () => Promise<void> }; processor: unknown; backend: 'wasm' }> | null;
  };
  segPriv.cachedEmbedding = {
    imageKey: 1,
    originalSizes: [],
    reshapedInputSizes: [],
    embeddings: {
      image_embeddings: { dispose: () => { embeddingDisposed++; } },
    },
  };
  segPriv.modelPromise = Promise.resolve({
    model: { dispose: async () => { modelDisposed++; } },
    processor: {},
    backend: 'wasm',
  });

  await seg.disposeModel();
  assert.equal(embeddingDisposed, 1);
  assert.equal(modelDisposed, 1);
  assert.equal(segPriv.cachedEmbedding, null);
  assert.equal(segPriv.modelPromise, null);
});

test('Triangulate returns TypedArrays matching polygon area and builds wireframe edge indices', () => {
  // Concave L-shape: 100x100 minus top-right 50x50 = 7500
  const lShape: Point[] = [
    { x: 0, y: 0 },
    { x: 50, y: 0 },
    { x: 50, y: 50 },
    { x: 100, y: 50 },
    { x: 100, y: 100 },
    { x: 0, y: 100 },
  ];

  const { vertices, indices } = triangulatePolygonIndexed(lShape);
  assert.ok(vertices instanceof Float32Array);
  assert.ok(indices instanceof Uint16Array);
  assert.equal(vertices.length, lShape.length * 2);
  assert.equal(indices.length % 3, 0);

  let triArea = 0;
  for (let i = 0; i < indices.length; i += 3) {
    const i0 = indices[i] * 2;
    const i1 = indices[i + 1] * 2;
    const i2 = indices[i + 2] * 2;
    const ax = vertices[i0], ay = vertices[i0 + 1];
    const bx = vertices[i1], by = vertices[i1 + 1];
    const cx = vertices[i2], cy = vertices[i2 + 1];
    triArea += Math.abs((bx - ax) * (cy - ay) - (by - ay) * (cx - ax)) * 0.5;
  }
  assert.ok(Math.abs(triArea - 7500) < 1e-3, `expected area 7500, got ${triArea}`);

  const wf16 = buildTriangleWireframeIndices(indices);
  assert.ok(wf16 instanceof Uint16Array);
  assert.equal(wf16.length, indices.length * 2);
  for (let t = 0; t < indices.length / 3; t++) {
    const a = indices[t * 3];
    const b = indices[t * 3 + 1];
    const c = indices[t * 3 + 2];
    assert.deepEqual(Array.from(wf16.slice(t * 6, t * 6 + 6)), [a, b, b, c, c, a]);
  }

  const wf32 = buildTriangleWireframeIndices(indices, true);
  assert.ok(wf32 instanceof Uint32Array);
  assert.deepEqual(Array.from(wf32), Array.from(wf16));

  // Verify Uint32Array path when vertexCount > 65535
  const bigVerts = new Float32Array(65536 * 2);
  for (let i = 0; i < 65536; i++) {
    const ang = (i / 65536) * Math.PI * 2;
    bigVerts[i * 2] = Math.cos(ang);
    bigVerts[i * 2 + 1] = Math.sin(ang);
  }
  const bigIdx = triangulateVertices(bigVerts);
  assert.ok(bigIdx instanceof Uint32Array, 'expected Uint32Array for > 65535 vertices');
  assert.ok(bigIdx.length > 0 && bigIdx.length % 3 === 0);
});
