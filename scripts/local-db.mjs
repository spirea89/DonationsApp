import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
export function database(filename = ':memory:') {
  const db = new DatabaseSync(filename);
  db.exec('PRAGMA foreign_keys = ON');
  db.exec('CREATE TABLE IF NOT EXISTS _migrations (name TEXT PRIMARY KEY)');
  const journal = JSON.parse(readFileSync(new URL('../drizzle/meta/_journal.json', import.meta.url), 'utf8'));
  for (const migration of journal.entries) {
    if (db.prepare('SELECT name FROM _migrations WHERE name = ?').get(migration.tag)) continue;
    db.exec('BEGIN');
    try {
      db.exec(readFileSync(new URL('../drizzle/' + migration.tag + '.sql', import.meta.url), 'utf8'));
      db.prepare('INSERT INTO _migrations VALUES (?)').run(migration.tag);
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
  }
  const wrap = (sql, values = []) => ({
    bind: (...params) => wrap(sql, params),
    first: async () => db.prepare(sql).get(...values) || null,
    all: async () => ({ results: db.prepare(sql).all(...values) }),
    run: async () => db.prepare(sql).run(...values),
    execute: () => db.prepare(sql).run(...values)
  });
  return { prepare: wrap, close: () => db.close(), batch: async statements => {
    db.exec('BEGIN');
    try { const results = statements.map(statement => statement.execute()); db.exec('COMMIT'); return results; }
    catch (error) { db.exec('ROLLBACK'); throw error; }
  } };
}
