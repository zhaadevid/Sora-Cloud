'use strict';

const os = require('node:os');
const fs = require('node:fs');

const WIDTH = 46;
const border = (left, right) => `${left}${'\u2500'.repeat(WIDTH - 2)}${right}`;
const row = (text = '') => `\u2502 ${String(text).slice(0, WIDTH - 4).padEnd(WIDTH - 4)} \u2502`;

const formatBytes = (bytes, digits = 1) => {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const index = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${(bytes / 1024 ** index).toFixed(index ? digits : 0)} ${units[index]}`;
};

const formatDuration = (seconds) => {
  const total = Math.max(0, Math.floor(seconds));
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  if (days) return `${days} hari ${hours} jam`;
  if (hours) return `${hours} jam ${minutes} menit`;
  return `${minutes} menit ${total % 60} detik`;
};

const storage = () => {
  try {
    const stats = fs.statfsSync(process.cwd());
    const total = stats.bsize * stats.blocks;
    const free = stats.bsize * stats.bavail;
    return { total, free, used: total - free };
  } catch {
    return null;
  }
};

const ping = async (url, timeoutMs = 3000) => {
  const started = process.hrtime.bigint();
  try {
    const response = await fetch(url, {
      method: 'HEAD',
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs)
    });
    return {
      ok: response.status < 500,
      status: response.status,
      ms: Number(process.hrtime.bigint() - started) / 1e6
    };
  } catch {
    return { ok: false, status: 0, ms: Number(process.hrtime.bigint() - started) / 1e6 };
  }
};

const collectStats = async ({ pingUrl = process.env.SORA_PING_URL || 'https://www.google.com/generate_204' } = {}) => {
  const cpus = os.cpus() || [];
  const memory = { total: os.totalmem(), free: os.freemem() };
  const network = await ping(pingUrl);

  return {
    platform: `${os.type()} ${os.release()} (${os.arch()})`,
    hostname: os.hostname(),
    cpu: cpus[0]?.model?.trim() || 'CPU',
    cores: cpus.length,
    load: os.loadavg()[0] || 0,
    memory: { ...memory, used: memory.total - memory.free },
    storage: storage(),
    uptime: os.uptime(),
    processUptime: process.uptime(),
    node: process.version,
    ping: network,
    updatedAt: new Date().toISOString()
  };
};

const formatPingMenu = (stats) => {
  const lines = [
    border('\u250C', '\u2510'),
    row('CLINT XD // SYSTEM'),
    row('Status server dan latensi'),
    border('\u251C', '\u2524'),
    row('SISTEM'),
    row(`Platform : ${stats.platform}`),
    row(`CPU      : ${stats.cores}x ${stats.cpu}`),
    row(`Load     : ${stats.load.toFixed(2)}`),
    row(`RAM      : ${formatBytes(stats.memory.used)} / ${formatBytes(stats.memory.total)}`),
    row(`Storage  : ${stats.storage ? `${formatBytes(stats.storage.used)} / ${formatBytes(stats.storage.total)}` : 'tidak tersedia'}`),
    row(`Uptime   : ${formatDuration(stats.uptime)}`),
    row(`Node     : ${stats.node}`),
    border('\u251C', '\u2524'),
    row('PING'),
    row(`Latensi  : ${stats.ping.ms.toFixed(0)} ms`),
    row(`Status   : ${stats.ping.ok ? 'OK' : 'Tidak tersedia'}${stats.ping.status ? ` (HTTP ${stats.ping.status})` : ''}`),
    row(`Waktu    : ${new Date(stats.updatedAt).toLocaleTimeString('id-ID')}`),
    border('\u2514', '\u2518')
  ];
  return { text: lines.join('\n'), stats };
};

module.exports = { collectStats, formatPingMenu, formatBytes, formatDuration, row, border, WIDTH };
