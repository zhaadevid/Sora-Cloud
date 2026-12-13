'use strict';

const dns = require('node:dns').promises;
const net = require('node:net');

const USER_AGENT = 'ClintXD/1.0 (+https://clintxd.soracloud.my.id)';
const BLOCKED_HOSTS = new Set(['localhost', 'localhost.localdomain', 'metadata.google.internal', 'metadata']);
const MAX_REDIRECTS = 5;

const isPrivateIp = (rawAddress) => {
  const address = String(rawAddress || '').replace(/^\[|\]$/g, '').split('%')[0].toLowerCase();
  if (!address) return true;
  if (address.startsWith('::ffff:')) {
    const mapped = address.slice(7);
    if (net.isIPv4(mapped)) return isPrivateIp(mapped);
  }
  if (net.isIPv4(address)) {
    const parts = address.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (net.isIPv6(address)) {
    return (
      address === '::' ||
      address === '::1' ||
      address.startsWith('fc') ||
      address.startsWith('fd') ||
      address.startsWith('fe8') ||
      address.startsWith('fe9') ||
      address.startsWith('fea') ||
      address.startsWith('feb')
    );
  }
  return true;
};

const assertPublicHost = async (hostname) => {
  const host = String(hostname || '').replace(/^\[|\]$/g, '').toLowerCase();
  if (!host || BLOCKED_HOSTS.has(host) || host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.localhost')) {
    throw new Error('Alamat privat atau localhost tidak diizinkan.');
  }
  if (net.isIP(host)) {
    if (isPrivateIp(host)) throw new Error('Alamat privat atau localhost tidak diizinkan.');
    return;
  }
  const addresses = await dns.lookup(host, { all: true }).catch(() => []);
  if (!addresses.length) throw new Error('Host tidak dapat di-resolve.');
  if (addresses.some((entry) => isPrivateIp(entry.address))) {
    throw new Error('Alamat privat atau localhost tidak diizinkan.');
  }
};

const parseUrl = async (raw) => {
  let url;
  try {
    url = new URL(String(raw || '').trim());
  } catch {
    throw new Error('URL tidak valid.');
  }
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Hanya URL http/https yang didukung.');
  if (url.username || url.password) throw new Error('URL dengan kredensial tidak diizinkan.');
  await assertPublicHost(url.hostname);
  return url;
};

const clean = (value) => String(value || '').replace(/\s+/g, ' ').trim();

const screenshot = async (url) => {
  let browser;
  try {
    let chromium;
    try {
      ({ chromium } = require('playwright'));
    } catch {
      ({ chromium } = require('playwright-core'));
    }
    browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await page.goto(url, { waitUntil: 'networkidle', timeout: 25000 });
    return await page.screenshot({ type: 'png', fullPage: false });
  } catch {
    return null;
  } finally {
    if (browser) await browser.close().catch(() => {});
  }
};

const fetchPublicWithRedirects = async (initialUrl) => {
  let current = initialUrl;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const response = await fetch(current, {
      redirect: 'manual',
      headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,application/xhtml+xml,*/*' },
      signal: AbortSignal.timeout(20000)
    });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) break;
      if (hop === MAX_REDIRECTS) throw new Error('Terlalu banyak redirect.');
      const nextRaw = new URL(location, current).href;
      current = await parseUrl(nextRaw);
      continue;
    }
    return { response, finalUrl: response.url || current.href };
  }
  throw new Error('Terlalu banyak redirect.');
};

const inspectUrl = async (raw, { withScreenshot = true } = {}) => {
  const url = await parseUrl(raw);
  const started = Date.now();
  const { response, finalUrl } = await fetchPublicWithRedirects(url);
  const elapsedMs = Date.now() - started;

  const contentType = response.headers.get('content-type') || '';
  let html = '';
  if (/text\/html|application\/xhtml|application\/xml|text\/plain/i.test(contentType)) {
    html = (await response.text()).slice(0, 250000);
  }

  const match = (pattern) => clean(html.match(pattern)?.[1] || '');
  const title = match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const description = match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i);
  const h1 = clean((html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] || '').replace(/<[^>]+>/g, ' '));
  const bytes = Number(response.headers.get('content-length')) || Buffer.byteLength(html);

  const info = {
    url: url.href,
    finalUrl,
    status: response.status,
    ok: response.ok,
    contentType: contentType.split(';')[0],
    elapsedMs,
    title,
    description,
    h1,
    server: response.headers.get('server') || '',
    bytes,
    screenshot: null
  };

  if (withScreenshot) info.screenshot = await screenshot(finalUrl);
  return info;
};

const formatInspect = (info) => {
  const lines = [
    borderRow('INSPECT'),
    `URL     : ${info.url}`,
    `Final   : ${info.finalUrl}`,
    `Status  : ${info.status}${info.ok ? ' OK' : ' GAGAL'} (${info.contentType || 'unknown'})`,
    `Latensi : ${info.elapsedMs} ms`,
    `Ukuran  : ${(info.bytes / 1024).toFixed(1)} KB`,
    `Judul   : ${info.title || '-'}`,
    `Deskripsi: ${info.description || '-'}`,
    `H1      : ${info.h1 || '-'}`,
    `Server  : ${info.server || '-'}`,
    `Screenshot: ${info.screenshot ? 'tersedia' : 'tidak tersedia (Playwright/Chromium belum terpasang)'}`
  ];
  return lines.join('\n');
};

function borderRow(label) {
  return `--- ${label} ${'-'.repeat(Math.max(0, 40 - label.length))}`;
}

module.exports = { inspectUrl, formatInspect, isPrivateIp };
