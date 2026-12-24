import { fetchText, parseHtml, resolveUrl } from '../services/http';
import {
  CategoryItem,
  EpisodeItem,
  MediaDetail,
  MediaItem,
  SeasonGroup,
  SourceAdapter,
  VideoStream,
} from '../types';

const DDIZI_CATEGORIES: CategoryItem[] = [
  { id: 'yeni', name: 'Yeni Bölümler', path: '/' },
  { id: 'yerli', name: 'Yerli Diziler', path: '/__yerli' },
  { id: 'eski', name: 'Eski Diziler', path: '/eski.diziler' },
  { id: 'yabanci', name: 'Yabancı Diziler', path: '/yabanci-dizi-izle2' },
];

interface DdiziSearchEntry {
  ad?: string;
  url?: string;
  resim?: string;
  bolum?: number;
}

const posterBySeriesPathCache = new Map<string, string>();

function normalizeSeriesSlug(url: string): string {
  try {
    const u = new URL(url);
    return u.pathname.replace(/\/+$/, '').toLowerCase();
  } catch {
    return url.trim().toLowerCase();
  }
}

function cleanTitle(raw: string): string {
  return raw
    .replace(/\s+/g, ' ')
    .replace(/\s+son bölüm izle$/i, '')
    .replace(/\s+izle$/i, '')
    .trim();
}

function extractBoxCards(doc: Document, baseUrl: string): MediaItem[] {
  const items: MediaItem[] = [];
  const seen = new Set<string>();

  doc.querySelectorAll('.dizi-boxpost a[href], .dizi-boxpost-cat a[href]').forEach((el, idx) => {
    const a = el as HTMLAnchorElement;
    const href = (a.getAttribute('href') || '').trim();
    if (!href || (!href.includes('/izle/') && !href.includes('/diziler/'))) return;

    const url = resolveUrl(baseUrl, href);
    if (!url || seen.has(url)) return;
    seen.add(url);

    const img = a.querySelector('img');
    const rawPoster = img?.getAttribute('data-src') || img?.getAttribute('src') || '';
    const poster = rawPoster ? resolveUrl(baseUrl, rawPoster) : '';

    const rawTitle =
      img?.getAttribute('alt') ||
      a.getAttribute('title') ||
      a.textContent ||
      `Dizi ${idx + 1}`;
    const title = cleanTitle(rawTitle);

    const badgeText = a.querySelector('.bolum-etiket')?.textContent?.trim();
    const isSeries = url.includes('/diziler/');
    const quality = badgeText || (isSeries ? 'DİZİ' : 'BÖLÜM');

    if (poster) {
      posterBySeriesPathCache.set(normalizeSeriesSlug(url), poster);
    }

    items.push({
      id: url,
      title,
      url,
      poster,
      quality,
    });
  });

  return items;
}

function extractSidebarSeries(doc: Document, baseUrl: string): MediaItem[] {
  const items: MediaItem[] = [];
  const seen = new Set<string>();

  // Harvest posters from homepage episode cards keyed by normalized series name
  const posterByTitleKey = new Map<string, string>();
  doc.querySelectorAll('.dizi-boxpost a[href]').forEach((a) => {
    const img = a.querySelector('img');
    const rawPoster = img?.getAttribute('data-src') || img?.getAttribute('src') || '';
    const alt = (img?.getAttribute('alt') || a.textContent || '').trim();
    if (!rawPoster || !alt) return;
    const baseName = alt
      .replace(/\s+\d+\.?\s*bölüm.*$/i, '')
      .replace(/\s+\d+\s+[a-zçğıöşü]+.*$/i, '')
      .toLowerCase()
      .replace(/[^a-z0-9çğıöşü]+/g, '');
    if (baseName && !posterByTitleKey.has(baseName)) {
      posterByTitleKey.set(baseName, resolveUrl(baseUrl, rawPoster));
    }
  });

  doc.querySelectorAll('.left_sidebar ul.list_ li a[href*="/diziler/"]').forEach((el, idx) => {
    const a = el as HTMLAnchorElement;
    const href = (a.getAttribute('href') || '').trim();
    if (!href) return;
    const url = resolveUrl(baseUrl, href);
    if (!url || seen.has(url)) return;
    seen.add(url);

    const title = cleanTitle(a.textContent || a.getAttribute('title') || `Dizi ${idx + 1}`);
    const titleKey = title.toLowerCase().replace(/[^a-z0-9çğıöşü]+/g, '');
    const poster =
      posterBySeriesPathCache.get(normalizeSeriesSlug(url)) ||
      posterByTitleKey.get(titleKey) ||
      '';

    items.push({
      id: url,
      title,
      url,
      poster,
      quality: 'YERLİ DİZİ',
    });
  });

  return items;
}

function tryDecodePlayerMp4Url(url: string): string | null {
  const m = url.match(/\/player\/mp4\/([A-Za-z0-9+/=_-]+)(?:\.mp4)?(?:[?#]|$)/i);
  if (!m || !m[1]) return null;
  try {
    const b64 = m[1].replace(/-/g, '+').replace(/_/g, '/');
    const decoded = atob(b64).trim();
    if (/^https?:\/\/\S+$/i.test(decoded)) {
      return decoded;
    }
  } catch {
    // Ignore invalid base64
  }
  return null;
}

function getOriginBase(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return url.replace(/\/+$/, '');
  }
}

function extractStreamsFromPlayerHtml(
  html: string,
  playerUrl: string,
  labelPrefix: string
): VideoStream[] {
  const streams: VideoStream[] = [];
  const seen = new Set<string>();
  const playerOrigin = getOriginBase(playerUrl);

  const pushUrl = (rawUrl: string, label: string) => {
    const clean = rawUrl.replace(/\\\//g, '/').trim();
    if (!clean || clean.startsWith('data:')) return;
    const full = resolveUrl(playerOrigin, clean);
    if (!full || !/^https?:\/\//i.test(full)) return;
    if (/\.(?:jpg|jpeg|png|webp|gif|svg|css|js|vtt|srt)(?:[?#]|$)/i.test(full)) return;

    const addOne = (candidateUrl: string, candidateLabel: string) => {
      if (seen.has(candidateUrl)) return;
      seen.add(candidateUrl);
      const isHls = /\.m3u8(?:[?#]|$)/i.test(candidateUrl);
      streams.push({
        label: candidateLabel,
        url: candidateUrl,
        type: isHls ? 'hls' : 'mp4',
      });
    };

    // If ddizi wraps a direct CDN MP4/HLS in /player/mp4/<base64>.mp4, prefer decoded CDN URL first
    const decoded = tryDecodePlayerMp4Url(full);
    if (decoded) {
      addOne(decoded, label);
      addOne(full, `${label} (Yedek)`);
      return;
    }

    addOne(full, label);
  };

  // Match jwplayer sources: [{file:"...", label:"..."}]
  const sourceRegex = /file\s*:\s*["']([^"']+)["'](?:\s*,\s*label\s*:\s*["']([^"']+)["'])?/gi;
  let m: RegExpExecArray | null;
  while ((m = sourceRegex.exec(html)) !== null) {
    const fileUrl = m[1];
    const qualityLabel = m[2]?.trim();
    const lbl =
      qualityLabel && qualityLabel.toLowerCase() !== 'auto'
        ? `${labelPrefix} (${qualityLabel})`
        : labelPrefix;
    pushUrl(fileUrl, lbl);
  }

  // Fallback raw m3u8 / mp4 URLs in script
  const directMediaRegex = /https?:\/\/[^"'\\\s<>]+?\.(?:m3u8|mp4)(?:\?[^"'\\\s<>]*)?/gi;
  while ((m = directMediaRegex.exec(html)) !== null) {
    if (/\.php\?/i.test(m[0])) continue;
    pushUrl(m[0], labelPrefix);
  }

  return streams;
}

async function resolveEpisodeStreamsFromDoc(
  doc: Document,
  episodeUrl: string
): Promise<VideoStream[]> {
  const episodeOrigin = getOriginBase(episodeUrl);
  const iframeUrls: { url: string; label: string }[] = [];
  const seenIframes = new Set<string>();

  const collectIframe = (src: string, label: string) => {
    const full = resolveUrl(episodeOrigin, src.trim());
    if (!full || seenIframes.has(full)) return;
    if (/googlesyndication|doubleclick|yandex|adskeeper|facebook|twitter/i.test(full)) return;
    seenIframes.add(full);
    iframeUrls.push({ url: full, label });
  };

  // Desktop (.http) and mobile (.htt) player iframes
  const desktopIframes = Array.from(doc.querySelectorAll<HTMLIFrameElement>('.video-g .http iframe[src]'));
  const mobileIframes = Array.from(doc.querySelectorAll<HTMLIFrameElement>('.video-g .htt iframe[src]'));
  const allIframes = Array.from(doc.querySelectorAll<HTMLIFrameElement>('.video-g iframe[src], iframe[src*="/player/"]'));

  desktopIframes.forEach((ifr, idx) =>
    collectIframe(ifr.getAttribute('src') || '', idx === 0 ? 'Ana Yayın (HD)' : `Yayın ${idx + 1}`)
  );
  mobileIframes.forEach((ifr, idx) =>
    collectIframe(ifr.getAttribute('src') || '', `Alternatif ${idx + 1}`)
  );
  allIframes.forEach((ifr, idx) =>
    collectIframe(ifr.getAttribute('src') || '', `Kaynak ${idx + 1}`)
  );

  // Also check alternative parts tabs (<div class="parts"><ul><li><a href="...">)
  const partLinks = Array.from(doc.querySelectorAll<HTMLAnchorElement>('.parts a[href]'))
    .map((a) => ({
      url: resolveUrl(episodeOrigin, (a.getAttribute('href') || '').trim()),
      label: (a.textContent || '').replace(/\s+/g, ' ').trim(),
    }))
    .filter((p) => p.url && p.url !== episodeUrl && p.url.includes('/izle/') && !/fragman/i.test(p.label))
    .slice(0, 3);

  const streams: VideoStream[] = [];
  const seenUrls = new Set<string>();

  const appendStreams = (list: VideoStream[]) => {
    for (const s of list) {
      if (!seenUrls.has(s.url)) {
        seenUrls.add(s.url);
        streams.push(s);
      }
    }
  };

  for (const target of iframeUrls) {
    // YouTube / Vimeo / Dailymotion embeds play directly as iframes
    if (/youtube\.com\/embed\/|youtu\.be\/|dailymotion\.com\/embed\/|ok\.ru\/videoembed\//i.test(target.url)) {
      const embedUrl =
        /youtube\.com\/embed\//i.test(target.url) && !target.url.includes('autoplay=')
          ? `${target.url}${target.url.includes('?') ? '&' : '?'}autoplay=1`
          : target.url;
      appendStreams([{ label: target.label || 'YouTube Oynatıcı', url: embedUrl, type: 'iframe' }]);
      continue;
    }
    try {
      const playerHtml = await fetchText(target.url, episodeUrl);
      const extracted = extractStreamsFromPlayerHtml(playerHtml, target.url, target.label);
      appendStreams(extracted);
    } catch {
      // Try next iframe
    }
  }

  // If primary page only had Fragman or no direct stream, also resolve part tabs
  if (streams.length === 0 && partLinks.length > 0) {
    for (const part of partLinks) {
      try {
        const partHtml = await fetchText(part.url, episodeUrl);
        const partDoc = parseHtml(partHtml);
        const ifr = partDoc.querySelector<HTMLIFrameElement>('.video-g iframe[src], iframe[src*="/player/"]');
        const src = ifr?.getAttribute('src');
        if (!src) continue;
        const playerUrl = resolveUrl(getOriginBase(part.url), src);
        const playerHtml = await fetchText(playerUrl, part.url);
        const extracted = extractStreamsFromPlayerHtml(playerHtml, playerUrl, part.label || 'Yayın');
        appendStreams(extracted);
      } catch {
        // Ignore
      }
    }
  }

  if (streams.length === 0 && iframeUrls.length > 0) {
    streams.push({
      label: 'Web Oynatıcı',
      url: iframeUrls[0].url,
      type: 'iframe',
    });
  }

  // Prefer non-fragman HLS (.m3u8) streams first (much more reliable on TV & mobile than MP4)
  streams.sort((a, b) => {
    const score = (s: VideoStream) => {
      let sc = 0;
      if (s.type === 'hls') sc += 20;
      else if (s.type === 'mp4') sc += 10;
      const hint = `${s.label} ${s.url}`;
      if (/1080|full\s*hd|2400\.mp4/i.test(hint)) sc += 8;
      else if (/720|1500\.mp4|1200\.mp4/i.test(hint)) sc += 6;
      else if (/480|800\.mp4/i.test(hint)) sc += 3;
      else if (/360|270|240|144|400\.mp4/i.test(hint)) sc -= 4;
      if (/fragman/i.test(s.url)) sc -= 15;
      if (s.label.includes('Yedek')) sc -= 3;
      return sc;
    };
    return score(b) - score(a);
  });

  return streams;
}

function extractSeriesEpisodesAndPages(
  doc: Document,
  seriesUrl: string,
  baseUrl: string
): { episodes: EpisodeItem[]; seasons: SeasonGroup[]; poster: string; description: string } {
  const episodes: EpisodeItem[] = [];
  const seenEp = new Set<string>();
  let poster = '';
  let description = '';

  doc.querySelectorAll('.dizi-boxpost-cat').forEach((box, idx) => {
    const a = box.querySelector<HTMLAnchorElement>('a[href*="/izle/"]');
    if (!a) return;
    const epUrl = resolveUrl(baseUrl, (a.getAttribute('href') || '').trim());
    if (!epUrl || seenEp.has(epUrl)) return;
    seenEp.add(epUrl);

    const img = a.querySelector('img');
    const rawPoster = img?.getAttribute('data-src') || img?.getAttribute('src') || '';
    if (!poster && rawPoster) {
      poster = resolveUrl(baseUrl, rawPoster);
    }
    if (!description) {
      const pText = box.querySelector('p')?.textContent?.replace(/\s+/g, ' ').trim();
      if (pText) description = pText;
    }

    const badge = a.querySelector('.bolum-etiket')?.textContent?.trim();
    const rawTitle = img?.getAttribute('alt') || a.getAttribute('title') || a.textContent || `Bölüm ${idx + 1}`;
    const title = badge ? cleanTitle(rawTitle) : cleanTitle(rawTitle);

    episodes.push({
      title,
      url: epUrl,
    });
  });

  // Map series pagination (/sayfa-0, /sayfa-1, ...) into SeasonGroup tabs so older episodes are reachable
  const seasons: SeasonGroup[] = [];
  const seenPages = new Set<string>();
  doc.querySelectorAll<HTMLAnchorElement>('ul.pagination a[href*="/sayfa-"]').forEach((a) => {
    const labelText = (a.textContent || '').trim();
    if (!/^\d+$/.test(labelText)) return;
    const pageUrl = resolveUrl(baseUrl, (a.getAttribute('href') || '').trim());
    if (!pageUrl || seenPages.has(pageUrl)) return;
    seenPages.add(pageUrl);
    seasons.push({
      name: `Sayfa ${labelText}`,
      url: pageUrl,
    });
  });

  if (seasons.length === 0 && episodes.length > 0) {
    seasons.push({ name: 'Bölümler', url: seriesUrl });
  }

  return { episodes, seasons, poster, description };
}

export const ddiziAdapter: SourceAdapter = {
  id: 'ddizi',

  getCategories(): CategoryItem[] {
    return DDIZI_CATEGORIES;
  },

  async fetchHome(baseUrl: string, page = 1): Promise<MediaItem[]> {
    const cleanBase = baseUrl.replace(/\/+$/, '');
    const url = page <= 1 ? `${cleanBase}/` : `${cleanBase}/l.php?sayfa=${page}`;
    const html = await fetchText(url, `${cleanBase}/`);
    const doc = parseHtml(html);
    return extractBoxCards(doc, cleanBase);
  },

  async fetchCategory(baseUrl: string, categoryPath: string, page = 1): Promise<MediaItem[]> {
    const cleanBase = baseUrl.replace(/\/+$/, '');
    if (categoryPath === '/' || categoryPath === '/yeni-eklenenler11') {
      return this.fetchHome(cleanBase, page);
    }
    if (categoryPath === '/__yerli') {
      if (page > 1) return [];
      const html = await fetchText(`${cleanBase}/`);
      const doc = parseHtml(html);
      return extractSidebarSeries(doc, cleanBase);
    }

    const cleanPath = categoryPath.replace(/\/+$/, '');
    const url = page <= 1 ? `${cleanBase}${cleanPath}` : `${cleanBase}${cleanPath}/${page}`;
    const html = await fetchText(url, `${cleanBase}/`);
    const doc = parseHtml(html);
    return extractBoxCards(doc, cleanBase);
  },

  async search(baseUrl: string, query: string): Promise<MediaItem[]> {
    const cleanBase = baseUrl.replace(/\/+$/, '');
    const trimmed = query.trim();
    if (!trimmed) return [];

    try {
      const jsonText = await fetchText(
        `${cleanBase}/ara-ajax.php?v=3&q=${encodeURIComponent(trimmed)}`,
        `${cleanBase}/`
      );
      const parsed = JSON.parse(jsonText) as DdiziSearchEntry[];
      if (Array.isArray(parsed)) {
        const items: MediaItem[] = [];
        const seen = new Set<string>();
        for (const entry of parsed) {
          if (!entry.url || !entry.ad) continue;
          const url = resolveUrl(cleanBase, entry.url);
          if (!url || seen.has(url)) continue;
          seen.add(url);
          const poster = entry.resim ? resolveUrl(cleanBase, entry.resim) : '';
          if (poster) {
            posterBySeriesPathCache.set(normalizeSeriesSlug(url), poster);
          }
          items.push({
            id: url,
            title: cleanTitle(entry.ad),
            url,
            poster,
            quality: entry.bolum && entry.bolum > 0 ? `${entry.bolum} Bölüm` : 'DİZİ',
          });
        }
        return items;
      }
    } catch {
      // Fallback below
    }

    // Fallback: filter current yerli + homepage items if ajax search fails
    const homeItems = await this.fetchHome(cleanBase, 1);
    const qLower = trimmed.toLowerCase();
    return homeItems.filter((item) => item.title.toLowerCase().includes(qLower));
  },

  async fetchDetail(baseUrl: string, item: MediaItem): Promise<MediaDetail> {
    const cleanBase = baseUrl.replace(/\/+$/, '');
    const html = await fetchText(item.url, `${cleanBase}/`);
    const doc = parseHtml(html);

    // Case 1: Series page (/diziler/<id>/<slug>)
    if (item.url.includes('/diziler/')) {
      const { episodes, seasons, poster, description } = extractSeriesEpisodesAndPages(
        doc,
        item.url,
        cleanBase
      );
      return {
        id: item.id,
        title: item.title,
        poster: item.poster || poster,
        description: description || `${item.title} tüm bölümleri.`,
        quality: 'HD',
        category: 'Yerli / Yabancı Dizi',
        language: 'Türkçe',
        streams: [],
        seasons,
        activeSeasonUrl: seasons[0]?.url || item.url,
        episodes,
      };
    }

    // Case 2: Episode watch page (/izle/<id>/<slug>.htm)
    const streams = await resolveEpisodeStreamsFromDoc(doc, item.url);
    const metaDesc =
      doc.querySelector('.dizi_content')?.textContent?.replace(/\s+/g, ' ').trim() ||
      doc.querySelector('meta[name="description"]')?.getAttribute('content') ||
      '';

    // Also try to locate the parent series page so the user can browse other episodes
    const seriesAnchor =
      doc.querySelector<HTMLAnchorElement>('.breadcrumbX a[href*="/diziler/"]') ||
      doc.querySelector<HTMLAnchorElement>('.dizi_content a[href*="/diziler/"]');
    const seriesHref = seriesAnchor?.getAttribute('href')?.trim() || '';
    let episodes: EpisodeItem[] | undefined;
    let seasons: SeasonGroup[] | undefined;
    let activeSeasonUrl: string | undefined;

    if (seriesHref) {
      const seriesUrl = resolveUrl(cleanBase, seriesHref);
      try {
        const seriesHtml = await fetchText(seriesUrl, item.url);
        const seriesDoc = parseHtml(seriesHtml);
        const parsedSeries = extractSeriesEpisodesAndPages(seriesDoc, seriesUrl, cleanBase);
        if (parsedSeries.episodes.length > 0) {
          episodes = parsedSeries.episodes;
          seasons = parsedSeries.seasons;
          activeSeasonUrl = parsedSeries.seasons[0]?.url || seriesUrl;
        }
      } catch {
        // Optional sibling episode list
      }
    }

    return {
      id: item.id,
      title: item.title,
      poster: item.poster,
      description: metaDesc || `${item.title} izle.`,
      quality: 'HD',
      category: 'Dizi',
      language: 'Türkçe',
      streams,
      seasons,
      activeSeasonUrl,
      episodes,
    };
  },

  async fetchSeasonEpisodes(baseUrl: string, seasonUrl: string): Promise<EpisodeItem[]> {
    const cleanBase = baseUrl.replace(/\/+$/, '');
    const html = await fetchText(seasonUrl, `${cleanBase}/`);
    const doc = parseHtml(html);
    return extractSeriesEpisodesAndPages(doc, seasonUrl, cleanBase).episodes;
  },

  async fetchEpisodeStreams(baseUrl: string, episodeUrl: string): Promise<VideoStream[]> {
    const cleanBase = baseUrl.replace(/\/+$/, '');
    const html = await fetchText(episodeUrl, `${cleanBase}/`);
    const doc = parseHtml(html);
    return resolveEpisodeStreamsFromDoc(doc, episodeUrl);
  },
};
