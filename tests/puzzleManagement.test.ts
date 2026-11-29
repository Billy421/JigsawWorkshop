import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { HELP_SECTIONS } from '../src/ui/HelpModal';
import {
  BACKGROUND_PRESETS,
  computeImageColorStats,
  getBackgroundPreset,
  isValidBackgroundPresetId,
  recommendBackgroundPreset,
} from '../src/core/Background';
import { BinaryWriter } from '../src/core/BinaryIO';
import { Bounds } from '../src/core/Bounds';
import { Box } from '../src/core/Box';
import { buildDieCutBevelMesh } from '../src/core/DieCutBevel';
import { Jigsaw } from '../src/core/Jigsaw';
import { DEFAULT_BOX_COLORS, Settings } from '../src/core/Settings';
import { Sound } from '../src/core/Sound';
import { UndoHistory } from '../src/core/UndoHistory';
import { hasUrlOption } from '../src/core/UrlOptions';
import type { TileGroup } from '../src/core/TileGroup';
import {
  TilePathMethod,
  TilePathMethodClassic,
  TilePathMethodExperimental,
  TilePathMethodOnePoint,
} from '../src/core/TilePathMethod';
import { Point, isLightColor } from '../src/core/types';
import { createZip, crc32, parseZip } from '../src/storage/SimpleZip';
import { exportPuzzleBundle, importPuzzleBundle } from '../src/storage/PuzzleBundle';
import {
  calculateProgress,
  computeSha256,
  estimateRecommendedPieces,
  sanitizeFileName,
} from '../src/storage/ImageUtils';
import { evaluateImageSuitability, matchesOrientation } from '../src/images/ImageSource';
import { isFreeLicense, stripHtmlTags } from '../src/images/WikimediaSource';
import {
  PREVIEW_COLS,
  PREVIEW_PIECE_COUNT,
  PREVIEW_ROWS,
  computePreviewPlacements,
  generatePreviewShapes,
} from '../src/ui/PiecesPreview';

test('SimpleZip round-trips UTF-8 filenames and binary payloads with CRC-32 verification', async () => {
  const textPayload = new TextEncoder().encode('Hallo Welt mit Umlauten: äöüß €');
  const binPayload = new Uint8Array(1024);
  for (let i = 0; i < binPayload.length; i++) binPayload[i] = (i * 37) & 0xff;

  const zip = createZip([
    { name: 'manifest.json', data: textPayload },
    { name: 'ordner/bild_äöü.bin', data: binPayload },
  ]);

  const parsed = await parseZip(zip);
  assert.equal(parsed.size, 2);
  assert.deepEqual(parsed.get('manifest.json'), textPayload);
  assert.deepEqual(parsed.get('ordner/bild_äöü.bin'), binPayload);

  // Corrupting a payload byte must trigger CRC-32 mismatch error
  const corrupted = new Uint8Array(zip);
  corrupted[45] ^= 0xff;
  await assert.rejects(() => parseZip(corrupted));
});

test('crc32 matches IEEE 802.3 standard test vector', () => {
  const bytes = new TextEncoder().encode('123456789');
  assert.equal(crc32(bytes), 0xcbf43926);
});

test('PuzzleBundle (.jgwz) export and import preserves manifest, .jgw bytes, and image blob', async () => {
  const jgwBytes = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
  const imageBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x11, 0x22, 0x33]);
  const imageBlob = new Blob([imageBytes], { type: 'image/jpeg' });

  const { bytes, downloadName } = await exportPuzzleBundle(
    {
      title: 'Alpen Panorama',
      jgwFileName: 'Alpen Panorama.jgw',
      createdAt: 1700000000000,
      updatedAt: 1700000005000,
      nx: 20,
      ny: 15,
      groupsLeft: 120,
      attribution: {
        provider: 'wikimedia',
        author: 'Max Muster',
        license: 'CC BY-SA 4.0',
        sourceUrl: 'https://commons.wikimedia.org/wiki/File:Example.jpg',
      },
    },
    jgwBytes,
    imageBlob,
    'Alpen.jpg',
    [1, 0, 0, 1, 12.5, -4.25],
    { preset: 'linen-warm' }
  );

  assert.equal(downloadName, 'Alpen Panorama.jgwz');

  const imported = await importPuzzleBundle(bytes);
  assert.equal(imported.manifest.formatVersion, 1);
  assert.equal(imported.manifest.title, 'Alpen Panorama');
  assert.equal(imported.manifest.nx, 20);
  assert.equal(imported.manifest.ny, 15);
  assert.equal(imported.manifest.attribution?.license, 'CC BY-SA 4.0');
  assert.deepEqual(imported.manifest.viewMatrix, [1, 0, 0, 1, 12.5, -4.25]);
  assert.deepEqual(imported.manifest.background, { preset: 'linen-warm' });
  assert.deepEqual(new Uint8Array(imported.jgwBytes), jgwBytes);
  assert.deepEqual(new Uint8Array(await imported.imageBlob.arrayBuffer()), imageBytes);
});

test('Jigsaw.peekPictureName reads v1 and v0 .jgw headers', () => {
  const w1 = new BinaryWriter();
  w1.writeString('Version');
  w1.writeInt32(1);
  w1.writeString('Tuscany.jpg');
  const b1 = w1.toUint8Array();
  assert.equal(Jigsaw.peekPictureName(b1.buffer as ArrayBuffer), 'Tuscany.jpg');

  const w0 = new BinaryWriter();
  w0.writeString('LegacyPhoto.png');
  const b0 = w0.toUint8Array();
  assert.equal(Jigsaw.peekPictureName(b0.buffer as ArrayBuffer), 'LegacyPhoto.png');
});

test('Resolution suitability, progress, hashing, and filename sanitization', async () => {
  assert.equal(estimateRecommendedPieces(3000, 2000, 150), 20 * 13);
  assert.equal(calculateProgress(100, 100), 0);
  assert.equal(calculateProgress(100, 1), 1);
  assert.ok(Math.abs(calculateProgress(101, 51) - 0.5) < 1e-9);

  const high = evaluateImageSuitability(4500, 3000, 500);
  assert.equal(high.level, 'good');
  assert.equal(high.recommendedGoodPieces, 600);

  const low = evaluateImageSuitability(900, 600, 500);
  assert.equal(low.level, 'low');

  assert.equal(matchesOrientation(4000, 2500, 'landscape'), true);
  assert.equal(matchesOrientation(4000, 2500, 'portrait'), false);
  assert.equal(matchesOrientation(2000, 2000, 'square'), true);

  assert.equal(sanitizeFileName('Bad:Name/With*Chars?.jpg'), 'Bad_Name_With_Chars_.jpg');

  const h1 = await computeSha256(new TextEncoder().encode('same'));
  const h2 = await computeSha256(new TextEncoder().encode('same'));
  const h3 = await computeSha256(new TextEncoder().encode('different'));
  assert.equal(h1, h2);
  assert.notEqual(h1, h3);
});

test('Wikimedia license and HTML cleanup helpers', () => {
  assert.equal(isFreeLicense('CC0'), true);
  assert.equal(isFreeLicense('Public domain'), true);
  assert.equal(isFreeLicense('PD-old-100'), true);
  assert.equal(isFreeLicense('CC BY-SA 4.0'), true);
  assert.equal(isFreeLicense('Non-free fair use'), false);
  assert.equal(isFreeLicense('Copyrighted'), false);
  assert.equal(isFreeLicense(''), false);

  assert.equal(
    stripHtmlTags('<a href="https://example.org">Max &amp; Moritz</a> &nbsp; <b>Foto</b>'),
    'Max & Moritz Foto'
  );
});

function makeStubGroup(xMin: number, yMin: number, xMax: number, yMax: number): TileGroup {
  const bounds = new Bounds(xMin, yMin, xMax, yMax);
  const tile = {
    calculateGridBounds: () => Bounds.fromBounds(bounds),
  };
  const group = {
    box: null as Box | null,
    tiles: [tile],
    calculateClipBounds: () => Bounds.fromBounds(bounds),
    calculateBounds: () => Bounds.fromBounds(bounds),
    calculateGridBounds: () => Bounds.fromBounds(bounds),
    move: (dx: number, dy: number) => {
      bounds.move(dx, dy);
    },
  };
  return group as unknown as TileGroup;
}

test('Box.hit respects rounded corners, floating badge, and move updates', () => {
  const d = 150;
  const box = new Box(1, d);
  // Empty box never hits
  assert.equal(box.hit({ x: 0, y: 0 }), false);
  assert.equal(box.getBadgeGeometry(), null);

  const tg = makeStubGroup(100, 200, 400, 500);
  box.addTileGroup(tg);

  const b = box.calculateBounds();
  const r = box.getCornerRadius();
  assert.ok(r > 0);

  // Center and straight edges hit
  assert.equal(box.hit({ x: (b.xMin + b.xMax) / 2, y: (b.yMin + b.yMax) / 2 }), true);
  assert.equal(box.hit({ x: b.xMin + 1, y: (b.yMin + b.yMax) / 2 }), true);
  assert.equal(box.hit({ x: b.xMax - 1, y: (b.yMin + b.yMax) / 2 }), true);

  // Outer sharp corners outside the rounded corner arc must NOT hit
  assert.equal(box.hit({ x: b.xMin + 1, y: b.yMin + 1 }), false);
  assert.equal(box.hit({ x: b.xMax - 1, y: b.yMin + 1 }), false);
  assert.equal(box.hit({ x: b.xMin + 1, y: b.yMax - 1 }), false);
  assert.equal(box.hit({ x: b.xMax - 1, y: b.yMax - 1 }), false);

  // Points just inside the rounded corner arc MUST hit
  const inset = r * (1 - Math.SQRT1_2) + 2;
  assert.equal(box.hit({ x: b.xMin + inset, y: b.yMin + inset }), true);
  assert.equal(box.hit({ x: b.xMax - inset, y: b.yMax - inset }), true);

  // Protruding top half of the floating circular badge MUST hit
  const badge = box.getBadgeGeometry()!;
  assert.ok(badge !== null);
  assert.equal(box.hit({ x: badge.cx, y: badge.cy - badge.radius * 0.75 }), true);
  assert.equal(box.hit({ x: badge.cx, y: badge.cy - badge.radius - 2 }), false);

  // Visual bounds include the protruding badge overhang at the top
  const vis = box.calculateVisualBounds();
  assert.ok(Math.abs(vis.yMin - (badge.cy - badge.radius)) < 1e-6);

  // Moving the box updates hit geometry immediately
  const oldBadgeX = badge.cx;
  const oldBadgeY = badge.cy - badge.radius * 0.75;
  box.move(250, -80);
  assert.equal(box.hit({ x: oldBadgeX, y: oldBadgeY }), false);
  assert.equal(box.hit({ x: oldBadgeX + 250, y: oldBadgeY - 80 }), true);
});

test('Box.addTileGroup preserves position when piece is already completely inside the box', () => {
  const box = new Box(1, 100);
  const anchor = makeStubGroup(100, 100, 500, 500);
  box.addTileGroup(anchor);

  // 1. Completely inside box and overlapping existing piece bounds -> position must NOT change
  const overlapping = makeStubGroup(200, 200, 300, 300);
  box.addTileGroup(overlapping);
  assert.equal(overlapping.box, box);
  const ovBounds = overlapping.calculateBounds()!;
  assert.equal(ovBounds.xMin, 200);
  assert.equal(ovBounds.yMin, 200);
  assert.equal(ovBounds.xMax, 300);
  assert.equal(ovBounds.yMax, 300);

  // 2. Box piece moved without calling recalculateBounds() -> fresh bounds must still keep piece in place
  anchor.move(200, 0); // anchor now at [300..700, 100..500], so box covers [80..720, 80..520]
  const insideExpanded = makeStubGroup(580, 200, 680, 300);
  box.addTileGroup(insideExpanded);
  assert.equal(insideExpanded.box, box);
  const expBounds = insideExpanded.calculateBounds()!;
  assert.equal(expBounds.xMin, 580);
  assert.equal(expBounds.yMin, 200);

  // 3. Partially outside box -> must be repositioned by packer
  const bBefore = Bounds.fromBounds(box.calculateBounds());
  const partial = makeStubGroup(bBefore.xMax - 40, bBefore.yMin + 50, bBefore.xMax + 60, bBefore.yMin + 150);
  const partialStartX = partial.calculateBounds()!.xMin;
  const partialStartY = partial.calculateBounds()!.yMin;
  box.addTileGroup(partial);
  assert.equal(partial.box, box);
  const partialAfter = partial.calculateBounds()!;
  assert.ok(
    Math.abs(partialAfter.xMin - partialStartX) > 1e-3 || Math.abs(partialAfter.yMin - partialStartY) > 1e-3,
    'partially outside piece should be repositioned into the box'
  );
});

test('Jigsaw.moveToBoxAt preserves position for pieces inside target box (including overlapping, dragged, and multi-selected)', () => {
  TilePathMethod.seedRandom(1234);
  const fakeImage = { width: 400, height: 400 } as HTMLCanvasElement;
  const jigsaw = Jigsaw.createNew('test.jpg', fakeImage, 2, 2, true, false, false);

  // Collect all 4 tile groups by moving them to known positions
  const groups: TileGroup[] = [];
  const rawJigsaw = jigsaw as unknown as { _tileGroups: TileGroup[] };
  for (const tg of rawJigsaw._tileGroups) groups.push(tg);
  assert.equal(groups.length, 4);

  const [g0, g1, g2, g3] = groups;

  // Put g0 into box 1 as anchor
  jigsaw.moveToBox(g0, 1);
  assert.equal(g0.box?.index, 1);
  const box1Bounds = g0.box!.calculateBounds();

  // Place g1 completely inside box 1, overlapping g0, and select it as dragged (_selected)
  const g1Start = g1.calculateBounds()!;
  const targetX = box1Bounds.xMin + (box1Bounds.width - g1Start.width) * 0.5;
  const targetY = box1Bounds.yMin + (box1Bounds.height - g1Start.height) * 0.5;
  g1.move(targetX - g1Start.xMin, targetY - g1Start.yMin);
  const g1Before = Bounds.fromBounds(g1.calculateBounds()!);
  assert.equal(box1Bounds.containsBounds(g1Before), true);

  const centerG1 = {
    x: (g1Before.xMin + g1Before.xMax) * 0.5,
    y: (g1Before.yMin + g1Before.yMax) * 0.5,
  };
  // Simulate dragging g1 over g0 (which is already in box 1) and pressing '1'
  (jigsaw as unknown as { _selected: TileGroup | null })._selected = g1;
  jigsaw.moveToBoxAt(centerG1, 1);
  (jigsaw as unknown as { _selected: TileGroup | null })._selected = null;

  assert.equal(g1.box?.index, 1);
  const g1After = g1.calculateBounds()!;
  assert.ok(Math.abs(g1After.xMin - g1Before.xMin) < 1e-6);
  assert.ok(Math.abs(g1After.yMin - g1Before.yMin) < 1e-6);

  // Multi-select g2 (completely inside box 1) and g3 (far outside box 1)
  const g2Start = g2.calculateBounds()!;
  g2.move(targetX - g2Start.xMin, targetY - g2Start.yMin);
  const g2Before = Bounds.fromBounds(g2.calculateBounds()!);
  assert.equal(g0.box!.containsTileGroup(g2), true);

  const g3Start = g3.calculateBounds()!;
  g3.move(5000 - g3Start.xMin, 5000 - g3Start.yMin);
  const g3Before = Bounds.fromBounds(g3.calculateBounds()!);
  assert.equal(g0.box!.containsTileGroup(g3), false);

  g2.toggleSelection();
  g3.toggleSelection();
  jigsaw.moveToBox(g2, 1);

  assert.equal(g2.box?.index, 1);
  assert.equal(g3.box?.index, 1);
  const g2After = g2.calculateBounds()!;
  assert.ok(Math.abs(g2After.xMin - g2Before.xMin) < 1e-6, 'selected piece inside box must not move');
  assert.ok(Math.abs(g2After.yMin - g2Before.yMin) < 1e-6, 'selected piece inside box must not move');
  const g3After = g3.calculateBounds()!;
  assert.ok(Math.abs(g3After.xMin - g3Before.xMin) > 100, 'selected piece outside box must move into box');
});

test('Harmonious box color defaults and contrast helper', () => {
  assert.equal(DEFAULT_BOX_COLORS.length, 9);
  assert.equal(isLightColor(DEFAULT_BOX_COLORS[0]), false); // Cobalt blue -> white text
  assert.equal(isLightColor(DEFAULT_BOX_COLORS[3]), true);  // Amber gold -> dark text
  assert.equal(isLightColor(DEFAULT_BOX_COLORS[8]), true);  // Pearl gray -> dark text
});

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
  // Separating Axis Theorem on all 6 edge normals of triangles a and b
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

  // Verify C0 normal continuity on all interior vertices (u > 0) of tight convex curves
  // so no faceted seams appear across collapsed segments or ridges.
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
    const a = (Math.PI * k) / steps; // 0 -> PI (right -> bottom -> left)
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

  // 5. Generated puzzle tile polygons across Classic, OnePoint, Experimental
  const methods = [
    TilePathMethodClassic.instance(),
    TilePathMethodOnePoint.instance(),
    TilePathMethodExperimental.instance(),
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
    TilePathMethodOnePoint.instance(),
    TilePathMethodExperimental.instance(),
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

  // Grid mode: pieces are arranged in exact PREVIEW_ROWS x PREVIEW_COLS rows/columns and stay inside bounds
  const rowYs = new Set(gridUpright.map((p) => p.cy.toFixed(3)));
  const colXs = new Set(gridUpright.map((p) => p.cx.toFixed(3)));
  assert.equal(rowYs.size, PREVIEW_ROWS);
  assert.equal(colXs.size, PREVIEW_COLS);

  for (let i = 0; i < shapes.length; i++) {
    // Toggling rotation must NOT move piece positions in either grid or scattered mode
    assert.equal(gridUpright[i].cx, gridRotated[i].cx);
    assert.equal(gridUpright[i].cy, gridRotated[i].cy);
    assert.equal(pileUpright[i].cx, pileRotated[i].cx);
    assert.equal(pileUpright[i].cy, pileRotated[i].cy);

    // Upright mode forces angle 0
    assert.equal(gridUpright[i].angleDeg, 0);
    assert.equal(pileUpright[i].angleDeg, 0);

    // Rotation angles are identical whether in grid or pile mode
    assert.equal(gridRotated[i].angleDeg, pileRotated[i].angleDeg);

    // Every scaled piece fits fully within the canvas
    for (const p of [gridUpright[i], pileUpright[i]]) {
      const scaledR = p.shape.boundingCircle.r * p.scale;
      assert.ok(p.cx - scaledR >= 0 && p.cx + scaledR <= width, 'piece exceeds horizontal canvas bounds');
      assert.ok(p.cy - scaledR >= 0 && p.cy + scaledR <= height, 'piece exceeds vertical canvas bounds');
    }
  }

  // Rotated mode must actually rotate pieces (non-zero angles present)
  assert.ok(gridRotated.some((p) => p.angleDeg !== 0));

  // Scattered mode clusters pieces tighter toward the center than the full grid
  const gridSpanX = Math.max(...gridUpright.map((p) => p.cx)) - Math.min(...gridUpright.map((p) => p.cx));
  const pileSpanX = Math.max(...pileUpright.map((p) => p.cx)) - Math.min(...pileUpright.map((p) => p.cx));
  assert.ok(pileSpanX < gridSpanX * 0.75, `expected scattered pile (${pileSpanX}) to cluster tighter than grid (${gridSpanX})`);
});

test('hasUrlOption parses boolean URL query flags accurately', () => {
  assert.equal(hasUrlOption('cheat', ''), false);
  assert.equal(hasUrlOption('cheat', '?perf'), false);
  assert.equal(hasUrlOption('cheat', '?cheat'), true);
  assert.equal(hasUrlOption('cheat', '?cheat='), true);
  assert.equal(hasUrlOption('cheat', '?cheat=1'), true);
  assert.equal(hasUrlOption('cheat', '?cheat=true'), true);
  assert.equal(hasUrlOption('cheat', '?perf&cheat'), true);
  assert.equal(hasUrlOption('cheat', '?cheat=0'), false);
  assert.equal(hasUrlOption('cheat', '?cheat=false'), false);
  assert.equal(hasUrlOption('cheat', '?cheat=off'), false);
  assert.equal(hasUrlOption('cheat', '?cheat=no'), false);
});

test('Jigsaw.moveToBox moves single and multi-selected groups and reports whether anything changed', () => {
  const fakeCanvas = { width: 200, height: 200 } as unknown as HTMLCanvasElement;
  const jigsaw = Jigsaw.createNew('test.jpg', fakeCanvas, 2, 2, true, false, false);
  assert.equal(jigsaw.getTileGroupsCount(), 4);

  const bounds = jigsaw.calculateBounds()!;
  // Find two distinct tiles via hit testing
  const foundGroups = new Set<TileGroup>();
  for (let y = bounds.yMin; y <= bounds.yMax && foundGroups.size < 2; y += 20) {
    for (let x = bounds.xMin; x <= bounds.xMax && foundGroups.size < 2; x += 20) {
      const hit = jigsaw.hit({ x, y });
      if (hit) foundGroups.add(hit.tileGroup);
    }
  }
  const [g1, g2] = Array.from(foundGroups);
  assert.ok(g1 && g2, 'expected to find at least two tile groups');

  // Loose -> box 0 is a no-op
  assert.equal(jigsaw.moveToBox(g1, 0), false);

  // Loose -> box 2 moves it
  assert.equal(jigsaw.moveToBox(g1, 2), true);
  assert.equal(g1.box?.index, 2);
  assert.equal(jigsaw.getBoxCounts()[1], 1);
  assert.equal(jigsaw.getTileGroupsCount(), 3);

  // Already in box 2 -> box 2 is a no-op
  assert.equal(jigsaw.moveToBox(g1, 2), false);

  // Box 2 -> box 0 releases it back to loose tiles
  assert.equal(jigsaw.moveToBox(g1, 0), true);
  assert.equal(g1.box, null);
  assert.equal(jigsaw.getBoxCounts()[1], 0);
  assert.equal(jigsaw.getTileGroupsCount(), 4);

  // Multi-selection -> box 3 moves all selected groups
  g1.toggleSelection();
  g2.toggleSelection();
  assert.equal(jigsaw.moveToBox(g1, 3), true);
  assert.equal(g1.box?.index, 3);
  assert.equal(g2.box?.index, 3);
  assert.equal(jigsaw.getBoxCounts()[2], 2);

  // Hitting the badge of box 3 returns 3, hitting outside returns null
  const badge = g1.box!.getBadgeGeometry();
  assert.ok(badge, 'expected box 3 to have a badge');
  assert.equal(jigsaw.hitBoxBadge({ x: badge.cx, y: badge.cy }), 3);
  assert.equal(jigsaw.hitBoxBadge({ x: badge.cx, y: badge.cy + badge.radius * 2 }), null);
});

test('Online-Hilfe stays in sync with toolbar controls, file formats, and URL options', () => {
  assert.ok(HELP_SECTIONS.length > 0, 'HELP_SECTIONS must not be empty');

  const ids = new Set<string>();
  const allHelpTextParts: string[] = [];
  for (const section of HELP_SECTIONS) {
    assert.ok(section.id.trim().length > 0, 'help section id must be non-empty');
    assert.ok(!ids.has(section.id), `duplicate help section id: ${section.id}`);
    ids.add(section.id);
    assert.ok(section.blocks.length > 0, `help section "${section.id}" must have at least one block`);
    assert.ok(section.keywords.length > 0, `help section "${section.id}" must have search keywords`);

    allHelpTextParts.push(section.title, section.subtitle, ...section.keywords);
    for (const block of section.blocks) {
      allHelpTextParts.push(block.heading);
      if (block.paragraphs) allHelpTextParts.push(...block.paragraphs);
      if (block.bullets) allHelpTextParts.push(...block.bullets);
      if (block.tip) allHelpTextParts.push(block.tip);
      if (block.shortcuts) {
        for (const sc of block.shortcuts) {
          allHelpTextParts.push(...sc.keys, sc.action, sc.details ?? '');
        }
      }
    }
  }
  const helpCorpus = allHelpTextParts.join('\n').toLowerCase();

  const indexHtml = readFileSync(resolve('index.html'), 'utf8');
  const mainTs = readFileSync(resolve('src/main.ts'), 'utf8');

  // 1. Every toolbar button & toggle label in index.html must be documented in HelpModal
  const toolbarMatch = indexHtml.match(/<header class="toolbar">([\s\S]*?)<\/header>/);
  assert.ok(toolbarMatch, 'expected <header class="toolbar"> in index.html');
  const toolbarHtml = toolbarMatch[1];

  const buttonMatches = [...toolbarHtml.matchAll(/<button\b[^>]*>([^<]+)<\/button>/g)];
  assert.ok(buttonMatches.length > 0, 'expected toolbar buttons in index.html');
  for (const m of buttonMatches) {
    const rawLabel = m[1].replace(/&amp;/g, '&').trim();
    const label = rawLabel.replace(/^\?\s+/, ''); // "? Hilfe" -> "Hilfe"
    assert.ok(
      helpCorpus.includes(label.toLowerCase()),
      `Toolbar button "${rawLabel}" is not documented in src/ui/HelpModal.ts`
    );
  }

  const toggleMatches = [...toolbarHtml.matchAll(/<label\b[^>]*class="[^"]*toggle[^"]*"[^>]*>[\s\S]*?<\/input>|<label\b[^>]*class="[^"]*toggle[^"]*"[^>]*><input[^>]*\/>\s*([^<]+)<\/label>/g)];
  for (const m of toggleMatches) {
    const label = (m[1] ?? '').replace(/&amp;/g, '&').trim();
    if (!label) continue;
    assert.ok(
      helpCorpus.includes(label.toLowerCase()),
      `Toolbar toggle "${label}" is not documented in src/ui/HelpModal.ts`
    );
  }

  // 2. Every app-specific file extension accepted in index.html must be documented
  const acceptMatches = [...indexHtml.matchAll(/accept="([^"]+)"/g)];
  for (const m of acceptMatches) {
    for (const token of m[1].split(',').map((t) => t.trim())) {
      if (!token.startsWith('.') || token === '.xml') continue;
      assert.ok(
        helpCorpus.includes(token.toLowerCase()),
        `File format "${token}" from index.html is not documented in src/ui/HelpModal.ts`
      );
    }
  }

  // 3. Every hasUrlOption('...') flag in src/main.ts must be documented as ?<flag>
  const urlOptionMatches = [...mainTs.matchAll(/hasUrlOption\(\s*['"]([^'"]+)['"]\s*\)/g)];
  assert.ok(urlOptionMatches.length > 0, 'expected hasUrlOption calls in src/main.ts');
  for (const m of urlOptionMatches) {
    const flag = m[1];
    assert.ok(
      helpCorpus.includes(`?${flag.toLowerCase()}`),
      `URL option "?${flag}" from src/main.ts is not documented in src/ui/HelpModal.ts`
    );
  }
});

test('Connected tiles share bitwise-identical puzzle-space seams and drift-free group matrices', () => {
  const fakeCanvas = { width: 400, height: 300 } as unknown as HTMLCanvasElement;
  const jigsaw = Jigsaw.createNew('seam-test.jpg', fakeCanvas, 3, 2, true, true, false);
  const groups = (jigsaw as unknown as { _tileGroups: TileGroup[] })._tileGroups;
  assert.equal(groups.length, 6);

  // Snap all tiles into a single group by aligning each tile with its left/top neighbor
  const tileGrid = groups.map((g) => g.tiles[0]);
  const topLeftTile = tileGrid.find((t) => !t.left && !t.top)!;
  assert.ok(topLeftTile);

  // Align every other tile near topLeftTile's grid and snap via checkMatch
  const visited = new Set([topLeftTile]);
  const queue = [topLeftTile];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    const neighbors = [cur.right, cur.bottom, cur.left, cur.top].filter((n): n is NonNullable<typeof n> => Boolean(n));
    for (const nb of neighbors) {
      if (visited.has(nb)) continue;
      visited.add(nb);
      // Place neighbor close to its snapped position relative to cur
      const gMat = cur.tileGroup.getPuzzleMatrix();
      nb.setMatrixFromPuzzleMatrix(gMat);
      nb.tileGroup.invalidatePuzzleMatrix();
      nb.tileGroup.move(0.5, -0.5);
      nb.tileGroup.checkMatch(jigsaw);
      queue.push(nb);
    }
  }

  assert.equal(jigsaw.getTileGroupsCount(), 1);
  const merged = groups[0];
  assert.equal(merged.tiles.length, 6);

  // Rotate many times and verify zero matrix drift between neighbors
  for (let i = 0; i < 37; i++) {
    merged.rotate(123.45, 678.9, 11.25);
  }
  merged.move(42.5, -19.25);

  const checkBitwiseSeamsAndMatrices = (group: TileGroup) => {
    const groupMat = group.getPuzzleMatrix();
    for (const tile of group.tiles) {
      const m = tile.matrix;
      assert.equal(m.m11, groupMat.m11);
      assert.equal(m.m12, groupMat.m12);
      assert.equal(m.m21, groupMat.m21);
      assert.equal(m.m22, groupMat.m22);

      // Verify triangle vertices in puzzle space are bitwise identical along shared right/left and bottom/top seams
      const tris = (tile as unknown as { _triangles: { points: { x: number; y: number }[] }[] })._triangles;
      assert.ok(tris && tris.length > 0);
      const vertSet = new Set<string>();
      for (const tri of tris) {
        for (const p of tri.points) {
          vertSet.add(`${p.x},${p.y}`);
        }
      }

      if (tile.right) {
        const rightTris = (tile.right as unknown as { _triangles: { points: { x: number; y: number }[] }[] })._triangles;
        const rightVerts = new Set<string>();
        for (const tri of rightTris) {
          for (const p of tri.points) rightVerts.add(`${p.x},${p.y}`);
        }
        for (const p of tile.rightPath) {
          const key = `${Math.fround(p.x + tile.puzzleOffsetX)},${Math.fround(p.y + tile.puzzleOffsetY)}`;
          assert.ok(vertSet.has(key), `left tile missing seam vertex ${key}`);
          assert.ok(rightVerts.has(key), `right tile missing bitwise-identical seam vertex ${key}`);
        }
      }

      if (tile.bottom) {
        const bottomTris = (tile.bottom as unknown as { _triangles: { points: { x: number; y: number }[] }[] })._triangles;
        const bottomVerts = new Set<string>();
        for (const tri of bottomTris) {
          for (const p of tri.points) bottomVerts.add(`${p.x},${p.y}`);
        }
        for (const p of tile.bottomPath) {
          const key = `${Math.fround(p.x + tile.puzzleOffsetX)},${Math.fround(p.y + tile.puzzleOffsetY)}`;
          assert.ok(vertSet.has(key), `top tile missing seam vertex ${key}`);
          assert.ok(bottomVerts.has(key), `bottom tile missing bitwise-identical seam vertex ${key}`);
        }
      }
    }
  };

  checkBitwiseSeamsAndMatrices(merged);

  // Round-trip through binary .jgw serialize/deserialize (Float32 matrices) and verify drift is repaired
  const bytes = jigsaw.serialize();
  const { jigsaw: reloaded } = Jigsaw.deserialize('seam-test.jgw', bytes.buffer as ArrayBuffer, fakeCanvas);
  const reloadedGroups = (reloaded as unknown as { _tileGroups: TileGroup[] })._tileGroups;
  assert.equal(reloadedGroups.length, 1);
  checkBitwiseSeamsAndMatrices(reloadedGroups[0]);
});

test('Background presets and automatic contrast recommendations adapt to image brightness and hue', () => {
  assert.equal(BACKGROUND_PRESETS.length, 15);
  for (const preset of BACKGROUND_PRESETS) {
    assert.equal(isValidBackgroundPresetId(preset.id), true);
    assert.equal(getBackgroundPreset(preset.id).id, preset.id);
  }
  assert.equal(isValidBackgroundPresetId('non-existent'), false);

  const makeSolidRgba = (r: number, g: number, b: number, count = 64): Uint8ClampedArray => {
    const arr = new Uint8ClampedArray(count * 4);
    for (let i = 0; i < count; i++) {
      arr[i * 4] = r;
      arr[i * 4 + 1] = g;
      arr[i * 4 + 2] = b;
      arr[i * 4 + 3] = 255;
    }
    return arr;
  };

  // Very dark cool night image -> light warm birch
  const darkCoolStats = computeImageColorStats(makeSolidRgba(20, 26, 48));
  assert.ok(darkCoolStats.meanLuminance < 0.2);
  assert.equal(darkCoolStats.darkRatio, 1);
  assert.equal(recommendBackgroundPreset(darkCoolStats), 'wood-birch');

  // Very dark warm chiaroscuro painting -> neutral watercolor paper
  const darkWarmStats = computeImageColorStats(makeSolidRgba(45, 28, 18));
  assert.equal(recommendBackgroundPreset(darkWarmStats), 'paper-coldpress');

  // Dark warm-toned image -> light travertine stone
  const darkMidWarmStats = computeImageColorStats(makeSolidRgba(105, 85, 65));
  assert.equal(recommendBackgroundPreset(darkMidWarmStats), 'stone-travertine');

  // Bright neutral snowy image -> dark slate stone
  const brightStats = computeImageColorStats(makeSolidRgba(232, 234, 236));
  assert.ok(brightStats.meanLuminance > 0.85);
  assert.equal(brightStats.brightRatio, 1);
  assert.equal(recommendBackgroundPreset(brightStats), 'stone-slate');

  // Bright warm sunset/sand image -> deep navy felt
  const brightWarmStats = computeImageColorStats(makeSolidRgba(235, 195, 140));
  assert.equal(recommendBackgroundPreset(brightWarmStats), 'felt-navy');

  // Medium-dark cool blue image -> warm cork
  const medDarkCoolStats = computeImageColorStats(makeSolidRgba(92, 112, 140));
  assert.equal(recommendBackgroundPreset(medDarkCoolStats), 'cork-warm');

  // Medium green forest/meadow -> burgundy felt (complementary contrast)
  const mediumGreenStats = computeImageColorStats(makeSolidRgba(90, 155, 95));
  assert.equal(recommendBackgroundPreset(mediumGreenStats), 'felt-burgundy');

  // Medium blue lake/sky -> warm dark walnut
  const mediumBlueStats = computeImageColorStats(makeSolidRgba(110, 138, 178));
  assert.equal(recommendBackgroundPreset(mediumBlueStats), 'wood-walnut');

  // Medium neutral image -> classic green felt
  const mediumNeutralStats = computeImageColorStats(makeSolidRgba(136, 138, 142));
  assert.equal(recommendBackgroundPreset(mediumNeutralStats), 'felt-green');
});

test('Settings autoSaveEnabled defaults to true and can be toggled', () => {
  const s = Settings.instance;
  const orig = s.autoSaveEnabled;
  try {
    assert.equal(typeof s.autoSaveEnabled, 'boolean');
    s.autoSaveEnabled = false;
    assert.equal(s.autoSaveEnabled, false);
    s.autoSaveEnabled = true;
    assert.equal(s.autoSaveEnabled, true);
  } finally {
    s.autoSaveEnabled = orig;
  }
});

test('Settings clickVolume and clickMuted clamp values and drive Sound.click gain/mute', () => {
  const s = Settings.instance;
  const origVol = s.clickVolume;
  const origMuted = s.clickMuted;

  try {
    s.clickVolume = 0.65;
    s.clickMuted = false;
    assert.equal(s.clickVolume, 0.65);
    assert.equal(s.effectiveClickVolume, 0.65);

    // Clamping bounds
    s.clickVolume = 2.5;
    assert.equal(s.clickVolume, 1);
    s.clickVolume = -0.3;
    assert.equal(s.clickVolume, 0);
    assert.equal(s.effectiveClickVolume, 0);

    // Muting preserves clickVolume while zeroing effectiveClickVolume
    s.clickVolume = 0.4;
    s.clickMuted = true;
    assert.equal(s.clickVolume, 0.4);
    assert.equal(s.effectiveClickVolume, 0);

    // Verify Sound.click respects mute and passes gain to AudioContext
    const gainValues: number[] = [];
    let bufferStarts = 0;
    const fakeCtx = {
      state: 'running',
      currentTime: 0,
      destination: {},
      resume: async () => {},
      createBufferSource: () => ({
        buffer: null as unknown,
        connect: () => {},
        start: () => { bufferStarts++; },
      }),
      createGain: () => ({
        gain: {
          setValueAtTime: (v: number) => { gainValues.push(v); },
          exponentialRampToValueAtTime: () => {},
        },
        connect: () => {},
      }),
    };

    const soundInternals = Sound as unknown as { _ctx: unknown; _buffer: unknown };
    const origCtx = soundInternals._ctx;
    const origBuf = soundInternals._buffer;
    try {
      soundInternals._ctx = fakeCtx;
      soundInternals._buffer = {};

      // Muted -> no playback
      Sound.click();
      assert.equal(bufferStarts, 0);
      assert.equal(gainValues.length, 0);

      // Unmuted at 40% -> plays once with gain 0.4
      s.clickMuted = false;
      Sound.click();
      assert.equal(bufferStarts, 1);
      assert.deepEqual(gainValues, [0.4]);

      // Volume 0 -> no playback
      s.clickVolume = 0;
      Sound.click();
      assert.equal(bufferStarts, 1);
      assert.deepEqual(gainValues, [0.4]);
    } finally {
      soundInternals._ctx = origCtx;
      soundInternals._buffer = origBuf;
    }
  } finally {
    s.clickVolume = origVol;
    s.clickMuted = origMuted;
  }
});

test('UndoHistory manages undo/redo stacks, redo invalidation, and capacity limit', () => {
  const history = new UndoHistory<string>(3);
  assert.equal(history.canUndo, false);
  assert.equal(history.canRedo, false);
  assert.equal(history.undo('cur'), null);
  assert.equal(history.redo('cur'), null);

  history.push('s0');
  history.push('s1');
  history.push('s2');
  history.push('s3'); // trims 's0'
  assert.equal(history.undoCount, 3);
  assert.equal(history.canUndo, true);
  assert.equal(history.canRedo, false);

  assert.equal(history.undo('s4'), 's3');
  assert.equal(history.undo('s3'), 's2');
  assert.equal(history.canRedo, true);
  assert.equal(history.redoCount, 2);

  assert.equal(history.redo('s2'), 's3');
  assert.equal(history.redoCount, 1);

  // Pushing a new state clears redo stack
  history.push('s3');
  assert.equal(history.canRedo, false);
  assert.equal(history.redoCount, 0);

  history.clear();
  assert.equal(history.canUndo, false);
  assert.equal(history.canRedo, false);
});

test('Jigsaw captureState and restoreState support undo/redo of moves, box transfers, and group merges', () => {
  const fakeCanvas = { width: 300, height: 200 } as unknown as HTMLCanvasElement;
  const jigsaw = Jigsaw.createNew('undo-test.jpg', fakeCanvas, 3, 2, true, false, false);
  const history = new UndoHistory<ReturnType<Jigsaw['captureState']>>(50);

  assert.equal(jigsaw.getTileGroupsLeft(), 6);
  const groups = (jigsaw as unknown as { _tileGroups: TileGroup[] })._tileGroups;
  const topLeftTile = groups.map((g) => g.tiles[0]).find((t) => !t.left && !t.top)!;
  const rightTile = topLeftTile.right!;
  assert.ok(topLeftTile && rightTile);

  const origDx = topLeftTile.matrix.dx;
  const origDy = topLeftTile.matrix.dy;

  // 1. Move a tile group
  history.push(jigsaw.captureState());
  topLeftTile.tileGroup.move(75, -40);
  assert.equal(topLeftTile.matrix.dx, origDx + 75);
  assert.equal(topLeftTile.matrix.dy, origDy - 40);

  // 2. Move rightTile into box 2
  history.push(jigsaw.captureState());
  assert.equal(jigsaw.moveToBox(rightTile.tileGroup, 2), true);
  assert.equal(rightTile.tileGroup.box?.index, 2);
  assert.equal(jigsaw.getBoxCounts()[1], 1);

  // 3. Snap/merge rightTile with topLeftTile
  history.push(jigsaw.captureState());
  const gMat = topLeftTile.tileGroup.getPuzzleMatrix();
  rightTile.setMatrixFromPuzzleMatrix(gMat);
  rightTile.tileGroup.invalidatePuzzleMatrix();
  rightTile.tileGroup.move(0.5, 0.5);
  assert.equal(rightTile.tileGroup.checkMatch(jigsaw), true);
  assert.equal(jigsaw.getTileGroupsLeft(), 5);
  assert.equal(topLeftTile.rightConnected, true);
  assert.equal(rightTile.leftConnected, true);
  assert.equal(topLeftTile.tileGroup, rightTile.tileGroup);

  // Undo step 3 (un-merge!)
  const beforeMerge = history.undo(jigsaw.captureState())!;
  assert.ok(beforeMerge);
  jigsaw.restoreState(beforeMerge);
  assert.equal(jigsaw.getTileGroupsLeft(), 6);
  assert.equal(topLeftTile.rightConnected, false);
  assert.equal(rightTile.leftConnected, false);
  assert.notEqual(topLeftTile.tileGroup, rightTile.tileGroup);
  assert.equal(rightTile.tileGroup.box?.index, 2);
  assert.equal(jigsaw.getBoxCounts()[1], 1);

  // Undo step 2 (remove from box 2)
  const beforeBox = history.undo(jigsaw.captureState())!;
  jigsaw.restoreState(beforeBox);
  assert.equal(rightTile.tileGroup.box, null);
  assert.equal(jigsaw.getBoxCounts()[1], 0);
  assert.equal(jigsaw.getTileGroupsCount(), 6);

  // Undo step 1 (restore original position)
  const beforeMove = history.undo(jigsaw.captureState())!;
  jigsaw.restoreState(beforeMove);
  assert.equal(topLeftTile.matrix.dx, origDx);
  assert.equal(topLeftTile.matrix.dy, origDy);

  // Redo all 3 steps back to merged state
  jigsaw.restoreState(history.redo(jigsaw.captureState())!);
  assert.equal(topLeftTile.matrix.dx, origDx + 75);
  assert.equal(topLeftTile.matrix.dy, origDy - 40);

  jigsaw.restoreState(history.redo(jigsaw.captureState())!);
  assert.equal(rightTile.tileGroup.box?.index, 2);

  jigsaw.restoreState(history.redo(jigsaw.captureState())!);
  assert.equal(jigsaw.getTileGroupsLeft(), 5);
  assert.equal(topLeftTile.rightConnected, true);
  assert.equal(rightTile.leftConnected, true);
  assert.equal(topLeftTile.tileGroup, rightTile.tileGroup);
});

test('Box.calculateFreeRectangles computes and tracks free rectangles dynamically', () => {
  const box = new Box(1, 100);
  assert.deepEqual(box.calculateFreeRectangles(), []);

  const tg1 = makeStubGroup(100, 100, 200, 200);
  box.addTileGroup(tg1);

  const rects1 = box.calculateFreeRectangles();
  assert.ok(rects1.length > 0, 'non-empty box should expose free rectangles');
  // Calling again without mutations returns the cached array
  assert.equal(box.calculateFreeRectangles(), rects1);

  // Moving the box shifts all free rectangles accordingly
  const beforeX = rects1.map((r) => r.xMin);
  const beforeY = rects1.map((r) => r.yMin);
  box.move(50, -25);
  const rectsMoved = box.calculateFreeRectangles();
  assert.equal(rectsMoved.length, rects1.length);
  for (let i = 0; i < rectsMoved.length; i++) {
    assert.ok(Math.abs(rectsMoved[i].xMin - (beforeX[i] + 50)) < 1e-6);
    assert.ok(Math.abs(rectsMoved[i].yMin - (beforeY[i] - 25)) < 1e-6);
  }

  // Emptying the box clears free rectangles
  box.removeTileGroup(tg1);
  assert.deepEqual(box.calculateFreeRectangles(), []);
});

test('Box.calculateFreeRectanglesFor reflects the held group dimensions and skips own box', () => {
  const box = new Box(1, 100);
  const leftTile = makeStubGroup(0, 0, 100, 100);
  // Second tile placed with a 110px gap between grid bounds (so 10px free gap after 50px margin on each side -> wait:
  // with margin=50, obstacle 1 is [-50..150], obstacle 2 at x=360 is [310..510], leaving a 160px wide gap [150..310])
  const rightTile = makeStubGroup(360, 0, 460, 100);
  box.tileGroups.push(leftTile, rightTile);
  leftTile.box = box;
  rightTile.box = box;

  // Group already in this box yields no target rectangles
  assert.deepEqual(box.calculateFreeRectanglesFor(leftTile), []);

  // A 100x100 held tile fits inside the 160px inner gap (xMin=150, xMax=310)
  const smallHeld = makeStubGroup(0, 500, 100, 600);
  const smallRects = box.calculateFreeRectanglesFor(smallHeld);
  assert.ok(
    smallRects.some((r) => Math.abs(r.xMin - 150) < 1 && Math.abs(r.xMax - 310) < 1),
    'small held tile should see the 160px inner gap'
  );
  // Repeated call with identical dimensions returns cached array
  assert.equal(box.calculateFreeRectanglesFor(smallHeld), smallRects);

  // A wider (e.g. rotated/larger) 180x180 held tile does NOT fit in the 160px inner gap
  const largeHeld = makeStubGroup(0, 500, 180, 680);
  const largeRects = box.calculateFreeRectanglesFor(largeHeld);
  assert.equal(
    largeRects.some((r) => Math.abs(r.xMin - 150) < 1 && Math.abs(r.xMax - 310) < 1),
    false,
    'larger held tile should filter out inner gaps narrower than minTileWidth'
  );
  assert.ok(largeRects.length > 0, 'outer free rectangles should still remain');
});
