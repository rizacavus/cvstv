import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { loadProxyUrl } from './storage';

const DEFAULT_HTTP_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

function isNativeApp(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export function getProxyOrigin(): string | null {
  if (import.meta.env.DEV) return '';
  const proxy = loadProxyUrl().trim().replace(/\/+$/, '');
  return proxy ? proxy : null;
}

async function nativeHttpRequest(
  url: string,
  method: 'GET' | 'POST',
  headers: Record<string, string>,
  data?: string
): Promise<string> {
  const res = await CapacitorHttp.request({
    url,
    method,
    headers,
    data,
    responseType: 'text',
    connectTimeout: 25000,
    readTimeout: 25000,
  });
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`HTTP ${res.status}`);
  }
  return typeof res.data === 'string' ? res.data : JSON.stringify(res.data);
}

function fetchWithTimeout(input: string, init: RequestInit, timeoutMs = 30000): Promise<Response> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = window.setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(new Error('Bağlantı zaman aşımına uğradı'));
      }
    }, timeoutMs);

    fetch(input, init)
      .then((res) => {
        if (!settled) {
          settled = true;
          window.clearTimeout(timer);
          resolve(res);
        }
      })
      .catch((err) => {
        if (!settled) {
          settled = true;
          window.clearTimeout(timer);
          reject(err);
        }
      });
  });
}

async function doGetText(targetUrl: string): Promise<string> {
  const response = await fetchWithTimeout(targetUrl, {
    method: 'GET',
    headers: {
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    },
  });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}: ${response.statusText}`);
  }
  return response.text();
}

export async function fetchText(url: string, referer?: string): Promise<string> {
  const proxyOrigin = getProxyOrigin();
  const buildProxyUrl = () => {
    let targetUrl = `${proxyOrigin}/__proxy?url=${encodeURIComponent(url)}`;
    if (referer) {
      targetUrl += `&referer=${encodeURIComponent(referer)}`;
    }
    return targetUrl;
  };

  if (import.meta.env.DEV && proxyOrigin !== null) {
    return doGetText(buildProxyUrl());
  }

  if (isNativeApp()) {
    const nativeHeaders: Record<string, string> = {
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'User-Agent': DEFAULT_HTTP_UA,
    };
    if (referer) {
      nativeHeaders.Referer = referer;
    }
    try {
      return await nativeHttpRequest(url, 'GET', nativeHeaders);
    } catch (nativeErr) {
      if (proxyOrigin !== null && !url.includes('dizibox')) {
        return doGetText(buildProxyUrl());
      }
      throw nativeErr;
    }
  }

  // On TV: direct fetch for regular pages (faster + avoids cloud geo/404 blocks);
  // use proxy first only when a Referer header is explicitly required.
  if (proxyOrigin !== null && referer) {
    try {
      return await doGetText(buildProxyUrl());
    } catch {
      return doGetText(url);
    }
  }

  try {
    return await doGetText(url);
  } catch (directErr) {
    if (proxyOrigin !== null && !url.includes('dizibox')) {
      return doGetText(buildProxyUrl());
    }
    throw directErr;
  }
}

export async function postFormText(url: string, body: string): Promise<string> {
  if (isNativeApp()) {
    return nativeHttpRequest(
      url,
      'POST',
      {
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        'X-Requested-With': 'XMLHttpRequest',
        'User-Agent': DEFAULT_HTTP_UA,
      },
      body
    );
  }
  const response = await fetchWithTimeout(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
      'X-Requested-With': 'XMLHttpRequest',
    },
    body,
  });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}: ${response.statusText}`);
  }
  return response.text();
}

export function parseHtml(html: string): Document {
  return new DOMParser().parseFromString(html, 'text/html');
}

export function resolveUrl(baseUrl: string, path: string): string {
  if (!path) return '';
  if (path.startsWith('http://') || path.startsWith('https://')) return path;
  if (path.startsWith('//')) return `https:${path}`;
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  return `${cleanBase}${cleanPath}`;
}
