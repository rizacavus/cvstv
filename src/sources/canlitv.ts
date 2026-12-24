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
 * Exact TRT stream host tokens so tabii.com / medya.trt.com.tr multi-channel pages
 * ONLY return the specific TRT channel requested (never mixing TRT 1 with TRT 2, TRT Spor, etc.).
 */
const TRT_HOST_TOKENS: Record<string, string[]> = {
  trt1: ['tv-trt1.'],
  trt2: ['tv-trt2.'],
  trtspor: ['tv-trtspor1.', 'tv-trtspor.'],
  trtspor2: ['tv-trtspor2.'],
  trtsporyildiz: ['tv-trtspor2.', 'tv-trtsporyildiz.'],
  trthaber: ['tv-trthaber.'],
  trtcocuk: ['tv-trtcocuk.'],
  trtbelgesel: ['tv-trtbelgesel.'],
  trtmuzik: ['tv-trtmuzik.'],
  trtavaz: ['tv-trtavaz.'],
  trtkurdi: ['tv-trtkurdi.'],
  trtarabi: ['tv-trtarabi.', 'tv-trtarabi'],
  trtworld: ['tv-trtworld.'],
  trtturk: ['tv-trtturk.'],
  trtdiyanet: ['tv-trtdiyanet.'],
  diyanettv: ['tv-trtdiyanet.'],
  trtebailkokul: ['tv-e-okul01.'],
  trtebaortaokul: ['tv-e-okul02.'],
  trtebalise: ['tv-e-okul03.'],
};

/**
 * Alias groups to match tr.canlitv.watch channel names with iptv-org public FTA playlists.
 */
const CHANNEL_ALIASES: Record<string, string[]> = {
  nowtv: ['now', 'nowtv', 'foxtv', 'fox'],
  now: ['nowtv', 'now', 'foxtv'],
  foxtv: ['now', 'nowtv', 'foxtv'],
  trt1: ['trt1'],
  trt2: ['trt2'],
  trtspor: ['trtspor'],
  trtsporyildiz: ['trtsporyildiz', 'trtspor2'],
  trtspor2: ['trtsporyildiz', 'trtspor2'],
  trthaber: ['trthaber'],
  trtcocuk: ['trtcocuk'],
  trtbelgesel: ['trtbelgesel'],
  trtmuzik: ['trtmuzik'],
  trtavaz: ['trtavaz'],
  trtkurdi: ['trtkurdi'],
  trtarabi: ['trtarabi'],
  trtworld: ['trtworld'],
  trtturk: ['trtturk'],
  showtv: ['showtv'],
  kanald: ['kanald'],
  startv: ['startv', 'star'],
  atv: ['atv'],
  tv8: ['tv8'],
  tv85: ['tv85', 'tv8bucuk'],
  a2: ['a2', 'a2tv'],
  a2tv: ['a2', 'a2tv'],
  ahaber: ['ahaber'],
  aspor: ['aspor'],
  apara: ['apara'],
  anews: ['anews'],
  cnnturk: ['cnnturk'],
  haberturk: ['haberturk', 'haberturktv'],
  ntv: ['ntv'],
  halktv: ['halktv'],
  sozcutv: ['szctv', 'sozcutv', 'szc'],
  szctv: ['szctv', 'sozcutv', 'szc'],
  beyaztv: ['beyaztv'],
  kanal7: ['kanal7'],
  '24tv': ['24tv', 'kanal24', 'tv24'],
  '360': ['360', '360tv', 'tv360'],
  '360tv': ['360', '360tv', 'tv360'],
  tv360: ['360', '360tv', 'tv360'],
  ulketv: ['ulketv'],
  tgrthaber: ['tgrthaber'],
  haberglobal: ['haberglobal'],
  tv100: ['tv100'],
  tvnet: ['tvnet'],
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

function getCountryCodesForCategory(categoryPath: string): string[] {
  const lower = (categoryPath || '').toLowerCase();
  if (lower.indexOf('azerbaycan') !== -1) return ['az', 'tr'];
  if (lower.indexOf('kktc') !== -1) return ['cy', 'tr'];
  if (lower.indexOf('deutsche') !== -1) return ['de'];
  if (lower.indexOf('yabanci') !== -1) return ['tr', 'de', 'az', 'cy'];
  return ['tr'];
}

async function loadIptvPool(codes: string[]): Promise<IptvChannelEntry[]> {
  const lists = await Promise.all(codes.map((c) => loadIptvCountry(c)));
  const merged: IptvChannelEntry[] = [];
  for (let i = 0; i < lists.length; i++) {
    merged.push(...lists[i]);
  }
  return merged;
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

  // Only add/remove trailing "tv" for non-TRT channels (prevents trt1 / trt2 confusion)
  if (!normTitle.startsWith('trt')) {
    if (normTitle.endsWith('tv') && normTitle.length > 3) {
      candidateKeys.add(normTitle.slice(0, -2));
    } else if (normTitle && !normTitle.endsWith('tv')) {
      candidateKeys.add(`${normTitle}tv`);
    }
  }

  for (const key of Array.from(candidateKeys)) {
    const aliases = CHANNEL_ALIASES[key];
    if (aliases) {
      aliases.forEach((a) => candidateKeys.add(a));
    }
  }

  const exact: IptvChannelEntry[] = [];
  const seenUrls = new Set<string>();

  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    const noTv = !e.norm.startsWith('trt') && e.norm.endsWith('tv') && e.norm.length > 3 ? e.norm.slice(0, -2) : e.norm;
    if (candidateKeys.has(e.norm) || candidateKeys.has(noTv)) {
      const urlKey = e.url.split('?')[0].toLowerCase();
      if (!seenUrls.has(urlKey)) {
        seenUrls.add(urlKey);
        exact.push(e);
      }
    }
  }

  return exact;
}

function hasPlayableSource(item: MediaItem, iptvEntries: IptvChannelEntry[]): boolean {
  const slug = item.url.replace(/\/+$/, '').split('/').pop() || '';
  const normTitle = normalizeKey(item.title);
  const normSlug = normalizeKey(slug);

  if (OFFICIAL_LIVE_PAGES[normTitle] || OFFICIAL_LIVE_PAGES[normSlug]) {
    return true;
  }
  if (TRT_HOST_TOKENS[normTitle] || TRT_HOST_TOKENS[normSlug]) {
    return true;
  }
  return findIptvMatches(iptvEntries, item.title, slug).length > 0;
}

function extractM3u8UrlsFromHtml(html: string, normChannelKey = ''): string[] {
  const unescaped = html
    .replace(/\\u0026/gi, '&')
    .replace(/\\u002f/gi, '/')
    .replace(/\\\//g, '/')
    .replace(/&amp;/g, '&');

  const matches = unescaped.match(/https?:\/\/[^"'\\\s<>]+?\.m3u8(?:\?[^"'\\\s<>]*)?/gi) || [];
  const out: string[] = [];
  const seen = new Set<string>();
  const trtTokens = TRT_HOST_TOKENS[normChannelKey] || null;

  for (let i = 0; i < matches.length; i++) {
    const clean = matches[i].replace(/[,;)\]}]+$/, '').trim();
    if (!clean || clean.length < 15) continue;
    if (/\/(ads?|preroll|bumper|promo|test|sample)\b/i.test(clean)) continue;

    const lowerClean = clean.toLowerCase();
    // Critical: tabii.com & medya.trt.com.tr pages embed EVERY TRT channel's m3u8 URL.
    // Strictly filter medya.trt.com.tr URLs so TRT 1 only gets tv-trt1, TRT 2 only gets tv-trt2, etc.
    if (lowerClean.indexOf('medya.trt.com.tr') !== -1) {
      if (!trtTokens || !trtTokens.some((tok) => lowerClean.indexOf(tok) !== -1)) {
        continue;
      }
    }

    const key = lowerClean.split('?')[0];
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
    const [html, iptvEntries] = await Promise.all([
      fetchTextViaCloudProxy(baseUrl),
      loadIptvPool(['tr']),
    ]);
    const allChannels = parseChannelsFromHtml(html, baseUrl);
    const playable = allChannels.filter((item) => hasPlayableSource(item, iptvEntries));
    if (playable.length > 0) {
      cachedHomeChannels = playable;
    }
    return playable;
  },

  async fetchCategory(baseUrl: string, categoryPath: string, page = 1): Promise<MediaItem[]> {
    if (page > 1) return [];
    if (!categoryPath) {
      return this.fetchHome(baseUrl, 1);
    }
    const targetUrl = resolveUrl(baseUrl, categoryPath);
    const codes = getCountryCodesForCategory(categoryPath);
    const [html, iptvEntries] = await Promise.all([
      fetchTextViaCloudProxy(targetUrl, baseUrl),
      loadIptvPool(codes),
    ]);
    const allChannels = parseChannelsFromHtml(html, baseUrl);
    return allChannels.filter((item) => hasPlayableSource(item, iptvEntries));
  },

  async search(baseUrl: string, query: string): Promise<MediaItem[]> {
    const cleanQuery = query.trim();
    if (!cleanQuery) return [];

    const searchUrl = `${baseUrl.replace(/\/+$/, '')}/arama?search=${encodeURIComponent(cleanQuery)}`;
    const results: MediaItem[] = [];
    const seen = new Set<string>();

    const iptvEntries = await loadIptvPool(['tr', 'az', 'cy', 'de']);

    try {
      const html = await fetchTextViaCloudProxy(searchUrl, baseUrl);
      const parsed = parseChannelsFromHtml(html, baseUrl).filter((item) =>
        hasPlayableSource(item, iptvEntries)
      );
      for (let i = 0; i < parsed.length; i++) {
        if (!seen.has(parsed[i].url)) {
          seen.add(parsed[i].url);
          results.push(parsed[i]);
        }
      }
    } catch {
      // Fall through to local cached filter
    }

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
    const channelKey = TRT_HOST_TOKENS[normTitle]
      ? normTitle
      : TRT_HOST_TOKENS[normSlug]
        ? normSlug
        : normTitle || normSlug;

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

      const directM3u8s = extractM3u8UrlsFromHtml(pageHtml, channelKey);
      directM3u8s.forEach((m3u8, idx) => {
        addStream({
          label: idx === 0 ? 'Canlı Yayın 1' : `Canlı Yayın ${idx + 1}`,
          url: m3u8,
          type: 'hls',
        });
      });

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
      // Continue with official site & iptv-org resolvers
    }

    const officialPromise = (async (): Promise<string[]> => {
      if (!officialSiteUrl) return [];
      try {
        const html = await fetchText(officialSiteUrl);
        return extractM3u8UrlsFromHtml(html, channelKey);
      } catch {
        try {
          const html = await fetchTextViaCloudProxy(officialSiteUrl);
          return extractM3u8UrlsFromHtml(html, channelKey);
        } catch {
          return [];
        }
      }
    })();

    const iframeM3u8Promise = (async (): Promise<string[]> => {
      if (!embeddedIframeUrl) return [];
      try {
        const html = await fetchTextViaCloudProxy(embeddedIframeUrl, item.url);
        return extractM3u8UrlsFromHtml(html, channelKey);
      } catch {
        return [];
      }
    })();

    const iptvPromise = (async (): Promise<IptvChannelEntry[]> => {
      const trEntries = await loadIptvCountry('tr');
      let matches = findIptvMatches(trEntries, item.title, slug);
      if (matches.length === 0) {
        const otherEntries = await loadIptvPool(['az', 'cy', 'de']);
        matches = findIptvMatches(otherEntries, item.title, slug);
      }
      return matches;
    })();

    const [officialM3u8s, iframeM3u8s, iptvMatches] = await Promise.all([
      officialPromise,
      iframeM3u8Promise,
      iptvPromise,
    ]);

    officialM3u8s.forEach((m3u8, idx) => {
      addStream({
        label: idx === 0 ? 'Resmi Yayın (HD)' : `Resmi Yayın ${idx + 1}`,
        url: m3u8,
        type: 'hls',
      });
    });

    iframeM3u8s.forEach((m3u8, idx) => {
      addStream({
        label: `Canlı Yayın (Player ${idx + 1})`,
        url: m3u8,
        type: 'hls',
      });
    });

    iptvMatches.forEach((entry, idx) => {
      const qTag = entry.quality ? ` (${entry.quality})` : '';
      addStream({
        label:
          streams.length === 0 && idx === 0
            ? `Canlı Yayın${qTag || ' (HD)'}`
            : `Yedek Yayın ${idx + 1}${qTag}`,
        url: entry.url,
        type: 'hls',
      });
    });

    if (channelKey === 'trt1' && streams.length > 1) {
      const firstStream = streams.shift();
      if (firstStream) {
        streams.push(firstStream);
      }
    }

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
