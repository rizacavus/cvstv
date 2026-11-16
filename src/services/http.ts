import { loadProxyUrl } from './storage';

export function getProxyOrigin(): string | null {
  if (import.meta.env.DEV) return '';
  const proxy = loadProxyUrl().trim().replace(/\/+$/, '');
  return proxy ? proxy : null;
}

export async function fetchText(url: string, referer?: string): Promise<string> {
  const proxyOrigin = getProxyOrigin();
  let targetUrl = url;
  if (proxyOrigin !== null) {
    targetUrl = `${proxyOrigin}/__proxy?url=${encodeURIComponent(url)}`;
    if (referer) {
      targetUrl += `&referer=${encodeURIComponent(referer)}`;
    }
  }

  const response = await fetch(targetUrl, {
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
