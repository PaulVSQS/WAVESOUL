import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import https from 'node:https';
import type { IncomingMessage, ServerResponse } from 'node:http';

// ─────────────────────────────────────────────────────────────────────────────
// Proxy de audio para desarrollo (solo dev)
// En producción necesitarías una función serverless equivalente que descargue
// el audio remoto y lo sirva con las cabeceras CORS correctas.
// ─────────────────────────────────────────────────────────────────────────────

const AUDIO_PROXY_ALLOWLIST = [
  'audio-ssl.itunes.apple.com',
  'mzstatic.com',
  'dzcdn.net',
  'deezer.com',
  'aod.itunes.apple.com',
  'aodp.itunes.apple.com',
];

function isAllowedHost(hostname: string): boolean {
  return AUDIO_PROXY_ALLOWLIST.some(
    (allowed) => hostname === allowed || hostname.endsWith('.' + allowed),
  );
}

function handleAudioProxy(req: IncomingMessage, res: ServerResponse): void {
  // req.url viene con el prefijo /audio-proxy ya incluido
  const rawSearch = req.url?.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
  const params = new URLSearchParams(rawSearch);
  const targetUrl = params.get('url');

  if (!targetUrl) {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Falta el parámetro ?url=');
    return;
  }

  let parsed: URL;
  try {
    parsed = new URL(targetUrl);
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('URL inválida');
    return;
  }

  if (parsed.protocol !== 'https:') {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Solo se permiten URLs https');
    return;
  }

  if (!isAllowedHost(parsed.hostname)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(`Host no permitido: ${parsed.hostname}`);
    return;
  }

  const forwardHeaders: Record<string, string> = {
    'User-Agent': 'Mozilla/5.0 WaveSoul-AudioProxy/1.0',
    Accept: 'audio/*,*/*;q=0.8',
  };

  if (req.headers.range) {
    forwardHeaders['Range'] = req.headers.range as string;
  }

  const proxyReq = https.request(
    {
      hostname: parsed.hostname,
      port: 443,
      path: parsed.pathname + parsed.search,
      method: 'GET',
      headers: forwardHeaders,
    },
    (proxyRes) => {
      const outHeaders: Record<string, string | string[]> = {
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'public, max-age=3600',
        'Accept-Ranges': 'bytes',
        'Content-Type': proxyRes.headers['content-type'] ?? 'audio/mpeg',
      };
      if (proxyRes.headers['content-length']) {
        outHeaders['Content-Length'] = proxyRes.headers['content-length'];
      }
      if (proxyRes.headers['content-range']) {
        outHeaders['Content-Range'] = proxyRes.headers['content-range'] as string;
      }

      res.writeHead(proxyRes.statusCode ?? 200, outHeaders);
      proxyRes.pipe(res, { end: true });
    },
  );

  proxyReq.on('error', (err) => {
    if (!res.headersSent) {
      res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(`Error del proxy: ${err.message}`);
    }
  });

  proxyReq.end();
}

export default defineConfig({
  plugins: [
    react(),
    // Plugin inline para el proxy de audio (solo corre en dev)
    {
      name: 'wavesoul-audio-proxy',
      configureServer(server) {
        server.middlewares.use((req, res, next) => {
          if (req.url?.startsWith('/audio-proxy')) {
            handleAudioProxy(req, res);
          } else {
            next();
          }
        });
      },
    },
  ],
  server: {
    proxy: {
      // Proxy hacia iTunes Search API (evita problemas de CORS en desarrollo)
      '/itunes-api': {
        target: 'https://itunes.apple.com',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/itunes-api/, ''),
      },
      // Proxy hacia Deezer API pública (respaldo cuando iTunes no tiene preview)
      '/deezer-api': {
        target: 'https://api.deezer.com',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/deezer-api/, ''),
      },
    },
  },
});
