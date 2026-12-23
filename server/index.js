import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import express from 'express';
import { Server } from 'socket.io';
import { openDb, parseBarbers } from './db.js';
import { notify } from './notify.js';
import { createQueue, QueueError } from './queue.js';

const {
  NODE_ENV, TZ, BARBERS, DB_PATH, PORT = 3000,
  WHATSAPP_COUNTRY_CODE: countryCode, WHATSAPP_NATIONAL_DIGITS: nationalDigits,
} = process.env;
// A hosted server must not run on the public demo PINs or on the host's time zone.
if (NODE_ENV === 'production' && !(BARBERS && TZ)) {
  console.error('Set BARBERS and TZ before running in production (see .env.example).');
  process.exit(1);
}
if (TZ) process.env.TZ = TZ; // makes a value loaded from .env take effect

const db = openDb(DB_PATH || new URL('./salon.db', import.meta.url).pathname,
  BARBERS ? parseBarbers(BARBERS) : null);
const app = express();
const server = createServer(app);
const io = new Server(server);
// Sockets only carry "something changed"; clients re-fetch what they may see.
const queue = createQueue(db, {
  notify, countryCode, nationalDigits: Number(nationalDigits) || 10,
  onChange: (id) => io.to(`barber:${id}`).emit('changed'),
});
io.on('connection', (socket) => socket.on('watch', (id) => socket.join(`barber:${Number(id)}`)));

app.use(express.json());
app.use(express.static(new URL('../client/dist', import.meta.url).pathname));
app.get('/barber', (req, res) => res.sendFile(new URL('../client/dist/index.html', import.meta.url).pathname));

app.get('/api/options', (req, res) => res.json({
  barbers: db.prepare('SELECT id, name FROM barbers WHERE active').all()
    .map((b) => ({ ...b, waiting: queue.list(b.id).filter((t) => t.status !== 'serving').length })),
  services: db.prepare('SELECT id, name, minutes FROM services').all(),
}));

// Customer
app.post('/api/tokens', (req, res) => {
  const { barberId, serviceId, name, phone } = req.body ?? {};
  res.status(201).json(queue.join({ barberId: Number(barberId), serviceId: Number(serviceId), name, phone }));
});
app.get('/api/tokens/:secret', (req, res) => res.json(queue.view(req.params.secret)));
app.post('/api/tokens/:secret/arrive', (req, res) => { queue.arrive(req.params.secret); res.sendStatus(204); });
app.delete('/api/tokens/:secret', (req, res) => { queue.cancel(req.params.secret); res.sendStatus(204); });

// Barber. Sessions live in memory: a restart means logging in again.
const sessions = new Map();
const failures = new Map(); // barberId -> { count, until }

app.post('/api/barber/login', (req, res) => {
  const id = Number(req.body?.barberId);
  const f = failures.get(id) ?? { count: 0, until: 0 };
  if (f.until > Date.now()) throw new QueueError('Too many attempts, wait a minute', 429);
  const found = db.prepare('SELECT id, name FROM barbers WHERE id = ? AND pin = ? AND active').get(id, String(req.body?.pin));
  if (!found) {
    f.count += 1;
    if (f.count >= 5) Object.assign(f, { count: 0, until: Date.now() + 60_000 });
    failures.set(id, f);
    throw new QueueError('Wrong PIN', 401);
  }
  failures.delete(id);
  const session = randomUUID();
  sessions.set(session, id);
  res.json({ session, barber: found });
});

const barber = express.Router();
barber.use((req, res, next) => {
  req.barberId = sessions.get(req.get('authorization')?.replace('Bearer ', ''));
  if (!req.barberId) throw new QueueError('Please log in', 401);
  next();
});
barber.get('/queue', (req, res) => res.json({
  breakUntil: db.prepare('SELECT break_until FROM barbers WHERE id = ?').get(req.barberId).break_until,
  tokens: queue.list(req.barberId).map(({ secret, leave_notified, ...t }) =>
    ({ ...t, dial: t.phone && (countryCode ? `+${t.phone}` : t.phone) })),
}));
barber.post('/walkins', (req, res) => {
  const { serviceId, name, phone } = req.body ?? {};
  queue.join({ barberId: req.barberId, serviceId: Number(serviceId), name, phone, walkIn: true });
  res.sendStatus(201);
});
barber.post('/tokens/:id/:action', (req, res) => {
  queue.act(req.barberId, Number(req.params.id), req.params.action);
  res.sendStatus(204);
});
barber.post('/break', (req, res) => {
  queue.setBreak(req.barberId, Number(req.body?.minutes));
  res.sendStatus(204);
});
app.use('/api/barber', barber);

app.use((err, req, res, next) => {
  const status = err.status ?? 500;
  if (status === 500) console.error(err);
  res.status(status).json({ error: status === 500 ? 'Something went wrong' : err.message });
});

queue.tick();
setInterval(queue.tick, 10_000);
server.listen(PORT, () =>
  console.log(`Listening on http://localhost:${PORT}. Salon time: ${new Date().toString()}`));
