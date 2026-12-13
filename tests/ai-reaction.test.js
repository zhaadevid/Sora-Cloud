'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { DEFAULT_REACTIONS, withAiReaction, createBaileysReaction } = require('../lib/ai-reaction');

const target = { chatId: '628000000000@s.whatsapp.net', messageKey: { id: 'msg-1', remoteJid: '628000000000@s.whatsapp.net' } };

test('reacts with processing, then done', async () => {
  const calls = [];
  const result = await withAiReaction({
    react: async ({ emoji }) => calls.push(emoji),
    target,
    task: async () => 'jawaban AI'
  });

  assert.equal(result, 'jawaban AI');
  assert.deepEqual(calls, [DEFAULT_REACTIONS.processing, DEFAULT_REACTIONS.done]);
});

test('reacts with error and rethrows when the task fails', async () => {
  const calls = [];
  await assert.rejects(
    withAiReaction({
      react: async ({ emoji }) => calls.push(emoji),
      target,
      task: async () => {
        throw new Error('model gagal');
      }
    }),
    /model gagal/
  );
  assert.deepEqual(calls, [DEFAULT_REACTIONS.processing, DEFAULT_REACTIONS.error]);
});

test('a failing reaction does not break the AI response', async () => {
  const result = await withAiReaction({
    react: async () => {
      throw new Error('reaction unsupported');
    },
    target,
    task: async () => 'tetap berhasil'
  });

  assert.equal(result, 'tetap berhasil');
});

test('custom reactions can be supplied', async () => {
  const calls = [];
  await withAiReaction({
    react: async ({ emoji }) => calls.push(emoji),
    target,
    reactions: { processing: '\u{1F552}', done: '\u2705' },
    task: async () => null
  });

  assert.deepEqual(calls, ['\u{1F552}', '\u2705']);
});

test('Baileys adapter sends a reaction payload', async () => {
  const calls = [];
  const react = createBaileysReaction({
    sendMessage: async (chatId, payload) => calls.push({ chatId, payload })
  });

  await react({ ...target, emoji: DEFAULT_REACTIONS.done });
  assert.deepEqual(calls, [
    {
      chatId: target.chatId,
      payload: { react: { text: DEFAULT_REACTIONS.done, key: target.messageKey } }
    }
  ]);
});
