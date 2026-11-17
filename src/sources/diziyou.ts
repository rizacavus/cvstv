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

const DIZIYOU_CATEGORIES: CategoryItem[] = [
  { id: 'all', name: 'Tümü', path: '' },
  { id: 'latest', name: 'Son Eklenenler', path: '/dizi-arsivi/?filtrele=tarih&sirala=DESC' },
  { id: 'aile', name: 'Aile', path: '/dizi-arsivi/?tur=Aile' },
  { id: 'animasyon', name: 'Animasyon', path: '/dizi-arsivi/?tur=Animasyon' },
  { id: 'imdb7', name: 'IMDb 7+', path: '/dizi-arsivi/?filtrele=imdb&sirala=DESC&imdb=7' },
  { id: 'komedi', name: 'Komedi', path: '/dizi-arsivi/?tur=Komedi' },
  { id: 'macera', name: 'Macera', path: '/dizi-arsivi/?tur=Macera' },
  { id: 'aksiyon', name: 'Aksiyon', path: '/dizi-arsivi/?tur=Aksiyon' },
  { id: 'bilim-kurgu', name: 'Bilim Kurgu', path: '/dizi-arsivi/?tur=Bilim+Kurgu' },
  { id: 'fantazi', name: 'Fantazi', path: '/dizi-arsivi/?tur=Fantazi' },
  { id: 'belgesel', name: 'Belgesel', path: '/dizi-arsivi/?tur=Belgesel' },
  { id: 'gizem', name: 'Gizem', path: '/dizi-arsivi/?tur=Gizem' },
];

const seasonEpisodesCache = new Map<string, EpisodeItem[]>();

function cleanTitle(raw: string): string {
  return raw.replace(/\s+izle\s*$/i, '').replace(/\s+/g, ' ').trim();
}

function extractItemsFromDoc(doc: Document, baseUrl: string): MediaItem[] {
  const items: MediaItem[] = [];
  const seen = new Set<string>();

  // Homepage / Archive cards (#list-series-main)
  const mainCards = Array.from(doc.querySelectorAll('[id="list-series-main"]'));
  mainCards.forEach((card, idx) => {
    const linkEl = card.querySelector('a[href]') as HTMLAnchorElement | null;
    const href = linkEl?.getAttribute('href') || '';
    if (!href || seen.has(href)) return;
    seen.add(href);

    const imgEl = card.querySelector('img') as HTMLImageElement | null;
    const rawPoster = imgEl?.getAttribute('data-src') || imgEl?.getAttribute('src') || '';
    const titleRaw =
      card.querySelector('.cat-title-main')?.textContent?.trim() ||
      linkEl?.getAttribute('title') ||
      imgEl?.getAttribute('alt') ||
      `Dizi ${idx + 1}`;
    const imdbRaw = card.querySelector('.cat-imdb-main')?.textContent || '';
    const imdbMatch = imdbRaw.match(/\d+(?:[.,]\d+)?/);

    items.push({
      id: href,
      title: cleanTitle(titleRaw),
      url: resolveUrl(baseUrl, href),
      poster: rawPoster ? resolveUrl(baseUrl, rawPoster) : '',
      rating: imdbMatch ? imdbMatch[0].replace(',', '.') : undefined,
      quality: 'HD',
    });
  });

  // Search (#list-series) & Archive (.single-item) list cards
  if (items.length === 0) {
    const listCards = Array.from(doc.querySelectorAll('[id="list-series"], .single-item'));
    listCards.forEach((card, idx) => {
      const linkEl = card.querySelector('#categorytitle a[href], .cat-img a[href], a[href]') as HTMLAnchorElement | null;
      const href = linkEl?.getAttribute('href') || '';
      if (!href || seen.has(href)) return;
      seen.add(href);

      const imgEl = card.querySelector('.cat-img img, img') as HTMLImageElement | null;
      const rawPoster = imgEl?.getAttribute('data-src') || imgEl?.getAttribute('src') || '';
      const titleRaw =
        card.querySelector('#categorytitle a, #categorytitle')?.textContent?.trim() ||
        imgEl?.getAttribute('alt') ||
        `Dizi ${idx + 1}`;
      const imdbRaw = card.querySelector('#imdbp')?.textContent || '';
      const imdbMatch = imdbRaw.match(/\d+(?:[.,]\d+)?/);
      const yearMatch = card.textContent?.match(/\b(19|20)\d{2}\b/);

      items.push({
        id: href,
        title: cleanTitle(titleRaw),
        url: resolveUrl(baseUrl, href),
        poster: rawPoster ? resolveUrl(baseUrl, rawPoster) : '',
        rating: imdbMatch ? imdbMatch[0].replace(',', '.') : undefined,
        year: yearMatch ? yearMatch[0] : undefined,
        quality: 'HD',
      });
    });
  }

  return items;
}

async function extractStreamFromPlayerUrl(
  playerUrl: string,
  label: string
): Promise<VideoStream | null> {
  try {
    const playerHtml = await fetchText(playerUrl);
    const playerDoc = parseHtml(playerHtml);

    const sourceEl = playerDoc.querySelector(
      'source#diziyouSource[src], source[type*="mpegURL"][src], source[src*=".m3u8"]'
    ) as HTMLSourceElement | null;
    const streamSrc = sourceEl?.getAttribute('src') || '';

    const subtitles: SubtitleTrack[] = [];
    const seenSubUrls = new Set<string>();
    const pushSub = (label: string, rawUrl: string) => {
      const cleaned = rawUrl.trim();
      if (!cleaned) return;
      const fullUrl = resolveUrl(playerUrl, cleaned);
      if (!fullUrl || seenSubUrls.has(fullUrl)) return;
      seenSubUrls.add(fullUrl);
      subtitles.push({ label: label.trim() || 'Altyazı', url: fullUrl });
    };

    playerDoc.querySelectorAll<HTMLTrackElement>('track[src]').forEach((t) => {
      pushSub(t.getAttribute('label') || t.getAttribute('srclang') || 'Altyazı', t.getAttribute('src') || '');
    });

    const trMatch = playerHtml.match(/trUrl\s*:\s*['"]([^'"]+)['"]/i);
    if (trMatch) pushSub('Türkçe', trMatch[1]);
    const enMatch = playerHtml.match(/enUrl\s*:\s*['"]([^'"]+)['"]/i);
    if (enMatch) pushSub('English', enMatch[1]);

    if (subtitles.length === 0) {
      const vttMatches = playerHtml.match(/https?:\/\/[^\s"'<>\\]+\.(?:vtt|srt)(?:[?#][^\s"'<>\\]*)?/gi) || [];
      vttMatches.forEach((u) => {
        const lower = u.toLowerCase();
        const label = lower.includes('/tr.') || lower.includes('tur')
          ? 'Türkçe'
          : lower.includes('/en.') || lower.includes('eng')
            ? 'English'
            : 'Altyazı';
        pushSub(label, u);
      });
    }

    if (streamSrc) {
      return {
        label,
        url: resolveUrl(playerUrl, streamSrc),
        type: 'hls',
        subtitles,
      };
    }

    const m3u8Match = playerHtml.match(/https?:\/\/[^\s"'<>\\]+\.m3u8[^\s"'<>\\]*/);
    if (m3u8Match) {
      return {
        label,
        url: m3u8Match[0],
        type: 'hls',
        subtitles,
      };
    }
  } catch {
    // Ignore missing variant
  }
  return null;
}

function parseSeasonsAndEpisodes(
  doc: Document,
  baseUrl: string,
  seriesUrl: string
): { seasons: SeasonGroup[]; firstEpisodes: EpisodeItem[] } {
  const epAnchors = Array.from(doc.querySelectorAll<HTMLAnchorElement>('#scrollbar-container a[href]'));
  const cleanSeriesUrl = seriesUrl.split('#')[0];
  const seasonOrder: string[] = [];
  const grouped = new Map<string, EpisodeItem[]>();

  epAnchors.forEach((a) => {
    const href = a.getAttribute('href') || '';
    if (!href || href === '#' || href.replace(/\/+$/, '') === baseUrl.replace(/\/+$/, '')) return;
    const baslikEl = a.querySelector('.baslik');
    const rawText = (baslikEl?.textContent || a.textContent || '').replace(/\s+/g, ' ').trim();
    if (!rawText) return;

    const seasonMatch = rawText.match(/(\d+)\.\s*Sezon/i);
    const seasonNum = seasonMatch ? seasonMatch[1] : '1';
    if (!grouped.has(seasonNum)) {
      grouped.set(seasonNum, []);
      seasonOrder.push(seasonNum);
    }

    const fullEpUrl = resolveUrl(baseUrl, href);
    const list = grouped.get(seasonNum)!;
    if (!list.some((ep) => ep.url === fullEpUrl)) {
      list.push({
        title: rawText,
        url: fullEpUrl,
      });
    }
  });

  const seasons: SeasonGroup[] = seasonOrder.map((num) => {
    const sUrl = `${cleanSeriesUrl}#season-${num}`;
    seasonEpisodesCache.set(sUrl, grouped.get(num) || []);
    return {
      name: `${num}. Sezon`,
      url: sUrl,
    };
  });

  const firstSeasonKey = seasons[0]?.url;
  const firstEpisodes = firstSeasonKey ? seasonEpisodesCache.get(firstSeasonKey) || [] : [];
  return { seasons, firstEpisodes };
}

export const diziyouAdapter: SourceAdapter = {
  id: 'diziyou',
  getCategories(): CategoryItem[] {
    return DIZIYOU_CATEGORIES;
  },
  async fetchHome(baseUrl: string): Promise<MediaItem[]> {
    const html = await fetchText(baseUrl);
    const doc = parseHtml(html);
    const items = extractItemsFromDoc(doc, baseUrl);
    if (items.length > 0) return items;
    return this.fetchCategory!(baseUrl, DIZIYOU_CATEGORIES[1].path, 1);
  },
  async fetchCategory(baseUrl: string, categoryPath: string, page = 1): Promise<MediaItem[]> {
    if (!categoryPath) {
      if (page > 1) return [];
      return this.fetchHome(baseUrl);
    }
    const cleanBase = baseUrl.replace(/\/+$/, '');
    const cleanPath = categoryPath.startsWith('/') ? categoryPath : `/${categoryPath}`;
    let url = `${cleanBase}${cleanPath}`;
    if (page > 1) {
      const [pPath, pQuery] = cleanPath.split('?');
      const basePath = pPath.replace(/\/+$/, '');
      url = `${cleanBase}${basePath}/page/${page}/${pQuery ? `?${pQuery}` : ''}`;
    }
    const html = await fetchText(url);
    const doc = parseHtml(html);
    return extractItemsFromDoc(doc, baseUrl);
  },
  async search(baseUrl: string, query: string): Promise<MediaItem[]> {
    const cleanBase = baseUrl.replace(/\/+$/, '');
    const encoded = encodeURIComponent(query.trim()).replace(/%20/g, '+');
    const html = await fetchText(`${cleanBase}/?s=${encoded}`);
    const doc = parseHtml(html);
    return extractItemsFromDoc(doc, baseUrl);
  },
  async fetchDetail(baseUrl: string, item: MediaItem): Promise<MediaDetail> {
    const cleanSeriesUrl = item.url.split('#')[0];
    const html = await fetchText(cleanSeriesUrl);
    const doc = parseHtml(html);

    const h1 = doc.querySelector('h1.title-border, h1')?.textContent?.trim();
    const title = h1 ? cleanTitle(h1) : cleanTitle(item.title);

    const imdbRaw = doc.querySelector('.imdb-logo')?.textContent || '';
    const imdbMatch = imdbRaw.match(/\d+(?:[.,]\d+)?/);
    const rating = imdbMatch ? imdbMatch[0].replace(',', '.') : item.rating;

    const descEl = doc.querySelector('.diziyou_desc');
    let description = 'Açıklama bulunamadı.';
    if (descEl) {
      const clone = descEl.cloneNode(true) as HTMLElement;
      clone.querySelector('#icerikcat2')?.remove();
      const rawDesc = clone.textContent?.replace(/\s+/g, ' ').trim();
      if (rawDesc) description = rawDesc;
    }

    const posterEl = doc.querySelector('.category_image img') as HTMLImageElement | null;
    const posterRaw = posterEl?.getAttribute('data-src') || posterEl?.getAttribute('src') || '';
    const poster = posterRaw ? resolveUrl(baseUrl, posterRaw) : item.poster;

    const metaEl = doc.querySelector('#icerikcat2');
    let metaText = '';
    if (metaEl) {
      const metaClone = metaEl.cloneNode(true) as HTMLElement;
      metaClone.querySelectorAll('script, style, #trailer, .genres').forEach((el) => el.remove());
      metaClone.querySelectorAll('br').forEach((br) => br.replaceWith('\n'));
      metaText = metaClone.textContent || '';
    }
    const yearMatch = metaText.match(/Yapım Yılı:\s*(\d{4})/i);
    const year = yearMatch ? yearMatch[1] : item.year;

    const genreLinks = Array.from(doc.querySelectorAll('#icerikcat2 .genres a, .genres a'));
    const genres =
      genreLinks.length > 0
        ? genreLinks.map((a) => a.textContent?.trim() || '').filter(Boolean)
        : undefined;

    const castMatch = metaText.match(/Oyuncular:\s*([^\n]+)/i);
    const cast = castMatch ? castMatch[1].replace(/\s+/g, ' ').trim() : undefined;

    const { seasons, firstEpisodes } = parseSeasonsAndEpisodes(doc, baseUrl, cleanSeriesUrl);

    return {
      id: item.id,
      title,
      poster,
      description,
      year,
      rating,
      quality: 'HD',
      category: 'Dizi',
      genres,
      cast,
      streams: [],
      seasons,
      activeSeasonUrl: seasons[0]?.url,
      episodes: firstEpisodes,
    };
  },
  async fetchSeasonEpisodes(baseUrl: string, seasonUrl: string): Promise<EpisodeItem[]> {
    const cached = seasonEpisodesCache.get(seasonUrl);
    if (cached) return cached;

    const cleanSeriesUrl = seasonUrl.split('#')[0];
    const html = await fetchText(cleanSeriesUrl);
    const doc = parseHtml(html);
    parseSeasonsAndEpisodes(doc, baseUrl, cleanSeriesUrl);
    return seasonEpisodesCache.get(seasonUrl) || [];
  },
  async fetchEpisodeStreams(baseUrl: string, episodeUrl: string): Promise<VideoStream[]> {
    const html = await fetchText(episodeUrl);
    const doc = parseHtml(html);

    const playerIframe = doc.querySelector(
      'iframe#diziyouPlayer[src], iframe[src*="/player/"]'
    ) as HTMLIFrameElement | null;
    const playerSrc = playerIframe?.getAttribute('src') || '';
    if (!playerSrc) return [];

    const playerUrl = resolveUrl(baseUrl, playerSrc);
    const basePlayerUrl = playerUrl.split(/[?#]/)[0];
    const targets: { url: string; label: string }[] = [];

    const hasSub = Boolean(doc.querySelector('#turkceAltyazili'));
    const hasDub = Boolean(doc.querySelector('#turkceDublaj'));
    const hasEnSub = Boolean(doc.querySelector('#ingilizceAltyazili'));

    if (hasSub || (!hasDub && !hasEnSub)) {
      targets.push({ url: playerUrl, label: 'Türkçe Altyazılı (HD)' });
    }
    if (hasDub && /\.html$/i.test(basePlayerUrl)) {
      targets.push({
        url: basePlayerUrl.replace(/\.html$/i, '_tr.html'),
        label: 'Türkçe Dublaj (HD)',
      });
    }
    if (hasEnSub && /\.html$/i.test(basePlayerUrl)) {
      targets.push({
        url: basePlayerUrl.replace(/\.html$/i, '_enSub.html'),
        label: 'İngilizce Altyazılı (HD)',
      });
    }

    const resolved = await Promise.all(
      targets.map((t) => extractStreamFromPlayerUrl(t.url, t.label))
    );

    const streams: VideoStream[] = [];
    resolved.forEach((s) => {
      if (s && !streams.some((existing) => existing.url === s.url)) {
        streams.push(s);
      }
    });
    return streams;
  },
};
