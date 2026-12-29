import { t } from '../i18n';
import { sanitizeFileName } from '../storage/ImageUtils';
import { ImageAttribution, ImageProvider } from '../storage/types';
import {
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
} from './ImageSource';

export { shuffleArray };

const WIKIMEDIA_API = 'https://commons.wikimedia.org/w/api.php';

const SUPPORTED_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);

interface WikiExtMetaEntry {
  value?: string;
}

interface WikiImageInfo {
  width?: number;
  height?: number;
  mime?: string;
  url?: string;
  thumburl?: string;
  descriptionurl?: string;
  extmetadata?: Record<string, WikiExtMetaEntry>;
}

interface WikiPage {
  pageid: number;
  title: string;
  imageinfo?: WikiImageInfo[];
}

interface WikiQueryResponse {
  error?: {
    code?: string;
    info?: string;
  };
  query?: {
    pages?: Record<string, WikiPage>;
  };
  continue?: {
    gsroffset?: number;
  };
}

export function stripHtmlTags(input: string): string {
  return input
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isFreeLicense(licenseShortName: string): boolean {
  const norm = licenseShortName.trim().toLowerCase();
  if (!norm) return false;
  if (norm.includes('non-free') || norm.includes('fair use') || norm.includes('copyrighted')) {
    return false;
  }
  return (
    norm.includes('cc0') ||
    norm.includes('cc-zero') ||
    norm.includes('public domain') ||
    norm.startsWith('pd') ||
    norm.includes('cc by') ||
    norm.includes('cc-by')
  );
}

function cleanTitleFromFilePage(pageTitle: string): string {
  return pageTitle
    .replace(/^File:/i, '')
    .replace(/\.[^.]+$/, '')
    .replace(/_/g, ' ')
    .trim();
}

/** Build MediaWiki Action API query parameters for Wikimedia Commons search. */
export function buildWikimediaSearchParams(filter: ImageSearchFilter, requestId?: string): URLSearchParams {
  const rawQuery = filter.query.trim();
  const limit = Math.min(40, Math.max(12, filter.limit ?? 28));
  const offset = Math.max(0, filter.offset ?? 0);
  const effectiveSort: ImageSearchSort = filter.sort ?? (rawQuery ? 'relevance' : 'random');

  const searchParts: string[] = [];
  if (rawQuery) {
    searchParts.push(rawQuery);
  }
  if (filter.featuredOnly || !rawQuery) {
    searchParts.push('incategory:"Featured pictures on Wikimedia Commons"');
  }
  searchParts.push('filetype:bitmap');

  const params = new URLSearchParams({
    action: 'query',
    format: 'json',
    origin: '*',
    generator: 'search',
    gsrnamespace: '6',
    gsrsearch: searchParts.join(' '),
    gsrlimit: String(limit),
    gsroffset: String(offset),
    prop: 'imageinfo',
    iiprop: 'url|size|mime|extmetadata',
    iiurlwidth: '440',
  });

  if (effectiveSort === 'random') {
    params.set('gsrsort', 'random');
    params.set('requestid', requestId ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`);
  }

  return params;
}

export const WIKIMEDIA_PRESET_TOPICS: readonly ImageTopicPreset[] = [
  { label: 'Highlights', query: '', featuredOnly: true },
  { label: 'Landschaften', query: 'landscape mountain lake', featuredOnly: true },
  { label: 'Architektur', query: 'architecture castle cathedral', featuredOnly: true },
  { label: 'Kunst & Gemälde', query: 'oil painting', featuredOnly: true },
  { label: 'Tiere', query: 'wildlife bird animal', featuredOnly: true },
  { label: 'Städte', query: 'cityscape skyline bridge', featuredOnly: true },
  { label: 'Blumen & Natur', query: 'flowers garden forest', featuredOnly: true },
];

export class WikimediaSource implements ImageSource {
  public readonly id: ImageProvider = 'wikimedia';
  public get name(): string {
    return t('src.wikimedia.name');
  }
  public get topics(): readonly ImageTopicPreset[] {
    return [
      { label: t('src.wikimedia.topic.highlights'), query: '', featuredOnly: true },
      { label: t('src.wikimedia.topic.landscapes'), query: 'landscape mountain lake', featuredOnly: true },
      { label: t('src.wikimedia.topic.architecture'), query: 'architecture castle cathedral', featuredOnly: true },
      { label: t('src.wikimedia.topic.art'), query: 'oil painting', featuredOnly: true },
      { label: t('src.wikimedia.topic.animals'), query: 'wildlife bird animal', featuredOnly: true },
      { label: t('src.wikimedia.topic.cities'), query: 'cityscape skyline bridge', featuredOnly: true },
      { label: t('src.wikimedia.topic.flowers'), query: 'flowers garden forest', featuredOnly: true },
    ];
  }
  public get featuredToggleLabel(): string {
    return t('src.wikimedia.featured');
  }
  public get searchPlaceholder(): string {
    return t('src.wikimedia.placeholder');
  }
  protected readonly idPrefix: string = 'wiki';

  protected buildSearchParams(filter: ImageSearchFilter): URLSearchParams {
    return buildWikimediaSearchParams(filter);
  }

  public async search(filter: ImageSearchFilter, signal?: AbortSignal): Promise<ImageSearchResult> {
    const rawQuery = filter.query.trim();
    const limit = Math.min(40, Math.max(12, filter.limit ?? 28));
    const offset = Math.max(0, filter.offset ?? 0);
    const effectiveSort: ImageSearchSort = filter.sort ?? (rawQuery ? 'relevance' : 'random');

    const params = this.buildSearchParams(filter);

    const response = await fetch(`${WIKIMEDIA_API}?${params.toString()}`, {
      mode: 'cors',
      signal,
    });
    if (!response.ok) {
      throw new Error(t('src.wikimedia.error', { status: response.status }));
    }

    const json = (await response.json()) as WikiQueryResponse;
    if (json.error) {
      throw new Error(t('src.wikimedia.apiError', { info: json.error.info || json.error.code || 'Unknown' }));
    }
    const pages = Object.values(json.query?.pages ?? {});
    const minPieces = filter.minPieces ?? 0;
    const orientation = filter.orientation ?? 'any';

    const items: RemoteImageCandidate[] = [];
    for (const page of pages) {
      const info = page.imageinfo?.[0];
      if (!info || !info.url || !info.width || !info.height) continue;

      const mime = (info.mime ?? '').toLowerCase();
      if (!SUPPORTED_MIMES.has(mime) && mime !== 'image/tiff') continue;

      // Minimum sensible puzzle size (avoid tiny icons/diagrams)
      if (info.width < 800 || info.height < 600) continue;
      if (!matchesOrientation(info.width, info.height, orientation)) continue;
      if (!matchesMinPieces(info.width, info.height, minPieces)) continue;

      const ext = info.extmetadata ?? {};
      const license = stripHtmlTags(ext.LicenseShortName?.value ?? '');
      if (!isFreeLicense(license)) continue;

      const rawArtist = ext.Artist?.value ?? '';
      const author = stripHtmlTags(rawArtist) || undefined;
      const objectName = stripHtmlTags(ext.ObjectName?.value ?? '');
      const fallbackTitle = cleanTitleFromFilePage(page.title);
      const title = (objectName && objectName.length <= 90 ? objectName : fallbackTitle) || fallbackTitle;
      const fileName = sanitizeFileName(page.title.replace(/^File:/i, ''), `${title}.jpg`);

      const attribution: ImageAttribution = {
        provider: this.id,
        title,
        author,
        license,
        sourceUrl: info.descriptionurl,
      };

      items.push({
        id: `${this.idPrefix}-${page.pageid}`,
        provider: this.id,
        title,
        fileName,
        width: info.width,
        height: info.height,
        mimeType: mime,
        thumbUrl: info.thumburl ?? info.url,
        fullUrl: info.url,
        pageTitle: page.title,
        attribution,
      });
    }

    if (effectiveSort === 'random') {
      shuffleArray(items);
    } else {
      // Prefer higher resolution images first when browsing by relevance
      items.sort((a, b) => b.width * b.height - a.width * a.height);
    }

    const nextOffset = json.continue?.gsroffset ?? offset + limit;
    const hasMore = typeof json.continue?.gsroffset === 'number';
    return { items, hasMore, nextOffset };
  }

  public async download(
    candidate: RemoteImageCandidate,
    maxEdge: number,
    onProgress?: (fraction: number | null) => void,
    signal?: AbortSignal
  ): Promise<{ blob: Blob; fileName: string; attribution: ImageAttribution }> {
    const safeMaxEdge = Math.max(1024, Math.min(maxEdge, 8192));
    const needsResizeOrTranscode =
      candidate.width > safeMaxEdge ||
      candidate.height > safeMaxEdge ||
      !SUPPORTED_MIMES.has(candidate.mimeType);

    let downloadUrl = candidate.fullUrl;

    if (needsResizeOrTranscode && candidate.pageTitle) {
      // Ask Wikimedia to provide a clean JPEG/PNG scaled to fit within safeMaxEdge
      const scale = Math.min(1, safeMaxEdge / Math.max(candidate.width, candidate.height));
      const targetWidth = Math.max(800, Math.floor(candidate.width * scale));
      const params = new URLSearchParams({
        action: 'query',
        format: 'json',
        origin: '*',
        titles: candidate.pageTitle,
        prop: 'imageinfo',
        iiprop: 'url',
        iiurlwidth: String(targetWidth),
      });
      const res = await fetch(`${WIKIMEDIA_API}?${params.toString()}`, { mode: 'cors', signal });
      if (res.ok) {
        const data = (await res.json()) as WikiQueryResponse;
        const page = Object.values(data.query?.pages ?? {})[0];
        const thumbUrl = page?.imageinfo?.[0]?.thumburl;
        if (thumbUrl) {
          downloadUrl = thumbUrl;
        }
      }
      if (downloadUrl === candidate.fullUrl && !SUPPORTED_MIMES.has(candidate.mimeType)) {
        throw new Error(t('src.wikimedia.transcodeError'));
      }
    }

    const blob = await fetchBlobWithProgress(downloadUrl, onProgress, signal);
    const fileName = candidate.fileName.replace(/\.tiff?$/i, '.jpg');

    return {
      blob,
      fileName,
      attribution: candidate.attribution,
    };
  }
}
