export const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

export const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': '*',
};

export function applyCors(res) {
  for (const [k, v] of Object.entries(CORS_HEADERS)) {
    res.setHeader(k, v);
  }
}

export function getOrigin(req) {
  const protoHeader = req.headers['x-forwarded-proto'];
  const proto = Array.isArray(protoHeader) ? protoHeader[0] : protoHeader || 'https';
  const hostHeader = req.headers['x-forwarded-host'] || req.headers.host || 'localhost';
  const host = Array.isArray(hostHeader) ? hostHeader[0] : hostHeader;
  return `${proto.split(',')[0].trim()}://${host.split(',')[0].trim()}`;
}

export function parseTargetUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function fetchUpstream(targetUrl, referer) {
  const headers = {
    'User-Agent': USER_AGENT,
    'Accept-Language': 'tr-TR,tr;q=0.9,en;q=0.8',
  };
  if (referer) {
    headers.Referer = referer;
  }
  return fetch(targetUrl, {
    method: 'GET',
    headers,
    redirect: 'follow',
  });
}

export function rewriteM3u8(content, baseUrl, proxyOrigin, referer) {
  const toProxy = (rawUrl) => {
    const abs = new URL(rawUrl, baseUrl).toString();
    let proxied = `${proxyOrigin}/__hls?url=${encodeURIComponent(abs)}`;
    if (referer) {
      proxied += `&referer=${encodeURIComponent(referer)}`;
    }
    return proxied;
  };

  const lines = content.split(/\r?\n/);
  const out = [];
  let skipNextUriLine = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      out.push(line);
      continue;
    }

    if (skipNextUriLine) {
      if (!trimmed.startsWith('#')) {
        skipNextUriLine = false;
        continue;
      }
      skipNextUriLine = false;
    }

    // Filter out AV1 streams (unsupported on 2018 Samsung NU7500 Tizen 4.0)
    if (trimmed.startsWith('#EXT-X-STREAM-INF:') && /av01\./i.test(trimmed)) {
      skipNextUriLine = true;
      continue;
    }

    if (trimmed.startsWith('#')) {
      out.push(line.replace(/URI="([^"]+)"/g, (_m, uri) => `URI="${toProxy(uri)}"`));
    } else {
      out.push(toProxy(trimmed));
    }
  }

  return out.join('\n');
}
