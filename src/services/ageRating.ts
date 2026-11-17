import { postJsonText } from './http';

export type MediaKind = 'MOVIE' | 'SHOW';

interface JustWatchEdge {
  node?: {
    objectType?: string;
    content?: {
      title?: string;
      originalTitle?: string;
      originalReleaseYear?: number;
      ageCertification?: string;
    };
  };
}

interface JustWatchResponse {
  data?: {
    tr?: { edges?: JustWatchEdge[] };
    us?: { edges?: JustWatchEdge[] };
  };
}

const CACHE_STORAGE_KEY = 'cvstv_age_ratings_v1';
const memoryCache = new Map<string, string>();
let storageLoaded = false;

const JUSTWATCH_GRAPHQL = `query($q: String!) {
  tr: popularTitles(country: "TR", first: 5, filter: { searchQuery: $q }) {
    edges { node { objectType content(country: "TR", language: "tr") { title originalTitle originalReleaseYear ageCertification } } }
  }
  us: popularTitles(country: "US", first: 5, filter: { searchQuery: $q }) {
    edges { node { objectType content(country: "US", language: "en") { title originalTitle originalReleaseYear ageCertification } } }
  }
}`;

function loadCacheOnce(): void {
  if (storageLoaded) return;
  storageLoaded = true;
  try {
    const raw = localStorage.getItem(CACHE_STORAGE_KEY);
    if (!raw) return;
    const obj = JSON.parse(raw) as Record<string, string>;
    Object.keys(obj).forEach((k) => {
      if (obj[k]) memoryCache.set(k, obj[k]);
    });
  } catch {
    // Ignore cache read error
  }
}

function saveCacheEntry(cacheKey: string, value: string): void {
  memoryCache.set(cacheKey, value);
  try {
    const out: Record<string, string> = {};
    const keys = Array.from(memoryCache.keys());
    const start = Math.max(0, keys.length - 300);
    for (let i = start; i < keys.length; i++) {
      out[keys[i]] = memoryCache.get(keys[i])!;
    }
    localStorage.setItem(CACHE_STORAGE_KEY, JSON.stringify(out));
  } catch {
    // Ignore storage quota error
  }
}

function normalizeTitle(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/ı/g, 'i')
    .replace(/ğ/g, 'g')
    .replace(/ü/g, 'u')
    .replace(/ş/g, 's')
    .replace(/ö/g, 'o')
    .replace(/ç/g, 'c')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function buildTitleQueries(rawTitle: string): string[] {
  const cleaned = rawTitle
    .replace(/\(\s*(19|20)\d{2}\s*\)/g, '')
    .replace(/\[[^\]]+\]/g, '')
    .replace(/\b(türkçe dublaj|türkçe altyazı|altyazılı|dublajlı|4k|uhd|1080p|izle)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();

  const queries: string[] = [];
  const pushUnique = (q: string) => {
    const t = q.trim();
    if (t && queries.indexOf(t) === -1) queries.push(t);
  };

  if (cleaned.includes(' - ')) {
    const parts = cleaned.split(/\s+-\s+/);
    pushUnique(parts[0]);
    if (parts[1]) pushUnique(parts[1]);
  }
  pushUnique(cleaned);
  return queries;
}

function formatCertification(rawCert: string): string {
  const c = rawCert.trim();
  const upper = c.toUpperCase();
  if (!upper || upper === 'NR' || upper === 'NOT RATED' || upper === 'UNRATED') return '';
  if (
    upper.includes('GENEL') ||
    upper === 'G' ||
    upper === 'TV-G' ||
    upper === 'TV-Y'
  ) {
    return 'Genel İzleyici';
  }
  if (upper === '6A' || upper === '6+') return '6+';
  if (upper === '7A' || upper === '7+' || upper === 'TV-Y7' || upper === 'TV-Y7-FV') return '7+';
  if (upper === 'PG' || upper === 'TV-PG') return '7+ (PG)';
  if (upper === '13A' || upper === '13+' || upper === 'PG-13') return '13+';
  if (upper === 'TV-14' || upper === '14+') return '14+';
  if (upper === '16A' || upper === '16+') return '16+';
  if (upper === '18A' || upper === '18+' || upper === 'R' || upper === 'NC-17' || upper === 'TV-MA') {
    return '18+';
  }
  return c;
}

function pickBestCertification(
  edges: JustWatchEdge[] | undefined,
  normQueries: string[],
  expectedType: MediaKind,
  targetYear?: number
): string {
  if (!edges || edges.length === 0) return '';
  let bestScore = -1;
  let bestCert = '';

  for (let i = 0; i < edges.length; i++) {
    const node = edges[i].node;
    const content = node?.content;
    if (!node || !content || !content.ageCertification) continue;
    const formatted = formatCertification(content.ageCertification);
    if (!formatted) continue;

    let score = 0;
    if (node.objectType === expectedType) score += 50;

    const normTitle = content.title ? normalizeTitle(content.title) : '';
    const normOrig = content.originalTitle ? normalizeTitle(content.originalTitle) : '';
    let matchedTitle = false;
    for (let j = 0; j < normQueries.length; j++) {
      const q = normQueries[j];
      if ((normTitle && normTitle === q) || (normOrig && normOrig === q)) {
        score += 45;
        matchedTitle = true;
        break;
      }
      if ((normTitle && normTitle.indexOf(q) !== -1) || (normOrig && normOrig.indexOf(q) !== -1)) {
        score += 20;
        matchedTitle = true;
        break;
      }
    }
    if (!matchedTitle) continue;

    if (targetYear && content.originalReleaseYear) {
      const diff = Math.abs(content.originalReleaseYear - targetYear);
      if (diff === 0) score += 35;
      else if (diff <= 1) score += 20;
      else if (diff > 3) score -= 25;
    }

    if (score > bestScore) {
      bestScore = score;
      bestCert = formatted;
    }
  }

  return bestCert;
}

function makeCacheKey(title: string, year: string | undefined, kind: MediaKind): string {
  return `${kind}:${normalizeTitle(title)}:${year || ''}`;
}

export function isAdultAgeRating(ageRating?: string): boolean {
  if (!ageRating) return false;
  const trimmed = ageRating.trim();
  if (!trimmed) return false;
  return /(^|\b)(18\s*\+|\+\s*18|18a|nc-?17|tv-?ma|r)(\b|$)|yetişkin|adult/i.test(trimmed);
}

export function getCachedAgeRating(
  title: string,
  year: string | undefined,
  kind: MediaKind
): string | undefined {
  loadCacheOnce();
  const val = memoryCache.get(makeCacheKey(title, year, kind));
  return val || undefined;
}

export async function lookupAgeRating(
  title: string,
  year: string | undefined,
  kind: MediaKind
): Promise<string | undefined> {
  loadCacheOnce();
  const cacheKey = makeCacheKey(title, year, kind);
  const cached = memoryCache.get(cacheKey);
  if (cached !== undefined) {
    return cached || undefined;
  }

  const queries = buildTitleQueries(title);
  if (queries.length === 0) return undefined;
  const normQueries = queries.map(normalizeTitle).filter(Boolean);
  const yearNum = year && /^\d{4}$/.test(year.trim()) ? Number(year.trim()) : undefined;

  for (let i = 0; i < Math.min(queries.length, 2); i++) {
    try {
      const raw = await postJsonText(
        'https://apis.justwatch.com/graphql',
        JSON.stringify({
          query: JUSTWATCH_GRAPHQL,
          variables: { q: queries[i] },
        }),
        6000
      );
      const parsed = JSON.parse(raw) as JustWatchResponse;
      const trCert = pickBestCertification(parsed.data?.tr?.edges, normQueries, kind, yearNum);
      if (trCert) {
        saveCacheEntry(cacheKey, trCert);
        return trCert;
      }
      const usCert = pickBestCertification(parsed.data?.us?.edges, normQueries, kind, yearNum);
      if (usCert) {
        saveCacheEntry(cacheKey, usCert);
        return usCert;
      }
    } catch {
      // Try next title query or give up quietly
    }
  }

  return undefined;
}
