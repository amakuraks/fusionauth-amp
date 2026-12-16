import env from '@next/env';
import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

env.loadEnvConfig(process.cwd());
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
const migrationDirectory = fileURLToPath(new URL('../migrations/', import.meta.url));
const files = (await readdir(migrationDirectory)).filter((name) => name.endsWith('.sql')).sort();
try {
  await client.connect();
  await client.query('BEGIN');
  for (const file of files) {
    const sql = await readFile(new URL(`../migrations/${file}`, import.meta.url), 'utf8');
    await client.query(sql);
  }
  await client.query('COMMIT');
  console.log('Stage 3 database schema is ready');
} catch (error) {
  await client.query('ROLLBACK').catch(() => {});
  throw error;
} finally {
  await client.end().catch(() => {});
}
