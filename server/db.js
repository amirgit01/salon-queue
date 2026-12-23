import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

// Every barber, service and token belongs to one salon.
export function openDb(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  const columns = db.prepare('PRAGMA table_info(barbers)').all().map((c) => c.name);
  if (columns.length && !columns.includes('salon_id'))
    throw new Error(`${path} is a single-salon database. Move it away or set DB_PATH to a new file.`);
  db.exec(`
    CREATE TABLE IF NOT EXISTS salons (
      id INTEGER PRIMARY KEY, slug TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
      timezone TEXT NOT NULL, country_code TEXT NOT NULL DEFAULT '',
      owner_email TEXT NOT NULL UNIQUE, owner_password TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE IF NOT EXISTS barbers (
      id INTEGER PRIMARY KEY, salon_id INTEGER NOT NULL REFERENCES salons(id),
      name TEXT NOT NULL, pin TEXT NOT NULL,
      break_until INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE IF NOT EXISTS services (
      id INTEGER PRIMARY KEY, salon_id INTEGER NOT NULL REFERENCES salons(id),
      name TEXT NOT NULL, minutes INTEGER NOT NULL, active INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE IF NOT EXISTS tokens (
      id INTEGER PRIMARY KEY,
      salon_id INTEGER NOT NULL REFERENCES salons(id),
      day TEXT NOT NULL,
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
    CREATE UNIQUE INDEX IF NOT EXISTS one_active_per_phone ON tokens(salon_id, phone)
      WHERE status IN ('waiting','called','serving');
  `);
  return db;
}
