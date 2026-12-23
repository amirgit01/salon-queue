import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import express from 'express';
import { Server } from 'socket.io';
import { openDb } from './db.js';
import { fail } from './errors.js';
import { notify } from './notify.js';
import { matches } from './passwords.js';
import { createQueue } from './queue.js';
import { createSalons } from './salons.js';

const { NODE_ENV, PLATFORM_PASSWORD, DB_PATH, NATIONAL_DIGITS, PORT = 3000 } = process.env;
const production = NODE_ENV === 'production';
if (production && !(PLATFORM_PASSWORD?.length >= 12)) {
  console.error('Set PLATFORM_PASSWORD (at least 12 characters) before running in production.');
  process.exit(1);
}

const db = openDb(DB_PATH || new URL('./salon.db', import.meta.url).pathname);
const app = express();
const server = createServer(app);
const io = new Server(server);
// Sockets only carry "something changed"; clients re-fetch what they may see.
const changed = (id) => io.to(`barber:${id}`).emit('changed');
const queue = createQueue(db, { notify, nationalDigits: Number(NATIONAL_DIGITS) || 10, onChange: changed });
const salons = createSalons(db, queue);
if (!production) salons.seedDemo();
io.on('connection', (socket) => socket.on('watch', (id) => socket.join(`barber:${Number(id)}`)));

app.use(express.json());
app.use(express.static(new URL('../client/dist', import.meta.url).pathname));
app.get(['/s/:slug', '/s/:slug/barber', '/s/:slug/admin', '/platform'], (req, res) =>
  res.sendFile(new URL('../client/dist/index.html', import.meta.url).pathname));

// Logins. Sessions live in memory: a restart means logging in again.
const sessions = new Map();
const failures = new Map(); // key -> { count, until }
const SESSION_MS = 12 * 60 * 60_000;

function signIn(key, ok, session, message) {
  const f = failures.get(key) ?? { count: 0, until: 0 };
  if (f.until > Date.now()) fail('Too many attempts, wait a minute', 429);
  if (!ok()) {
    f.count += 1;
    if (f.count >= 5) Object.assign(f, { count: 0, until: Date.now() + 60_000 });
    failures.set(key, f);
    fail(message, 401);
  }
  failures.delete(key);
  const id = randomUUID();
  sessions.set(id, { ...session(), expires: Date.now() + SESSION_MS });
  return id;
}

// Only lets in the given role, and only while the barber or salon is still switched on.
function only(role) {
  return (req, res, next) => {
    const session = sessions.get(req.get('authorization')?.replace('Bearer ', ''));
    if (!session || session.role !== role || session.expires < Date.now()) fail('Please log in', 401);
    if (role === 'owner' && !db.prepare('SELECT 1 FROM salons WHERE id = ? AND active').get(session.salonId))
      fail('Please log in', 401);
    if (role === 'barber' && !db.prepare(
      `SELECT 1 FROM barbers b JOIN salons s ON s.id = b.salon_id WHERE b.id = ? AND b.active AND s.active`,
    ).get(session.barberId)) fail('Please log in', 401);
    req.session = session;
    next();
  };
}

// Customer
app.get('/api/salons/:slug/options', (req, res) => res.json(salons.options(req.params.slug)));
app.post('/api/salons/:slug/tokens', (req, res) => {
  const { barberId, serviceId, name, phone } = req.body ?? {};
  const salonId = salons.bySlug(req.params.slug).id;
  res.status(201).json(queue.join(
    { salonId, barberId: Number(barberId), serviceId: Number(serviceId), name, phone }));
});
app.get('/api/tokens/:secret', (req, res) => res.json(queue.view(req.params.secret)));
app.post('/api/tokens/:secret/arrive', (req, res) => { queue.arrive(req.params.secret); res.sendStatus(204); });
app.delete('/api/tokens/:secret', (req, res) => { queue.cancel(req.params.secret); res.sendStatus(204); });

// Barber
app.post('/api/salons/:slug/barber/login', (req, res) => {
  const salonId = salons.bySlug(req.params.slug).id;
  const found = db.prepare('SELECT * FROM barbers WHERE id = ? AND salon_id = ? AND active')
    .get(Number(req.body?.barberId), salonId);
  if (!found) fail('Barber not found', 404);
  const session = signIn(`barber:${found.id}`, () => matches(req.body?.pin, found.pin),
    () => ({ role: 'barber', salonId, barberId: found.id }), 'Wrong PIN');
  res.json({ session, barber: { id: found.id, name: found.name } });
});

const barber = express.Router();
barber.use(only('barber'));
barber.get('/queue', (req, res) => {
  const { barberId, salonId } = req.session;
  const { country_code } = db.prepare('SELECT country_code FROM salons WHERE id = ?').get(salonId);
  res.json({
    breakUntil: db.prepare('SELECT break_until FROM barbers WHERE id = ?').get(barberId).break_until,
    tokens: queue.list(barberId).map(({ secret, leave_notified, ...t }) =>
      ({ ...t, dial: t.phone && (country_code ? `+${t.phone}` : t.phone) })),
  });
});
barber.post('/walkins', (req, res) => {
  const { serviceId, name, phone } = req.body ?? {};
  const { barberId, salonId } = req.session;
  queue.join({ salonId, barberId, serviceId: Number(serviceId), name, phone, walkIn: true });
  res.sendStatus(201);
});
barber.post('/tokens/:id/:action', (req, res) => {
  queue.act(req.session.barberId, Number(req.params.id), req.params.action);
  res.sendStatus(204);
});
barber.post('/break', (req, res) => {
  queue.setBreak(req.session.barberId, Number(req.body?.minutes));
  res.sendStatus(204);
});
app.use('/api/barber', barber);

// Salon owner: everything is limited to the salon in the session.
app.post('/api/owner/login', (req, res) => {
  const email = String(req.body?.email ?? '').trim().toLowerCase();
  const salon = db.prepare('SELECT * FROM salons WHERE owner_email = ? AND active').get(email);
  const session = signIn(`owner:${email}`, () => salon && matches(req.body?.password, salon.owner_password),
    () => ({ role: 'owner', salonId: salon.id }), 'Wrong email or password');
  res.json({ session, salon: { slug: salon.slug, name: salon.name } });
});

const owner = express.Router();
owner.use(only('owner'));
owner.get('/salon', (req, res) => res.json(salons.details(req.session.salonId)));
owner.patch('/salon', (req, res) => res.json(salons.settings(req.session.salonId, req.body ?? {})));
owner.get('/queues', (req, res) => res.json(
  salons.details(req.session.salonId).barbers.filter((b) => b.active).map((b) => ({
    id: b.id, name: b.name,
    tokens: queue.list(b.id).map(({ number, name, status, service, eta }) => ({ number, name, status, service, eta })),
  }))));
owner.post('/barbers', (req, res) => res.status(201).json(salons.addBarber(req.session.salonId, req.body ?? {})));
owner.patch('/barbers/:id', (req, res) =>
  res.json(salons.editBarber(req.session.salonId, Number(req.params.id), req.body ?? {})));
owner.post('/services', (req, res) => res.status(201).json(salons.addService(req.session.salonId, req.body ?? {})));
owner.patch('/services/:id', (req, res) =>
  res.json(salons.editService(req.session.salonId, Number(req.params.id), req.body ?? {})));
app.use('/api/owner', owner);

// Platform admin (you)
const digest = (value) => createHash('sha256').update(String(value)).digest();
app.post('/api/platform/login', (req, res) => {
  const expected = PLATFORM_PASSWORD || (production ? null : 'demo-platform-pass');
  const session = signIn('platform',
    () => expected && timingSafeEqual(digest(req.body?.password), digest(expected)),
    () => ({ role: 'platform' }), 'Wrong password');
  res.json({ session });
});

const platform = express.Router();
platform.use(only('platform'));
platform.get('/salons', (req, res) => res.json(salons.list()));
platform.post('/salons', (req, res) => res.status(201).json(salons.create(req.body ?? {})));
platform.patch('/salons/:id', (req, res) => res.json(salons.manage(Number(req.params.id), req.body ?? {})));
app.use('/api/platform', platform);

app.use((err, req, res, next) => {
  const status = err.status ?? 500;
  if (status === 500) console.error(err);
  res.status(status).json({ error: status === 500 ? 'Something went wrong' : err.message });
});

queue.tick();
setInterval(queue.tick, 10_000);
server.listen(PORT, () => console.log(`Listening on http://localhost:${PORT}`));
