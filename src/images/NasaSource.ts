import { t } from '../i18n';
import { ImageProvider } from '../storage/types';
import { ImageSearchFilter, ImageSearchSort, ImageTopicPreset } from './ImageSource';
import { buildWikimediaSearchParams, WikimediaSource } from './WikimediaSource';

export const NASA_PRESET_TOPICS: readonly ImageTopicPreset[] = [
  { label: 'Highlights', query: '', featuredOnly: true },
  { label: 'Nebel & Galaxien', query: 'nebula galaxy', featuredOnly: false },
  { label: 'Hubble & Webb', query: 'hubble webb', featuredOnly: false },
  { label: 'Erde aus dem All', query: 'earth from space', featuredOnly: false },
  { label: 'Planeten', query: 'jupiter saturn mars', featuredOnly: false },
  { label: 'Mond & Apollo', query: 'moon apollo', featuredOnly: false },
  { label: 'Polarlichter', query: 'aurora', featuredOnly: false },
];

const NASA_BROWSE_QUERY = 'NASA (Hubble OR Webb OR nebula OR galaxy OR planet OR Earth OR Mars OR Saturn OR Apollo)';

/** Build Wikimedia Commons search parameters scoped to NASA / space public-domain imagery. */
export function buildNasaSearchParams(filter: ImageSearchFilter, requestId?: string): URLSearchParams {
  const rawQuery = filter.query.trim();
  const effectiveSort: ImageSearchSort = filter.sort ?? (rawQuery ? 'relevance' : 'random');
  const nasaQuery = rawQuery
    ? `NASA ${rawQuery}`
    : filter.featuredOnly
      ? 'NASA'
      : NASA_BROWSE_QUERY;

  return buildWikimediaSearchParams(
    {
      ...filter,
      query: nasaQuery,
      sort: effectiveSort,
    },
    requestId
  );
}

export class NasaSource extends WikimediaSource {
  public override readonly id: ImageProvider = 'nasa';
  public override get name(): string {
    return t('src.nasa.name');
  }
  public override get topics(): readonly ImageTopicPreset[] {
    return [
      { label: t('src.nasa.topic.highlights'), query: '', featuredOnly: true },
      { label: t('src.nasa.topic.nebula'), query: 'nebula galaxy', featuredOnly: false },
      { label: t('src.nasa.topic.hubble'), query: 'hubble webb', featuredOnly: false },
      { label: t('src.nasa.topic.earth'), query: 'earth from space', featuredOnly: false },
      { label: t('src.nasa.topic.planets'), query: 'jupiter saturn mars', featuredOnly: false },
      { label: t('src.nasa.topic.moon'), query: 'moon apollo', featuredOnly: false },
      { label: t('src.nasa.topic.aurora'), query: 'aurora', featuredOnly: false },
    ];
  }
  public override get featuredToggleLabel(): string {
    return t('src.nasa.featured');
  }
  public override get searchPlaceholder(): string {
    return t('src.nasa.placeholder');
  }
  protected override readonly idPrefix = 'nasa';

  protected override buildSearchParams(filter: ImageSearchFilter): URLSearchParams {
    return buildNasaSearchParams(filter);
  }
}
