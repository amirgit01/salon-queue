// Stands in for src/api.js: the same routes as server/index.js, answered in the browser.
import { useEffect, useRef } from 'react';
import { openDb } from '../../server/db.js';
import { createQueue, QueueError } from '../../server/queue.js';
import { DatabaseSync } from './node.js';

const db = openDb(':memory:');
const store = DatabaseSync.current;
store.save();

const listeners = new Set();
const changed = () => listeners.forEach((listener) => listener());
const queue = createQueue(db, {
  notify: (phone, message) => phone && console.log(`[notify] ${phone}: ${message}`),
  onChange: changed,
});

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

const options = () => ({
  barbers: db.prepare('SELECT id, name FROM barbers WHERE active').all()
    .map((b) => ({ ...b, waiting: queue.list(b.id).filter((t) => t.status !== 'serving').length })),
  services: db.prepare('SELECT id, name, minutes FROM services').all(),
});

function barberRoute(path, method, body, session) {
  const id = Number(session?.replace('demo:', ''));
  if (!id) throw new QueueError('Please log in', 401);
  if (path === '/queue') {
    return {
      breakUntil: db.prepare('SELECT break_until FROM barbers WHERE id = ?').get(id).break_until,
      tokens: queue.list(id).map((t) => ({ ...t, dial: t.phone })),
    };
  }
  if (path === '/walkins') {
    queue.join({ ...body, barberId: id, walkIn: true });
    return null;
  }
  if (path === '/break') return queue.setBreak(id, Number(body.minutes));
  const [, tokenId, action] = path.match(/^\/tokens\/(\d+)\/(\w+)$/);
  return queue.act(id, Number(tokenId), action);
}

function route(path, method, body, session) {
  if (path === '/options') return options();
  if (path === '/tokens') return queue.join({ ...body, walkIn: false });
  if (path === '/barber/login') {
    const barber = db.prepare('SELECT id, name FROM barbers WHERE id = ? AND pin = ?')
      .get(body.barberId, String(body.pin));
    if (!barber) throw new QueueError('Wrong PIN', 401);
    return { session: `demo:${barber.id}`, barber };
  }
  if (path.startsWith('/barber/')) return barberRoute(path.slice(7), method, body, session);
  const [, secret, arrive] = path.match(/^\/tokens\/([^/]+)(\/arrive)?$/);
  if (arrive) return queue.arrive(secret);
  if (method === 'DELETE') return queue.cancel(secret);
  return queue.view(secret);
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
