'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const {
  PACKAGES,
  PaymentError,
  generateOrderId,
  createPlanOrder,
  handleBuatQrisWebhook,
  verifyWebhookSignature,
  getUserPremiumStatus,
  resolveStoreFile
} = require('../lib/payments');

test('generateOrderId produces CLN-XXXXX format', () => {
  const id = generateOrderId({});
  assert.match(id, /^CLN-[A-Z0-9]{5}$/);
});

test('PACKAGES defines Free and Plan tiers accurately', () => {
  assert.equal(PACKAGES.length, 2);
  assert.equal(PACKAGES[0].id, 'free');
  assert.equal(PACKAGES[0].amount, 0);
  assert.equal(PACKAGES[1].id, 'plan');
  assert.equal(PACKAGES[1].amount, 5000);
});

test('createPlanOrder refuses simulated QRIS when BuatQris credentials are missing', async () => {
  const prevId = process.env.BUATQRIS_ACCOUNT_ID;
  const prevToken = process.env.BUATQRIS_SECRET_TOKEN;
  delete process.env.BUATQRIS_ACCOUNT_ID;
  delete process.env.BUATQRIS_SECRET_TOKEN;

  try {
    await assert.rejects(
      () => createPlanOrder({ user: { id: 'user-test-1', email: 'test@example.com' } }),
      (err) => err instanceof PaymentError && err.statusCode === 503
    );
  } finally {
    if (prevId !== undefined) process.env.BUATQRIS_ACCOUNT_ID = prevId;
    if (prevToken !== undefined) process.env.BUATQRIS_SECRET_TOKEN = prevToken;
  }
});

test('webhook signature verification validates HMAC-SHA256 cleanly', async () => {
  const secret = 'test-webhook-secret';
  const payload = Buffer.from(JSON.stringify({ event: 'payment.success', transaction_id: 'tx-1' }));
  const sig = `sha256=${crypto.createHmac('sha256', secret).update(payload).digest('hex')}`;

  assert.equal(verifyWebhookSignature(payload, sig, secret), true);
  assert.equal(verifyWebhookSignature(payload, 'sha256=wrong', secret), false);

  const prevWebhook = process.env.BUATQRIS_WEBHOOK_SECRET;
  process.env.BUATQRIS_WEBHOOK_SECRET = secret;
  try {
    await assert.rejects(
      () => handleBuatQrisWebhook({ rawBody: payload, signature: 'sha256=invalid' }),
      (err) => err instanceof PaymentError && err.statusCode === 401
    );
  } finally {
    if (prevWebhook !== undefined) process.env.BUATQRIS_WEBHOOK_SECRET = prevWebhook;
    else delete process.env.BUATQRIS_WEBHOOK_SECRET;
  }
});

test('getUserPremiumStatus returns free for unknown users', async () => {
  const status = await getUserPremiumStatus('non-existent-user-id');
  assert.equal(status.isPremium, false);
  assert.equal(status.plan, 'free');
  const file = resolveStoreFile();
  if (fs.existsSync(file)) {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!Object.keys(data.orders || {}).length && !Object.keys(data.subscriptions || {}).length) {
      fs.unlinkSync(file);
    }
  }
});
