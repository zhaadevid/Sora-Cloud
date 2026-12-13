'use strict';

const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const botConfig = require('../config/bot.json');
const features = require('../data/features.json');
const commands = require('../data/commands.json');

const renderDataDir = '/var/data';
const settingsFile = fs.existsSync(renderDataDir)
  ? path.join(renderDataDir, 'bot-settings.json')
  : path.join(root, 'config', 'bot-settings.json');

const ALLOWED_PREFIXES = new Set(['.v', '.', '!', '#']);
const ALLOWED_MODES = new Set(['public', 'owner']);

const totalFeatures = features.reduce(
  (sum, category) => sum + (Array.isArray(category.features) ? category.features.length : 0),
  0
);

const getBotStats = () => ({
  totalCommands: commands.length,
  totalFeatures,
  totalCategories: features.length,
  apiCommands: commands.filter((cmd) => cmd.status === 'api').length,
  localCommands: commands.filter((cmd) => cmd.status === 'local').length,
  plannedCommands: commands.filter((cmd) => cmd.status === 'planned').length
});

const normalizeOwnerNumber = (input) => {
  let digits = String(input || '').replace(/\D/g, '');
  if (digits.startsWith('0')) digits = `62${digits.slice(1)}`;
  return digits.slice(0, 15);
};

const normalizeWhitelistGroups = (input) => {
  const list = Array.isArray(input)
    ? input
    : typeof input === 'string'
      ? input.split(/[\r\n,;]+/)
      : [];
  const cleaned = list
    .map((entry) => String(entry || '').trim())
    .filter(Boolean)
    .map((entry) => {
      if (/^[0-9-]+@g\.us$/i.test(entry)) return entry.toLowerCase();
      const digits = entry.replace(/[^0-9-]/g, '');
      return digits ? `${digits}@g.us` : '';
    })
    .filter(Boolean);
  return Array.from(new Set(cleaned)).slice(0, 50);
};

const defaultSettings = () => ({
  botName: String(botConfig.name || 'Clint XD').slice(0, 40),
  ownerName: String(botConfig.developer || 'Zhaa').slice(0, 40),
  ownerNumber: normalizeOwnerNumber(botConfig.whatsappNumber || ''),
  prefix: '.v',
  maxCommands: commands.length,
  botMode: 'public',
  autoReply: true,
  tagline: String(botConfig.tagline || 'Clint XD Platform Jadibot Terbaik.').slice(0, 120),
  whitelistGroups: [],
  updatedAt: null
});

const sanitizeSettings = (raw = {}, base = defaultSettings()) => {
  const botName = typeof raw.botName === 'string' && raw.botName.trim()
    ? raw.botName.trim().slice(0, 40)
    : base.botName;

  const ownerName = typeof raw.ownerName === 'string' && raw.ownerName.trim()
    ? raw.ownerName.trim().slice(0, 40)
    : base.ownerName;

  const ownerNumber = raw.ownerNumber !== undefined
    ? normalizeOwnerNumber(raw.ownerNumber)
    : base.ownerNumber;

  const prefix = typeof raw.prefix === 'string' && ALLOWED_PREFIXES.has(raw.prefix.trim())
    ? raw.prefix.trim()
    : base.prefix;

  const parsedLimit = Number(raw.maxCommands);
  const maxCommands = Number.isFinite(parsedLimit)
    ? Math.max(1, Math.min(commands.length, Math.round(parsedLimit)))
    : base.maxCommands;

  const botMode = typeof raw.botMode === 'string' && ALLOWED_MODES.has(raw.botMode.trim())
    ? raw.botMode.trim()
    : base.botMode;

  const autoReply = typeof raw.autoReply === 'boolean'
    ? raw.autoReply
    : base.autoReply;

  const tagline = typeof raw.tagline === 'string'
    ? raw.tagline.trim().slice(0, 120) || base.tagline
    : base.tagline;

  const whitelistGroups = raw.whitelistGroups !== undefined
    ? normalizeWhitelistGroups(raw.whitelistGroups)
    : Array.isArray(base.whitelistGroups)
      ? base.whitelistGroups
      : [];

  return {
    botName,
    ownerName,
    ownerNumber,
    prefix,
    maxCommands,
    botMode,
    autoReply,
    tagline,
    whitelistGroups,
    updatedAt: raw.updatedAt || base.updatedAt
  };
};

const getBotSettings = () => {
  const base = defaultSettings();
  try {
    if (!fs.existsSync(settingsFile)) return base;
    const saved = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
    return sanitizeSettings(saved, base);
  } catch {
    return base;
  }
};

const saveBotSettings = (patch = {}) => {
  const current = getBotSettings();
  const next = sanitizeSettings(
    { ...patch, updatedAt: new Date().toISOString() },
    current
  );
  fs.mkdirSync(path.dirname(settingsFile), { recursive: true });
  fs.writeFileSync(settingsFile, JSON.stringify(next, null, 2) + '\n', 'utf8');
  return next;
};

const resetBotSettings = () => {
  const next = { ...defaultSettings(), updatedAt: new Date().toISOString() };
  try {
    if (fs.existsSync(settingsFile)) fs.unlinkSync(settingsFile);
  } catch {
    /* ignore */
  }
  return next;
};

module.exports = {
  getBotSettings,
  saveBotSettings,
  resetBotSettings,
  getBotStats,
  normalizeOwnerNumber,
  defaultSettings
};
