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

const DIZILIFE_CATEGORIES: CategoryItem[] = [
  { id: 'latest', name: 'Yeniler', path: '/son-eklenenler' },
  { id: 'diziler', name: 'Diziler', path: '/diziler' },
  { id: 'filmler', name: 'Filmler', path: '/filmler' },
  { id: 'aile', name: 'Aile', path: '/tur/aile' },
  { id: 'animasyon', name: 'Animasyon', path: '/tur/animasyon' },
  { id: 'trend', name: 'Trend', path: '/trend' },
  { id: 'komedi', name: 'Komedi', path: '/tur/komedi' },
  { id: 'macera', name: 'Macera', path: '/tur/macera' },
  { id: 'aksiyon', name: 'Aksiyon', path: '/tur/aksiyon' },
  { id: 'bilim-kurgu', name: 'Bilim Kurgu', path: '/tur/bilim-kurgu' },
  { id: 'fantastik', name: 'Bilim Kurgu & Fantazi', path: '/tur/bilim-kurgu-fantazi' },
  { id: 'belgesel', name: 'Belgesel', path: '/tur/belgesel' },
  { id: 'gizem', name: 'Gizem', path: '/tur/gizem' },
  { id: 'tarih', name: 'Tarih', path: '/tur/tarih' },
];

const seasonEpisodesCache = new Map<string, EpisodeItem[]>();

function decodeReversedBase64(encoded: string): string {
  if (!encoded) return '';
  try {
    const bin = atob(encoded.split('').reverse().join(''));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return new TextDecoder('utf-8').decode(bytes);
  } catch {
    try {
      return atob(encoded.split('').reverse().join(''));
    } catch {
      return '';
    }
  }
}

function decryptUxPlayerHtml(embedHtml: string): string {
  const match = embedHtml.match(
    /\[\s*([^\]]+)\s*\]\.join\(['"]['"]\)\s*;\s*var\s+[^=]+=[a-zA-Z0-9_$]+\("([^"]+)"\);\s*var\s+[^=]+=[a-zA-Z0-9_$]+\("([^"]*)"\);\s*var\s+[^=]+=[a-zA-Z0-9_$]+\("([^"]*)"\)/
  );
  if (!match) return '';

  try {
    const placeholder = match[1]
      .split(',')
      .map((part) => part.trim().replace(/^["']|["']$/g, ''))
      .join('');
    const cipher = decodeReversedBase64(match[2]);
    const key = decodeReversedBase64(match[3]);
    const replacement = decodeReversedBase64(match[4]);
    if (!cipher || !key) return '';

    const decrypted = CryptoJS.AES.decrypt(cipher, key).toString(CryptoJS.enc.Utf8);
    if (!decrypted) return '';
    return placeholder ? decrypted.replace(placeholder, replacement) : decrypted;
  } catch {
    return '';
  }
}

function extractCardsFromDoc(doc: Document, baseUrl: string): MediaItem[] {
  const items: MediaItem[] = [];
  const seen = new Set<string>();

  doc.querySelectorAll('article.media-card').forEach((article, idx) => {
    const anchor = article.closest('a[href]') as HTMLAnchorElement | null;
    const href = anchor?.getAttribute('href') || '';
    if (!href || href.includes('/bolum/')) return;
    if (!href.includes('/film/') && !href.includes('/dizi/')) return;

    const url = resolveUrl(baseUrl, href);
    if (!url || seen.has(url)) return;
    seen.add(url);

    const imgEl = article.querySelector('img') as HTMLImageElement | null;
    const rawPoster = imgEl?.getAttribute('data-src') || imgEl?.getAttribute('src') || '';
    const rawTitle =
      imgEl?.getAttribute('alt')?.trim() ||
      article.querySelector('.font-display')?.textContent?.trim() ||
      `İçerik ${idx + 1}`;
    const ratingMatch = article.querySelector('.text-gold')?.textContent?.match(/\d+(?:[.,]\d+)?/);
    const yearMatch = article.textContent?.match(/\b(19|20)\d{2}\b/);
    const badgeEl = article.querySelector('span.uppercase');
    const quality = badgeEl?.textContent?.trim() || (url.includes('/dizi/') ? 'DİZİ' : 'FİLM');

    items.push({
      id: url,
      title: rawTitle.replace(/\s+/g, ' ').trim(),
      url,
      poster: rawPoster ? resolveUrl(baseUrl, rawPoster) : '',
      rating: ratingMatch ? ratingMatch[0].replace(',', '.') : undefined,
      year: yearMatch ? yearMatch[0] : undefined,
      quality,
    });
  });

  return items;
}

async function extractHlsSubtitles(masterUrl: string): Promise<SubtitleTrack[]> {
  const tracks: SubtitleTrack[] = [];
  try {
    const masterText = await fetchText(masterUrl);
    const lines = masterText.split(/\r?\n/);
    const subEntries: { label: string; playlistUrl: string }[] = [];

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line.startsWith('#EXT-X-MEDIA:') || !line.includes('TYPE=SUBTITLES')) continue;
      const uriMatch = line.match(/URI="([^"]+)"/i);
      if (!uriMatch || !uriMatch[1]) continue;
      const nameMatch = line.match(/NAME="([^"]+)"/i);
      const langMatch = line.match(/LANGUAGE="([^"]+)"/i);
      const label = (nameMatch?.[1] || langMatch?.[1] || 'Altyazı').trim();
      const playlistUrl = new URL(uriMatch[1], masterUrl).toString();
      if (!subEntries.some((s) => s.playlistUrl === playlistUrl)) {
        subEntries.push({ label, playlistUrl });
      }
    }

    const resolved = await Promise.all(
      subEntries.map(async (entry): Promise<SubtitleTrack | null> => {
        if (/\.vtt(?:[?#]|$)/i.test(entry.playlistUrl)) {
          return { label: entry.label, url: entry.playlistUrl };
        }
        try {
          const subM3u8 = await fetchText(entry.playlistUrl);
          const vttLine = subM3u8
            .split(/\r?\n/)
            .map((l) => l.trim())
            .find((l) => l && !l.startsWith('#'));
          if (!vttLine) return null;
          return {
            label: entry.label,
            url: new URL(vttLine, entry.playlistUrl).toString(),
          };
        } catch {
          return null;
        }
      })
    );

    resolved.forEach((t) => {
      if (t && !tracks.some((existing) => existing.url === t.url)) {
        tracks.push(t);
      }
    });
  } catch {
    // Ignore optional subtitle extraction failure
  }
  return tracks;
}

async function resolveDiziLifePlayer(embedUrl: string, pageReferer: string): Promise<VideoStream[]> {
  const streams: VideoStream[] = [];
  try {
    const embedHtml = await fetchText(embedUrl, pageReferer);
    const playerHtml = decryptUxPlayerHtml(embedHtml) || embedHtml;
    const fileMatch = playerHtml.match(/file\s*:\s*["']([^"']+\.m3u8[^"']*)["']/i);
    if (!fileMatch || !fileMatch[1]) return streams;

    const masterUrl = resolveUrl(embedUrl, fileMatch[1]);
    const subtitles = await extractHlsSubtitles(masterUrl);
    streams.push({
      label: 'HD (Ses / Altyazılı)',
      url: masterUrl,
      type: 'hls',
      subtitles,
    });
  } catch {
    // Return empty so caller can handle cleanly
  }
  return streams;
}

function parseJsonLd(doc: Document): {
  description?: string;
  genres?: string[];
  cast?: string;
} {
  const scripts = Array.from(doc.querySelectorAll('script[type="application/ld+json"]'));
  for (const script of scripts) {
    try {
      const parsed = JSON.parse(script.textContent || '{}') as {
        description?: string;
        genre?: string[] | string;
        actor?: { name?: string }[];
      };
      const genres = Array.isArray(parsed.genre)
        ? parsed.genre.filter(Boolean)
        : typeof parsed.genre === 'string' && parsed.genre
          ? [parsed.genre]
          : undefined;
      const actors = Array.isArray(parsed.actor)
        ? parsed.actor.map((a) => a.name?.trim() || '').filter(Boolean)
        : [];
      if (parsed.description || genres || actors.length > 0) {
        return {
          description: parsed.description?.trim(),
          genres,
          cast: actors.length > 0 ? actors.slice(0, 10).join(', ') : undefined,
        };
      }
    } catch {
      // Ignore invalid JSON-LD
    }
  }
  return {};
}

function parseSeasonsAndEpisodes(
  doc: Document,
  baseUrl: string,
  seriesUrl: string
): { seasons: SeasonGroup[]; firstEpisodes: EpisodeItem[] } {
  const cleanSeriesUrl = seriesUrl.split('#')[0];
  const bySeason = new Map<number, Map<number, EpisodeItem>>();

  doc.querySelectorAll<HTMLAnchorElement>('a[href*="/sezon/"][href*="/bolum/"]').forEach((a) => {
    const href = a.getAttribute('href') || '';
    const match = href.match(/\/sezon\/(\d+)\/bolum\/(\d+)/i);
    if (!match) return;

    const sNum = Number(match[1]);
    const eNum = Number(match[2]);
    const fullUrl = resolveUrl(baseUrl, href);
    const rawText = (a.textContent || '').replace(/play_arrow/gi, '').replace(/\s+/g, ' ').trim();
    const isWatchFirstBtn = /^İlk Bölümü İzle$/i.test(rawText);

    if (!bySeason.has(sNum)) {
      bySeason.set(sNum, new Map());
    }
    const epMap = bySeason.get(sNum)!;
    const existing = epMap.get(eNum);
    if (!existing || (existing.title === `${eNum}. Bölüm` && !isWatchFirstBtn)) {
      let label = `${eNum}. Bölüm`;
      if (rawText && !isWatchFirstBtn) {
        const subMatch = rawText.match(/^\d+\.\s*Bölüm(?:\s*•\s*\d+\s*dk)?\s*(.*)$/i);
        const extra = subMatch ? subMatch[1].trim() : '';
        if (extra && !/^(\d+\.\s*Bölüm)$/i.test(extra)) {
          label = `${eNum}. Bölüm - ${extra.slice(0, 42)}`;
        }
      }
      epMap.set(eNum, { title: label, url: fullUrl });
    }
  });

  const sortedSeasons = Array.from(bySeason.keys()).sort((a, b) => a - b);
  const seasons: SeasonGroup[] = sortedSeasons.map((sNum) => {
    const sUrl = `${cleanSeriesUrl}#season-${sNum}`;
    const epMap = bySeason.get(sNum)!;
    const eps = Array.from(epMap.keys())
      .sort((a, b) => a - b)
      .map((eNum) => epMap.get(eNum)!);
    seasonEpisodesCache.set(sUrl, eps);
    return { name: `${sNum}. Sezon`, url: sUrl };
  });

  const firstSeasonUrl = seasons[0]?.url;
  const firstEpisodes = firstSeasonUrl ? seasonEpisodesCache.get(firstSeasonUrl) || [] : [];
  return { seasons, firstEpisodes };
}

export const dizilifeAdapter: SourceAdapter = {
  id: 'dizilife',
  getCategories(): CategoryItem[] {
    return DIZILIFE_CATEGORIES;
  },
  async fetchHome(baseUrl: string, page = 1): Promise<MediaItem[]> {
    const cleanBase = baseUrl.replace(/\/+$/, '');
    const url = page > 1 ? `${cleanBase}/son-eklenenler?page=${page}` : `${cleanBase}/son-eklenenler`;
    const html = await fetchText(url);
    const doc = parseHtml(html);
    return extractCardsFromDoc(doc, baseUrl);
  },
  async fetchCategory(baseUrl: string, categoryPath: string, page = 1): Promise<MediaItem[]> {
    if (!categoryPath) {
      return this.fetchHome(baseUrl, page);
    }
    const cleanBase = baseUrl.replace(/\/+$/, '');
    const cleanPath = categoryPath.startsWith('/') ? categoryPath : `/${categoryPath}`;
    const sep = cleanPath.includes('?') ? '&' : '?';
    const url = page > 1 ? `${cleanBase}${cleanPath}${sep}page=${page}` : `${cleanBase}${cleanPath}`;
    const html = await fetchText(url);
    const doc = parseHtml(html);
    return extractCardsFromDoc(doc, baseUrl);
  },
  async search(baseUrl: string, query: string): Promise<MediaItem[]> {
    const cleanBase = baseUrl.replace(/\/+$/, '');
    const html = await fetchText(`${cleanBase}/ara?q=${encodeURIComponent(query.trim())}`);
    const doc = parseHtml(html);
    return extractCardsFromDoc(doc, baseUrl);
  },
  async fetchDetail(baseUrl: string, item: MediaItem): Promise<MediaDetail> {
    const cleanUrl = item.url.split('#')[0];
    const html = await fetchText(cleanUrl);
    const doc = parseHtml(html);

    const h1 = doc.querySelector('h1')?.textContent?.replace(/\s+/g, ' ').trim();
    const title = h1 || item.title;
    const ld = parseJsonLd(doc);
    const ogDesc = doc.querySelector('meta[property="og:description"]')?.getAttribute('content')?.trim();
    const description = ld.description || ogDesc || 'Açıklama bulunamadı.';

    const ogImg = doc.querySelector('meta[property="og:image"]')?.getAttribute('content') || '';
    const poster = item.poster || (ogImg ? resolveUrl(baseUrl, ogImg) : '');

    const isSeries = cleanUrl.includes('/dizi/') && !cleanUrl.includes('/bolum/');
    if (isSeries) {
      const { seasons, firstEpisodes } = parseSeasonsAndEpisodes(doc, baseUrl, cleanUrl);
      return {
        id: item.id,
        title,
        poster,
        description,
        year: item.year,
        rating: item.rating,
        quality: 'DİZİ',
        category: 'Dizi',
        genres: ld.genres,
        cast: ld.cast,
        streams: [],
        seasons,
        activeSeasonUrl: seasons[0]?.url,
        episodes: firstEpisodes,
      };
    }

    const iframeEl = doc.querySelector('#player iframe[src], iframe[src*="/player/"]') as HTMLIFrameElement | null;
    const embedSrc = iframeEl?.getAttribute('src') || '';
    const streams = embedSrc
      ? await resolveDiziLifePlayer(resolveUrl(baseUrl, embedSrc), cleanUrl)
      : [];

    return {
      id: item.id,
      title,
      poster,
      description,
      year: item.year,
      rating: item.rating,
      quality: item.quality || 'HD',
      category: 'Film',
      genres: ld.genres,
      cast: ld.cast,
      streams,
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
    const iframeEl = doc.querySelector('#player iframe[src], iframe[src*="/player/"]') as HTMLIFrameElement | null;
    const embedSrc = iframeEl?.getAttribute('src') || '';
    if (!embedSrc) return [];
    return resolveDiziLifePlayer(resolveUrl(baseUrl, embedSrc), episodeUrl);
  },
};
