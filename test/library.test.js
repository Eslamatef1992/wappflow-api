// Template library: browse ready-made templates (built-in, or Meta's library on live numbers) and use one.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const dbFile = path.join(os.tmpdir(), `wf-lib-${Date.now()}.sqlite`);
let server; let base; let owner; let db; let util; let tenantId;

before(async () => {
  Object.assign(process.env, { DB_FILE: dbFile, DB_CLIENT: '' });
  execFileSync('node', ['src/scripts/seed.js', '--demo'], { env: process.env, cwd: path.resolve(import.meta.dirname, '..') });
  const { createApp } = await import('../src/app.js');
  ({ db } = await import('../src/db.js'));
  util = await import('../src/lib/util.js');
  server = createApp().listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
  owner = (await (await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'owner@demo.local', password: 'demo12345' }) })).json()).token;
  tenantId = (await call('GET', '/api/auth/me')).data.tenant.id;
  // the demo workspace is in preview; make it paid so it can create templates
  await db('tenants').where({ id: tenantId }).update({ status: 'active' });
});
after(async () => { server.close(); await db.destroy(); fs.rmSync(dbFile, { force: true }); });

async function call(method, url, body) {
  const res = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner}` }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, data: await res.json().catch(() => null) };
}

test('without a live number the built-in library is shown, with search, topic and language filters', async () => {
  const all = (await call('GET', '/api/app/templates/library')).data;
  assert.equal(all.source, 'builtin');
  assert.ok(all.items.length >= 30);
  assert.ok(all.topics.find((t) => t.id === 'SHIPPING'));
  const item = all.items.find((x) => x.name === 'order_confirmation');
  assert.equal(item.components.find((c) => c.type === 'BODY').example.body_text[0].length, 2);
  const ar = (await call('GET', '/api/app/templates/library?language=ar&topic=SHIPPING')).data.items;
  assert.ok(ar.length >= 3 && ar.every((x) => x.language === 'ar' && x.topic === 'SHIPPING'));
  assert.deepEqual((await call('GET', '/api/app/templates/library?search=refund')).data.items.map((x) => x.name), ['order_cancelled']);
});

test('using a built-in template submits it with the business\'s own link', async () => {
  assert.equal((await call('POST', '/api/app/templates/library/use', { source: 'builtin', libraryName: 'order_confirmation' })).status, 400, 'needs the button link');
  const r = await call('POST', '/api/app/templates/library/use', { source: 'builtin', libraryName: 'order_confirmation', name: 'my_order_ok', buttonInputs: [{ url: 'https://shop.kw/orders/{{1}}' }] });
  assert.equal(r.status, 201);
  assert.equal(r.data.name, 'my_order_ok');
  assert.equal(r.data.status, 'APPROVED'); // demo numbers approve right away
  const btn = r.data.components.find((c) => c.type === 'BUTTONS').buttons[0];
  assert.equal(btn.url, 'https://shop.kw/orders/{{1}}');
  assert.deepEqual(btn.example, ['https://shop.kw/orders/ABC123']);
  assert.equal((await call('POST', '/api/app/templates/library/use', { source: 'builtin', libraryName: 'order_confirmation', name: 'my_order_ok', buttonInputs: [{ url: 'https://shop.kw' }] })).status, 400, 'name taken');
  assert.equal((await call('POST', '/api/app/templates/library/use', { source: 'builtin', libraryName: 'appointment_reminder_ar' })).data.language, 'ar');
});

test('with a live number, Meta\'s library is browsed and templates are created from it', async () => {
  await db('wa_numbers').insert({ tenant_id: tenantId, mode: 'live', phone_number_id: 'P1', waba_id: 'W1', display_phone: '+965 9999 0000', access_token_enc: util.encrypt('tok'), status: 'connected', created_at: Date.now() }).catch(async (e) => {
    const cols = Object.keys(await db('wa_numbers').columnInfo());
    const row = { tenant_id: tenantId, mode: 'live', phone_number_id: 'P1', waba_id: 'W1', access_token_enc: util.encrypt('tok'), created_at: Date.now() };
    if (cols.includes('display_phone')) row.display_phone = '+965 9999 0000';
    await db('wa_numbers').insert(row);
  });
  const real = globalThis.fetch;
  const posts = [];
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (!u.includes('graph.facebook.com')) return real(url, opts);
    const json = (d) => new Response(JSON.stringify(d), { status: 200, headers: { 'Content-Type': 'application/json' } });
    if (u.includes('/message_template_library')) {
      return json({ data: [{ id: '1', name: 'delivery_update_1', language: 'en_US', category: 'UTILITY', topic: 'ORDER_MANAGEMENT', usecase: 'DELIVERY_UPDATE', industry: ['E_COMMERCE'],
        body: 'Good news! Your order #{{1}} is out for delivery.', body_params: ['12345'], buttons: [{ type: 'URL', text: 'Track order', url: 'https://www.example.com/' }] }] });
    }
    if (u.includes('/W1/message_templates') && opts.method === 'POST') { posts.push(JSON.parse(opts.body)); return json({ id: 'META9', status: 'APPROVED', category: 'UTILITY' }); }
    return json({});
  };
  try {
    const lib = (await call('GET', '/api/app/templates/library?language=en')).data;
    assert.equal(lib.source, 'meta');
    assert.equal(lib.items[0].name, 'delivery_update_1');
    assert.ok(lib.items.some((x) => x.source === 'builtin' && x.category === 'MARKETING'), 'marketing ideas are still offered');
    assert.equal((await call('POST', '/api/app/templates/library/use', { source: 'meta', libraryName: 'delivery_update_1' })).status, 400, 'needs the link');
    const r = await call('POST', '/api/app/templates/library/use', { source: 'meta', libraryName: 'delivery_update_1', name: 'delivery_update', buttonInputs: [{ url: 'https://shop.kw/track/{{1}}' }] });
    assert.equal(r.status, 201);
    assert.equal(r.data.status, 'APPROVED');
    assert.equal(r.data.meta_id, 'META9');
    assert.equal(posts[0].library_template_name, 'delivery_update_1');
    assert.equal(posts[0].category, 'UTILITY');
    assert.deepEqual(JSON.parse(posts[0].library_template_button_inputs), [{ type: 'URL', url: { base_url: 'https://shop.kw/track/{{1}}', url_suffix_example: 'https://shop.kw/track/ABC123' } }]);
  } finally {
    globalThis.fetch = real;
  }
});
