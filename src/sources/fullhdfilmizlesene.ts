import { fetchText, parseHtml, resolveUrl } from '../services/http';
import { MediaDetail, MediaItem, SourceAdapter, SubtitleTrack, VideoStream } from '../types';

function rot13(str: string): string {
  return str.replace(/[a-zA-Z]/g, (c) => {
    const base = c <= 'Z' ? 90 : 122;
    const code = c.charCodeAt(0) + 13;
    return String.fromCharCode(base >= code ? code : code - 26);
  });
}

function decodeBase64Utf8(b64: string): string {
  try {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return new TextDecoder('utf-8').decode(bytes);
  } catch {
    try {
      return atob(b64);
    } catch {
      return '';
    }
  }
}

function decodeScxUrl(encoded: string): string {
  if (!encoded) return '';
  if (encoded.startsWith('http://') || encoded.startsWith('https://') || encoded.startsWith('//')) {
    return encoded;
  }
  return decodeBase64Utf8(rot13(encoded));
}

function decodeRapidvidP8(p8: string): { cm?: string; tm?: string; ct?: { file?: string; label?: string }[] } | null {
  try {
    const reversed = p8.split('').reverse().join('');
    const e = atob(reversed);
    let n = '';
    for (let i = 0; i < e.length; i++) {
      const a = 'K9L'[i % 3];
      const code = e.charCodeAt(i) - ((a.charCodeAt(0) % 5) + 1);
      n += String.fromCharCode(code);
    }
    const jsonStr = decodeBase64Utf8(n);
    return JSON.parse(jsonStr);
  } catch {
    return null;
  }
}

async function resolveRapidvidStreams(
  embedUrl: string,
  referer: string,
  label: string
): Promise<VideoStream[]> {
  try {
    const html = await fetchText(embedUrl, referer);
    const match = html.match(/window\._p8\s*=\s*['"]([^'"]+)['"]/);
    if (!match) return [];

    const data = decodeRapidvidP8(match[1]);
    if (!data) return [];

    const subtitles: SubtitleTrack[] = (data.ct || [])
      .filter((t) => Boolean(t.file))
      .map((t) => ({
        label: (t.label || 'Altyazı').trim(),
        url: t.file!,
      }));

    const out: VideoStream[] = [];
    if (data.cm) {
      out.push({
        label: `${label} (HD HLS)`,
        url: data.cm,
        type: 'hls',
        subtitles,
      });
    }
    if (data.tm && data.tm !== data.cm) {
      out.push({
        label: `${label} (Yedek HLS)`,
        url: data.tm,
        type: 'hls',
        subtitles,
      });
    }
    return out;
  } catch {
    return [];
  }
}

function extractItemsFromDoc(doc: Document, baseUrl: string): MediaItem[] {
  const cards = Array.from(doc.querySelectorAll('li.film, article.film, .movie-item, .poster'));
  const items: MediaItem[] = [];

  cards.forEach((card, index) => {
    const linkEl = card.querySelector('a[href]') as HTMLAnchorElement | null;
    const titleEl = card.querySelector('.film-title, .title, .tt, h2, h3, img') as HTMLElement | null;
    const imgEl = card.querySelector('img') as HTMLImageElement | null;
    const qualityEl = card.querySelector('.kalite, .quality, .hd') as HTMLElement | null;
    const ratingEl = card.querySelector('.imdb, .rating') as HTMLElement | null;
    const yearEl = card.querySelector('.yil, .year') as HTMLElement | null;

    const href = linkEl?.getAttribute('href') || '';
    if (!href) return;

    const title =
      titleEl?.getAttribute('alt') ||
      titleEl?.textContent?.trim() ||
      linkEl?.getAttribute('title') ||
      `Film ${index + 1}`;

    const srcsetFirst = (imgEl?.getAttribute('data-srcset') || '').split(',')[0]?.trim().split(' ')[0] || '';
    const posterRaw =
      imgEl?.getAttribute('data-src') ||
      imgEl?.getAttribute('data-lazy-src') ||
      srcsetFirst ||
      imgEl?.getAttribute('src') ||
      '';

    items.push({
      id: href,
      title,
      url: resolveUrl(baseUrl, href),
      poster: resolveUrl(baseUrl, posterRaw),
      quality: qualityEl?.textContent?.trim(),
      rating: ratingEl?.textContent?.trim(),
      year: yearEl?.textContent?.trim(),
    });
  });

  return items;
}

interface ScxEntry {
  tt?: string;
  sx?: {
    p?: string[];
    t?: string[];
  };
}

function extractScxRawEntries(html: string, baseUrl: string): { label: string; url: string }[] {
  const entries: { label: string; url: string }[] = [];
  const match = html.match(/var\s+scx\s*=\s*(\{[\s\S]*?\});/);
  if (!match) return entries;

  try {
    const scx = JSON.parse(match[1]) as Record<string, ScxEntry>;
    for (const [key, entry] of Object.entries(scx)) {
      const labelBase = entry.tt ? decodeBase64Utf8(entry.tt) : key;
      const parts = entry.sx?.p || [];
      const trailers = entry.sx?.t || [];

      parts.forEach((raw, idx) => {
        const decoded = decodeScxUrl(raw);
        if (!decoded) return;
        entries.push({
          label: parts.length > 1 ? `${labelBase} - Parça ${idx + 1}` : labelBase,
          url: resolveUrl(baseUrl, decoded),
        });
      });

      trailers.forEach((raw, idx) => {
        const decoded = decodeScxUrl(raw);
        if (!decoded) return;
        entries.push({
          label: trailers.length > 1 ? `${labelBase} ${idx + 1}` : labelBase,
          url: resolveUrl(baseUrl, decoded),
        });
      });
    }
  } catch {
    // Ignore malformed scx JSON
  }

  return entries;
}

export const fullhdFilmizleseneAdapter: SourceAdapter = {
  id: 'fullhdfilmizlesene',
  async fetchHome(baseUrl: string, page = 1): Promise<MediaItem[]> {
    const url = page > 1 ? `${baseUrl.replace(/\/+$/, '')}/page/${page}/` : baseUrl;
    const html = await fetchText(url);
    const doc = parseHtml(html);
    return extractItemsFromDoc(doc, baseUrl);
  },
  async search(baseUrl: string, query: string): Promise<MediaItem[]> {
    const cleanBase = baseUrl.replace(/\/+$/, '');
    const url = `${cleanBase}/arama/${encodeURIComponent(query)}`;
    const html = await fetchText(url);
    const doc = parseHtml(html);
    return extractItemsFromDoc(doc, baseUrl);
  },
  async fetchDetail(baseUrl: string, item: MediaItem): Promise<MediaDetail> {
    const html = await fetchText(item.url);
    const doc = parseHtml(html);

    const descEl = doc.querySelector('.film-ozet, .ozet, .description, [itemprop="description"]');
    const description = descEl?.textContent?.trim() || 'Açıklama bulunamadı.';

    const streams: VideoStream[] = [];
    const scxEntries = extractScxRawEntries(html, baseUrl);

    for (const entry of scxEntries) {
      if (entry.url.includes('rapidvid')) {
        const resolved = await resolveRapidvidStreams(entry.url, `${baseUrl.replace(/\/+$/, '')}/`, entry.label);
        if (resolved.length > 0) {
          streams.push(...resolved);
          continue;
        }
      }
      const isHls = entry.url.includes('.m3u8');
      streams.push({
        label: entry.label,
        url: entry.url,
        type: isHls ? 'hls' : 'iframe',
      });
    }

    const iframes = Array.from(doc.querySelectorAll('iframe[src], iframe[data-src]'));
    iframes.forEach((iframe, idx) => {
      const src = iframe.getAttribute('src') || iframe.getAttribute('data-src') || '';
      if (!src || src.includes('facebook') || src.includes('google')) return;
      const fullSrc = resolveUrl(baseUrl, src);
      if (streams.some((s) => s.url === fullSrc)) return;
      const isHls = fullSrc.includes('.m3u8');
      streams.push({
        label: `Kaynak ${idx + 1}`,
        url: fullSrc,
        type: isHls ? 'hls' : 'iframe',
      });
    });

    const m3u8Matches = html.match(/https?:\/\/[^\s"'<>\\]+\.m3u8[^\s"'<>\\]*/g) || [];
    m3u8Matches.slice(0, 3).forEach((m3u8Url, idx) => {
      if (!streams.some((s) => s.url === m3u8Url)) {
        streams.unshift({
          label: `Direkt HLS ${idx + 1}`,
          url: m3u8Url,
          type: 'hls',
        });
      }
    });

    return {
      id: item.id,
      title: item.title,
      poster: item.poster,
      description,
      year: item.year,
      rating: item.rating,
      streams,
    };
  },
};
