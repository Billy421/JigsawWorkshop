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
  public override readonly name = 'NASA / Weltraum (Wikimedia)';
  public override readonly topics = NASA_PRESET_TOPICS;
  public override readonly featuredToggleLabel = 'Nur Qualitätsbilder';
  public override readonly searchPlaceholder = 'Weltraum-Suchbegriff (z. B. nebula, saturn, earth, webb)…';
  protected override readonly idPrefix = 'nasa';

  protected override buildSearchParams(filter: ImageSearchFilter): URLSearchParams {
    return buildNasaSearchParams(filter);
  }
}
