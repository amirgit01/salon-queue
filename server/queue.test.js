import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from './db.js';
import { createQueue } from './queue.js';
import { createSalons } from './salons.js';

const MIN = 60_000;
const [HAIRCUT, BEARD] = [1, 2]; // 30 and 15 minutes

function setup() {
  const clock = { t: new Date(2026, 0, 5, 10).getTime() };
  const sent = [];
  const db = openDb(':memory:');
  const q = createQueue(db, { notify: (p, m) => sent.push([p, m]), now: () => clock.t });
  const salons = createSalons(db, q);
  salons.seedDemo(); // salon 1: barbers 1-3, services 1-3
  const join = (name, serviceId = HAIRCUT, extra = {}) =>
    q.join({ salonId: 1, barberId: 1, serviceId, name, phone: `90000000${name.charCodeAt(0)}`, ...extra });
  const pass = (min) => { clock.t += min * MIN; q.tick(); };
  const id = (name) => q.list(1).find((t) => t.name === name).id;
  return { q, join, pass, id, sent, salons, clock };
}

test('ETA is remaining cut time plus services ahead', () => {
  const { q, join, pass, id } = setup();
  const a = join('a'); join('b', BEARD); const c = join('c');
  q.act(1, id('a'), 'start');
  pass(10);
  assert.equal(q.view(a.secret).position, 0);
  assert.equal(q.view(c.secret).position, 2);
  assert.equal(q.view(c.secret).eta, 20 + 15);
  pass(40); // overrun counts as zero
  assert.equal(q.view(c.secret).eta, 15);
});

test('walk-ins and online customers share one queue per barber', () => {
  const { q, join } = setup();
  join('a');
  join('w', BEARD, { walkIn: true, phone: '' });
  const c = join('c');
  assert.deepEqual(q.list(1).map((t) => t.name), ['a', 'w', 'c']);
  assert.equal(c.eta, 45);
  assert.equal(join('d', HAIRCUT, { barberId: 2 }).position, 1);
});

test('leave now below 15 minutes, notified once', () => {
  const { q, join, pass, id, sent } = setup();
  join('a'); const b = join('b');
  q.act(1, id('a'), 'start');
  pass(15);
  assert.equal(q.view(b.secret).leaveNow, false); // exactly 15
  pass(1); pass(1);
  assert.equal(q.view(b.secret).leaveNow, true);
  assert.equal(sent.filter(([, m]) => m.includes('leave now')).length, 1);
});

test('one active token per phone, free again after cancel', () => {
  const { q, join } = setup();
  const a = join('a');
  assert.throws(() => join('a', BEARD, { barberId: 2 }), { status: 409 });
  q.cancel(a.secret);
  assert.doesNotThrow(() => join('a'));
});

test('called customer is skipped after 5 minutes and the next is called', () => {
  const { q, join, pass, id } = setup();
  join('a'); const b = join('b'); const c = join('c');
  q.act(1, id('a'), 'start');
  pass(30);
  q.act(1, id('a'), 'done');
  pass(4);
  assert.equal(q.view(b.secret).status, 'called');
  pass(1);
  assert.equal(q.view(b.secret).status, 'skipped');
  assert.equal(q.view(c.secret).status, 'called');
});

test('a new booking is not skipped within 15 minutes', () => {
  const { q, join, pass } = setup();
  const a = join('a');
  assert.equal(a.status, 'called');
  pass(14);
  assert.equal(q.view(a.secret).status, 'called');
  pass(1);
  assert.equal(q.view(a.secret).status, 'skipped');
});

test('arrived customers and walk-ins are not skipped', () => {
  const { q, join, pass } = setup();
  const a = join('a');
  q.arrive(a.secret);
  const w = join('w', HAIRCUT, { barberId: 2, walkIn: true });
  pass(20);
  assert.equal(q.view(a.secret).status, 'called');
  assert.equal(q.view(w.secret).status, 'called');
});

test('done and no-show call the next customer', () => {
  const { q, join, id } = setup();
  join('a'); const b = join('b'); const c = join('c');
  q.act(1, id('a'), 'start');
  q.act(1, id('a'), 'done');
  assert.equal(q.view(b.secret).status, 'called');
  q.act(1, id('b'), 'noshow');
  assert.equal(q.view(c.secret).status, 'called');
  assert.throws(() => q.act(2, id('c'), 'start'), { status: 404 });
});

test('break delays ETA, holds calls, then resumes', () => {
  const { q, join, pass } = setup();
  const a = join('a'); const b = join('b');
  q.setBreak(1, 15);
  assert.equal(q.view(a.secret).status, 'waiting');
  assert.equal(q.view(b.secret).eta, 45);
  pass(15);
  assert.equal(q.view(a.secret).status, 'called');
});

test('a walk-in can start while the called customer is on the way', () => {
  const { q, join, pass, id, sent } = setup();
  const a = join('a'); join('b');
  const w = join('w', BEARD, { walkIn: true, phone: '' });
  assert.throws(() => q.act(1, id('b'), 'start'), { status: 409 }); // b is not here
  q.act(1, id('w'), 'start');
  assert.equal(q.view(w.secret).status, 'serving');
  assert.equal(q.view(a.secret).status, 'waiting');
  assert.equal(q.view(a.secret).position, 1);
  assert.equal(q.view(a.secret).eta, 15);
  assert.ok(sent.some(([, m]) => m.includes("still next")));
  pass(20);
  q.act(1, id('w'), 'done');
  assert.equal(q.view(a.secret).status, 'called');
});

test('a walk-in cannot jump a called customer who has arrived', () => {
  const { q, join, id } = setup();
  const a = join('a');
  join('w', BEARD, { walkIn: true, phone: '' });
  q.arrive(a.secret);
  assert.throws(() => q.act(1, id('w'), 'start'), { status: 409 });
});

test('a phone typed with or without the country code is the same phone', () => {
  const { join, salons } = setup();
  salons.settings(1, { countryCode: '91' });
  join('a', HAIRCUT, { phone: '09876543210' });
  assert.throws(() => join('b', HAIRCUT, { phone: '+91 98765 43210' }), { status: 409 });
});

// A second salon with one barber and one service.
function addSalon(salons, extra = {}) {
  const { salon } = salons.create({
    slug: 'other', name: 'Other', timezone: 'UTC', countryCode: '',
    ownerEmail: 'o@other.test', ownerPassword: 'password-123', ...extra,
  });
  salons.addBarber(salon.id, { name: 'Zed', pin: '4444' });
  const { barbers, services } = salons.addService(salon.id, { name: 'Cut', minutes: 20 });
  return { salonId: salon.id, barberId: barbers[0].id, serviceId: services[0].id };
}

test('salons cannot use each other\'s barbers or services', () => {
  const { q, join, salons } = setup();
  const other = addSalon(salons);
  assert.throws(() => join('a', HAIRCUT, { barberId: other.barberId }), { status: 404 });
  assert.throws(() => join('a', other.serviceId), { status: 404 });
  assert.throws(() => q.join({ ...other, salonId: 1, name: 'x', phone: '1234567' }), { status: 404 });
  assert.throws(() => salons.editBarber(other.salonId, 1, { pin: '9999' }), { status: 404 });
  assert.throws(() => salons.editService(other.salonId, 1, { minutes: 10 }), { status: 404 });
  assert.deepEqual(salons.options('other').barbers.map((b) => b.name), ['Zed']);
});

test('token numbers and the one-token rule are per salon', () => {
  const { q, join, salons } = setup();
  const other = addSalon(salons);
  const a = join('a'); join('b');
  const x = q.join({ ...other, name: 'a', phone: '9000000097' }); // same phone as a
  assert.equal(x.number, 1);
  assert.equal(x.salon.slug, 'other');
  assert.equal(a.number, 1);
});

test('each salon clears its queue at its own midnight', () => {
  const { q, salons, clock } = setup();
  clock.t = Date.UTC(2026, 0, 5, 18); // 23:30 in Kolkata, 18:00 UTC
  const utc = q.join({ ...addSalon(salons), name: 'u', phone: '1111111' });
  const india = q.join({
    ...addSalon(salons, { slug: 'india', timezone: 'Asia/Kolkata', ownerEmail: 'i@india.test' }),
    name: 'i', phone: '2222222',
  });
  q.arrive(utc.secret);
  q.arrive(india.secret);
  clock.t += 60 * MIN; // past midnight in Kolkata only
  q.tick();
  assert.equal(q.view(utc.secret).status, 'called');
  assert.equal(q.view(india.secret).status, 'cancelled');
});

test('switching off a barber or salon cancels its queue and stops bookings', () => {
  const { q, join, salons } = setup();
  const a = join('a');
  salons.editBarber(1, 1, { active: false });
  assert.equal(q.view(a.secret).status, 'cancelled');
  assert.throws(() => join('b'), { status: 404 });
  const b = join('b', HAIRCUT, { barberId: 2 });
  salons.manage(1, { active: false });
  assert.equal(q.view(b.secret).status, 'cancelled');
  assert.throws(() => salons.options('demo'), { status: 404 });
});
