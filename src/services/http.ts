import { loadProxyUrl } from './storage';

export function getProxyOrigin(): string | null {
  if (import.meta.env.DEV) return '';
  const proxy = loadProxyUrl().trim().replace(/\/+$/, '');
  return proxy ? proxy : null;
}

function fetchWithTimeout(input: string, init: RequestInit, timeoutMs = 15000): Promise<Response> {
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
  if (proxyOrigin !== null) {
    let targetUrl = `${proxyOrigin}/__proxy?url=${encodeURIComponent(url)}`;
    if (referer) {
      targetUrl += `&referer=${encodeURIComponent(referer)}`;
    }
    try {
      return await doGetText(targetUrl);
    } catch (proxyErr) {
      if (!import.meta.env.DEV) {
        return doGetText(url);
      }
      throw proxyErr;
    }
  }

  return doGetText(url);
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
