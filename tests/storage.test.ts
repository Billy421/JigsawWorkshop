import test from 'node:test';
import assert from 'node:assert/strict';
import { getLocale, setLocale } from '../src/i18n';
import { createZip, crc32, parseZip } from '../src/storage/SimpleZip';
import { exportPuzzleBundle, importPuzzleBundle, isSafeHttpUrl } from '../src/storage/PuzzleBundle';
import { AutoSaveController, type AutoSaveUI } from '../src/app/AutoSaveController';
import type { PuzzleRepository } from '../src/storage/PuzzleRepository';
import type { StoredPuzzleMeta, StoredPuzzleState } from '../src/storage/types';
import type { Jigsaw } from '../src/core/Jigsaw';
import { Settings } from '../src/core/Settings';
import {
  calculateProgress,
  computeSha256,
  estimateRecommendedPieces,
  formatRelativeTime,
  sanitizeFileName,
} from '../src/storage/ImageUtils';
import { evaluateImageSuitability, fetchBlobWithProgress, matchesMinPieces, matchesOrientation } from '../src/images/ImageSource';
import { isFreeLicense, stripHtmlTags, buildWikimediaSearchParams, shuffleArray, WikimediaSource } from '../src/images/WikimediaSource';
import { buildNasaSearchParams } from '../src/images/NasaSource';
import { getApiKey, hasApiKey, setApiKey } from '../src/images/ApiKeyStore';
import { buildPexelsSearchRequest, parsePexelsResponse, PexelsSource } from '../src/images/PexelsSource';
import {
  buildPixabaySearchParams,
  extractPixabayIdFromFileName,
  findPixabayAttributionForFileName,
  parsePixabayResponse,
  PixabaySource,
} from '../src/images/PixabaySource';
import { buildSmkSearchParams } from '../src/images/SmkMuseumSource';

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
  assert.equal(estimateRecommendedPieces(15000, 15000, 150), 10000);
  assert.equal(estimateRecommendedPieces(30000, 30000, 150), 10000);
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

  // matchesMinPieces aligns with goodPieceResolution (150 px/piece)
  assert.equal(matchesMinPieces(2400, 1600, 0), true);
  assert.equal(matchesMinPieces(2400, 1600, 150), true); // 16 * 10 = 160
  assert.equal(matchesMinPieces(2400, 1600, 300), false);
  assert.equal(matchesMinPieces(0, 0, 0), true);
  assert.equal(matchesMinPieces(0, 0, 150), false);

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

test('SMK and NASA / Weltraum search params build valid public domain queries', () => {
  const smkPaintings = buildSmkSearchParams({ query: '', featuredOnly: true }, 5, 25);
  assert.equal(smkPaintings.get('keys'), '*');
  assert.equal(smkPaintings.get('filters'), '[public_domain:true],[has_image:true],[object_names:maleri]');
  assert.equal(smkPaintings.get('offset'), '5');
  assert.equal(smkPaintings.get('rows'), '25');

  const smkAll = buildSmkSearchParams({ query: 'landscape', featuredOnly: false });
  assert.equal(smkAll.get('keys'), 'landscape');
  assert.equal(smkAll.get('filters'), '[public_domain:true],[has_image:true]');

  // Empty query + featuredOnly: true -> Featured NASA pictures, random sort
  const nasaFeatured = buildNasaSearchParams({ query: '', featuredOnly: true }, 'nasa-req-1');
  const featuredSearch = nasaFeatured.get('gsrsearch') ?? '';
  assert.ok(featuredSearch.includes('NASA'));
  assert.ok(featuredSearch.includes('incategory:"Featured pictures on Wikimedia Commons"'));
  assert.ok(featuredSearch.includes('filetype:bitmap'));
  assert.equal(nasaFeatured.get('gsrsort'), 'random');
  assert.equal(nasaFeatured.get('requestid'), 'nasa-req-1');

  // Empty query + featuredOnly: false -> Broad NASA space query without Featured category, random sort
  const nasaBrowse = buildNasaSearchParams({ query: '', featuredOnly: false }, 'nasa-req-2');
  const browseSearch = nasaBrowse.get('gsrsearch') ?? '';
  assert.ok(browseSearch.includes('NASA (Hubble OR Webb'));
  assert.ok(!browseSearch.includes('incategory:"Featured pictures on Wikimedia Commons"'));
  assert.equal(nasaBrowse.get('gsrsort'), 'random');
  assert.equal(nasaBrowse.get('requestid'), 'nasa-req-2');

  // Non-empty query defaults to relevance
  const nasaQuery = buildNasaSearchParams({ query: 'saturn', featuredOnly: false });
  assert.ok((nasaQuery.get('gsrsearch') ?? '').includes('NASA saturn'));
  assert.equal(nasaQuery.get('gsrsort'), null);
  assert.equal(nasaQuery.get('requestid'), null);

  // Explicit sort: 'random' with query sets gsrsort=random and requestid
  const nasaQueryRandom = buildNasaSearchParams(
    { query: 'saturn', featuredOnly: false, sort: 'random' },
    'nasa-req-3'
  );
  assert.equal(nasaQueryRandom.get('gsrsort'), 'random');
  assert.equal(nasaQueryRandom.get('requestid'), 'nasa-req-3');
});

test('ApiKeyStore stores, trims, and clears provider keys', () => {
  const origPexels = getApiKey('pexels');
  const origPixabay = getApiKey('pixabay');
  try {
    setApiKey('pexels', '');
    assert.equal(hasApiKey('pexels'), false);
    assert.equal(getApiKey('pexels'), '');

    setApiKey('pexels', '  pk-test-123  ');
    assert.equal(hasApiKey('pexels'), true);
    assert.equal(getApiKey('pexels'), 'pk-test-123');

    setApiKey('pixabay', 'pb-key-456');
    assert.equal(hasApiKey('pixabay'), true);
    assert.equal(getApiKey('pixabay'), 'pb-key-456');

    setApiKey('pexels', '   ');
    assert.equal(hasApiKey('pexels'), false);
    assert.equal(getApiKey('pixabay'), 'pb-key-456');
  } finally {
    setApiKey('pexels', origPexels);
    setApiKey('pixabay', origPixabay);
  }
});

test('Pexels and Pixabay search params and response parsing', () => {
  // Pexels curated vs search
  const curated = buildPexelsSearchRequest({ query: '', limit: 20 }, () => 0.2);
  assert.ok(curated.url.startsWith('https://api.pexels.com/v1/curated?'));
  assert.equal(curated.page, 3);

  const pexelsSearch = buildPexelsSearchRequest({
    query: 'mountains',
    orientation: 'landscape',
    sort: 'relevance',
    limit: 24,
  });
  assert.ok(pexelsSearch.url.startsWith('https://api.pexels.com/v1/search?'));
  assert.ok(pexelsSearch.url.includes('query=mountains'));
  assert.ok(pexelsSearch.url.includes('orientation=landscape'));
  assert.equal(pexelsSearch.page, 1);

  const pexelsParsed = parsePexelsResponse(
    {
      photos: [
        {
          id: 101,
          width: 4500,
          height: 3000,
          url: 'https://www.pexels.com/photo/101/',
          photographer: 'Jane Doe',
          photographer_url: 'https://www.pexels.com/@jane',
          alt: 'Alpine lake',
          src: {
            original: 'https://images.pexels.com/photos/101/pexels-photo-101.jpeg',
            medium: 'https://images.pexels.com/photos/101/pexels-photo-101.jpeg?w=350',
          },
        },
        {
          id: 102,
          width: 1200,
          height: 800,
          url: 'https://www.pexels.com/photo/102/',
          photographer: 'John',
          src: { original: 'https://images.pexels.com/photos/102/pexels-photo-102.jpeg' },
        },
      ],
    },
    { query: 'lake', minPieces: 300 }
  );
  assert.equal(pexelsParsed.length, 1);
  assert.equal(pexelsParsed[0].id, 'pexels-101');
  assert.equal(pexelsParsed[0].attribution.provider, 'pexels');
  assert.equal(pexelsParsed[0].attribution.author, 'Jane Doe');
  assert.equal(pexelsParsed[0].attribution.authorUrl, 'https://www.pexels.com/@jane');
  assert.equal(pexelsParsed[0].attribution.license, 'Pexels-Lizenz (Frei)');

  // Pixabay params & response parsing
  const pbParams = buildPixabaySearchParams(
    { query: 'flowers', featuredOnly: true, orientation: 'portrait', sort: 'relevance' },
    'test-key'
  );
  assert.equal(pbParams.params.get('key'), 'test-key');
  assert.equal(pbParams.params.get('editors_choice'), 'true');
  assert.equal(pbParams.params.get('orientation'), 'vertical');

  const pbParsed = parsePixabayResponse(
    {
      hits: [
        {
          id: 20101,
          pageURL: 'https://pixabay.com/photos/20101/',
          tags: 'sunset, ocean',
          previewURL: 'https://cdn.pixabay.com/photo/2020/01/01/preview-20101.jpg',
          webformatURL: 'https://pixabay.com/get/web-20101.jpg',
          largeImageURL: 'https://pixabay.com/get/large-20101.jpg',
          imageWidth: 4000,
          imageHeight: 2000,
          user_id: 77,
          user: 'MaxUser',
        },
        {
          id: 20202,
          pageURL: 'https://pixabay.com/photos/20202/',
          tags: 'fullres',
          previewURL: 'https://cdn.pixabay.com/photo/2020/01/01/preview-20202.jpg',
          webformatURL: '',
          largeImageURL: 'https://pixabay.com/get/large-20202.jpg',
          imageURL: 'https://pixabay.com/get/orig-20202.jpg',
          imageWidth: 4500,
          imageHeight: 3000,
          user_id: 88,
          user: 'ProUser',
        },
      ],
    },
    { query: 'ocean', minPieces: 300 }
  );
  assert.equal(pbParsed.length, 2);
  // 20101 has no imageURL -> filters by original 4000x2000 (passes minPieces=300), downloadWidth=1280
  const item201 = pbParsed.find((i) => i.id === 'pixabay-20101')!;
  assert.equal(item201.width, 4000);
  assert.equal(item201.height, 2000);
  assert.equal(item201.downloadWidth, 1280);
  assert.equal(item201.downloadHeight, 640);
  assert.equal(item201.thumbUrl, 'https://pixabay.com/get/web-20101.jpg');
  assert.deepEqual(item201.thumbFallbackUrls, [
    'https://cdn.pixabay.com/photo/2020/01/01/preview-20101.jpg',
    'https://pixabay.com/get/large-20101.jpg',
  ]);
  assert.equal(item201.attribution.originalWidth, 4000);
  assert.equal(item201.attribution.originalHeight, 2000);
  assert.equal(item201.attribution.license, 'Pixabay-Lizenz (Frei)');
  assert.equal(item201.attribution.authorUrl, 'https://pixabay.com/users/MaxUser-77/');
  // 20202 has imageURL and empty webformatURL -> thumbUrl falls back to previewURL, fallback is imageURL
  const item202 = pbParsed.find((i) => i.id === 'pixabay-20202')!;
  assert.equal(item202.width, 4500);
  assert.equal(item202.height, 3000);
  assert.equal(item202.downloadWidth, undefined);
  assert.equal(item202.thumbUrl, 'https://cdn.pixabay.com/photo/2020/01/01/preview-20202.jpg');
  assert.deepEqual(item202.thumbFallbackUrls, ['https://pixabay.com/get/orig-20202.jpg']);

  // Pixabay filename ID extraction and attribution lookup
  assert.equal(extractPixabayIdFromFileName('colorful-2468874.jpg'), '2468874');
  assert.equal(extractPixabayIdFromFileName('colorful-painting-2468874_1920.jpg'), '2468874');
  assert.equal(extractPixabayIdFromFileName('colorful-2468874 (1).jpg'), '2468874');
  assert.equal(extractPixabayIdFromFileName('vacation.jpg'), null);

  const matchedAttr = findPixabayAttributionForFileName('sunset-20101.jpg');
  assert.ok(matchedAttr);
  assert.equal(matchedAttr.provider, 'pixabay');
  assert.equal(matchedAttr.title, 'sunset, ocean');
  assert.equal(matchedAttr.author, 'MaxUser');
  assert.equal(matchedAttr.sourceUrl, 'https://pixabay.com/photos/20101/');
});

function createStubAutoSaveUI(): AutoSaveUI & { classes: Set<string>; label: string } {
  const classes = new Set<string>();
  return {
    classes,
    get label() { return this.autosaveStatusLabel.textContent ?? ''; },
    autosaveSegment: {
      classList: {
        add: (...tokens: string[]) => tokens.forEach((t) => classes.add(t)),
        remove: (...tokens: string[]) => tokens.forEach((t) => classes.delete(t)),
        toggle: (token: string, force?: boolean) => {
          const next = force ?? !classes.has(token);
          if (next) classes.add(token);
          else classes.delete(token);
          return next;
        },
      },
    },
    btnAutosaveToggle: {
      addEventListener: () => {},
      setAttribute: () => {},
      title: '',
    },
    btnAutosaveSave: {
      addEventListener: () => {},
      disabled: false,
      title: '',
    },
    autosaveStatusLabel: { textContent: '' },
  };
}

function makeFakeMeta(id: string, title: string): StoredPuzzleMeta {
  return {
    id,
    title,
    jgwFileName: `${title}.jgw`,
    imageId: `img-${id}`,
    nx: 2,
    ny: 2,
    totalTiles: 4,
    groupsLeft: 4,
    progress: 0,
    createdAt: 1000,
    updatedAt: 1000,
  };
}

function makeFakeJigsaw(groupsLeft = 4): Jigsaw {
  return {
    totalTiles: 4,
    getTileGroupsLeft: () => groupsLeft,
    serialize: () => new Uint8Array([1, 2, 3, 4]),
  } as unknown as Jigsaw;
}

test('AutoSaveController prevents cross-puzzle metadata corruption and serializes manual saves', async () => {
  const origAutoSave = Settings.instance.autoSaveEnabled;
  try {
    Settings.instance.autoSaveEnabled = true;

    const savedIds: string[] = [];
    let releaseFirstSave!: () => void;
    let firstSaveStarted!: () => void;
    const firstStartedPromise = new Promise<void>((resolve) => { firstSaveStarted = resolve; });
    let callCount = 0;

    const repo = {
      savePuzzle: async (meta: StoredPuzzleMeta, _state: StoredPuzzleState) => {
        callCount++;
        savedIds.push(meta.id);
        if (callCount === 1) {
          firstSaveStarted();
          await new Promise<void>((resolve) => { releaseFirstSave = resolve; });
        }
      },
    } as unknown as PuzzleRepository;

    let currentId: string | null = 'A';
    let currentMeta: StoredPuzzleMeta | null = makeFakeMeta('A', 'Puzzle A');
    let currentJigsaw: Jigsaw | null = makeFakeJigsaw(4);
    const ui = createStubAutoSaveUI();

    const controller = new AutoSaveController(
      repo,
      {
        getJigsaw: () => currentJigsaw,
        getCurrentPuzzleId: () => currentId,
        getCurrentPuzzleMeta: () => currentMeta,
        setCurrentPuzzleMeta: (m) => { currentMeta = m; },
        getViewMatrixTuple: () => [1, 0, 0, 1, 0, 0],
        getCurrentBackgroundConfig: () => ({ preset: 'felt-green' }),
        isPointerActive: () => false,
      },
      ui
    );

    // Start in-flight flush for Puzzle A
    controller.markDirty(true);
    await firstStartedPromise;
    assert.equal(controller.saving, true);

    // Switch host to Puzzle B while Puzzle A's save is still in flight
    currentId = 'B';
    currentMeta = makeFakeMeta('B', 'Puzzle B');
    currentJigsaw = makeFakeJigsaw(4);

    // Complete A's flush; it must NOT overwrite B's metadata!
    releaseFirstSave();
    await controller.flush();
    assert.equal(currentMeta.id, 'B');
    assert.equal(currentMeta.title, 'Puzzle B');

    // Test manual save queued while an auto-save is in-flight
    callCount = 0;
    savedIds.length = 0;
    const secondStartedPromise = new Promise<void>((resolve) => { firstSaveStarted = resolve; });
    controller.markDirty(true);
    await secondStartedPromise;
    const manualPromise = controller.saveManual();
    releaseFirstSave();
    await manualPromise;
    assert.deepEqual(savedIds, ['B', 'B'], 'queued manual save must run after in-flight save finishes');
    assert.equal(controller.saving, false);
    assert.equal(controller.dirty, false);
  } finally {
    Settings.instance.autoSaveEnabled = origAutoSave;
  }
});

test('AutoSaveController clears isSaving before resetting UI on save failure', async () => {
  const origAutoSave = Settings.instance.autoSaveEnabled;
  try {
    Settings.instance.autoSaveEnabled = false;
    const repo = {
      savePuzzle: async () => { throw new Error('QuotaExceededError'); },
    } as unknown as PuzzleRepository;
    const meta = makeFakeMeta('err-1', 'Fail');
    const fakeJigsaw = makeFakeJigsaw(4);
    const ui = createStubAutoSaveUI();
    const controller = new AutoSaveController(
      repo,
      {
        getJigsaw: () => fakeJigsaw,
        getCurrentPuzzleId: () => meta.id,
        getCurrentPuzzleMeta: () => meta,
        setCurrentPuzzleMeta: () => {},
        getViewMatrixTuple: () => [1, 0, 0, 1, 0, 0],
        getCurrentBackgroundConfig: () => ({ preset: 'felt-green' }),
        isPointerActive: () => false,
      },
      ui
    );

    controller.markDirty();
    await controller.saveManual();
    assert.equal(controller.saving, false);
    assert.equal(controller.dirty, true);
    assert.equal(ui.classes.has('is-dirty'), true);
    assert.equal(ui.classes.has('is-saving'), false);
    assert.equal(ui.btnAutosaveSave.disabled, false);
  } finally {
    Settings.instance.autoSaveEnabled = origAutoSave;
  }
});

test('SimpleZip supports DEFLATE, rejects ZIP bombs, path traversal, and truncated payloads', async () => {
  // Build a minimal DEFLATE (method=8) ZIP archive using Web CompressionStream
  const payload = new TextEncoder().encode('DEFLATE test payload '.repeat(50));
  const compStream = new Blob([payload]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  const compressed = new Uint8Array(await new Response(compStream).arrayBuffer());
  const nameBytes = new TextEncoder().encode('test.txt');
  const crc = crc32(payload);

  const localHeader = new Uint8Array(30 + nameBytes.length);
  const lv = new DataView(localHeader.buffer);
  lv.setUint32(0, 0x04034b50, true);
  lv.setUint16(4, 20, true);
  lv.setUint16(6, 0x0800, true);
  lv.setUint16(8, 8, true); // DEFLATE
  lv.setUint32(14, crc, true);
  lv.setUint32(18, compressed.length, true);
  lv.setUint32(22, payload.length, true);
  lv.setUint16(26, nameBytes.length, true);
  localHeader.set(nameBytes, 30);

  const centralOffset = localHeader.length + compressed.length;
  const centralHeader = new Uint8Array(46 + nameBytes.length);
  const cv = new DataView(centralHeader.buffer);
  cv.setUint32(0, 0x02014b50, true);
  cv.setUint16(4, 20, true);
  cv.setUint16(6, 20, true);
  cv.setUint16(8, 0x0800, true);
  cv.setUint16(10, 8, true);
  cv.setUint32(16, crc, true);
  cv.setUint32(20, compressed.length, true);
  cv.setUint32(24, payload.length, true);
  cv.setUint16(28, nameBytes.length, true);
  cv.setUint32(42, 0, true);
  centralHeader.set(nameBytes, 46);

  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, 1, true);
  ev.setUint16(10, 1, true);
  ev.setUint32(12, centralHeader.length, true);
  ev.setUint32(16, centralOffset, true);

  const deflateZip = new Uint8Array(localHeader.length + compressed.length + centralHeader.length + eocd.length);
  deflateZip.set(localHeader, 0);
  deflateZip.set(compressed, localHeader.length);
  deflateZip.set(centralHeader, centralOffset);
  deflateZip.set(eocd, centralOffset + centralHeader.length);

  const parsed = await parseZip(deflateZip);
  assert.deepEqual(parsed.get('test.txt'), payload);

  // Exceeding maxEntrySize must reject
  await assert.rejects(() => parseZip(deflateZip, { maxEntrySize: 100 }));

  // Path traversal entry must reject
  const badZip = createZip([{ name: '../evil.txt', data: new Uint8Array([1, 2, 3]) }]);
  await assert.rejects(() => parseZip(badZip));

  // Truncated/short buffer must reject
  await assert.rejects(() => parseZip(new Uint8Array(10)));
});

test('PuzzleBundle validates manifest, sanitizes unsafe URLs, skips __MACOSX, and handles .bmp', async () => {
  assert.equal(isSafeHttpUrl('https://example.org/photo'), true);
  assert.equal(isSafeHttpUrl('http://example.org/photo'), true);
  assert.equal(isSafeHttpUrl('javascript:alert(1)'), false);
  assert.equal(isSafeHttpUrl('data:text/html,<script>'), false);
  assert.equal(isSafeHttpUrl(''), false);

  // Malformed manifest (null) must reject
  const nullManifestZip = createZip([
    { name: 'manifest.json', data: new TextEncoder().encode('null') },
    { name: 'puzzle.jgw', data: new Uint8Array([1, 2, 3]) },
    { name: 'image.jpg', data: new Uint8Array([0xff, 0xd8]) },
  ]);
  await assert.rejects(() => importPuzzleBundle(nullManifestZip));

  // Wrong formatVersion must reject
  const badVerZip = createZip([
    {
      name: 'manifest.json',
      data: new TextEncoder().encode(JSON.stringify({ formatVersion: 99, title: 'X', nx: 2, ny: 2, groupsLeft: 4 })),
    },
    { name: 'puzzle.jgw', data: new Uint8Array([1, 2, 3]) },
    { name: 'image.jpg', data: new Uint8Array([0xff, 0xd8]) },
  ]);
  await assert.rejects(() => importPuzzleBundle(badVerZip));

  // Unsafe attribution URLs are stripped, __MACOSX stub is skipped, and .bmp MIME is detected
  const bmpBytes = new Uint8Array([0x42, 0x4d, 0x01, 0x02]);
  const bundleZip = createZip([
    {
      name: 'manifest.json',
      data: new TextEncoder().encode(
        JSON.stringify({
          formatVersion: 1,
          title: 'Safe Bundle',
          imageMimeType: 'text/html',
          nx: 2,
          ny: 2,
          groupsLeft: 4,
          attribution: {
            provider: 'wikimedia',
            author: 'Alice',
            sourceUrl: 'javascript:alert(1)',
            authorUrl: 'https://commons.wikimedia.org/wiki/User:Alice',
          },
        })
      ),
    },
    { name: 'puzzle.jgw', data: new Uint8Array([1, 2, 3, 4]) },
    { name: '__MACOSX/._image.jpg', data: new Uint8Array([0, 0]) },
    { name: 'image.bmp', data: bmpBytes },
  ]);
  const imported = await importPuzzleBundle(bundleZip);
  assert.equal(imported.manifest.attribution?.sourceUrl, undefined);
  assert.equal(imported.manifest.attribution?.authorUrl, 'https://commons.wikimedia.org/wiki/User:Alice');
  assert.equal(imported.manifest.imageMimeType, 'image/bmp');
  assert.deepEqual(new Uint8Array(await imported.imageBlob.arrayBuffer()), bmpBytes);
});

test('ImageSource fetch paths validate content-type, byte limits, API errors, pagination, and key changes', async () => {
  const origFetch = globalThis.fetch;
  const origPexels = getApiKey('pexels');
  const origPixabay = getApiKey('pixabay');
  try {
    // 1. fetchBlobWithProgress streams with progress and enforces content-type / maxBytes
    const sampleData = new Uint8Array([1, 2, 3, 4, 5, 6]);
    globalThis.fetch = (async () =>
      new Response(sampleData, {
        status: 200,
        headers: { 'content-type': 'image/jpeg', 'content-length': String(sampleData.length) },
      })) as typeof fetch;
    const progressValues: (number | null)[] = [];
    const blob = await fetchBlobWithProgress('https://example.org/a.jpg', (p) => progressValues.push(p));
    assert.equal(blob.size, sampleData.length);
    assert.equal(progressValues[progressValues.length - 1], 1);

    globalThis.fetch = (async () =>
      new Response('<html>error</html>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      })) as typeof fetch;
    await assert.rejects(() => fetchBlobWithProgress('https://example.org/bad.jpg'));

    globalThis.fetch = (async () =>
      new Response(sampleData, {
        status: 200,
        headers: { 'content-type': 'image/jpeg', 'content-length': '6' },
      })) as typeof fetch;
    await assert.rejects(() => fetchBlobWithProgress('https://example.org/big.jpg', undefined, undefined, 4));

    // 2. WikimediaSource throws on HTTP-200 MediaWiki { error } and failed TIFF transcode
    const wiki = new WikimediaSource();
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: { code: 'ratelimited', info: 'Too many requests' } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch;
    await assert.rejects(() => wiki.search({ query: 'alps' }));

    globalThis.fetch = (async () => new Response('', { status: 503 })) as typeof fetch;
    await assert.rejects(() =>
      wiki.download(
        {
          id: 'wiki-1',
          provider: 'wikimedia',
          title: 'Raw TIFF',
          fileName: 'raw.tiff',
          width: 4000,
          height: 3000,
          mimeType: 'image/tiff',
          thumbUrl: 'https://example.org/raw.tiff',
          fullUrl: 'https://example.org/raw.tiff',
          pageTitle: 'File:Raw.tiff',
          attribution: { provider: 'wikimedia' },
        },
        2048
      )
    );

    // 3. PexelsSource handles 401/429 and does NOT loop back to page 1 when offset > 0
    setApiKey('pexels', 'test-pexels-key');
    const pexels = new PexelsSource();
    globalThis.fetch = (async () => new Response('', { status: 401 })) as typeof fetch;
    await assert.rejects(() => pexels.search({ query: 'lake' }));
    globalThis.fetch = (async () => new Response('', { status: 429 })) as typeof fetch;
    await assert.rejects(() => pexels.search({ query: 'lake' }));

    let pexelsCalls = 0;
    globalThis.fetch = (async () => {
      pexelsCalls++;
      return new Response(JSON.stringify({ photos: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;
    await pexels.search({ query: 'lake', offset: 24, limit: 24, sort: 'relevance' });
    assert.equal(pexelsCalls, 1, 'Pexels must not retry page 1 when offset > 0');

    // 4. PixabaySource truncates >100-char query, clears cache on API key change, and respects offset > 0
    const pixabay = new PixabaySource();
    const seenUrls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      seenUrls.push(String(input));
      return new Response(JSON.stringify({ hits: [], totalHits: 0 }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    setApiKey('pixabay', 'key-1');
    const longQuery = 'a'.repeat(140);
    await pixabay.search({ query: longQuery, offset: 24, limit: 24, sort: 'relevance' });
    assert.equal(seenUrls.length, 1, 'Pixabay must not retry page 1 when offset > 0');
    const parsedUrl = new URL(seenUrls[0]);
    assert.equal((parsedUrl.searchParams.get('q') ?? '').length, 100);

    // Same query with a new API key must bypass the previous key's cache
    setApiKey('pixabay', 'key-2');
    await pixabay.search({ query: longQuery, offset: 24, limit: 24, sort: 'relevance' });
    assert.equal(seenUrls.length, 2, 'Pixabay cache must invalidate when API key changes');
  } finally {
    globalThis.fetch = origFetch;
    setApiKey('pexels', origPexels);
    setApiKey('pixabay', origPixabay);
  }
});

import {
  capturePuzzleCutConfig,
  describeCutConfigParameters,
  formatCutConfigSummary,
  parsePuzzleCutConfigMethod,
  sanitizePuzzleCutConfig,
} from '../src/core/PuzzleCutConfig';
import {
  TilePathMethod,
  TilePathMethodClassic,
  TilePathMethodOnePoint,
  TilePathMethodWoodcut,
} from '../src/core/TilePathMethod';
import {
  archiveAndStartNextRun,
  computeOverviewStats,
  computePaceMetrics,
  createInitialPuzzleStats,
  formatDuration,
  formatDurationLong,
  getAllCompletedRuns,
  getBestCompletedRun,
  getPreviousBestCompletedRun,
  getProgressChartLegendLabels,
  getStatusTimerDisplay,
  isUntrackedLegacyCompletedRun,
  PlayTimer,
  recordProgressSample,
  sanitizePuzzleStats,
} from '../src/core/PuzzleStats';

test('PlayTimer tracks active play time, pauses on environment change, and caps idle timeout', () => {
  let now = 1000;
  const timer = new PlayTimer(() => now, 60_000);

  // Starts paused by environment
  assert.equal(timer.isRunning, false);
  assert.equal(timer.recordActivity(), 0);
  assert.equal(timer.isRunning, false);

  // Unpause waits for activity before ticking
  assert.equal(timer.setEnvironmentPaused(false), 0);
  assert.equal(timer.isRunning, false);
  now = 5000;
  assert.equal(timer.tick(), 0);

  // Activity starts timer
  assert.equal(timer.recordActivity(), 0);
  assert.equal(timer.isRunning, true);

  now = 15_000;
  assert.equal(timer.tick(), 10_000);
  assert.equal(timer.isRunning, true);

  // Environment pause flushes remaining active delta
  now = 22_000;
  assert.equal(timer.setEnvironmentPaused(true), 7_000);
  assert.equal(timer.isRunning, false);
  now = 40_000;
  assert.equal(timer.tick(), 0);

  // Resume and trigger idle timeout (60s after last activity)
  timer.setEnvironmentPaused(false);
  now = 50_000;
  assert.equal(timer.recordActivity(), 0);
  now = 200_000; // 150s later -> capped at 60s
  assert.equal(timer.tick(), 60_000);
  assert.equal(timer.isRunning, false);
  now = 250_000;
  assert.equal(timer.tick(), 0);
});

test('PuzzleStats lifecycle, timeline compaction, pace, overview, formatting, and sanitization', () => {
  // Initial fresh stats
  const fresh = createInitialPuzzleStats(10, 10, 1000);
  assert.equal(fresh.currentRun.attempt, 1);
  assert.equal(fresh.currentRun.elapsedMs, 0);
  assert.deepEqual(fresh.currentRun.timeline, [{ t: 0, p: 0, g: 10 }]);
  assert.equal(isUntrackedLegacyCompletedRun(fresh.currentRun), false);

  // Legacy untracked solved puzzle
  const legacyDone = createInitialPuzzleStats(10, 1, 2000, { isLegacyUntracked: true });
  assert.equal(isUntrackedLegacyCompletedRun(legacyDone.currentRun), true);
  assert.equal(getBestCompletedRun(legacyDone), null);

  // Legacy mid-progress puzzle
  const legacyMid = createInitialPuzzleStats(11, 6, 3000, { isLegacyUntracked: true });
  assert.ok(legacyMid.currentRun.trackedFromProgress !== undefined);
  assert.ok(Math.abs(legacyMid.currentRun.trackedFromProgress! - 0.5) < 1e-6);

  // Timeline compaction preserves first and last sample
  for (let i = 1; i <= 150; i++) {
    fresh.currentRun.elapsedMs = i * 3000;
    const left = Math.max(1, 10 - Math.floor((i / 150) * 9));
    recordProgressSample(fresh.currentRun, 10, left);
  }
  assert.ok(fresh.currentRun.timeline.length <= 120);
  assert.equal(fresh.currentRun.timeline[0].t, 0);
  assert.equal(fresh.currentRun.timeline[fresh.currentRun.timeline.length - 1].g, 1);

  // Complete first run and compute pace
  fresh.currentRun.merges = 9;
  fresh.currentRun.completedAt = 500_000;
  const pace = computePaceMetrics(fresh.currentRun, 10, 1);
  assert.equal(pace.completedMerges, 9);
  assert.equal(pace.totalMerges, 9);
  assert.ok(pace.mergesPerMinute !== null && pace.mergesPerMinute > 0);
  assert.ok(pace.avgSecondsPerMerge !== null && pace.avgSecondsPerMerge > 0);

  // Archive and start attempt #2
  const run2 = archiveAndStartNextRun(fresh, 10, 600_000);
  assert.equal(run2.completedRuns.length, 1);
  assert.equal(run2.currentRun.attempt, 2);
  assert.equal(run2.currentRun.elapsedMs, 0);

  // Previous best run & legend labels while attempt #2 is active, slower, tied, and faster
  const prevBestActive = getPreviousBestCompletedRun(run2)!;
  assert.equal(prevBestActive.attempt, 1);
  assert.deepEqual(
    getProgressChartLegendLabels(run2.currentRun, prevBestActive, getBestCompletedRun(run2)),
    { currentLabel: 'Durchlauf #2', compareLabel: 'Bestzeit (#1)' }
  );

  run2.currentRun.elapsedMs = 600_000;
  run2.currentRun.completedAt = 720_000;
  assert.equal(getPreviousBestCompletedRun(run2)?.attempt, 1);
  assert.deepEqual(
    getProgressChartLegendLabels(run2.currentRun, prevBestActive, getBestCompletedRun(run2)),
    { currentLabel: 'Durchlauf #2', compareLabel: 'Bestzeit (#1)' }
  );

  // Tie with attempt #1 (strict < keeps #1 as best)
  run2.currentRun.elapsedMs = prevBestActive.elapsedMs;
  assert.deepEqual(
    getProgressChartLegendLabels(run2.currentRun, prevBestActive, getBestCompletedRun(run2)),
    { currentLabel: 'Durchlauf #2', compareLabel: 'Bestzeit (#1)' }
  );

  // Attempt #2 finishes faster -> becomes best run
  run2.currentRun.elapsedMs = 120_000;
  run2.currentRun.completedAt = 720_000;
  assert.equal(getAllCompletedRuns(run2).length, 2);
  assert.equal(getBestCompletedRun(run2)?.attempt, 2);
  assert.equal(getPreviousBestCompletedRun(run2)?.attempt, 1);
  assert.deepEqual(
    getProgressChartLegendLabels(run2.currentRun, prevBestActive, getBestCompletedRun(run2)),
    { currentLabel: 'Durchlauf #2 (Bestzeit)', compareLabel: 'Vorherige Bestzeit (#1)' }
  );

  // Overview stats
  const overview = computeOverviewStats([
    { totalTiles: 10, groupsLeft: 1, stats: run2 },
    { totalTiles: 20, groupsLeft: 15, stats: createInitialPuzzleStats(20, 15, 800_000) },
  ]);
  assert.equal(overview.totalPuzzles, 2);
  assert.equal(overview.completedPuzzles, 1);
  assert.equal(overview.activePuzzles, 1);
  assert.equal(overview.totalCompletedRuns, 2);
  assert.equal(overview.totalTilesSolved, 20);
  assert.equal(overview.totalElapsedMs, 570_000);

  // Formatting
  assert.equal(formatDuration(-5), '00:00');
  assert.equal(formatDuration(65_000), '01:05');
  assert.equal(formatDuration(3_725_000), '1:02:05');
  assert.equal(formatDurationLong(42_000), '42 Sek.');
  assert.equal(formatDurationLong(267_000), '4 Min. 27 Sek.');
  assert.equal(formatDurationLong(3_900_000), '1 Std. 5 Min.');

  // Status timer display keeps title stable while running to avoid tooltip flicker
  assert.deepEqual(getStatusTimerDisplay(1_000, false, true), {
    text: '00:01',
    title: 'Aktive Spielzeit – klicken für Spielstatistik',
  });
  assert.deepEqual(getStatusTimerDisplay(2_000, false, true), {
    text: '00:02',
    title: 'Aktive Spielzeit – klicken für Spielstatistik',
  });
  assert.deepEqual(getStatusTimerDisplay(65_000, false, true), {
    text: '01:05',
    title: 'Aktive Spielzeit – klicken für Spielstatistik',
  });
  assert.deepEqual(getStatusTimerDisplay(65_000, false, false), {
    text: '01:05',
    title: 'Spielzeit pausiert – klicken für Spielstatistik',
  });
  assert.deepEqual(getStatusTimerDisplay(65_000, true, false), {
    text: '✓ 01:05',
    title: 'Lösungszeit – klicken für Spielstatistik',
  });

  // Sanitization rejects invalid input and clamps malformed numbers
  assert.equal(sanitizePuzzleStats(null), undefined);
  assert.equal(sanitizePuzzleStats({ currentRun: { attempt: 1 } }), undefined);
  const sanitized = sanitizePuzzleStats({
    currentRun: {
      attempt: 0,
      startedAt: 1000,
      elapsedMs: -50,
      sessions: 2.9,
      merges: NaN,
      moves: 3,
      rotations: 1,
      boxMoves: 2,
      undos: 0,
      hintsUsed: 1,
      usedEdgeSort: true,
      timeline: [{ t: 100, p: 2, g: 5 }, { t: 'bad', p: 0, g: 1 }],
    },
    completedRuns: [],
  })!;
  assert.equal(sanitized.currentRun.attempt, 1);
  assert.equal(sanitized.currentRun.elapsedMs, 0);
  assert.equal(sanitized.currentRun.sessions, 2);
  assert.equal(sanitized.currentRun.merges, 0);
  assert.equal(sanitized.currentRun.usedEdgeSort, true);
  assert.deepEqual(sanitized.currentRun.timeline, [{ t: 100, p: 1, g: 5 }]);
});

test('PuzzleBundle (.jgwz) round-trips optional stats and tolerates missing stats', async () => {
  const jgwBytes = new Uint8Array([1, 2, 3, 4]);
  const imageBlob = new Blob([new Uint8Array([0xff, 0xd8, 0xff])], { type: 'image/jpeg' });
  const stats = createInitialPuzzleStats(16, 16, 1000);
  stats.currentRun.elapsedMs = 45_000;
  stats.currentRun.moves = 12;
  stats.currentRun.completedAt = 46_000;
  stats.currentRun.timeline.push({ t: 45_000, p: 1, g: 1 });

  const withStats = await exportPuzzleBundle(
    {
      title: 'Stats Bundle',
      jgwFileName: 'stats.jgw',
      createdAt: 1000,
      updatedAt: 46_000,
      nx: 4,
      ny: 4,
      groupsLeft: 1,
      stats,
    },
    jgwBytes,
    imageBlob,
    'stats.jpg'
  );
  const importedWithStats = await importPuzzleBundle(withStats.bytes);
  assert.deepEqual(importedWithStats.manifest.stats, stats);

  const withoutStats = await exportPuzzleBundle(
    {
      title: 'No Stats Bundle',
      jgwFileName: 'nostats.jgw',
      createdAt: 1000,
      updatedAt: 2000,
      nx: 4,
      ny: 4,
      groupsLeft: 16,
    },
    jgwBytes,
    imageBlob,
    'nostats.jpg'
  );
  const importedWithoutStats = await importPuzzleBundle(withoutStats.bytes);
  assert.equal(importedWithoutStats.manifest.stats, undefined);
});

test('PuzzleBundle (.jgwz) round-trips optional boxNames and sanitizes invalid entries', async () => {
  const jgwBytes = new Uint8Array([1, 2, 3, 4]);
  const imageBlob = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], { type: 'image/jpeg' });
  const exported = await exportPuzzleBundle(
    {
      title: 'Named Boxes',
      jgwFileName: 'named.jgw',
      createdAt: 1000,
      updatedAt: 2000,
      nx: 4,
      ny: 4,
      groupsLeft: 16,
    },
    jgwBytes,
    imageBlob,
    'named.jpg',
    undefined,
    undefined,
    { 1: '  Rand  ', 10: 'Himmel   blau', 0: 'Invalid', 99: 'Out' } as Record<number, string>
  );
  const imported = await importPuzzleBundle(exported.bytes);
  assert.deepEqual(imported.manifest.boxNames, { 1: 'Rand', 10: 'Himmel blau' });
});

test('PuzzleCutConfig captures, parses, sanitizes, formats, and describes Classic, Woodcut, and One Point', () => {
  const classic = new TilePathMethodClassic();
  classic._excess = 0.75;
  classic._variance = 0.3;
  const classicPreset = { name: 'StandardTest', method: classic.clone() };

  const woodcut = new TilePathMethodWoodcut();
  woodcut._whimsies = true;
  woodcut._whimsyTheme = 'mix';
  const whimsyPreset = { name: 'WhimsiesTest', method: woodcut.clone() };

  const onePoint = new TilePathMethodOnePoint();
  onePoint._interpolations = 0;

  const styles = [classicPreset, whimsyPreset];

  // Classic exact preset match
  const classicCfg = capturePuzzleCutConfig(classic, 'rectangle', styles);
  assert.equal(classicCfg.presetName, 'StandardTest');
  assert.equal(classicCfg.methodName, 'Classic');
  assert.equal(classicCfg.shapeId, undefined);
  assert.equal(formatCutConfigSummary(classicCfg), 'StandardTest');
  const classicParsed = parsePuzzleCutConfigMethod(classicCfg);
  assert.ok(classicParsed instanceof TilePathMethodClassic);
  assert.equal(classicParsed.equals(classic), true);
  const classicParams = describeCutConfigParameters(classicCfg);
  assert.ok(classicParams.some((p) => p.label === 'Vorlage' && p.value === 'StandardTest'));
  assert.ok(classicParams.some((p) => p.label === 'Algorithmus' && p.value === 'Classic'));
  assert.ok(classicParams.some((p) => p.label === 'Nasengröße' && p.value === '75 %'));
  assert.ok(classicParams.some((p) => p.label === 'Kopfbreite'));

  // Woodcut with custom whimsyTheme and outer shape still matches preset (ignoring whimsyTheme)
  const woodcutSea = woodcut.clone();
  woodcutSea._whimsyTheme = 'sea';
  const whimsyCfg = capturePuzzleCutConfig(woodcutSea, 'owl', styles);
  assert.equal(whimsyCfg.presetName, 'WhimsiesTest');
  assert.equal(whimsyCfg.shapeId, 'owl');
  assert.equal(formatCutConfigSummary(whimsyCfg), 'WhimsiesTest · Meer & Küste · Eule');
  const whimsyParams = describeCutConfigParameters(whimsyCfg);
  assert.ok(whimsyParams.some((p) => p.label === 'Außenform' && p.value === 'Eule'));
  assert.ok(whimsyParams.some((p) => p.label === 'Figurenteile (Whimsies)' && p.value === 'Ja (Meer & Küste)'));

  // Custom One Point (not matching any preset)
  const oneCfg = capturePuzzleCutConfig(onePoint, undefined, styles);
  assert.equal(oneCfg.presetName, undefined);
  assert.equal(oneCfg.methodName, 'One Point');
  assert.equal(formatCutConfigSummary(oneCfg), 'Benutzerdefiniert (One Point)');
  const oneParams = describeCutConfigParameters(oneCfg);
  assert.ok(oneParams.some((p) => p.label === 'Vorlage' && p.value === 'Benutzerdefiniert'));
  assert.ok(oneParams.some((p) => p.label === 'Kanten-Abrundung' && p.value === '0 (Eckig)'));

  // Custom Woodcut with whimsies
  const customWood = woodcut.clone();
  customWood._curl = 1.1;
  customWood._whimsyTheme = 'sky';
  const customWoodCfg = capturePuzzleCutConfig(customWood, undefined, styles);
  assert.equal(customWoodCfg.presetName, undefined);
  assert.equal(formatCutConfigSummary(customWoodCfg), 'Benutzerdefiniert (Woodcut) · Whimsies: Himmel & Kosmos');

  // TilePathMethod.findStyleIndex / findStyleName with ignoreWhimsyTheme
  const origStyles = TilePathMethod.styles.slice();
  const origCurrent = TilePathMethod.current;
  try {
    (TilePathMethod as unknown as { _styles: typeof styles })._styles = styles;
    assert.equal(TilePathMethod.findStyleIndex(classic), 0);
    assert.equal(TilePathMethod.findStyleName(classic), 'StandardTest');
    assert.equal(TilePathMethod.findStyleIndex(woodcutSea, false), -1);
    assert.equal(TilePathMethod.findStyleIndex(woodcutSea, true), 1);
    assert.equal(TilePathMethod.findStyleName(woodcutSea, true), 'WhimsiesTest');
  } finally {
    (TilePathMethod as unknown as { _styles: typeof origStyles })._styles = origStyles;
    TilePathMethod.current = origCurrent;
  }

  // sanitizePuzzleCutConfig validates & strips invalid fields
  assert.equal(sanitizePuzzleCutConfig(null), undefined);
  assert.equal(sanitizePuzzleCutConfig({ pathXml: '<Unknown />' }), undefined);
  const sanitized = sanitizePuzzleCutConfig({
    presetName: '  Custom  ',
    methodName: 'WrongName',
    pathXml: classic.serializeXml(),
    shapeId: 'invalid-shape',
  });
  assert.ok(sanitized);
  assert.equal(sanitized.presetName, 'Custom');
  assert.equal(sanitized.methodName, 'Classic');
  assert.equal(sanitized.shapeId, undefined);
});

test('PuzzleBundle (.jgwz) round-trips optional cutConfig, omits legacy, and strips malformed values', async () => {
  const jgwBytes = new Uint8Array([1, 2, 3, 4]);
  const imageBlob = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], { type: 'image/jpeg' });
  const classic = new TilePathMethodClassic();
  classic._variance = 0.4;
  const cutConfig = {
    presetName: 'Varied',
    methodName: classic.name,
    pathXml: classic.serializeXml(),
  };

  const withCut = await exportPuzzleBundle(
    {
      title: 'Cut Bundle',
      jgwFileName: 'cut.jgw',
      createdAt: 1000,
      updatedAt: 2000,
      nx: 4,
      ny: 4,
      groupsLeft: 16,
      cutConfig,
    },
    jgwBytes,
    imageBlob,
    'cut.jpg'
  );
  const importedWithCut = await importPuzzleBundle(withCut.bytes);
  assert.deepEqual(importedWithCut.manifest.cutConfig, cutConfig);

  const withoutCut = await exportPuzzleBundle(
    {
      title: 'Legacy Bundle',
      jgwFileName: 'legacy.jgw',
      createdAt: 1000,
      updatedAt: 2000,
      nx: 4,
      ny: 4,
      groupsLeft: 16,
    },
    jgwBytes,
    imageBlob,
    'legacy.jpg'
  );
  const importedWithoutCut = await importPuzzleBundle(withoutCut.bytes);
  assert.equal(importedWithoutCut.manifest.cutConfig, undefined);

  const badCutZip = createZip([
    {
      name: 'manifest.json',
      data: new TextEncoder().encode(
        JSON.stringify({
          formatVersion: 1,
          title: 'Bad Cut',
          nx: 2,
          ny: 2,
          groupsLeft: 4,
          cutConfig: { methodName: 'Evil', pathXml: '<script>alert(1)</script>' },
        })
      ),
    },
    { name: 'puzzle.jgw', data: jgwBytes },
    { name: 'image.jpg', data: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]) },
  ]);
  const importedBadCut = await importPuzzleBundle(badCutZip);
  assert.equal(importedBadCut.manifest.cutConfig, undefined);
});

test('Storage, stats, cut config, and image suitability helpers localize cleanly to English', () => {
  const origLocale = getLocale();
  try {
    setLocale('en', { silent: true });

    assert.equal(formatDurationLong(42_000), '42 s');
    assert.equal(formatDurationLong(267_000), '4 min 27 s');
    assert.equal(formatDurationLong(3_900_000), '1 h 5 min');
    assert.deepEqual(getStatusTimerDisplay(65_000, false, true), {
      text: '01:05',
      title: 'Active play time – click for statistics',
    });
    assert.deepEqual(getStatusTimerDisplay(65_000, true, false), {
      text: '✓ 01:05',
      title: 'Solve time – click for statistics',
    });

    const stats = createInitialPuzzleStats(10, 10, 1000);
    stats.currentRun.elapsedMs = 120_000;
    stats.currentRun.completedAt = 121_000;
    const run2 = archiveAndStartNextRun(stats, 10, 2000);
    const prevBest = getPreviousBestCompletedRun(run2)!;
    assert.deepEqual(
      getProgressChartLegendLabels(run2.currentRun, prevBest, getBestCompletedRun(run2)),
      { currentLabel: 'Run #2', compareLabel: 'Best time (#1)' }
    );

    assert.equal(formatRelativeTime(Date.now()), 'just now');
    assert.equal(formatRelativeTime(Date.now() - 5 * 60_000), '5 min ago');

    const suit = evaluateImageSuitability(4500, 3000, 500);
    assert.match(suit.label, /^Good up to ~\d+ pieces$/);

    const classic = new TilePathMethodClassic();
    const cfg = capturePuzzleCutConfig(classic, 'owl', []);
    assert.equal(formatCutConfigSummary(cfg), 'Custom (Classic) · Owl');
    const params = describeCutConfigParameters(cfg);
    assert.ok(params.some((p) => p.label === 'Preset' && p.value === 'Custom'));
    assert.ok(params.some((p) => p.label === 'Outer shape' && p.value === 'Owl'));
  } finally {
    setLocale(origLocale, { silent: true });
  }
});
