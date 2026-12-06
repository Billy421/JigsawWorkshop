import test from 'node:test';
import assert from 'node:assert/strict';
import { createZip, crc32, parseZip } from '../src/storage/SimpleZip';
import { exportPuzzleBundle, importPuzzleBundle } from '../src/storage/PuzzleBundle';
import {
  calculateProgress,
  computeSha256,
  estimateRecommendedPieces,
  sanitizeFileName,
} from '../src/storage/ImageUtils';
import { evaluateImageSuitability, matchesOrientation } from '../src/images/ImageSource';
import { isFreeLicense, stripHtmlTags, buildWikimediaSearchParams, shuffleArray } from '../src/images/WikimediaSource';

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

test('Wikimedia search params randomize browsing and shuffleArray preserves elements', () => {
  // Empty query defaults to random with cache-busting requestid
  const p1 = buildWikimediaSearchParams({ query: '' });
  const p2 = buildWikimediaSearchParams({ query: '' });
  assert.equal(p1.get('gsrsort'), 'random');
  assert.ok(p1.get('requestid'));
  assert.notEqual(p1.get('requestid'), p2.get('requestid'));

  // Explicit requestId is respected
  const pExplicit = buildWikimediaSearchParams({ query: '   ' }, 'req-123');
  assert.equal(pExplicit.get('gsrsort'), 'random');
  assert.equal(pExplicit.get('requestid'), 'req-123');

  // Non-empty query defaults to relevance (no gsrsort / requestid)
  const pText = buildWikimediaSearchParams({ query: 'alps' });
  assert.equal(pText.get('gsrsort'), null);
  assert.equal(pText.get('requestid'), null);

  // Explicit sort: 'random' with non-empty query sets gsrsort and requestid
  const pTextRandom = buildWikimediaSearchParams({ query: 'alps', sort: 'random' }, 'req-456');
  assert.equal(pTextRandom.get('gsrsort'), 'random');
  assert.equal(pTextRandom.get('requestid'), 'req-456');

  // Explicit sort: 'relevance' with empty query omits gsrsort and requestid
  const pEmptyRel = buildWikimediaSearchParams({ query: '', sort: 'relevance' });
  assert.equal(pEmptyRel.get('gsrsort'), null);
  assert.equal(pEmptyRel.get('requestid'), null);

  // shuffleArray preserves all elements and shuffles deterministically with a seeded RNG
  let seed = 42;
  const rng = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  const input = [1, 2, 3, 4, 5, 6, 7, 8];
  const shuffled = shuffleArray([...input], rng);
  assert.equal(shuffled.length, input.length);
  assert.deepEqual([...shuffled].sort((a, b) => a - b), input);
  assert.notDeepEqual(shuffled, input);
});
