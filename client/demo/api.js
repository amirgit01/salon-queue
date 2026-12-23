// Stands in for src/api.js: the same routes as server/index.js, answered in the browser.
import { useEffect, useRef } from 'react';
import { openDb } from '../../server/db.js';
import { fail } from '../../server/errors.js';
import { createQueue } from '../../server/queue.js';
import { createSalons } from '../../server/salons.js';
import { matches } from './passwords.js';
import { DatabaseSync } from './node.js';

const db = openDb(':memory:');
const store = DatabaseSync.current;

const listeners = new Set();
const changed = () => listeners.forEach((listener) => listener());
const queue = createQueue(db, {
  notify: (phone, message) => phone && console.log(`[notify] ${phone}: ${message}`),
  onChange: changed,
});
const salons = createSalons(db, queue);
salons.seedDemo();
store.save();

function run(action) {
  store.sync();
  try {
    return action();
  } finally {
    store.save();
  }
}

setInterval(() => run(queue.tick), 10_000);
addEventListener('storage', changed);

const get = (sql, ...params) => db.prepare(sql).get(...params);

// A sample session is just "demo:<role>:<id>".
function signedIn(session, role) {
  const [, has, id] = session?.split(':') ?? [];
  const active = {
    barber: 'SELECT b.id, b.salon_id FROM barbers b JOIN salons s ON s.id = b.salon_id WHERE b.id = ? AND b.active AND s.active',
    owner: 'SELECT id AS salon_id FROM salons WHERE id = ? AND active',
  }[role];
  const row = has === role && (active ? get(active, Number(id)) : {});
  return row || fail('Please log in', 401);
}

function barberRoute(path, body, session) {
  const { id, salon_id: salonId } = signedIn(session, 'barber');
  if (path === '/queue') {
    const { country_code } = get('SELECT country_code FROM salons WHERE id = ?', salonId);
    return {
      breakUntil: get('SELECT break_until FROM barbers WHERE id = ?', id).break_until,
      tokens: queue.list(id).map((t) => ({ ...t, dial: t.phone && (country_code ? `+${t.phone}` : t.phone) })),
    };
  }
  if (path === '/walkins') {
    queue.join({ ...body, salonId, barberId: id, serviceId: Number(body.serviceId), walkIn: true });
    return null;
  }
  if (path === '/break') return queue.setBreak(id, Number(body.minutes));
  const [, tokenId, action] = path.match(/^\/tokens\/(\d+)\/(\w+)$/);
  return queue.act(id, Number(tokenId), action);
}

function ownerRoute(path, method, body, session) {
  const { salon_id: salonId } = signedIn(session, 'owner');
  if (path === '/salon') return method === 'PATCH' ? salons.settings(salonId, body) : salons.details(salonId);
  if (path === '/queues') {
    return salons.details(salonId).barbers.filter((b) => b.active)
      .map((b) => ({ id: b.id, name: b.name, tokens: queue.list(b.id) }));
  }
  if (path === '/barbers') return salons.addBarber(salonId, body);
  if (path === '/services') return salons.addService(salonId, body);
  const [, kind, id] = path.match(/^\/(barbers|services)\/(\d+)$/);
  return (kind === 'barbers' ? salons.editBarber : salons.editService)(salonId, Number(id), body);
}

function platformRoute(path, method, body, session) {
  signedIn(session, 'platform');
  if (path === '/salons') return method === 'POST' ? salons.create(body) : salons.list();
  return salons.manage(Number(path.split('/')[2]), body);
}

function customerRoute(path, method, body) {
  let match = path.match(/^\/salons\/([^/]+)\/(options|tokens|barber\/login)$/);
  if (match) {
    const [, slug, what] = match;
    if (what === 'options') return salons.options(slug);
    const salonId = salons.bySlug(slug).id;
    if (what === 'tokens') {
      return queue.join({
        ...body, salonId, barberId: Number(body.barberId), serviceId: Number(body.serviceId), walkIn: false,
      });
    }
    const barber = get('SELECT * FROM barbers WHERE id = ? AND salon_id = ? AND active', body.barberId, salonId)
      ?? fail('Barber not found', 404);
    if (!matches(body.pin, barber.pin)) fail('Wrong PIN', 401);
    return { session: `demo:barber:${barber.id}`, barber: { id: barber.id, name: barber.name } };
  }
  match = path.match(/^\/tokens\/([^/]+)(\/arrive)?$/);
  const [, secret, arrive] = match;
  if (arrive) return queue.arrive(secret);
  if (method === 'DELETE') return queue.cancel(secret);
  return queue.view(secret);
}

function route(path, method, body, session) {
  if (path === '/owner/login') {
    const salon = get('SELECT * FROM salons WHERE owner_email = ? AND active', String(body.email).trim().toLowerCase());
    if (!salon || !matches(body.password, salon.owner_password)) fail('Wrong email or password', 401);
    return { session: `demo:owner:${salon.id}`, salon: { slug: salon.slug, name: salon.name } };
  }
  if (path === '/platform/login') {
    if (body.password !== 'demo-platform-pass') fail('Wrong password', 401);
    return { session: 'demo:platform:0' };
  }
  if (path.startsWith('/barber/')) return barberRoute(path.slice(7), body, session);
  if (path.startsWith('/owner/')) return ownerRoute(path.slice(6), method, body, session);
  if (path.startsWith('/platform/')) return platformRoute(path.slice(9), method, body, session);
  return customerRoute(path, method, body);
}

export async function api(path, { method = 'GET', body, session } = {}) {
  return run(() => route(path, method, body, session));
}

export function useQueueUpdates(barberId, reload) {
  const latest = useRef(reload);
  latest.current = reload;
  useEffect(() => {
    if (!barberId) return;
    const listener = () => latest.current();
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, [barberId]);
}
