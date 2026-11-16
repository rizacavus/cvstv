import { applyCors, fetchUpstream, parseTargetUrl } from './_shared.js';

export default async function handler(req, res) {
  applyCors(res);
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  const reqUrl = new URL(req.url || '', 'http://localhost');
  const parsed = parseTargetUrl(reqUrl.searchParams.get('url'));
  const referer = reqUrl.searchParams.get('referer');
  const injectBase = reqUrl.searchParams.get('base') === '1';

  if (!parsed) {
    res.status(400).send('Invalid or missing url parameter');
    return;
  }

  try {
    const upstream = await fetchUpstream(parsed.toString(), referer);
    let body = await upstream.text();
    if (injectBase) {
      const baseTag = `<base href="${parsed.origin}/">`;
      body = /<head[^>]*>/i.test(body)
        ? body.replace(/<head[^>]*>/i, (m) => `${m}${baseTag}`)
        : `${baseTag}${body}`;
    }
    res.setHeader('Content-Type', upstream.headers.get('content-type') || 'text/html; charset=utf-8');
    res.status(upstream.status).send(body);
  } catch (err) {
    res.status(502).send(`Proxy error: ${err instanceof Error ? err.message : String(err)}`);
  }
}
