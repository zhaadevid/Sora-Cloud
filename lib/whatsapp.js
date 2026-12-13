'use strict';

const fs = require('fs');
const path = require('path');
const { proxyApi, commandMap } = require('./gateway');
const { buildVMenu } = require('./vmenu');

const root = path.resolve(__dirname, '..');
const authDir = path.join(root, '.wa-auth');

const state = {
  status: 'disconnected',
  label: 'Belum terhubung',
  qr: null,
  user: null,
  error: null,
  updatedAt: new Date().toISOString()
};

let sock = null;
let starting = false;
let reconnectTimer = null;
let manualStop = false;

const labels = {
  disconnected: 'Belum terhubung',
  connecting: 'Menghubungkan',
  qr: 'Menunggu scan QR',
  connected: 'Terhubung',
  logged_out: 'Sesi berakhir',
  error: 'Error'
};

const setState = (patch) => {
  Object.assign(state, patch, { updatedAt: new Date().toISOString() });
  if (patch.status) state.label = labels[patch.status] || patch.status;
};

const getState = () => ({
  status: state.status,
  label: state.label,
  connected: state.status === 'connected',
  qr: state.qr,
  user: state.user,
  error: state.error,
  updatedAt: state.updatedAt
});

const getText = (message) =>
  message?.conversation ||
  message?.extendedTextMessage?.text ||
  message?.imageMessage?.caption ||
  message?.videoMessage?.caption ||
  '';

const parseArgs = (input, mapping) => {
  const sourceNames = Object.keys(mapping.params || {});
  const result = {};
  if (!sourceNames.length) return result;

  const tokens = input.trim().split(/\s+/).filter(Boolean);
  if (!tokens.length) return result;

  const positional = [];
  for (const token of tokens) {
    const pair = token.match(/^([a-zA-Z0-9_]+)=(.*)$/);
    if (pair && sourceNames.includes(pair[1])) result[pair[1]] = pair[2];
    else positional.push(token);
  }

  if (!positional.length) return result;
  const rest = positional.join(' ');

  if (sourceNames.length === 1) {
    result[sourceNames[0]] = rest;
    return result;
  }

  const pipe = rest.split('|');
  if (pipe.length > 1) {
    sourceNames.forEach((name, index) => {
      if (pipe[index] !== undefined) result[name] = pipe[index].trim();
    });
    return result;
  }

  let cursor = 0;
  sourceNames.forEach((name, index) => {
    if (index === sourceNames.length - 1) result[name] = positional.slice(cursor).join(' ');
    else {
      result[name] = positional[cursor] || '';
      cursor += 1;
    }
  });
  return result;
};

const sendResult = async (chatId, quoted, command, result) => {
  const type = result.contentType || '';
  if (result.status >= 400) {
    let message = `Gagal (${result.status}).`;
    try {
      const payload = JSON.parse(result.body.toString('utf8'));
      if (payload.error) message = payload.error;
    } catch {
      /* keep the status message */
    }
    await sock.sendMessage(chatId, { text: message }, { quoted });
    return;
  }

  if (type.startsWith('image/')) {
    await sock.sendMessage(chatId, { image: result.body, caption: command }, { quoted });
    return;
  }
  if (type.startsWith('video/')) {
    await sock.sendMessage(chatId, { video: result.body, caption: command }, { quoted });
    return;
  }
  if (type.startsWith('audio/')) {
    await sock.sendMessage(chatId, { audio: result.body, mimetype: type }, { quoted });
    return;
  }
  if (type.includes('pdf')) {
    await sock.sendMessage(chatId, { document: result.body, mimetype: type, fileName: `${command}.pdf` }, { quoted });
    return;
  }

  const text = result.body.toString('utf8');
  if (type.includes('json')) {
    try {
      const payload = JSON.parse(text);
      await sock.sendMessage(chatId, { text: JSON.stringify(payload, null, 2).slice(0, 3500) }, { quoted });
      return;
    } catch {
      /* fall through to plain text */
    }
  }
  await sock.sendMessage(chatId, { text: text.slice(0, 3500) || 'Selesai tanpa teks.' }, { quoted });
};

const handleMessages = async ({ messages, type }) => {
  if (type !== 'notify' || !sock) return;

  for (const message of messages) {
    try {
      if (!message.message || message.key.fromMe) continue;
      const chatId = message.key.remoteJid;
      if (!chatId || chatId === 'status@broadcast') continue;

      const text = getText(message.message).trim();
      if (!text.startsWith('.')) continue;

      if (/^\.vmenu$/i.test(text)) {
        await sock.sendMessage(chatId, { text: buildVMenu().text }, { quoted: message });
        continue;
      }

      const match = text.match(/^\.v([a-zA-Z0-9]+)(?:\s+([\s\S]*))?$/);
      if (!match) continue;

      const base = `.${match[1].toLowerCase()}`;
      const rest = (match[2] || '').trim();
      const mapping = commandMap.commands?.[base];

      if (!mapping) {
        const local = (commandMap.local || []).includes(base);
        await sock.sendMessage(
          chatId,
          { text: local ? `Command ${base} berjalan langsung di bot (bot-side).` : `Command ${base} belum dipetakan.` },
          { quoted: message }
        );
        continue;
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
      await sendResult(chatId, message, `.v${base.slice(1)}`, result);
    } catch (error) {
      if (sock) await sock.sendMessage(message.key.remoteJid, { text: `Gagal: ${error.message}` }, { quoted: message });
    }
  }
};

const start = async () => {
  if (starting || ['connected', 'connecting', 'qr'].includes(state.status)) return getState();
  starting = true;
  manualStop = false;
  setState({ status: 'connecting', qr: null, error: null });

  try {
    const baileys = require('@whiskeysockets/baileys');
    const makeWASocket = baileys.default;
    const { useMultiFileAuthState, fetchLatestBaileysVersion, DisconnectReason, Browsers, jidNormalizedUser } = baileys;
    const QRCode = require('qrcode');
    const pino = require('pino');

    fs.mkdirSync(authDir, { recursive: true });
    const { state: authState, saveCreds } = await useMultiFileAuthState(authDir);
    let version;
    try {
      ({ version } = await fetchLatestBaileysVersion());
    } catch {
      version = undefined;
    }

    sock = makeWASocket({
      ...(version ? { version } : {}),
      auth: authState,
      logger: pino({ level: 'silent' }),
      browser: Browsers.ubuntu('Sora Cloud'),
      markOnlineOnConnect: false,
      syncFullHistory: false
    });

    sock.ev.on('creds.update', saveCreds);
    sock.ev.on('messages.upsert', handleMessages);
    sock.ev.on('connection.update', async (update) => {
      const { connection, lastDisconnect, qr } = update;
      if (qr) {
        try {
          const dataUrl = await QRCode.toDataURL(qr, {
            margin: 1,
            width: 320,
            color: { dark: '#2c211d', light: '#ffffff' }
          });
          setState({ status: 'qr', qr: dataUrl, error: null });
        } catch (error) {
          setState({ status: 'error', error: error.message });
        }
      }

      if (connection === 'open') {
        starting = false;
        setState({
          status: 'connected',
          qr: null,
          error: null,
          user: {
            id: sock.user?.id || '',
            name: sock.user?.name || sock.user?.verifiedName || '',
            number: jidNormalizedUser(sock.user?.id || '')
          }
        });
      }

      if (connection === 'close') {
        const reason = lastDisconnect?.error?.output?.statusCode;
        const loggedOut = reason === DisconnectReason.loggedOut;
        sock = null;
        starting = false;
        if (loggedOut || manualStop) {
          setState({ status: loggedOut ? 'logged_out' : 'disconnected', qr: null, user: null });
        } else {
          setState({ status: 'connecting', qr: null });
          clearTimeout(reconnectTimer);
          reconnectTimer = setTimeout(() => start(), 2500);
        }
      }
    });
  } catch (error) {
    starting = false;
    setState({ status: 'error', error: error.message });
  }

  return getState();
};

const logout = async () => {
  manualStop = true;
  clearTimeout(reconnectTimer);
  try {
    if (sock) await sock.logout();
  } catch {
    /* the socket may already be closed */
  }
  sock = null;
  fs.rmSync(authDir, { recursive: true, force: true });
  setState({ status: 'disconnected', qr: null, user: null, error: null });
  manualStop = false;
  return getState();
};

module.exports = { start, logout, getState, authDir };
