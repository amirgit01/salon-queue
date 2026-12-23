// Browser stand-ins for the few Node features the server's queue code uses.
import initSqlJs from 'sql.js';
import wasmUrl from 'sql.js/dist/sql-wasm-browser.wasm?url';

const SQL = await initSqlJs({ locateFile: () => wasmUrl });
const KEY = 'salon-demo-db-multi';

export const randomUUID = () => crypto.randomUUID();
export const mkdirSync = () => {};
export const dirname = () => '';

// The parts of node:sqlite the app uses, saved to localStorage so every tab shares one queue.
export class DatabaseSync {
  static current;

  constructor() {
    this.open(localStorage.getItem(KEY));
    DatabaseSync.current = this;
  }

  open(saved) {
    this.saved = saved;
    this.dirty = false;
    this.sql = new SQL.Database(saved ? Uint8Array.from(atob(saved), (c) => c.charCodeAt(0)) : undefined);
  }

  // Pick up changes another tab has made.
  sync() {
    const latest = localStorage.getItem(KEY);
    if (latest && latest !== this.saved) this.open(latest);
  }

  save() {
    if (!this.dirty) return;
    this.saved = btoa(String.fromCharCode(...this.sql.export()));
    this.dirty = false;
    localStorage.setItem(KEY, this.saved);
  }

  exec(text) {
    this.sql.exec(text);
    this.dirty = true;
  }

  prepare(text) {
    const all = (...params) => {
      const statement = this.sql.prepare(text);
      try {
        if (params.length) statement.bind(params);
        const rows = [];
        while (statement.step()) rows.push(statement.getAsObject());
        return rows;
      } finally {
        statement.free();
      }
    };
    return {
      all,
      get: (...params) => all(...params)[0],
      run: (...params) => {
        all(...params);
        const changes = this.sql.getRowsModified();
        if (changes) this.dirty = true;
        const lastInsertRowid = this.sql.exec('SELECT last_insert_rowid()')[0].values[0][0];
        return { changes, lastInsertRowid };
      },
    };
  }
}
