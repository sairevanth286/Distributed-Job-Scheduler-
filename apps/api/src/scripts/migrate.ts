import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { db, inTransaction } from '../db.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const migrationDir = path.resolve(here, '../../../../database/migrations');

await db.query(`
  CREATE TABLE IF NOT EXISTS schema_migrations (
    filename text PRIMARY KEY,
    applied_at timestamptz NOT NULL DEFAULT now()
  )
`);

const files = (await fs.readdir(migrationDir)).filter((name) => name.endsWith('.sql')).sort();
for (const filename of files) {
  const exists = await db.query('SELECT 1 FROM schema_migrations WHERE filename = $1', [filename]);
  if (exists.rowCount) continue;
  const sql = await fs.readFile(path.join(migrationDir, filename), 'utf8');
  await inTransaction(async (client) => {
    await client.query(sql);
    await client.query('INSERT INTO schema_migrations(filename) VALUES ($1)', [filename]);
  });
  console.log(`Applied ${filename}`);
}

await db.end();
