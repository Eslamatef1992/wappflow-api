// Payment links: the admin sends an owner a /pay/<token> page; paying it by PayPal activates the plan
// (plan links) or just records the payment (custom amounts).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const dbFile = path.join(os.tmpdir(), `wf-pay-${Date.now()}.sqlite`);
let server; let base; let owner; let admin; let db; let billing; let tenantId;
const realFetch = globalThis.fetch;
let captured = 0;

before(async () => {
  Object.assign(process.env, { DB_FILE: dbFile, DB_CLIENT: '', PAYPAL_CLIENT_ID: 'cid', PAYPAL_SECRET: 'sec', PAYMENT_METHODS: 'card,paypal', API_URL: 'https://back.test' });
  execFileSync('node', ['src/scripts/seed.js', '--demo'], { env: process.env, cwd: path.resolve(import.meta.dirname, '..') });
  const { createApp } = await import('../src/app.js');
  ({ db } = await import('../src/db.js'));
  billing = await import('../src/services/billing.js');
  server = createApp().listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
  const login = async (email, password) => (await (await realFetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) })).json()).token;
  owner = await login('owner@demo.local', 'demo12345');
  admin = await login('admin@wappflow.local', 'admin12345');
  tenantId = (await call('GET', '/api/auth/me', null, owner)).data.tenant.id;
  // a fake PayPal: orders are created, then captured as COMPLETED for the right invoice and amount
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (!/paypal\.com/.test(u)) return realFetch(url, opts);
    const json = (d, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'Content-Type': 'application/json' } });
    if (u.includes('/oauth2/token')) return json({ access_token: 't', expires_in: 3600 });
    if (u.endsWith('/v2/checkout/orders')) {
      const b = JSON.parse(opts.body);
      globalThis.lastOrder = b;
      return json({ id: `ORD${b.purchase_units[0].custom_id}`, links: [{ rel: 'payer-action', href: `https://www.paypal.com/checkoutnow?token=ORD${b.purchase_units[0].custom_id}` }] });
    }
    const m = u.match(/orders\/ORD(\d+)(\/capture)?/);
    if (m) {
      const inv = await db('invoices').where({ id: +m[1] }).first();
      const unit = globalThis.lastOrder.purchase_units[0];
      captured++;
      return json({ id: `ORD${m[1]}`, status: 'COMPLETED', purchase_units: [{ custom_id: String(inv.id), reference_id: inv.number, amount: unit.amount, payments: { captures: [{ id: `CAP${m[1]}`, status: 'COMPLETED', custom_id: String(inv.id), amount: unit.amount }] } }] });
    }
    return json({});
  };
});
after(async () => { globalThis.fetch = realFetch; server.close(); await db.destroy(); fs.rmSync(dbFile, { force: true }); });

async function call(method, url, body, token = admin) {
  const res = await realFetch(base + url, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined, redirect: 'manual' });
  return { status: res.status, data: await res.json().catch(() => null), res };
}
const page = async (p, init) => { const r = await realFetch(base + p, { redirect: 'manual', ...init }); return { status: r.status, html: await r.text(), location: r.headers.get('location') }; };
const tokenOf = (url) => url.split('/pay/')[1];

test('a plan payment link: the owner pays by card without signing in and the plan becomes active', async () => {
  const plans = (await call('GET', '/api/admin/plans')).data;
  const growth = plans.find((p) => p.slug === 'growth');
  assert.equal((await call('POST', `/api/admin/tenants/${tenantId}/payment-link`, { planId: growth.id }, owner)).status, 403);
  const r = await call('POST', `/api/admin/tenants/${tenantId}/payment-link`, { type: 'plan', planId: growth.id, interval: 'yearly', sendEmail: false });
  assert.equal(r.status, 200);
  assert.match(r.data.url, /^https:\/\/back\.test\/pay\/[\w-]{20,}$/);
  assert.equal(+r.data.invoice.amount, 350);
  const token = tokenOf(r.data.url);

  const view = await page(`/pay/${token}`);
  assert.equal(view.status, 200);
  assert.match(view.html, /Growth plan \(yearly\)/);
  assert.match(view.html, /Pay with Visa \/ Mastercard/);
  assert.match(view.html, /Pay with PayPal/);
  assert.match((await page(`/pay/${token}?lang=ar`)).html, /ادفع بفيزا/);
  assert.equal((await page('/pay/not-a-real-token-123456')).status, 404);

  const go = await page(`/pay/${token}/checkout`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'method=card' });
  assert.equal(go.status, 303);
  assert.match(go.location, /paypal\.com\/checkoutnow/);
  const ctx = globalThis.lastOrder.payment_source.paypal.experience_context;
  assert.equal(ctx.landing_page, 'GUEST_CHECKOUT');
  assert.equal(ctx.return_url, 'https://back.test/api/billing/paypal/return?from=link');
  assert.equal(ctx.cancel_url, `https://back.test/pay/${token}?payment=canceled`);

  const back = await page(`/api/billing/paypal/return?from=link&token=ORD${r.data.invoice.id}&PayerID=X`);
  assert.equal(back.location, `https://back.test/pay/${token}?payment=success`);
  assert.equal((await db('invoices').where({ id: r.data.invoice.id }).first()).status, 'paid');
  assert.equal((await db('tenants').where({ id: tenantId }).first()).status, 'active');
  const sub = await db('subscriptions').where({ tenant_id: tenantId }).first();
  assert.equal(sub.billing_interval, 'yearly');
  assert.match((await page(`/pay/${token}?payment=success`)).html, /Payment received/);
});

test('a custom amount is recorded as paid without touching the plan, and never locks the workspace', async () => {
  const before = await db('subscriptions').where({ tenant_id: tenantId }).first();
  assert.equal((await call('POST', `/api/admin/tenants/${tenantId}/payment-link`, { type: 'custom', amount: 0, description: 'x' })).status, 400);
  assert.equal((await call('POST', `/api/admin/tenants/${tenantId}/payment-link`, { type: 'custom', amount: 20 })).status, 400);
  const r = await call('POST', `/api/admin/tenants/${tenantId}/payment-link`, { type: 'custom', amount: 25.5, description: 'Setup and training', sendEmail: false });
  assert.equal(r.status, 200);
  assert.equal(r.data.invoice.custom ? 1 : 0, 1);
  const token = tokenOf(r.data.url);
  assert.match((await page(`/pay/${token}`)).html, /Setup and training/);

  // overdue custom amounts don't suspend anyone
  await db('invoices').where({ id: r.data.invoice.id }).update({ due_at: Date.now() - 1000 });
  await billing.runBillingCycle();
  assert.equal((await db('tenants').where({ id: tenantId }).first()).status, 'active');

  await page(`/pay/${token}/checkout`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'method=paypal' });
  assert.equal(globalThis.lastOrder.payment_source.paypal.experience_context.landing_page, 'LOGIN');
  await page(`/pay/${token}/check`, { method: 'POST' });
  assert.equal((await db('invoices').where({ id: r.data.invoice.id }).first()).status, 'paid');
  const afterSub = await db('subscriptions').where({ tenant_id: tenantId }).first();
  assert.equal(afterSub.current_period_end, before.current_period_end, 'the plan period is unchanged');

  // a link for an existing unpaid invoice reuses that invoice
  const growth = (await call('GET', '/api/admin/plans')).data.find((p) => p.slug === 'growth');
  const inv = await billing.createInvoice({ tenantId, planId: growth.id, email: false });
  const again = await call('POST', `/api/admin/tenants/${tenantId}/payment-link`, { type: 'invoice', invoiceId: inv.id, sendEmail: false });
  assert.equal(again.data.invoice.id, inv.id);
  assert.equal((await call('POST', `/api/admin/tenants/${tenantId}/payment-link`, { type: 'invoice', invoiceId: r.data.invoice.id })).status, 400, 'already paid');
});

test('invoice numbers keep counting up after invoices were deleted', async () => {
  const last = (await db('invoices').orderBy('number', 'desc').first()).number;
  const n = +last.split('-')[2];
  await db('invoices').where('number', '<', last).del(); // like deleting a workspace with older invoices
  const r = await call('POST', `/api/admin/tenants/${tenantId}/payment-link`, { type: 'custom', amount: 150, description: 'API and webhook', sendEmail: false });
  assert.equal(r.status, 200);
  assert.equal(+r.data.invoice.number.split('-')[2], n + 1);
});
