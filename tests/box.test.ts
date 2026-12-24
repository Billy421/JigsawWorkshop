import test from 'node:test';
import assert from 'node:assert/strict';
import { Bounds } from '../src/core/Bounds';
import {
  Box,
  DEFAULT_BOX_COUNT,
  getBoxLabel,
  MAX_BOX_COUNT,
  MAX_BOX_NAME_LENGTH,
  parseBoxKey,
  sanitizeBoxName,
  sanitizeBoxNames,
} from '../src/core/Box';
import { Jigsaw } from '../src/core/Jigsaw';
import { DEFAULT_BOX_COLORS, Settings } from '../src/core/Settings';
import type { TileGroup } from '../src/core/TileGroup';
import { isLightColor } from '../src/core/types';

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

test('Harmonious box color defaults and contrast helper', () => {
  assert.ok(DEFAULT_BOX_COLORS.length >= 21);
  assert.equal(isLightColor(DEFAULT_BOX_COLORS[0]), false); // Cobalt blue -> white text
  assert.equal(isLightColor(DEFAULT_BOX_COLORS[3]), true);  // Amber gold -> dark text
  assert.equal(isLightColor(DEFAULT_BOX_COLORS[8]), true);  // Pearl gray -> dark text
});

test('getBoxLabel, parseBoxKey, and badge geometry support boxes 1..9 and A..Z', () => {
  assert.equal(DEFAULT_BOX_COUNT, 9);
  assert.equal(MAX_BOX_COUNT, 35);
  assert.equal(getBoxLabel(0), '0');
  assert.equal(getBoxLabel(1), '1');
  assert.equal(getBoxLabel(9), '9');
  assert.equal(getBoxLabel(10), 'A');
  assert.equal(getBoxLabel(35), 'Z');

  assert.equal(parseBoxKey('0'), 0);
  assert.equal(parseBoxKey('9'), 9);
  assert.equal(parseBoxKey('a'), 10);
  assert.equal(parseBoxKey('A'), 10);
  assert.equal(parseBoxKey('z'), 35);
  assert.equal(parseBoxKey('Z'), 35);
  assert.equal(parseBoxKey('Enter'), null);
  assert.equal(parseBoxKey(' '), null);

  const boxA = new Box(10, 120);
  boxA.addTileGroup(makeStubGroup(50, 50, 150, 150));
  assert.ok(boxA.getBadgeGeometry() !== null);

  const boxZ = new Box(35, 120);
  boxZ.addTileGroup(makeStubGroup(50, 50, 150, 150));
  assert.ok(boxZ.getBadgeGeometry() !== null);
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

test('Box names sanitize cleanly and Jigsaw supports box renaming, removal, and undo/redo', () => {
  assert.equal(sanitizeBoxName('  Himmel   &   Wolken  '), 'Himmel & Wolken');
  assert.equal(sanitizeBoxName('   '), '');
  assert.equal(sanitizeBoxName(123), '');
  assert.equal(sanitizeBoxName('x'.repeat(50)).length, MAX_BOX_NAME_LENGTH);

  assert.equal(sanitizeBoxNames(null), undefined);
  assert.equal(sanitizeBoxNames({ 0: 'Invalid', 99: 'Invalid', 2: '  ' }), undefined);
  assert.deepEqual(
    sanitizeBoxNames({ 0: 'Drop', 1: '  Rand  ', 10: 'Himmel   blau', 99: 'Out' }),
    { 1: 'Rand', 10: 'Himmel blau' }
  );

  const fakeCanvas = { width: 400, height: 200 } as unknown as HTMLCanvasElement;
  const jigsaw = Jigsaw.createNew('box-names.jpg', fakeCanvas, 2, 1, true, false, false);

  // Set, get, apply box names
  assert.equal(jigsaw.getBoxNames(), undefined);
  assert.equal(jigsaw.setBoxName(1, '  Rand  '), true);
  assert.equal(jigsaw.setBoxName(1, 'Rand'), false);
  assert.equal(jigsaw.getBoxName(1), 'Rand');
  assert.deepEqual(jigsaw.getBoxNames(), { 1: 'Rand' });

  // Add two extra boxes (10 = A, 11 = B)
  assert.ok(jigsaw.addBox());
  assert.ok(jigsaw.addBox());
  jigsaw.setBoxName(10, 'Himmel');
  jigsaw.setBoxName(11, 'Wasser');
  assert.equal(jigsaw.boxesOrdered.length, 11);

  // Cannot remove base box 1..9
  assert.equal(jigsaw.removeBox(9), false);

  // Put a tile in box 10 -> cannot remove non-empty box 10
  const group = jigsaw.tileGroups[0];
  assert.equal(jigsaw.moveToBox(group, 10), true);
  assert.equal(jigsaw.removeBox(10), false);

  // Move tile out of box 10 into box 11 -> box 10 is empty, box 11 is non-empty
  assert.equal(jigsaw.moveToBox(group, 11), true);
  assert.equal(jigsaw.removeBox(11), false);

  // Remove empty box 10 with dropTargetBoxId on 11 -> shifts box 11 down to 10 preserving name & dropTarget
  jigsaw.dropTargetBoxId = 11;
  const snapBeforeRemove = jigsaw.captureState();
  assert.equal(jigsaw.removeBox(10), true);
  assert.equal(jigsaw.boxesOrdered.length, 10);
  assert.equal(jigsaw.boxesOrdered[9].index, 10);
  assert.equal(jigsaw.getBoxName(10), 'Wasser');
  assert.equal(jigsaw.dropTargetBoxId, 10);

  // Undo restores box count and tile assignment
  jigsaw.restoreState(snapBeforeRemove);
  assert.equal(jigsaw.boxesOrdered.length, 11);
  assert.equal(jigsaw.getBoxCounts()[10], 1);

  // Replay preserves base box names (1..9)
  jigsaw.resetWithSamePieces(true, false, false);
  assert.equal(jigsaw.boxesOrdered.length, DEFAULT_BOX_COUNT);
  assert.equal(jigsaw.getBoxName(1), 'Rand');
});

test('Box.getLabelPillGeometry and hitBadge support the visible label pill', () => {
  const prevShowBoxNames = Settings.instance.showBoxNames;
  try {
    const box = new Box(1, 150);
    box.addTileGroup(makeStubGroup(100, 200, 400, 500));
    const badge = box.getBadgeGeometry()!;
    assert.ok(badge !== null);

    // No name -> no pill
    Settings.instance.showBoxNames = true;
    assert.equal(box.getLabelPillGeometry(3), null);

    // Named and visible -> pill matches circle height and clamps extreme aspect ratio
    box.name = 'Himmel';
    const pill = box.getLabelPillGeometry(3)!;
    assert.ok(pill !== null);
    assert.equal(pill.height, badge.radius * 2);
    assert.equal(pill.radius, badge.radius);
    assert.equal(pill.width, badge.radius * 6);

    const widePill = box.getLabelPillGeometry(20)!;
    assert.equal(widePill.width, badge.radius * 16);

    // Center of pill hits; outer sharp corner outside capsule arc does not
    const pillCenter = { x: pill.x + pill.width * 0.5, y: pill.y + pill.height * 0.5 };
    assert.equal(box.hitBadge(pillCenter, 3), true);
    assert.equal(box.hitBadge({ x: pill.x + 1, y: pill.y + 1 }, 3), false);

    // Hidden names -> pill returns null and does not hit, circle still hits
    Settings.instance.showBoxNames = false;
    assert.equal(box.getLabelPillGeometry(3), null);
    assert.equal(box.hitBadge(pillCenter, 3), false);
    assert.equal(box.hitBadge({ x: badge.cx, y: badge.cy }, 3), true);
  } finally {
    Settings.instance.showBoxNames = prevShowBoxNames;
  }
});
