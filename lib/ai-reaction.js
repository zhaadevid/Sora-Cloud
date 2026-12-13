'use strict';

const DEFAULT_REACTIONS = Object.freeze({
  processing: '\u23F3',
  done: '\u2705',
  error: '\u274C'
});

const reactSafely = async (react, target, emoji) => {
  if (!react || !emoji) return false;
  try {
    await react({ ...target, emoji });
    return true;
  } catch {
    return false;
  }
};

/**
 * Runs an async task while reacting to the originating chat message.
 * The reaction failure never interrupts the AI response.
 *
 * @param {object} options
 * @param {(input: {chatId: string, messageKey: object, emoji: string}) => Promise<void>} options.react
 * @param {{chatId: string, messageKey: object}} options.target
 * @param {() => Promise<any>} options.task
 * @param {{processing?: string, done?: string, error?: string}} [options.reactions]
 */
const withAiReaction = async ({ react, target, task, reactions = {} }) => {
  const emoji = { ...DEFAULT_REACTIONS, ...reactions };

  await reactSafely(react, target, emoji.processing);
  try {
    const result = await task();
    await reactSafely(react, target, emoji.done);
    return result;
  } catch (error) {
    await reactSafely(react, target, emoji.error);
    throw error;
  }
};

/**
 * Adapter for Baileys-compatible WhatsApp clients.
 * @param {{sendMessage: Function}} sock
 */
const createBaileysReaction = (sock) => async ({ chatId, messageKey, emoji }) => {
  await sock.sendMessage(chatId, { react: { text: emoji, key: messageKey } });
};

module.exports = { DEFAULT_REACTIONS, withAiReaction, createBaileysReaction };
