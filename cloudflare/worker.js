const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': '*',
};

function rewriteM3u8(content, baseUrl, workerOrigin, referer) {
  const toProxy = (rawUrl) => {
    const abs = new URL(rawUrl, baseUrl).toString();
    let proxied = `${workerOrigin}/__hls?url=${encodeURIComponent(abs)}`;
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

function buildUpstreamHeaders(referer) {
  const headers = new Headers({
    'User-Agent': USER_AGENT,
    'Accept-Language': 'tr-TR,tr;q=0.9,en;q=0.8',
  });
  if (referer) {
    headers.set('Referer', referer);
  }
  return headers;
}

export default {
  async fetch(request) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const reqUrl = new URL(request.url);
    const target = reqUrl.searchParams.get('url');
    const referer = reqUrl.searchParams.get('referer');

    if (reqUrl.pathname === '/' || reqUrl.pathname === '/health') {
      return new Response('CVS TV Proxy OK', {
        status: 200,
        headers: { ...CORS_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' },
      });
    }

    if (reqUrl.pathname !== '/__proxy' && reqUrl.pathname !== '/__hls') {
      return new Response('Not Found', { status: 404, headers: CORS_HEADERS });
    }

    if (!target) {
      return new Response('Missing url parameter', { status: 400, headers: CORS_HEADERS });
    }

    let parsed;
    try {
      parsed = new URL(target);
    } catch {
      return new Response('Invalid URL', { status: 400, headers: CORS_HEADERS });
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return new Response('Unsupported protocol', { status: 400, headers: CORS_HEADERS });
    }

    const upstream = await fetch(parsed.toString(), {
      method: 'GET',
      headers: buildUpstreamHeaders(referer),
      redirect: 'follow',
    });

    if (reqUrl.pathname === '/__proxy') {
      let body = await upstream.text();
      if (reqUrl.searchParams.get('base') === '1') {
        const baseTag = `<base href="${parsed.origin}/">`;
        body = /<head[^>]*>/i.test(body)
          ? body.replace(/<head[^>]*>/i, (m) => `${m}${baseTag}`)
          : `${baseTag}${body}`;
      }
      return new Response(body, {
        status: upstream.status,
        headers: {
          ...CORS_HEADERS,
          'Content-Type': upstream.headers.get('Content-Type') || 'text/html; charset=utf-8',
        },
      });
    }

    // /__hls
    const contentType = (upstream.headers.get('Content-Type') || '').toLowerCase();
    const isPlaylist =
      contentType.includes('mpegurl') || parsed.pathname.toLowerCase().endsWith('.m3u8');

    if (isPlaylist || contentType.startsWith('text/')) {
      const text = await upstream.text();
      if (text.trimStart().startsWith('#EXTM3U')) {
        const rewritten = rewriteM3u8(text, upstream.url || parsed.toString(), reqUrl.origin, referer);
        return new Response(rewritten, {
          status: upstream.status,
          headers: {
            ...CORS_HEADERS,
            'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8',
          },
        });
      }
      return new Response(text, {
        status: upstream.status,
        headers: {
          ...CORS_HEADERS,
          'Content-Type': parsed.pathname.endsWith('.vtt')
            ? 'text/vtt; charset=utf-8'
            : upstream.headers.get('Content-Type') || 'text/plain; charset=utf-8',
        },
      });
    }

    const resHeaders = new Headers(CORS_HEADERS);
    resHeaders.set(
      'Content-Type',
      parsed.pathname.endsWith('.vtt')
        ? 'text/vtt; charset=utf-8'
        : upstream.headers.get('Content-Type') || 'application/octet-stream'
    );
    const len = upstream.headers.get('Content-Length');
    if (len) resHeaders.set('Content-Length', len);

    return new Response(upstream.body, {
      status: upstream.status,
      headers: resHeaders,
    });
  },
};
