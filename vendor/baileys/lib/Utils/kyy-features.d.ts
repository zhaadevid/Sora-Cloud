/**
 * kyy-features.d.ts — Type definitions for kyyinfinite extra features
 */

import type { WAMessage, WASocket, proto } from '../index.js';
import type { Transform } from 'stream';

// ─── Store interface (minimal) ────────────────────────────────────────────────
export interface KyyMessageStore {
  messages?: Map<string, Map<string, WAMessage>>;
}

// ─── Anti-Delete options ──────────────────────────────────────────────────────
export interface AntiDeleteOptions {
  /** Abaikan pesan dari diri sendiri (default: true) */
  ignoreOwn?: boolean;
  /** Hanya pantau group (default: false) */
  groupOnly?: boolean;
}

// ─── BatchSend options ────────────────────────────────────────────────────────
export interface BatchSendOptions {
  /** Delay antar pesan dalam ms (default: 2000) */
  delayMs?: number;
  /** Callback progress: (done, total, currentJid) */
  onProgress?: (done: number, total: number, jid: string) => Promise<void> | void;
  /** Callback error per JID */
  onError?: (jid: string, error: Error) => Promise<void> | void;
}

export interface BatchSendResult {
  jid:     string;
  success: boolean;
  msg?:    WAMessage;
  error?:  string;
}

// ─── 1. withTyping ───────────────────────────────────────────────────────────
/**
 * Tampilkan typing/recording indicator selama fn() berjalan.
 * @param type - 'composing' (typing) | 'recording' (audio)
 */
export declare function withTyping<T>(
  sock: WASocket,
  jid: string,
  fn: () => Promise<T>,
  type?: 'composing' | 'recording' | 'available' | 'unavailable' | 'paused',
): Promise<T>;

// ─── 2. downloadMedia ────────────────────────────────────────────────────────
/** Download media dari pesan WA, return Buffer */
export declare function downloadMedia(
  message: WAMessage,
  outputType?: 'buffer',
): Promise<Buffer>;

export declare function downloadMedia(
  message: WAMessage,
  outputType: 'stream',
): Promise<Transform>;

/** Cek apakah pesan mengandung media */
export declare function isMediaMessage(message: WAMessage): boolean;

/** Ambil mimetype dari pesan media */
export declare function getMediaMimetype(message: WAMessage): string | null;

// ─── 3. mentionAll ───────────────────────────────────────────────────────────
/** Kirim pesan mention semua anggota group */
export declare function mentionAll(
  sock: WASocket,
  jid: string,
  text?: string,
  opts?: Record<string, unknown>,
): Promise<WAMessage | undefined>;

/** Build daftar mention tanpa mengirim */
export declare function buildMentionAll(
  sock: WASocket,
  jid: string,
): Promise<{ mentions: string[]; mentionText: string }>;

// ─── 4. setupAntiDelete ──────────────────────────────────────────────────────
/**
 * Setup listener untuk menangkap pesan yang dihapus.
 * @param onDelete - callback(originalMessage, key)
 */
export declare function setupAntiDelete(
  sock: WASocket,
  store: KyyMessageStore,
  onDelete: (
    deletedMessage: WAMessage,
    key: proto.IMessageKey,
  ) => Promise<void> | void,
  options?: AntiDeleteOptions,
): void;

// ─── 5. batchSend ────────────────────────────────────────────────────────────
/**
 * Kirim pesan ke banyak JID dengan throttle otomatis.
 */
export declare function batchSend(
  sock: WASocket,
  targets: string[],
  content: Record<string, unknown>,
  options?: BatchSendOptions,
): Promise<BatchSendResult[]>;

// ─── 6. MessageBuilder ───────────────────────────────────────────────────────
/**
 * Fluent API untuk build dan kirim pesan.
 *
 * @example
 * await new MessageBuilder(sock)
 *   .to(jid)
 *   .text('Halo!')
 *   .quote(ctx.raw)
 *   .send();
 */
export declare class MessageBuilder {
  constructor(sock: WASocket);

  /** Target JID */
  to(jid: string): this;

  /** Pesan teks */
  text(str: string): this;

  /** Gambar (buffer atau URL) */
  image(source: Buffer | string, caption?: string): this;

  /** Video (buffer atau URL) */
  video(source: Buffer | string, caption?: string): this;

  /** Audio */
  audio(source: Buffer | string, ptt?: boolean): this;

  /** Stiker */
  sticker(source: Buffer | string): this;

  /** React ke pesan */
  react(emoji: string, targetMessage: WAMessage | proto.IMessageKey): this;

  /** Quote pesan */
  quote(message: WAMessage): this;

  /** Mentions */
  mentions(jids: string[]): this;

  /** Footer */
  footer(text: string): this;

  /** Disappearing message (detik) */
  disappear(seconds?: number): this;

  /** Kirim pesan */
  send(): Promise<WAMessage | undefined>;
}
