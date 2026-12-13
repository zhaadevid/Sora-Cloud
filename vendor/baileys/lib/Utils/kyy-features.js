/**
 * kyy-features.js — kyyinfinite extra features
 *
 * Fitur tambahan yang di-export langsung dari kyyinfinite:
 *   1. withTyping()       — auto presence indicator
 *   2. downloadMedia()    — one-shot media downloader
 *   3. mentionAll()       — mention semua member group
 *   4. setupAntiDelete()  — tangkap pesan yang dihapus
 *   5. batchSend()        — kirim ke banyak JID dengan throttle
 *   6. MessageBuilder     — fluent API untuk build pesan
 */

import { downloadMediaMessage } from './messages.js';

// ─── 1. withTyping ────────────────────────────────────────────────────────────
/**
 * Tampilkan indikator typing/recording selama fungsi berjalan,
 * lalu otomatis berhenti setelah selesai.
 *
 * @example
 * const result = await withTyping(sock, jid, async () => {
 *   const data = await fetchSomething();
 *   await sock.sendMessage(jid, { text: data });
 * });
 *
 * @example // recording indicator
 * await withTyping(sock, jid, async () => { ... }, 'recording');
 */
export async function withTyping(sock, jid, fn, type = 'composing') {
  try {
    await sock.sendPresenceUpdate(type, jid);
  } catch {}

  try {
    return await fn();
  } finally {
    try {
      await sock.sendPresenceUpdate('paused', jid);
    } catch {}
  }
}

// ─── 2. downloadMedia ────────────────────────────────────────────────────────
/**
 * Download media dari pesan WA secara otomatis — auto-detect tipe media.
 * Return Buffer langsung, siap dipakai.
 *
 * @example
 * const buffer = await downloadMedia(ctx.raw);
 * // lalu: await sock.sendMessage(jid, { image: buffer });
 *
 * @example // dengan output stream
 * const stream = await downloadMedia(ctx.raw, 'stream');
 */
export async function downloadMedia(message, outputType = 'buffer') {
  const msg = message?.message;
  if (!msg) throw new Error('downloadMedia: pesan tidak valid');

  const MEDIA_TYPES = {
    imageMessage:    'image',
    videoMessage:    'video',
    audioMessage:    'audio',
    stickerMessage:  'sticker',
    documentMessage: 'document',
    ptvMessage:      'video',
  };

  // Cari tipe media
  const msgType = Object.keys(msg).find(k => MEDIA_TYPES[k]);
  if (!msgType) throw new Error('downloadMedia: pesan bukan media');

  const mediaType = MEDIA_TYPES[msgType];

  return downloadMediaMessage(
    message,
    outputType,
    {},
  );
}

/**
 * Helper: deteksi apakah pesan mengandung media
 */
export function isMediaMessage(message) {
  const msg = message?.message;
  if (!msg) return false;
  const MEDIA_KEYS = ['imageMessage','videoMessage','audioMessage','stickerMessage','documentMessage','ptvMessage'];
  return MEDIA_KEYS.some(k => k in msg);
}

/**
 * Helper: ambil mime type dari pesan media
 */
export function getMediaMimetype(message) {
  const msg = message?.message;
  if (!msg) return null;
  const MEDIA_KEYS = ['imageMessage','videoMessage','audioMessage','stickerMessage','documentMessage','ptvMessage'];
  const key = MEDIA_KEYS.find(k => k in msg);
  if (!key) return null;
  return msg[key]?.mimetype ?? null;
}

// ─── 3. mentionAll ───────────────────────────────────────────────────────────
/**
 * Kirim pesan yang mention semua anggota group.
 *
 * @example
 * await mentionAll(sock, ctx.chat, '📢 Perhatian semua!');
 *
 * @example // dengan quoted
 * await mentionAll(sock, ctx.chat, 'Halo semua!', { quoted: ctx.raw });
 */
export async function mentionAll(sock, jid, text = '', opts = {}) {
  const meta = await sock.groupMetadata(jid);
  const participants = meta.participants ?? [];
  const mentions = participants.map(p => p.id ?? p);

  const mentionText = text
    || mentions.map(m => `@${m.split('@')[0]}`).join(' ');

  return sock.sendMessage(jid, {
    text: mentionText,
    mentions,
    ...opts,
  });
}

/**
 * Build daftar mention tanpa langsung mengirim.
 * Berguna kalau mau embed mentions ke pesan yang lebih kompleks.
 *
 * @returns {{ mentions: string[], mentionText: string }}
 */
export async function buildMentionAll(sock, jid) {
  const meta = await sock.groupMetadata(jid);
  const mentions = (meta.participants ?? []).map(p => p.id ?? p);
  const mentionText = mentions.map(m => `@${m.split('@')[0]}`).join(' ');
  return { mentions, mentionText };
}

// ─── 4. setupAntiDelete ──────────────────────────────────────────────────────
/**
 * Setup listener anti-delete. Tangkap pesan yang dihapus sebelum hilang.
 * Butuh store yang sudah di-bind ke socket.
 *
 * @example
 * setupAntiDelete(sock, store, async (deletedMsg, key) => {
 *   const body = deletedMsg.message?.conversation ?? '(media)';
 *   await sock.sendMessage(key.remoteJid, {
 *     text: `🗑️ *Pesan dihapus oleh @${key.participant?.split('@')[0]}:*\n${body}`,
 *     mentions: [key.participant],
 *   });
 * });
 *
 * @param {Function} onDelete - callback(originalMessage, key)
 * @param {object}   options
 * @param {boolean}  options.ignoreOwn   - abaikan pesan diri sendiri (default: true)
 * @param {boolean}  options.groupOnly   - hanya group (default: false)
 */
export function setupAntiDelete(sock, store, onDelete, options = {}) {
  const { ignoreOwn = true, groupOnly = false } = options;

  sock.ev.on('messages.update', async (updates) => {
    for (const update of updates) {
      try {
        const isRevoked = update.update?.messageStubType === 1; // REVOKE = 1
        if (!isRevoked) continue;

        const { remoteJid, id, participant, fromMe } = update.key;

        if (ignoreOwn && fromMe) continue;
        if (groupOnly && !remoteJid?.endsWith('@g.us')) continue;

        // Cari pesan original dari store
        const original = store?.messages
          ?.get(remoteJid)
          ?.get(id);

        if (!original) continue;

        await onDelete(original, update.key);
      } catch {}
    }
  });
}

// ─── 5. batchSend ────────────────────────────────────────────────────────────
/**
 * Kirim pesan ke banyak JID dengan delay antar pesan (anti-ban).
 * Return array hasil per JID.
 *
 * @example
 * const groups = Object.keys(await sock.groupFetchAllParticipating());
 * const results = await batchSend(sock, groups, { text: '📢 Pengumuman!' });
 * console.log(`Berhasil: ${results.filter(r => r.success).length}`);
 *
 * @example // custom delay & quoted
 * await batchSend(sock, targets, { text: 'Halo!' }, {
 *   delayMs: 3000,
 *   onProgress: (done, total, jid) => console.log(`${done}/${total}: ${jid}`),
 * });
 */
export async function batchSend(sock, targets, content, options = {}) {
  const {
    delayMs = 2000,
    onProgress = null,
    onError = null,
  } = options;

  const results = [];

  for (let i = 0; i < targets.length; i++) {
    const jid = targets[i];

    try {
      const msg = await sock.sendMessage(jid, content);
      results.push({ jid, success: true, msg });
    } catch (err) {
      results.push({ jid, success: false, error: err.message });
      if (onError) {
        try { await onError(jid, err); } catch {}
      }
    }

    if (onProgress) {
      try { await onProgress(i + 1, targets.length, jid); } catch {}
    }

    // Delay antar pesan (kecuali pesan terakhir)
    if (i < targets.length - 1) {
      await new Promise(r => setTimeout(r, delayMs));
    }
  }

  return results;
}

// ─── 6. MessageBuilder ───────────────────────────────────────────────────────
/**
 * Fluent API untuk build dan kirim pesan.
 *
 * @example
 * await new MessageBuilder(sock)
 *   .to(ctx.chat)
 *   .text('Halo!')
 *   .quote(ctx.raw)
 *   .mentions([ctx.sender])
 *   .send();
 *
 * @example // kirim gambar
 * await new MessageBuilder(sock)
 *   .to(jid)
 *   .image(buffer, 'Caption gambar')
 *   .send();
 *
 * @example // kirim lalu react
 * const sent = await new MessageBuilder(sock)
 *   .to(jid)
 *   .text('Pesan penting!')
 *   .send();
 * await new MessageBuilder(sock).to(jid).react('✅', sent).send();
 */
export class MessageBuilder {
  constructor(sock) {
    this.sock     = sock;
    this._jid     = null;
    this._content = {};
    this._opts    = {};
  }

  /** Target JID (chat/group/nomor) */
  to(jid) {
    this._jid = jid;
    return this;
  }

  /** Pesan teks */
  text(str) {
    this._content.text = str;
    return this;
  }

  /** Gambar — buffer atau URL */
  image(source, caption = '') {
    if (typeof source === 'string') {
      this._content.image = { url: source };
    } else {
      this._content.image = source;
    }
    if (caption) this._content.caption = caption;
    return this;
  }

  /** Video — buffer atau URL */
  video(source, caption = '') {
    if (typeof source === 'string') {
      this._content.video = { url: source };
    } else {
      this._content.video = source;
    }
    if (caption) this._content.caption = caption;
    return this;
  }

  /** Audio */
  audio(source, ptt = false) {
    if (typeof source === 'string') {
      this._content.audio = { url: source };
    } else {
      this._content.audio = source;
    }
    this._content.ptt = ptt;
    return this;
  }

  /** Stiker */
  sticker(source) {
    if (typeof source === 'string') {
      this._content.sticker = { url: source };
    } else {
      this._content.sticker = source;
    }
    return this;
  }

  /** React ke pesan */
  react(emoji, targetMessage) {
    this._content.react = {
      text: emoji,
      key:  targetMessage?.key ?? targetMessage,
    };
    return this;
  }

  /** Quote pesan lain */
  quote(message) {
    this._opts.quoted = message;
    return this;
  }

  /** Mentions */
  mentions(jids) {
    this._content.mentions = jids;
    return this;
  }

  /** Footer (hanya untuk pesan interaktif) */
  footer(text) {
    this._content.footer = text;
    return this;
  }

  /** Ephemeral / disappearing message (detik) */
  disappear(seconds = 86400) {
    this._opts.ephemeralExpiration = seconds;
    return this;
  }

  /** Kirim pesan */
  async send() {
    if (!this._jid) throw new Error('MessageBuilder: .to(jid) belum dipanggil');
    if (!Object.keys(this._content).length) throw new Error('MessageBuilder: konten pesan kosong');
    return this.sock.sendMessage(this._jid, this._content, this._opts);
  }
}
