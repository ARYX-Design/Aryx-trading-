/* Neon Postgres client (HTTP driver — ideal for serverless).

   `sql` is a tagged-template function that returns an array of rows.
   If a query fails because a table doesn't exist yet (a new database that
   /api/init was never run on), the schema is created once and the query
   is retried, so sign-up, login and alerts work on a fresh database. */
const { neon } = require('@neondatabase/serverless');
const { createSchema } = require('./schema');

if (!process.env.DATABASE_URL) {
  console.warn('[aryx] DATABASE_URL is not set — database calls will fail.');
}

const raw = process.env.DATABASE_URL ? neon(process.env.DATABASE_URL) : null;
let schemaRun = null;   // one schema creation per function instance

function ensureSchema() {
  if (!schemaRun) {
    schemaRun = createSchema(raw)
      .then(() => console.log('[aryx] database schema created'))
      .catch(e => { schemaRun = null; throw e; });
  }
  return schemaRun;
}

async function sql(strings, ...values) {
  try {
    return await raw(strings, ...values);
  } catch (e) {
    if (!e || e.code !== '42P01') throw e;   // 42P01 = undefined_table
    await ensureSchema();
    return raw(strings, ...values);
  }
}

module.exports = { sql: raw ? sql : null, ensureSchema };
