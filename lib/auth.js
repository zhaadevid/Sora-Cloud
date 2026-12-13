'use strict';

const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const supabaseConfig = JSON.parse(fs.readFileSync(path.join(root, 'config', 'supabase.json'), 'utf8'));

const supabaseUrl = () => process.env.SUPABASE_URL || supabaseConfig.url || '';
const supabaseAnonKey = () => process.env.SUPABASE_ANON_KEY || supabaseConfig.anonKey || '';

const RATE_BUCKETS = new Map();
const MAX_RATE_KEYS = 4000;

const getClientIp = (request) => {
  const cf = String(request.headers['cf-connecting-ip'] || '').trim();
  if (cf) return cf;
  const xff = String(request.headers['x-forwarded-for'] || '').split(',')[0].trim();
  if (xff) return xff;
  return String(request.socket?.remoteAddress || 'unknown').trim() || 'unknown';
};

const pruneRateBuckets = (now) => {
  if (RATE_BUCKETS.size <= MAX_RATE_KEYS) return;
  for (const [key, entry] of RATE_BUCKETS.entries()) {
    if (!entry || entry.resetAt <= now) RATE_BUCKETS.delete(key);
  }
  while (RATE_BUCKETS.size > MAX_RATE_KEYS) {
    const oldestKey = RATE_BUCKETS.keys().next().value;
    if (!oldestKey) break;
    RATE_BUCKETS.delete(oldestKey);
  }
};

const checkRateLimit = (scope, key, limit = 30, windowMs = 60_000) => {
  const now = Date.now();
  pruneRateBuckets(now);
  const bucketKey = `${scope}:${key || 'unknown'}`;
  const current = RATE_BUCKETS.get(bucketKey);

  if (!current || current.resetAt <= now) {
    RATE_BUCKETS.set(bucketKey, { count: 1, resetAt: now + windowMs });
    return { allowed: true, remaining: Math.max(0, limit - 1), retryAfter: 0 };
  }

  current.count += 1;
  if (current.count > limit) {
    const retryAfter = Math.max(1, Math.ceil((current.resetAt - now) / 1000));
    return { allowed: false, remaining: 0, retryAfter };
  }

  return { allowed: true, remaining: Math.max(0, limit - current.count), retryAfter: 0 };
};

const requireAuth = async (request) => {
  const header = String(request.headers.authorization || '');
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

const isPreviewOrLocalHost = (hostHeader) => {
  const hostname = String(hostHeader || '').split(':')[0].toLowerCase();
  return (
    !hostname ||
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname.endsWith('.run.app')
  );
};

const securityHeaders = (request) => {
  const hostHeader = String(request?.headers?.['x-forwarded-host'] || request?.headers?.host || '').split(',')[0].trim();
  const proto = String(request?.headers?.['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  const preview = isPreviewOrLocalHost(hostHeader);

  const frameAncestors = preview
    ? "'self' https://aistudio.google.com https://*.googleusercontent.com https://*.usercontent.goog https://*.google.com"
    : "'none'";

  const csp = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "img-src 'self' data: https:",
    "font-src 'self' https://fonts.gstatic.com data:",
    "media-src 'self' https: blob:",
    "connect-src 'self' https://*.supabase.co wss://*.supabase.co",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    `frame-ancestors ${frameAncestors}`
  ].join('; ');

  const headers = {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()',
    'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
    'Content-Security-Policy': csp
  };

  if (!preview) {
    headers['X-Frame-Options'] = 'DENY';
  }
  if (proto === 'https' || (!preview && process.env.NODE_ENV === 'production')) {
    headers['Strict-Transport-Security'] = 'max-age=31536000; includeSubDomains; preload';
  }

  return headers;
};

module.exports = {
  supabaseUrl,
  supabaseAnonKey,
  requireAuth,
  getClientIp,
  checkRateLimit,
  securityHeaders
};
