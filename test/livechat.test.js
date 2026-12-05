// Website live chat: a visitor writes from the site, the platform admin replies from the dashboard.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const dbFile = path.join(os.tmpdir(), `wf-chat-${Date.now()}.sqlite`);
let server; let base; let admin; let owner; let db;

before(async () => {
  Object.assign(process.env, { DB_FILE: dbFile, DB_CLIENT: '' });
  execFileSync('node', ['src/scripts/seed.js', '--demo'], { env: process.env, cwd: path.resolve(import.meta.dirname, '..') });
  const { createApp } = await import('../src/app.js');
  ({ db } = await import('../src/db.js'));
  server = createApp().listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
  const login = async (email, password) => (await (await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) })).json()).token;
  admin = await login('admin@wappflow.local', 'admin12345');
  owner = await login('owner@demo.local', 'demo12345');
});
after(async () => { server.close(); await db.destroy(); fs.rmSync(dbFile, { force: true }); });

async function call(method, url, body, token) {
  const res = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, data: await res.json().catch(() => null) };
}

test('a visitor starts a chat, the admin sees it unread and replies, the visitor gets the reply', async () => {
  assert.equal((await call('POST', '/api/chat/start', { name: '', message: 'hi' })).status, 400);
  assert.equal((await call('POST', '/api/chat/start', { name: 'Ali', message: '  ' })).status, 400);
  assert.equal((await call('POST', '/api/chat/start', { name: 'Bot', message: 'buy', website: 'x' })).status, 400, 'honeypot');
  const s = await call('POST', '/api/chat/start', { name: 'Ali Store', contact: '+96550001111', message: 'How much is the Growth plan?', lang: 'ar', page: '/#pricing' });
  assert.equal(s.status, 201);
  const token = s.data.token;
  assert.equal(s.data.messages.length, 1);

  assert.equal((await call('GET', '/api/admin/chats', null, owner)).status, 403, 'only the platform admin');
  const list = (await call('GET', '/api/admin/chats', null, admin)).data;
  assert.equal(list.unread, 1);
  const chat = list.data[0];
  assert.equal(chat.name, 'Ali Store');
  assert.equal(chat.lang, 'ar');
  assert.equal(chat.last.body, 'How much is the Growth plan?');

  const open = (await call('GET', `/api/admin/chats/${chat.id}`, null, admin)).data;
  assert.equal(open.messages.length, 1);
  assert.equal((await call('GET', '/api/admin/chats', null, admin)).data.unread, 0, 'opening marks it read');

  const reply = await call('POST', `/api/admin/chats/${chat.id}/messages`, { body: 'Hi Ali! Growth is 35 KWD a month.' }, admin);
  assert.equal(reply.status, 201);
  const poll = (await call('GET', `/api/chat/${token}?after=${s.data.messages[0].id}`)).data;
  assert.deepEqual(poll.messages.map((m) => [m.sender, m.body]), [['admin', 'Hi Ali! Growth is 35 KWD a month.']]);

  await call('POST', `/api/chat/${token}/messages`, { body: 'Thanks!' });
  assert.equal((await call('GET', '/api/admin/chats', null, admin)).data.data[0].unread, 1);
  await call('POST', `/api/admin/chats/${chat.id}/status`, { status: 'closed' }, admin);
  assert.equal((await call('GET', '/api/admin/chats?status=open', null, admin)).data.data.length, 0);
  await call('POST', `/api/chat/${token}/messages`, { body: 'One more question' });
  assert.equal((await call('GET', '/api/admin/chats?status=open', null, admin)).data.data.length, 1, 'a new visitor message reopens it');
  assert.equal((await call('GET', '/api/chat/not-a-valid-token-xxxxxxxx')).status, 404);
});
