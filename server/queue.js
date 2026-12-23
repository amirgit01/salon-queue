import { randomUUID } from 'node:crypto';
import { fail } from './errors.js';
import { toWhatsApp } from './notify.js';

const MIN = 60_000;
export const CALL_TIMEOUT = 5 * MIN;
export const BOOKING_GRACE = 15 * MIN; // nobody is skipped sooner than this after booking
export const LEAVE_NOW_MINUTES = 15;
const ACTIVE = `('waiting','called','serving')`;

export function createQueue(db, { notify, onChange = () => {}, now = Date.now, nationalDigits }) {
  const get = (sql, ...p) => db.prepare(sql).get(...p);
  const all = (sql, ...p) => db.prepare(sql).all(...p);
  const run = (sql, ...p) => db.prepare(sql).run(...p);

  // A barber together with the salon settings the queue needs.
  const barber = (id) => get(
    `SELECT b.*, s.slug, s.name AS salon, s.timezone, s.country_code, s.active AS salon_active
     FROM barbers b JOIN salons s ON s.id = b.salon_id WHERE b.id = ?`, id) ?? fail('Barber not found', 404);

  // Every message names the salon it comes from.
  const tell = (barberId, phone, message) => notify(phone, `${barber(barberId).salon}: ${message}`);

  // Active tokens of one barber in serving order, each with position and ETA.
  function list(barberId) {
    const t = now();
    const rows = all(
      `SELECT t.*, s.name AS service, s.minutes FROM tokens t JOIN services s ON s.id = t.service_id
       WHERE t.barber_id = ? AND t.status IN ${ACTIVE}
       ORDER BY CASE t.status WHEN 'serving' THEN 0 WHEN 'called' THEN 1 ELSE 2 END, t.id`,
      barberId);
    let wait = Math.max(0, barber(barberId).break_until - t);
    let position = 0;
    // While the called customer is still on the way, the first one already here may go ahead.
    const standIn = rows.some((r) => r.status === 'called' && !r.arrived_at)
      ? rows.find((r) => r.status === 'waiting' && r.arrived_at) : null;
    return rows.map((r) => {
      const canStart = r.status === 'called' || r === standIn;
      if (r.status === 'serving') {
        wait += Math.max(0, r.minutes * MIN - (t - r.started_at));
        return { ...r, position: 0, eta: 0, leaveNow: false, canStart };
      }
      // A called customer is up now, whatever their place in the sum.
      const eta = r.status === 'called' ? 0 : Math.ceil(wait / MIN);
      wait += r.minutes * MIN;
      return { ...r, position: ++position, eta, leaveNow: eta < LEAVE_NOW_MINUTES && !r.arrived_at, canStart };
    });
  }

  // Call the next customer if the chair is free, send due alerts, publish.
  function refresh(barberId) {
    if (barber(barberId).break_until <= now()) {
      const busy = get(`SELECT 1 FROM tokens WHERE barber_id = ? AND status IN ('called','serving')`, barberId);
      const next = !busy && get(
        `SELECT * FROM tokens WHERE barber_id = ? AND status = 'waiting' ORDER BY id LIMIT 1`, barberId);
      if (next) {
        const t = now();
        run(`UPDATE tokens SET status = 'called', called_at = ? WHERE id = ?`, t, next.id);
        const minutes = Math.ceil((deadline({ ...next, called_at: t }) - t) / MIN);
        tell(barberId, next.phone, next.arrived_at
          ? `Token ${next.number}: it's your turn.`
          : `Token ${next.number}: it's your turn. Please arrive within ${minutes} minutes.`);
      }
    }
    for (const r of list(barberId)) {
      if (r.leaveNow && r.status === 'waiting' && !r.leave_notified) {
        run('UPDATE tokens SET leave_notified = 1 WHERE id = ?', r.id);
        tell(barberId, r.phone, `Token ${r.number}: leave now, about ${r.eta} min to your turn.`);
      }
    }
    onChange(barberId);
  }

  function join({ salonId, barberId, serviceId, name, phone, walkIn = false }) {
    const chair = barber(barberId);
    if (chair.salon_id !== salonId || !chair.active || !chair.salon_active) fail('Barber not found', 404);
    if (!get('SELECT 1 FROM services WHERE id = ? AND salon_id = ? AND active', serviceId, salonId))
      fail('Service not found', 404);
    name = String(name ?? '').trim().slice(0, 40);
    if (!name) fail('Name is required');
    phone = String(phone ?? '').replace(/\D/g, '') || null;
    if ((!walkIn || phone) && !/^\d{7,15}$/.test(phone ?? '')) fail('Enter a valid phone number');
    // Stored with the country code, so both ways of typing a number count as one.
    if (phone) phone = toWhatsApp(phone, chair.country_code, nationalDigits);
    if (phone && get(`SELECT 1 FROM tokens WHERE salon_id = ? AND phone = ? AND status IN ${ACTIVE}`, salonId, phone))
      fail('This phone already has an active token', 409);
    const t = now();
    const day = dayIn(chair.timezone, t);
    const number = get('SELECT COUNT(*) AS n FROM tokens WHERE salon_id = ? AND day = ?', salonId, day).n + 1;
    const secret = randomUUID();
    run(
      `INSERT INTO tokens (salon_id, day, number, secret, barber_id, service_id, name, phone, created_at, arrived_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      salonId, day, number, secret, barberId, serviceId, name, phone, t, walkIn ? t : null);
    tell(barberId, phone, `You're in the queue. Token ${number}.`);
    refresh(barberId);
    return view(secret);
  }

  // Customer's own view of a token, looked up by its secret.
  function view(secret) {
    const row = get('SELECT * FROM tokens WHERE secret = ?', secret) ?? fail('Token not found', 404);
    const live = list(row.barber_id).find((r) => r.id === row.id);
    const chair = barber(row.barber_id);
    return {
      secret, number: row.number, name: row.name, status: row.status,
      barberId: row.barber_id, barber: chair.name, salon: { slug: chair.slug, name: chair.salon },
      arrived: !!row.arrived_at,
      position: live?.position ?? null, eta: live?.eta ?? null, leaveNow: live?.leaveNow ?? false,
      arriveBy: row.status === 'called' && !row.arrived_at ? deadline(row) : null,
    };
  }

  function cancel(secret) {
    const row = get('SELECT * FROM tokens WHERE secret = ?', secret) ?? fail('Token not found', 404);
    if (!['waiting', 'called'].includes(row.status)) fail('This token can no longer be cancelled', 409);
    run(`UPDATE tokens SET status = 'cancelled' WHERE id = ?`, row.id);
    refresh(row.barber_id);
  }

  function arrive(secret) {
    tick();
    const row = get('SELECT * FROM tokens WHERE secret = ?', secret) ?? fail('Token not found', 404);
    if (row.status !== 'called') fail('You have not been called', 409);
    run('UPDATE tokens SET arrived_at = ? WHERE id = ?', now(), row.id);
    onChange(row.barber_id);
  }

  // Barber actions, limited to the barber's own tokens.
  const moves = {
    start: { from: ['called', 'waiting'], sql: `status = 'serving', started_at = ?1, arrived_at = COALESCE(arrived_at, ?1)` },
    done: { from: ['serving'], sql: `status = 'done'` },
    noshow: { from: ['called', 'waiting'], sql: `status = 'noshow'` },
  };
  function act(barberId, tokenId, action) {
    tick(); // a late caller is skipped before the action applies
    const move = Object.hasOwn(moves, action) ? moves[action] : fail('Unknown action', 404);
    const row = get('SELECT * FROM tokens WHERE id = ? AND barber_id = ?', tokenId, barberId)
      ?? fail('Token not found', 404);
    if (!move.from.includes(row.status)) fail(`Cannot ${action} a ${row.status} token`, 409);
    let bumped;
    if (action === 'start') {
      if (!list(barberId).find((r) => r.id === row.id).canStart) fail('Cannot start this token yet', 409);
      // Whoever was called goes back to waiting and stays next in line.
      bumped = get(`SELECT * FROM tokens WHERE barber_id = ? AND status = 'called' AND id != ?`, barberId, row.id);
      if (bumped) run(`UPDATE tokens SET status = 'waiting', called_at = NULL WHERE id = ?`, bumped.id);
    }
    const params = action === 'start' ? [now()] : [];
    run(`UPDATE tokens SET ${move.sql} WHERE id = ${Number(row.id)}`, ...params);
    if (bumped)
      tell(barberId, bumped.phone, `Token ${bumped.number}: someone already here is in the chair. You're still next.`);
    refresh(barberId);
  }

  // minutes = 0 ends the break.
  function setBreak(barberId, minutes) {
    if (![0, 15, 30].includes(minutes)) fail('Break must be 0, 15 or 30 minutes');
    if (get(`SELECT 1 FROM tokens WHERE barber_id = ? AND status = 'serving'`, barberId))
      fail('Finish the current cut first', 409);
    run('UPDATE barbers SET break_until = ? WHERE id = ?', minutes ? now() + minutes * MIN : 0, barberId);
    if (minutes)
      run(`UPDATE tokens SET status = 'waiting', called_at = NULL WHERE barber_id = ? AND status = 'called'`, barberId);
    refresh(barberId);
  }

  // Run periodically: skip late customers, end breaks, fire "leave now".
  function tick() {
    const t = now();
    for (const { id, timezone } of all('SELECT id, timezone FROM salons'))
      run(`UPDATE tokens SET status = 'cancelled' WHERE salon_id = ? AND day <> ? AND status IN ${ACTIVE}`,
        id, dayIn(timezone, t));
    const late = all(`SELECT * FROM tokens WHERE status = 'called' AND arrived_at IS NULL`)
      .filter((r) => deadline(r) <= t);
    for (const r of late) {
      run(`UPDATE tokens SET status = 'skipped' WHERE id = ?`, r.id);
      tell(r.barber_id, r.phone, `Token ${r.number} was skipped because you didn't arrive in time.`);
    }
    for (const { id } of all('SELECT id FROM barbers')) refresh(id);
  }

  // The barber or salon has been switched off: cancel everyone still in line.
  function close(barberId) {
    for (const r of list(barberId)) {
      run(`UPDATE tokens SET status = 'cancelled' WHERE id = ?`, r.id);
      tell(barberId, r.phone, `Token ${r.number} was cancelled by the salon.`);
    }
    onChange(barberId);
  }

  return { join, view, cancel, arrive, act, setBreak, close, tick, list };
}

// When a called customer who has not arrived gets skipped.
function deadline(r) { return Math.max(r.called_at + CALL_TIMEOUT, r.created_at + BOOKING_GRACE); }
// The salon's local date, for daily token numbers and clearing yesterday's queue.
function dayIn(timeZone, ms) { return new Intl.DateTimeFormat('en-CA', { timeZone }).format(ms); }
