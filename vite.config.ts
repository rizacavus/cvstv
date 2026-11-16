import { defineConfig, Plugin } from 'vite';
import legacy from '@vitejs/plugin-legacy';
import { execFile, spawn } from 'node:child_process';
import { URL } from 'node:url';

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

function rewriteM3u8(content: string, baseUrl: string, referer?: string | null): string {
  const toProxy = (rawUrl: string): string => {
    const abs = new URL(rawUrl, baseUrl).toString();
    let proxied = `/__hls?url=${encodeURIComponent(abs)}`;
    if (referer) {
      proxied += `&referer=${encodeURIComponent(referer)}`;
    }
    return proxied;
  };

  return content
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      if (trimmed.startsWith('#')) {
        return line.replace(/URI="([^"]+)"/g, (_m, uri) => `URI="${toProxy(uri)}"`);
      }
      return toProxy(trimmed);
    })
    .join('\n');
}

function devCorsProxy(): Plugin {
  return {
    name: 'dev-cors-proxy',
    configureServer(server) {
      server.middlewares.use('/__proxy', (req, res) => {
        const reqUrl = new URL(req.url || '', 'http://localhost');
        const target = reqUrl.searchParams.get('url');
        const referer = reqUrl.searchParams.get('referer');
        const injectBase = reqUrl.searchParams.get('base') === '1';

        if (!target) {
          res.statusCode = 400;
          res.end('Missing url parameter');
          return;
        }

        let parsed: URL;
        try {
          parsed = new URL(target);
        } catch {
          res.statusCode = 400;
          res.end('Invalid URL');
          return;
        }

        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          res.statusCode = 400;
          res.end('Unsupported protocol');
          return;
        }

        const args = [
          '-s',
          '-L',
          '--max-time',
          '15',
          '-A',
          USER_AGENT,
          '-H',
          'Accept-Language: tr-TR,tr;q=0.9,en;q=0.8',
        ];
        if (referer) {
          args.push('-H', `Referer: ${referer}`);
        }
        args.push(parsed.toString());

        execFile('curl.exe', args, { maxBuffer: 10 * 1024 * 1024 }, (err, stdout, stderr) => {
          if (err) {
            res.statusCode = 502;
            res.end(`Proxy error: ${stderr || err.message}`);
            return;
          }
          let body = stdout;
          if (injectBase) {
            const baseTag = `<base href="${parsed.origin}/">`;
            if (/<head[^>]*>/i.test(body)) {
              body = body.replace(/<head[^>]*>/i, (m) => `${m}${baseTag}`);
            } else {
              body = `${baseTag}${body}`;
            }
          }
          res.statusCode = 200;
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.end(body);
        });
      });

      server.middlewares.use('/__hls', (req, res) => {
        const reqUrl = new URL(req.url || '', 'http://localhost');
        const target = reqUrl.searchParams.get('url');
        const referer = reqUrl.searchParams.get('referer');

        if (!target) {
          res.statusCode = 400;
          res.end('Missing url parameter');
          return;
        }

        let parsed: URL;
        try {
          parsed = new URL(target);
        } catch {
          res.statusCode = 400;
          res.end('Invalid URL');
          return;
        }

        const args = ['-s', '-L', '--max-time', '20', '-A', USER_AGENT];
        if (referer) {
          args.push('-H', `Referer: ${referer}`);
        }
        args.push(parsed.toString());

        const child = spawn('curl.exe', args);
        const chunks: Buffer[] = [];

        child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
        child.on('error', (err) => {
          res.statusCode = 502;
          res.end(`HLS proxy error: ${err.message}`);
        });
        child.on('close', (code) => {
          if (code !== 0) {
            res.statusCode = 502;
            res.end(`curl exited with code ${code}`);
            return;
          }
          const buf = Buffer.concat(chunks);
          const headText = buf.slice(0, 32).toString('utf8').trimStart();
          if (headText.startsWith('#EXTM3U')) {
            const rewritten = rewriteM3u8(buf.toString('utf8'), parsed.toString(), referer);
            res.statusCode = 200;
            res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
            res.setHeader('Access-Control-Allow-Origin', '*');
            res.end(rewritten);
            return;
          }

          res.statusCode = 200;
          if (parsed.pathname.endsWith('.vtt')) {
            res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
          } else {
            res.setHeader('Content-Type', 'application/octet-stream');
          }
          res.setHeader('Access-Control-Allow-Origin', '*');
          res.end(buf);
        });
      });
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [
    devCorsProxy(),
    legacy({
      targets: ['chrome >= 56'],
      additionalLegacyPolyfills: ['regenerator-runtime/runtime'],
    }),
  ],
  server: {
    port: 5173,
    host: true,
  },
});
