import { t } from '../i18n';
import { sanitizeFileName } from '../storage/ImageUtils';
import { ImageAttribution } from '../storage/types';
import { getApiKey } from './ApiKeyStore';
import {
  ApiKeyHelpInfo,
  fetchBlobWithProgress,
  ImageSearchFilter,
  ImageSearchResult,
  ImageSearchSort,
  ImageSource,
  ImageTopicPreset,
  matchesMinPieces,
  matchesOrientation,
  RemoteImageCandidate,
  shuffleArray,
  SourceAttributionNotice,
} from './ImageSource';

const PIXABAY_API = 'https://pixabay.com/api/';
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_CACHE_ENTRIES = 50;

export interface PixabayHit {
  id: number;
  pageURL: string;
  tags: string;
  previewURL?: string;
  webformatURL: string;
  largeImageURL: string;
  fullHDURL?: string;
  imageURL?: string;
  imageWidth: number;
  imageHeight: number;
  user_id: number;
  user: string;
}

export interface PixabaySearchResponse {
  total?: number;
  totalHits?: number;
  hits?: PixabayHit[];
}

export const PIXABAY_PRESET_TOPICS: readonly ImageTopicPreset[] = [
  { label: 'Editor’s Choice', query: '', featuredOnly: true },
  { label: 'Landschaften', query: 'landscape mountain', featuredOnly: false },
  { label: 'Natur & Wald', query: 'nature forest', featuredOnly: false },
  { label: 'Tiere', query: 'animals wildlife', featuredOnly: false },
  { label: 'Blumen', query: 'flowers garden', featuredOnly: false },
  { label: 'Städte & Gebäude', query: 'architecture city', featuredOnly: false },
  { label: 'Kunst & Illustration', query: 'illustration art', featuredOnly: false },
];

export const PIXABAY_API_KEY_HELP: ApiKeyHelpInfo = {
  provider: 'pixabay',
  title: 'Kostenloser Pixabay API-Key erforderlich',
  steps: [
    'Kostenloses Konto auf pixabay.com erstellen und einloggen.',
    'Über den Link unten die Pixabay API-Dokumentation öffnen.',
    'Dein persönlicher API-Key steht dort direkt im Abschnitt „Parameters“ beim Feld „key“ – kopieren und hier einfügen.',
  ],
  signupUrl: 'https://pixabay.com/api/docs/',
  signupLabel: 'Pixabay API-Dokumentation öffnen ↗',
  note: 'Kostenloses Limit: 100 Anfragen/Minute. Suchfilter nutzen die Originalauflösung; der Direktklick lädt über Standard-Keys bis max. 1280 px. Über „Original laden ↗“ + Drag & Drop werden Originalgröße & Quellenangabe automatisch übernommen. Der Key wird ausschließlich lokal in diesem Browser (localStorage) gespeichert.',
};

export const PIXABAY_ATTRIBUTION_NOTICE: SourceAttributionNotice = {
  prefix: 'Bilder bereitgestellt von ',
  linkLabel: 'Pixabay',
  url: 'https://pixabay.com',
};

/** Build Pixabay API search parameters. */
export function buildPixabaySearchParams(
  filter: ImageSearchFilter,
  apiKey: string,
  rng: () => number = Math.random
): { params: URLSearchParams; page: number; perPage: number } {
  const rawQuery = filter.query.trim();
  const perPage = Math.min(40, Math.max(12, filter.limit ?? 28));
  const offset = Math.max(0, filter.offset ?? 0);
  const effectiveSort: ImageSearchSort = filter.sort ?? (rawQuery ? 'relevance' : 'random');

  let page: number;
  if (offset > 0) {
    page = Math.floor(offset / perPage) + 1;
  } else if (effectiveSort === 'random') {
    page = 1 + Math.floor(rng() * 5);
  } else {
    page = 1;
  }

  const params = new URLSearchParams({
    key: apiKey,
    image_type: 'all',
    safesearch: 'true',
    per_page: String(perPage),
    page: String(page),
    order: 'popular',
  });

  if (rawQuery) {
    params.set('q', rawQuery.slice(0, 100));
  }
  if (filter.featuredOnly) {
    params.set('editors_choice', 'true');
  }
  if (filter.orientation === 'landscape') {
    params.set('orientation', 'horizontal');
  } else if (filter.orientation === 'portrait') {
    params.set('orientation', 'vertical');
  }

  return { params, page, perPage };
}

const MAX_REMEMBERED_ATTRIBUTIONS = 300;
const rememberedPixabayAttributions = new Map<string, ImageAttribution>();

/** Extract a numeric Pixabay photo ID from downloaded Pixabay filenames (e.g. "colorful-2468874_1920.jpg"). */
export function extractPixabayIdFromFileName(fileName: string): string | null {
  const match = fileName.trim().match(/(?:^|[-_])(\d{5,10})(?:_\d{3,4})?(?:\s*\(\d+\))?\.[^.]+$/i);
  return match ? match[1] : null;
}

/** Remember a Pixabay attribution by ID so a manually downloaded original file can be matched on drop. */
export function rememberPixabayAttribution(id: string | number, attribution: ImageAttribution): void {
  const key = String(id).trim();
  if (!key) return;
  if (!rememberedPixabayAttributions.has(key) && rememberedPixabayAttributions.size >= MAX_REMEMBERED_ATTRIBUTIONS) {
    const oldest = rememberedPixabayAttributions.keys().next().value;
    if (oldest !== undefined) {
      rememberedPixabayAttributions.delete(oldest);
    }
  }
  rememberedPixabayAttributions.set(key, { ...attribution });
}

/** Look up a remembered Pixabay attribution matching a locally dropped/selected filename. */
export function findPixabayAttributionForFileName(fileName: string): ImageAttribution | null {
  const id = extractPixabayIdFromFileName(fileName);
  if (!id) return null;
  const entry = rememberedPixabayAttributions.get(id);
  return entry ? { ...entry } : null;
}

interface ResolvedPixabayAsset {
  url: string;
  downloadWidth: number;
  downloadHeight: number;
  originalWidth: number;
  originalHeight: number;
}

function resolvePixabayAsset(hit: PixabayHit): ResolvedPixabayAsset | null {
  const origW = hit.imageWidth || 0;
  const origH = hit.imageHeight || 0;
  if (origW <= 0 || origH <= 0) return null;

  if (hit.imageURL) {
    return {
      url: hit.imageURL,
      downloadWidth: origW,
      downloadHeight: origH,
      originalWidth: origW,
      originalHeight: origH,
    };
  }

  const maxEdge = hit.fullHDURL ? 1920 : 1280;
  const url = hit.fullHDURL || hit.largeImageURL;
  if (!url) return null;

  const scale = Math.min(1, maxEdge / Math.max(origW, origH));
  return {
    url,
    downloadWidth: Math.round(origW * scale),
    downloadHeight: Math.round(origH * scale),
    originalWidth: origW,
    originalHeight: origH,
  };
}

/** Parse and filter Pixabay API hits into puzzle candidates using original dimensions for filters. */
export function parsePixabayResponse(
  json: PixabaySearchResponse,
  filter: ImageSearchFilter,
  rng: () => number = Math.random
): RemoteImageCandidate[] {
  const rawQuery = filter.query.trim();
  const effectiveSort: ImageSearchSort = filter.sort ?? (rawQuery ? 'relevance' : 'random');
  const minPieces = filter.minPieces ?? 0;
  const orientation = filter.orientation ?? 'any';

  const items: RemoteImageCandidate[] = [];
  for (const hit of json.hits ?? []) {
    const asset = resolvePixabayAsset(hit);
    if (!asset) continue;
    if (asset.originalWidth < 800 || asset.originalHeight < 600) continue;
    if (!matchesOrientation(asset.originalWidth, asset.originalHeight, orientation)) continue;
    if (!matchesMinPieces(asset.originalWidth, asset.originalHeight, minPieces)) continue;

    const rawTitle = hit.tags?.trim() || t('src.pixabay.fallbackTitle', { id: hit.id });
    const title = rawTitle.length > 90 ? rawTitle.slice(0, 87).trimEnd() + '…' : rawTitle;
    const fileName = sanitizeFileName(`${title}.jpg`, `pixabay-${hit.id}.jpg`);
    const hasLargerOriginal =
      asset.downloadWidth < asset.originalWidth || asset.downloadHeight < asset.originalHeight;

    const attribution: ImageAttribution = {
      provider: 'pixabay',
      title,
      author: hit.user?.trim() || undefined,
      authorUrl: hit.user
        ? `https://pixabay.com/users/${encodeURIComponent(hit.user)}-${hit.user_id}/`
        : undefined,
      license: t('src.pixabay.license'),
      sourceUrl: hit.pageURL,
      ...(hasLargerOriginal
        ? { originalWidth: asset.originalWidth, originalHeight: asset.originalHeight }
        : {}),
    };

    rememberPixabayAttribution(hit.id, attribution);

    const thumbUrl = hit.webformatURL || hit.previewURL || asset.url;
    const thumbFallbackUrls = Array.from(
      new Set([hit.previewURL, asset.url].filter((u): u is string => Boolean(u) && u !== thumbUrl))
    );

    items.push({
      id: `pixabay-${hit.id}`,
      provider: 'pixabay',
      title,
      fileName,
      width: asset.originalWidth,
      height: asset.originalHeight,
      ...(hasLargerOriginal
        ? { downloadWidth: asset.downloadWidth, downloadHeight: asset.downloadHeight }
        : {}),
      mimeType: 'image/jpeg',
      thumbUrl,
      ...(thumbFallbackUrls.length > 0 ? { thumbFallbackUrls } : {}),
      fullUrl: asset.url,
      attribution,
    });
  }

  if (effectiveSort === 'random') {
    shuffleArray(items, rng);
  } else {
    items.sort((a, b) => b.width * b.height - a.width * a.height);
  }

  return items;
}

export class PixabaySource implements ImageSource {
  public readonly id = 'pixabay' as const;
  public get name(): string {
    return t('src.pixabay.name');
  }
  public get topics(): readonly ImageTopicPreset[] {
    return [
      { label: t('src.pixabay.topic.editors'), query: '', featuredOnly: true },
      { label: t('src.pixabay.topic.landscapes'), query: 'landscape mountain', featuredOnly: false },
      { label: t('src.pixabay.topic.nature'), query: 'nature forest', featuredOnly: false },
      { label: t('src.pixabay.topic.animals'), query: 'animals wildlife', featuredOnly: false },
      { label: t('src.pixabay.topic.flowers'), query: 'flowers garden', featuredOnly: false },
      { label: t('src.pixabay.topic.cities'), query: 'architecture city', featuredOnly: false },
      { label: t('src.pixabay.topic.art'), query: 'illustration art', featuredOnly: false },
    ];
  }
  public get featuredToggleLabel(): string {
    return t('src.pixabay.featured');
  }
  public get searchPlaceholder(): string {
    return t('src.pixabay.placeholder');
  }
  public get apiKeyHelp(): ApiKeyHelpInfo {
    return {
      provider: 'pixabay',
      title: t('src.pixabay.helpTitle'),
      steps: [
        t('src.pixabay.helpStep1'),
        t('src.pixabay.helpStep2'),
        t('src.pixabay.helpStep3'),
      ],
      signupUrl: 'https://pixabay.com/api/docs/',
      signupLabel: t('src.pixabay.helpSignup'),
      note: t('src.pixabay.helpNote'),
    };
  }
  public get attributionNotice(): SourceAttributionNotice {
    return {
      prefix: t('src.pixabay.noticePrefix'),
      linkLabel: 'Pixabay',
      url: 'https://pixabay.com',
    };
  }

  private readonly responseCache = new Map<string, { expiresAt: number; data: PixabaySearchResponse }>();
  private lastApiKey = '';

  private async fetchWithCache(params: URLSearchParams, signal?: AbortSignal): Promise<PixabaySearchResponse> {
    const apiKey = params.get('key') ?? '';
    if (apiKey !== this.lastApiKey) {
      this.responseCache.clear();
      this.lastApiKey = apiKey;
    }

    const cacheParams = new URLSearchParams(params);
    cacheParams.delete('key');
    const cacheKey = cacheParams.toString();

    const cached = this.responseCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.data;
    }

    const res = await fetch(`${PIXABAY_API}?${params.toString()}`, { mode: 'cors', signal });
    if (res.status === 400) {
      throw new Error(t('src.pixabay.badRequest'));
    }
    if (res.status === 401 || res.status === 403) {
      throw new Error(t('src.pixabay.invalidKey', { status: res.status }));
    }
    if (res.status === 429) {
      throw new Error(t('src.pixabay.rateLimit'));
    }
    if (!res.ok) {
      throw new Error(t('src.pixabay.error', { status: res.status }));
    }

    const data = (await res.json()) as PixabaySearchResponse;
    if (this.responseCache.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = this.responseCache.keys().next().value;
      if (oldestKey !== undefined) {
        this.responseCache.delete(oldestKey);
      }
    }
    this.responseCache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, data });
    return data;
  }

  public async search(filter: ImageSearchFilter, signal?: AbortSignal): Promise<ImageSearchResult> {
    const apiKey = getApiKey('pixabay');
    if (!apiKey) {
      throw new Error(t('src.pixabay.noKey'));
    }

    const { params, page, perPage } = buildPixabaySearchParams(filter, apiKey);
    let usedPage = page;
    let json = await this.fetchWithCache(params, signal);

    if (usedPage > 1 && (filter.offset ?? 0) === 0 && (json.hits?.length ?? 0) === 0) {
      usedPage = 1;
      params.set('page', '1');
      json = await this.fetchWithCache(params, signal);
    }

    const items = parsePixabayResponse(json, filter);
    const totalHits = json.totalHits ?? json.total ?? 0;
    const nextOffset = usedPage * perPage;
    const hasMore = nextOffset < Math.min(totalHits, 500);

    return { items, hasMore, nextOffset };
  }

  public async download(
    candidate: RemoteImageCandidate,
    _maxEdge: number,
    onProgress?: (fraction: number | null) => void,
    signal?: AbortSignal
  ): Promise<{ blob: Blob; fileName: string; attribution: ImageAttribution }> {
    const blob = await fetchBlobWithProgress(candidate.fullUrl, onProgress, signal);
    return {
      blob,
      fileName: candidate.fileName,
      attribution: candidate.attribution,
    };
  }
}
