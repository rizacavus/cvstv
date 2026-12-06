import { fetchText, parseHtml, resolveUrl } from '../services/http';
import { CategoryItem, MediaDetail, MediaItem, SourceAdapter, VideoStream } from '../types';

const RADYO_CATEGORIES: CategoryItem[] = [
  { id: 'all', name: 'Popüler', path: '' },
  { id: 'pop', name: 'Pop', path: '/radyolar/turkce-pop-radyolari' },
  { id: 'slow', name: 'Slow', path: '/radyolar/turkce-slow-radyolari' },
  { id: 'arabesk', name: 'Arabesk', path: '/radyolar/arabesk-radyolari' },
  { id: 'thm', name: 'THM', path: '/radyolar/turk-halk-muzigi-radyolari' },
  { id: 'tsm', name: 'TSM', path: '/radyolar/turk-sanat-muzigi-radyolari' },
  { id: 'haber-spor', name: 'Haber & Spor', path: '/radyolar/haber-spor-radyolari' },
  { id: 'rap-rock', name: 'Rap & Rock', path: '/radyolar/rap-rock-radyolari' },
  { id: 'yabanci', name: 'Yabancı', path: '/radyolar/yabanci-muzik-radyolari' },
  { id: 'islami', name: 'İslami', path: '/radyolar/islami-radyolar' },
  { id: 'klasik', name: 'Klasik', path: '/radyolar/klasik-muzik-radyolari' },
  { id: 'sanal', name: 'Sanal', path: '/radyolar/web-radyolari' },
  { id: 'kampus', name: 'Kampüs', path: '/radyolar/kampus-radyolari' },
];

const nextPageMap = new Map<string, boolean>();

function cleanStationTitle(raw: string): string {
  return (raw || '')
    .replace(/\s+/g, ' ')
    .replace(/\s+Dinle$/i, '')
    .trim();
}

function parseStationsFromHtml(html: string, baseUrl: string): { items: MediaItem[]; hasNext: boolean } {
  const doc = parseHtml(html);
  const container =
    doc.querySelector('.canli-radyo-listesi .inner-7 ul') ||
    doc.querySelector('.canli-radyo-listesi ul') ||
    doc.querySelector('.canli-radyo-listesi');

  const anchors = container
    ? Array.from(container.querySelectorAll<HTMLAnchorElement>('li > a[href], a[href]'))
    : Array.from(doc.querySelectorAll<HTMLAnchorElement>('a[href*="-dinle.html"]'));

  const items: MediaItem[] = [];
  const seen = new Set<string>();

  for (let i = 0; i < anchors.length; i++) {
    const a = anchors[i];
    const rawHref = a.getAttribute('href') || '';
    if (!rawHref || rawHref === '#' || rawHref.indexOf('/radyolar/') !== -1) continue;
    const url = resolveUrl(baseUrl, rawHref);
    if (seen.has(url)) continue;

    const imgEl = a.querySelector<HTMLImageElement>('img');
    const rawSrc =
      imgEl?.getAttribute('data-lazy-src') ||
      imgEl?.getAttribute('data-src') ||
      imgEl?.getAttribute('src') ||
      '';
    const poster =
      rawSrc && rawSrc.indexOf('data:image/svg+xml') === -1 ? resolveUrl(baseUrl, rawSrc) : '';

    const rawTitle =
      a.querySelector('strong')?.textContent ||
      imgEl?.getAttribute('alt') ||
      a.textContent ||
      '';
    const title = cleanStationTitle(rawTitle);
    if (!title) continue;

    seen.add(url);
    items.push({
      id: url,
      title,
      url,
      poster,
      quality: 'RADYO',
    });
  }

  const hasNext = Boolean(
    doc.querySelector('link[rel="next"]') ||
      doc.querySelector('a.next.page-numbers, .wp-pagenavi a.nextpostslink')
  );

  return { items, hasNext };
}

function extractStreamsFromRadyoCalHtml(html: string, baseLabel: string): VideoStream[] {
  const doc = parseHtml(html);
  const out: VideoStream[] = [];
  const seen = new Set<string>();

  const addStream = (rawUrl: string, mimeHint: string, label: string) => {
    const clean = (rawUrl || '').replace(/\\\//g, '/').replace(/&amp;/g, '&').trim();
    if (!clean || !/^https?:\/\//i.test(clean)) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    const isHls =
      /\.m3u8(\?|$)/i.test(clean) || /mpegurl|hls/i.test(mimeHint);
    out.push({
      label,
      url: clean,
      type: isHls ? 'hls' : 'mp4',
    });
  };

  // Primary <source> inside <audio> / <video>
  const sources = Array.from(doc.querySelectorAll<HTMLSourceElement>('audio source[src], video source[src], source[src]'));
  sources.forEach((srcEl, idx) => {
    const src = srcEl.getAttribute('src') || '';
    const mime = srcEl.getAttribute('type') || '';
    addStream(src, mime, idx === 0 ? baseLabel : `${baseLabel} (${idx + 1})`);
  });

  // Fallback player.src({"type":"audio/mpeg","src":"https://..."}) in inline script
  const fallbackMatches = [
    ...html.matchAll(/player\.src\(\s*\{\s*[^}]*?"src"\s*:\s*"([^"]+)"[^}]*?\}\s*\)/gi),
    ...html.matchAll(/["']src["']\s*:\s*["'](https?:\\?\/\\?\/[^"']+)["']/gi),
  ];
  fallbackMatches.forEach((m) => {
    const url = m[1] || '';
    if (/canliradyodinle\.fm\/wp-|googletagmanager|googlesyndication/i.test(url)) return;
    addStream(url, m[0], `${baseLabel} (Yedek)`);
  });

  // Direct m3u8 / audio stream fallback in scripts if <source> wasn't present
  if (out.length === 0) {
    const unescaped = html.replace(/\\\//g, '/').replace(/&amp;/g, '&');
    const directMatches = unescaped.match(/https?:\/\/[^"'\\\s<>]+?(?:\.m3u8|\.mp3|\.aac|\/;stream\.mp3)(?:\?[^"'\\\s<>]*)?/gi) || [];
    directMatches.forEach((u, idx) => {
      if (/canliradyodinle\.fm\/wp-/i.test(u)) return;
      addStream(u, '', idx === 0 ? baseLabel : `${baseLabel} (${idx + 1})`);
    });
  }

  // Last resort: embedded iframe inside radyo-cal
  if (out.length === 0) {
    const iframe = doc.querySelector<HTMLIFrameElement>('iframe[src]');
    const iframeSrc = iframe?.getAttribute('src') || '';
    if (/^https?:\/\//i.test(iframeSrc)) {
      out.push({
        label: `${baseLabel} (Web)`,
        url: iframeSrc,
        type: 'iframe',
      });
    }
  }

  return out;
}

export const radyoAdapter: SourceAdapter = {
  id: 'radyo',

  getCategories(): CategoryItem[] {
    return RADYO_CATEGORIES;
  },

  async fetchHome(baseUrl: string, page = 1): Promise<MediaItem[]> {
    if (page > 1) return [];
    const html = await fetchText(baseUrl);
    const { items } = parseStationsFromHtml(html, baseUrl);
    return items;
  },

  async fetchCategory(baseUrl: string, categoryPath: string, page = 1): Promise<MediaItem[]> {
    if (!categoryPath) {
      return this.fetchHome(baseUrl, page);
    }
    const cleanBase = baseUrl.replace(/\/+$/, '');
    const cleanPath = categoryPath.replace(/\/+$/, '');
    const cacheKey = `${cleanBase}${cleanPath}`;

    if (page > 1 && nextPageMap.get(cacheKey) === false) {
      return [];
    }

    const url = page > 1 ? `${cleanBase}${cleanPath}/page/${page}` : `${cleanBase}${cleanPath}`;
    try {
      const html = await fetchText(url, cleanBase);
      const { items, hasNext } = parseStationsFromHtml(html, cleanBase);
      nextPageMap.set(cacheKey, hasNext);
      return items;
    } catch {
      nextPageMap.set(cacheKey, false);
      return [];
    }
  },

  async search(baseUrl: string, query: string): Promise<MediaItem[]> {
    const cleanQuery = query.trim();
    if (!cleanQuery) return [];
    const cleanBase = baseUrl.replace(/\/+$/, '');
    const url = `${cleanBase}/?s=${encodeURIComponent(cleanQuery)}`;
    const html = await fetchText(url, cleanBase);
    const { items } = parseStationsFromHtml(html, cleanBase);
    return items;
  },

  async fetchDetail(baseUrl: string, item: MediaItem): Promise<MediaDetail> {
    const cleanBase = baseUrl.replace(/\/+$/, '');
    const html = await fetchText(item.url, cleanBase);
    const doc = parseHtml(html);

    const radyoIdMatch =
      html.match(/\bradyo\s*=\s*(\d+)/i) ||
      html.match(/"radyo"\s*:\s*"?(\d+)"?/i) ||
      html.match(/radyoid=(\d+)/i);
    const radyoId = radyoIdMatch ? radyoIdMatch[1] : '';

    const tabNums = Array.from(doc.querySelectorAll<HTMLElement>('.yayinsec[rel]'))
      .map((el) => (el.getAttribute('rel') || '').trim())
      .filter((rel) => /^[1-9]\d*$/.test(rel));
    const uniqueTabs = Array.from(new Set(tabNums.length > 0 ? tabNums : ['1'])).slice(0, 3);

    const streams: VideoStream[] = [];
    const seenUrls = new Set<string>();

    if (radyoId) {
      const calPages = await Promise.all(
        uniqueTabs.map(async (yayinNo) => {
          const calUrl = `${cleanBase}/radyo-cal?radyoid=${radyoId}&yayinno=${yayinNo}`;
          try {
            const calHtml = await fetchText(calUrl, item.url);
            return { yayinNo, calHtml };
          } catch {
            return { yayinNo, calHtml: '' };
          }
        })
      );

      for (let i = 0; i < calPages.length; i++) {
        const { yayinNo, calHtml } = calPages[i];
        if (!calHtml) continue;
        const found = extractStreamsFromRadyoCalHtml(calHtml, `Yayın ${yayinNo}`);
        for (let j = 0; j < found.length; j++) {
          const key = found[j].url.toLowerCase();
          if (!seenUrls.has(key)) {
            seenUrls.add(key);
            streams.push(found[j]);
          }
        }
      }
    }

    const poster =
      item.poster ||
      doc.querySelector('meta[itemprop="image"]')?.getAttribute('content') ||
      doc.querySelector('meta[property="og:image"]')?.getAttribute('content') ||
      '';

    return {
      id: item.id,
      title: item.title,
      poster,
      description: `${item.title} canlı radyo yayını.`,
      quality: 'RADYO',
      category: 'Radyo',
      ageRating: 'Genel İzleyici',
      streams,
    };
  },
};
