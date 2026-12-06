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
import { evaluateImageSuitability, matchesMinPieces, matchesOrientation } from '../src/images/ImageSource';
import { isFreeLicense, stripHtmlTags, buildWikimediaSearchParams, shuffleArray } from '../src/images/WikimediaSource';
import { buildNasaSearchParams } from '../src/images/NasaSource';
import { getApiKey, hasApiKey, setApiKey } from '../src/images/ApiKeyStore';
import { buildPexelsSearchRequest, parsePexelsResponse } from '../src/images/PexelsSource';
import {
  buildPixabaySearchParams,
  extractPixabayIdFromFileName,
  findPixabayAttributionForFileName,
  parsePixabayResponse,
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
