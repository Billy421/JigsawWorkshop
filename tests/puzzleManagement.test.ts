import test from 'node:test';
import assert from 'node:assert/strict';
import { BinaryWriter } from '../src/core/BinaryIO';
import { Bounds } from '../src/core/Bounds';
import { Box } from '../src/core/Box';
import { Jigsaw } from '../src/core/Jigsaw';
import { DEFAULT_BOX_COLORS } from '../src/core/Settings';
import type { TileGroup } from '../src/core/TileGroup';
import { isLightColor } from '../src/core/types';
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
    [1, 0, 0, 1, 12.5, -4.25]
  );

  assert.equal(downloadName, 'Alpen Panorama.jgwz');

  const imported = await importPuzzleBundle(bytes);
  assert.equal(imported.manifest.formatVersion, 1);
  assert.equal(imported.manifest.title, 'Alpen Panorama');
  assert.equal(imported.manifest.nx, 20);
  assert.equal(imported.manifest.ny, 15);
  assert.equal(imported.manifest.attribution?.license, 'CC BY-SA 4.0');
  assert.deepEqual(imported.manifest.viewMatrix, [1, 0, 0, 1, 12.5, -4.25]);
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
  const group = {
    box: null as Box | null,
    tiles: [{}],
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

test('Harmonious box color defaults and contrast helper', () => {
  assert.equal(DEFAULT_BOX_COLORS.length, 9);
  assert.equal(isLightColor(DEFAULT_BOX_COLORS[0]), false); // Cobalt blue -> white text
  assert.equal(isLightColor(DEFAULT_BOX_COLORS[3]), true);  // Amber gold -> dark text
  assert.equal(isLightColor(DEFAULT_BOX_COLORS[8]), true);  // Pearl gray -> dark text
});
