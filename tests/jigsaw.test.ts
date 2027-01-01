import test from 'node:test';
import assert from 'node:assert/strict';
import { createTaskYielder } from '../src/core/AsyncTask';
import { BinaryReader, BinaryWriter } from '../src/core/BinaryIO';
import { Bounds } from '../src/core/Bounds';
import { buildDieCutBevelMesh } from '../src/core/DieCutBevel';
import { extractAlphaOutlineFromRgba } from '../src/core/AlphaContour';
import { segmentForegroundFromRgba } from '../src/core/ForegroundSegmenter';
import { Jigsaw, type JigsawStateSnapshot } from '../src/core/Jigsaw';
import { Settings } from '../src/core/Settings';
import { getPuzzleShapeById, scaleNormalizedOutline } from '../src/core/PuzzleShapes';
import { Tile, type TileEdge } from '../src/core/Tile';
import { UndoHistory } from '../src/core/UndoHistory';
import type { TileGroup } from '../src/core/TileGroup';
import { TilePathMethod, TilePathMethodWoodcut } from '../src/core/TilePathMethod';
import { computeGroupDepthSlot, computeLiftTransform, JigsawRenderer } from '../src/gl/JigsawRenderer';
import { calculateProgress } from '../src/storage/ImageUtils';

test('Jigsaw.peekPictureName reads v1 and v0 .jgw headers and handles corrupt buffers', () => {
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

  // Empty or truncated buffers must safely return null instead of throwing or looping
  assert.equal(Jigsaw.peekPictureName(new ArrayBuffer(0)), null);
  assert.equal(Jigsaw.peekPictureName(new Uint8Array([0x80, 0x80, 0x80, 0x80, 0x80, 0x80]).buffer), null);
});

test('BinaryReader and Jigsaw.deserialize reject truncated or malformed .jgw streams', () => {
  assert.throws(() => new BinaryReader(new ArrayBuffer(0)).readByte(), RangeError);
  assert.throws(() => new BinaryReader(new ArrayBuffer(0)).readString(), RangeError);
  // String declares 50 bytes, but only 2 bytes follow
  assert.throws(() => new BinaryReader(new Uint8Array([50, 65, 66]).buffer).readString(), RangeError);
  // Malformed 7-bit length with too many continuation bytes
  assert.throws(
    () => new BinaryReader(new Uint8Array([0x80, 0x80, 0x80, 0x80, 0x80, 0x80]).buffer).readString(),
    RangeError
  );

  const fakeCanvas = { width: 200, height: 200 } as unknown as HTMLCanvasElement;
  const jigsaw = Jigsaw.createNew('corrupt-test.jpg', fakeCanvas, 2, 2, true, false, false);
  const fullBytes = jigsaw.serialize();
  // Truncating in the middle of the tile payload must throw cleanly
  const truncated = fullBytes.slice(0, Math.floor(fullBytes.length / 2));
  assert.throws(
    () => Jigsaw.deserialize('corrupt-test.jgw', truncated.buffer as ArrayBuffer, fakeCanvas),
    RangeError
  );
});

test('Jigsaw.moveToBoxAt preserves position for pieces inside target box (including overlapping, dragged, and multi-selected)', () => {
  TilePathMethod.seedRandom(1234);
  const fakeImage = { width: 400, height: 400 } as HTMLCanvasElement;
  const jigsaw = Jigsaw.createNew('test.jpg', fakeImage, 2, 2, true, false, false);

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

test('Jigsaw.moveToBox moves single and multi-selected groups and reports whether anything changed', () => {
  const fakeCanvas = { width: 200, height: 200 } as unknown as HTMLCanvasElement;
  const jigsaw = Jigsaw.createNew('test.jpg', fakeCanvas, 2, 2, true, false, false);
  assert.equal(jigsaw.getTileGroupsCount(), 4);

  const bounds = jigsaw.calculateBounds()!;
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
  assert.equal(g1.box === null, true);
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

test('Connected tiles share bitwise-identical puzzle-space seams and drift-free group matrices', () => {
  const fakeCanvas = { width: 400, height: 300 } as unknown as HTMLCanvasElement;
  const jigsaw = Jigsaw.createNew('seam-test.jpg', fakeCanvas, 3, 2, true, true, false);
  const groups = (jigsaw as unknown as { _tileGroups: TileGroup[] })._tileGroups;
  assert.equal(groups.length, 6);

  const tileGrid = groups.map((g) => g.tiles[0]);
  const topLeftTile = tileGrid.find((t) => !t.left && !t.top)!;
  assert.ok(topLeftTile);

  const visited = new Set([topLeftTile]);
  const queue = [topLeftTile];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    const neighbors = [cur.right, cur.bottom, cur.left, cur.top].filter((n): n is NonNullable<typeof n> => Boolean(n));
    for (const nb of neighbors) {
      if (visited.has(nb)) continue;
      visited.add(nb);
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

      const tPriv = tile as unknown as {
        _triVertices: Float32Array | null;
        _triIndices: Uint16Array | Uint32Array | null;
      };
      assert.ok(tPriv._triVertices && tPriv._triVertices.length > 0);
      assert.ok(tPriv._triIndices && tPriv._triIndices.length > 0);
      const verts = tPriv._triVertices;
      const idxs = tPriv._triIndices;
      const vertSet = new Set<string>();
      for (let i = 0; i < idxs.length; i++) {
        const vi = idxs[i] * 2;
        vertSet.add(`${verts[vi]},${verts[vi + 1]}`);
      }

      if (tile.right) {
        const rPriv = tile.right as unknown as {
          _triVertices: Float32Array | null;
          _triIndices: Uint16Array | Uint32Array | null;
        };
        const rVerts = rPriv._triVertices!;
        const rIdxs = rPriv._triIndices!;
        const rightVerts = new Set<string>();
        for (let i = 0; i < rIdxs.length; i++) {
          const vi = rIdxs[i] * 2;
          rightVerts.add(`${rVerts[vi]},${rVerts[vi + 1]}`);
        }
        for (const p of tile.rightPath) {
          const key = `${Math.fround(p.x + tile.puzzleOffsetX)},${Math.fround(p.y + tile.puzzleOffsetY)}`;
          assert.ok(vertSet.has(key), `left tile missing seam vertex ${key}`);
          assert.ok(rightVerts.has(key), `right tile missing bitwise-identical seam vertex ${key}`);
        }
      }

      if (tile.bottom) {
        const bPriv = tile.bottom as unknown as {
          _triVertices: Float32Array | null;
          _triIndices: Uint16Array | Uint32Array | null;
        };
        const bVerts = bPriv._triVertices!;
        const bIdxs = bPriv._triIndices!;
        const bottomVerts = new Set<string>();
        for (let i = 0; i < bIdxs.length; i++) {
          const vi = bIdxs[i] * 2;
          bottomVerts.add(`${bVerts[vi]},${bVerts[vi + 1]}`);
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

  const bytes = jigsaw.serialize();
  const { jigsaw: reloaded } = Jigsaw.deserialize('seam-test.jgw', bytes.buffer as ArrayBuffer, fakeCanvas);
  const reloadedGroups = (reloaded as unknown as { _tileGroups: TileGroup[] })._tileGroups;
  assert.equal(reloadedGroups.length, 1);
  checkBitwiseSeamsAndMatrices(reloadedGroups[0]);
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
  assert.equal(jigsaw.totalTiles, jigsaw.nx * jigsaw.ny);
  assert.equal(calculateProgress(jigsaw.totalTiles, jigsaw.getTileGroupsLeft()), 0);
  const groups = (jigsaw as unknown as { _tileGroups: TileGroup[] })._tileGroups;
  const topLeftTile = groups.map((g) => g.tiles[0]).find((t) => !t.left && !t.top)!;
  const rightTile = topLeftTile.right!;
  assert.ok(topLeftTile && rightTile);
  assert.equal(topLeftTile.isWoodFinish, false);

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
  assert.equal(jigsaw.totalTiles, jigsaw.nx * jigsaw.ny);
  assert.equal(calculateProgress(jigsaw.totalTiles, jigsaw.getTileGroupsLeft()), 0);
  assert.equal(topLeftTile.rightConnected, false);
  assert.equal(rightTile.leftConnected, false);
  assert.notEqual(topLeftTile.tileGroup, rightTile.tileGroup);
  assert.equal(rightTile.tileGroup.box?.index, 2);
  assert.equal(jigsaw.getBoxCounts()[1], 1);

  // Undo step 2 (remove from box 2)
  const beforeBox = history.undo(jigsaw.captureState())!;
  jigsaw.restoreState(beforeBox);
  assert.equal(rightTile.tileGroup.box === null, true);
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

test('computeGroupDepthSlot keeps all tile faces and cut-edge rims inside WebGL depth range [-1, 1]', () => {
  for (const totalGroups of [1, 2, 3, 4, 5, 8, 9, 50, 500]) {
    let prevSlot = computeGroupDepthSlot(0, totalGroups);
    assert.ok(
      -1 < prevSlot.depth && prevSlot.depth < prevSlot.rimDepth && prevSlot.rimDepth + prevSlot.rimSpan < 1,
      `total=${totalGroups}, gi=0 out of range: ${JSON.stringify(prevSlot)}`
    );
    for (let gi = 1; gi < totalGroups; gi++) {
      const slot = computeGroupDepthSlot(gi, totalGroups);
      assert.ok(
        -1 < slot.depth && slot.depth < slot.rimDepth && slot.rimDepth + slot.rimSpan < 1,
        `total=${totalGroups}, gi=${gi} out of range: ${JSON.stringify(slot)}`
      );
      assert.ok(
        slot.rimDepth + slot.rimSpan < prevSlot.depth,
        `total=${totalGroups}, gi=${gi} overlaps previous group depth`
      );
      prevSlot = slot;
    }
  }
});

test('computeLiftTransform centers pivot, returns identity at 0, and keeps all corners lifted away from drop shadow', () => {
  const zero = computeLiftTransform(100, 200, 900, 600, 1, 0, 'group');
  assert.equal(zero.pivotX, 500);
  assert.equal(zero.pivotY, 400);
  assert.equal(zero.scale, 1);
  assert.equal(zero.shiftX, 0);
  assert.equal(zero.shiftY, 0);

  const smallTile = computeLiftTransform(10, 20, 70, 80, 1, 1, 'group');
  assert.equal(smallTile.pivotX, 40);
  assert.equal(smallTile.pivotY, 50);
  assert.ok(Math.abs(smallTile.scale - 1.032) < 1e-9, `expected small tile scale 1.032, got ${smallTile.scale}`);
  assert.ok(Math.abs(smallTile.shiftX - -1.5) < 1e-9);
  assert.ok(Math.abs(smallTile.shiftY - -2.5) < 1e-9);

  const cornerDispPx = (
    x: number,
    y: number,
    viewScale: number,
    t: ReturnType<typeof computeLiftTransform>
  ) => ({
    dxPx: (x - t.pivotX) * viewScale * (t.scale - 1) + t.shiftX * viewScale,
    dyPx: (y - t.pivotY) * viewScale * (t.scale - 1) + t.shiftY * viewScale,
  });

  for (const [minX, minY, maxX, maxY] of [
    [0, 0, 800, 400],
    [120, 50, 1120, 130],
  ] as const) {
    for (const viewScale of [1, 0.5]) {
      const t = computeLiftTransform(minX, minY, maxX, maxY, viewScale, 1, 'group');
      assert.equal(t.pivotX, (minX + maxX) * 0.5);
      assert.equal(t.pivotY, (minY + maxY) * 0.5);

      const left = cornerDispPx(minX, t.pivotY, viewScale, t);
      const right = cornerDispPx(maxX, t.pivotY, viewScale, t);
      assert.ok(Math.abs((left.dxPx + right.dxPx) * 0.5 - -1.5) < 1e-9);
      assert.ok(Math.abs((left.dyPx + right.dyPx) * 0.5 - -2.5) < 1e-9);

      for (const x of [minX, maxX]) {
        for (const y of [minY, maxY]) {
          const d = cornerDispPx(x, y, viewScale, t);
          assert.ok(d.dxPx <= 1e-9, `group corner (${x},${y}) at scale=${viewScale} moved right: ${d.dxPx}`);
          assert.ok(d.dyPx <= -1.0 + 1e-9, `group corner (${x},${y}) at scale=${viewScale} moved down too far: ${d.dyPx}`);
        }
      }
    }
  }

  for (const viewScale of [1, 0.5]) {
    const minX = -50;
    const minY = -40;
    const maxX = 950;
    const maxY = 560;
    const t = computeLiftTransform(minX, minY, maxX, maxY, viewScale, 1, 'box');
    assert.equal(t.pivotX, 450);
    assert.equal(t.pivotY, 260);
    const center = cornerDispPx(t.pivotX, t.pivotY, viewScale, t);
    assert.ok(Math.abs(center.dxPx - -2.0) < 1e-9);
    assert.ok(Math.abs(center.dyPx - -3.5) < 1e-9);

    for (const x of [minX, maxX]) {
      for (const y of [minY, maxY]) {
        const d = cornerDispPx(x, y, viewScale, t);
        assert.ok(d.dxPx <= 1e-9, `box corner (${x},${y}) at scale=${viewScale} moved right: ${d.dxPx}`);
        assert.ok(d.dyPx <= -1.5 + 1e-9, `box corner (${x},${y}) at scale=${viewScale} moved down too far: ${d.dyPx}`);
      }
    }
  }
});

test('Tile getConnectionState and setConnectionState preserve and restore more than 31 graph edges', () => {
  const tile = new Tile();
  const edges: TileEdge[] = [];
  for (let i = 0; i < 40; i++) {
    edges.push({
      neighbor: null,
      connected: false,
      isBorder: false,
      path: [{ x: i, y: 0 }, { x: i + 1, y: 0 }],
    });
  }
  tile.edges = edges;

  const unconnectedState = tile.getConnectionState();
  const unconnectedKey = tile.outlineKey();

  tile.edges[0].connected = true;
  tile.edges[31].connected = true;
  tile.edges[39].connected = true;
  const connectedState = tile.getConnectionState();
  assert.notEqual(tile.outlineKey(), unconnectedKey);

  tile.setConnectionState(unconnectedState);
  for (let i = 0; i < 40; i++) {
    assert.equal(tile.edges[i].connected, false, `edge ${i} should be unconnected after restore`);
  }
  assert.equal(tile.outlineKey(), unconnectedKey);

  tile.setConnectionState(connectedState);
  assert.equal(tile.edges[0].connected, true);
  assert.equal(tile.edges[31].connected, true);
  assert.equal(tile.edges[39].connected, true);
  assert.equal(tile.edges[1].connected, false);
});

test('Whimsy Woodcut puzzle builds graph topology, snaps, supports undo/redo, edge sorting, and .jgw v2 round-trip', () => {
  const prevMethod = TilePathMethod.current;
  const whimsyMethod = TilePathMethodWoodcut.instance().clone();
  whimsyMethod._whimsies = true;
  TilePathMethod.current = whimsyMethod;

  try {
    const fakeCanvas = { width: 600, height: 500 } as unknown as HTMLCanvasElement;
    const jigsaw = Jigsaw.createNew('whimsy.jpg', fakeCanvas, 6, 5, false, false, false);
    const groups = (jigsaw as unknown as { _tileGroups: TileGroup[] })._tileGroups;
    const allTiles = groups.map((g) => g.tiles[0]);

    const whimsyTiles = allTiles.filter((t) => t.isWhimsy);
    assert.ok(whimsyTiles.length >= 1, 'Expected at least 1 whimsy tile in 6x5 puzzle');
    assert.equal(jigsaw.totalTiles, allTiles.length);
    assert.equal(calculateProgress(jigsaw.totalTiles, jigsaw.getTileGroupsLeft()), 0);

    const computePolygonArea = (poly: { x: number; y: number }[]) => {
      let area = 0;
      for (let i = 0; i < poly.length; i++) {
        const p = poly[i];
        const q = poly[(i + 1) % poly.length];
        area += p.x * q.y - q.x * p.y;
      }
      return Math.abs(area * 0.5);
    };

    const avgCellArea = (600 * 500) / allTiles.length;
    for (const t of allTiles) {
      assert.equal(t.isGraphTile, true);
      assert.equal(t.isWoodFinish, true);
      assert.ok(t.edges && t.edges.length >= 3, 'Every graph tile must have >= 3 edges');
      for (const e of t.edges) {
        if (e.neighbor) {
          assert.ok(e.neighborEdgeIndex !== undefined);
          const back = e.neighbor.edges?.[e.neighborEdgeIndex];
          assert.ok(back && back.neighbor === t, 'Neighbor edge symmetry must hold');
        }
      }
      const poly = (t as unknown as { _polygon: { x: number; y: number }[] })._polygon;
      const area = computePolygonArea(poly);
      const minRatio = t.isWhimsy ? 0.16 : 0.32;
      assert.ok(area >= avgCellArea * minRatio, `Tile area ${area.toFixed(1)} is below ${Math.round(minRatio * 100)}% of avg ${avgCellArea.toFixed(1)}`);
      const bevel = buildDieCutBevelMesh(poly, 3.5);
      assert.ok(bevel.vertexCount >= 3 && bevel.vertexCount % 3 === 0);
    }

    // Also verify minimum tile area on a larger 10x8 Whimsy puzzle
    const largeCanvas = { width: 1000, height: 800 } as unknown as HTMLCanvasElement;
    const largeJigsaw = Jigsaw.createNew('whimsy-large.jpg', largeCanvas, 10, 8, false, false, false);
    const largeGroups = (largeJigsaw as unknown as { _tileGroups: TileGroup[] })._tileGroups;
    const largeTiles = largeGroups.map((g) => g.tiles[0]);
    assert.equal(largeJigsaw.totalTiles, largeTiles.length);
    assert.equal(calculateProgress(largeJigsaw.totalTiles, largeJigsaw.getTileGroupsLeft()), 0);
    const largeAvgArea = (1000 * 800) / largeTiles.length;
    for (const t of largeTiles) {
      const poly = (t as unknown as { _polygon: { x: number; y: number }[] })._polygon;
      const area = computePolygonArea(poly);
      const minRatio = t.isWhimsy ? 0.16 : 0.32;
      assert.ok(
        area >= largeAvgArea * minRatio,
        `Large puzzle tile area ${area.toFixed(1)} is below ${Math.round(minRatio * 100)}% of avg ${largeAvgArea.toFixed(1)}`
      );
    }

    // Snap the whimsy tile to one of its sector neighbors
    const whimsy = whimsyTiles[0];
    const firstNeighbor = whimsy.getUnconnectedNeighbors()[0];
    assert.ok(firstNeighbor);
    const initialCount = jigsaw.getTileGroupsLeft();

    const history = new UndoHistory<ReturnType<Jigsaw['captureState']>>(50);
    history.push(jigsaw.captureState());
    const wMat = whimsy.tileGroup.getPuzzleMatrix();
    firstNeighbor.setMatrixFromPuzzleMatrix(wMat);
    firstNeighbor.tileGroup.invalidatePuzzleMatrix();
    firstNeighbor.tileGroup.move(0.5, 0.5);
    assert.equal(firstNeighbor.tileGroup.checkMatch(jigsaw), true);
    const afterSnapCount = jigsaw.getTileGroupsLeft();
    assert.ok(afterSnapCount < initialCount, `expected fewer groups after snap (${afterSnapCount} < ${initialCount})`);
    assert.equal(whimsy.tileGroup, firstNeighbor.tileGroup);
    assert.equal(jigsaw.totalTiles, allTiles.length);
    assert.ok(calculateProgress(jigsaw.totalTiles, jigsaw.getTileGroupsLeft()) > 0);

    // Undo and redo the graph snap
    jigsaw.restoreState(history.undo(jigsaw.captureState())!);
    assert.equal(jigsaw.getTileGroupsLeft(), initialCount);
    assert.notEqual(whimsy.tileGroup, firstNeighbor.tileGroup);

    jigsaw.restoreState(history.redo(jigsaw.captureState())!);
    assert.equal(jigsaw.getTileGroupsLeft(), afterSnapCount);
    assert.equal(whimsy.tileGroup, firstNeighbor.tileGroup);

    // Move border tiles to box 9 (the whimsy tile itself is interior and must stay on the table)
    assert.equal(jigsaw.moveEdgeTilesToBox(9), true);
    const box9Count = jigsaw.getBoxCounts()[8];
    assert.ok(box9Count > 0);
    assert.equal(whimsy.tileGroup.box, null);

    // Ensure graph tiles packed into box 9 have non-empty bounds and do not overlap each other
    const box9Groups = Array.from(
      (jigsaw as unknown as { allTileGroups(): Iterable<TileGroup> }).allTileGroups()
    ).filter((g) => g.box?.index === 9);
    assert.equal(box9Groups.length, box9Count);
    for (let i = 0; i < box9Groups.length; i++) {
      const b1 = box9Groups[i].calculateBounds()!;
      const gb1 = box9Groups[i].calculateGridBounds()!;
      assert.ok(b1.width > 0 && b1.height > 0);
      assert.ok(gb1.width > 0 && gb1.height > 0);
      for (let j = i + 1; j < box9Groups.length; j++) {
        const b2 = box9Groups[j].calculateBounds()!;
        const overlaps = b1.xMin < b2.xMax && b1.xMax > b2.xMin && b1.yMin < b2.yMax && b1.yMax > b2.yMin;
        assert.equal(overlaps, false, `Box 9 groups ${i} and ${j} must not overlap`);
      }
    }

    // .jgw version 2 round-trip
    const bytes = jigsaw.serialize();
    assert.equal(Jigsaw.peekPictureName(bytes.buffer as ArrayBuffer), 'whimsy.jpg');
    const reader = new BinaryReader(bytes.buffer as ArrayBuffer);
    assert.equal(reader.readString(), 'Version');
    assert.equal(reader.readInt32(), 2);

    const restored = Jigsaw.deserialize('whimsy.jgw', bytes.buffer as ArrayBuffer, fakeCanvas).jigsaw;
    assert.equal(restored.getBoxCounts()[8], box9Count);
    assert.equal(restored.getTileGroupsLeft(), jigsaw.getTileGroupsLeft());
    assert.equal(restored.totalTiles, jigsaw.totalTiles);
    assert.equal(
      calculateProgress(restored.totalTiles, restored.getTileGroupsLeft()),
      calculateProgress(jigsaw.totalTiles, jigsaw.getTileGroupsLeft())
    );
    const restoredGroups = Array.from(
      (restored as unknown as { allTileGroups(): Iterable<TileGroup> }).allTileGroups()
    );
    const restoredTiles = restoredGroups.flatMap((g) => g.tiles);
    assert.equal(restoredTiles.length, allTiles.length);
    assert.equal(restoredTiles.filter((t) => t.isWhimsy).length, whimsyTiles.length);
    assert.ok(restoredTiles.every((t) => t.isWoodFinish));
    assert.ok(restoredTiles.some((t) => t.isWhimsy && t.edges!.some((e) => e.connected)));
  } finally {
    TilePathMethod.current = prevMethod;
  }
});

test('Non-star-shaped everyday Whimsy theme builds valid Jigsaw topology and snaps cleanly', () => {
  const prevMethod = TilePathMethod.current;
  const whimsyMethod = TilePathMethodWoodcut.instance().clone();
  whimsyMethod._whimsies = true;
  whimsyMethod._whimsyTheme = 'everyday';
  TilePathMethod.current = whimsyMethod;

  try {
    const fakeCanvas = { width: 800, height: 600 } as unknown as HTMLCanvasElement;
    const jigsaw = Jigsaw.createNew('everyday-whimsy.jpg', fakeCanvas, 8, 6, false, false, false);
    const groups = (jigsaw as unknown as { _tileGroups: TileGroup[] })._tileGroups;
    const allTiles = groups.map((g) => g.tiles[0]);
    const whimsyTiles = allTiles.filter((t) => t.isWhimsy);
    assert.ok(whimsyTiles.length >= 1, 'Expected at least 1 whimsy tile in 8x6 everyday puzzle');

    for (const tile of allTiles) {
      const poly = (tile as unknown as { _polygon: { x: number; y: number }[] })._polygon;
      assert.ok(poly.length >= 3);
      let area = 0;
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i];
        const b = poly[(i + 1) % poly.length];
        area += a.x * b.y - b.x * a.y;
      }
      assert.ok(area * 0.5 > 100, `tile should have positive area, got ${area * 0.5}`);
    }

    const whimsy = whimsyTiles[0];
    const neighbor = whimsy.getUnconnectedNeighbors()[0];
    assert.ok(neighbor);
    const initialCount = jigsaw.getTileGroupsLeft();
    neighbor.setMatrixFromPuzzleMatrix(whimsy.tileGroup.getPuzzleMatrix());
    neighbor.tileGroup.invalidatePuzzleMatrix();
    assert.equal(neighbor.tileGroup.checkMatch(jigsaw), true);
    assert.ok(jigsaw.getTileGroupsLeft() < initialCount);
    assert.equal(whimsy.tileGroup, neighbor.tileGroup);
  } finally {
    TilePathMethod.current = prevMethod;
  }
});

test('Shaped Woodcut puzzles (circle & concave heart) build valid topology, snap, and round-trip .jgw v3', () => {
  const prevMethod = TilePathMethod.current;
  const woodcutMethod = TilePathMethodWoodcut.instance().clone();
  woodcutMethod._whimsies = false;
  TilePathMethod.current = woodcutMethod;

  try {
    for (const shapeId of ['circle', 'heart'] as const) {
      const shape = getPuzzleShapeById(shapeId)!;
      assert.ok(shape && shape.points.length >= 3);
      const fakeCanvas = { width: 600, height: 600 } as unknown as HTMLCanvasElement;
      const outline = scaleNormalizedOutline(shape.points, 600, 600);
      const jigsaw = Jigsaw.createNew(`${shapeId}.jpg`, fakeCanvas, 6, 6, false, false, false, outline);

      assert.ok(jigsaw.outline && jigsaw.outline.length === outline.length);
      const groups = (jigsaw as unknown as { _tileGroups: TileGroup[] })._tileGroups;
      const allTiles = groups.map((g) => g.tiles[0]);
      assert.ok(allTiles.length >= 12, `${shapeId}: expected >= 12 tiles, got ${allTiles.length}`);

      let borderEdgeCount = 0;
      for (const tile of allTiles) {
        assert.ok(tile.edges && tile.edges.length >= 3);
        assert.ok(tile.edges.length <= 31, `${shapeId}: tile has ${tile.edges.length} edges (> 31 limit)`);
        for (const e of tile.edges) {
          if (e.isBorder) borderEdgeCount++;
        }
      }
      assert.ok(borderEdgeCount > 0, `${shapeId}: expected border edges`);

      // Snap one tile to its neighbor
      const t0 = allTiles.find((t) => t.getUnconnectedNeighbors().length > 0)!;
      assert.ok(t0);
      const nb = t0.getUnconnectedNeighbors()[0];
      const before = jigsaw.getTileGroupsLeft();
      nb.setMatrixFromPuzzleMatrix(t0.tileGroup.getPuzzleMatrix());
      nb.tileGroup.invalidatePuzzleMatrix();
      assert.equal(nb.tileGroup.checkMatch(jigsaw), true);
      assert.ok(jigsaw.getTileGroupsLeft() < before);

      // .jgw version 3 round-trip
      const bytes = jigsaw.serialize();
      const reader = new BinaryReader(bytes.buffer as ArrayBuffer);
      assert.equal(reader.readString(), 'Version');
      assert.equal(reader.readInt32(), 3);

      const restored = Jigsaw.deserialize(`${shapeId}.jgw`, bytes.buffer as ArrayBuffer, fakeCanvas).jigsaw;
      assert.ok(restored.outline && restored.outline.length === outline.length);
      assert.equal(restored.totalTiles, jigsaw.totalTiles);
      assert.equal(restored.getTileGroupsLeft(), jigsaw.getTileGroupsLeft());
    }
  } finally {
    TilePathMethod.current = prevMethod;
  }
});

test('Auto-alpha contour from transparent RGBA builds valid Woodcut puzzle, snaps, and round-trips .jgw v3', () => {
  const prevMethod = TilePathMethod.current;
  const woodcutMethod = TilePathMethodWoodcut.instance().clone();
  woodcutMethod._whimsies = false;
  TilePathMethod.current = woodcutMethod;

  try {
    const w = 96;
    const h = 96;
    const rgbaBuf = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        // Concave crescent/C-like shape
        const outer = Math.hypot(x - 48, y - 48) <= 36;
        const notch = x > 48 && Math.abs(y - 48) < 16;
        if (outer && !notch) {
          rgbaBuf[(y * w + x) * 4 + 3] = 255;
        }
      }
    }

    const alphaRes = extractAlphaOutlineFromRgba(rgbaBuf, w, h, 600, 600, { smoothing: 0.45, marginPx: 4 });
    assert.ok(alphaRes);
    const outW = Math.round(alphaRes.cropRect.sw);
    const outH = Math.round(alphaRes.cropRect.sh);
    const fakeCanvas = { width: outW, height: outH } as unknown as HTMLCanvasElement;
    const outline = scaleNormalizedOutline(alphaRes.points, outW, outH);

    const jigsaw = Jigsaw.createNew('alpha-crescent.png', fakeCanvas, 6, 6, false, false, false, outline);
    assert.ok(jigsaw.outline && jigsaw.outline.length === outline.length);
    const groups = (jigsaw as unknown as { _tileGroups: TileGroup[] })._tileGroups;
    const allTiles = groups.map((g) => g.tiles[0]);
    assert.ok(allTiles.length >= 10);
    for (const tile of allTiles) {
      assert.ok(tile.edges && tile.edges.length >= 2 && tile.edges.length <= 31);
      const polyVerts = tile.edges.reduce((s, e) => s + Math.max(0, e.path.length - 1), 0);
      assert.ok(polyVerts >= 3);
    }

    const t0 = allTiles.find((t) => t.getUnconnectedNeighbors().length > 0)!;
    assert.ok(t0);
    const nb = t0.getUnconnectedNeighbors()[0];
    const before = jigsaw.getTileGroupsLeft();
    nb.setMatrixFromPuzzleMatrix(t0.tileGroup.getPuzzleMatrix());
    nb.tileGroup.invalidatePuzzleMatrix();
    assert.equal(nb.tileGroup.checkMatch(jigsaw), true);
    assert.ok(jigsaw.getTileGroupsLeft() < before);

    const bytes = jigsaw.serialize();
    const restored = Jigsaw.deserialize('alpha-crescent.jgw', bytes.buffer as ArrayBuffer, fakeCanvas).jigsaw;
    assert.ok(restored.outline && restored.outline.length === outline.length);
    assert.equal(restored.totalTiles, jigsaw.totalTiles);
  } finally {
    TilePathMethod.current = prevMethod;
  }
});

test('Auto-cutout from opaque photo builds valid Woodcut puzzle, snaps, and round-trips .jgw v3', () => {
  const prevMethod = TilePathMethod.current;
  const woodcutMethod = TilePathMethodWoodcut.instance().clone();
  woodcutMethod._whimsies = false;
  TilePathMethod.current = woodcutMethod;

  try {
    const w = 96;
    const h = 96;
    const rgbaBuf = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = (y * w + x) * 4;
        const inSubject = Math.hypot(x - 48, y - 48) <= 28;
        if (inSubject) {
          rgbaBuf[idx] = 220;
          rgbaBuf[idx + 1] = 85;
          rgbaBuf[idx + 2] = 45;
        } else {
          rgbaBuf[idx] = 30 + Math.round((x / w) * 30);
          rgbaBuf[idx + 1] = 100 + Math.round((y / h) * 40);
          rgbaBuf[idx + 2] = 175;
        }
        rgbaBuf[idx + 3] = 255;
      }
    }

    const seg = segmentForegroundFromRgba(rgbaBuf, w, h, { tolerance: 0.45 });
    const cutoutRes = extractAlphaOutlineFromRgba(seg.rgba, seg.width, seg.height, 600, 600, {
      smoothing: 0.45,
      marginPx: 4,
    });
    assert.ok(cutoutRes);
    const outW = Math.round(cutoutRes.cropRect.sw);
    const outH = Math.round(cutoutRes.cropRect.sh);
    const fakeCanvas = { width: outW, height: outH } as unknown as HTMLCanvasElement;
    const outline = scaleNormalizedOutline(cutoutRes.points, outW, outH);

    const jigsaw = Jigsaw.createNew('photo-cutout.jpg', fakeCanvas, 6, 6, false, false, false, outline);
    assert.ok(jigsaw.outline && jigsaw.outline.length === outline.length);
    const groups = (jigsaw as unknown as { _tileGroups: TileGroup[] })._tileGroups;
    const allTiles = groups.map((g) => g.tiles[0]);
    assert.ok(allTiles.length >= 10);
    for (const tile of allTiles) {
      assert.ok(tile.edges && tile.edges.length >= 2 && tile.edges.length <= 31);
      const polyVerts = tile.edges.reduce((s, e) => s + Math.max(0, e.path.length - 1), 0);
      assert.ok(polyVerts >= 3);
    }

    const t0 = allTiles.find((t) => t.getUnconnectedNeighbors().length > 0)!;
    assert.ok(t0);
    const nb = t0.getUnconnectedNeighbors()[0];
    const before = jigsaw.getTileGroupsLeft();
    nb.setMatrixFromPuzzleMatrix(t0.tileGroup.getPuzzleMatrix());
    nb.tileGroup.invalidatePuzzleMatrix();
    assert.equal(nb.tileGroup.checkMatch(jigsaw), true);
    assert.ok(jigsaw.getTileGroupsLeft() < before);

    const bytes = jigsaw.serialize();
    const restored = Jigsaw.deserialize('photo-cutout.jgw', bytes.buffer as ArrayBuffer, fakeCanvas).jigsaw;
    assert.ok(restored.outline && restored.outline.length === outline.length);
    assert.equal(restored.totalTiles, jigsaw.totalTiles);
  } finally {
    TilePathMethod.current = prevMethod;
  }
});

test('Woodcut Whimsy and shaped puzzles with flatChance=0 decorate nearly all interior edges and leave no tabless tiles', () => {
  const prevMethod = TilePathMethod.current;
  const woodcutMethod = TilePathMethodWoodcut.instance().clone();
  woodcutMethod._flatChance = 0;
  woodcutMethod._doubleChance = 0.5;
  woodcutMethod._variance = 0.38;
  woodcutMethod._wave = 0.45;
  TilePathMethod.current = woodcutMethod;

  try {
    const circleShape = getPuzzleShapeById('circle')!;
    assert.ok(circleShape && circleShape.points.length >= 3);

    const cases: {
      label: string;
      W: number;
      H: number;
      nx: number;
      ny: number;
      whimsies: boolean;
      outline?: ReturnType<typeof scaleNormalizedOutline>;
    }[] = [
      { label: 'whimsy-1000x800', W: 1000, H: 800, nx: 10, ny: 8, whimsies: true },
      { label: 'whimsy-600x480', W: 600, H: 480, nx: 10, ny: 8, whimsies: true },
      {
        label: 'circle-800x800',
        W: 800,
        H: 800,
        nx: 10,
        ny: 10,
        whimsies: false,
        outline: scaleNormalizedOutline(circleShape.points, 800, 800),
      },
    ];

    for (const c of cases) {
      woodcutMethod._whimsies = c.whimsies;
      const fakeCanvas = { width: c.W, height: c.H } as unknown as HTMLCanvasElement;
      const jigsaw = Jigsaw.createNew(`${c.label}.jpg`, fakeCanvas, c.nx, c.ny, false, false, false, c.outline);
      const groups = (jigsaw as unknown as { _tileGroups: TileGroup[] })._tileGroups;
      const allTiles = groups.map((g) => g.tiles[0]);
      const cellSize = Math.sqrt((c.W * c.H) / (c.nx * c.ny));

      let interiorEdges = 0;
      let tabbedInteriorEdges = 0;
      let longInteriorEdges = 0;
      let tabbedLongInteriorEdges = 0;
      let completelyTablessTiles = 0;

      for (const tile of allTiles) {
        const poly = (tile as unknown as { _polygon: { x: number; y: number }[] })._polygon;
        assert.ok(poly.length >= 3, `${c.label}: tile polygon must have >= 3 vertices`);
        let area = 0;
        for (let i = 0; i < poly.length; i++) {
          const a = poly[i];
          const b = poly[(i + 1) % poly.length];
          area += a.x * b.y - b.x * a.y;
        }
        assert.ok(area * 0.5 > 20, `${c.label}: tile area must be positive, got ${area * 0.5}`);

        if (tile.isWhimsy) continue;
        let tileInterior = 0;
        let tileTabbed = 0;
        for (const e of tile.edges ?? []) {
          if (e.isBorder || !e.neighbor || e.neighbor.isWhimsy) continue;
          tileInterior++;
          interiorEdges++;
          const isTabbed = e.path.length > 2;
          if (isTabbed) {
            tileTabbed++;
            tabbedInteriorEdges++;
          }
          const start = e.path[0];
          const end = e.path[e.path.length - 1];
          const len = Math.hypot(end.x - start.x, end.y - start.y);
          if (len >= cellSize * 0.36) {
            longInteriorEdges++;
            if (isTabbed) tabbedLongInteriorEdges++;
          }
        }
        if (tileInterior > 0 && tileTabbed === 0) {
          completelyTablessTiles++;
        }
      }

      const overallTabRatio = tabbedInteriorEdges / Math.max(1, interiorEdges);
      const longTabRatio = tabbedLongInteriorEdges / Math.max(1, longInteriorEdges);
      assert.ok(
        overallTabRatio >= 0.72,
        `${c.label}: expected >= 72% tabbed interior edges, got ${(overallTabRatio * 100).toFixed(1)}%`
      );
      assert.ok(
        longTabRatio >= 0.94,
        `${c.label}: expected >= 94% tabbed edges for len >= 0.36*cellSize, got ${(longTabRatio * 100).toFixed(1)}%`
      );
      assert.equal(completelyTablessTiles, 0, `${c.label}: expected 0 completely tabless non-whimsy tiles`);

      // Verify snapping still works cleanly
      const t0 = allTiles.find((t) => t.getUnconnectedNeighbors().length > 0)!;
      assert.ok(t0);
      const nb = t0.getUnconnectedNeighbors()[0];
      const before = jigsaw.getTileGroupsLeft();
      nb.setMatrixFromPuzzleMatrix(t0.tileGroup.getPuzzleMatrix());
      nb.tileGroup.invalidatePuzzleMatrix();
      assert.equal(nb.tileGroup.checkMatch(jigsaw), true, `${c.label}: neighbor snap failed`);
      assert.ok(jigsaw.getTileGroupsLeft() < before, `${c.label}: expected fewer groups after snap`);
    }
  } finally {
    TilePathMethod.current = prevMethod;
  }
});

test('Jigsaw.releaseSelected checks for match before moving to drop-target box', () => {
  TilePathMethod.seedRandom(1234);
  const fakeImage = { width: 400, height: 400 } as HTMLCanvasElement;
  const jigsaw = Jigsaw.createNew('release-test.jpg', fakeImage, 2, 2, true, false, false);

  const rawJigsaw = jigsaw as unknown as {
    _tileGroups: TileGroup[];
    _selected: TileGroup | null;
    _selectedTile: Tile | null;
  };
  const groups = [...rawJigsaw._tileGroups];
  assert.equal(groups.length, 4);

  // Pick a tile and one of its unconnected neighbors
  const anchorTile = groups[0].tiles[0];
  const neighborTile = anchorTile.getUnconnectedNeighbors()[0];
  assert.ok(neighborTile);
  const anchorGroup = anchorTile.tileGroup;
  const neighborGroup = neighborTile.tileGroup;

  // 1. Positioned to match neighbor while dropTargetBoxId = 1: must snap instead of moving to box 1
  neighborTile.setMatrixFromPuzzleMatrix(anchorGroup.getPuzzleMatrix());
  neighborGroup.invalidatePuzzleMatrix();
  rawJigsaw._selected = neighborGroup;
  rawJigsaw._selectedTile = neighborTile;

  const snapResult = jigsaw.releaseSelected(1);
  assert.deepEqual(snapResult, { matched: true, movedToDropBox: false });
  assert.equal(jigsaw.selected, null);
  assert.equal(anchorGroup.contains(neighborTile), true);
  assert.equal(anchorGroup.box, null);
  assert.equal(jigsaw.getTileGroupsLeft(), 3);

  // 2. Pick a remaining non-matching group, move it far away, and release with dropTargetBoxId = 1: must move to box 1
  const nonMatchingGroup = rawJigsaw._tileGroups.find((g) => g !== anchorGroup)!;
  assert.ok(nonMatchingGroup);
  nonMatchingGroup.move(5000, 5000);
  rawJigsaw._selected = nonMatchingGroup;
  rawJigsaw._selectedTile = nonMatchingGroup.tiles[0];

  const boxResult = jigsaw.releaseSelected(1);
  assert.deepEqual(boxResult, { matched: false, movedToDropBox: true });
  assert.equal(jigsaw.selected, null);
  assert.equal(nonMatchingGroup.box?.index, 1);

  // 3. With dropTargetBoxId = null (e.g. Ctrl held), a non-matching group is neither matched nor moved
  const thirdGroup = rawJigsaw._tileGroups.find((g) => g !== anchorGroup && g !== nonMatchingGroup)!;
  assert.ok(thirdGroup);
  thirdGroup.move(-5000, -5000);
  rawJigsaw._selected = thirdGroup;
  rawJigsaw._selectedTile = thirdGroup.tiles[0];

  const noOpResult = jigsaw.releaseSelected(null);
  assert.deepEqual(noOpResult, { matched: false, movedToDropBox: false });
  assert.equal(jigsaw.selected, null);
  assert.equal(thirdGroup.box, null);
});

test('Jigsaw.addBox, serialization round-trip, and undo/redo preserve extra boxes beyond 9', () => {
  TilePathMethod.seedRandom(42);
  const fakeImage = { width: 400, height: 400 } as HTMLCanvasElement;
  const jigsaw = Jigsaw.createNew('extra-boxes.jpg', fakeImage, 2, 2, true, false, false);
  assert.equal(jigsaw.boxesOrdered.length, 9);

  const box10 = jigsaw.addBox();
  const box11 = jigsaw.addBox();
  assert.equal(box10?.index, 10);
  assert.equal(box11?.index, 11);
  assert.equal(jigsaw.boxesOrdered.length, 11);

  const history = new UndoHistory<JigsawStateSnapshot>();
  const beforeMove = jigsaw.captureState();
  const g0 = jigsaw.tileGroups[0];
  const tile0 = g0.tiles[0];
  assert.equal(jigsaw.moveToBox(g0, 11), true);
  assert.equal(g0.box?.index, 11);
  assert.equal(jigsaw.getBoxCounts()[10], 1);

  // Serialize and deserialize round-trip reconstructs all boxes 1..11 contiguously
  const bytes = jigsaw.serialize();
  const { jigsaw: restored } = Jigsaw.deserialize('extra-boxes.jgw', bytes.buffer as ArrayBuffer, fakeImage);
  assert.equal(restored.boxesOrdered.length, 11);
  assert.equal(restored.getBoxCounts()[10], 1);

  // Undo back to pre-move state keeps box 10 and 11 intact in Z-order
  history.push(beforeMove);
  const undoSnap = history.undo(jigsaw.captureState())!;
  jigsaw.restoreState(undoSnap);
  assert.equal(tile0.tileGroup.box, null);
  assert.equal(jigsaw.getBoxCounts()[10], 0);
  assert.equal(jigsaw.boxesOrdered.length, 11);
  assert.equal(jigsaw.boxes.length, 11);
});

test('Jigsaw.toggleSelectionIfHit and multi-selection respect box Z-order across overlapping boxes', () => {
  TilePathMethod.seedRandom(7);
  const fakeImage = { width: 400, height: 400 } as HTMLCanvasElement;
  const jigsaw = Jigsaw.createNew('zorder-select.jpg', fakeImage, 2, 2, true, false, false);

  const [g0, g1] = jigsaw.tileGroups;
  assert.ok(g0 && g1);

  assert.equal(jigsaw.moveToBox(g0, 1), true);
  assert.equal(jigsaw.moveToBox(g1, 2), true);
  const box1 = g0.box!;
  const box2 = g1.box!;
  assert.ok(jigsaw.boxes.indexOf(box2) > jigsaw.boxes.indexOf(box1));

  // Align box 2 so g1's center overlaps g0's center
  const b0 = g0.calculateBounds()!;
  const b1 = g1.calculateBounds()!;
  const pos = { x: (b0.xMin + b0.xMax) * 0.5, y: (b0.yMin + b0.yMax) * 0.5 };
  const c1 = { x: (b1.xMin + b1.xMax) * 0.5, y: (b1.yMin + b1.yMax) * 0.5 };
  box2.move(pos.x - c1.x, pos.y - c1.y);
  assert.ok(g0.hit(pos), 'expected g0 to be hit at overlap point');
  assert.ok(g1.hit(pos), 'expected g1 to be hit at overlap point');

  // Box 2 is on top initially
  assert.equal(jigsaw.hit(pos)?.tileGroup, g1);
  jigsaw.toggleSelectionIfHit(pos);
  assert.equal(g1.isSelected, true);
  assert.equal(g0.isSelected, false);
  jigsaw.toggleSelectionIfHit(pos);
  assert.equal(g1.isSelected, false);
  assert.equal(g0.isSelected, false);

  // Bring lower-indexed Box 1 to the foreground over Box 2
  jigsaw.bringBoxToFront(box1);
  assert.ok(jigsaw.boxes.indexOf(box1) > jigsaw.boxes.indexOf(box2));
  assert.equal(jigsaw.hit(pos)?.tileGroup, g0);

  // Middle-click / Shift+left-click must select g0 (foreground), not g1 (occluded)
  jigsaw.toggleSelectionIfHit(pos);
  assert.equal(g0.isSelected, true);
  assert.equal(g1.isSelected, false);
  jigsaw.toggleSelectionIfHit(pos);
  assert.equal(g0.isSelected, false);
  assert.equal(g1.isSelected, false);

  // Multi-selection bringToFront must preserve box Z-order (box1 remains above box2)
  g0.toggleSelection();
  g1.toggleSelection();
  jigsaw.select(pos);
  assert.ok(jigsaw.boxes.indexOf(box1) > jigsaw.boxes.indexOf(box2));
});

test('Grid Woodcut puzzle preserves isWoodFinish across .jgw v4 round-trip and Classic writes v1', () => {
  const prevMethod = TilePathMethod.current;
  const fakeImage = { width: 400, height: 300 } as HTMLCanvasElement;
  try {
    // Woodcut grid puzzle without whimsies -> version 4
    const wood = TilePathMethodWoodcut.instance().clone();
    wood._whimsies = false;
    TilePathMethod.current = wood;
    const woodJigsaw = Jigsaw.createNew('wood-grid.jpg', fakeImage, 2, 2, false, false, false);
    assert.equal(woodJigsaw.isWoodFinish, true);
    const woodBytes = woodJigsaw.serialize();
    const woodReader = new BinaryReader(woodBytes.buffer as ArrayBuffer);
    assert.equal(woodReader.readString(), 'Version');
    assert.equal(woodReader.readInt32(), 4);

    const restoredWood = Jigsaw.deserialize('wood-grid.jgw', woodBytes.buffer as ArrayBuffer, fakeImage).jigsaw;
    assert.equal(restoredWood.isWoodFinish, true);
    assert.equal(restoredWood.totalTiles, 4);

    // Classic grid puzzle -> still version 1 with isWoodFinish = false
    TilePathMethod.current = prevMethod;
    const classicJigsaw = Jigsaw.createNew('classic-grid.jpg', fakeImage, 2, 2, false, false, false);
    assert.equal(classicJigsaw.isWoodFinish, false);
    const classicBytes = classicJigsaw.serialize();
    const classicReader = new BinaryReader(classicBytes.buffer as ArrayBuffer);
    assert.equal(classicReader.readString(), 'Version');
    assert.equal(classicReader.readInt32(), 1);
  } finally {
    TilePathMethod.current = prevMethod;
  }
});

test('Jigsaw.deserialize rejects unsupported versions, invalid dimensions, and out-of-bounds graph neighbor indices', () => {
  const fakeImage = { width: 200, height: 200 } as HTMLCanvasElement;

  const wBadVer = new BinaryWriter();
  wBadVer.writeString('Version');
  wBadVer.writeInt32(99);
  assert.throws(() => Jigsaw.deserialize('bad.jgw', wBadVer.toUint8Array().buffer as ArrayBuffer, fakeImage));

  const wBadDim = new BinaryWriter();
  wBadDim.writeString('Version');
  wBadDim.writeInt32(1);
  wBadDim.writeString('bad.jpg');
  wBadDim.writeInt32(1000);
  wBadDim.writeInt32(1000); // 1,000,000 > 100,000 limit
  wBadDim.writeInt32(200);
  wBadDim.writeInt32(200);
  assert.throws(
    () => Jigsaw.deserialize('bad.jgw', wBadDim.toUint8Array().buffer as ArrayBuffer, fakeImage),
    RangeError
  );

  // Graph v2 with out-of-bounds neighborIndex
  const wBadGraph = new BinaryWriter();
  wBadGraph.writeString('Version');
  wBadGraph.writeInt32(2);
  wBadGraph.writeString('bad-graph.jpg');
  wBadGraph.writeInt32(1);
  wBadGraph.writeInt32(1);
  wBadGraph.writeInt32(200);
  wBadGraph.writeInt32(200);
  for (let i = 0; i < 6; i++) wBadGraph.writeFloat32(i === 0 || i === 3 ? 1 : 0);
  wBadGraph.writeInt32(1); // 1 tile
  wBadGraph.writeInt32(-1); // boxIndex
  wBadGraph.writeInt32(0); // groupIndex
  wBadGraph.writeInt32(100);
  wBadGraph.writeInt32(100);
  wBadGraph.writeBool(false); // isWhimsy
  wBadGraph.writeBool(true); // isWoodFinish
  wBadGraph.writeInt32(1); // 1 edge
  wBadGraph.writeInt32(999); // INVALID neighborIndex
  wBadGraph.writeInt32(0);
  wBadGraph.writeBool(false);
  wBadGraph.writeBool(false);
  wBadGraph.writeInt32(2);
  wBadGraph.writeFloat32(0); wBadGraph.writeFloat32(0);
  wBadGraph.writeFloat32(10); wBadGraph.writeFloat32(0);
  for (let i = 0; i < 8; i++) wBadGraph.writeInt32(0);
  for (let i = 0; i < 6; i++) wBadGraph.writeFloat32(0);
  assert.throws(
    () => Jigsaw.deserialize('bad-graph.jgw', wBadGraph.toUint8Array().buffer as ArrayBuffer, fakeImage),
    RangeError
  );
});

test('TileGroup.checkMatch updates target box bounds on snap and multi-snaps touching neighbors', () => {
  TilePathMethod.seedRandom(42);
  const fakeImage = { width: 300, height: 100 } as HTMLCanvasElement;
  const jigsaw = Jigsaw.createNew('multisnap.jpg', fakeImage, 3, 1, false, false, false);

  const tiles = jigsaw.tileGroups.map((g) => g.tiles[0]);
  const left = tiles.find((t) => !t.left)!;
  const mid = left.right!;
  const right = mid.right!;
  assert.ok(left && mid && right);

  // Move left tile into Box 2, align right tile with left (forming a gap where mid belongs)
  assert.equal(jigsaw.moveToBox(left.tileGroup, 2), true);
  const box2 = left.tileGroup.box!;
  const puzzleMat = left.tileGroup.getPuzzleMatrix();
  right.setMatrixFromPuzzleMatrix(puzzleMat);
  right.tileGroup.invalidatePuzzleMatrix();
  mid.setMatrixFromPuzzleMatrix(puzzleMat);
  mid.tileGroup.invalidatePuzzleMatrix();

  // Drop mid touching BOTH left (in Box 2) and right (loose) -> all 3 merge in one checkMatch call
  assert.equal(mid.tileGroup.checkMatch(jigsaw), true);
  assert.equal(jigsaw.getTileGroupsLeft(), 1);
  assert.equal(left.tileGroup, mid.tileGroup);
  assert.equal(left.tileGroup, right.tileGroup);
  assert.equal(left.tileGroup.box, box2);
  assert.ok(
    box2.containsTileGroup(left.tileGroup),
    'Box 2 bounds must enclose the entire merged group after snapping'
  );
});

test('Tile releases CPU geometry (_triVertices, _triIndices, and _dieCutVertices) after GPU upload and survives dispose/re-prepare', () => {
  TilePathMethod.seedRandom(123);
  const fakeImage = { width: 200, height: 200 } as HTMLCanvasElement;
  const jigsaw = Jigsaw.createNew('cpu-mem.jpg', fakeImage, 2, 2, false, false, false);
  const tile = jigsaw.tileGroups[0].tiles[0];

  const tilePriv = tile as unknown as {
    _triVertices: Float32Array | null;
    _triIndices: Uint16Array | Uint32Array | null;
    _trianglesIndexCount: number;
    _dieCutVertices: Float32Array;
    _dieCutVertexCount: number;
    prepare: (gl: WebGL2RenderingContext) => void;
  };
  assert.ok(tilePriv._triVertices && tilePriv._triVertices.length > 0);
  assert.ok(tilePriv._triIndices && tilePriv._triIndices.length > 0);
  assert.ok(tilePriv._dieCutVertices.length > 0);
  const origIdxCount = tilePriv._trianglesIndexCount;
  const origDcCount = tilePriv._dieCutVertexCount;

  const gl = {
    ARRAY_BUFFER: 0x8892,
    ELEMENT_ARRAY_BUFFER: 0x8893,
    STATIC_DRAW: 0x88e4,
    FLOAT: 0x1406,
    UNSIGNED_SHORT: 0x1403,
    UNSIGNED_INT: 0x1405,
    createBuffer: () => ({}),
    bindBuffer: () => {},
    bufferData: () => {},
    createVertexArray: () => ({}),
    bindVertexArray: () => {},
    enableVertexAttribArray: () => {},
    vertexAttribPointer: () => {},
    deleteVertexArray: () => {},
    deleteBuffer: () => {},
  } as unknown as WebGL2RenderingContext;

  tilePriv.prepare(gl);
  assert.equal(tilePriv._triVertices, null, '_triVertices must be released after GPU upload');
  assert.equal(tilePriv._triIndices, null, '_triIndices must be released after GPU upload');
  assert.equal(tilePriv._dieCutVertices.length, 0, '_dieCutVertices must be released after GPU upload');
  assert.equal(tilePriv._trianglesIndexCount, origIdxCount);
  assert.equal(tilePriv._dieCutVertexCount, origDcCount);

  // Simulate context loss + restore (dispose then re-prepare)
  tile.dispose();
  assert.equal(tilePriv._trianglesIndexCount, 0);
  tilePriv.prepare(gl);
  assert.equal(tilePriv._trianglesIndexCount, origIdxCount);
  assert.equal(tilePriv._dieCutVertexCount, origDcCount);
  assert.equal(tilePriv._triVertices, null);
  assert.equal(tilePriv._triIndices, null);
});

test('Jigsaw.releaseFullImage/restoreFullImage preserve dimensions and preview image', () => {
  const fakeImage = { width: 800, height: 600 } as HTMLCanvasElement;
  const jigsaw = Jigsaw.createNew('release-img.jpg', fakeImage, 2, 2, false, false, false);
  assert.equal(jigsaw.imageWidth, 800);
  assert.equal(jigsaw.imageHeight, 600);
  assert.equal(jigsaw.image, fakeImage);

  jigsaw.releaseFullImage();
  assert.equal(jigsaw.image, null);
  assert.equal(jigsaw.imageWidth, 800);
  assert.equal(jigsaw.imageHeight, 600);

  const restoredImg = { width: 800, height: 600 } as HTMLCanvasElement;
  jigsaw.restoreFullImage(restoredImg);
  assert.equal(jigsaw.image, restoredImg);
  assert.equal(jigsaw.getPreviewImage(), restoredImg);
});

test('JigsawRenderer.ensureTileAtlas packs all tiles into indexed shared buffers/VAOs and releases CPU geometry', () => {
  TilePathMethod.seedRandom(77);
  const fakeImage = { width: 200, height: 200 } as HTMLCanvasElement;
  const jigsaw = Jigsaw.createNew('atlas-test.jpg', fakeImage, 2, 2, false, false, false);
  const renderer = new JigsawRenderer(jigsaw);

  let buffersCreated = 0;
  let vaosCreated = 0;
  let buffersDeleted = 0;
  let vaosDeleted = 0;
  let boundVao: unknown = null;
  let uploadedTriVerts: Float32Array | null = null;
  let uploadedTriIndices: Uint16Array | Uint32Array | null = null;
  let uploadedWfIndices: Uint16Array | Uint32Array | null = null;
  let activeBufferTarget = 0;
  const eboBindsWhileTriVaoBound: unknown[] = [];
  let triVaoSentinel: unknown = null;

  const gl = {
    ARRAY_BUFFER: 0x8892,
    ELEMENT_ARRAY_BUFFER: 0x8893,
    STATIC_DRAW: 0x88e4,
    FLOAT: 0x1406,
    UNSIGNED_SHORT: 0x1403,
    UNSIGNED_INT: 0x1405,
    createBuffer: () => ({ id: ++buffersCreated }),
    bindBuffer: (target: number) => {
      activeBufferTarget = target;
      if (target === 0x8893 && triVaoSentinel !== null && boundVao === triVaoSentinel) {
        eboBindsWhileTriVaoBound.push(boundVao);
      }
    },
    bufferData: (target: number, data: ArrayBufferView) => {
      if (target === 0x8892 && !uploadedTriVerts && data instanceof Float32Array) {
        uploadedTriVerts = data;
      } else if (target === 0x8893 && (data instanceof Uint16Array || data instanceof Uint32Array)) {
        if (!uploadedTriIndices) uploadedTriIndices = data;
        else uploadedWfIndices = data;
      }
    },
    createVertexArray: () => {
      const vao = { id: ++vaosCreated };
      if (vaosCreated === 1) triVaoSentinel = vao;
      return vao;
    },
    bindVertexArray: (vao: unknown) => { boundVao = vao; },
    enableVertexAttribArray: () => {},
    vertexAttribPointer: () => {},
    deleteBuffer: () => { buffersDeleted++; },
    deleteVertexArray: () => { vaosDeleted++; },
  } as unknown as WebGL2RenderingContext;

  renderer.ensureTileAtlas(gl);
  assert.equal(buffersCreated, 4, 'expected 4 shared buffers (triVBO, triEBO, dieCutVBO, cutEdgeVBO)');
  assert.equal(vaosCreated, 3, 'expected 3 shared VAOs');
  assert.ok(activeBufferTarget > 0);

  assert.ok(uploadedTriVerts && uploadedTriIndices);
  const totalVerts = (uploadedTriVerts as Float32Array).length >>> 1;
  const triIdxs = uploadedTriIndices as Uint16Array | Uint32Array;
  assert.ok(totalVerts < triIdxs.length, 'indexed mesh should reuse shared vertices across triangles');
  for (let i = 0; i < triIdxs.length; i++) {
    assert.ok(triIdxs[i] < totalVerts, `index ${triIdxs[i]} out of bounds [0, ${totalVerts})`);
  }

  for (const tile of jigsaw.getAllTiles()) {
    const priv = tile as unknown as {
      _triVertices: Float32Array | null;
      _triIndices: Uint16Array | Uint32Array | null;
      _dieCutVertices: Float32Array;
      _trianglesIndexCount: number;
      _dieCutVertexCount: number;
      _cutEdgeVertexCount: number;
    };
    assert.equal(priv._triVertices, null);
    assert.equal(priv._triIndices, null);
    assert.equal(priv._dieCutVertices.length, 0);
    assert.ok(priv._trianglesIndexCount > 0);
    assert.ok(priv._dieCutVertexCount > 0);
    assert.ok(priv._cutEdgeVertexCount > 0);
  }

  // Disposing individual tiles must NOT delete the shared atlas buffers
  for (const tile of jigsaw.getAllTiles()) tile.dispose();
  assert.equal(buffersDeleted, 0);
  assert.equal(vaosDeleted, 0);

  // Lazy wireframe atlas must use a separate VAO/EBO and never mutate _atlasTriVao's EBO
  eboBindsWhileTriVaoBound.length = 0;
  (renderer as unknown as { ensureTileWireframeAtlas: (g: WebGL2RenderingContext) => void }).ensureTileWireframeAtlas(gl);
  assert.equal(buffersCreated, 5, 'expected 5th buffer for lazy wireframe EBO');
  assert.equal(vaosCreated, 4, 'expected 4th VAO for lazy wireframe VAO');
  assert.equal(eboBindsWhileTriVaoBound.length, 0, 'wireframe atlas must not rebind EBO while _atlasTriVao is bound');
  assert.ok(uploadedWfIndices);
  assert.equal((uploadedWfIndices as Uint16Array | Uint32Array).length, triIdxs.length * 2);

  // Disposing renderer frees all 5 shared buffers + 4 shared VAOs
  renderer.dispose();
  assert.equal(buffersDeleted, 5);
  assert.equal(vaosDeleted, 4);
});

test('Tile.hit returns accurate results before and after move and rotate with AABB quick-reject', () => {
  const fakeImage = { width: 400, height: 400 } as HTMLCanvasElement;
  const jigsaw = Jigsaw.createNew('hit-test.jpg', fakeImage, 2, 2, false, false, false);
  const tile = jigsaw.getAllTiles()[0];
  const group = tile.tileGroup;

  const getCenter = () => {
    const b = tile.calculateBounds();
    return { x: (b.xMin + b.xMax) * 0.5, y: (b.yMin + b.yMax) * 0.5 };
  };

  // Initial position
  const c0 = getCenter();
  assert.equal(tile.hit(c0), true);
  assert.equal(tile.hit({ x: c0.x + 1000, y: c0.y + 1000 }), false);

  // After move
  group.move(180, -90);
  const c1 = getCenter();
  assert.equal(tile.hit(c1), true);
  assert.equal(tile.hit(c0), false);

  // After rotate around center
  group.rotate(c1.x, c1.y, 45);
  const c2 = getCenter();
  assert.equal(tile.hit(c2), true);
  assert.equal(tile.hit({ x: c2.x - 500, y: c2.y - 500 }), false);
});


test('Loose piece placed on top of a boxed piece stays above the box in Z-order, hit-testing, and undo/redo', () => {
  TilePathMethod.seedRandom(19);
  const fakeImage = { width: 400, height: 400 } as HTMLCanvasElement;
  const jigsaw = Jigsaw.createNew('loose-over-box.jpg', fakeImage, 2, 2, true, false, false);

  const [g0, g1, g2] = jigsaw.tileGroups;
  assert.ok(g0 && g1 && g2);

  // Move g0 into Box 1
  assert.equal(jigsaw.moveToBox(g0, 1), true);
  const box1 = g0.box!;
  assert.ok(jigsaw.layers.indexOf(box1) > jigsaw.layers.indexOf(g1));

  // Align loose g1 so its center overlaps g0's center
  const b0 = g0.calculateBounds()!;
  const b1 = g1.calculateBounds()!;
  const overlapPos = { x: (b0.xMin + b0.xMax) * 0.5, y: (b0.yMin + b0.yMax) * 0.5 };
  const c1 = { x: (b1.xMin + b1.xMax) * 0.5, y: (b1.yMin + b1.yMax) * 0.5 };
  g1.move(overlapPos.x - c1.x, overlapPos.y - c1.y);
  assert.ok(g0.hit(overlapPos));
  assert.ok(g1.hit(overlapPos));

  // Before selecting g1, Box 1 is still above g1 -> hit returns g0
  assert.equal(jigsaw.hit(overlapPos)?.tileGroup, g0);

  // Select g1, then release it -> g1 must now be above Box 1 in Z-order and hit-testing
  // First move g1 slightly away to select it cleanly by hit, then drag back onto g0
  g1.move(500, 0);
  const awayPos = { x: overlapPos.x + 500, y: overlapPos.y };
  jigsaw.select(awayPos);
  assert.equal(jigsaw.selected, g1);
  jigsaw.moveSelectedTileGroup(-500, 0);
  jigsaw.releaseSelected();

  assert.ok(jigsaw.layers.indexOf(g1) > jigsaw.layers.indexOf(box1));
  assert.equal(jigsaw.hit(overlapPos)?.tileGroup, g1);

  // Middle-click / Shift+left-click toggles g1 (top), not g0 (underneath)
  jigsaw.toggleSelectionIfHit(overlapPos);
  assert.equal(g1.isSelected, true);
  assert.equal(g0.isSelected, false);

  // Multi-select both g0 (in Box 1) and g1 (above Box 1) -> select preserves g1 above Box 1
  g0.toggleSelection();
  jigsaw.select(overlapPos);
  assert.ok(jigsaw.layers.indexOf(g1) > jigsaw.layers.indexOf(box1));
  jigsaw.releaseSelected();
  jigsaw.unselectAll();

  // Undo/Redo preserves the interleaved Z-order (g1 above Box 1, g2 below Box 1)
  const history = new UndoHistory<JigsawStateSnapshot>();
  history.push(jigsaw.captureState());

  // Bringing Box 1 to front puts it back above g1
  jigsaw.bringBoxToFront(box1);
  assert.ok(jigsaw.layers.indexOf(box1) > jigsaw.layers.indexOf(g1));
  assert.equal(jigsaw.hit(overlapPos)?.tileGroup, g0);

  const restoredAbove = history.undo(jigsaw.captureState())!;
  jigsaw.restoreState(restoredAbove);
  const restoredBox1 = jigsaw.boxesOrdered[0];
  const restoredG1 = jigsaw.tileGroups.find((tg) => tg.tiles[0] === g1.tiles[0])!;
  const restoredG2 = jigsaw.tileGroups.find((tg) => tg.tiles[0] === g2.tiles[0])!;
  assert.ok(jigsaw.layers.indexOf(restoredG1) > jigsaw.layers.indexOf(restoredBox1));
  assert.ok(jigsaw.layers.indexOf(restoredG2) < jigsaw.layers.indexOf(restoredBox1));

  // sendToBack moves loose group to index 0 of layers
  jigsaw.sendToBack(restoredG1);
  assert.equal(jigsaw.layers[0], restoredG1);

  // Releasing a group from Box 1 puts it at the top of layers above Box 1
  const restoredG0 = restoredBox1.tileGroups[0];
  assert.equal(jigsaw.moveToBox(restoredG0, 0), true);
  assert.ok(jigsaw.layers.indexOf(restoredG0) > jigsaw.layers.indexOf(restoredBox1));

  // Moving a loose group into an empty box brings that box to the front of layers
  assert.equal(restoredBox1.tileGroups.length, 0);
  assert.equal(jigsaw.moveToBox(restoredG2, 1), true);
  assert.equal(jigsaw.layers[jigsaw.layers.length - 1], restoredBox1);
});

test('JigsawRenderer.drawStaticForeground renders loose groups and boxes in unified Z-order without splitting empty boxes', () => {
  TilePathMethod.seedRandom(23);
  const fakeImage = { width: 400, height: 400 } as HTMLCanvasElement;
  const jigsaw = Jigsaw.createNew('render-zorder.jpg', fakeImage, 2, 2, true, false, false);
  const [g0, g1, g2, g3] = jigsaw.tileGroups;
  assert.ok(g0 && g1 && g2 && g3);

  // Put g0 into Box 1, bring loose g1 above Box 1, leave g2 & g3 below Box 1
  assert.equal(jigsaw.moveToBox(g0, 1), true);
  const box1 = g0.box!;
  const b1 = g1.calculateBounds()!;
  jigsaw.select({ x: (b1.xMin + b1.xMax) * 0.5, y: (b1.yMin + b1.yMax) * 0.5 });
  jigsaw.releaseSelected();
  assert.ok(jigsaw.layers.indexOf(g1) > jigsaw.layers.indexOf(box1));
  assert.ok(jigsaw.layers.indexOf(g2) < jigsaw.layers.indexOf(box1));
  assert.ok(jigsaw.layers.indexOf(g3) < jigsaw.layers.indexOf(box1));

  const s = Settings.instance;
  const origContactShadows = s.contactShadows;
  const origDrawBorder = box1.drawBorder;
  const renderer = new JigsawRenderer(jigsaw);
  const events: string[] = [];

  const rAny = renderer as unknown as {
    getImageTexture: () => unknown;
    ensureTileAtlas: () => void;
    drawGroupsDepthBatched: (
      _ctx: unknown,
      groups: readonly TileGroup[],
      _lifted: ReadonlySet<TileGroup>,
      _tex: unknown,
      _cut: boolean,
      excludeBoxed: boolean
    ) => void;
  };
  rAny.getImageTexture = () => ({});
  rAny.ensureTileAtlas = () => {};
  rAny.drawGroupsDepthBatched = (_ctx, groups, _lifted, _tex, _cut, excludeBoxed) => {
    const names = groups.map((g) => (g === g0 ? 'g0' : g === g1 ? 'g1' : g === g2 ? 'g2' : g === g3 ? 'g3' : '?'));
    events.push(`${excludeBoxed ? 'loose' : 'box'}:[${names.join(',')}]`);
  };
  box1.drawBorder = () => {
    events.push('box1.drawBorder');
  };

  const fakeGl = {
    BLEND: 0x0be2,
    SRC_ALPHA: 0x0302,
    ONE_MINUS_SRC_ALPHA: 0x0303,
    ONE: 1,
    enable: () => {},
    blendFuncSeparate: () => {},
  } as unknown as WebGL2RenderingContext;
  const fakeContext = {
    gl: fakeGl,
    isVisible: () => true,
  };

  try {
    s.contactShadows = false;
    renderer.drawStaticForeground(fakeContext as never, false, new Set());
    assert.deepEqual(events, [
      'loose:[g2,g3]',
      'box1.drawBorder',
      'box:[g0]',
      'loose:[g1]',
    ]);
  } finally {
    s.contactShadows = origContactShadows;
    box1.drawBorder = origDrawBorder;
  }
});

test('Jigsaw.resetWithSamePieces preserves exact grid tile geometry, clears boxes/connections, and round-trips .jgw', () => {
  const fakeCanvas = { width: 400, height: 300 } as unknown as HTMLCanvasElement;
  const jigsaw = Jigsaw.createNew('replay-grid.jpg', fakeCanvas, 3, 2, true, false, false);
  const origTiles = jigsaw.getAllTiles();
  assert.equal(origTiles.length, 6);

  const origPaths = origTiles.map((t) => ({
    top: t.topPath.map((p) => ({ x: p.x, y: p.y })),
    right: t.rightPath.map((p) => ({ x: p.x, y: p.y })),
    bottom: t.bottomPath.map((p) => ({ x: p.x, y: p.y })),
    left: t.leftPath.map((p) => ({ x: p.x, y: p.y })),
    portion: { ...t.portion },
    destination: { ...t.destination },
  }));

  // Snap two tiles and move a third into box 2
  const t0 = origTiles.find((t) => !t.left && !t.top)!;
  const tRight = t0.right!;
  tRight.setMatrixFromPuzzleMatrix(t0.tileGroup.getPuzzleMatrix());
  tRight.tileGroup.invalidatePuzzleMatrix();
  assert.equal(tRight.tileGroup.checkMatch(jigsaw, false), true);
  assert.equal(jigsaw.getTileGroupsLeft(), 5);
  const tOther = origTiles.find((t) => t !== t0 && t !== tRight)!;
  assert.equal(jigsaw.moveToBox(tOther.tileGroup, 2), true);
  assert.equal(jigsaw.getBoxCounts()[1], 1);

  // Replay with exact same pieces (grid, no rotation, shuffle)
  jigsaw.resetWithSamePieces(true, false, true);
  assert.equal(jigsaw.totalTiles, 6);
  assert.equal(jigsaw.getTileGroupsLeft(), 6);
  assert.equal(jigsaw.getTileGroupsCount(), 6);
  assert.ok(jigsaw.getBoxCounts().every((c) => c === 0));

  const replayedTiles = jigsaw.getAllTiles();
  assert.equal(replayedTiles.length, 6);
  for (let i = 0; i < origTiles.length; i++) {
    const t = origTiles[i];
    assert.equal(t.topConnected, false);
    assert.equal(t.rightConnected, false);
    assert.equal(t.bottomConnected, false);
    assert.equal(t.leftConnected, false);
    assert.deepEqual(t.topPath, origPaths[i].top);
    assert.deepEqual(t.rightPath, origPaths[i].right);
    assert.deepEqual(t.bottomPath, origPaths[i].bottom);
    assert.deepEqual(t.leftPath, origPaths[i].left);
    assert.deepEqual(t.portion, origPaths[i].portion);
    assert.deepEqual(t.destination, origPaths[i].destination);
  }

  // Re-snapping works cleanly after reset
  tRight.setMatrixFromPuzzleMatrix(t0.tileGroup.getPuzzleMatrix());
  tRight.tileGroup.invalidatePuzzleMatrix();
  assert.equal(tRight.tileGroup.checkMatch(jigsaw, false), true);
  assert.equal(t0.tileGroup, tRight.tileGroup);
  const afterResnapGroups = jigsaw.getTileGroupsLeft();
  assert.ok(afterResnapGroups <= 5, `expected <= 5 groups after re-snap, got ${afterResnapGroups}`);

  const bytes = jigsaw.serialize();
  const { jigsaw: reloaded } = Jigsaw.deserialize('replay-grid.jgw', bytes.buffer as ArrayBuffer, fakeCanvas);
  assert.equal(reloaded.totalTiles, 6);
  assert.equal(reloaded.getTileGroupsLeft(), afterResnapGroups);
});

test('Jigsaw.resetWithSamePieces preserves exact Whimsy/shaped graph geometry, flags, and outline', () => {
  const prevMethod = TilePathMethod.current;
  const whimsyMethod = TilePathMethodWoodcut.instance().clone();
  whimsyMethod._whimsies = true;
  TilePathMethod.current = whimsyMethod;

  try {
    const shape = getPuzzleShapeById('circle')!;
    const outline = scaleNormalizedOutline(shape.points, 600, 600);
    const fakeCanvas = { width: 600, height: 600 } as unknown as HTMLCanvasElement;
    const jigsaw = Jigsaw.createNew('replay-whimsy.jpg', fakeCanvas, 6, 6, false, false, false, outline);
    const tiles = jigsaw.getAllTiles();
    assert.ok(tiles.length >= 10);

    const origSnapshot = tiles.map((t) => ({
      isWhimsy: t.isWhimsy,
      isWoodFinish: t.isWoodFinish,
      edgePaths: t.edges!.map((e) => e.path.map((p) => ({ x: p.x, y: p.y }))),
      portion: { ...t.portion },
    }));
    const origOutline = jigsaw.outline!.map((p) => ({ x: p.x, y: p.y }));

    // Snap one pair & put another in box 1
    const t0 = tiles.find((t) => t.getUnconnectedNeighbors().length > 0)!;
    const nb = t0.getUnconnectedNeighbors()[0];
    nb.setMatrixFromPuzzleMatrix(t0.tileGroup.getPuzzleMatrix());
    nb.tileGroup.invalidatePuzzleMatrix();
    assert.equal(nb.tileGroup.checkMatch(jigsaw, false), true);
    const boxTile = tiles.find((t) => t.tileGroup !== t0.tileGroup)!;
    jigsaw.moveToBox(boxTile.tileGroup, 1);

    // Replay with exact same pieces
    jigsaw.resetWithSamePieces(true, true, true);
    assert.equal(jigsaw.totalTiles, tiles.length);
    assert.equal(jigsaw.getTileGroupsLeft(), tiles.length);
    assert.ok(jigsaw.getBoxCounts().every((c) => c === 0));
    assert.deepEqual(jigsaw.outline, origOutline);

    for (let i = 0; i < tiles.length; i++) {
      const t = tiles[i];
      assert.equal(t.isWhimsy, origSnapshot[i].isWhimsy);
      assert.equal(t.isWoodFinish, origSnapshot[i].isWoodFinish);
      assert.deepEqual(t.portion, origSnapshot[i].portion);
      assert.equal(t.edges!.length, origSnapshot[i].edgePaths.length);
      for (let j = 0; j < t.edges!.length; j++) {
        assert.equal(t.edges![j].connected, false);
        assert.deepEqual(t.edges![j].path, origSnapshot[i].edgePaths[j]);
      }
    }

    const bytes = jigsaw.serialize();
    const { jigsaw: reloaded } = Jigsaw.deserialize('replay-whimsy.jgw', bytes.buffer as ArrayBuffer, fakeCanvas);
    assert.equal(reloaded.totalTiles, tiles.length);
    assert.equal(reloaded.getTileGroupsLeft(), tiles.length);
    assert.deepEqual(reloaded.outline, origOutline);
  } finally {
    TilePathMethod.current = prevMethod;
  }
});

test('createTaskYielder yields once its time budget expires', async () => {
  const yielder = createTaskYielder(0);
  const yielded = await yielder.maybeYield();
  assert.equal(yielded, true);

  const generousYielder = createTaskYielder(60_000);
  const yieldedImmediately = await generousYielder.maybeYield();
  assert.equal(yieldedImmediately, false);
});

test('Jigsaw.createNewAsync and Jigsaw.deserializeAsync match sync behavior and report monotonic progress', async () => {
  const fakeCanvas = { width: 800, height: 600 } as unknown as HTMLCanvasElement;
  const createEvents: Array<{ done: number; total: number }> = [];
  const created = await Jigsaw.createNewAsync(
    'async-grid.jpg',
    fakeCanvas,
    8,
    6,
    true,
    false,
    false,
    null,
    (done, total) => createEvents.push({ done, total })
  );

  assert.equal(created.totalTiles, 48);
  assert.equal(created.getTileGroupsLeft(), 48);
  assert.ok(createEvents.length >= 2);
  assert.equal(createEvents[0].done, 0);
  assert.equal(createEvents[0].total, 48);
  assert.equal(createEvents[createEvents.length - 1].done, 48);
  assert.equal(createEvents[createEvents.length - 1].total, 48);
  for (let i = 1; i < createEvents.length; i++) {
    assert.ok(createEvents[i].done >= createEvents[i - 1].done, 'createNewAsync progress must be monotonic');
  }

  // Move one tile to box 2 so box state is also verified
  const firstTile = created.getAllTiles()[0];
  created.moveToBox(firstTile.tileGroup, 2);

  const bytes = created.serialize();
  const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const syncResult = Jigsaw.deserialize('async-grid.jgw', buf, fakeCanvas);

  const deserEvents: Array<{ done: number; total: number }> = [];
  const asyncResult = await Jigsaw.deserializeAsync(
    'async-grid.jgw',
    buf,
    fakeCanvas,
    (done, total) => deserEvents.push({ done, total })
  );

  assert.equal(asyncResult.expectedPictureName, syncResult.expectedPictureName);
  assert.equal(asyncResult.jigsaw.totalTiles, syncResult.jigsaw.totalTiles);
  assert.equal(asyncResult.jigsaw.getTileGroupsLeft(), syncResult.jigsaw.getTileGroupsLeft());
  assert.deepEqual(asyncResult.jigsaw.getBoxCounts(), syncResult.jigsaw.getBoxCounts());
  assert.ok(deserEvents.length >= 2);
  assert.equal(deserEvents[0].done, 0);
  assert.equal(deserEvents[deserEvents.length - 1].done, 48);
  assert.equal(deserEvents[deserEvents.length - 1].total, 48);
  for (let i = 1; i < deserEvents.length; i++) {
    assert.ok(deserEvents[i].done >= deserEvents[i - 1].done, 'deserializeAsync progress must be monotonic');
  }
});

test('Jigsaw.createNewAsync and Jigsaw.deserializeAsync handle whimsy/outline graph puzzles cleanly', async () => {
  const prevMethod = TilePathMethod.current;
  try {
    const wood = new TilePathMethodWoodcut();
    wood._whimsies = true;
    TilePathMethod.current = wood;
    const fakeCanvas = { width: 600, height: 600 } as unknown as HTMLCanvasElement;
    const heart = getPuzzleShapeById('heart')!;
    const outline = scaleNormalizedOutline(heart.points!, 600, 600);

    const createEvents: Array<{ done: number; total: number }> = [];
    const jigsaw = await Jigsaw.createNewAsync(
      'async-whimsy.jpg',
      fakeCanvas,
      5,
      5,
      true,
      false,
      false,
      outline,
      (done, total) => createEvents.push({ done, total })
    );
    assert.ok(jigsaw.totalTiles > 0);
    assert.ok(jigsaw.outline && jigsaw.outline.length >= 3);
    assert.ok(createEvents.length >= 2);
    assert.equal(createEvents[createEvents.length - 1].done, jigsaw.totalTiles);

    const bytes = jigsaw.serialize();
    const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    const deserEvents: Array<{ done: number; total: number }> = [];
    const { jigsaw: reloaded } = await Jigsaw.deserializeAsync(
      'async-whimsy.jgw',
      buf,
      fakeCanvas,
      (done, total) => deserEvents.push({ done, total })
    );

    assert.equal(reloaded.totalTiles, jigsaw.totalTiles);
    assert.equal(reloaded.getTileGroupsLeft(), jigsaw.getTileGroupsLeft());
    assert.deepEqual(reloaded.outline, jigsaw.outline);
    assert.ok(deserEvents.length >= 2);
    assert.equal(deserEvents[deserEvents.length - 1].done, jigsaw.totalTiles);
  } finally {
    TilePathMethod.current = prevMethod;
  }
});
