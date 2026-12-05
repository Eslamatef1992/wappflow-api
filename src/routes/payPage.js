// Public payment link for a platform invoice (/pay/<token>): the workspace owner pays by card or PayPal
// without signing in. The admin sends this link from the super admin panel (email or WhatsApp).
import express, { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { db } from '../db.js';
import { config } from '../config.js';
import { esc, amount, page } from './invoicePage.js';
import { createPaypalOrder, capturePaypalOrder, paypalAmount, paypalEnabled } from '../services/paypal.js';

const r = Router();
const limit = rateLimit({ windowMs: 60_000, limit: 60 });

const T = {
  en: {
    title: 'Payment request', for: 'For', invoice: 'Invoice', due: 'Due', total: 'Amount to pay', other: 'العربية',
    card: 'Pay with Visa / Mastercard', paypal: 'Pay with PayPal', paid: 'Paid', unpaid: 'Unpaid', void: 'Canceled',
    charged: (v) => `Charged as ${v} by PayPal.`, secure: 'You complete the payment securely on PayPal.',
    success: 'Payment received. Thank you!', pending: 'We are confirming your payment with PayPal. This usually takes a few seconds.',
    check: 'Check payment', canceled: 'The payment was canceled. You can try again.', paidNote: 'This invoice is paid. Thank you!',
    voidNote: 'This invoice was canceled. Contact us if you need a new payment link.', noMethods: 'Online payment is not available right now. Please contact us to pay.',
    notFound: 'This payment link is not valid.', open: 'Open your dashboard', plan: (p, i) => `${p} plan (${i === 'yearly' ? 'yearly' : 'monthly'})`,
  },
  ar: {
    title: 'طلب دفع', for: 'مقابل', invoice: 'فاتورة', due: 'تاريخ الاستحقاق', total: 'المبلغ المطلوب', other: 'English',
    card: 'ادفع بفيزا / ماستركارد', paypal: 'ادفع عبر PayPal', paid: 'مدفوعة', unpaid: 'غير مدفوعة', void: 'ملغاة',
    charged: (v) => `يُخصم ${v} عبر PayPal.`, secure: 'تُكمل الدفع بأمان عبر PayPal.',
    success: 'تم استلام الدفع. شكراً لك!', pending: 'نؤكد دفعتك مع PayPal. يستغرق ذلك عادةً بضع ثوانٍ.',
    check: 'تحقق من الدفع', canceled: 'تم إلغاء الدفع. يمكنك المحاولة مرة أخرى.', paidNote: 'هذه الفاتورة مدفوعة. شكراً لك!',
    voidNote: 'تم إلغاء هذه الفاتورة. تواصل معنا إذا احتجت رابط دفع جديد.', noMethods: 'الدفع الإلكتروني غير متاح حالياً. يرجى التواصل معنا للدفع.',
    notFound: 'رابط الدفع غير صالح.', open: 'افتح لوحة التحكم', plan: (p, i) => `باقة ${p} (${i === 'yearly' ? 'سنوية' : 'شهرية'})`,
  },
};
const langOf = (req) => (req.query.lang === 'ar' || req.query.lang === 'en' ? req.query.lang : (/^ar\b/i.test(String(req.headers['accept-language'] || '')) ? 'ar' : 'en'));
const methods = () => ({ card: config.paymentMethods.includes('card') && paypalEnabled(), paypal: config.paymentMethods.includes('paypal') && paypalEnabled() });
const findByToken = (token) => (/^[\w-]{16,64}$/.test(token || '') ? db('invoices').where({ pay_token: token }).first() : null);

async function render(req, res, { error } = {}) {
  const lang = langOf(req);
  const t = T[lang];
  res.set('Cache-Control', 'no-store').set('X-Robots-Tag', 'noindex').type('html');
  const inv = await findByToken(req.params.token);
  if (!inv) return res.status(404).send(page(lang, t.notFound, `<div class="sheet"><p class="empty">${t.notFound}</p></div>`));
  const tenant = await db('tenants').where({ id: inv.tenant_id }).first();
  const plan = inv.plan_id ? await db('plans').where({ id: inv.plan_id }).first() : null;
  const sub = await db('subscriptions').where({ tenant_id: inv.tenant_id }).orderBy('id', 'desc').first();
  const status = ['paid', 'unpaid', 'void'].includes(inv.status) ? inv.status : 'unpaid';
  const fmtDate = (d) => new Intl.DateTimeFormat(lang === 'ar' ? 'ar-KW-u-nu-latn' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(+d));
  const forText = plan ? t.plan(plan.name, sub?.billing_interval) : inv.notes || '';
  const m = methods();
  const pay = paypalAmount(inv);
  const q = req.query.payment;
  const banner = (cls, text) => `<p class="note ${cls}">${text}</p>`;
  let msg = '';
  if (error) msg = banner('bad', esc(error));
  else if (status === 'paid') msg = banner('ok', q === 'success' ? t.success : t.paidNote);
  else if (status === 'void') msg = banner('bad', t.voidNote);
  else if (q === 'pending') msg = banner('warn', t.pending);
  else if (q === 'canceled') msg = banner('warn', t.canceled);
  const other = lang === 'ar' ? 'en' : 'ar';
  const action = `/pay/${esc(inv.pay_token)}`;
  const buttons = status !== 'unpaid' ? '' : (!m.card && !m.paypal) ? `<p class="notes">${t.noMethods}</p>` : `
  <div class="actions">
    ${m.card ? `<form method="post" action="${action}/checkout?lang=${lang}" style="flex:1 1 220px;display:flex"><input type="hidden" name="method" value="card"><button class="btn primary" style="flex:1">${t.card}</button></form>` : ''}
    ${m.paypal ? `<form method="post" action="${action}/checkout?lang=${lang}" style="flex:1 1 220px;display:flex"><input type="hidden" name="method" value="paypal"><button class="btn" style="flex:1;background:#ffc439;border-color:#ffc439">${t.paypal}</button></form>` : ''}
    ${q === 'pending' && inv.provider === 'paypal' ? `<form method="post" action="${action}/check?lang=${lang}" style="display:flex"><button class="btn">${t.check}</button></form>` : ''}
  </div>
  <p class="notes" style="padding-top:0">${pay.converted ? `${t.charged(`<bdi dir="ltr">${pay.value} ${pay.currency}</bdi>`)} ` : ''}${t.secure}</p>`;
  const body = `
<style>.note{margin:0 28px 18px;padding:12px 14px;border-radius:8px;font-weight:500}.note.ok{background:var(--green-wash);color:var(--green)}.note.warn{background:var(--amber-wash);color:var(--amber)}.note.bad{background:var(--red-wash);color:var(--red)}@media (max-width:480px){.note{margin-inline:18px}}</style>
<div class="bar"><a href="?lang=${other}" lang="${other}">${t.other}</a></div>
<article class="sheet">
  <header class="head">
    <div><h1 class="biz">${t.title}</h1><div class="num"><span style="font-family:inherit">${esc(config.brand)} · ${t.invoice}</span> <bdi>${esc(inv.number)}</bdi></div></div>
    <span class="stamp ${status}">${t[status]}</span>
  </header>
  <dl class="meta">
    <div><dt>${lang === 'ar' ? 'مساحة العمل' : 'Workspace'}</dt><dd>${esc(tenant?.name || '')}</dd></div>
    ${forText ? `<div><dt>${t.for}</dt><dd>${esc(forText)}</dd></div>` : ''}
    ${inv.due_at && status === 'unpaid' ? `<div><dt>${t.due}</dt><dd>${fmtDate(inv.due_at)}</dd></div>` : ''}
  </dl>
  <div class="total"><span>${t.total}</span><strong dir="ltr">${amount(inv.amount, inv.currency)}</strong></div>
  ${msg}
  ${buttons}
  ${status === 'paid' ? `<div class="actions"><a class="btn primary" href="${esc(config.appUrl)}/app${lang === 'ar' ? '?lang=ar' : ''}">${t.open}</a></div>` : ''}
</article>
<p class="foot">${esc(config.brand)}</p>`;
  res.send(page(lang, `${t.title} ${inv.number} · ${config.brand}`, body));
}

r.get('/pay/:token', limit, (req, res, next) => render(req, res).catch(next));

r.post('/pay/:token/checkout', limit, express.urlencoded({ extended: false }), async (req, res, next) => {
  try {
    const inv = await findByToken(req.params.token);
    if (!inv || inv.status !== 'unpaid') return render(req, res);
    const method = req.body?.method === 'paypal' ? 'paypal' : 'card';
    if (!methods()[method]) return render(req, res, { error: T[langOf(req)].noMethods });
    const tenant = await db('tenants').where({ id: inv.tenant_id }).first();
    try {
      const { url } = await createPaypalOrder(inv, tenant, { card: method === 'card', fromLink: true });
      return res.redirect(303, url);
    } catch (e) {
      return render(req, res, { error: e.message });
    }
  } catch (e) { next(e); }
});

/** "I already paid": re-check the PayPal order if the customer came back before it was confirmed. */
r.post('/pay/:token/check', limit, async (req, res, next) => {
  try {
    const inv = await findByToken(req.params.token);
    if (!inv) return render(req, res);
    let paid = inv.status === 'paid';
    if (!paid && inv.provider === 'paypal' && inv.provider_ref) {
      try { paid = !!(await capturePaypalOrder(inv.provider_ref)); } catch (e) { console.error('[paypal] check', e.message); }
    }
    res.redirect(303, `/pay/${inv.pay_token}?lang=${langOf(req)}&payment=${paid ? 'success' : 'pending'}`);
  } catch (e) { next(e); }
});

export default r;
