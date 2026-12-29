import { t } from '../i18n';
import { sanitizeFileName } from '../storage/ImageUtils';
import { ImageAttribution } from '../storage/types';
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

const SMK_SEARCH_API = 'https://api.smk.dk/api/v1/art/search/';

interface SmkTitleEntry {
  title?: string;
  language?: string;
}

interface SmkItem {
  object_number?: string;
  artist?: string[];
  titles?: SmkTitleEntry[];
  image_thumbnail?: string;
  image_width?: number;
  image_height?: number;
  image_iiif_id?: string;
  frontend_url?: string;
}

interface SmkSearchResponse {
  found?: number;
  items?: SmkItem[];
}

export const SMK_PRESET_TOPICS: readonly ImageTopicPreset[] = [
  { label: 'Gemälde', query: '', featuredOnly: true },
  { label: 'Landschaften', query: 'landscape', featuredOnly: true },
  { label: 'Meer & Küste', query: 'sea', featuredOnly: true },
  { label: 'Blumen & Natur', query: 'flowers', featuredOnly: true },
  { label: 'Porträts', query: 'portrait', featuredOnly: true },
  { label: 'Städte & Gebäude', query: 'city', featuredOnly: true },
  { label: 'Tiere', query: 'animal', featuredOnly: true },
];

/** Build query parameters for Statens Museum for Kunst (SMK) Open Access API. */
export function buildSmkSearchParams(
  filter: ImageSearchFilter,
  offsetOverride?: number,
  limitOverride?: number
): URLSearchParams {
  const rawQuery = filter.query.trim();
  const limit = limitOverride ?? Math.min(40, Math.max(12, filter.limit ?? 28));
  const offset = offsetOverride ?? Math.max(0, filter.offset ?? 0);

  const filters = filter.featuredOnly
    ? '[public_domain:true],[has_image:true],[object_names:maleri]'
    : '[public_domain:true],[has_image:true]';

  return new URLSearchParams({
    keys: rawQuery || '*',
    filters,
    rows: String(limit),
    offset: String(offset),
  });
}

function pickSmkTitle(item: SmkItem): string {
  const entries = item.titles ?? [];
  const english = entries.find((t) => t.language?.toLowerCase() === 'english' && t.title?.trim());
  const first = entries.find((t) => t.title?.trim());
  const raw = (english?.title ?? first?.title ?? item.object_number ?? t('src.smk.fallbackTitle')).trim();
  return raw.length > 90 ? raw.slice(0, 87).trimEnd() + '…' : raw;
}

export class SmkMuseumSource implements ImageSource {
  public readonly id = 'smk' as const;
  public get name(): string {
    return t('src.smk.name');
  }
  public get topics(): readonly ImageTopicPreset[] {
    return [
      { label: t('src.smk.topic.paintings'), query: '', featuredOnly: true },
      { label: t('src.smk.topic.landscapes'), query: 'landscape', featuredOnly: true },
      { label: t('src.smk.topic.sea'), query: 'sea', featuredOnly: true },
      { label: t('src.smk.topic.flowers'), query: 'flowers', featuredOnly: true },
      { label: t('src.smk.topic.portraits'), query: 'portrait', featuredOnly: true },
      { label: t('src.smk.topic.cities'), query: 'city', featuredOnly: true },
      { label: t('src.smk.topic.animals'), query: 'animal', featuredOnly: true },
    ];
  }
  public get featuredToggleLabel(): string {
    return t('src.smk.featured');
  }
  public get searchPlaceholder(): string {
    return t('src.smk.placeholder');
  }

  public async search(filter: ImageSearchFilter, signal?: AbortSignal): Promise<ImageSearchResult> {
    const rawQuery = filter.query.trim();
    const limit = Math.min(40, Math.max(12, filter.limit ?? 28));
    const offset = Math.max(0, filter.offset ?? 0);
    const effectiveSort: ImageSearchSort = filter.sort ?? (rawQuery ? 'relevance' : 'random');

    let startOffset = offset;
    if (effectiveSort === 'random' && offset === 0) {
      const probeParams = buildSmkSearchParams(filter, 0, 1);
      const probeRes = await fetch(`${SMK_SEARCH_API}?${probeParams.toString()}`, {
        mode: 'cors',
        signal,
      });
      if (!probeRes.ok) {
        throw new Error(t('src.smk.error', { status: probeRes.status }));
      }
      const probeData = (await probeRes.json()) as SmkSearchResponse;
      const found = probeData.found ?? 0;
      if (found > limit) {
        startOffset = Math.floor(Math.random() * Math.max(1, Math.min(found, 4000) - limit));
      }
    }

    const searchParams = buildSmkSearchParams(filter, startOffset, limit);
    const res = await fetch(`${SMK_SEARCH_API}?${searchParams.toString()}`, {
      mode: 'cors',
      signal,
    });
    if (!res.ok) {
      throw new Error(t('src.smk.error', { status: res.status }));
    }

    const data = (await res.json()) as SmkSearchResponse;
    const found = data.found ?? 0;
    const minPieces = filter.minPieces ?? 0;
    const orientation = filter.orientation ?? 'any';

    const items: RemoteImageCandidate[] = [];
    for (const item of data.items ?? []) {
      const iiif = item.image_iiif_id?.trim();
      const fallbackThumb = item.image_thumbnail?.trim();
      if (!iiif && !fallbackThumb) continue;

      const width = item.image_width ?? 0;
      const height = item.image_height ?? 0;
      if (width > 0 && height > 0 && (width < 800 || height < 600)) continue;
      if (orientation !== 'any' && (width <= 0 || height <= 0 || !matchesOrientation(width, height, orientation))) {
        continue;
      }
      if (!matchesMinPieces(width, height, minPieces)) continue;

      const objNum = item.object_number?.trim() || `item-${items.length}`;
      const title = pickSmkTitle(item);
      const author = item.artist?.map((a) => a.trim()).filter(Boolean).join(', ') || undefined;
      const fileName = sanitizeFileName(`${title}.jpg`, `smk-${objNum}.jpg`);
      const sourceUrl =
        item.frontend_url ||
        (item.object_number ? `https://open.smk.dk/artwork/image/${encodeURIComponent(item.object_number)}` : undefined);

      const attribution: ImageAttribution = {
        provider: 'smk',
        title,
        author,
        license: 'CC0 1.0 (Public Domain)',
        sourceUrl,
      };

      const thumbUrl = iiif ? `${iiif}/full/!440,440/0/default.jpg` : fallbackThumb!;
      const fullUrl = iiif ? `${iiif}/full/!4096,4096/0/default.jpg` : fallbackThumb!;

      items.push({
        id: `smk-${objNum}`,
        provider: 'smk',
        title,
        fileName,
        width,
        height,
        mimeType: 'image/jpeg',
        thumbUrl,
        fullUrl,
        pageTitle: iiif,
        attribution,
      });
    }

    if (effectiveSort === 'random') {
      shuffleArray(items);
    } else {
      items.sort((a, b) => b.width * b.height - a.width * a.height);
    }

    const nextOffset = startOffset + limit;
    const hasMore = nextOffset < Math.min(found, 4000);
    return { items, hasMore, nextOffset };
  }

  public async download(
    candidate: RemoteImageCandidate,
    maxEdge: number,
    onProgress?: (fraction: number | null) => void,
    signal?: AbortSignal
  ): Promise<{ blob: Blob; fileName: string; attribution: ImageAttribution }> {
    const safeMaxEdge = Math.max(1024, Math.min(maxEdge, 8192));
    const url = candidate.pageTitle
      ? `${candidate.pageTitle}/full/!${safeMaxEdge},${safeMaxEdge}/0/default.jpg`
      : candidate.fullUrl;

    const blob = await fetchBlobWithProgress(url, onProgress, signal);
    return {
      blob,
      fileName: candidate.fileName,
      attribution: candidate.attribution,
    };
  }
}
