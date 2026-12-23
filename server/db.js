import { DatabaseSync } from 'node:sqlite';

export function openDb(path) {
  const db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS barbers (
      id INTEGER PRIMARY KEY, name TEXT NOT NULL, pin TEXT NOT NULL,
      break_until INTEGER NOT NULL DEFAULT 0);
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
  if (!db.prepare('SELECT 1 FROM barbers').get()) {
    db.exec(`
      INSERT INTO barbers (name, pin) VALUES ('Ali','1111'), ('Sam','2222'), ('Ravi','3333');
      INSERT INTO services (name, minutes) VALUES ('Haircut',30), ('Beard trim',15), ('Haircut + beard',45);
    `);
  }
  return db;
}
