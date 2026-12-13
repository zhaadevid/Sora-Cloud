'use strict';

const DEFAULT_BASE = 'https://api.xkiro.com/v1';
const DEFAULT_MODEL = 'meta/muse-ember-1.1:free';
const DEFAULT_ACCENT = '#b85c3e';

const baseUrl = () => (process.env.XKIRO_BASE_URL || DEFAULT_BASE).replace(/\/+$/, '');
const apiKey = () => process.env.XKIRO_API_KEY || '';
const model = () => process.env.XKIRO_MODEL || DEFAULT_MODEL;

const isConfigured = () => Boolean(apiKey());

const chat = async (messages, { json = false, timeoutMs = 25000 } = {}) => {
  if (!isConfigured()) throw new Error('XKIRO_API_KEY belum diatur.');
  const response = await fetch(`${baseUrl()}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey()}`
    },
    body: JSON.stringify({
      model: model(),
      messages,
      temperature: 0.7,
      ...(json ? { response_format: { type: 'json_object' } } : {})
    }),
    signal: AbortSignal.timeout(timeoutMs)
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(payload?.error?.message || `AI gagal (${response.status}).`);
  }
  return payload?.choices?.[0]?.message?.content || '';
};

const sanitizeTheme = (value, fallback) => {
  const theme = value && typeof value === 'object' ? value : {};
  const snippets = Array.isArray(theme.snippets)
    ? theme.snippets.filter((line) => typeof line === 'string' && line.trim()).slice(0, 3).map((line) => line.slice(0, 48))
    : [];
  return {
    header: typeof theme.header === 'string' && theme.header.trim() ? theme.header.slice(0, 48) : fallback.header,
    accent: /^#[0-9a-f]{6}$/i.test(theme.accent || '') ? theme.accent : fallback.accent,
    snippets: snippets.length ? snippets : fallback.snippets
  };
};

/**
 * Optional AI pass: asks the model for a terminal/kinetic-typography theme.
 * Returns null when no key is configured or the model output is unusable.
 */
const generateTerminalTheme = async ({ title, artist }, fallback) => {
  if (!isConfigured()) return null;
  try {
    const content = await chat(
      [
        { role: 'system', content: 'Kamu desainer kinetic typography untuk video lirik bergaya terminal. Balas hanya JSON valid, tanpa markdown.' },
        {
          role: 'user',
          content: `Tema terminal untuk video lirik "${title}" oleh "${artist}". Balas JSON: {"header":"prompt terminal singkat","accent":"#rrggbb","snippets":["baris kode 1","baris kode 2","baris kode 3"]}. Maksimal 3 snippets, tiap snippet maksimal 48 karakter, tanpa emoji.`
        }
      ],
      { json: true }
    );
    return sanitizeTheme(JSON.parse(content), fallback);
  } catch {
    return null;
  }
};

module.exports = {
  isConfigured,
  generateTerminalTheme,
  sanitizeTheme,
  DEFAULT_MODEL,
  DEFAULT_ACCENT
};
