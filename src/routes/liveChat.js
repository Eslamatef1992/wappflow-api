// Website live chat ("Talk to sales"). Public endpoints for the visitor's chat box; the admin side is in admin.js.
// Visitors poll for replies every few seconds; the admin dashboard gets new messages over Socket.IO.
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { randomBytes } from 'node:crypto';
import { db, insert, now } from '../db.js';
import { h, bad, notFound } from '../lib/util.js';
import { emitAdmin } from '../lib/events.js';
import { config } from '../config.js';
import { mailEnabled, sendEmail } from '../services/email.js';

const r = Router();
const MAX = 2000;
const clean = (v, n) => String(v ?? '').replace(/\s+$/g, '').trim().slice(0, n);

export const messageOut = (m) => ({ id: m.id, sender: m.sender, body: m.body, created_at: +m.created_at });
const chatOut = (c) => ({ status: c.status, name: c.name });

async function chatByToken(token) {
  const c = /^[\w-]{20,64}$/.test(token || '') && await db('support_chats').where({ token }).first();
  if (!c) throw notFound('Chat');
  return c;
}

/** Tell the platform admins by email that a visitor started a chat (best effort, never blocks the visitor). */
async function notifyAdmins(chat, body) {
  if (!mailEnabled()) return;
  const admins = await db('users').where({ role: 'superadmin', is_active: true }).select('email');
  const link = `${config.appUrl}/admin/chat?id=${chat.id}`;
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  for (const a of admins) {
    sendEmail({
      to: a.email,
      subject: `New website chat from ${chat.name}`,
      html: `<p style="font-family:Arial,sans-serif;font-size:15px"><b>${esc(chat.name)}</b>${chat.contact ? ` (${esc(chat.contact)})` : ''} wrote on the website:</p><blockquote style="font-family:Arial,sans-serif;font-size:15px;border-left:3px solid #0f8a4f;margin:0;padding:4px 12px;white-space:pre-wrap">${esc(body)}</blockquote><p><a href="${esc(link)}" style="font-family:Arial,sans-serif">Reply from the dashboard</a></p>`,
      text: `${chat.name}${chat.contact ? ` (${chat.contact})` : ''} wrote on the website:\n\n${body}\n\nReply: ${link}`,
    }).catch((e) => console.warn('[chat] email', e.message));
  }
}

const startLimit = rateLimit({ windowMs: 60 * 60_000, limit: 10 });
const sendLimit = rateLimit({ windowMs: 60_000, limit: 30 });
const pollLimit = rateLimit({ windowMs: 60_000, limit: 120 });

/** { name, contact, message, page, lang } → { token, chat, messages } */
r.post('/api/chat/start', startLimit, h(async (req, res) => {
  const b = req.body || {};
  if (b.website) throw bad('Something went wrong'); // honeypot for bots
  const name = clean(b.name, 120);
  const body = clean(b.message, MAX);
  if (!name) throw bad('Enter your name');
  if (!body) throw bad('Write a message');
  const contact = clean(b.contact, 160) || null;
  const t = now();
  const token = randomBytes(24).toString('base64url');
  const id = await insert('support_chats', {
    token, name, contact, lang: b.lang === 'ar' ? 'ar' : 'en', page: clean(b.page, 300) || null,
    status: 'open', unread_admin: 1, last_message_at: t, created_at: t,
  });
  const mid = await insert('support_messages', { chat_id: id, sender: 'visitor', body, created_at: t });
  const chat = await db('support_chats').where({ id }).first();
  emitAdmin('chat.message', { chatId: id, message: messageOut({ id: mid, sender: 'visitor', body, created_at: t }), newChat: true });
  notifyAdmins(chat, body);
  res.status(201).json({ token, chat: chatOut(chat), messages: (await db('support_messages').where({ chat_id: id }).orderBy('id')).map(messageOut) });
}));

/** Messages after ?after=<id> (all when missing). */
r.get('/api/chat/:token', pollLimit, h(async (req, res) => {
  const c = await chatByToken(req.params.token);
  const q = db('support_messages').where({ chat_id: c.id }).orderBy('id');
  if (+req.query.after) q.where('id', '>', +req.query.after);
  await db('support_chats').where({ id: c.id }).update({ visitor_seen_at: now() });
  res.json({ chat: chatOut(c), messages: (await q.limit(200)).map(messageOut) });
}));

r.post('/api/chat/:token/messages', sendLimit, h(async (req, res) => {
  const c = await chatByToken(req.params.token);
  const body = clean(req.body?.body, MAX);
  if (!body) throw bad('Write a message');
  const t = now();
  const id = await insert('support_messages', { chat_id: c.id, sender: 'visitor', body, created_at: t });
  await db('support_chats').where({ id: c.id }).update({ status: 'open', last_message_at: t, unread_admin: db.raw('unread_admin + 1') });
  const message = messageOut({ id, sender: 'visitor', body, created_at: t });
  emitAdmin('chat.message', { chatId: c.id, message });
  res.status(201).json(message);
}));

export default r;
