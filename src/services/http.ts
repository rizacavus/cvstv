import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { loadProxyUrl } from './storage';

const DEFAULT_HTTP_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

interface AndroidWebFetchBridge {
  fetch(reqId: string, url: string, method: string, referer: string, body: string): void;
  getLocalProxyUrl?(): string;
}

interface PendingWebFetch {
  resolve: (text: string) => void;
  reject: (err: Error) => void;
  timer: number;
}

const pendingWebFetches = new Map<string, PendingWebFetch>();
let webFetchCounter = 0;

function ensureWebFetchCallback(): void {
  const w = window as unknown as {
    __androidWebFetchDone?: (reqId: string, status: number, text: string) => void;
  };
  if (!w.__androidWebFetchDone) {
    w.__androidWebFetchDone = (reqId: string, status: number, text: string) => {
      const pending = pendingWebFetches.get(reqId);
      if (!pending) return;
      pendingWebFetches.delete(reqId);
      window.clearTimeout(pending.timer);
      if (status >= 200 && status < 300) {
        pending.resolve(text);
      } else {
        pending.reject(new Error(status > 0 ? `HTTP ${status}` : text || 'WebFetch failed'));
      }
    };
  }
}

function getAndroidWebFetch(): AndroidWebFetchBridge | null {
  try {
    const w = window as unknown as { AndroidWebFetch?: AndroidWebFetchBridge };
    return w.AndroidWebFetch || null;
  } catch {
    return null;
  }
}

function androidWebFetchRequest(
  url: string,
  method: 'GET' | 'POST',
  referer = '',
  body = ''
): Promise<string> {
  const bridge = getAndroidWebFetch();
  if (!bridge) {
    return Promise.reject(new Error('AndroidWebFetch unavailable'));
  }
  ensureWebFetchCallback();
  const reqId = `wf_${Date.now()}_${++webFetchCounter}`;
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      if (pendingWebFetches.has(reqId)) {
        pendingWebFetches.delete(reqId);
        reject(new Error('WebView bağlantı zaman aşımına uğradı'));
      }
    }, 28000);
    pendingWebFetches.set(reqId, { resolve, reject, timer });
    bridge.fetch(reqId, url, method, referer, body);
  });
}

function isNativeApp(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export function getCloudProxyOrigin(): string | null {
  if (import.meta.env.DEV) return '';
  const proxy = loadProxyUrl().trim().replace(/\/+$/, '');
  return proxy ? proxy : null;
}

export function getProxyOrigin(): string | null {
  if (import.meta.env.DEV) return '';
  if (isNativeApp()) {
    const localProxy = getAndroidWebFetch()?.getLocalProxyUrl?.();
    if (localProxy) return localProxy.replace(/\/+$/, '');
  }
  const proxy = loadProxyUrl().trim().replace(/\/+$/, '');
  return proxy ? proxy : null;
}

export function buildCloudImageProxyUrl(imageUrl: string, referer?: string): string {
  if (!imageUrl) return '';
  const cloudProxy = getCloudProxyOrigin();
  if (cloudProxy === null) return imageUrl;
  let target = `${cloudProxy}/__hls?url=${encodeURIComponent(imageUrl)}`;
  if (referer) {
    target += `&referer=${encodeURIComponent(referer)}`;
  }
  return target;
}

export async function fetchTextViaCloudProxy(url: string, referer?: string): Promise<string> {
  const cloudProxy = getCloudProxyOrigin();
  if (cloudProxy !== null) {
    let targetUrl = `${cloudProxy}/__proxy?url=${encodeURIComponent(url)}`;
    if (referer) {
      targetUrl += `&referer=${encodeURIComponent(referer)}`;
    }
    try {
      return await doGetText(targetUrl);
    } catch {
      // Fallback to standard fetchText
    }
  }
  return fetchText(url, referer);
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
      if (getAndroidWebFetch()) {
        try {
          return await androidWebFetchRequest(url, 'GET', referer || '', '');
        } catch (wfErr) {
          if (proxyOrigin !== null && !url.includes('dizibox')) {
            try {
              return await doGetText(buildProxyUrl());
            } catch {
              // Keep WebView/native error instead of proxy 404/502
            }
          }
          throw wfErr;
        }
      }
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
    try {
      return await nativeHttpRequest(
        url,
        'POST',
        {
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          'X-Requested-With': 'XMLHttpRequest',
          'User-Agent': DEFAULT_HTTP_UA,
        },
        body
      );
    } catch (nativeErr) {
      if (getAndroidWebFetch()) {
        return androidWebFetchRequest(url, 'POST', '', body);
      }
      throw nativeErr;
    }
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

export async function postJsonText(url: string, body: string, timeoutMs = 6000): Promise<string> {
  if (isNativeApp()) {
    return nativeHttpRequest(
      url,
      'POST',
      {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'User-Agent': DEFAULT_HTTP_UA,
      },
      body
    );
  }
  const response = await fetchWithTimeout(
    url,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body,
    },
    timeoutMs
  );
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
