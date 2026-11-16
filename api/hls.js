import { applyCors, fetchUpstream, getOrigin, parseTargetUrl, rewriteM3u8 } from './_shared.js';

export default async function handler(req, res) {
  applyCors(res);
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  const reqUrl = new URL(req.url || '', 'http://localhost');
  const parsed = parseTargetUrl(reqUrl.searchParams.get('url'));
  const referer = reqUrl.searchParams.get('referer');

  if (!parsed) {
    res.status(400).send('Invalid or missing url parameter');
    return;
  }

  try {
    const upstream = await fetchUpstream(parsed.toString(), referer);
    const buf = Buffer.from(await upstream.arrayBuffer());
    const headText = buf.slice(0, 32).toString('utf8').trimStart();

    if (headText.startsWith('#EXTM3U')) {
      const rewritten = rewriteM3u8(
        buf.toString('utf8'),
        upstream.url || parsed.toString(),
        getOrigin(req),
        referer
      );
      res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
      res.status(upstream.status).send(rewritten);
      return;
    }

    res.setHeader(
      'Content-Type',
      parsed.pathname.endsWith('.vtt')
        ? 'text/vtt; charset=utf-8'
        : upstream.headers.get('content-type') || 'application/octet-stream'
    );
    res.status(upstream.status).send(buf);
  } catch (err) {
    res.status(502).send(`HLS proxy error: ${err instanceof Error ? err.message : String(err)}`);
  }
}
