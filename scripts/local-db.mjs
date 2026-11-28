import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
export function database(filename = ':memory:') {
  const db = new DatabaseSync(filename);
  db.exec('PRAGMA foreign_keys = ON');
  db.exec('CREATE TABLE IF NOT EXISTS _migrations (name TEXT PRIMARY KEY)');
  if (!db.prepare('SELECT name FROM _migrations WHERE name = ?').get('0000_events')) {
    db.exec(readFileSync(new URL('../drizzle/0000_events.sql', import.meta.url), 'utf8'));
    db.prepare('INSERT INTO _migrations VALUES (?)').run('0000_events');
  }
  const wrap = (sql, values = []) => ({
    bind: (...params) => wrap(sql, params),
    first: async () => db.prepare(sql).get(...values) || null,
    all: async () => ({ results: db.prepare(sql).all(...values) }),
    run: async () => db.prepare(sql).run(...values)
  });
  return { prepare: wrap, close: () => db.close() };
}
