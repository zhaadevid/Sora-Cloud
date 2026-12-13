'use strict';

const fs = require('fs');
const path = require('path');
const { proxyApi, commandMap } = require('./gateway');
const { buildVMenu } = require('./vmenu');
const { parseArgs } = require('./command-args');
const { buildLyricMessage } = require('./lyrics');
const { collectStats, formatPingMenu } = require('./sysinfo');
const { inspectUrl, formatInspect } = require('./inspect');
const { renderCodeLyrics } = require('./codelyrics');
const { getBotSettings, getActiveWaOwnerId, clearActiveWaOwnerId } = require('./bot-settings');
const { isUserPremiumActiveSync } = require('./payments');

const root = path.resolve(__dirname, '..');
const renderDataDir = '/var/data';
const authDir = fs.existsSync(renderDataDir) ? path.join(renderDataDir, 'wa-auth') : path.join(root, '.wa-auth');

const state = {
  status: 'disconnected',
  label: 'Belum terhubung',
  qr: null,
  pairingCode: null,
  pairingNumber: null,
  mode: 'qr',
  user: null,
  error: null,
  updatedAt: new Date().toISOString()
};

let sock = null;
let starting = false;
let startPromise = null;
let reconnectTimer = null;
let reconnectDelay = 2500;
let qrGeneration = 0;
let pairingTimer = null;
let manualStop = false;

// Sends a message without ever throwing back into the event handler.
const safeSend = async (chatId, content, options = {}) => {
  if (!sock) return false;
  try {
    await sock.sendMessage(chatId, content, options);
    return true;
  } catch (error) {
    console.warn('[whatsapp] gagal mengirim pesan:', error.message);
    return false;
  }
};

// Leaves pairing mode so QR updates can resume after the code expires.
const resetPairing = () => {
  clearTimeout(pairingTimer);
  pairingTimer = null;
  state.mode = 'qr';
  state.pairingCode = null;
  state.pairingNumber = null;
};

const labels = {
  disconnected: 'Belum terhubung',
  connecting: 'Menghubungkan',
  qr: 'Menunggu scan QR',
  pairing: 'Menunggu kode pairing',
  connected: 'Terhubung',
  logged_out: 'Sesi berakhir',
  error: 'Error'
};

const setState = (patch) => {
  Object.assign(state, patch, { updatedAt: new Date().toISOString() });
  if (patch.status) state.label = labels[patch.status] || patch.status;
};

const getState = () => ({
  mode: state.mode,
  status: state.status,
  label: state.label,
  available: true,
  connected: state.status === 'connected',
  qr: state.qr,
  pairingCode: state.pairingCode,
  pairingNumber: state.pairingNumber,
  user: state.user,
  error: state.error,
  updatedAt: state.updatedAt
});

// Digits only, international format (country code first). Local Indonesian
// numbers typed as 08xx are converted to 62xx, since WhatsApp rejects
// numbers without a country code during pairing.
const normalizePairingNumber = (input) => {
  let digits = String(input || '').replace(/\D/g, '');
  if (digits.startsWith('0')) digits = `62${digits.slice(1)}`;
  return digits.slice(0, 15);
};

const hasSession = () => fs.existsSync(path.join(authDir, 'creds.json'));

const getText = (message) =>
  message?.conversation ||
  message?.extendedTextMessage?.text ||
  message?.imageMessage?.caption ||
  message?.videoMessage?.caption ||
  '';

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
    await safeSend(chatId, { text: message }, { quoted });
    return;
  }

  if (type.startsWith('image/')) {
    await safeSend(chatId, { image: result.body, caption: command }, { quoted });
    return;
  }
  if (type.startsWith('video/')) {
    await safeSend(chatId, { video: result.body, caption: command }, { quoted });
    return;
  }
  if (type.startsWith('audio/')) {
    await safeSend(chatId, { audio: result.body, mimetype: type }, { quoted });
    return;
  }
  if (type.includes('pdf')) {
    await safeSend(chatId, { document: result.body, mimetype: type, fileName: `${command}.pdf` }, { quoted });
    return;
  }

  const text = result.body.toString('utf8');
  if (type.includes('json')) {
    try {
      const payload = JSON.parse(text);
      await safeSend(chatId, { text: JSON.stringify(payload, null, 2).slice(0, 3500) }, { quoted });
      return;
    } catch {
      /* fall through to plain text */
    }
  }
  await safeSend(chatId, { text: text.slice(0, 3500) || 'Selesai tanpa teks.' }, { quoted });
};

const handleMessages = async ({ messages, type }) => {
  if (type !== 'notify' || !sock) return;

  for (const message of messages) {
    try {
      if (!message.message || message.key.fromMe) continue;
      const chatId = message.key.remoteJid;
      if (!chatId || chatId === 'status@broadcast') continue;

      const text = getText(message.message).trim();
      const activeOwnerId = getActiveWaOwnerId();
      const settings = getBotSettings(activeOwnerId);
      const activePrefix = settings.prefix || '.v';
      const escapedPrefix = activePrefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const hasKnownPrefix = text.startsWith('.') || (activePrefix && text.startsWith(activePrefix));
      if (!hasKnownPrefix) continue;

      if (!settings.autoReply) continue;

      if (settings.botMode === 'owner' && settings.ownerNumber) {
        const sender =
          message.key.participantAlt ||
          message.key.remoteJidAlt ||
          message.key.participant ||
          chatId;
        const senderDigits = String(sender).split('@')[0].split(':')[0].replace(/\D/g, '');
        if (senderDigits !== settings.ownerNumber) continue;
      }

      if (
        chatId.endsWith('@g.us') &&
        Array.isArray(settings.whitelistGroups) &&
        settings.whitelistGroups.length > 0 &&
        isUserPremiumActiveSync(activeOwnerId) &&
        !settings.whitelistGroups.includes(chatId.toLowerCase())
      ) {
        continue;
      }

      if (/^\.vmenu$/i.test(text) || (activePrefix !== '.v' && text.toLowerCase() === `${activePrefix}menu`)) {
        await safeSend(chatId, { text: buildVMenu(settings).text }, { quoted: message });
        continue;
      }

      if (/^\.vping$/i.test(text) || (activePrefix !== '.v' && text.toLowerCase() === `${activePrefix}ping`)) {
        const menu = formatPingMenu(await collectStats());
        await safeSend(chatId, { text: menu.text }, { quoted: message });
        continue;
      }

      const inspectMatch = text.match(new RegExp(`^(?:\\.(?:v)?|${escapedPrefix})inspect(?:\\s+(\\S+))?$`, 'i'));
      if (inspectMatch) {
        const target = inspectMatch[1];
        if (!target) {
          await safeSend(chatId, { text: `Gunakan ${activePrefix}inspect <url>.` }, { quoted: message });
          continue;
        }
        try {
          const info = await inspectUrl(target);
          const caption = formatInspect(info);
          if (info.screenshot) await safeSend(chatId, { image: info.screenshot, caption }, { quoted: message });
          else await safeSend(chatId, { text: caption }, { quoted: message });
        } catch (error) {
          await safeSend(chatId, { text: `Gagal memeriksa URL: ${error.message}` }, { quoted: message });
        }
        continue;
      }

      const codeMatch = text.match(new RegExp(`^(?:\\.(?:v)?|${escapedPrefix})codelyrics(?:\\s+([\\s\\S]*))?$`, 'i'));
      if (codeMatch) {
        const song = (codeMatch[1] || '').trim();
        if (!song) {
          await safeSend(chatId, { text: `Gunakan ${activePrefix}codelyrics <judul lagu>.` }, { quoted: message });
          continue;
        }
        await safeSend(chatId, { text: 'Membuat video lirik terminal... proses ini bisa memakan waktu.' }, { quoted: message });
        try {
          const video = await renderCodeLyrics(song);
          await safeSend(
            chatId,
            { video: video.buffer, caption: `${video.caption}\n${Math.round(video.duration)} detik - terminal lyric`, mimetype: 'video/mp4' },
            { quoted: message }
          );
        } catch (error) {
          await safeSend(chatId, { text: `Gagal membuat video: ${error.message}` }, { quoted: message });
        }
        continue;
      }

      const lyricMatch = text.match(new RegExp(`^(?:\\.(?:v)?|${escapedPrefix})lirikvid(?:\\s+([\\s\\S]*))?$`, 'i'));
      if (lyricMatch) {
        const song = (lyricMatch[1] || '').trim();
        if (!song) {
          await safeSend(chatId, { text: `Gunakan ${activePrefix}lirikvid <judul lagu>.` }, { quoted: message });
          continue;
        }
        try {
          await safeSend(chatId, { text: await buildLyricMessage(song) }, { quoted: message });
        } catch (error) {
          await safeSend(chatId, { text: `Gagal mengambil lirik: ${error.message}` }, { quoted: message });
        }
        continue;
      }

      const commandRegex = activePrefix === '.v'
        ? /^\.v([a-zA-Z0-9]+)(?:\s+([\s\S]*))?$/
        : new RegExp(`^(?:\\.v|${escapedPrefix})([a-zA-Z0-9]+)(?:\\s+([\\s\\S]*))?$`);
      const match = text.match(commandRegex);
      if (!match) continue;

      const base = `.${match[1].toLowerCase()}`;
      const rest = (match[2] || '').trim();
      const mapping = commandMap.commands?.[base];

      if (!mapping) {
        const local = (commandMap.local || []).includes(base);
        await safeSend(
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
      await safeSend(message.key.remoteJid, { text: `Gagal: ${error.message}` }, { quoted: message });
    }
  }
};

const start = async () => {
  if (startPromise) return startPromise;
  if (sock && ['connected', 'connecting', 'qr', 'pairing'].includes(state.status)) {
    if (state.error) setState({ error: null });
    return getState();
  }
  starting = true;
  manualStop = false;
  setState({ status: state.mode === 'pairing' ? 'pairing' : 'connecting', qr: null, error: null });

  startPromise = (async () => {
    try {
    // Local ESM fork: vendor/baileys (installed as @kyyinfinite/baileys).
    const baileys = await import('@kyyinfinite/baileys');
    const makeWASocket = baileys.default || baileys.makeWASocket;
    const { useMultiFileAuthState, fetchLatestBaileysVersion, DisconnectReason, Browsers, jidNormalizedUser } = baileys;
    const QRCode = require('qrcode');
    const pino = require('pino');

    fs.mkdirSync(authDir, { recursive: true });
    const { state: authState, saveCreds } = await useMultiFileAuthState(authDir);
    let version;
    try {
      // Do not let a slow version lookup delay the QR for minutes.
      ({ version } = await Promise.race([
        fetchLatestBaileysVersion(),
        new Promise((_, reject) => setTimeout(() => reject(new Error('timeout versi')), 5000))
      ]));
    } catch {
      version = undefined;
    }

    sock = makeWASocket({
      ...(version ? { version } : {}),
      auth: authState,
      logger: pino({ level: 'silent' }),
      // WhatsApp pairing expects a standard browser platform; a custom name
      // is rejected with "Couldn't link device".
      browser: Browsers.ubuntu('Chrome'),
      markOnlineOnConnect: false,
      syncFullHistory: false
    });

    sock.ev.on('creds.update', saveCreds);
    sock.ev.on('messages.upsert', handleMessages);
    sock.ev.on('connection.update', async (update) => {
      const { connection, lastDisconnect, qr } = update;
      if (qr && state.mode !== 'pairing') {
        const generation = ++qrGeneration;
        try {
          const dataUrl = await QRCode.toDataURL(qr, {
            margin: 2,
            width: 420,
            color: { dark: '#0f172a', light: '#ffffff' }
          });
          // Ignore QR renders that finish after pairing started or the socket opened.
          if (generation === qrGeneration && state.mode !== 'pairing' && state.status !== 'connected') {
            setState({ status: 'qr', qr: dataUrl, error: null });
          }
        } catch (error) {
          if (generation === qrGeneration) setState({ status: 'error', error: error.message });
        }
      }

      if (connection === 'open') {
        starting = false;
        reconnectDelay = 2500;
        resetPairing();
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
        // 515 = restart required after pairing (normal). 516 = WhatsApp
        // Business rejected this companion after pair-success (server-side
        // rollout bug); retrying in a loop only spams the log, so stop.
        const businessRejected = reason === 516;
        sock = null;
        starting = false;
        if (businessRejected) {
          resetPairing();
          setState({
            status: 'error',
            qr: null,
            user: null,
            error: 'WhatsApp Business menolak perangkat ini (516). Gunakan akun WhatsApp biasa untuk bot Baileys, atau hubungkan nomor Business lewat mode WhatsApp Cloud API.'
          });
          return;
        }
        // WhatsApp closes the socket once after companion_hello; keep the
        // pairing code alive across that reconnect so the UI does not lose it.
        const keepPairing = state.mode === 'pairing' && !loggedOut && !manualStop;
        if (!keepPairing) resetPairing();
        if (loggedOut || manualStop) {
          if (loggedOut) {
            fs.rmSync(authDir, { recursive: true, force: true });
            clearActiveWaOwnerId();
          }
          setState({
            status: loggedOut ? 'logged_out' : 'disconnected',
            qr: null,
            user: null
          });
        } else {
          setState({ status: keepPairing ? 'pairing' : 'connecting', qr: null });
          clearTimeout(reconnectTimer);
          const delayBackoff = reconnectDelay;
          reconnectDelay = Math.min(reconnectDelay * 2, 30000);
          reconnectTimer = setTimeout(() => {
            if (!manualStop) start().catch(() => {});
          }, delayBackoff);
          reconnectTimer.unref?.();
        }
      }
    });
    } catch (error) {
      starting = false;
      setState({ status: 'error', error: error.message });
    } finally {
      startPromise = null;
    }

    return getState();
  })();

  return startPromise;
};

const requestPairing = async (number) => {
  const digits = normalizePairingNumber(number);
  if (digits.length < 9 || digits.length > 15 || digits.startsWith('0')) {
    setState({ error: 'Nomor tidak valid. Gunakan format internasional dengan kode negara, misalnya 6281234567890.' });
    return getState();
  }

  if (!sock) await start();
  if (!sock) return getState();

  if (sock.authState?.creds?.registered) {
    setState({ error: 'Sesi sudah terdaftar. Tunggu tersambung atau logout dulu sebelum meminta kode baru.' });
    return getState();
  }

  const previous = {
    me: sock.authState?.creds?.me,
    pairingCode: sock.authState?.creds?.pairingCode
  };
  state.mode = 'pairing';
  state.pairingNumber = digits;
  qrGeneration += 1;
  setState({ status: 'pairing', qr: null, pairingCode: null, error: null });

  try {
    // The socket must finish its handshake before the pairing stanza can be sent.
    if (typeof sock.waitForSocketOpen === 'function') {
      await Promise.race([
        sock.waitForSocketOpen(),
        new Promise((_, reject) => setTimeout(() => reject(new Error('Koneksi ke WhatsApp timeout. Coba lagi.')), 20000))
      ]);
    }
    const code = await sock.requestPairingCode(digits);
    setState({ pairingCode: code, qr: null, error: null });
    clearTimeout(pairingTimer);
    pairingTimer = setTimeout(() => {
      if (state.status !== 'connected') {
        resetPairing();
        setState({ status: sock ? 'connecting' : 'disconnected' });
      }
    }, 120000);
    pairingTimer.unref?.();
  } catch (error) {
    // The fork leaves creds.me behind on failure; restore it so the QR can retry.
    if (sock?.authState?.creds) {
      sock.authState.creds.me = previous.me;
      sock.authState.creds.pairingCode = previous.pairingCode;
      sock.ev.emit('creds.update', sock.authState.creds);
    }
    resetPairing();
    setState({ error: `Gagal membuat kode pairing: ${error.message}` });
  }
  return getState();
};

const logout = async () => {
  manualStop = true;
  clearTimeout(reconnectTimer);
  const currentSock = sock;
  sock = null;
  starting = false;
  try {
    if (currentSock) {
      await Promise.race([
        currentSock.logout().catch(() => {}),
        new Promise((resolve) => setTimeout(resolve, 4000))
      ]);
      currentSock.end?.();
    }
  } catch {
    /* the socket may already be closed */
  }
  resetPairing();
  fs.rmSync(authDir, { recursive: true, force: true });
  clearActiveWaOwnerId();
  setState({ status: 'disconnected', qr: null, user: null, error: null });
  manualStop = false;
  return getState();
};

const closeSocket = () => {
  manualStop = true;
  clearTimeout(reconnectTimer);
  clearTimeout(pairingTimer);
  const currentSock = sock;
  sock = null;
  starting = false;
  try {
    currentSock?.end?.();
  } catch {
    /* ignore close errors during shutdown */
  }
};

module.exports = { start, logout, getState, requestPairing, hasSession, normalizePairingNumber, authDir, closeSocket };
