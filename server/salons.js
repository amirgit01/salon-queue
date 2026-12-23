// Managing salons (platform admin) and their barbers and services (owner).
import { fail } from './errors.js';
import { hash } from './passwords.js';

const text = (value, label, max = 40) =>
  String(value ?? '').trim().slice(0, max) || fail(`${label} is required`);

function check(value, pattern, message) {
  const result = String(value ?? '').trim();
  return pattern.test(result) ? result : fail(message);
}
const slugOf = (v) => check(v, /^[a-z0-9-]{3,40}$/, 'Link name: 3 to 40 lowercase letters, digits or hyphens');
const emailOf = (v) => check(String(v ?? '').toLowerCase(), /^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Enter a valid email');
const passwordOf = (v) => check(v, /^.{10,100}$/, 'Password must be at least 10 characters');
const countryOf = (v) => check(v, /^(\d{1,3})?$/, 'Country code is up to 3 digits, without +');
const pinOf = (v) => check(v, /^\d{4,8}$/, 'PIN must be 4 to 8 digits');
const minutesOf = (v) =>
  (Number.isInteger(Number(v)) && v >= 5 && v <= 240 ? Number(v) : fail('Minutes must be from 5 to 240'));

function timezoneOf(value) {
  const zone = text(value, 'Time zone', 60);
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
  } catch {
    fail('Unknown time zone');
  }
  return zone;
}

export function createSalons(db, queue) {
  const get = (sql, ...p) => db.prepare(sql).get(...p);
  const all = (sql, ...p) => db.prepare(sql).all(...p);
  const run = (sql, ...p) => db.prepare(sql).run(...p);

  // Updates only the fields that were sent. Column names come from this file, never from input.
  function update(table, id, fields) {
    const entries = Object.entries(fields).filter(([, v]) => v !== undefined);
    if (entries.length)
      run(`UPDATE ${table} SET ${entries.map(([k]) => `${k} = ?`).join(', ')} WHERE id = ?`,
        ...entries.map(([, v]) => v), id);
  }
  const given = (value, convert) => (value === undefined ? undefined : convert(value));

  const bySlug = (slug) =>
    get('SELECT * FROM salons WHERE slug = ? AND active', String(slug)) ?? fail('Salon not found', 404);

  const details = (salonId) => ({
    salon: get(`SELECT id, slug, name, timezone, country_code AS countryCode, owner_email AS ownerEmail, active
                FROM salons WHERE id = ?`, salonId),
    barbers: all('SELECT id, name, active FROM barbers WHERE salon_id = ?', salonId),
    services: all('SELECT id, name, minutes, active FROM services WHERE salon_id = ?', salonId),
  });

  // What a customer sees: active barbers and services only.
  function options(slug) {
    const salon = bySlug(slug);
    return {
      salon: { slug: salon.slug, name: salon.name },
      barbers: all('SELECT id, name FROM barbers WHERE salon_id = ? AND active', salon.id)
        .map((b) => ({ ...b, waiting: queue.list(b.id).filter((t) => t.status !== 'serving').length })),
      services: all('SELECT id, name, minutes FROM services WHERE salon_id = ? AND active', salon.id),
    };
  }

  const list = () => all(`SELECT id, slug, name, timezone, owner_email AS ownerEmail, active FROM salons ORDER BY name`);

  function create(input) {
    const values = [
      slugOf(input.slug), text(input.name, 'Salon name', 60), timezoneOf(input.timezone),
      countryOf(input.countryCode), emailOf(input.ownerEmail), passwordOf(input.ownerPassword),
    ];
    if (get('SELECT 1 FROM salons WHERE slug = ? OR owner_email = ?', values[0], values[4]))
      fail('That link name or email is already used', 409);
    values[5] = hash(values[5]);
    const { lastInsertRowid } = run(
      `INSERT INTO salons (slug, name, timezone, country_code, owner_email, owner_password)
       VALUES (?, ?, ?, ?, ?, ?)`, ...values);
    return details(Number(lastInsertRowid));
  }

  // Platform admin: switch a salon off or on, or reset its owner's password.
  function manage(salonId, { active, ownerPassword }) {
    if (!get('SELECT 1 FROM salons WHERE id = ?', salonId)) fail('Salon not found', 404);
    update('salons', salonId, {
      active: given(active, (v) => (v ? 1 : 0)),
      owner_password: given(ownerPassword, (v) => hash(passwordOf(v))),
    });
    if (active !== undefined && !active)
      for (const { id } of all('SELECT id FROM barbers WHERE salon_id = ?', salonId)) queue.close(id);
    return details(salonId);
  }

  function settings(salonId, { name, timezone, countryCode }) {
    update('salons', salonId, {
      name: given(name, (v) => text(v, 'Salon name', 60)),
      timezone: given(timezone, timezoneOf),
      country_code: given(countryCode, countryOf),
    });
    return details(salonId);
  }

  function addBarber(salonId, { name, pin }) {
    run('INSERT INTO barbers (salon_id, name, pin) VALUES (?, ?, ?)',
      salonId, text(name, 'Name'), hash(pinOf(pin)));
    return details(salonId);
  }

  const own = (table, salonId, id) =>
    get(`SELECT * FROM ${table} WHERE id = ? AND salon_id = ?`, id, salonId) ?? fail('Not found', 404);

  function editBarber(salonId, id, { name, pin, active }) {
    own('barbers', salonId, id);
    update('barbers', id, {
      name: given(name, (v) => text(v, 'Name')),
      pin: given(pin, (v) => hash(pinOf(v))),
      active: given(active, (v) => (v ? 1 : 0)),
    });
    if (active !== undefined && !active) queue.close(id);
    return details(salonId);
  }

  function addService(salonId, { name, minutes }) {
    run('INSERT INTO services (salon_id, name, minutes) VALUES (?, ?, ?)',
      salonId, text(name, 'Name'), minutesOf(minutes));
    return details(salonId);
  }

  function editService(salonId, id, { name, minutes, active }) {
    own('services', salonId, id);
    update('services', id, {
      name: given(name, (v) => text(v, 'Name')),
      minutes: given(minutes, minutesOf),
      active: given(active, (v) => (v ? 1 : 0)),
    });
    return details(salonId);
  }

  // A sample salon for local development.
  function seedDemo() {
    if (get('SELECT 1 FROM salons')) return;
    const { salon } = create({
      slug: 'demo', name: 'Demo Salon', timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      countryCode: '', ownerEmail: 'owner@demo.test', ownerPassword: 'demo-owner-pass',
    });
    for (const [name, pin] of [['Ali', '1111'], ['Sam', '2222'], ['Ravi', '3333']]) addBarber(salon.id, { name, pin });
    for (const [name, minutes] of [['Haircut', 30], ['Beard trim', 15], ['Haircut + beard', 45]])
      addService(salon.id, { name, minutes });
  }

  return { bySlug, details, options, list, create, manage, settings, addBarber, editBarber, addService, editService, seedDemo };
}
