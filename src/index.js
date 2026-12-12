import http from 'node:http';
import { Server } from 'socket.io';
import { config } from './config.js';
import { db } from './db.js';
import { createApp } from './app.js';
import { setIO } from './lib/events.js';
import { verifyToken } from './lib/auth.js';
import { startWorker } from './lib/jobs.js';
import { ensureBillingJob } from './services/billing.js';
// register job handlers
import './whatsapp/inbound.js';
import './services/campaigns.js';
import './services/flows.js';

// Never sit "online" without listening: a failure while starting ends the process so PM2 starts it again.
let listening = false;
process.on('unhandledRejection', (e) => {
  console.error('[startup] unhandled rejection', e?.message || e);
  if (!listening) process.exit(1);
});

/** After a reboot MySQL can come up after this app: wait for it (up to 5 minutes) instead of failing. */
async function waitForDatabase() {
  for (let attempt = 1; ; attempt++) {
    try {
      await db.raw('select 1');
      if (attempt > 1) console.log(`[startup] database is up (attempt ${attempt})`);
      return;
    } catch (e) {
      if (attempt >= 100) { console.error('[startup] database still unreachable, giving up:', e.message); process.exit(1); }
      if (attempt === 1 || attempt % 10 === 0) console.warn(`[startup] waiting for the database: ${e.message}`);
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
}

await waitForDatabase();
await db.migrate.latest({ directory: new URL('./migrations', import.meta.url).pathname, loadExtensions: ['.js'] });

const app = createApp();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: config.env === 'production' ? config.appUrl : true } });

io.use(async (socket, next) => {
  try {
    const payload = verifyToken(socket.handshake.auth?.token);
    const user = await db('users').where({ id: payload.sub, is_active: true }).first();
    if (!user) return next(new Error('unauthorized'));
    socket.data.user = user;
    next();
  } catch { next(new Error('unauthorized')); }
});
io.on('connection', (socket) => {
  const u = socket.data.user;
  if (u.tenant_id) socket.join(`tenant:${u.tenant_id}`);
  if (u.role === 'superadmin') socket.join('superadmin');
  socket.join(`user:${u.id}`);
});
setIO(io);

if (process.env.WORKER !== 'false') {
  startWorker();
  await ensureBillingJob();
}

server.listen(config.port, () => {
  listening = true;
  console.log(`[${config.brand}] API on :${config.port}  ·  webhook ${config.apiUrl}/webhooks/whatsapp`);
});

const shutdown = async () => { server.close(); await db.destroy(); process.exit(0); };
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
