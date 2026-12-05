import { randomBytes } from 'node:crypto';
// Plans, limits, subscriptions, invoices and online payment (Tap Payments: KNET, cards, Apple Pay).
import { config } from '../config.js';
import { db, j, s, now, insert, period } from '../db.js';
import { HttpError, bad } from '../lib/util.js';
import { registerJob, enqueue } from '../lib/jobs.js';
import { emitAdmin } from '../lib/events.js';
import { queueEmail } from './email.js';

const DAY = 86_400_000;
export const LIMIT_KEYS = ['contacts', 'monthly_messages', 'agents', 'numbers', 'flows'];
export const FEATURE_KEYS = ['campaigns', 'inbox', 'flows', 'commerce', 'api'];

export async function planFor(tenant) {
  const plan = tenant.plan_id ? await db('plans').where({ id: tenant.plan_id }).first() : null;
  return plan ? { ...plan, limits: j(plan.limits, {}), features: j(plan.features, {}) } : { limits: {}, features: {} };
}

export async function usageFor(tenantId) {
  const p = period();
  const row = (await db('usage_counters').where({ tenant_id: tenantId, period: p }).first()) || {};
  const count = async (table, where = {}) => +(await db(table).where({ tenant_id: tenantId, ...where }).count({ c: '*' }).first()).c;
  return {
    period: p,
    contacts: await count('contacts'),
    agents: await count('users', { is_active: true }),
    numbers: await count('wa_numbers'),
    flows: await count('flows', { is_active: true }),
    monthly_messages: row.messages_sent || 0,
    messages_received: row.messages_received || 0,
    templates_sent: row.templates_sent || 0,
  };
}

const LABELS = {
  contacts: 'contacts', monthly_messages: 'messages this month', agents: 'team members', numbers: 'WhatsApp numbers', flows: 'active chatbot flows',
};

/** Throws 402 when adding `adding` more of `kind` would pass the plan limit. -1 or missing = unlimited. */
export async function assertLimit(tenant, kind, adding = 1) {
  const plan = await planFor(tenant);
  const limit = plan.limits?.[kind];
  if (limit === undefined || limit === null || +limit < 0) return;
  const usage = await usageFor(tenant.id);
  if (usage[kind] + adding > +limit) {
    throw new HttpError(402, `Your ${plan.name || 'current'} plan allows ${limit} ${LABELS[kind]}. Upgrade your plan to add more.`);
  }
}

export async function assertFeature(tenant, feature) {
  const plan = await planFor(tenant);
  if (plan.features && plan.features[feature] === false) {
    throw new HttpError(402, `${feature} is not included in your plan. Upgrade to unlock it.`);
  }
}

export async function addUsage(tenantId, field, n = 1) {
  const p = period();
  const updated = await db('usage_counters').where({ tenant_id: tenantId, period: p }).increment(field, n);
  if (!updated) {
    try {
      await db('usage_counters').insert({ tenant_id: tenantId, period: p, [field]: n });
    } catch {
      await db('usage_counters').where({ tenant_id: tenantId, period: p }).increment(field, n);
    }
  }
}

const addInterval = (ts, interval) => {
  const d = new Date(ts);
  if (interval === 'yearly') d.setUTCFullYear(d.getUTCFullYear() + 1);
  else d.setUTCMonth(d.getUTCMonth() + 1);
  return d.getTime();
};

/** Preview: workspace not paid yet (no free trial). Everything can be explored with a demo number; nothing real is sent. */
export const isPreview = (tenant) => config.trialDays <= 0 && tenant?.status === 'trial';

export function assertPaid(tenant, what = 'do this') {
  if (isPreview(tenant)) throw new HttpError(402, `Choose a plan and pay to ${what}. Until then you can explore everything with a demo number.`);
}

export async function startTrial(tenantId, planId, trx = db) {
  const t = now();
  const end = config.trialDays > 0 ? t + config.trialDays * DAY : null; // null: preview until the first payment
  await trx('tenants').where({ id: tenantId }).update({ status: 'trial', plan_id: planId, trial_ends_at: end });
  await insert('subscriptions', {
    tenant_id: tenantId, plan_id: planId, status: 'trialing', billing_interval: 'monthly',
    current_period_start: t, current_period_end: end, created_at: t,
  }, trx);
}

// Next number after the highest one this year. (Counting rows is not enough: deleting a workspace deletes
// its invoices, and the count would then repeat a number that already exists.)
async function nextInvoiceNumber() {
  const y = new Date().getUTCFullYear();
  const last = await db('invoices').where('number', 'like', `INV-${y}-%`).orderBy('number', 'desc').first('number');
  const n = (+String(last?.number || '').split('-')[2] || 0) + 1;
  return `INV-${y}-${String(n).padStart(5, '0')}`;
}

/** Insert an invoice with the next free number (retries if two invoices are created at the same moment). */
async function insertInvoice(row) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await insert('invoices', { ...row, number: await nextInvoiceNumber() });
    } catch (e) {
      const dup = e.code === 'ER_DUP_ENTRY' || /UNIQUE constraint failed: invoices\.number/.test(e.message || '');
      if (!dup || attempt >= 4) throw e;
    }
  }
}

export async function createInvoice({ tenantId, planId, interval = 'monthly', notes, periodStart, dueInDays = config.graceDays, email = true }) {
  const plan = await db('plans').where({ id: planId }).first();
  if (!plan) throw bad('Plan not found');
  const sub = await db('subscriptions').where({ tenant_id: tenantId }).orderBy('id', 'desc').first();
  const start = periodStart || now();
  const amount = interval === 'yearly' ? +plan.price_yearly || +plan.price_monthly * 12 : +plan.price_monthly;
  const id = await insertInvoice({
    tenant_id: tenantId, subscription_id: sub?.id || null, plan_id: planId,
    amount, currency: plan.currency, status: amount > 0 ? 'unpaid' : 'paid',
    notes: notes || `${plan.name} plan (${interval})`,
    period_start: start, period_end: addInterval(start, interval),
    due_at: now() + dueInDays * DAY, created_at: now(), paid_at: amount > 0 ? null : now(),
  });
  const invoice = await db('invoices').where({ id }).first();
  if (amount <= 0) await applyPaidInvoice(invoice, interval);
  // emailed after 2 minutes: skipped automatically if it was paid or replaced by then (the receipt goes out instead)
  else if (email) await queueEmail('invoice', { tenantId, invoiceId: id }, { delayMs: 2 * 60_000 });
  return invoice;
}

/** Invoice for an OTP credit pack. Paid the same way as plan invoices (card / PayPal / manual). */
export async function createCreditInvoice({ tenantId, packId }) {
  const pack = await db('otp_packs').where({ id: packId, is_active: true }).first();
  if (!pack) throw bad('This credit pack is not available');
  // only one open credit invoice at a time: picking another pack replaces it
  await db('invoices').where({ tenant_id: tenantId, status: 'unpaid' }).whereNotNull('credits').update({ status: 'void', notes: 'Replaced by another credit pack' });
  const id = await insertInvoice({
    tenant_id: tenantId, subscription_id: null, plan_id: null,
    otp_pack_id: pack.id, credits: pack.credits, amount: +pack.price, currency: pack.currency, status: 'unpaid',
    notes: `${pack.credits.toLocaleString('en-US')} WhatsApp OTP credits`, due_at: now() + 3 * DAY, created_at: now(),
  });
  await queueEmail('invoice', { tenantId, invoiceId: id }, { delayMs: 2 * 60_000 });
  return db('invoices').where({ id }).first();
}

/** Called after payment (manual or online). Activates/extends the subscription. */
export async function applyPaidInvoice(invoice, interval) {
  // a one-off amount from the admin (setup fee, extra service...): recorded as paid, the plan is not touched
  if (invoice.custom) return;
  // an OTP credit pack: add the credits, the plan is not touched
  if (+invoice.credits > 0) {
    const { addCredits } = await import('./otp.js');
    await addCredits(invoice.tenant_id, +invoice.credits, { reason: 'purchase', ref: invoice.number });
    return;
  }
  const sub = await db('subscriptions').where({ tenant_id: invoice.tenant_id }).orderBy('id', 'desc').first();
  const iv = interval || sub?.billing_interval || 'monthly';
  const start = Math.max(now(), sub?.status === 'active' ? sub.current_period_end || 0 : 0);
  const end = addInterval(start, iv);
  if (sub) {
    await db('subscriptions').where({ id: sub.id }).update({
      plan_id: invoice.plan_id || sub.plan_id, status: 'active', billing_interval: iv, current_period_start: start, current_period_end: end,
    });
  } else {
    await insert('subscriptions', {
      tenant_id: invoice.tenant_id, plan_id: invoice.plan_id, status: 'active', billing_interval: iv,
      current_period_start: start, current_period_end: end, created_at: now(),
    });
  }
  await db('tenants').where({ id: invoice.tenant_id }).update({ status: 'active', plan_id: invoice.plan_id || undefined });
}

export async function markInvoicePaid(invoiceId, { provider = 'manual', ref = null } = {}) {
  const inv = await db('invoices').where({ id: invoiceId }).first();
  if (!inv) throw bad('Invoice not found');
  if (inv.status === 'paid') return inv;
  await db('invoices').where({ id: inv.id }).update({ status: 'paid', paid_at: now(), provider, provider_ref: ref });
  const sub = await db('subscriptions').where({ tenant_id: inv.tenant_id }).orderBy('id', 'desc').first();
  await applyPaidInvoice({ ...inv, status: 'paid' }, sub?.billing_interval);
  emitAdmin('invoice.paid', { id: inv.id, tenant_id: inv.tenant_id });
  await queueEmail('receipt', { tenantId: inv.tenant_id, invoiceId: inv.id });
  return db('invoices').where({ id: inv.id }).first();
}

/**
 * Admin: activate a workspace as paid (cash, KNET, bank transfer, or free) without the customer paying online.
 * Records a paid invoice, makes the subscription active until the chosen end date, unlocks the workspace
 * (also preview workspaces: live numbers and real sending work right away) and voids open plan invoices.
 */
export async function activateTenant({ tenantId, planId, interval = 'monthly', periods = 1, until = null, amount = null, reference = null, sendReceipt = true }) {
  const tenant = await db('tenants').where({ id: tenantId }).first();
  if (!tenant) throw bad('Workspace not found');
  const plan = await db('plans').where({ id: planId }).first();
  if (!plan) throw bad('Plan not found');
  if (!['monthly', 'yearly'].includes(interval)) throw bad('Billing period must be monthly or yearly');
  const n = Math.floor(+periods || 1);
  if (n < 1 || n > 36) throw bad('Choose between 1 and 36 periods');
  const t = now();
  const sub = await db('subscriptions').where({ tenant_id: tenantId }).orderBy('id', 'desc').first();
  // a paid period that is still running continues from its end; otherwise it starts today
  const start = sub?.status === 'active' && +sub.current_period_end > t ? +sub.current_period_end : t;
  let end;
  if (until != null && until !== '') {
    end = typeof until === 'number' ? until : Date.parse(String(until).slice(0, 10) + 'T23:59:59Z');
    if (!Number.isFinite(end) || end <= t) throw bad('The end date must be in the future');
  } else {
    end = start;
    for (let i = 0; i < n; i++) end = addInterval(end, interval);
  }
  const unit = interval === 'yearly' ? +plan.price_yearly || +plan.price_monthly * 12 : +plan.price_monthly;
  const total = amount === null || amount === undefined || amount === '' ? unit * n : Math.max(+amount || 0, 0);
  const label = until ? `until ${new Date(end).toISOString().slice(0, 10)}` : `${n} × ${interval === 'yearly' ? 'year' : 'month'}`;

  await db('invoices').where({ tenant_id: tenantId, status: 'unpaid', custom: false }).whereNull('credits').update({ status: 'void', notes: 'Replaced: activated by admin' });
  const id = await insertInvoice({
    tenant_id: tenantId, subscription_id: sub?.id || null, plan_id: plan.id,
    amount: total, currency: plan.currency, status: 'paid', provider: 'manual', provider_ref: reference || null,
    notes: `${plan.name} plan (${label}) · activated by admin${total ? '' : ' · free'}`,
    period_start: start, period_end: end, due_at: t, created_at: t, paid_at: t,
  });
  const row = { plan_id: plan.id, status: 'active', billing_interval: interval, current_period_start: start, current_period_end: end };
  if (sub) await db('subscriptions').where({ id: sub.id }).update(row);
  else await insert('subscriptions', { tenant_id: tenantId, ...row, created_at: t });
  await db('tenants').where({ id: tenantId }).update({ status: 'active', plan_id: plan.id, trial_ends_at: null });
  emitAdmin('invoice.paid', { id, tenant_id: tenantId });
  if (sendReceipt && total > 0) await queueEmail('receipt', { tenantId, invoiceId: id });
  return { invoice: await db('invoices').where({ id }).first(), subscription: await db('subscriptions').where({ tenant_id: tenantId }).orderBy('id', 'desc').first() };
}

// ---------------- payment links ----------------
/** The public link where the owner can pay this invoice without signing in. */
export async function payLink(invoiceOrId) {
  const inv = typeof invoiceOrId === 'object' ? invoiceOrId : await db('invoices').where({ id: invoiceOrId }).first();
  if (!inv) throw bad('Invoice not found');
  let token = inv.pay_token;
  if (!token) {
    token = randomBytes(18).toString('base64url');
    await db('invoices').where({ id: inv.id }).update({ pay_token: token });
  }
  return `${config.apiUrl}/pay/${token}`;
}

/** A one-off amount for a workspace (not a plan): setup fee, extra service, a custom deal... */
export async function createCustomInvoice({ tenantId, amount, currency = 'KWD', description, dueInDays = 7 }) {
  const value = Math.round((+amount || 0) * 1000) / 1000;
  if (!(value > 0)) throw bad('Enter an amount above 0');
  const notes = String(description || '').trim().slice(0, 200);
  if (!notes) throw bad('Describe what the payment is for');
  const id = await insertInvoice({
    tenant_id: tenantId, subscription_id: null, plan_id: null,
    amount: value, currency, status: 'unpaid', custom: true, notes,
    due_at: now() + dueInDays * DAY, created_at: now(),
  });
  return db('invoices').where({ id }).first();
}

// ---------------- Tap Payments (KNET / cards / Apple Pay) ----------------
// Verify field names against Tap's current docs in sandbox before going live.
export const tapEnabled = () => !!config.tap.secretKey;

export async function createTapCharge(invoice, tenant, user) {
  if (!tapEnabled()) throw bad('Online payment is not configured. Please pay by bank transfer.');
  const [first, ...rest] = (user.name || 'Customer').split(' ');
  const res = await fetch(`${config.tap.apiBase}/charges`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${config.tap.secretKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      amount: +invoice.amount,
      currency: invoice.currency,
      threeDSecure: true,
      description: `${config.brand} ${invoice.number}`,
      metadata: { invoice_id: String(invoice.id), tenant_id: String(tenant.id) },
      reference: { transaction: invoice.number, order: invoice.number },
      customer: { first_name: first, last_name: rest.join(' ') || '-', email: user.email },
      source: { id: 'src_all' },
      post: { url: `${config.apiUrl}/api/billing/tap/webhook` },
      redirect: { url: `${config.apiUrl}/api/billing/tap/return?invoice=${invoice.id}` },
    }),
  });
  const data = await res.json();
  if (!res.ok || !data.transaction?.url) throw bad(data.errors?.[0]?.description || 'Could not start payment');
  await db('invoices').where({ id: invoice.id }).update({ provider: 'tap', provider_ref: data.id });
  return data.transaction.url;
}

/** Never trust the webhook body: re-fetch the charge from Tap and check it. */
export async function confirmTapCharge(chargeId) {
  if (!tapEnabled() || !chargeId) return null;
  const res = await fetch(`${config.tap.apiBase}/charges/${encodeURIComponent(chargeId)}`, {
    headers: { Authorization: `Bearer ${config.tap.secretKey}` },
  });
  const charge = await res.json();
  const invoiceId = +charge?.metadata?.invoice_id;
  if (charge?.status === 'CAPTURED' && invoiceId) {
    const inv = await db('invoices').where({ id: invoiceId }).first();
    if (inv && +inv.amount === +charge.amount) return markInvoicePaid(inv.id, { provider: 'tap', ref: charge.id });
  }
  return null;
}

// ---------------- Lifecycle job ----------------
/** Renewals and lock-outs. Runs every few minutes as the billing.cycle job. */
export async function runBillingCycle() {
  const t = now();
  // 1) periods that ended → issue renewal invoice and move to past_due
  const due = await db('subscriptions').whereIn('status', config.trialDays > 0 ? ['trialing', 'active'] : ['active']).andWhere('current_period_end', '<', t);
  for (const sub of due) {
    const open = await db('invoices').where({ tenant_id: sub.tenant_id, status: 'unpaid', custom: false }).whereNull('credits').first();
    if (!open) await createInvoice({ tenantId: sub.tenant_id, planId: sub.plan_id, interval: sub.billing_interval, periodStart: sub.current_period_end });
    const fresh = await db('subscriptions').where({ id: sub.id }).first();
    if (fresh.current_period_end < t) {
      await db('subscriptions').where({ id: sub.id }).update({ status: 'past_due' });
      // no grace period (GRACE_DAYS=0, the default): the workspace is locked until the renewal is paid
      await db('tenants').where({ id: sub.tenant_id }).whereNot('status', 'suspended').update({ status: config.graceDays > 0 ? 'past_due' : 'suspended' });
    }
  }
  // 2) unpaid invoices past their due date → suspend the workspace
  //    (only when the paid/trial period is also over: picking a new plan mid-period never locks anyone out early)
  // one-off amounts (custom) never lock a workspace; only plan invoices do
  const overdue = await db('invoices').where({ status: 'unpaid', custom: false }).whereNull('credits').andWhere('due_at', '<', t).select('tenant_id');
  const ids = [];
  for (const tid of new Set(overdue.map((o) => o.tenant_id))) {
    const sub = await db('subscriptions').where({ tenant_id: tid }).orderBy('id', 'desc').first();
    if (config.trialDays <= 0 && sub?.status === 'trialing') continue; // preview workspaces have nothing to lock
    if (!sub || !sub.current_period_end || sub.current_period_end < t || sub.status === 'past_due') ids.push(tid);
  }
  if (ids.length) await db('tenants').whereIn('id', ids).whereNot('status', 'suspended').update({ status: 'suspended' });
}

registerJob('billing.cycle', async () => {
  await runBillingCycle();
  return { retryInMs: 5 * 60_000 }; // every 5 minutes, so an expired plan locks promptly
});

export async function ensureBillingJob() {
  const exists = await db('jobs').where({ type: 'billing.cycle' }).whereIn('status', ['pending', 'running']).first();
  if (!exists) await enqueue('billing.cycle', {}, { delayMs: 5000 });
}

export function serializePlan(p) {
  return p && { ...p, price_monthly: +p.price_monthly, price_yearly: +p.price_yearly, limits: j(p.limits, {}), features: j(p.features, {}), is_active: !!p.is_active };
}

export { s };
