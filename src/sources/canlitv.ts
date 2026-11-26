import {
  buildCloudImageProxyUrl,
  fetchText,
  fetchTextViaCloudProxy,
  parseHtml,
  resolveUrl,
} from '../services/http';
import { CategoryItem, MediaDetail, MediaItem, SourceAdapter, VideoStream } from '../types';

const CANLITV_CATEGORIES: CategoryItem[] = [
  { id: 'all', name: 'Tümü', path: '' },
  { id: 'ulusal', name: 'Ulusal', path: '/kanallar/ulusal' },
  { id: 'haber', name: 'Haber', path: '/kanallar/haber' },
  { id: 'spor', name: 'Spor', path: '/kanallar/spor' },
  { id: 'cocuk', name: 'Çocuk', path: '/kanallar/cocuk' },
  { id: 'belgesel', name: 'Belgesel', path: '/kanallar/belgesel' },
  { id: 'muzik', name: 'Müzik', path: '/kanallar/muzik' },
  { id: 'yerel', name: 'Yerel', path: '/kanallar/yerel' },
  { id: 'azerbaycan', name: 'Azerbaycan', path: '/kanallar/azerbaycan' },
  { id: 'dini', name: 'Dini', path: '/kanallar/dini' },
  { id: 'yabanci', name: 'Yabancı', path: '/kanallar/yabanci' },
  { id: 'kktc', name: 'KKTC', path: '/kanallar/kktc' },
  { id: 'eba', name: 'TRT EBA', path: '/kanallar/egitim-kanallari' },
  { id: 'deutsche', name: 'Deutsche', path: '/kanallar/deutsche-tv' },
];

/**
 * Official Turkish broadcaster live stream pages.
 * Used when tr.canlitv.watch redirects to the broadcaster's own site or leaves an empty nonPlayer link.
 */
const OFFICIAL_LIVE_PAGES: Record<string, string> = {
  showtv: 'https://www.showtv.com.tr/canli-yayin',
  kanald: 'https://www.kanald.com.tr/canli-yayin',
  startv: 'https://www.startv.com.tr/canli-yayin',
  tv8: 'https://www.tv8.com.tr/canli-yayin',
  tv85: 'https://www.tv8bucuk.com/tv8-5-canli-yayin',
  tv8bucuk: 'https://www.tv8bucuk.com/tv8-5-canli-yayin',
  nowtv: 'https://www.nowtv.com.tr/canli-yayin',
  now: 'https://www.nowtv.com.tr/canli-yayin',
  foxtv: 'https://www.nowtv.com.tr/canli-yayin',
  atv: 'https://www.atv.com.tr/canli-yayin',
  a2: 'https://www.atv.com.tr/a2tv/canli-yayin',
  a2tv: 'https://www.atv.com.tr/a2tv/canli-yayin',
  cnnturk: 'https://www.cnnturk.com/canli-yayin',
  haberturk: 'https://www.haberturk.com/canliyayin',
  ntv: 'https://www.ntv.com.tr/canli-yayin',
  ahaber: 'https://www.ahaber.com.tr/video/canli-yayin',
  aspor: 'https://www.aspor.com.tr/webtv/canli-yayin',
  apara: 'https://www.apara.com.tr/canli-yayin',
  halktv: 'https://halktv.com.tr/canli-yayin',
  beyaztv: 'https://www.beyaztv.com.tr/canli-yayin/',
  tv100: 'https://www.tv100.com/canli-yayin',
  haberglobal: 'https://haberglobal.com.tr/canli-yayin',
  ulketv: 'https://www.ulketv.com.tr/canli-yayin',
  tgrthaber: 'https://www.tgrthaber.com/canli',
  kanal7: 'https://www.kanal7.com/canli-izle',
  teve2: 'https://www.teve2.com.tr/canli-yayin',
  tlc: 'https://www.tlctv.com.tr/canli-izle',
  tlctv: 'https://www.tlctv.com.tr/canli-izle',
  dmax: 'https://www.dmax.com.tr/canli-izle',
  tv360: 'https://www.tv360.com.tr/canli-yayin',
  '360tv': 'https://www.tv360.com.tr/canli-yayin',
  '360': 'https://www.tv360.com.tr/canli-yayin',
  bloomberght: 'https://www.bloomberght.com/tv',
  kralpoptv: 'https://www.kralmuzik.com.tr/tv/kral-pop-tv',
  kralpop: 'https://www.kralmuzik.com.tr/tv/kral-pop-tv',
  tele1: 'https://tele1.com.tr/canli-yayin/',
  flashhabertv: 'https://www.flashhabertv.com.tr/canli-yayin',
  ekoltv: 'https://www.ekoltv.com.tr/canli-yayin',
};

/**
 * Alias groups to match tr.canlitv.watch channel names with iptv-org public FTA playlists.
 */
const CHANNEL_ALIASES: Record<string, string[]> = {
  nowtv: ['now', 'nowtv', 'foxtv', 'fox'],
  now: ['nowtv', 'now', 'foxtv'],
  foxtv: ['now', 'nowtv', 'foxtv'],
  trt1: ['trt1', 'trt1hd'],
  trtspor: ['trtspor', 'trtsporhd'],
  trtsporyildiz: ['trtsporyildiz', 'trtspor2'],
  trtspor2: ['trtsporyildiz', 'trtspor2'],
  trthaber: ['trthaber', 'trthaberhd'],
  trtcocuk: ['trtcocuk', 'trtcocukhd'],
  trtbelgesel: ['trtbelgesel', 'trtbelgeselhd'],
  trtmuzik: ['trtmuzik', 'trtmuzikhd'],
  trtavaz: ['trtavaz'],
  trtkurdi: ['trtkurdi'],
  trtarabi: ['trtarabi'],
  trtworld: ['trtworld'],
  trt2: ['trt2', 'trt2hd'],
  showtv: ['showtv', 'showtvhd', 'showturk'],
  kanald: ['kanald', 'kanaldhd', 'eurod'],
  startv: ['startv', 'startvhd', 'star', 'eurostar'],
  atv: ['atv', 'atvhd', 'atvavrupa'],
  tv8: ['tv8', 'tv8hd', 'tv8int'],
  tv85: ['tv85', 'tv8bucuk', 'tv85hd'],
  a2: ['a2', 'a2tv'],
  a2tv: ['a2', 'a2tv'],
  ahaber: ['ahaber', 'ahaberhd'],
  aspor: ['aspor', 'asporhd'],
  apara: ['apara', 'aparahd'],
  anews: ['anews'],
  cnnturk: ['cnnturk', 'cnnturkhd'],
  haberturk: ['haberturk', 'haberturktv'],
  ntv: ['ntv', 'ntvhd'],
  halktv: ['halktv', 'halktvhd'],
  sozcutv: ['szctv', 'sozcutv', 'szc'],
  szctv: ['szctv', 'sozcutv', 'szc'],
  beyaztv: ['beyaztv', 'beyaztvhd'],
  kanal7: ['kanal7', 'kanal7hd', 'kanal7avrupa'],
  '24tv': ['24tv', 'kanal24', 'tv24'],
  '360': ['360', '360tv', 'tv360'],
  '360tv': ['360', '360tv', 'tv360'],
  tv360: ['360', '360tv', 'tv360'],
  ulketv: ['ulketv', 'ulketvhd'],
  tgrthaber: ['tgrthaber', 'tgrthaberhd'],
  haberglobal: ['haberglobal', 'haberglobalhd'],
  tv100: ['tv100', 'tv100hd'],
  tvnet: ['tvnet', 'tvnethd'],
  tele1: ['tele1'],
  krttv: ['krttv', 'krt'],
  krt: ['krttv', 'krt'],
  bloomberght: ['bloomberght', 'bloomberg'],
  ekoturk: ['ekoturk', 'ekoturktv'],
  teve2: ['teve2', 'tv2'],
  tlc: ['tlc', 'tlctv', 'tlcturkiye'],
  dmax: ['dmax', 'dmaxturkiye'],
  minikago: ['minikago'],
  minikacocuk: ['minikacocuk'],
  cartoonnetwork: ['cartoonnetwork', 'cartoonnetworkturkiye'],
  kralpop: ['kralpop', 'kralpoptv'],
  kralpoptv: ['kralpop', 'kralpoptv'],
  kraltv: ['kraltv', 'kral'],
  powerturk: ['powerturk', 'powerturktv'],
  dreamturk: ['dreamturk'],
  number1tv: ['number1tv', 'number1', 'nr1'],
  number1turk: ['number1turk', 'number1turktv', 'nr1turk'],
  beinsportshaber: ['beinsportshaber', 'beinhaber'],
  fbtv: ['fbtv', 'fenerbahcetv'],
  gstv: ['gstv', 'galatasaraytv'],
  sportstv: ['sportstv'],
  tjktv: ['tjktv', 'tjk'],
  diyanettv: ['diyanettv', 'trtdiyanet'],
  semerkandtv: ['semerkandtv', 'semerkand'],
  lalegultv: ['lalegultv', 'lalegul'],
  yabantv: ['yabantv', 'yaban'],
  ciftcitv: ['ciftcitv', 'ciftci'],
  agrotv: ['agrotv', 'agro'],
};

interface IptvChannelEntry {
  name: string;
  norm: string;
  url: string;
  logo: string;
  quality: string;
}

const iptvCache = new Map<string, IptvChannelEntry[]>();
const iptvInFlight = new Map<string, Promise<IptvChannelEntry[]>>();
let cachedHomeChannels: MediaItem[] = [];

function normalizeKey(input: string): string {
  return (input || '')
    .toLowerCase()
    .replace(/ı/g, 'i')
    .replace(/İ/g, 'i')
    .replace(/ğ/g, 'g')
    .replace(/ü/g, 'u')
    .replace(/ş/g, 's')
    .replace(/ö/g, 'o')
    .replace(/ç/g, 'c')
    .replace(/canli\s*(yayin|izle|tv)?/g, '')
    .replace(/\b(hd|fhd|uhd|4k|sd|live|izle|seyret)\b/g, '')
    .replace(/[^a-z0-9]/g, '');
}

function parseM3uPlaylist(raw: string): IptvChannelEntry[] {
  const lines = raw.split(/\r?\n/);
  const entries: IptvChannelEntry[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line.startsWith('#EXTINF:')) continue;
    let streamUrl = '';
    for (let j = i + 1; j < lines.length; j++) {
      const next = lines[j].trim();
      if (!next) continue;
      if (next.startsWith('#')) continue;
      if (/^https?:\/\//i.test(next)) {
        streamUrl = next;
      }
      break;
    }
    if (!streamUrl) continue;

    const commaIdx = line.lastIndexOf(',');
    const rawName = commaIdx !== -1 ? line.slice(commaIdx + 1).trim() : '';
    const cleanName = rawName.replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s*\[[^\]]*\]\s*/g, ' ').trim();
    const logoMatch = line.match(/tvg-logo="([^"]+)"/i);
    const qualityMatch = rawName.match(/\((1080p|720p|576p|540p|480p|360p)\)/i);
    const norm = normalizeKey(cleanName);
    if (!norm) continue;

    entries.push({
      name: cleanName || rawName,
      norm,
      url: streamUrl,
      logo: logoMatch ? logoMatch[1] : '',
      quality: qualityMatch ? qualityMatch[1] : '',
    });
  }
  return entries;
}

async function loadIptvCountry(code: string): Promise<IptvChannelEntry[]> {
  const existing = iptvCache.get(code);
  if (existing) return existing;

  const pending = iptvInFlight.get(code);
  if (pending) return pending;

  const url = `https://iptv-org.github.io/iptv/countries/${code}.m3u`;
  const req = fetchText(url)
    .then((raw) => {
      const parsed = parseM3uPlaylist(raw);
      iptvCache.set(code, parsed);
      iptvInFlight.delete(code);
      return parsed;
    })
    .catch(() => {
      iptvInFlight.delete(code);
      return [];
    });

  iptvInFlight.set(code, req);
  return req;
}

function findIptvMatches(
  entries: IptvChannelEntry[],
  title: string,
  slug: string
): IptvChannelEntry[] {
  const normTitle = normalizeKey(title);
  const normSlug = normalizeKey(slug);
  const candidateKeys = new Set<string>();
  if (normTitle) candidateKeys.add(normTitle);
  if (normSlug) candidateKeys.add(normSlug);
  if (normTitle.endsWith('tv') && normTitle.length > 3) {
    candidateKeys.add(normTitle.slice(0, -2));
  } else if (normTitle && !normTitle.endsWith('tv')) {
    candidateKeys.add(`${normTitle}tv`);
  }

  for (const key of Array.from(candidateKeys)) {
    const aliases = CHANNEL_ALIASES[key];
    if (aliases) {
      aliases.forEach((a) => candidateKeys.add(a));
    }
  }

  const exact: IptvChannelEntry[] = [];
  const partial: IptvChannelEntry[] = [];

  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (candidateKeys.has(e.norm)) {
      exact.push(e);
      continue;
    }
    const noTv = e.norm.endsWith('tv') && e.norm.length > 3 ? e.norm.slice(0, -2) : e.norm;
    if (candidateKeys.has(noTv)) {
      exact.push(e);
      continue;
    }
    if (normTitle.length >= 4 && (e.norm.indexOf(normTitle) !== -1 || normTitle.indexOf(e.norm) !== -1)) {
      if (Math.abs(e.norm.length - normTitle.length) <= 4) {
        partial.push(e);
      }
    }
  }

  return exact.length > 0 ? exact : partial.slice(0, 3);
}

function extractM3u8UrlsFromHtml(html: string): string[] {
  const unescaped = html
    .replace(/\\u0026/gi, '&')
    .replace(/\\u002f/gi, '/')
    .replace(/\\\//g, '/')
    .replace(/&amp;/g, '&');

  const matches = unescaped.match(/https?:\/\/[^"'\\\s<>]+?\.m3u8(?:\?[^"'\\\s<>]*)?/gi) || [];
  const out: string[] = [];
  const seen = new Set<string>();

  for (let i = 0; i < matches.length; i++) {
    const clean = matches[i].replace(/[,;)\]}]+$/, '').trim();
    if (!clean || clean.length < 15) continue;
    if (/\/(ads?|preroll|bumper|promo|test|sample)\b/i.test(clean)) continue;
    const key = clean.split('?')[0].toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

function parseChannelsFromHtml(html: string, baseUrl: string): MediaItem[] {
  const doc = parseHtml(html);
  const cards = Array.from(doc.querySelectorAll('.kanal'));
  const items: MediaItem[] = [];
  const seen = new Set<string>();

  for (let i = 0; i < cards.length; i++) {
    const card = cards[i];
    const linkEl =
      card.querySelector<HTMLAnchorElement>('.isim a[href]') ||
      card.querySelector<HTMLAnchorElement>('.resim a[href]') ||
      card.querySelector<HTMLAnchorElement>('a[href]');
    if (!linkEl) continue;

    const rawHref = linkEl.getAttribute('href') || '';
    if (!rawHref || rawHref === '#' || rawHref.indexOf('/kanallar/') !== -1) continue;
    const url = resolveUrl(baseUrl, rawHref);
    if (seen.has(url)) continue;

    const imgEl = card.querySelector<HTMLImageElement>('.resim img, img');
    const rawLogo =
      imgEl?.getAttribute('data-src') ||
      imgEl?.getAttribute('data-lazy-src') ||
      imgEl?.getAttribute('src') ||
      '';

    const title = (
      card.querySelector('.isim a')?.textContent ||
      card.querySelector('.isim')?.textContent ||
      imgEl?.getAttribute('alt') ||
      linkEl.textContent ||
      ''
    )
      .replace(/\s+/g, ' ')
      .trim();

    if (!title) continue;
    seen.add(url);

    const resolvedLogo = rawLogo ? resolveUrl(baseUrl, rawLogo) : '';
    const poster = resolvedLogo ? buildCloudImageProxyUrl(resolvedLogo, baseUrl) : '';

    items.push({
      id: url,
      title,
      url,
      poster,
      quality: 'CANLI',
    });
  }

  return items;
}

function isEmbeddablePlayerIframe(src: string): boolean {
  if (!src) return false;
  const lower = src.toLowerCase();
  if (
    lower.indexOf('google') !== -1 ||
    lower.indexOf('facebook') !== -1 ||
    lower.indexOf('twitter') !== -1 ||
    lower.indexOf('doubleclick') !== -1 ||
    lower.indexOf('disqus') !== -1 ||
    lower.indexOf('analytics') !== -1 ||
    lower.indexOf('chat') !== -1
  ) {
    return false;
  }
  return /^https?:\/\//i.test(src);
}

export const canlitvAdapter: SourceAdapter = {
  id: 'canlitv',

  getCategories(): CategoryItem[] {
    return CANLITV_CATEGORIES;
  },

  async fetchHome(baseUrl: string, page = 1): Promise<MediaItem[]> {
    if (page > 1) return [];
    const html = await fetchTextViaCloudProxy(baseUrl);
    const list = parseChannelsFromHtml(html, baseUrl);
    if (list.length > 0) {
      cachedHomeChannels = list;
    }
    return list;
  },

  async fetchCategory(baseUrl: string, categoryPath: string, page = 1): Promise<MediaItem[]> {
    if (page > 1) return [];
    if (!categoryPath) {
      return this.fetchHome(baseUrl, 1);
    }
    const targetUrl = resolveUrl(baseUrl, categoryPath);
    const html = await fetchTextViaCloudProxy(targetUrl, baseUrl);
    return parseChannelsFromHtml(html, baseUrl);
  },

  async search(baseUrl: string, query: string): Promise<MediaItem[]> {
    const cleanQuery = query.trim();
    if (!cleanQuery) return [];

    const searchUrl = `${baseUrl.replace(/\/+$/, '')}/arama?search=${encodeURIComponent(cleanQuery)}`;
    const results: MediaItem[] = [];
    const seen = new Set<string>();

    try {
      const html = await fetchTextViaCloudProxy(searchUrl, baseUrl);
      const parsed = parseChannelsFromHtml(html, baseUrl);
      for (let i = 0; i < parsed.length; i++) {
        if (!seen.has(parsed[i].url)) {
          seen.add(parsed[i].url);
          results.push(parsed[i]);
        }
      }
    } catch {
      // Fall through to local cached filter
    }

    // Also include matches from cached channel list for fast/reliable Turkish character search
    const normQ = normalizeKey(cleanQuery);
    if (normQ && cachedHomeChannels.length > 0) {
      for (let i = 0; i < cachedHomeChannels.length; i++) {
        const ch = cachedHomeChannels[i];
        if (!seen.has(ch.url) && normalizeKey(ch.title).indexOf(normQ) !== -1) {
          seen.add(ch.url);
          results.push(ch);
        }
      }
    }

    return results;
  },

  async fetchDetail(baseUrl: string, item: MediaItem): Promise<MediaDetail> {
    const slug = item.url.replace(/\/+$/, '').split('/').pop() || '';
    const normTitle = normalizeKey(item.title);
    const normSlug = normalizeKey(slug);

    const streams: VideoStream[] = [];
    const seenStreamUrls = new Set<string>();
    const addStream = (stream: VideoStream) => {
      const key = stream.url.split('?')[0].toLowerCase();
      if (!stream.url || seenStreamUrls.has(key)) return;
      seenStreamUrls.add(key);
      streams.push(stream);
    };

    let pageHtml = '';
    let officialSiteUrl = OFFICIAL_LIVE_PAGES[normTitle] || OFFICIAL_LIVE_PAGES[normSlug] || '';
    let description = `${item.title} canlı televizyon yayını.`;
    let embeddedIframeUrl = '';

    try {
      pageHtml = await fetchTextViaCloudProxy(item.url, baseUrl);
      const doc = parseHtml(pageHtml);

      const metaDesc =
        doc.querySelector('meta[name="description"]')?.getAttribute('content') ||
        doc.querySelector('.kanal-aciklama, .aciklama')?.textContent ||
        '';
      if (metaDesc && metaDesc.trim().length > 10) {
        description = metaDesc.replace(/\s+/g, ' ').trim();
      }

      // Check for official broadcaster redirect links (.nonPlayer, .of-btn)
      const redirectLinks = Array.from(
        doc.querySelectorAll<HTMLAnchorElement>('a.nonPlayer[href], a.of-btn[href], .x-layer-9 a[href]')
      );
      for (let i = 0; i < redirectLinks.length; i++) {
        const href = (redirectLinks[i].getAttribute('href') || '').trim();
        if (/^https?:\/\//i.test(href) && href.indexOf('canlitv.watch') === -1) {
          if (!officialSiteUrl) {
            officialSiteUrl = href;
          }
          break;
        }
      }

      // Check direct m3u8 on the canlitv page
      const directM3u8s = extractM3u8UrlsFromHtml(pageHtml);
      directM3u8s.forEach((m3u8, idx) => {
        addStream({
          label: idx === 0 ? 'Canlı Yayın (Kaynak 1)' : `Canlı Yayın (Kaynak ${idx + 1})`,
          url: m3u8,
          type: 'hls',
        });
      });

      // Check embed iframe if present
      const iframes = Array.from(doc.querySelectorAll<HTMLIFrameElement>('iframe[src], iframe[data-src]'));
      for (let i = 0; i < iframes.length; i++) {
        const src = resolveUrl(
          item.url,
          iframes[i].getAttribute('src') || iframes[i].getAttribute('data-src') || ''
        );
        if (isEmbeddablePlayerIframe(src)) {
          embeddedIframeUrl = src;
          break;
        }
      }
    } catch {
      // Continue with official site & iptv-org resolvers even if tr.canlitv.watch detail fails
    }

    // Run official broadcaster page extractor, embedded iframe extractor, and iptv-org playlist lookup in parallel
    const officialPromise = (async (): Promise<string[]> => {
      if (!officialSiteUrl) return [];
      try {
        const html = await fetchText(officialSiteUrl);
        return extractM3u8UrlsFromHtml(html);
      } catch {
        try {
          const html = await fetchTextViaCloudProxy(officialSiteUrl);
          return extractM3u8UrlsFromHtml(html);
        } catch {
          return [];
        }
      }
    })();

    const iframeM3u8Promise = (async (): Promise<string[]> => {
      if (!embeddedIframeUrl) return [];
      try {
        const html = await fetchTextViaCloudProxy(embeddedIframeUrl, item.url);
        return extractM3u8UrlsFromHtml(html);
      } catch {
        return [];
      }
    })();

    const iptvPromise = (async (): Promise<IptvChannelEntry[]> => {
      const trEntries = await loadIptvCountry('tr');
      let matches = findIptvMatches(trEntries, item.title, slug);
      if (matches.length === 0) {
        const [azEntries, cyEntries, deEntries] = await Promise.all([
          loadIptvCountry('az'),
          loadIptvCountry('cy'),
          loadIptvCountry('de'),
        ]);
        matches = [
          ...findIptvMatches(azEntries, item.title, slug),
          ...findIptvMatches(cyEntries, item.title, slug),
          ...findIptvMatches(deEntries, item.title, slug),
        ];
      }
      return matches;
    })();

    const [officialM3u8s, iframeM3u8s, iptvMatches] = await Promise.all([
      officialPromise,
      iframeM3u8Promise,
      iptvPromise,
    ]);

    // Priority 1: Official broadcaster fresh HLS streams
    officialM3u8s.forEach((m3u8, idx) => {
      addStream({
        label: idx === 0 ? 'Resmi Yayın (HD)' : `Resmi Yayın ${idx + 1}`,
        url: m3u8,
        type: 'hls',
      });
    });

    // Priority 2: Embedded iframe extracted HLS streams
    iframeM3u8s.forEach((m3u8, idx) => {
      addStream({
        label: `Canlı Yayın (Player ${idx + 1})`,
        url: m3u8,
        type: 'hls',
      });
    });

    // Priority 3: Public FTA HLS streams from iptv-org
    iptvMatches.forEach((entry, idx) => {
      const qTag = entry.quality ? ` ${entry.quality}` : '';
      addStream({
        label:
          streams.length === 0 && idx === 0
            ? `Canlı Yayın${qTag || ' (HD)'}`
            : `Yedek Yayın ${idx + 1}${qTag}`,
        url: entry.url,
        type: 'hls',
      });
    });

    // Priority 4: Last-resort iframe fallback if no direct HLS stream could be resolved
    if (streams.length === 0 && embeddedIframeUrl) {
      addStream({
        label: 'Web Oynatıcı (Canlı)',
        url: embeddedIframeUrl,
        type: 'iframe',
      });
    }

    const poster = item.poster || (iptvMatches[0]?.logo || '');

    return {
      id: item.id,
      title: item.title,
      poster,
      description,
      quality: 'CANLI',
      category: 'Canlı TV',
      ageRating: 'Genel İzleyici',
      streams,
    };
  },
};
