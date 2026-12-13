#!/usr/bin/env node
/**
 * Build the client-side data bundle from the JSON configuration.
 *
 * The website can be opened as static files, so the JSON is inlined into a
 * generated JavaScript file. Edit the JSON in data/ or config/, then run:
 *
 *   npm run build:data
 */
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const readJson = (file) => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));

const config = readJson('config/bot.json');
const supabaseConfig = readJson('config/supabase.json');
const features = readJson('data/features.json');
const commands = readJson('data/commands.json');
const apiMap = readJson('data/api-map.json');
const apiCatalog = readJson('data/api-endpoints.json');

const allowedStatuses = new Set(['available', 'beta', 'planned', 'disabled', 'api', 'local']);
const categoryNames = new Set(features.map((category) => category.name));
const commandNames = new Set(commands.map((command) => command.name));
const apiById = new Map(apiCatalog.map((endpoint) => [endpoint.id, endpoint]));
const localCommands = new Set(apiMap.local || []);
const seenCommands = new Set();
const errors = [];

for (const commandName of Object.keys(apiMap.commands || {})) {
  if (!commandNames.has(commandName)) errors.push(`Mapping API untuk command yang tidak ada: ${commandName}`);
}
for (const commandName of localCommands) {
  if (!commandNames.has(commandName)) errors.push(`Command lokal tidak ditemukan: ${commandName}`);
}

for (const [commandName, mapping] of Object.entries(apiMap.commands || {})) {
  if (mapping.gateway) continue;
  const endpoint = apiById.get(mapping.endpoint);
  if (!endpoint) {
    errors.push(`Endpoint API tidak dikenal untuk ${commandName}: ${mapping.endpoint}`);
    continue;
  }
  const availableParams = new Set((endpoint.params || []).map((param) => param.n));
  for (const target of Object.values(mapping.params || {})) {
    if (!availableParams.has(target)) errors.push(`Parameter API "${target}" tidak ada pada ${endpoint.name} (${commandName})`);
  }
  for (const target of Object.keys(mapping.fixed || {})) {
    if (!availableParams.has(target)) errors.push(`Parameter tetap API "${target}" tidak ada pada ${endpoint.name} (${commandName})`);
  }
}

for (const command of commands) {
  const mapping = apiMap.commands?.[command.name];
  if (mapping) {
    command.status = 'api';
    if (mapping.gateway) {
      command.api = { gateway: true };
    } else {
      const endpoint = apiById.get(mapping.endpoint);
      if (endpoint) {
        command.api = {
          endpointId: endpoint.id,
          name: endpoint.name,
          path: endpoint.path,
          params: Object.keys(mapping.params || {}),
          fixed: Object.keys(mapping.fixed || {})
        };
      }
    }
  } else if (localCommands.has(command.name)) {
    command.status = 'local';
    delete command.api;
  } else if (!['available', 'beta', 'disabled'].includes(command.status)) {
    command.status = 'planned';
    delete command.api;
  }
}

for (const category of features) {
  if (!category.id || !category.name || !Array.isArray(category.features)) {
    errors.push(`Kategori tidak lengkap: ${category.name || '(tanpa nama)'}`);
  }
}

for (const command of commands) {
  if (!command.name || !command.category || !command.description || !command.usage || !command.status) {
    errors.push(`Command tidak lengkap: ${command.name || '(tanpa nama)'}`);
    continue;
  }
  if (seenCommands.has(command.name)) {
    errors.push(`Command duplikat: ${command.name}`);
  }
  if (!categoryNames.has(command.category)) {
    errors.push(`Kategori command tidak dikenal: ${command.name} -> ${command.category}`);
  }
  if (!allowedStatuses.has(command.status)) {
    errors.push(`Status command tidak dikenal: ${command.name} -> ${command.status}`);
  }
  seenCommands.add(command.name);
}

if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}

const payload = { config, features, commands };
const output = [
  '/*',
  ' * File ini dibuat otomatis oleh scripts/build-data.js.',
  ' * Jangan diedit langsung. Ubah config/bot.json, data/features.json,',
  ' * atau data/commands.json lalu jalankan: npm run build:data',
  ' */',
  `window.ZHAA_DATA = ${JSON.stringify(payload, null, 2)};`,
  ''
].join('\n');

const target = path.join(root, 'assets/js/data.generated.js');
fs.mkdirSync(path.dirname(target), { recursive: true });
fs.writeFileSync(target, output, 'utf8');

const envFirst = (...names) => names.map((name) => process.env[name]).find(Boolean) || '';
const supabaseUrl =
  envFirst('SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_URL', 'VITE_SUPABASE_URL', 'PUBLIC_SUPABASE_URL') ||
  supabaseConfig.url ||
  '';
const supabaseAnonKey =
  envFirst(
    'SUPABASE_ANON_KEY',
    'NEXT_PUBLIC_SUPABASE_ANON_KEY',
    'VITE_SUPABASE_ANON_KEY',
    'PUBLIC_SUPABASE_ANON_KEY',
    'SUPABASE_KEY'
  ) ||
  supabaseConfig.anonKey ||
  '';
const supabaseTarget = path.join(root, 'assets/js/supabase-config.generated.js');
const supabaseOutput = [
  '/*',
  ' * File ini dibuat otomatis oleh scripts/build-data.js.',
  ' * Isi config/supabase.json atau environment SUPABASE_URL / SUPABASE_ANON_KEY.',
  ' * Anon key memang publik; jangan pernah menaruh service role key di sini.',
  ' */',
  `window.SORA_SUPABASE = ${JSON.stringify({ url: supabaseUrl, anonKey: supabaseAnonKey }, null, 2)};`,
  ''
].join('\n');
fs.writeFileSync(supabaseTarget, supabaseOutput, 'utf8');

const totalFeatures = features.reduce((total, category) => total + category.features.length, 0);
console.log(`Data ditulis ke ${path.relative(root, target)}`);
console.log(`${features.length} kategori, ${totalFeatures} fitur, ${commands.length} command.`);
console.log(supabaseUrl && supabaseAnonKey ? 'Konfigurasi Supabase tersedia.' : 'Supabase belum dikonfigurasi; login akan menampilkan status konfigurasi.');
