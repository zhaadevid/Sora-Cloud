'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const renderDataDir = '/var/data';
const supabaseConfig = require('../config/supabase.json');

const BUATQRIS_API_URL = 'https://app.buatqris.site/api';
const BUATQRIS_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const ALLOWED_QRIS_METHODS = new Set(['qris_one', 'qris_two', 'qris_three', 'qris_four']);
const ORDER_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const PLAN_DURATION_DAYS = 30;
const STATUS_CHECK_COOLDOWN_MS = 20_000;

const PACKAGES = Object.freeze([
  {
    id: 'free',
    name: 'Free',
    priceLabel: '0/Selamanya',
    amount: 0,
    subtitle: 'Bot Menggunakan Nomor Sendiri',
    features: [
      'Akses Berbagai Fitur Bot Tanpa Limit',
      'Sistem Anti-Spam (Abaikan Spammer)',
      'Anti-Link, Anti-Tag Status, Anti-Voice, Anti-Bot Lain',
      'Pesan Bot akan terdapat Iklan',
      'Bot Anda bisa kami gunakan untuk Broadcast promosi ke grup-grup'
    ]
  },
  {
    id: 'plan',
    name: 'Plan',
    priceLabel: '5.000/Bulan',
    amount: 5000,
    subtitle: 'Tanpa Iklan & Bebas Broadcast Promosi',
    features: [
      'Semua Fitur Member Free',
      '100% BERSIH dari Iklan',
      'BEBAS dari penggunaan Broadcast promosi',
      'Fitur Whitelist Grup: Bebas atur di grup mana saja bot Anda diizinkan untuk merespons'
    ]
  }
]);

class PaymentError extends Error {
  constructor(message, statusCode = 400, extra = {}) {
    super(message);
    this.name = 'PaymentError';
    this.statusCode = statusCode;
    Object.assign(this, extra);
  }
}

const resolveStoreFile = () =>
  fs.existsSync(renderDataDir)
    ? path.join(renderDataDir, 'premium-orders.json')
    : path.join(root, 'config', 'premium-orders.json');

const readStore = () => {
  const file = resolveStoreFile();
  try {
    if (!fs.existsSync(file)) return { orders: {}, subscriptions: {} };
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return {
      orders: parsed && typeof parsed.orders === 'object' && parsed.orders ? parsed.orders : {},
      subscriptions:
        parsed && typeof parsed.subscriptions === 'object' && parsed.subscriptions ? parsed.subscriptions : {}
    };
  } catch {
    return { orders: {}, subscriptions: {} };
  }
};

const writeStore = (store) => {
  const file = resolveStoreFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tempFile = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tempFile, JSON.stringify(store, null, 2) + '\n', 'utf8');
  fs.renameSync(tempFile, file);
};

const getBuatQrisConfig = () => {
  const accountId = String(process.env.BUATQRIS_ACCOUNT_ID || '').trim();
  const secretToken = String(process.env.BUATQRIS_SECRET_TOKEN || '').trim();
  const webhookSecret = String(process.env.BUATQRIS_WEBHOOK_SECRET || '').trim();
  const methodRaw = String(process.env.BUATQRIS_METHOD || '').trim();
  const qrisMethod = ALLOWED_QRIS_METHODS.has(methodRaw) ? methodRaw : '';
  return {
    configured: Boolean(accountId && secretToken),
    accountId,
    secretToken,
    webhookSecret,
    qrisMethod
  };
};

const isBuatQrisConfigured = () => getBuatQrisConfig().configured;

const getSupabaseAdminConfig = () => {
  const url = String(process.env.SUPABASE_URL || supabaseConfig.url || '').trim().replace(/\/$/, '');
  const serviceKey = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  return {
    configured: Boolean(url && serviceKey),
    url,
    serviceKey
  };
};

const supabaseAdminRequest = async (method, table, query = '', body = null) => {
  const sb = getSupabaseAdminConfig();
  if (!sb.configured) return null;

  const target = `${sb.url}/rest/v1/${table}${query ? `?${query}` : ''}`;
  const headers = {
    apikey: sb.serviceKey,
    Authorization: `Bearer ${sb.serviceKey}`,
    Accept: 'application/json'
  };
  if (body !== null) {
    headers['Content-Type'] = 'application/json';
    headers.Prefer = 'resolution=merge-duplicates,return=representation';
  }

  const response = await fetch(target, {
    method,
    headers,
    body: body !== null ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(8000)
  });

  if (!response.ok) return null;
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

const syncOrderToSupabase = async (order) => {
  try {
    await supabaseAdminRequest('POST', 'premium_orders', 'on_conflict=order_id', {
      order_id: order.orderId,
      user_id: order.userId,
      user_email: order.userEmail || null,
      plan_id: order.planId,
      amount: order.amount,
      total_amount: order.totalAmount,
      amount_uniq: order.amountUniq || 0,
      admin_fee: order.adminFee || 0,
      qris_method: order.qrisMethod || null,
      transaction_id: order.transactionId || null,
      qr_url: order.qrUrl || null,
      qris_image: order.qrisImage || null,
      payment_url: order.paymentUrl || null,
      status: order.status,
      expired_at: order.expiredAt || null,
      paid_at: order.paidAt || null
    });
  } catch {
    /* local server store remains authoritative fallback */
  }
};

const syncSubscriptionToSupabase = async (subscription) => {
  try {
    await supabaseAdminRequest('POST', 'user_subscriptions', 'on_conflict=user_id', {
      user_id: subscription.userId,
      user_email: subscription.userEmail || null,
      plan: subscription.plan,
      order_id: subscription.orderId || null,
      started_at: subscription.startedAt || null,
      expires_at: subscription.expiresAt || null
    });
  } catch {
    /* local server store remains authoritative fallback */
  }
};

const sanitizeHttpUrl = (value) => {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const parsed = new URL(value.trim());
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return parsed.href;
  } catch {
    return null;
  }
  return null;
};

const sanitizeQrImage = (value) => {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(trimmed)) return trimmed;
  return null;
};

const generateOrderId = (existingOrders = {}) => {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    let code = '';
    for (let i = 0; i < 5; i += 1) {
      code += ORDER_ALPHABET[crypto.randomInt(0, ORDER_ALPHABET.length)];
    }
    const candidate = `CLN-${code}`;
    if (!existingOrders[candidate]) return candidate;
  }
  return `CLN-${crypto.randomBytes(3).toString('hex').toUpperCase().slice(0, 5)}`;
};

const callBuatQris = async (params) => {
  const body = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') {
      body.set(key, String(value));
    }
  }

  let response;
  try {
    response = await fetch(BUATQRIS_API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': BUATQRIS_USER_AGENT,
        Accept: 'application/json'
      },
      body: body.toString(),
      signal: AbortSignal.timeout(15_000)
    });
  } catch (error) {
    throw new PaymentError(`Gagal menghubungi buatqris.site: ${error.message}`, 502);
  }

  let payload = null;
  try {
    payload = await response.json();
  } catch {
    throw new PaymentError(`Respons buatqris.site tidak valid (HTTP ${response.status}).`, 502);
  }

  if (response.status === 429 || payload?.error === 'rate_limited') {
    const retryAfter = Number(payload?.retry_after || response.headers.get('retry-after') || 20);
    throw new PaymentError(
      payload?.message || `Terlalu sering mengecek status. Coba lagi dalam ${retryAfter} detik.`,
      429,
      { retryAfter }
    );
  }

  if (!response.ok || !payload?.success) {
    throw new PaymentError(
      payload?.message || `Permintaan buatqris.site gagal (HTTP ${response.status}).`,
      response.status >= 400 && response.status < 500 ? response.status : 502
    );
  }

  return payload.data || {};
};

const formatPublicOrder = (order) => ({
  orderId: order.orderId,
  planId: order.planId,
  planName: 'Plan',
  amount: order.amount,
  totalAmount: order.totalAmount,
  amountUniq: order.amountUniq || 0,
  adminFee: order.adminFee || 0,
  paymentMethod: 'Qris',
  qrisMethod: order.qrisMethod || null,
  transactionId: order.transactionId || null,
  qrUrl: order.qrUrl || null,
  qrisImage: order.qrisImage || null,
  paymentUrl: order.paymentUrl || null,
  status: order.status,
  expiredAt: order.expiredAt || null,
  paidAt: order.paidAt || null,
  createdAt: order.createdAt
});

const activateUserSubscription = async (store, order, paidAtIso) => {
  const startMs = paidAtIso ? Date.parse(paidAtIso) || Date.now() : Date.now();
  const currentSub = store.subscriptions[order.userId];
  const currentExpMs = currentSub?.expiresAt ? Date.parse(currentSub.expiresAt) : 0;
  const baseMs = currentSub?.plan === 'plan' && currentExpMs > startMs ? currentExpMs : startMs;
  const expiresAt = new Date(baseMs + PLAN_DURATION_DAYS * 86_400_000).toISOString();

  const subscription = {
    userId: order.userId,
    userEmail: order.userEmail || currentSub?.userEmail || null,
    plan: 'plan',
    orderId: order.orderId,
    startedAt: currentSub?.startedAt || new Date(startMs).toISOString(),
    expiresAt,
    updatedAt: new Date().toISOString()
  };
  store.subscriptions[order.userId] = subscription;
  writeStore(store);
  await syncSubscriptionToSupabase(subscription);
  return subscription;
};

const getUserPremiumStatus = async (userId) => {
  if (!userId) {
    return { isPremium: false, plan: 'free', expiresAt: null, startedAt: null, orderId: null };
  }

  const store = readStore();
  let sub = store.subscriptions[userId] || null;

  if (!sub && getSupabaseAdminConfig().configured) {
    try {
      const rows = await supabaseAdminRequest(
        'GET',
        'user_subscriptions',
        `select=user_id,user_email,plan,order_id,started_at,expires_at&user_id=eq.${encodeURIComponent(userId)}&limit=1`
      );
      if (Array.isArray(rows) && rows[0]) {
        sub = {
          userId: rows[0].user_id,
          userEmail: rows[0].user_email,
          plan: rows[0].plan,
          orderId: rows[0].order_id,
          startedAt: rows[0].started_at,
          expiresAt: rows[0].expires_at
        };
        store.subscriptions[userId] = sub;
        writeStore(store);
      }
    } catch {
      /* ignore */
    }
  }

  if (!sub || sub.plan !== 'plan') {
    return { isPremium: false, plan: 'free', expiresAt: null, startedAt: null, orderId: null };
  }

  const expiresMs = sub.expiresAt ? Date.parse(sub.expiresAt) : 0;
  const active = Number.isFinite(expiresMs) && expiresMs > Date.now();
  return {
    isPremium: active,
    plan: active ? 'plan' : 'free',
    startedAt: sub.startedAt || null,
    expiresAt: sub.expiresAt || null,
    orderId: sub.orderId || null
  };
};

const isUserPremiumActiveSync = (userId) => {
  if (!userId) return false;
  const store = readStore();
  const sub = store.subscriptions?.[userId];
  if (!sub || sub.plan !== 'plan' || !sub.expiresAt) return false;
  const exp = Date.parse(sub.expiresAt);
  return Number.isFinite(exp) && exp > Date.now();
};

const hasAnyActivePremium = () => {
  const store = readStore();
  const now = Date.now();
  return Object.values(store.subscriptions || {}).some((sub) => {
    if (!sub || sub.plan !== 'plan' || !sub.expiresAt) return false;
    const exp = Date.parse(sub.expiresAt);
    return Number.isFinite(exp) && exp > now;
  });
};

const createPlanOrder = async ({ user, originUrl = '' }) => {
  if (!user?.id) {
    throw new PaymentError('Login Google diperlukan untuk membuat pesanan.', 401);
  }

  const bq = getBuatQrisConfig();
  if (!bq.configured) {
    throw new PaymentError(
      'Gateway BuatQris belum dikonfigurasi di server. Isi BUATQRIS_ACCOUNT_ID dan BUATQRIS_SECRET_TOKEN.',
      503,
      { configured: false }
    );
  }

  const store = readStore();

  // Reuse an active pending order created within the last 10 minutes if not expired.
  const now = Date.now();
  const reusable = Object.values(store.orders).find((item) => {
    if (item.userId !== user.id || item.status !== 'pending' || !item.transactionId) return false;
    const exp = item.expiredAt ? Date.parse(item.expiredAt) : 0;
    return exp > now + 30_000 && (item.qrUrl || item.qrisImage);
  });
  if (reusable) {
    return formatPublicOrder(reusable);
  }

  const plan = PACKAGES.find((p) => p.id === 'plan');
  const orderId = generateOrderId(store.orders);
  const createdAt = new Date().toISOString();

  const initialOrder = {
    orderId,
    userId: user.id,
    userEmail: user.email || null,
    planId: 'plan',
    amount: plan.amount,
    totalAmount: plan.amount,
    amountUniq: 0,
    adminFee: 0,
    qrisMethod: bq.qrisMethod || null,
    transactionId: null,
    qrUrl: null,
    qrisImage: null,
    paymentUrl: null,
    status: 'pending',
    expiredAt: null,
    paidAt: null,
    lastCheckedAt: 0,
    createdAt
  };

  store.orders[orderId] = initialOrder;
  writeStore(store);
  await syncOrderToSupabase(initialOrder);

  const callbackBase = String(process.env.APP_URL || process.env.RENDER_EXTERNAL_URL || originUrl || '')
    .trim()
    .replace(/\/$/, '');
  const callbackUrl = /^https:\/\//i.test(callbackBase) ? `${callbackBase}/api/payments/webhook` : '';

  let qrData;
  try {
    qrData = await callBuatQris({
      action: 'api_create_qris',
      account_id: bq.accountId,
      secret_token: bq.secretToken,
      amount: plan.amount,
      description: `Pembayaran Clint XD Plan #${orderId}`,
      qris_method: bq.qrisMethod || undefined,
      fee_by: 'user',
      callback_url: callbackUrl || undefined,
      app_name: 'Clint XD',
      app_version: '1.0.0',
      app_url: callbackBase || undefined
    });
  } catch (error) {
    initialOrder.status = 'failed';
    store.orders[orderId] = initialOrder;
    writeStore(store);
    await syncOrderToSupabase(initialOrder);
    throw error;
  }

  const qrUrl = sanitizeHttpUrl(qrData.qr_url);
  const qrisImage = sanitizeQrImage(qrData.qris_image);
  const paymentUrl = sanitizeHttpUrl(qrData.payment_url);

  if (!qrData.transaction_id || (!qrUrl && !qrisImage)) {
    initialOrder.status = 'failed';
    store.orders[orderId] = initialOrder;
    writeStore(store);
    await syncOrderToSupabase(initialOrder);
    throw new PaymentError('Respons QRIS dari buatqris.site tidak lengkap.', 502);
  }

  const updatedOrder = {
    ...initialOrder,
    transactionId: String(qrData.transaction_id),
    amount: Number(qrData.amount || plan.amount),
    totalAmount: Number(qrData.total_amount || qrData.amount || plan.amount),
    amountUniq: Number(qrData.amount_uniq || 0),
    adminFee: Number(qrData.admin_fee || 0),
    qrisMethod: qrData.qris_method ? String(qrData.qris_method) : initialOrder.qrisMethod,
    qrUrl,
    qrisImage,
    paymentUrl,
    status: String(qrData.status || 'pending').toLowerCase(),
    expiredAt: qrData.expired_at ? String(qrData.expired_at) : null
  };

  store.orders[orderId] = updatedOrder;
  writeStore(store);
  await syncOrderToSupabase(updatedOrder);

  return formatPublicOrder(updatedOrder);
};

const getOrderForUser = async ({ orderId, userId }) => {
  const normalized = String(orderId || '').trim().toUpperCase();
  if (!/^CLN-[A-Z0-9]{5}$/.test(normalized)) return null;

  const store = readStore();
  let order = store.orders[normalized] || null;

  if (!order && getSupabaseAdminConfig().configured) {
    const rows = await supabaseAdminRequest(
      'GET',
      'premium_orders',
      `select=*&order_id=eq.${encodeURIComponent(normalized)}&limit=1`
    );
    if (Array.isArray(rows) && rows[0]) {
      const row = rows[0];
      order = {
        orderId: row.order_id,
        userId: row.user_id,
        userEmail: row.user_email,
        planId: row.plan_id,
        amount: Number(row.amount),
        totalAmount: Number(row.total_amount),
        amountUniq: Number(row.amount_uniq || 0),
        adminFee: Number(row.admin_fee || 0),
        qrisMethod: row.qris_method,
        transactionId: row.transaction_id,
        qrUrl: row.qr_url,
        qrisImage: row.qris_image,
        paymentUrl: row.payment_url,
        status: row.status,
        expiredAt: row.expired_at,
        paidAt: row.paid_at,
        lastCheckedAt: 0,
        createdAt: row.created_at
      };
      store.orders[normalized] = order;
      writeStore(store);
    }
  }

  if (!order || order.userId !== userId) return null;
  return order;
};

const checkOrderStatus = async ({ orderId, user }) => {
  if (!user?.id) {
    throw new PaymentError('Login Google diperlukan.', 401);
  }

  const order = await getOrderForUser({ orderId, userId: user.id });
  if (!order) {
    throw new PaymentError('Order ID tidak ditemukan untuk akun ini.', 404);
  }

  if (order.status === 'success') {
    const premium = await getUserPremiumStatus(user.id);
    return { order: formatPublicOrder(order), premium, cached: true };
  }

  const bq = getBuatQrisConfig();
  if (!bq.configured) {
    throw new PaymentError(
      'Gateway BuatQris belum dikonfigurasi di server.',
      503,
      { configured: false }
    );
  }

  if (!order.transactionId) {
    throw new PaymentError('Transaksi QRIS belum dibuat untuk order ini.', 400);
  }

  const now = Date.now();
  const elapsed = now - Number(order.lastCheckedAt || 0);
  if (elapsed < STATUS_CHECK_COOLDOWN_MS) {
    const retryAfter = Math.max(1, Math.ceil((STATUS_CHECK_COOLDOWN_MS - elapsed) / 1000));
    const premium = await getUserPremiumStatus(user.id);
    return {
      order: formatPublicOrder(order),
      premium,
      cached: true,
      retryAfter
    };
  }

  const store = readStore();
  const tracked = store.orders[order.orderId] || order;
  tracked.lastCheckedAt = now;
  store.orders[order.orderId] = tracked;
  writeStore(store);

  const remote = await callBuatQris({
    action: 'api_check_status',
    account_id: bq.accountId,
    secret_token: bq.secretToken,
    transaction_id: order.transactionId
  });

  const remoteStatus = String(remote.status || tracked.status || 'pending').toLowerCase();
  const remoteTotal = Number(remote.total_amount || tracked.totalAmount);

  if (remoteStatus === 'success') {
    if (remoteTotal < tracked.amount || remoteTotal !== Number(tracked.totalAmount)) {
      throw new PaymentError('Nominal pembayaran tidak sesuai dengan Order ID.', 409);
    }
    tracked.status = 'success';
    tracked.paidAt = remote.updated_at ? String(remote.updated_at) : new Date().toISOString();
    store.orders[order.orderId] = tracked;
    await activateUserSubscription(store, tracked, tracked.paidAt);
  } else if (remoteStatus === 'expired' || remoteStatus === 'failed') {
    tracked.status = remoteStatus;
    store.orders[order.orderId] = tracked;
    writeStore(store);
  }

  await syncOrderToSupabase(tracked);
  const premium = await getUserPremiumStatus(user.id);
  return { order: formatPublicOrder(tracked), premium, cached: false };
};

const verifyWebhookSignature = (rawBuffer, signatureHeader, secret) => {
  if (!secret || typeof signatureHeader !== 'string') return false;
  const calc = `sha256=${crypto.createHmac('sha256', secret).update(rawBuffer).digest('hex')}`;
  if (calc.length !== signatureHeader.length) return false;
  return crypto.timingSafeEqual(Buffer.from(calc), Buffer.from(signatureHeader));
};

const handleBuatQrisWebhook = async ({ rawBody, signature }) => {
  const bq = getBuatQrisConfig();
  if (!bq.webhookSecret) {
    throw new PaymentError('BUATQRIS_WEBHOOK_SECRET belum diatur di server.', 503);
  }

  const rawBuffer = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody || ''), 'utf8');
  if (!verifyWebhookSignature(rawBuffer, signature || '', bq.webhookSecret)) {
    throw new PaymentError('Signature webhook BuatQris tidak valid.', 401);
  }

  let payload;
  try {
    payload = JSON.parse(rawBuffer.toString('utf8'));
  } catch {
    throw new PaymentError('Body webhook bukan JSON valid.', 400);
  }

  const transactionId = String(payload?.transaction_id || '').trim();
  const status = String(payload?.status || '').toLowerCase();
  const event = String(payload?.event || '').toLowerCase();
  if (!transactionId) {
    return { handled: false, reason: 'missing_transaction_id' };
  }

  const store = readStore();
  const order = Object.values(store.orders).find((item) => String(item.transactionId || '') === transactionId);
  if (!order) {
    return { handled: false, reason: 'order_not_found' };
  }

  if (order.status === 'success') {
    return { handled: true, idempotent: true, orderId: order.orderId, status: 'success' };
  }

  if (event === 'payment.success' || status === 'success') {
    const paidTotal = Number(payload?.total_amount || 0);
    if (paidTotal && paidTotal !== Number(order.totalAmount)) {
      throw new PaymentError('Nominal webhook tidak cocok dengan Order ID.', 409);
    }
    order.status = 'success';
    order.paidAt = payload?.paid_at ? String(payload.paid_at) : new Date().toISOString();
    store.orders[order.orderId] = order;
    await activateUserSubscription(store, order, order.paidAt);
    await syncOrderToSupabase(order);
    return { handled: true, orderId: order.orderId, status: 'success' };
  }

  if (event === 'payment.expired' || status === 'expired') {
    order.status = 'expired';
    store.orders[order.orderId] = order;
    writeStore(store);
    await syncOrderToSupabase(order);
    return { handled: true, orderId: order.orderId, status: 'expired' };
  }

  if (event === 'payment.failed' || status === 'failed') {
    order.status = 'failed';
    store.orders[order.orderId] = order;
    writeStore(store);
    await syncOrderToSupabase(order);
    return { handled: true, orderId: order.orderId, status: 'failed' };
  }

  return { handled: false, orderId: order.orderId, status: order.status };
};

module.exports = {
  PACKAGES,
  PaymentError,
  generateOrderId,
  isBuatQrisConfigured,
  createPlanOrder,
  checkOrderStatus,
  handleBuatQrisWebhook,
  verifyWebhookSignature,
  getUserPremiumStatus,
  isUserPremiumActiveSync,
  hasAnyActivePremium,
  getOrderForUser,
  resolveStoreFile
};
