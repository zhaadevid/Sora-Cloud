'use strict';

const dns = require('node:dns').promises;
const net = require('node:net');

// Static requires so serverless bundlers (Vercel) include the JSON files.
const catalog = require('../data/api-endpoints.json');
const commandMap = require('../data/api-map.json');
const catalogById = new Map(catalog.map((endpoint) => [endpoint.id, endpoint]));

const URL_PARAM_NAMES = new Set(['url', 'link', 'target', 'website', 'href', 'src']);
const BLOCKED_HOSTNAMES = new Set(['localhost', 'localhost.localdomain', 'metadata.google.internal', 'metadata']);

const isPrivateOrReservedIp = (rawAddress) => {
  const address = String(rawAddress || '').replace(/^\[|\]$/g, '').split('%')[0].toLowerCase();
  if (!address) return true;
  if (address.startsWith('::ffff:')) {
    const mapped = address.slice(7);
    if (net.isIPv4(mapped)) return isPrivateOrReservedIp(mapped);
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

const validatePublicTargetUrl = (rawValue) => {
  let parsed;
  try {
    parsed = new URL(String(rawValue || '').trim());
  } catch {
    return 'Parameter URL tidak valid.';
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    return 'Hanya URL http dan https yang diizinkan.';
  }
  if (parsed.username || parsed.password) {
    return 'URL dengan kredensial tidak diizinkan.';
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!host || BLOCKED_HOSTNAMES.has(host) || host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.localhost')) {
    return 'Host target internal atau localhost tidak diizinkan.';
  }
  if (net.isIP(host) && isPrivateOrReservedIp(host)) {
    return 'Alamat IP privat atau localhost tidak diizinkan.';
  }
  return null;
};

const verifyResolvedUrlParams = async (params) => {
  for (const [key, value] of Object.entries(params || {})) {
    if (!URL_PARAM_NAMES.has(key) && !/^https?:\/\//i.test(String(value || ''))) continue;
    let parsed;
    try {
      parsed = new URL(String(value || '').trim());
    } catch {
      return 'Parameter URL tidak valid.';
    }
    const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
    if (net.isIP(host)) {
      if (isPrivateOrReservedIp(host)) return 'Alamat IP privat atau localhost tidak diizinkan.';
      continue;
    }
    const resolved = await dns.lookup(host, { all: true }).catch(() => []);
    if (resolved.some((entry) => isPrivateOrReservedIp(entry.address))) {
      return 'Host target mengarah ke alamat privat atau localhost.';
    }
  }
  return null;
};

const getProviders = () => {
  const urls = (process.env.SORA_API_URLS || process.env.SORA_API_URL || 'https://api.nexadev.my.id')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
  const keys = (process.env.SORA_API_KEYS || process.env.SORA_API_KEY || '')
    .split(',')
    .map((value) => value.trim());
  return urls.map((url, index) => ({ url, key: keys[index] || keys[0] || '' }));
};

const providerCount = () => getProviders().length;

const upstreamTimeoutMs = () => {
  const raw = Number(process.env.GATEWAY_TIMEOUT_MS);
  if (Number.isFinite(raw)) return Math.max(3000, Math.min(20000, raw));
  return 12000;
};

// Spam, engagement manipulation, and unsolicited email endpoints stay off by default.
const DENIED_ENDPOINTS = new Map([
  ['tl3', 'spam NGL tidak diizinkan melalui proxy publik'],
  ['custom_1784766765_1656', 'manipulasi view Instagram tidak diizinkan'],
  ['custom_1784776312_3257', 'manipulasi member channel WhatsApp tidak diizinkan'],
  ['tl7', 'manipulasi polling tidak diizinkan'],
  ['custom_1784580105_8861', 'pengiriman email massal tidak diizinkan'],
  ['custom_1784580225_1833', 'verifikasi email otomatis tidak diizinkan']
]);

const normalizeQuery = (input = {}) => {
  const query = {};
  for (const [key, value] of Object.entries(input)) {
    if (Array.isArray(value)) query[key] = value[value.length - 1];
    else if (value !== undefined && value !== null) query[key] = String(value);
  }
  return query;
};

const jakartaDate = () => {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: 'numeric'
  }).formatToParts(new Date());
  const get = (type) => Number(parts.find((part) => part.type === type)?.value);
  return { month: get('month'), year: get('year') };
};

const jsonResult = (status, payload) => ({
  status,
  contentType: 'application/json; charset=utf-8',
  body: Buffer.from(JSON.stringify(payload, null, 2)),
  cacheControl: 'no-store'
});

const publicCatalog = () =>
  catalog
    .filter((endpoint) => !DENIED_ENDPOINTS.has(endpoint.id))
    .map((endpoint) => ({
      id: endpoint.id,
      name: endpoint.name,
      method: endpoint.method,
      folder: endpoint.folder,
      subfolder: endpoint.subfolder,
      description: endpoint.description,
      outputType: endpoint.outputType,
      params: (endpoint.params || []).map((param) => ({ name: param.n, type: param.t, required: param.r === 1, default: param.d || '' })),
      needsKey: endpoint.needsKey
    }));

const resolveRequest = (rawQuery) => {
  const query = normalizeQuery(rawQuery);
  let endpoint;
  let mapping;

  if (query.endpoint) {
    endpoint = catalogById.get(query.endpoint);
    if (!endpoint) return { error: `Endpoint API tidak dikenal: ${query.endpoint}`, status: 404 };
  } else if (query.cmd) {
    const commandName = `.${query.cmd.replace(/^\./, '')}`;
    mapping = commandMap.commands?.[commandName];
    if (!mapping) return { error: `Command belum dipetakan ke API: ${commandName}`, status: 404 };
    if (mapping.gateway) return { error: 'Command gateway tidak memiliki endpoint tunggal. Kirim parameter endpoint.', status: 400 };
    endpoint = catalogById.get(mapping.endpoint);
    if (!endpoint) return { error: 'Endpoint API untuk command ini tidak tersedia.', status: 502 };
  } else {
    return { error: 'Sertakan parameter endpoint atau cmd.', status: 400 };
  }

  if (DENIED_ENDPOINTS.has(endpoint.id)) {
    return { error: `Endpoint diblokir: ${DENIED_ENDPOINTS.get(endpoint.id)}.`, status: 403 };
  }

  if (endpoint.method !== 'GET') {
    return { error: `Metode ${endpoint.method} belum didukung oleh proxy ini.`, status: 501 };
  }

  if (endpoint.needsKey && !getProviders().some((provider) => provider.key)) {
    return { error: 'Endpoint ini membutuhkan API key, tetapi SORA_API_KEY belum diatur pada server.', status: 503 };
  }

  const upstream = {};
  const allow = new Set((endpoint.params || []).map((param) => param.n));

  if (mapping) {
    for (const [source, target] of Object.entries(mapping.params || {})) {
      if (query[source] !== undefined && query[source] !== '') upstream[target] = query[source];
    }
    Object.assign(upstream, mapping.fixed || {});

    const now = jakartaDate();
    for (const [target, fallback] of Object.entries(mapping.defaults || {})) {
      if (upstream[target] !== undefined) continue;
      if (fallback === 'currentMonth') upstream[target] = String(now.month);
      else if (fallback === 'currentYear') upstream[target] = String(now.year);
      else upstream[target] = String(fallback);
    }

    if (mapping.promptPrefix) {
      const promptTarget = Object.values(mapping.params || {})[0];
      if (promptTarget && upstream[promptTarget]) upstream[promptTarget] = `${mapping.promptPrefix}${upstream[promptTarget]}`;
    }
  } else {
    for (const [key, value] of Object.entries(query)) {
      if (['endpoint', 'cmd', 'catalog', 'key'].includes(key)) continue;
      if (!allow.has(key)) return { error: `Parameter tidak dikenal untuk endpoint ini: ${key}`, status: 400 };
      upstream[key] = value;
    }
  }

  for (const param of endpoint.params || []) {
    if (param.r !== 1) continue;
    if (upstream[param.n] === undefined || upstream[param.n] === '') {
      return { error: `Parameter wajib belum diisi: ${param.n}`, status: 400 };
    }
    if (param.t === 'number' && Number.isNaN(Number(upstream[param.n]))) {
      return { error: `Parameter ${param.n} harus berupa angka.`, status: 400 };
    }
  }

  for (const [key, value] of Object.entries(upstream)) {
    if (URL_PARAM_NAMES.has(key) || /^[a-z][a-z0-9+.-]*:/i.test(String(value || '').trim())) {
      const urlError = validatePublicTargetUrl(value);
      if (urlError) return { error: urlError, status: 400 };
    }
  }

  return { endpoint, upstream };
};

const proxyApi = async (rawQuery) => {
  const query = normalizeQuery(rawQuery);

  if (query.catalog === '1' && !query.endpoint && !query.cmd) {
    const endpoints = publicCatalog();
    return jsonResult(200, { ok: true, count: endpoints.length, endpoints });
  }

  const resolved = resolveRequest(query);
  if (resolved.error) return jsonResult(resolved.status, { ok: false, error: resolved.error });

  const dnsError = await verifyResolvedUrlParams(resolved.upstream);
  if (dnsError) return jsonResult(400, { ok: false, error: dnsError });

  const providers = getProviders();
  if (resolved.endpoint.needsKey && !providers.some((provider) => provider.key)) {
    return jsonResult(503, { ok: false, error: 'Endpoint ini membutuhkan API key, tetapi SORA_API_KEY belum diatur pada server.' });
  }

  const timeoutMs = upstreamTimeoutMs();
  let lastResult = null;
  for (let index = 0; index < providers.length; index += 1) {
    const provider = providers[index];
    const params = { ...resolved.upstream };
    if (resolved.endpoint.needsKey) params[resolved.endpoint.keyParam || 'key'] = provider.key;

    const url = new URL(resolved.endpoint.path, provider.url);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);

    try {
      const response = await fetch(url, {
        method: 'GET',
        headers: { Accept: '*/*', 'User-Agent': 'ClintXD-Gateway/1.0' },
        signal: AbortSignal.timeout(timeoutMs)
      });
      const body = Buffer.from(await response.arrayBuffer());
      const result = {
        status: response.status,
        contentType: response.headers.get('content-type') || 'application/octet-stream',
        body,
        cacheControl: 'no-store',
        endpointId: resolved.endpoint.id,
        providerIndex: index
      };

      const retryable = response.status === 429 || response.status >= 500;
      if (retryable && index < providers.length - 1) {
        lastResult = result;
        continue;
      }
      return result;
    } catch (error) {
      if (index < providers.length - 1) continue;
      if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
        return jsonResult(504, { ok: false, error: 'Upstream API timeout.' });
      }
      return jsonResult(502, { ok: false, error: 'Gagal menghubungi upstream API.' });
    }
  }

  return lastResult || jsonResult(502, { ok: false, error: 'Semua provider API gagal.' });
};

module.exports = {
  proxyApi,
  resolveRequest,
  publicCatalog,
  catalog,
  commandMap,
  providerCount,
  isPrivateOrReservedIp,
  validatePublicTargetUrl
};
