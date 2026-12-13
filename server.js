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
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { proxyApi } = require('./lib/gateway');
const { buildVMenu } = require('./lib/vmenu');
const cloud = require('./lib/whatsapp-cloud');
const { searchSong } = require('./lib/lyrics');
const {
  getBotSettings,
  saveBotSettings,
  resetBotSettings,
  getBotStats,
  getActiveWaOwnerId,
  setActiveWaOwnerId,
  clearActiveWaOwnerId
} = require('./lib/bot-settings');
const {
  PACKAGES,
  PaymentError,
  isBuatQrisConfigured,
  createPlanOrder,
  checkOrderStatus,
  handleBuatQrisWebhook,
  getUserPremiumStatus
} = require('./lib/payments');
const {
  supabaseUrl,
  supabaseAnonKey,
  requireAuth,
  getClientIp,
  checkRateLimit,
  securityHeaders
} = require('./lib/auth');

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
const features = readJson('data/features.json');
const commands = readJson('data/commands.json');
const apiMap = readJson('data/api-map.json');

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

const LYRICS_CACHE = new Map();
const LYRICS_CACHE_TTL_MS = 5 * 60 * 1000;
const LYRICS_CACHE_MAX = 100;

const getCachedLyrics = (key) => {
  const entry = LYRICS_CACHE.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    LYRICS_CACHE.delete(key);
    return null;
  }
  return entry.value;
};

const setCachedLyrics = (key, value) => {
  if (LYRICS_CACHE.size >= LYRICS_CACHE_MAX) {
    const oldest = LYRICS_CACHE.keys().next().value;
    if (oldest) LYRICS_CACHE.delete(oldest);
  }
  LYRICS_CACHE.set(key, { value, expiresAt: Date.now() + LYRICS_CACHE_TTL_MS });
};

const hasGatewayKey = (request) => {
  const configured = String(process.env.SORA_GATEWAY_KEY || '').trim();
  const supplied = String(request.headers['x-gateway-key'] || '').trim();
  if (!configured || !supplied) return false;
  const a = Buffer.from(configured, 'utf8');
  const b = Buffer.from(supplied, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

const sendJson = (request, response, statusCode, payload, extraHeaders = {}) => {
  response.writeHead(statusCode, {
    ...securityHeaders(request),
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders
  });
  response.end(JSON.stringify(payload, null, 2));
};

const sendText = (request, response, statusCode, text, extraHeaders = {}) => {
  response.writeHead(statusCode, {
    ...securityHeaders(request),
    'Content-Type': 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders
  });
  response.end(text);
};

const enforceRateLimit = (request, response, scope, limit, windowMs) => {
  const ip = getClientIp(request);
  const verdict = checkRateLimit(scope, ip, limit, windowMs);
  if (verdict.allowed) return true;
  sendJson(
    request,
    response,
    429,
    { ok: false, error: 'Terlalu banyak permintaan. Coba lagi sebentar.', retryAfter: verdict.retryAfter },
    { 'Retry-After': String(verdict.retryAfter) }
  );
  return false;
};

const readRawBody = (request, maxBytes = 1024 * 1024) =>
  new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    request.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('Body terlalu besar.'));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => resolve(Buffer.concat(chunks)));
    request.on('error', reject);
  });

const sendNotFound = (request, response) => {
  let body;
  try {
    body = fs.readFileSync(path.join(root, '404.html'));
  } catch {
    body = Buffer.from(
      '<!doctype html><html lang="id"><head><meta charset="utf-8"><title>404 - Clint XD</title></head><body><h1>404</h1><p>Halaman tidak ditemukan.</p><p><a href="/">Kembali ke beranda</a></p></body></html>'
    );
  }
  response.writeHead(404, {
    ...securityHeaders(request),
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
  let url;
  try {
    url = new URL(request.url || '/', 'http://localhost');
  } catch {
    sendText(request, response, 400, 'Permintaan URL tidak valid.');
    return;
  }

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
    response.writeHead(405, { ...securityHeaders(request), Allow: postAction ? 'GET, HEAD, POST' : 'GET, HEAD' });
    response.end('Method Not Allowed');
    return;
  }

  if (url.pathname === '/healthz') {
    if (request.method === 'HEAD') {
      response.writeHead(200, { ...securityHeaders(request), 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end();
      return;
    }
    sendJson(request, response, 200, {
      ok: true,
      status: 'healthy'
    });
    return;
  }

  if (url.pathname === '/api/auth/config') {
    sendJson(request, response, 200, {
      supabaseEnabled: Boolean(supabaseUrl() && supabaseAnonKey())
    });
    return;
  }

  if (url.pathname === '/api/auth/session') {
    if (!enforceRateLimit(request, response, 'auth-session', 40, 60_000)) return;
    requireAuth(request)
      .then((auth) => {
        if (!auth.ok) {
          sendJson(request, response, auth.status, { ok: false, error: auth.error });
          return;
        }
        sendJson(request, response, 200, { ok: true, user: auth.user });
      })
      .catch(() => sendJson(request, response, 500, { ok: false, error: 'Gagal memverifikasi sesi.' }));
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

    sendJson(request, response, 200, {
      online,
      label,
      detail,
      checkedAt: new Date().toISOString()
    });
    return;
  }

  if (url.pathname === '/api/gateway') {
    if (request.method !== 'GET') {
      response.writeHead(405, { ...securityHeaders(request), Allow: 'GET' });
      response.end('Method Not Allowed');
      return;
    }
    if (!enforceRateLimit(request, response, 'gateway', 30, 60_000)) return;
    const query = Object.fromEntries(url.searchParams.entries());
    const isCatalogOnly = query.catalog === '1' && !query.endpoint && !query.cmd;

    const runProxy = () =>
      proxyApi(query)
        .then((result) => {
          response.writeHead(result.status, {
            ...securityHeaders(request),
            'Content-Type': result.contentType,
            'Cache-Control': result.cacheControl || 'no-store',
            ...(result.endpointId ? { 'X-API-Endpoint': result.endpointId } : {})
          });
          response.end(result.body);
        })
        .catch(() => sendJson(request, response, 500, { ok: false, error: 'Terjadi kesalahan pada proxy API.' }));

    if (isCatalogOnly || hasGatewayKey(request)) {
      runProxy();
      return;
    }

    requireAuth(request)
      .then((auth) => {
        if (!auth.ok) {
          sendJson(request, response, auth.status, { ok: false, error: auth.error });
          return;
        }
        runProxy();
      })
      .catch(() => sendJson(request, response, 500, { ok: false, error: 'Gagal memverifikasi akses gateway.' }));
    return;
  }

  if (url.pathname === '/api/vmenu') {
    if (request.method !== 'GET') {
      response.writeHead(405, { ...securityHeaders(request), Allow: 'GET' });
      response.end('Method Not Allowed');
      return;
    }
    requireAuth(request)
      .then((auth) => {
        if (!auth.ok) {
          sendJson(request, response, auth.status, { ok: false, error: auth.error });
          return;
        }
        sendJson(request, response, 200, buildVMenu(getBotSettings(auth.user.id)));
      })
      .catch(() => sendJson(request, response, 500, { ok: false, error: 'Gagal memuat menu bot.' }));
    return;
  }

  if (url.pathname === '/api/packages') {
    sendJson(request, response, 200, {
      ok: true,
      packages: PACKAGES,
      paymentGatewayConfigured: isBuatQrisConfigured()
    });
    return;
  }

  if (url.pathname === '/api/premium/status') {
    if (!enforceRateLimit(request, response, 'premium-status', 40, 60_000)) return;
    requireAuth(request)
      .then(async (auth) => {
        if (!auth.ok) {
          sendJson(request, response, auth.status, { ok: false, error: auth.error });
          return;
        }
        const premium = await getUserPremiumStatus(auth.user.id);
        sendJson(request, response, 200, {
          ok: true,
          ...premium,
          paymentGatewayConfigured: isBuatQrisConfigured()
        });
      })
      .catch(() => sendJson(request, response, 500, { ok: false, error: 'Gagal memeriksa status premium.' }));
    return;
  }

  if (url.pathname === '/api/payments/webhook') {
    if (request.method !== 'POST') {
      response.writeHead(405, { ...securityHeaders(request), Allow: 'POST' });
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
      .then((result) => sendJson(request, response, 200, { ok: true, ...result }))
      .catch((error) => {
        const statusCode = error instanceof PaymentError ? error.statusCode : 500;
        sendJson(request, response, statusCode, { ok: false, error: error.message || 'Gagal memproses webhook BuatQris.' });
      });
    return;
  }

  if (url.pathname === '/api/payments/create') {
    if (request.method !== 'POST') {
      response.writeHead(405, { ...securityHeaders(request), Allow: 'POST' });
      response.end('Method Not Allowed');
      return;
    }
    if (!enforceRateLimit(request, response, 'payments-create', 20, 60_000)) return;
    requireAuth(request)
      .then(async (auth) => {
        if (!auth.ok) {
          sendJson(request, response, auth.status, { ok: false, error: auth.error });
          return;
        }
        const configuredOrigin = String(process.env.APP_URL || process.env.RENDER_EXTERNAL_URL || '')
          .trim()
          .replace(/\/$/, '');
        const rawProto = String(request.headers['x-forwarded-proto'] || 'https').split(',')[0].trim().toLowerCase();
        const proto = rawProto === 'http' || rawProto === 'https' ? rawProto : 'https';
        const rawHost = String(request.headers['x-forwarded-host'] || request.headers.host || '').split(',')[0].trim();
        const safeHost = /^[a-z0-9.-]+(?::\d{1,5})?$/i.test(rawHost) ? rawHost : '';
        const originUrl = configuredOrigin || (safeHost ? `${proto}://${safeHost}` : '');
        const order = await createPlanOrder({ user: auth.user, originUrl });
        sendJson(request, response, 200, { ok: true, order });
      })
      .catch((error) => {
        const statusCode = error instanceof PaymentError ? error.statusCode : 500;
        sendJson(request, response, statusCode, {
          ok: false,
          configured: error?.configured,
          error: error.message || 'Gagal membuat pembayaran QRIS.'
        });
      });
    return;
  }

  if (url.pathname === '/api/payments/status') {
    if (!enforceRateLimit(request, response, 'payments-status', 40, 60_000)) return;
    requireAuth(request)
      .then(async (auth) => {
        if (!auth.ok) {
          sendJson(request, response, auth.status, { ok: false, error: auth.error });
          return;
        }
        const orderId = url.searchParams.get('orderId') || '';
        const result = await checkOrderStatus({ orderId, user: auth.user });
        sendJson(request, response, 200, { ok: true, ...result });
      })
      .catch((error) => {
        const statusCode = error instanceof PaymentError ? error.statusCode : 500;
        sendJson(request, response, statusCode, {
          ok: false,
          retryAfter: error?.retryAfter,
          error: error.message || 'Gagal memeriksa status pembayaran.'
        });
      });
    return;
  }

  if (url.pathname === '/api/bot/settings' || url.pathname === '/api/bot/settings/reset') {
    if (!enforceRateLimit(request, response, 'bot-settings', 40, 60_000)) return;
    requireAuth(request)
      .then(async (auth) => {
        if (!auth.ok) {
          sendJson(request, response, auth.status, { ok: false, error: auth.error });
          return;
        }
        const premium = await getUserPremiumStatus(auth.user.id);
        if (url.pathname === '/api/bot/settings' && request.method === 'GET') {
          sendJson(request, response, 200, { ok: true, settings: getBotSettings(auth.user.id), stats: getBotStats(), premium });
          return;
        }
        if (url.pathname === '/api/bot/settings/reset' && request.method === 'POST') {
          sendJson(request, response, 200, { ok: true, settings: resetBotSettings(auth.user.id), stats: getBotStats(), premium });
          return;
        }
        if (url.pathname === '/api/bot/settings' && request.method === 'POST') {
          const raw = await readRawBody(request);
          let body = {};
          try {
            body = raw.length ? JSON.parse(raw.toString('utf8')) : {};
          } catch {
            sendJson(request, response, 400, { ok: false, error: 'Body JSON tidak valid.' });
            return;
          }
          if (!body || typeof body !== 'object' || Array.isArray(body)) {
            sendJson(request, response, 400, { ok: false, error: 'Body harus berupa objek JSON.' });
            return;
          }
          const wantsWhitelist =
            Array.isArray(body.whitelistGroups)
              ? body.whitelistGroups.length > 0
              : typeof body.whitelistGroups === 'string' && body.whitelistGroups.trim().length > 0;
          if (wantsWhitelist && !premium.isPremium) {
            sendJson(request, response, 403, {
              ok: false,
              error: 'Fitur Whitelist Grup hanya tersedia untuk paket Plan (Premium).'
            });
            return;
          }
          if (!premium.isPremium) {
            delete body.whitelistGroups;
          }
          const settings = saveBotSettings(body, auth.user.id);
          sendJson(request, response, 200, { ok: true, settings, stats: getBotStats(), premium });
          return;
        }
        response.writeHead(405, { ...securityHeaders(request), Allow: 'GET, POST' });
        response.end('Method Not Allowed');
      })
      .catch(() => sendJson(request, response, 500, { ok: false, error: 'Gagal memproses pengaturan bot.' }));
    return;
  }

  if (url.pathname === '/api/wa/webhook') {
    if (request.method === 'GET') {
      const result = cloud.verifyChallenge(Object.fromEntries(url.searchParams));
      if (!result.ok) {
        sendText(request, response, 403, 'Verifikasi webhook gagal.');
        return;
      }
      sendText(request, response, 200, result.challenge);
      return;
    }

    readRawBody(request)
      .then(async (raw) => {
        if (!cloud.verifySignature(raw, request.headers['x-hub-signature-256'])) {
          sendJson(request, response, 401, { ok: false, error: 'Signature webhook tidak valid.' });
          return;
        }
        let payload;
        try {
          payload = JSON.parse(raw.toString('utf8'));
        } catch {
          sendJson(request, response, 400, { ok: false, error: 'Body webhook bukan JSON valid.' });
          return;
        }
        const handled = await cloud.processWebhook(payload);
        sendJson(request, response, 200, { ok: true, handled: handled.length });
      })
      .catch(() => sendJson(request, response, 500, { ok: false, error: 'Gagal memproses webhook.' }));
    return;
  }

  if (url.pathname.startsWith('/api/wa/')) {
    const waLimit = url.pathname === '/api/wa/status' ? 60 : 25;
    if (!enforceRateLimit(request, response, `wa:${url.pathname}`, waLimit, 60_000)) return;
    requireAuth(request).then(async (auth) => {
      if (!auth.ok) {
        sendJson(request, response, auth.status, { ok: false, error: auth.error });
        return;
      }

      const activeOwner = getActiveWaOwnerId();
      if (activeOwner && activeOwner !== auth.user.id) {
        sendJson(request, response, 403, { ok: false, error: 'Sesi WhatsApp ini sedang dimiliki akun lain.' });
        return;
      }

      if (url.pathname === '/api/wa/status') {
        if (request.method !== 'GET') {
          response.writeHead(405, { ...securityHeaders(request), Allow: 'GET' });
          response.end('Method Not Allowed');
          return;
        }
        sendJson(request, response, 200, useCloud() ? cloud.getState() : getWhatsapp().getState());
        return;
      }

      if (request.method !== 'POST') {
        response.writeHead(405, { ...securityHeaders(request), Allow: 'POST' });
        response.end('Method Not Allowed');
        return;
      }

      if (url.pathname === '/api/wa/connect') {
        if (!activeOwner) setActiveWaOwnerId(auth.user.id);
        sendJson(
          request,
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
          sendJson(request, response, 200, { ...cloud.getState(), detail: 'Cloud API tidak memakai kode pairing.' });
          return;
        }
        try {
          if (!activeOwner) setActiveWaOwnerId(auth.user.id);
          const raw = await readRawBody(request);
          const body = raw.length ? JSON.parse(raw.toString('utf8')) : {};
          if (!body || typeof body !== 'object' || Array.isArray(body)) {
            sendJson(request, response, 400, { ok: false, error: 'Body harus JSON dengan field number.' });
            return;
          }
          sendJson(request, response, 200, await getWhatsapp().requestPairing(body.number));
        } catch {
          sendJson(request, response, 400, { ok: false, error: 'Body harus JSON dengan field number.' });
        }
        return;
      }
      if (url.pathname === '/api/wa/logout') {
        if (useCloud()) {
          clearActiveWaOwnerId();
          sendJson(request, response, 200, { ...cloud.getState(), detail: 'Cloud API tidak menyimpan sesi WhatsApp di server ini, jadi tidak ada yang perlu diputus.' });
          return;
        }
        sendJson(request, response, 200, await getWhatsapp().logout());
        return;
      }
      sendNotFound(request, response);
    }).catch(() => sendJson(request, response, 500, { ok: false, error: 'Terjadi kesalahan pada konektor WhatsApp.' }));
    return;
  }

  if (url.pathname === '/api/lyrics') {
    if (!enforceRateLimit(request, response, 'lyrics', 20, 60_000)) return;
    const song = (url.searchParams.get('song') || '').trim();
    if (!song) {
      sendJson(request, response, 400, { ok: false, error: 'Parameter song wajib diisi.' });
      return;
    }
    if (song.length > 150) {
      sendJson(request, response, 400, { ok: false, error: 'Parameter song terlalu panjang (maksimal 150 karakter).' });
      return;
    }
    const cacheKey = song.toLowerCase().replace(/\s+/g, ' ');
    const cached = getCachedLyrics(cacheKey);
    if (cached) {
      sendJson(request, response, 200, cached, { 'Cache-Control': 'public, max-age=300' });
      return;
    }
    searchSong(song)
      .then((track) => {
        setCachedLyrics(cacheKey, track);
        sendJson(request, response, 200, track, { 'Cache-Control': 'public, max-age=300' });
      })
      .catch((error) => {
        const msg = String(error?.message || 'Gagal mencari lagu.');
        const status = /wajib diisi/i.test(msg) ? 400 : /tidak ditemukan/i.test(msg) ? 404 : 502;
        sendJson(request, response, status, { ok: false, error: msg });
      });
    return;
  }

  if (url.pathname === '/api/features') {
    sendJson(request, response, 200, { count: features.length, categories: features });
    return;
  }

  if (url.pathname === '/api/commands') {
    sendJson(request, response, 200, {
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
    sendText(request, response, 400, 'Permintaan tidak valid.');
    return;
  }

  if (pathname === '/') pathname = '/index.html';
  // Clean URLs: /docs serves docs.html.
  if (!path.extname(pathname)) {
    const candidate = `${pathname.replace(/\/$/, '')}.html`;
    if (isPublicPath(candidate)) pathname = candidate;
  }
  if (!isPublicPath(pathname)) {
    sendNotFound(request, response);
    return;
  }

  const filePath = path.resolve(root, `.${pathname}`);
  if (!filePath.startsWith(`${root}${path.sep}`)) {
    sendText(request, response, 403, 'Akses ditolak.');
    return;
  }

  fs.stat(filePath, (statError, stat) => {
    if (statError || !stat.isFile()) {
      sendNotFound(request, response);
      return;
    }

    const headers = {
      ...securityHeaders(request),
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
      if (!response.headersSent) sendText(request, response, 500, 'Gagal membaca berkas.');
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
