'use strict';

const crypto = require('crypto');
const { proxyApi, commandMap } = require('./gateway');
const { buildVMenu } = require('./vmenu');
const { parseArgs } = require('./command-args');
const { buildLyricMessage } = require('./lyrics');
const { collectStats, formatPingMenu } = require('./sysinfo');
const { inspectUrl, formatInspect } = require('./inspect');

const META_BASE = 'https://graph.facebook.com/v23.0';
const DEFAULT_BASE = 'https://use.apiindonesia.id/api/v1/whatsapp';

const apiKey = () => process.env.WA_API_KEY || process.env.APIINDONESIA_API_KEY || '';
const accessToken = () => process.env.WA_ACCESS_TOKEN || process.env.META_ACCESS_TOKEN || '';
const phoneNumberId = () => process.env.WA_PHONE_NUMBER_ID || '';
const verifyToken = () => process.env.WA_VERIFY_TOKEN || '';
const webhookSecret = () => process.env.WA_WEBHOOK_SECRET || process.env.WA_APP_SECRET || process.env.META_APP_SECRET || '';

// Direct Meta Graph API when only an access token is set, otherwise the proxy base.
const apiBase = () => {
  if (process.env.WA_API_BASE) return process.env.WA_API_BASE.replace(/\/+$/, '');
  return apiKey() ? DEFAULT_BASE : META_BASE;
};

const authHeaders = () =>
  apiKey() ? { 'x-api-key': apiKey() } : { Authorization: `Bearer ${accessToken()}` };

const isConfigured = () => Boolean(phoneNumberId() && (apiKey() || accessToken()));

const state = {
  lastWebhookAt: null,
  lastError: null
};

const getState = () => ({
  mode: 'cloud',
  status: isConfigured() ? 'configured' : 'disconnected',
  label: isConfigured() ? 'WhatsApp Cloud API' : 'Cloud API belum dikonfigurasi',
  available: true,
  connected: false,
  qr: null,
  user: isConfigured() ? { id: phoneNumberId(), name: 'WhatsApp Cloud API' } : null,
  detail: isConfigured()
    ? 'Pesan masuk diterima lewat webhook. Balasan dikirim melalui WhatsApp Cloud API.'
    : 'Isi WA_PHONE_NUMBER_ID dan salah satu dari WA_ACCESS_TOKEN (Meta) atau WA_API_KEY untuk mengaktifkan WhatsApp Cloud API.',
  error: state.lastError,
  updatedAt: state.lastWebhookAt || new Date().toISOString()
});

const sendText = async (to, text) => {
  if (!isConfigured()) throw new Error('WhatsApp Cloud API belum dikonfigurasi.');
  const response = await fetch(`${apiBase()}/${phoneNumberId()}/messages`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...authHeaders()
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      to,
      type: 'text',
      text: { body: String(text).slice(0, 4096) }
    })
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(payload?.error?.message || `Cloud API gagal (${response.status}).`);
  }
  return payload;
};

const verifyChallenge = (query = {}) => {
  const mode = query['hub.mode'];
  const token = query['hub.verify_token'];
  const challenge = query['hub.challenge'];
  if (mode === 'subscribe' && token && verifyToken() && token === verifyToken()) {
    return { ok: true, challenge: challenge || '' };
  }
  return { ok: false, challenge: '' };
};

const verifySignature = (rawBody, signature) => {
  const secret = webhookSecret();
  if (!secret || !signature || !rawBody) return false;
  const expected = `sha256=${crypto.createHmac('sha256', secret).update(rawBody).digest('hex')}`;
  const received = String(signature);
  const a = Buffer.from(expected);
  const b = Buffer.from(received);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

const commandReply = async (text) => {
  const trimmed = String(text || '').trim();
  if (!trimmed.startsWith('.')) return null;

  if (/^\.vmenu$/i.test(trimmed)) return buildVMenu().text;

  if (/^\.vping$/i.test(trimmed)) {
    return formatPingMenu(await collectStats()).text;
  }

  const inspectMatch = trimmed.match(/^\.(?:v)?inspect(?:\s+(\S+))?$/i);
  if (inspectMatch) {
    const target = inspectMatch[1];
    if (!target) return 'Gunakan .vinspect <url>.';
    const info = await inspectUrl(target, { withScreenshot: false });
    return formatInspect(info);
  }

  if (/^\.(?:v)?codelyrics(?:\s+[\s\S]*)?$/i.test(trimmed)) {
    return 'Video lirik terminal hanya dapat dirender dan dikirim lewat konektor Baileys di server Node dengan ffmpeg.';
  }

  const lyricMatch = trimmed.match(/^\.(?:v)?lirikvid(?:\s+([\s\S]*))?$/i);
  if (lyricMatch) {
    const song = (lyricMatch[1] || '').trim();
    return song ? buildLyricMessage(song) : 'Gunakan .lirikvid <judul lagu>.';
  }

  const match = trimmed.match(/^\.v([a-zA-Z0-9]+)(?:\s+([\s\S]*))?$/);
  if (!match) return null;

  const base = `.${match[1].toLowerCase()}`;
  const rest = (match[2] || '').trim();
  const mapping = commandMap.commands?.[base];

  if (!mapping) {
    return (commandMap.local || []).includes(base)
      ? `Command ${base} berjalan langsung di bot (bot-side).`
      : `Command ${base} belum dipetakan.`;
  }

  let result;
  if (mapping.gateway) {
    const query = {};
    for (const token of rest.split(/\s+/).filter(Boolean)) {
      const pair = token.match(/^([a-zA-Z0-9_]+)=(.*)$/);
      if (pair) query[pair[1]] = pair[2];
    }
    result = await proxyApi(query);
  } else {
    result = await proxyApi({ cmd: base.slice(1), ...parseArgs(rest, mapping) });
  }

  if (result.status >= 400) {
    try {
      const payload = JSON.parse(result.body.toString('utf8'));
      if (payload.error) return payload.error;
    } catch {
      /* keep the status message */
    }
    return `Gagal (${result.status}).`;
  }

  const type = result.contentType || '';
  if (type.startsWith('text/') || type.includes('json')) {
    return result.body.toString('utf8').slice(0, 3500) || 'Selesai tanpa teks.';
  }
  return `Hasil berupa ${type.split(';')[0] || 'media'} tidak dapat dikirim sebagai teks melalui Cloud API.`;
};

const processWebhook = async (body) => {
  const handled = [];
  const entries = Array.isArray(body?.entry) ? body.entry : [];

  for (const entry of entries) {
    for (const change of entry.changes || []) {
      const value = change.value || {};
      for (const message of value.messages || []) {
        if (message.type !== 'text' || !message.text?.body || !message.from) continue;
        const from = message.from;
        try {
          const reply = await commandReply(message.text.body);
          if (!reply) continue;
          await sendText(from, reply);
          handled.push({ from, ok: true });
        } catch (error) {
          state.lastError = error.message;
          try {
            await sendText(from, `Gagal memproses command: ${error.message}`);
          } catch {
            /* keep the original error */
          }
          handled.push({ from, ok: false, error: error.message });
        }
      }
      if (value.messages?.length) state.lastWebhookAt = new Date().toISOString();
    }
  }

  return handled;
};

module.exports = {
  isConfigured,
  getState,
  sendText,
  verifyChallenge,
  verifySignature,
  commandReply,
  processWebhook
};
