import { fetchText, parseHtml, postFormText, resolveUrl } from '../services/http';
import { CategoryItem, MediaDetail, MediaItem, SourceAdapter, SubtitleTrack, VideoStream } from '../types';

const KULT_CATEGORIES: CategoryItem[] = [
  { id: 'latest', name: 'Yeniler', path: '' },
  { id: 'yerli', name: 'Yerli', path: '/film-arsivi/?tur=yerli-filmleri-izle' },
  { id: 'aile', name: 'Aile', path: '/film-arsivi/?tur=aile-filmleri-izle' },
  { id: 'animasyon', name: 'Animasyon', path: '/film-arsivi/?tur=animasyon-filmleri-izle' },
  { id: 'imdb', name: 'IMDb En Yüksek', path: '/film-arsivi/?sort=imdb' },
  { id: 'views', name: 'Çok İzlenenler', path: '/film-arsivi/?sort=views' },
  { id: 'komedi', name: 'Komedi', path: '/film-arsivi/?tur=komedi-filmleri-izle' },
  { id: 'macera', name: 'Macera', path: '/film-arsivi/?tur=macera-filmleri-izle' },
  { id: 'aksiyon', name: 'Aksiyon', path: '/film-arsivi/?tur=aksiyon-filmleri-izle' },
  { id: 'bilim-kurgu', name: 'Bilim Kurgu', path: '/film-arsivi/?tur=bilim-kurgu-filmleri-izle' },
  { id: 'fantastik', name: 'Fantastik', path: '/film-arsivi/?tur=fantastik-filmleri-izle' },
  { id: 'belgesel', name: 'Belgesel', path: '/film-arsivi/?tur=belgesel-izle' },
  { id: 'biyografi', name: 'Biyografi', path: '/film-arsivi/?tur=biyografi-filmleri-izle' },
  { id: 'tarih', name: 'Tarih', path: '/film-arsivi/?tur=tarih-filmleri-izle' },
];

interface KfSrcEntry {
  name?: string;
  langLabel?: string;
  html?: string;
}

function cleanTitle(raw: string): string {
  return raw.replace(/\s+izle\s*$/i, '').replace(/\s+/g, ' ').trim();
}

function extractCardsFromDoc(doc: Document, baseUrl: string): MediaItem[] {
  const items: MediaItem[] = [];
  const seen = new Set<string>();

  doc.querySelectorAll<HTMLAnchorElement>('a.mcard[href]').forEach((card, idx) => {
    const href = card.getAttribute('href') || '';
    if (!href) return;
    const url = resolveUrl(baseUrl, href);
    if (!url || seen.has(url)) return;
    seen.add(url);

    const imgEl = card.querySelector('img.pimg, img') as HTMLImageElement | null;
    const rawPoster = imgEl?.getAttribute('data-src') || imgEl?.getAttribute('src') || '';
    const rawTitle =
      card.querySelector('.mtx h3')?.textContent?.trim() ||
      imgEl?.getAttribute('alt') ||
      `Film ${idx + 1}`;
    const year = card.querySelector('.pyear')?.textContent?.trim() || undefined;
    const ratingRaw = card.querySelector('.mscore b')?.textContent?.trim() || '';
    const langRaw = card.querySelector('.plang')?.textContent?.trim() || 'HD';

    items.push({
      id: url,
      title: cleanTitle(rawTitle),
      url,
      poster: rawPoster ? resolveUrl(baseUrl, rawPoster) : '',
      year,
      rating: ratingRaw || undefined,
      quality: langRaw || 'HD',
    });
  });

  return items;
}

function parsePlayerJsSubtitles(raw: string, baseUrl: string): SubtitleTrack[] {
  const tracks: SubtitleTrack[] = [];
  if (!raw) return tracks;

  const parts = raw.split(',');
  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const labelMatch = trimmed.match(/^\[([^\]]+)\](.+)$/);
    const label = labelMatch ? labelMatch[1].trim() : 'Türkçe';
    const urlPart = (labelMatch ? labelMatch[2] : trimmed).trim();
    const resolved = resolveUrl(baseUrl, urlPart);
    if (resolved && !tracks.some((t) => t.url === resolved)) {
      tracks.push({ label, url: resolved });
    }
  }
  return tracks;
}

async function resolveVidpapiStream(
  embedUrl: string,
  pageReferer: string,
  siteBaseUrl: string,
  label: string
): Promise<VideoStream | null> {
  const hashMatch = embedUrl.match(/\/video\/([a-z0-9]+)/i);
  if (!hashMatch) return null;

  const hash = hashMatch[1];
  const embedOrigin = new URL(embedUrl).origin;
  const cleanSiteRef = `${siteBaseUrl.replace(/\/+$/, '')}/`;

  const [embedHtmlResult, apiJsonResult] = await Promise.all([
    fetchText(embedUrl, pageReferer).catch(() => ''),
    postFormText(
      `${embedOrigin}/player/index.php?data=${encodeURIComponent(hash)}&do=getVideo`,
      `hash=${encodeURIComponent(hash)}&r=${encodeURIComponent(cleanSiteRef)}`
    ).catch(() => ''),
  ]);

  let subtitles: SubtitleTrack[] = [];
  if (embedHtmlResult) {
    const subMatch = embedHtmlResult.match(/playerjsSubtitle\s*=\s*["']([^"']+)["']/);
    if (subMatch && subMatch[1]) {
      subtitles = parsePlayerJsSubtitles(subMatch[1], embedUrl);
    }
  }

  if (!apiJsonResult) return null;
  try {
    const parsed = JSON.parse(apiJsonResult) as {
      securedLink?: string;
      videoSource?: string;
    };
    const streamUrl = parsed.securedLink || parsed.videoSource || '';
    if (!streamUrl || !streamUrl.startsWith('http')) return null;

    return {
      label,
      url: streamUrl,
      type: streamUrl.includes('.m3u8') || streamUrl.includes('master.txt') ? 'hls' : 'mp4',
      subtitles,
    };
  } catch {
    return null;
  }
}

export const kultfilmlerAdapter: SourceAdapter = {
  id: 'kultfilmler',
  getCategories(): CategoryItem[] {
    return KULT_CATEGORIES;
  },
  async fetchHome(baseUrl: string, page = 1): Promise<MediaItem[]> {
    const cleanBase = baseUrl.replace(/\/+$/, '');
    const url = page > 1 ? `${cleanBase}/page/${page}/` : `${cleanBase}/`;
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
    let url = `${cleanBase}${cleanPath}`;
    if (page > 1) {
      const [pPath, pQuery] = cleanPath.split('?');
      const basePath = pPath.replace(/\/+$/, '');
      url = `${cleanBase}${basePath}/page/${page}/${pQuery ? `?${pQuery}` : ''}`;
    }
    const html = await fetchText(url);
    const doc = parseHtml(html);
    return extractCardsFromDoc(doc, baseUrl);
  },
  async search(baseUrl: string, query: string): Promise<MediaItem[]> {
    const cleanBase = baseUrl.replace(/\/+$/, '');
    const encoded = encodeURIComponent(query.trim()).replace(/%20/g, '+');
    const html = await fetchText(`${cleanBase}/?s=${encoded}`);
    const doc = parseHtml(html);
    return extractCardsFromDoc(doc, baseUrl);
  },
  async fetchDetail(baseUrl: string, item: MediaItem): Promise<MediaDetail> {
    const html = await fetchText(item.url);
    const doc = parseHtml(html);

    const h1 = doc.querySelector('h1')?.textContent?.trim();
    const title = h1 ? cleanTitle(h1) : cleanTitle(item.title);

    const posterEl = doc.querySelector('.pcol .poster img, .poster img') as HTMLImageElement | null;
    const rawPoster = posterEl?.getAttribute('src') || posterEl?.getAttribute('data-src') || '';
    const poster = rawPoster ? resolveUrl(baseUrl, rawPoster) : item.poster;

    const descEl = doc.querySelector('#desc, .desc');
    const isComingSoon = Boolean(doc.querySelector('.kf-soon'));
    let description = descEl?.textContent?.replace(/\s+/g, ' ').trim() || 'Açıklama bulunamadı.';
    if (isComingSoon) {
      description = `[Site Notu: Kaynak şu anda yenileniyor / çok yakında] ${description}`;
    }

    let rating = item.rating;
    let year = item.year;
    let duration: string | undefined;
    let director: string | undefined;
    let genres: string[] | undefined;

    doc.querySelectorAll('.info .irow').forEach((row) => {
      const label = row.querySelector('.ilabel')?.textContent?.trim().toLowerCase() || '';
      if (label.includes('imdb')) {
        const score = row.querySelector('.score')?.textContent?.trim();
        if (score) rating = score;
      } else if (label.includes('yıl') || label.includes('ülke')) {
        const yMatch = row.textContent?.match(/\b(19|20)\d{2}\b/);
        if (yMatch) year = yMatch[0];
      } else if (label.includes('tür')) {
        const g = Array.from(row.querySelectorAll('.genres a'))
          .map((a) => a.textContent?.trim() || '')
          .filter(Boolean);
        if (g.length > 0) genres = g;
      } else if (label.includes('yönetmen')) {
        const d = row.querySelector('.ivalue')?.textContent?.replace(/\s+/g, ' ').trim();
        if (d) director = d;
      } else if (label.includes('süre')) {
        const s = row.querySelector('.ivalue')?.textContent?.replace(/\s+/g, ' ').trim();
        if (s) duration = s;
      }
    });

    const castNames = Array.from(doc.querySelectorAll('.cast .cmember h5'))
      .map((el) => el.textContent?.trim() || '')
      .filter(Boolean);
    const cast = castNames.length > 0 ? castNames.slice(0, 10).join(', ') : undefined;

    const embedTargets: { label: string; embedUrl: string }[] = [];
    const srcDataRaw = doc.querySelector('#kf-srcdata')?.textContent?.trim();
    if (srcDataRaw) {
      try {
        const list = JSON.parse(srcDataRaw) as KfSrcEntry[];
        list.forEach((entry, idx) => {
          const ifrMatch = (entry.html || '').match(/src=["']([^"']+)["']/i);
          if (!ifrMatch || !ifrMatch[1]) return;
          const embedUrl = resolveUrl(baseUrl, ifrMatch[1]);
          const label =
            [entry.name, entry.langLabel].filter(Boolean).join(' • ') || `Kaynak ${idx + 1}`;
          if (!embedTargets.some((t) => t.embedUrl === embedUrl)) {
            embedTargets.push({ label, embedUrl });
          }
        });
      } catch {
        // Fallback to static iframe lookup below
      }
    }

    if (embedTargets.length === 0) {
      const ifr = doc.querySelector('#player iframe[src]') as HTMLIFrameElement | null;
      const src = ifr?.getAttribute('src');
      if (src) {
        embedTargets.push({
          label: item.quality || 'HD',
          embedUrl: resolveUrl(baseUrl, src),
        });
      }
    }

    const streams: VideoStream[] = [];
    const resolved = await Promise.all(
      embedTargets.map(async (target): Promise<VideoStream | null> => {
        if (target.embedUrl.includes('vidpapi.xyz/video/')) {
          const direct = await resolveVidpapiStream(
            target.embedUrl,
            item.url,
            baseUrl,
            target.label
          );
          if (direct) return direct;
        }
        return {
          label: `${target.label} (Embed)`,
          url: target.embedUrl,
          type: 'iframe',
        };
      })
    );

    resolved.forEach((s) => {
      if (s && !streams.some((existing) => existing.url === s.url)) {
        streams.push(s);
      }
    });

    return {
      id: item.id,
      title,
      poster,
      description,
      year,
      rating,
      duration,
      quality: item.quality,
      category: 'Film',
      genres,
      director,
      cast,
      streams,
    };
  },
};
