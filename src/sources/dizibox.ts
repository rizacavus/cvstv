import CryptoJS from 'crypto-js';
import { fetchText, parseHtml, resolveUrl } from '../services/http';
import {
  CategoryItem,
  EpisodeItem,
  MediaDetail,
  MediaItem,
  SeasonGroup,
  SourceAdapter,
  SubtitleTrack,
  VideoStream,
} from '../types';

const DIZIBOX_CATEGORIES: CategoryItem[] = [
  { id: 'all', name: 'Tümü', path: '' },
  { id: 'yabanci', name: 'Yabancı Diziler', path: '/yabanci-dizi-izle-2/' },
  { id: 'turk', name: 'Türk Dizileri', path: '/tur/turk-dizileri/' },
  { id: 'tavsiye', name: 'Tavsiye Edilenler', path: '/dizi-izle-1/' },
  { id: 'imdb7', name: 'IMDb 7+', path: '/arsiv/?&imdb=7' },
  { id: 'asya', name: 'Asya', path: '/ulke/kore-ve-japon-dizileri-izle/' },
];

interface IndexedSeries {
  title: string;
  url: string;
}

let cachedSeriesIndex: IndexedSeries[] = [];
let cachedIndexBaseUrl = '';

function updateSeriesIndexFromDoc(doc: Document, baseUrl: string): void {
  const links = Array.from(
    doc.querySelectorAll<HTMLAnchorElement>('ul.alphabetical-category-list li a[href]')
  );
  if (links.length === 0) return;

  const list: IndexedSeries[] = [];
  const seen = new Set<string>();
  links.forEach((a) => {
    const href = a.getAttribute('href') || '';
    const title = cleanTitle(a.textContent?.trim() || a.getAttribute('title') || '');
    if (!href || !title || seen.has(href)) return;
    seen.add(href);
    list.push({ title, url: resolveUrl(baseUrl, href) });
  });
  if (list.length > 0) {
    cachedSeriesIndex = list;
    cachedIndexBaseUrl = baseUrl;
  }
}

function cleanTitle(raw: string): string {
  return raw.replace(/\s+izle\s*$/i, '').trim();
}

function extractSeriesCards(doc: Document, baseUrl: string): MediaItem[] {
  const cards = Array.from(
    doc.querySelectorAll(
      'article.series-card, article.article-series-poster, article.article-series-small-grid, article.detailed-article, #search-results article, .category-posts article'
    )
  );
  const items: MediaItem[] = [];
  const seen = new Set<string>();

  cards.forEach((card, idx) => {
    const linkEl = card.querySelector(
      '.series-title a[href], a.poster-title[href], .post-title a[href], a[href*="/diziler/"], a[href]'
    ) as HTMLAnchorElement | null;
    const href = linkEl?.getAttribute('href') || '';
    if (!href || href.startsWith('#') || seen.has(href)) return;
    seen.add(href);

    const imgEl = card.querySelector('img') as HTMLImageElement | null;
    const rawPoster =
      imgEl?.getAttribute('data-src') ||
      imgEl?.getAttribute('data-lazy-src') ||
      imgEl?.getAttribute('src') ||
      '';

    const titleRaw =
      card.querySelector('.series-title a, .poster-title, .post-title, h3, h2')?.textContent?.trim() ||
      linkEl?.getAttribute('title') ||
      imgEl?.getAttribute('alt') ||
      `Dizi ${idx + 1}`;

    const imdbRaw = card.querySelector('.badge-imdb, .imdb')?.textContent || '';
    const imdbMatch = imdbRaw.match(/\d+(?:[.,]\d+)?/);
    const yearRaw = card.querySelector('.badge-year, .release')?.textContent || '';
    const yearMatch = yearRaw.match(/\b(19|20)\d{2}\b/);

    items.push({
      id: href,
      title: cleanTitle(titleRaw),
      url: resolveUrl(baseUrl, href),
      poster: rawPoster && !rawPoster.startsWith('data:') ? resolveUrl(baseUrl, rawPoster) : '',
      rating: imdbMatch ? imdbMatch[0].replace(',', '.') : undefined,
      year: yearMatch ? yearMatch[0] : undefined,
      quality: 'HD',
    });
  });

  return items;
}

function extractEpisodesFromDoc(doc: Document, baseUrl: string): EpisodeItem[] {
  const links = Array.from(
    doc.querySelectorAll<HTMLAnchorElement>('#category-posts article a.season-episode, #category-posts a.season-episode')
  );
  const out: EpisodeItem[] = [];
  const seen = new Set<string>();

  links.forEach((a) => {
    const href = a.getAttribute('href') || '';
    const text = a.textContent?.trim() || '';
    if (!href || !text || seen.has(href)) return;
    seen.add(href);
    out.push({
      title: text,
      url: resolveUrl(baseUrl, href),
    });
  });

  return out;
}

function decryptMolystreamHtml(html: string): string {
  const match = html.match(/CryptoJS\.AES\.decrypt\(\s*["']([^"']+)["']\s*,\s*["']([^"']+)["']\s*\)/);
  if (!match) return '';
  try {
    const bytes = CryptoJS.AES.decrypt(match[1], match[2]);
    return bytes.toString(CryptoJS.enc.Utf8);
  } catch {
    return '';
  }
}

function decodeHaydiOrOkRu(urlStr: string): string | null {
  try {
    if (urlStr.includes('haydi.php')) {
      const parsed = new URL(urlStr);
      const vParam = parsed.searchParams.get('v');
      if (vParam) {
        const decoded = atob(vParam).trim();
        return decodeHaydiOrOkRu(decoded) || decoded;
      }
    }
    const okMatch = urlStr.match(/ok\.ru\/(?:video|videoembed)\/(\d+)/i);
    if (okMatch) {
      return `https://ok.ru/videoembed/${okMatch[1]}`;
    }
  } catch {
    // Ignore malformed base64/URL
  }
  return null;
}

function isInvalidEmbedHtml(html: string): boolean {
  const lower = html.toLowerCase();
  if (lower.includes('404 - no video found') || lower.includes('<title>404')) {
    return true;
  }
  if (lower.includes('dizibox') && lower.includes('id="category-posts"')) {
    return true;
  }
  return false;
}

async function resolveEmbedUrlToStreams(
  embedUrl: string,
  referer: string,
  baseUrl: string,
  label: string,
  depth = 0
): Promise<VideoStream[]> {
  if (depth > 3) return [];

  const directOkRu = decodeHaydiOrOkRu(embedUrl);
  if (directOkRu) {
    return [{ label, url: directOkRu, type: 'iframe' }];
  }

  if (embedUrl.includes('.m3u8')) {
    return [{ label, url: embedUrl, type: 'hls' }];
  }

  try {
    const html = await fetchText(embedUrl, referer);
    if (isInvalidEmbedHtml(html)) {
      return [];
    }

    // 1. Molystream CryptoJS AES payload
    if (embedUrl.includes('molystream') || html.includes('CryptoJS.AES.decrypt')) {
      const decrypted = decryptMolystreamHtml(html);
      const sourceMatch = decrypted.match(/file\s*:\s*["']([^"']+)["']/);
      if (sourceMatch && sourceMatch[1]) {
        const tracks: SubtitleTrack[] = [];
        const vttMatches = decrypted.match(/https?:\/\/[^\s"']+\.(?:vtt|srt)/gi) || [];
        vttMatches.forEach((u, i) => {
          tracks.push({ label: `Altyazı ${i + 1}`, url: u });
        });
        return [
          {
            label: `${label} (HLS)`,
            url: resolveUrl(embedUrl, sourceMatch[1]),
            type: 'hls',
            subtitles: tracks,
          },
        ];
      }
    }

    // 2. Direct .m3u8 inside page
    const m3u8Match = html.match(/https?:\/\/[^\s"'<>\\]+\.m3u8[^\s"'<>\\]*/);
    if (m3u8Match) {
      return [{ label: `${label} (HLS)`, url: m3u8Match[0], type: 'hls' }];
    }

    // 3. Nested iframe (e.g. king.php -> dbx.molystream.org/embed/...)
    const doc = parseHtml(html);
    const innerIframe = doc.querySelector('iframe[src]') as HTMLIFrameElement | null;
    const innerSrc = innerIframe?.getAttribute('src');
    if (innerSrc && !innerSrc.includes('google') && !innerSrc.includes('facebook')) {
      const resolvedInner = resolveUrl(embedUrl, innerSrc);
      if (resolvedInner !== embedUrl) {
        return resolveEmbedUrlToStreams(resolvedInner, embedUrl, baseUrl, label, depth + 1);
      }
    }
  } catch {
    return [];
  }

  return [{ label, url: embedUrl, type: 'iframe' }];
}

async function extractEpisodePageStreams(
  episodeHtml: string,
  episodeUrl: string,
  baseUrl: string,
  labelPrefix: string
): Promise<VideoStream[]> {
  const doc = parseHtml(episodeHtml);
  const iframe = doc.querySelector('#video-area iframe[src], .video-wrapper iframe[src], iframe[src]') as HTMLIFrameElement | null;
  const src = iframe?.getAttribute('src') || '';
  if (!src) return [];

  const fullSrc = resolveUrl(baseUrl, src);
  return resolveEmbedUrlToStreams(fullSrc, episodeUrl, baseUrl, labelPrefix);
}

export const diziboxAdapter: SourceAdapter = {
  id: 'dizibox',
  getCategories(): CategoryItem[] {
    return DIZIBOX_CATEGORIES;
  },
  async fetchHome(baseUrl: string): Promise<MediaItem[]> {
    const html = await fetchText(baseUrl);
    const doc = parseHtml(html);
    updateSeriesIndexFromDoc(doc, baseUrl);
    return extractSeriesCards(doc, baseUrl);
  },
  async fetchCategory(baseUrl: string, categoryPath: string): Promise<MediaItem[]> {
    if (!categoryPath) {
      return this.fetchHome(baseUrl);
    }
    const cleanBase = baseUrl.replace(/\/+$/, '');
    const cleanPath = categoryPath.startsWith('/') ? categoryPath : `/${categoryPath}`;
    const html = await fetchText(`${cleanBase}${cleanPath}`);
    const doc = parseHtml(html);
    updateSeriesIndexFromDoc(doc, baseUrl);
    return extractSeriesCards(doc, baseUrl);
  },
  async search(baseUrl: string, query: string): Promise<MediaItem[]> {
    const q = query.trim().toLocaleLowerCase('tr-TR');
    if (!q) return this.fetchHome(baseUrl);

    if (cachedSeriesIndex.length === 0 || cachedIndexBaseUrl !== baseUrl) {
      const html = await fetchText(baseUrl);
      const doc = parseHtml(html);
      updateSeriesIndexFromDoc(doc, baseUrl);
    }

    const matches = cachedSeriesIndex
      .filter((entry) => entry.title.toLocaleLowerCase('tr-TR').includes(q))
      .slice(0, 12);

    // Enrich only the first 4 matches with poster/metadata to avoid saturating TV connections
    const enrichCount = 4;
    const enrichedHead = await Promise.all(
      matches.slice(0, enrichCount).map(async (entry): Promise<MediaItem> => {
        try {
          const detailHtml = await fetchText(entry.url);
          const doc = parseHtml(detailHtml);
          const ogPoster = doc.querySelector('meta[property="og:image"]')?.getAttribute('content') || '';
          const imdbRaw = doc.querySelector('.label-imdb b, .label-imdb')?.textContent || '';
          const imdbMatch = imdbRaw.match(/\d+(?:[.,]\d+)?/);
          const yearRaw = doc.querySelector('.terms a[href*="/yil/"]')?.textContent?.trim();
          return {
            id: entry.url,
            title: entry.title,
            url: entry.url,
            poster: ogPoster ? resolveUrl(baseUrl, ogPoster) : '',
            rating: imdbMatch ? imdbMatch[0].replace(',', '.') : undefined,
            year: yearRaw,
            quality: 'HD',
          };
        } catch {
          return {
            id: entry.url,
            title: entry.title,
            url: entry.url,
            poster: '',
            quality: 'HD',
          };
        }
      })
    );

    const rest: MediaItem[] = matches.slice(enrichCount).map((entry) => ({
      id: entry.url,
      title: entry.title,
      url: entry.url,
      poster: '',
      quality: 'HD',
    }));

    return [...enrichedHead, ...rest];
  },
  async fetchDetail(baseUrl: string, item: MediaItem): Promise<MediaDetail> {
    const html = await fetchText(item.url);
    const doc = parseHtml(html);

    const h1 = doc.querySelector('h1')?.textContent?.trim();
    const title = h1 ? cleanTitle(h1) : cleanTitle(item.title);

    const imdbRaw = doc.querySelector('.label-imdb b, .label-imdb')?.textContent || '';
    const imdbMatch = imdbRaw.match(/\d+(?:[.,]\d+)?/);
    const rating = imdbMatch ? imdbMatch[0].replace(',', '.') : item.rating;

    const descEl = doc.querySelector('.tv-story p, .tv-story');
    const description = descEl?.textContent?.trim() || 'Açıklama bulunamadı.';

    const ogPoster = doc.querySelector('meta[property="og:image"]')?.getAttribute('content') || '';
    const poster = ogPoster ? resolveUrl(baseUrl, ogPoster) : item.poster;

    let year = item.year;
    let genres: string[] | undefined;
    let cast: string | undefined;
    let country: string | undefined;

    const termsEl = doc.querySelector('.terms');
    if (termsEl) {
      const yearLink = termsEl.querySelector('a[href*="/yil/"]');
      if (yearLink?.textContent) year = yearLink.textContent.trim();

      const countryLink = termsEl.querySelector('a[href*="/ulke/"]');
      if (countryLink?.textContent) country = countryLink.textContent.trim();

      const genreLinks = Array.from(termsEl.querySelectorAll('a[href*="/tur/"]'));
      if (genreLinks.length > 0) {
        genres = genreLinks.map((a) => a.textContent?.trim() || '').filter(Boolean);
      }

      const actorLinks = Array.from(termsEl.querySelectorAll('a[href*="/oyuncu/"]'));
      if (actorLinks.length > 0) {
        cast = actorLinks.map((a) => a.textContent?.trim() || '').filter(Boolean).join(', ');
      }
    }

    const seasonLinks = Array.from(doc.querySelectorAll<HTMLAnchorElement>('#seasons-list a[href]'));
    const seasons: SeasonGroup[] = seasonLinks.map((a) => ({
      name: a.textContent?.trim() || 'Sezon',
      url: resolveUrl(baseUrl, a.getAttribute('href') || ''),
    }));

    let episodes = extractEpisodesFromDoc(doc, baseUrl);
    let activeSeasonUrl = seasons[0]?.url;

    if (episodes.length === 0 && seasons.length > 0) {
      episodes = await this.fetchSeasonEpisodes!(baseUrl, seasons[0].url);
    }

    return {
      id: item.id,
      title,
      poster,
      description,
      year,
      rating,
      quality: 'HD',
      category: country ? `Dizi • ${country}` : 'Dizi',
      genres,
      cast,
      streams: [],
      seasons,
      activeSeasonUrl,
      episodes,
    };
  },
  async fetchSeasonEpisodes(baseUrl: string, seasonUrl: string): Promise<EpisodeItem[]> {
    const html = await fetchText(seasonUrl);
    const doc = parseHtml(html);
    return extractEpisodesFromDoc(doc, baseUrl);
  },
  async fetchEpisodeStreams(baseUrl: string, episodeUrl: string): Promise<VideoStream[]> {
    const html = await fetchText(episodeUrl);
    const doc = parseHtml(html);

    const options = Array.from(doc.querySelectorAll<HTMLOptionElement>('select.woca-linkpages-dd option'));
    const mainLabel = options.find((o) => o.hasAttribute('selected'))?.textContent?.trim() || 'DBX Pro';

    const streams = await extractEpisodePageStreams(html, episodeUrl, baseUrl, mainLabel);

    // Also try alternative player options (e.g. Moly+, Odnok) concurrently
    const altOptions = options.filter((o) => !o.hasAttribute('selected') && o.value);
    const altResults = await Promise.all(
      altOptions.map(async (opt): Promise<VideoStream[]> => {
        const altUrl = resolveUrl(baseUrl, opt.value);
        const altLabel = opt.textContent?.trim() || 'Alternatif';
        try {
          const altHtml = await fetchText(altUrl);
          return await extractEpisodePageStreams(altHtml, altUrl, baseUrl, altLabel);
        } catch {
          return [];
        }
      })
    );
    altResults.forEach((altStreams) => {
      altStreams.forEach((s) => {
        if (!streams.some((existing) => existing.url === s.url)) {
          streams.push(s);
        }
      });
    });

    return streams;
  },
};
