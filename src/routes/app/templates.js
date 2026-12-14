import { Router } from 'express';
import { db, j, s, now, insert } from '../../db.js';
import { h, bad, notFound, required } from '../../lib/util.js';
import { getNumber } from '../../services/messaging.js';
import { clientFor } from '../../whatsapp/client.js';
import { TOPICS, itemComponents, searchBuiltin, BUILTIN_LIBRARY } from '../../whatsapp/library.js';

const r = Router();

const serialize = (t) => t && { ...t, components: j(t.components, []) };

/** Ensure Meta-required example values exist for every {{n}} variable. */
function withExamples(components) {
  return components.map((c) => {
    const vars = (c.text?.match(/\{\{\d+\}\}/g) || []).length;
    if (c.type === 'BODY' && vars && !c.example?.body_text) {
      return { ...c, example: { body_text: [Array.from({ length: vars }, (_, i) => c.examples?.[i] || `value${i + 1}`)] } };
    }
    if (c.type === 'HEADER' && c.format === 'TEXT' && vars && !c.example?.header_text) {
      return { ...c, example: { header_text: [c.examples?.[0] || 'value'] } };
    }
    if (c.type === 'BUTTONS') {
      // a website link ending in {{1}} needs a full example link for Meta's review
      return { ...c, buttons: (c.buttons || []).map((b) => (b.type === 'URL' && /\{\{1\}\}/.test(b.url || '') && !b.example ? { ...b, example: [String(b.url).replace('{{1}}', b.sample || 'ABC123')] } : b)).map(({ sample, ...b }) => b) };
    }
    const { examples, ...rest } = c;
    return rest;
  }).map(({ examples, ...c }) => c);
}

r.get('/templates', h(async (req, res) => {
  const q = db('templates').where({ tenant_id: req.tenant.id });
  if (req.query.status) q.where({ status: req.query.status });
  res.json((await q.orderBy('updated_at', 'desc')).map(serialize));
}));


/** Submit a new template to Meta for approval (mock numbers approve instantly). */
async function submitTemplate(tenantId, b) {
  required(b, ['name', 'language', 'category', 'components']);
  const name = cleanName(b.name);
  if (!['MARKETING', 'UTILITY', 'AUTHENTICATION'].includes(b.category)) throw bad('Invalid category');
  const components = withExamples(b.components || []);
  if (!components.some((c) => c.type === 'BODY' && c.text)) throw bad('Body text is required');
  await assertFreeName(tenantId, name, b.language);
  const number = await getNumber(tenantId, b.numberId);
  const result = await clientFor(number).createTemplate({ name, language: b.language, category: b.category, components });
  return saveTemplate(tenantId, number, result, { name, language: b.language, category: b.category, components });
}

function cleanName(raw) {
  const name = String(raw || '').toLowerCase().trim().replace(/[^a-z0-9_]+/g, '_');
  if (!/^[a-z0-9_]{1,512}$/.test(name)) throw bad('Name may use lowercase letters, numbers and underscores');
  return name;
}
async function assertFreeName(tenantId, name, language) {
  if (await db('templates').where({ tenant_id: tenantId, name, language }).first()) throw bad('A template with this name and language already exists');
}
async function saveTemplate(tenantId, number, result, { name, language, category, components }) {
  const id = await insert('templates', {
    tenant_id: tenantId, wa_number_id: number.id, meta_id: result.id, name, language,
    category: result.category || category, status: result.status || 'PENDING', components: s(components),
    created_at: now(), updated_at: now(),
  });
  return serialize(await db('templates').where({ id }).first());
}

// Meta's rules for editing: only APPROVED, REJECTED or PAUSED templates; the name and language never change;
// an approved template keeps its category and can be edited once a day, 10 times in 30 days (Meta enforces this).
const EDITABLE = ['APPROVED', 'REJECTED', 'PAUSED'];
r.put('/templates/:id', h(async (req, res) => {
  const t = await db('templates').where({ id: req.params.id, tenant_id: req.tenant.id }).first();
  if (!t) throw notFound('Template');
  const status = String(t.status || '').toUpperCase();
  if (!EDITABLE.includes(status)) throw bad(`Templates that are ${status.toLowerCase().replace(/_/g, ' ')} can't be edited yet. Meta allows edits to approved, rejected or paused templates.`);
  const b = req.body || {};
  const components = withExamples(b.components || []);
  if (!components.some((c) => c.type === 'BODY' && c.text)) throw bad('Body text is required');
  let category = t.category;
  if (b.category && b.category !== t.category) {
    if (status === 'APPROVED') throw bad("Meta doesn't allow changing the category of an approved template");
    if (!['MARKETING', 'UTILITY', 'AUTHENTICATION'].includes(b.category)) throw bad('Invalid category');
    category = b.category;
  }
  const number = t.wa_number_id ? await db('wa_numbers').where({ id: t.wa_number_id }).first() : null;
  let newStatus = status;
  if (number && t.meta_id) {
    const result = await clientFor(number).editTemplate(t.meta_id, { category: category !== t.category ? category : undefined, components });
    // live templates go back to review (Meta re-approves edited approved/paused templates unless they fail review)
    newStatus = result.status || (number.mode === 'live' ? 'PENDING' : 'APPROVED');
  }
  await db('templates').where({ id: t.id }).update({ components: s(components), category, status: newStatus, rejected_reason: null, updated_at: now() });
  res.json(serialize(await db('templates').where({ id: t.id }).first()));
}));

r.post('/templates', h(async (req, res) => {
  res.status(201).json(await submitTemplate(req.tenant.id, req.body || {}));
}));

// ---------- template library (browse ready-made templates, like Meta's Template Library) ----------
const TOPIC_IDS = new Set(TOPICS.map((t) => t.id));
/** A Meta library entry → the same shape as our built-in items. */
function fromMeta(t) {
  const header = typeof t.header === 'string' ? t.header : t.header?.text || null;
  return {
    name: t.name, language: t.language, category: t.category || 'UTILITY', topic: t.topic || null, usecase: t.usecase || null,
    industry: t.industry || [], header, body: t.body || '', body_params: t.body_params || [], footer: t.footer || null,
    buttons: (t.buttons || []).map((b) => ({ type: b.type, text: b.text, url: b.url, phone_number: b.phone_number })),
  };
}
async function liveNumber(tenantId, numberId) {
  const q = db('wa_numbers').where({ tenant_id: tenantId, mode: 'live' }).whereNotNull('waba_id');
  if (numberId) q.where({ id: numberId });
  return q.first();
}
const withComponents = (item, source) => ({ ...item, source, components: itemComponents(item) });

r.get('/templates/library', h(async (req, res) => {
  const { search, topic, language, industry } = req.query;
  const number = await liveNumber(req.tenant.id);
  let items = null;
  let notice = null;
  if (number) {
    try {
      const metaLang = language === 'ar' ? 'ar' : language === 'en' ? 'en_US' : language || undefined;
      const list = await clientFor(number).templateLibrary({ search: search || undefined, topic: TOPIC_IDS.has(topic) && topic !== 'PROMOTIONS' ? topic : undefined, industry: industry || undefined, language: metaLang });
      items = (list || []).map(fromMeta).map((x) => withComponents(x, 'meta'));
    } catch (e) {
      notice = 'Meta\'s template library could not be reached, so ready-made templates are shown instead.';
    }
  }
  const builtin = searchBuiltin({ search, topic, language }).map((x) => withComponents(x, 'builtin'));
  res.json({ source: items ? 'meta' : 'builtin', notice, topics: TOPICS, items: items ? [...items, ...builtin.filter((b) => b.category === 'MARKETING')] : builtin });
}));

/** Use a library template: { source: 'meta'|'builtin', libraryName, language, name, numberId, buttonInputs: [{ url, phone_number }] } */
r.post('/templates/library/use', h(async (req, res) => {
  const b = req.body || {};
  if (!b.libraryName) throw bad('Choose a template from the library');
  const inputs = Array.isArray(b.buttonInputs) ? b.buttonInputs : [];
  if (b.source === 'meta') {
    const number = (await liveNumber(req.tenant.id, b.numberId)) || (await liveNumber(req.tenant.id));
    if (!number) throw bad('Connect a live WhatsApp number to use Meta\'s template library');
    const client = clientFor(number);
    const found = (await client.templateLibrary({ name: b.libraryName })) || [];
    const item = fromMeta(found.find((x) => x.name === b.libraryName && (!b.language || x.language === b.language)) || found[0] || {});
    if (!item.body) throw bad('That template is no longer in Meta\'s library');
    const name = cleanName(b.name || item.name);
    await assertFreeName(req.tenant.id, name, item.language);
    const buttonInputs = item.buttons.map((btn, i) => {
      const inp = inputs[i] || {};
      if (btn.type === 'URL') {
        const url = String(inp.url || '').trim();
        if (!/^https?:\/\/\S+$/.test(url)) throw bad(`Enter the website link for the "${btn.text}" button`);
        const dynamic = url.includes('{{1}}');
        return { type: 'URL', url: { base_url: url, ...(dynamic ? { url_suffix_example: url.replace('{{1}}', 'ABC123') } : {}) } };
      }
      if (btn.type === 'PHONE_NUMBER') {
        const phone = String(inp.phone_number || '').replace(/[^\d+]/g, '');
        if (!/^\+?\d{8,15}$/.test(phone)) throw bad(`Enter the phone number for the "${btn.text}" button`);
        return { type: 'PHONE_NUMBER', phone_number: phone };
      }
      return { type: btn.type };
    });
    const result = await client.createFromLibrary({ name, language: item.language, libraryName: item.name, buttonInputs });
    const saved = await saveTemplate(req.tenant.id, number, result, { name, language: item.language, category: 'UTILITY', components: itemComponents(item, inputs) });
    return res.status(201).json(saved);
  }
  const item = BUILTIN_LIBRARY.find((x) => x.name === b.libraryName);
  if (!item) throw bad('Template not found in the library');
  item.buttons?.forEach((btn, i) => {
    const inp = inputs[i] || {};
    if (btn.type === 'URL' && !/^https?:\/\/\S+$/.test(String(inp.url || '').trim())) throw bad(`Enter the website link for the "${btn.text}" button`);
    if (btn.type === 'PHONE_NUMBER' && !/^\+?\d{8,15}$/.test(String(inp.phone_number || '').replace(/[^\d+]/g, ''))) throw bad(`Enter the phone number for the "${btn.text}" button`);
  });
  const clean = inputs.map((x) => ({ url: x?.url ? String(x.url).trim() : undefined, phone_number: x?.phone_number ? String(x.phone_number).replace(/[^\d+]/g, '') : undefined }));
  res.status(201).json(await submitTemplate(req.tenant.id, {
    name: b.name || item.name, language: item.language, category: item.category, numberId: b.numberId, components: itemComponents(item, clean),
  }));
}));

/** Pull every template (and its latest approval status) from Meta for all connected WABAs. */
r.post('/templates/sync', h(async (req, res) => {
  const numbers = await db('wa_numbers').where({ tenant_id: req.tenant.id, mode: 'live' });
  const seen = new Set();
  let synced = 0;
  for (const n of numbers) {
    if (!n.waba_id || seen.has(n.waba_id)) continue;
    seen.add(n.waba_id);
    for (const t of await clientFor(n).listTemplates()) {
      const row = {
        tenant_id: req.tenant.id, wa_number_id: n.id, meta_id: t.id, name: t.name, language: t.language, category: t.category,
        status: t.status, components: s(t.components || []), rejected_reason: t.rejected_reason && t.rejected_reason !== 'NONE' ? t.rejected_reason : null, updated_at: now(),
      };
      const existing = await db('templates').where({ tenant_id: req.tenant.id, name: t.name, language: t.language }).first();
      if (existing) await db('templates').where({ id: existing.id }).update(row);
      else await insert('templates', { ...row, created_at: now() });
      synced++;
    }
  }
  res.json({ synced, wabas: seen.size });
}));

r.delete('/templates/:id', h(async (req, res) => {
  const t = await db('templates').where({ id: req.params.id, tenant_id: req.tenant.id }).first();
  if (!t) throw notFound('Template');
  const number = t.wa_number_id ? await db('wa_numbers').where({ id: t.wa_number_id }).first() : null;
  if (number && req.query.local !== '1') await clientFor(number).deleteTemplate(t.name);
  await db('templates').where({ id: t.id }).del();
  res.json({ ok: true });
}));

r.get('/templates/:id', h(async (req, res) => {
  const t = await db('templates').where({ id: req.params.id, tenant_id: req.tenant.id }).first();
  if (!t) throw notFound('Template');
  res.json(serialize(t));
}));

export default r;
