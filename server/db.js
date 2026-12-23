import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const DEMO_BARBERS = [['Ali', '1111'], ['Sam', '2222'], ['Ravi', '3333']];

// "Name:PIN,Name:PIN" from the BARBERS setting.
export function parseBarbers(text) {
  const list = text.split(',').map((entry) => entry.split(':').map((part) => part.trim()));
  const valid = list.every((b) => b.length === 2 && b[0] && /^\d{4,8}$/.test(b[1]));
  if (!valid || new Set(list.map((b) => b[0])).size !== list.length)
    throw new Error('BARBERS must look like "Name:1234,Other:5678" (unique names, PINs of 4 to 8 digits)');
  return list;
}

// barbers: the configured list. Without it, a new database gets the demo barbers.
export function openDb(path, barbers) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS barbers (
      id INTEGER PRIMARY KEY, name TEXT NOT NULL, pin TEXT NOT NULL,
      break_until INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE IF NOT EXISTS services (
      id INTEGER PRIMARY KEY, name TEXT NOT NULL, minutes INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS tokens (
      id INTEGER PRIMARY KEY,
      number INTEGER NOT NULL,
      secret TEXT NOT NULL UNIQUE,
      barber_id INTEGER NOT NULL REFERENCES barbers(id),
      service_id INTEGER NOT NULL REFERENCES services(id),
      name TEXT NOT NULL,
      phone TEXT,
      status TEXT NOT NULL DEFAULT 'waiting'
        CHECK (status IN ('waiting','called','serving','done','noshow','cancelled','skipped')),
      created_at INTEGER NOT NULL,
      called_at INTEGER,
      arrived_at INTEGER,
      started_at INTEGER,
      leave_notified INTEGER NOT NULL DEFAULT 0);
    CREATE UNIQUE INDEX IF NOT EXISTS one_active_per_phone ON tokens(phone)
      WHERE status IN ('waiting','called','serving');
  `);
  // Databases created before barbers could be switched off.
  if (!db.prepare('PRAGMA table_info(barbers)').all().some((c) => c.name === 'active'))
    db.exec('ALTER TABLE barbers ADD COLUMN active INTEGER NOT NULL DEFAULT 1');
  const empty = !db.prepare('SELECT 1 FROM barbers').get();
  if (barbers) syncBarbers(db, barbers);
  else if (empty) syncBarbers(db, DEMO_BARBERS);
  if (!db.prepare('SELECT 1 FROM services').get()) {
    db.exec(`
      INSERT INTO services (name, minutes) VALUES ('Haircut',30), ('Beard trim',15), ('Haircut + beard',45);
    `);
  }
  return db;
}

// Adds and updates the listed barbers by name, and switches off the rest.
function syncBarbers(db, barbers) {
  db.exec('UPDATE barbers SET active = 0');
  for (const [name, pin] of barbers) {
    const { changes } = db.prepare('UPDATE barbers SET pin = ?, active = 1 WHERE name = ?').run(pin, name);
    if (!changes) db.prepare('INSERT INTO barbers (name, pin) VALUES (?, ?)').run(name, pin);
  }
}
