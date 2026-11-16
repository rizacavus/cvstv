import { fetchText, parseHtml, resolveUrl } from '../services/http';
import { CategoryItem, MediaDetail, MediaItem, SourceAdapter, SubtitleTrack, VideoStream } from '../types';

const FULLHD_CATEGORIES: CategoryItem[] = [
  { id: 'all', name: 'Tümü', path: '' },
  { id: 'dublaj', name: 'Türkçe Dublaj', path: '/filmizle/turkce-dublaj-filmler-1' },
  { id: 'altyazi', name: 'Türkçe Altyazılı', path: '/filmizle/turkce-altyazili-filmler-1' },
  { id: '4k', name: '4K', path: '/filmizle/4k-filmler' },
  { id: 'imdb', name: 'IMDb Yüksek', path: '/filmizle/imdb-puani-yuksek-filmler' },
  { id: 'aksiyon', name: 'Aksiyon', path: '/filmizle/aksiyon-filmleri' },
  { id: 'bilim-kurgu', name: 'Bilim Kurgu', path: '/filmizle/bilim-kurgu-filmleri' },
  { id: 'animasyon', name: 'Animasyon', path: '/filmizle/animasyon-filmleri-izle' },
  { id: 'komedi', name: 'Komedi', path: '/filmizle/komedi-filmleri' },
  { id: 'korku', name: 'Korku', path: '/filmizle/korku-filmleri' },
  { id: 'dram', name: 'Dram', path: '/filmizle/dram-filmler-izle' },
  { id: 'macera', name: 'Macera', path: '/filmizle/macera-filmleri-izle-1' },
  { id: 'fantastik', name: 'Fantastik', path: '/filmizle/fantastik-filmler' },
  { id: 'gerilim', name: 'Gerilim', path: '/filmizle/gerilim-filmleri' },
  { id: 'belgesel', name: 'Belgesel', path: '/filmizle/belgesel-filmleri' },
];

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

function decodeRapidvidCipher(encoded: string): string {
  try {
    const reversed = encoded.split('').reverse().join('');
    const e = atob(reversed);
    let n = '';
    for (let i = 0; i < e.length; i++) {
      const a = 'K9L'[i % 3];
      const code = e.charCodeAt(i) - ((a.charCodeAt(0) % 5) + 1);
      n += String.fromCharCode(code);
    }
    return decodeBase64Utf8(n);
  } catch {
    return '';
  }
}

function decodeRapidvidP8(p8: string): { cm?: string; tm?: string; ct?: { file?: string; label?: string }[] } | null {
  try {
    const jsonStr = decodeRapidvidCipher(p8);
    return jsonStr ? JSON.parse(jsonStr) : null;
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
    const out: VideoStream[] = [];

    const p8Match = html.match(/window\._p8\s*=\s*['"]([^'"]+)['"]/);
    if (p8Match) {
      const data = decodeRapidvidP8(p8Match[1]);
      if (data) {
        const subtitles: SubtitleTrack[] = (data.ct || [])
          .filter((t) => Boolean(t.file))
          .map((t) => ({
            label: (t.label || 'Altyazı').trim(),
            url: t.file!,
          }));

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
      }
    }

    // Newer rapidvid format: jwSetup.sources = [{ "file": av('...') }] + jwSetup.tracks = [...]
    if (out.length === 0) {
      const subtitles: SubtitleTrack[] = [];
      const tracksMatch = html.match(/jwSetup\.tracks\s*=\s*(\[[\s\S]*?\]);/);
      if (tracksMatch) {
        try {
          const parsedTracks = JSON.parse(tracksMatch[1]) as { file?: string; label?: string }[];
          parsedTracks.forEach((t) => {
            if (t.file) {
              subtitles.push({
                label: (t.label || 'Altyazı').trim(),
                url: t.file,
              });
            }
          });
        } catch {
          // Ignore malformed tracks JSON
        }
      }

      const avRegex = /\bav\(\s*['"]([^'"]+)['"]\s*\)/g;
      const seenUrls = new Set<string>();
      let avMatch: RegExpExecArray | null;
      while ((avMatch = avRegex.exec(html)) !== null) {
        const decoded = decodeRapidvidCipher(avMatch[1]).trim();
        if (!decoded || (!decoded.startsWith('http://') && !decoded.startsWith('https://'))) {
          continue;
        }
        if (seenUrls.has(decoded)) continue;
        seenUrls.add(decoded);
        out.push({
          label: out.length === 0 ? `${label} (HD HLS)` : `${label} (Yedek HLS ${out.length + 1})`,
          url: decoded,
          type: 'hls',
          subtitles,
        });
      }
    }

    return out;
  } catch {
    return [];
  }
}

function cleanTitle(raw: string): string {
  return raw.replace(/\s+izle\s*$/i, '').trim();
}

function pickImageUrl(imgEl: HTMLImageElement | null, baseUrl: string, preferHighRes = false): string {
  if (!imgEl) return '';
  const srcset = imgEl.getAttribute('data-srcset') || '';
  const candidates = srcset
    .split(',')
    .map((part) => part.trim().split(' ')[0])
    .filter((u) => Boolean(u) && !u.startsWith('data:'));
  if (preferHighRes && candidates.length > 1) {
    return resolveUrl(baseUrl, candidates[candidates.length - 1]);
  }
  const dataSrc = imgEl.getAttribute('data-src') || imgEl.getAttribute('data-lazy-src') || '';
  if (dataSrc && !dataSrc.startsWith('data:')) {
    return resolveUrl(baseUrl, dataSrc);
  }
  if (candidates.length > 0) {
    return resolveUrl(baseUrl, candidates[0]);
  }
  const src = imgEl.getAttribute('src') || '';
  if (src && !src.startsWith('data:')) {
    return resolveUrl(baseUrl, src);
  }
  return '';
}

function extractItemsFromDoc(doc: Document, baseUrl: string): MediaItem[] {
  const cards = Array.from(doc.querySelectorAll('li.film, article.film, .movie-item'));
  const items: MediaItem[] = [];
  const seen = new Set<string>();

  cards.forEach((card, index) => {
    const linkEl = card.querySelector('a[href]') as HTMLAnchorElement | null;
    const filmTitleEl = card.querySelector('.film-title') as HTMLElement | null;
    const subTitleEl = card.querySelector('.kt') as HTMLElement | null;
    const fallbackTitleEl = card.querySelector('.title, .tt, h2, h3, img') as HTMLElement | null;
    const imgEl = card.querySelector('img') as HTMLImageElement | null;
    const qualityEl = card.querySelector('.uhd, .kalite, .quality, .hd') as HTMLElement | null;
    const ratingEl = card.querySelector('.imdb, .rating') as HTMLElement | null;
    const yearEl = card.querySelector('.film-yil, .yil, .year') as HTMLElement | null;

    const href = linkEl?.getAttribute('href') || '';
    if (!href || seen.has(href)) return;
    seen.add(href);

    const primary = filmTitleEl?.textContent?.trim();
    const secondary = subTitleEl?.textContent?.trim();
    const combinedTitle = primary
      ? secondary && secondary.toLowerCase() !== primary.toLowerCase()
        ? `${primary} - ${secondary}`
        : primary
      : fallbackTitleEl?.textContent?.trim() ||
        fallbackTitleEl?.getAttribute('alt') ||
        linkEl?.getAttribute('title') ||
        `Film ${index + 1}`;

    items.push({
      id: href,
      title: cleanTitle(combinedTitle),
      url: resolveUrl(baseUrl, href),
      poster: pickImageUrl(imgEl, baseUrl),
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

interface MovieJsonLd {
  description?: string;
  duration?: string;
  contentRating?: string;
  dateCreated?: string;
}

function extractJsonLdMovie(doc: Document): MovieJsonLd | null {
  const scripts = Array.from(doc.querySelectorAll('script[type="application/ld+json"]'));
  for (const script of scripts) {
    try {
      const parsed = JSON.parse(script.textContent || '{}');
      if (parsed['@type'] === 'Movie') {
        return parsed as MovieJsonLd;
      }
    } catch {
      // Ignore invalid JSON-LD
    }
  }
  return null;
}

function formatIsoDuration(iso?: string): string | undefined {
  if (!iso) return undefined;
  const m = iso.match(/PT(?:(\d+)H)?(?:(\d+)M)?/i);
  if (!m) return undefined;
  const hours = m[1] ? Number(m[1]) : 0;
  const mins = m[2] ? Number(m[2]) : 0;
  const total = hours * 60 + mins;
  return total > 0 ? `${total} dk` : undefined;
}

export const fullhdFilmizleseneAdapter: SourceAdapter = {
  id: 'fullhdfilmizlesene',
  getCategories(): CategoryItem[] {
    return FULLHD_CATEGORIES;
  },
  async fetchHome(baseUrl: string, page = 1): Promise<MediaItem[]> {
    const url = page > 1 ? `${baseUrl.replace(/\/+$/, '')}/page/${page}/` : baseUrl;
    const html = await fetchText(url);
    const doc = parseHtml(html);
    return extractItemsFromDoc(doc, baseUrl);
  },
  async fetchCategory(baseUrl: string, categoryPath: string, page = 1): Promise<MediaItem[]> {
    if (!categoryPath) {
      return this.fetchHome(baseUrl, page);
    }
    const cleanBase = baseUrl.replace(/\/+$/, '');
    const cleanPath = categoryPath.startsWith('/') ? categoryPath : `/${categoryPath}`;
    const url = page > 1 ? `${cleanBase}${cleanPath}/${page}` : `${cleanBase}${cleanPath}`;
    const html = await fetchText(url);
    const doc = parseHtml(html);
    return extractItemsFromDoc(doc, baseUrl);
  },
  async search(baseUrl: string, query: string): Promise<MediaItem[]> {
    const cleanBase = baseUrl.replace(/\/+$/, '');
    const encoded = encodeURIComponent(query.trim()).replace(/%20/g, '+');
    const url = `${cleanBase}/arama/${encoded}`;
    const html = await fetchText(url);
    const doc = parseHtml(html);
    return extractItemsFromDoc(doc, baseUrl);
  },
  async fetchDetail(baseUrl: string, item: MediaItem): Promise<MediaDetail> {
    const html = await fetchText(item.url);
    const doc = parseHtml(html);
    const ldMovie = extractJsonLdMovie(doc);

    const h1Title = doc.querySelector('.izle-titles h1')?.textContent?.trim();
    const h2Title = doc.querySelector('.izle-titles h2')?.textContent?.trim();
    const detailTitle = h1Title
      ? h2Title && h2Title.toLowerCase() !== h1Title.toLowerCase()
        ? `${h1Title} - ${h2Title}`
        : h1Title
      : cleanTitle(item.title);

    const descEl = doc.querySelector('.ozet-ic, .film-ozet, .ozet, .description, [itemprop="description"]');
    const description =
      descEl?.textContent?.trim() ||
      ldMovie?.description?.trim() ||
      'Açıklama bulunamadı.';

    const imdbEl = doc.querySelector('.imdb-ic span, .imdb-ic, .imdb');
    const ratingRaw = imdbEl?.textContent?.replace(/imdb/gi, '').trim();
    const rating = ratingRaw || item.rating;

    const durationEl = doc.querySelector('.detay-sol .sure, .sure');
    const duration = durationEl?.textContent?.trim() || formatIsoDuration(ldMovie?.duration);

    const qualityEl = doc.querySelector('.detay-sol .uhd, .detay-sol .hd');
    const quality = qualityEl?.textContent?.trim() || item.quality;

    const detailPosterEl = doc.querySelector('.detay-sol img.ic-afis') as HTMLImageElement | null;
    const ogPoster = doc.querySelector('meta[property="og:image"]')?.getAttribute('content') || '';
    const poster =
      pickImageUrl(detailPosterEl, baseUrl, true) ||
      (ogPoster ? resolveUrl(baseUrl, ogPoster) : '') ||
      item.poster;

    let director: string | undefined;
    let cast: string | undefined;
    let genres: string[] | undefined;
    let category: string | undefined;
    let language: string | undefined;
    let ageRating: string | undefined = ldMovie?.contentRating;
    let year = item.year;

    const infoRows = Array.from(doc.querySelectorAll('.film-info li'));
    infoRows.forEach((row) => {
      const label = row.querySelector('.dt')?.textContent?.trim().toLowerCase() || '';
      const val = row.querySelector('.dd')?.textContent?.replace(/\s+/g, ' ').trim() || '';
      if (!val) return;
      if (label.includes('yönetmen')) director = val;
      else if (label.includes('oyuncu')) cast = val;
      else if (label.includes('tür')) genres = val.split(',').map((g) => g.trim()).filter(Boolean);
      else if (label.includes('kategori')) category = val;
      else if (label.includes('dil')) language = val;
      else if (label.includes('yaş') || label.includes('sınır')) ageRating = val;
      else if (label.includes('yapım') && !year) {
        const yMatch = val.match(/\b(19|20)\d{2}\b/);
        if (yMatch) year = yMatch[0];
      }
    });

    const streams: VideoStream[] = [];
    const scxEntries = extractScxRawEntries(html, baseUrl);
    const scxReferer = `${baseUrl.replace(/\/+$/, '')}/`;

    const resolvedGroups = await Promise.all(
      scxEntries.map(async (entry): Promise<VideoStream[]> => {
        if (entry.url.includes('rapidvid')) {
          return resolveRapidvidStreams(entry.url, scxReferer, entry.label);
        }
        const isHls = entry.url.includes('.m3u8');
        return [
          {
            label: entry.label,
            url: entry.url,
            type: isHls ? 'hls' : 'iframe',
          },
        ];
      })
    );
    resolvedGroups.forEach((group) => {
      streams.push(...group);
    });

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
      title: cleanTitle(detailTitle),
      poster,
      description,
      year,
      rating,
      duration,
      ageRating,
      quality,
      category,
      genres,
      director,
      cast,
      language,
      streams,
    };
  },
};
