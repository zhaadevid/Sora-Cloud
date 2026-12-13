#!/usr/bin/env node
/**
 * Static site server + small read-only API.
 *
 *   npm start
 *   PORT=8080 npm start
 *
 * The API exposes the same JSON configuration that the frontend uses, an
 * honest connection-status endpoint, and the WhatsApp connector used by the
 * dashboard.
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { proxyApi, providerCount } = require('./lib/gateway');
const { buildVMenu } = require('./lib/vmenu');
const cloud = require('./lib/whatsapp-cloud');
const { searchSong } = require('./lib/lyrics');
const { getBotSettings, saveBotSettings, resetBotSettings, getBotStats } = require('./lib/bot-settings');
const {
  PACKAGES,
  PaymentError,
  isBuatQrisConfigured,
  createPlanOrder,
  checkOrderStatus,
  handleBuatQrisWebhook,
  getUserPremiumStatus
} = require('./lib/payments');

// Baileys is the default on a persistent Node server.
// Cloud API is only used when explicitly requested with WA_MODE=cloud.
const useCloud = () => process.env.WA_MODE === 'cloud' && cloud.isConfigured();
// Lazy-loaded so static/API-only checks never pull in Baileys unnecessarily.
let whatsapp;
const getWhatsapp = () => (whatsapp ??= require('./lib/whatsapp'));

const root = __dirname;
const port = Number(process.env.PORT) || 3000;
const host = '0.0.0.0';

// Minimal .env loader for local development.
const envFile = path.join(root, '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!match || process.env[match[1]] !== undefined) continue;
    process.env[match[1]] = match[2].replace(/^["']|["']$/g, '');
  }
}

const readJson = (file) => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
const config = readJson('config/bot.json');
const features = readJson('data/features.json');
const commands = readJson('data/commands.json');
const apiMap = readJson('data/api-map.json');
const supabaseConfig = readJson('config/supabase.json');

const supabaseUrl = () => process.env.SUPABASE_URL || supabaseConfig.url || '';
const supabaseAnonKey = () => process.env.SUPABASE_ANON_KEY || supabaseConfig.anonKey || '';

const requireAuth = async (request) => {
  const header = request.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!token) return { ok: false, status: 401, error: 'Login diperlukan.' };

  const url = supabaseUrl();
  const key = supabaseAnonKey();
  if (!url || !key) return { ok: false, status: 503, error: 'Konfigurasi Supabase belum tersedia.' };

  try {
    const response = await fetch(`${url.replace(/\/$/, '')}/auth/v1/user`, {
      headers: { apikey: key, Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(8000)
    });
    if (response.status === 401 || response.status === 403) {
      return { ok: false, status: 401, error: 'Sesi tidak valid.' };
    }
    if (!response.ok) {
      return { ok: false, status: 503, error: 'Layanan autentikasi sedang sibuk. Coba lagi sebentar.' };
    }
    return { ok: true, user: await response.json() };
  } catch {
    return { ok: false, status: 502, error: 'Gagal memverifikasi sesi.' };
  }
};

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8'
};

const baseHeaders = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin'
};

const sendJson = (response, statusCode, payload) => {
  response.writeHead(statusCode, {
    ...baseHeaders,
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  response.end(JSON.stringify(payload, null, 2));
};

const sendText = (response, statusCode, text) => {
  response.writeHead(statusCode, {
    ...baseHeaders,
    'Content-Type': 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  response.end(text);
};

const readRawBody = (request) =>
  new Promise((resolve, reject) => {
    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => resolve(Buffer.concat(chunks)));
    request.on('error', reject);
  });

const sendNotFound = (response) => {
  let body;
  try {
    body = fs.readFileSync(path.join(root, '404.html'));
  } catch {
    body = Buffer.from(
      '<!doctype html><html lang="id"><head><meta charset="utf-8"><title>404 - Clint XD</title></head><body style="font-family:system-ui;background:#eef2f8;color:#0f172a;padding:48px"><h1>404</h1><p>Halaman tidak ditemukan.</p><p><a style="color:#2563eb" href="/">Kembali ke beranda</a></p></body></html>'
    );
  }
  response.writeHead(404, {
    ...baseHeaders,
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store'
  });
  response.end(body);
};

const isPublicPath = (pathname) =>
  pathname === '/index.html' ||
  pathname === '/docs.html' ||
  pathname === '/login.html' ||
  pathname === '/dashboard.html' ||
  pathname === '/404.html' ||
  pathname === '/privacy-policy.html' ||
  pathname === '/terms-of-service.html' ||
  pathname === '/lirik.html' ||
  pathname === '/robots.txt' ||
  pathname === '/sitemap.xml' ||
  pathname === '/favicon.ico' ||
  pathname === '/favicon.png' ||
  pathname.startsWith('/assets/');

const handler = (request, response) => {
  const url = new URL(request.url, `http://${request.headers.host || 'localhost'}`);

  const postAction =
    url.pathname === '/api/wa/connect' ||
    url.pathname === '/api/wa/pair' ||
    url.pathname === '/api/wa/logout' ||
    url.pathname === '/api/wa/webhook' ||
    url.pathname === '/api/bot/settings' ||
    url.pathname === '/api/bot/settings/reset' ||
    url.pathname === '/api/payments/create' ||
    url.pathname === '/api/payments/webhook';
  if (request.method !== 'GET' && request.method !== 'HEAD' && !(postAction && request.method === 'POST')) {
    response.writeHead(405, { ...baseHeaders, Allow: postAction ? 'GET, HEAD, POST' : 'GET, HEAD' });
    response.end('Method Not Allowed');
    return;
  }

  if (url.pathname === '/healthz') {
    if (request.method === 'HEAD') {
      response.writeHead(200, { ...baseHeaders, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end();
      return;
    }
    sendJson(response, 200, {
      ok: true,
      status: 'healthy',
      uptime: Math.floor(process.uptime())
    });
    return;
  }

  if (url.pathname === '/api/auth/config') {
    sendJson(response, 200, {
      supabaseEnabled: Boolean(supabaseUrl() && supabaseAnonKey())
    });
    return;
  }

  if (url.pathname === '/api/auth/session') {
    requireAuth(request).then((auth) => {
      if (!auth.ok) {
        sendJson(response, auth.status, { ok: false, error: auth.error });
        return;
      }
      sendJson(response, 200, { ok: true, user: auth.user });
    });
    return;
  }

  if (url.pathname === '/api/status') {
    const cloudActive = useCloud();
    const waState = whatsapp ? whatsapp.getState() : null;
    const online = cloudActive || Boolean(waState?.connected);
    const label = online ? 'Online' : waState?.status === 'qr' || waState?.status === 'pairing' || waState?.status === 'connecting' ? waState.label : 'Offline';
    const detail = cloudActive
      ? 'Terhubung melalui WhatsApp Cloud API.'
      : waState?.connected
        ? 'Konektor WhatsApp terhubung dan aktif.'
        : waState
          ? `Status konektor: ${waState.label}.`
          : 'Konektor WhatsApp siap dihubungkan melalui dashboard.';

    sendJson(response, 200, {
      online,
      label,
      detail,
      version: config.version,
      source: cloudActive ? 'cloud-api' : 'node-server',
      api: {
        configured: Boolean(process.env.SORA_API_KEY || process.env.SORA_API_KEYS),
        providers: providerCount()
      },
      checkedAt: new Date().toISOString()
    });
    return;
  }

  if (url.pathname === '/api/gateway') {
    if (request.method !== 'GET') {
      response.writeHead(405, { ...baseHeaders, Allow: 'GET' });
      response.end('Method Not Allowed');
      return;
    }
    const query = Object.fromEntries(url.searchParams.entries());
    proxyApi(query)
      .then((result) => {
        response.writeHead(result.status, {
          ...baseHeaders,
          'Content-Type': result.contentType,
          'Cache-Control': result.cacheControl || 'no-store',
          ...(result.endpointId ? { 'X-API-Endpoint': result.endpointId } : {})
        });
        response.end(result.body);
      })
      .catch(() => sendJson(response, 500, { ok: false, error: 'Terjadi kesalahan pada proxy API.' }));
    return;
  }

  if (url.pathname === '/api/vmenu') {
    if (request.method !== 'GET') {
      response.writeHead(405, { ...baseHeaders, Allow: 'GET' });
      response.end('Method Not Allowed');
      return;
    }
    sendJson(response, 200, buildVMenu(getBotSettings()));
    return;
  }

  if (url.pathname === '/api/packages') {
    sendJson(response, 200, {
      ok: true,
      packages: PACKAGES,
      paymentGatewayConfigured: isBuatQrisConfigured()
    });
    return;
  }

  if (url.pathname === '/api/premium/status') {
    requireAuth(request)
      .then(async (auth) => {
        if (!auth.ok) {
          sendJson(response, auth.status, { ok: false, error: auth.error });
          return;
        }
        const premium = await getUserPremiumStatus(auth.user.id);
        sendJson(response, 200, {
          ok: true,
          ...premium,
          paymentGatewayConfigured: isBuatQrisConfigured()
        });
      })
      .catch(() => sendJson(response, 500, { ok: false, error: 'Gagal memeriksa status premium.' }));
    return;
  }

  if (url.pathname === '/api/payments/webhook') {
    if (request.method !== 'POST') {
      response.writeHead(405, { ...baseHeaders, Allow: 'POST' });
      response.end('Method Not Allowed');
      return;
    }
    readRawBody(request)
      .then((raw) =>
        handleBuatQrisWebhook({
          rawBody: raw,
          signature: request.headers['x-buatqris-signature'] || ''
        })
      )
      .then((result) => sendJson(response, 200, { ok: true, ...result }))
      .catch((error) => {
        const statusCode = error instanceof PaymentError ? error.statusCode : 500;
        sendJson(response, statusCode, { ok: false, error: error.message || 'Gagal memproses webhook BuatQris.' });
      });
    return;
  }

  if (url.pathname === '/api/payments/create') {
    if (request.method !== 'POST') {
      response.writeHead(405, { ...baseHeaders, Allow: 'POST' });
      response.end('Method Not Allowed');
      return;
    }
    requireAuth(request)
      .then(async (auth) => {
        if (!auth.ok) {
          sendJson(response, auth.status, { ok: false, error: auth.error });
          return;
        }
        const proto = String(request.headers['x-forwarded-proto'] || 'https').split(',')[0].trim();
        const hostHeader = String(request.headers['x-forwarded-host'] || request.headers.host || '').split(',')[0].trim();
        const originUrl = hostHeader ? `${proto}://${hostHeader}` : '';
        const order = await createPlanOrder({ user: auth.user, originUrl });
        sendJson(response, 200, { ok: true, order });
      })
      .catch((error) => {
        const statusCode = error instanceof PaymentError ? error.statusCode : 500;
        sendJson(response, statusCode, {
          ok: false,
          configured: error?.configured,
          error: error.message || 'Gagal membuat pembayaran QRIS.'
        });
      });
    return;
  }

  if (url.pathname === '/api/payments/status') {
    requireAuth(request)
      .then(async (auth) => {
        if (!auth.ok) {
          sendJson(response, auth.status, { ok: false, error: auth.error });
          return;
        }
        const orderId = url.searchParams.get('orderId') || '';
        const result = await checkOrderStatus({ orderId, user: auth.user });
        sendJson(response, 200, { ok: true, ...result });
      })
      .catch((error) => {
        const statusCode = error instanceof PaymentError ? error.statusCode : 500;
        sendJson(response, statusCode, {
          ok: false,
          retryAfter: error?.retryAfter,
          error: error.message || 'Gagal memeriksa status pembayaran.'
        });
      });
    return;
  }

  if (url.pathname === '/api/bot/settings' || url.pathname === '/api/bot/settings/reset') {
    requireAuth(request)
      .then(async (auth) => {
        if (!auth.ok) {
          sendJson(response, auth.status, { ok: false, error: auth.error });
          return;
        }
        const premium = await getUserPremiumStatus(auth.user.id);
        if (url.pathname === '/api/bot/settings' && request.method === 'GET') {
          sendJson(response, 200, { ok: true, settings: getBotSettings(), stats: getBotStats(), premium });
          return;
        }
        if (url.pathname === '/api/bot/settings/reset' && request.method === 'POST') {
          sendJson(response, 200, { ok: true, settings: resetBotSettings(), stats: getBotStats(), premium });
          return;
        }
        if (url.pathname === '/api/bot/settings' && request.method === 'POST') {
          const raw = await readRawBody(request);
          let body = {};
          try {
            body = raw.length ? JSON.parse(raw.toString('utf8')) : {};
          } catch {
            sendJson(response, 400, { ok: false, error: 'Body JSON tidak valid.' });
            return;
          }
          const wantsWhitelist =
            Array.isArray(body.whitelistGroups)
              ? body.whitelistGroups.length > 0
              : typeof body.whitelistGroups === 'string' && body.whitelistGroups.trim().length > 0;
          if (wantsWhitelist && !premium.isPremium) {
            sendJson(response, 403, {
              ok: false,
              error: 'Fitur Whitelist Grup hanya tersedia untuk paket Plan (Premium).'
            });
            return;
          }
          if (!premium.isPremium) {
            delete body.whitelistGroups;
          }
          const settings = saveBotSettings(body);
          sendJson(response, 200, { ok: true, settings, stats: getBotStats(), premium });
          return;
        }
        response.writeHead(405, { ...baseHeaders, Allow: 'GET, POST' });
        response.end('Method Not Allowed');
      })
      .catch(() => sendJson(response, 500, { ok: false, error: 'Gagal memproses pengaturan bot.' }));
    return;
  }

  if (url.pathname === '/api/wa/webhook') {
    if (request.method === 'GET') {
      const result = cloud.verifyChallenge(Object.fromEntries(url.searchParams));
      if (!result.ok) {
        sendText(response, 403, 'Verifikasi webhook gagal.');
        return;
      }
      sendText(response, 200, result.challenge);
      return;
    }

    readRawBody(request)
      .then(async (raw) => {
        if (!cloud.verifySignature(raw, request.headers['x-hub-signature-256'])) {
          sendJson(response, 401, { ok: false, error: 'Signature webhook tidak valid.' });
          return;
        }
        let payload;
        try {
          payload = JSON.parse(raw.toString('utf8'));
        } catch {
          sendJson(response, 400, { ok: false, error: 'Body webhook bukan JSON valid.' });
          return;
        }
        const handled = await cloud.processWebhook(payload);
        sendJson(response, 200, { ok: true, handled: handled.length });
      })
      .catch(() => sendJson(response, 500, { ok: false, error: 'Gagal memproses webhook.' }));
    return;
  }

  if (url.pathname.startsWith('/api/wa/')) {
    requireAuth(request).then(async (auth) => {
      if (!auth.ok) {
        sendJson(response, auth.status, { ok: false, error: auth.error });
        return;
      }

      if (url.pathname === '/api/wa/status') {
        if (request.method !== 'GET') {
          response.writeHead(405, { ...baseHeaders, Allow: 'GET' });
          response.end('Method Not Allowed');
          return;
        }
        sendJson(response, 200, useCloud() ? cloud.getState() : getWhatsapp().getState());
        return;
      }

      if (request.method !== 'POST') {
        response.writeHead(405, { ...baseHeaders, Allow: 'POST' });
        response.end('Method Not Allowed');
        return;
      }

      if (url.pathname === '/api/wa/connect') {
        sendJson(
          response,
          200,
          useCloud()
            ? { ...cloud.getState(), detail: 'Cloud API tidak memakai QR. Nomor dikelola di dashboard penyedia dan pesan masuk lewat webhook.' }
            : await getWhatsapp().start()
        );
        return;
      }
      if (url.pathname === '/api/wa/pair') {
        if (useCloud()) {
          sendJson(response, 200, { ...cloud.getState(), detail: 'Cloud API tidak memakai kode pairing.' });
          return;
        }
        try {
          const raw = await readRawBody(request);
          const body = raw.length ? JSON.parse(raw.toString('utf8')) : {};
          sendJson(response, 200, await getWhatsapp().requestPairing(body.number));
        } catch {
          sendJson(response, 400, { ok: false, error: 'Body harus JSON dengan field number.' });
        }
        return;
      }
      if (url.pathname === '/api/wa/logout') {
        sendJson(
          response,
          200,
          useCloud()
            ? { ...cloud.getState(), detail: 'Cloud API tidak menyimpan sesi WhatsApp di server ini, jadi tidak ada yang perlu diputus.' }
            : await getWhatsapp().logout()
        );
        return;
      }
      sendNotFound(response);
    }).catch(() => sendJson(response, 500, { ok: false, error: 'Terjadi kesalahan pada konektor WhatsApp.' }));
    return;
  }

  if (url.pathname === '/api/lyrics') {
    const song = (url.searchParams.get('song') || '').trim();
    if (!song) {
      sendJson(response, 400, { ok: false, error: 'Parameter song wajib diisi.' });
      return;
    }
    searchSong(song)
      .then((track) => sendJson(response, 200, track))
      .catch((error) => sendJson(response, 404, { ok: false, error: error.message }));
    return;
  }

  if (url.pathname === '/api/features') {
    sendJson(response, 200, { count: features.length, categories: features });
    return;
  }

  if (url.pathname === '/api/commands') {
    sendJson(response, 200, {
      count: commands.length,
      commands,
      api: {
        mappedCommands: Object.keys(apiMap.commands || {}).length,
        localCommands: (apiMap.local || []).length
      }
    });
    return;
  }

  let pathname;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    sendText(response, 400, 'Permintaan tidak valid.');
    return;
  }

  if (pathname === '/') pathname = '/index.html';
  // Clean URLs: /docs serves docs.html, matching Vercel's cleanUrls setting.
  if (!path.extname(pathname)) {
    const candidate = `${pathname.replace(/\/$/, '')}.html`;
    if (isPublicPath(candidate)) pathname = candidate;
  }
  if (!isPublicPath(pathname)) {
    sendNotFound(response);
    return;
  }

  const filePath = path.resolve(root, `.${pathname}`);
  if (!filePath.startsWith(`${root}${path.sep}`)) {
    sendText(response, 403, 'Akses ditolak.');
    return;
  }

  fs.stat(filePath, (statError, stat) => {
    if (statError || !stat.isFile()) {
      sendNotFound(response);
      return;
    }

    const headers = {
      ...baseHeaders,
      'Content-Type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
      'Content-Length': stat.size,
      'Cache-Control': 'no-cache'
    };

    response.writeHead(200, headers);
    if (request.method === 'HEAD') {
      response.end();
      return;
    }

    const stream = fs.createReadStream(filePath);
    stream.on('error', () => {
      if (!response.headersSent) sendText(response, 500, 'Gagal membaca berkas.');
      else response.destroy();
    });
    stream.pipe(response);
  });
};

const server = http.createServer(handler);
server.keepAliveTimeout = 65000;
server.headersTimeout = 66000;

if (require.main === module) {
  server.listen(port, host, () => {
    console.log(`Clint XD berjalan di http://${host}:${port}`);
    console.log('WhatsApp connector tersedia di /dashboard.');
  });

  // Resume the saved WhatsApp session automatically after a restart.
  const hasSavedSession = [
    path.join(root, '.wa-auth', 'creds.json'),
    '/var/data/wa-auth/creds.json'
  ].some((file) => fs.existsSync(file));

  if (hasSavedSession) {
    getWhatsapp()
      .start()
      .catch((error) => console.warn('[whatsapp] gagal melanjutkan sesi:', error.message));
  }

  const shutdown = (signal) => {
    console.log(`Menerima ${signal}, menutup server dengan aman...`);
    try {
      whatsapp?.closeSocket?.();
    } catch {
      /* ignore */
    }
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

module.exports = handler;
module.exports.server = server;
