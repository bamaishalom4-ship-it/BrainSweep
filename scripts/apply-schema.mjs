import fs from 'node:fs';
import path from 'node:path';
import { neon } from '@neondatabase/serverless';
import { loadLocalEnv } from './_env.mjs';

loadLocalEnv();

const dbUrl = process.env.DATABASE_URL;
if (!dbUrl) {
  console.error('Missing DATABASE_URL environment variable.');
  process.exit(1);
}

const sql = neon(dbUrl);
const schemaPath = path.join(process.cwd(), 'db', 'schema.sql');
const rawSql = fs.readFileSync(schemaPath, 'utf8');

// Strip full-line comments and split statements cleanly on semicolons
const statements = rawSql
  .split('\n')
  .map((line) => line.replace(/--.*$/, ''))
  .join('\n')
  .split(';')
  .map((s) => s.trim())
  .filter(Boolean);

for (const stmt of statements) {
  await sql.query(stmt);
}

const rows = await sql`select count(*)::int as count from publishers`;
console.log(`Applied ${statements.length} SQL statements. publishers count = ${rows[0].count}`);
