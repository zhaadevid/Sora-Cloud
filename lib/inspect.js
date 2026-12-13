'use strict';

const dns = require('node:dns').promises;
const net = require('node:net');

const USER_AGENT = 'SoraCloud/1.0 (+https://sora-cloud.vercel.app)';

const isPrivateIp = (address) => {
  if (net.isIPv4(address)) {
    return (
      /^0\./.test(address) ||
      /^10\./.test(address) ||
      /^127\./.test(address) ||
      /^169\.254\./.test(address) ||
      /^192\.168\./.test(address) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(address)
    );
  }
  if (net.isIPv6(address)) {
    const value = address.toLowerCase();
    return value === '::1' || value.startsWith('fc') || value.startsWith('fd') || value.startsWith('fe80');
  }
  return true;
};

const assertPublicHost = async (hostname) => {
  const addresses = await dns.lookup(hostname, { all: true }).catch(() => []);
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
    browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await page.goto(url, { waitUntil: 'networkidle', timeout: 25000 });
    return await page.screenshot({ type: 'png', fullPage: false });
  } catch {
    return null;
  } finally {
    if (browser) await browser.close().catch(() => {});
  }
};

const inspectUrl = async (raw, { withScreenshot = true } = {}) => {
  const url = await parseUrl(raw);
  const started = Date.now();
  const response = await fetch(url, {
    redirect: 'follow',
    headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,application/xhtml+xml,*/*' },
    signal: AbortSignal.timeout(20000)
  });
  const elapsedMs = Date.now() - started;
  const finalUrl = response.url || url.href;

  if (finalUrl !== url.href) {
    const final = new URL(finalUrl);
    await assertPublicHost(final.hostname);
  }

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
