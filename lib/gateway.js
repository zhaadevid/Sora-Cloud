'use strict';

const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'data/api-endpoints.json'), 'utf8'));
const commandMap = JSON.parse(fs.readFileSync(path.join(root, 'data/api-map.json'), 'utf8'));
const catalogById = new Map(catalog.map((endpoint) => [endpoint.id, endpoint]));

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
const allowUnsafe = () => process.env.SORA_ALLOW_UNSAFE === '1';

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
  catalog.map((endpoint) => ({
    id: endpoint.id,
    name: endpoint.name,
    method: endpoint.method,
    path: endpoint.path,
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

  if (DENIED_ENDPOINTS.has(endpoint.id) && !allowUnsafe()) {
    return { error: `Endpoint diblokir: ${DENIED_ENDPOINTS.get(endpoint.id)}.`, status: 403 };
  }

  if (endpoint.method !== 'GET') {
    return { error: `Metode ${endpoint.method} belum didukung oleh proxy ini.`, status: 501 };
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

  return { endpoint, upstream };
};

const proxyApi = async (rawQuery) => {
  const query = normalizeQuery(rawQuery);

  if (query.catalog === '1' && !query.endpoint && !query.cmd) {
    return jsonResult(200, { ok: true, count: catalog.length, endpoints: publicCatalog() });
  }

  const resolved = resolveRequest(query);
  if (resolved.error) return jsonResult(resolved.status, { ok: false, error: resolved.error });

  const providers = getProviders();
  if (resolved.endpoint.needsKey && !providers.some((provider) => provider.key)) {
    return jsonResult(503, { ok: false, error: 'Endpoint ini membutuhkan API key, tetapi SORA_API_KEY belum diatur pada server.' });
  }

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
        headers: { Accept: '*/*', 'User-Agent': 'SoraCloud-Website/1.0' },
        signal: AbortSignal.timeout(45000)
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
      const reason = error?.name === 'TimeoutError' ? 'Upstream API timeout.' : 'Gagal menghubungi upstream API.';
      return jsonResult(502, { ok: false, error: reason });
    }
  }

  return lastResult || jsonResult(502, { ok: false, error: 'Semua provider API gagal.' });
};

module.exports = { proxyApi, resolveRequest, publicCatalog, catalog, commandMap, providerCount };
