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

const PEXELS_SEARCH_API = 'https://api.pexels.com/v1/search';
const PEXELS_CURATED_API = 'https://api.pexels.com/v1/curated';

export interface PexelsPhoto {
  id: number;
  width: number;
  height: number;
  url: string;
  photographer: string;
  photographer_url?: string;
  alt?: string;
  src: {
    original: string;
    large2x?: string;
    large?: string;
    medium?: string;
  };
}

export interface PexelsSearchResponse {
  page?: number;
  per_page?: number;
  total_results?: number;
  next_page?: string;
  photos?: PexelsPhoto[];
}

export const PEXELS_PRESET_TOPICS: readonly ImageTopicPreset[] = [
  { label: 'Kuratiert', query: '', featuredOnly: false },
  { label: 'Landschaften', query: 'landscape mountain lake', featuredOnly: false },
  { label: 'Natur & Wald', query: 'nature forest', featuredOnly: false },
  { label: 'Städte & Architektur', query: 'city architecture', featuredOnly: false },
  { label: 'Tiere', query: 'wildlife animal', featuredOnly: false },
  { label: 'Blumen', query: 'flowers garden', featuredOnly: false },
  { label: 'Meer & Küste', query: 'ocean coast sunset', featuredOnly: false },
];

export const PEXELS_API_KEY_HELP: ApiKeyHelpInfo = {
  provider: 'pexels',
  title: 'Kostenloser Pexels API-Key erforderlich',
  steps: [
    'Kostenloses Konto auf pexels.com erstellen und einloggen.',
    'Über den Link unten „Get Started“ / „Request API Access“ öffnen und kurz den Verwendungszweck angeben (z. B. „Privates Web-Puzzlespiel“).',
    'Den sofort generierten API-Key kopieren und hier einfügen.',
  ],
  signupUrl: 'https://www.pexels.com/api/',
  signupLabel: 'Pexels API-Key anfordern ↗',
  note: 'Kostenloses Limit: 200 Anfragen/Stunde, 20.000/Monat. Der Key wird ausschließlich lokal in diesem Browser (localStorage) gespeichert.',
};

export const PEXELS_ATTRIBUTION_NOTICE: SourceAttributionNotice = {
  prefix: 'Fotos bereitgestellt von ',
  linkLabel: 'Pexels',
  url: 'https://www.pexels.com',
};

/** Build Pexels v1 search or curated request URL and page metadata. */
export function buildPexelsSearchRequest(
  filter: ImageSearchFilter,
  rng: () => number = Math.random
): { url: string; page: number; perPage: number } {
  const rawQuery = filter.query.trim();
  const perPage = Math.min(40, Math.max(12, filter.limit ?? 28));
  const offset = Math.max(0, filter.offset ?? 0);
  const effectiveSort: ImageSearchSort = filter.sort ?? (rawQuery ? 'relevance' : 'random');

  let page: number;
  if (offset > 0) {
    page = Math.floor(offset / perPage) + 1;
  } else if (effectiveSort === 'random') {
    page = 1 + Math.floor(rng() * (rawQuery ? 4 : 10));
  } else {
    page = 1;
  }

  const params = new URLSearchParams({
    per_page: String(perPage),
    page: String(page),
  });

  if (rawQuery) {
    params.set('query', rawQuery);
    if (filter.orientation && filter.orientation !== 'any') {
      params.set('orientation', filter.orientation);
    }
    return { url: `${PEXELS_SEARCH_API}?${params.toString()}`, page, perPage };
  }

  return { url: `${PEXELS_CURATED_API}?${params.toString()}`, page, perPage };
}

/** Parse and filter Pexels API photos into puzzle candidates. */
export function parsePexelsResponse(
  json: PexelsSearchResponse,
  filter: ImageSearchFilter,
  rng: () => number = Math.random
): RemoteImageCandidate[] {
  const rawQuery = filter.query.trim();
  const effectiveSort: ImageSearchSort = filter.sort ?? (rawQuery ? 'relevance' : 'random');
  const minPieces = filter.minPieces ?? 0;
  const orientation = filter.orientation ?? 'any';

  const items: RemoteImageCandidate[] = [];
  for (const photo of json.photos ?? []) {
    if (!photo.src?.original || !photo.width || !photo.height) continue;
    if (photo.width < 800 || photo.height < 600) continue;
    if (!matchesOrientation(photo.width, photo.height, orientation)) continue;
    if (!matchesMinPieces(photo.width, photo.height, minPieces)) continue;

    const rawTitle = photo.alt?.trim() || t('src.pexels.fallbackTitle', { id: photo.id });
    const title = rawTitle.length > 90 ? rawTitle.slice(0, 87).trimEnd() + '…' : rawTitle;
    const fileName = sanitizeFileName(`${title}.jpg`, `pexels-${photo.id}.jpg`);

    const attribution: ImageAttribution = {
      provider: 'pexels',
      title,
      author: photo.photographer?.trim() || undefined,
      authorUrl: photo.photographer_url?.trim() || undefined,
      license: t('src.pexels.license'),
      sourceUrl: photo.url,
    };

    items.push({
      id: `pexels-${photo.id}`,
      provider: 'pexels',
      title,
      fileName,
      width: photo.width,
      height: photo.height,
      mimeType: 'image/jpeg',
      thumbUrl: photo.src.medium || photo.src.large || photo.src.original,
      fullUrl: photo.src.original,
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

export class PexelsSource implements ImageSource {
  public readonly id = 'pexels' as const;
  public get name(): string {
    return t('src.pexels.name');
  }
  public get topics(): readonly ImageTopicPreset[] {
    return [
      { label: t('src.pexels.topic.curated'), query: '', featuredOnly: false },
      { label: t('src.pexels.topic.landscapes'), query: 'landscape mountain lake', featuredOnly: false },
      { label: t('src.pexels.topic.nature'), query: 'nature forest', featuredOnly: false },
      { label: t('src.pexels.topic.cities'), query: 'city architecture', featuredOnly: false },
      { label: t('src.pexels.topic.animals'), query: 'wildlife animal', featuredOnly: false },
      { label: t('src.pexels.topic.flowers'), query: 'flowers garden', featuredOnly: false },
      { label: t('src.pexels.topic.sea'), query: 'ocean coast sunset', featuredOnly: false },
    ];
  }
  public readonly featuredToggleLabel = undefined;
  public get searchPlaceholder(): string {
    return t('src.pexels.placeholder');
  }
  public get apiKeyHelp(): ApiKeyHelpInfo {
    return {
      provider: 'pexels',
      title: t('src.pexels.helpTitle'),
      steps: [
        t('src.pexels.helpStep1'),
        t('src.pexels.helpStep2'),
        t('src.pexels.helpStep3'),
      ],
      signupUrl: 'https://www.pexels.com/api/',
      signupLabel: t('src.pexels.helpSignup'),
      note: t('src.pexels.helpNote'),
    };
  }
  public get attributionNotice(): SourceAttributionNotice {
    return {
      prefix: t('src.pexels.noticePrefix'),
      linkLabel: 'Pexels',
      url: 'https://www.pexels.com',
    };
  }

  private checkSearchResponse(res: Response): void {
    if (res.status === 401 || res.status === 403) {
      throw new Error(t('src.pexels.invalidKey', { status: res.status }));
    }
    if (res.status === 429) {
      throw new Error(t('src.pexels.rateLimit'));
    }
    if (!res.ok) {
      throw new Error(t('src.pexels.error', { status: res.status }));
    }
  }

  public async search(filter: ImageSearchFilter, signal?: AbortSignal): Promise<ImageSearchResult> {
    const apiKey = getApiKey('pexels');
    if (!apiKey) {
      throw new Error(t('src.pexels.noKey'));
    }

    const { url, page, perPage } = buildPexelsSearchRequest(filter);
    let usedPage = page;

    let res = await fetch(url, {
      mode: 'cors',
      headers: { Authorization: apiKey },
      signal,
    });
    this.checkSearchResponse(res);

    let json = (await res.json()) as PexelsSearchResponse;
    if (usedPage > 1 && (filter.offset ?? 0) === 0 && (json.photos?.length ?? 0) === 0) {
      usedPage = 1;
      const retryUrl = new URL(url);
      retryUrl.searchParams.set('page', '1');
      res = await fetch(retryUrl.toString(), {
        mode: 'cors',
        headers: { Authorization: apiKey },
        signal,
      });
      this.checkSearchResponse(res);
      json = (await res.json()) as PexelsSearchResponse;
    }

    const items = parsePexelsResponse(json, filter);
    return {
      items,
      hasMore: Boolean(json.next_page),
      nextOffset: usedPage * perPage,
    };
  }

  public async download(
    candidate: RemoteImageCandidate,
    maxEdge: number,
    onProgress?: (fraction: number | null) => void,
    signal?: AbortSignal
  ): Promise<{ blob: Blob; fileName: string; attribution: ImageAttribution }> {
    const safeMaxEdge = Math.max(1024, Math.min(maxEdge, 8192));
    let downloadUrl = candidate.fullUrl;

    if (
      (candidate.width > safeMaxEdge || candidate.height > safeMaxEdge) &&
      downloadUrl.includes('images.pexels.com')
    ) {
      const scale = Math.min(1, safeMaxEdge / Math.max(candidate.width, candidate.height));
      const targetWidth = Math.max(800, Math.floor(candidate.width * scale));
      const separator = downloadUrl.includes('?') ? '&' : '?';
      downloadUrl = `${downloadUrl}${separator}auto=compress&cs=tinysrgb&w=${targetWidth}`;
    }

    const blob = await fetchBlobWithProgress(downloadUrl, onProgress, signal);
    return {
      blob,
      fileName: candidate.fileName,
      attribution: candidate.attribution,
    };
  }
}
